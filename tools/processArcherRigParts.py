"""Slice, calibrate, optimize, and rig-measure the 10 modular Archer sprite parts (PAKET AVCI-1)."""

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
SHEET_1 = ROOT / "tools" / "art-sources" / "archer-sheet-1.png"
SHEET_2 = ROOT / "tools" / "art-sources" / "archer-sheet-2.png"
SPRITES_DIR = ROOT / "public" / "assets" / "sprites"
LAYOUT_PATH = ROOT / "src" / "data" / "archer-rig-layout.json"
MANIFEST_PATH = ROOT / "src" / "data" / "asset-manifest.json"
PREVIEW_PATH = ROOT / "tools" / "art-sources" / "archer-assembly-preview.png"
DEBUG_PATH = ROOT / "tools" / "art-sources" / "archer-assembly-debug.png"

PAD_PX = 8
MAX_LONG_EDGE = 768
MAX_BYTES = 450 * 1024
MIN_COMPONENT_AREA = 4  # drops only 1-3 px detached dust specks


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def scrub_alpha_and_halo(arr: np.ndarray, alpha_floor: int = 8) -> np.ndarray:
    """Flood-fill remove border-connected light/empty bg, kill white halos, zero RGB on alpha==0."""
    out = arr.copy()
    h, w, _ = out.shape
    rgb = out[:, :, :3]
    alpha = out[:, :, 3]

    is_bg = (
        (alpha <= 10)
        | ((alpha < 200) & (rgb.min(axis=2) > 215))
        | ((rgb.min(axis=2) > 240) & ((rgb.max(axis=2) - rgb.min(axis=2)) < 15))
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

    out[out[:, :, 3] < alpha_floor, 3] = 0
    halo = (
        (out[:, :, 3] > 10)
        & (out[:, :, 3] < 200)
        & (out[:, :, :3].min(axis=2) > 220)
    )
    out[halo, 3] = 0

    zero_mask = out[:, :, 3] == 0
    out[zero_mask, 0] = 0
    out[zero_mask, 1] = 0
    out[zero_mask, 2] = 0
    return out


def extract_sheet_parts(
    sheet_path: Path,
    major_targets: dict[str, tuple[float, float]],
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

    # Match the N largest components 1:1 to expected grid-cell part centers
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

    # Attach minor components (hat raindrops, hair tips) to closest major part centroid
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
        parts[name] = canvas
    return parts


def find_row_centroid(alpha: np.ndarray, y0: int, y1: int) -> tuple[float, float]:
    y0c = max(0, min(alpha.shape[0] - 1, y0))
    y1c = max(y0c + 1, min(alpha.shape[0], y1))
    ys, xs = np.where(alpha[y0c:y1c, :] > 128)
    if len(xs) == 0:
        ys, xs = np.where(alpha[y0c:y1c, :] > 10)
    if len(xs) == 0:
        return (alpha.shape[1] * 0.5, (y0c + y1c) * 0.5)
    return (float(xs.mean()), float(ys.mean() + y0c))


def find_row_bounds(alpha: np.ndarray, y: int) -> tuple[int, int, float]:
    yc = max(0, min(alpha.shape[0] - 1, y))
    xs = np.where(alpha[yc, :] > 100)[0]
    if len(xs) == 0:
        xs = np.where(alpha[yc, :] > 10)[0]
    if len(xs) == 0:
        return (0, 0, alpha.shape[1] * 0.5)
    return (int(xs.min()), int(xs.max()), float(xs.mean()))


def calibrate_bow_vertical(arr: np.ndarray) -> tuple[np.ndarray, float]:
    """Rotate recurve bow so upperTip -> lowerTip axis is strictly vertical (0 deg) and grip faces right."""
    alpha = arr[:, :, 3]
    ys, _ = np.where(alpha > 64)
    y_min, y_max = int(ys.min()), int(ys.max())
    span = max(1, y_max - y_min)
    tip_band = max(6, int(span * 0.02))

    ux, uy = find_row_centroid(alpha, y_min, y_min + tip_band)
    lx, ly = find_row_centroid(alpha, y_max - tip_band, y_max + 1)

    # Vector from lower tip to upper tip in image space (y downward -> invert dy for math angle)
    dx = ux - lx
    dy_up = ly - uy
    tilt_rad = math.atan2(dx, dy_up)  # positive => upper tip leans right
    tilt_deg = math.degrees(tilt_rad)

    pil = Image.fromarray(arr, mode="RGBA")
    # PIL rotate(+angle) is CCW: to move a right-leaning top tip back to vertical, rotate CCW (+tilt_deg)
    rotated = pil.rotate(tilt_deg, resample=Image.Resampling.BICUBIC, expand=True)
    rot_arr = scrub_alpha_and_halo(np.array(rotated), alpha_floor=10)

    # Verify recurve bow grip bows RIGHT (middle x > line connecting upperTip & lowerTip)
    ra = rot_arr[:, :, 3]
    rys, _ = np.where(ra > 64)
    ry_min, ry_max = int(rys.min()), int(rys.max())
    rspan = max(1, ry_max - ry_min)
    rband = max(6, int(rspan * 0.02))
    rux, _ = find_row_centroid(ra, ry_min, ry_min + rband)
    rlx, _ = find_row_centroid(ra, ry_max - rband, ry_max + 1)
    mid_x, _ = find_row_centroid(ra, int(ry_min + rspan * 0.45), int(ry_min + rspan * 0.55))
    tips_mid_x = 0.5 * (rux + rlx)
    if mid_x < tips_mid_x:
        rot_arr = np.fliplr(rot_arr).copy()

    return rot_arr, tilt_deg


def split_torso_capelet_and_skirt(raw_torso: np.ndarray) -> tuple[np.ndarray, np.ndarray, tuple[float, float]]:
    """Split raw torso into upper ragged capelet and overlapping lower tunic/skirt with shared anchor."""
    h, w, _ = raw_torso.shape
    xs = np.arange(w)
    yy = np.arange(h)[:, None]

    # Exact hand-traced ragged bottom hem of the upper capelet on raw torso (703 x 831)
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

    # Lower tunic/skirt starts tucked cleanly underneath the capelet so breathing never opens a gap
    # and tapers away smoothly from overhanging left/right capelet wings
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

    # Shared opaque registration point directly below the bone clasp (exists in both capelet & skirt)
    shared_anchor = (445.0, 222.0)
    return capelet, skirt, shared_anchor


def finalize_part(
    arr: np.ndarray,
    out_path: Path,
    forced_scale: float | None = None,
) -> tuple[np.ndarray, int, int, int, dict[str, float]]:
    """Tight-crop with 8px padding, cap long edge <= 768px, scrub borders/halos/dirty RGB, save PNG."""
    clean = scrub_alpha_and_halo(arr, alpha_floor=8)
    ys, xs = np.where(clean[:, :, 3] > 8)
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    tight = clean[y0:y1, x0:x1]

    th, tw, _ = tight.shape
    inner_max = MAX_LONG_EDGE - PAD_PX * 2
    scale = forced_scale if forced_scale is not None else min(1.0, inner_max / max(tw, th))
    rw = max(1, round(tw * scale))
    rh = max(1, round(th * scale))

    resized = np.array(
        Image.fromarray(tight, mode="RGBA").resize((rw, rh), Image.Resampling.LANCZOS)
    )
    padded = np.zeros((rh + PAD_PX * 2, rw + PAD_PX * 2, 4), dtype=np.uint8)
    padded[PAD_PX : PAD_PX + rh, PAD_PX : PAD_PX + rw] = resized

    padded = scrub_alpha_and_halo(padded, alpha_floor=8)
    # Enforce strictly transparent 2px outer frame
    padded[:2, :, 3] = 0
    padded[-2:, :, 3] = 0
    padded[:, :2, 3] = 0
    padded[:, -2:, 3] = 0
    padded[padded[:, :, 3] == 0, :3] = 0

    Image.fromarray(padded, mode="RGBA").save(out_path, format="PNG", optimize=True)
    size_bytes = out_path.stat().st_size
    used_scale = scale
    if size_bytes >= MAX_BYTES:
        # Step down slightly only if needed to satisfy strict < 450 KB cap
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
    """Ensure a measured tip/joint coordinate rests strictly on an opaque pixel."""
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


def dist(a: dict[str, Any], b: dict[str, Any]) -> float:
    return math.hypot(
        a["pixel"]["x"] - b["pixel"]["x"],
        a["pixel"]["y"] - b["pixel"]["y"],
    )


def measure_parts_layout(
    final_imgs: dict[str, np.ndarray],
    crop_metas: dict[str, dict[str, float]],
    shared_torso_anchor: tuple[float, float],
    bow_tilt_deg: float,
) -> dict[str, Any]:
    """Measure every pivot, IK joint, and string/tip anchor directly from final PNG pixels."""

    def map_raw_pt(part_key: str, rx: float, ry: float) -> tuple[float, float]:
        m = crop_metas[part_key]
        return (
            (rx - m["x0"]) * m["scale"] + m["pad"],
            (ry - m["y0"]) * m["scale"] + m["pad"],
        )

    # --- Hat ---
    hat_a = final_imgs["hat"][:, :, 3]
    hh, hw = hat_a.shape
    hys, hxs = np.where(hat_a > 128)
    # Upper-left witch tip (minimum x+y among upper pixels)
    top_mask = hys < hys.min() + (hys.max() - hys.min()) * 0.45
    tx_idx = int(np.argmin(hxs[top_mask] * 1.15 + hys[top_mask]))
    hat_tip = snap_to_opaque(hat_a, float(hxs[top_mask][tx_idx]), float(hys[top_mask][tx_idx]))
    # Crown anchor sits near bottom center of brim band opening (where head crown slots in)
    hat_crown = snap_to_opaque(hat_a, hw * 0.49, hh * 0.62)

    # --- Head ---
    head_a = final_imgs["head"][:, :, 3]
    hdh, hdw = head_a.shape
    hd_rgb = final_imgs["head"][:, :, :3]
    # Bright ivory mask pixels isolate face reliably from dark hair
    mask_px = (head_a > 200) & (hd_rgb.mean(axis=2) > 155)
    mys, mxs = np.where(mask_px)
    mask_cx = float(mxs.mean())
    mask_top = float(mys.min())
    mask_bot = float(mys.max())
    head_neck = snap_to_opaque(head_a, mask_cx, mask_bot - 6)
    head_hat_anchor = snap_to_opaque(head_a, mask_cx - 6, mask_top + (mask_bot - mask_top) * 0.14)
    # Trailing lower-left hair tip
    hd_ys, hd_xs = np.where(head_a > 128)
    hair_score = (hdw - hd_xs) * 0.9 + hd_ys
    ht_i = int(np.argmax(hair_score))
    head_hair_tip = snap_to_opaque(head_a, float(hd_xs[ht_i]), float(hd_ys[ht_i]))

    # --- Capelet (upper collar, bone clasp & tattered shoulder mantle) ---
    cap_a = final_imgs["capelet"][:, :, 3]
    cph, cpw = cap_a.shape
    cap_pivot = snap_to_opaque(cap_a, *map_raw_pt("capelet", *shared_torso_anchor))
    cap_neck_socket = snap_to_opaque(cap_a, *map_raw_pt("capelet", 435.0, 96.0))
    cap_clasp = snap_to_opaque(cap_a, *map_raw_pt("capelet", 458.0, 178.0))

    # --- Torso (lower ribbed tunic & tattered skirt — exact 0px shared anchor with capelet!) ---
    torso_a = final_imgs["torso"][:, :, 3]
    trh, trw = torso_a.shape
    torso_pivot = snap_to_opaque(torso_a, *map_raw_pt("torso", *shared_torso_anchor))
    shoulder_front = snap_to_opaque(torso_a, *map_raw_pt("torso", 500.0, 315.0))
    shoulder_back = snap_to_opaque(torso_a, *map_raw_pt("torso", 268.0, 310.0))
    hip_center = snap_to_opaque(torso_a, *map_raw_pt("torso", 378.0, 525.0))

    # --- Cloak (4-bone chain from collar down to trailing left hem tip) ---
    cloak_a = final_imgs["cloak"][:, :, 3]
    clh, clw = cloak_a.shape
    cl_c_x, cl_c_y = find_row_centroid(cloak_a, int(clh * 0.05), int(clh * 0.16))
    cloak_collar = snap_to_opaque(cloak_a, cl_c_x, cl_c_y)
    cl_mu_x, cl_mu_y = find_row_centroid(cloak_a, int(clh * 0.30), int(clh * 0.42))
    cloak_mid_upper = snap_to_opaque(cloak_a, cl_mu_x, cl_mu_y)
    cl_ml_x, cl_ml_y = find_row_centroid(cloak_a, int(clh * 0.56), int(clh * 0.68))
    cloak_mid_lower = snap_to_opaque(cloak_a, cl_ml_x, cl_ml_y)
    cl_ys, cl_xs = np.where(cloak_a > 128)
    hem_i = int(np.argmax((clw - cl_xs) * 0.8 + cl_ys * 0.7))
    cloak_hem = snap_to_opaque(cloak_a, float(cl_xs[hem_i]), float(cl_ys[hem_i]))

    # --- Arm Front (holds bow grip; top-left shoulder -> elbow bend -> clenched fist) ---
    af_a = final_imgs["arm-front"][:, :, 3]
    afh, afw = af_a.shape
    af_ys, af_xs = np.where(af_a > 128)
    af_sh_mask = af_ys < af_ys.min() + (af_ys.max() - af_ys.min()) * 0.16
    af_shoulder = snap_to_opaque(
        af_a, float(af_xs[af_sh_mask].mean()), float(af_ys[af_sh_mask].mean())
    )
    af_el_x, af_el_y = find_row_centroid(af_a, int(afh * 0.44), int(afh * 0.56))
    af_elbow = snap_to_opaque(af_a, af_el_x, af_el_y)
    af_hand_mask = af_xs > af_xs.max() - (af_xs.max() - af_xs.min()) * 0.24
    af_grip = snap_to_opaque(
        af_a, float(af_xs[af_hand_mask].mean()), float(af_ys[af_hand_mask].mean())
    )

    # --- Arm Back (pulls bowstring; top shoulder -> sharp left elbow -> right finger tip) ---
    ab_a = final_imgs["arm-back"][:, :, 3]
    abh, abw = ab_a.shape
    ab_ys, ab_xs = np.where(ab_a > 128)
    ab_sh_mask = ab_ys < ab_ys.min() + (ab_ys.max() - ab_ys.min()) * 0.18
    ab_shoulder = snap_to_opaque(
        ab_a, float(ab_xs[ab_sh_mask].mean()), float(ab_ys[ab_sh_mask].mean())
    )
    # Sharp left-most bend is the true elbow vertex
    el_i = int(np.argmin(ab_xs))
    ab_elbow = snap_to_opaque(ab_a, float(ab_xs[el_i]) + 22, float(ab_ys[el_i]))
    # Right-most outstretched drawing fingertip is handNock
    nk_i = int(np.argmax(ab_xs))
    ab_nock = snap_to_opaque(ab_a, float(ab_xs[nk_i]), float(ab_ys[nk_i]))

    # --- Quiver ---
    qv_a = final_imgs["quiver"][:, :, 3]
    qvh, qvw = qv_a.shape
    qv_ys, qv_xs = np.where(qv_a > 128)
    qv_hip_x, qv_hip_y = find_row_centroid(qv_a, int(qvh * 0.45), int(qvh * 0.62))
    qv_hip = snap_to_opaque(qv_a, qv_hip_x, qv_hip_y)
    # Arrow fletching grab point at top-right cluster
    qv_top_mask = qv_ys < qv_ys.min() + (qv_ys.max() - qv_ys.min()) * 0.22
    qv_grab = snap_to_opaque(
        qv_a, float(qv_xs[qv_top_mask].mean()), float(qv_ys[qv_top_mask].mean())
    )

    # --- Legs (both boots point RIGHT!) ---
    def measure_leg(arr: np.ndarray) -> tuple[tuple[float, float], tuple[float, float], tuple[float, float]]:
        la = arr[:, :, 3]
        lh, _ = la.shape
        lys, lxs = np.where(la > 128)
        y_top, y_bot = int(lys.min()), int(lys.max())
        span = y_bot - y_top
        hip = snap_to_opaque(la, *find_row_centroid(la, y_top, y_top + int(span * 0.08)))
        knee = snap_to_opaque(
            la,
            *find_row_centroid(la, y_top + int(span * 0.36), y_top + int(span * 0.44)),
        )
        ankle = snap_to_opaque(
            la,
            *find_row_centroid(la, y_top + int(span * 0.78), y_top + int(span * 0.85)),
        )
        return hip, knee, ankle

    lf_hip, lf_knee, lf_ankle = measure_leg(final_imgs["leg-front"])
    lb_hip, lb_knee, lb_ankle = measure_leg(final_imgs["leg-back"])

    # --- Bow (calibrated dead vertical, grip faces right) ---
    bow_a = final_imgs["bow"][:, :, 3]
    bh, bw = bow_a.shape
    bys, _ = np.where(bow_a > 128)
    by_min, by_max = int(bys.min()), int(bys.max())
    b_band = max(5, int((by_max - by_min) * 0.02))
    b_ux, b_uy = find_row_centroid(bow_a, by_min, by_min + b_band)
    b_lx, b_ly = find_row_centroid(bow_a, by_max - b_band, by_max + 1)
    upper_tip = snap_to_opaque(bow_a, b_ux, b_uy, threshold=128)
    lower_tip = snap_to_opaque(bow_a, b_lx, b_ly, threshold=128)
    b_gx, b_gy = find_row_centroid(bow_a, int(by_min + (by_max - by_min) * 0.46), int(by_min + (by_max - by_min) * 0.54))
    bow_grip = snap_to_opaque(bow_a, b_gx, b_gy, threshold=128)

    def make_ik(p1: dict[str, Any], p2: dict[str, Any], p3: dict[str, Any], w: int, h: int) -> dict[str, Any]:
        u = dist(p1, p2)
        lo = dist(p2, p3)
        norm = max(w, h, 1)
        return {
            "upperLenPx": round(u, 2),
            "lowerLenPx": round(lo, 2),
            "upperLenNorm": round(u / norm, 4),
            "lowerLenNorm": round(lo / norm, 4),
        }

    af_h, af_w = final_imgs["arm-front"].shape[:2]
    ab_h, ab_w = final_imgs["arm-back"].shape[:2]
    lf_h, lf_w = final_imgs["leg-front"].shape[:2]
    lb_h, lb_w = final_imgs["leg-back"].shape[:2]

    af_sh_d, af_el_d, af_gr_d = pt(af_w, af_h, *af_shoulder), pt(af_w, af_h, *af_elbow), pt(af_w, af_h, *af_grip)
    ab_sh_d, ab_el_d, ab_nk_d = pt(ab_w, ab_h, *ab_shoulder), pt(ab_w, ab_h, *ab_elbow), pt(ab_w, ab_h, *ab_nock)
    lf_hp_d, lf_kn_d, lf_an_d = pt(lf_w, lf_h, *lf_hip), pt(lf_w, lf_h, *lf_knee), pt(lf_w, lf_h, *lf_ankle)
    lb_hp_d, lb_kn_d, lb_an_d = pt(lb_w, lb_h, *lb_hip), pt(lb_w, lb_h, *lb_knee), pt(lb_w, lb_h, *lb_ankle)
    bow_gr_d = pt(bw, bh, *bow_grip)
    bow_ut_d = pt(bw, bh, *upper_tip)
    bow_lt_d = pt(bw, bh, *lower_tip)

    layout = {
        "version": 1,
        "uvOrigin": "bottom-left",
        "facing": "right",
        "calibration": {
            "bowSourceTiltDeg": round(bow_tilt_deg, 3),
            "bowPostDeltaXOverHeight": round(abs(upper_tip[0] - lower_tip[0]) / max(1, bh), 5),
            "legFrontFlippedHorizontal": True,
        },
        "sourceSheets": {
            "sheet1": "tools/art-sources/archer-sheet-1.png",
            "sheet2": "tools/art-sources/archer-sheet-2.png",
        },
        "parts": {
            "cloak": {
                "file": "archer-cloak.png",
                "width": clw,
                "height": clh,
                "zOrder": 0,
                "attachTo": "torso",
                "attachOffset": {"x": -18, "y": -8},
                "worldScale": 1.24,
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
            "legBack": {
                "file": "archer-leg-back.png",
                "width": lb_w,
                "height": lb_h,
                "zOrder": 2,
                "attachTo": "torso.hip",
                "attachOffset": {"x": -18, "y": 24},
                "worldScale": 1.12,
                "pivot": lb_hp_d,
                "joints": {
                    "hip": lb_hp_d,
                    "knee": lb_kn_d,
                    "ankle": lb_an_d,
                },
                "ikLengths": make_ik(lb_hp_d, lb_kn_d, lb_an_d, lb_w, lb_h),
            },
            "legFront": {
                "file": "archer-leg-front.png",
                "width": lf_w,
                "height": lf_h,
                "zOrder": 3,
                "attachTo": "torso.hip",
                "attachOffset": {"x": 16, "y": 22},
                "worldScale": 1.14,
                "pivot": lf_hp_d,
                "joints": {
                    "hip": lf_hp_d,
                    "knee": lf_kn_d,
                    "ankle": lf_an_d,
                },
                "ikLengths": make_ik(lf_hp_d, lf_kn_d, lf_an_d, lf_w, lf_h),
            },
            "torso": {
                "file": "archer-torso.png",
                "width": trw,
                "height": trh,
                "zOrder": 4,
                "attachTo": "root",
                "attachOffset": {"x": 0, "y": 0},
                "worldScale": 0.92,
                "pivot": pt(trw, trh, *torso_pivot),
                "joints": {
                    "collar": pt(trw, trh, *torso_pivot),
                    "shoulderFront": pt(trw, trh, *shoulder_front),
                    "shoulderBack": pt(trw, trh, *shoulder_back),
                    "hip": pt(trw, trh, *hip_center),
                },
            },
            "armBack": {
                "file": "archer-arm-back.png",
                "width": ab_w,
                "height": ab_h,
                "zOrder": 5,
                "attachTo": "torso.shoulderBack",
                "attachOffset": {"x": -6, "y": 4},
                "worldScale": 0.68,
                "pivot": ab_sh_d,
                "joints": {
                    "shoulder": ab_sh_d,
                    "elbow": ab_el_d,
                    "handNock": ab_nk_d,
                },
                "ikLengths": make_ik(ab_sh_d, ab_el_d, ab_nk_d, ab_w, ab_h),
            },
            "bow": {
                "file": "archer-bow.png",
                "width": bw,
                "height": bh,
                "zOrder": 6,
                "attachTo": "armFront.handGrip",
                "attachOffset": {"x": 4, "y": 0},
                "worldScale": 1.54,
                "pivot": bow_gr_d,
                "joints": {
                    "grip": bow_gr_d,
                    "upperTip": bow_ut_d,
                    "lowerTip": bow_lt_d,
                },
            },
            "armFront": {
                "file": "archer-arm-front.png",
                "width": af_w,
                "height": af_h,
                "zOrder": 7,
                "attachTo": "torso.shoulderFront",
                "attachOffset": {"x": 14, "y": 4},
                "worldScale": 0.72,
                "pivot": af_sh_d,
                "joints": {
                    "shoulder": af_sh_d,
                    "elbow": af_el_d,
                    "handGrip": af_gr_d,
                },
                "ikLengths": make_ik(af_sh_d, af_el_d, af_gr_d, af_w, af_h),
            },
            "capelet": {
                "file": "archer-capelet.png",
                "width": cpw,
                "height": cph,
                "zOrder": 8,
                "attachTo": "torso.collar",
                "attachOffset": {"x": 0, "y": 0},
                "worldScale": 0.92,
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
                "zOrder": 9,
                "attachTo": "capelet.neckSocket",
                "attachOffset": {"x": 4, "y": 8},
                "worldScale": 0.72,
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
                "zOrder": 10,
                "attachTo": "head.hatAnchor",
                "attachOffset": {"x": -4, "y": -26},
                "worldScale": 0.96,
                "pivot": pt(hw, hh, *hat_crown),
                "joints": {
                    "crownAnchor": pt(hw, hh, *hat_crown),
                    "tipAnchor": pt(hw, hh, *hat_tip),
                },
            },
        },
    }
    return layout


def render_assembly_previews(final_imgs: dict[str, np.ndarray], layout: dict[str, Any]) -> None:
    """Composite all 10 sliced parts in neutral stance using archer-rig-layout.json coords."""
    W, H = 960, 1080
    bg_clean = Image.new("RGBA", (W, H), (34, 33, 36, 255))
    parts = layout["parts"]
    # Relative visual display scale anchored to torso height ~310px
    base_scale = 310.0 / parts["torso"]["height"]

    world_anchors: dict[str, tuple[float, float]] = {}
    placed_joints: dict[str, dict[str, tuple[float, float]]] = {}
    root_x, root_y = 430.0, 440.0

    def compute_part_scale(name: str) -> float:
        spec = parts[name]
        # Scale parts relative to torso width/height using worldScale
        return base_scale * float(spec["worldScale"]) * (
            parts["torso"]["height"] / max(1, spec["height"])
            if name in ("legFront", "legBack", "bow")
            else (
                parts["torso"]["height"] / max(1, spec["height"]) * 0.65
                if name in ("quiver",)
                else 1.0 if name == "torso"
                else 0.72 * (parts["torso"]["width"] / max(1, spec["width"]))
                if name in ("armFront", "armBack")
                else 0.96 if name == "cloak"
                else 0.88 if name == "head"
                else 1.05 if name == "hat"
                else 1.0
            )
        )

    # Order dependencies so parent joints resolve before children
    resolve_order = [
        "torso",
        "capelet",
        "cloak",
        "quiver",
        "legBack",
        "legFront",
        "head",
        "hat",
        "armBack",
        "armFront",
        "bow",
    ]
    part_canvas_pos: dict[str, tuple[float, float, float]] = {}
    for name in resolve_order:
        spec = parts[name]
        sc = base_scale * float(spec["worldScale"])
        sc *= {
            "torso": 1.0,
            "capelet": 1.0,
            "cloak": 1.0,
            "head": 0.96,
            "hat": 0.98,
            "quiver": 0.86,
            "legFront": 1.0,
            "legBack": 0.98,
            "armFront": 0.95,
            "armBack": 0.98,
            "bow": 1.0,
        }[name]

        attach = spec["attachTo"]
        ox = float(spec["attachOffset"]["x"])
        oy = float(spec["attachOffset"]["y"])
        if attach == "root":
            ax, ay = root_x + ox, root_y + oy
        elif "." in attach:
            p_name, j_name = attach.split(".", 1)
            px, py = placed_joints[p_name][j_name]
            ax, ay = px + ox, py + oy
        else:
            px, py = world_anchors[attach]
            ax, ay = px + ox, py + oy

        piv_x = float(spec["pivot"]["pixel"]["x"]) * sc
        piv_y = float(spec["pivot"]["pixel"]["y"]) * sc
        top_left_x = ax - piv_x
        top_left_y = ay - piv_y
        world_anchors[name] = (ax, ay)
        part_canvas_pos[name] = (top_left_x, top_left_y, sc)
        placed_joints[name] = {
            jk: (top_left_x + jv["pixel"]["x"] * sc, top_left_y + jv["pixel"]["y"] * sc)
            for jk, jv in spec["joints"].items()
        }

    # Composite in strict zOrder
    z_sorted = sorted(parts.keys(), key=lambda n: parts[n]["zOrder"])
    for name in z_sorted:
        file_stem = parts[name]["file"].removeprefix("archer-").removesuffix(".png")
        arr = final_imgs[file_stem]
        tlx, tly, sc = part_canvas_pos[name]
        nw = max(1, round(arr.shape[1] * sc))
        nh = max(1, round(arr.shape[0] * sc))
        spr = Image.fromarray(arr, mode="RGBA").resize((nw, nh), Image.Resampling.LANCZOS)
        bg_clean.alpha_composite(spr, (round(tlx), round(tly)))

    bg_clean.convert("RGB").save(PREVIEW_PATH, format="PNG")

    # Debug overlay: draw bowstring, IK bones, and labeled joint circles
    dbg = bg_clean.copy()
    draw = ImageDraw.Draw(dbg)
    bu = placed_joints["bow"]["upperTip"]
    bl = placed_joints["bow"]["lowerTip"]
    draw.line([bu, bl], fill=(242, 239, 233, 220), width=2)

    for chain_part, keys, col in [
        ("armFront", ("shoulder", "elbow", "handGrip"), (41, 182, 201, 255)),
        ("armBack", ("shoulder", "elbow", "handNock"), (201, 164, 92, 255)),
        ("legFront", ("hip", "knee", "ankle"), (184, 29, 36, 255)),
        ("legBack", ("hip", "knee", "ankle"), (201, 164, 92, 200)),
        ("cloak", ("collar", "midUpper", "midLower", "hemTip"), (41, 182, 201, 180)),
    ]:
        pts = [placed_joints[chain_part][k] for k in keys]
        draw.line(pts, fill=col, width=3)

    for name, jmap in placed_joints.items():
        for jk, (jx, jy) in jmap.items():
            draw.ellipse((jx - 5, jy - 5, jx + 5, jy + 5), fill=(201, 164, 92, 255), outline=(14, 14, 16, 255), width=2)
            draw.text((jx + 7, jy - 7), f"{name}.{jk}", fill=(242, 239, 233, 235))

    dbg.convert("RGB").save(DEBUG_PATH, format="PNG")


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
            "arm-front": (350, 460),
            "arm-back": (1024, 460),
            "quiver": (1690, 450),
            "leg-front": (340, 1500),
            "leg-back": (1024, 1500),
            "bow": (1680, 1460),
        },
    )

    # Split raw torso cleanly into upper capelet (covers shoulders) + overlapping lower skirt
    raw_torso = parts_s1["torso"]
    capelet_raw, skirt_raw, shared_torso_anchor = split_torso_capelet_and_skirt(raw_torso)
    parts_s1["capelet"] = capelet_raw
    parts_s1["torso"] = skirt_raw
    shared_torso_scale = min(1.0, (MAX_LONG_EDGE - PAD_PX * 2) / max(raw_torso.shape[0], raw_torso.shape[1]))

    # Mandatory geometry calibrations
    parts_s2["leg-front"] = np.fliplr(parts_s2["leg-front"]).copy()
    parts_s2["bow"], bow_tilt_deg = calibrate_bow_vertical(parts_s2["bow"])

    all_raw = {**parts_s1, **parts_s2}
    final_imgs: dict[str, np.ndarray] = {}
    crop_metas: dict[str, dict[str, float]] = {}
    manifest_updates: list[dict[str, Any]] = []

    print(f"Bow source tilt compensated: {bow_tilt_deg:.3f} deg")
    print("| File | WxH | KB | Halo | BorderZero% | DirtyZeroRGB |")
    print("|------|-----|----|------|-------------|--------------|")
    ordered_names = [
        ("hat", "tools/art-sources/archer-sheet-1.png", "archer_rig_hat"),
        ("head", "tools/art-sources/archer-sheet-1.png", "archer_rig_head"),
        ("capelet", "tools/art-sources/archer-sheet-1.png", "archer_rig_capelet"),
        ("torso", "tools/art-sources/archer-sheet-1.png", "archer_rig_torso"),
        ("cloak", "tools/art-sources/archer-sheet-1.png", "archer_rig_cloak"),
        ("arm-front", "tools/art-sources/archer-sheet-2.png", "archer_rig_arm_front"),
        ("arm-back", "tools/art-sources/archer-sheet-2.png", "archer_rig_arm_back"),
        ("quiver", "tools/art-sources/archer-sheet-2.png", "archer_rig_quiver"),
        ("leg-front", "tools/art-sources/archer-sheet-2.png", "archer_rig_leg_front"),
        ("leg-back", "tools/art-sources/archer-sheet-2.png", "archer_rig_leg_back"),
        ("bow", "tools/art-sources/archer-sheet-2.png", "archer_rig_bow"),
    ]
    for name, src_path, role in ordered_names:
        file_name = f"archer-{name}.png"
        out_path = SPRITES_DIR / file_name
        forced = shared_torso_scale if name in ("capelet", "torso") else None
        arr, w, h, sz, meta = finalize_part(all_raw[name], out_path, forced_scale=forced)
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

    layout = measure_parts_layout(final_imgs, crop_metas, shared_torso_anchor, bow_tilt_deg)
    LAYOUT_PATH.write_text(
        json.dumps(layout, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    render_assembly_previews(final_imgs, layout)

    # Boot right-facing orientation check (lower 25% X centroid > upper 40% ankle/shin centroid)
    for leg in ("leg-front", "leg-back"):
        la = final_imgs[leg][:, :, 3] > 128
        lys, lxs = np.where(la)
        y0, y1 = int(lys.min()), int(lys.max())
        shin_x = float(lxs[lys < y0 + (y1 - y0) * 0.55].mean())
        boot_x = float(lxs[lys > y0 + (y1 - y0) * 0.80].mean())
        print(f"[{leg}] shinMeanX={shin_x:.1f} -> bootMeanX={boot_x:.1f} (rightFacing={boot_x > shin_x})")

    bow_p = layout["parts"]["bow"]
    ut = bow_p["joints"]["upperTip"]["pixel"]
    lt = bow_p["joints"]["lowerTip"]["pixel"]
    dx_ratio = abs(ut["x"] - lt["x"]) / max(1, bow_p["height"])
    print(f"[bow] upperTip={ut}, lowerTip={lt}, |dx|/H={dx_ratio:.5f}")

    # Update manifest idempotently preserving all 24 existing entries
    existing = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    new_ids = {m["id"] for m in manifest_updates}
    merged = [e for e in existing if e["id"] not in new_ids] + manifest_updates
    MANIFEST_PATH.write_text(
        json.dumps(merged, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    print(f"[MANIFEST] Total entries: {len(merged)}")


if __name__ == "__main__":
    main()
