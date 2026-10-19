"""Английские версии сообщений движка. Сайт шлёт язык в заголовке X-Lang; по умолчанию — русский.

Сообщения в коде остаются русскими (эталон), перевод подставляется на выходе:
в ответах об ошибках (HTTPException) и в поле error у проекта и рендера.
"""

import re

EN = {
    "Сессия истекла — обновите страницу": "Your session expired — refresh the page",
    "Проект не найден": "Project not found",
    "Гостю доступно одно видео. Зарегистрируйтесь — это бесплатно: новое видео каждый день и скачивание клипов.":
        "Guests get one video. Sign up — it's free — for a new video every day and clip downloads.",
    "С этого устройства уже пробовали. Зарегистрируйтесь, чтобы продолжить.":
        "This device has already used its free try. Sign up to continue.",
    "Не удалось прочитать видео: файл повреждён или этот формат не поддерживается. Попробуйте MP4 или MOV.":
        "Couldn't read the video: the file is damaged or the format isn't supported. Try MP4 or MOV.",
    "В файле нет видео — только звук. Загрузите видеофайл.": "This file has no video, only audio. Upload a video file.",
    "Не хватило памяти видеокарты. Закройте игры и тяжёлые программы и попробуйте снова.":
        "The GPU ran out of memory. Close games and heavy apps and try again.",
    "Файл больше 4 ГБ": "The file is larger than 4 GB",
    "Видео закрыто. Откройте доступ по ссылке или загрузите файл.":
        "The video is private. Make it viewable by link or upload the file.",
    "У видео возрастное ограничение — скачать по ссылке нельзя. Загрузите файл.":
        "The video is age-restricted and can't be fetched by link. Upload the file.",
    "Видео недоступно в этой стране. Загрузите файл.": "The video isn't available in this country. Upload the file.",
    "Сайт не отдал видео без входа в аккаунт. Загрузите файл.":
        "The site won't give the video without signing in. Upload the file.",
    "Видео недоступно или удалено.": "The video is unavailable or was removed.",
    "YouTube не даёт скачивать видео на наш сервер. Скачайте видео себе и загрузите файлом — или вставьте ссылку с VK Видео или Rutube.":
        "YouTube won't let our server download this video. Download it yourself and upload the file — or paste a VK Video or Rutube link.",
    "Не удалось скачать видео по ссылке. Попробуйте ещё раз или загрузите файл.":
        "Couldn't download the video from the link. Try again or upload the file.",
    "Это плейлист — вставьте ссылку на одно видео.": "That's a playlist — paste a link to a single video.",
    "Трансляция ещё идёт. Дождитесь записи и вставьте ссылку снова.":
        "The stream is still live. Wait for the recording and paste the link again.",
    "Видео длиннее 3 часов. Загрузите нужный кусок файлом.":
        "The video is longer than 3 hours. Upload the part you need as a file.",
    "Слишком много вариантов за час — попробуйте позже": "Too many hook ideas this hour — try again later",
    "В этом клипе мало речи — хуку не из чего взяться": "There's too little speech in this clip to write a hook from",
    "Варианты хука сейчас недоступны — попробуйте через минуту": "Hook ideas are unavailable right now — try again in a minute",
    "Подтвердите, что это ваше видео или у вас есть права на него.":
        "Confirm that this is your video or that you have the rights to use it.",
    "Нужна ссылка на видео с YouTube, VK Видео или Rutube.": "Paste a link to a video on YouTube, VK Video or Rutube.",
    "Проект ещё обрабатывается": "The project is still processing",
    "Неверный путь проекта": "Invalid project path",
    "Исходник не найден": "Source video not found",
    "Нужен аудиофайл: MP3, WAV, M4A, OGG или FLAC": "Upload an audio file: MP3, WAV, M4A, OGG or FLAC",
    "Файл больше 100 МБ": "The file is larger than 100 MB",
    "Видео ещё не обработано": "The video hasn't been processed yet",
    "Этот перевод недоступен": "This translation isn't available",
    "В видео нет речи — переводить нечего": "There's no speech in the video — nothing to translate",
    "Не удалось перевести — проверьте интернет и попробуйте ещё раз":
        "Translation failed — check your internet connection and try again",
    "Не удалось собрать клип. Попробуйте ещё раз — если не выйдет, напишите в поддержку.":
        "Couldn't build the clip. Try again — if it still fails, contact support.",
    "Слишком большой запрос": "Request too large",
    "Слишком много обложек подряд — подождите пару минут": "Too many covers in a row — wait a couple of minutes",
    "Переводчик сейчас перегружен — попробуйте через минуту":
        "The translator is overloaded right now — try again in a minute",
    "Зарегистрируйтесь — это бесплатно — чтобы скачать клип.": "Sign up — it's free — to download the clip.",
    "Неверный отрезок": "Invalid clip range",
    "Неверный вырез в клипе": "Invalid cut in the clip",
    "Вырезано почти всё — в клипе должна остаться хотя бы секунда":
        "Almost everything is cut — at least one second of the clip must remain",
    "Неверный тизер в начале клипа": "Invalid cold open",
    "Тизер в начале — от 1 до 4 секунд": "The cold open must be 1 to 4 seconds long",
    "Тизер в начале должен быть внутри клипа": "The cold open must be inside the clip",
    "Тизер в начале попал в вырезанный кусок — выберите момент, который остаётся в клипе":
        "The cold open falls into a part that's cut out — pick a moment that stays in the clip",
    "Неверное время у надписи или стикера": "Invalid timing for a text or sticker overlay",
    "Цвет в формате #RRGGBB": "Use a #RRGGBB color",
    "Формат видео: 9:16, 16:9 или 1:1": "Video format must be 9:16, 16:9 or 1:1",
    "Рендер не найден": "Render not found",
    "Скачать все клипы одним архивом можно в Studio.": "Downloading all clips as one archive is part of Studio.",
    "Неверный список клипов": "Invalid clip list",
    "Часть клипов не найдена — соберите их ещё раз": "Some clips weren't found — export them again",
    "Не удалось собрать архив — попробуйте ещё раз": "Couldn't build the archive — try again",
    "На сервере не хватает места для архива — попробуйте позже": "The server is low on space for the archive — try again later",
    "Файл ещё не готов": "The file isn't ready yet",
    "Обработка прервалась. Загрузите видео ещё раз.": "Processing was interrupted. Upload the video again.",
    "Дождитесь, пока закончится предыдущий экспорт.": "Wait for the previous export to finish.",
    "Обработка прерывалась несколько раз. Попробуйте видео покороче.":
        "Processing was interrupted several times. Try a shorter video.",
}

# Месяцы в родительном падеже («обновится 1 ноября») — по-английски
MONTHS = dict(zip(("января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября",
                   "ноября", "декабря"),
                  ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
                   "November", "December")))

# Сообщения с числами и вставками
PATTERNS = [
    (re.compile(r"^Во Free — (\d+) видео в сутки\. Следующее — через (\d+) ч\. Или перейдите на Pro: до (\d+) видео в день без водяного знака\.$"),
     lambda m: f"Free includes {m[1]} video a day. Next one in {m[2]} h — or go Pro: up to {m[3]} videos a day, no watermark."),
    (re.compile(r"^В Pro — до (\d+) видео в сутки\. Следующее — через (\d+) ч\. Больше — в Studio\.$"),
     lambda m: f"Pro includes up to {m[1]} videos a day. Next one in {m[2]} h. Studio allows more."),
    (re.compile(r"^В (Pro|Studio) — (\d+) минут видео в месяц, осталось (\d+) мин\. Лимит обновится (\d+) (\w+)\.$"),
     lambda m: f"{m[1]} includes {m[2]} minutes of video a month, {m[3]} min left. "
               f"The limit resets on {MONTHS.get(m[5], m[5])} {m[4]}."),
    (re.compile(r"^Во Free из одного видео можно скачать (\d+) клипа\. Все клипы — в Pro\.$"),
     lambda m: f"On Free you can download {m[1]} clips per video. All clips are in Pro."),
    (re.compile(r"^Не удалось обработать видео: (.*)$", re.S), lambda m: f"Couldn't process the video: {m[1]}"),
    (re.compile(r"^Файл больше ([\d.]+) ГБ$"), lambda m: f"The file is larger than {m[1]} GB"),
    (re.compile(r"^Во Free — (\d+) экспортов в сутки\. Завтра лимит обновится\.$"),
     lambda m: f"Free includes {m[1]} exports a day. The limit resets tomorrow."),
    (re.compile(r"^Видео длиннее ([\d.]+) минут\. Во Free — до ([\d.]+) минут, в Pro и Studio — до ([\d.]+)\.$"),
     lambda m: f"The video is longer than {m[1]} minutes. Free allows up to {m[2]} minutes, Pro and Studio up to {m[3]}."),
    (re.compile(r"^Видео длиннее ([\d.]+) минут\. Загрузите кусок покороче\.$"),
     lambda m: f"The video is longer than {m[1]} minutes. Upload a shorter part."),
    (re.compile(r"^Видео больше ([\d.]+) ГБ — загрузите файл поменьше\.$"),
     lambda m: f"The video is larger than {m[1]} GB — upload a smaller file."),
]


def lang_of(headers) -> str:
    return "en" if (headers.get("x-lang") or "").lower().startswith("en") else "ru"


def tr(text, lang: str):
    """Сообщение на языке пользователя. Незнакомое — как есть."""
    if lang != "en" or not isinstance(text, str):
        return text
    if text in EN:
        return EN[text]
    for rx, fmt in PATTERNS:
        m = rx.match(text)
        if m:
            return fmt(m)
    return text
