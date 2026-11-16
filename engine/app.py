"""Clipzy Engine — HTTP API для сайта: загрузка, расшифровка, хайлайты, рендер рилсов.

Запуск:  .venv\\Scripts\\python -m uvicorn app:app --port 8000
"""

import base64
import hashlib
import hmac
import json
import math
import os
import re
import shutil
import ssl
import subprocess
import threading
import time
import traceback
import urllib.error
import urllib.request
import uuid
import zipfile
from datetime import date, datetime, timedelta, timezone
from typing import Literal
from urllib.parse import urlparse
from concurrent.futures import ThreadPoolExecutor

from fastapi import Depends, FastAPI, HTTPException, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from starlette.background import BackgroundTask
from starlette.exceptions import HTTPException as StarletteHTTPException
from pydantic import BaseModel, Field

import audio_fx
import captions_render
import i18n
import edit_plan
import face_track
import render
import sfx_kit
import stream
from paths import HOME
from emoji_map import phrase_emoji
from highlights import split_sentences, topic_title
from highlights_llm import STREAM_PROMPT, pick_highlights

def _load_env():
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env")
    if os.path.exists(path):
        for line in open(path, encoding="utf-8"):
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip())


_load_env()
ENGINE_SECRET = os.environ.get("ENGINE_SECRET", "")
if not ENGINE_SECRET:
    print("[auth] ВНИМАНИЕ: ENGINE_SECRET не задан — движок не пустит ни одного пользователя", flush=True)

# Данные храним в пути без кириллицы: OpenCV на Windows не открывает такие пути
DATA = os.environ.get("CLIPZY_DATA") or os.path.join(HOME, "jobs")
os.makedirs(DATA, exist_ok=True)
MAX_UPLOAD_GB = float(os.environ.get("CLIPZY_MAX_UPLOAD_GB") or 4)
MAX_UPLOAD = int(MAX_UPLOAD_GB * 1024**3)
# Запись стрима по ссылке весит больше обычного видео — ей лимит в полтора раза выше (файлом — прежний)
STREAM_LINK_GB = float(os.environ.get("CLIPZY_STREAM_LINK_GB") or MAX_UPLOAD_GB * 1.5)
STREAM_LINK_MAX = int(STREAM_LINK_GB * 1024**3)
# Бесплатный режим (Vercel Sandbox): сеанс машины — до 45 минут, поэтому видео ограничиваем по длине,
# а старые проекты удаляем, чтобы снимок диска оставался маленьким. 0 — без ограничений (свой компьютер).
MAX_MINUTES = float(os.environ.get("CLIPZY_MAX_MINUTES") or 0)  # гость и Free
# Pro, Studio и создатель — видео подлиннее. Без лимита для Free (свой компьютер) — и у них без лимита
PAID_MAX_MINUTES = float(os.environ.get("CLIPZY_PAID_MAX_MINUTES") or (30 if MAX_MINUTES else 0))
JOB_TTL_HOURS = float(os.environ.get("CLIPZY_JOB_TTL_HOURS") or 0)
MAX_ATTEMPTS = 3  # столько раз обработку может прервать перезапуск машины — дальше честная ошибка
# Стрим-режим (stream.py): запись стрима до 4 часов → 10 ярких моментов, вебка сверху, игра снизу. Только Studio
# и создателю. Обрабатывается долго — машина успевает уснуть, поэтому перезапусков больше: расшифровка продолжается
# с того же куска (кэш asr_cache), готовая расшифровка — words.json
STREAM_PLANS = ("studio", "creator")
STREAM_MAX_MINUTES = 240
STREAM_ATTEMPTS = 8
# Минуты месяца за стрим — четверть длины: из стрима берём 10 моментов, а не монтируем всё видео,
# и 600 минут Studio иначе кончались бы за два стрима
STREAM_MINUTE_RATE = 0.25
STREAM_PLAN_TEXT = "Стримы — в тарифе Studio: до 4 часов, 10 лучших моментов сами."
STREAM_TOO_LONG_TEXT = "Стрим длиннее 4 часов. Загрузите кусок покороче."
RENDERS_PER_DAY = int(os.environ.get("CLIPZY_RENDERS_PER_DAY") or 0)  # экспортов в сутки во Free; 0 — без лимита
MUSIC_DIR = os.path.join(os.path.dirname(DATA), "music")
os.makedirs(MUSIC_DIR, exist_ok=True)

app = FastAPI(title="Clipzy Engine")
inflight = 0  # запросы в работе: загрузки, отдача видео — пока они идут, машину нельзя перезапускать


def upload_too_big_text() -> str:
    return f"Файл больше {MAX_UPLOAD_GB:g} ГБ"


MUSIC_MAX = 100 * 1024**2
BODY_MAX = 2 * 1024**2  # обычные запросы (рендер, перевод, обложка) — JSON в пару килобайт


class BodyTooBig(Exception):
    pass


# Любой ответ движка — данные, а не страница: браузер не угадывает тип по содержимому (nosniff), а если файл
# всё же открыть как документ, в нём не выполнится ни один скрипт (sandbox). <video> и fetch с сайта это не трогает
SAFE_HEADERS = [
    (b"x-content-type-options", b"nosniff"),
    (b"content-security-policy", b"default-src 'none'; media-src 'self'; img-src 'self'; frame-ancestors 'none'; sandbox"),
    (b"referrer-policy", b"no-referrer"),
]


class Guard:
    """Считает запросы в работе и ограничивает размер тела ДО того, как FastAPI его прочитает:
    иначе он сперва сохранит весь файл на диск (или JSON в память) и только потом проверит вход.
    Размер считаем по байтам, а не только по Content-Length — его может и не быть (chunked)."""

    def __init__(self, inner):
        self.inner = inner

    async def __call__(self, scope, receive, send):
        global inflight
        if scope["type"] != "http" or scope["path"] == "/health":
            return await self.inner(scope, receive, send)
        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope["headers"]}
        upload = scope["method"] == "POST" and scope["path"] in ("/jobs", "/music")
        limit = (MUSIC_MAX if scope["path"] == "/music" else MAX_UPLOAD) + 1024**2 if upload else BODY_MAX
        problem = None
        if upload:
            auth = headers.get("authorization", "")
            if decode_token(auth[7:] if auth.lower().startswith("bearer ") else "") is None:
                problem = (401, "Сессия истекла — обновите страницу")
        try:
            declared = int(headers.get("content-length") or 0)
        except ValueError:
            declared = limit + 1
        if not problem and declared > limit:
            problem = (413, upload_too_big_text() if upload else "Слишком большой запрос")
        if problem:
            resp = JSONResponse({"detail": i18n.tr(problem[1], i18n.lang_of(headers))}, status_code=problem[0])
            return await resp(scope, receive, send)

        got = 0
        started = False

        async def counted():
            nonlocal got
            msg = await receive()
            if msg["type"] == "http.request":
                got += len(msg.get("body", b""))
                if got > limit:
                    raise BodyTooBig()
            return msg

        async def tracked(msg):
            nonlocal started
            if msg["type"] == "http.response.start":
                started = True
                msg = {**msg, "headers": [*msg.get("headers", []), *SAFE_HEADERS]}
            await send(msg)

        inflight += 1
        try:
            await self.inner(scope, counted, tracked)
        except BodyTooBig:
            if not started:
                text = upload_too_big_text() if upload else "Слишком большой запрос"
                resp = JSONResponse({"detail": i18n.tr(text, i18n.lang_of(headers))}, status_code=413)
                await resp(scope, receive, send)
        finally:
            inflight -= 1


app.add_middleware(Guard)  # внутри CORS: отказ тоже уходит с заголовками CORS и браузер видит причину
# Кто может обращаться к движку из браузера: локальный сайт и адреса из CLIPZY_SITE_ORIGINS
# (через запятую, например https://clipzy.vercel.app) — для сайта на Vercel
_SITE_ORIGINS = [o.strip().rstrip("/") for o in os.environ.get("CLIPZY_SITE_ORIGINS", "").split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_SITE_ORIGINS,
    allow_origin_regex=r"http://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_methods=["*"],
    allow_headers=["*"],
)



@app.exception_handler(StarletteHTTPException)
async def localized_http_error(request: Request, exc: StarletteHTTPException):
    """Ошибки — на языке сайта (заголовок X-Lang)."""
    return JSONResponse({"detail": i18n.tr(exc.detail, i18n.lang_of(request.headers))},
                        status_code=exc.status_code, headers=getattr(exc, "headers", None))


jobs: dict[str, dict] = {}
renders: dict[str, dict] = {}
lock = threading.Lock()


BROKEN: list[str] = []
INTERRUPTED: list[str] = []  # обработка оборвалась перезапуском — продолжим (скачивание или расшифровку)
GAVE_UP: list[str] = []  # прерывалась слишком часто — ошибку сохраним на диск


PAID_PLANS = ("pro", "studio", "creator")


def max_minutes(plan: str | None) -> float:
    """Самое длинное видео плана в минутах (0 — без ограничений)."""
    return PAID_MAX_MINUTES if plan in PAID_PLANS else MAX_MINUTES


def too_long_text(plan: str | None) -> str:
    if plan in PAID_PLANS:
        return f"Видео длиннее {PAID_MAX_MINUTES:g} минут. Загрузите кусок покороче."
    return f"Видео длиннее {MAX_MINUTES:g} минут. Во Free — до {MAX_MINUTES:g} минут, в Pro и Studio — до {PAID_MAX_MINUTES:g}."


def restore_jobs():
    """Готовые видео переживают перезапуск движка. Повреждённый файл проекта — обработаем заново,
    прерванный перезапуском — продолжим. Проекты старше JOB_TTL_HOURS удаляем."""
    now = time.time()
    for d in os.listdir(DATA):
        folder = os.path.join(DATA, d)
        if not os.path.isdir(folder):
            continue
        path = os.path.join(folder, "job.json")
        # Срок хранения — от последнего открытия проекта (get_job обновляет время файла)
        if not os.path.exists(path):
            if JOB_TTL_HOURS:  # загрузка оборвалась на полпути (перезапуск машины) — проекта нет
                shutil.rmtree(folder, ignore_errors=True)
            continue
        if JOB_TTL_HOURS and now - os.path.getmtime(path) > JOB_TTL_HOURS * 3600:
            shutil.rmtree(folder, ignore_errors=True)
            continue
        # Архивы «Скачать все» после перезапуска никто не докачивает (сборку или отдачу оборвал сон машины)
        for f in os.listdir(folder):
            if f.startswith("bundle_"):
                try:
                    os.remove(os.path.join(folder, f))
                except OSError:
                    pass
        try:
            with open(path, encoding="utf-8") as f:
                jobs[d] = json.load(f)
            job = jobs[d]
            if job.get("status") not in ("ready", "error"):
                job["attempts"] = job.get("attempts", 0) + 1
                if job["attempts"] > (STREAM_ATTEMPTS if job.get("mode") == "stream" else MAX_ATTEMPTS):
                    job.update(status="error", error="Обработка прерывалась несколько раз. Попробуйте видео покороче.")
                    GAVE_UP.append(d)
                else:
                    job.update(status="queued", progress=0.0)
                    INTERRUPTED.append(d)
        except (OSError, json.JSONDecodeError):
            raw = open(path, encoding="utf-8", errors="replace").read()
            sources = [x for x in os.listdir(folder) if x.startswith("source.")]
            if not sources:
                continue
            name = re.search(r'"name": "([^"]*)"', raw)
            owner = re.search(r'"owner": "([^"]*)"', raw)
            created = re.search(r'"created": ([0-9.]+)', raw)
            tier = re.search(r'"tier": "([a-z]+)"', raw)
            charged = re.search(r'"charged": \["([0-9-]+)", ([0-9.]+)\]', raw)
            jobs[d] = {"id": d, "dir": folder, "source": os.path.join(folder, sources[0]),
                       "name": name.group(1) if name else sources[0], "status": "queued", "stage": "queued",
                       "progress": 0.0, "created": float(created.group(1)) if created else os.path.getmtime(path),
                       "language": None}
            if owner:
                jobs[d]["owner"] = owner.group(1)
            if tier:  # от плана зависят лимит длины и число клипов
                jobs[d]["tier"] = tier.group(1)
            if charged:  # минуты месяца уже списаны — второй раз не спишем
                jobs[d]["charged"] = [charged.group(1), float(charged.group(2))]
            BROKEN.append(d)
            print(f"[restore] проект {d} повреждён — обработаю заново", flush=True)
            continue
        # Готовые клипы переживают перезапуск: их можно скачать и после сна машины
        for f in os.listdir(folder):
            if f.startswith("render_") and f.endswith(".json"):
                try:
                    with open(os.path.join(folder, f), encoding="utf-8") as fh:
                        r = json.load(fh)
                    if r.get("status") == "done" and os.path.exists(r.get("file", "")):
                        renders[r["id"]] = r
                except (OSError, json.JSONDecodeError, KeyError):
                    pass


restore_jobs()
if JOB_TTL_HOURS:
    for _f in os.listdir(MUSIC_DIR):
        _p = os.path.join(MUSIC_DIR, _f)
        if time.time() - os.path.getmtime(_p) > JOB_TTL_HOURS * 3600:
            os.remove(_p)
gpu_queue = ThreadPoolExecutor(max_workers=1)  # расшифровка — по одной, видеокарта одна
render_queue = ThreadPoolExecutor(max_workers=2)


def build_phrases(words: list[dict], max_words: int = 3, max_chars: int = 18, max_gap: float = 0.6):
    """Слова → экранные фразы по 1–3 слова, с разрывом на паузах и концах предложений."""
    phrases, cur = [], []
    for w in words:
        if cur:
            gap = w["start"] - cur[-1]["end"]
            chars = sum(len(x["text"]) + 1 for x in cur) + len(w["text"])
            # Новое предложение: знак в конце прошлого слова или заглавная буква (Whisper не всегда ставит точки)
            new_sentence = bool(re.search(r"[.!?…]$", cur[-1]["text"])) or w["text"][:1].isupper()
            if len(cur) >= max_words or chars > max_chars or gap > max_gap or new_sentence:
                phrases.append(cur)
                cur = []
        cur.append(w)
    if cur:
        phrases.append(cur)
    return [
        {"id": i, "start": p[0]["start"], "end": p[-1]["end"], "words": p,
         "emoji": phrase_emoji([w["text"] for w in p])}
        for i, p in enumerate(phrases)
    ]


ANNOTATED = 4  # версия разметки: при изменении логики пересчитываем


def annotate(job: dict) -> bool:
    """Помечаем слова-паразиты и ключевые слова, строим монтажный план, меряем громкость голоса (один раз).
    True — разметку пересчитали (проект стоит сохранить)."""
    if isinstance(job.get("plan"), str):  # проекты до исправления: тариф лежал в поле монтажного плана
        job.setdefault("tier", job.pop("plan"))
    wav = os.path.join(job["dir"], "audio.wav")
    # Где между словами музыка или шум зала — «Убирать паузы» их не режет (та же разметка — в редакторе).
    # Своя версия: у старых проектов досчитываем только это, не трогая заголовков и плана
    sounded = False
    if job.get("phrases") and job.get("soundV") != audio_fx.SOUND_VERSION and os.path.exists(wav):
        job["sound"] = audio_fx.sound_gaps(wav, [w for p in job["phrases"] for w in p["words"]])
        job["soundV"] = audio_fx.SOUND_VERSION
        sounded = True
    # Огибающая для таймлайна — подробнее, чем была (зум на клип): у старых проектов досчитываем только её
    if job.get("peaksV") != audio_fx.PEAKS_VERSION and os.path.exists(wav):
        job["peaks"] = audio_fx.compute_peaks(wav, audio_fx.peaks_count(float(job.get("duration") or 0)))
        job["peaksV"] = audio_fx.PEAKS_VERSION
        sounded = True
    if (job.get("annotated") == ANNOTATED and (job.get("plan") or {}).get("v") == edit_plan.PLAN_VERSION) or not job.get("phrases"):
        return sounded
    words = [w for p in job["phrases"] for w in p["words"]]
    flags = audio_fx.mark_fillers(words)
    for w, f in zip(words, flags):
        w["filler"] = f
        w["key"] = audio_fx.is_key(w["text"])
    job["plan"] = edit_plan.build_plan(words, flags)
    # «Кино»: самую сильную фразу клипа выбрала нейросеть, когда выбирала моменты, — она главная в кандидатах цитаты
    for h in job.get("highlights") or []:
        q = h.get("quote")
        if isinstance(q, list) and len(q) == 2:
            job["plan"]["quotes"].append({"start": float(q[0]), "end": float(q[1]), "score": 3.0})
    # Заголовки клипов — по главной теме, а не по первым словам
    all_sentences = split_sentences(words)
    for h in job.get("highlights") or []:
        if h.get("ai"):
            continue  # заголовок-крючок уже придумала нейросеть, когда выбирала момент
        clip = split_sentences([w for w in words if h["start"] <= w["start"] < h["end"]])
        if clip:
            h["title"] = topic_title(clip, all_sentences)
    if not job.get("peaks") and os.path.exists(wav):
        job["peaks"] = audio_fx.compute_peaks(wav, audio_fx.peaks_count(float(job.get("duration") or 0)))
        job["peaksV"] = audio_fx.PEAKS_VERSION
    if os.path.exists(wav):
        job["voiceDb"] = audio_fx.voice_level(wav, [w for w, f in zip(words, flags) if not f])
    job["annotated"] = ANNOTATED
    return True


def update(store: dict, key: str, **kw):
    with lock:
        store[key].update(kw)


# ——— пользователи и лимиты ———
FREE_PER_DAY = 1  # видео в сутки во Free
PRO_PER_DAY = 7  # и в Pro; Studio и создатель — без лимита
# Минут видео в календарный месяц (по Москве, с 1-го числа). Free, гость и создатель минуты не тратят
MONTH_MINUTES = {"pro": 300, "studio": 600}
FREE_EXPORT_CLIPS = 2  # во Free из одного видео можно скачать столько клипов (первое видео — без ограничений)
GUEST_TOTAL = 1
GUEST_PER_IP_DAY = 3
USAGE_FILE = os.path.join(DATA, "usage.json")


def _load_usage() -> dict[str, list[float]]:
    try:
        with open(USAGE_FILE, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}  # нет файла или он битый — движок всё равно запускается


usage: dict[str, list[float]] = _load_usage()
usage_lock = threading.Lock()


def _b64(data: str) -> bytes:
    return base64.urlsafe_b64decode(data + "=" * (-len(data) % 4))


def decode_token(token: str) -> dict | None:
    """Проверенный токен сайта или None."""
    try:
        body, sig = token.split(".")
        expected = base64.urlsafe_b64encode(hmac.new(ENGINE_SECRET.encode(), body.encode(), hashlib.sha256).digest())
        if not ENGINE_SECRET or not hmac.compare_digest(expected.decode().rstrip("="), sig):
            return None
        payload = json.loads(_b64(body))
        return payload if payload["exp"] >= time.time() else None
    except (ValueError, KeyError, TypeError, json.JSONDecodeError):
        return None


def current_user(request: Request) -> dict:
    """Токен от сайта: заголовок Authorization: Bearer … или ?t=… (для <video> и ссылок на скачивание)."""
    auth = request.headers.get("authorization", "")
    payload = decode_token(auth[7:] if auth.lower().startswith("bearer ") else request.query_params.get("t", ""))
    if payload is None:
        raise HTTPException(401, "Сессия истекла — обновите страницу")
    return payload


def plan_of(user: dict) -> str:
    """План для лимитов: guest | free | pro | studio | creator (незнакомый — как Free)."""
    if user.get("anon"):
        return "guest"
    plan = user.get("plan") or "free"
    return plan if plan in PAID_PLANS else "free"


def owned_job(job_id: str, user: dict) -> dict:
    job = jobs.get(job_id)
    if not job or job.get("owner") != user["uid"]:
        raise HTTPException(404, "Проект не найден")
    if JOB_TTL_HOURS and job.get("status") in ("ready", "error"):
        try:  # срок хранения — от последнего обращения к проекту
            os.utime(os.path.join(job["dir"], "job.json"))
        except OSError:
            pass
    return job


def _save_usage():
    tmp = USAGE_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(usage, f)
    os.replace(tmp, USAGE_FILE)


def record_usage(key: str, now: float | None = None):
    now = now or time.time()
    with usage_lock:
        usage[key] = [t for t in usage.get(key, []) if now - t < 86400 * 2] + [now]
        _save_usage()


def refund_usage(key: str, t: float):
    """Попытка не засчитывается: видео отклонено не по вине пользователя (например, длиннее лимита)."""
    with usage_lock:
        if t in usage.get(key, []):
            usage[key].remove(t)
            _save_usage()


def client_ip(request: Request) -> str:
    """Адрес посетителя для гостевых лимитов. Левые элементы X-Forwarded-For присылает сам клиент (подделать —
    одна строка), правый дописал прокси Vercel перед движком — ему и верим."""
    xff = request.headers.get("x-forwarded-for", "")
    last = xff.split(",")[-1].strip() if xff else ""
    return last or (request.client.host if request.client else "?")


limits_lock = threading.Lock()
FIRSTS_FILE = os.path.join(DATA, "firsts.json")
try:
    with open(FIRSTS_FILE, encoding="utf-8") as _f:
        firsts: set[str] = set(json.load(_f))
except (OSError, ValueError):
    firsts = set()


def _save_firsts():
    tmp = FIRSTS_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(sorted(firsts), f)
    os.replace(tmp, FIRSTS_FILE)


# Минуты месяца: {uid: {"ГГГГ-ММ": секунды}}. Списываем длину видео, когда его приняли в работу,
# возвращаем, если видео отклонили или не обработали по нашей вине; удаление проекта минуты не возвращает
MINUTES_FILE = os.path.join(DATA, "minutes.json")
MSK = timezone(timedelta(hours=3))
MONTHS = ("января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября",
          "ноября", "декабря")
try:
    with open(MINUTES_FILE, encoding="utf-8") as _f:
        minutes: dict[str, dict[str, float]] = json.load(_f)
    if not isinstance(minutes, dict):
        minutes = {}
except (OSError, ValueError):
    minutes = {}


def _save_minutes():
    tmp = MINUTES_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(minutes, f)
    os.replace(tmp, MINUTES_FILE)


def month_key(now: float | None = None) -> str:
    """Календарный месяц по Москве: лимит минут обновляется 1-го числа."""
    return datetime.fromtimestamp(now or time.time(), MSK).strftime("%Y-%m")


def month_reset(now: float | None = None) -> date:
    d = datetime.fromtimestamp(now or time.time(), MSK)
    return date(d.year + d.month // 12, d.month % 12 + 1, 1)


def month_used(uid: str, now: float | None = None) -> float:
    """Сколько секунд видео списано в этом месяце."""
    return float((minutes.get(uid) or {}).get(month_key(now), 0))


def month_text(plan: str, left: float) -> str:
    reset = month_reset()
    return (f"В {plan.capitalize()} — {MONTH_MINUTES[plan]} минут видео в месяц, осталось {int(max(left, 0) // 60)} мин. "
            f"Лимит обновится {reset.day} {MONTHS[reset.month - 1]}.")


class MonthLimit(Exception):
    """Не хватает минут месяца на платном плане."""


def charge_minutes(uid: str, plan: str | None, seconds: float) -> list | None:
    """Проверка месячного лимита и списание минут — одним шагом, как reserve(): две загрузки сразу
    не проскочат проверку. Возвращает [месяц, секунды] для возврата; None — план минуты не считает."""
    cap = MONTH_MINUTES.get(plan or "")
    if not cap or seconds <= 0:
        return None
    with limits_lock:
        key = month_key()
        mine = minutes.setdefault(uid, {})
        used = float(mine.get(key, 0))
        if used + seconds > cap * 60 + 5:
            raise MonthLimit(month_text(plan, cap * 60 - used))
        # Храним этот и прошлый месяц: возврат за видео, принятое 31-го, придёт уже после смены месяца
        keep = month_key(time.time() - 32 * 86400)
        for k in [k for k in mine if k < keep]:
            del mine[k]
        mine[key] = used + seconds
        _save_minutes()
        push_usage(uid)  # MONTH_MINUTES — только Pro и Studio, гостей тут не бывает
        return [key, seconds]


def charge_job(job: dict, seconds: float):
    """Минуты за видео проекта. Уже списаны (по ссылке — по данным сайта) — поправляем на настоящую длину."""
    if job.get("mode") == "stream":
        seconds *= STREAM_MINUTE_RATE
    was = job.get("charged")
    if was and was[1] == seconds:
        return  # загрузка файлом: длину уже знали точно
    if was:
        with limits_lock:
            mine = minutes.setdefault(job["owner"], {})
            mine[was[0]] = max(float(mine.get(was[0], 0)) + seconds - was[1], 0.0)
            _save_minutes()
        push_usage(job["owner"])
        charged = [was[0], seconds]
    else:
        charged = charge_minutes(job.get("owner", ""), job.get("tier"), seconds)
    with lock:  # save_snapshot перебирает поля проекта под этой блокировкой
        job["charged"] = charged


def refund_minutes(job: dict):
    """Возврат минут месяца за проект (повторный вызов ничего не делает)."""
    with lock:
        charged = job.pop("charged", None)
    if not charged:
        return
    key, seconds = charged
    with limits_lock:
        mine = minutes.get(job.get("owner", ""), {})
        if key in mine:
            mine[key] = max(float(mine[key]) - seconds, 0.0)
            _save_minutes()
    push_usage(job.get("owner"))  # минуты списывают только Pro и Studio — гостей тут не бывает


# ——— копия расхода на сайте ———
# Меню и профиль сайта показывают лимиты из копии расхода в базе сайта, чтобы не будить движок ради цифр.
# После каждого изменения расхода отправляем свежий снимок на POST {CLIPZY_SITE_URL}/api/engine/usage — в фоне:
# запрос пользователя отправки не ждёт. Не дошло за две попытки — выбрасываем: следующее изменение или
# GET /usage (редактор открыт) пришлёт снимок заново. Пустой CLIPZY_SITE_URL — ничего не отправляем.
def _site_url(raw: str) -> str:
    """Адрес сайта для копии расхода: только https (http — лишь для сайта на этом же компьютере), без пути, запроса
    и логина в адресе. Не такой — ничего не шлём: ENGINE_SECRET подписывает токены, по открытой сети его не отправляем."""
    raw = raw.strip().rstrip("/")
    if not raw:
        return ""
    try:
        u = urlparse(raw)
        host, _ = u.hostname or "", u.port  # u.port — проверка, что порт — число
    except ValueError:
        u, host = None, ""
    local = host in ("localhost", "127.0.0.1", "::1")
    if (not u or not host or not (u.scheme == "https" or (u.scheme == "http" and local)) or "@" in u.netloc
            or u.path or u.params or u.query or u.fragment or re.search(r"\s", raw)):
        print("[usage] CLIPZY_SITE_URL должен быть адресом сайта вида https://example.com — копию расхода не шлём", flush=True)
        return ""
    return raw


SITE_URL = _site_url(os.environ.get("CLIPZY_SITE_URL", ""))
PUSH_TIMEOUT = 5  # секунд на попытку
PUSH_UPLOADS = 200  # сайт принимает не больше 200 отметок загрузок
_push_pending: set[str] = set()  # кому отправить; повторы, пока очередь не дошла, склеиваются в один снимок
_push_cv = threading.Condition()
_push_thread: threading.Thread | None = None


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None  # переадресация унесла бы ключ на чужой адрес — считаем ошибкой (нужен точный адрес сайта)


def _push_ssl() -> ssl.SSLContext:
    """Системные сертификаты + certifi, если он есть: Python из uv на сервере может не найти системные (как в asr_groq)."""
    ctx = ssl.create_default_context()
    try:
        import certifi

        ctx.load_verify_locations(certifi.where())
    except (ImportError, OSError, ssl.SSLError):
        pass
    return ctx


_push_opener: urllib.request.OpenerDirector | None = None  # собираем при первой отправке


def usage_snapshot(uid: str) -> dict:
    """Снимок расхода для сайта — на тех же данных, что GET /usage: месяц по Москве и секунды, списанные в нём;
    принятые загрузки за 48 ч (скользящие сутки сайт отсчитывает сам — так же, как check_limits)."""
    now = time.time()
    uploads = sorted(t for t in list(usage.get(uid, [])) if now - t < 2 * 86400)[-PUSH_UPLOADS:]
    return {"uid": uid, "month": month_key(now), "seconds": month_used(uid, now), "uploads": uploads, "at": now}


def push_usage(uid: str | None, anon: bool = False):
    """Отправить сайту свежий снимок расхода uid — в фоне, запрос не ждёт. Гостей не шлём: профиля у них нет."""
    global _push_thread
    if not SITE_URL or not ENGINE_SECRET or not uid or anon or uid.startswith(("ip:", "r:")):
        return
    with _push_cv:
        _push_pending.add(uid)
        if _push_thread is None:
            _push_thread = threading.Thread(target=_push_loop, name="usage-push", daemon=True)
            _push_thread.start()
        _push_cv.notify()


def _push_loop():
    # Один поток: снимки одного человека уходят по порядку, и более поздний на сайте не затрётся ранним
    while True:
        with _push_cv:
            while not _push_pending:
                _push_cv.wait()
            uid = _push_pending.pop()
        try:
            _send_usage(uid)
        except Exception as e:  # поток не должен умереть: без него копия на сайте перестанет обновляться
            print(f"[usage] снимок для {uid} не отправлен: {type(e).__name__}", flush=True)


def _send_usage(uid: str):
    global _push_opener
    if _push_opener is None:
        _push_opener = urllib.request.build_opener(_NoRedirect, urllib.request.HTTPSHandler(context=_push_ssl()))
    problem = ""
    for attempt in range(2):  # одна повторная попытка
        if attempt:
            time.sleep(1)
        # Снимок — на момент отправки: если расход успел ещё раз измениться, уйдёт уже свежий
        req = urllib.request.Request(
            SITE_URL + "/api/engine/usage", data=json.dumps(usage_snapshot(uid)).encode(), method="POST",
            headers={"Content-Type": "application/json", "X-Engine-Secret": ENGINE_SECRET, "User-Agent": "clipzy-engine"})
        try:
            with _push_opener.open(req, timeout=PUSH_TIMEOUT):
                return  # 204 — сайт принял (или у него уже есть снимок свежее)
        except urllib.error.HTTPError as e:
            e.close()
            problem = f"HTTP {e.code}"
            if e.code < 500 and e.code != 429:
                break  # ключ, адрес или тело не те — повтор не поможет
        except Exception as e:  # нет сети, таймаут, сайт оборвал ответ
            problem = str(getattr(e, "reason", "") or type(e).__name__)[:80]
    # Ключ в лог не попадает: в тексте ошибки только код ответа или причина сетевой ошибки
    print(f"[usage] снимок для {uid} не отправлен: {problem}", flush=True)


def reserve(user: dict, ip: str) -> float:
    """Проверка лимита и запись попытки — одним шагом: иначе десяток одновременных загрузок
    проскочит проверку до того, как первая запишется. Не получилось — refund_usage."""
    with limits_lock:
        check_limits(user, ip)
        now = time.time()
        record_usage(user["uid"], now)
        if user["anon"]:
            record_usage("ip:" + ip, now)
        push_usage(user["uid"], user["anon"])
        return now


def first_video(uid: str) -> bool:
    """Первое видео аккаунта открыто целиком — чтобы человек увидел всё, на что способен сервис."""
    with limits_lock:
        if uid in firsts:
            return False
        firsts.add(uid)
        _save_firsts()
        return True


def release(user: dict, ip: str, now: float, trial: bool = False):
    refund_usage(user["uid"], now)
    if user["anon"]:
        refund_usage("ip:" + ip, now)
    push_usage(user["uid"], user["anon"])
    if trial:
        with limits_lock:
            firsts.discard(user["uid"])
            _save_firsts()


def check_limits(user: dict, ip: str):
    now = time.time()
    day = [t for t in usage.get(user["uid"], []) if now - t < 86400]
    if user["anon"]:
        if len(usage.get(user["uid"], [])) >= GUEST_TOTAL:
            raise HTTPException(403, "Гостю доступно одно видео. Зарегистрируйтесь — это бесплатно: новое видео каждый день и скачивание клипов.")
        if len([t for t in usage.get("ip:" + ip, []) if now - t < 86400]) >= GUEST_PER_IP_DAY:
            raise HTTPException(429, "С этого устройства уже пробовали. Зарегистрируйтесь, чтобы продолжить.")
    elif user["plan"] in ("free", "pro") and len(day) >= (FREE_PER_DAY if user["plan"] == "free" else PRO_PER_DAY):
        wait = int((min(day) + 86400 - now) / 3600) + 1
        if user["plan"] == "free":
            raise HTTPException(429, f"Во Free — {FREE_PER_DAY} видео в сутки. Следующее — через {wait} ч. "
                                     f"Или перейдите на Pro: до {PRO_PER_DAY} видео в день без водяного знака.")
        raise HTTPException(429, f"В Pro — до {PRO_PER_DAY} видео в сутки. Следующее — через {wait} ч. Больше — в Studio.")
    # Минуты месяца кончились совсем — отказываем сразу, не дожидаясь загрузки или скачивания.
    # Хватит ли их на само видео, проверит charge_minutes, когда узнаем длину
    cap = MONTH_MINUTES.get(plan_of(user))
    if cap and month_used(user["uid"], now) >= cap * 60:
        raise HTTPException(429, month_text(plan_of(user), 0))


class TooLong(Exception):
    """Видео длиннее лимита плана."""


def refund_job(job: dict):
    """Видео отклонено не по вине пользователя (длиннее лимита, не хватило минут): попытку, пробное видео
    и минуты возвращаем."""
    if job.get("owner") and job.get("created"):
        refund_usage(job["owner"], job["created"])
        if job.get("ip"):
            refund_usage("ip:" + job["ip"], job["created"])
    if job.get("trial"):
        with limits_lock:
            firsts.discard(job.get("owner", ""))
            _save_firsts()
    refund_minutes(job)
    push_usage(job.get("owner"), anon=bool(job.get("ip")))  # адрес сохраняем только у гостя (_create_job)


def _process_stream(job_id: str, job: dict, meta: dict, d: str):
    """Стрим-режим (stream.py): звук → расшифровка (с кэшем кусков — после сна машины продолжится) → всплески
    громкости → 10 моментов (нейросеть с пометками громкости, запасной путь — самые громкие всплески) → вебка по
    сэмплам кадров. Лица по всему ролику не ищем: на 4 часах это слишком долго, кадр стрима задаёт вебка."""
    import transcribe

    wav = os.path.join(d, "audio.wav")
    asr_wav = os.path.join(d, "asr.wav")
    ready = lambda p: os.path.exists(p) and os.path.getsize(p) > 1000  # noqa: E731
    if meta["has_audio"]:
        if not ready(wav):
            render.extract_audio(job["source"], wav)
        if not ready(asr_wav):
            render.extract_audio(job["source"], asr_wav, clean=True)
    update(jobs, job_id, stage="transcribe", progress=0.08)

    words_path = os.path.join(d, "words.json")
    words: list[dict] = []
    language = job.get("language")
    if job.get("words_done") and os.path.exists(words_path):
        with open(words_path, encoding="utf-8") as f:
            words = json.load(f)
    elif meta["has_audio"]:
        # Облако занято (лимит запросов) — ждём и пробуем снова: готовые куски лежат в asr_cache, повтор их не трогает
        for attempt in range(8):
            try:
                res = transcribe.transcribe(
                    asr_wav, on_progress=lambda p: update(jobs, job_id, progress=0.08 + 0.7 * p), language=job.get("language"),
                    cache_dir=os.path.join(d, "asr_cache"), allow_local=False,
                )
                break
            except transcribe.CloudOnly:
                if attempt == 7:
                    raise TooLong("Распознавание речи сейчас перегружено. Нажмите «Повторить» через полчаса — "
                                  "готовая часть сохранится.") from None
                update(jobs, job_id, stage="queue")
                time.sleep(90)
                update(jobs, job_id, stage="transcribe")
        words, language = res["words"], res["language"]
        with open(words_path, "w", encoding="utf-8") as f:
            json.dump(words, f, ensure_ascii=False)
        update(jobs, job_id, words_done=True, language=language, device=transcribe.device_in_use)
        save_snapshot(job_id)

    update(jobs, job_id, stage="highlights", progress=0.8, language=language)
    hype = stream.hype_curve(wav) if meta["has_audio"] else stream.np.zeros(int(meta["duration"]) + 1)
    lines, marks = stream.stream_lines(words, hype)
    hl = pick_highlights(
        words, wav, limit=stream.CLIPS, min_len=stream.MIN_LEN, max_len=stream.MAX_LEN, log=lambda m: print(m, flush=True),
        lines=lines, marks=marks, prompt=STREAM_PROMPT, budget=420,
        fallback=lambda: stream.fallback_highlights(words, hype, meta["duration"]),
    )

    update(jobs, job_id, stage="face", progress=0.9)
    cam = stream.find_facecam(job["source"], meta, render.tool("ffmpeg"))
    face_x, face_y = (cam["face"][0], cam["face"][1]) if cam else (None, None)
    for h in hl:
        h["faceX"], h["faceY"] = face_x, face_y

    mean_p = sum(w.get("p", 1) for w in words) / len(words) if words else 0
    speech_note = None
    if not meta["has_audio"]:
        speech_note = "no_audio"
    elif not words:
        speech_note = "no_speech"
    elif mean_p < 0.6 or len(words) < 3:
        speech_note = "unclear"
    update(jobs, job_id, status="ready", stage="done", progress=1.0, words=words, phrases=build_phrases(words),
           highlights=hl, faceX=face_x, faceY=face_y, facecam=cam, speech=speech_note)
    save_snapshot(job_id)


def friendly_error(e: Exception) -> str:
    """Ошибка человеческим языком, а не трассировка."""
    text = str(e)
    if isinstance(e, (TooLong, MonthLimit)):
        return text
    if isinstance(e, subprocess.CalledProcessError) or "ffprobe" in text or "Invalid data" in text:
        return "Не удалось прочитать видео: файл повреждён или этот формат не поддерживается. Попробуйте MP4 или MOV."
    if "нет видеодорожки" in text:
        return "В файле нет видео — только звук. Загрузите видеофайл."
    if "out of memory" in text.lower():
        return "Не хватило памяти видеокарты. Закройте игры и тяжёлые программы и попробуйте снова."
    return f"Не удалось обработать видео: {text[:200]}"


def _faces_path(job: dict) -> str:
    """Сырые лица и склейки исходника: по ним путь камеры пересчитывается без детектора."""
    return os.path.join(job["dir"], "faces.json")


def _apply_track(job: dict, frames: list, cuts: list, words: list[dict] | None) -> None:
    """Путь кадра и участники — по сырым лицам (только что из детектора или из faces.json)."""
    meta = job["meta"]
    frac = face_track.track_frac(meta["width"], meta["height"])
    job["people_v"] = face_track.PEOPLE_VERSION  # участников считали нынешней логикой
    # Лицо на каждый момент: если в кадре двое и больше — того, кто говорит. Смены говорящего оператор
    # получает как склейки: кадр режет на него точно в начале фразы, а не плавно едет
    samples, switches, spoken = face_track.pick_speaker(frames, words or [], cuts)
    job["track"] = face_track.camera_path(samples, frac, list(cuts) + [[t, 99.0] for t, _ in switches])
    job["faces"] = [s for s in samples if s]
    if job["track"] and spoken:
        # «Камера за говорящим»: подпись в редакторе и звук на смене говорящего (shots[1:] — смены внутри плана)
        job["track"].update(mode="speaker", shots=[[0.0, spoken[0][1]]] + [[round(t, 2), j] for t, j in switches])
    sp = face_track.speaker_path(frames, words or [], meta, frac)
    if sp:
        job["speakers"] = sp["speakers"]  # для «экрана пополам»
        # …и когда они в кадре вместе: «пополам» только там (на крупных планах — обычный кадр)
        job["together"] = face_track.together_windows(frames, sp["speakers"], cuts)


def track_for(job: dict, on_progress=lambda p: None, words: list[dict] | None = None) -> dict | None:
    """Путь кадра за спикером по всему ролику (детектор — один раз).
    Если в кадре двое и больше — камера режет на того, кто говорит (по губам во время каждой фразы)."""
    if "track" in job:
        retrack(job, words)
        return job["track"]
    cuts: list = []
    frames = face_track.detect_faces(job["source"], job["meta"], render.tool("ffmpeg"), on_progress, cuts=cuts)
    # 4 знака — доли пикселя; путь считаем по тем же числам, что сохраняем: пересчёт из файла даст тот же путь
    frames = [[[round(v, 4) for v in face] for face in fr] for fr in frames]
    try:
        with open(_faces_path(job), "w", encoding="utf-8") as f:
            json.dump({"frames": frames, "cuts": cuts}, f)
    except OSError:
        pass  # без файла всё работает, просто новую логику оператора этот проект получит по готовому пути
    _apply_track(job, frames, cuts, words)
    return job["track"]


def retrack(job: dict, words: list[dict] | None = None) -> bool:
    """Путь камеры посчитан прежней логикой (face_track.TRACK_VERSION) — пересчитываем. True — пересчитали.
    Есть faces.json — по сырым лицам, как у нового проекта. Нет (проекты до него) — успокаиваем прежний путь:
    детектор заново не гоняем, это мгновенно, и превью с рилсом сразу получают один и тот же новый путь."""
    track = job.get("track")
    if not track or track.get("v") == face_track.TRACK_VERSION:
        return False
    try:
        with open(_faces_path(job), encoding="utf-8") as f:
            raw = json.load(f)
        if words is None:
            words = [w for p in job.get("phrases") or [] for w in p["words"]]
        _apply_track(job, raw["frames"], raw.get("cuts") or [], words)
    except (OSError, ValueError, KeyError, TypeError):
        meta = job["meta"]
        job["track"] = face_track.recalm(track, face_track.track_frac(meta["width"], meta["height"]), meta["duration"])
    return True


def face_in_range(job: dict, start: float, end: float) -> tuple[float | None, float | None]:
    xs = [f for f in job.get("faces", []) if start <= f[0] <= end] or job.get("faces", [])
    if not xs:
        return None, None
    return round(float(sorted(f[1] for f in xs)[len(xs) // 2]), 4), round(float(sorted(f[2] for f in xs)[len(xs) // 2]), 4)


def save_snapshot(job_id: str):
    with lock:
        snapshot = {k: v for k, v in jobs[job_id].items() if k not in ("words", "faces")}
        path = os.path.join(jobs[job_id]["dir"], "job.json")
        text = json.dumps(snapshot, ensure_ascii=False, default=float)  # сначала целиком в память
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp, path)  # атомарно: либо старый файл, либо новый целиком


def process_job(job_id: str):
    job = jobs[job_id]
    d = job["dir"]
    try:
        update(jobs, job_id, status="processing", stage="audio", progress=0.02)
        meta = render.probe(job["source"])
        is_stream = job.get("mode") == "stream"
        limit = STREAM_MAX_MINUTES if is_stream else max_minutes(job.get("tier"))
        if limit and meta["duration"] > limit * 60 + 5:
            refund_job(job)
            raise TooLong(STREAM_TOO_LONG_TEXT if is_stream else too_long_text(job.get("tier")))
        # Минуты месяца: по ссылке без длины в данных сайта — списываем здесь, с длиной — поправляем на настоящую
        try:
            charge_job(job, meta["duration"])
        except MonthLimit:
            refund_job(job)
            raise
        update(jobs, job_id, **{k: meta[k] for k in ("duration", "width", "height")}, meta=meta)
        save_snapshot(job_id)  # списание — на диск: после перезапуска машины второй раз не спишем
        if is_stream:
            _process_stream(job_id, job, meta, d)
            return
        wav = os.path.join(d, "audio.wav")
        if meta["has_audio"]:
            render.extract_audio(job["source"], wav)
            # Для распознавания — очищенная копия; оригинал остаётся для громкости, хайлайтов и волны
            asr_wav = os.path.join(d, "asr.wav")
            render.extract_audio(job["source"], asr_wav, clean=True)
        update(jobs, job_id, stage="transcribe", progress=0.08)

        words: list[dict] = []
        language = None
        if meta["has_audio"]:
            import transcribe  # тяжёлый импорт — только когда нужен

            res = transcribe.transcribe(
                asr_wav, on_progress=lambda p: update(jobs, job_id, progress=0.08 + 0.7 * p), language=job.get("language")
            )
            words, language = res["words"], res["language"]
            update(jobs, job_id, device=transcribe.device_in_use)

        update(jobs, job_id, stage="highlights", progress=0.8, language=language)
        # Studio и создатель — до 24 клипов из видео, остальные — до 8
        limit = 24 if job.get("tier") in ("studio", "creator") else 8
        # Моменты выбирает нейросеть по смыслу (законченная мысль, крючок в начале); нет ключа или сбой — эвристика
        hl = pick_highlights(words, wav, limit=limit, log=lambda m: print(m, flush=True)) if words else []

        update(jobs, job_id, stage="face", progress=0.82)
        track_for(job, on_progress=lambda p: update(jobs, job_id, progress=0.82 + 0.17 * p), words=words)
        for h in hl:
            h["faceX"], h["faceY"] = face_in_range(job, h["start"], h["end"])
        face_x, face_y = face_in_range(job, 0, meta["duration"])

        # Понятный статус вместо «фигни»: речи нет или она распознана неуверенно
        mean_p = sum(w.get("p", 1) for w in words) / len(words) if words else 0
        speech_note = None
        if not meta["has_audio"]:
            speech_note = "no_audio"
        elif not words:
            speech_note = "no_speech"
        elif mean_p < 0.6 or len(words) < 3:
            speech_note = "unclear"

        with open(os.path.join(d, "words.json"), "w", encoding="utf-8") as f:
            json.dump(words, f, ensure_ascii=False)
        update(jobs, job_id, status="ready", stage="done", progress=1.0, words=words,
               phrases=build_phrases(words), highlights=hl, faceX=face_x, faceY=face_y, speech=speech_note)
        save_snapshot(job_id)
    except Exception as e:
        traceback.print_exc()
        refund_minutes(job)  # клипов не получилось — минуты месяца возвращаем
        update(jobs, job_id, status="error", error=friendly_error(e))
        save_snapshot(job_id)


@app.post("/internal/reassign")
async def reassign(request: Request):
    """Сайт сообщает: гость зарегистрировался — его проекты переходят в аккаунт."""
    if not ENGINE_SECRET or not hmac.compare_digest(request.headers.get("x-engine-secret", ""), ENGINE_SECRET):
        raise HTTPException(403)
    body = await request.json()
    src, dst = body.get("from"), body.get("to")
    moved = []
    with lock:
        for j in jobs.values():
            if j.get("owner") == src:
                j["owner"] = dst
                moved.append(j["id"])
        for r in renders.values():
            if r.get("owner") == src:
                r["owner"] = dst
    for jid in moved:
        if jobs[jid].get("status") == "ready":
            save_snapshot(jid)
    return {"moved": moved}


@app.on_event("startup")
def warm_sfx():
    # Синтез запасных звуков — заранее, чтобы первый открытый проект не ждал
    threading.Thread(target=sfx_kit.load, daemon=True).start()


@app.on_event("startup")
def requeue_broken():
    for jid in BROKEN:
        gpu_queue.submit(process_job, jid)
    for jid in INTERRUPTED:
        job = jobs[jid]
        if job.get("source") and os.path.exists(job["source"]):
            gpu_queue.submit(process_job, jid)
        elif job.get("url"):
            download_pool.submit(download_job, jid, job["url"])
        else:
            refund_minutes(job)
            job.update(status="error", error="Обработка прервалась. Загрузите видео ещё раз.")
        save_snapshot(jid)
    for jid in GAVE_UP:
        refund_minutes(jobs[jid])  # обработку обрывали перезапуски машины — это наша вина
        save_snapshot(jid)


@app.get("/health")
def health():
    try:
        ff = render.tool("ffmpeg")
    except RuntimeError:
        ff = None
    with lock:
        busy = sum(j.get("status") in ("queued", "processing") for j in jobs.values()) + \
            sum(r.get("status") in ("queued", "rendering") for r in renders.values()) + inflight
    return {"ok": True, "ffmpeg": bool(ff), "nvenc": render.has_nvenc() if ff else False, "busy": busy,
            "version": os.environ.get("CLIPZY_VERSION", "dev"), "maxMinutes": MAX_MINUTES or None,
            "paidMaxMinutes": PAID_MAX_MINUTES or None}


@app.get("/usage")
def get_usage(user: dict = Depends(current_user)):
    """Сколько потрачено и сколько осталось: видео за сутки и минуты за месяц (для профиля и редактора)."""
    plan = plan_of(user)
    now = time.time()
    mine = usage.get(user["uid"], [])
    if plan == "guest":
        day = {"used": len(mine), "cap": GUEST_TOTAL, "resetsInHours": None}
    else:
        recent = [t for t in mine if now - t < 86400]
        cap = {"free": FREE_PER_DAY, "pro": PRO_PER_DAY}.get(plan)
        # Сутки скользящие: место освобождается через 24 ч после самой ранней попытки
        resets = int((min(recent) + 86400 - now) / 3600) + 1 if cap and recent else None
        day = {"used": len(recent), "cap": cap, "resetsInHours": resets}
        push_usage(user["uid"])  # редактор открыт — заодно освежаем копию на сайте (вдруг прошлый снимок не дошёл)
    return {"plan": plan, "maxVideoMinutes": max_minutes(plan), "day": day,
            "month": {"usedMinutes": round(month_used(user["uid"], now) / 60, 1), "capMinutes": MONTH_MINUTES.get(plan),
                      "resetsAt": month_reset(now).isoformat()}}


@app.post("/jobs")
async def create_job(file: UploadFile, request: Request, language: str | None = None, mode: str | None = None,
                     user: dict = Depends(current_user)):
    stream_mode = mode == "stream"
    if stream_mode and plan_of(user) not in STREAM_PLANS:
        raise HTTPException(403, STREAM_PLAN_TEXT)
    ip = client_ip(request)
    now = reserve(user, ip)
    trial = first_video(user["uid"])
    try:
        return await _create_job(file, language, user, ip, now, trial, stream_mode)
    except BaseException:
        release(user, ip, now, trial)
        raise


async def _create_job(file: UploadFile, language: str | None, user: dict, ip: str, now: float, trial: bool,
                      stream_mode: bool = False):
    job_id = uuid.uuid4().hex[:12]
    d = os.path.join(DATA, job_id)
    os.makedirs(d)
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in VIDEO_TYPES:
        ext = ".mp4"  # имя файла — не повод верить: формат проверит check_media ниже
    src = os.path.join(d, "source" + ext)
    size = 0
    with open(src, "wb") as out:
        while chunk := await file.read(8 * 1024 * 1024):
            size += len(chunk)
            if size > MAX_UPLOAD:
                out.close()
                shutil.rmtree(d, ignore_errors=True)
                raise HTTPException(413, upload_too_big_text())
            out.write(chunk)
    try:
        await run_in_threadpool(render.check_media, src, "video")
    except Exception:
        shutil.rmtree(d, ignore_errors=True)
        raise HTTPException(400, NOT_VIDEO_TEXT)
    plan = plan_of(user)
    limit = STREAM_MAX_MINUTES if stream_mode else max_minutes(plan)
    charged = None
    if limit or plan in MONTH_MINUTES:
        try:
            duration = (await run_in_threadpool(render.probe, src))["duration"]
        except Exception:
            duration = 0  # не прочиталось — понятную ошибку покажет обработка
        if limit and duration > limit * 60 + 5:
            shutil.rmtree(d, ignore_errors=True)
            raise HTTPException(400, STREAM_TOO_LONG_TEXT if stream_mode else too_long_text(plan))
        try:
            charged = charge_minutes(user["uid"], plan, duration * STREAM_MINUTE_RATE if stream_mode else duration)
        except MonthLimit as e:
            shutil.rmtree(d, ignore_errors=True)
            raise HTTPException(429, str(e)) from e
    jobs[job_id] = {"id": job_id, "dir": d, "source": src, "name": file.filename, "status": "queued",
                    "stage": "queued", "progress": 0.0, "created": now, "language": language,
                    "owner": user["uid"], "ip": ip if user["anon"] else None, "trial": trial,
                    "tier": user.get("plan", "free"),  # не "plan": это поле — монтажный план (edit_plan)
                    "charged": charged}  # [месяц, секунды] — минуты месяца, списанные за это видео
    if stream_mode:
        jobs[job_id]["mode"] = "stream"
    try:
        save_snapshot(job_id)
    except BaseException:
        refund_minutes(jobs.pop(job_id))  # попытку дня вернёт release() в create_job
        raise
    gpu_queue.submit(process_job, job_id)
    return {"id": job_id}


# Что отдаём браузеру как исходник и свою музыку: тип — по расширению из списка, остальное — просто файлом.
# Загрузка с любым другим именем сохраняется как .mp4 (_create_job), содержимое проверяет render.check_media
VIDEO_TYPES = {".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm",
               ".mkv": "video/x-matroska", ".avi": "video/x-msvideo", ".ts": "video/mp2t", ".mts": "video/mp2t",
               ".flv": "video/x-flv", ".wmv": "video/x-ms-wmv", ".mpg": "video/mpeg", ".mpeg": "video/mpeg",
               ".3gp": "video/3gpp"}
AUDIO_TYPES = {".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".aac": "audio/aac",
               ".ogg": "audio/ogg", ".flac": "audio/flac"}
NOT_VIDEO_TEXT = "Не удалось прочитать видео: файл повреждён или этот формат не поддерживается. Попробуйте MP4 или MOV."
MUSIC_TYPES_TEXT = "Нужен аудиофайл: MP3, WAV, M4A, OGG или FLAC"


# ——— Видео по ссылке (YouTube, VK Видео, Rutube) ———
LINK_HOSTS = ("youtube.com", "youtu.be", "vk.com", "vkvideo.ru", "rutube.ru", "twitch.tv")
MAX_LINK_DURATION = 3 * 3600
download_pool = ThreadPoolExecutor(max_workers=2)  # скачивание не занимает видеокарту


class LinkRequest(BaseModel):
    url: str
    rights: bool = False  # пользователь подтвердил, что видео его или у него есть права
    language: str | None = None
    mode: str | None = None  # "stream" — стрим-режим (Studio)


class LinkError(Exception):
    """Понятная пользователю причина, почему видео по ссылке не скачать."""


def link_host(url: str) -> str | None:
    try:
        u = urlparse(url.strip())
    except ValueError:
        return None
    if u.scheme not in ("http", "https"):
        return None
    host = (u.hostname or "").lower()
    return next((h for h in LINK_HOSTS if host == h or host.endswith("." + h)), None)


def link_error_text(e: Exception) -> str:
    text = str(e).lower()
    if "private" in text:
        return "Видео закрыто. Откройте доступ по ссылке или загрузите файл."
    if "age" in text and ("confirm" in text or "restricted" in text):
        return "У видео возрастное ограничение — скачать по ссылке нельзя. Загрузите файл."
    if "country" in text or "geo" in text:
        return "Видео недоступно в этой стране. Загрузите файл."
    if "not a bot" in text or "sign in" in text or "login" in text:
        # YouTube не пускает облачные серверы («подтвердите, что вы не бот») — ни один клиент yt-dlp не проходит,
        # дело в адресе машины. Говорим, что делать: файл или ссылка с VK Видео / Rutube (их отдают)
        if "[youtube]" in text:
            return "YouTube не даёт скачивать видео на наш сервер. Скачайте видео себе и загрузите файлом — или вставьте ссылку с VK Видео или Rutube."
        return "Сайт не отдал видео без входа в аккаунт. Загрузите файл."
    if "unavailable" in text or "removed" in text or "404" in text:
        return "Видео недоступно или удалено."
    return "Не удалось скачать видео по ссылке. Попробуйте ещё раз или загрузите файл."


def fit_format(info: dict, duration: float, hmax: int, cap: int) -> str | None:
    """Формат yt-dlp для записи, которая в выбранном качестве не влезает в лимит cap: самое высокое качество,
    чей битрейт × длину укладывается в лимит (с запасом 10%). None — менять ничего не нужно или считать не по чему."""
    if not duration:
        return None
    picked = info.get("requested_formats") or [info]
    size = sum(f.get("filesize") or f.get("filesize_approx") or (f.get("tbr") or 0) * 125 * duration for f in picked)
    if size <= cap * 0.9:  # и так помещается (или размер неизвестен — тогда проверит загрузка)
        return None
    kbps = int(cap * 0.9 * 8 / duration / 1000)
    v = f"[height<={hmax}][tbr<=?{kbps}]"
    # сначала готовый файл со звуком (так отдаёт Twitch), потом видео + звук отдельно; не нашлось — самое лёгкое
    return f"b{v}/bv*{v}+ba/w"


def download_job(job_id: str, url: str):
    import yt_dlp  # тяжёлый импорт — только когда нужен

    job = jobs[job_id]
    d = job["dir"]

    def hook(st: dict):
        if st.get("status") == "downloading":
            total = st.get("total_bytes") or st.get("total_bytes_estimate")
            cap, cap_gb = (STREAM_LINK_MAX, STREAM_LINK_GB) if job.get("mode") == "stream" else (MAX_UPLOAD, MAX_UPLOAD_GB)
            # Точный размер известен не всегда: у записи кусками (Twitch) это оценка, и в начале она скачет вверх —
            # ей верим с запасом 20%, а наверняка останавливаем по тому, что уже скачано
            exact = st.get("total_bytes")
            if (exact or 0) > cap or (total or 0) > cap * 1.2 or st.get("downloaded_bytes", 0) > cap:
                raise LinkError(f"Видео больше {cap_gb:g} ГБ — загрузите файл поменьше.")
            if total:
                update(jobs, job_id, progress=round(min(st.get("downloaded_bytes", 0) / total, 1.0) * 0.95, 3))

    is_stream = job.get("mode") == "stream"
    # Стрим — до 720p: на вертикальный ролик хватает, а запись на 4 часа скачивается и обрабатывается в разы быстрее
    hmax = 720 if is_stream else 1080
    opts = {
        # До 1080p: для вертикального рилса больше не нужно, а качается в разы быстрее
        "format": f"bv*[height<={hmax}][ext=mp4]+ba[ext=m4a]/bv*[height<={hmax}]+ba/b[height<={hmax}]/b",
        "merge_output_format": "mp4",
        "outtmpl": os.path.join(d, "source.%(ext)s"),
        "ffmpeg_location": os.path.dirname(render.tool("ffmpeg")),
        "noplaylist": True,
        "allowed_extractors": [r"(?i)youtube.*", r"(?i)vk.*", r"(?i)rutube.*", r"(?i)twitch.*"],
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "progress_hooks": [hook],
    }
    try:
        update(jobs, job_id, status="processing", stage="download", progress=0.0)
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=False)
            if info.get("_type") == "playlist":
                raise LinkError("Это плейлист — вставьте ссылку на одно видео.")
            if info.get("is_live") or info.get("live_status") in ("is_live", "is_upcoming"):
                raise LinkError("Трансляция ещё идёт. Дождитесь записи и вставьте ссылку снова.")
            duration = info.get("duration") or 0
            if is_stream and duration > STREAM_MAX_MINUTES * 60 + 5:
                refund_job(job)
                raise LinkError(STREAM_TOO_LONG_TEXT)
            if not is_stream and duration > MAX_LINK_DURATION:
                raise LinkError("Видео длиннее 3 часов. Загрузите нужный кусок файлом.")
            limit = STREAM_MAX_MINUTES if is_stream else max_minutes(job.get("tier"))
            if limit and duration > limit * 60 + 5:
                refund_job(job)
                raise LinkError(STREAM_TOO_LONG_TEXT if is_stream else too_long_text(job.get("tier")))
            # Минуты месяца — до скачивания, по длине из данных сайта (нет её — спишет обработка по файлу)
            if duration:
                try:
                    charge_job(job, duration)
                except MonthLimit as e:
                    refund_job(job)
                    raise LinkError(str(e)) from e
            update(jobs, job_id, name=(info.get("title") or url)[:200])
            save_snapshot(job_id)
            # Длинная запись (стрим на несколько часов) в 720p не влезает в лимит размера. Тогда берём качество
            # пониже — самое высокое, что помещается: считаем по битрейту и длине и выбираем формат заново
            fit = fit_format(info, duration, hmax, STREAM_LINK_MAX if is_stream else MAX_UPLOAD)
            if fit:
                ydl.params["format"] = fit
                ydl.format_selector = ydl.build_format_selector(fit)  # yt-dlp разбирает формат один раз, при создании
                info = ydl.extract_info(url, download=False)
            ydl.process_info(info)
        src = next((os.path.join(d, f) for f in os.listdir(d) if f.startswith("source.")), None)
        if not src or not os.path.getsize(src):
            raise LinkError("Не удалось скачать видео по ссылке. Попробуйте ещё раз или загрузите файл.")
        if not render.media_ok(src):  # что бы ни скачалось — в обработку только настоящее видео
            raise LinkError(NOT_VIDEO_TEXT)
        update(jobs, job_id, source=src, stage="queued", progress=0.0)
        save_snapshot(job_id)
        gpu_queue.submit(process_job, job_id)
    except LinkError as e:
        refund_minutes(job)  # не скачали — минуты месяца возвращаем
        update(jobs, job_id, status="error", error=str(e))
        save_snapshot(job_id)
    except Exception as e:
        traceback.print_exc()
        refund_minutes(job)
        update(jobs, job_id, status="error", error=link_error_text(e))
        save_snapshot(job_id)


@app.post("/jobs/from-url")
def create_job_from_url(req: LinkRequest, request: Request, user: dict = Depends(current_user)):
    if not req.rights:
        raise HTTPException(400, "Подтвердите, что это ваше видео или у вас есть права на него.")
    url = req.url.strip()
    if len(url) > 500 or not link_host(url):
        raise HTTPException(400, "Нужна ссылка на видео с YouTube, VK Видео, Rutube или Twitch.")
    stream_mode = req.mode == "stream"
    if stream_mode and plan_of(user) not in STREAM_PLANS:
        raise HTTPException(403, STREAM_PLAN_TEXT)
    ip = client_ip(request)
    now = reserve(user, ip)
    trial = first_video(user["uid"])
    job_id = uuid.uuid4().hex[:12]
    d = os.path.join(DATA, job_id)
    os.makedirs(d)
    jobs[job_id] = {"id": job_id, "dir": d, "source": "", "name": url, "status": "queued", "stage": "download",
                    "progress": 0.0, "created": now, "language": req.language, "owner": user["uid"],
                    "url": url, "rights_confirmed": now, "ip": ip if user["anon"] else None, "trial": trial,
                    "tier": user.get("plan", "free")}
    if stream_mode:
        jobs[job_id]["mode"] = "stream"
    save_snapshot(job_id)
    download_pool.submit(download_job, job_id, url)
    return {"id": job_id}


@app.post("/jobs/{job_id}/retry")
def retry_job(job_id: str, user: dict = Depends(current_user)):
    """«Повторить» стрим, который не дошёл до конца (облачное распознавание было перегружено): исходник и уже
    распознанные куски лежат в папке проекта — обработка продолжит с того же места. Новой попыткой дня не считается."""
    job = owned_job(job_id, user)
    if job.get("mode") != "stream" or job["status"] != "error":
        raise HTTPException(409, "Этот проект нельзя повторить — загрузите видео заново.")
    if not job.get("source") or not os.path.exists(job["source"]):
        raise HTTPException(410, "Исходник стрима уже удалён — загрузите его заново.")
    update(jobs, job_id, status="queued", stage="queued", progress=0.0, error=None, attempts=0)
    save_snapshot(job_id)
    gpu_queue.submit(process_job, job_id)
    return {"id": job_id}


PUBLIC_JOB = ("id", "name", "status", "stage", "progress", "error", "duration", "width", "height",
              "language", "device", "phrases", "highlights", "faceX", "faceY", "plan", "peaks", "track", "speech", "speakers",
              "voiceDb", "sound", "together", "mode", "facecam")


@app.get("/jobs")
def list_jobs(user: dict = Depends(current_user)):
    """Недавние готовые проекты пользователя — чтобы открыть без повторной загрузки."""
    with lock:
        ready = [j for j in jobs.values() if j.get("owner") == user["uid"] and j.get("status") == "ready"
                 and os.path.exists(j.get("source", ""))]
        ready.sort(key=lambda j: j.get("created", 0), reverse=True)
        return [
            {"id": j["id"], "name": j.get("name"), "duration": j.get("duration"), "created": j.get("created"),
             "clips": len(j.get("highlights") or []), "mode": j.get("mode")}
            for j in ready[:12]
        ]


@app.delete("/jobs/{job_id}")
def delete_job(job_id: str, user: dict = Depends(current_user)):
    """Удаляет проект вместе с исходником и готовыми клипами."""
    job = owned_job(job_id, user)
    if job.get("status") not in ("ready", "error"):
        raise HTTPException(409, "Проект ещё обрабатывается")
    d = job.get("dir", "")
    if not os.path.abspath(d).startswith(os.path.abspath(DATA)):
        raise HTTPException(400, "Неверный путь проекта")
    with lock:
        jobs.pop(job_id, None)
        for rid in [r for r, v in renders.items() if v["job"] == job_id]:
            renders.pop(rid, None)
    shutil.rmtree(d, ignore_errors=True)
    return {"ok": True}


@app.get("/jobs/{job_id}/source")
def job_source(job_id: str, user: dict = Depends(current_user)):
    job = owned_job(job_id, user)
    if not os.path.exists(job.get("source", "")):
        raise HTTPException(404, "Исходник не найден")
    ext = os.path.splitext(job["source"])[1].lower()
    return FileResponse(job["source"], media_type=VIDEO_TYPES.get(ext, "application/octet-stream"))


@app.get("/jobs/{job_id}")
def get_job(job_id: str, request: Request, user: dict = Depends(current_user)):
    job = owned_job(job_id, user)
    with lock:
        changed = annotate(job)
        changed = retrack(job) or changed  # путь камеры прежней версии — пересчитываем до того, как его увидит превью
        out = {k: job.get(k) for k in PUBLIC_JOB}
    if changed:  # иначе пересчёт (и заголовки клипов) повторялся бы после каждого перезапуска
        threading.Thread(target=save_snapshot, args=(job_id,), daemon=True).start()
    out["error"] = i18n.tr(out["error"], i18n.lang_of(request.headers))
    out["sfxKit"] = sfx_kit.public()
    # Free: из видео можно скачать FREE_EXPORT_CLIPS клипов (какие — решает пользователь); первое видео — все
    out["exportLimit"] = FREE_EXPORT_CLIPS if user.get("plan", "free") == "free" and not job.get("trial") else None
    # Ключи клипов, скачанных до исправления, посчитаны по обрезанному концу — показываем их так, как считает сайт
    dur = float(job.get("duration") or 0)
    renamed = {clip_key(h["start"], min(h["end"], dur)): clip_key(h["start"], h["end"])
               for h in job.get("highlights") or [] if dur and h["end"] > dur}
    out["exported"] = [renamed.get(k, k) for k in job.get("exported") or []]
    out["trial"] = bool(job.get("trial"))  # звуки и правила — превью выбирает эффекты так же, как рендер
    # Участников старых проектов считали прежней логикой (путала людей с картинками) — «пополам» им не предлагаем
    if job.get("people_v") != face_track.PEOPLE_VERSION:
        out["speakers"] = None
    return out


# Границы входных данных рендера: без них size=5000 или 100 тысяч слов съели бы память и процессор
class Word(BaseModel):
    text: str = Field(max_length=100)
    start: float
    end: float
    filler: bool = False
    # Слово из субтитра, который человек добавил сам (распознавание его пропустило): это речь — паузу под ним
    # не вырезаем, паразитом не считаем
    manual: bool = False


class Phrase(BaseModel):
    words: list[Word] = Field(max_length=80)
    emoji: str | None = Field("auto", max_length=16)  # эмодзи из превью; None — без эмодзи, auto — по словам


class Overlay(BaseModel):
    """Элемент поверх видео: надпись, эмодзи или стрелка (overlays_render). x, y — центр в долях кадра,
    scale — размер (1 — обычный), rotate — градусы по часовой стрелке. start/end — секунды исходника, как у субтитров:
    элемент на экране, пока это время в клипе. color — #RRGGBB или None (акцент клипа)."""
    id: str = Field(max_length=64)
    kind: Literal["text", "emoji", "arrow"]
    text: str = Field("", max_length=60)  # у эмодзи — сам эмодзи, у стрелки не нужен
    x: float = Field(0.5, ge=0, le=1)
    y: float = Field(0.5, ge=0, le=1)
    scale: float = Field(1.0, ge=0.3, le=3)
    rotate: float = Field(0.0, ge=-45, le=45)
    start: float = Field(ge=0, le=86400)
    end: float = Field(ge=0, le=86400)
    style: Literal["plate", "sticker", "outline", "marker"] = "plate"  # вид надписи; у эмодзи и стрелки не важен
    color: str | None = None


class StockClip(BaseModel):
    """Стоковая вставка «Кино», которую выбрал сайт (и показал в превью): номер ролика на стоке и ссылка на файл."""
    id: int = Field(ge=1)
    url: str = Field(max_length=600)


class RenderRequest(BaseModel):
    start: float = Field(ge=0, le=86400)  # не длиннее суток: дальше ключ клипа не посчитать
    end: float = Field(ge=0, le=86400)
    phrases: list[Phrase] = Field(max_length=4000)
    style: str = Field("beat", max_length=32)
    size: float = Field(24, ge=10, le=60)
    captionY: float = Field(68, ge=0, le=100)
    accent: str | None = None
    textColor: str | None = None
    cropX: float = Field(50, ge=0, le=100)
    faceX: float | None = Field(None, ge=0, le=1)
    faceY: float | None = Field(None, ge=0, le=1)
    frameScale: float = Field(1.0, ge=0, le=1)  # 1 — заполнить 9:16, 0 — весь кадр целиком на размытом фоне
    hook: str | None = Field(None, max_length=200)
    removePauses: bool = False
    zoom: bool = False
    progressBar: bool = False
    emoji: bool = False
    removeFillers: bool = False
    # Куски, которые человек вырезал из клипа сам: [начало, конец] в секундах исходника. create_render проверяет их
    # и приводит к виду, в котором их применит рендер (render.clip_cuts)
    cuts: list[tuple[float, float]] = Field([], max_length=50)
    voiceVolume: float = Field(100, ge=0, le=100)  # громкость звука исходника 0–100; 0 — без голоса, музыка и эффекты остаются
    # Очистка голоса: срез гула, шумодав, мягкое сжатие и выравнивание громкости — только звук исходника (render.voice_cleanup)
    cleanAudio: bool = False
    speed: float = Field(1.0, ge=1.0, le=1.5)  # ускорение готового клипа с той же высотой голоса; концовка не ускоряется
    # Тизер в начале: [начало, конец] в секундах исходника (1–4 с, внутри клипа) играет первым, затем вспышка и клип
    # с начала. create_render проверяет его и обрезает по клипу
    coldOpen: tuple[float, float] | None = None
    overlays: list[Overlay] = Field([], max_length=20)  # надписи, эмодзи и стрелки поверх видео
    sfx: str | None = None  # звуковые эффекты: off | clean (аккуратно) | punchy (динамично)
    sfxMeme: bool = False  # мемные звуки: касса, «неверно», блеск… — на эмодзи или в паузе
    sfxVolume: float = Field(70, ge=0, le=100)  # громкость эффектов 0–100
    sfxWhoosh: bool | None = None  # старые клиенты: три флажка вместо стиля
    sfxDing: bool | None = None
    sfxSmart: bool | None = None
    music: str | None = Field(None, max_length=40)  # lofi | ambient | drive | custom:<id>
    musicVolume: float = Field(35, ge=0, le=100)
    watermark: bool = True  # решает сервер по плану: во Free всегда включён
    badge: bool = False  # водяной знак по желанию на платном тарифе (кнопка «Добавить водяной знак»)
    layout: str = "single"  # single | split — «экран пополам»: двое участников сверху и снизу (в 16:9 — рядом)
    aspect: str = "9:16"  # формат готового видео: 9:16 (Reels/Shorts), 16:9 (YouTube), 1:1 (лента)
    # Стиль монтажа: «Кино» — тёмный цвет с виньеткой и зерном, хук въезжает, крупные суммы золотом, чёрно-белая
    # цитата курсивом, затемнение в начале и в конце (render.py). Титры, музыку и хук сайт ставит вместе с ним
    look: Literal["cinema"] | None = None
    # «Кино»: настоящие видео для вставок вместо рисованных — тема → ролик со стока (выбирает сайт, /api/stock)
    brollStock: dict[str, StockClip] = Field({}, max_length=8)
    name: str | None = Field(None, max_length=2000)  # название клипа на сайте — имя файла в архиве «Скачать все»


HEX = re.compile(r"^#[0-9A-Fa-f]{6}$")
COLD_LEN = (1.0, 4.0)  # длина тизера в начале клипа, с


def cold_open_of(job: dict, req: RenderRequest, asked_end: float) -> tuple[float, float]:
    """Тизер в начале: 1–4 с внутри клипа, и после пауз, паразитов и вырезов от него что-то осталось — те же куски,
    что возьмёт рендер (render.cold_open_parts). Возвращает его, обрезанным по клипу; не подходит — 400."""
    c0, c1 = req.coldOpen  # type: ignore[misc]
    if not (math.isfinite(c0) and math.isfinite(c1)) or c1 <= c0:
        raise HTTPException(400, "Неверный тизер в начале клипа")
    if not COLD_LEN[0] - 0.001 <= c1 - c0 <= COLD_LEN[1] + 0.001:
        raise HTTPException(400, "Тизер в начале — от 1 до 4 секунд")
    # Границы — как их прислал сайт (конец — до обрезки по длине видео), с допуском на округление
    if c0 < req.start - 0.05 or c1 > asked_end + 0.05:
        raise HTTPException(400, "Тизер в начале должен быть внутри клипа")
    c0, c1 = max(c0, req.start), min(c1, req.end)
    try:
        with open(os.path.join(job["dir"], "words.json"), encoding="utf-8") as f:
            words = json.load(f)
    except (OSError, ValueError):
        words = []
    manual = [w.model_dump() for ph in req.phrases for w in ph.words if w.manual]
    intervals = render.keep_intervals(words, req.start, req.end, req.removePauses, req.removeFillers,
                                      manual=manual, cuts=req.cuts, sound=job.get("sound"))
    if not render.cold_open_parts((c0, c1), intervals):
        raise HTTPException(400, "Тизер в начале попал в вырезанный кусок — выберите момент, который остаётся в клипе")
    return round(c0, 3), round(c1, 3)


def run_render(rid: str):
    r = renders[rid]
    job = jobs[r["job"]]
    try:
        update(renders, rid, status="rendering")
        words = json.load(open(os.path.join(job["dir"], "words.json"), encoding="utf-8"))
        with lock:
            annotate(job)
            moved = retrack(job, words)  # путь камеры прежней версии — тот же пересчёт, что и для превью
        if moved:
            save_snapshot(r["job"])
        if r["request"].get("faceX") is not None and "track" not in job:
            update(renders, rid, status="rendering", progress=0.0)
            track_for(job, words=words)  # проекты, обработанные до слежения за лицом
            save_snapshot(r["job"])
        result = render.render_clip(
            job["source"], job["meta"], words, r["request"], r["workdir"], r["file"],
            on_progress=lambda p: update(renders, rid, progress=round(p, 3)),
            plan=job.get("plan"), music_path=music_path(r["request"].get("music")), track=job.get("track"),
            speakers=job.get("speakers") if job.get("people_v") == face_track.PEOPLE_VERSION else None,
            together=job.get("together"), facecam=job.get("facecam"),
            voice_db=job.get("voiceDb"), sound=job.get("sound"),
        )
        update(renders, rid, status="done", progress=1.0, duration=result["duration"])
        save_render(rid)
    except Exception as e:
        traceback.print_exc()
        update(renders, rid, status="error", error="Не удалось собрать клип. Попробуйте ещё раз — если не выйдет, напишите в поддержку.")
        if r.get("clipKey"):  # клип не собрался — попытку во Free возвращаем
            with lock:
                if r["clipKey"] in job.get("exported", []):
                    job["exported"].remove(r["clipKey"])
            save_snapshot(r["job"])


def save_render(rid: str):
    with lock:
        r = {k: v for k, v in renders[rid].items() if k != "request"}
    path = os.path.join(jobs[r["job"]]["dir"], f"render_{rid}.json")
    with open(path + ".tmp", "w", encoding="utf-8") as f:
        json.dump(r, f, ensure_ascii=False)
    os.replace(path + ".tmp", path)


MUSIC_PER_USER = 10


def _music_owner(mid: str) -> str | None:
    try:
        with open(os.path.join(MUSIC_DIR, mid + ".owner"), encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        return None


def music_path(music: str | None, uid: str | None = None) -> str | None:
    """Путь к музыке. Свои треки — только их владельцу (uid)."""
    if not music:
        return None
    if music in audio_fx.TRACKS:
        return audio_fx.asset("music_" + music)
    if music.startswith("custom:"):
        mid = music.split(":", 1)[1]
        if re.fullmatch(r"[0-9a-f]{12}", mid) and (uid is None or _music_owner(mid) == uid):
            found = [f for f in os.listdir(MUSIC_DIR) if f.startswith(mid + ".") and not f.endswith(".owner")]
            if found:
                return os.path.join(MUSIC_DIR, found[0])
    raise ValueError("Музыка не найдена")


@app.get("/assets/{name}.wav")
def get_asset(name: str):
    if name not in sfx_kit.names() and name.removeprefix("music_") not in audio_fx.TRACKS:
        raise HTTPException(404)
    # Имя звука + ?v=<хеш> от сайта — можно кэшировать надолго
    return FileResponse(audio_fx.asset(name), media_type="audio/wav", headers={"Cache-Control": "public, max-age=604800"})


@app.post("/music")
async def upload_music(file: UploadFile, user: dict = Depends(current_user)):
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in AUDIO_TYPES:
        raise HTTPException(400, MUSIC_TYPES_TEXT)
    mine = [f for f in os.listdir(MUSIC_DIR) if f.endswith(".owner") and _music_owner(f[:-6]) == user["uid"]]
    if len(mine) >= MUSIC_PER_USER:
        raise HTTPException(429, f"Можно загрузить до {MUSIC_PER_USER} своих треков")
    mid = uuid.uuid4().hex[:12]
    path = os.path.join(MUSIC_DIR, mid + ext)
    size = 0
    with open(path, "wb") as out:
        while chunk := await file.read(4 * 1024 * 1024):
            size += len(chunk)
            if size > MUSIC_MAX:
                out.close()
                os.remove(path)
                raise HTTPException(413, "Файл больше 100 МБ")
            out.write(chunk)
    if not await run_in_threadpool(render.media_ok, path, "audio"):
        os.remove(path)
        raise HTTPException(400, MUSIC_TYPES_TEXT)
    with open(os.path.join(MUSIC_DIR, mid + ".owner"), "w", encoding="utf-8") as f:
        f.write(user["uid"])
    return {"id": mid, "name": file.filename}


@app.get("/music/{mid}")
def get_music(mid: str, user: dict = Depends(current_user)):
    try:
        path = music_path("custom:" + mid, user["uid"])
        return FileResponse(path, media_type=AUDIO_TYPES.get(os.path.splitext(path)[1].lower(), "application/octet-stream"))
    except ValueError:
        raise HTTPException(404)


class TranslateRequest(BaseModel):
    target: str


@app.post("/jobs/{job_id}/translate")
def translate_subtitles(job_id: str, req: TranslateRequest, user: dict = Depends(current_user)):
    """Субтитры на другом языке (RU ↔ EN). Результат кэшируется в проекте."""
    import translate

    job = owned_job(job_id, user)
    if job["status"] != "ready":
        raise HTTPException(409, "Видео ещё не обработано")
    src = job.get("language") or "ru"
    if req.target not in translate.LANGS or req.target == src:
        raise HTTPException(400, "Этот перевод недоступен")
    cache = job.setdefault("translations", {})
    if req.target not in cache:
        words = json.load(open(os.path.join(job["dir"], "words.json"), encoding="utf-8"))
        if not words:
            raise HTTPException(400, "В видео нет речи — переводить нечего")
        try:
            cache[req.target] = translate.translate_job(words, job.get("highlights") or [], src, req.target)
        except translate.Busy as e:
            raise HTTPException(503, "Переводчик сейчас перегружен — попробуйте через минуту") from e
        except Exception as e:
            traceback.print_exc()
            raise HTTPException(502, "Не удалось перевести — проверьте интернет и попробуйте ещё раз") from e
        save_snapshot(job_id)
    return cache[req.target]


class HookRequest(BaseModel):
    start: float = Field(ge=0)
    end: float = Field(gt=0)


_hook_asks: dict[str, list[float]] = {}  # uid → когда просили варианты хука (лимит в час)
HOOKS_PER_HOUR = 40


@app.post("/jobs/{job_id}/hooks")
def hook_ideas(job_id: str, req: HookRequest, user: dict = Depends(current_user)):
    """Три варианта хука для клипа [start, end] (вопрос, факт, провокация) — нейросеть читает текст клипа."""
    import highlights_llm

    job = owned_job(job_id, user)
    if job["status"] != "ready":
        raise HTTPException(409, "Видео ещё не обработано")
    now = time.time()
    asks = [t for t in _hook_asks.get(user["uid"], []) if now - t < 3600]
    if len(asks) >= HOOKS_PER_HOUR:
        raise HTTPException(429, "Слишком много вариантов за час — попробуйте позже")
    _hook_asks[user["uid"]] = [*asks, now]
    words = json.load(open(os.path.join(job["dir"], "words.json"), encoding="utf-8"))
    text = " ".join(str(w.get("text", "")).strip() for w in words if req.start - 0.05 <= float(w.get("start", 0)) < req.end)
    if len(text.strip()) < 20:
        raise HTTPException(400, "В этом клипе мало речи — хуку не из чего взяться")
    hooks = highlights_llm.hook_variants(text)
    if not hooks:
        raise HTTPException(503, "Варианты хука сейчас недоступны — попробуйте через минуту")
    return {"hooks": hooks}


def clip_key(start: float, end: float) -> str:
    """Какой клип скачан: начало и конец в десятых секунды (так же считает сайт — Editor.tsx)."""
    return f"{int(start * 10 + 0.5)}-{int(end * 10 + 0.5)}"


@app.post("/jobs/{job_id}/render")
def create_render(job_id: str, req: RenderRequest, user: dict = Depends(current_user)):
    job = owned_job(job_id, user)
    if user["anon"]:
        raise HTTPException(403, "Зарегистрируйтесь — это бесплатно — чтобы скачать клип.")
    if job["status"] != "ready":
        raise HTTPException(409, "Видео ещё не обработано")
    with lock:
        active = any(r.get("owner") == user["uid"] and r.get("status") in ("queued", "rendering") for r in renders.values())
    if active and RENDERS_PER_DAY:
        raise HTTPException(429, "Дождитесь, пока закончится предыдущий экспорт.")
    # Ключ клипа — по границам, которые прислал сайт (до обрезки по длине видео): так же его считает Editor.tsx,
    # а конец последнего клипа подборки бывает чуть дальше конца видео
    asked, asked_end = clip_key(req.start, req.end), req.end
    req.end = min(req.end, float(job.get("duration") or req.end))
    legacy = clip_key(req.start, req.end)  # так ключ считали раньше — по обрезанному концу
    if RENDERS_PER_DAY and user.get("plan", "free") == "free":
        done = [t for t in usage.get("r:" + user["uid"], []) if time.time() - t < 86400]
        if len(done) >= RENDERS_PER_DAY:
            raise HTTPException(429, f"Во Free — {RENDERS_PER_DAY} экспортов в сутки. Завтра лимит обновится.")
    if req.end - req.start < 1 or req.start < 0:
        raise HTTPException(400, "Неверный отрезок")
    # Вырезы: каждый — настоящий отрезок; дальше — внутри клипа, по порядку, без наложений, как их применит рендер.
    # Конец клипа уже обрезан по длине видео — вырезы за ним просто отпадут
    if any(not (math.isfinite(a) and math.isfinite(b)) or b <= a for a, b in req.cuts):
        raise HTTPException(400, "Неверный вырез в клипе")
    req.cuts = render.clip_cuts(req.cuts, req.start, req.end)
    if req.end - req.start - sum(b - a for a, b in req.cuts) < 1:
        raise HTTPException(400, "Вырезано почти всё — в клипе должна остаться хотя бы секунда")
    if req.coldOpen is not None:
        req.coldOpen = cold_open_of(job, req, asked_end)
    # Элемент вне клипа (клип потом обрезали) — не ошибка, его просто не будет видно; пустое время — ошибка сайта
    if any(ov.end <= ov.start for ov in req.overlays):
        raise HTTPException(400, "Неверное время у надписи или стикера")
    # Сначала проверяем запрос, потом списываем клип Free: из-за неверного цвета или пропавшей музыки
    # бесплатный клип не должен сгорать
    for c in (req.accent, req.textColor, *(ov.color for ov in req.overlays)):
        if c is not None and not HEX.match(c):
            raise HTTPException(400, "Цвет в формате #RRGGBB")
    if req.aspect not in captions_render.FORMATS:
        raise HTTPException(400, "Формат видео: 9:16, 16:9 или 1:1")
    # Водяной знак — только во Free; платные планы и creator — без него
    req.watermark = user.get("plan", "free") == "free"
    try:
        music_path(req.music, user["uid"])
    except ValueError as e:
        raise HTTPException(400, str(e))
    key = None
    if user.get("plan", "free") == "free" and not job.get("trial"):
        key = asked
        with lock:
            done = job.setdefault("exported", [])
            if key in done or legacy in done:
                key = None  # этот клип уже скачивали — перерендер в другом стиле не считаем
            elif len(done) >= FREE_EXPORT_CLIPS:
                raise HTTPException(403, f"Во Free из одного видео можно скачать {FREE_EXPORT_CLIPS} клипа. Все клипы — в Pro.")
            else:
                done.append(key)
        if key:
            save_snapshot(job_id)
    rid = uuid.uuid4().hex[:12]
    workdir = os.path.join(job["dir"], "render_" + rid)
    # Название клипа — имя файла в архиве «Скачать все»: как в списке клипов на сайте (name), иначе хук,
    # иначе заголовок клипа из подборки
    title = (req.name or "").strip() or (req.hook or "").strip() or next(
        (h.get("title") or "" for h in job.get("highlights") or [] if clip_key(h["start"], h["end"]) == asked), "")
    renders[rid] = {"id": rid, "job": job_id, "status": "queued", "progress": 0.0, "workdir": workdir,
                    "file": os.path.join(job["dir"], f"clip_{rid}.mp4"), "request": req.model_dump(),
                    "owner": user["uid"], "clipKey": key, "title": title[:120]}
    if RENDERS_PER_DAY:
        record_usage("r:" + user["uid"])
    render_queue.submit(run_render, rid)
    return {"id": rid}


class CoverRequest(BaseModel):
    t: float
    title: str = ""
    accent: str | None = None
    cropX: float = 50
    faceX: float | None = None
    faceY: float | None = None
    frameScale: float = 1.0
    layout: str = "single"
    aspect: str = "9:16"
    badge: bool = False  # водяной знак по желанию на платном тарифе — как у клипа


@app.post("/jobs/{job_id}/cover")
def create_cover(job_id: str, req: CoverRequest, user: dict = Depends(current_user)):
    """Обложка для рилса: кадр в выбранный момент + крупный заголовок. JPG 1080×1920."""
    job = owned_job(job_id, user)
    if user["anon"]:
        raise HTTPException(403, "Зарегистрируйтесь — это бесплатно — чтобы скачать клип.")
    if job["status"] != "ready":
        raise HTTPException(409, "Видео ещё не обработано")
    if req.accent is not None and not HEX.match(req.accent):
        raise HTTPException(400, "Цвет в формате #RRGGBB")
    if req.aspect not in captions_render.FORMATS:
        raise HTTPException(400, "Формат видео: 9:16, 16:9 или 1:1")
    body = req.model_dump()
    body["t"] = min(max(req.t, 0.0), max(float(job.get("duration") or 0) - 0.05, 0.0))
    body["title"] = req.title[:120]
    # Водяной знак: во Free — всегда, на платном — если включён badge (render_cover рисует при любом из двух)
    body["watermark"] = user.get("plan", "free") == "free"
    now = time.time()
    with limits_lock:
        recent = [t for t in cover_calls.get(user["uid"], []) if now - t < 600]
        if len(recent) >= 20:
            raise HTTPException(429, "Слишком много обложек подряд — подождите пару минут")
        cover_calls[user["uid"]] = recent + [now]
    out = os.path.join(job["dir"], f"cover_{uuid.uuid4().hex[:8]}.jpg")
    with lock:
        retrack(job)  # кадр обложки — по тому же пути камеры, что превью и рилс
    render.render_cover(job["source"], job["meta"], body, out, track=job.get("track"),
                        speakers=job.get("speakers") if job.get("people_v") == face_track.PEOPLE_VERSION else None,
                        facecam=job.get("facecam"))
    return FileResponse(out, media_type="image/jpeg", filename="clipzy-cover.jpg",
                        background=BackgroundTask(lambda: os.path.exists(out) and os.remove(out)))


cover_calls: dict[str, list[float]] = {}


@app.get("/renders/{rid}")
def get_render(rid: str, request: Request, user: dict = Depends(current_user)):
    r = renders.get(rid)
    if not r or r.get("owner") != user["uid"]:
        raise HTTPException(404, "Рендер не найден")
    with lock:
        out = {k: r.get(k) for k in ("id", "status", "progress", "error", "duration")}
    out["error"] = i18n.tr(out["error"], i18n.lang_of(request.headers))
    return out


@app.get("/renders/{rid}/file")
def render_file(rid: str, user: dict = Depends(current_user)):
    r = renders.get(rid)
    if not r or r.get("owner") != user["uid"] or r["status"] != "done":
        raise HTTPException(404, "Файл ещё не готов")
    return FileResponse(r["file"], media_type="video/mp4", filename=f"clipzy_{rid}.mp4")


BUNDLE_PLANS = ("studio", "creator")  # «Скачать все клипы» одним архивом — возможность Studio
BUNDLE_MAX = 30  # мест для клипов в архиве: в Studio из видео до 24
BUNDLE_TTL = 3600  # архив живёт час: повторное скачивание и докачка берут готовый, потом удаляем
BUNDLE_SPARE = 512 * 1024 * 1024  # свободного места после архива должно остаться столько
BUNDLE_FRESH = 60  # архив моложе минуты не трогаем: его, возможно, только что собрали для другого запроса
bundle_locks: dict[str, threading.Lock] = {}


def _file_name(text: str | None, limit: int = 60) -> str:
    """Название → имя файла: без символов, запрещённых в именах файлов Windows и macOS."""
    name = re.sub(r'[\x00-\x1f<>:"/\\|?*]+', " ", text or "")
    name = re.sub(r"\s+", " ", name).strip(" .")
    return name[:limit].rstrip(" .")


def sweep_bundles(folder: str):
    """Архивы старше BUNDLE_TTL удаляем. Файл, который ещё отдаётся, Linux удалит, когда отдача закончится."""
    now = time.time()
    for f in os.listdir(folder):
        if not f.startswith("bundle_"):
            continue
        p = os.path.join(folder, f)
        try:
            if now - os.path.getmtime(p) > BUNDLE_TTL:
                os.remove(p)
        except OSError:
            pass  # файл уже удалил параллельный запрос


@app.get("/jobs/{job_id}/bundle")
def render_bundle(job_id: str, ids: str = "", user: dict = Depends(current_user)):
    """Готовые клипы проекта одним ZIP. ids — рендеры через запятую по местам клипов в списке (пустое место —
    клип не собран): номер места и есть номер файла, как на сайте. Видео уже сжато — кладём без сжатия
    (ZIP_STORED): архив собирается за секунды и почти не тратит процессор. Один набор клипов — один архив:
    повторный клик, проверка сайта перед скачиванием и докачка (Range) берут уже собранный файл."""
    job = owned_job(job_id, user)
    if user.get("anon") or user.get("plan") not in BUNDLE_PLANS:
        raise HTTPException(403, "Скачать все клипы одним архивом можно в Studio.")
    slots = ids.split(",")
    picked: list[tuple[int, str]] = []
    for n, x in enumerate(slots, 1):
        if not x:
            continue
        if not re.fullmatch(r"[0-9a-f]{12}", x):
            raise HTTPException(400, "Неверный список клипов")
        if all(x != y for _, y in picked):  # тот же рендер дважды — оставляем первое место
            picked.append((n, x))
    if not picked or len(slots) > BUNDLE_MAX:
        raise HTTPException(400, "Неверный список клипов")
    with lock:
        found = [(n, dict(renders.get(x) or {})) for n, x in picked]
    for _, r in found:
        if r.get("owner") != user["uid"] or r.get("job") != job_id or r.get("status") != "done"                 or not os.path.exists(r.get("file", "")):
            raise HTTPException(404, "Часть клипов не найдена — соберите их ещё раз")
    sweep_bundles(job["dir"])
    sig = hashlib.sha1(",".join(f"{n}:{x}" for n, x in picked).encode()).hexdigest()[:16]
    out = os.path.join(job["dir"], f"bundle_{sig}.zip")
    with lock:
        build_lock = bundle_locks.setdefault(out, threading.Lock())
    with build_lock:  # два запроса одного архива не собирают его дважды
        if not os.path.exists(out):
            try:
                need = sum(os.path.getsize(r["file"]) for _, r in found)
                if shutil.disk_usage(job["dir"]).free < need + BUNDLE_SPARE:
                    raise HTTPException(503, "На сервере не хватает места для архива — попробуйте позже")
                tmp = out + ".tmp"
                with zipfile.ZipFile(tmp, "w", zipfile.ZIP_STORED, allowZip64=True) as zf:
                    for n, r in found:
                        name = _file_name(r.get("title"))
                        zf.write(r["file"], f"{n:02d} {name}.mp4" if name else f"{n:02d}.mp4")
                os.replace(tmp, out)
                # Прежние архивы проекта больше не нужны: иначе за сеанс машины (сон их тоже чистит) разные наборы
                # клипов копились бы на общем диске. Файл, который ещё скачивают, Linux удалит после отдачи
                for f in os.listdir(job["dir"]):
                    p = os.path.join(job["dir"], f)
                    if f.startswith("bundle_") and f.endswith(".zip") and p != out:
                        try:
                            if time.time() - os.path.getmtime(p) > BUNDLE_FRESH:
                                os.remove(p)
                        except OSError:
                            pass
            except OSError as e:
                for p in (out + ".tmp", out):
                    if os.path.exists(p):
                        os.remove(p)
                raise HTTPException(500, "Не удалось собрать архив — попробуйте ещё раз") from e
    base = _file_name(os.path.splitext(job.get("name") or "")[0], 80) or "clipzy"
    return FileResponse(out, media_type="application/zip", filename=f"{base} - clipzy.zip")
