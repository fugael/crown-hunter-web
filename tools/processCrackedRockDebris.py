"""Process prop-cracked-rock-broken and prop-cracked-rock-debris source PNGs into zero-halo web RGBA sprites.

Outputs:
  - public/assets/sprites/prop-cracked-rock-broken.png (960x667 matching prop-cracked-rock.png right-edge alignment, < 800 KB)
  - public/assets/sprites/prop-cracked-rock-debris.png (1024x1024 2x2 atlas of 4x 512x512 rock chunks, < 900 KB)
Registers SHA-256 and byte sizes in src/data/asset-manifest.json.
"""

from __future__ import annotations

import hashlib
import json
from collections import deque
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
ART_DIR = ROOT / "tools" / "art-sources"
SPRITES_DIR = ROOT / "public" / "assets" / "sprites"
MANIFEST_PATH = ROOT / "src" / "data" / "asset-manifest.json"

INTACT_REF = SPRITES_DIR / "prop-cracked-rock.png"
BROKEN_OUT = SPRITES_DIR / "prop-cracked-rock-broken.png"
DEBRIS_OUT = SPRITES_DIR / "prop-cracked-rock-debris.png"

BROKEN_MAX_BYTES = 800 * 1024
DEBRIS_MAX_BYTES = 900 * 1024


def find_source(stem: str) -> Path:
    matches = sorted(ART_DIR.glob(f"{stem}*"))
    if not matches:
        raise FileNotFoundError(f"No source file matching {ART_DIR / (stem + '*')}")
    return matches[0]


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def flood_clean_white_bg(arr: np.ndarray, alpha_floor: int = 8) -> np.ndarray:
    """Border-connected flood-fill white background removal, zero white halo, zero RGB on alpha==0."""
    out = arr.copy()
    h, w, _ = out.shape
    rgb = out[:, :, :3]
    alpha = out[:, :, 3]

    is_bg = (
        (alpha <= 10)
        | ((alpha < 210) & (rgb.min(axis=2) > 205))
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

    # Strip bright anti-alias fringe touching transparent pixels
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
    out[out[:, :, 3] == 0, :3] = 0
    return out


def verify_stats(arr: np.ndarray, path: Path) -> dict[str, object]:
    h, w, _ = arr.shape
    a = arr[:, :, 3]
    halo = int(((a > 10) & (a < 200) & (arr[:, :, :3].min(axis=2) > 220)).sum())
    dirty = int(((a == 0) & (arr[:, :, :3].max(axis=2) > 0)).sum())
    raw = path.read_bytes()
    return {
        "file": path.name,
        "w": w,
        "h": h,
        "bytes": len(raw),
        "kb": len(raw) / 1024.0,
        "halo": halo,
        "dirty": dirty,
        "sha256": sha256_file(path),
    }


def save_quantized_or_raw(img: Image.Image, out_path: Path, max_bytes: int) -> np.ndarray:
    img.save(out_path, format="PNG", optimize=True)
    if out_path.stat().st_size >= max_bytes:
        # Quantize lightly with full RGBA alpha preservation only if exceeding budget
        q = img.quantize(colors=256, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE)
        q_rgba = q.convert("RGBA")
        arr_orig = np.array(img)
        arr_q = np.array(q_rgba)
        arr_q[:, :, 3] = arr_orig[:, :, 3]
        arr_q[arr_q[:, :, 3] == 0, :3] = 0
        arr_q = flood_clean_white_bg(arr_q)
        Image.fromarray(arr_q, mode="RGBA").save(out_path, format="PNG", optimize=True)
        return arr_q
    return np.array(img)


def process_broken_rock() -> dict[str, object]:
    ref_w, ref_h = Image.open(INTACT_REF).size
    src_path = find_source("prop-cracked-rock-broken")
    raw = np.array(Image.open(src_path).convert("RGBA"))
    clean = flood_clean_white_bg(raw)

    # Preserve EXACT right-edge alignment matching prop-cracked-rock.png (960x667)
    resized = Image.fromarray(clean, mode="RGBA").resize((ref_w, ref_h), Image.Resampling.LANCZOS)
    arr = flood_clean_white_bg(np.array(resized))
    # Ensure 1px transparent perimeter where not attached to right cliff wall
    arr[0, :, :] = 0
    arr[-1, :, :] = 0
    arr[:, 0, :] = 0
    arr[arr[:, :, 3] == 0, :3] = 0

    final_arr = save_quantized_or_raw(Image.fromarray(arr, mode="RGBA"), BROKEN_OUT, BROKEN_MAX_BYTES)
    st = verify_stats(final_arr, BROKEN_OUT)
    if int(st["bytes"]) >= BROKEN_MAX_BYTES:
        raise RuntimeError(f"{BROKEN_OUT.name} exceeded {BROKEN_MAX_BYTES} bytes: {st['bytes']}")
    return st


def process_debris_atlas() -> tuple[dict[str, object], list[float]]:
    src_path = find_source("prop-cracked-rock-debris")
    raw = np.array(Image.open(src_path).convert("RGBA"))
    clean = flood_clean_white_bg(raw)
    sh, sw, _ = clean.shape

    # Connected-component segmentation so ZERO boulder tip gets clipped across half-width/height!
    mask = clean[:, :, 3] > 12
    visited = np.zeros((sh, sw), dtype=bool)
    comps: list[tuple[int, float, float, int, int, int, int, list[tuple[int, int]]]] = []
    # Scan on 4x downsampled grid for speed, then map back cleanly, or run direct BFS on 1/2x mask
    # Direct stride-1 BFS is fast on 4 main components if we skip small specks:
    # Work on 2x downsampled mask to locate the 4 boulder regions cleanly, then flood full-res bounding masks.
    small = mask[::4, ::4]
    sh4, sw4 = small.shape
    vis4 = np.zeros((sh4, sw4), dtype=bool)
    ys4, xs4 = np.where(small)
    for sy, sx in zip(ys4, xs4):
        isy, isx = int(sy), int(sx)
        if vis4[isy, isx]:
            continue
        q: deque[tuple[int, int]] = deque([(isy, isx)])
        vis4[isy, isx] = True
        pts: list[tuple[int, int]] = []
        minx = maxx = isx
        miny = maxy = isy
        sumx = sumy = 0.0
        while q:
            cy, cx = q.popleft()
            pts.append((cy, cx))
            sumx += cx
            sumy += cy
            if cx < minx: minx = cx
            if cx > maxx: maxx = cx
            if cy < miny: miny = cy
            if cy > maxy: maxy = cy
            for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                if 0 <= ny < sh4 and 0 <= nx < sw4 and not vis4[ny, nx] and small[ny, nx]:
                    vis4[ny, nx] = True
                    q.append((ny, nx))
        if len(pts) >= 400:
            comps.append((len(pts), sumx / len(pts), sumy / len(pts), minx * 4, miny * 4, (maxx + 1) * 4, (maxy + 1) * 4, pts))

    if len(comps) < 4:
        raise RuntimeError(f"Expected 4 boulder components, found {len(comps)}")
    comps.sort(key=lambda c: c[0], reverse=True)
    top4 = comps[:4]
    # Sort top-left, top-right, bottom-left, bottom-right by centroid
    top4.sort(key=lambda c: (0 if c[2] < sh4 * 0.5 else 1, c[1]))

    atlas = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
    cell_fills: list[float] = []
    pad = 24
    target_box = 512 - pad * 2
    dest_origins = [(0, 0), (512, 0), (0, 512), (512, 512)]

    for (_, _, _, x0, y0, x1, y1, pts), (ax0, ay0) in zip(top4, dest_origins):
        # Build smooth component-only mask upsampled to full res so neighbors never leak in!
        comp_m4 = np.zeros((sh4, sw4), dtype=np.uint8)
        for py, px in pts:
            comp_m4[py, px] = 255
        comp_full = np.array(
            Image.fromarray(comp_m4, mode="L").resize((sw, sh), Image.Resampling.NEAREST)
        ) > 127
        # Slightly dilate by 4px to preserve crisp ink outline edge
        dil = comp_full.copy()
        for dy, dx in ((-4, 0), (4, 0), (0, -4), (0, 4), (-3, -3), (3, -3), (-3, 3), (3, 3)):
            dil[max(0, dy):sh + min(0, dy), max(0, dx):sw + min(0, dx)] |= comp_full[
                max(0, -dy):sh + min(0, -dy), max(0, -dx):sw + min(0, -dx)
            ]

        bx0 = max(0, x0 - 10)
        by0 = max(0, y0 - 10)
        bx1 = min(sw, x1 + 10)
        by1 = min(sh, y1 + 10)
        sub = clean[by0:by1, bx0:bx1].copy()
        sub[~dil[by0:by1, bx0:bx1]] = 0
        sub = flood_clean_white_bg(sub)

        ys, xs = np.where(sub[:, :, 3] > 12)
        tight = sub[int(ys.min()):int(ys.max()) + 1, int(xs.min()):int(xs.max()) + 1]
        sub_h, sub_w, _ = tight.shape
        scale = min(target_box / float(sub_w), target_box / float(sub_h))
        nw = max(16, int(round(sub_w * scale)))
        nh = max(16, int(round(sub_h * scale)))
        rs = Image.fromarray(tight, mode="RGBA").resize((nw, nh), Image.Resampling.LANCZOS)
        rs_arr = flood_clean_white_bg(np.array(rs))
        ox = ax0 + (512 - nw) // 2
        oy = ay0 + (512 - nh) // 2
        atlas.paste(Image.fromarray(rs_arr, mode="RGBA"), (ox, oy))
        fill_pct = 100.0 * float((rs_arr[:, :, 3] > 20).sum()) / float(512 * 512)
        cell_fills.append(round(fill_pct, 1))

    atlas_arr = np.array(atlas)
    atlas_arr[atlas_arr[:, :, 3] == 0, :3] = 0
    final_arr = save_quantized_or_raw(Image.fromarray(atlas_arr, mode="RGBA"), DEBRIS_OUT, DEBRIS_MAX_BYTES)
    st = verify_stats(final_arr, DEBRIS_OUT)
    if int(st["bytes"]) >= DEBRIS_MAX_BYTES:
        raise RuntimeError(f"{DEBRIS_OUT.name} exceeded {DEBRIS_MAX_BYTES} bytes: {st['bytes']}")
    return st, cell_fills


def main() -> None:
    broken_st = process_broken_rock()
    debris_st, quad_fills = process_debris_atlas()

    manifest: list[dict[str, object]] = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    for st, role in (
        (broken_st, "hazard_cracked_rock_broken"),
        (debris_st, "hazard_cracked_rock_debris_atlas"),
    ):
        eid = str(st["file"]).replace(".png", "")
        entry = {
            "id": eid,
            "path": f"/assets/sprites/{st['file']}",
            "sourceUnityPath": f"tools/art-sources/{eid}.png.png",
            "role": role,
            "width": st["w"],
            "height": st["h"],
            "colorType": 6,
            "hasAlpha": True,
            "bytes": st["bytes"],
            "sha256": st["sha256"],
        }
        idx = next((i for i, e in enumerate(manifest) if e.get("id") == eid), -1)
        if idx >= 0:
            manifest[idx] = entry
        else:
            manifest.append(entry)
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

    print(
        f"{broken_st['file']}: {broken_st['w']}x{broken_st['h']} | {broken_st['kb']:.1f} KB "
        f"| halo={broken_st['halo']} | dirty={broken_st['dirty']} | sha256={str(broken_st['sha256'])[:12]}..."
    )
    print(
        f"{debris_st['file']}: {debris_st['w']}x{debris_st['h']} | {debris_st['kb']:.1f} KB "
        f"| halo={debris_st['halo']} | dirty={debris_st['dirty']} | quadFill%={quad_fills} "
        f"| sha256={str(debris_st['sha256'])[:12]}..."
    )
    print(f"[MANIFEST] Total entries: {len(manifest)}")


if __name__ == "__main__":
    main()
