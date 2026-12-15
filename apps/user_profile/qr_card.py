from io import BytesIO
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
import segno
from django.conf import settings

CARD_WIDTH = 840
CARD_HEIGHT = 1080
_SCALE = 2  # 2x supersampling for crisp anti-aliased edges and connected ink curves

# Swiss-Japanese Editorial Matte Palette (Zero purple gradients, zero neon glows)
_BG_OBSIDIAN = (11, 11, 15, 255)
_BG_HEADER_TINT = (16, 16, 21, 255)
_HAIRLINE = (36, 36, 44, 255)
_TEXT_PRIMARY = (248, 248, 250, 255)
_TEXT_MUTED = (148, 148, 162, 255)
_TEXT_FAINT = (116, 116, 130, 255)
_PAPER_IVORY = (245, 244, 240, 255)
_INK_CHARCOAL = (17, 17, 21, 255)


def build_qr_matrix(url: str) -> list[list[bool]]:
    """Build a square boolean QR matrix using Error Correction Level H."""
    qr = segno.make(url or 'https://renote.app/', error='h')
    return [[bool(cell) for cell in row] for row in qr.matrix]


def _load_font(size: int, bold: bool = True, mono: bool = False):
    if mono:
        candidates = [
            'C:/Windows/Fonts/consolab.ttf' if bold else 'C:/Windows/Fonts/consola.ttf',
            '/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf'
            if bold
            else '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf',
            '/usr/share/fonts/truetype/liberation/LiberationMono-Bold.ttf'
            if bold
            else '/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf',
        ]
    elif bold:
        candidates = [
            'C:/Windows/Fonts/segoeuib.ttf',
            'C:/Windows/Fonts/bahnschrift.ttf',
            'C:/Windows/Fonts/arialbd.ttf',
            '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
            '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
        ]
    else:
        candidates = [
            'C:/Windows/Fonts/segoeui.ttf',
            'C:/Windows/Fonts/bahnschrift.ttf',
            'C:/Windows/Fonts/arial.ttf',
            '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
            '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
        ]

    for font_path in candidates:
        if Path(font_path).exists():
            try:
                return ImageFont.truetype(font_path, size=size)
            except OSError:
                continue
    return ImageFont.load_default()


def _is_in_finder(r: int, c: int, n: int) -> bool:
    if r < 8 and c < 8:
        return True
    if r < 8 and c >= n - 8:
        return True
    if r >= n - 8 and c < 8:
        return True
    return False


def _draw_tracked_text(
    draw: ImageDraw.ImageDraw,
    x: float,
    y: float,
    text: str,
    font,
    fill,
    tracking: float = 0.0,
    align: str = 'left',
):
    """Draw text with clean editorial letter-spacing (supports left, right, center)."""
    if not text:
        return
    if tracking <= 0.0:
        bbox = draw.textbbox((0, 0), text, font=font)
        tw = bbox[2] - bbox[0]
        if align == 'right':
            x = x - tw
        elif align == 'center':
            x = x - tw / 2.0
        draw.text((x - bbox[0], y), text, font=font, fill=fill)
        return

    widths = []
    for ch in text:
        cb = draw.textbbox((0, 0), ch, font=font)
        widths.append(max(1, cb[2] - cb[0]))
    total_w = sum(widths) + tracking * max(0, len(text) - 1)
    cursor_x = x
    if align == 'right':
        cursor_x = x - total_w
    elif align == 'center':
        cursor_x = x - total_w / 2.0
    for ch, cw in zip(text, widths):
        cb = draw.textbbox((0, 0), ch, font=font)
        draw.text((cursor_x - cb[0], y), ch, font=font, fill=fill)
        cursor_x += cw + tracking


def _draw_finder_eye(
    draw: ImageDraw.ImageDraw,
    x0: float,
    y0: float,
    cell: float,
    ink_color,
    paper_color,
):
    """Draw a sharp architectural squircle finder eye."""
    size = cell * 7.0
    outer_r = max(6, int(round(cell * 1.65)))
    draw.rounded_rectangle(
        [x0, y0, x0 + size, y0 + size],
        radius=outer_r,
        fill=ink_color,
    )
    mid_pad = cell
    mid_r = max(4, int(round(cell * 1.1)))
    draw.rounded_rectangle(
        [x0 + mid_pad, y0 + mid_pad, x0 + size - mid_pad, y0 + size - mid_pad],
        radius=mid_r,
        fill=paper_color,
    )
    inner_pad = cell * 2.0
    inner_r = max(3, int(round(cell * 0.78)))
    draw.rounded_rectangle(
        [x0 + inner_pad, y0 + inner_pad, x0 + size - inner_pad, y0 + size - inner_pad],
        radius=inner_r,
        fill=ink_color,
    )


def _draw_connected_qr_modules(
    draw: ImageDraw.ImageDraw,
    matrix: list[list[bool]],
    origin_x: float,
    origin_y: float,
    cell: float,
    center_clear_half: float,
    ink_color,
):
    """
    Draw organic, connected ink modules:
    - Each active module gets a smoothly rounded body.
    - Neighboring horizontal/vertical active modules seamlessly bridge together,
      creating a refined studio-grade fluid QR pattern instead of stiff squares.
    """
    n = len(matrix)
    mid_idx = (n - 1) / 2.0

    def is_drawable(r: int, c: int) -> bool:
        if r < 0 or c < 0 or r >= n or c >= n:
            return False
        if not matrix[r][c] or _is_in_finder(r, c, n):
            return False
        if abs(r - mid_idx) <= center_clear_half and abs(c - mid_idx) <= center_clear_half:
            return False
        return True

    inset = cell * 0.09
    radius = max(2, int(round((cell - inset * 2.0) * 0.42)))

    for r in range(n):
        for c in range(n):
            if not is_drawable(r, c):
                continue
            x0 = origin_x + c * cell + inset
            y0 = origin_y + r * cell + inset
            x1 = origin_x + (c + 1) * cell - inset
            y1 = origin_y + (r + 1) * cell - inset
            draw.rounded_rectangle([x0, y0, x1, y1], radius=radius, fill=ink_color)

            # Bridge seamlessly into right neighbor
            has_right = is_drawable(r, c + 1)
            has_down = is_drawable(r + 1, c)
            if has_right:
                bx0 = origin_x + (c + 0.5) * cell
                bx1 = origin_x + (c + 1.5) * cell
                draw.rectangle([bx0, y0, bx1, y1], fill=ink_color)

            # Bridge seamlessly into bottom neighbor
            if has_down:
                by0 = origin_y + (r + 0.5) * cell
                by1 = origin_y + (r + 1.5) * cell
                draw.rectangle([x0, by0, x1, by1], fill=ink_color)

            # Fill interior junction of 2x2 clusters so no pinhole appears
            if has_right and has_down and is_drawable(r + 1, c + 1):
                draw.rectangle(
                    [
                        origin_x + (c + 0.5) * cell,
                        origin_y + (r + 0.5) * cell,
                        origin_x + (c + 1.5) * cell,
                        origin_y + (r + 1.5) * cell,
                    ],
                    fill=ink_color,
                )


def _clamp_label(draw: ImageDraw.ImageDraw, text: str, font, max_w: float) -> str:
    label = (text or '@renote').strip()[:44]
    bbox = draw.textbbox((0, 0), label, font=font)
    while (bbox[2] - bbox[0]) > max_w and len(label) > 5:
        label = label[:-2].rstrip() + '…'
        bbox = draw.textbbox((0, 0), label, font=font)
    return label


def render_qr_card_png(url: str, handle_text: str, subtitle: str = '') -> bytes:
    """
    Render a Swiss-Japanese editorial matte dark QR pass for ReNote:
    - Zero purple gradients, zero glowing borders, zero nested card frames
    - Matte obsidian canvas (#0A0A0D) with subtle Dashboard-matched halftone grain
    - Top editorial header row (lotus + renote wordmark + pass tag)
    - Warm studio ivory QR plate (#F5F4F0) with high-contrast connected charcoal ink (#111115)
      and centered ReNote lotus emblem for instant scannability in all lighting
    - Peeking ReNote mascot resting cleanly on the upper edge of the QR plate
    - Pure typographic footer block with clean structural hairline
    """
    S = _SCALE
    W = CARD_WIDTH * S
    H = CARD_HEIGHT * S
    margin = 64 * S

    base_dir = Path(getattr(settings, 'BASE_DIR', Path(__file__).resolve().parents[2]))
    mascot_path = base_dir / 'static' / 'images' / 'renote_lotus_mascot_peeking.png'
    lotus_path = base_dir / 'static' / 'images' / 'renote_lotus_tab.png'

    img = Image.new('RGBA', (W, H), _BG_OBSIDIAN)
    draw = ImageDraw.Draw(img)

    # Clean matte tonal header strip + subtle editorial hairline (no noisy dots)
    header_band_h = 124 * S
    draw.rectangle([0, 0, W, header_band_h], fill=_BG_HEADER_TINT)
    draw.line([(0, header_band_h), (W, header_band_h)], fill=_HAIRLINE, width=1 * S)

    # Top-left clean lowercase 'renote' wordmark (no header lotus icon)
    brand_font = _load_font(36 * S, bold=True)
    b_box = draw.textbbox((0, 0), 'renote', font=brand_font)
    b_h = b_box[3] - b_box[1]
    draw.text(
        (margin - b_box[0], (header_band_h - b_h) / 2 - b_box[1] - 2 * S),
        'renote',
        font=brand_font,
        fill=_TEXT_PRIMARY,
    )

    # Top-right tracked monospace pass tag
    is_profile = (handle_text or '').strip().startswith('@')
    pass_tag = 'PROFILE PASS' if is_profile else 'COLLECTION PASS'
    tag_font = _load_font(16 * S, bold=True, mono=True)
    t_box = draw.textbbox((0, 0), pass_tag, font=tag_font)
    t_h = t_box[3] - t_box[1]
    _draw_tracked_text(
        draw,
        W - margin,
        (header_band_h - t_h) / 2 - t_box[1],
        pass_tag,
        font=tag_font,
        fill=_TEXT_MUTED,
        tracking=3.2 * S,
        align='right',
    )

    # Elevated Warm Studio Ivory QR Plate (no glowing outline — pure architectural contrast)
    qr_plate_size = 540 * S
    qr_x0 = (W - qr_plate_size) // 2
    qr_y0 = 362 * S
    qr_x1 = qr_x0 + qr_plate_size
    qr_y1 = qr_y0 + qr_plate_size
    plate_radius = 32 * S

    draw.rounded_rectangle(
        [qr_x0, qr_y0, qr_x1, qr_y1],
        radius=plate_radius,
        fill=_PAPER_IVORY,
    )

    # Peeking ReNote mascot aligned flush to the top edge of the ivory QR plate
    # (collar/hair baseline at ~96.2% of image height rests right on qr_y0; fingertips grip the rim;
    # horizontal midpoint of her hands sits at ~56.2% of image width)
    if mascot_path.exists():
        try:
            mascot = Image.open(mascot_path).convert('RGBA')
            target_h = 228 * S
            scale = target_h / max(1, mascot.height)
            target_w = int(round(mascot.width * scale))
            mascot = mascot.resize((target_w, target_h), Image.Resampling.LANCZOS)
            mx = int(round(W / 2.0 - target_w * 0.562))
            my = qr_y0 - target_h + int(round(target_h * 0.038))
            img.alpha_composite(mascot, dest=(mx, my))
        except OSError:
            pass

    # Build QR matrix & render crisp connected charcoal ink inside generous ivory quiet zone
    matrix = build_qr_matrix(url)
    n = len(matrix)
    qr_padding = 46 * S
    qr_inner_size = qr_plate_size - qr_padding * 2
    cell = qr_inner_size / max(1, n)
    origin_x = qr_x0 + qr_padding
    origin_y = qr_y0 + qr_padding

    # Safe center quiet-zone cutout well within Error Correction H capacity
    center_clear_half = max(2.6, min(4.2, n * 0.115))

    _draw_connected_qr_modules(
        draw=draw,
        matrix=matrix,
        origin_x=origin_x,
        origin_y=origin_y,
        cell=cell,
        center_clear_half=center_clear_half,
        ink_color=_INK_CHARCOAL,
    )

    # Three crisp architectural squircle finder eyes
    _draw_finder_eye(draw, origin_x, origin_y, cell, _INK_CHARCOAL, _PAPER_IVORY)
    _draw_finder_eye(draw, origin_x + (n - 7) * cell, origin_y, cell, _INK_CHARCOAL, _PAPER_IVORY)
    _draw_finder_eye(draw, origin_x, origin_y + (n - 7) * cell, cell, _INK_CHARCOAL, _PAPER_IVORY)

    # Clean ivory squircle window + centered lotus emblem
    center_px = origin_x + qr_inner_size / 2.0
    center_py = origin_y + qr_inner_size / 2.0
    badge_half = cell * (center_clear_half + 0.35)
    draw.rounded_rectangle(
        [
            center_px - badge_half,
            center_py - badge_half,
            center_px + badge_half,
            center_py + badge_half,
        ],
        radius=max(8, int(round(badge_half * 0.42))),
        fill=_PAPER_IVORY,
    )
    if lotus_path.exists():
        try:
            lotus = Image.open(lotus_path).convert('RGBA')
            lotus_size = int(round(badge_half * 1.48))
            lotus = lotus.resize((lotus_size, lotus_size), Image.Resampling.LANCZOS)
            lx = int(round(center_px - lotus_size / 2.0))
            ly = int(round(center_py - lotus_size / 2.0))
            img.alpha_composite(lotus, dest=(lx, ly))
        except OSError:
            pass

    # Pure typographic editorial footer (no boxed pill around handle)
    handle_font = _load_font(44 * S, bold=True)
    max_text_w = W - margin * 2
    display_label = _clamp_label(draw, handle_text or '@renote', handle_font, max_text_w)
    h_box = draw.textbbox((0, 0), display_label, font=handle_font)
    h_w = h_box[2] - h_box[0]
    h_h = h_box[3] - h_box[1]
    handle_y = qr_y1 + 48 * S
    draw.text(
        ((W - h_w) / 2.0 - h_box[0], handle_y - h_box[1]),
        display_label,
        font=handle_font,
        fill=_TEXT_PRIMARY,
    )

    # Secondary caption (subtitle or clean scan hint)
    sub_text = (subtitle or '').strip()
    if sub_text:
        sub_font = _load_font(22 * S, bold=False)
        sub_clean = _clamp_label(draw, sub_text, sub_font, max_text_w)
        s_box = draw.textbbox((0, 0), sub_clean, font=sub_font)
        s_w = s_box[2] - s_box[0]
        draw.text(
            ((W - s_w) / 2.0 - s_box[0], handle_y + h_h + 18 * S - s_box[1]),
            sub_clean,
            font=sub_font,
            fill=_TEXT_MUTED,
        )
    else:
        cap_font = _load_font(15 * S, bold=False, mono=True)
        _draw_tracked_text(
            draw,
            W / 2.0,
            handle_y + h_h + 24 * S,
            'SCAN TO OPEN LIBRARY',
            font=cap_font,
            fill=_TEXT_MUTED,
            tracking=3.4 * S,
            align='center',
        )

    # Downsample 2x -> 1x with LANCZOS for razor-sharp anti-aliased output
    final_img = img.convert('RGB').resize((CARD_WIDTH, CARD_HEIGHT), Image.Resampling.LANCZOS)
    out = BytesIO()
    final_img.save(out, format='PNG', optimize=True)
    return out.getvalue()
