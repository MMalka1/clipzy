"""Сильные моменты с пониманием смысла: текстовая нейросеть Groq читает расшифровку и выбирает законченные мысли —
с крючком в начале и выводом в конце, а не куски «по ключевым словам». Нет ключа, лимит, сбой или ответ без
годных клипов — find_highlights (эвристика), как раньше.

Переменные окружения: GROQ_API_KEY (тот же, что для расшифровки); CLIPZY_HL_MODEL — модели через запятую,
по порядку (первая не ответила — следующая); CLIPZY_HL_LLM=0 — выключить и всегда считать эвристикой."""

import json
import os
import re
import time
import urllib.error
import urllib.request

from asr_groq import GroqUnavailable, _key, _secret
from highlights import find_highlights, split_sentences

URL = (os.environ.get("CLIPZY_GROQ_URL", "").strip() or "https://api.groq.com/openai/v1").rstrip("/") + "/chat/completions"
MODELS = [m.strip() for m in (os.environ.get("CLIPZY_HL_MODEL") or "openai/gpt-oss-120b,llama-3.3-70b-versatile").split(",") if m.strip()]
# Порция расшифровки за один запрос: с запасом под лимиты Groq по токенам в минуту (кириллица — ~3 символа на токен)
CHUNK_CHARS = 12000
OVERLAP = 6  # фраз внахлёст между порциями: мысль на стыке не теряется
BUDGET = 75.0  # секунд на всё: дольше — эвристика (обработка видео не должна заметно растянуться)

PROMPT = """Ты — опытный монтажёр коротких вертикальных роликов (Reels, Shorts, TikTok, VK Клипы).
Тебе дают кусок расшифровки длинного видео. Каждая строка — фраза: «[номер] мм:сс текст».

Найди самые сильные фрагменты для отдельных роликов. Правила:
1. Фрагмент — законченная мысль, понятная без остального видео.
   Начало вводит тему само: не с «и», «а», «но», «поэтому», «так вот», «то есть»; не с ответа на вопрос, которого нет во фрагменте; не с «он», «она», «это», если непонятно, о ком или о чём.
   Конец — вывод, ответ, развязка или панчлайн. Не обрывай на полуслове и не заканчивай перед ответом на вопрос.
2. Первые 2–3 секунды цепляют: вопрос, неожиданное утверждение, конкретная цифра, эмоция или конфликт.
3. Ценность: история, полезный совет, сильное мнение, факт, смешной или трогательный момент.
   Пропускай приветствия, прощания, рекламу, технические паузы и разговоры о самой записи.
4. Длина — от {min_len} до {max_len} секунд по времени фраз. Фрагменты не пересекаются.
5. Лучше меньше, но сильных: до {count} фрагментов, самые сильные первыми.
6. В каждом фрагменте отметь одну самую сильную фразу — ту, что хочется повторить: вывод, мораль, признание
   (не первую фразу фрагмента). Её покажут крупно, как цитату.
7. К каждому фрагменту — ещё три хука на выбор (до 8 слов, на языке видео, без кавычек и эмодзи), строго по порядку:
   вопрос, ответ на который есть во фрагменте; факт или цифра ИЗ САМОГО фрагмента (ничего не выдумывай — цифр нет,
   значит сильное утверждение из текста); провокация — смелое спорное утверждение по смыслу (без оскорблений).

Ответ — только JSON без пояснений:
{{"clips": [{{"first": номер первой фразы, "last": номер последней фразы, "quote": номер самой сильной фразы, "title": "заголовок-крючок до 8 слов на языке видео, без кавычек и эмодзи", "hooks": ["вопрос", "факт", "провокация"], "score": сила от 1 до 100}}]}}"""

# Стрим (stream.py): громкие строки помечены «!!»/«!», всплески без речи — отдельные строки
STREAM_PROMPT = """Ты — монтажёр нарезок со стримов (TikTok, Shorts, VK Клипы). Тебе дают кусок расшифровки игрового стрима.
Каждая строка — фраза: «[номер] мм:сс текст». Пометка !! перед текстом — в этот момент очень громко (крик, смех,
взрыв, ярость), ! — громко. Строка «(громкий момент без слов)» — всплеск звука без речи: что-то случилось в игре.

Найди самые яркие моменты для отдельных роликов. Правила:
1. Что ищем: сильная эмоция стримера (смех, крик, ярость, шок), эпичный или смешной игровой момент, фейл,
   неожиданный поворот, мемная фраза, реакция на донат или чат, короткая сильная история или мнение.
   Громкие строки — хорошие кандидаты, но выбирай по смыслу: просто шум без события пропускай.
2. Фрагмент начинается чуть раньше события (подводка 3–8 секунд), чтобы зритель понял, что происходит,
   и заканчивается реакцией — не обрывай на пике.
3. Пропускай технические паузы, «сейчас вернусь», настройку звука, долгое чтение чата без события, рекламу.
4. Длина — от {min_len} до {max_len} секунд по времени фраз. Фрагменты не пересекаются.
5. До {count} фрагментов, самые сильные первыми.
6. В каждом фрагменте отметь одну самую сильную фразу (не первую) — её покажут крупно.
7. К каждому фрагменту — три хука на выбор (до 8 слов, на языке стрима, без кавычек и эмодзи), строго по порядку:
   вопрос, ответ на который есть во фрагменте; факт из фрагмента (ничего не выдумывай); провокация.

Ответ — только JSON без пояснений:
{{"clips": [{{"first": номер первой фразы, "last": номер последней фразы, "quote": номер самой сильной фразы, "title": "заголовок-крючок до 8 слов в стиле нарезок со стримов, без кавычек и эмодзи", "hooks": ["вопрос", "факт", "провокация"], "score": сила от 1 до 100}}]}}"""

# Варианты хука для одного клипа по запросу (кнопка «Ещё 3 варианта» в редакторе): у старых проектов
# и у клипов, выбранных эвристикой, вариантов из основного запроса нет
HOOKS_PROMPT = """Ты — опытный монтажёр коротких вертикальных роликов. Тебе дают текст одного ролика.
Придумай три заголовка-хука для первых 3 секунд — крупный текст сверху кадра. Каждый до 8 слов, на языке текста,
без кавычек, хэштегов и эмодзи:
1. question — вопрос, ответ на который есть в ролике;
2. fact — самый цепляющий факт или цифра ИЗ ТЕКСТА (ничего не выдумывай; цифр нет — сильное утверждение из текста);
3. provocation — смелое, спорное утверждение по смыслу ролика (без оскорблений).
Ответ — только JSON: {"hooks": [{"kind": "question", "text": "…"}, {"kind": "fact", "text": "…"}, {"kind": "provocation", "text": "…"}]}"""
HOOK_KINDS = ("question", "fact", "provocation")


def clean_hook(text) -> str:
    """Заголовок без кавычек, лишних пробелов и точки в конце, не длиннее 90 знаков"""
    return " ".join(re.sub(r"[\"«»“”„#]", "", str(text or "")).split())[:90].strip(" '.")


def _ts(t: float) -> str:
    return f"{int(t // 60):02d}:{int(t % 60):02d}"


def _chunks(sentences: list[dict]) -> list[tuple[int, int]]:
    """Порции [a, b) номеров фраз по CHUNK_CHARS символов, внахлёст на OVERLAP фраз"""
    out, a = [], 0
    while a < len(sentences):
        size, b = 0, a
        while b < len(sentences) and (size == 0 or size + len(sentences[b]["text"]) + 12 <= CHUNK_CHARS):
            size += len(sentences[b]["text"]) + 12
            b += 1
        out.append((a, b))
        if b >= len(sentences):
            break
        a = max(a + 1, b - OVERLAP)
    return out


def _ask(model: str, prompt: str, transcript: str, deadline: float, temperature: float = 0.2) -> str:
    """Один запрос к Groq; 429 — подождать, сколько просят (если успеваем). Ключ в тексте ошибок не появляется"""
    body = json.dumps({
        "model": model,
        "messages": [{"role": "system", "content": prompt}, {"role": "user", "content": transcript}],
        "temperature": temperature,
        "response_format": {"type": "json_object"},
    }).encode()
    for _ in range(3):
        req = urllib.request.Request(URL, data=body, headers={
            "Authorization": f"Bearer {_key()}", "Content-Type": "application/json", "User-Agent": "clipzy-engine",
        })
        left = deadline - time.monotonic()
        if left < 5:
            raise GroqUnavailable("timeout", "нет времени на запрос")
        try:
            with urllib.request.urlopen(req, timeout=min(left, 60)) as res:
                return json.load(res)["choices"][0]["message"]["content"]
        except urllib.error.HTTPError as e:
            wait = float(e.headers.get("retry-after") or 0) if e.headers else 0
            if e.code == 429 and 0 < wait < deadline - time.monotonic() - 10:
                time.sleep(wait)
                continue
            detail = e.read()[:300].decode("utf-8", "replace").replace(_secret() or "\0", "***")
            raise GroqUnavailable("http", detail, status=e.code) from None
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            raise GroqUnavailable("network", str(e).replace(_secret() or "\0", "***")) from None
    raise GroqUnavailable("rate", "Groq просит подождать слишком долго")


def _parse(raw: str, a: int, b: int) -> list[dict]:
    """Клипы из ответа: номера фраз внутри порции [a, b). Мусор и выдуманные номера — мимо"""
    m = re.search(r"\{.*\}", raw, re.S)
    try:
        data = json.loads(m.group(0) if m else raw)
    except (ValueError, AttributeError):
        return []
    out = []
    items = data.get("clips") if isinstance(data, dict) else None
    for c in items if isinstance(items, list) else []:
        if not isinstance(c, dict):
            continue
        try:
            first, last = int(c["first"]), int(c["last"])
        except (KeyError, TypeError, ValueError):
            continue
        if a <= first <= last < b:
            title = clean_hook(c.get("title"))
            hooks = [h for h in (clean_hook(x) for x in (c.get("hooks") or [])[:3] if isinstance(x, str)) if h]
            try:
                score = float(c.get("score", 50))
            except (TypeError, ValueError):
                score = 50.0
            try:
                quote = int(c.get("quote"))
            except (TypeError, ValueError):
                quote = None
            if quote is not None and not first < quote <= last:  # первая фраза — это хук, а не цитата
                quote = None
            out.append({"first": first, "last": last, "title": title, "score": max(1.0, min(score, 100.0)),
                        "quote": quote, "hooks": hooks if len(hooks) == 3 else []})
    return out


def pick_highlights(words: list[dict], wav_path: str, limit: int = 8, min_len: float = 15, max_len: float = 60,
                    log=print, lines: list[dict] | None = None, marks: list[str] | None = None,
                    prompt: str | None = None, budget: float | None = None, fallback=None) -> list[dict]:
    """Клипы как find_highlights: [{id, start, end, title, score}] (+ ai: True — выбрала нейросеть).
    Нейросеть — если есть ключ и не выключено; иначе или при сбое — эвристика.
    Стрим (stream.py): lines — свои строки (фразы и всплески без речи), marks — пометки громкости к ним,
    prompt — STREAM_PROMPT, budget — секунд на всё (стрим на 4 часа — много порций), fallback() — свой запасной выбор"""
    if fallback is None:
        def fallback():
            return find_highlights(words, wav_path, limit=limit, min_len=min_len, max_len=max_len)
    if not words and not lines:
        return []
    if os.environ.get("CLIPZY_HL_LLM", "1") == "0" or not _secret():
        return fallback()
    sentences = lines if lines is not None else split_sentences(words)
    if not sentences:
        return fallback()
    total = sentences[-1]["end"] - sentences[0]["start"]
    if total < min_len * 1.5:  # короткое видео — один клип, нейросеть тут не нужна
        return fallback()
    t0 = time.monotonic()
    deadline = t0 + (budget or BUDGET)
    chunks = _chunks(sentences)
    per = max(2, min(limit, -(-limit * 2 // len(chunks))))  # с каждой порции — с запасом, лучшие отберём потом
    found: list[dict] = []
    for model in MODELS:
        try:
            for a, b in chunks:
                text = "\n".join(
                    f"[{i}] {_ts(sentences[i]['start'])} {marks[i] if marks else ''}{sentences[i]['text']}" for i in range(a, b)
                )
                ask = (prompt or PROMPT).format(min_len=int(min_len), max_len=int(max_len), count=per)
                found += _parse(_ask(model, ask, text, deadline), a, b)
            break
        except GroqUnavailable as e:
            log(f"[highlights] {model}: {e} — пробую дальше")
            found = []
    # Время — по фразам; длина — в допусках (нейросеть иногда промахивается на пару секунд)
    clips = []
    for c in found:
        start, end = sentences[c["first"]]["start"], sentences[c["last"]]["end"]
        if min_len * 0.75 <= end - start <= max_len * 1.25:
            clips.append({**c, "start": start, "end": end})
    clips.sort(key=lambda c: c["score"], reverse=True)
    picked: list[dict] = []
    for c in clips:  # внахлёст порций один момент мог прийти дважды — берём сильнейший
        if all(c["end"] <= p["start"] or c["start"] >= p["end"] for p in picked):
            picked.append(c)
        if len(picked) >= limit:
            break
    took = time.monotonic() - t0
    if not picked:
        log(f"[highlights] нейросеть не дала клипов за {took:.1f} с — эвристика")
        return fallback()
    log(f"[highlights] нейросеть: {len(picked)} клипов за {took:.1f} с, порций {len(chunks)}")
    return [
        {
            "id": k,
            "start": round(max(0.0, c["start"] - 0.15), 2),
            "end": round(c["end"] + 0.25, 2),
            "title": c["title"] or " ".join(sentences[c["first"]]["text"].split()[:8]),
            "score": int(round(max(60.0, min(c["score"], 99.0)))),
            "ai": True,
            # Три хука на выбор: вопрос, факт, провокация (редактор показывает их под полем хука)
            **({"hooks": c["hooks"]} if c.get("hooks") else {}),
            # «Кино»: самая сильная фраза клипа — чёрно-белая цитата курсивом (app.annotate кладёт её в план)
            **({"quote": [round(sentences[c["quote"]]["start"], 3), round(sentences[c["quote"]]["end"], 3)]}
               if c.get("quote") is not None and sentences[c["quote"]]["end"] - sentences[c["quote"]]["start"] <= 7
               else {}),
        }
        for k, c in enumerate(picked)
    ]


def hook_variants(text: str, budget: float = 25.0) -> list[dict] | None:
    """Три хука для текста клипа: [{kind, text}] (question, fact, provocation). Нет ключа или нейросеть не ответила — None"""
    if not _secret() or not text.strip():
        return None
    deadline = time.monotonic() + budget
    for model in MODELS:
        try:
            raw = _ask(model, HOOKS_PROMPT, text[:6000], deadline, temperature=0.8)
        except GroqUnavailable as e:
            print(f"[hooks] {model}: {e}", flush=True)
            continue
        m = re.search(r"\{.*\}", raw, re.S)
        try:
            data = json.loads(m.group(0) if m else raw)
        except (ValueError, AttributeError):
            continue
        items = data.get("hooks") if isinstance(data, dict) else None
        out = []
        for h in items if isinstance(items, list) else []:
            if isinstance(h, dict) and h.get("kind") in HOOK_KINDS and clean_hook(h.get("text")):
                out.append({"kind": h["kind"], "text": clean_hook(h["text"])})
        if len(out) >= 2:
            return out[:3]
    return None
