"""Слежение за лицом по ходу видео и «виртуальный оператор» для кадра 9:16.

1. Лицо ищется нейросетью YuNet 5 раз в секунду по всему ролику (кадры уменьшенные, декодирует FFmpeg).
   Тем же проходом FFmpeg (scdet) отмечает склейки исходника — с точностью до кадра.
2. Если людей несколько — держимся за того же человека, а не прыгаем на соседа.
3. «Спокойный оператор»: пока лицо в удобной зоне около центра, кадр стоит намертво. Ушло надолго
   (не жест, не поворот головы, не сбой детектора) — один плавный проезд с разгоном и торможением,
   лицо снова по центру, и опять стоим. Ни ползания, ни мелкой дрожи.
4. Склейка в исходнике — кадр перескакивает вместе с ней, без проезда.
5. Если в кадре двое и больше (подкаст), камера режет на того, кто говорит: говорящего видно по губам.
   Решаем по коротким кускам речи внутри каждого плана исходника (pick_speaker): монтаж с несколькими
   камерами (общий план + крупные) — на общем плане камера за говорящим, на крупном — за тем, кто в кадре.

Результат — точки [время исходника, p], где p — положение кадра 0..1 (как object-position на сайте).
Между точками и FFmpeg, и превью ведут кадр по прямой: проезд — несколько точек по косинусу.
"""

import bisect
import math
import os
import re
import subprocess
import tempfile
from functools import lru_cache

import cv2
import numpy as np
from paths import HERE, HOME

# Модель лежит рядом с кодом (models/). На Windows сначала — копия в папке данных:
# OpenCV не открывает пути с кириллицей, а папка проекта может называться по-русски
_MODEL_NAME = "face_detection_yunet_2023mar.onnx"
MODEL = next((p for p in (os.path.join(HOME, _MODEL_NAME), os.path.join(HERE, "models", _MODEL_NAME)) if os.path.exists(p)),
             os.path.join(HERE, "models", _MODEL_NAME))
FPS = 5
SMALL_W = 480


BIG_W = 1280  # из этого кадра вырезаем рот: на уменьшенном он слишком мелкий
MOUTH = (24, 16)


def _mouth_patch(big: np.ndarray, f, k: float) -> np.ndarray | None:
    """Рот по двум уголкам (ориентиры YuNet), выровненный и нормированный — чтобы сравнивать кадры между собой."""
    (x1, y1), (x2, y2) = (f[10] * k, f[11] * k), (f[12] * k, f[13] * k)
    mw = float(np.hypot(x2 - x1, y2 - y1))
    if mw < 6:
        return None
    cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
    a, b = int(cx - mw * 0.8), int(cx + mw * 0.8)
    c, d = int(cy - mw * 0.45), int(cy + mw * 0.75)  # ниже уголков — нижняя губа и подбородок
    hh, ww = big.shape[:2]
    if a < 0 or c < 0 or b > ww or d > hh or b - a < 4 or d - c < 4:
        return None
    g = cv2.cvtColor(big[c:d, a:b], cv2.COLOR_BGR2GRAY)
    g = cv2.resize(g, MOUTH, interpolation=cv2.INTER_AREA).astype(np.float32)
    return (g - g.mean()) / (g.std() + 1e-3)


SCENE_SOFT = 2.5  # оценка scdet: ниже — обычное движение в кадре
SCENE_HARD = 8.0  # выше — точно склейка; между — «может быть» (наезд монтажёра, похожий план): решает лицо


@lru_cache(maxsize=2)
def _has_scdet(ffmpeg: str) -> bool:
    """scdet есть в FFmpeg с 4.4; в старой сборке ищем склейки только по лицу, как раньше."""
    out = subprocess.run([ffmpeg, "-hide_banner", "-filters"], capture_output=True, text=True).stdout
    return " scdet " in out


def detect_faces(video_path: str, meta: dict, ffmpeg: str, on_progress=lambda p: None,
                 cuts: list | None = None) -> list[list[list[float]]]:
    """Все лица в каждом сэмпле: [cx, cy, size, score, motion] (доли кадра).
    motion — насколько изменился рот с прошлого сэмпла: у говорящего губы двигаются, у слушающего — нет (-1 — не видно).
    cuts (если передан список) — сюда попадут склейки исходника [время, сила] с точностью до кадра."""
    if not os.path.exists(MODEL):
        return []
    sw, sh = meta["width"], meta["height"]
    bw = min(BIG_W, sw) // 2 * 2
    bh = max(2, int(round(bw * sh / sw / 2)) * 2)
    h = max(2, int(round(SMALL_W * sh / sw / 2)) * 2)
    k = bw / SMALL_W
    det = cv2.FaceDetectorYN.create(MODEL, "", (SMALL_W, h), score_threshold=0.6, nms_threshold=0.3, top_k=20)
    vf = f"fps={FPS},scale={bw}:{bh}"
    scene = cuts is not None and _has_scdet(ffmpeg)
    if scene:
        # Вторая ветка — каждый кадр крошечной копией в scdet: он пишет в журнал склейки с точным временем.
        # Декодирование общее, так что это почти бесплатно (+4% к CPU прохода)
        args = ["-filter_complex", f"[0:v]split[a][b];[a]{vf}[det];"
                f"[b]scale=64:36:flags=fast_bilinear,scdet=threshold={SCENE_SOFT},nullsink", "-map", "[det]"]
    else:
        args = ["-vf", vf]
    log = tempfile.TemporaryFile() if scene else None  # журнал — в файл: из трубы его пришлось бы читать параллельно
    proc = subprocess.Popen(
        [ffmpeg, "-hide_banner", "-nostats", "-v", "info" if scene else "error", "-i", video_path, "-an", *args,
         "-f", "rawvideo", "-pix_fmt", "bgr24", "-"],
        stdout=subprocess.PIPE, stderr=log,
    )
    frame_bytes = bw * bh * 3
    total = max(1, int(meta["duration"] * FPS))
    frames: list[list[list[float]]] = []
    prev: list[tuple[float, np.ndarray]] = []  # (cx, рот) из прошлого сэмпла
    i = 0
    while True:
        buf = proc.stdout.read(frame_bytes)  # type: ignore[union-attr]
        if len(buf) < frame_bytes:
            break
        big = np.frombuffer(buf, np.uint8).reshape(bh, bw, 3)
        _, faces = det.detect(cv2.resize(big, (SMALL_W, h), interpolation=cv2.INTER_AREA))
        cur, cur_mouths = [], []
        for f in faces if faces is not None else []:
            x, y, w, fh, score = f[0], f[1], f[2], f[3], f[14]
            cx = float((x + w / 2) / SMALL_W)
            mouth = _mouth_patch(big, f, k)
            motion = -1.0
            if mouth is not None:
                near = [m for px, m in prev if abs(px - cx) < 0.05]
                if near:
                    motion = float(np.abs(mouth - near[0]).mean())
                cur_mouths.append((cx, mouth))
            cur.append([cx, float((y + fh / 2) / h), float(w / SMALL_W), float(score), motion])
        frames.append(cur)
        prev = cur_mouths
        i += 1
        if i % 25 == 0:
            on_progress(min(i / total, 1.0))
    proc.wait()
    if log is not None:
        log.seek(0)
        text = log.read().decode("utf-8", "replace")
        log.close()
        found = re.findall(r"lavfi\.scd\.score: ([\d.]+), lavfi\.scd\.time: ([\d.]+)", text)
        # время — вниз до миллисекунды: точка перескока не позже первого кадра нового плана
        cuts.extend([math.floor(float(t) * 1000 + 1e-6) / 1000, round(float(s), 1)]  # type: ignore[union-attr]
                    for s, t in found if float(t) > 0.05)
    return frames


def pick_track(frames: list[list[list[float]]]) -> list[list[float] | None]:
    """Одно лицо на сэмпл для «ленивой камеры»: [t, x, y, size] или None."""
    samples: list[list[float] | None] = []
    prev = None
    for i, faces in enumerate(frames):
        pick, best = None, -1e9
        for cx, cy, size, score, _ in faces:
            value = score * (0.5 + size * 4)  # крупнее и увереннее — лучше
            if prev is not None:  # тот же человек, что и секунду назад, важнее
                value -= abs(cx - prev[1]) * 3
            if value > best:
                best, pick = value, [i / FPS, cx, cy, size]
        samples.append(pick)
        if pick:
            prev = pick
    return samples


def detect_track(video_path: str, meta: dict, ffmpeg: str, on_progress=lambda p: None) -> list[list[float] | None]:
    """Для каждого сэмпла: [t, x, y, size] (доли кадра) или None, если лица нет."""
    return pick_track(detect_faces(video_path, meta, ffmpeg, on_progress))


# Версия логики участников: поменяли её — старые проекты не предлагают «экран пополам» по устаревшим данным
PEOPLE_VERSION = 5
TOGETHER_MIN = 0.3  # двое должны быть в кадре вместе хотя бы в 30% моментов, когда виден более редкий из них
SIZE_RATIO_MAX = 2.2  # и лица сопоставимого размера (не человек и его отражение на мониторе за спиной)
PERSON_DX, PERSON_DY = 0.07, 0.09  # насколько далеко от своего места может оказаться лицо того же человека
STILL_MAX = 0.6  # лицо стоит пиксель в пиксель дольше этой доли кадров — картинка, а не человек


def _people(frames: list[list[list[float]]]) -> list[dict]:
    """Постоянные участники: живые люди, которые сидят на своём месте большую часть видео.

    Лица группируем по месту в кадре (x и y). Участник — группа, где:
    • лицо есть хотя бы в четверти видео;
    • в каждый момент там одно лицо (колонка превью или чат с аватарками даёт по нескольку сразу);
    • лицо не скачет по кадру и не меняет размер (превью, картинки и нарезка «реакций» — меняют).
    """
    n = len(frames)
    clusters: list[dict] = []
    for i, fr in enumerate(frames):
        for f in fr:
            cx, cy, size = f[0], f[1], f[2]
            best = None
            for c in clusters:
                if abs(cx - c["x"]) < PERSON_DX and abs(cy - c["y"]) < PERSON_DY:
                    d = abs(cx - c["x"]) + abs(cy - c["y"])
                    if best is None or d < best[0]:
                        best = (d, c)
            if best is None:
                clusters.append({"x": cx, "y": cy, "pts": [(i, cx, cy, size)]})
                continue
            c = best[1]
            c["pts"].append((i, cx, cy, size))
            k = len(c["pts"])
            c["x"] += (cx - c["x"]) / k  # центр группы — среднее, чтобы группа не «уползала»
            c["y"] += (cy - c["y"]) / k
    people = []
    for c in clusters:
        arr = np.array(c["pts"])
        samples = len(set(arr[:, 0].astype(int)))
        if n == 0 or samples < 0.25 * n:  # мелькнул — не участник
            continue
        if len(arr) > 1.2 * samples:  # по нескольку лиц одновременно — это колонка картинок, а не человек
            continue
        size = float(np.median(arr[:, 3]))
        if arr[:, 1].std() > 0.05 or arr[:, 2].std() > 0.06 or arr[:, 3].std() > 0.35 * size:
            continue  # скачет или меняет размер — разные лица на одном месте (превью, нарезка)
        # Живое лицо между кадрами чуть сдвигается (дыхание, камера, дрожание детектора). Картинка, аватарка,
        # превью стоят пиксель в пиксель почти всегда. Мелкое лицо на общем плане 4K (детектор видит его
        # в 20 px) у спокойно сидящего человека стоит на месте в 30–40% кадров — это ещё человек
        steps = np.abs(np.diff(arr[:, 1])) + np.abs(np.diff(arr[:, 2]))
        if len(steps) and float(np.mean(steps < 0.0005)) > STILL_MAX:
            continue
        people.append({"x": float(np.median(arr[:, 1])), "y": float(np.median(arr[:, 2])), "size": size,
                       "_seen": set(arr[:, 0].astype(int).tolist())})
    if len(people) >= 2:
        # «Экран пополам» берёт обоих из одного кадра — значит, в кадре они должны быть одновременно.
        # Один человек в разных местах (смена плана, камера ходит) вместе с собой не встречается никогда
        def together(a: dict, b: dict) -> bool:
            small, big = sorted((a["size"], b["size"]))
            both = len(a["_seen"] & b["_seen"]) / max(min(len(a["_seen"]), len(b["_seen"])), 1)
            return both >= TOGETHER_MIN and big <= SIZE_RATIO_MAX * small

        kept = [p for p in people if any(together(p, q) for q in people if q is not p)]
        people = kept or [max(people, key=lambda p: len(p["_seen"]))]
    for p in people:
        p.pop("_seen", None)
    return sorted(people, key=lambda p: p["x"])


def together_windows(frames: list, people: list[dict], cuts: list | None, min_len: float = 1.0) -> list[list[float]]:
    """Когда двое участников («экран пополам» — первые два) в кадре вместе: окна [начало, конец] времени исходника.
    В монтаже из общего плана и крупных «пополам» — только на общем плане: на крупном по их местам в кадре
    шкаф и полголовы. Пропуски детектора до 0.6 с закрываем (но не через склейку), края — к склейкам рядом."""
    if len(people) < 2:
        return []
    a, b = people[0], people[1]
    near = lambda f, p: abs(f[0] - p["x"]) < PERSON_DX and abs(f[1] - p["y"]) < PERSON_DY  # noqa: E731
    flags = [any(near(f, a) for f in fr) and any(near(f, b) for f in fr) for fr in frames]
    cut_times = sorted(float(t) for t, _ in (cuts or []))
    runs: list[list[float]] = []
    i, n = 0, len(flags)
    while i < n:
        if not flags[i]:
            i += 1
            continue
        j = i
        while j + 1 < n and flags[j + 1]:
            j += 1
        t0, t1 = i / FPS, (j + 1) / FPS
        if runs and t0 - runs[-1][1] <= 0.6 + 1e-6 and not any(runs[-1][1] - 0.1 < c < t0 + 0.1 for c in cut_times):
            runs[-1][1] = t1
        else:
            runs.append([t0, t1])
        i = j + 1

    def snap(t: float) -> float:
        c = min(cut_times, key=lambda c: abs(c - t), default=None)
        return c if c is not None and abs(c - t) <= 0.4 else t

    out = [[round(snap(x), 3), round(snap(y), 3)] for x, y in runs]
    return [w for w in out if w[1] - w[0] >= min_len]


# «Пополам»: окно вокруг участника — не уже SPLIT_MIN_FACES его лиц, и в него не попадает лицо второго
# (край окна — не ближе SPLIT_OTHER его лица от центра второго). Не выходит — двое стоят слишком близко,
# «пополам» показал бы обоих в обеих половинах: тогда обычный кадр, где они и так оба видны
SPLIT_MIN_FACES = 1.8
SPLIT_OTHER = 0.6


def split_apart(a: dict, b: dict, sw: int) -> bool:
    """Двое достаточно далеко друг от друга, чтобы «пополам» показать каждого отдельно. Та же проверка — splitApart() в engine.ts"""
    dx = abs(a["x"] - b["x"]) * sw
    return all(2 * (dx - o["size"] * sw * SPLIT_OTHER) >= p["size"] * sw * SPLIT_MIN_FACES for p, o in ((a, b), (b, a)))


def panel_rect(person: dict, sw: int, sh: int, aspect: float, other: dict | None = None) -> dict:
    """Окно исходника вокруг участника под окно «экрана пополам» с пропорцией aspect (ширина/высота).
    Лицо по центру — над головой остаётся место для хука. other — второй участник: окно сужаем, чтобы его лицо
    в него не попало. Доли кадра. Та же формула — panelRect() в engine.ts."""
    cw = min(max(person["size"] * sw * 3.4, sw * 0.28), sw, sh * aspect)
    if other is not None:
        gap = abs(person["x"] - other["x"]) * sw - other["size"] * sw * SPLIT_OTHER
        cw = min(cw, max(2 * gap, person["size"] * sw * SPLIT_MIN_FACES))
    ch = cw / aspect
    x0 = min(max(person["x"] * sw - cw / 2, 0), sw - cw)
    y0 = min(max(person["y"] * sh - ch * 0.52, 0), sh - ch)
    return {"x": round(x0 / sw, 4), "y": round(y0 / sh, 4), "w": round(cw / sw, 4), "h": round(ch / sh, 4)}


def _panel(person: dict, sw: int, sh: int) -> dict:
    """Окно под половину вертикального кадра 1080×960 (9:8)."""
    return panel_rect(person, sw, sh, 9 / 8)


def track_frac(sw: int, sh: int) -> float:
    """Ширина окна (доля кадра), под которую посчитан путь камеры: вертикальный рилс 9:16."""
    return sh * 9 / 16 / sw if sw / sh > 9 / 16 else 1.0


def retarget(p: float, frac0: float, frac1: float) -> float:
    """Положение окна p (0..1), посчитанное для окна ширины frac0, — для окна ширины frac1 с тем же центром.
    Нужно, когда формат (или «показать больше») делает окно шире, чем при анализе. Та же формула — retarget() в Editor.tsx."""
    lo0, lo1 = frac0 / 2, frac1 / 2
    if 1 - 2 * lo1 <= 1e-6:
        return 0.5
    center = lo0 + p * (1 - 2 * lo0)
    return min(max((center - lo1) / (1 - 2 * lo1), 0.0), 1.0)


def _windows(words: list[dict], duration: float) -> list[tuple[float, float]]:
    """Фразы из расшифровки (пауза > 0.5 с — новая фраза), а без речи — куски по 1.6 с."""
    if not words:
        return [(float(t), float(t) + 1.6) for t in np.arange(0, duration, 1.6)]
    out, a = [], words[0]["start"]
    for w0, w1 in zip(words, words[1:]):
        if w1["start"] - w0["end"] > 0.5:
            out.append((a, w0["end"]))
            a = w1["start"]
    out.append((a, words[-1]["end"]))
    return out


def speaker_path(frames: list, words: list[dict], meta: dict, crop_frac: float) -> dict | None:
    """«Камера за говорящим» для видео, где двое и больше людей.
    Кто говорит — по движению губ во время каждой фразы; камера режет на него склейкой, как на монтаже подкаста.
    None — участник один. points=None — все влезают в один кадр 9:16, оператор не нужен (но «экран пополам» доступен)."""
    people = _people(frames)
    if len(people) < 2:
        return None
    sw, sh = meta["width"], meta["height"]
    for p in people:
        p["panel"] = _panel(p, sw, sh)
    if crop_frac >= 0.999 or people[-1]["x"] - people[0]["x"] < crop_frac * 0.75:
        return {"points": None, "speakers": people}

    n = len(frames)
    motion = np.full((len(people), n), np.nan)
    for i, fr in enumerate(frames):
        for cx, cy, _, _, m in fr:
            if m < 0:
                continue
            j = int(np.argmin([abs(cx - p["x"]) + abs(cy - p["y"]) for p in people]))
            if abs(cx - people[j]["x"]) < PERSON_DX and abs(cy - people[j]["y"]) < PERSON_DY:
                motion[j, i] = m
    # У каждого свой «фон»: мелкое лицо, шум, привычка двигать губами — сравниваем с собственной медианой
    for j in range(len(people)):
        if np.isfinite(motion[j]).any():
            med = float(np.nanmedian(motion[j]))
            if med > 0:
                motion[j] /= med

    shots: list[list] = []  # [начало, кто]
    for a, b in _windows(words, n / FPS):
        i0 = int(a * FPS)
        i1 = max(i0 + 1, int(np.ceil(b * FPS)))
        score = np.array([np.nanmean(r) if np.isfinite(r).any() else -1.0 for r in motion[:, i0:i1]])
        order = np.argsort(score)[::-1]
        if score[order[0]] <= 0 or score[order[0]] < score[order[1]] * 1.15:
            continue  # неясно, кто говорит, — не дёргаем камеру
        who = int(order[0])
        if not shots or shots[-1][1] != who:
            shots.append([max(0.0, a - 0.12), who])
    if not shots:
        return {"points": None, "speakers": people}
    merged = calm_shots(shots, n / FPS)
    lo, hi = crop_frac / 2, 1 - crop_frac / 2
    pos = [(min(max(p["x"], lo), hi) - lo) / ((hi - lo) or 1) for p in people]
    return {
        "points": _shot_points(merged, pos),
        "fy": round(float(np.median([p["y"] for p in people])), 4),
        "speakers": people,
        "shots": [[round(t, 2), w] for t, w in merged],
        "mode": "speaker",
        "v": TRACK_VERSION,
    }


SHOT_MIN = 2.5  # план говорящего не короче 2.5 с: чаще — камера мечется
SHOT_BOUNCE = 4.0  # вставка другого человека короче 4 с между планами одного и того же — не показываем (без пинг-понга)


def calm_shots(shots: list[list], end: float) -> list[list]:
    """Планы [начало, кто] без суеты: короткие реплики («угу», «да») и возвраты туда-обратно убираем —
    остаёмся на том, кто говорит дольше. Повторяем, пока есть что убрать: после склейки двух планов
    в один может появиться новый «пинг-понг»."""
    out = [[float(t), int(w)] for t, w in shots]
    while True:
        out = [s for k, s in enumerate(out) if k == 0 or s[1] != out[k - 1][1]]  # подряд один и тот же — один план
        drop = None
        for k in range(len(out)):
            dur = (out[k + 1][0] if k + 1 < len(out) else end) - out[k][0]
            bounce = 0 < k < len(out) - 1 and out[k - 1][1] == out[k + 1][1] and dur < SHOT_BOUNCE
            if len(out) > 1 and (dur < SHOT_MIN or bounce):
                # самый короткий — первым: длинные планы вокруг него остаются как были
                if drop is None or dur < drop[1]:
                    drop = (k, dur)
        if drop is None:
            break
        k = drop[0]
        if k == 0:
            out[1][0] = out[0][0]  # первый план короткий — с начала показываем следующего
        del out[k]
    if out:
        out[0][0] = 0.0
    return out


def _shot_points(shots: list[list], pos: list[float]) -> list[list[float]]:
    """Планы → точки пути: на смене говорящего кадр перескакивает (склейка, как на монтаже подкаста)."""
    points: list[list[float]] = []
    for t, who in shots:
        if points:
            points.append([round(t - 0.001, 3), points[-1][1]])
        points.append([round(t, 3), round(pos[who], 4)])
    return points


def _median(xs: np.ndarray, k: int = 5) -> np.ndarray:
    pad = k // 2
    padded = np.pad(xs, pad, mode="edge")
    return np.array([np.median(padded[i : i + k]) for i in range(len(xs))])


def _simplify(points: list[tuple[float, float]], tol: float) -> list[tuple[float, float]]:
    """Рамер — Дуглас — Пекер: убираем точки, без которых путь почти не меняется."""
    if len(points) < 3:
        return points
    (t0, p0), (t1, p1) = points[0], points[-1]
    worst, idx = 0.0, 0
    for k in range(1, len(points) - 1):
        t, p = points[k]
        expected = p0 + (p1 - p0) * (t - t0) / ((t1 - t0) or 1)
        if abs(p - expected) > worst:
            worst, idx = abs(p - expected), k
    if worst <= tol:
        return [points[0], points[-1]]
    return _simplify(points[: idx + 1], tol)[:-1] + _simplify(points[idx:], tol)


def thin(points: list[list[float]], limit: int = 300) -> list[list[float]]:
    """Не больше limit точек — для выражения FFmpeg (длина командной строки). Обычному клипу хватает с запасом;
    у очень длинного проезды становятся чуть грубее, склейки остаются склейками."""
    tol = 0.002
    while len(points) > limit:
        points = [[t, v] for t, v in _simplify([(t, v) for t, v in points], tol)]
        tol *= 2
    return points


# ——— Камера за говорящим ———
SEAT_MIN = 8  # «место» в кадре — лицо было там хотя бы в 8 сэмплах, когда в кадре двое и больше
WIN_GAP, WIN_MAX = 0.3, 3.0  # кусок речи для решения: до паузы 0.3 с, конца предложения или 3 с
SPEAK_MARGIN = 1.15  # губы говорящего двигаются заметно больше, чем у соседа, — иначе не уверены, камеру не трогаем
SPEAK_LEAD = 0.12  # склейка на говорящего — чуть раньше его первого слова, как на монтаже


def _seats(frames: list) -> list[dict]:
    """Места, где сидят люди, когда в кадре двое и больше (общие планы): лица группируем по месту.
    У каждого места — своя мера «обычного» движения губ (медиана): мелкое лицо и привычка шевелить губами
    у всех разные, сравниваем каждого с самим собой."""
    seats: list[dict] = []
    for fr in frames:
        if len(fr) < 2:
            continue
        for f in fr:
            cx, cy, m = f[0], f[1], f[4]
            best = min(seats, key=lambda s: abs(cx - s["x"]) + abs(cy - s["y"]), default=None)
            if best is None or abs(cx - best["x"]) >= PERSON_DX or abs(cy - best["y"]) >= PERSON_DY:
                seats.append({"x": cx, "y": cy, "n": 1, "m": [m] if m >= 0 else []})
                continue
            best["n"] += 1
            best["x"] += (cx - best["x"]) / best["n"]
            best["y"] += (cy - best["y"]) / best["n"]
            if m >= 0:
                best["m"].append(m)
    out = [s for s in seats if s["n"] >= SEAT_MIN and len(s["m"]) >= SEAT_MIN // 2]
    for s in out:
        s["norm"] = float(np.median(s["m"])) or 1.0
    return out


def _seat_of(f: list, seats: list[dict], slack: float = 1.0) -> int:
    """Чьё это лицо: номер места или -1."""
    best, idx = None, -1
    for j, s in enumerate(seats):
        dx, dy = abs(f[0] - s["x"]), abs(f[1] - s["y"])
        if dx < PERSON_DX * slack and dy < PERSON_DY * slack and (best is None or dx + dy < best):
            best, idx = dx + dy, j
    return idx


def _speech_windows(words: list[dict], cut_times: list[float]) -> list[tuple[float, float]]:
    """Короткие куски речи, по которым решаем, кто говорит: до паузы, конца предложения или WIN_MAX секунд
    и не через склейку исходника. Реплики идут без пауз — длинная «фраза» захватила бы двоих сразу."""
    ws = sorted((w for w in words if w["end"] > w["start"]), key=lambda w: w["start"])
    out: list[tuple[float, float]] = []
    a = last = None
    for w in ws:
        if a is not None and (w["start"] - last > WIN_GAP or w["start"] - a >= WIN_MAX):
            out.append((a, last))
            a = None
        if a is None:
            a = w["start"]
        last = w["end"]
        if re.search(r"[.!?…]\s*$", w["text"]):
            out.append((a, last))
            a = None
    if a is not None:
        out.append((a, last))
    res = []
    for a, b in out:
        edges = [a] + [c for c in cut_times if a < c < b] + [b]
        res += [(x, y) for x, y in zip(edges, edges[1:]) if y - x >= 0.4]
    return res


def pick_speaker(frames: list, words: list[dict], cuts: list | None) -> tuple[list, list[list], list[list]]:
    """Лицо на сэмпл, как pick_track, но когда в кадре двое и больше — того, кто сейчас говорит.
    Кто говорит — по губам в каждом коротком куске речи; решения внутри плана исходника успокаиваем
    (calm_shots: без «угу»-вставок и пинг-понга). Возвращает (сэмплы, смены говорящего [время, место],
    все планы говорящих [начало, место] — пусто, если выбирать по губам не пришлось ни разу).
    Время смены — начало его фразы: его передаём оператору склейкой, кадр режет точно туда."""
    base = pick_track(frames)
    seats = _seats(frames)
    if len(seats) < 2 or not words:
        return base, [], []
    n = len(frames)
    cut_times = sorted(float(t) for t, _ in (cuts or []))
    decisions: list[list] = []
    for a, b in _speech_windows(words, cut_times):
        i0, i1 = math.ceil(a * FPS), min(n - 1, math.floor(b * FPS))
        if i1 < i0:
            continue
        vals: dict[int, list[float]] = {}
        for i in range(i0, i1 + 1):
            if len(frames[i]) < 2:
                continue  # один в кадре — выбирать не из кого
            for f in frames[i]:
                j = _seat_of(f, seats)
                if j >= 0 and f[4] >= 0:
                    vals.setdefault(j, []).append(f[4] / seats[j]["norm"])
        need = max(2, 0.4 * (i1 - i0 + 1))
        cand = sorted(((float(np.mean(v)), j) for j, v in vals.items() if len(v) >= need), reverse=True)
        if len(cand) < 2 or cand[0][0] < cand[1][0] * SPEAK_MARGIN:
            continue  # неясно, кто говорит, — не дёргаем камеру
        decisions.append([a, cand[0][1]])
    if not decisions:
        return base, [], []
    bounds = [0.0] + cut_times + [n / FPS]
    calm: list[list] = []
    for s0, s1 in zip(bounds, bounds[1:]):
        ds = [[max(t - SPEAK_LEAD, s0) - s0, j] for t, j in decisions if s0 <= t < s1]
        if ds:
            calm += [[round(t + s0, 3), j] for t, j in calm_shots(ds, s1 - s0)]
    out = list(base)
    for i in range(n):
        t = i / FPS
        k = bisect.bisect_right(bounds, t) - 1
        cur = [j for tt, j in calm if bounds[k] <= tt <= t + 1e-6]
        if not cur:
            continue  # в этом плане решений нет — как раньше
        seat = seats[cur[-1]]
        near = [f for f in frames[i] if _seat_of(f, [seat], 1.5) == 0]
        if near:
            f = min(near, key=lambda f: abs(f[0] - seat["x"]) + abs(f[1] - seat["y"]))
            out[i] = [t, f[0], f[1], f[2]]
    # Смены говорящего внутри плана (на склейке исходника кадр и так переставится)
    switches = [[t, j] for k, (t, j) in enumerate(calm)
                if k > 0 and calm[k - 1][1] != j and not any(abs(t - c) < 0.05 for c in cut_times)]
    return out, switches, calm


# Версия пути камеры: поменяли логику — app.py пересчитывает путь старых проектов (детектор заново не гоняем)
TRACK_VERSION = 4
HOLD_ZONE = 0.15  # лицо гуляет ±15% ширины кадра от центра — камера стоит намертво
SAFE_ZONE = 0.3  # дальше лицо уже уходит за край — едем сразу, не дожидаясь паузы
SUSTAIN = 1.0  # лицо вне зоны дольше 1 с — значит, сместилось; короче — жест, поворот головы, сбой детектора
SETTLE = 1.6  # куда ехать — туда, где лицо будет ближайшие 1.6 с (видео известно целиком)
MIN_HOLD = 1.2  # после проезда стоим хотя бы столько: без пинг-понга
REVERSE_GAP = 3.0  # назад, откуда только что приехали, — не раньше чем через 3 с (если лицо не уходит за край)
MOVE_MIN, MOVE_MAX = 0.5, 0.9  # проезд с разгоном и торможением: 0.5 с на короткий, 0.9 с на длинный
MOVE_SMALL = 0.08  # ближе 8% ширины кадра не едем вовсе
WHIP = 1.0  # проезд дальше ширины кадра выглядел бы «вжухом» — вместо него режем
JUMP = 0.2  # перескок лица больше 0.2 ширины исходника — склейка, даже если scdet её не заметил


def _eased(t0: float, p0: float, t1: float, p1: float, px: float) -> list[list[float]]:
    """Плавный проезд p0 → p1 (разгон и торможение по косинусу) — точками, между ними по прямой.
    Точек тем больше, чем длиннее проезд в пикселях готового кадра (px): 6–12 отрезков — скорость
    нарастает ступеньками не больше 2–3 px за кадр, рывка на старте нет."""
    n = min(max(math.ceil(px / 30), 6), 12)
    return [[round(t0 + (t1 - t0) * k / n, 3), round(p0 + (p1 - p0) * (1 - math.cos(math.pi * k / n)) / 2, 4)]
            for k in range(n + 1)]


def _scene_starts(xs: np.ndarray, cuts: list | None, step: float) -> list[tuple[int, float]]:
    """Склейки исходника: (первый сэмпл нового плана, точное время перескока кадра).
    Сильные склейки scdet — всегда. Слабая отметка scdet (наезд монтажёра, похожий план) — склейка, если лицо
    в этот момент перескочило больше чем на step. Перескок лица больше JUMP — склейка и без scdet (время — по сэмплу).
    Сэмпл i — последний кадр исходника до (i + 0.5) / FPS (так отдаёт кадры фильтр fps), поэтому
    склейка в момент t уже видна в сэмпле ceil(t·FPS − 0.5)."""
    marks = sorted((float(t), float(s)) for t, s in (cuts or []))
    out: dict[int, float] = {}
    for t, s in marks:
        if s >= SCENE_HARD:
            out.setdefault(max(1, math.ceil(t * FPS - 0.5 + 1e-6)), t)
    x3, x5 = _median(xs, 3), _median(xs, 5)  # одиночный промах детектора — не склейка
    for k in range(1, len(xs)):
        if any(abs(j - k) <= 1 for j in out):
            continue
        near = [t for t, _ in marks if (k - 1) / FPS + 0.03 < t <= k / FPS + 0.1]
        if near and abs(x3[k] - x3[k - 1]) > step:  # scdet подтверждает — хватит и короткого плана в 2 сэмпла
            out[k] = near[-1]
        elif abs(x5[k] - x5[k - 1]) > JUMP:
            out[k] = k / FPS
    return sorted((k, t) for k, t in out.items() if k < len(xs))


def camera_path(samples: list, crop_frac: float, cuts: list | None = None, hold: float = HOLD_ZONE) -> dict | None:
    """Путь кадра: {"points": [[t, p]...], "fy": высота лица, "v": TRACK_VERSION}. None — лиц нет.
    cuts — склейки исходника [время, сила] от scdet (detect_faces), если есть; hold — удобная зона (доля кадра)."""
    found = [s for s in samples if s]
    if not found or len(found) < max(3, len(samples) * 0.08):
        return None
    fy = float(np.median([s[2] for s in found]))
    if crop_frac >= 0.999:  # вертикальное видео — ехать некуда
        return {"points": [[0.0, 0.5]], "fy": round(fy, 4), "v": TRACK_VERSION}

    # Пропуски: держим последнее известное положение (камера не дёргается, пока лицо потерялось)
    n = len(samples)
    xs = np.empty(n)
    last = found[0][1]
    for k, s in enumerate(samples):
        if s:
            last = s[1]
        xs[k] = last
    w = crop_frac
    lo, hi = w / 2, 1 - w / 2
    # Центр кадра дальше lo/hi не уходит (упирается в край исходника) — там и считаем, где лицо:
    # лицо у самого края исходника двигается, а кадр всё равно стоит
    xs = np.clip(xs, lo, hi)
    zone, safe = hold * w, SAFE_ZONE * w
    sustain = max(1, round(SUSTAIN * FPS))

    def pos(c: float) -> float:
        return round((c - lo) / ((hi - lo) or 1), 4)

    points: list[list[float]] = []
    bounds = [(0, 0.0)] + _scene_starts(xs, cuts, zone) + [(n, n / FPS)]
    c = 0.0
    last_dir, last_end = 0.0, -1e9  # куда и когда закончился прошлый проезд
    for (a, ta), (b, tb) in zip(bounds, bounds[1:]):
        if b <= a:
            continue
        x3 = _median(xs[a:b], 3)  # одиночные выбросы детектора не в счёт
        xr = _median(xs[a:b], 2 * sustain - 1)  # без отлучек короче SUSTAIN — по нему выбираем, где встать

        def target_at(i: int) -> float:
            """Куда встать: туда, где лицо будет ближайшие SETTLE секунд, — но так, чтобы оно и дальше
            как можно дольше оставалось в зоне (лицо качается туда-сюда — встаём посередине, а не гоняемся)."""
            ahead = xr[i : i + round(6 * FPS)]
            j = 1
            while j < len(ahead) and ahead[: j + 1].max() - ahead[: j + 1].min() <= 2 * zone:
                j += 1
            settle = float(np.median(x3[i : i + max(2, round(SETTLE * FPS))]))
            return float(min(max(settle, ahead[:j].max() - zone), ahead[:j].min() + zone))

        # Начало плана. На склейке кадр перескакивает, только если лицо вне зоны
        # или само лицо сменило место (новый план того же человека) — иначе склейка в контенте за спиной
        # (запись экрана, вставка) дёрнула бы неподвижного человека
        target = target_at(0)
        if not points:
            c = target
            points.append([0.0, pos(c)])
        else:
            before = float(np.median(xs[max(0, a - 3) : a]))
            jumped = abs(float(np.median(xs[a : a + 3])) - before) > 0.04 * w
            if abs(target - c) > zone or (jumped and abs(target - c) > 0.03 * w):
                # проезд, не доехавший до склейки, обрываем там, где его застала склейка
                at = round(position_at(ta - 0.001, points), 4)
                points = [p for p in points if p[0] < ta - 0.001]
                points += [[round(ta - 0.001, 3), at], [round(ta, 3), pos(target)]]
                c, last_dir = target, 0.0
        free = ta  # раньше этого времени новый проезд не начинаем
        k = 0
        while k < b - a:
            t = (a + k) / FPS
            # «Надолго»: лицо вне зоны все ближайшие SUSTAIN секунд (до склейки их должно хватить)
            away = k + sustain <= b - a and all(abs(v - c) > zone for v in x3[k : k + sustain])
            danger = k + 2 <= b - a and all(abs(v - c) > safe for v in x3[k : k + 2])  # почти за краем — хватит 0.4 с
            if not (danger or (away and t >= free)):
                k += 1
                continue
            target = target_at(k)
            d = target - c
            # Обратно туда, откуда только что приехали, — не сразу: так камера не качается за лицом
            back = d * last_dir < 0 and t - last_end < REVERSE_GAP
            t0 = max(t - 0.1, points[-1][0], 0.0 if danger else free)
            # подвинуться чуть-чуть — та же дрожь; перед самой склейкой не едем — склейка и так переставит кадр
            if abs(d) < MOVE_SMALL * w or (back and not danger) or (b < n and tb - t0 < MOVE_MIN + 0.1):
                k += 1
                continue
            if abs(d) > WHIP * w:
                points += [[round(t0, 3), pos(c)], [round(t0 + 0.001, 3), pos(target)]]
                t1 = t0
            else:
                t1 = t0 + min(max(MOVE_MIN + 0.5 * abs(d) / w, MOVE_MIN), MOVE_MAX)
                moved = _eased(t0, pos(c), t1, pos(target), abs(d) / w * 1080)
                points += moved[1:] if points[-1][0] >= moved[0][0] else moved
            c, last_dir, last_end = target, math.copysign(1.0, d), t1
            free = t1 + MIN_HOLD
            k = max(k + 1, math.ceil(t1 * FPS) - a)  # пока едем, лицо не проверяем
    # Точка между двумя такими же — лишняя (кадр стоит и так)
    slim: list[list[float]] = []
    for k, p in enumerate(points):
        if 0 < k < len(points) - 1 and p[1] == slim[-1][1] == points[k + 1][1]:
            continue
        slim.append(p)
    if len(slim) == 1:  # весь ролик кадр стоит — путь всё равно путь (render.py и превью ведут кадр по нему)
        slim.append([round(n / FPS, 3), slim[0][1]])
    return {"points": slim, "fy": round(fy, 4), "v": TRACK_VERSION}


# Прежний путь сглажен и отстаёт от лица (догоняет его ~1 с): смотрим по нему на секунду вперёд.
# Зона — та же, что у нового пути: уже (0.12) — на 0a67b8156719 лишний проезд, а лицо к центру ближе не становится
RECALM_ZONE, RECALM_LEAD = HOLD_ZONE, 1.0


def recalm(track: dict | None, crop_frac: float, duration: float) -> dict | None:
    """Путь, посчитанный прежней логикой, — заново, «спокойным оператором». Для проектов, где сырых лиц
    не сохранили: прежний путь и есть сглаженное положение лица, а его склейки — склейки исходника.
    Детектор заново не гоняем — пересчёт мгновенный, превью и рилс получают один и тот же путь."""
    if not track or track.get("v") == TRACK_VERSION:
        return track
    pts = track.get("points") or []
    out = {**track, "v": TRACK_VERSION}
    if len(pts) < 2:
        return out
    if track.get("mode") == "speaker":
        shots = track.get("shots") or []
        if not shots:
            return out
        spot = {}  # где стоял кадр на каждом участнике
        for t, who in shots:
            # shots хранятся с точностью 0.01 с, а перескок в points — 0.001: смотрим на 0.01 с позже — уже после
            # перескока (план до следующего — не короче 1.4 с), иначе участнику достался бы кадр предыдущего
            spot.setdefault(int(who), position_at(float(t) + 0.01, pts))
        merged = calm_shots(shots, duration)
        pos = [spot.get(k, 0.5) for k in range(max(spot) + 1)]
        return {**out, "points": _shot_points(merged, pos), "shots": [[round(t, 2), w] for t, w in merged]}
    lo, hi = crop_frac / 2, 1 - crop_frac / 2
    cuts = [[t1, 99.0] for (t0, _), (t1, _) in zip(pts, pts[1:]) if t1 - t0 <= 0.0015]

    def ahead(t: float) -> float:  # где прежний кадр будет через RECALM_LEAD — но не через склейку
        nxt = [c for c, _ in cuts if t < c <= t + RECALM_LEAD]
        return position_at(nxt[0] - 0.001 if nxt else t + RECALM_LEAD, pts)

    samples = [[k / FPS, lo + ahead(k / FPS) * (hi - lo), track.get("fy", 0.4), 0.0] for k in range(int(duration * FPS) + 1)]
    fresh = camera_path(samples, crop_frac, cuts, hold=RECALM_ZONE)
    return {**out, "points": fresh["points"]} if fresh else out


def position_at(t: float, points: list[list[float]]) -> float:
    if t <= points[0][0]:
        return points[0][1]
    for (t0, p0), (t1, p1) in zip(points, points[1:]):
        if t < t1:
            return p0 + (p1 - p0) * (t - t0) / ((t1 - t0) or 1)
    return points[-1][1]


def position_expr(points_out: list[list[float]]) -> str:
    """Положение кадра (0..1) выражением FFmpeg от t — время уже в шкале готового рилса."""
    if not points_out:
        return "0.5"
    if len(points_out) == 1:
        return f"{points_out[0][1]:.4f}"
    parts = [f"lt(t,{points_out[0][0]:.3f})*{points_out[0][1]:.4f}"]
    for (t0, p0), (t1, p1) in zip(points_out, points_out[1:]):
        if t1 - t0 <= 1e-4:
            continue
        parts.append(f"gte(t,{t0:.3f})*lt(t,{t1:.3f})*({p0:.4f}+{p1 - p0:.4f}*(t-{t0:.3f})/{t1 - t0:.3f})")
    parts.append(f"gte(t,{points_out[-1][0]:.3f})*{points_out[-1][1]:.4f}")
    return "+".join(parts)
