"""Generate bright, playful kid-friendly cartoon PNG icons for RightGrammer."""

import math
from pathlib import Path
from PIL import Image, ImageDraw

ROOT_DIR = Path(__file__).resolve().parent.parent
ICONS_DIR = ROOT_DIR / "icons"
SIZES = (16, 32, 48, 128)


def draw_star(draw: ImageDraw.ImageDraw, cx: float, cy: float, r_outer: float, r_inner: float, fill, outline=None, width=1):
    pts = []
    for i in range(10):
        angle = -math.pi / 2 + i * (math.pi / 5)
        r = r_outer if i % 2 == 0 else r_inner
        pts.append((cx + r * math.cos(angle), cy + r * math.sin(angle)))
    draw.polygon(pts, fill=fill)
    if outline:
        draw.line(pts + [pts[0]], fill=outline, width=width, joint="curve")


def draw_icon(target_size: int) -> Image.Image:
    # Render at 4x resolution for crisp anti-aliasing, then downsample.
    scale = 4
    s = target_size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # 1. Cheerful sky-blue rounded bubble badge with sunny yellow + warm orange border
    margin = int(s * 0.04)
    radius = int(s * 0.28)
    draw.rounded_rectangle(
        [margin, margin, s - margin - 1, s - margin - 1],
        radius=radius,
        fill=(56, 189, 248, 255),  # #38bdf8 candy sky blue
        outline=(250, 204, 21, 255),  # #facc15 sunny yellow
        width=max(3, int(s * 0.065)),
    )

    # Soft lower sky-blue depth arc
    inner_m = int(s * 0.11)
    draw.rounded_rectangle(
        [inner_m, int(s * 0.45), s - inner_m - 1, s - inner_m - 1],
        radius=int(s * 0.22),
        fill=(14, 165, 233, 95),  # #0ea5e9 soft shading
    )

    # 2. Cute creamy-white rounded mascot buddy face (friendly notebook page)
    face_left = int(s * 0.17)
    face_top = int(s * 0.19)
    face_right = int(s * 0.81)
    face_bottom = int(s * 0.85)
    face_r = int(s * 0.18)

    # Soft shadow under mascot
    sh = max(2, int(s * 0.025))
    draw.rounded_rectangle(
        [face_left + sh, face_top + sh, face_right + sh, face_bottom + sh],
        radius=face_r,
        fill=(2, 132, 199, 110),
    )

    draw.rounded_rectangle(
        [face_left, face_top, face_right, face_bottom],
        radius=face_r,
        fill=(255, 253, 244, 255),  # warm cream white
        outline=(51, 65, 85, 255),  # soft charcoal cartoon outline
        width=max(2, int(s * 0.032)),
    )

    # 3. Big glossy cartoon eyes + white sparkles
    eye_y = int(s * 0.43)
    eye_lx = int(s * 0.37)
    eye_rx = int(s * 0.61)
    eye_r = max(3, int(s * 0.072))

    for ex in (eye_lx, eye_rx):
        draw.ellipse(
            [ex - eye_r, eye_y - eye_r, ex + eye_r, eye_y + eye_r],
            fill=(30, 41, 59, 255),
        )
        # Big white eye sparkle
        sp_r = max(1, int(eye_r * 0.38))
        sp_x = ex - int(eye_r * 0.28)
        sp_y = eye_y - int(eye_r * 0.30)
        draw.ellipse(
            [sp_x - sp_r, sp_y - sp_r, sp_x + sp_r, sp_y + sp_r],
            fill=(255, 255, 255, 255),
        )

    # 4. Rosy pink oval cheeks
    cheek_y = int(s * 0.54)
    cheek_rx = max(2, int(s * 0.062))
    cheek_ry = max(2, int(s * 0.042))
    for cx in (int(s * 0.28), int(s * 0.70)):
        draw.ellipse(
            [cx - cheek_rx, cheek_y - cheek_ry, cx + cheek_rx, cheek_y + cheek_ry],
            fill=(251, 113, 133, 210),  # #fb7185 rosy pink
        )

    # 5. Happy friendly smile arc
    smile_box = [int(s * 0.38), int(s * 0.49), int(s * 0.60), int(s * 0.65)]
    draw.arc(
        smile_box,
        start=15,
        end=165,
        fill=(30, 41, 59, 255),
        width=max(2, int(s * 0.035)),
    )

    # 6. Playful red squiggle/underline smile accent at bottom of page
    line_y = int(s * 0.73)
    line_h = max(3, int(s * 0.06))
    draw.rounded_rectangle(
        [int(s * 0.28), line_y, int(s * 0.68), line_y + line_h],
        radius=line_h // 2,
        fill=(239, 68, 68, 255),  # playful red underline
    )

    # 7. Chunky tilted cartoon pencil on the right side (visible at all sizes)
    if target_size >= 16:
        # Pencil tilted ~35 deg at bottom-right
        px0, py0 = s * 0.68, s * 0.78
        px1, py1 = s * 0.88, s * 0.34
        dx, dy = px1 - px0, py1 - py0
        length = math.hypot(dx, dy)
        ux, uy = dx / length, dy / length
        nx, ny = -uy, ux  # normal vector
        half_w = s * 0.058

        def pt(t, offset):
            return (px0 + ux * length * t + nx * offset, py0 + uy * length * t + ny * offset)

        # Yellow pencil body (t: 0.18 -> 0.80)
        body_poly = [pt(0.18, -half_w), pt(0.80, -half_w), pt(0.80, half_w), pt(0.18, half_w)]
        draw.polygon(body_poly, fill=(253, 224, 71, 255))  # #fde047
        draw.line(body_poly + [body_poly[0]], fill=(51, 65, 85, 255), width=max(1, int(s * 0.022)))

        # Pink eraser (t: 0.80 -> 0.98)
        eraser_poly = [pt(0.80, -half_w), pt(0.98, -half_w), pt(0.98, half_w), pt(0.80, half_w)]
        draw.polygon(eraser_poly, fill=(244, 114, 182, 255))  # #f472b6
        draw.line(eraser_poly + [eraser_poly[0]], fill=(51, 65, 85, 255), width=max(1, int(s * 0.022)))

        # Wood cone + dark tip (t: 0.00 -> 0.18)
        cone_poly = [pt(0.0, 0), pt(0.18, -half_w), pt(0.18, half_w)]
        draw.polygon(cone_poly, fill=(254, 215, 170, 255))
        tip_poly = [pt(0.0, 0), pt(0.07, -half_w * 0.4), pt(0.07, half_w * 0.4)]
        draw.polygon(tip_poly, fill=(30, 41, 59, 255))
        draw.line(cone_poly + [cone_poly[0]], fill=(51, 65, 85, 255), width=max(1, int(s * 0.022)))

    # 8. Cheerful twinkling yellow star in top-left corner
    if target_size >= 32:
        draw_star(
            draw,
            cx=s * 0.20,
            cy=s * 0.21,
            r_outer=s * 0.11,
            r_inner=s * 0.048,
            fill=(250, 204, 21, 255),
            outline=(245, 158, 11, 255),
            width=max(1, int(s * 0.018)),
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
