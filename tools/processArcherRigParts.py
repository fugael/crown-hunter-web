"""Slice, tone-separate, calibrate, and rig-measure the 14 Spine-grade Archer v2 parts (PAKET AVCI-3)."""

from __future__ import annotations

import hashlib
import json
import math
from collections import deque
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SHEET_1 = ROOT / "tools" / "art-sources" / "archer-sheet-1.png"
SHEET_2 = ROOT / "tools" / "art-sources" / "archer-sheet-2.png"
LIMBS_V2 = ROOT / "tools" / "art-sources" / "archer-limbs-v2.png"
SPRITES_DIR = ROOT / "public" / "assets" / "sprites"
LAYOUT_PATH = ROOT / "src" / "data" / "archer-rig-layout.json"
MANIFEST_PATH = ROOT / "src" / "data" / "asset-manifest.json"

OBSOLETE_FILES = (
    "archer-arm-front.png",
    "archer-arm-back.png",
    "archer-leg-front.png",
    "archer-leg-back.png",
)

PAD_PX = 8
MAX_LONG_EDGE = 768
MAX_BYTES = 450 * 1024
MIN_COMPONENT_AREA = 6


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def scrub_alpha_and_halo(
    arr: np.ndarray,
    alpha_floor: int = 8,
    remove_inner_white: bool = False,
) -> np.ndarray:
    """Flood-fill remove border-connected white/empty bg, kill white halos, zero RGB on alpha==0."""
    out = arr.copy()
    h, w, _ = out.shape
    rgb = out[:, :, :3]
    alpha = out[:, :, 3]

    # Broad white/near-white background detector (also handles slight JPEG edge artifacts cleanly)
    is_bg = (
        (alpha <= 10)
        | ((alpha < 200) & (rgb.min(axis=2) > 205))
        | ((rgb.min(axis=2) > 228) & ((rgb.max(axis=2) - rgb.min(axis=2)) < 22))
    )

    visited = np.zeros((h, w), dtype=bool)
    q: deque[tuple[int, int]] = deque()
    for x in range(w):
        for y in (0, h - 1):
            if is_bg[y, x] and not visited[y, x]:
                visited[y, x] = True
                q.append((y, x))
    for y in range(h):
        for x in (0, w - 1):
            if is_bg[y, x] and not visited[y, x]:
                visited[y, x] = True
                q.append((y, x))

    while q:
        cy, cx = q.popleft()
        out[cy, cx, 3] = 0
        for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
            if 0 <= ny < h and 0 <= nx < w and not visited[ny, nx] and is_bg[ny, nx]:
                visited[ny, nx] = True
                q.append((ny, nx))

    if remove_inner_white:
        # Remove pure white enclosed gaps (e.g. gap between tibia & fibula in skeletal shin)
        inner_white = (out[:, :, 3] > 10) & (rgb.min(axis=2) > 225) & ((rgb.max(axis=2) - rgb.min(axis=2)) < 18)
        out[inner_white, 3] = 0

    # Erode 1px light grey fringe touching transparent pixels (kills JPEG white rim completely!)
    a0 = out[:, :, 3] == 0
    near_zero = np.zeros((h, w), dtype=bool)
    near_zero[1:, :] |= a0[:-1, :]
    near_zero[:-1, :] |= a0[1:, :]
    near_zero[:, 1:] |= a0[:, :-1]
    near_zero[:, :-1] |= a0[:, 1:]
    fringe = near_zero & (out[:, :, 3] > 0) & (out[:, :, :3].min(axis=2) > 175)
    out[fringe, 3] = 0

    out[out[:, :, 3] < alpha_floor, 3] = 0
    halo = (
        (out[:, :, 3] > 10)
        & (out[:, :, 3] < 200)
        & (out[:, :, :3].min(axis=2) > 215)
    )
    out[halo, 3] = 0

    zero_mask = out[:, :, 3] == 0
    out[zero_mask, :3] = 0
    return out


def adjust_midtone_value(arr: np.ndarray, factor: float) -> np.ndarray:
    """Scale RGB luminance smoothly on opaque pixels while preserving pure black ink outlines."""
    out = arr.copy()
    mask = out[:, :, 3] > 10
    rgb = out[mask, :3].astype(np.float32)
    # Keep dark ink lines (< 24) crisp black while adjusting cloth/leather midtones
    luma = rgb.mean(axis=1, keepdims=True)
    blend = np.clip((luma - 18.0) / 36.0, 0.0, 1.0)
    adjusted = rgb * (1.0 + (factor - 1.0) * blend)
    out[mask, :3] = np.clip(np.round(adjusted), 0, 255).astype(np.uint8)
    out[out[:, :, 3] == 0, :3] = 0
    return out


def extract_sheet_parts(
    sheet_path: Path,
    major_targets: dict[str, tuple[float, float]],
    remove_inner_white_keys: set[str] | None = None,
) -> dict[str, np.ndarray]:
    """Run full-sheet 4-connected component labeling and assign parts by centroid proximity."""
    raw = np.array(Image.open(sheet_path).convert("RGBA"))
    clean = scrub_alpha_and_halo(raw, alpha_floor=10)
    h, w, _ = clean.shape
    mask = clean[:, :, 3] > 10

    visited = np.zeros((h, w), dtype=bool)
    comps: list[tuple[int, float, float, list[tuple[int, int]]]] = []
    ys, xs = np.where(mask)
    for sy, sx in zip(ys, xs):
        isy, isx = int(sy), int(sx)
        if visited[isy, isx]:
            continue
        q: deque[tuple[int, int]] = deque([(isy, isx)])
        visited[isy, isx] = True
        pixels: list[tuple[int, int]] = []
        sum_x = 0.0
        sum_y = 0.0
        while q:
            cy, cx = q.popleft()
            pixels.append((cy, cx))
            sum_x += cx
            sum_y += cy
            for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                if 0 <= ny < h and 0 <= nx < w and not visited[ny, nx] and mask[ny, nx]:
                    visited[ny, nx] = True
                    q.append((ny, nx))
        area = len(pixels)
        if area >= MIN_COMPONENT_AREA:
            comps.append((area, sum_x / area, sum_y / area, pixels))

    comps.sort(key=lambda c: c[0], reverse=True)
    part_names = list(major_targets.keys())
    major_comps = comps[: len(part_names)]
    minor_comps = comps[len(part_names) :]

    assigned_pixels: dict[str, list[tuple[int, int]]] = {name: [] for name in part_names}
    major_centers: dict[str, tuple[float, float]] = {}
    used_parts: set[str] = set()
    for _, cx, cy, pixels in major_comps:
        best_name = min(
            (n for n in part_names if n not in used_parts),
            key=lambda n: (cx - major_targets[n][0]) ** 2 + (cy - major_targets[n][1]) ** 2,
        )
        used_parts.add(best_name)
        assigned_pixels[best_name].extend(pixels)
        major_centers[best_name] = (cx, cy)

    for area, cx, cy, pixels in minor_comps:
        if area < MIN_COMPONENT_AREA:
            continue
        nearest = min(
            major_centers.keys(),
            key=lambda n: (cx - major_centers[n][0]) ** 2 + (cy - major_centers[n][1]) ** 2,
        )
        assigned_pixels[nearest].extend(pixels)

    parts: dict[str, np.ndarray] = {}
    for name, pix_list in assigned_pixels.items():
        if not pix_list:
            raise RuntimeError(f"Empty part extracted: {name}")
        py = np.array([p[0] for p in pix_list], dtype=np.int32)
        px = np.array([p[1] for p in pix_list], dtype=np.int32)
        y0, y1 = int(py.min()), int(py.max()) + 1
        x0, x1 = int(px.min()), int(px.max()) + 1
        canvas = np.zeros((y1 - y0, x1 - x0, 4), dtype=np.uint8)
        canvas[py - y0, px - x0] = clean[py, px]
        if remove_inner_white_keys and name in remove_inner_white_keys:
            canvas = scrub_alpha_and_halo(canvas, alpha_floor=10, remove_inner_white=True)
        parts[name] = canvas
    return parts


def split_torso_capelet_and_skirt(raw_torso: np.ndarray) -> tuple[np.ndarray, np.ndarray, tuple[float, float]]:
    """Split raw torso into upper ragged capelet and darker shadowed lower skirt with shared anchor."""
    h, w, _ = raw_torso.shape
    xs = np.arange(w)
    yy = np.arange(h)[:, None]

    cape_hem_pts = [
        (0, 428),
        (45, 405),
        (75, 412),
        (112, 385),
        (145, 370),
        (175, 388),
        (194, 410),
        (226, 384),
        (255, 380),
        (270, 402),
        (266, 456),
        (304, 426),
        (324, 398),
        (345, 394),
        (352, 415),
        (368, 392),
        (398, 336),
        (412, 355),
        (427, 318),
        (445, 245),
        (458, 250),
        (494, 376),
        (512, 412),
        (518, 496),
        (556, 434),
        (576, 452),
        (590, 478),
        (606, 426),
        (636, 444),
        (664, 464),
        (703, 502),
    ]
    hem_y = np.interp(xs, [pt[0] for pt in cape_hem_pts], [pt[1] for pt in cape_hem_pts])
    capelet = raw_torso.copy()
    capelet[yy > hem_y[None, :]] = 0

    skirt_top_pts = [
        (0, 620),
        (150, 505),
        (195, 425),
        (245, 320),
        (330, 240),
        (445, 195),
        (535, 265),
        (585, 385),
        (612, 505),
        (703, 620),
    ]
    skirt_top_y = np.interp(xs, [pt[0] for pt in skirt_top_pts], [pt[1] for pt in skirt_top_pts])
    skirt = raw_torso.copy()
    skirt[yy < skirt_top_y[None, :]] = 0
    # Darken lower skirt midtones so the foreground drawing arm pops cleanly in front of it!
    skirt = adjust_midtone_value(skirt, 0.74)

    shared_anchor = (445.0, 222.0)
    return capelet, skirt, shared_anchor


def split_skeletal_leg(raw_leg: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray, dict[str, tuple[float, float]]]:
    """Split straight vertical skeletal leg into 3 clean rigid pieces: thigh, shin, boot with joint overlap."""
    h, w, _ = raw_leg.shape
    # Pixel-verified landmarks on 136x477 leg-full: hip=20, kneeBall=224, ankleCuff=392, sole=474
    knee_y = round(h * (224.0 / 477.0))
    ankle_y = round(h * (392.0 / 477.0))

    thigh = raw_leg.copy()
    thigh[min(h, knee_y + 14) :, :, :] = 0

    shin = raw_leg.copy()
    shin[: max(0, knee_y - 12), :, :] = 0
    shin[min(h, ankle_y + 4) :, :, :] = 0
    shin = scrub_alpha_and_halo(shin, alpha_floor=10, remove_inner_white=True)

    boot = raw_leg.copy()
    boot[: max(0, ankle_y - 16), :, :] = 0

    # Measure exact X centers at hip, knee, ankle on raw_leg
    a = raw_leg[:, :, 3] > 80
    hip_x = float(np.where(a[max(0, 12):min(h, 30), :])[1].mean())
    knee_x = float(np.where(a[max(0, knee_y - 10):min(h, knee_y + 10), :])[1].mean())
    ankle_x = float(np.where(a[max(0, ankle_y - 24):min(h, ankle_y - 4), :])[1].mean())

    landmarks = {
        "hip": (hip_x, 20.0),
        "knee": (knee_x, float(knee_y)),
        "ankle": (ankle_x, float(ankle_y)),
    }
    return thigh, shin, boot, landmarks


def find_row_centroid(alpha: np.ndarray, y0: int, y1: int) -> tuple[float, float]:
    y0c = max(0, min(alpha.shape[0] - 1, y0))
    y1c = max(y0c + 1, min(alpha.shape[0], y1))
    ys, xs = np.where(alpha[y0c:y1c, :] > 128)
    if len(xs) == 0:
        ys, xs = np.where(alpha[y0c:y1c, :] > 10)
    if len(xs) == 0:
        return (alpha.shape[1] * 0.5, (y0c + y1c) * 0.5)
    return (float(xs.mean()), float(ys.mean() + y0c))


def find_col_centroid(alpha: np.ndarray, x0: int, x1: int) -> tuple[float, float]:
    x0c = max(0, min(alpha.shape[1] - 1, x0))
    x1c = max(x0c + 1, min(alpha.shape[1], x1))
    ys, xs = np.where(alpha[:, x0c:x1c] > 128)
    if len(xs) == 0:
        ys, xs = np.where(alpha[:, x0c:x1c] > 10)
    if len(xs) == 0:
        return ((x0c + x1c) * 0.5, alpha.shape[0] * 0.5)
    return (float(xs.mean() + x0c), float(ys.mean()))


def calibrate_bow_vertical(arr: np.ndarray) -> tuple[np.ndarray, float]:
    """Rotate recurve bow so upperTip -> lowerTip axis is strictly vertical (0 deg) and grip faces right."""
    alpha = arr[:, :, 3]
    ys, _ = np.where(alpha > 64)
    y_min, y_max = int(ys.min()), int(ys.max())
    span = max(1, y_max - y_min)
    tip_band = max(5, int(span * 0.02))

    ux, uy = find_row_centroid(alpha, y_min, y_min + tip_band)
    lx, ly = find_row_centroid(alpha, y_max - tip_band, y_max + 1)

    dx = ux - lx
    dy_up = ly - uy
    tilt_rad = math.atan2(dx, dy_up)
    tilt_deg = math.degrees(tilt_rad)

    pil = Image.fromarray(arr, mode="RGBA")
    rotated = pil.rotate(tilt_deg, resample=Image.Resampling.BICUBIC, expand=True)
    rot_arr = scrub_alpha_and_halo(np.array(rotated), alpha_floor=10)

    ra = rot_arr[:, :, 3]
    rys, _ = np.where(ra > 64)
    ry_min, ry_max = int(rys.min()), int(rys.max())
    rspan = max(1, ry_max - ry_min)
    rband = max(5, int(rspan * 0.02))
    rux, _ = find_row_centroid(ra, ry_min, ry_min + rband)
    rlx, _ = find_row_centroid(ra, ry_max - rband, ry_max + 1)
    mid_x, _ = find_row_centroid(ra, int(ry_min + rspan * 0.45), int(ry_min + rspan * 0.55))
    tips_mid_x = 0.5 * (rux + rlx)
    if mid_x < tips_mid_x:
        rot_arr = np.fliplr(rot_arr).copy()

    return rot_arr, tilt_deg


def finalize_part(
    arr: np.ndarray,
    out_path: Path,
    forced_scale: float | None = None,
    upscale_min_edge: int | None = None,
) -> tuple[np.ndarray, int, int, int, dict[str, float]]:
    """Tight-crop with 8px padding, cap long edge <= 768px, scrub borders/halos/dirty RGB, save PNG."""
    clean = scrub_alpha_and_halo(arr, alpha_floor=8)
    ys, xs = np.where(clean[:, :, 3] > 8)
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    tight = clean[y0:y1, x0:x1]

    th, tw, _ = tight.shape
    inner_max = MAX_LONG_EDGE - PAD_PX * 2
    if forced_scale is not None:
        scale = forced_scale
    else:
        scale = min(1.0, inner_max / max(tw, th))
        if upscale_min_edge is not None and max(tw, th) < upscale_min_edge:
            scale = min(inner_max / max(tw, th), upscale_min_edge / max(tw, th))
    rw = max(1, round(tw * scale))
    rh = max(1, round(th * scale))

    resized = np.array(
        Image.fromarray(tight, mode="RGBA").resize((rw, rh), Image.Resampling.LANCZOS)
    )
    padded = np.zeros((rh + PAD_PX * 2, rw + PAD_PX * 2, 4), dtype=np.uint8)
    padded[PAD_PX : PAD_PX + rh, PAD_PX : PAD_PX + rw] = resized

    padded = scrub_alpha_and_halo(padded, alpha_floor=8)
    padded[:2, :, 3] = 0
    padded[-2:, :, 3] = 0
    padded[:, :2, 3] = 0
    padded[:, -2:, 3] = 0
    padded[padded[:, :, 3] == 0, :3] = 0

    Image.fromarray(padded, mode="RGBA").save(out_path, format="PNG", optimize=True)
    size_bytes = out_path.stat().st_size
    used_scale = scale
    if size_bytes >= MAX_BYTES:
        used_scale = scale * 0.85
        rw2 = max(1, round(tw * used_scale))
        rh2 = max(1, round(th * used_scale))
        resized2 = np.array(
            Image.fromarray(tight, mode="RGBA").resize((rw2, rh2), Image.Resampling.LANCZOS)
        )
        padded2 = np.zeros((rh2 + PAD_PX * 2, rw2 + PAD_PX * 2, 4), dtype=np.uint8)
        padded2[PAD_PX : PAD_PX + rh2, PAD_PX : PAD_PX + rw2] = resized2
        padded2 = scrub_alpha_and_halo(padded2, alpha_floor=8)
        padded2[:2, :, 3] = 0
        padded2[-2:, :, 3] = 0
        padded2[:, :2, 3] = 0
        padded2[:, -2:, 3] = 0
        padded2[padded2[:, :, 3] == 0, :3] = 0
        Image.fromarray(padded2, mode="RGBA").save(out_path, format="PNG", optimize=True)
        padded = padded2
        size_bytes = out_path.stat().st_size

    meta = {"x0": float(x0), "y0": float(y0), "scale": float(used_scale), "pad": float(PAD_PX)}
    return padded, padded.shape[1], padded.shape[0], size_bytes, meta


def snap_to_opaque(alpha: np.ndarray, px: float, py: float, threshold: int = 128) -> tuple[float, float]:
    h, w = alpha.shape
    ix = max(0, min(w - 1, round(px)))
    iy = max(0, min(h - 1, round(py)))
    if alpha[iy, ix] > threshold:
        return (float(ix), float(iy))
    ys, xs = np.where(alpha > threshold)
    d2 = (xs - px) ** 2 + (ys - py) ** 2
    idx = int(np.argmin(d2))
    return (float(xs[idx]), float(ys[idx]))


def pt(w: int, h: int, x: float, y: float) -> dict[str, Any]:
    rx = round(float(x), 1)
    ry = round(float(y), 1)
    u = round(max(0.0, min(1.0, x / max(1, w))), 4)
    v = round(max(0.0, min(1.0, 1.0 - y / max(1, h))), 4)
    return {
        "pixel": {"x": rx, "y": ry},
        "uv": {"u": u, "v": v},
    }


def measure_horizontal_arm_segment(
    arr: np.ndarray,
    left_frac: float,
    right_frac: float,
) -> tuple[tuple[float, float], tuple[float, float]]:
    a = arr[:, :, 3]
    ys, xs = np.where(a > 100)
    x0, x1 = int(xs.min()), int(xs.max())
    span = max(1, x1 - x0)
    lx_t = x0 + span * left_frac
    rx_t = x0 + span * right_frac
    band = max(6, int(span * 0.08))
    _, ly = find_col_centroid(a, int(lx_t - band * 0.5), int(lx_t + band * 0.5))
    _, ry = find_col_centroid(a, int(rx_t - band * 0.5), int(rx_t + band * 0.5))
    return snap_to_opaque(a, lx_t, ly, 80), snap_to_opaque(a, rx_t, ry, 80)


def verify_stats(arr: np.ndarray, path: Path) -> tuple[int, int, float, int]:
    h, w, _ = arr.shape
    a = arr[:, :, 3]
    halo = int(((a > 10) & (a < 200) & (arr[:, :, :3].min(axis=2) > 220)).sum())
    dirty_zero = int(((a == 0) & (arr[:, :, :3].max(axis=2) > 0)).sum())
    size_bytes = path.stat().st_size
    border_total = 2 * w + 2 * h
    border_zero = int((a[0, :] == 0).sum() + (a[-1, :] == 0).sum() + (a[:, 0] == 0).sum() + (a[:, -1] == 0).sum())
    return size_bytes, halo, 100.0 * border_zero / border_total, dirty_zero


def main() -> None:
    SPRITES_DIR.mkdir(parents=True, exist_ok=True)
    for old_name in OBSOLETE_FILES:
        old_path = SPRITES_DIR / old_name
        if old_path.exists():
            old_path.unlink()

    parts_s1 = extract_sheet_parts(
        SHEET_1,
        {
            "hat": (512, 480),
            "head": (1536, 512),
            "torso": (512, 1420),
            "cloak": (1536, 1460),
        },
    )
    parts_s2 = extract_sheet_parts(
        SHEET_2,
        {
            "arm-front-old": (350, 460),
            "arm-back-old": (1024, 460),
            "quiver": (1690, 450),
            "leg-front-old": (340, 1500),
            "leg-back-old": (1024, 1500),
            "bow-old": (1680, 1460),
        },
    )

    lv2_img = Image.open(LIMBS_V2)
    lv2_w, lv2_h = lv2_img.size
    parts_v2 = extract_sheet_parts(
        LIMBS_V2,
        {
            "draw-arm-upper": (lv2_w * 0.14, lv2_h * 0.20),
            "draw-arm-forearm": (lv2_w * 0.38, lv2_h * 0.20),
            "bow-arm-upper": (lv2_w * 0.62, lv2_h * 0.20),
            "bow-arm-forearm": (lv2_w * 0.85, lv2_h * 0.20),
            "leg-bare": (lv2_w * 0.24, lv2_h * 0.63),
            "leg-full": (lv2_w * 0.50, lv2_h * 0.64),
            "bow": (lv2_w * 0.75, lv2_h * 0.62),
        },
        remove_inner_white_keys={"leg-full"},
    )

    # Split torso into upper capelet + darker shadowed lower skirt with 0px shared registration
    raw_torso = parts_s1["torso"]
    capelet_raw, skirt_raw, shared_torso_anchor = split_torso_capelet_and_skirt(raw_torso)
    shared_torso_scale = min(1.0, (MAX_LONG_EDGE - PAD_PX * 2) / max(raw_torso.shape[0], raw_torso.shape[1]))

    # Split skeletal leg into 3 crisp rigid parts (thigh, shin, flat-soled pointed boot)
    leg_upper_raw, leg_shin_raw, leg_boot_raw, leg_landmarks = split_skeletal_leg(parts_v2["leg-full"])
    # Uniform crisp scale across all 3 leg segments
    leg_uniform_scale = 1.65

    # Value-separate arms so near drawing arm pops brightly in front of darkened skirt!
    draw_arm_upper_raw = adjust_midtone_value(parts_v2["draw-arm-upper"], 1.06)
    draw_arm_forearm_raw = adjust_midtone_value(parts_v2["draw-arm-forearm"], 1.24)
    bow_arm_upper_raw = adjust_midtone_value(parts_v2["bow-arm-upper"], 0.90)
    bow_arm_forearm_raw = adjust_midtone_value(parts_v2["bow-arm-forearm"], 0.94)

    # Calibrate sleek v2 recurve bow strictly vertical (0.00 deg)
    bow_v2_raw, bow_tilt_deg = calibrate_bow_vertical(parts_v2["bow"])

    all_raw: dict[str, np.ndarray] = {
        "hat": parts_s1["hat"],
        "head": parts_s1["head"],
        "capelet": capelet_raw,
        "torso": skirt_raw,
        "cloak": parts_s1["cloak"],
        "quiver": parts_s2["quiver"],
        "draw-arm-upper": draw_arm_upper_raw,
        "draw-arm-forearm": draw_arm_forearm_raw,
        "bow-arm-upper": bow_arm_upper_raw,
        "bow-arm-forearm": bow_arm_forearm_raw,
        "leg-upper": leg_upper_raw,
        "leg-shin": leg_shin_raw,
        "leg-boot": leg_boot_raw,
        "bow": bow_v2_raw,
    }

    ordered_specs = [
        ("hat", "tools/art-sources/archer-sheet-1.png", "archer_rig_hat", None, None),
        ("head", "tools/art-sources/archer-sheet-1.png", "archer_rig_head", None, None),
        ("capelet", "tools/art-sources/archer-sheet-1.png", "archer_rig_capelet", shared_torso_scale, None),
        ("torso", "tools/art-sources/archer-sheet-1.png", "archer_rig_torso", shared_torso_scale, None),
        ("cloak", "tools/art-sources/archer-sheet-1.png", "archer_rig_cloak", None, None),
        ("quiver", "tools/art-sources/archer-sheet-2.png", "archer_rig_quiver", None, None),
        ("draw-arm-upper", "tools/art-sources/archer-limbs-v2.png", "archer_rig_draw_arm_upper", 1.85, None),
        ("draw-arm-forearm", "tools/art-sources/archer-limbs-v2.png", "archer_rig_draw_arm_forearm", 1.85, None),
        ("bow-arm-upper", "tools/art-sources/archer-limbs-v2.png", "archer_rig_bow_arm_upper", 1.85, None),
        ("bow-arm-forearm", "tools/art-sources/archer-limbs-v2.png", "archer_rig_bow_arm_forearm", 1.85, None),
        ("leg-upper", "tools/art-sources/archer-limbs-v2.png", "archer_rig_leg_upper", leg_uniform_scale, None),
        ("leg-shin", "tools/art-sources/archer-limbs-v2.png", "archer_rig_leg_shin", leg_uniform_scale, None),
        ("leg-boot", "tools/art-sources/archer-limbs-v2.png", "archer_rig_leg_boot", leg_uniform_scale, None),
        ("bow", "tools/art-sources/archer-limbs-v2.png", "archer_rig_bow", None, 720),
    ]

    final_imgs: dict[str, np.ndarray] = {}
    crop_metas: dict[str, dict[str, float]] = {}
    manifest_updates: list[dict[str, Any]] = []

    print(f"Bow v2 source tilt compensated: {bow_tilt_deg:.3f} deg")
    print("| File | WxH | KB | Halo | BorderZero% | DirtyZeroRGB |")
    print("|------|-----|----|------|-------------|--------------|")
    for name, src_path, role, forced_sc, up_min in ordered_specs:
        file_name = f"archer-{name}.png"
        out_path = SPRITES_DIR / file_name
        arr, w, h, sz, meta = finalize_part(
            all_raw[name],
            out_path,
            forced_scale=forced_sc,
            upscale_min_edge=up_min,
        )
        final_imgs[name] = arr
        crop_metas[name] = meta
        sz_b, halo, border_pct, dirty_zero = verify_stats(arr, out_path)
        print(f"| {file_name} | {w}x{h} | {sz_b/1024:.1f} | {halo} | {border_pct:.1f}% | {dirty_zero} |")
        manifest_updates.append(
            {
                "id": f"archer-{name}",
                "path": f"/assets/sprites/{file_name}",
                "sourceUnityPath": src_path,
                "role": role,
                "width": w,
                "height": h,
                "colorType": 6,
                "hasAlpha": True,
                "bytes": sz,
                "sha256": sha256_file(out_path),
            }
        )

    def map_raw(part_key: str, rx: float, ry: float) -> tuple[float, float]:
        m = crop_metas[part_key]
        return (
            (rx - m["x0"]) * m["scale"] + m["pad"],
            (ry - m["y0"]) * m["scale"] + m["pad"],
        )

    # Measure all 14 parts precisely into archer-rig-layout.json
    hat_a = final_imgs["hat"][:, :, 3]
    hh, hw = hat_a.shape
    hys, hxs = np.where(hat_a > 128)
    top_mask = hys < hys.min() + (hys.max() - hys.min()) * 0.45
    tx_idx = int(np.argmin(hxs[top_mask] * 1.15 + hys[top_mask]))
    hat_tip = snap_to_opaque(hat_a, float(hxs[top_mask][tx_idx]), float(hys[top_mask][tx_idx]))
    hat_crown = snap_to_opaque(hat_a, hw * 0.49, hh * 0.62)

    head_a = final_imgs["head"][:, :, 3]
    hdh, hdw = head_a.shape
    hd_rgb = final_imgs["head"][:, :, :3]
    mask_px = (head_a > 200) & (hd_rgb.mean(axis=2) > 155)
    mys, mxs = np.where(mask_px)
    mask_cx, mask_top, mask_bot = float(mxs.mean()), float(mys.min()), float(mys.max())
    head_neck = snap_to_opaque(head_a, mask_cx, mask_bot - 6)
    head_hat_anchor = snap_to_opaque(head_a, mask_cx - 6, mask_top + (mask_bot - mask_top) * 0.14)
    hd_ys, hd_xs = np.where(head_a > 128)
    ht_i = int(np.argmax((hdw - hd_xs) * 0.9 + hd_ys))
    head_hair_tip = snap_to_opaque(head_a, float(hd_xs[ht_i]), float(hd_ys[ht_i]))

    cap_a = final_imgs["capelet"][:, :, 3]
    cph, cpw = cap_a.shape
    cap_pivot = snap_to_opaque(cap_a, *map_raw("capelet", *shared_torso_anchor))
    cap_neck_socket = snap_to_opaque(cap_a, *map_raw("capelet", 435.0, 96.0))
    cap_clasp = snap_to_opaque(cap_a, *map_raw("capelet", 458.0, 178.0))

    torso_a = final_imgs["torso"][:, :, 3]
    trh, trw = torso_a.shape
    torso_pivot = snap_to_opaque(torso_a, *map_raw("torso", *shared_torso_anchor))
    shoulder_front = snap_to_opaque(torso_a, *map_raw("torso", 518.0, 318.0))
    shoulder_back = snap_to_opaque(torso_a, *map_raw("torso", 252.0, 314.0))
    hip_center = snap_to_opaque(torso_a, *map_raw("torso", 378.0, 525.0))

    cloak_a = final_imgs["cloak"][:, :, 3]
    clh, clw = cloak_a.shape
    cloak_collar = snap_to_opaque(cloak_a, *find_row_centroid(cloak_a, int(clh * 0.05), int(clh * 0.16)))
    cloak_mid_upper = snap_to_opaque(cloak_a, *find_row_centroid(cloak_a, int(clh * 0.30), int(clh * 0.42)))
    cloak_mid_lower = snap_to_opaque(cloak_a, *find_row_centroid(cloak_a, int(clh * 0.56), int(clh * 0.68)))
    cl_ys, cl_xs = np.where(cloak_a > 128)
    hem_i = int(np.argmax((clw - cl_xs) * 0.8 + cl_ys * 0.7))
    cloak_hem = snap_to_opaque(cloak_a, float(cl_xs[hem_i]), float(cl_ys[hem_i]))

    qv_a = final_imgs["quiver"][:, :, 3]
    qvh, qvw = qv_a.shape
    qv_ys, qv_xs = np.where(qv_a > 128)
    qv_hip = snap_to_opaque(qv_a, *find_row_centroid(qv_a, int(qvh * 0.45), int(qvh * 0.62)))
    qv_top_mask = qv_ys < qv_ys.min() + (qv_ys.max() - qv_ys.min()) * 0.22
    qv_grab = snap_to_opaque(qv_a, float(qv_xs[qv_top_mask].mean()), float(qv_ys[qv_top_mask].mean()))

    # 4 rigid arm segments (horizontal left -> right)
    dau_w, dau_h = final_imgs["draw-arm-upper"].shape[1], final_imgs["draw-arm-upper"].shape[0]
    dau_sh, dau_el = measure_horizontal_arm_segment(final_imgs["draw-arm-upper"], 0.16, 0.90)

    daf_w, daf_h = final_imgs["draw-arm-forearm"].shape[1], final_imgs["draw-arm-forearm"].shape[0]
    daf_el, daf_hand = measure_horizontal_arm_segment(final_imgs["draw-arm-forearm"], 0.10, 0.88)

    bau_w, bau_h = final_imgs["bow-arm-upper"].shape[1], final_imgs["bow-arm-upper"].shape[0]
    bau_sh, bau_el = measure_horizontal_arm_segment(final_imgs["bow-arm-upper"], 0.16, 0.90)

    baf_w, baf_h = final_imgs["bow-arm-forearm"].shape[1], final_imgs["bow-arm-forearm"].shape[0]
    baf_el, baf_grip = measure_horizontal_arm_segment(final_imgs["bow-arm-forearm"], 0.11, 0.86)

    # 3 rigid leg segments (thigh, shin, boot — shared front & back!)
    lu_a = final_imgs["leg-upper"][:, :, 3]
    lu_h, lu_w = lu_a.shape
    lu_hip = snap_to_opaque(lu_a, *map_raw("leg-upper", *leg_landmarks["hip"]), 60)
    lu_knee = snap_to_opaque(lu_a, *map_raw("leg-upper", *leg_landmarks["knee"]), 60)

    ls_a = final_imgs["leg-shin"][:, :, 3]
    ls_h, ls_w = ls_a.shape
    ls_knee = snap_to_opaque(ls_a, *map_raw("leg-shin", *leg_landmarks["knee"]), 60)
    ls_ankle = snap_to_opaque(ls_a, *map_raw("leg-shin", *leg_landmarks["ankle"]), 60)

    lb_a = final_imgs["leg-boot"][:, :, 3]
    lb_h, lb_w = lb_a.shape
    lb_ankle = snap_to_opaque(lb_a, *map_raw("leg-boot", *leg_landmarks["ankle"]), 60)
    lb_ys, lb_xs = np.where(lb_a > 100)
    lb_sole_y = float(lb_ys.max())
    lb_toe = snap_to_opaque(lb_a, float(lb_xs.max()) - 4, lb_sole_y - 3, 60)

    # Sleek v2 bow (dead vertical)
    bow_a = final_imgs["bow"][:, :, 3]
    bh, bw = bow_a.shape
    bys, _ = np.where(bow_a > 128)
    by_min, by_max = int(bys.min()), int(bys.max())
    b_band = max(5, int((by_max - by_min) * 0.02))
    upper_tip = snap_to_opaque(bow_a, *find_row_centroid(bow_a, by_min, by_min + b_band), 128)
    lower_tip = snap_to_opaque(bow_a, *find_row_centroid(bow_a, by_max - b_band, by_max + 1), 128)
    bow_grip = snap_to_opaque(
        bow_a,
        *find_row_centroid(bow_a, int(by_min + (by_max - by_min) * 0.46), int(by_min + (by_max - by_min) * 0.54)),
        128,
    )

    layout: dict[str, Any] = {
        "version": 2,
        "uvOrigin": "bottom-left",
        "facing": "right",
        "calibration": {
            "bowSourceTiltDeg": round(bow_tilt_deg, 3),
            "bowPostDeltaXOverHeight": round(abs(upper_tip[0] - lower_tip[0]) / max(1, bh), 5),
            "rigidLimbSegments": True,
        },
        "sourceSheets": {
            "sheet1": "tools/art-sources/archer-sheet-1.png",
            "sheet2": "tools/art-sources/archer-sheet-2.png",
            "limbsV2": "tools/art-sources/archer-limbs-v2.png",
        },
        "parts": {
            "cloak": {
                "file": "archer-cloak.png",
                "width": clw,
                "height": clh,
                "zOrder": 0,
                "attachTo": "torso",
                "attachOffset": {"x": -18, "y": -8},
                "worldScale": 1.32,
                "pivot": pt(clw, clh, *cloak_collar),
                "joints": {
                    "collar": pt(clw, clh, *cloak_collar),
                    "midUpper": pt(clw, clh, *cloak_mid_upper),
                    "midLower": pt(clw, clh, *cloak_mid_lower),
                    "hemTip": pt(clw, clh, *cloak_hem),
                },
            },
            "quiver": {
                "file": "archer-quiver.png",
                "width": qvw,
                "height": qvh,
                "zOrder": 1,
                "attachTo": "torso.hip",
                "attachOffset": {"x": -48, "y": -92},
                "worldScale": 0.62,
                "pivot": pt(qvw, qvh, *qv_hip),
                "joints": {
                    "hipAttach": pt(qvw, qvh, *qv_hip),
                    "arrowGrabPoint": pt(qvw, qvh, *qv_grab),
                },
            },
            "legUpper": {
                "file": "archer-leg-upper.png",
                "width": lu_w,
                "height": lu_h,
                "zOrder": 2,
                "attachTo": "torso.hip",
                "attachOffset": {"x": 0, "y": 0},
                "worldScale": 0.84,
                "pivot": pt(lu_w, lu_h, *lu_hip),
                "joints": {
                    "hip": pt(lu_w, lu_h, *lu_hip),
                    "knee": pt(lu_w, lu_h, *lu_knee),
                },
            },
            "legShin": {
                "file": "archer-leg-shin.png",
                "width": ls_w,
                "height": ls_h,
                "zOrder": 3,
                "attachTo": "legUpper.knee",
                "attachOffset": {"x": 0, "y": 0},
                "worldScale": 0.84,
                "pivot": pt(ls_w, ls_h, *ls_knee),
                "joints": {
                    "knee": pt(ls_w, ls_h, *ls_knee),
                    "ankle": pt(ls_w, ls_h, *ls_ankle),
                },
            },
            "legBoot": {
                "file": "archer-leg-boot.png",
                "width": lb_w,
                "height": lb_h,
                "zOrder": 4,
                "attachTo": "legShin.ankle",
                "attachOffset": {"x": 0, "y": 0},
                "worldScale": 0.84,
                "pivot": pt(lb_w, lb_h, *lb_ankle),
                "joints": {
                    "ankle": pt(lb_w, lb_h, *lb_ankle),
                    "toe": pt(lb_w, lb_h, *lb_toe),
                },
            },
            "bowArmUpper": {
                "file": "archer-bow-arm-upper.png",
                "width": bau_w,
                "height": bau_h,
                "zOrder": 5,
                "attachTo": "torso.shoulderFront",
                "attachOffset": {"x": 0, "y": 0},
                "worldScale": 0.68,
                "pivot": pt(bau_w, bau_h, *bau_sh),
                "joints": {
                    "shoulder": pt(bau_w, bau_h, *bau_sh),
                    "elbow": pt(bau_w, bau_h, *bau_el),
                },
            },
            "bowArmForearm": {
                "file": "archer-bow-arm-forearm.png",
                "width": baf_w,
                "height": baf_h,
                "zOrder": 6,
                "attachTo": "bowArmUpper.elbow",
                "attachOffset": {"x": 0, "y": 0},
                "worldScale": 0.68,
                "pivot": pt(baf_w, baf_h, *baf_el),
                "joints": {
                    "elbow": pt(baf_w, baf_h, *baf_el),
                    "handGrip": pt(baf_w, baf_h, *baf_grip),
                },
            },
            "torso": {
                "file": "archer-torso.png",
                "width": trw,
                "height": trh,
                "zOrder": 7,
                "attachTo": "root",
                "attachOffset": {"x": 0, "y": 0},
                "worldScale": 0.86,
                "pivot": pt(trw, trh, *torso_pivot),
                "joints": {
                    "collar": pt(trw, trh, *torso_pivot),
                    "shoulderFront": pt(trw, trh, *shoulder_front),
                    "shoulderBack": pt(trw, trh, *shoulder_back),
                    "hip": pt(trw, trh, *hip_center),
                },
            },
            "bow": {
                "file": "archer-bow.png",
                "width": bw,
                "height": bh,
                "zOrder": 8,
                "attachTo": "bowArmForearm.handGrip",
                "attachOffset": {"x": 0, "y": 0},
                "worldScale": 1.62,
                "pivot": pt(bw, bh, *bow_grip),
                "joints": {
                    "grip": pt(bw, bh, *bow_grip),
                    "upperTip": pt(bw, bh, *upper_tip),
                    "lowerTip": pt(bw, bh, *lower_tip),
                },
            },
            "drawArmUpper": {
                "file": "archer-draw-arm-upper.png",
                "width": dau_w,
                "height": dau_h,
                "zOrder": 9,
                "attachTo": "torso.shoulderBack",
                "attachOffset": {"x": 0, "y": 0},
                "worldScale": 0.70,
                "pivot": pt(dau_w, dau_h, *dau_sh),
                "joints": {
                    "shoulder": pt(dau_w, dau_h, *dau_sh),
                    "elbow": pt(dau_w, dau_h, *dau_el),
                },
            },
            "drawArmForearm": {
                "file": "archer-draw-arm-forearm.png",
                "width": daf_w,
                "height": daf_h,
                "zOrder": 10,
                "attachTo": "drawArmUpper.elbow",
                "attachOffset": {"x": 0, "y": 0},
                "worldScale": 0.70,
                "pivot": pt(daf_w, daf_h, *daf_el),
                "joints": {
                    "elbow": pt(daf_w, daf_h, *daf_el),
                    "handNock": pt(daf_w, daf_h, *daf_hand),
                },
            },
            "capelet": {
                "file": "archer-capelet.png",
                "width": cpw,
                "height": cph,
                "zOrder": 11,
                "attachTo": "torso.collar",
                "attachOffset": {"x": 0, "y": 0},
                "worldScale": 0.86,
                "pivot": pt(cpw, cph, *cap_pivot),
                "joints": {
                    "collar": pt(cpw, cph, *cap_pivot),
                    "clasp": pt(cpw, cph, *cap_clasp),
                    "neckSocket": pt(cpw, cph, *cap_neck_socket),
                },
            },
            "head": {
                "file": "archer-head.png",
                "width": hdw,
                "height": hdh,
                "zOrder": 12,
                "attachTo": "capelet.neckSocket",
                "attachOffset": {"x": 4, "y": 8},
                "worldScale": 0.74,
                "pivot": pt(hdw, hdh, *head_neck),
                "joints": {
                    "neck": pt(hdw, hdh, *head_neck),
                    "hatAnchor": pt(hdw, hdh, *head_hat_anchor),
                    "hairTipAnchor": pt(hdw, hdh, *head_hair_tip),
                },
            },
            "hat": {
                "file": "archer-hat.png",
                "width": hw,
                "height": hh,
                "zOrder": 13,
                "attachTo": "head.hatAnchor",
                "attachOffset": {"x": -4, "y": -26},
                "worldScale": 1.00,
                "pivot": pt(hw, hh, *hat_crown),
                "joints": {
                    "crownAnchor": pt(hw, hh, *hat_crown),
                    "tipAnchor": pt(hw, hh, *hat_tip),
                },
            },
        },
    }

    LAYOUT_PATH.write_text(
        json.dumps(layout, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    # Update manifest idempotently: drop obsolete 1-piece limbs, keep all 24 other assets + 14 archer v2 parts
    existing = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    drop_ids = {f.replace(".png", "") for f in OBSOLETE_FILES} | {m["id"] for m in manifest_updates}
    merged = [e for e in existing if e["id"] not in drop_ids] + manifest_updates
    MANIFEST_PATH.write_text(
        json.dumps(merged, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    print(f"[MANIFEST] Total entries: {len(merged)}")
    print(f"[BOW v2] upperTip={upper_tip}, lowerTip={lower_tip}, |dx|/H={abs(upper_tip[0] - lower_tip[0]) / max(1, bh):.5f}")


if __name__ == "__main__":
    main()
