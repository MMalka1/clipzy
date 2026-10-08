"""Распознавание речи через Groq API (облачный Whisper) — процессор машины не тратится.

Результат — как у transcribe.transcribe: {"language": "ru", "words": [{"text", "start", "end", "p"}], "dropped": n},
поэтому app.py переключается одной строкой. Любой сбой (нет ключа, 401/403, 413, 429, 5xx, таймаут, странный ответ)
превращается в GroqUnavailable — вызывающий код откатывается на локальный faster-whisper.

Переменные окружения: GROQ_API_KEY — ключ; CLIPZY_GROQ_MODEL — модель (whisper-large-v3 по умолчанию;
whisper-large-v3-turbo втрое дешевле, но ошибается чаще); CLIPZY_GROQ_URL — другой адрес API (прокси, тесты).
"""

import collections
import contextlib
import difflib
import functools
import http.client
import json
import math
import os
import re
import ssl
import subprocess
import tempfile
import threading
import time
import urllib.parse
import uuid
import wave
from email.utils import parsedate_to_datetime

DEFAULT_URL = "https://api.groq.com/openai/v1"
DEFAULT_MODEL = "whisper-large-v3"  # 10,3% ошибок в словах, $0.111 за час звука; turbo — 12% и $0.04
device_in_use = "groq"  # app.py пишет это в поле device задачи — как «cuda»/«cpu» у transcribe.py

# Бесплатный тариф Groq принимает файл до 25 МБ (Developer — до 100 МБ); запас — на заголовки формы
MAX_UPLOAD = int(float(os.environ.get("CLIPZY_GROQ_MAX_MB") or 24) * 1_000_000)
CHUNK_SEC = 600  # файл больше лимита режем на куски до 10 минут…
OVERLAP_SEC = 10  # …внахлёст: слово, разрезанное краем одного куска, целиком слышно в соседнем
EDGE_SEC = 1.5  # у самого края куска слова ненадёжны — шов ищем подальше от краёв
PROBE_SEC = 30  # язык определяем по первым 30 секундам речи — как Whisper
RPM = int(os.environ.get("CLIPZY_GROQ_RPM") or 20)  # бесплатный тариф: 20 запросов в минуту
CONNECT_TIMEOUT = 10
READ_TIMEOUT = 30  # плюс секунда на каждые 15 секунд звука: на 30 минут — две с половиной минуты
RETRY_BUDGET = 60  # дольше ждать Groq нет смысла — пусть лучше считает локальный whisper
BACKOFF = (1.0, 3.0)  # паузы перед повторами 429/5xx; всего попыток — на одну больше
TICK_SEC = 1.0  # пока Groq считает, прогресс ползёт раз в секунду

# Копия из transcribe.py: импорт transcribe тянет faster-whisper, а здесь он не нужен
VERBATIM_PROMPT = {
    "ru": "Ну, э-э, короче, вот. Типа, как бы, мм, я думаю, что это важно.",
    "en": "Um, uh, so, like, you know, I think this is important.",
}

# Титры, которые Whisper «слышит» в тишине и музыке (выучил на субтитрах к фильмам). Локально такие места отрезает
# VAD, у Groq его нет — сегмент с ними выбрасываем целиком. Сравнение — по словам (_tokens), «ё» = «е»
CREDITS = ("dimatorzok", "диматорзок", "субтитры сделал", "субтитры делал", "субтитры создавал", "субтитры подготовил",
           "редактор субтитров", "корректор а егорова", "а синецкая", "игорь негода", "amara org")
# Концовки роликов: сказанные уверенно — настоящие, при заметной вероятности тишины — выдуманные
OUTROS = ("продолжение следует", "спасибо за просмотр", "thanks for watching", "thank you for watching")
OUTRO_NO_SPEECH = 0.3
NOTES = re.compile(r"\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|♪[^♪]*♪|[♪♫]")  # пометки вместо речи: [Музыка], (смех), ♪…♪
PUNCT = set(".,!?…:;%—–-«»„“”\"'()")  # знаки, которые приклеиваем к слову; «♪», «*» и т.п. — шум, не текст

# Groq отвечает языком словом («Russian», «russian») — переводим в код ISO-639-1, как у faster-whisper
_LANG_NAMES = """
en:english zh:chinese de:german es:spanish ru:russian ko:korean fr:french ja:japanese pt:portuguese tr:turkish
pl:polish ca:catalan nl:dutch ar:arabic sv:swedish it:italian id:indonesian hi:hindi fi:finnish vi:vietnamese
he:hebrew uk:ukrainian el:greek ms:malay cs:czech ro:romanian da:danish hu:hungarian ta:tamil no:norwegian
th:thai ur:urdu hr:croatian bg:bulgarian lt:lithuanian la:latin mi:maori ml:malayalam cy:welsh sk:slovak
te:telugu fa:persian lv:latvian bn:bengali sr:serbian az:azerbaijani sl:slovenian kn:kannada et:estonian
mk:macedonian br:breton eu:basque is:icelandic hy:armenian ne:nepali mn:mongolian bs:bosnian kk:kazakh
sq:albanian sw:swahili gl:galician mr:marathi pa:punjabi si:sinhala km:khmer sn:shona yo:yoruba so:somali
af:afrikaans oc:occitan ka:georgian be:belarusian tg:tajik sd:sindhi gu:gujarati am:amharic yi:yiddish lo:lao
uz:uzbek fo:faroese ht:haitian_creole ps:pashto tk:turkmen nn:nynorsk mt:maltese sa:sanskrit lb:luxembourgish
my:myanmar bo:tibetan tl:tagalog mg:malagasy as:assamese tt:tatar haw:hawaiian ln:lingala ha:hausa ba:bashkir
jw:javanese su:sundanese yue:cantonese my:burmese ca:valencian nl:flemish ht:haitian lb:letzeburgesch
ps:pushto pa:panjabi ro:moldavian ro:moldovan si:sinhalese es:castilian zh:mandarin
"""
LANG_CODES = {name.replace("_", " "): code for code, name in (p.split(":") for p in _LANG_NAMES.split())}


class GroqUnavailable(Exception):
    """Groq не смог распознать — вызывающий код откатывается на локальный whisper.

    reason — короткий код: no_key, auth, too_large, rate_limit, server, timeout, network, bad_request,
    malformed, encode, error; status — HTTP-код; retry_after — через сколько секунд Groq просит прийти снова."""

    def __init__(self, reason: str, detail: str = "", status: int | None = None, retry_after: float | None = None):
        super().__init__(reason + (f" (HTTP {status})" if status else "") + (f": {detail}" if detail else ""))
        self.reason, self.status, self.retry_after = reason, status, retry_after


# ——— настройки ———
def _secret() -> str:
    """Ключ как есть (без проверки) — чтобы вычёркивать его из любого текста ошибки. Кавычки по краям — не ключ."""
    return os.environ.get("GROQ_API_KEY", "").strip().strip("\"'")


def _key() -> str:
    key = _secret()
    if not key:
        raise GroqUnavailable("no_key", "GROQ_API_KEY не задан")
    if not all("!" <= ch <= "~" for ch in key):
        # Перевод строки или пробел внутри: http.client отказал бы с «Invalid header value b'Bearer …'» — с ключом в тексте
        raise GroqUnavailable("no_key", "в GROQ_API_KEY недопустимые символы")
    return key


def _model() -> str:
    return os.environ.get("CLIPZY_GROQ_MODEL", "").strip() or DEFAULT_MODEL


def _endpoint() -> str:
    base = (os.environ.get("CLIPZY_GROQ_URL", "").strip() or DEFAULT_URL).rstrip("/")
    return base if base.endswith("/audio/transcriptions") else base + "/audio/transcriptions"


def _short(x, key: str = "") -> str:
    """Короткий текст ошибки в одну строку — без ключа, даже если сервер его зачем-то повторил."""
    key = key or _secret()
    text = x.decode("utf-8", "replace") if isinstance(x, bytes) else str(x)
    text = text.replace(key, "***") if key else text  # до сжатия пробелов: иначе ключ с пробелом внутри не найдётся
    return " ".join(text.split())[:200]


def _lang_code(value) -> str | None:
    """«Russian», «russian», «ru», «ru-RU» → «ru»; неизвестное и «auto» → None."""
    v = str(value or "").strip().lower().replace("_", " ")
    if not v or v == "auto":
        return None
    if v in LANG_CODES:
        return LANG_CODES[v]
    code = v.split("-")[0]
    return code if code in LANG_CODES.values() else None


def _tokens(text: str) -> list[str]:
    """Копия из transcribe.py — для проверки «эха» подсказки."""
    return [t for t in "".join(ch.lower() if ch.isalnum() else " " for ch in text).split() if t]


def _norm(text: str) -> str:
    """Ключ для сравнения слов: без регистра, знаков и дефисов, ё = е («Всё,» и «все» — одно слово)."""
    return "".join(ch for ch in text.lower().replace("ё", "е") if ch.isalnum())


def _num(v) -> float | None:
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return x if math.isfinite(x) else None


# ——— звук ———
def _ffmpeg() -> str:
    from render import tool  # поиск FFmpeg — как во всём движке; импорт здесь, чтобы модуль оставался лёгким

    return tool("ffmpeg")


Fmt = collections.namedtuple("Fmt", "args ext mime rate")  # rate — байт на секунду звука, для оценки размера


@functools.lru_cache(maxsize=1)
def _format() -> Fmt:
    """Opus в Ogg, 32 кбит/с: для распознавания без потерь, а 30 минут весят ~7 МБ вместо 58 МБ WAV.
    Нет libopus — MP3 того же размера, нет и его — FLAC (впятеро крупнее, режется на куски чаще)."""
    out = subprocess.run([_ffmpeg(), "-hide_banner", "-encoders"], capture_output=True, text=True).stdout
    if "libopus" in out:
        return Fmt(["-c:a", "libopus", "-b:a", "32k", "-vbr", "constrained", "-f", "ogg"], "ogg", "audio/ogg", 4000)
    if "libmp3lame" in out:
        return Fmt(["-c:a", "libmp3lame", "-b:a", "32k", "-f", "mp3"], "mp3", "audio/mpeg", 4000)
    return Fmt(["-c:a", "flac", "-f", "flac"], "flac", "audio/flac", 20000)


def _duration(wav: str) -> float:
    try:
        with wave.open(wav, "rb") as f:
            return f.getnframes() / float(f.getframerate())
    except (wave.Error, EOFError):
        return max(os.path.getsize(wav) - 44, 0) / 32000  # моно 16 кГц, 16 бит — так готовит render.extract_audio


def _encode(wav: str, out: str, start: float = 0, dur: float | None = None, probe: bool = False):
    cmd = [_ffmpeg(), "-y", "-v", "error"]
    if start:
        cmd += ["-ss", f"{start:.3f}"]
    if dur:
        cmd += ["-t", f"{dur:.3f}"]
    cmd += ["-i", wav, "-vn", "-ac", "1", "-ar", "16000"]
    if probe:  # для определения языка тишина в начале не нужна
        cmd += ["-af", "silenceremove=start_periods=1:start_threshold=-40dB", "-t", str(PROBE_SEC)]
    try:
        subprocess.run([*cmd, *_format().args, out], check=True, capture_output=True, timeout=600)
    except (OSError, subprocess.SubprocessError) as e:
        raise GroqUnavailable("encode", _short(getattr(e, "stderr", None) or e)) from None


def _spans(total: float, chunk: int) -> list[tuple[float, float]]:
    """Куски по chunk секунд внахлёст на OVERLAP_SEC; начала — целые секунды."""
    spans, start = [], 0.0
    while True:
        end = min(start + chunk, total)
        spans.append((start, end))
        if end >= total:
            return spans
        start = end - OVERLAP_SEC


# ——— HTTP ———
_sent: collections.deque = collections.deque()  # время последних запросов — общее для всех задач машины
_sent_lock = threading.Lock()


def _pace():
    """Не больше RPM запросов за минуту: длинный файл режется на десятки кусков, лимит Groq — 20 в минуту."""
    with _sent_lock:
        now = time.monotonic()
        while _sent and now - _sent[0] >= 60:
            _sent.popleft()
        if len(_sent) >= RPM:
            time.sleep(max(60 - (now - _sent[0]), 0))
            _sent.popleft()
        _sent.append(time.monotonic())


def _multipart(fields: list[tuple[str, str]], path: str, mime: str) -> tuple[bytes, str]:
    boundary = "clipzy" + uuid.uuid4().hex
    parts = [f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in fields]
    with open(path, "rb") as f:
        data = f.read()
    head = f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{os.path.basename(path)}"\r\n'
    parts.append(f"{head}Content-Type: {mime}\r\n\r\n".encode() + data + b"\r\n")
    parts.append(f"--{boundary}--\r\n".encode())
    return b"".join(parts), f"multipart/form-data; boundary={boundary}"


@functools.lru_cache(maxsize=1)
def _ssl() -> ssl.SSLContext:
    """Системные сертификаты + certifi, если он есть: Python из uv на сервере может не найти системные."""
    ctx = ssl.create_default_context()
    try:
        import certifi

        ctx.load_verify_locations(certifi.where())
    except (ImportError, OSError, ssl.SSLError):
        pass
    return ctx


def _post_once(url: str, body: bytes, ctype: str, key: str, read_timeout: float) -> tuple[int, dict, bytes]:
    """Один POST: на соединение — 10 секунд (заблокированный адрес не держит задачу), на ответ — по длине звука."""
    u = urllib.parse.urlsplit(url)
    if u.scheme == "https":
        conn = http.client.HTTPSConnection(u.hostname, u.port, timeout=CONNECT_TIMEOUT, context=_ssl())
    else:
        conn = http.client.HTTPConnection(u.hostname, u.port, timeout=CONNECT_TIMEOUT)
    try:
        conn.connect()
        conn.sock.settimeout(read_timeout)
        headers = {"Authorization": f"Bearer {key}", "Content-Type": ctype, "Accept": "application/json",
                   "User-Agent": "clipzy-engine"}  # у urllib по умолчанию «Python-urllib» — такой Cloudflare иногда режет
        conn.request("POST", u.path + (f"?{u.query}" if u.query else ""), body=body, headers=headers)
        resp = conn.getresponse()
        return resp.status, {k.lower(): v for k, v in resp.getheaders()}, resp.read()
    finally:
        conn.close()


def _retry_after(headers: dict) -> float | None:
    v = headers.get("retry-after")
    if not v:
        return None
    sec = _num(v)
    if sec is not None:
        return max(sec, 0.0)
    try:
        return max(parsedate_to_datetime(v).timestamp() - time.time(), 0.0)
    except (TypeError, ValueError):
        return None


def _error_text(raw: bytes, key: str) -> str:
    """Из ответа {"error": {"message", "type"}} — тип и сообщение."""
    try:
        err = json.loads(raw.decode("utf-8")).get("error") or {}
        return _short(f"{err.get('type', '')}: {err.get('message', '')}".strip(": "), key)
    except (ValueError, AttributeError, UnicodeDecodeError):
        return _short(raw[:200], key)


def _reason(status: int) -> str:
    if status in (401, 403):
        return "auth"  # неверный ключ или запрет по стране
    if status == 413:
        return "too_large"
    if status == 429:
        return "rate_limit"
    if status == 498 or status >= 500:
        return "server"  # 498 — у Groq «нет мощностей», как 503
    return "bad_request"


@contextlib.contextmanager
def _ticking(progress: tuple | None, expect: float):
    """Пока ждём Groq (30 минут звука — секунд десять-двадцать), прогресс плавно ползёт от lo к hi, не доходя
    до hi: полоса не стоит на месте. progress — (lo, hi, on_progress); вызовы — из отдельного потока."""
    if not progress:
        yield
        return
    lo, hi, cb = progress
    stop = threading.Event()

    def tick():
        t0 = time.monotonic()
        while not stop.wait(TICK_SEC):
            try:
                cb(lo + (hi - lo) * 0.9 * (1 - math.exp(-(time.monotonic() - t0) / expect)))
            except Exception:  # noqa: BLE001 — прогресс не должен ронять распознавание
                return

    th = threading.Thread(target=tick, name="groq-progress", daemon=True)
    th.start()
    try:
        yield
    finally:
        stop.set()
        th.join()


def _request(fields: list[tuple[str, str]], path: str, audio_sec: float, st: dict, progress=None) -> dict:
    """POST с повторами только для 429 и 5xx: пауза — сколько попросил Groq (Retry-After) или BACKOFF, но все паузы
    вызова вместе не дольше RETRY_BUDGET. 400/401/403/413, таймаут и обрыв связи не повторяем — сразу локально."""
    key, url = _key(), _endpoint()
    body, ctype = _multipart(fields, path, _format().mime)
    read_timeout = READ_TIMEOUT + audio_sec / 15
    with _ticking(progress, 2 + audio_sec / 100):
        for attempt in range(len(BACKOFF) + 1):
            _pace()
            st["requests"] += 1
            try:
                status, headers, raw = _post_once(url, body, ctype, key, read_timeout)
            except TimeoutError:  # раньше OSError: таймаут — его подкласс
                raise GroqUnavailable("timeout", f"нет ответа {read_timeout:.0f} с") from None
            except (OSError, http.client.HTTPException) as e:
                raise GroqUnavailable("network", _short(f"{type(e).__name__}: {e}", key)) from None
            st["status"] = status
            if status == 200:
                return _json(raw, key)
            retry = status in (429, 498) or status >= 500
            wait = _retry_after(headers) if retry else None
            pause = wait if wait is not None else BACKOFF[min(attempt, len(BACKOFF) - 1)]
            if not retry or attempt == len(BACKOFF) or st["slept"] + pause > RETRY_BUDGET:
                raise GroqUnavailable(_reason(status), _error_text(raw, key), status, retry_after=wait)
            st["slept"] += pause
            time.sleep(pause)
    raise GroqUnavailable("server", "повторы закончились")  # сюда не доходим: последний круг выходит выше


def _json(raw: bytes, key: str) -> dict:
    try:
        data = json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        # Обрезанный JSON — это текст речи: в журнал его не пишем; HTML-страницу прокси — можно
        head = raw.lstrip()[:1]
        sample = f"{len(raw)} байт" if head in (b"{", b"[") else _short(raw[:80], key)
        raise GroqUnavailable("malformed", "ответ — не JSON: " + sample) from None
    if not isinstance(data, dict):
        raise GroqUnavailable("malformed", "ответ — не объект")
    if "error" in data:
        raise GroqUnavailable("malformed", _error_text(raw, key))
    return data


# ——— разбор ответа ———
def _segments(data: dict) -> list[dict]:
    segs = []
    for s in data.get("segments") or []:
        if not isinstance(s, dict):
            raise GroqUnavailable("malformed", "сегмент — не объект")
        start = _num(s.get("start")) or 0.0
        end = _num(s.get("end"))
        segs.append({"text": str(s.get("text") or ""), "start": start, "end": max(end if end is not None else start, start),
                     "avg_logprob": _num(s.get("avg_logprob")), "compression_ratio": _num(s.get("compression_ratio")),
                     "no_speech_prob": _num(s.get("no_speech_prob")), "words": s.get("words")})
    return segs


def _raw_words(data: dict, segs: list[dict]) -> list[dict]:
    """Слова с таймкодами: у Groq (как у OpenAI) — общим списком words; на всякий случай берём и из сегментов."""
    src = data.get("words") or [w for s in segs for w in (s["words"] or [])]
    if not isinstance(src, list):
        raise GroqUnavailable("malformed", "words — не список")
    words = []
    for w in src:
        if not isinstance(w, dict):
            raise GroqUnavailable("malformed", "слово — не объект")
        text = str(w.get("word", w.get("text")) or "").strip()
        start, end = _num(w.get("start")), _num(w.get("end"))
        if start is None or end is None:
            raise GroqUnavailable("malformed", "у слова нет таймкода")
        if text:
            words.append({"text": text, "norm": _norm(text), "start": start, "end": max(end, start),
                          "prob": _num(w.get("probability"))})
    return words


def _is_hallucination(seg: dict, prompt_tokens: set) -> bool:
    """Те же пороги, что в transcribe.py: музыка/шум, неуверенность, зацикливание, эхо подсказки.
    Плюс то, что локально отсекает VAD: титры из тишины, «[Музыка]»-пометки и выдуманные концовки."""
    lp, cr, ns = seg["avg_logprob"], seg["compression_ratio"], seg["no_speech_prob"]
    toks = _tokens(seg["text"])
    phrase = " ".join(toks).replace("ё", "е")
    rest, notes = NOTES.subn(" ", seg["text"])
    return bool(
        (ns is not None and lp is not None and ns > 0.6 and lp < -0.7)
        or (lp is not None and lp < -1.1)
        or (cr is not None and cr > 2.4)
        or (toks and len(toks) >= 2 and set(toks) <= prompt_tokens)
        or any(f" {c} " in f" {phrase} " for c in CREDITS)
        # Только пометки — «[Музыка]», «(смеётся)», «♪ ля-ля ♪»; «(смеётся) Да, конечно» — речь, её оставляем
        or bool(notes and not any(ch.isalnum() for ch in rest))
        or (phrase in OUTROS and ns is not None and ns > OUTRO_NO_SPEECH)
    )


def _seg_p(seg: dict | None) -> float:
    """Уверенность слова. Groq не даёт вероятность слова — берём среднюю по сегменту: exp(avg_logprob).
    Шкала совпадает с порогами движка: −0,5 (по документации Groq — «возможны ошибки») → 0,61 ≈ порог
    «речь неразборчива» в app.py (0,6); −0,8 → 0,45 — порог «проверьте слова» в редакторе."""
    lp = seg["avg_logprob"] if seg else None
    return 1.0 if lp is None else min(max(math.exp(lp), 0.0), 1.0)


def _display_tokens(segs: list[dict]) -> list[dict]:
    """Слова текста сегментов — с пунктуацией и заглавными. «—», «%» отдельным словом приклеиваем к предыдущему,
    как transcribe.py; знак в самом начале (не к чему приклеить) отбрасываем."""
    toks: list[dict] = []
    for i, s in enumerate(segs):
        for t in s["text"].split():
            if not any(ch.isalnum() for ch in t):
                if toks and set(t) <= PUNCT:  # «♪», «*» — шум, а не знак препинания: не приклеиваем
                    toks[-1]["text"] += t if t in "%,.!?…:;" else " " + t
                continue
            toks.append({"text": t, "norm": _norm(t), "seg": i})
    return toks


def _edges(t: str) -> tuple[str, str]:
    """Знаки до первой буквы/цифры и после последней: «"Привет,"» → ('"', ',"')."""
    i = next((k for k, ch in enumerate(t) if ch.isalnum()), len(t))
    j = next((k for k in range(len(t) - 1, -1, -1) if t[k].isalnum()), i - 1)
    return t[:i], t[j + 1 :]


def _restyle(word: str, first: dict | None, last: dict | None) -> str:
    """Слово Groq + знаки и заглавная из текста сегмента: «привет» + «Привет,» → «Привет,»."""
    wl, wt = _edges(word)
    core = word[len(wl) : len(word) - len(wt)] or word
    if first:
        letter = next((ch for ch in first["text"] if ch.isalpha()), "")
        if letter.isupper() and core[:1].islower():
            core = core[0].upper() + core[1:]
        wl = _edges(first["text"])[0]
    if last:
        wt = _edges(last["text"])[1]
    return wl + core + wt


def _item(w: dict, text: str, seg: int | None, end: float | None = None) -> dict:
    return {"text": text, "start": w["start"], "end": w["end"] if end is None else end, "prob": w["prob"], "seg": seg}


def _align_block(T: list[dict], W: list[dict]) -> list[dict]:
    """Участок, где текст и список слов расходятся: склейки по дефису, «35» против «тридцать пять» и т.п."""
    out, i, j = [], 0, 0
    while i < len(T) and j < len(W):
        t, w = T[i], W[j]
        if t["norm"] == w["norm"]:
            out.append(_item(w, t["text"], t["seg"]))
            i, j = i + 1, j + 1
            continue
        k, acc = j, ""  # «э» + «э» = «Э-э,»: несколько слов Groq — одно слово текста
        while k < len(W) and len(acc) < len(t["norm"]):
            acc, k = acc + W[k]["norm"], k + 1
        if acc == t["norm"]:
            out.append(_item(w, t["text"], t["seg"], end=W[k - 1]["end"]))
            i, j = i + 1, k
            continue
        k, acc = i, ""  # одно слово Groq — несколько слов текста: берём слово Groq, знаки — с краёв
        while k < len(T) and len(acc) < len(w["norm"]):
            acc, k = acc + T[k]["norm"], k + 1
        if acc == w["norm"]:
            out.append(_item(w, _restyle(w["text"], t, T[k - 1]), t["seg"]))
            i, j = k, j + 1
            continue
        if len(T) - i == len(W) - j:  # те же слова, написанные по-разному: подставляем знаки и регистр
            out += [_item(w2, _restyle(w2["text"], t2, t2), t2["seg"]) for t2, w2 in zip(T[i:], W[j:])]
        else:  # «тридцать пять» против «35»: оставляем слова Groq, знаки переносим только на края
            rest = [_item(w2, w2["text"], None) for w2 in W[j:]]
            rest[0]["text"] = _restyle(rest[0]["text"], t, None)
            rest[-1]["text"] = _restyle(rest[-1]["text"], None, T[-1])
            out += rest
        return out
    out += [_item(w2, w2["text"], None) for w2 in W[j:]]
    if i < len(T) and out and _edges(T[-1]["text"])[1] and not _edges(out[-1]["text"])[1]:
        out[-1]["text"] += _edges(T[-1]["text"])[1]  # слова не услышаны — точку в конце фразы не теряем
    return out


def _align(toks: list[dict], raw: list[dict]) -> list[dict]:
    """Слова Groq (таймкоды) ↔ текст сегментов (пунктуация, регистр, ё): выравниваем последовательности целиком."""
    out: list[dict] = []
    a, b = [t["norm"] for t in toks], [w["norm"] for w in raw]
    if a == b:  # обычный случай — слова те же: без difflib (на часе речи он считает секунды процессора)
        return [_item(w, t["text"], t["seg"]) for t, w in zip(toks, raw)]
    sm = difflib.SequenceMatcher(None, a, b, autojunk=False)
    for op, i1, i2, j1, j2 in sm.get_opcodes():
        if op == "equal":
            out += [_item(raw[j], toks[i]["text"], toks[i]["seg"]) for i, j in zip(range(i1, i2), range(j1, j2))]
        elif op == "replace":
            out += _align_block(toks[i1:i2], raw[j1:j2])
        elif op == "insert":
            out += [_item(w, w["text"], None) for w in raw[j1:j2]]
        elif out and out[-1]["seg"] == toks[i2 - 1]["seg"]:  # delete: слова нет в списке Groq
            tail = _edges(toks[i2 - 1]["text"])[1]
            if tail and not _edges(out[-1]["text"])[1]:
                out[-1]["text"] += tail  # точку в конце фразы не теряем — по ней режутся предложения
    return out


def _seg_by_time(segs: list[dict], t: float) -> int | None:
    if not segs:
        return None
    return min(range(len(segs)), key=lambda i: max(segs[i]["start"] - t, t - segs[i]["end"], 0))


def _glue(items: list[dict]) -> list[dict]:
    """Те же правила, что в transcribe.py: знаки отдельным словом и «-э» после «Э» приклеиваем к предыдущему."""
    words: list[dict] = []
    for it in items:
        text = it["text"].strip()
        if not text:
            continue
        if words and not any(ch.isalnum() for ch in text):
            words[-1]["text"] += text if text in "%,.!?…:;" else " " + text
            words[-1]["end"] = round(it["end"], 3)
            continue
        if words and text.startswith("-") and it["start"] - words[-1]["end"] < 0.3:
            words[-1]["text"] += text
            words[-1]["end"] = round(it["end"], 3)
            continue
        p = round(min(max(it["p"], 0.0), 1.0), 3)
        words.append({"text": text, "start": round(it["start"], 3), "end": round(it["end"], 3), "p": p})
    return words


def _parse(data: dict, language: str | None) -> tuple[list[dict], list[float]]:
    """Ответ verbose_json → слова в формате transcribe.py и середины отсеянных сегментов."""
    segs = _segments(data)
    raw = _raw_words(data, segs)
    prompt_tokens = set(_tokens(VERBATIM_PROMPT.get(language or "", "")))
    bad = [_is_hallucination(s, prompt_tokens) for s in segs]
    if not raw and any(_norm(s["text"]) for s, b in zip(segs, bad) if not b):
        raise GroqUnavailable("malformed", "нет таймкодов слов (timestamp_granularities не сработал)")
    if any(_norm(s["text"]) for s in segs):
        items = _align(_display_tokens(segs), [w for w in raw if w["norm"]])  # знаки берём из текста сегментов
    else:
        items = [_item(w, w["text"], None) for w in raw]
    kept = []
    for it in items:
        if it["seg"] is None:
            it["seg"] = _seg_by_time(segs, (it["start"] + it["end"]) / 2)
        if it["seg"] is not None and bad[it["seg"]]:
            continue
        it["p"] = it["prob"] if it["prob"] is not None else _seg_p(segs[it["seg"]] if it["seg"] is not None else None)
        kept.append(it)
    dropped = [(s["start"] + s["end"]) / 2 for s, b in zip(segs, bad) if b]
    return _glue(kept), dropped


def _merge(prev: list[dict], nxt: list[dict], lo: float, hi: float) -> list[dict]:
    """Склейка соседних кусков, нахлёст [lo, hi]. Шов — на слове, которое оба куска услышали одинаково
    и примерно в одно время, ближе к середине нахлёста: ни одно слово не удвоится и не потеряется."""
    def mid(w):
        return (w["start"] + w["end"]) / 2

    center = (lo + hi) / 2
    ia = [k for k, w in enumerate(prev) if mid(w) >= lo]
    ib = [k for k, w in enumerate(nxt) if mid(w) <= hi]
    sm = difflib.SequenceMatcher(None, [_norm(prev[k]["text"]) for k in ia], [_norm(nxt[k]["text"]) for k in ib],
                                 autojunk=False)
    best = None
    for blk in sm.get_matching_blocks():
        for d in range(blk.size):
            a, b = ia[blk.a + d], ib[blk.b + d]
            if abs(mid(prev[a]) - mid(nxt[b])) > 0.5:
                continue
            score = abs(mid(prev[a]) - center) + (0 if lo + EDGE_SEC <= mid(prev[a]) <= hi - EDGE_SEC else 100)
            if best is None or score < best[0]:
                best = (score, a, b)
    if best:
        return prev[: best[1] + 1] + nxt[best[2] + 1 :]
    if not ib:
        # Второй кусок в нахлёсте ничего не оставил (чаще всего отсеян его первый сегмент, начатый с обрывка слова):
        # слова первого не теряем — кроме слова, упёршегося в край куска: это обрывок
        return [w for w in prev if w["end"] < hi - 0.25] + nxt
    # Общих слов нет (тишина или куски расслышали по-разному): первый кусок — до середины нахлёста,
    # второй — после последнего оставленного слова первого (слово, которое услышал только второй, не теряем)
    head = [w for w in prev if mid(w) < center]
    after = head[-1]["end"] if head else -math.inf
    return head + [w for w in nxt if mid(w) > after]


# ——— распознавание ———
def _fields(language: str | None, words: bool = True) -> list[tuple[str, str]]:
    f = [("model", _model()), ("response_format", "verbose_json"), ("temperature", "0")]
    if words:
        f += [("timestamp_granularities[]", "word"), ("timestamp_granularities[]", "segment")]
    if language:
        f.append(("language", language))
        if words and VERBATIM_PROMPT.get(language):
            # Подсказка в стиле живой речи, как в transcribe.py: Whisper оставляет «э-э», «ну», «типа» —
            # без них не работает вырезание слов-паразитов
            f.append(("prompt", VERBATIM_PROMPT[language]))
    return f


def _detect(wav: str, tmp: str, st: dict) -> str | None:
    """Язык — отдельным коротким запросом по первым 30 секундам речи, как в transcribe.py: так в основной
    запрос уходят и язык, и подсказка. Стоит копейки: 30 секунд звука."""
    clip = os.path.join(tmp, "probe." + _format().ext)
    _encode(wav, clip, probe=True)
    if os.path.getsize(clip) < 2000:  # в начале одна тишина — пусть язык определит основной запрос
        return None
    return _lang_code(_request(_fields(None, words=False), clip, PROBE_SEC, st).get("language"))


def _plan(wav: str, total: float, tmp: str) -> tuple[list[tuple[float, float]], str | None]:
    """Один файл, если влезает в лимит Groq; иначе — куски. Возвращает куски и уже готовый файл (если один)."""
    fmt = _format()
    if total * fmt.rate <= MAX_UPLOAD:
        single = os.path.join(tmp, "audio." + fmt.ext)
        _encode(wav, single)
        if os.path.getsize(single) <= MAX_UPLOAD:
            return [(0.0, total)], single
    chunk = min(CHUNK_SEC, int(MAX_UPLOAD / (fmt.rate * 1.15)))  # запас: переменный битрейт иногда выше
    if chunk < 4 * OVERLAP_SEC:
        raise GroqUnavailable("too_large", f"лимит {MAX_UPLOAD} байт слишком мал для кусков")
    return _spans(total, chunk), None


def _run(wav: str, on_progress, language: str | None, st: dict) -> dict:
    total = _duration(wav)
    st["audio"] = total
    if total < 0.1:
        return {"language": language or "", "words": [], "dropped": 0}
    # Временные файлы — рядом с задачей; удаляются при любом исходе (сбой уборки не должен портить результат)
    with tempfile.TemporaryDirectory(prefix="groq-", dir=os.path.dirname(os.path.abspath(wav)),
                                     ignore_cleanup_errors=True) as tmp:
        if language is None:
            language = _detect(wav, tmp, st)
        on_progress(0.05)
        spans, single = _plan(wav, total, tmp)
        st["chunks"] = len(spans)
        on_progress(0.1)
        words: list[dict] = []
        dropped = 0
        detected = None
        done = 0.1
        for n, (start, end) in enumerate(spans):
            path = single or os.path.join(tmp, f"chunk{n}.{_format().ext}")
            if not single:
                _encode(wav, path, start, end - start)
                if os.path.getsize(path) > MAX_UPLOAD:
                    raise GroqUnavailable("too_large", f"кусок {os.path.getsize(path)} байт")
            target = 0.1 + 0.88 * end / total
            data = _request(_fields(language or detected), path, end - start, st, (done, target, on_progress))
            detected = detected or _lang_code(data.get("language"))
            part, bad = _parse(data, language or detected)
            for w in part:
                w["start"], w["end"] = round(w["start"] + start, 3), round(w["end"] + start, 3)
            # Отсеянные сегменты считаем только в «своей» части куска — в нахлёсте их видят оба соседа
            own_lo = start + OVERLAP_SEC / 2 if n else -math.inf
            own_hi = end - OVERLAP_SEC / 2 if n < len(spans) - 1 else math.inf
            dropped += sum(1 for m in bad if own_lo <= m + start < own_hi)
            words = _merge(words, part, start, spans[n - 1][1]) if n else part
            if not single:
                os.remove(path)
            on_progress(target)
            done = target
    return {"language": language or detected or "", "words": words, "dropped": dropped}


def _log(st: dict, t0: float, res: dict | None = None, err: Exception | None = None):
    """Одна строка на вызов — без ключа и текста речи."""
    tail = f"{res['language']} · слов {len(res['words'])} · отсеяно {res['dropped']}" if res else f"ошибка {err}"
    print(f"[groq] {st['model']} · {st['audio']:.0f} с звука · кусков {st['chunks']} · запросов {st['requests']}"
          f" · {time.monotonic() - t0:.1f} с · HTTP {st['status'] or '—'} · {tail[:160]}", flush=True)


def transcribe(wav_path: str, on_progress=lambda p: None, language: str | None = None) -> dict:
    """Как transcribe.transcribe, но в облаке Groq. При любом сбое — GroqUnavailable: пора считать локально."""
    t0 = time.monotonic()
    st = {"model": _model(), "audio": 0.0, "chunks": 0, "requests": 0, "status": None, "slept": 0.0}
    try:
        _key()
        res = _run(wav_path, on_progress, _lang_code(language), st)
    except GroqUnavailable as e:
        _log(st, t0, err=e)
        raise
    except Exception as e:  # ошибка разбора или FFmpeg не должна ронять задачу — есть локальный whisper
        err = GroqUnavailable("error", _short(f"{type(e).__name__}: {e}", _secret()))
        _log(st, t0, err=err)
        raise err from e
    on_progress(1.0)
    _log(st, t0, res=res)
    return res
