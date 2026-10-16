"""Монтажный ритм: планы и акценты — по одной логике, как у монтажёра.

  • План = предложение или несколько коротких подряд — не короче 3 секунд. Планы чередуются: общий (1.0)
    и крупный (1.12) — классический джамп-кат; смена чаще раза в 3 с выглядит суетливо.
    Внутри плана картинка медленно наезжает, чтобы кадр не был статичным.
  • Акцент = самое сильное слово предложения (цифры, деньги, «секрет», «ошибка»…). На нём быстрый
    плавный наезд, который «приземляется» ровно на начало слова. Не чаще раза в 5 секунд.
  • Метки (cues) — слова, на которые можно поставить мемный звук или «тик» пункта списка.
    Сами звуки выбирает sfx_logic уже в шкале готового клипа — по тому, что происходит в кадре.

Все времена — в шкале исходного видео. Движок и превью считают зум по одним и тем же числам.
"""

import math
import re

from audio_fx import _n
from emoji_map import emoji_for

PLAN_VERSION = 5  # поменялась логика — старые проекты пересчитывают план (5: подписи цифр и цитаты для «Кино»)

SHOT_ZOOM = (1.0, 1.12)
PUSH = 0.035  # медленный наезд внутри плана
ACCENT_ZOOM = 0.09
ACCENT_IN, ACCENT_OUT = 0.18, 0.4
MIN_SHOT = 3.0  # план не короче 3 с: предложения добавляем к плану, пока он короче
SHORT_SENTENCE = 1.2  # совсем короткое предложение («Да.», «Смотрите.») отдельным планом не бывает
ACCENT_GAP = 5.0
HOOK_END = 3.2  # хук на экране первые 3.2 с готового клипа

STRONG = ("главн", "никогда", "никто", "бесплатн", "запомн", "важн", "шок", "правд", "stop", "never", "free")

# Смысловые метки — целые слова (fullmatch), чтобы «доходит», «Европа» и «провалился» не срабатывали
MONEY = re.compile(r"деньг\w*|денег|денежн\w*|рубл(ь|я|ей|ям|ями|ях)|доллар\w*|евро|миллион\w*|миллиард\w*|"
                   r"зарплат\w*|бабк(и|ах|ами)|бабок|бабл\w*|прибыл(ь|и|ью)|доход(а|у|ом|е|ы|ов|ам|ами|ах)?|"
                   r"выручк\w*|заработ(ать|ал|ала|али|аю|ает|ок|ка|ку)|money|cash|dollars?|millions?|billions?|"
                   r"salary|profits?|revenue")
WRONG = re.compile(r"ошибк\w*|ошиба\w*|ошибёш\w*|неправильн\w*|провал(а|ом)?|mistakes?|wrong|fail(ed|ure)?")
SECRET = re.compile(r"секрет\w*|лайфхак\w*|фишк(а|и|у|ой|е)|хитрост\w*|secrets?|hacks?|tricks?")
STOP = {"стоп", "стоп-стоп", "подожди", "подождите", "wait", "stop"}
CTA = re.compile(r"подпиш\w*|подписыва\w*|ссылк\w*|subscribe\w*|links?")
LIST = {"во-первых", "во-вторых", "в-третьих", "в-четвёртых", "в-четвертых", "первое", "второе", "третье",
        "firstly", "secondly", "thirdly", "first", "second", "third"}
# Год («в 2015») и «10-летний», «90-х», «2-й» — не акцент: это не цифра-факт
YEAR = re.compile(r"(19|20)\d\d")
NUM_WORD = re.compile(r"\d+-?(летн\w*|лет|х|й|го|м|я)")


def accent_score(text: str) -> tuple[float, str | None]:
    """Сила слова как акцента и его тип: num | money | secret | wrong | strong."""
    t = _n(text)
    if len(t) < 2:
        return 0.0, None
    score, tag = 0.0, None
    if MONEY.fullmatch(t) or "$" in text or "₽" in text:
        score, tag = 2.5, "money"
    elif WRONG.fullmatch(t):
        score, tag = 2.5, "wrong"
    elif SECRET.fullmatch(t):
        score, tag = 2.5, "secret"
    elif t.startswith(STRONG):
        score, tag = 2.5, "strong"
    if any(ch.isdigit() for ch in t) and not YEAR.fullmatch(t) and not NUM_WORD.fullmatch(t):
        score += 3
        tag = "money" if tag == "money" else "num"
    if emoji_for(text) in ("💰", "💸", "🤑", "🔥", "🏆", "❌", "🤫", "🚫"):
        score += 1.5
    return score, tag


def split_sentences(words: list[dict]) -> list[list[dict]]:
    out, cur = [], []
    for i, w in enumerate(words):
        cur.append(w)
        nxt = words[i + 1] if i + 1 < len(words) else None
        if nxt is None:
            break
        gap = nxt["start"] - w["end"]
        if re.search(r"[.!?…]$", w["text"]) or gap > 1.0 or (nxt["text"][:1].isupper() and gap > 0.2):
            out.append(cur)
            cur = []
    if cur:
        out.append(cur)
    return out


# ——— «Кино»: крупные суммы и цифры, черно-белая цитата ———
MULT = [(re.compile(r"тыс\w*|thousands?"), 1e3), (re.compile(r"миллион\w*|млн|millions?"), 1e6),
        (re.compile(r"миллиард\w*|млрд|billions?"), 1e9)]
# Буква прямо в слове с числом: «30k», «2м» (отдельное «к» после числа — предлог, не тысячи)
SUFFIX = {"k": 1e3, "к": 1e3, "m": 1e6, "м": 1e6, "mm": 1e6, "b": 1e9, "bn": 1e9}
CUR = [(re.compile(r"доллар\w*|dollars?|бакс\w*|\$"), "$", True), (re.compile(r"рубл\w*|руб|₽"), " ₽", False),
       (re.compile(r"евро|euros?|€"), " €", False), (re.compile(r"процент\w*|percent|%"), "%", False)]


def _num(text: str) -> float | None:
    s = text.replace(" ", "").replace(" ", "")
    m = re.search(r"\d+(?:[.,]\d+)*", s)
    if not m:
        return None
    raw = m.group(0)
    # «30,000» и «30.000» — тысячи; «1,5» и «2.5» — дробь
    if re.fullmatch(r"\d{1,3}([.,]\d{3})+", raw):
        return float(re.sub(r"[.,]", "", raw))
    return float(raw.replace(",", "."))


def _fmt(v: float, ru: bool = True) -> str:
    """30 000 / 1,5 МЛН / 2 МЛРД (или 30,000 / 1.5M / 2B). Миллионы и миллиарды — сокращённо, если хватает
    одной цифры после запятой; иначе полностью (2 010 000). Сравнения — с допуском: 4,1 × 10⁶ во float — 4099999.99…"""
    for scale, ru_s, en_s in ((1e9, " МЛРД", "B"), (1e6, " МЛН", "M")):
        if v >= scale * 0.9995:
            x = v / scale
            if x >= 10 or abs(x * 10 - round(x * 10)) < 1e-6:
                s = f"{round(x, 1):g}"
                return s.replace(".", ",") + ru_s if ru else s + en_s
    v = round(v, 2)
    if abs(v - round(v)) < 1e-6:
        return f"{int(round(v)):,}".replace(",", " " if ru else ",")  # 30 000 или 30,000 (тонкого пробела в шрифте Oswald нет)
    return f"{v:g}".replace(".", ",") if ru else f"{v:g}"


def localize_label(label: str, ru: bool) -> str:
    """Подпись суммы — на языке субтитров клипа (перевод: «1,5 МЛН ₽» → «1.5M ₽» и обратно). Та же функция — в превью"""
    has_ru = bool(re.search(r"[А-ЯЁ]", label)) or bool(re.search(r"\d \d{3}", label)) or bool(re.search(r"\d,\d(?!\d{2})", label))
    if ru == has_ru or not re.search(r"\d", label):
        return label
    if ru:  # en → ru: 1.5M → 1,5 МЛН; 30,000 → 30 000
        out = re.sub(r"(\d),(\d{3})", r"\1 \2", label)
        out = re.sub(r"(\d)\.(\d)", r"\1,\2", out)
        return out.replace("B", " МЛРД").replace("M", " МЛН")
    out = re.sub(r"(\d) (\d{3})", r"\1,\2", label)  # ru → en: 30 000 → 30,000; 1,5 МЛН → 1.5M
    out = re.sub(r"(\d),(\d)(?!\d{2})", r"\1.\2", out)
    return out.replace(" МЛРД", "B").replace(" МЛН", "M")


def money_label(words: list[dict], i: int) -> str | None:
    """Подпись для крупной цифры в «Кино»: «$30 000», «1,5 МЛН ₽», «50%». Берём число из слова i и единицы
    из следующих двух слов (и знак валюты в самом слове). Мелкие числа без валюты («2 раза») — не событие."""
    v = _num(words[i]["text"])
    if v is None:
        return None
    # Диапазон в одном слове: «30-40%», «2–3»
    rng = re.search(r"\d\s*[-–—]\s*(\d+(?:[.,]\d+)?)", words[i]["text"])
    v2 = _num(rng.group(1)) if rng else None
    unit, pre, mult = "", False, 1.0

    def take_unit(t: str) -> bool:
        nonlocal unit, pre
        for rx, sym, before in CUR:
            if not unit and (rx.fullmatch(t) or t == sym.strip()):
                unit, pre = sym, before
                return True
        return False

    # Само слово: «$30k», «30к», «50%», «1,5млн»
    for t in re.sub(r"[\d., ]+", " ", words[i]["text"].lower()).replace("$", " $ ").replace("%", " % ").split():
        t = t.strip("«»\"'()!?;:")
        if t in SUFFIX and mult == 1.0:
            mult = SUFFIX[t]
        elif any(rx.fullmatch(t) for rx, _ in MULT) and mult == 1.0:
            mult = next(m for rx, m in MULT if rx.fullmatch(t))
        else:
            take_unit(t)
    # Следом — только единицы подряд: «30 тысяч долларов»; на первом обычном слове стоп.
    # «30 000» распознавание часто пишет двумя словами — тройку цифр подклеиваем к числу
    k = i + 1
    while k < len(words) and re.fullmatch(r"\d{3}[.,]?", words[k]["text"]) and mult == 1.0:
        v = v * 1000 + float(words[k]["text"].rstrip(".,"))
        k += 1
    for k in range(k, min(k + 2, len(words))):
        t = _n(words[k]["text"])
        hit = next((m for rx, m in MULT if rx.fullmatch(t)), None)
        if hit and mult == 1.0:
            mult = hit
        elif not take_unit(t):
            break
    v *= mult
    # Голое число без валюты и «тысяч» — обычно не событие («1022-й», «300 человек»): только очень крупное
    if not unit and mult == 1.0 and v < 10_000:
        return None
    ru = any(re.search(r"[а-яё]", w["text"].lower()) for w in words)  # язык фразы: «1,5 МЛН» или «1.5M»
    s = _fmt(v, ru)
    if v2 is not None and v2 * mult > v:
        s = f"{s}–{_fmt(v2 * mult, ru)}"
    return f"{unit}{s}" if pre else f"{s}{unit}"


def quote_score(sent: list[dict], pause_after: float = 0.0) -> float:
    """Насколько предложение годится в чёрно-белую цитату «Кино»: законченная мысль средней длины с сильным словом,
    вопросом или восклицанием, после которой говорящий замолкает. Подписи цифр и списки — не цитаты."""
    n = len(sent)
    dur = sent[-1]["end"] - sent[0]["start"]
    if n < 3 or n > 16 or dur < 1.0 or dur > 6.0:
        return 0.0
    text = " ".join(w["text"] for w in sent)
    score = 1.0 if 4 <= n <= 10 else 0.5
    if pause_after >= 0.6:  # пауза после фразы — как в кино: мысль «повисает»
        score += 0.7
    score += max(accent_score(w["text"])[0] for w in sent) * 0.5
    if re.search(r"[!?]\s*$", text):
        score += 1.0
    if any(_n(w["text"]) in ("никогда", "всегда", "главное", "просто", "never", "always") for w in sent):
        score += 0.6
    if any(ch.isdigit() for ch in text):
        score -= 0.8
    return round(score, 2)


def cue_kind(text: str, first: bool) -> str | None:
    t = _n(text)
    if not t:
        return None
    if MONEY.fullmatch(t) or "$" in text or "₽" in text:
        return "cash"
    if WRONG.fullmatch(t):
        return "fail"
    if SECRET.fullmatch(t):
        return "sparkle"
    if CTA.fullmatch(t):
        return "bell"
    if first and t in STOP:
        return "scratch"
    if first and t in LIST:
        return "list"
    return None


def cues(sentences: list[list[dict]]) -> list[dict]:
    out = []
    for sent in sentences:
        for i, w in enumerate(sent):
            kind = cue_kind(w["text"], i == 0)
            if kind:
                out.append({"t": round(w["start"], 3), "end": round(w["end"], 3), "kind": kind, "first": i == 0})
    return out


def build_plan(words: list[dict], fillers: list[bool]) -> dict:
    kept = [w for w, f in zip(words, fillers) if not f]
    sentences = split_sentences(kept)

    # Планы: одно или несколько предложений подряд — новый план, только когда текущий идёт уже MIN_SHOT
    groups: list[list[dict]] = []
    for s in sentences:
        if groups and (groups[-1][-1]["end"] - groups[-1][0]["start"] < MIN_SHOT
                       or s[-1]["end"] - s[0]["start"] < SHORT_SENTENCE):
            groups[-1] += s
        else:
            groups.append(list(s))
    shots = []
    for k, g in enumerate(groups):
        start = max(0.0, g[0]["start"] - 0.1) if k else 0.0
        end = groups[k + 1][0]["start"] - 0.1 if k + 1 < len(groups) else g[-1]["end"] + 2.0
        shots.append({"start": round(start, 3), "end": round(max(end, start + 0.3), 3), "zoom": SHOT_ZOOM[k % 2]})

    # Акценты: лучшее слово предложения, если оно действительно сильное.
    # Наезд начинается чуть раньше слова и «приземляется» на его начало (ACCENT_IN).
    accents = []
    last = -99.0
    for s in sentences:
        scored = [(accent_score(w["text"]), k) for k, w in enumerate(s)]
        (score, tag), bi = max(scored, key=lambda x: x[0][0])
        best = s[bi]
        if score < 2.5 or best["start"] - last < ACCENT_GAP or best["start"] < 1.0:
            continue
        end = min(best["end"] + 0.9, s[-1]["end"] + 0.2)
        accent = {"start": round(best["start"] - ACCENT_IN - 0.02, 3), "end": round(end, 3), "score": score, "tag": tag}
        # «Кино»: крупная сумма или цифра поверх кадра — подпись готовим здесь, превью и движок берут её отсюда.
        # Сильнейшим словом часто оказывается «заработал» или «долларов», а не само число — ищем число по фразе:
        # сначала само слово, потом остальные по порядку
        if tag in ("num", "money"):
            for k in [bi] + [k for k in range(len(s)) if k != bi]:
                label = money_label(s, k) if any(ch.isdigit() for ch in s[k]["text"]) else None
                if label:
                    accent |= {"label": label, "at": round(s[k]["start"], 3)}
                    break
        accents.append(accent)
        last = best["start"]

    # «Кино»: кандидаты в чёрно-белую цитату — предложения целиком, лучшая внутри клипа выбирается при рендере
    quotes = []
    for k, s in enumerate(sentences):
        gap = sentences[k + 1][0]["start"] - s[-1]["end"] if k + 1 < len(sentences) else 1.0
        q = quote_score(s, gap)
        if q >= 1.5:
            quotes.append({"start": round(s[0]["start"], 3), "end": round(s[-1]["end"], 3), "score": q})

    return {"v": PLAN_VERSION, "shots": shots, "accents": accents, "cues": cues(sentences), "quotes": quotes,
            "hookEnd": HOOK_END}


# ——— зум ———
def _ease(x: float) -> float:
    x = min(max(x, 0.0), 1.0)
    return (1 - math.cos(math.pi * x)) / 2


def zoom_at(t: float, plan: dict) -> float:
    """Зум в момент t (для проверок; в рендере та же формула — выражением FFmpeg)."""
    z = 1.0
    for sh in plan["shots"]:
        if sh["start"] <= t < sh["end"]:
            z = sh["zoom"] + PUSH * (t - sh["start"]) / (sh["end"] - sh["start"])
            break
    for a in plan["accents"]:
        end = a["end"] + ACCENT_OUT
        if a["start"] <= t <= end:
            z += ACCENT_ZOOM * _ease(min((t - a["start"]) / ACCENT_IN, (end - t) / ACCENT_OUT))
    return z


def zoom_expr(shots: list[dict], accents: list[dict]) -> str:
    """То же самое выражением FFmpeg от t (время уже в шкале готового рилса)."""
    parts = ["1"]
    for sh in shots:
        s, e = sh["start"], sh["end"]
        if e - s < 0.05:
            continue
        parts.append(f"gte(t,{s:.3f})*lt(t,{e:.3f})*({sh['zoom'] - 1:.3f}+{PUSH}*(t-{s:.3f})/{e - s:.3f})")
    for a in accents:
        s, e = a["start"], a["end"] + ACCENT_OUT
        x = f"min(clip((t-{s:.3f})/{ACCENT_IN},0,1),clip(({e:.3f}-t)/{ACCENT_OUT},0,1))"
        parts.append(f"between(t,{s:.3f},{e:.3f})*{ACCENT_ZOOM}*(1-cos(PI*{x}))/2")
    return "+".join(parts)
