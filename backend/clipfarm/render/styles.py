"""Стили оформления роликов: заголовок, субтитры, полоса прогресса.

Встроенные пресеты нельзя изменить, но можно скопировать и настроить под себя.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

HexColor = str  # "#RRGGBB"
_HEX = r"^#[0-9A-Fa-f]{6}$"


class TitleStyle(BaseModel):
    font: str = "montserrat_black"
    color: HexColor = Field(default="#FFFFFF", pattern=_HEX)
    color2: HexColor | None = Field(default=None, pattern=_HEX)  # если задан — вертикальный градиент
    stroke_color: HexColor = Field(default="#000000", pattern=_HEX)
    stroke: float = Field(default=0.12, ge=0, le=0.3)  # толщина обводки в долях размера шрифта
    shadow: Literal["none", "soft", "hard", "glow"] = "soft"
    shadow_color: HexColor = Field(default="#000000", pattern=_HEX)
    box: Literal["none", "solid", "rounded"] = "none"
    box_color: HexColor = Field(default="#8B5CF6", pattern=_HEX)
    box_opacity: float = Field(default=0.9, ge=0, le=1)
    uppercase: bool = True
    size: Literal["S", "M", "L", "XL"] = "L"
    max_lines: int = Field(default=2, ge=1, le=3)
    animation: Literal["none", "fade", "pop", "slide"] = "pop"


class SubsStyle(BaseModel):
    enabled: bool = True
    font: str = "montserrat_black"
    size: int = Field(default=78, ge=30, le=160)
    color: HexColor = Field(default="#FFFFFF", pattern=_HEX)
    highlight: HexColor = Field(default="#FFE600", pattern=_HEX)
    stroke_color: HexColor = Field(default="#000000", pattern=_HEX)
    stroke: int = Field(default=6, ge=0, le=20)
    shadow: int = Field(default=2, ge=0, le=10)
    uppercase: bool = True
    words_per_line: int = Field(default=3, ge=1, le=6)
    position: Literal["low", "middle", "high"] = "low"
    animation: Literal["none", "pop"] = "pop"


class Style(BaseModel):
    id: str
    name: str
    description: str = ""
    builtin: bool = False
    title: TitleStyle = Field(default_factory=TitleStyle)
    subs: SubsStyle = Field(default_factory=SubsStyle)
    progress_bar: bool = False
    progress_color: HexColor = Field(default="#8B5CF6", pattern=_HEX)


def _s(id: str, name: str, description: str, title: dict, subs: dict, **kw) -> Style:
    return Style(id=id, name=name, description=description, builtin=True,
                 title=TitleStyle(**title), subs=SubsStyle(**subs), **kw)


BUILTIN_STYLES: list[Style] = [
    _s("hype_yellow", "Жёлтый хайп", "Как в топовых нарезках: жирный жёлтый капс с чёрной обводкой",
       {"font": "nunito_black", "color": "#FFEA00", "stroke": 0.14, "shadow": "hard", "size": "L"},
       {"font": "nunito_black", "color": "#FFFFFF", "highlight": "#FFEA00", "stroke": 7}),
    _s("classic", "Классика Shorts", "Белый Montserrat Black, жёлтая подсветка слова",
       {"font": "montserrat_black", "color": "#FFFFFF", "stroke": 0.12, "shadow": "soft"},
       {"font": "montserrat_black", "highlight": "#FFE600"}),
    _s("beast", "Блогер", "Огромный текст, толстая обводка, зелёная подсветка",
       {"font": "unbounded_black", "color": "#FFFFFF", "stroke": 0.18, "shadow": "hard", "size": "XL"},
       {"font": "unbounded_black", "highlight": "#39FF14", "stroke": 9, "size": 72, "words_per_line": 2}),
    _s("neon", "Неон", "Светящийся бирюзовый текст и розовая подсветка",
       {"font": "exo2_black", "color": "#22F3FF", "stroke": 0.05, "stroke_color": "#012A36", "shadow": "glow",
        "shadow_color": "#00E5FF"},
       {"font": "exo2_black", "color": "#E0FBFF", "highlight": "#FF3DCB", "stroke": 4, "stroke_color": "#0A0A2A"},
       progress_bar=True, progress_color="#22F3FF"),
    _s("plate", "Плашка", "Белый текст на фиолетовой плашке со скруглением",
       {"font": "montserrat_xbold", "color": "#FFFFFF", "stroke": 0, "shadow": "none", "box": "rounded",
        "box_color": "#7C3AED", "uppercase": False, "size": "M"},
       {"font": "montserrat_xbold", "highlight": "#C4B5FD", "uppercase": False}),
    _s("fire", "Огонь", "Градиент от жёлтого к красному — для эпичных моментов",
       {"font": "russo_one", "color": "#FFE259", "color2": "#FF3D00", "stroke": 0.1, "shadow": "hard"},
       {"font": "russo_one", "highlight": "#FF7A00"}),
    _s("comic", "Комикс", "Плотный комикс-шрифт, белый с красной подсветкой",
       {"font": "dela_gothic", "color": "#FFFFFF", "stroke": 0.13, "shadow": "hard", "shadow_color": "#E11D48"},
       {"font": "dela_gothic", "highlight": "#FF2E4D", "size": 70}),
    _s("minimal", "Минимал", "Аккуратный белый текст с мягкой тенью без обводки",
       {"font": "montserrat_xbold", "color": "#FFFFFF", "stroke": 0, "shadow": "soft", "uppercase": False, "size": "M"},
       {"font": "montserrat_xbold", "highlight": "#93C5FD", "stroke": 3, "uppercase": False, "words_per_line": 4}),
    _s("retro", "Ретро-игра", "Пиксельный шрифт в стиле 8-бит",
       {"font": "press_start", "color": "#FFFFFF", "stroke": 0.16, "shadow": "hard", "shadow_color": "#7C3AED", "size": "M"},
       {"font": "press_start", "size": 52, "highlight": "#4ADE80", "words_per_line": 2},
       progress_bar=True, progress_color="#4ADE80"),
]


def builtin(style_id: str) -> Style | None:
    return next((s for s in BUILTIN_STYLES if s.id == style_id), None)
