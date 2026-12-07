# Sinh icon launcher Android từ cùng mark "đồng hồ báo thức + Q" của web
# (xem scripts/gen-room-logo-art.py) — vẽ thẳng bằng PIL ở độ phân giải cao,
# không qua trình duyệt. Sinh cả icon legacy (vuông + tròn) lẫn icon
# adaptive (foreground trong suốt + nền phẳng Porcelain riêng).
#
# Chạy: python scripts/gen-android-launcher-icons.py
# (đường dẫn output cố định trỏ vào android/app/src/main/res/)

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

LEGACY_SIZES = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
FOREGROUND_SIZES = {"mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}


def pt(x, y):
    return (x * SCALE, y * SCALE)


def draw_art(d, cx_shift=0, cy_shift=0):
    """Vẽ đúng hình học của scripts/gen-room-logo-art.py (toạ độ viewBox 512)."""

    def thick_line(p1, p2, width, color):
        p1 = (p1[0] + cx_shift, p1[1] + cy_shift)
        p2 = (p2[0] + cx_shift, p2[1] + cy_shift)
        d.line([pt(*p1), pt(*p2)], fill=color, width=width * SCALE)
        r = (width * SCALE) / 2
        for p in (p1, p2):
            x, y = pt(*p)
            d.ellipse([x - r, y - r, x + r, y + r], fill=color)

    for cx, cy in [(164, 120), (348, 120)]:
        x, y = pt(cx + cx_shift, cy + cy_shift)
        r = 34 * SCALE
        d.ellipse([x - r, y - r, x + r, y + r], fill=BELL)

    thick_line((322, 336), (398, 418), 34, ACORN)

    cx, cy = pt(256 + cx_shift, 268 + cy_shift)
    r = 148 * SCALE
    ring_w = 26 * SCALE
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=OAT, outline=ACORN, width=ring_w)

    thick_line((256, 268), (210, 206), 18, ACORN)
    thick_line((256, 268), (322, 186), 14, ACORN)

    x, y = pt(256 + cx_shift, 268 + cy_shift)
    pr = 12 * SCALE
    d.ellipse([x - pr, y - pr, x + pr, y + pr], fill=INK)


def rounded_mask(size, ratio=0.2):
    mask = Image.new("L", (size, size), 0)
    dm = ImageDraw.Draw(mask)
    dm.rounded_rectangle([0, 0, size - 1, size - 1], radius=int(size * ratio), fill=255)
    return mask


def circle_mask(size):
    mask = Image.new("L", (size, size), 0)
    dm = ImageDraw.Draw(mask)
    dm.ellipse([0, 0, size - 1, size - 1], fill=255)
    return mask


def main():
    # Master vuông: nền Porcelain đặc + icon, giống hệt web.
    master = Image.new("RGB", (CANVAS, CANVAS), PORCELAIN)
    draw_art(ImageDraw.Draw(master))
    master = master.resize((512, 512), Image.LANCZOS)

    # Foreground adaptive-icon: nền trong suốt, icon thu nhỏ ~68% + canh giữa
    # để nằm trong safe-zone hình tròn 66% mà Android có thể mask.
    fg = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    fg_draw = ImageDraw.Draw(fg)
    # Vẽ art ở toạ độ gốc rồi crop+resize lại thay vì scale toạ độ tay —
    # đơn giản & chắc chắn tỉ lệ đúng.
    draw_art(fg_draw)
    fg = fg.resize((512, 512), Image.LANCZOS)
    # Thu nhỏ quanh tâm hình học của art (~(255,255)) về còn 68% rồi dán giữa
    # khung 512 trong suốt — co đều safe cho adaptive icon.
    inner = fg.resize((round(512 * 0.68), round(512 * 0.68)), Image.LANCZOS)
    fg_safe = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
    off = (512 - inner.width) // 2
    fg_safe.paste(inner, (off, off), inner)

    # ── Legacy icons (vuông bo góc + tròn) theo từng mật độ ──
    for density, size in LEGACY_SIZES.items():
        square = master.resize((size, size), Image.LANCZOS).convert("RGBA")
        square.putalpha(rounded_mask(size))
        square.save(RES / f"mipmap-{density}/ic_launcher.png")

        round_icon = master.resize((size, size), Image.LANCZOS).convert("RGBA")
        round_icon.putalpha(circle_mask(size))
        round_icon.save(RES / f"mipmap-{density}/ic_launcher_round.png")

    # ── Adaptive-icon foreground theo từng mật độ ──
    for density, size in FOREGROUND_SIZES.items():
        out = fg_safe.resize((size, size), Image.LANCZOS)
        out.save(RES / f"mipmap-{density}/ic_launcher_foreground.png")

    print("OK — da sinh icon launcher Android (legacy + adaptive foreground)")


if __name__ == "__main__":
    main()
