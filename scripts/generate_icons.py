"""Generate crisp anti-aliased RGBA PNG icons for RightGrammer."""

from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT_DIR = Path(__file__).resolve().parent.parent
ICONS_DIR = ROOT_DIR / "icons"
SIZES = (16, 32, 48, 128)


def load_font(size: int) -> ImageFont.ImageFont:
    candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
        "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf",
    ]
    for path in candidates:
        if Path(path).exists():
            return ImageFont.truetype(path, size=size)
    return ImageFont.load_default()


def draw_icon(target_size: int) -> Image.Image:
    # Render at 4x resolution for smooth anti-aliasing, then downsample.
    scale = 4
    s = target_size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    margin = int(s * 0.04)
    radius = int(s * 0.24)
    # Deep indigo rounded square background
    draw.rounded_rectangle(
        [margin, margin, s - margin - 1, s - margin - 1],
        radius=radius,
        fill=(30, 27, 75, 255),  # #1e1b4b
        outline=(79, 70, 229, 255),  # #4f46e5
        width=max(2, scale),
    )

    # Subtle inner highlight gradient effect via top arc/band
    inner_margin = int(s * 0.09)
    draw.rounded_rectangle(
        [inner_margin, inner_margin, s - inner_margin - 1, s - inner_margin - 1],
        radius=int(s * 0.19),
        fill=(49, 46, 129, 110),  # #312e81 translucent
    )

    # Draw "Rg" monogram (or "R" for very small 16px for crisp legibility)
    label = "R" if target_size <= 16 else "Rg"
    font_size = int(s * (0.58 if target_size <= 16 else 0.48))
    font = load_font(font_size)
    bbox = draw.textbbox((0, 0), label, font=font)
    text_w = bbox[2] - bbox[0]
    text_h = bbox[3] - bbox[1]
    text_x = (s - text_w) // 2 - bbox[0]
    text_y = int(s * 0.42) - text_h // 2 - bbox[1]
    draw.text((text_x, text_y), label, font=font, fill=(248, 250, 252, 255))

    # Signature bright red underline accent
    line_y = int(s * 0.76)
    line_h = max(3, int(s * 0.085))
    line_x0 = int(s * 0.22)
    line_x1 = int(s * 0.78)
    draw.rounded_rectangle(
        [line_x0, line_y, line_x1, line_y + line_h],
        radius=line_h // 2,
        fill=(239, 68, 68, 255),  # #ef4444
    )

    # Emerald green check dot in top-right corner
    dot_r = max(3, int(s * 0.10))
    dot_cx = int(s * 0.80)
    dot_cy = int(s * 0.20)
    draw.ellipse(
        [dot_cx - dot_r, dot_cy - dot_r, dot_cx + dot_r, dot_cy + dot_r],
        fill=(16, 185, 129, 255),  # #10b981
        outline=(248, 250, 252, 220),
        width=max(1, scale // 2),
    )

    return img.resize((target_size, target_size), Image.Resampling.LANCZOS)


def main() -> None:
    ICONS_DIR.mkdir(parents=True, exist_ok=True)
    for size in SIZES:
        out_path = ICONS_DIR / f"icon{size}.png"
        draw_icon(size).save(out_path, format="PNG")
        print(f"Generated {out_path} ({out_path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
