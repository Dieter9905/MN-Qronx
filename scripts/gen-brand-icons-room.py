# Sinh bộ icon MN-Qronx từ logo "phòng giấy ấm" mới (clock+Q phẳng, không
# gradient/glow — khớp DESIGN.md). Khác gen-brand-icons.py cũ (autodetect khối
# glow trên nền tối): script này nhận thẳng 1 PNG vuông đã vẽ sẵn nền+icon,
# không bbox-crop, chỉ bo góc + resize mỗi size.
#
# Chạy: python scripts/gen-brand-icons-room.py <master-512.png>

import sys
from pathlib import Path

from PIL import Image, ImageDraw

SRC = Path(sys.argv[1])
ROOT = Path(__file__).resolve().parent.parent

BRAND = ROOT / "assets/brand"
EXT_ICONS = ROOT / "extension/icons"
EXT_STORE = ROOT / "extension/store"
WEB_ICONS = ROOT / "public/icons"
DESKTOP_ASSETS = ROOT / "desktop/MN-Qronx.Window/Assets"

RADIUS_RATIO = 0.2


def rounded_mask(size: int, ratio: float = RADIUS_RATIO) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(mask)
    d.rounded_rectangle([0, 0, size - 1, size - 1], radius=int(size * ratio), fill=255)
    return mask


def to_icon(master: Image.Image, size: int) -> Image.Image:
    icon = master.resize((size, size), Image.LANCZOS).convert("RGBA")
    icon.putalpha(rounded_mask(size))
    return icon


def main() -> None:
    master = Image.open(SRC).convert("RGB").resize((512, 512), Image.LANCZOS)
    BG = master.getpixel((2, 2))  # Porcelain thật của master — tránh seam màu do nén JPEG

    BRAND.mkdir(parents=True, exist_ok=True)
    master.save(BRAND / "logo-original.png")
    to_icon(master, 512).save(BRAND / "logo-512.png")

    for s in (16, 32, 48, 128):
        to_icon(master, s).save(EXT_ICONS / f"icon{s}.png")
    to_icon(master, 128).save(EXT_STORE / "store-icon-128.png")

    WEB_ICONS.mkdir(parents=True, exist_ok=True)
    to_icon(master, 192).save(WEB_ICONS / "icon-192.png")
    (WEB_ICONS / "icon-512.png").unlink(missing_ok=True)
    to_icon(master, 512).save(WEB_ICONS / "icon-512.png")
    to_icon(master, 180).save(WEB_ICONS / "apple-touch-icon.png")

    # maskable: nền Porcelain đặc + icon 76% giữa (an toàn vùng tròn 80%)
    maskable = Image.new("RGB", (512, 512), BG)
    inner = master.resize((384, 384), Image.LANCZOS)
    maskable.paste(inner, (64, 64))
    maskable.save(WEB_ICONS / "icon-maskable-512.png")

    import base64
    import io

    buf = io.BytesIO()
    to_icon(master, 128).save(buf, format="PNG")
    b64 = base64.b64encode(buf.getvalue()).decode()
    (ROOT / "public/favicon.svg").write_text(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">'
        '<image width="128" height="128" href="data:image/png;base64,'
        + b64 + '"/></svg>',
        encoding="utf-8",
    )

    DESKTOP_ASSETS.mkdir(parents=True, exist_ok=True)
    ico_sizes = [16, 24, 32, 48, 64, 128, 256]
    imgs = [to_icon(master, s) for s in ico_sizes]
    imgs[-1].save(DESKTOP_ASSETS / "logo.ico", format="ICO", sizes=[(s, s) for s in ico_sizes])

    msix = DESKTOP_ASSETS / "Manifest"
    msix.mkdir(parents=True, exist_ok=True)

    def save_scale(name: str, base: int, scales=(100, 125, 150, 200)) -> None:
        for s in scales:
            to_icon(master, round(base * s / 100)).save(msix / f"{name}.scale-{s}.png")

    save_scale("Square44x44Logo", 44)
    save_scale("Square150x150Logo", 150)
    save_scale("StoreLogo", 50)
    for s in [16, 20, 24, 30, 32, 36, 48, 60, 64, 72, 80, 96, 256]:
        to_icon(master, s).save(msix / f"Square44x44Logo.targetsize-{s}.png")
        to_icon(master, s).save(msix / f"Square44x44Logo.targetsize-{s}_altform-unplated.png")
    for w, h, sc in ((620, 300, 100), (775, 375, 125), (930, 450, 150), (1240, 600, 200)):
        splash = Image.new("RGB", (w, h), BG)
        iconside = round(h * 0.55)
        ic = to_icon(master, iconside)
        splash.paste(ic, (round(w / 2 - iconside / 2), round(h / 2 - iconside / 2)), ic)
        splash.save(msix / f"SplashScreen.scale-{sc}.png")

    print("OK — da sinh icon logo phong moi tu", SRC.name)


if __name__ == "__main__":
    main()
