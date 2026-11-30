"""Отрисовка заголовка (хука) в PNG с прозрачностью: автоподбор размера, перенос строк,
обводка, градиент, тень/свечение, плашка. PNG потом накладывается ffmpeg-ом."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

from .styles import SubsStyle, TitleStyle

SIZES = {"S": 64, "M": 80, "L": 96, "XL": 118}


def hex_rgb(h: str) -> tuple[int, int, int]:
    h = h.lstrip("#")
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


@lru_cache(maxsize=64)
def _font(path: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(path, size)


@lru_cache(maxsize=32)
def _cmap(path: str) -> frozenset[int]:
    from fontTools.ttLib import TTFont

    try:
        return frozenset(TTFont(path, lazy=True, fontNumber=0).getBestCmap() or {})
    except Exception:
        return frozenset()


def drawable(text: str, font_path: Path) -> str:
    """Убрать символы, которых нет в шрифте (эмодзи и т.п.), — иначе на видео будут «квадратики»."""
    cmap = _cmap(str(font_path))
    if not cmap:
        return text
    out = "".join(ch for ch in text if ch.isspace() or ord(ch) in cmap)
    return " ".join(out.split())


def _wrap(words: list[str], font: ImageFont.FreeTypeFont, max_w: int, stroke: int) -> list[str]:
    lines: list[str] = []
    cur = ""
    for w in words:
        cand = f"{cur} {w}".strip()
        if font.getlength(cand) + stroke * 2 <= max_w or not cur:
            cur = cand
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


def _balance(lines: list[str], font: ImageFont.FreeTypeFont, max_w: int, stroke: int) -> list[str]:
    """Две строки примерно одинаковой длины смотрятся лучше, чем «длинная + огрызок»."""
    if len(lines) != 2:
        return lines
    words = " ".join(lines).split(" ")
    best, best_diff = lines, 1e9
    for i in range(1, len(words)):
        a, b = " ".join(words[:i]), " ".join(words[i:])
        wa, wb = font.getlength(a), font.getlength(b)
        if max(wa, wb) + stroke * 2 <= max_w and abs(wa - wb) < best_diff:
            best, best_diff = [a, b], abs(wa - wb)
    return best


def _tokens(text: str) -> list[str]:
    """Слова; тире и короткие предлоги не остаются в начале/конце строки (неразрывный пробел)."""
    out: list[str] = []
    for w in text.split():
        if out and w in ("—", "–", "-", "|"):
            out[-1] += "\u00a0" + w
        elif out and len(out[-1]) <= 2 and out[-1].isalpha():
            out[-1] += "\u00a0" + w
        else:
            out.append(w)
    return out


def fit_text(text: str, font_path: Path, style: TitleStyle, max_w: int) -> tuple[list[str], int]:
    words = _tokens(text)
    base = SIZES[style.size]
    for size in range(base, 34, -2):
        font = _font(str(font_path), size)
        stroke = round(size * style.stroke)
        lines = _wrap(words, font, max_w, stroke)
        if len(lines) <= style.max_lines and all(font.getlength(ln) + stroke * 2 <= max_w for ln in lines):
            return _balance(lines, font, max_w, stroke), size
    # не влезло даже мелко — обрезаем
    size = 36
    font = _font(str(font_path), size)
    lines = _wrap(words, font, max_w, round(size * style.stroke))[: style.max_lines]
    while lines and font.getlength(lines[-1] + "…") > max_w:
        lines[-1] = lines[-1][:-1]
    lines[-1] = lines[-1].rstrip() + "…"
    return lines, size


def render_title(text: str, font_path: Path, style: TitleStyle, max_w: int = 980) -> Image.Image | None:
    text = drawable(" ".join(text.split()), font_path)
    if not text:
        return None
    if style.uppercase:
        text = text.upper()
    lines, size = fit_text(text, font_path, style, max_w)
    font = _font(str(font_path), size)
    stroke = round(size * style.stroke)
    asc, desc = font.getmetrics()
    line_h = round((asc + desc) * 1.02)
    widths = [font.getlength(ln) for ln in lines]
    text_w = int(max(widths)) + stroke * 2
    text_h = line_h * len(lines) + stroke * 2

    pad_box = round(size * 0.32) if style.box != "none" else 0
    pad = 48 + pad_box  # место под тень и свечение
    W, H = text_w + pad * 2, text_h + pad * 2
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))

    def text_layer(fill, with_stroke: bool) -> Image.Image:
        layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(layer)
        for i, ln in enumerate(lines):
            x = pad + stroke + (text_w - stroke * 2 - widths[i]) / 2
            y = pad + stroke + i * line_h
            d.text((x, y), ln, font=font, fill=fill,
                   stroke_width=stroke if with_stroke else 0,
                   stroke_fill=fill if with_stroke else None)
        return layer

    # плашка
    if style.box != "none":
        r, g, b = hex_rgb(style.box_color)
        box = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        ImageDraw.Draw(box).rounded_rectangle(
            (pad - pad_box, pad - pad_box * 0.7, W - pad + pad_box, H - pad + pad_box * 0.7),
            radius=round(size * 0.45) if style.box == "rounded" else 0,
            fill=(r, g, b, round(255 * style.box_opacity)),
        )
        img.alpha_composite(box)

    # тень / свечение — по силуэту текста с обводкой
    if style.shadow != "none":
        silhouette = text_layer((*hex_rgb(style.shadow_color), 255), True)
        if style.shadow == "soft":
            sh = Image.new("RGBA", (W, H))
            sh.paste(silhouette, (0, round(size * 0.06)))
            sh = sh.filter(ImageFilter.GaussianBlur(size * 0.09))
            sh.putalpha(sh.getchannel("A").point(lambda a: int(a * 0.75)))
            img.alpha_composite(sh)
        elif style.shadow == "hard":
            off = max(3, round(size * 0.07))
            sh = Image.new("RGBA", (W, H))
            sh.paste(silhouette, (round(off * 0.6), off))
            img.alpha_composite(sh)
        else:  # glow
            for radius, k in ((size * 0.35, 1.0), (size * 0.12, 0.9)):
                g = silhouette.filter(ImageFilter.GaussianBlur(radius))
                g.putalpha(g.getchannel("A").point(lambda a, k=k: min(255, int(a * 1.8 * k))))
                img.alpha_composite(g)

    # обводка
    if stroke:
        img.alpha_composite(text_layer((*hex_rgb(style.stroke_color), 255), True))

    # заливка (однотонная или градиент)
    if style.color2:
        mask = text_layer((255, 255, 255, 255), False).getchannel("A")
        top, bot = hex_rgb(style.color), hex_rgb(style.color2)
        grad = Image.new("RGBA", (1, H))
        y0, y1 = pad + stroke, H - pad - stroke
        for y in range(H):
            k = min(1.0, max(0.0, (y - y0) / max(1, y1 - y0)))
            grad.putpixel((0, y), tuple(round(top[i] + (bot[i] - top[i]) * k) for i in range(3)) + (255,))
        grad = grad.resize((W, H))
        grad.putalpha(mask)
        img.alpha_composite(grad)
    else:
        img.alpha_composite(text_layer((*hex_rgb(style.color), 255), False))

    bbox = img.getbbox()
    return img.crop(bbox) if bbox else None


def render_sub_preview(words: list[str], active: int, font_path: Path, s: SubsStyle, scale: float = 1.0) -> Image.Image:
    """Субтитр для карточки стиля (в самом ролике субтитры рисует libass)."""
    size = round(s.size * scale)
    font = _font(str(font_path), size)
    stroke = round(s.stroke * scale * 1.2)
    words = [w.upper() if s.uppercase else w for w in words]
    space = font.getlength(" ")
    ws = [font.getlength(w) for w in words]
    W = int(sum(ws) + space * (len(words) - 1) + stroke * 2 + 20)
    asc, desc = font.getmetrics()
    H = asc + desc + stroke * 2 + 20
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    x = 10 + stroke
    for i, w in enumerate(words):
        col = s.highlight if i == active else s.color
        d.text((x, 10 + stroke), w, font=font, fill=hex_rgb(col), stroke_width=stroke, stroke_fill=hex_rgb(s.stroke_color))
        x += ws[i] + space
    return img
