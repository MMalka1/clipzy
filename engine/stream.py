"""Стрим-режим: длинная запись игрового стрима (до 4 часов) → 10 самых ярких моментов.

Чем стрим отличается от подкаста или интервью:
— сильный момент на стриме — не только законченная мысль, но и всплеск: крик, смех, взрыв в игре, ярость стримера.
  hype_curve считает громкость по секундам относительно соседних минут; нейросеть видит пометки «!!»/«!» на громких
  фразах и строки «(громкий момент без слов)» там, где никто ничего не сказал (stream_lines → highlights_llm,
  mode="stream"). Нейросеть недоступна — fallback_highlights берёт самые громкие всплески;
— лица не отслеживаются по всему ролику (4 часа по 5 кадров в секунду — слишком долго): вебкамеру ищем по SAMPLES
  кадрам вразброс (find_facecam) — у стримера она весь стрим стоит в одном месте;
— вертикальный ролик: сверху вебка (STREAM_TOP высоты кадра), снизу игра по центру (stream_panels ≡ streamPanels()
  в engine.ts сайта). Вебки нет — сайт ставит обычный кадр «целиком» на размытом фоне.
Громкость читается кусками по минуте: wav 4-часового стрима целиком в память не помещается.
"""
import math
import subprocess
import wave

import cv2
import numpy as np

import face_track
from highlights import split_sentences

STREAM_TOP = 0.4  # доля высоты вертикального ролика под вебку
CLIPS = 10
MIN_LEN, MAX_LEN = 15, 60
SAMPLES = 40  # кадров для поиска вебки
HYPE_LOUD, HYPE_VERY = 2.0, 3.0  # всплеск громкости в «сигмах» над фоном соседних минут
SILENT_TAG = "(громкий момент без слов)"
CAM_FACES_W, CAM_FACES_H = 5.0, 2.2  # рамка вебки — во столько раз шире и выше лица
CAM_INSET = 0.92  # вебку вырезаем чуть внутри рамки: рамка — оценка, край игры в окно вебки попадать не должен
HOOK_GAP = 132  # хук в стрим-раскладке — на игре, под субтитрами на стыке (px от стыка)


# ——— громкость ———
def loudness(wav_path: str, hop: float = 1.0) -> np.ndarray:
    """Громкость (дБ) по окнам hop секунд; файл читается кусками по минуте."""
    out: list[np.ndarray] = []
    with wave.open(wav_path, "rb") as w:
        sr = w.getframerate()
        step = max(1, int(sr * hop))
        block = step * max(1, int(60 / hop))
        rest = np.zeros(0, dtype=np.float32)
        while True:
            raw = w.readframes(block)
            if not raw:
                break
            data = np.concatenate([rest, np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768])
            n = len(data) // step
            if n:
                frames = data[: n * step].reshape(n, step)
                out.append(20 * np.log10(np.sqrt((frames**2).mean(axis=1)) + 1e-5))
            rest = data[n * step:]
    return np.concatenate(out) if out else np.zeros(1)


def hype_curve(wav_path: str) -> np.ndarray:
    """Всплески по секундам: насколько громче фона соседних пяти минут (в разбросах). Тихий стрим и громкий — одна шкала."""
    db = loudness(wav_path, 1.0)
    if len(db) < 10:
        return np.zeros(len(db))
    win = min(301, len(db) // 2 * 2 - 1 if len(db) % 2 == 0 else len(db))
    pad = np.pad(db, (win // 2, win // 2), mode="edge")
    view = np.lib.stride_tricks.sliding_window_view(pad, win)
    base = np.median(view, axis=1)
    dev = db - base
    spread = max(float(np.median(np.abs(dev))) * 1.4826, 3.0)  # MAD → сигма; не меньше 3 дБ — тишина не раздувает шум
    return np.clip(dev / spread, -5, 10)


def _peak(hype: np.ndarray, a: float, b: float) -> float:
    i, j = max(0, int(a)), min(len(hype), int(math.ceil(b)) + 1)
    return float(hype[i:j].max()) if j > i else 0.0


# ——— строки для нейросети ———
def stream_lines(words: list[dict], hype: np.ndarray) -> tuple[list[dict], list[str]]:
    """Фразы расшифровки + «громкие моменты без слов», по времени. Возвращает (фразы, приставки-пометки)."""
    sentences = [dict(s) for s in split_sentences(words)] if words else []
    taken = np.zeros(len(hype), dtype=bool)
    for s in sentences:
        taken[max(0, int(s["start"]) - 2): int(s["end"]) + 3] = True
    # секунды-всплески без речи рядом → отдельные события (соседние всплески в пределах 3 с — одно событие)
    silent: list[dict] = []
    for t in np.where((hype >= HYPE_VERY) & ~taken)[0]:
        if silent and t - silent[-1]["end"] <= 3:
            silent[-1]["end"] = float(t + 1)
        else:
            silent.append({"start": float(t), "end": float(t + 1), "text": SILENT_TAG, "words": []})
    lines = sorted(sentences + silent, key=lambda s: s["start"])
    marks = []
    for s in lines:
        p = _peak(hype, s["start"], s["end"])
        marks.append("!! " if p >= HYPE_VERY else "! " if p >= HYPE_LOUD else "")
    return lines, marks


# ——— запасной выбор: самые громкие всплески ———
def fallback_highlights(words: list[dict], hype: np.ndarray, duration: float, limit: int = CLIPS) -> list[dict]:
    """Без нейросети: всплески громкости не ближе 90 с друг к другу; кусок — с подводкой до всплеска и реакцией после,
    края — по границам фраз"""
    sentences = split_sentences(words) if words else []
    order = np.argsort(-hype)
    peaks: list[int] = []
    for t in order:
        if hype[t] < HYPE_LOUD or len(peaks) >= limit:
            break
        if all(abs(int(t) - p) >= 90 for p in peaks):
            peaks.append(int(t))
    clips = []
    for k, t in enumerate(peaks):
        start, end = max(0.0, t - 14.0), min(duration, t + 12.0)
        for s in sentences:  # начало — с начала фразы, конец — с концом фразы (если не слишком далеко)
            if s["start"] <= start < s["end"] and start - s["start"] < 8:
                start = s["start"]
            if s["start"] < end <= s["end"] and s["end"] - end < 8:
                end = s["end"]
        end = max(end, min(duration, start + MIN_LEN))
        near = [s for s in sentences if s["start"] <= t + 6 and s["end"] >= t - 6]
        title = " ".join((near[0]["text"] if near else "").split()[:8]).strip(" .,") or f"Момент {int(t // 60):02d}:{int(t % 60):02d}"
        clips.append({"id": k, "start": round(start, 2), "end": round(end, 2), "title": title,
                      "score": int(min(99, 60 + hype[t] * 6)), "ai": False})
    clips.sort(key=lambda c: c["start"])
    for k, c in enumerate(sorted(clips, key=lambda c: -c["score"])):
        c["id"] = k
    return sorted(clips, key=lambda c: c["id"])


# ——— вебкамера ———
def _grab(ffmpeg: str, path: str, t: float, w: int, h: int) -> np.ndarray | None:
    try:
        raw = subprocess.run(
            [ffmpeg, "-v", "error", "-ss", f"{t:.2f}", "-i", path, "-frames:v", "1", "-vf", f"scale={w}:{h}",
             "-f", "rawvideo", "-pix_fmt", "bgr24", "-"],
            capture_output=True, timeout=30, check=False,
        ).stdout
    except (subprocess.SubprocessError, OSError):
        return None
    return np.frombuffer(raw, np.uint8).reshape(h, w, 3) if len(raw) == w * h * 3 else None


def find_facecam(path: str, meta: dict, ffmpeg: str, samples: int = SAMPLES) -> dict | None:
    """Вебка стримера: лицо, которое в большинстве кадров стоит на одном месте и занимает немного места
    (во весь кадр — это не вебка поверх игры, а «просто общение»). Возвращает окно вебки (доли кадра)
    {x, y, w, h} и лицо [cx, cy, size] — или None."""
    sw, sh, dur = meta["width"], meta["height"], float(meta.get("duration") or 0)
    if not dur or not sw or not sh:
        return None
    w = 640
    h = max(2, int(round(w * sh / sw / 2)) * 2)
    det = cv2.FaceDetectorYN.create(face_track.MODEL, "", (w, h), score_threshold=0.6, nms_threshold=0.3, top_k=10)
    seen: list[list[float]] = []  # [cx, cy, fw, fh] в долях кадра
    used = 0
    for t in np.linspace(dur * 0.04, dur * 0.96, samples):
        img = _grab(ffmpeg, path, float(t), w, h)
        if img is None:
            continue
        used += 1
        _, faces = det.detect(img)
        for f in faces if faces is not None else []:
            seen.append([float((f[0] + f[2] / 2) / w), float((f[1] + f[3] / 2) / h), float(f[2] / w), float(f[3] / h)])
    if used < samples // 3 or not seen:
        return None
    # группы — по месту в кадре; вебка — самая частая группа
    groups: list[list[list[float]]] = []
    for s in seen:
        g = next((g for g in groups if abs(g[0][0] - s[0]) < 0.05 and abs(g[0][1] - s[1]) < 0.06), None)
        if g is None:
            groups.append([s])
        else:
            g.append(s)
    best = max(groups, key=len)
    if len(best) < used * 0.35:
        return None
    cx, cy, fw, fh = (float(np.median([s[i] for s in best])) for i in range(4))
    if fw > 0.2:  # лицо крупное — это не вебка в углу, а камера во весь кадр
        return None
    # Рамка вебки по лицу: у типичной вебки в углу лицо — около пятой части ширины и чуть меньше половины высоты,
    # голова чуть выше середины. Рамка нужна, чтобы вырезать вебку внутри неё и отодвинуть от неё окно игры
    ww, hh = min(fw * CAM_FACES_W, 1.0), min(fh * CAM_FACES_H, 1.0)
    x0 = min(max(cx - ww / 2, 0.0), 1.0 - ww)
    y0 = min(max(cy - hh * 0.45, 0.0), 1.0 - hh)
    return {"x": round(x0, 4), "y": round(y0, 4), "w": round(ww, 4), "h": round(hh, 4),
            "face": [round(cx, 4), round(cy, 4), round(fw, 4)]}


def stream_panels(facecam: dict, sw: int, sh: int, ow: int, oh: int) -> tuple[int, list[dict]]:
    """Вертикаль «вебка сверху, игра снизу»: высота верхнего окна и окна исходника (доли кадра) —
    вебка (самое большое окно под пропорцию внутри её рамки), игра во всю высоту по центру, но мимо вебки.
    ≡ streamPanels() в engine.ts"""
    top_h = int(oh * STREAM_TOP) // 2 * 2
    bot_h = oh - top_h

    def fit(cx: float, cy: float, cw: float, ch: float, aspect: float) -> dict:
        if cw / ch < aspect:
            cw = ch * aspect
        else:
            ch = cw / aspect
        k = min(1.0, sw / cw, sh / ch)  # не больше кадра — с той же пропорцией
        cw, ch = cw * k, ch * k
        x0 = min(max(cx - cw / 2, 0), sw - cw)
        y0 = min(max(cy - ch / 2, 0), sh - ch)
        return {"x": round(x0 / sw, 4), "y": round(y0 / sh, 4), "w": round(cw / sw, 4), "h": round(ch / sh, 4)}

    def inside(cx: float, cy: float, cw: float, ch: float, aspect: float) -> dict:
        """Самое большое окно пропорции aspect внутри рамки cw×ch (с центром в её центре)"""
        if cw / ch > aspect:
            cw = ch * aspect
        else:
            ch = cw / aspect
        return fit(cx, cy, cw, ch, aspect)

    fx, fy, fw_, fh_ = facecam["x"] * sw, facecam["y"] * sh, facecam["w"] * sw, facecam["h"] * sh
    cam = inside(fx + fw_ / 2, fy + fh_ / 2, fw_ * CAM_INSET, fh_ * CAM_INSET, ow / top_h)
    # Игра — по центру во всю высоту; если туда попадает вебка (она стоит сбоку), окно отодвигаем от неё
    game = fit(sw / 2, sh / 2, sw, sh, ow / bot_h)
    gx, gw = game["x"] * sw, game["w"] * sw
    if fx < gx + gw and fx + fw_ > gx:  # пересекаются по ширине
        if fx + fw_ / 2 < sw / 2:  # вебка слева — окно вправо, за её правый край
            gx = min(fx + fw_, sw - gw)
        else:  # справа — влево, до её левого края
            gx = max(fx - gw, 0.0)
        game["x"] = round(gx / sw, 4)
    return top_h, [cam, game]
