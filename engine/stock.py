"""Стоковые вставки «Кино» с Pexels или Pixabay (бесплатные лицензии, можно в коммерческих видео, подпись не обязательна).

Ролик выбирает сайт (/api/stock: поиск по теме вставки, ключ PEXELS_API_KEY или PIXABAY_API_KEY — только на сервере
сайта), и тот же ролик показывает превью редактора. Движок получает в запросе рендера его номер и ссылку и только
скачивает файл: лишь с доменов этих стоков, не больше MAX_BYTES, в кэш по стоку и номеру ролика. Не скачалось —
рисованная вставка (broll.py).
"""
import os
import re
import urllib.request

from paths import HOME

STOCK_DIR = os.path.join(HOME, "broll_stock")
MAX_BYTES = 60 * 1024 * 1024
CACHE_BYTES = 600 * 1024 * 1024  # кэш больше — удаляем самые давние ролики
SKIP = 0.4  # первые кадры стока часто — проявка из чёрного: берём чуть позже
_HOSTS = re.compile(r"^https://(videos\.pexels\.com|player\.vimeo\.com|cdn\.pixabay\.com)/")


def _prune() -> None:
    try:
        files = [os.path.join(STOCK_DIR, f) for f in os.listdir(STOCK_DIR) if f.endswith(".mp4")]
        files.sort(key=os.path.getmtime)
        total = sum(os.path.getsize(f) for f in files)
        while files and total > CACHE_BYTES:
            f = files.pop(0)
            total -= os.path.getsize(f)
            os.remove(f)
    except OSError:
        pass


def fetch(entry: dict | None) -> str | None:
    """Путь к скачанному стоковому ролику или None (нет записи, чужой адрес, ошибка сети, слишком большой)."""
    if not entry:
        return None
    url = str(entry.get("url") or "")
    try:
        vid = int(entry.get("id"))
    except (TypeError, ValueError):
        return None
    if not _HOSTS.match(url) or vid <= 0:
        return None
    # номера у стоков свои — у Pixabay в имени файла приставка, чтобы не взять чужой ролик из кэша
    name = f"pixabay-{vid}.mp4" if url.startswith("https://cdn.pixabay.com/") else f"{vid}.mp4"
    path = os.path.join(STOCK_DIR, name)
    if os.path.exists(path) and os.path.getsize(path) > 0:
        os.utime(path)  # свежий — последним попадёт под чистку кэша
        return path
    os.makedirs(STOCK_DIR, exist_ok=True)
    tmp = f"{path}.{os.getpid()}.part"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "clipzy-engine/1.0"})
        with urllib.request.urlopen(req, timeout=30) as r, open(tmp, "wb") as f:
            got = 0
            while chunk := r.read(1 << 16):
                got += len(chunk)
                if got > MAX_BYTES:
                    raise ValueError("stock clip is too big")
                f.write(chunk)
        os.replace(tmp, path)
        _prune()
        return path
    except Exception as e:  # сеть, размер, диск — вставка будет рисованной
        print(f"[stock] {vid}: {type(e).__name__}: {e}", flush=True)
        try:
            os.remove(tmp)
        except OSError:
            pass
        return None
