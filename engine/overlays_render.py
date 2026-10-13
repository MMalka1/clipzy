"""Элементы поверх видео (overlays): надписи четырёх видов, эмодзи и стрелка — по PNG на элемент.

Размеры — в пикселях кадра с короткой стороной 1080, как у субтитров: в 9:16, 16:9 и 1:1 элемент одного размера.
При scale = 1 текст — 64 px (строка не шире 13 em, дальше перенос по словам), эмодзи — 150 px, стрелка — 300 px
в длину. x, y — центр элемента в долях кадра; rotate — градусы по часовой стрелке, как CSS rotate().
Превью (сайт) рисует по тем же числам — в долях ширины кадра.

color — цвет элемента (#RRGGBB); None — акцент клипа (accent), а без него фирменный жёлтый #FFD60A:
  plate   — плашка этого цвета, текст чёрный или белый (по яркости плашки, как ink_for у субтитров);
  sticker — буквы этого цвета в толстой белой обводке и с тенью — как вырезанная наклейка (шрифт Unbounded);
  outline — буквы этого цвета с чёрной обводкой;
  marker  — маркер этого цвета под каждой строкой (наклон −2°), текст чёрный или белый;
  emoji   — цветной эмодзи тем же шрифтом, что в субтитрах (цвет не нужен);
  arrow   — стрелка «от руки» этого цвета с тёмной обводкой; при rotate = 0 смотрит вправо.
"""

import math
import re

from PIL import Image, ImageDraw, ImageFilter

from captions_render import draw_emoji, font, hex_rgba, ink_for

TEXT_PX = 64
EMOJI_PX = 150
ARROW_LEN = 300
WRAP_EM = 13
LINE = 1.18  # шаг строк, em
DEFAULT_ACCENT = "#FFD60A"
# Рисуем крупнее и уменьшаем: у Pillow линии и скругления без сглаживания, так края ровные. Крупному элементу хватает ×2:
# с ×3 надпись в размере 3 рисовалась бы на холсте в десятки мегапикселей — почти 2 с на элемент вместо ~0.3
SS_SMALL, SS_LARGE = 3, 2
HEX = re.compile(r"^#[0-9A-Fa-f]{6}$")


def color_of(ov: dict, accent: str | None) -> str:
    c = ov.get("color")
    if isinstance(c, str) and HEX.match(c):
        return c
    return accent if isinstance(accent, str) and HEX.match(accent) else DEFAULT_ACCENT


def _wrap(text: str, fnt, max_w: float) -> list[str]:
    """По словам, как перенос в CSS; перевод строки — новая строка. Слово длиннее строки не режем."""
    lines = []
    for para in text.split("\n"):
        cur = ""
        for w in para.split():
            test = (cur + " " + w).strip()
            if cur and fnt.getlength(test) > max_w:
                lines.append(cur)
                cur = w
            else:
                cur = test
        if cur:
            lines.append(cur)
    return lines


def _paste(dst: Image.Image, src: Image.Image, x: int, y: int):
    """alpha_composite с обрезкой по краям (Pillow не принимает отрицательный сдвиг)."""
    sx, sy = max(0, -x), max(0, -y)
    w, h = min(src.width - sx, dst.width - max(0, x)), min(src.height - sy, dst.height - max(0, y))
    if w > 0 and h > 0:
        dst.alpha_composite(src, (max(0, x), max(0, y)), (sx, sy, sx + w, sy + h))


def _shadow(mask: Image.Image, blur: float, alpha: int, dx: float, dy: float) -> Image.Image:
    """Мягкая тень по маске: чёрная, со сдвигом и размытием (px). Размываем вчетверо уменьшенную маску — тень мягкая,
    разницы не видно, а на крупной надписи это в десятки раз быстрее."""
    a = mask.point(lambda v: v * alpha // 255)
    if blur > 0:
        k = 4 if blur >= 8 else 1
        small = a.resize((max(1, a.width // k), max(1, a.height // k)), Image.BILINEAR) if k > 1 else a
        a = small.filter(ImageFilter.GaussianBlur(blur / k)).resize(a.size, Image.BILINEAR)
    layer = Image.new("RGBA", mask.size, (0, 0, 0, 0))
    layer.putalpha(a)
    out = Image.new("RGBA", mask.size, (0, 0, 0, 0))
    out.alpha_composite(layer, (round(dx), round(dy)))
    return out


def _text(text: str, style: str, px: int, color: str) -> Image.Image | None:
    """Надпись (px — кегль уже с запасом на сглаживание). Холст симметричен вокруг центра блока строк: при повороте и в кадре
    центр элемента — центр картинки."""
    sticker = style == "sticker"
    fnt = font("unbounded" if sticker else "onest", 800, round(px * (0.9 if sticker else 1)))
    lines = _wrap(text, fnt, WRAP_EM * px)
    if not lines:
        return None
    lh = LINE * px
    widths = [fnt.getlength(s) for s in lines]
    bw, bh = max(widths), lh * len(lines)
    pad_x, pad_y = (0.5 * px, 0.28 * px) if style == "plate" else (0.3 * px, 0.12 * px)
    m = round(px * 0.5)  # поля под обводку, тень и маркер (поворот холст расширит сам)
    cw, ch = round(bw + 2 * pad_x + 2 * m), round(bh + 2 * pad_y + 2 * m)
    img = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
    cx, top = cw / 2, (ch - bh) / 2
    centers = [top + lh * (i + 0.5) for i in range(len(lines))]
    ink = ink_for(color)

    if style == "plate":
        box = (cx - bw / 2 - pad_x, top - pad_y, cx + bw / 2 + pad_x, top + bh + pad_y)
        mask = Image.new("L", img.size, 0)
        ImageDraw.Draw(mask).rounded_rectangle(box, radius=0.36 * px, fill=255)
        img.alpha_composite(_shadow(mask, 0.25 * px, 110, 0, 0.08 * px))
        ImageDraw.Draw(img).rounded_rectangle(box, radius=0.36 * px, fill=hex_rgba(color))
        fill, stroke, stroke_c = hex_rgba(ink), 0, None
    elif style == "marker":
        for s, w, y in zip(lines, widths, centers):
            # Полоса маркера — своей картинкой размером с неё (поворачивать весь холст на каждую строку — долго)
            bw_, bh_ = w + 0.44 * px, 0.92 * px
            band = Image.new("RGBA", (math.ceil(bw_) + 2, math.ceil(bh_) + 2), (0, 0, 0, 0))
            ImageDraw.Draw(band).rounded_rectangle((1, 1, 1 + bw_, 1 + bh_), radius=0.22 * px, fill=hex_rgba(color))
            band = band.rotate(2, resample=Image.BICUBIC, expand=True)  # как rotate(-2deg) в CSS
            # центр полосы — на 0.04 em ниже центра строки (−0.42…+0.5 em)
            _paste(img, band, round(cx - band.width / 2), round(y + 0.04 * px - band.height / 2))
        fill, stroke, stroke_c = hex_rgba(ink), 0, None
    elif sticker:
        stroke = max(1, round(0.16 * px))
        mask = Image.new("L", img.size, 0)
        md = ImageDraw.Draw(mask)
        for s, y in zip(lines, centers):
            md.text((cx, y), s, font=fnt, fill=255, anchor="mm", stroke_width=stroke)
        img.alpha_composite(_shadow(mask, 0.12 * px, 150, 0.05 * px, 0.08 * px))
        fill, stroke_c = hex_rgba(color), (255, 255, 255, 255)
    else:  # outline
        stroke = max(1, round(0.1 * px))
        mask = Image.new("L", img.size, 0)
        md = ImageDraw.Draw(mask)
        for s, y in zip(lines, centers):
            md.text((cx, y), s, font=fnt, fill=255, anchor="mm", stroke_width=stroke)
        img.alpha_composite(_shadow(mask, 0.2 * px, 110, 0, 0.05 * px))
        fill, stroke_c = hex_rgba(color), (0, 0, 0, 255)

    d = ImageDraw.Draw(img)
    for s, y in zip(lines, centers):
        d.text((cx, y), s, font=fnt, fill=fill, anchor="mm", stroke_width=stroke, stroke_fill=stroke_c)
    return img


def _emoji(text: str, px: int) -> Image.Image | None:
    """Эмодзи (px — уже с запасом на сглаживание); картинка — ровно вокруг знака, центр знака — центр картинки."""
    tile = Image.new("RGBA", (px * 2, px * 2), (0, 0, 0, 0))
    draw_emoji(tile, px, round(px * 1.5), text.strip(), px)
    box = tile.getchannel("A").getbbox()
    if not box:
        return None  # нет цветного шрифта эмодзи или знак не нарисовался
    return tile.crop(box)


def _arrow(length: int, color: str) -> Image.Image:
    """Стрелка «от руки»: древко — пологая дуга (квадратичная кривая), наконечник — два штриха по касательной.
    length — длина с запасом на сглаживание. Центр картинки — середина между хвостом и остриём."""
    L = float(length)
    w = max(3.0, 0.06 * L)  # толщина штриха
    rim = max(2.0, 0.018 * L)  # тёмная обводка, чтобы стрелка читалась на любом кадре
    m = w + 2 * rim + 4  # дуга и наконечник — в пределах ±0.2 длины по вертикали, плюс толщина штриха
    size = (round(L + 2 * m), round(L * 0.44 + 2 * m))
    cx, cy = size[0] / 2, size[1] / 2
    p0, p1, p2 = (cx - L / 2, cy + 0.06 * L), (cx - 0.05 * L, cy - 0.16 * L), (cx + L / 2, cy)
    shaft = [((1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t * t * p2[0],
              (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t * t * p2[1]) for t in (i / 40 for i in range(41))]
    ang = math.atan2(p2[1] - p1[1], p2[0] - p1[0])  # направление острия — касательная в конце дуги
    head = 0.3 * L
    wings = [[(p2[0] - head * math.cos(ang + s * math.radians(30)), p2[1] - head * math.sin(ang + s * math.radians(30))), p2]
             for s in (-1, 1)]
    img = Image.new("RGBA", size, (0, 0, 0, 0))
    d = ImageDraw.Draw(img)  # рисует поверх, не смешивая: сначала обводка, потом цвет — цвет её и закрывает
    for width, fill in ((w + 2 * rim, (17, 17, 17, 210)), (w, hex_rgba(color))):
        for pts in [shaft] + wings:
            d.line(pts, fill=fill, width=round(width), joint="curve")
            for x, y in (pts[0], pts[-1]):  # круглые концы штрихов
                d.ellipse((x - width / 2, y - width / 2, x + width / 2, y + width / 2), fill=fill)
    return img


def _trim(img: Image.Image, step: int) -> Image.Image | None:
    """Пустые поля долой — симметрично вокруг центра (центр картинки остаётся центром элемента), стороны кратны step
    (чтобы уменьшение в step раз было ровным). None — картинка пустая."""
    box = img.getchannel("A").getbbox()
    if not box:
        return None
    hx = max(img.width / 2 - box[0], box[2] - img.width / 2)
    hy = max(img.height / 2 - box[1], box[3] - img.height / 2)
    hx, hy = math.ceil(hx / step) * step + step, math.ceil(hy / step) * step + step
    return img.crop((round(img.width / 2 - hx), round(img.height / 2 - hy), round(img.width / 2 + hx), round(img.height / 2 + hy)))


def render_overlay(ov: dict, canvas: tuple[int, int], accent: str | None = None):
    """PNG элемента и левый верхний угол в кадре canvas: (картинка, x, y). None — рисовать нечего
    (пустая надпись, нет шрифта эмодзи)."""
    ow, oh = canvas
    scale = min(max(float(ov.get("scale") or 1.0), 0.3), 3.0)
    kind = ov.get("kind")
    color = color_of(ov, accent)
    SS = SS_SMALL if scale <= 1.2 else SS_LARGE
    if kind == "emoji":
        img = _emoji(str(ov.get("text") or ""), round(EMOJI_PX * scale * SS))
    elif kind == "arrow":
        img = _arrow(round(ARROW_LEN * scale * SS), color)
    else:
        style = ov.get("style") if ov.get("style") in ("plate", "sticker", "outline", "marker") else "plate"
        img = _text(str(ov.get("text") or "").strip(), style, round(TEXT_PX * scale * SS), color)
    img = _trim(img, SS) if img is not None else None
    if img is None:
        return None
    img = img.resize((max(1, img.width // SS), max(1, img.height // SS)), Image.LANCZOS)
    rot = min(max(float(ov.get("rotate") or 0.0), -45.0), 45.0)
    if rot:
        # Поворачиваем уже уменьшенную картинку: края сглажены, а пикселей вчетверо-вдевятеро меньше
        img = _trim(img.rotate(-rot, resample=Image.BICUBIC, expand=True), 1)  # Pillow крутит против часовой
        if img is None:
            return None
    cx = min(max(float(ov.get("x", 0.5)), 0.0), 1.0) * ow
    cy = min(max(float(ov.get("y", 0.5)), 0.0), 1.0) * oh
    return img, round(cx - img.width / 2), round(cy - img.height / 2)
