"""Шрифты: встроенные (Google Fonts, OFL) + загруженные пользователем (TTF/OTF)."""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

from fontTools.ttLib import TTFont

BUILTIN_DIR = Path(__file__).resolve().parent.parent / "assets" / "fonts"

# id → (файл, семейство, подпись в интерфейсе)
BUILTIN: dict[str, tuple[str, str, str]] = {
    "montserrat_black": ("MontserratBlack.ttf", "Montserrat Black", "Montserrat Black — классика Shorts"),
    "montserrat_xbold": ("MontserratExtraBold.ttf", "Montserrat ExtraBold", "Montserrat ExtraBold"),
    "nunito_black": ("NunitoBlack.ttf", "Nunito Black", "Nunito Black — округлый, жирный"),
    "russo_one": ("RussoOne.ttf", "Russo One", "Russo One — игровой"),
    "unbounded_black": ("UnboundedBlack.ttf", "Unbounded Black", "Unbounded Black — широкий"),
    "oswald_bold": ("OswaldBold.ttf", "Oswald Bold", "Oswald Bold — узкий"),
    "exo2_black": ("Exo2Black.ttf", "Exo 2 Black", "Exo 2 Black — техно"),
    "dela_gothic": ("DelaGothicOne.ttf", "Dela Gothic One", "Dela Gothic One — комикс"),
    "rubik_mono": ("RubikMonoOne.ttf", "Rubik Mono One", "Rubik Mono One — плакат"),
    "press_start": ("PressStart2P.ttf", "Press Start 2P", "Press Start 2P — пиксели"),
    "comfortaa_bold": ("ComfortaaBold.ttf", "Comfortaa Bold", "Comfortaa Bold — мягкий"),
    "lobster": ("Lobster.ttf", "Lobster", "Lobster — рукописный"),
    "ruslan": ("RuslanDisplay.ttf", "Ruslan Display", "Ruslan Display — славянский"),
}


@dataclass(frozen=True)
class FontInfo:
    id: str
    family: str
    label: str
    path: Path
    builtin: bool


def user_dir(data_root: Path) -> Path:
    d = data_root / "fonts"
    d.mkdir(parents=True, exist_ok=True)
    return d


def family_of(path: Path) -> str:
    f = TTFont(path, lazy=True, fontNumber=0)
    name = f["name"]
    fam = name.getDebugName(16) or name.getDebugName(1) or path.stem
    sub = name.getDebugName(17) or name.getDebugName(2) or ""
    if sub and sub.lower() not in ("regular", "normal", "book"):
        return f"{fam} {sub}"  # для подписи; libass ищет по name ID 1/4
    return fam


def list_fonts(data_root: Path) -> list[FontInfo]:
    out = [FontInfo(fid, fam, label, BUILTIN_DIR / file, True) for fid, (file, fam, label) in BUILTIN.items()]
    for p in sorted(user_dir(data_root).glob("*")):
        if p.suffix.lower() in (".ttf", ".otf"):
            try:
                fam = family_of(p)
            except Exception:  # битый файл — пропускаем
                continue
            out.append(FontInfo(f"user:{p.name}", fam, f"{fam} (ваш)", p, False))
    return out


def resolve(font_id: str, data_root: Path) -> FontInfo:
    for f in list_fonts(data_root):
        if f.id == font_id:
            return f
    fid = "montserrat_black"
    file, fam, label = BUILTIN[fid]
    return FontInfo(fid, fam, label, BUILTIN_DIR / file, True)


def libass_family(path: Path) -> str:
    """Имя, по которому libass найдёт шрифт в fontsdir (name ID 1)."""
    f = TTFont(path, lazy=True, fontNumber=0)
    return f["name"].getDebugName(1) or path.stem


def safe_font_name(name: str) -> str:
    stem = re.sub(r"[^\w\-. ]+", "_", Path(name).stem).strip(" .") or "font"
    return stem[:60] + Path(name).suffix.lower()
