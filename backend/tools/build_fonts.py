"""Сборка встроенных шрифтов Clip Farm (запускается разработчиком, не при работе приложения).

Источник — Google Fonts (лицензия SIL OFL 1.1, разрешает распространение).
Вариативные шрифты превращаются в статические начертания (Black/Bold), чтобы одинаково
работать и в PIL (заголовки, баннеры), и в libass (субтитры ffmpeg).

    python tools/build_fonts.py <папка с исходными ttf> clipfarm/assets/fonts
"""

import sys
from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

# (исходный файл, итоговое семейство, значения осей)
FONTS = [
    ("Montserrat[wght].ttf", "Montserrat Black", {"wght": 900}),
    ("Montserrat[wght].ttf", "Montserrat ExtraBold", {"wght": 800}),
    ("Nunito[wght].ttf", "Nunito Black", {"wght": 1000}),
    ("Oswald[wght].ttf", "Oswald Bold", {"wght": 700}),
    ("Unbounded[wght].ttf", "Unbounded Black", {"wght": 900}),
    ("Exo2[wght].ttf", "Exo 2 Black", {"wght": 900}),
    ("Comfortaa[wght].ttf", "Comfortaa Bold", {"wght": 700}),
    ("RussoOne-Regular.ttf", "Russo One", None),
    ("DelaGothicOne-Regular.ttf", "Dela Gothic One", None),
    ("PressStart2P-Regular.ttf", "Press Start 2P", None),
    ("RubikMonoOne-Regular.ttf", "Rubik Mono One", None),
    ("Lobster-Regular.ttf", "Lobster", None),
    ("RuslanDisplay-Regular.ttf", "Ruslan Display", None),
]


def rename(font: TTFont, family: str) -> None:
    ps = family.replace(" ", "") + "-Regular"
    name = font["name"]
    for rec in list(name.names):
        if rec.nameID in (16, 17, 21, 22, 25):
            name.removeNames(nameID=rec.nameID)
    for nid, val in ((1, family), (2, "Regular"), (3, ps), (4, family), (6, ps)):
        name.setName(val, nid, 3, 1, 0x409)
        name.setName(val, nid, 1, 0, 0)
    if "OS/2" in font:
        font["OS/2"].usWeightClass = 400  # для libass это «обычное» начертание своего семейства
        font["OS/2"].fsSelection = (font["OS/2"].fsSelection & ~0b1100001) | 0b1000000  # REGULAR
    if "head" in font:
        font["head"].macStyle = 0


def main(src: Path, dst: Path) -> None:
    dst.mkdir(parents=True, exist_ok=True)
    for file, family, axes in FONTS:
        f = TTFont(src / file)
        if axes:
            f = instantiateVariableFont(f, axes)
        rename(f, family)
        out = dst / (family.replace(" ", "") + ".ttf")
        f.save(out)
        print(f"{out.name}: {out.stat().st_size // 1024} КБ")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
