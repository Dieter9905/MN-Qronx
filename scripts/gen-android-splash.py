# Vẽ lại splash.png của Capacitor Android — bỏ nền trắng mặc định, đổi
# thành Porcelain phẳng (khớp bg_splash cũ + luật "không gradient") với icon
# phòng căn giữa. Dùng cùng hình học với gen-android-launcher-icons.py.
#
# Chạy: python scripts/gen-android-splash.py

import glob
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
RES = ROOT / "android/app/src/main/res"

SCALE = 4
CANVAS = 512 * SCALE
PORCELAIN = (255, 246, 236)
ACORN = (108, 82, 54)
OAT = (234, 220, 199)
BELL = (226, 176, 92)
INK = (35, 28, 21)


def pt(x, y):
    return (x * SCALE, y * SCALE)


def draw_art(d):
    def thick_line(p1, p2, width, color):
        d.line([pt(*p1), pt(*p2)], fill=color, width=width * SCALE)
        r = (width * SCALE) / 2
        for p in (p1, p2):
            x, y = pt(*p)
            d.ellipse([x - r, y - r, x + r, y + r], fill=color)

    for cx, cy in [(164, 120), (348, 120)]:
        x, y = pt(cx, cy)
        r = 34 * SCALE
        d.ellipse([x - r, y - r, x + r, y + r], fill=BELL)
    thick_line((322, 336), (398, 418), 34, ACORN)
    cx, cy = pt(256, 268)
    r = 148 * SCALE
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=OAT, outline=ACORN, width=26 * SCALE)
    thick_line((256, 268), (210, 206), 18, ACORN)
    thick_line((256, 268), (322, 186), 14, ACORN)
    x, y = pt(256, 268)
    pr = 12 * SCALE
    d.ellipse([x - pr, y - pr, x + pr, y + pr], fill=INK)


def main():
    icon = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    draw_art(ImageDraw.Draw(icon))
    icon = icon.resize((512, 512), Image.LANCZOS)

    for f in glob.glob(str(RES / "drawable*/splash.png")):
        im = Image.open(f)
        w, h = im.size
        out = Image.new("RGB", (w, h), PORCELAIN)
        side = round(min(w, h) * 0.38)
        ic = icon.resize((side, side), Image.LANCZOS)
        out.paste(ic, ((w - side) // 2, (h - side) // 2), ic)
        out.save(f)
        print("updated", f)


if __name__ == "__main__":
    main()
