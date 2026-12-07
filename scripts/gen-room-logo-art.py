# Vẽ icon "đồng hồ báo thức + Q" của thế giới phòng (Porcelain/Acorn/Oat/Bell,
# phẳng, không gradient/glow) trực tiếp bằng PIL ở độ phân giải cao rồi downsize
# — tránh JPEG round-trip qua trình duyệt nên màu nền hoàn toàn phẳng (không
# seam khi ghép icon-maskable).
#
# Chạy: python scripts/gen-room-logo-art.py <out.png>

import sys
from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("master-512.png")

SCALE = 4
S = 512 * SCALE


def pt(x, y):
    return (x * SCALE, y * SCALE)


def main() -> None:
    img = Image.new("RGB", (S, S), (255, 246, 236))  # Porcelain
    d = ImageDraw.Draw(img)

    def thick_line(p1, p2, width, color):
        d.line([pt(*p1), pt(*p2)], fill=color, width=width * SCALE)
        r = (width * SCALE) / 2
        for p in (p1, p2):
            cx, cy = pt(*p)
            d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=color)

    # tai chuông báo thức (Bell)
    for cx, cy in [(164, 120), (348, 120)]:
        x, y = pt(cx, cy)
        r = 34 * SCALE
        d.ellipse([x - r, y - r, x + r, y + r], fill=(226, 176, 92))

    # đuôi chữ Q (Acorn)
    thick_line((322, 336), (398, 418), 34, (108, 82, 54))

    # vành đồng hồ (Oat mặt + viền Acorn)
    cx, cy, r = pt(256, 268)[0], pt(256, 268)[1], 148 * SCALE
    ring_w = 26 * SCALE
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(234, 220, 199),
              outline=(108, 82, 54), width=ring_w)

    # kim giờ / phút (Acorn)
    thick_line((256, 268), (210, 206), 18, (108, 82, 54))
    thick_line((256, 268), (322, 186), 14, (108, 82, 54))

    # tâm kim (Ink)
    x, y = pt(256, 268)
    pr = 12 * SCALE
    d.ellipse([x - pr, y - pr, x + pr, y + pr], fill=(35, 28, 21))

    img = img.resize((512, 512), Image.LANCZOS)
    img.save(OUT)
    print("saved", OUT)


if __name__ == "__main__":
    main()
