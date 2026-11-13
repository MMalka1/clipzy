"""Отрисовка субтитров в PNG теми же стилями, что на сайте (globals.css).

Размеры задаются в em относительно размера шрифта, как в CSS. Цвета:
  "A"  — акцент (подсветка слова), "AI" — текст поверх акцента, "T" — основной цвет текста.
"""

import colorsys
import math
import os
import re
from functools import lru_cache

from PIL import Image, ImageDraw, ImageFilter, ImageFont

from emoji_map import phrase_emoji

HERE = os.path.dirname(os.path.abspath(__file__))
FONTS = {
    "onest": os.path.join(HERE, "fonts", "Onest.ttf"),
    "unbounded": os.path.join(HERE, "fonts", "Unbounded.ttf"),
    "mono": os.path.join(HERE, "fonts", "JetBrainsMono.ttf"),
    # «Кино»: узкий плакатный (титры, хук, суммы) и курсив с засечками (чёрно-белая цитата). Лицензия OFL — fonts/OFL-*.txt
    "oswald": os.path.join(HERE, "fonts", "Oswald.ttf"),
    "playfair": os.path.join(HERE, "fonts", "PlayfairDisplay-Italic.ttf"),
}
# Цветные эмодзи: Windows — Segoe UI Emoji, Linux (сервер, Vercel Sandbox) — Noto Color Emoji
EMOJI_FONTS = (
    os.environ.get("CLIPZY_EMOJI_FONT", ""),
    r"C:\Windows\Fonts\seguiemj.ttf",
    "/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf",
)
BITMAP_EMOJI_PX = 109  # Noto Color Emoji — растровый шрифт: открывается только в этом размере

W, H = 1080, 1920  # вертикальный рилс — формат по умолчанию
# Форматы готового видео. Короткая сторона всегда 1080 — размер текста одинаковый в любом формате
FORMATS = {"9:16": (1080, 1920), "16:9": (1920, 1080), "1:1": (1080, 1080)}


def canvas_of(aspect: str | None) -> tuple[int, int]:
    return FORMATS.get(aspect or "9:16", FORMATS["9:16"])


def caption_max_w(cw: int, ch: int) -> int:
    """Ширина строки субтитров: в вертикали почти во всю ширину, в горизонтали — не шире 1350 (глазу удобно)."""
    return min(cw - 2 * 60, int(min(cw, ch) * 1.25))


def hook_wrap_w(cw: int) -> int:
    """Ширина строки хука (как w-[72%]/1300px в превью)."""
    return min(cw - 2 * 150, 1300)
PREVIEW_W = 340  # ширина превью в редакторе: размер шрифта с сайта пересчитываем в пиксели видео
REGION_H = 900  # высота полосы, в которой рисуется субтитр (в кадре 1920)


def region_h(canvas_h: int = H) -> int:
    """Высота полосы субтитров: 900 в вертикали, половина кадра в низких форматах."""
    return min(REGION_H, canvas_h // 2)

# Как в CSS: отступы/тени в em. Цветам по умолчанию соответствуют значения из globals.css.
STYLES: dict[str, dict] = {
    "beat": dict(font="onest", weight=800, upper=True, gap=0.24, text="T", on="A", on_scale=1.08,
                 shadows=[(0, 0.06, 0, "#000000"), (0, 0, 0.4, "#00000099")], accent="#FFD60A"),
    "box": dict(font="onest", weight=800, upper=True, gap=0.16, pad=(0.02, 0.14), text="T", on="AI",
                on_bg="A", radius=0.14, shadows=[(0, 0.05, 0.2, "#000000B3")], on_no_shadow=True, accent="#FFD60A"),
    "outline": dict(font="onest", weight=700, gap=0.16, text="T", on="A", stroke=(0.12, "#000000"), accent="#7EE0FF"),
    "karaoke": dict(font="onest", weight=800, gap=0.16, text="T", future="#FFFFFF59", on="A",
                    shadows=[(0, 0.05, 0.25, "#00000099")], accent="#FFFFFF"),
    "minimal": dict(font="onest", weight=600, size=0.92, lower=True, gap=0.1, text="#FFFFFFE6", on="T",
                    underline="A", shadows=[(0, 0.02, 0.2, "#000000E6")], accent="#FFD60A"),
    "neon": dict(font="unbounded", weight=800, upper=True, gap=0.16, text="neon-core", on="#FFFFFF",
                 glow="A", on_glow="AI-glow", accent="#22E5FF"),
    "comic": dict(font="unbounded", weight=800, upper=True, gap=0.2, line=1.2, text="A", on="T",
                  stroke=(0.1, "#000000"), shadows=[(0.07, 0.07, 0, "#000000")], block_rotate=-3, on_scale=1.08,
                  accent="#FFE14D"),
    "typewriter": dict(font="unbounded", weight=800, upper=True, gap=0.1, pad=(0.1, 0.3), line=1.4, text="T",
                       bg="#000000", on="AI", on_bg="A", radius=0.14, accent="#FFD60A"),
    "marker": dict(font="onest", weight=800, gap=0.0, pad=(0.0, 0.12), extra_gap=0.16, text="T", on="AI",
                   on_bg="A", radius=0.3, on_rotate=-2, shadows=[(0, 0.05, 0.25, "#000000BF")],
                   on_no_shadow=True, accent="#FFD60A"),
    "podcast": dict(font="onest", weight=600, gap=0.1, text="T", on="A", container="#000000C7",
                    container_pad=(0.3, 0.55), container_radius=0.3, accent="#FFD60A"),
    "glass": dict(font="onest", weight=700, gap=0.0, pad=(0.14, 0.42), text="#FFFFFFD9", on="AI", on_bg="A",
                  radius=0.7, container="#FFFFFF24", container_border="#FFFFFF33", container_pad=(0.22, 0.22),
                  container_radius=0.9, accent="#FFFFFF"),
    "retro": dict(font="unbounded", weight=800, upper=True, gap=0.16, text="A", on="#FFD60A",
                  shadows=[(0.05, 0.05, 0, "#7A2400"), (0.1, 0.1, 0, "#000000")], skew=-8, accent="#FF8A3D"),
    # Одно слово: только текущее слово, крупно, с толстой обводкой. Без акцента — цвет текста.
    "pop": dict(font="onest", weight=800, upper=True, size=1.8, line=1.1, line_exact=True, only_active=True,
                gap=0.0, text="T", on="A", stroke=(0.16, "#000000"),
                shadows=[(0, 0.08, 0, "#000000"), (0, 0.12, 0.4, "#0000008C")], accent=None),
    # Жирный: толстая чёрная обводка и «выдавленная» жёсткая тень, активное слово белое и крупнее
    "mrbeast": dict(font="unbounded", weight=800, upper=True, gap=0.24, line=1.22, line_exact=True, text="A",
                    on="T", on_scale=1.08, stroke=(0.22, "#000000"),
                    shadows=[(0, 0.05, 0, "#000000"), (0.02, 0.1, 0, "#000000"), (0.03, 0.15, 0, "#000000")],
                    accent="#FFD60A"),
    # Градиент: светлый текст, активное слово залито вертикальным градиентом от акцента
    "gradient": dict(font="onest", weight=800, gap=0.16, line=1.12, line_exact=True, text="T", on_grad=True,
                     on_scale=1.06, shadows=[(0, 0.04, 0.08, "#0000008C"), (0, 0.08, 0.4, "#00000073")],
                     on_shadows=[(0, 0.06, 0.2, "#0000008C")], accent="#FFD60A"),
    # ——— Вторая часть стилей: src/app/caption-styles-extra.css ———
    # box_line — высота фона слова = line-height (как inline-block в CSS), sweep — сказанные слова «горят» как
    # активное, on_skew — skewX активного, on_cursor / on_ring — курсор и петли вокруг слова (em от коробки слова),
    # container_stripe — полоса слева (border-left), wrap_in_container — ширина и перенос как у fit-content.
    # Тени в списке кладутся по порядку: последняя сверху (в CSS text-shadow — наоборот)
    # Хайлайт: сказанные слова остаются на цветных «таблетках» (sweep), активное чуть крупнее
    "highlight": dict(font="onest", weight=800, gap=0.03, pad=(0, 0.16), box_line=1.12, line=1.32, line_exact=True,
                      text="T", on="AI", on_bg="A", radius=0.22, sweep=True, on_scale=1.08,
                      shadows=[(0, 0.05, 0.22, "#000000BF")], on_no_shadow=True, accent="#9B6BFF"),
    # Объём: белые буквы с длинной «выдавленной» тенью тёмного оттенка акцента; активное слово — цвета акцента
    "extrude": dict(font="onest", weight=900, upper=True, gap=0.2, line=1.24, line_exact=True, text="T", on="A",
                    on_scale=1.08, stroke=(0.06, "A-dark"),
                    shadows=[(0.12, 0.18, 0.25, "#0000008C")]
                    + [(0.02 * k, 0.02 * k, 0, "A-dark") for k in range(6, 0, -1)],
                    accent="#FF3DCF"),
    # Глитч: красно-бирюзовый сдвиг каналов; активное слово — акцент, сдвиг сильнее и наклон
    "glitch": dict(font="onest", weight=800, upper=True, gap=0.16, line=1.2, line_exact=True, text="T", on="A",
                   shadows=[(0, 0.05, 0.3, "#00000099"), (0.05, 0, 0, "#00E5FFE6"), (-0.05, 0, 0, "#FF2D55E6")],
                   on_shadows=[(0, 0.05, 0.3, "#00000099"), (0.08, -0.02, 0, "#00E5FF"), (-0.08, 0.02, 0, "#FF2D55")],
                   on_skew=-8, on_scale=1.06, accent="#B6FF3B"),
    # Новости: тёмная плашка с цветной полосой слева, активное слово — на плашке акцента
    "news": dict(font="onest", weight=800, upper=True, gap=0.05, pad=(0, 0.12), box_line=1.12, line=1.25,
                 line_exact=True, text="T", on="AI", on_bg="A", radius=0.06, container="#0E0E10EB",
                 container_pad=(0.28, 0.55), container_radius=0.08, container_stripe=0.2,
                 container_shadow=(0.3, 0.8, "#00000066"), wrap_in_container=True, accent="#FF3B30"),
    # Скетч: активное слово обведено ручкой — две петли (top, right, bottom, left, толщина, поворот°), всё в em
    "sketch": dict(font="onest", weight=800, gap=0.34, box_line=1.12, line=1.66, line_exact=True, text="T", on="T",
                   shadows=[(0, 0.05, 0.25, "#000000BF")], on_rotate=-1.5,
                   on_scribble=[("loop", -0.42, -0.64, -0.46, -0.64, 5.4, 1.0),
                                ("loop2", -0.34, -0.54, -0.54, -0.72, 2.2, 0.6)],
                   on_spark=("spark", 0.9, 3.2, 0.62, 0.6), scribble_shadow=(0.04, 0.05, 0.5), tile_margin=1.5,
                   accent="#FF3B30"),
    # Кино: узкий плакатный капс, активное слово — золото с мягким свечением (стиль монтажа «Кино»)
    "cinema": dict(font="oswald", weight=700, upper=True, size=1.12, gap=0.2, line=1.08, line_exact=True, text="T",
                   on="A", on_scale=1.04, shadows=[(0, 0.04, 0.12, "#000000D9"), (0, 0, 0.5, "#00000080")],
                   on_shadows=[(0, 0.04, 0.12, "#000000D9"), (0, 0, 0.45, "#FFB80080")], accent="#FFB800"),
    # Цитата: курсив с засечками, без капса — в «Кино» на чёрно-белом моменте (выбирает сам рендер)
    "quote": dict(font="playfair", weight=500, size=1.25, gap=0.14, line=1.2, line_exact=True, text="#FFFFFFD9",
                  on="#FFFFFF", shadows=[(0, 0.04, 0.3, "#000000CC")], accent="#FFB800"),
    # Терминал: моноширинный текст в тёмном окне, впереди — «призрачный» текст, за активным словом — курсор
    "terminal": dict(font="mono", weight=500, lower=True, gap=0.14, box_line=1.25, line=1.25, line_exact=True,
                     text="T", future="#FFFFFF4D", on="A", on_cursor=(0.09, 0.16, 0.1, 0.94),
                     container="#080C0ADB", container_pad=(0.32, 0.6), container_radius=0.3,
                     container_border="A-ring", container_border_w=0.06, wrap_in_container=True, accent="#39FF7A"),
}


# ——— петли «от руки» (Скетч) ———
# Пути в системе координат SCRIBBLE_VB — те же строки, что в маске .cap-sketch на сайте (caption-styles-extra.css).
# Как SVG с preserveAspectRatio="none": рисуем крупно в квадратной системе, потом растягиваем по коробке слова —
# поэтому на длинном слове боковые штрихи толще верхних, как у маркера, который держат под углом
SCRIBBLE_VB = (-4.0, -2.0, 108.0, 76.0)
SCRIBBLES = {
    "loop": "M30 11 C 52 3, 84 4, 96 20 C 106 34, 98 58, 70 66 C 44 73, 10 66, 4 46 C -1 29, 12 13, 36 8 C 50 5, 64 3, 79 1",
    "loop2": "M66 5 C 88 8, 102 26, 96 46 C 90 64, 60 71, 33 67 C 11 63, 0 47, 4 30 C 8 14, 30 4, 56 4 C 66 4, 76 7, 86 12",
}


def _path_points(d: str, steps: int = 28) -> list[tuple[float, float]]:
    """Абсолютные M и C (как в наших путях) → ломаная из точек кривых Безье."""
    nums = [float(v) for v in re.findall(r"-?\d+(?:\.\d+)?", d)]
    pts = [(nums[0], nums[1])]
    i = 2
    while i + 5 < len(nums) + 0:
        (x0, y0), (x1, y1), (x2, y2), (x3, y3) = pts[-1], nums[i:i + 2], nums[i + 2:i + 4], nums[i + 4:i + 6]
        for k in range(1, steps + 1):
            t = k / steps
            u = 1 - t
            pts.append((u ** 3 * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t ** 3 * x3,
                        u ** 3 * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t ** 3 * y3))
        i += 6
    return pts


@lru_cache(maxsize=256)
def _scribble_mask(d: str, w: float, h: float, width: float) -> Image.Image:
    """Маска петли размером w×h: штрих шириной width в единицах SCRIBBLE_VB, круглые концы."""
    vx, vy, vw, vh = SCRIBBLE_VB
    k = 6  # рисуем в 6 раз крупнее системы координат — после сжатия край гладкий
    big = Image.new("L", (int(vw * k), int(vh * k)), 0)
    dr = ImageDraw.Draw(big)
    pts = [((x - vx) * k, (y - vy) * k) for x, y in _path_points(d)]
    sw = width * k
    dr.line(pts, fill=255, width=max(1, round(sw)), joint="curve")
    for x, y in (pts[0], pts[-1]):  # stroke-linecap: round
        dr.ellipse((x - sw / 2, y - sw / 2, x + sw / 2, y + sw / 2), fill=255)
    return big.resize((max(1, round(w)), max(1, round(h))), Image.LANCZOS)


# «Вспышка» у петли: три коротких штриха наружу, система координат 0..40 (квадрат, без растяжения)
SPARKS = {
    "spark": ["M10 27 C 9 20, 9 14, 9 7", "M17 30 C 22 23, 27 18, 33 13", "M21 36 C 27 35, 32 34, 37 33"],
}


@lru_cache(maxsize=64)
def _spark_mask(key: str, side: float, width: float) -> Image.Image:
    k = 12
    big = Image.new("L", (40 * k, 40 * k), 0)
    dr = ImageDraw.Draw(big)
    sw = width * k
    for d in SPARKS[key]:
        pts = [(x * k, y * k) for x, y in _path_points(d)]
        dr.line(pts, fill=255, width=max(1, round(sw)), joint="curve")
        for x, y in (pts[0], pts[-1]):
            dr.ellipse((x - sw / 2, y - sw / 2, x + sw / 2, y + sw / 2), fill=255)
    return big.resize((max(1, round(side)), max(1, round(side))), Image.LANCZOS)


# ——— цвета ———
def hex_rgba(h: str) -> tuple[int, int, int, int]:
    h = h.lstrip("#")
    if len(h) == 6:
        h += "FF"
    return tuple(int(h[i : i + 2], 16) for i in (0, 2, 4, 6))  # type: ignore[return-value]


def ink_for(accent: str) -> str:
    """Чёрный или белый текст поверх акцента — по яркости цвета."""
    r, g, b, _ = hex_rgba(accent)
    lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
    return "#111111" if lum > 150 else "#FFFFFF"


def mix(c1: str, c2: str, t: float) -> str:
    a, b = hex_rgba(c1), hex_rgba(c2)
    return "#" + "".join(f"{round(a[i] + (b[i] - a[i]) * t):02X}" for i in range(4))


def mix_hsl(c1: str, c2: str, t: float) -> str:
    """Как CSS color-mix(in hsl, c1, c2 t): оттенок идёт по короткой дуге, насыщенность не теряется."""
    (r1, g1, b1, _), (r2, g2, b2, _) = hex_rgba(c1), hex_rgba(c2)
    h1, l1, s1 = colorsys.rgb_to_hls(r1 / 255, g1 / 255, b1 / 255)
    h2, l2, s2 = colorsys.rgb_to_hls(r2 / 255, g2 / 255, b2 / 255)
    if s1 == 0 or l1 in (0, 1):  # у серого оттенок «пустой» — берём второй цвет
        h1 = h2
    if s2 == 0 or l2 in (0, 1):
        h2 = h1
    dh = (h2 - h1 + 0.5) % 1 - 0.5
    rgb = colorsys.hls_to_rgb((h1 + dh * t) % 1, l1 + (l2 - l1) * t, s1 + (s2 - s1) * t)
    return "#" + "".join(f"{round(v * 255):02X}" for v in rgb)


def resolve(token: str | None, palette: dict) -> str | None:
    if token is None:
        return None
    return palette.get(token, token)


# ——— шрифты ———
@lru_cache(maxsize=64)
def font(name: str, weight: int, px: int) -> ImageFont.FreeTypeFont:
    f = ImageFont.truetype(FONTS[name], px)
    try:
        f.set_variation_by_axes([weight])
    except Exception:
        pass
    return f


@lru_cache(maxsize=8)
def emoji_font(px: int):
    for path in EMOJI_FONTS:
        if path and os.path.exists(path):
            for size in (px, BITMAP_EMOJI_PX):
                try:
                    return ImageFont.truetype(path, size)
                except OSError:
                    pass
    return None


def draw_emoji(img: Image.Image, x: float, bottom: float, text: str, px: int):
    """Эмодзи по центру x, низом на bottom. Растровый шрифт рисуем в его размере и масштабируем."""
    ef = emoji_font(px)
    if not ef:
        return
    if ef.size == px:
        ImageDraw.Draw(img).text((x, bottom), text, font=ef, anchor="md", embedded_color=True)
        return
    left, top, right, low = ImageDraw.Draw(img).textbbox((0, 0), text, font=ef, anchor="md", embedded_color=True)
    if right <= left or low <= top:
        return
    tile = Image.new("RGBA", (right - left, low - top), (0, 0, 0, 0))
    ImageDraw.Draw(tile).text((-left, -top), text, font=ef, anchor="md", embedded_color=True)
    k = px / ef.size
    tile = tile.resize((max(1, round(tile.width * k)), max(1, round(tile.height * k))), Image.LANCZOS)
    _composite(img, tile, int(x + left * k), int(bottom + top * k))


# ——— отрисовка ———
def _colored(mask: Image.Image, color: str) -> Image.Image:
    r, g, b, a = hex_rgba(color)
    layer = Image.new("RGBA", mask.size, (r, g, b, 0))
    layer.putalpha(mask.point(lambda v: v * a // 255))
    return layer


def _composite(dst: Image.Image, src: Image.Image, x: int, y: int):
    """alpha_composite с обрезкой по краям."""
    sx, sy = max(0, -x), max(0, -y)
    dx, dy = max(0, x), max(0, y)
    w = min(src.width - sx, dst.width - dx)
    h = min(src.height - sy, dst.height - dy)
    if w > 0 and h > 0:
        dst.alpha_composite(src, (dx, dy), (sx, sy, sx + w, sy + h))


def _gradient_fill(mask: Image.Image, top: float, bottom: float, stops: list[tuple[float, str]]) -> Image.Image:
    """Вертикальный linear-gradient (как в CSS: от top до bottom, за пределами — крайние цвета) по маске."""
    rgba = [(p, hex_rgba(c)) for p, c in stops]
    pixels = []
    for y in range(mask.height):
        t = min(max((y + 0.5 - top) / max(bottom - top, 1), 0), 1)
        color = rgba[-1][1]
        for (p0, c0), (p1, c1) in zip(rgba, rgba[1:]):
            if t <= p1:
                k = 0 if p1 == p0 else (t - p0) / (p1 - p0)
                color = tuple(round(c0[i] + (c1[i] - c0[i]) * k) for i in range(4))
                break
        pixels.append(color)
    col = Image.new("RGBA", (1, mask.height))
    col.putdata(pixels)
    layer = col.resize(mask.size, Image.NEAREST)
    layer.putalpha(mask)
    return layer


def _word_tile(text, st, state, px, fnt, palette) -> Image.Image:
    on = state == "on"
    # «Горит» ли слово: активное, а в Хайлайте (sweep) и уже сказанные — маркер остаётся позади речи
    lit = on or (state == "past" and bool(st.get("sweep")))
    ascent, descent = fnt.getmetrics()
    pad_y, pad_x = (v * px for v in st.get("pad", (0, 0)))
    adv = fnt.getlength(text)
    # Высота «коробки» слова: по метрикам шрифта или, как у inline-block в CSS, ровно line-height (box_line)
    content_h = st["box_line"] * px if st.get("box_line") else ascent + descent
    bw, bh = adv + 2 * pad_x, content_h + 2 * pad_y
    m = int(px * st.get("tile_margin", 0.9))  # запас под то, что торчит за слово (петли и вспышка Скетча)
    tile = Image.new("RGBA", (int(bw + 2 * m), int(bh + 2 * m)), (0, 0, 0, 0))
    draw = ImageDraw.Draw(tile)
    ox, oy = m + pad_x, m + pad_y + (content_h - ascent - descent) / 2 + ascent  # базовая линия текста

    bg = resolve(st.get("on_bg") if lit else st.get("bg"), palette)
    if bg:
        r = st.get("radius", 0) * px
        draw.rounded_rectangle((m, m, m + bw, m + bh), radius=r, fill=hex_rgba(bg))

    if on and st.get("on_hl"):  # маркер по нижней половине слова (Пузырь)
        hl, above, below = st["on_hl"]
        draw.rounded_rectangle((m, oy - above * px, m + bw, oy + below * px), radius=0.1 * px,
                               fill=hex_rgba(resolve(hl, palette)))

    if lit:
        color = resolve(st.get("on"), palette)
    elif state == "future" and st.get("future"):
        color = resolve(st["future"], palette)
    else:
        color = resolve(st.get("text"), palette)

    stroke_w, stroke_c = 0, None
    if st.get("stroke"):
        stroke_w = max(1, round(st["stroke"][0] * px / 2))
        stroke_c = resolve(st["stroke"][1], palette)  # цвет может зависеть от акцента (Объём)

    if on and "on_shadows" in st:
        effects = list(st["on_shadows"])
    else:
        effects = [] if (lit and st.get("on_no_shadow")) else list(st.get("shadows", []))
    glow = resolve(st.get("on_glow") if on else st.get("glow"), palette)
    if glow:  # неон: несколько слоёв свечения
        effects += [(0, 0, 0.03, "#FFFFFF"), (0, 0, 0.12, glow), (0, 0, 0.3, glow[:7] + "D9"), (0, 0, 0.6, glow[:7] + "80")]
    # Тени кладём по порядку списка: последняя — сверху (в CSS наоборот — первая в text-shadow сверху)
    for dx, dy, blur, sc in effects:
        mask = Image.new("L", tile.size, 0)
        ImageDraw.Draw(mask).text((ox + dx * px, oy + dy * px), text, font=fnt, fill=255, anchor="ls",
                                  stroke_width=stroke_w)
        if blur:
            mask = mask.filter(ImageFilter.GaussianBlur(blur * px / 2))
        tile.alpha_composite(_colored(mask, resolve(sc, palette)))

    if on and st.get("on_grad"):  # заливка градиентом по маске (Градиент)
        mask = Image.new("L", tile.size, 0)
        ImageDraw.Draw(mask).text((ox, oy), text, font=fnt, fill=255, anchor="ls")
        # как background-clip: text — градиент по высоте строки слова (line-height), а не по глифам
        box_top = oy - ascent - (st.get("line", 1.12) * px - ascent - descent) / 2
        stops = [(0.2, palette["G0"]), (0.5, palette["G1"]), (0.85, palette["G2"])]
        tile.alpha_composite(_gradient_fill(mask, box_top, box_top + st.get("line", 1.12) * px, stops))
    else:
        draw.text((ox, oy), text, font=fnt, fill=hex_rgba(color), anchor="ls",
                  stroke_width=stroke_w, stroke_fill=hex_rgba(stroke_c) if stroke_c else None)

    if on and st.get("underline"):
        ul = resolve(st["underline"], palette)
        y = oy + st.get("underline_off", 0.18) * px
        draw.rectangle((ox, y, ox + adv, y + st.get("underline_h", 0.12) * px), fill=hex_rgba(ul))

    if on and st.get("on_cursor"):  # Терминал: курсор за словом, как ::after с left: calc(100% + x)
        cx, cy, cw, ch = (v * px for v in st["on_cursor"])
        draw.rectangle((m + bw + cx, m + cy, m + bw + cx + cw, m + cy + ch), fill=hex_rgba(resolve("A", palette)))

    if on and st.get("on_ring"):  # Скетч: петли ручкой вокруг слова — ::before/::after с inset, border-radius: 50%
        ring_c = hex_rgba(resolve("A", palette))
        for top, right, bottom, left, width, ring_angle in st["on_ring"]:
            box = (m + left * px, m + top * px, m + bw - right * px, m + bh - bottom * px)
            layer = Image.new("RGBA", tile.size, (0, 0, 0, 0))
            ImageDraw.Draw(layer).ellipse(box, outline=ring_c, width=max(1, round(width * px)))
            center = ((box[0] + box[2]) / 2, (box[1] + box[3]) / 2)
            tile.alpha_composite(layer.rotate(-ring_angle, resample=Image.BICUBIC, center=center))

    if on and st.get("on_scribble"):  # Скетч: петля маркером от руки — те же пути, что маска ::before/::after на сайте
        ink = hex_rgba(resolve("A", palette))
        shadow = st.get("scribble_shadow")  # как filter: drop-shadow(0 dy blur rgba(0,0,0,a)) у ::before/::after

        def stamp(mask: Image.Image, x: float, y: float, alpha: float = 1.0):
            if alpha < 1:
                mask = mask.point(lambda v, a=alpha: int(v * a))
            if shadow:
                dy, blur, sa = shadow
                pad = int(blur * px * 2) + 2
                sh = Image.new("L", (mask.width + 2 * pad, mask.height + 2 * pad), 0)
                sh.paste(mask, (pad, pad))
                sh = sh.filter(ImageFilter.GaussianBlur(blur * px / 2)).point(lambda v: int(v * sa))
                dark = Image.new("RGBA", sh.size, (0, 0, 0, 0))
                dark.putalpha(sh)
                tile.alpha_composite(dark, (int(round(x)) - pad, int(round(y + dy * px)) - pad))
            layer = Image.new("RGBA", mask.size, ink[:3] + (0,))
            layer.putalpha(mask)
            tile.alpha_composite(layer, (int(round(x)), int(round(y))))

        for n, (key, top, right, bottom, left, width, alpha) in enumerate(st["on_scribble"]):
            x0, y0 = m + left * px, m + top * px
            w, h = bw - (left + right) * px, bh - (top + bottom) * px
            stamp(_scribble_mask(SCRIBBLES[key], w, h, width), x0, y0, alpha)
            if n == 0 and st.get("on_spark"):  # штрихи-«вспышка» в правом верхнем углу коробки петли (2-й слой маски)
                skey, size, sw, dx, dy = st["on_spark"]  # коробка вспышки: правый край петли + dx, верх петли − dy
                side = size * px
                stamp(_spark_mask(skey, side, sw), x0 + w + dx * px - side, y0 - dy * px)

    angle = st.get("rotate", 0) + (st.get("on_rotate", 0) if on else 0)
    scale = st.get("on_scale", 1) if on else 1
    if scale != 1:
        tile = tile.resize((int(tile.width * scale), int(tile.height * scale)), Image.LANCZOS)
    if on and st.get("on_skew"):  # skewX у активного слова (Глитч) — вокруг центра, как transform-origin в CSS
        k = math.tan(math.radians(-st["on_skew"]))
        tile = tile.transform(tile.size, Image.AFFINE, (1, k, -k * tile.height / 2, 0, 1, 0), resample=Image.BICUBIC)
    if angle:
        tile = tile.rotate(-angle, resample=Image.BICUBIC, expand=True)
    return tile


def render_caption(words: list[str], active: int, style: str, size: float, center_y: float,
                   accent: str | None = None, text_color: str | None = None, emoji: bool = False,
                   canvas: tuple[int, int] = (W, H)) -> Image.Image:
    """PNG-полоса (ширина кадра)×REGION_H с одним состоянием субтитра. center_y — центр в долях высоты кадра."""
    CW, CH = canvas
    st = STYLES.get(style, STYLES["beat"])
    txt = text_color or "#FFFFFF"
    acc = accent or st["accent"] or txt  # accent=None в стиле — «как цвет текста» (Одно слово)
    palette = {
        "A": acc,
        "AI": ink_for(acc),
        "T": txt,
        "T-dim": txt[:7] + "D6",  # color-mix(… 84%, transparent)
        "neon-core": mix(acc, "#FFFFFF", 0.82),
        "AI-glow": "#FF3DCF" if accent is None else mix(acc, "#FFFFFF", 0.35),
        # Градиент: светлый оттенок акцента → акцент → теплее (как .cap-gradient в globals.css)
        "G0": mix(acc, "#FFFFFF", 0.55),
        "G1": acc,
        "G2": mix_hsl(acc, "#FF3D6E", 0.45),
        # Объём: «бок» букв — тёмный оттенок акцента, как color-mix(in srgb, акцент 55%, #000)
        "A-dark": mix(acc, "#000000", 0.45),
        # Терминал: рамка окна — акцент на 40%, как color-mix(… 40%, transparent)
        "A-ring": acc[:7] + "66",
    }
    if style == "neon" and accent is None:
        palette["A"] = "#00E1FF"

    phrase = list(words)
    words = [w.rstrip(",.;:…") or w for w in words]  # в рилсах субтитры без запятых и точек
    if st.get("only_active"):  # Одно слово: рисуем только текущее
        words = [words[active]] if 0 <= active < len(words) else []
        active = 0
    shown = [w.upper() if st.get("upper") else w.lower() if st.get("lower") else w for w in words]

    # Перенос строк как text-wrap: balance: в одну строку, если влезает, иначе поровну по ширине
    cap_w = max_w = caption_max_w(CW, CH)
    px = size * min(CW, CH) / PREVIEW_W * st.get("size", 1)
    # Контейнер как в CSS (width: fit-content внутри полосы шириной cap_w, border-box): строки переносятся по ширине
    # без паддингов, полосы слева и полей крайних слов — поля inline-block остаются и в начале строки
    in_box = bool(st.get("wrap_in_container"))
    stripe = st.get("container_stripe", 0) * px  # border-left в CSS
    if in_box:
        max_w -= (2 * st["container_pad"][1] + 2 * st.get("gap", 0.16)) * px + stripe
    if st.get("only_active") and shown:  # слишком длинное слово ужимаем до ширины полосы
        wide = font(st["font"], st["weight"], int(px)).getlength(shown[0])
        if wide > max_w:
            px *= max_w / wide

    fnt = font(st["font"], st["weight"], int(px))
    ascent, descent = fnt.getmetrics()
    pad_y, pad_x = (v * px for v in st.get("pad", (0, 0)))
    gap = (st.get("gap", 0.16) * 2 + st.get("extra_gap", 0)) * px
    if st.get("line_exact"):  # шаг строк ровно как line-height в CSS
        line_h = st.get("line", 1.12) * px
    else:
        line_h = max(st.get("line", 1.12) * px, ascent + descent + 2 * pad_y)
    boxes = [fnt.getlength(w) + 2 * pad_x for w in shown]

    def width_of(idxs):
        return sum(boxes[i] for i in idxs) + gap * (len(idxs) - 1)

    n = len(boxes)
    if width_of(range(n)) <= max_w:
        lines = [list(range(n))]
    else:
        lines = [[]]
        for i in range(n):  # жадно — чтобы узнать нужное число строк
            if lines[-1] and width_of(lines[-1] + [i]) > max_w:
                lines.append([])
            lines[-1].append(i)
        if len(lines) == 2:  # две строки — выбираем разрез с минимальной самой длинной строкой
            k = min(range(1, n), key=lambda k: max(width_of(range(k)), width_of(range(k, n))))
            lines = [list(range(k)), list(range(k, n))]

    region = Image.new("RGBA", (CW, region_h(CH)), (0, 0, 0, 0))
    cy = region_h(CH) / 2
    block_h = line_h * len(lines)
    top = cy - block_h / 2

    line_ws = [width_of(idxs) for idxs in lines]
    # Ширина контейнера: по самой длинной строке (podcast, glass) или как fit-content в CSS (in_box):
    # с переносом — вся полоса, но не уже самого длинного слова; поля крайних слов — внутри
    bw = max(line_ws) if line_ws else 0
    if in_box:
        bw = max(max_w if len(lines) > 1 else bw, max(boxes, default=0)) + 2 * st.get("gap", 0.16) * px
    shift = stripe / 2  # полоса слева сдвигает текст вправо на половину своей ширины
    if in_box and st.get("container"):
        total = bw + 2 * st["container_pad"][1] * px + stripe
        if total > cap_w:  # шире полосы: CSS прижимает контейнер к её левому краю, лишнее уходит вправо
            shift += (total - cap_w) / 2
    positions = {}
    for li, idxs in enumerate(lines):
        x = (CW - line_ws[li]) / 2 + shift
        y = top + li * line_h + line_h / 2
        for i in idxs:
            positions[i] = (x + boxes[i] / 2, y)
            x += boxes[i] + gap

    emoji_top = top
    if st.get("container"):
        py, pxx = (v * px for v in st["container_pad"])
        left = (CW - bw) / 2 - pxx + shift - stripe
        rect = (left, top - py, left + bw + 2 * pxx + stripe, top + block_h + py)
        cont = Image.new("RGBA", region.size, (0, 0, 0, 0))
        cd = ImageDraw.Draw(cont)
        border = resolve(st.get("container_border"), palette)
        border_w = max(1, round(st["container_border_w"] * px)) if st.get("container_border_w") else 2
        cd.rounded_rectangle(rect, radius=st["container_radius"] * px, fill=hex_rgba(st["container"]),
                             outline=hex_rgba(border) if border else None, width=border_w if border else 0)
        if stripe:  # цветная полоса слева, скругление — как у углов контейнера
            cd.rounded_rectangle((rect[0], rect[1], rect[0] + stripe, rect[3]), radius=st["container_radius"] * px,
                                 fill=hex_rgba(resolve("A", palette)), corners=(True, False, False, True))
        if st.get("tail"):  # хвостик облачка вниз, как .cap-bubble::after (clip-path в em)
            bx, bb = CW / 2, rect[3] - 1
            cd.polygon([(bx - 0.36 * px, bb), (bx + 0.26 * px, bb), (bx - 0.25 * px, bb + 0.46 * px)],
                       fill=hex_rgba(st["container"]))
        if style == "glass":  # мягкая тень под стеклом
            shadow = Image.new("L", region.size, 0)
            ImageDraw.Draw(shadow).rounded_rectangle((rect[0], rect[1] + 0.4 * px, rect[2], rect[3] + 0.4 * px),
                                                      radius=st["container_radius"] * px, fill=110)
            region.alpha_composite(_colored(shadow.filter(ImageFilter.GaussianBlur(0.6 * px)), "#000000"))
        if st.get("container_shadow"):  # filter: drop-shadow — тень по форме облачка вместе с хвостиком
            dy, blur, sc = st["container_shadow"]
            shadow = cont.getchannel("A").filter(ImageFilter.GaussianBlur(blur * px / 2))
            layer = _colored(shadow, sc)
            _composite(region, layer, 0, round(dy * px))
        region.alpha_composite(cont)
        emoji_top = rect[1]

    if st.get("line_band"):  # Кино: полупрозрачная полоса под каждой строкой
        band_c, band_h = st["line_band"]
        bands = Image.new("RGBA", region.size, (0, 0, 0, 0))
        bd = ImageDraw.Draw(bands)
        for li, lw in enumerate(line_ws):
            y = top + li * line_h + line_h / 2
            bd.rectangle(((CW - lw) / 2, y - band_h * px / 2, (CW + lw) / 2, y + band_h * px / 2), fill=hex_rgba(band_c))
        region.alpha_composite(bands)

    # Слово с transform (scale/rotate) в CSS рисуется поверх соседей — здесь тоже кладём его последним
    order = list(range(len(shown)))
    if (st.get("on_scale") or st.get("on_rotate") or st.get("on_ring") or st.get("on_scribble")) and 0 <= active < len(shown):
        order.remove(active)
        order.append(active)
    for i in order:
        w = shown[i]
        state = "on" if i == active else "past" if i < active else "future"
        tile = _word_tile(w, st, state, px, fnt, palette)
        x, y = positions[i]
        _composite(region, tile, int(x - tile.width / 2), int(y - tile.height / 2))

    if st.get("block_rotate"):  # наклон всей фразы (Комикс)
        region = region.rotate(-st["block_rotate"], resample=Image.BICUBIC, center=(CW / 2, cy))

    if st.get("skew"):
        k = math.tan(math.radians(-st["skew"]))
        region = region.transform(region.size, Image.AFFINE, (1, k, -k * cy, 0, 1, 0), resample=Image.BICUBIC)

    if emoji:
        emo = phrase_emoji(phrase)
        if emo:
            draw_emoji(region, CW / 2, emoji_top - 0.35 * px, emo, int(px * 1.15))

    return region


def region_top(center_y: float, canvas_h: int = H) -> int:
    """Где на кадре начинается полоса субтитров: центр полосы ровно на center_y, как top: N% в превью.
    Полоса может выходить за край кадра — FFmpeg обрежет пустую часть, а текст в середине полосы останется виден."""
    return int(center_y * canvas_h - region_h(canvas_h) / 2)


HOOK_TOP = 250  # обычное место хука, px от верха кадра 1080×1920 (13% высоты)


def hook_top(block_h: float, face_y: float | None, caption_y: float, canvas_h: int = H) -> float:
    """Куда поставить хук, чтобы он не закрыл лицо. face_y — центр лица в готовом кадре (0..1).
    По умолчанию — верхняя треть; если там лицо — над головой, а если места нет — под подбородком.
    Та же формула — в превью сайта (Preview.tsx). Отступы от верха — в долях высоты, остальное — в px текста."""
    top, min_top = round(canvas_h * 0.13), round(canvas_h * 0.0625)  # 250 и 120 для 1920
    if face_y is None:
        return top
    f0, f1 = (face_y - 0.12) * canvas_h, (face_y + 0.12) * canvas_h  # лицо с волосами и подбородком
    if top + block_h <= f0 or top >= f1:
        return top
    above = f0 - 36 - block_h
    if above >= min_top:
        return above
    below = f1 + 36
    if below + block_h <= caption_y * canvas_h - 170:
        return below
    return top


def render_hook(title: str, face_y: float | None = None, caption_y: float = 0.68,
                canvas: tuple[int, int] = (W, H), top: float | None = None) -> Image.Image:
    """Хук-заголовок: белая плашка с жирным чёрным текстом. Лицо не закрывает."""
    CW, CH = canvas
    img = Image.new("RGBA", (CW, CH), (0, 0, 0, 0))
    px = 66
    fnt = font("onest", 800, px)
    words = title.split()
    lines, cur = [], ""
    for w in words:
        test = (cur + " " + w).strip()
        if fnt.getlength(test) > hook_wrap_w(CW) and cur:
            lines.append(cur)
            cur = w
        else:
            cur = test
    if cur:
        lines.append(cur)
    lh = px * 1.18
    pad_x, pad_y = 38, 26
    # top — место задано явно (стрим: хук на игре под стыком), иначе — там, где он не закроет лицо
    y = top * CH if top is not None else hook_top(len(lines) * (lh + 6) - 6 + pad_y, face_y, caption_y, CH)
    d = ImageDraw.Draw(img)
    # Каждая строка — своя плашка, как в TikTok
    for i, line in enumerate(lines):
        lw = fnt.getlength(line)
        x0 = (CW - lw) / 2 - pad_x
        y0 = y + i * (lh + 6)
        d.rounded_rectangle((x0, y0, x0 + lw + 2 * pad_x, y0 + lh + pad_y), radius=18, fill=(255, 255, 255, 255))
        d.text((CW / 2, y0 + pad_y / 2 + lh / 2), line, font=fnt, fill=(12, 12, 12, 255), anchor="mm")
    return img



# ——— «Кино»: хук-заголовок и крупные суммы ———
GOLD = "#FFB800"
GOLD_STOPS = [(0.0, "#FFF1B8"), (0.45, "#FFC21A"), (1.0, "#B86E00")]  # «золото»: светлый верх, тёмный низ
CINEMA_HOOK_PX = 104
CINEMA_HOOK_FRAMES = 15  # въезд строк — полсекунды при 30 кадрах, дальше кадр стоит (tpad в render.py)
CALLOUT_PX = 190
CALLOUT_FRAMES = 45  # 1.5 с: выскакивает, стоит, гаснет


def gold_word(word: str, i: int, n: int) -> bool:
    """Какие слова хука золотые: последнее и слова с цифрами (то же правило — в превью, Preview.tsx)."""
    return i == n - 1 or any(ch.isdigit() for ch in word)


def _text_layer(words: list[tuple[str, bool]], fnt, px: int) -> Image.Image:
    """Строка: белые слова и золотые (градиент), под ней мягкая тень. Поля m = 0.4 px со всех сторон."""
    space = fnt.getlength(" ")
    widths = [fnt.getlength(w) for w, _ in words]
    asc, desc = fnt.getmetrics()
    m = int(px * 0.4)
    w = int(sum(widths) + space * (len(words) - 1)) + 2 * m
    h = asc + desc + 2 * m
    fill = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    mask_all = Image.new("L", (w, h), 0)
    x = m
    for (word, gold), ww in zip(words, widths):
        mask = Image.new("L", (w, h), 0)
        ImageDraw.Draw(mask).text((x, m), word, font=fnt, fill=255)
        mask_all.paste(255, (0, 0), mask)
        if gold:
            fill.alpha_composite(_gradient_fill(mask, m + asc * 0.12, m + asc + desc * 0.3, GOLD_STOPS))
        else:
            fill.alpha_composite(_colored(mask, "#FFFFFF"))
        x += ww + space
    shadow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    shadow.putalpha(mask_all.point(lambda v: int(v * 0.85)))
    shadow = shadow.filter(ImageFilter.GaussianBlur(px * 0.09))
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    out.alpha_composite(shadow, (0, int(px * 0.04)))
    out.alpha_composite(fill)
    return out


def _fade(img: Image.Image, a: float) -> Image.Image:
    if a >= 0.999:
        return img
    out = img.copy()
    out.putalpha(img.getchannel("A").point(lambda v: int(v * max(a, 0.0))))
    return out


def hook_cinema_lines(title: str, cw: int) -> list[list[str]]:
    fnt = font("oswald", 700, CINEMA_HOOK_PX)
    lines: list[list[str]] = [[]]
    for w in title.upper().split():
        if lines[-1] and fnt.getlength(" ".join(lines[-1] + [w])) > hook_wrap_w(cw):
            lines.append([w])
        else:
            lines[-1].append(w)
    return [ln for ln in lines if ln]


def render_hook_cinema_frames(title: str, face_y: float | None, caption_y: float, canvas: tuple[int, int],
                              pattern: str, top: float | None = None) -> int:
    """Хук «Кино»: крупный узкий капс без плашек, последнее слово золотое, сверху кадра тёмный градиент.
    Строки выезжают снизу по очереди за полсекунды — кадры в pattern (hook_%03d.png). Возвращает число кадров."""
    CW, CH = canvas
    px = CINEMA_HOOK_PX
    fnt = font("oswald", 700, px)
    lines = hook_cinema_lines(title, CW)
    n = sum(len(ln) for ln in lines)
    k = 0
    tiles = []
    for line in lines:
        tiles.append(_text_layer([(w, gold_word(w, k + j, n)) for j, w in enumerate(line)], fnt, px))
        k += len(line)
    lh = px * 1.02
    block = lh * len(lines)
    # top задан (стрим: хук на игре под стыком) — затемнение начинается чуть выше хука, вебку не трогает
    y0 = 0 if top is None else max(int(top * CH - px * 0.6), 0)
    top = hook_top(block, face_y, caption_y, CH) if top is None else top * CH
    m = int(px * 0.4)
    # затемнение сверху: под текстом и чуть ниже, дальше сходит на нет
    band_h = int(min(CH - y0, top + block + px * 2.4 - y0))
    band = Image.new("RGBA", (CW, CH), (0, 0, 0, 0))
    col = Image.new("L", (1, band_h))
    col.putdata([int(190 * (1 - y / band_h) ** 1.6) for y in range(band_h)])
    band.paste((0, 0, 0, 255), (0, y0, CW, y0 + band_h), col.resize((CW, band_h)))
    for f in range(CINEMA_HOOK_FRAMES):
        t = f / 30
        img = _fade(band, min(1.0, t / 0.3))
        for i, tile in enumerate(tiles):
            p = min(max((t - 0.07 * i) / 0.32, 0.0), 1.0)
            e = 1 - (1 - p) ** 3
            if e <= 0:
                continue
            img.alpha_composite(_fade(tile, e), (int((CW - tile.width) / 2), int(top + i * lh - m + (1 - e) * 30)))
        img.save(pattern % f)
    return CINEMA_HOOK_FRAMES


ENDCARD_PX = 124
ENDCARD_FRAMES = 18  # строки въезжают за 0.6 с, дальше кадр стоит (tpad в render.py)


def endcard_lines(text: str, cw: int) -> tuple[list[list[str]], int]:
    """Строки титра-концовки и размер шрифта: крупно, но не больше четырёх строк в ширину кадра без полей."""
    px = ENDCARD_PX
    while True:
        fnt = font("oswald", 700, px)
        lines: list[list[str]] = [[]]
        for w in text.upper().split():
            if lines[-1] and fnt.getlength(" ".join(lines[-1] + [w])) > cw - 200:
                lines.append([w])
            else:
                lines[-1].append(w)
        lines = [ln for ln in lines if ln]
        if len(lines) <= 4 or px <= 80:
            return lines, px
        px -= 8


def render_endcard_frames(text: str, canvas: tuple[int, int], pattern: str) -> int:
    """Титр-концовка «Кино»: главная мысль клипа крупным капсом по центру, последнее слово — золотом,
    кадр под ним темнеет. Строки въезжают снизу по очереди (кадры в pattern). Возвращает число кадров."""
    CW, CH = canvas
    lines, px = endcard_lines(text, CW)
    fnt = font("oswald", 700, px)
    n = sum(len(ln) for ln in lines)
    tiles, k = [], 0
    for line in lines:
        tiles.append(_text_layer([(w, gold_word(w, k + j, n)) for j, w in enumerate(line)], fnt, px))
        k += len(line)
    lh = px * 1.02
    top = CH * 0.45 - lh * len(lines) / 2
    m = int(px * 0.4)
    # затемнение: к центру плотнее, по краям кадра сходит на нет
    shade = Image.new("L", (CW, CH), 0)
    col = Image.new("L", (1, CH))
    col.putdata([int(150 * max(0.0, 1 - abs(y - CH * 0.45) / (CH * 0.5)) ** 0.8 + 60) for y in range(CH)])
    shade.paste(col.resize((CW, CH)))
    dark = Image.new("RGBA", (CW, CH), (0, 0, 0, 255))
    dark.putalpha(shade)
    for f in range(ENDCARD_FRAMES):
        t = f / 30
        img = _fade(dark, min(1.0, t / 0.35))
        for i, tile in enumerate(tiles):
            p = min(max((t - 0.09 * i) / 0.4, 0.0), 1.0)
            e = 1 - (1 - p) ** 3
            if e <= 0:
                continue
            img.alpha_composite(_fade(tile, e), (int((CW - tile.width) / 2), int(top + i * lh - m + (1 - e) * 40)))
        img.save(pattern % f)
    return ENDCARD_FRAMES


def callout_center(face_y: float | None, caption_y: float) -> float:
    """Где по высоте крупная сумма (доля кадра): под лицом и над субтитрами (то же — в превью)."""
    y = 0.5 if face_y is None else face_y + 0.2
    return min(max(y, 0.45), caption_y - 0.15)


def render_callout_frames(label: str, canvas: tuple[int, int], pattern: str) -> tuple[int, int]:
    """Крупная сумма «Кино» («$30 000»): объёмное золото, выскакивает с перелётом и гаснет за 1.5 с.
    Кадры — полоса во всю ширину высотой 2.2 px текста (pattern % i); возвращает (число кадров, высота полосы)."""
    CW, _ = canvas
    px = CALLOUT_PX
    fnt = font("oswald", 700, px)
    while fnt.getlength(label) > CW - 160 and px > 90:  # длинная подпись — мельче, но в кадре
        px -= 10
        fnt = font("oswald", 700, px)
    asc, desc = fnt.getmetrics()
    m = int(px * 0.35)
    w = int(fnt.getlength(label)) + 2 * m
    h = asc + desc + 2 * m
    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).text((m, m), label, font=fnt, fill=255)
    depth = max(3, int(px * 0.045))
    base = Image.new("RGBA", (w, h + depth), (0, 0, 0, 0))
    shadow = Image.new("RGBA", (w, h + depth), (0, 0, 0, 0))
    shadow.paste((0, 0, 0, 230), (0, depth), mask)
    base.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(px * 0.08)), (0, int(px * 0.05)))
    side = _colored(mask, "#6B3F00")  # «толщина» буквы вниз — объём
    for d in range(depth, 0, -1):
        base.alpha_composite(side, (0, d))
    base.alpha_composite(_gradient_fill(mask, m + asc * 0.1, m + asc + desc * 0.2, GOLD_STOPS))
    strip_h = int(CALLOUT_PX * 2.2)
    for f in range(CALLOUT_FRAMES):
        t = f / 30
        if t < 0.24:  # выскакивает: 0.55 → 1.08 → 1.0
            p = t / 0.24
            sc = 0.55 + 0.53 * math.sin(p / 0.7 * math.pi / 2) if p < 0.7 else 1.08 - 0.08 * (p - 0.7) / 0.3
            a = min(1.0, t / 0.1)
        elif t > 1.2:  # уходит: гаснет и чуть растёт
            p = (t - 1.2) / 0.3
            sc, a = 1.0 + 0.012 * 0.96 + 0.04 * p, 1 - p
        else:
            sc, a = 1.0 + 0.012 * (t - 0.24), 1.0  # медленный «вдох», чтобы не стояло мёртво
        tw, th = max(1, int(base.width * sc)), max(1, int(base.height * sc))
        tile = _fade(base.resize((tw, th), Image.LANCZOS), a)
        frame = Image.new("RGBA", (CW, strip_h), (0, 0, 0, 0))
        frame.alpha_composite(tile, (int((CW - tw) / 2), int((strip_h - th) / 2)))
        frame.save(pattern % f)
    return CALLOUT_FRAMES, strip_h
