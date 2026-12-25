#!/usr/bin/env python3
"""Anatomically slices public/assets/sprites/boss-blind-bell-body.png into
3 feathered RGBA engraving layers:
  - public/assets/sprites/boss-blind-bell-torso.png
  - public/assets/sprites/boss-blind-bell-wing-front.png
  - public/assets/sprites/boss-blind-bell-wing-back.png
And writes measured pixel crops, shoulder pivots, and wing tip UVs to:
  - src/data/blind-bell-rig-layout.json

Zero external npm packages; uses Python Pillow + NumPy.
"""

from __future__ import annotations

import hashlib
import json
import math
import struct
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT_DIR = Path(__file__).resolve().parent.parent
SPRITES_DIR = ROOT_DIR / "public" / "assets" / "sprites"
SOURCE_PATH = SPRITES_DIR / "boss-blind-bell-body.png"
LAYOUT_PATH = ROOT_DIR / "src" / "data" / "blind-bell-rig-layout.json"

CROP_PAD_PX = 8
MAX_LONG_EDGE_PX = 1024

# Exact polygon regions measured from boss-blind-bell-body.png (1280x960 RGBA)
# wing-back sits strictly in the upper-left open gap behind the skull & spiky nape ruff.
WING_BACK_BASE_POLY: list[tuple[float, float]] = [
    (0, 0),
    (618, 0),
    (612, 344),
    (594, 348),  # stay above spiky black nape ruff tips
    (552, 344),
    (502, 356),
    (452, 376),
    (408, 396),
    (382, 412),  # exits cleanly into the open white gap behind skull crown
    (350, 396),
    (315, 374),
    (278, 356),
    (210, 330),
    (0, 290),
]

# wing-front starts cleanly at the saddle notch, sweeps around the sculpted shoulder socket,
# and exits strictly through the V-notch apex (776, 568) above the tail feathers.
WING_FRONT_BASE_POLY: list[tuple[float, float]] = [
    (612, 0),
    (1280, 0),
    (1280, 565),
    (1020, 558),
    (910, 552),
    (835, 568),
    (776, 569),  # exact V-notch apex separating wing trailing edge from tail
    (734, 558),
    (684, 544),
    (634, 526),
    (592, 504),  # compact dark shoulder ball-joint contour
    (584, 466),
    (598, 416),
    (610, 384),  # saddle notch bottom
    (612, 350),
]

# Anatomical shoulder ball-joint pivots in source 1280x960 coordinates
WING_BACK_PIVOT_SRC = (500.0, 386.0)
WING_FRONT_PIVOT_SRC = (624.0, 486.0)

# Measured feathering parameters (px in 1280x960 source canvas)
WING_OVERLAP_INWARD_PX = 30.0  # feathered root overlap buried behind/into shoulder
TORSO_SEAM_FEATHER_PX = 15.0  # soft transition where wings leave torso (14-20px spec)
SKULL_PROTECT_BOX = (140, 398, 448, 690)  # never allow wing-back into skull/beak


def build_signed_distance_to_poly_edge(
    height: int, width: int, poly: list[tuple[float, float]]
) -> np.ndarray:
    """Returns signed Euclidean distance (positive inside poly, negative outside)
    using exact pixel-to-segment distance for smooth anti-aliased feathering."""
    mask_img = Image.new("L", (width, height), 0)
    draw = ImageDraw.Draw(mask_img)
    draw.polygon(poly, fill=255)
    inside = np.array(mask_img, dtype=np.uint8) > 127

    # Compute exact distance to boundary segments inside a bounded array
    yy, xx = np.mgrid[0:height, 0:width].astype(np.float32)
    min_d2 = np.full((height, width), 1e12, dtype=np.float32)
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        # Skip outer canvas borders so only real anatomical cut edges feather
        if (
            (x1 <= 1 and x2 <= 1)
            or (x1 >= width - 2 and x2 >= width - 2)
            or (y1 <= 1 and y2 <= 1)
            or (y1 >= height - 2 and y2 >= height - 2)
        ):
            continue
        dx = x2 - x1
        dy = y2 - y1
        seg_len2 = dx * dx + dy * dy
        if seg_len2 <= 1e-6:
            continue
        t = ((xx - x1) * dx + (yy - y1) * dy) / seg_len2
        t = np.clip(t, 0.0, 1.0)
        px = x1 + t * dx
        py = y1 + t * dy
        d2 = (xx - px) ** 2 + (yy - py) ** 2
        min_d2 = np.minimum(min_d2, d2)

    dist = np.sqrt(min_d2)
    return np.where(inside, dist, -dist)


def smoothstep(edge0: float, edge1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - edge0) / (edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def clean_zero_alpha_rgb(arr: np.ndarray) -> np.ndarray:
    out = arr.copy()
    zero = out[:, :, 3] == 0
    out[zero, 0] = 0
    out[zero, 1] = 0
    out[zero, 2] = 0
    return out


def tighten_and_save(
    rgba: np.ndarray,
    out_path: Path,
    pivot_src: tuple[float, float],
    tip_src: tuple[float, float] | None,
    src_w: int,
    src_h: int,
) -> dict[str, object]:
    alpha = rgba[:, :, 3]
    ys, xs = np.where(alpha > 4)
    if len(xs) == 0:
        raise RuntimeError(f"Empty slice produced for {out_path.name}")

    x0 = max(0, int(xs.min()) - CROP_PAD_PX)
    y0 = max(0, int(ys.min()) - CROP_PAD_PX)
    x1 = min(src_w, int(xs.max()) + 1 + CROP_PAD_PX)
    y1 = min(src_h, int(ys.max()) + 1 + CROP_PAD_PX)

    crop = clean_zero_alpha_rgb(rgba[y0:y1, x0:x1])
    crop_w = x1 - x0
    crop_h = y1 - y0

    im = Image.fromarray(crop, mode="RGBA")
    out_w, out_h = crop_w, crop_h
    if max(out_w, out_h) > MAX_LONG_EDGE_PX:
        scale = MAX_LONG_EDGE_PX / float(max(out_w, out_h))
        out_w = max(1, int(round(out_w * scale)))
        out_h = max(1, int(round(out_h * scale)))
        im = im.resize((out_w, out_h), Image.Resampling.LANCZOS)
        crop = clean_zero_alpha_rgb(np.array(im, dtype=np.uint8))
        im = Image.fromarray(crop, mode="RGBA")

    im.save(out_path, format="PNG", optimize=True, compress_level=9)

    data = out_path.read_bytes()
    assert data[:8] == b"\x89PNG\r\n\x1a\n", f"Invalid PNG magic for {out_path}"
    ihdr_w, ihdr_h = struct.unpack(">II", data[16:24])
    color_type = data[25]
    assert color_type == 6, f"Expected RGBA colorType=6 for {out_path}, got {color_type}"
    sha256 = hashlib.sha256(data).hexdigest()

    # Check white halo on semi-transparent edge pixels
    arr_check = np.array(im, dtype=np.uint8)
    semi = arr_check[(arr_check[:, :, 3] > 10) & (arr_check[:, :, 3] < 200)]
    white_halo_pct = (
        float((semi[:, :3].min(axis=1) > 220).mean() * 100.0) if len(semi) else 0.0
    )
    opaque_pct = float((arr_check[:, :, 3] > 128).mean() * 100.0)

    # Convert source coordinates into part UV (v=0 bottom, v=1 top for Three.js compatibility)
    # Wait: keep top-left image UV? No, specify cleanly! Let's check:
    # In UV space (u: left->right [0..1], v: bottom->top [0..1]):
    def to_part_uv(sx: float, sy: float) -> dict[str, float]:
        u = (sx - x0) / float(crop_w)
        v = 1.0 - ((sy - y0) / float(crop_h))
        return {
            "u": round(float(max(0.0, min(1.0, u))), 4),
            "v": round(float(max(0.0, min(1.0, v))), 4),
        }

    # Source center-relative normalized position (+X right, +Y up, range ~ -0.5..+0.5)
    pivot_norm_x = (pivot_src[0] - src_w * 0.5) / float(src_w)
    pivot_norm_y = -(pivot_src[1] - src_h * 0.5) / float(src_h)

    layout_entry: dict[str, object] = {
        "file": out_path.name,
        "width": ihdr_w,
        "height": ihdr_h,
        "sourceCrop": {
            "x": x0,
            "y": y0,
            "width": crop_w,
            "height": crop_h,
        },
        "pivotInPartUv": to_part_uv(pivot_src[0], pivot_src[1]),
        "pivotInSourceNorm": {
            "x": round(float(pivot_norm_x), 4),
            "y": round(float(pivot_norm_y), 4),
        },
    }
    if tip_src is not None:
        layout_entry["tipInPartUv"] = to_part_uv(tip_src[0], tip_src[1])

    print(
        f"  {out_path.name}: {ihdr_w}x{ihdr_h} RGBA, {len(data)} B ({len(data)/1024:.1f} KB), "
        f"opaque={opaque_pct:.2f}%, white_halo={white_halo_pct:.2f}%, sha256={sha256}"
    )
    return {
        "layout": layout_entry,
        "bytes": len(data),
        "sha256": sha256,
        "width": ihdr_w,
        "height": ihdr_h,
        "opaquePct": opaque_pct,
        "whiteHaloPct": white_halo_pct,
    }


def main() -> None:
    src_im = Image.open(SOURCE_PATH).convert("RGBA")
    src = np.array(src_im, dtype=np.uint8)
    src_h, src_w = src.shape[:2]
    src_alpha = src[:, :, 3].astype(np.float32) / 255.0

    yy, xx = np.mgrid[0:src_h, 0:src_w]
    opaque_bool = src[:, :, 3] > 20

    # Measure exact wing tips from source pixels
    back_mask = opaque_bool & (xx < 300) & (yy < 300)
    bys, bxs = np.where(back_mask)
    bi = int(np.argmin(bxs + bys))
    wing_back_tip_src = (float(bxs[bi]), float(bys[bi]))

    front_mask = opaque_bool & (xx > 800) & (yy < 300)
    fys, fxs = np.where(front_mask)
    fi = int(np.argmax(fxs - fys))
    wing_front_tip_src = (float(fxs[fi]), float(fys[fi]))

    # Compute exact signed distance fields to anatomical cut seams
    sd_back = build_signed_distance_to_poly_edge(src_h, src_w, WING_BACK_BASE_POLY)
    sd_front = build_signed_distance_to_poly_edge(src_h, src_w, WING_FRONT_BASE_POLY)

    # 1. wing-back mask: extends +WING_OVERLAP_INWARD_PX downward into nape/shoulder with smooth feather
    w_back = smoothstep(-WING_OVERLAP_INWARD_PX, 2.0, sd_back)
    # Hard protection: NEVER leak skull or beak pixels into wing-back
    sx0, sy0, sx1, sy1 = SKULL_PROTECT_BOX
    skull_zone = (xx >= sx0) & (xx <= sx1) & (yy >= sy0) & (yy <= sy1)
    luma = src[:, :, :3].astype(np.float32).mean(axis=2)
    bright_skull = skull_zone & (luma > 95.0)
    w_back[bright_skull] = 0.0
    # Smoothly fade out right edge before saddle notch & bottom before lower chest
    w_back *= smoothstep(622.0, 596.0, xx.astype(np.float32))
    w_back *= smoothstep(424.0, 392.0, yy.astype(np.float32))

    # 2. wing-front mask: extends +WING_OVERLAP_INWARD_PX into dark shoulder socket with smooth feather
    w_front = smoothstep(-WING_OVERLAP_INWARD_PX, 2.0, sd_front)
    # Smooth diagonal tail guard: zero vertical cliff at x=770, strictly zero tail feathers below V-notch
    tail_x_blend = smoothstep(736.0, 774.0, xx.astype(np.float32))
    tail_y_cut = smoothstep(572.0, 558.0, yy.astype(np.float32))
    w_front *= 1.0 - tail_x_blend * (1.0 - tail_y_cut)
    # Keep wing-front leading edge cleanly inside the shoulder curve (zero nape spikes)
    w_front *= smoothstep(558.0, 586.0, xx.astype(np.float32))

    # 3. torso mask: keeps full skull, beak, neck ruff, body, talons, and tail;
    # smoothly feathers away the detached outer wing spans (15px transition, clean body silhouette).
    cut_back_for_torso = smoothstep(TORSO_SEAM_FEATHER_PX, -2.0, sd_back)
    cut_front_for_torso = smoothstep(TORSO_SEAM_FEATHER_PX, -2.0, sd_front)
    w_torso = np.minimum(cut_back_for_torso, cut_front_for_torso)
    # Guarantee 100% solid retention on skull/beak and tail feathers below V-notch
    w_torso = np.where(skull_zone, 1.0, w_torso)
    w_torso = np.where((xx >= 770) & (yy >= 572), 1.0, w_torso)
    # Keep clean inner shoulder muscle continuity without a puffy halo bump
    shoulder_core = ((xx - 592.0) / 40.0) ** 2 + ((yy - 492.0) / 42.0) ** 2
    w_torso = np.maximum(w_torso, smoothstep(1.05, 0.55, shoulder_core))
    # Follow nape contour smoothly (no flat horizontal shelf above the spiky ruff)
    nape_ceiling_y = 358.0 + 0.08 * (xx.astype(np.float32) - 520.0)
    w_torso *= np.where(
        (xx >= 385) & (xx <= 645),
        smoothstep(nape_ceiling_y - 18.0, nape_ceiling_y + 12.0, yy.astype(np.float32)),
        1.0,
    )

    def build_rgba(weight: np.ndarray) -> np.ndarray:
        out = src.copy()
        out_a = np.clip(src_alpha * np.clip(weight, 0.0, 1.0) * 255.0, 0.0, 255.0)
        # Threshold tiny floating dust < 3 alpha so bbox stays tight
        out_a[out_a < 3.0] = 0.0
        out[:, :, 3] = out_a.astype(np.uint8)
        return clean_zero_alpha_rgb(out)

    wing_back_rgba = build_rgba(w_back)
    wing_front_rgba = build_rgba(w_front)
    torso_rgba = build_rgba(w_torso)

    # Compute exact opaque center-of-mass for torso pivot
    t_weights = torso_rgba[:, :, 3].astype(np.float64)
    total_tw = float(t_weights.sum())
    torso_cx = float((xx * t_weights).sum() / total_tw)
    torso_cy = float((yy * t_weights).sum() / total_tw)

    print(f"Slicing {SOURCE_PATH.name} ({src_w}x{src_h}):")
    print(f"  wing-back tip={wing_back_tip_src}, pivot={WING_BACK_PIVOT_SRC}")
    print(f"  wing-front tip={wing_front_tip_src}, pivot={WING_FRONT_PIVOT_SRC}")
    print(f"  torso COM pivot=({torso_cx:.1f}, {torso_cy:.1f})")

    torso_res = tighten_and_save(
        torso_rgba,
        SPRITES_DIR / "boss-blind-bell-torso.png",
        (torso_cx, torso_cy),
        None,
        src_w,
        src_h,
    )
    front_res = tighten_and_save(
        wing_front_rgba,
        SPRITES_DIR / "boss-blind-bell-wing-front.png",
        WING_FRONT_PIVOT_SRC,
        wing_front_tip_src,
        src_w,
        src_h,
    )
    back_res = tighten_and_save(
        wing_back_rgba,
        SPRITES_DIR / "boss-blind-bell-wing-back.png",
        WING_BACK_PIVOT_SRC,
        wing_back_tip_src,
        src_w,
        src_h,
    )

    total_bytes = torso_res["bytes"] + front_res["bytes"] + back_res["bytes"]
    print(f"  TOTAL: {total_bytes} B ({total_bytes/1024:.1f} KB)")

    layout = {
        "version": 1,
        "sourceFile": SOURCE_PATH.name,
        "sourceWidth": src_w,
        "sourceHeight": src_h,
        "uvOrigin": "bottom-left",
        "parts": {
            "torso": torso_res["layout"],
            "wingFront": front_res["layout"],
            "wingBack": back_res["layout"],
        },
    }
    LAYOUT_PATH.write_text(json.dumps(layout, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {LAYOUT_PATH.relative_to(ROOT_DIR)}")


if __name__ == "__main__":
    main()
