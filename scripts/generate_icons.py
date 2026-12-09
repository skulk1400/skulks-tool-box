#!/usr/bin/env python3
"""Regenerate STB web, Android launcher and splash rasters from the geometric mark.

Usage (optional; generated PNGs are already committed):
    python scripts/generate_icons.py --accent "#f2a900"

Requires Pillow (`python -m pip install pillow`).
"""
from __future__ import annotations

import argparse
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
DARK = "#11161b"
TILE = "#13191f"
BORDER = "#2d3741"
SEAM = "#a97706"


def scaled_box(box: tuple[float, float, float, float], scale: float, ox: float = 0, oy: float = 0) -> tuple[int, int, int, int]:
    x0, y0, x1, y1 = box
    return (round((x0 * scale) + ox), round((y0 * scale) + oy), round((x1 * scale) + ox), round((y1 * scale) + oy))


def draw_mark(
    canvas: Image.Image,
    accent: str,
    *,
    mark_px: float,
    origin: tuple[float, float] | None = None,
    tile: bool = True,
    tile_box: tuple[int, int, int, int] | None = None,
) -> None:
    """Draw onto an already supersampled RGBA canvas; mark_px is 48-unit mark size."""
    draw = ImageDraw.Draw(canvas)
    scale = mark_px / 48.0
    if origin is None:
        origin = ((canvas.width - mark_px) / 2, (canvas.height - mark_px) / 2)
    ox, oy = origin
    stroke = max(1, round(3.1 * scale))

    if tile:
        tb = tile_box or scaled_box((1, 1, 47, 47), scale, ox, oy)
        radius = round((min(tb[2] - tb[0], tb[3] - tb[1]) / 46) * 12)
        draw.rounded_rectangle(tb, radius=radius, fill=TILE, outline=BORDER, width=max(1, round(scale * 0.85)))

    # Handle first; toolbox body hides its lower edge.
    draw.rounded_rectangle(
        scaled_box((17.2, 9.8, 30.8, 17.0), scale, ox, oy),
        radius=round(2.4 * scale),
        outline=accent,
        width=stroke,
    )
    draw.rounded_rectangle(
        scaled_box((7.0, 15.0, 41.0, 39.0), scale, ox, oy),
        radius=round(3.5 * scale),
        fill=accent,
    )
    y_seam = round(oy + 23.2 * scale)
    draw.line(
        [(round(ox + 7.4 * scale), y_seam), (round(ox + 40.6 * scale), y_seam)],
        fill=SEAM,
        width=max(1, round(1.7 * scale)),
    )
    draw.rounded_rectangle(scaled_box((20.0, 21.0, 28.0, 26.2), scale, ox, oy), radius=max(1, round(1.3 * scale)), fill=DARK)
    for box in ((16.5, 29.0, 19.5, 35.0), (22.5, 27.0, 25.5, 35.0), (28.5, 30.0, 31.5, 35.0)):
        draw.rounded_rectangle(scaled_box(box, scale, ox, oy), radius=max(1, round(scale)), fill=DARK)


def render_icon(size: int, accent: str, *, full_bleed: bool = False, round_mask: bool = False, adaptive_fg: bool = False) -> Image.Image:
    ss = 4
    hi = size * ss
    image = Image.new("RGBA", (hi, hi), (0, 0, 0, 0))
    if adaptive_fg:
        # Android adaptive icons use a 108dp canvas with a central ~66dp safe zone.
        mark_px = hi * (64.8 / 108.0)
        draw_mark(image, accent, mark_px=mark_px, tile=False)
    elif full_bleed or round_mask:
        bg = Image.new("RGBA", (hi, hi), TILE)
        mark_px = hi * (0.72 if full_bleed else 0.74)
        # Use bare mark when the canvas is already a full dark field.
        draw_mark(bg, accent, mark_px=mark_px, tile=False)
        if round_mask:
            mask = Image.new("L", (hi, hi), 0)
            ImageDraw.Draw(mask).ellipse((0, 0, hi - 1, hi - 1), fill=255)
            image.paste(bg, (0, 0), mask)
        else:
            image = bg
    else:
        draw_mark(image, accent, mark_px=hi, tile=True)
    return image.resize((size, size), Image.Resampling.LANCZOS)


def render_splash(width: int, height: int, accent: str) -> Image.Image:
    image = Image.new("RGB", (width, height), "#0d1013")
    shortest = min(width, height)
    mark = max(48, round(shortest * 0.19))
    hi_mark = render_icon(mark * 2, accent).resize((mark, mark), Image.Resampling.LANCZOS)
    x = (width - mark) // 2
    y = round(height * 0.44) - mark // 2
    image.paste(hi_mark, (x, y), hi_mark)
    try:
        font = ImageFont.truetype("DejaVuSans-Bold.ttf", max(11, round(shortest * 0.032)))
        sub = ImageFont.truetype("DejaVuSans.ttf", max(8, round(shortest * 0.014)))
    except OSError:
        font = ImageFont.load_default()
        sub = font
    draw = ImageDraw.Draw(image)
    title = "STB"
    subtitle = "SKULKS TOOL BOX"
    ty = y + mark + round(shortest * 0.035)
    draw.text((width / 2, ty), title, fill="#f3f5f7", font=font, anchor="ma")
    draw.text((width / 2, ty + round(shortest * 0.045)), subtitle, fill="#94a0ab", font=sub, anchor="ma")
    return image


def rounded_rect_path(x0: float, y0: float, x1: float, y1: float, r: float) -> str:
    k = 0.55228475
    f = lambda n: f"{n:.3f}".rstrip("0").rstrip(".")
    return (
        f"M{f(x0+r)},{f(y0)}H{f(x1-r)}"
        f"C{f(x1-r+k*r)},{f(y0)} {f(x1)},{f(y0+r-k*r)} {f(x1)},{f(y0+r)}"
        f"V{f(y1-r)}C{f(x1)},{f(y1-r+k*r)} {f(x1-r+k*r)},{f(y1)} {f(x1-r)},{f(y1)}"
        f"H{f(x0+r)}C{f(x0+r-k*r)},{f(y1)} {f(x0)},{f(y1-r+k*r)} {f(x0)},{f(y1-r)}"
        f"V{f(y0+r)}C{f(x0)},{f(y0+r-k*r)} {f(x0+r-k*r)},{f(y0)} {f(x0+r)},{f(y0)}Z"
    )


def write_vectors(accent: str) -> None:
    res = ROOT / "android/app/src/main/res"
    # Map 48-unit mark into 108dp adaptive viewport with a 64.8dp footprint.
    s = 64.8 / 48.0
    off = (108.0 - 64.8) / 2.0
    def rr(box: tuple[float, float, float, float], r: float) -> str:
        x0, y0, x1, y1 = box
        return rounded_rect_path(x0 * s + off, y0 * s + off, x1 * s + off, y1 * s + off, r * s)

    hx0, hy0 = 17.2 * s + off, 9.8 * s + off
    hx1, hy1 = 30.8 * s + off, 17.0 * s + off
    vector = f"""<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <path
        android:pathData="M{hx0:.3f},{hy0 + 2.4*s:.3f}Q{hx0:.3f},{hy0:.3f} {hx0 + 2.4*s:.3f},{hy0:.3f}H{hx1 - 2.4*s:.3f}Q{hx1:.3f},{hy0:.3f} {hx1:.3f},{hy0 + 2.4*s:.3f}V{hy1:.3f}H{hx0:.3f}Z"
        android:fillColor="#00000000"
        android:strokeColor="{accent}"
        android:strokeWidth="{3.1*s:.3f}"
        android:strokeLineJoin="round" />
    <path android:fillColor="{accent}" android:pathData="{rr((7, 15, 41, 39), 3.5)}" />
    <path
        android:pathData="M{7.4*s+off:.3f},{23.2*s+off:.3f}L{40.6*s+off:.3f},{23.2*s+off:.3f}"
        android:strokeColor="{SEAM}"
        android:strokeWidth="{1.7*s:.3f}" />
    <path android:fillColor="{DARK}" android:pathData="{rr((20, 21, 28, 26.2), 1.3)}" />
    <path android:fillColor="{DARK}" android:pathData="{rr((16.5, 29, 19.5, 35), 1)}" />
    <path android:fillColor="{DARK}" android:pathData="{rr((22.5, 27, 25.5, 35), 1)}" />
    <path android:fillColor="{DARK}" android:pathData="{rr((28.5, 30, 31.5, 35), 1)}" />
</vector>
"""
    for folder in ("drawable", "drawable-v24"):
        target = res / folder / "ic_launcher_foreground.xml"
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(vector, encoding="utf-8")

    (res / "drawable/ic_launcher_background.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">\n'
        f'    <solid android:color="{TILE}" />\n'
        '</shape>\n',
        encoding="utf-8",
    )
    (res / "drawable/splash_mark.xml").write_text(
        vector.replace('width="108dp"', 'width="96dp"').replace('height="108dp"', 'height="96dp"'),
        encoding="utf-8",
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--accent", default="#f2a900", help="Hex accent, e.g. #f2a900")
    args = parser.parse_args()
    accent = args.accent.lower()
    if len(accent) != 7 or not accent.startswith("#"):
        raise SystemExit("--accent must be a 6-digit hex color such as #f2a900")

    icons = ROOT / "public/icons"
    icons.mkdir(parents=True, exist_ok=True)
    for size, name in ((32, "favicon-32.png"), (192, "icon-192.png"), (512, "icon-512.png")):
        render_icon(size, accent).save(icons / name, optimize=True)
    render_icon(180, accent, full_bleed=True).convert("RGB").save(icons / "apple-touch-icon.png", optimize=True)
    render_icon(512, accent, full_bleed=True).convert("RGB").save(icons / "maskable-512.png", optimize=True)

    res = ROOT / "android/app/src/main/res"
    densities = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}
    for density, factor in densities.items():
        folder = res / f"mipmap-{density}"
        folder.mkdir(parents=True, exist_ok=True)
        render_icon(round(48 * factor), accent).save(folder / "ic_launcher.png", optimize=True)
        render_icon(round(48 * factor), accent, round_mask=True).save(folder / "ic_launcher_round.png", optimize=True)
        render_icon(round(108 * factor), accent, adaptive_fg=True).save(folder / "ic_launcher_foreground.png", optimize=True)

    render_splash(480, 320, accent).save(res / "drawable/splash.png", optimize=True)
    port = {"mdpi": (320, 480), "hdpi": (480, 800), "xhdpi": (720, 1280), "xxhdpi": (960, 1600), "xxxhdpi": (1280, 1920)}
    land = {"mdpi": (480, 320), "hdpi": (800, 480), "xhdpi": (1280, 720), "xxhdpi": (1600, 960), "xxxhdpi": (1920, 1280)}
    for density, (w, h) in port.items():
        render_splash(w, h, accent).save(res / f"drawable-port-{density}/splash.png", optimize=True)
    for density, (w, h) in land.items():
        render_splash(w, h, accent).save(res / f"drawable-land-{density}/splash.png", optimize=True)
    write_vectors(accent)
    print(f"Generated STB web icons, Android launchers and splash assets with accent {accent}.")


if __name__ == "__main__":
    main()
