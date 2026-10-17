"""Звук: слова-паразиты, громкость голоса, дорожка звуковых эффектов и синтез фоновой музыки.

Какие эффекты и где звучат — sfx_logic, сами звуки — sfx_kit (сэмплы CC0 из sfx/ или синтез).
"""

import os
import re
import wave

import numpy as np

import sfx_kit
from emoji_map import emoji_for
from paths import HOME

SR = 44100
ASSETS = os.path.join(HOME, "assets")

# ——— слова-паразиты ———
FILLERS_1 = {"э", "ээ", "эээ", "э-э", "э-э-э", "эм", "эмм", "мм", "ммм", "м-м", "а-а", "ну", "типа", "короче",
             "uh", "um", "uhm", "erm", "hmm"}
FILLERS_2 = {("как", "бы"), ("так", "сказать"), ("это", "самое"), ("в", "общем"), ("you", "know")}
_norm = re.compile(r"[^\w-]+", re.UNICODE)


def _n(text: str) -> str:
    return _norm.sub("", text.lower()).strip("-")


def mark_fillers(words: list[dict]) -> list[bool]:
    """Какие слова — паразиты. «ну» считаем паразитом только в начале фразы (после паузы/точки)."""
    flags = [False] * len(words)
    for i, w in enumerate(words):
        t = _n(w["text"])
        prev = words[i - 1] if i else None
        starts = prev is None or w["start"] - prev["end"] > 0.25 or re.search(r"[.!?…,]$", prev["text"])
        if t in FILLERS_1 and (t != "ну" or starts):
            flags[i] = True
        if i + 1 < len(words) and (t, _n(words[i + 1]["text"])) in FILLERS_2:
            flags[i] = flags[i + 1] = True
    return flags


def strip_fillers(text: str) -> str:
    """Убирает паразитов из обычного текста (для хук-заголовков)."""
    tokens = text.split()
    fake = [{"text": t, "start": i, "end": i + 0.5} for i, t in enumerate(tokens)]  # паузы нет — «ну» ловим только в начале
    flags = mark_fillers(fake)
    if tokens and _n(tokens[0]) == "ну":
        flags[0] = True
    kept: list[str] = []
    for t, f in zip(tokens, flags):
        if not f:
            kept.append(t)
        elif kept and t.endswith(",") and kept[-1].endswith(","):
            kept[-1] = kept[-1][:-1]  # «расскажу, типа, главный» → «расскажу главный»
    cleaned = " ".join(kept).strip(" ,.;:—-")
    return re.sub(r"\s+,", ",", cleaned)


PEAKS_VERSION = 2  # огибающая подробная — на таймлайне есть зум


def peaks_count(duration: float) -> int:
    """Сколько точек огибающей: 8 на секунду (при зуме на клип видно слова и паузы), но не меньше 600
    и не больше 12000 (часовое видео — ~70 КБ в ответе движка)."""
    return int(min(max(duration * 8, 600), 12000))


def compute_peaks(wav_path: str, count: int = 600) -> list[float]:
    """Огибающая громкости для таймлайна редактора (0..1)."""
    with wave.open(wav_path, "rb") as w:
        data = np.abs(np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32))
    if not len(data):
        return []
    block = max(1, len(data) // count)
    peaks = data[: block * count].reshape(-1, block).max(axis=1) if len(data) >= count else data
    peaks = peaks / (peaks.max() or 1)
    return [round(max(0.04, float(p)), 3) for p in peaks]


# ——— ключевые слова (подсветка в субтитрах) ———
KEY_STEMS = ("секрет", "ошибк", "главн", "никогда", "всегда", "деньг", "миллион", "важн", "запомн", "бесплатн",
             "лучш", "проблем", "правд", "stop", "secret", "never", "money", "free")


def is_key(text: str) -> bool:
    t = _n(text)
    if not t:
        return False
    return any(ch.isdigit() for ch in t) or t.startswith(KEY_STEMS) or emoji_for(text) in ("💰", "💸", "🤑", "🔥", "🏆", "❌")


# ——— синтез ———
def _write(path: str, data: np.ndarray):
    """data: float [-1..1], shape (n,) или (n, 2)."""
    if data.ndim == 1:
        data = np.stack([data, data], axis=1)
    pcm = (np.clip(data, -1, 1) * 32767).astype(np.int16)
    with wave.open(path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())


def _read(path: str) -> np.ndarray:
    with wave.open(path, "rb") as w:
        raw = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32767
        return raw.reshape(-1, w.getnchannels())


def _note(freq: float, dur: float, kind: str) -> np.ndarray:
    n = int(SR * dur)
    t = np.arange(n) / SR
    if kind == "ep":  # электропиано
        x = np.sin(2 * np.pi * freq * t) + 0.35 * np.sin(4 * np.pi * freq * t) * np.exp(-6 * t)
        env = np.exp(-2.2 * t) * np.minimum(1, t / 0.005)
    elif kind == "pad":
        x = sum(np.sin(2 * np.pi * freq * d * t) for d in (0.997, 1.0, 1.004)) / 3
        env = np.minimum(1, t / 0.6) * np.minimum(1, (dur - t) / 0.8)
    else:  # pluck
        x = np.sign(np.sin(2 * np.pi * freq * t)) * 0.4 + np.sin(2 * np.pi * freq * t)
        env = np.exp(-9 * t)
    return x * env


def _kick() -> np.ndarray:
    t = np.arange(int(SR * 0.35)) / SR
    f = 45 + 90 * np.exp(-18 * t)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-9 * t)


def _noise_hit(dur: float, decay: float, bright: bool, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    x = rng.standard_normal(int(SR * dur))
    if bright:
        x = np.diff(x, prepend=0)
    return x * np.exp(-decay * np.arange(len(x)) / SR) * 0.3


MIDI = lambda m: 440 * 2 ** ((m - 69) / 12)  # noqa: E731
PROGRESSIONS = {
    "lofi": [[57, 60, 64, 67], [53, 57, 60, 64], [48, 52, 55, 59], [55, 59, 62, 65]],  # Am7 Fmaj7 Cmaj7 G7
    "ambient": [[48, 55, 60, 64], [45, 52, 57, 60], [41, 48, 53, 57], [43, 50, 55, 59]],
    "drive": [[45, 52, 57, 60], [41, 48, 53, 57], [48, 55, 60, 64], [43, 50, 55, 59]],
}
TRACKS = {"lofi": ("Лоуфай", 84), "ambient": ("Эмбиент", 70), "drive": ("Драйв", 118), "cinema": ("Кино", 72)}


# ——— «Кино»: тёмная оркестровая подложка (стиль монтажа «Кино») ———
def _lp(x: np.ndarray, cutoff: float) -> np.ndarray:
    """Мягкий фильтр низких частот через FFT (scipy в движке нет): спад 24 дБ на октаву выше cutoff."""
    f = np.fft.rfftfreq(len(x), 1 / SR)
    return np.fft.irfft(np.fft.rfft(x) / (1 + (f / cutoff) ** 4), len(x))


def _env(n: int, attack: float, release: float) -> np.ndarray:
    e = np.ones(n)
    a, r = max(1, min(int(attack * SR), n // 2)), max(1, min(int(release * SR), n // 2))
    e[:a] = np.linspace(0, 1, a) ** 1.5
    e[n - r :] *= np.linspace(1, 0, r) ** 1.3
    return e


def _strings(m: float, dur: float, bright: float) -> np.ndarray:
    """Струнные: три чуть расстроенные «пилы» с вибрато, тёмный фильтр, медленная атака."""
    n = int(SR * dur)
    t = np.arange(n) / SR
    x = np.zeros(n)
    for v in range(3):
        f = MIDI(m) * 2 ** ((v - 1) * 9 / 1200) * (1 + 0.004 * np.sin(2 * np.pi * (5.1 + v * 0.37) * t + v))
        x += 2 * ((np.cumsum(f) / SR + v * 0.31) % 1.0) - 1
    return _lp(x / 3, bright) * _env(n, 0.7, 1.0)


def _piano(m: float, dur: float = 3.2) -> np.ndarray:
    """Фортепиано: обертоны с лёгкой негармоничностью, верхние гаснут быстрее."""
    n = int(SR * dur)
    t = np.arange(n) / SR
    f = MIDI(m)
    x = np.zeros(n)
    for k in range(1, 12):
        fk = f * k * np.sqrt(1 + 0.0004 * k * k)
        if fk > 15000:
            break
        x += np.sin(2 * np.pi * fk * t + k) / k ** 1.1 * np.exp(-t * (0.9 + 0.55 * k) * (0.6 + f / 900))
    return x * np.minimum(1, t / 0.004)


def _taiko(low: float = 55, dur: float = 1.4, seed: int = 0) -> np.ndarray:
    t = np.arange(int(SR * dur)) / SR
    f = low + (150 - low) * np.exp(-t * 28)
    x = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 3.2)
    x += _lp(np.random.default_rng(seed).standard_normal(len(t)), 900) * np.exp(-t * 30) * 0.5
    return np.tanh(x * 1.6)


def _boom(dur: float = 2.2) -> np.ndarray:
    t = np.arange(int(SR * dur)) / SR
    f = 32 + 48 * np.exp(-t * 9)
    x = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 2.0)
    return np.tanh(x * 1.8)


def _synth_cinema() -> np.ndarray:
    """8 тактов ля минора в 72 BPM: Am F C G Am F Dm E. Низкие струнные держат гармонию, сверху редкое фортепиано,
    тайко и «удар» отмечают начало петли и вторую половину, пульс — как сердце. Реверберация круговая: хвост
    последнего такта звучит в начале петли — шов не слышен."""
    beat = 60 / TRACKS["cinema"][1]
    bars = 8
    total = int(SR * beat * 4 * bars)
    dry = np.zeros((total, 2))
    wet_src = np.zeros((total, 2))  # что уходит в реверберацию

    def add(bus, sig, at, gain, pan=0.0):
        """Звук в петлю: то, что не влезло до конца, звучит с её начала — шов не слышен."""
        seg = sig * gain
        i, pos = int(at * SR) % total, 0
        while pos < len(seg):
            j = (i + pos) % total
            m = min(len(seg) - pos, total - j)
            bus[j : j + m, 0] += seg[pos : pos + m] * (1 - max(pan, 0))
            bus[j : j + m, 1] += seg[pos : pos + m] * (1 + min(pan, 0))
            pos += m

    prog = [(57, 0), (53, 1), (48, 1), (55, 1), (57, 0), (53, 1), (50, 0), (52, 2)]  # корень, 0 — минор, 1 — мажор, 2 — E
    thirds = {0: 3, 1: 4, 2: 4}
    for bar, (root, q) in enumerate(prog):
        t0 = bar * 4 * beat
        chord = [root, root + thirds[q], root + 7]
        # низкие струнные: корень двумя октавами ниже + квинта, весь такт
        add(dry, _strings(root - 24, 4 * beat + 1.0, 900), t0, 0.32)
        add(dry, _strings(root - 17, 4 * beat + 1.0, 1100), t0, 0.16, pan=0.25)
        add(wet_src, _strings(chord[1], 4 * beat + 1.0, 2400), t0, 0.07, pan=-0.3)
        add(wet_src, _strings(chord[2] + 12, 4 * beat + 1.0, 2600), t0, 0.05, pan=0.3)
        # фортепиано: редкий мотив, вторая половина петли чуть плотнее
        motif = [chord[0] + 12, chord[2] + 12, chord[1] + 12, chord[2] + 12] if bar >= 4 else [chord[0] + 12, chord[2] + 12]
        for k, m in enumerate(motif):
            at = t0 + (k * 4 / len(motif)) * beat
            add(wet_src, _piano(m, 3.0), at, 0.13 if k == 0 else 0.09, pan=0.15 * (k % 2 * 2 - 1))
        # пульс: низкий «удар сердца» на 1 и 3
        add(dry, _taiko(40, 0.6, bar), t0, 0.22)
        add(dry, _taiko(40, 0.6, bar + 50), t0 + 2 * beat, 0.14)
        if bar >= 4:  # вторая половина — тайко сильнее
            add(dry, _taiko(55, 1.4, bar + 100), t0, 0.35)
            add(dry, _taiko(62, 1.0, bar + 150), t0 + 3 * beat, 0.18, pan=-0.2)
    add(dry, _boom(), 0, 0.45)  # удар в начале петли
    add(dry, _boom(), 4 * 4 * beat, 0.3)

    # Круговая реверберация: экспоненциально гаснущий шум 2.4 с, свёртка по кругу длиной петли
    rng = np.random.default_rng(11)
    ir_n = int(SR * 2.4)
    ir = rng.standard_normal((ir_n, 2)) * np.exp(-np.arange(ir_n) / SR * 3.2)[:, None]
    ir = np.stack([_lp(ir[:, c], 5000) for c in range(2)], axis=1)
    wet = np.stack([np.fft.irfft(np.fft.rfft(wet_src[:, c], total) * np.fft.rfft(ir[:, c], total), total)
                    for c in range(2)], axis=1)
    wet *= np.abs(wet_src).max() / (np.abs(wet).max() + 1e-9) * 0.9
    out = dry + wet_src * 0.75 + wet
    out = np.tanh(out * 1.2)
    out /= np.abs(out).max() + 1e-9
    return out * 0.8


def synth_track(kind: str) -> np.ndarray:
    """8 тактов, закольцовываются без щелчка."""
    if kind == "cinema":
        return _synth_cinema()
    bpm = TRACKS[kind][1]
    beat = 60 / bpm
    bars = 8
    total = int(SR * beat * 4 * bars)
    out = np.zeros((total, 2))

    def add(sig, at, gain, pan=0.0):
        i = int(at * SR)
        if i >= total:
            return
        seg = sig[: total - i] * gain
        out[i : i + len(seg), 0] += seg * (1 - max(pan, 0))
        out[i : i + len(seg), 1] += seg * (1 + min(pan, 0))

    prog = PROGRESSIONS[kind]
    for bar in range(bars):
        chord = prog[bar % 4]
        t0 = bar * 4 * beat
        if kind == "ambient":
            for k, m in enumerate(chord):
                add(_note(MIDI(m), 4 * beat + 0.8, "pad"), t0, 0.16, pan=(k - 1.5) * 0.3)
        elif kind == "lofi":
            for k, m in enumerate(chord):
                add(_note(MIDI(m), 2 * beat, "ep"), t0 + k * 0.012, 0.13, pan=(k - 1.5) * 0.2)
                add(_note(MIDI(m), 2 * beat, "ep"), t0 + 2.5 * beat + k * 0.012, 0.09, pan=(k - 1.5) * 0.2)
            add(_note(MIDI(chord[0] - 12), 4 * beat, "pad"), t0, 0.2)
            for b in range(4):
                swing = 0.06 if b % 2 else 0
                add(_kick(), t0 + b * beat, 0.55 if b in (0, 2) else 0)
                add(_noise_hit(0.18, 22, False, bar * 4 + b), t0 + b * beat, 0.35 if b in (1, 3) else 0)
                add(_noise_hit(0.05, 60, True, 99 + b), t0 + (b + 0.5 + swing) * beat, 0.18, pan=0.3)
        else:  # drive
            arp = chord + [chord[1] + 12, chord[2] + 12, chord[1] + 12, chord[3]]
            for s in range(16):
                add(_note(MIDI(arp[s % 8]), beat * 0.5, "pluck"), t0 + s * beat / 4, 0.07, pan=0.4 if s % 2 else -0.4)
            add(_note(MIDI(chord[0] - 12), 4 * beat, "pad"), t0, 0.22)
            for b in range(4):
                add(_kick(), t0 + b * beat, 0.6)
                add(_noise_hit(0.05, 55, True, 7 + b), t0 + (b + 0.5) * beat, 0.22, pan=-0.2)
                add(_noise_hit(0.2, 18, False, 50 + b), t0 + b * beat, 0.3 if b in (1, 3) else 0)

    if kind == "lofi":  # треск пластинки
        rng = np.random.default_rng(3)
        crackle = (rng.random(total) > 0.9993) * rng.standard_normal(total) * 0.25
        out += crackle[:, None]
    out /= np.abs(out).max() + 1e-9
    return out * 0.8


def asset(name: str) -> str:
    """Путь к звуку: эффект из набора (sfx_kit) или сгенерированная музыка (music_lofi…) — её делаем один раз."""
    if name.startswith("music_") and name[6:] in TRACKS:
        os.makedirs(ASSETS, exist_ok=True)
        path = os.path.join(ASSETS, f"{name}.wav")
        if not os.path.exists(path):
            _write(path, synth_track(name[6:]))
        return path
    return sfx_kit.path(name)


def voice_level(wav_path: str, words: list[dict]) -> float | None:
    """Громкость речи (RMS, dBFS) — только по участкам, где говорят. По ней эффекты ставятся под голос."""
    try:
        with wave.open(wav_path, "rb") as w:
            sr = w.getframerate()
            data = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32767
    except (OSError, wave.Error, EOFError):
        return None
    mask = np.zeros(len(data), dtype=bool)
    for wd in words:
        mask[int(max(wd["start"], 0) * sr) : int(max(wd["end"], 0) * sr)] = True
    speech = data[mask]
    if len(speech) < sr:  # меньше секунды речи — не мерим
        return None
    rms = float(np.sqrt(np.mean(speech**2)))
    return round(20 * np.log10(max(rms, 1e-5)), 1)


SOUND_VERSION = 1  # версия разметки «звук между словами»: при изменении логики пересчитываем


def sound_gaps(wav_path: str, words: list[dict]) -> list[list[float]] | None:
    """Где между словами звучит не тишина — музыка, шум зала, смех: такие места «Убирать паузы» не режет
    (render.keep_intervals и keepIntervals в редакторе), иначе музыка рвётся на куски.

    Кадры по 50 мс, громкость каждого — против уровня речи S и тишины N этого же ролика: громко, если кадр ближе
    к речи, чем к тишине (порог N + (S − N) / 2, но не ниже S − 30 дБ и не выше S − 10 дБ). Речь (слова ±0,1 с)
    вычитаем. Отрезки [a, b] не короче 0,3 с; громкое с разрывом до 0,2 с — один отрезок. None — не измерить."""
    try:
        with wave.open(wav_path, "rb") as w:
            sr = w.getframerate()
            data = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32767
    except (OSError, wave.Error, EOFError):
        return None
    hop = max(1, int(sr * 0.05))
    n = len(data) // hop
    if n < 20:
        return None
    frames = data[: n * hop].reshape(n, hop)
    db = 20 * np.log10(np.maximum(np.sqrt(np.mean(frames**2, axis=1)), 1e-5))
    speech = np.zeros(n, dtype=bool)
    for wd in words:
        speech[max(0, int(wd["start"] / 0.05)) : max(0, int(wd["end"] / 0.05) + 1)] = True
    if speech.sum() < 20:  # меньше секунды речи — не с чем сравнивать
        return None
    s_db = float(np.median(db[speech]))
    n_db = float(np.percentile(db, 10))
    thr = min(s_db - 10, max(n_db + (s_db - n_db) / 2, s_db - 30))
    near = speech.copy()  # слова ±0,1 с: хвосты слов — это речь, а не звук между словами
    for k in (1, 2):
        near[k:] |= speech[:-k]
        near[:-k] |= speech[k:]
    loud = (db > thr) & ~near
    out: list[list[float]] = []
    i = 0
    while i < n:
        if not loud[i]:
            i += 1
            continue
        j = i
        while j < n and (loud[j] or loud[j : j + 5].any()):  # разрыв до 0,2 с — тот же звук
            j += 1
        if j - i >= 6:  # 0,3 с и дольше
            out.append([round(i * 0.05, 2), round(j * 0.05, 2)])
        i = j
    return out


def build_music_track(music_path: str, ffmpeg: str, total: float, speech: list[tuple[float, float]],
                      volume: float, out_path: str, duck: float = 0.22):
    """Музыка под рилс: закольцована, тише на речи (по таймкодам слов), с плавными входом и концовкой."""
    import subprocess

    raw = subprocess.run(
        [ffmpeg, "-v", "error", "-i", music_path, "-ac", "2", "-ar", str(SR), "-f", "s16le", "-"],
        capture_output=True, check=True,
    ).stdout
    src = np.frombuffer(raw, dtype=np.int16).astype(np.float32).reshape(-1, 2) / 32767
    n = int(SR * total)
    if not len(src) or not n:
        _write(out_path, np.zeros((max(n, 1), 2)))
        return
    reps = n // len(src) + 1
    music = np.tile(src, (reps, 1))[:n]

    # Огибающая: 1 в паузах, duck на речи; короткие паузы между словами не «проваливаются»
    target = np.ones(n, dtype=np.float32)
    merged: list[list[float]] = []
    for a, b in sorted(speech):
        if merged and a - merged[-1][1] < 0.35:
            merged[-1][1] = max(merged[-1][1], b)
        else:
            merged.append([a, b])
    for a, b in merged:
        target[int(max(a - 0.08, 0) * SR) : int(min(b + 0.15, total) * SR)] = duck
    win = int(SR * 0.12)  # сглаживание ~120 мс, чтобы не было «качелей»
    kernel = np.ones(win, dtype=np.float32) / win
    env = np.convolve(target, kernel, mode="same")

    fade_in, fade_out = min(int(SR * 0.6), n // 4), min(int(SR * 1.2), n // 3)
    env[:fade_in] *= np.linspace(0, 1, fade_in)
    env[n - fade_out :] *= np.linspace(1, 0, fade_out)
    _write(out_path, music * (env * volume)[:, None])


def build_sfx_track(events: list[dict], total: float, out_path: str):
    """Все эффекты клипа — одной дорожкой (события из sfx_logic.clip_sfx). t — начало сэмпла в шкале готового
    рилса (может быть < 0 — начало обрезается), gain — громкость, rate — скорость (высота) воспроизведения."""
    n = int(SR * total)
    track = np.zeros((max(n, 1), 2), dtype=np.float32)
    samples: dict[str, np.ndarray] = {}
    for e in events:
        if e["type"] not in samples:
            samples[e["type"]] = _read(asset(e["type"]))
        s = samples[e["type"]]
        rate = float(e.get("rate") or 1.0)
        if abs(rate - 1) > 1e-4:  # сдвиг высоты — пересэмплированием, как playbackRate в превью
            m = max(1, int(len(s) / rate))
            pos = np.arange(m) * rate
            s = np.stack([np.interp(pos, np.arange(len(s)), s[:, c]) for c in range(s.shape[1])], axis=1)
        if s.shape[1] == 1:
            s = np.repeat(s, 2, axis=1)
        i = int(round(e["t"] * SR))
        if i < 0:
            s, i = s[-i:], 0
        if i >= n or not len(s):
            continue
        seg = s[: n - i]
        track[i : i + len(seg)] += seg * float(e.get("gain", 0.3))
    fade = min(int(SR * 0.04), n)  # клип зацикливается — хвосты гасим к концу без щелчка
    if fade:
        track[n - fade : n] *= np.linspace(1, 0, fade, dtype=np.float32)[:, None]
    _write(out_path, track[:n])
