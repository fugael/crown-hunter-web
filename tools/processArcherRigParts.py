"""Build the 15-part Master-Fidelity Archer v3 pack combining direct 2048x2048 master cuts with clean Spine segments."""

from __future__ import annotations

import hashlib
import json
import math
from collections import deque
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
MASTER_REF = ROOT / "tools" / "art-sources" / "archer-master-ref.png.png"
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
        inner_white = (
            (out[:, :, 3] > 10)
            & (rgb.min(axis=2) > 225)
            & ((rgb.max(axis=2) - rgb.min(axis=2)) < 18)
        )
        out[inner_white, 3] = 0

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
    out = arr.copy()
    mask = out[:, :, 3] > 10
    rgb = out[mask, :3].astype(np.float32)
    luma = rgb.mean(axis=1, keepdims=True)
    blend = np.clip((luma - 18.0) / 36.0, 0.0, 1.0)
    adjusted = rgb * (1.0 + (factor - 1.0) * blend)
    out[mask, :3] = np.clip(np.round(adjusted), 0, 255).astype(np.uint8)
    out[out[:, :, 3] == 0, :3] = 0
    return out


def poly_mask(w: int, h: int, pts: list[tuple[int, int]]) -> np.ndarray:
    m = Image.new("L", (w, h), 0)
    ImageDraw.Draw(m).polygon(pts, fill=255)
    return np.array(m) > 127


def line_mask(w: int, h: int, p0: tuple[float, float], p1: tuple[float, float], half_w: float) -> np.ndarray:
    xs = np.arange(w)[None, :]
    ys = np.arange(h)[:, None]
    x0, y0 = p0
    x1, y1 = p1
    dx, dy = x1 - x0, y1 - y0
    l2 = dx * dx + dy * dy
    t = np.clip(((xs - x0) * dx + (ys - y0) * dy) / max(1.0, l2), 0.0, 1.0)
    px = x0 + t * dx
    py = y0 + t * dy
    return ((xs - px) ** 2 + (ys - py) ** 2) <= (half_w * half_w)


def inpaint_thin_line(img: np.ndarray, lmask: np.ndarray) -> np.ndarray:
    """Erase a thin 4-8px crossing bowstring/arrow line cleanly using horizontal opaque neighbors."""
    out = img.copy()
    h, w, _ = out.shape
    ys_l, xs_l = np.where(lmask & (out[:, :, 3] > 20))
    for y, x in zip(ys_l, xs_l):
        samples = []
        for dx in (-16, -11, 11, 16):
            nx = x + dx
            if 0 <= nx < w and not lmask[y, nx] and out[y, nx, 3] > 180:
                samples.append(out[y, nx, :3].astype(np.float32))
        if samples:
            out[y, x, :3] = np.clip(np.median(samples, axis=0), 0, 255).astype(np.uint8)
            out[y, x, 3] = 255
    return out


def extract_sheet_parts(
    sheet_path: Path,
    major_targets: dict[str, tuple[float, float]],
) -> dict[str, np.ndarray]:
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
        py = np.array([p[0] for p in pix_list], dtype=np.int32)
        px = np.array([p[1] for p in pix_list], dtype=np.int32)
        y0, y1 = int(py.min()), int(py.max()) + 1
        x0, x1 = int(px.min()), int(px.max()) + 1
        canvas = np.zeros((y1 - y0, x1 - x0, 4), dtype=np.uint8)
        canvas[py - y0, px - x0] = clean[py, px]
        parts[name] = canvas
    return parts


def extract_master_body_and_legs(
    master_ref: np.ndarray,
    sheet1_torso: np.ndarray,
) -> dict[str, Any]:
    """Extract capelet, long diagonal tattered skirt (torso), master left shin, and both sleek master boots."""
    h, w, _ = master_ref.shape
    xs_grid = np.arange(w)[None, :]
    ys_grid = np.arange(h)[:, None]

    string_upper = line_mask(w, h, (1515, 580), (1120, 1110), 8.5)
    string_lower = line_mask(w, h, (1120, 1110), (1035, 1790), 8.5)
    arrow_line = line_mask(w, h, (1095, 1135), (1770, 1415), 14.0)

    # 1. CAPELET directly from master (clean collar + bone clasp + ragged upper mantle, zero string/hair debris)
    capelet_m = poly_mask(w, h, [
        (672, 708), (775, 682), (885, 635), (952, 608), (1016, 636),
        (1100, 656), (1174, 636), (1216, 604), (1256, 654), (1320, 845),
        (1358, 1072), (1310, 1005), (1268, 976), (1245, 1035), (1220, 975),
        (1170, 1068), (1145, 945), (1120, 840), (1095, 810), (1045, 905),
        (1015, 942), (960, 1025), (942, 955), (905, 988), (865, 960),
        (820, 992), (775, 955), (735, 978), (672, 992),
    ])
    capelet = np.zeros_like(master_ref)
    capelet[capelet_m] = master_ref[capelet_m]
    # Remove any detached hair wisps above collar rim and exterior bowstring stub on right shoulder
    capelet[(ys_grid < 636) & (xs_grid < 940)] = 0
    capelet[(ys_grid < 645) & (xs_grid > 1225)] = 0
    capelet[string_upper & (xs_grid > 1280) & (ys_grid < 905)] = 0
    # Strip any tiny disconnected specks (< 400px) from capelet so outer silhouette is 100% razor clean
    capelet = inpaint_thin_line(capelet, string_upper & capelet_m & (capelet[:, :, 3] > 20))
    ch_a = capelet[:, :, 3] > 20
    # Keep only the single largest connected component of capelet (kills stray 15px string/hair wisps forever!)
    vis = np.zeros_like(ch_a, dtype=bool)
    best_pix: list[tuple[int, int]] = []
    cys, cxs = np.where(ch_a)
    for sy, sx in zip(cys, cxs):
        isy, isx = int(sy), int(sx)
        if vis[isy, isx]:
            continue
        q: deque[tuple[int, int]] = deque([(isy, isx)])
        vis[isy, isx] = True
        pix: list[tuple[int, int]] = []
        while q:
            cy, cx = q.popleft()
            pix.append((cy, cx))
            for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                if 0 <= ny < h and 0 <= nx < w and not vis[ny, nx] and ch_a[ny, nx]:
                    vis[ny, nx] = True
                    q.append((ny, nx))
        if len(pix) > len(best_pix):
            best_pix = pix
    clean_cap = np.zeros_like(capelet)
    if best_pix:
        py = np.array([p[0] for p in best_pix], dtype=np.int32)
        px = np.array([p[1] for p in best_pix], dtype=np.int32)
        clean_cap[py, px] = capelet[py, px]
    capelet = clean_cap

    # 2. LONG DIAGONAL TATTERED SKIRT (torso) directly from master!
    # Patch the narrow band occluded by drawArmForearm using REAL artist-drawn dark cross-hatched tunic from sheet1_torso!
    draw_arm_occl = poly_mask(w, h, [
        (725, 940), (855, 940), (890, 1020), (1055, 1060), (1175, 1095),
        (1175, 1185), (1025, 1185), (755, 1135), (725, 1050),
    ])
    quiver_excl = poly_mask(w, h, [
        (580, 990), (775, 990), (785, 1140), (745, 1275), (650, 1275), (580, 1170),
    ])
    torso_m = poly_mask(w, h, [
        (755, 795), (1222, 795), (1245, 1140), (1302, 1465), (1220, 1495),
        (1165, 1420), (1075, 1595), (960, 1660), (885, 1575), (710, 1665),
        (480, 1775), (480, 1520), (695, 1265), (770, 1145),
    ]) & ~quiver_excl
    torso = np.zeros_like(master_ref)
    torso[torso_m] = master_ref[torso_m]
    # Remove any thin string/arrow sliver sticking past skirt edge
    torso[arrow_line & (xs_grid > 1225) & (ys_grid < 1245)] = 0
    torso = inpaint_thin_line(torso, (string_upper | string_lower) & torso_m)
    torso = inpaint_thin_line(torso, arrow_line & torso_m)

    # Extract real cross-hatched dark tunic texture patch from sheet1_torso (un-occluded ribbed lower tunic!)
    s1_h, s1_w, _ = sheet1_torso.shape
    tunic_patch = sheet1_torso[int(s1_h * 0.42):int(s1_h * 0.72), int(s1_w * 0.34):int(s1_w * 0.72)]
    tunic_patch = adjust_midtone_value(tunic_patch, 0.78)
    patch_pil = Image.fromarray(tunic_patch, mode="RGBA").resize((520, 290), Image.Resampling.LANCZOS)
    patch_arr = np.array(patch_pil)
    occl_mask = draw_arm_occl & torso_m
    oy, ox = np.where(occl_mask)
    for y, x in zip(oy, ox):
        py = min(289, max(0, y - 920))
        px = min(519, max(0, x - 700))
        if patch_arr[py, px, 3] > 180:
            torso[y, x, :3] = patch_arr[py, px, :3]
            torso[y, x, 3] = 255
        else:
            torso[y, x] = [28, 27, 29, 255]
    # Gently darken upper chest under drawArm so the bright near drawing arm pops cleanly off it
    torso = adjust_midtone_value(torso, 0.88)

    # 3. MASTER LEFT SHIN (100% pure un-occluded needle-thin ink shin + delicate knee — zero skirt/boot corners!)
    shin_m = poly_mask(w, h, [(820, 1578), (886, 1578), (840, 1796), (784, 1796)])
    shin_raw = np.zeros_like(master_ref)
    shin_raw[shin_m] = master_ref[shin_m]
    sy, sx = np.where(shin_raw[:, :, 3] > 20)
    shin_crop = shin_raw[sy.min():sy.max()+1, sx.min():sx.max()+1]
    # Rotate CCW by +10.8 deg so knee->ankle is strictly vertical!
    shin_vert = np.array(
        Image.fromarray(shin_crop, mode="RGBA").rotate(10.8, resample=Image.Resampling.BICUBIC, expand=True)
    )
    shin_vert = scrub_alpha_and_halo(shin_vert, alpha_floor=12)

    # 4. MASTER THIGH (matching exact master shin width & ink-black stroke, hidden mostly under long skirt!)
    thigh_w, thigh_h = 68, 286
    thigh_img = Image.new("RGBA", (thigh_w, thigh_h), (0, 0, 0, 0))
    td = ImageDraw.Draw(thigh_img)
    td.rounded_rectangle([20, 8, 48, 260], radius=14, fill=(14, 14, 16, 255), outline=(6, 6, 8, 255), width=3)
    td.ellipse([15, 236, 53, 274], fill=(18, 18, 20, 255), outline=(6, 6, 8, 255), width=3)
    td.line([(27, 26), (27, 238)], fill=(62, 59, 56, 200), width=3)
    td.line([(41, 32), (41, 234)], fill=(44, 42, 42, 180), width=2)
    thigh_arr = np.array(thigh_img)

    # 5. MASTER RIGHT & LEFT SLEEK GOTHIC BOOTS (100% literal pixels from master_ref!)
    boot_r_m = poly_mask(w, h, [(1195, 1782), (1302, 1782), (1415, 1865), (1415, 1930), (1195, 1930)])
    boot_r = np.zeros_like(master_ref)
    boot_r[boot_r_m] = master_ref[boot_r_m]

    boot_l_m = poly_mask(w, h, [(758, 1782), (860, 1782), (860, 1962), (678, 1962), (678, 1875)])
    boot_l = np.zeros_like(master_ref)
    boot_l[boot_l_m] = master_ref[boot_l_m]

    # Shared registration anchor between capelet & torso directly below bone clasp on 2048x2048 master canvas!
    shared_anchor = (1095.0, 818.0)
    return {
        "capelet": capelet,
        "torso": torso,
        "leg_upper": thigh_arr,
        "leg_shin": shin_vert,
        "leg_boot": boot_r,
        "leg_boot_left": boot_l,
        "shared_anchor": shared_anchor,
    }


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
    alpha = arr[:, :, 3]
    ys, _ = np.where(alpha > 64)
    y_min, y_max = int(ys.min()), int(ys.max())
    span = max(1, y_max - y_min)
    tip_band = max(5, int(span * 0.02))
    ux, uy = find_row_centroid(alpha, y_min, y_min + tip_band)
    lx, ly = find_row_centroid(alpha, y_max - tip_band, y_max + 1)
    tilt_deg = math.degrees(math.atan2(ux - lx, ly - uy))
    rotated = Image.fromarray(arr, mode="RGBA").rotate(tilt_deg, resample=Image.Resampling.BICUBIC, expand=True)
    rot_arr = scrub_alpha_and_halo(np.array(rotated), alpha_floor=10)
    ra = rot_arr[:, :, 3]
    rys, _ = np.where(ra > 64)
    ry_min, ry_max = int(rys.min()), int(rys.max())
    rspan = max(1, ry_max - ry_min)
    rband = max(5, int(rspan * 0.02))
    rux, _ = find_row_centroid(ra, ry_min, ry_min + rband)
    rlx, _ = find_row_centroid(ra, ry_max - rband, ry_max + 1)
    mid_x, _ = find_row_centroid(ra, int(ry_min + rspan * 0.45), int(ry_min + rspan * 0.55))
    if mid_x < 0.5 * (rux + rlx):
        rot_arr = np.fliplr(rot_arr).copy()
    return rot_arr, tilt_deg


def finalize_part(
    arr: np.ndarray,
    out_path: Path,
    forced_scale: float | None = None,
    upscale_min_edge: int | None = None,
) -> tuple[np.ndarray, int, int, int, dict[str, float]]:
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
    return {"pixel": {"x": rx, "y": ry}, "uv": {"u": u, "v": v}}


def measure_horizontal_arm_segment(
    arr: np.ndarray,
    left_frac: float,
    right_frac: float,
) -> tuple[tuple[float, float], tuple[float, float]]:
    a = arr[:, :, 3]
    _, xs = np.where(a > 100)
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

    master_ref = np.array(Image.open(MASTER_REF).convert("RGBA"))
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
    )

    master_parts = extract_master_body_and_legs(master_ref, parts_s1["torso"])
    # Uniform pixel scale across capelet & long skirt (both ~980px max on 2048 canvas -> 0.72 fits <= 768px!)
    shared_body_scale = 0.72
    # Uniform crisp scale for master boots & legs
    leg_master_scale = 1.45

    draw_arm_upper_raw = adjust_midtone_value(parts_v2["draw-arm-upper"], 0.86)
    draw_arm_forearm_raw = adjust_midtone_value(parts_v2["draw-arm-forearm"], 1.04)
    bow_arm_upper_raw = adjust_midtone_value(parts_v2["bow-arm-upper"], 0.90)
    bow_arm_forearm_raw = adjust_midtone_value(parts_v2["bow-arm-forearm"], 0.94)
    bow_v2_raw, bow_tilt_deg = calibrate_bow_vertical(parts_v2["bow"])

    all_raw: dict[str, np.ndarray] = {
        "hat": parts_s1["hat"],
        "head": parts_s1["head"],
        "capelet": master_parts["capelet"],
        "torso": master_parts["torso"],
        "cloak": parts_s1["cloak"],
        "quiver": parts_s2["quiver"],
        "draw-arm-upper": draw_arm_upper_raw,
        "draw-arm-forearm": draw_arm_forearm_raw,
        "bow-arm-upper": bow_arm_upper_raw,
        "bow-arm-forearm": bow_arm_forearm_raw,
        "leg-upper": master_parts["leg_upper"],
        "leg-shin": master_parts["leg_shin"],
        "leg-boot": master_parts["leg_boot"],
        "leg-boot-left": master_parts["leg_boot_left"],
        "bow": bow_v2_raw,
    }

    ordered_specs = [
        ("hat", "tools/art-sources/archer-sheet-1.png", "archer_rig_hat", None, None),
        ("head", "tools/art-sources/archer-sheet-1.png", "archer_rig_head", None, None),
        ("capelet", "tools/art-sources/archer-master-ref.png.png", "archer_rig_capelet", shared_body_scale, None),
        ("torso", "tools/art-sources/archer-master-ref.png.png", "archer_rig_torso", shared_body_scale, None),
        ("cloak", "tools/art-sources/archer-sheet-1.png", "archer_rig_cloak", None, None),
        ("quiver", "tools/art-sources/archer-sheet-2.png", "archer_rig_quiver", None, None),
        ("draw-arm-upper", "tools/art-sources/archer-limbs-v2.png", "archer_rig_draw_arm_upper", 1.85, None),
        ("draw-arm-forearm", "tools/art-sources/archer-limbs-v2.png", "archer_rig_draw_arm_forearm", 1.85, None),
        ("bow-arm-upper", "tools/art-sources/archer-limbs-v2.png", "archer_rig_bow_arm_upper", 1.85, None),
        ("bow-arm-forearm", "tools/art-sources/archer-limbs-v2.png", "archer_rig_bow_arm_forearm", 1.85, None),
        ("leg-upper", "tools/art-sources/archer-master-ref.png.png", "archer_rig_leg_upper", leg_master_scale, None),
        ("leg-shin", "tools/art-sources/archer-master-ref.png.png", "archer_rig_leg_shin", leg_master_scale, None),
        ("leg-boot", "tools/art-sources/archer-master-ref.png.png", "archer_rig_leg_boot", leg_master_scale, None),
        ("leg-boot-left", "tools/art-sources/archer-master-ref.png.png", "archer_rig_leg_boot_left", leg_master_scale, None),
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

    # Measure all 15 parts into archer-rig-layout.json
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

    # Exact 0px shared registration between master capelet & master long skirt torso!
    shared_anchor = master_parts["shared_anchor"]
    cap_a = final_imgs["capelet"][:, :, 3]
    cph, cpw = cap_a.shape
    cap_pivot = snap_to_opaque(cap_a, *map_raw("capelet", *shared_anchor), 60)
    cap_neck_socket = snap_to_opaque(cap_a, *map_raw("capelet", 1090.0, 655.0), 60)
    cap_clasp = snap_to_opaque(cap_a, *map_raw("capelet", 1100.0, 745.0), 60)

    torso_a = final_imgs["torso"][:, :, 3]
    trh, trw = torso_a.shape
    torso_pivot = snap_to_opaque(torso_a, *map_raw("torso", *shared_anchor), 60)
    # Exact master shoulder & hip sockets!
    shoulder_front = snap_to_opaque(torso_a, *map_raw("torso", 1225.0, 965.0), 60)
    shoulder_back = snap_to_opaque(torso_a, *map_raw("torso", 785.0, 955.0), 60)
    hip_center = snap_to_opaque(torso_a, *map_raw("torso", 1035.0, 1340.0), 60)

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

    dau_w, dau_h = final_imgs["draw-arm-upper"].shape[1], final_imgs["draw-arm-upper"].shape[0]
    dau_sh, dau_el = measure_horizontal_arm_segment(final_imgs["draw-arm-upper"], 0.16, 0.90)
    daf_w, daf_h = final_imgs["draw-arm-forearm"].shape[1], final_imgs["draw-arm-forearm"].shape[0]
    daf_el, daf_hand = measure_horizontal_arm_segment(final_imgs["draw-arm-forearm"], 0.10, 0.88)
    bau_w, bau_h = final_imgs["bow-arm-upper"].shape[1], final_imgs["bow-arm-upper"].shape[0]
    bau_sh, bau_el = measure_horizontal_arm_segment(final_imgs["bow-arm-upper"], 0.16, 0.90)
    baf_w, baf_h = final_imgs["bow-arm-forearm"].shape[1], final_imgs["bow-arm-forearm"].shape[0]
    baf_el, baf_grip = measure_horizontal_arm_segment(final_imgs["bow-arm-forearm"], 0.11, 0.86)

    # Master-exact legs & boots
    lu_a = final_imgs["leg-upper"][:, :, 3]
    lu_h, lu_w = lu_a.shape
    lu_hip = snap_to_opaque(lu_a, lu_w * 0.5, lu_h * 0.08, 60)
    lu_knee = snap_to_opaque(lu_a, lu_w * 0.5, lu_h * 0.92, 60)

    ls_a = final_imgs["leg-shin"][:, :, 3]
    ls_h, ls_w = ls_a.shape
    ls_knee = snap_to_opaque(ls_a, *find_row_centroid(ls_a, int(ls_h * 0.08), int(ls_h * 0.18)), 60)
    ls_ankle = snap_to_opaque(ls_a, *find_row_centroid(ls_a, int(ls_h * 0.85), int(ls_h * 0.95)), 60)

    lb_a = final_imgs["leg-boot"][:, :, 3]
    lb_h, lb_w = lb_a.shape
    lb_ankle = snap_to_opaque(lb_a, *find_row_centroid(lb_a, int(lb_h * 0.10), int(lb_h * 0.24)), 60)
    lb_ys, lb_xs = np.where(lb_a > 100)
    lb_toe = snap_to_opaque(lb_a, float(lb_xs.max()) - 4, float(lb_ys.max()) - 4, 60)

    lbl_a = final_imgs["leg-boot-left"][:, :, 3]
    lbl_h, lbl_w = lbl_a.shape
    lbl_ankle = snap_to_opaque(lbl_a, *find_row_centroid(lbl_a, int(lbl_h * 0.10), int(lbl_h * 0.24)), 60)
    lbl_ys, lbl_xs = np.where(lbl_a > 100)
    lbl_toe = snap_to_opaque(lbl_a, float(lbl_xs.min()) + 4, float(lbl_ys.max()) - 4, 60)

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
            "masterRef": "tools/art-sources/archer-master-ref.png.png",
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
                "worldScale": 1.38,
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
                "worldScale": 0.72,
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
                "worldScale": 0.72,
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
                "worldScale": 0.72,
                "pivot": pt(lb_w, lb_h, *lb_ankle),
                "joints": {
                    "ankle": pt(lb_w, lb_h, *lb_ankle),
                    "toe": pt(lb_w, lb_h, *lb_toe),
                },
            },
            "legBootLeft": {
                "file": "archer-leg-boot-left.png",
                "width": lbl_w,
                "height": lbl_h,
                "zOrder": 4,
                "attachTo": "legShin.ankle",
                "attachOffset": {"x": 0, "y": 0},
                "worldScale": 0.72,
                "pivot": pt(lbl_w, lbl_h, *lbl_ankle),
                "joints": {
                    "ankle": pt(lbl_w, lbl_h, *lbl_ankle),
                    "toe": pt(lbl_w, lbl_h, *lbl_toe),
                },
            },
            "bowArmUpper": {
                "file": "archer-bow-arm-upper.png",
                "width": bau_w,
                "height": bau_h,
                "zOrder": 5,
                "attachTo": "torso.shoulderFront",
                "attachOffset": {"x": 0, "y": 0},
                "worldScale": 0.78,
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
                "worldScale": 0.78,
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
                "worldScale": 1.24,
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
                "worldScale": 1.72,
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
                "worldScale": 0.76,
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
                "worldScale": 0.76,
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
                "worldScale": 1.24,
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
                "worldScale": 0.90,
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
                "worldScale": 1.04,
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

    existing = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    drop_ids = {f.replace(".png", "") for f in OBSOLETE_FILES} | {m["id"] for m in manifest_updates}
    merged = [e for e in existing if e["id"] not in drop_ids] + manifest_updates
    MANIFEST_PATH.write_text(
        json.dumps(merged, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    print(f"[MANIFEST] Total entries: {len(merged)}")


if __name__ == "__main__":
    main()
