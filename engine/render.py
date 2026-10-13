"""Сборка готового рилса 1080×1920 через FFmpeg."""

import glob
import json
import math
import os
import shutil
import subprocess
from functools import lru_cache

import audio_fx
import edit_plan
import face_track
import sfx_kit
import sfx_logic
from emoji_map import phrase_emoji
from captions_render import H, W, canvas_of, region_h, region_top, render_caption, render_hook, render_watermark


BRAND = os.path.join(os.path.dirname(os.path.abspath(__file__)), "brand")
OUTRO_LEN = 5.0  # концовка-логотип «clip → clipzy» со звуком: brand/outro_9x16.mp4 и outro_16x9.mp4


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
                   cuts: list | None = None) -> list[tuple[float, float]]:
    """Какие куски исходника оставить: выкидываем тишину длиннее min_gap, слова-паразиты и то, что человек вырезал
    сам (cuts — пары [начало, конец] в секундах исходника). manual — слова из субтитров, которые человек вписал сам
    (распознавание их пропустило): это речь — не паразиты, и кусок под ними как тишину не режем.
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

        lead = remove_pauses or flags[0]
        a = max(start, keep[0]["start"] - (pad if remove_pauses else 0.04)) if lead else start
        spans = []
        reach = -math.inf  # докуда уже звучит речь
        for cur, nxt in zip(keep, keep[1:]):
            # С вписанными словами отрезки речи накладываются (длинное вписанное слово накрывает распознанные) —
            # паузу меряем от самого дальнего конца речи, иначе резали бы посреди слова. Без них — как раньше
            reach = max(reach, cur["end"]) if hand else cur["end"]
            if any(reach <= f["start"] < nxt["start"] for f in fillers):
                cut = (reach + 0.04, nxt["start"] - 0.04)  # паразит — режем вплотную
            elif remove_pauses and nxt["start"] - reach > min_gap:
                cut = (reach + pad, nxt["start"] - pad)
            else:
                continue
            if cut[1] - cut[0] > 0.05:
                spans.append((a, cut[0]))
                a = cut[1]
        last = max(w["end"] for w in keep) if hand else keep[-1]["end"]
        trail = remove_pauses or flags[-1]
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


# ——— субтитры ———
def build_caption_track(phrases, intervals, opts, workdir) -> tuple[str, list[tuple[float, float]]]:
    """PNG на каждое состояние субтитра + ffconcat-файл с длительностями. Возвращает путь и окна фраз."""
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
        for i, (s, _) in enumerate(mapped):
            nxt = mapped[i + 1][0] if i + 1 < len(mapped) else p1
            states.append([s, max(nxt, s + 0.04), texts, i, emo])

    states.sort(key=lambda s: s[0])
    # Короткие дыры между фразами не показываем пустыми — иначе субтитр мигает
    for cur, nxt in zip(states, states[1:]):
        if 0 < nxt[0] - cur[1] < 0.35:
            cur[1] = nxt[0]

    cache: dict = {}

    def png_for(key) -> str:
        if key not in cache:
            path = os.path.join(workdir, f"cap_{len(cache):04d}.png")
            if key == "blank":
                from PIL import Image
                cw, ch = opts.get("canvas", (W, H))
                Image.new("RGBA", (cw, region_h(ch)), (0, 0, 0, 0)).save(path)
            else:
                words, active, emo = key
                render_caption(list(words), active, opts["style"], opts["size"], opts["center_y"],
                               opts.get("accent"), opts.get("text_color"), emo or False,
                               canvas=opts.get("canvas", (W, H))).save(path)
            cache[key] = path
        return cache[key]

    lines = ["ffconcat version 1.0"]
    t = 0.0
    last = png_for("blank")
    for s0, s1, words, active, emo in states:
        s0, s1 = max(s0, t), min(s1, total)
        if s1 <= s0:
            continue
        if s0 - t > 0.001:
            lines += [f"file '{png_for('blank').replace(os.sep, '/')}'", f"duration {s0 - t:.3f}"]
        last = png_for((tuple(words), active, emo))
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


def split_panels(speakers: list[dict], sw: int, sh: int, ow: int, oh: int):
    """«Экран пополам»: в горизонтальном кадре участники рядом, в вертикальном и квадратном — друг над другом.
    Возвращает (рядом ли, размер окна в кадре, окна исходника)."""
    side = ow > oh
    pw_o, ph_o = (ow // 2, oh) if side else (ow, oh // 2)
    return side, (pw_o, ph_o), [face_track.panel_rect(p, sw, sh, pw_o / ph_o) for p in speakers[:2]]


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


def render_clip(src: str, meta: dict, words: list[dict], req: dict, workdir: str, out_path: str, on_progress,
                plan: dict | None = None, music_path: str | None = None, track: dict | None = None,
                speakers: list[dict] | None = None, voice_db: float | None = None):
    os.makedirs(workdir, exist_ok=True)
    start, end = float(req["start"]), float(req["end"])

    # Грубый seek до начала клипа: декодировать час видео ради последней минуты незачем
    offset = max(0.0, start - 1.0)
    # Слова, которые человек вписал в субтитры сам, — тоже речь: паузы под ними не вырезаем, звуки ставим и по ним
    manual = [w for ph in req.get("phrases", []) for w in ph["words"] if w.get("manual")]
    speech_words = words + manual if manual else words
    cuts = clip_cuts(req.get("cuts"), start, end)
    intervals = keep_intervals(words, start, end, req.get("removePauses", False), req.get("removeFillers", False),
                               manual=manual, cuts=cuts)
    if not intervals:
        raise RuntimeError("Вырезан весь клип")  # сайт и create_render такого не пропускают
    local = [(a - offset, b - offset) for a, b in intervals]
    total = sum(b - a for a, b in intervals)

    phrases = []
    drop_fillers = req.get("removeFillers", False)
    for ph in req.get("phrases", []):
        # Слово целиком внутри выреза не звучит — и в субтитрах его нет (иначе мелькнуло бы на кадр у склейки)
        ws = [w for w in ph["words"] if w["end"] > start and w["start"] < end
              and not (drop_fillers and w.get("filler") and not w.get("manual"))
              and not any(a <= w["start"] and w["end"] <= b for a, b in cuts)]
        if ws:
            phrases.append({"words": ws, **({"emoji": ph["emoji"]} if "emoji" in ph else {})})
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
    concat_path, windows = build_caption_track(phrases, intervals, opts, workdir)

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
        x = f"{sw - cw}*({face_track.position_expr(face_track.thin(pts))})"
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
    split = req.get("layout") == "split" and speakers is not None and len(speakers) >= 2
    side, (pw_o, ph_o), panels = split_panels(speakers, sw, sh, OW, OH) if split else (False, (0, 0), [])

    inputs = ["-ss", f"{offset:.3f}", "-t", f"{end - offset + 0.5:.3f}", "-i", src,
              "-f", "concat", "-safe", "0", "-i", concat_path]
    idx = 2
    hook_idx = wm_idx = None
    if req.get("hook"):
        hook_png = os.path.join(workdir, "hook.png")
        # Где лицо в готовом кадре — чтобы хук его не закрыл
        face_out = None
        if split:
            # лицо на 52% высоты окна: рядом — 0.52 кадра, друг над другом — у верхнего 0.26
            face_out = 0.52 if side else 0.26
        elif req.get("faceY") is not None:
            face_out = ((OH - fg_h) / 2 + (float(req["faceY"]) * sh - cy) / ch * fg_h) / OH
        render_hook(req["hook"], face_out, opts["center_y"], canvas=(OW, OH)).save(hook_png)
        # Хук на экране первые HOOK_END секунд и уходит плавно (на уход — «вжух»)
        inputs += ["-loop", "1", "-framerate", "30", "-t", f"{edit_plan.HOOK_END:.2f}", "-i", hook_png]
        hook_idx, idx = idx, idx + 1
    # Водяной знак: во Free всегда, на платных — если сами добавили (кнопка в редакторе)
    if req.get("watermark", True) or req.get("badge"):
        wm_png = os.path.join(workdir, "watermark.png")
        render_watermark((OW, OH)).save(wm_png)
        inputs += ["-i", wm_png]
        wm_idx, idx = idx, idx + 1

    audio = meta.get("has_audio", True)
    # Громкость звука исходника (голоса): 1 — как есть; множитель амплитуды, как volume у <video> в превью.
    # 0 — голос не слышен совсем, музыка и эффекты остаются
    voice = min(max(float(req.get("voiceVolume", 100)), 0.0), 100.0) / 100

    # Звуковые эффекты — одной дорожкой в шкале готового рилса
    sfx_idx = music_idx = None
    events = clip_sfx(plan, req, start, end, intervals, total, speech_words, phrases, track, bool(follow), split, voice_db)
    if events:
        sfx_wav = os.path.join(workdir, "sfx.wav")
        audio_fx.build_sfx_track(events, total, sfx_wav)
        inputs += ["-i", sfx_wav]
        sfx_idx, idx = idx, idx + 1
    if music_path:
        # Речь в шкале готового рилса — по ней музыка приглушается
        speech = [
            (map_time(w["start"], intervals), map_time(w["end"], intervals))
            for ph in phrases for w in ph["words"] if inside(w["start"], intervals)
        ]
        vol = max(0.0, min(float(req.get("musicVolume", 35)), 100.0)) / 100 * 0.5
        music_wav = os.path.join(workdir, "music.wav")
        # Приглушение считается по таймкодам слов, а не по звуку: без голоса (в видео нет звука или его выключили)
        # музыка не проседает на неслышной речи — играет ровно
        audio_fx.build_music_track(music_path, tool("ffmpeg"), total, speech if audio and voice > 0 else [], vol, music_wav)
        inputs += ["-i", music_wav]
        music_idx, idx = idx, idx + 1
    # Концовка-логотип со звуком — вместе с водяным знаком по кнопке в редакторе (на платных тарифах)
    outro_idx = None
    if req.get("badge"):
        inputs += ["-i", os.path.join(BRAND, "outro_16x9.mp4" if OW > OH else "outro_9x16.mp4")]
        outro_idx, idx = idx, idx + 1
    full = total + (OUTRO_LEN if outro_idx is not None else 0.0)

    f = []
    for k, (a, b) in enumerate(local):
        f.append(f"[0:v]trim=start={a:.3f}:end={b:.3f},setpts=PTS-STARTPTS[v{k}]")
        if audio:
            f.append(f"[0:a]atrim=start={a:.3f}:end={b:.3f},asetpts=PTS-STARTPTS[a{k}]")
    n = len(local)
    pairs = "".join(f"[v{k}][a{k}]" if audio else f"[v{k}]" for k in range(n))
    f.append(f"{pairs}concat=n={n}:v=1:a={1 if audio else 0}[vc]" + ("[ac]" if audio else ""))
    if split:
        f.append("[vc]fps=30,setsar=1,split[s0][s1]")
        for k, p in enumerate(panels):
            pw, ph = int(p["w"] * sw) // 2 * 2, int(p["h"] * sh) // 2 * 2
            px, py = int(p["x"] * sw), int(p["y"] * sh)
            f.append(f"[s{k}]crop={pw}:{ph}:{px}:{py},scale={pw_o}:{ph_o}:flags=lanczos,setsar=1[p{k}]")
        if side:
            f.append(f"[p0][p1]hstack=2,drawbox=x={OW // 2 - 3}:y=0:w=6:h={OH}:color=black@0.85:t=fill[vb]")
        else:
            f.append(f"[p0][p1]vstack=2,drawbox=x=0:y={OH // 2 - 3}:w={OW}:h=6:color=black@0.85:t=fill[vb]")
    else:
        f.append(f"[vc]fps=30,setsar=1" + ("[vsrc];[vsrc]split[vfg0][vbg0]" if blur_bg else "[vfg0]"))
        f.append(f"[vfg0]{fg_chain}[vfg]")
    fg = "vfg"

    if split:
        pass
    elif req.get("zoom") and (plan["shots"] or plan["accents"]):
        # Монтажный ритм: планы (джамп-кат), медленный наезд и плавные наезды на акцентах — к лицу.
        # Кадр увеличиваем в z раз (zoom_size) и вырезаем окно по zoom_window (zoom_crop); кроп без округления
        # до чётного (exact) — лицо встаёт в свою точку с точностью до пикселя
        z = edit_plan.zoom_expr(to_out(plan["shots"], start, end, intervals), to_out(plan["accents"], start, end, intervals))
        zw, zh = zoom_size(z, fg_w, fg_h)
        f.append(
            f"[{fg}]scale=w='{zw}':h='trunc(ow*{fg_h}/{fg_w}/2)*2':eval=frame:flags=bicubic,"
            f"crop={fg_w}:{fg_h}:{zoom_crop(zw, fg_w, fx, gx)}:{zoom_crop(zh, fg_h, fy, gy)}:exact=1[vfgz]"
        )
        fg = "vfgz"

    if split:
        pass
    elif blur_bg:
        # Размытая копия видео на фоне: уменьшаем, размываем, увеличиваем — быстро и мягко
        f.append(
            f"[vbg0]scale={OW // 4}:{OH // 4}:force_original_aspect_ratio=increase,crop={OW // 4}:{OH // 4},"
            f"boxblur=12:2,eq=brightness=-0.12:saturation=1.15,scale={OW}:{OH}[vbg]"
        )
        f.append(f"[vbg][{fg}]overlay=({OW}-w)/2:({OH}-h)/2[vb]")
    else:
        f.append(f"[{fg}]null[vb]")
    last = "vb"

    f.append(f"[{last}][1:v]overlay=0:{region_top(opts['center_y'], OH)}:eof_action=pass[vcap]")
    last = "vcap"
    if hook_idx is not None:
        out_at = edit_plan.HOOK_END - HOOK_FADE
        f.append(f"[{hook_idx}:v]format=rgba,fade=t=out:st={out_at:.3f}:d={HOOK_FADE}:alpha=1[hk]")
        f.append(f"[{last}][hk]overlay=0:0:eof_action=pass[vh]")
        last = "vh"
    if wm_idx is not None:
        f.append(f"[{last}][{wm_idx}:v]overlay=0:0[vw]")
        last = "vw"
    if req.get("progressBar"):
        f.append(f"[{last}]drawbox=x=0:y=ih-14:w='iw*t/{total:.3f}':h=14:color=0xFFD60A@0.95:t=fill[vp]")
        last = "vp"
    f.append(f"[{last}]format=yuv420p[{'vmain' if outro_idx is not None else 'vout'}]")

    # Звук: голос + музыка (приглушается, когда говорят) + эффекты
    fmt = "aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo"
    mix = []
    if audio and voice > 0:
        f.append(f"[ac]{fmt}" + (f",volume={voice:.3f}" if voice < 1 else "") + "[voice0]")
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
        f.append(f"anullsrc=r=44100:cl=stereo,atrim=duration={total:.3f}[silence]")
        mix.append("silence")
    has_out_audio = bool(mix)
    if len(mix) > 1:
        f.append("".join(f"[{m}]" for m in mix) + f"amix=inputs={len(mix)}:normalize=0:duration=first,{limiter()}[aout]")
    elif mix:
        f.append(f"[{mix[0]}]anull[aout]")
    aout = "aout"
    if outro_idx is not None:
        # Клип ровно total секунд (звук — тишиной, если его нет), следом концовка; квадрат — центр вертикальной
        if has_out_audio:
            f.append(f"[aout]apad,atrim=duration={total:.3f},afade=t=out:st={max(total - 0.12, 0):.3f}:d=0.12[amain]")
        else:
            f.append(f"anullsrc=r=44100:cl=stereo,atrim=duration={total:.3f}[amain]")
        f.append(f"[vmain]fps=30,trim=duration={total:.3f},setpts=PTS-STARTPTS,setsar=1[vm]")
        f.append(f"[{outro_idx}:v]fps=30,scale={OW}:{OH}:force_original_aspect_ratio=increase,crop={OW}:{OH},"
                 f"setsar=1,format=yuv420p[vo]")
        f.append(f"[{outro_idx}:a]{fmt},volume=0.85[ao]")
        f.append("[vm][amain][vo][ao]concat=n=2:v=1:a=1[vout][aend]")
        aout, has_out_audio = "aend", True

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
                 speakers: list[dict] | None = None):
    """Обложка в формате клипа (9:16, 16:9, 1:1): кадр в момент t с тем же кадрированием, что и в клипе,
    и крупный заголовок."""
    from PIL import Image, ImageDraw, ImageFilter

    from captions_render import font, hex_rgba

    OW, OH = canvas_of(req.get("aspect"))
    frame = grab_frame(src, float(req["t"]))
    sw, sh = frame.size
    split = req.get("layout") == "split" and speakers is not None and len(speakers) >= 2
    side = False
    if split:
        side, (pw_o, ph_o), panels = split_panels(speakers, sw, sh, OW, OH)  # type: ignore[arg-type]
        img = Image.new("RGB", (OW, OH))
        for k, p in enumerate(panels):
            box = (int(p["x"] * sw), int(p["y"] * sh), int((p["x"] + p["w"]) * sw), int((p["y"] + p["h"]) * sh))
            img.paste(frame.crop(box).resize((pw_o, ph_o), Image.LANCZOS), (k * pw_o, 0) if side else (0, k * ph_o))
        d = ImageDraw.Draw(img)
        if side:
            d.rectangle((OW // 2 - 3, 0, OW // 2 + 3, OH), fill=(0, 0, 0))
        else:
            d.rectangle((0, OH // 2 - 3, OW, OH // 2 + 3), fill=(0, 0, 0))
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
        img.alpha_composite(render_watermark((OW, OH)))
    img.convert("RGB").save(out_path, "JPEG", quality=92)
    return out_path
