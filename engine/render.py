"""Сборка готового рилса 1080×1920 через FFmpeg."""

import glob
import json
import math
import os
import re
import shutil
import subprocess
from functools import lru_cache

import numpy as np

import audio_fx
import broll
import edit_plan
import face_track
import overlays_render
import sfx_kit
import sfx_logic
import stock
import stream
from emoji_map import phrase_emoji
from captions_render import (H, W, callout_center, canvas_of, region_h, region_top, render_callout_frames,
                             render_caption, render_endcard_frames, render_hook, render_hook_cinema_frames)


BRAND = os.path.join(os.path.dirname(os.path.abspath(__file__)), "brand")
COLD_MIN = 0.5  # от тизера после вырезов должно остаться хотя бы столько — иначе это вспышка, а не тизер
# Вспышка на переходе из тизера в клип: 3 кадра разгорается, ярче всего — на первом кадре клипа, гаснет за 0.2 с
FLASH_IN, FLASH_OUT = 0.1, 0.2
SPEED_MAX = 1.5
CLEAN_TARGET = -16.0  # громкость голоса после очистки, LUFS (как у подкастов: музыка и эффекты ложатся сверху)
CLEAN_MAKEUP = 3.0  # столько громкости (дБ) снимает мягкое сжатие с речи, выровненной до CLEAN_TARGET, — возвращаем


# ——— FFmpeg ———
@lru_cache(maxsize=4)
def tool(name: str) -> str:
    found = shutil.which(name)
    if found:
        return found
    winget = os.path.join(os.environ.get("LOCALAPPDATA", ""), "Microsoft", "WinGet")
    candidates = [os.path.join(winget, "Links", name + ".exe")]
    candidates += sorted(glob.glob(os.path.join(winget, "Packages", "Gyan.FFmpeg*", "*", "bin", name + ".exe")))
    for c in candidates:
        if os.path.exists(c):
            return c
    raise RuntimeError(f"{name} не найден — установите FFmpeg")


# ——— Что пускаем в FFmpeg ———
# FFmpeg определяет формат по содержимому, а не по имени. Файл «video.mp4», внутри которого плейлист HLS
# («#EXTM3U» и пути), заставил бы его открыть чужие файлы на сервере («../другой_проект/source.mp4») или сходить
# по ссылкам из плейлиста (SSRF). FFmpeg из Ubuntu узнаёт плейлист при любом расширении. Поэтому каждый чужой файл
# (загрузка, видео по ссылке, своя музыка, стоковая вставка) до любой обработки проходит check_media: в начале
# файла не текст, а сам ffprobe открывает его только разрешёнными контейнерами и только с диска
VIDEO_DEMUXERS = "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpegts,flv,asf,mpeg"
AUDIO_DEMUXERS = "mp3,wav,aac,ogg,flac,mov,mp4,m4a,3gp,3g2,mj2,matroska,webm"
_TEXT_HEADS = (b"#EXTM3U", b"#EXT", b"ffconcat", b"file ", b"<", b"#!", b"{", b"[")


def check_media(path: str, kind: str = "video") -> None:
    """Настоящее видео (kind="audio" — аудио) разрешённого контейнера, иначе ValueError."""
    with open(path, "rb") as f:
        head = f.read(256).lstrip(b"\xef\xbb\xbf \t\r\n")
    if not head or head.startswith(_TEXT_HEADS):
        raise ValueError("not a media file")
    r = subprocess.run(
        [tool("ffprobe"), "-v", "error", "-protocol_whitelist", "file",
         "-format_whitelist", VIDEO_DEMUXERS if kind == "video" else AUDIO_DEMUXERS,
         "-show_entries", "stream=codec_type", "-of", "json", path],
        capture_output=True, text=True, timeout=120,
    )
    if r.returncode != 0:
        raise ValueError("not a media file")
    types = {s.get("codec_type") for s in json.loads(r.stdout or "{}").get("streams", [])}
    if ("video" if kind == "video" else "audio") not in types:
        raise ValueError("no " + kind + " stream")


def media_ok(path: str, kind: str = "video") -> bool:
    try:
        check_media(path, kind)
        return True
    except (OSError, ValueError, subprocess.SubprocessError):
        return False


def probe(path: str) -> dict:
    out = subprocess.run(
        [tool("ffprobe"), "-v", "error", "-show_entries",
         "stream=codec_type,width,height,r_frame_rate:stream_side_data=rotation:format=duration",
         "-of", "json", path],
        capture_output=True, text=True, check=True,
    ).stdout
    info = json.loads(out)
    video = next((s for s in info["streams"] if s["codec_type"] == "video"), None)
    if not video:
        raise RuntimeError("В файле нет видеодорожки")
    w, h = int(video["width"]), int(video["height"])
    rotation = next((abs(int(sd.get("rotation", 0))) for sd in video.get("side_data_list", [])), 0)
    if rotation in (90, 270):  # вертикальное видео с телефона
        w, h = h, w
    return {
        "duration": float(info["format"].get("duration", 0)),
        "width": w,
        "height": h,
        "has_audio": any(s["codec_type"] == "audio" for s in info["streams"]),
    }


def extract_audio(src: str, wav: str, clean: bool = False):
    """Моно 16 кГц. clean=True — версия для распознавания: без гула, с мягким шумодавом и выровненной громкостью."""
    # highpass — гул и стук по столу; afftdn — ровный шум (кулер, улица); dynaudnorm — тихий микрофон и дальний гость
    af = ["-af", "highpass=f=70,afftdn=nf=-25:tn=1,dynaudnorm=f=250:g=15:p=0.9:m=12"] if clean else []
    subprocess.run(
        [tool("ffmpeg"), "-y", "-v", "error", "-i", src, "-vn", *af, "-ac", "1", "-ar", "16000", "-f", "wav", wav],
        check=True,
    )


_nvenc: bool | None = None


def has_nvenc() -> bool:
    global _nvenc
    if os.environ.get("CLIPZY_DEVICE") == "cpu":
        return False  # FFmpeg из Ubuntu знает h264_nvenc, но видеокарты нет — каждая попытка стоит времени
    if _nvenc is None:
        out = subprocess.run([tool("ffmpeg"), "-hide_banner", "-encoders"], capture_output=True, text=True).stdout
        _nvenc = "h264_nvenc" in out
    return _nvenc


_limiter: str | None = None


def limiter() -> str:
    """Лимитер на −1 dBFS. У alimiter по умолчанию включён «авто-уровень» (level) — он снова тянет пики к 0 dBFS;
    выключаем его, если FFmpeg знает эту опцию (в старых сборках её нет)."""
    global _limiter
    if _limiter is None:
        out = subprocess.run([tool("ffmpeg"), "-hide_banner", "-h", "filter=alimiter"], capture_output=True, text=True).stdout
        _limiter = "alimiter=limit=0.891:latency=1" + (":level=false" if "auto level" in out else "")
    return _limiter


# ——— время ———
def clip_cuts(cuts: list | None, start: float, end: float) -> list[tuple[float, float]]:
    """Куски, которые человек вырезал сам: только внутри клипа, по порядку, наложенные и стыкующиеся — одним куском.
    Короче 0.05 с не считаем: такой вырез не слышен, а склейка на нём лишняя. Та же обработка — в Editor.tsx."""
    out: list[tuple[float, float]] = []
    for a, b in sorted((max(float(a), start), min(float(b), end)) for a, b in cuts or []
                       if math.isfinite(float(a)) and math.isfinite(float(b))):
        if b <= a:
            continue  # целиком за границами клипа
        if out and a <= out[-1][1]:
            out[-1] = (out[-1][0], max(out[-1][1], b))
        else:
            out.append((a, b))
    return [(a, b) for a, b in out if b - a >= 0.05]


def keep_intervals(words: list[dict], start: float, end: float, remove_pauses: bool, remove_fillers: bool = False,
                   min_gap: float = 0.45, pad: float = 0.12, manual: list[dict] | None = None,
                   cuts: list | None = None, sound: list | None = None) -> list[tuple[float, float]]:
    """Какие куски исходника оставить: выкидываем тишину длиннее min_gap, слова-паразиты и то, что человек вырезал
    сам (cuts — пары [начало, конец] в секундах исходника). manual — слова из субтитров, которые человек вписал сам
    (распознавание их пропустило): это речь — не паразиты, и кусок под ними как тишину не режем.
    sound — где между словами звучит не тишина (audio_fx.sound_gaps: музыка, зал): такую «паузу» не режем.
    Та же логика — keepIntervals() в Editor.tsx."""
    # Пометки считаем по всему ролику: «ну» в начале клипа — паразит, только если он и в ролике после паузы.
    # Только по распознанным словам — как пометки filler в редакторе: вписанное рядом слово их не меняет
    all_flags = audio_fx.mark_fillers(words) if remove_fillers else [False] * len(words)
    pairs = [(w, f) for w, f in zip(words, all_flags) if w["end"] > start and w["start"] < end]
    hand = [(w, False) for w in manual or [] if w["end"] > start and w["start"] < end]
    if hand:
        # Вписанное слово ложится поверх распознанных или в дыру между ними — общий список по началу
        pairs = sorted(pairs + hand, key=lambda p: p[0]["start"])
    ws = [w for w, _ in pairs]
    flags = [f for _, f in pairs]
    keep = [w for w, f in pairs if not f]
    if not keep or (not remove_pauses and not any(flags)):
        spans = [(start, end)]
    else:
        fillers = [w for w, f in zip(ws, flags) if f]

        def noisy(x: float, y: float) -> bool:
            """В «паузе» [x, y] играет музыка или шумит зал (хотя бы 40% времени) — это не тишина, её не режем"""
            if not sound or y - x <= 0.05:
                return False
            return sum(max(0.0, min(y, b) - max(x, a)) for a, b in sound) >= 0.4 * (y - x)

        # До первого слова: паразит — режем как раньше, тишину — тоже, а музыку оставляем
        lead = flags[0] or (remove_pauses and not noisy(start, keep[0]["start"] - pad))
        a = max(start, keep[0]["start"] - (pad if remove_pauses else 0.04)) if lead else start
        spans = []
        reach = -math.inf  # докуда уже звучит речь
        for cur, nxt in zip(keep, keep[1:]):
            # С вписанными словами отрезки речи накладываются (длинное вписанное слово накрывает распознанные) —
            # паузу меряем от самого дальнего конца речи, иначе резали бы посреди слова. Без них — как раньше
            reach = max(reach, cur["end"]) if hand else cur["end"]
            if any(reach <= f["start"] < nxt["start"] for f in fillers):
                cut = (reach + 0.04, nxt["start"] - 0.04)  # паразит — режем вплотную
            elif remove_pauses and nxt["start"] - reach > min_gap and not noisy(reach + pad, nxt["start"] - pad):
                cut = (reach + pad, nxt["start"] - pad)
            else:
                continue
            if cut[1] - cut[0] > 0.05:
                spans.append((a, cut[0]))
                a = cut[1]
        last = max(w["end"] for w in keep) if hand else keep[-1]["end"]
        trail = flags[-1] or (remove_pauses and not noisy(last + pad + 0.15, end))
        spans.append((a, min(end, last + (pad + 0.15 if remove_pauses else 0.08)) if trail else end))
        spans = [(round(x, 3), round(y, 3)) for x, y in spans if y - x > 0.05]

    cuts = clip_cuts(cuts, start, end)
    if not cuts:
        return spans

    def minus(parts):
        out = []
        for a, b in parts:
            for c0, c1 in cuts:
                if c1 <= a or c0 >= b:
                    continue
                if c0 > a:
                    out.append((a, c0))
                a = max(a, c1)
            if b > a:
                out.append((a, b))
        return [(round(x, 3), round(y, 3)) for x, y in out if y - x > 0.05]

    # Вырезали всю речь, а осталась тишина — оставляем её как есть: пустой клип не собрать
    return minus(spans) or minus([(start, end)])


def inside(t: float, intervals) -> bool:
    return any(a <= t <= b for a, b in intervals)


def map_time(t: float, intervals) -> float:
    acc = 0.0
    for a, b in intervals:
        if t < a:
            return acc
        if t <= b:
            return acc + (t - a)
        acc += b - a
    return acc


def cold_open_parts(cold, intervals) -> list[tuple[float, float]]:
    """Тизер в начале (coldOpen — [начало, конец] в секундах исходника): те его куски, что остались в клипе.
    Вырезанное (паузы, паразиты, вырезы человека) в тизер не попадает: он повторяет ровно то, что потом будет
    в клипе. [] — тизера нет или от него почти ничего не осталось (create_render такое не пропускает)."""
    if not cold:
        return []
    c0, c1 = float(cold[0]), float(cold[1])
    if not (math.isfinite(c0) and math.isfinite(c1)) or c1 <= c0:
        return []
    parts = [(round(max(a, c0), 3), round(min(b, c1), 3)) for a, b in intervals if min(b, c1) - max(a, c0) > 0.05]
    return parts if sum(b - a for a, b in parts) >= COLD_MIN else []


def replay_expr(expr: str, replay: tuple[float, float] | None) -> str:
    """Выражение FFmpeg от t в шкале клипа → для ролика с тизером длиной tc. Тизер (t < tc) повторяет клип
    с момента d — тот же наезд и то же положение камеры, что будут в клипе; дальше клип, сдвинутый на tc.
    Время кладём в регистр 1: регистр 0 заняты выражения кропа (st(0, …)). Без тизера — выражение как есть."""
    if not replay:
        return expr
    d, tc = replay
    body = re.sub(r"(?<![A-Za-z_])t(?![A-Za-z_(])", "ld(1)", expr)
    return f"st(1,if(lt(t,{tc:.4f}),t+{d:.4f},t-{tc:.4f}));{body}"


def clip_speed(req: dict) -> float:
    """Ускорение готового клипа: 1–1.5 (на сайте шаг 0.05). Всё собирается как обычно, ускоряется собранный клип
    целиком — субтитры, звуки и наезды остаются на своих словах; концовка-логотип не ускоряется."""
    try:
        s = float(req.get("speed") or 1.0)
    except (TypeError, ValueError):
        return 1.0
    if not math.isfinite(s) or s < 1.0005:
        return 1.0
    return round(min(s, SPEED_MAX), 4)


def overlay_windows(ov: dict, start: float, end: float, intervals,
                    replay: tuple[float, float] | None) -> list[tuple[float, float]]:
    """Когда элемент поверх видео на экране — в шкале собранного ролика (до ускорения): пока время исходника внутри
    [start, end] элемента и не вырезано. В тизере — там же, где в клипе (тот же кадр); в клипе — со сдвигом на тизер."""
    s, e = max(float(ov["start"]), start), min(float(ov["end"]), end)
    if e <= s:
        return []
    a, b = map_time(s, intervals), map_time(e, intervals)
    if b - a < 0.02:  # меньше кадра — или весь элемент попал в вырезанное
        return []
    out = []
    if replay:
        d, tc = replay
        ta, tb = max(a, d) - d, min(b, d + tc) - d
        if tb - ta >= 0.02:
            out.append((ta, tb))
        a, b = a + tc, b + tc
    out.append((a, b))
    return out


def video_clock(src: str, intervals, audio: bool, fps: int = 30):
    """Где кадры исходника оказываются в готовом рилсе — с точностью до кадра. None — не вышло (тогда map_time).
    map_time — время звука, а картинка от него на кадр-другой отходит: trim начинает кусок с первого кадра не раньше
    границы (setpts=PTS-STARTPTS), concat ставит следующий кусок туда, где кончилась более длинная из дорожек,
    fps=30 кладёт кадр в ближайший слот. Повторяем ровно это по меткам кадров исходника (ffprobe читает пакеты
    без декодирования — около 0.1 с). Нужно камере: перескок на склейке исходника — ровно на её кадре, а не кадром
    раньше или позже (вспышка: новый план в старом окне).
    Возвращает (at(k, s) — момент рилса для времени исходника s внутри куска k; cut(k, s) — момент между последним
    кадром рилса до кадра s и первым с ним; None — кадра s в куске нет)."""
    import bisect

    lo, hi = intervals[0][0], intervals[-1][1]
    try:
        out = subprocess.run(
            [tool("ffprobe"), "-v", "error", "-select_streams", "v:0", "-read_intervals", f"{max(lo - 2, 0):.3f}%{hi + 1:.3f}",
             "-show_entries", "packet=pts_time:format=start_time", "-of", "json", src],
            capture_output=True, text=True, timeout=60,
        )
        info = json.loads(out.stdout)
        t0 = float(info.get("format", {}).get("start_time") or 0)  # FFmpeg отсчитывает время от начала файла
        times = sorted(float(p["pts_time"]) - t0 for p in info.get("packets", []) if p.get("pts_time") not in (None, "N/A"))
    except (OSError, ValueError, subprocess.SubprocessError):
        return None
    if len(times) < 2:
        return None
    segs = []
    reel = 0.0
    for a, b in intervals:
        fr = times[bisect.bisect_left(times, a - 1e-6) : bisect.bisect_left(times, b - 1e-6)]  # trim: a ≤ t < b
        segs.append((reel, fr))
        n = len(fr)
        vend = (fr[-1] - fr[0]) * n / (n - 1) if n > 1 else 0.0  # конец куска у concat: средняя длительность кадра
        reel += max(vend, b - a) if audio else vend

    def at(k: int, s: float) -> float:
        r, fr = segs[k]
        return r + max(s - fr[0], 0.0) if fr else r + max(s - intervals[k][0], 0.0)

    def cut(k: int, s: float) -> float | None:
        r, fr = segs[k]
        i = bisect.bisect_left(fr, s - 1e-6)
        if i >= len(fr):
            return None
        slot = math.floor((r + fr[i] - fr[0]) * fps + 0.5)  # fps=30: в ближайший слот (половина — вверх)
        return (slot - 0.5) / fps

    return at, cut


def concat_length(src: str, parts, audio: bool) -> float | None:
    """Сколько займут куски parts в готовом видео: concat ставит следующий кусок туда, где кончилась более длинная
    из дорожек, а картинка куска кончается через кадр после последнего (кадров в [a, b) не ровно (b − a)·fps).
    Нужно тизеру: клип после него начинается здесь, а не через сумму длин — иначе субтитры, хук и звуки клипа
    шли бы на кадр раньше картинки и голоса. Та же модель, что в video_clock. None — метки кадров не прочитать."""
    import bisect

    lo, hi = min(a for a, _ in parts), max(b for _, b in parts)
    try:
        out = subprocess.run(
            [tool("ffprobe"), "-v", "error", "-select_streams", "v:0", "-read_intervals", f"{max(lo - 2, 0):.3f}%{hi + 1:.3f}",
             "-show_entries", "packet=pts_time:format=start_time", "-of", "json", src],
            capture_output=True, text=True, timeout=60,
        )
        info = json.loads(out.stdout)
        t0 = float(info.get("format", {}).get("start_time") or 0)
        times = sorted(float(p["pts_time"]) - t0 for p in info.get("packets", []) if p.get("pts_time") not in (None, "N/A"))
    except (OSError, ValueError, subprocess.SubprocessError):
        return None
    if len(times) < 2:
        return None
    reel = 0.0
    for a, b in parts:
        fr = times[bisect.bisect_left(times, a - 1e-6) : bisect.bisect_left(times, b - 1e-6)]
        n = len(fr)
        vend = (fr[-1] - fr[0]) * n / (n - 1) if n > 1 else b - a
        reel += max(vend, b - a) if audio else vend
    return reel


# ——— субтитры ———
def build_caption_track(phrases, intervals, opts, workdir,
                        replay: tuple[float, float] | None = None,
                        until: float | None = None) -> tuple[str, list[tuple[float, float]]]:
    """PNG на каждое состояние субтитра + ffconcat-файл с длительностями. Возвращает путь и окна фраз (в шкале клипа).
    replay = (d, tc) — перед клипом тизер длиной tc: в нём те же субтитры, что в клипе с момента d.
    until — после этого момента клипа субтитров нет (там титр-концовка «Кино»)."""
    states = []  # (t0, t1, words, active)
    phrase_windows = []
    total = sum(b - a for a, b in intervals)
    for ph in phrases:
        words = ph["words"]
        if not words:
            continue
        mapped = [(map_time(w["start"], intervals), map_time(w["end"], intervals)) for w in words]
        p0, p1 = mapped[0][0], mapped[-1][1]
        if p1 <= 0 or p0 >= total or p1 - p0 < 0.05:
            continue
        phrase_windows.append((p0, p1))
        texts = [w["text"] for w in words]
        emo = phrase_emoji_of(ph) if opts.get("emoji") else None  # тот же, что показывало превью
        style = ph.get("style") or opts["style"]  # своя у фразы — цитата «Кино»
        for i, (s, _) in enumerate(mapped):
            nxt = mapped[i + 1][0] if i + 1 < len(mapped) else p1
            states.append([s, max(nxt, s + 0.04), texts, i, emo, style])

    states.sort(key=lambda s: s[0])
    if until is not None:
        states = [[s0, min(s1, until), *rest] for s0, s1, *rest in states if s0 < until - 0.04]
    # Короткие дыры между фразами не показываем пустыми — иначе субтитр мигает
    for cur, nxt in zip(states, states[1:]):
        if 0 < nxt[0] - cur[1] < 0.35:
            cur[1] = nxt[0]
    if replay:
        # Тизер — кусок клипа с момента d со всеми его субтитрами, следом весь клип со сдвигом на длину тизера
        d, tc = replay
        tease = [[max(s0, d) - d, min(s1, d + tc) - d, *rest] for s0, s1, *rest in states if s1 > d and s0 < d + tc]
        states = tease + [[s0 + tc, s1 + tc, *rest] for s0, s1, *rest in states]
        total += tc

    cache: dict = {}

    def png_for(key) -> str:
        if key not in cache:
            path = os.path.join(workdir, f"cap_{len(cache):04d}.png")
            if key == "blank":
                from PIL import Image
                cw, ch = opts.get("canvas", (W, H))
                Image.new("RGBA", (cw, region_h(ch)), (0, 0, 0, 0)).save(path)
            else:
                words, active, emo, style = key
                render_caption(list(words), active, style, opts["size"], opts["center_y"],
                               opts.get("accent"), opts.get("text_color"), emo or False,
                               canvas=opts.get("canvas", (W, H))).save(path)
            cache[key] = path
        return cache[key]

    lines = ["ffconcat version 1.0"]
    t = 0.0
    last = png_for("blank")
    for s0, s1, words, active, emo, style in states:
        s0, s1 = max(s0, t), min(s1, total)
        if s1 <= s0:
            continue
        if s0 - t > 0.001:
            lines += [f"file '{png_for('blank').replace(os.sep, '/')}'", f"duration {s0 - t:.3f}"]
        last = png_for((tuple(words), active, emo, style))
        lines += [f"file '{last.replace(os.sep, '/')}'", f"duration {s1 - s0:.3f}"]
        t = s1
    if total - t > 0.001:
        last = png_for("blank")
        lines += [f"file '{last.replace(os.sep, '/')}'", f"duration {total - t:.3f}"]
    lines.append(f"file '{last.replace(os.sep, '/')}'")  # особенность concat: последний кадр дублируется

    path = os.path.join(workdir, "captions.ffconcat")
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))
    return path, phrase_windows


# ——— рендер ———
def frame_window(sw: int, sh: int, ow: int, oh: int, req: dict) -> dict:
    """Окно исходника и размер картинки в кадре ow×oh — общая математика клипа, обложки и превью (Editor.tsx).
    frameScale: 1 — заполнить кадр, 0 — исходник целиком (остаток — размытый фон).
    По горизонтали окно ставится по лицу (faceX) или ползунку cropX, по вертикали — по лицу (faceY), если есть запас."""
    r = ow / oh
    fill_w, fill_h = (sh * r, sh) if sw / sh > r else (sw, sw / r)
    k = min(max(float(req.get("frameScale", 1.0)), 0.0), 1.0)
    cw = int(fill_w + (sw - fill_w) * (1 - k)) // 2 * 2
    ch = int(fill_h + (sh - fill_h) * (1 - k)) // 2 * 2
    if cw / ch >= r:
        fg_w, fg_h = ow, min(oh, int(ow * ch / cw) // 2 * 2)
    else:
        fg_w, fg_h = min(ow, int(oh * cw / ch) // 2 * 2), oh
    if req.get("faceX") is not None:
        cx = float(req["faceX"]) * sw - cw / 2
    else:
        cx = (sw - cw) * float(req.get("cropX", 50)) / 100
    cx = int(min(max(cx, 0), sw - cw))
    if req.get("faceY") is not None and sh - ch > 2:  # вертикальное видео в горизонтальном кадре — держим лицо
        cy = int(min(max(float(req["faceY"]) * sh - ch * 0.42, 0), sh - ch))
    else:
        cy = int((sh - ch) / 2)
    return {"cw": cw, "ch": ch, "cx": cx, "cy": cy, "fg_w": fg_w, "fg_h": fg_h, "k": k}


def zoom_focus(req: dict, sw: int, sh: int, fw: dict) -> tuple[float, float, float, float]:
    """Наезд — на лицо. (fx, fy) — где лицо в кадре до наезда, (gx, gy) — куда его поставить при наезде (доли кадра):
    по горизонтали — в центр, по вертикали — на ту же высоту, но не выше 20% и не ниже 70% кадра (в режиме «целиком» —
    5–95%: лицо может быть где угодно). Без лица — центр кадра и 38% высоты. При слежении render_clip ставит fx = 0.5:
    кадр сам держит лицо около центра. Та же математика — в Editor.tsx (aim в расчёте кадра)."""
    face_y = float(req["faceY"]) if req.get("faceY") is not None else 0.38
    fy = min(max((face_y * sh - fw["cy"]) / fw["ch"], 0.0), 1.0)
    fx = min(max((float(req["faceX"]) * sw - fw["cx"]) / fw["cw"], 0.0), 1.0) if req.get("faceX") is not None else 0.5
    band = (0.2, 0.7) if fw["k"] >= 0.999 else (0.05, 0.95)
    return fx, fy, 0.5, min(max(fy, band[0]), band[1])


def zoom_window(f: float, g: float, z: float) -> float:
    """Начало окна наезда (доля кадра) при увеличении z: точка f кадра (лицо) встаёт в точку g, насколько позволяет
    кадр — окно шириной 1/z не выходит за края. f == g — лицо стоит на месте, кадр растёт вокруг него.
    Та же формула — zoomOrigin() в Editor.tsx; в рилсе её считает выражение zoom_crop()."""
    return min(max(f - g / z, 0.0), 1 - 1 / z)


def zoom_crop(scaled: str, size: int, f: float, g: float) -> str:
    """Выражение FFmpeg для x (или y) кропа после scale: zoom_window в пикселях увеличенного кадра.
    scaled — размер увеличенного кадра выражением (zoom_size, то же, что у scale), а не iw/ih: у crop это размер ПЕРВОГО
    кадра — когда scale с eval=frame меняет размер на ходу, FFmpeg их не обновляет, и наезд съезжал в левый верхний угол.
    По настоящему (чётному) размеру лицо встаёт в g точно, без ошибки округления."""
    return f"'st(0,{scaled});clip({f:.4f}*ld(0)-{g * size:.2f},0,ld(0)-{size})'"


def zoom_size(z: str, w: int, h: int) -> tuple[str, str]:
    """Размер кадра w×h, увеличенного в z раз: ширина — до чётного (центр кадра — в целом пикселе, лицо при слежении
    не дрожит на ±0.5 px; с нечётными размерами подрагивало чаще), высота — по этой ширине, тоже до чётного.
    Высота от ширины, а не от z: размер меняется только вместе с шириной — вдвое реже, а на каждую смену размера scale
    заново настраивает масштабирование. С высотой от z рилс собирался на 12–18% дольше, а лицо и края стоят так же."""
    zw = f"trunc({w}*({z})/2)*2"
    return zw, f"trunc({zw}*{h}/{w}/2)*2"


HOOK_FADE = 0.15  # хук уходит за 0.15 с (как hookOpacity в превью)

# ——— стиль монтажа «Кино» ———
# Цвет: темнее, контрастнее, приглушённые цвета с тёплыми светами, виньетка и лёгкое зерно. Только на видео —
# титры поверх остаются чистыми. В превью — CSS-фильтр того же вида (Preview.tsx, CINEMA_FILTER)
CINEMA_GRADE = ("eq=contrast=1.12:brightness=-0.035:saturation=0.74,"
                "colorbalance=rs=-0.02:bs=0.03:rh=0.06:gh=0.02:bh=-0.05,vignette=angle=0.62")
CINEMA_GRAIN = "noise=alls=5:allf=t"
CINEMA_FADE_IN, CINEMA_FADE_OUT = 0.35, 0.7
CALLOUT_GAP, CALLOUT_MAX, CALLOUT_LEAD = 3.5, 3, 0.05


def cinema_quote(plan: dict | None, start: float, end: float, cuts) -> dict | None:
    """Чёрно-белая цитата «Кино»: лучшее предложение-кандидат из плана во второй части клипа (не в хуке и не в
    последнюю секунду), целиком не вырезанное. Слабых кандидатов не берём — тогда клип без цитаты."""
    best = None
    lo = start + max(3.5, (end - start) * 0.3)
    for q in (plan or {}).get("quotes", []):
        # Цитата может быть и последней фразой клипа (нейросеть часто выбирает вывод в конце) — тогда клип
        # уходит в темноту на чёрно-белом кадре
        if q["start"] < lo or q["end"] > end + 0.05 or any(a < q["end"] and q["start"] < b for a, b in cuts):
            continue
        if best is None or (q["score"], q["start"]) > (best["score"], best["start"]):
            best = q
    return best if best and best["score"] >= 1.7 else None


def cinema_callouts(plan: dict | None, start: float, end: float, cuts, hook: bool, clip_time=None) -> list[dict]:
    """Крупные суммы «Кино»: акценты с подписью (label) внутри клипа — не в хуке, не чаще раза в 3.5 с, до трёх.
    clip_time — время исходника → время клипа (без пауз): хук стоит первые 3.2 с готового клипа, а не исходника"""
    clip_time = clip_time or (lambda t: t - start)
    out, last = [], -99.0
    for a in sorted((plan or {}).get("accents", []), key=lambda a: a.get("at", a["start"])):
        at = a.get("at")
        if not a.get("label") or at is None:
            continue
        if at < start or clip_time(at) < (3.2 if hook else 0.8) or at > end - 1.2 or any(c0 <= at <= c1 for c0, c1 in cuts):
            continue
        if at - last < CALLOUT_GAP:
            continue
        out.append(a)
        last = at
        if len(out) == CALLOUT_MAX:
            break
    return out


def split_panels(speakers: list[dict], sw: int, sh: int, ow: int, oh: int):
    """«Экран пополам»: в горизонтальном кадре участники рядом, в вертикальном и квадратном — друг над другом.
    Возвращает (рядом ли, размер окна в кадре, окна исходника)."""
    side = ow > oh
    pw_o, ph_o = (ow // 2, oh) if side else (ow, oh // 2)
    a, b = speakers[0], speakers[1]
    return side, (pw_o, ph_o), [face_track.panel_rect(a, sw, sh, pw_o / ph_o, b), face_track.panel_rect(b, sw, sh, pw_o / ph_o, a)]


def phrase_emoji_of(ph: dict) -> str | None:
    """Эмодзи фразы: присланный превью (None — без эмодзи) или, у старых клиентов, по словам."""
    emo = ph.get("emoji", "auto")
    return phrase_emoji([w["text"] for w in ph["words"]]) if emo == "auto" else emo


def to_out(items: list[dict], start: float, end: float, intervals) -> list[dict]:
    """Планы/акценты — в шкалу готового рилса."""
    out = []
    for it in items:
        if it["end"] <= start or it["start"] >= end:
            continue
        a, b = map_time(it["start"], intervals), map_time(it["end"], intervals)
        if b - a > 0.05:
            out.append({**it, "start": a, "end": b})
    return out


def sfx_settings(req: dict) -> dict:
    """Эффекты: стиль off | clean | punchy, мемные звуки, громкость. Старые клиенты присылали три флажка."""
    style, meme = req.get("sfx"), bool(req.get("sfxMeme"))
    if style not in ("off", "clean", "punchy"):
        legacy = [req.get(k) for k in ("sfxWhoosh", "sfxDing", "sfxSmart")]
        style = "clean" if any(legacy) or all(v is None for v in legacy) else "off"
        meme = False
    return {"style": style, "meme": meme, "volume": min(max(float(req.get("sfxVolume", 70)), 0.0), 100.0)}


def clip_sfx(plan: dict | None, req: dict, start: float, end: float, intervals, total: float, words: list[dict],
             phrases: list[dict], track: dict | None, follow: bool, split: bool, voice_db: float | None) -> list[dict]:
    """Что и когда происходит в кадре готового рилса → звуки (sfx_logic). Ровно тот же контекст собирает
    превью (Editor.tsx) — звуки в превью и в видео совпадают."""
    settings = sfx_settings(req)
    if settings["style"] == "off" or settings["volume"] <= 0 or total <= 0:
        return []
    plan = plan or {}
    zoom = bool(req.get("zoom")) and not split  # зум рисуется только так — и звуки наездов тоже
    reel = sorted([map_time(w["start"], intervals), map_time(w["end"], intervals)]
                  for w in words if w["end"] > start and w["start"] < end and inside(w["start"], intervals))
    ctx = {
        "total": total,
        "words": reel,
        "shots": to_out(plan.get("shots") or [], start, end, intervals) if zoom else [],
        "accents": to_out(plan.get("accents") or [], start, end, intervals) if zoom else [],
        "speakerCuts": [],
        "emoji": [],
        "cues": [],
        "hook": bool(req.get("hook")),
        "seed": int(math.floor(start * 1000 + 0.5)),
        "voiceDb": voice_db,
    }
    if follow and track and track.get("mode") == "speaker" and not split:
        ctx["speakerCuts"] = [map_time(t, intervals) for t, _ in (track.get("shots") or [])[1:] if start < t < end]
    if req.get("emoji"):
        for ph in phrases:
            ws = ph["words"]
            p0, p1 = map_time(ws[0]["start"], intervals), map_time(ws[-1]["end"], intervals)
            emo = phrase_emoji_of(ph)
            if emo and p1 > 0 and p0 < total and p1 - p0 >= 0.05:
                ctx["emoji"].append({"t": p0, "emo": emo})
    for c in plan.get("cues") or []:
        if not (start <= c["t"] < end and inside(c["t"], intervals)):
            continue
        a0, a1 = map_time(c["t"], intervals), map_time(c["end"], intervals)
        prev_end = max((w[1] for w in reel if w[1] <= a0 + 1e-3), default=0.0)
        next_start = min((w[0] for w in reel if w[0] >= a1 - 1e-3), default=total)
        ctx["cues"].append({"a0": a0, "a1": a1, "kind": c["kind"], "first": bool(c.get("first")),
                            "gapBefore": max(0.0, a0 - prev_end), "gapAfter": max(0.0, next_start - a1)})
    return sfx_logic.clip_sfx(ctx, sfx_kit.public(), settings)


def transition_sfx(req: dict, at: float, voice_db: float | None) -> list[dict]:
    """«Вжух» на переходе из тизера в клип (at — момент вспышки) — только если эффекты включены. Громкость — от голоса,
    как у остальных звуков (sfx_logic.emit): на 4 дБ громче вжуха под уход хука — это смена сцены."""
    settings = sfx_settings(req)
    if settings["style"] == "off" or settings["volume"] <= 0:
        return []
    kit = sfx_kit.public()
    names = kit["families"].get("whoosh") or kit["families"].get("swish") or []
    if not names:
        return []
    R, name = kit["rules"], names[0]
    s = kit["samples"][name]
    lo, hi = R["voiceClamp"]
    ref = min(max(float(voice_db if voice_db is not None else R["voiceDefault"]), lo), hi) + R["voiceRefOffset"]
    gdb = ref + R["presets"][settings["style"]]["rel"]["hook_out"] + 4 - s["refDb"] + (settings["volume"] - 70) / 4
    return [{"a": round(at, 4), "t": round(at - s["peak"], 4), "type": name, "fam": s["fam"],
             "gain": round(min(10 ** (gdb / 20), R["maxGain"]), 5), "rate": 1.0}]


@lru_cache(maxsize=1)
def afftdn_delay() -> int:
    """На сколько отсчётов (48 кГц) шумодав afftdn задерживает звук. Метки времени FFmpeg при этом не сдвигает — голос
    отставал бы от губ и субтитров (в FFmpeg 9 — ровно 25 мс, половина окна; в других сборках окно другое). Меряем
    один раз: короткий тон через фильтр, сдвиг — по взаимной корреляции огибающих. 0 — не вышло измерить."""
    sr = 48000
    t = np.arange(sr // 2) / sr
    x = np.where((t > 0.2) & (t < 0.24), 0.5 * np.sin(2 * np.pi * 700 * t) * np.sin(np.pi * (t - 0.2) / 0.04), 0.0)
    x = (x + np.random.default_rng(0).standard_normal(len(t)) * 1e-3).astype(np.float32)
    try:
        proc = subprocess.run([tool("ffmpeg"), "-v", "error", "-f", "f32le", "-ar", str(sr), "-ac", "1", "-i", "pipe:0",
                               "-af", "afftdn=nr=12:nf=-50", "-f", "f32le", "pipe:1"],
                              input=x.tobytes(), capture_output=True, timeout=60)
        y = np.frombuffer(proc.stdout, dtype=np.float32)
        if proc.returncode != 0 or len(y) < len(x) // 2:
            return 0
        a, b = np.abs(x[: len(y)]).astype(np.float64), np.abs(y[: len(x)]).astype(np.float64)
        n = len(a) + len(b)
        corr = np.fft.irfft(np.fft.rfft(b, n) * np.conj(np.fft.rfft(a, n)), n)
        lag = int(np.argmax(corr[: sr // 5]))  # задержка — от 0 до 0.2 с
        return lag if lag > 4 else 0
    except (OSError, ValueError, subprocess.SubprocessError):
        return 0


def voice_cleanup(src: str, offset: float, dur: float, local, speech) -> tuple[str, float]:
    """Очистка голоса (cleanAudio) — только звук исходника, до музыки и эффектов: срез гула ниже 80 Гц, шумодав,
    громкость до CLEAN_TARGET, мягкое сжатие и лимитер. Возвращает цепочку фильтров (с запятой в конце) и
    усиление в дБ. local — куски клипа во времени входа, speech — слова в шкале клипа (где не пауза).
    Сначала быстрый проход только по звуку этих кусков (минута клипа — 0.2 с, меньше секунды процессора):
    громкость по EBU R128 и уровень шума в паузах между словами. Громкость — постоянным усилением по замеру, а не
    loudnorm на лету: не «качает» и втрое дешевле (loudnorm пересэмплирует в 192 кГц). Порог шумодава (nf) — по шуму
    этого клипа: с постоянным порогом afftdn либо не трогает шум громче порога, либо режет тихую речь."""
    gain, nf = 0.0, -50.0
    n = len(local)
    graph = ";".join(f"[0:a]atrim=start={a:.3f}:end={b:.3f},asetpts=PTS-STARTPTS[m{k}]" for k, (a, b) in enumerate(local))
    graph += ";" + "".join(f"[m{k}]" for k in range(n)) + f"concat=n={n}:v=0:a=1,highpass=f=80,asplit[l][p];[l]ebur128[o]"
    try:
        proc = subprocess.run(
            [tool("ffmpeg"), "-hide_banner", "-nostats", "-ss", f"{offset:.3f}", "-t", f"{dur:.3f}", "-i", src,
             "-filter_complex", graph, "-map", "[o]", "-f", "null", "-",
             "-map", "[p]", "-ac", "1", "-ar", "16000", "-f", "f32le", "pipe:1"],
            capture_output=True, timeout=900,
        )
        found = re.findall(rb"I:\s+(-?[\d.]+) LUFS", proc.stderr)
        if proc.returncode != 0 or not found:
            raise ValueError(proc.stderr.decode("utf-8", "replace")[-300:])
        loud = float(found[-1])
        x = np.frombuffer(proc.stdout, dtype=np.float32)
        k = len(x) // 800  # окна по 50 мс
        if k >= 4:
            db = 20 * np.log10(np.maximum(np.sqrt(np.mean(x[: k * 800].reshape(k, 800).astype(np.float64) ** 2, axis=1)), 1e-9))
            talk = np.zeros(k, dtype=bool)
            for a, b in speech:
                talk[max(int((a - 0.15) * 20), 0) : max(int((b + 0.15) * 20) + 1, 0)] = True
            pauses = db[~talk]
            # Шум — по паузам между словами (хотя бы 0.4 с); без пауз — по самым тихим окнам, но не ближе 25 дБ к речи:
            # иначе за шум сошли бы тихие слова. Замер по моно 16 кГц ниже порога afftdn на ~6 дБ — отсюда запас
            floor = float(np.percentile(pauses, 25)) if len(pauses) >= 8 else min(float(np.percentile(db, 10)), loud - 25)
            nf = min(max(floor + 6, -80.0), -20.0, max(loud - 6, -80.0))
        # Тишина (меньше −60 LUFS) — усиливать нечего: подняли бы только шум
        gain = 0.0 if loud <= -60 else min(max(CLEAN_TARGET - loud, -12.0), 18.0)
    except (OSError, ValueError, subprocess.SubprocessError) as e:
        print(f"[render] замер громкости не вышел — чищу без выравнивания: {e}", flush=True)
    # Задержку шумодава возвращаем: в конец — столько же тишины, после фильтра срезаем столько же с начала
    lag = afftdn_delay()
    pre, post = (f"aresample=48000,apad=pad_len={lag},", f",atrim=start_sample={lag},asetpts=PTS-STARTPTS") if lag else ("", "")
    chain = (f"{pre}highpass=f=80,afftdn=nr=12:nf={nf:.1f}{post},volume={gain:.2f}dB,"
             f"acompressor=threshold=-18dB:ratio=2:attack=15:release=250:makeup={CLEAN_MAKEUP:g}dB,{limiter()},")
    return chain, gain


# ——— водяной знак ———
# Маленькая наклейка clipzy в левом верхнем углу — одна и всё время на месте: не прыгает и не мигает (владелец:
# «только маленький в уголок», крупный прыгающий знак выглядел как много знаков). wm_mark.png — знак-коллаж с альфой,
# обрезанный по краю наклейки (375×109). Та же геометрия — в превью (Preview.tsx, Watermark)
WM_MARK = os.path.join(BRAND, "wm_mark.png")
WM_MARK_SIZE = (375, 109)
# Ширина знака и отступ слева/сверху — при ширине кадра 1080 (вертикаль и квадрат) или 1920 (горизонталь).
# В вертикали сверху 140 — ниже подписи «Reels» и кнопок шапки TikTok/Reels
WM_WIDTH = {"v": 150, "h": 200}
WM_MARGIN = {"v": (40, 140), "h": (40, 36)}


def wm_geometry(ow: int, oh: int) -> dict:
    """Размер знака (чётный) и его левый верхний угол. Квадрат — как горизонталь: сверху его ничто не перекрывает"""
    kind = "v" if oh > ow else "h"
    s = ow / (1920 if ow > oh else 1080)

    def r(v: float) -> int:  # как Math.round в превью
        return math.floor(v + 0.5)

    w = r(WM_WIDTH[kind] * s / 2) * 2
    h = r(w * WM_MARK_SIZE[1] / WM_MARK_SIZE[0] / 2) * 2
    mx, my = WM_MARGIN[kind]
    return {"size": (w, h), "at": (r(mx * s), r(my * s))}


def watermark_filters(k: int, base: str, out: str, ow: int, oh: int) -> list[str]:
    """Водяной знак (вход k — wm_mark.png) поверх [base] → [out]: картинка одна, overlay держит её до конца ролика"""
    g = wm_geometry(ow, oh)
    (w, h), (x, y) = g["size"], g["at"]
    return [f"[{k}:v]scale={w}:{h}:flags=lanczos,format=rgba[wm0]", f"[{base}][wm0]overlay={x}:{y}:eval=init[{out}]"]


def watermark_still(canvas: tuple[int, int]):
    """Водяной знак на обложке — тот же, что в ролике (слой во весь кадр)"""
    from PIL import Image

    ow, oh = canvas
    g = wm_geometry(ow, oh)
    mark = Image.open(WM_MARK).convert("RGBA").resize(g["size"], Image.LANCZOS)
    layer = Image.new("RGBA", (ow, oh), (0, 0, 0, 0))
    layer.alpha_composite(mark, g["at"])
    return layer


def render_clip(src: str, meta: dict, words: list[dict], req: dict, workdir: str, out_path: str, on_progress,
                plan: dict | None = None, music_path: str | None = None, track: dict | None = None,
                speakers: list[dict] | None = None, voice_db: float | None = None, sound: list | None = None,
                together: list | None = None, facecam: dict | None = None):
    os.makedirs(workdir, exist_ok=True)
    start, end = float(req["start"]), float(req["end"])

    # Грубый seek до начала клипа: декодировать час видео ради последней минуты незачем
    offset = max(0.0, start - 1.0)
    # Слова, которые человек вписал в субтитры сам, — тоже речь: паузы под ними не вырезаем, звуки ставим и по ним
    manual = [w for ph in req.get("phrases", []) for w in ph["words"] if w.get("manual")]
    speech_words = words + manual if manual else words
    cuts = clip_cuts(req.get("cuts"), start, end)
    intervals = keep_intervals(words, start, end, req.get("removePauses", False), req.get("removeFillers", False),
                               manual=manual, cuts=cuts, sound=sound)
    if not intervals:
        raise RuntimeError("Вырезан весь клип")  # сайт и create_render такого не пропускают
    local = [(a - offset, b - offset) for a, b in intervals]
    total = sum(b - a for a, b in intervals)
    # Тизер в начале: его куски (те, что остались в клипе), длина tc и replay = (d, tc) — с какого момента клипа
    # он повторяет кадр. Ролик: тизер → вспышка на стыке → клип с начала; всё, что привязано ко времени клипа,
    # сдвигается на tc. Скорость (speed) — уже к собранному ролику: до неё всё считаем в обычном времени
    cold = cold_open_parts(req.get("coldOpen"), intervals)
    tc = sum(b - a for a, b in cold)
    if cold:  # клип начинается там, где concat на самом деле кончит тизер (до кадра позже суммы длин)
        tc = concat_length(src, cold, meta.get("has_audio", True)) or tc
    replay = (map_time(cold[0][0], intervals), tc) if cold else None
    speed = clip_speed(req)
    main_out = (tc + total) / speed  # ролик без концовки — в готовом видео

    phrases = []
    drop_fillers = req.get("removeFillers", False)
    for ph in req.get("phrases", []):
        # Слово целиком внутри выреза не звучит — и в субтитрах его нет (иначе мелькнуло бы на кадр у склейки)
        ws = [w for w in ph["words"] if w["end"] > start and w["start"] < end
              and not (drop_fillers and w.get("filler") and not w.get("manual"))
              and not any(a <= w["start"] and w["end"] <= b for a, b in cuts)]
        if ws:
            phrases.append({"words": ws, **({"emoji": ph["emoji"]} if "emoji" in ph else {})})
    # «Кино»: тёмный цвет, анимированный хук, крупные суммы, чёрно-белая цитата, затемнение в начале и конце
    cinema = req.get("look") == "cinema"
    quote = cinema_quote(plan, start, end, cuts) if cinema else None
    if quote:
        q0, q1 = quote["start"] - 0.1, quote["end"] + 0.35
        for ph in phrases:  # фраза, которая больше чем наполовину в цитате, — курсивом
            mid = (ph["words"][0]["start"] + ph["words"][-1]["end"]) / 2
            if q0 <= mid <= q1:
                ph["style"] = "quote"
    # Стоп-кадр на цитате (не в «пополам»): окна в шкале собранного ролика — в клипе и, если цитата попала в тизер,
    # в тизере. Кадр стоит, наезжает, голос и субтитры идут дальше (broll.freeze_chain, broll.freeze_zoom)
    freeze_wins: list[tuple[float, float]] = []
    split_req = ((req.get("layout") == "split" and speakers is not None and len(speakers) >= 2
                  and face_track.split_apart(speakers[0], speakers[1], meta["width"]))
                 or (req.get("layout") == "stream" and facecam is not None))
    fz = broll.cinema_freeze(quote, lambda t: map_time(t, intervals)) if quote and not split_req else None
    if fz:
        if replay:
            d, tlen = replay
            a, b = max(fz[0], d) - d, min(fz[1], d + tlen) - d
            if b - a >= 0.3:
                freeze_wins.append((a, b))
        freeze_wins.append((fz[0] + tc, fz[1] + tc))
    OW, OH = canvas_of(req.get("aspect"))  # формат готового видео
    opts = {
        "canvas": (OW, OH),
        "style": req.get("style", "beat"),
        "size": float(req.get("size", 24)),
        "center_y": float(req.get("captionY", 68)) / 100,
        "accent": req.get("accent"),
        "text_color": req.get("textColor"),
        "emoji": req.get("emoji", False),
    }
    # «Кино»: титр-концовка с главной мыслью — на последних секундах; субтитры там не показываем
    endcard = broll.cinema_endcard(quote, phrases, req.get("hook"), total) if cinema else None
    concat_path, windows = build_caption_track(phrases, intervals, opts, workdir, replay,
                                               until=total - broll.ENDCARD_LEN if endcard else None)

    # Кадр: окно исходника между «заполнить кадр» (k=1) и «целиком» (k=0); остаток — размытый фон
    sw, sh = meta["width"], meta["height"]
    fw = frame_window(sw, sh, OW, OH, req)
    cw, ch, cx, cy, fg_w, fg_h, k = fw["cw"], fw["ch"], fw["cx"], fw["cy"], fw["fg_w"], fw["fg_h"], fw["k"]
    blur_bg = fg_w < OW - 1 or fg_h < OH - 1
    # Наезд — на лицо (zoom_focus): где оно в кадре и куда встаёт при наезде
    fx, fy, gx, gy = zoom_focus(req, sw, sh, fw)
    # Слежение за лицом: кадр ведёт спикера по ходу клипа
    follow = req.get("faceX") is not None and track and len(track.get("points", [])) > 1 and sw - cw > 2
    fg_chain = f"crop={cw}:{ch}:{cx}:{cy},scale={fg_w}:{fg_h}:flags=lanczos"
    if follow:
        pts = []
        jumps = any(q[0] - p[0] <= 0.0015 and start < q[0] < end for p, q in zip(track["points"], track["points"][1:]))
        # Кадр ведём по времени картинки (video_clock), а перескоки — ровно между кадрами: на склейке исходника
        # окно сменится вместе с планом. Без перескоков в клипе кадр на кадр не влияет — хватает map_time
        clock = video_clock(src, intervals, meta.get("has_audio", True)) if jumps else None
        for ki, (a, b) in enumerate(intervals):
            inner = [p for p in track["points"] if a < p[0] < b]
            seg = [[a, face_track.position_at(a, track["points"])]] + [list(p) for p in inner] + [[b, face_track.position_at(b, track["points"])]]
            # путь считался для окна 9:16 — для другого формата сохраняем центр кадра на лице
            out = [[clock[0](ki, t) if clock else map_time(t, intervals),
                    face_track.retarget(p, face_track.track_frac(sw, sh), cw / sw)] for t, p in seg]
            for j in range(2, len(seg) - 1):
                if clock and seg[j][0] - seg[j - 1][0] <= 0.0015:  # перескок (склейка): [t − 0.001, было], [t, стало]
                    at = clock[1](ki, seg[j][0])
                    if at is not None:
                        at = min(max(at, out[j - 2][0] + 0.002), out[j + 1][0] - 0.001)
                        out[j - 1][0], out[j][0] = at - 0.001, at
            pts += [[round(t, 3), p] for t, p in out]
        # В тизере камера стоит так же, как в клипе в этот момент (replay_expr)
        x = f"{sw - cw}*({replay_expr(face_track.position_expr(face_track.thin(pts)), replay)})"
        # Кадр едет с точностью до пикселя готового видео, а не исходника: окно на 2 px шире режем по чётному x,
        # масштабируем и остаток добираем вторым кропом уже в готовом масштабе (exact — без округления до чётного).
        # Одним кропом проезд шагал бы рывками по 2 px исходника — до 5 px на экране
        x0 = f"min(2*floor(ld(0)/2),{(sw - cw - 2) // 2 * 2})"
        w2 = math.ceil((cw + 2) * fg_w / cw / 2) * 2
        fg_chain = (f"crop={cw + 2}:{ch}:'st(0,{x});{x0}':{cy},scale={w2}:{fg_h}:flags=lanczos,"
                    f"crop={fg_w}:{fg_h}:'st(0,{x});min(max((ld(0)-{x0})*{w2 / (cw + 2):.6f},0),{w2 - fg_w})':0:exact=1")
        fx = 0.5  # кадр сам держит лицо около центра
    plan = plan or {"shots": [], "accents": []}
    # «Экран пополам»: двое участников — друг над другом (вертикаль, квадрат) или рядом (горизонталь)
    # «Пополам» — если двое стоят достаточно далеко: иначе обе половины показали бы одно и то же
    split = (req.get("layout") == "split" and speakers is not None and len(speakers) >= 2
             and face_track.split_apart(speakers[0], speakers[1], sw))
    side, (pw_o, ph_o), panels = split_panels(speakers, sw, sh, OW, OH) if split else (False, (0, 0), [])
    sizes = [(pw_o, ph_o)] * len(panels)
    # Стрим: сверху вебка (stream.STREAM_TOP высоты), снизу игра по центру — только в вертикальном ролике
    stream_layout = req.get("layout") == "stream" and facecam is not None and OW < OH
    if stream_layout:
        split, side, together = True, False, None
        top_h, panels = stream.stream_panels(facecam, sw, sh, OW, OH)
        sizes = [(OW, top_h), (OW, OH - top_h)]
    # «Пополам» — только пока двое в кадре вместе (together — окна времени исходника от движка; у старых проектов
    # их нет — тогда весь клип). Остальное время — обычный кадр. mixed — в клипе есть и то и другое
    split_wins: list[tuple[float, float]] = []
    if split and together is not None:
        for a_, b_ in together:
            split_wins += overlay_windows({"start": a_, "end": b_}, start, end, intervals, replay)
        covered = sum(b_ - a_ for a_, b_ in split_wins)
        if not split_wins:
            split = False  # вместе в кадре их в этом клипе нет — «пополам» не из чего
    mixed = split and together is not None and covered < tc + total - 0.05

    inputs = ["-ss", f"{offset:.3f}", "-t", f"{end - offset + 0.5:.3f}", "-i", src,
              "-f", "concat", "-safe", "0", "-i", concat_path]
    idx = 2
    hook_idx = wm_idx = None
    if req.get("hook"):
        hook_png = os.path.join(workdir, "hook.png")
        # Где лицо в готовом кадре — чтобы хук его не закрыл
        face_out = None
        if stream_layout:
            face_out = sizes[0][1] / OH / 2  # лицо — посередине окна вебки
        elif split:
            # лицо на 52% высоты окна: рядом — 0.52 кадра, друг над другом — у верхнего 0.26
            face_out = 0.52 if side else 0.26
        elif req.get("faceY") is not None:
            face_out = ((OH - fg_h) / 2 + (float(req["faceY"]) * sh - cy) / ch * fg_h) / OH
        hook_at = (sizes[0][1] + stream.HOOK_GAP) / OH if stream_layout else None  # стрим: хук на игре
        if cinema:
            hook_frames = render_hook_cinema_frames(req["hook"], face_out, opts["center_y"], (OW, OH),
                                                    os.path.join(workdir, "hook_%03d.png"), top=hook_at)
            inputs += ["-framerate", "30", "-i", os.path.join(workdir, "hook_%03d.png")]
        else:
            render_hook(req["hook"], face_out, opts["center_y"], canvas=(OW, OH), top=hook_at).save(hook_png)
            # Хук на экране первые HOOK_END секунд и уходит плавно (на уход — «вжух»)
            inputs += ["-loop", "1", "-framerate", "30", "-t", f"{edit_plan.HOOK_END:.2f}", "-i", hook_png]
        hook_idx, idx = idx, idx + 1
    # «Кино»: крупные суммы — кадры с «выскакиванием» (1.5 с), каждая своим входом со своим временем
    callouts = []
    brolls: list[tuple[int, float, bool]] = []  # (вход, момент собранного ролика, стоковое ли видео)
    chosen_brolls: list[dict] = []
    if cinema:
        face_c = None
        if req.get("faceY") is not None and not split:
            face_c = ((OH - fg_h) / 2 + (float(req["faceY"]) * sh - cy) / ch * fg_h) / OH
        cy_c = callout_center(face_c, opts["center_y"])
        # Подпись — на языке субтитров (экспорт перевода: «1,5 МЛН ₽» → «1.5M ₽»)
        ru_caps = any(re.search(r"[а-яё]", w["text"].lower()) for ph in phrases for w in ph["words"])
        chosen = cinema_callouts(plan, start, end, cuts, bool(req.get("hook")), lambda t: map_time(t, intervals))
        # Вставки B-roll: на словах по теме, каждая — своим входом (в тизере — если целиком в его куске)
        chosen_brolls = broll.cinema_brolls(phrases, start, end, cuts, bool(req.get("hook")), quote, chosen,
                                            lambda t: map_time(t, intervals), total, ru_caps)
        # Настоящее видео для вставки (Pexels или Pixabay), если сайт его выбрал и оно скачалось; иначе — рисованная
        stock_map = req.get("brollStock") or {}
        for b_ in chosen_brolls:
            entry = stock_map.get(b_["theme"]) or stock_map.get(b_["theme"].removesuffix("_rub"))
            real = stock.fetch(entry)
            if real and not media_ok(real):
                real = None  # со стока пришло не видео — рисованная вставка
            starts = [b_["at"] + tc]
            if replay and replay[0] <= b_["at"] and b_["at"] + broll.BROLL_LEN <= replay[0] + replay[1]:
                starts.append(b_["at"] - replay[0])
            for at in starts:
                if real:
                    inputs += ["-ss", f"{stock.SKIP:.2f}", "-t", f"{broll.BROLL_LEN:.3f}", "-i", real]
                else:
                    inputs += ["-t", f"{broll.BROLL_LEN:.3f}", "-i", broll.broll_path(b_["theme"])]
                brolls.append((idx, at, bool(real)))
                idx += 1
        for k, a in enumerate(chosen):
            pattern = os.path.join(workdir, f"callout{k}_%03d.png")
            n_fr, strip_h = render_callout_frames(edit_plan.localize_label(a["label"], ru_caps), (OW, OH), pattern)
            y0 = int(cy_c * OH - strip_h / 2)
            ca = map_time(a["at"], intervals)
            # В тизере — тоже, если сумма попала в его кусок (как субтитры и надписи: тизер повторяет клип)
            starts = [ca + tc - CALLOUT_LEAD]
            if replay and replay[0] <= ca < replay[0] + replay[1]:
                starts.append(ca - replay[0] - CALLOUT_LEAD)
            for at in starts:
                inputs += ["-framerate", "30", "-i", pattern]
                callouts.append((idx, max(at, 0.0), y0))
                idx += 1
    endcard_idx = endcard_frames = None
    if endcard:
        endcard_frames = render_endcard_frames(endcard, (OW, OH), os.path.join(workdir, "endcard_%03d.png"))
        inputs += ["-framerate", "30", "-i", os.path.join(workdir, "endcard_%03d.png")]
        endcard_idx, idx = idx, idx + 1
    # Водяной знак: во Free всегда, на платных — если сами добавили (кнопка в редакторе)
    if req.get("watermark", True) or req.get("badge"):
        inputs += ["-i", WM_MARK]
        wm_idx, idx = idx, idx + 1

    audio = meta.get("has_audio", True)
    # Громкость звука исходника (голоса): 1 — как есть; множитель амплитуды, как volume у <video> в превью.
    # 0 — голос не слышен совсем, музыка и эффекты остаются
    voice = min(max(float(req.get("voiceVolume", 100)), 0.0), 100.0) / 100

    # Речь в шкале клипа — по ней музыка приглушается, а очистка голоса ищет паузы (там слышен только шум)
    speech = [
        (map_time(w["start"], intervals), map_time(w["end"], intervals))
        for ph in phrases for w in ph["words"] if inside(w["start"], intervals)
    ]
    # Очистка голоса: замер громкости и шума клипа — до эффектов: голос станет громче или тише на gain дБ,
    # и эффекты, которые ставятся под голос (voice_db), должны сдвинуться вместе с ним
    clean = ""
    if req.get("cleanAudio") and audio and voice > 0:
        clean, gain = voice_cleanup(src, offset, end - offset + 0.5, local, speech)
        if voice_db is not None:
            voice_db += gain
    flash_at = round(tc * 30) / 30  # первый кадр клипа после тизера (fps=30) — на нём вспышка ярче всего

    def retime(t: float) -> float:
        """Время клипа → время готового ролика: после тизера и с ускорением."""
        return (t + tc) / speed

    # Звуковые эффекты — одной дорожкой в шкале готового рилса
    sfx_idx = music_idx = None
    events = clip_sfx(plan, req, start, end, intervals, total, speech_words, phrases, track, bool(follow), split, voice_db)
    if cold or speed != 1:
        # Звуки клипа — после тизера, в самом тизере — только «вжух» на стыке. Ускорение сэмплы не сжимает:
        # звук стоит на своём событии и звучит как обычно
        events = [{**e, "a": retime(e["a"]), "t": retime(e["a"]) - (e["a"] - e["t"])} for e in events]
        if cold:
            events = sorted(events + transition_sfx(req, flash_at / speed, voice_db), key=lambda e: (e["t"], e["a"]))
    if events:
        sfx_wav = os.path.join(workdir, "sfx.wav")
        audio_fx.build_sfx_track(events, main_out, sfx_wav)
        inputs += ["-i", sfx_wav]
        sfx_idx, idx = idx, idx + 1
    if music_path:
        if cold:  # в тизере — речь клипа с момента d
            d = replay[0]  # type: ignore[index]
            speech = [(max(a, d) - d, min(b, d + tc) - d) for a, b in speech if b > d and a < d + tc] + \
                     [(a + tc, b + tc) for a, b in speech]
        if speed != 1:
            speech = [(a / speed, b / speed) for a, b in speech]
        vol = max(0.0, min(float(req.get("musicVolume", 35)), 100.0)) / 100 * 0.5
        music_wav = os.path.join(workdir, "music.wav")
        # Приглушение считается по таймкодам слов, а не по звуку: без голоса (в видео нет звука или его выключили)
        # музыка не проседает на неслышной речи — играет ровно. Музыку не ускоряем: она идёт в своём темпе
        audio_fx.build_music_track(music_path, tool("ffmpeg"), main_out, speech if audio and voice > 0 else [], vol, music_wav)
        inputs += ["-i", music_wav]
        music_idx, idx = idx, idx + 1
    # Концовки с логотипом нет (владелец попросил убрать): ролик — ровно сам клип
    full = main_out
    # Тизер — отдельным входом со своим seek: кусок из середины клипа, который играет первым, из того же входа
    # заставил бы FFmpeg держать в памяти все кадры клипа до него (concat ждёт тизер, а декодер идёт по порядку)
    cold_idx, cold_off = None, 0.0
    if cold:
        cold_off = max(0.0, cold[0][0] - 1.0)
        inputs += ["-ss", f"{cold_off:.3f}", "-t", f"{cold[-1][1] - cold_off + 0.5:.3f}", "-i", src]
        cold_idx, idx = idx, idx + 1
    # Элементы поверх видео: картинка на каждый, на экране — пока его время исходника в клипе (overlay_windows)
    ov_inputs = []
    for k, ov in enumerate((req.get("overlays") or [])[:20]):
        wins = overlay_windows(ov, start, end, intervals, replay)
        drawn = overlays_render.render_overlay(ov, (OW, OH), req.get("accent")) if wins else None
        if drawn is None:
            continue
        ov_png = os.path.join(workdir, f"overlay_{k:02d}.png")
        drawn[0].save(ov_png)
        inputs += ["-i", ov_png]
        ov_inputs.append((idx, drawn[1], drawn[2], "+".join(f"gte(t,{a:.3f})*lt(t,{b:.3f})" for a, b in wins)))
        idx += 1

    f = []
    for k, (a, b) in enumerate(local):
        f.append(f"[0:v]trim=start={a:.3f}:end={b:.3f},setpts=PTS-STARTPTS[v{k}]")
        if audio:
            f.append(f"[0:a]atrim=start={a:.3f}:end={b:.3f},asetpts=PTS-STARTPTS[a{k}]")
    for k, (a, b) in enumerate(cold):
        f.append(f"[{cold_idx}:v]trim=start={a - cold_off:.3f}:end={b - cold_off:.3f},setpts=PTS-STARTPTS[tv{k}]")
        if audio:
            f.append(f"[{cold_idx}:a]atrim=start={a - cold_off:.3f}:end={b - cold_off:.3f},asetpts=PTS-STARTPTS[ta{k}]")
    n = len(local) + len(cold)
    pairs = "".join(f"[tv{k}][ta{k}]" if audio else f"[tv{k}]" for k in range(len(cold)))
    pairs += "".join(f"[v{k}][a{k}]" if audio else f"[v{k}]" for k in range(len(local)))
    f.append(f"{pairs}concat=n={n}:v=1:a={1 if audio else 0}[vc]" + ("[ac]" if audio else ""))
    freeze = broll.freeze_chain(freeze_wins, broll.loop_shift(tool("ffmpeg"))) if freeze_wins and not split else ""
    if split:
        # «пополам» целиком — из [vc]; вперемешку с обычным кадром — его ветка рядом, потом выбор по времени
        f.append("[vc]fps=30,setsar=1" + (",split[vcs][vcm];[vcs]split[s0][s1]" if mixed else ",split[s0][s1]"))
        for k, p in enumerate(panels):
            pw, ph = int(p["w"] * sw) // 2 * 2, int(p["h"] * sh) // 2 * 2
            px, py = int(p["x"] * sw), int(p["y"] * sh)
            ow_k, oh_k = sizes[k]
            f.append(f"[s{k}]crop={pw}:{ph}:{px}:{py},scale={ow_k}:{oh_k}:flags=lanczos,setsar=1[p{k}]")
        vs = "vbs" if mixed else "vb"
        if side:
            f.append(f"[p0][p1]hstack=2,drawbox=x={OW // 2 - 3}:y=0:w=6:h={OH}:color=black@0.85:t=fill[{vs}]")
        else:
            seam = sizes[0][1]
            f.append(f"[p0][p1]vstack=2,drawbox=x=0:y={seam - 3}:w={OW}:h=6:color=black@0.85:t=fill[{vs}]")
    if not split or mixed:
        src = "[vcm]null" if mixed else "[vc]fps=30,setsar=1"
        f.append(src + ("[vsrc];[vsrc]split[vfg0][vbg0]" if blur_bg else "[vfg0]"))
        f.append(f"[vfg0]{fg_chain}" + (f",{freeze}" if freeze else "") + "[vfg]")
        if blur_bg and freeze:
            f.append(f"[vbg0]{freeze}[vbg1]")
    fg = "vfg"

    if split and not mixed:
        pass
    elif (req.get("zoom") and not split and (plan["shots"] or plan["accents"])) or freeze:
        # Монтажный ритм: планы (джамп-кат), медленный наезд и плавные наезды на акцентах — к лицу.
        # Кадр увеличиваем в z раз (zoom_size) и вырезаем окно по zoom_window (zoom_crop); кроп без округления
        # до чётного (exact) — лицо встаёт в свою точку с точностью до пикселя
        z = "1"
        if req.get("zoom") and (plan["shots"] or plan["accents"]):
            z = edit_plan.zoom_expr(to_out(plan["shots"], start, end, intervals), to_out(plan["accents"], start, end, intervals))
            z = replay_expr(z, replay)  # в тизере — тот же наезд, что в клипе в этот момент
        if freeze:  # стоп-кадр медленно наезжает (окна уже в шкале собранного ролика — без replay_expr)
            z = f"({broll.freeze_zoom(freeze_wins)})*({z})"
        zw, zh = zoom_size(z, fg_w, fg_h)
        f.append(
            f"[{fg}]scale=w='{zw}':h='trunc(ow*{fg_h}/{fg_w}/2)*2':eval=frame:flags=bicubic,"
            f"crop={fg_w}:{fg_h}:{zoom_crop(zw, fg_w, fx, gx)}:{zoom_crop(zh, fg_h, fy, gy)}:exact=1[vfgz]"
        )
        fg = "vfgz"

    vm = "vbm" if mixed else "vb"
    if split and not mixed:
        pass
    elif blur_bg:
        # Размытая копия видео на фоне: уменьшаем, размываем, увеличиваем — быстро и мягко
        f.append(
            f"[{'vbg1' if freeze else 'vbg0'}]scale={OW // 4}:{OH // 4}:force_original_aspect_ratio=increase,crop={OW // 4}:{OH // 4},"
            f"boxblur=12:2,eq=brightness=-0.12:saturation=1.15,scale={OW}:{OH}[vbg]"
        )
        f.append(f"[vbg][{fg}]overlay=({OW}-w)/2:({OH}-h)/2[{vm}]")
    else:
        f.append(f"[{fg}]null[{vm}]")
    if mixed:
        # «пополам» — в окнах, где двое вместе; между ними — обычный кадр
        f.append(f"[vbm][vbs]overlay=0:0:enable='" + "+".join(f"between(t,{a:.3f},{b:.3f})" for a, b in split_wins) + "'[vb]")
    last = "vb"
    if cinema:
        # Цвет «Кино» — только видео (до субтитров); цитата — чёрно-белая, со сдвигом на тизер
        grade = CINEMA_GRADE
        if quote:
            wins = overlay_windows({"start": quote["start"] - 0.1, "end": quote["end"] + 0.35}, start, end,
                                   tuple(intervals), replay)
            if wins:
                grade += ",hue=s=0:enable='" + "+".join(f"between(t,{a:.3f},{b:.3f})" for a, b in wins) + "'"
        f.append(f"[{last}]{grade}[vgd]")
        last = "vgd"
        for k, (bi, at, real) in enumerate(brolls):
            f += broll.broll_filters(f"{bi}:v", f"br{k}", k, OW, OH, at, CINEMA_GRADE if real else None)
            f.append(f"[{last}][br{k}]overlay=0:0:eof_action=pass[vbr{k}]")
            last = f"vbr{k}"
        f.append(f"[{last}]{CINEMA_GRAIN}[vgr]")
        last = "vgr"

    f.append(f"[{last}][1:v]overlay=0:{region_top(opts['center_y'], OH)}:eof_action=pass[vcap]")
    last = "vcap"
    if hook_idx is not None:
        out_at = edit_plan.HOOK_END - HOOK_FADE
        # С тизером хук появляется вместе с клипом: до своего первого кадра overlay его не рисует
        hold = (f"tpad=stop_mode=clone:stop_duration={edit_plan.HOOK_END - hook_frames / 30:.3f},"
                if cinema else "")  # «Кино»: после въезда строк последний кадр стоит до ухода
        f.append(f"[{hook_idx}:v]format=rgba,{hold}fade=t=out:st={out_at:.3f}:d={HOOK_FADE}:alpha=1"
                 + (f",setpts=PTS+{tc:.3f}/TB" if cold else "") + "[hk]")
        f.append(f"[{last}][hk]overlay=0:0:eof_action=pass[vh]")
        last = "vh"
    for k, (ci, at, y0) in enumerate(callouts):
        f.append(f"[{ci}:v]format=rgba,setpts=PTS+{at:.3f}/TB[co{k}]")
        f.append(f"[{last}][co{k}]overlay=0:{y0}:eof_action=pass[vco{k}]")
        last = f"vco{k}"
    # Элементы поверх видео — над субтитрами и хуком, под водяным знаком; позже в списке — выше
    for k, (oi, ox, oy, en) in enumerate(ov_inputs):
        f.append(f"[{last}][{oi}:v]overlay={ox}:{oy}:enable='{en}'[vov{k}]")
        last = f"vov{k}"
    if cold:
        # Вспышка на стыке тизера и клипа: белый кадр поверх всего, кроме водяного знака, — разгорается за 3 кадра
        # до клипа и гаснет за FLASH_OUT
        f.append(f"color=c=white:s={OW}x{OH}:r=30:d={FLASH_IN + FLASH_OUT + 1 / 30:.4f},format=rgba,"
                 f"fade=t=in:st=0:d={FLASH_IN}:alpha=1,fade=t=out:st={FLASH_IN}:d={FLASH_OUT}:alpha=1,"
                 f"setpts=PTS+{flash_at - FLASH_IN:.4f}/TB[flash]")
        f.append(f"[{last}][flash]overlay=0:0:eof_action=pass[vfl]")
        last = "vfl"
    if cinema:
        # Переходы «Кино»: тёплая вспышка на входе и выходе вставок и на смене говорящего (в клипе, не в тизере)
        spk = []
        if follow and track and track.get("mode") == "speaker" and not split:
            spk = [map_time(t, intervals) for t, _ in (track.get("shots") or [])[1:] if start < t < end]
        for k, ft_ in enumerate(broll.flash_times(chosen_brolls, spk, total)):
            f.append(f"color=c={broll.FLASH_COLOR}@{broll.FLASH_PEAK}:s={OW}x{OH}:r=30:"
                     f"d={broll.FLASH_IN + broll.FLASH_OUT + 1 / 30:.4f},format=rgba,"
                     f"fade=t=in:st=0:d={broll.FLASH_IN}:alpha=1,fade=t=out:st={broll.FLASH_IN}:d={broll.FLASH_OUT}:alpha=1,"
                     f"setpts=PTS+{ft_ + tc - broll.FLASH_IN:.4f}/TB[tfl{k}]")
            f.append(f"[{last}][tfl{k}]overlay=0:0:eof_action=pass[vtf{k}]")
            last = f"vtf{k}"
    if req.get("progressBar"):
        # Полоса прогресса — жёлтая лента во всю ширину, которая выезжает слева: x = −W, пока клип не начался,
        # и 0 к его концу (как progress в превью). Не drawbox: у него t в выражениях — толщина рамки, а времени нет,
        # и полоса стояла во всю ширину с первого кадра. Тизер — без полосы: она идёт по клипу
        f.append(f"color=c=0xFFD60A@0.95:s={OW}x14:r=30:d={tc + total:.3f},format=rgba[bar]")
        f.append(f"[{last}][bar]overlay=x='W*((t-{tc:.3f})/{total:.3f}-1)':y=H-14:eof_action=pass[vp]")
        last = "vp"
    if cinema:
        # Из темноты в начале (тизера, если он есть) и в темноту в конце — всё, кроме водяного знака,
        # и полоса прогресса тоже (до ускорения: в шкале собранного ролика)
        whole = tc + total
        f.append(f"[{last}]fade=t=in:st=0:d={CINEMA_FADE_IN},"
                 f"fade=t=out:st={max(whole - CINEMA_FADE_OUT, 0):.3f}:d={CINEMA_FADE_OUT}[vfd]")
        last = "vfd"
        if endcard_idx is not None:
            # Титр-концовка — поверх затемнения: видео уходит в темноту, главная мысль остаётся на чёрном
            hold = max(broll.ENDCARD_LEN - endcard_frames / 30, 0.0)
            f.append(f"[{endcard_idx}:v]format=rgba,tpad=stop_mode=clone:stop_duration={hold:.3f},"
                     f"setpts=PTS+{whole - broll.ENDCARD_LEN:.3f}/TB[ecd]")
            f.append(f"[{last}][ecd]overlay=0:0:eof_action=pass[vec]")
            last = "vec"
    # Ускорение — уже собранному ролику: кадры с метками PTS/speed (в мелкой шкале времени, чтобы метки
    # не слиплись при округлении) и снова 30 кадров в секунду
    if wm_idx is None:
        fast = f",settb=AVTB,setpts=PTS/{speed:g},fps=30" if speed != 1 else ""
        f.append(f"[{last}]format=yuv420p{fast}[vout]")
    else:
        # Водяной знак — поверх всего (и вспышки, и полосы), уже после ускорения
        fast = f",settb=AVTB,setpts=PTS/{speed:g},fps=30" if speed != 1 else ""
        f.append(f"[{last}]format=yuv420p{fast}[vfast]")
        f += watermark_filters(wm_idx, "vfast", "vout", OW, OH)

    # Звук: голос + музыка (приглушается, когда говорят) + эффекты
    fmt = "aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo"
    mix = []
    if audio and voice > 0:
        # Очистка — до громкости и смешивания; ускорение — с той же высотой голоса (atempo)
        f.append(f"[ac]{clean}{fmt}" + (f",volume={voice:.3f}" if voice < 1 else "")
                 + (f",atempo={speed:g}" if speed != 1 else "")
                 + (f",afade=t=out:st={max(main_out - 0.5, 0):.3f}:d=0.5" if cinema else "") + "[voice0]")
        mix.append("voice0")
    elif audio:
        # Голос выключен, но склеиваем его как обычно: concat со звуком ставит куски по более длинной дорожке —
        # картинка и субтитры идут ровно так же, как в клипе со звуком. Саму дорожку глушим
        f.append("[ac]anullsink")
    if music_idx is not None:
        f.append(f"[{music_idx}:a]{fmt}[music]")
        mix.append("music")
    if sfx_idx is not None:
        f.append(f"[{sfx_idx}:a]{fmt}[sfx]")
        mix.append("sfx")
    if audio and not mix:
        # Голос выключен, а музыки и эффектов нет — тихая дорожка: у видео со звуком она остаётся
        f.append(f"anullsrc=r=44100:cl=stereo,atrim=duration={main_out:.3f}[silence]")
        mix.append("silence")
    has_out_audio = bool(mix)
    if len(mix) > 1:
        f.append("".join(f"[{m}]" for m in mix) + f"amix=inputs={len(mix)}:normalize=0:duration=first,{limiter()}[aout]")
    elif mix:
        f.append(f"[{mix[0]}]anull[aout]")
    aout = "aout"

    def encode(nvenc: bool):
        vcodec = (["-c:v", "h264_nvenc", "-preset", "p5", "-rc", "vbr", "-cq", "21", "-b:v", "0"] if nvenc
                  else ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20"])
        cmd = [tool("ffmpeg"), "-y", "-v", "error", *inputs, "-filter_complex", ";".join(f),
               "-map", "[vout]", *(["-map", f"[{aout}]", "-c:a", "aac", "-b:a", "192k"] if has_out_audio else []),
               *vcodec, "-r", "30", "-t", f"{full:.3f}", "-movflags", "+faststart",
               "-progress", "pipe:1", "-nostats", out_path]
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                                encoding="utf-8", errors="replace")
        for line in proc.stdout:  # type: ignore[union-attr]
            if line.startswith("out_time_us=") or line.startswith("out_time_ms="):
                try:
                    on_progress(min(int(line.split("=")[1]) / 1e6 / full, 1.0))
                except ValueError:
                    pass
        err = proc.stderr.read()  # type: ignore[union-attr]
        return proc.wait(), err

    code, err = encode(has_nvenc())
    if code != 0 and has_nvenc():
        print(f"[render] NVENC не сработал, кодирую на CPU: {err[-400:]}", flush=True)
        code, err = encode(False)
    if code != 0:
        raise RuntimeError(err.strip()[-800:] or "FFmpeg завершился с ошибкой")
    on_progress(1.0)
    return {"duration": round(full, 2), "intervals": intervals}


# ——— обложка ———
def grab_frame(src: str, t: float):
    """Кадр исходника в момент t (поворот с телефона FFmpeg учитывает сам)."""
    import io

    from PIL import Image

    png = subprocess.run(
        [tool("ffmpeg"), "-v", "error", "-ss", f"{max(t, 0):.3f}", "-i", src, "-frames:v", "1",
         "-f", "image2pipe", "-vcodec", "png", "-"],
        capture_output=True, check=True,
    ).stdout
    return Image.open(io.BytesIO(png)).convert("RGB")


def render_cover(src: str, meta: dict, req: dict, out_path: str, track: dict | None = None,
                 speakers: list[dict] | None = None, facecam: dict | None = None):
    """Обложка в формате клипа (9:16, 16:9, 1:1): кадр в момент t с тем же кадрированием, что и в клипе,
    и крупный заголовок."""
    from PIL import Image, ImageDraw, ImageFilter

    from captions_render import font, hex_rgba

    OW, OH = canvas_of(req.get("aspect"))
    frame = grab_frame(src, float(req["t"]))
    sw, sh = frame.size
    # «Пополам» — если двое стоят достаточно далеко: иначе обе половины показали бы одно и то же
    split = (req.get("layout") == "split" and speakers is not None and len(speakers) >= 2
             and face_track.split_apart(speakers[0], speakers[1], sw))
    side = False
    stream_layout = req.get("layout") == "stream" and facecam is not None and OW < OH
    if split or stream_layout:
        if stream_layout:
            side = False
            top_h, panels = stream.stream_panels(facecam, sw, sh, OW, OH)  # type: ignore[arg-type]
            sizes = [(OW, top_h), (OW, OH - top_h)]
        else:
            side, (pw_o, ph_o), panels = split_panels(speakers, sw, sh, OW, OH)  # type: ignore[arg-type]
            sizes = [(pw_o, ph_o)] * len(panels)
        img = Image.new("RGB", (OW, OH))
        at = 0
        for k, p in enumerate(panels):
            box = (int(p["x"] * sw), int(p["y"] * sh), int((p["x"] + p["w"]) * sw), int((p["y"] + p["h"]) * sh))
            img.paste(frame.crop(box).resize(sizes[k], Image.LANCZOS), (at, 0) if side else (0, at))
            at += sizes[k][0] if side else sizes[k][1]
        d = ImageDraw.Draw(img)
        if side:
            d.rectangle((OW // 2 - 3, 0, OW // 2 + 3, OH), fill=(0, 0, 0))
        else:
            d.rectangle((0, sizes[0][1] - 3, OW, sizes[0][1] + 3), fill=(0, 0, 0))
    else:
        # Та же математика, что в render_clip
        fw = frame_window(sw, sh, OW, OH, req)
        cw, ch, cx, cy, fg_w, fg_h = fw["cw"], fw["ch"], fw["cx"], fw["cy"], fw["fg_w"], fw["fg_h"]
        if req.get("faceX") is not None and track and len(track.get("points") or []) > 1 and sw - cw > 2:
            p = face_track.retarget(face_track.position_at(float(req["t"]), track["points"]), face_track.track_frac(sw, sh), cw / sw)
            cx = int((sw - cw) * p)
        fg = frame.crop((cx, cy, cx + cw, cy + ch)).resize((fg_w, fg_h), Image.LANCZOS)
        if fg_w < OW - 1 or fg_h < OH - 1:  # края — размытая копия кадра, как в клипе
            scale = max(OW / sw, OH / sh)
            bg = frame.resize((int(sw * scale) + 1, int(sh * scale) + 1))
            bx, by = (bg.width - OW) // 2, (bg.height - OH) // 2
            img = bg.crop((bx, by, bx + OW, by + OH)).filter(ImageFilter.GaussianBlur(40)).point(lambda v: int(v * 0.85))
        else:
            img = Image.new("RGB", (OW, OH))
        img.paste(fg, ((OW - fg_w) // 2, (OH - fg_h) // 2))

    img = img.convert("RGBA")
    title = " ".join((req.get("title") or "").split()).upper()
    on_seam = split and not side  # друг над другом — заголовок на стыке окон
    if title and not on_seam:
        # Затемнение снизу — заголовок читается на любом кадре
        shade = Image.new("L", (1, OH))
        for y in range(OH):
            shade.putpixel((0, y), int(max(0.0, (y / OH - 0.42) / 0.58) ** 1.4 * 190))
        img.alpha_composite(Image.merge("RGBA", (*[Image.new("L", (OW, OH), 0)] * 3, shade.resize((OW, OH)))))
    if title:
        # Кегль подбираем: в вертикали до 4 строк шириной 940, в горизонтали и квадрате — до 3 строк
        wrap = min(OW - 140, 1500)
        max_lines = 4 if OH > OW else 3
        for px in range(128, 60, -6):
            fnt = font("unbounded", 800, px)
            lines, cur = [], ""
            for w in title.split():
                test = (cur + " " + w).strip()
                if fnt.getlength(test) > wrap and cur:
                    lines.append(cur)
                    cur = w
                else:
                    cur = test
            lines.append(cur)
            if len(lines) <= max_lines and max(fnt.getlength(x) for x in lines) <= wrap + 60:
                break
        lh = int(px * 1.12)
        top = int(OH * (0.5 if on_seam else 0.72) - len(lines) * lh / 2)
        top = min(top, OH - len(lines) * lh - int(OH * 0.06))  # не упираться в нижний край
        accent = hex_rgba(req.get("accent") or "#F9DC0C")[:3]
        d = ImageDraw.Draw(img)
        stroke = max(6, px // 11)
        for i, line in enumerate(lines):
            y = top + i * lh
            # Последняя строка — фирменным цветом, как на обложках блогеров
            color = accent if i == len(lines) - 1 and len(lines) > 1 else (255, 255, 255)
            d.text((OW / 2 + 6, y + 8), line, font=fnt, fill=(0, 0, 0, 170), anchor="ma")
            d.text((OW / 2, y), line, font=fnt, fill=color, anchor="ma", stroke_width=stroke, stroke_fill=(0, 0, 0))
    if req.get("watermark", True) or req.get("badge"):
        img.alpha_composite(watermark_still((OW, OH)))
    img.convert("RGB").save(out_path, "JPEG", quality=92)
    return out_path
