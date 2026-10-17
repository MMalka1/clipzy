"""Стиль монтажа «Кино», часть 2: вставки B-roll и стоп-кадр на цитате.

B-roll — рисованные сцены в палитре «золото на чёрном» (brand/broll/<тема>.mp4, собирает tools/broll/render.mjs):
на слове по теме (деньги, время, рост, работа, аудитория, мысль) картинка на 1.6 с уходит во вставку, голос и
субтитры идут дальше. Стоп-кадр — на чёрно-белой цитате кадр замирает и медленно наезжает, а голос продолжает.
Выбор — та же логика, что cinemaBrolls / cinemaFreeze в src/lib/cinema.ts сайта: превью = готовое видео.
"""
import os
import re
import subprocess

BROLL_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "brand", "broll")
BROLL_LEN = 1.6  # вставка на экране, с (время клипа)
BROLL_LEAD = 0.1  # начинается чуть раньше слова
BROLL_GAP = 6.0  # между вставками — не меньше
BROLL_FADE_IN, BROLL_FADE_OUT = 0.12, 0.18

# Тема слова: по началу слова (stems) или целиком (words). Порядок важен: слово берёт первую подходящую тему.
# Слова короткие и частые («час» — «часто», «иде» — «идёт») — только целиком
THEMES: list[tuple[str, tuple[str, ...], frozenset[str]]] = [
    ("money",
     ("деньг", "денег", "денеж", "рубл", "доллар", "миллион", "миллиард", "зарплат", "заработ", "доход", "прибыл",
      "богат", "бабк", "капитал", "инвест", "money", "cash", "dollar", "million", "billion", "salar", "income",
      "profit", "wealth", "invest"),
     frozenset({"евро", "rich"})),
    ("time",
     ("времен", "время", "минут", "секунд", "ежедневн", "десятилет", "дедлайн", "time", "hour", "minute", "deadline",
      "decade", "year", "clock"),
     frozenset({"час", "часа", "часов", "часы", "год", "года", "годы", "годами", "лет"})),
    ("growth",
     ("рост", "расти", "растет", "растут", "вырос", "выраст", "развива", "развити", "успех", "успеш", "мечт",
      "будущ", "вершин", "побед", "достиг", "growth", "grow", "success", "dream", "future", "goal", "summit",
      "achiev"),
     frozenset({"win", "wins"})),
    ("work",
     ("бизнес", "компани", "офис", "клиент", "карьер", "предприним", "стартап", "город", "business", "compan",
      "office", "client", "career", "startup"),
     frozenset({"работа", "работу", "работе", "работы", "работой", "city", "work", "job", "jobs"})),
    ("audience",
     ("аудитор", "подписчик", "зрител", "популярн", "известн", "блог", "публик", "толп", "audience", "follower",
      "subscriber", "viewer", "famous", "crowd"),
     frozenset({"fans"})),
    ("idea",
     ("мысл", "задума", "осознал", "осознан", "решени", "решил", "понял", "idea", "thought", "realiz", "decision",
      "decid"),
     frozenset({"идея", "идеи", "идею", "идей", "идеей", "идеями"})),
]


def theme_of(text: str) -> str | None:
    """Тема слова субтитров или None. Регистр, «ё» и знаки препинания не важны."""
    w = re.sub(r"[^a-zа-я0-9]", "", text.lower().replace("ё", "е"))
    if len(w) < 3:
        return None
    for name, stems, words in THEMES:
        if w in words or w.startswith(stems):
            return name
    return None


def broll_max(total: float) -> int:
    """Сколько вставок в клипе такой длины: в коротком одна, в длинном до трёх."""
    return 1 if total < 20 else 2 if total < 45 else 3


def cinema_brolls(phrases: list[dict], start: float, end: float, cuts, hook: bool, quote: dict | None,
                  callouts: list[dict], clip_time, total: float, ru: bool) -> list[dict]:
    """Вставки клипа: [{"theme", "at"}], at — время клипа (без тизера и ускорения), когда вставка появляется.
    phrases — фразы субтитров, уже без вырезанных слов. Не в хуке, не у края клипа, не на цитате и не на крупной
    сумме, не чаще раза в BROLL_GAP с, каждая тема — один раз; деньги — монеты с ₽ при русских субтитрах."""
    busy = []
    if quote:
        busy.append((clip_time(quote["start"]) - 0.6, clip_time(quote["end"]) + 0.7))
    for c in callouts:
        busy.append((clip_time(c["at"]) - 0.3, clip_time(c["at"]) + 1.6))
    lo = 3.4 if hook else 1.0
    out: list[dict] = []
    used: set[str] = set()
    last = -99.0
    for ph in phrases:
        for w in ph["words"]:
            th = theme_of(w["text"])
            if th is None or th in used:
                continue
            s = float(w["start"])
            if s < start or s > end or any(a <= s <= b for a, b in cuts):
                continue
            at = clip_time(s) - BROLL_LEAD
            if at < lo or at + BROLL_LEN > total - 0.6 or at - last < BROLL_GAP:
                continue
            if any(at < b and a < at + BROLL_LEN for a, b in busy):
                continue
            out.append({"theme": "money_rub" if th == "money" and ru else th, "at": round(at, 3)})
            used.add(th)
            last = at
            if len(out) >= broll_max(total):
                return out
    return out


def broll_path(theme: str) -> str:
    return os.path.join(BROLL_DIR, f"{theme}.mp4")


def broll_filters(inp: str, out: str, k: int, ow: int, oh: int, at: float, grade: str | None = None) -> list[str]:
    """Фильтры вставки: вход inp (уже обрезан до BROLL_LEN) → out, кадр ow×oh в момент at собранного ролика,
    с плавным входом и уходом (по прозрачности). Рисованная (1080×1920): вертикаль — как есть; квадрат — середина
    по высоте; горизонталь — целиком по высоте, по бокам размытая копия. Стоковая (grade — цвет «Кино»): любой
    размер и частота кадров — заполнить кадр и обрезать по центру, покрасить как клип."""
    tail = (f"format=rgba,fade=t=in:st=0:d={BROLL_FADE_IN}:alpha=1,"
            f"fade=t=out:st={BROLL_LEN - BROLL_FADE_OUT:.3f}:d={BROLL_FADE_OUT}:alpha=1,"
            f"setpts=PTS-STARTPTS+{at:.3f}/TB[{out}]")
    if grade is not None:
        return [f"[{inp}]fps=30,scale={ow}:{oh}:force_original_aspect_ratio=increase:flags=lanczos,crop={ow}:{oh},"
                f"setsar=1,{grade},{tail}"]
    if ow * 16 == oh * 9:
        return [f"[{inp}]scale={ow}:{oh}:flags=lanczos,{tail}"]
    if oh >= ow:
        return [f"[{inp}]scale={ow}:-2:flags=lanczos,crop={ow}:{oh}:0:(ih-{oh})*0.53,{tail}"]
    fg_w = int(oh * 9 / 16) // 2 * 2
    return [f"[{inp}]split[brf{k}][brb{k}]",
            f"[brb{k}]scale={ow // 4}:{oh // 4}:force_original_aspect_ratio=increase,crop={ow // 4}:{oh // 4},"
            f"boxblur=12:2,eq=brightness=-0.12,scale={ow}:{oh}[brbg{k}]",
            f"[brf{k}]scale={fg_w}:{oh}:flags=lanczos[brfg{k}]",
            f"[brbg{k}][brfg{k}]overlay=({ow}-w)/2:0,{tail}"]


# ——— титр-концовка и вспышки-переходы ———
ENDCARD_LEN = 2.0  # титр на последних 2 с клипа (субтитры в это время не показываем)
ENDCARD_MIN_CLIP = 10.0  # в коротком клипе концовке не место
ENDCARD_MAX_WORDS = 12
FLASH_COLOR, FLASH_PEAK = "0xFFE2B0", 0.45  # тёплая вспышка, как засветка плёнки
FLASH_IN, FLASH_OUT = 0.05, 0.22


def _clean(text: str) -> str:
    return re.sub(r"^[«\"'(]+|[,.;:!?…»\"')]+$", "", text.strip())


def cinema_endcard(quote: dict | None, phrases: list[dict], hook: str | None, total: float) -> str | None:
    """Главная мысль клипа для титра-концовки: сильная цитата (её слова из субтитров, 2–12 слов), иначе хук.
    None — клип короче ENDCARD_MIN_CLIP или сказать нечего. То же — cinemaEndcard в src/lib/cinema.ts."""
    if total < ENDCARD_MIN_CLIP:
        return None
    if quote:
        words = [_clean(w["text"]) for ph in phrases for w in ph["words"]
                 if w["start"] >= quote["start"] - 0.05 and w["end"] <= quote["end"] + 0.05]
        words = [w for w in words if w]
        if 2 <= len(words) <= ENDCARD_MAX_WORDS:
            return " ".join(words)
    text = " ".join(_clean(w) for w in (hook or "").split() if _clean(w))
    return text or None


def flash_times(brolls: list[dict], speaker_cuts: list[float], total: float) -> list[float]:
    """Вспышки-переходы (время клипа): на входе и выходе каждой вставки и на смене говорящего.
    Ближе 0.6 с друг к другу — одна; у самого края клипа — нет."""
    ts = sorted([b["at"] for b in brolls] + [b["at"] + BROLL_LEN for b in brolls] + list(speaker_cuts))
    out: list[float] = []
    for t in ts:
        if 0.3 < t < total - 0.4 and (not out or t - out[-1] >= 0.6):
            out.append(round(t, 3))
    return out


# ——— стоп-кадр на цитате ———
FREEZE_AFTER = 0.45  # кадр замирает через 0.45 с после начала цитаты: сначала видно, как фразу начали
FREEZE_MIN, FREEZE_MAX = 0.8, 4.0
FREEZE_PUSH = 0.07  # медленный наезд за время стоп-кадра


def cinema_freeze(quote: dict | None, clip_time) -> tuple[float, float] | None:
    """Стоп-кадр клипа (время клипа): с FREEZE_AFTER после начала цитаты до конца её чёрно-белого окна
    (+0.35 с после фразы), не дольше FREEZE_MAX — тогда последние FREEZE_MAX с. Короче FREEZE_MIN — без стоп-кадра."""
    if not quote:
        return None
    b = clip_time(quote["end"] + 0.35)
    a = max(clip_time(quote["start"]) + FREEZE_AFTER, b - FREEZE_MAX)
    return (round(a, 3), round(b, 3)) if b - a >= FREEZE_MIN else None


def freeze_zoom(windows) -> str:
    """Наезд стоп-кадра выражением FFmpeg от t (время собранного ролика): 1 → 1 + FREEZE_PUSH за окно, плавно."""
    z = "1"
    for a, b in windows:
        k = f"clip((t-{a:.3f})/{b - a:.3f},0,1)"
        z = f"if(between(t,{a:.3f},{b:.3f}),1+{FREEZE_PUSH}*{k}*{k}*(3-2*{k}),{z})"
    return z


_loop_shift: int | None = None


def loop_shift(ffmpeg: str) -> int:
    """Какой кадр повторяет фильтр loop со start=S в этой сборке FFmpeg: сам S (0) или S−1 (1 — так в FFmpeg 9).
    Сборки ведут себя по-разному, а на сервере FFmpeg из Ubuntu — проверяем один раз на крошечной тестовой картинке"""
    global _loop_shift
    if _loop_shift is None:
        def hashes(vf: str | None) -> list[str]:
            out = subprocess.run([ffmpeg, "-v", "error", "-f", "lavfi", "-i", "testsrc=s=64x48:r=30:d=0.4",
                                  *(["-vf", vf] if vf else []), "-f", "framemd5", "-"],
                                 capture_output=True, text=True, timeout=30).stdout
            return [ln.split(",")[-1].strip() for ln in out.splitlines() if ln and not ln.startswith("#")]

        try:
            ref, got = hashes(None), hashes("loop=loop=2:size=1:start=5")
            _loop_shift = min(max(5 - ref.index(got[6]), 0), 1)  # повторы встают сразу за оригиналом: место 6
        except (ValueError, IndexError, OSError, subprocess.SubprocessError):
            _loop_shift = 0
    return _loop_shift


def freeze_chain(windows, shift: int) -> str:
    """Стоп-кадр без сдвига времени: кадр начала окна повторяется на всё окно (loop держит в памяти один кадр),
    а настоящие кадры окна выбрасываются (select) — кадров столько же, голос и всё остальное на своих местах.
    windows — в шкале собранного ролика (30 кадров в секунду, с нуля)."""
    parts = []
    for a, b in sorted(windows):
        fn, n = round(a * 30), round((b - a) * 30)
        if n < 2:
            continue
        parts.append(f"loop=loop={n - 1}:size=1:start={fn + shift},"
                     f"select='not(between(n,{fn + n},{fn + 2 * n - 2}))',setpts=N/30/TB")
    return ",".join(parts)
