"""Optimize PAKET D-2 art sources into public/assets/sprites/ and update asset-manifest.json."""

from __future__ import annotations

import hashlib
import json
from collections import deque
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC_ROCK = ROOT / "tools" / "art-sources" / "prop-cracked-rock-source.png.png"
DST_ROCK = ROOT / "public" / "assets" / "sprites" / "prop-cracked-rock.png"

SRC_LORE = ROOT / "tools" / "art-sources" / "lore-000-source.png.jpeg"
DST_LORE = ROOT / "public" / "assets" / "sprites" / "lore-000.png"

MANIFEST_PATH = ROOT / "src" / "data" / "asset-manifest.json"


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_png_color_type(path: Path) -> int:
    data = path.read_bytes()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError(f"{path} is not a valid PNG")
    return data[25]


def flood_fill_remove_light_bg(arr: np.ndarray) -> np.ndarray:
    """Remove border-connected transparent/near-white background and scrub RGB on alpha==0."""
    out = arr.copy()
    h, w, _ = out.shape
    rgb = out[:, :, :3]
    alpha = out[:, :, 3]

    # Any pixel already nearly transparent or bright-neutral near edges is a candidate bg pixel
    is_bg_candidate = (alpha <= 10) | (
        (alpha < 200) & (rgb.min(axis=2) > 215)
    ) | ((rgb.min(axis=2) > 238) & ((rgb.max(axis=2) - rgb.min(axis=2)) < 18))

    visited = np.zeros((h, w), dtype=bool)
    q: deque[tuple[int, int]] = deque()

    for x in range(w):
        for y in (0, h - 1):
            if is_bg_candidate[y, x] and not visited[y, x]:
                visited[y, x] = True
                q.append((y, x))
    for y in range(h):
        for x in (0, w - 1):
            if is_bg_candidate[y, x] and not visited[y, x]:
                visited[y, x] = True
                q.append((y, x))

    while q:
        cy, cx = q.popleft()
        out[cy, cx, 3] = 0
        for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
            if 0 <= ny < h and 0 <= nx < w and not visited[ny, nx] and is_bg_candidate[ny, nx]:
                visited[ny, nx] = True
                q.append((ny, nx))

    # Strip any remaining bright semi-transparent white fringe pixels
    rem_halo = (out[:, :, 3] > 10) & (out[:, :, 3] < 200) & (out[:, :, :3].min(axis=2) > 220)
    out[rem_halo, 3] = 0

    # Zero all RGB channels wherever alpha == 0 for 0.00% halo bleed
    zero_mask = out[:, :, 3] == 0
    out[zero_mask, 0] = 0
    out[zero_mask, 1] = 0
    out[zero_mask, 2] = 0
    return out


def process_cracked_rock() -> dict[str, Any]:
    im = Image.open(SRC_ROCK).convert("RGBA")
    arr = flood_fill_remove_light_bg(np.array(im))

    ys, xs = np.where(arr[:, :, 3] > 10)
    if len(xs) == 0:
        raise RuntimeError("No opaque rock pixels found in source image")

    # Tight crop with transparent margin on all 4 edges so border alpha==0 is 100%
    pad = 24
    x0 = max(0, int(xs.min()) - pad)
    y0 = max(0, int(ys.min()) - pad)
    x1 = min(arr.shape[1], int(xs.max()) + 1 + pad)
    y1 = min(arr.shape[0], int(ys.max()) + 1 + pad)
    cropped = arr[y0:y1, x0:x1]

    pil_crop = Image.fromarray(cropped, mode="RGBA")
    cw, ch = pil_crop.size
    max_edge = 960
    scale = min(1.0, max_edge / max(cw, ch))
    nw = max(1, round(cw * scale))
    nh = max(1, round(ch * scale))

    resized = pil_crop.resize((nw, nh), Image.Resampling.LANCZOS)
    final_arr = np.array(resized)

    # Guarantee crisp 1px+ zero-alpha border and re-scrub RGB on alpha==0 & halo pixels
    final_arr[0, :, 3] = 0
    final_arr[-1, :, 3] = 0
    final_arr[:, 0, 3] = 0
    final_arr[:, -1, 3] = 0
    halo = (final_arr[:, :, 3] > 10) & (final_arr[:, :, 3] < 200) & (final_arr[:, :, :3].min(axis=2) > 220)
    final_arr[halo, 3] = 0
    # Clear very faint dust pixels created by Lanczos ringing
    faint = final_arr[:, :, 3] < 8
    final_arr[faint, 3] = 0
    zero_mask = final_arr[:, :, 3] == 0
    final_arr[zero_mask, :3] = 0

    Image.fromarray(final_arr, mode="RGBA").save(DST_ROCK, format="PNG", optimize=True)
    # Try quantized? Check size first; stay full RGBA if < 1.2 MB
    size_bytes = DST_ROCK.stat().st_size
    if size_bytes >= int(1.15 * 1024 * 1024):
        nw2, nh2 = round(nw * 0.85), round(nh * 0.85)
        resized2 = pil_crop.resize((nw2, nh2), Image.Resampling.LANCZOS)
        fa2 = np.array(resized2)
        fa2[0, :, 3] = 0
        fa2[-1, :, 3] = 0
        fa2[:, 0, 3] = 0
        fa2[:, -1, 3] = 0
        fa2[fa2[:, :, 3] < 8, 3] = 0
        fa2[(fa2[:, :, 3] > 10) & (fa2[:, :, 3] < 200) & (fa2[:, :, :3].min(axis=2) > 220), 3] = 0
        fa2[fa2[:, :, 3] == 0, :3] = 0
        Image.fromarray(fa2, mode="RGBA").save(DST_ROCK, format="PNG", optimize=True)
        final_arr = fa2
        nw, nh = nw2, nh2
        size_bytes = DST_ROCK.stat().st_size

    opaque = final_arr[:, :, 3] > 200
    rgb_f = final_arr[:, :, :3][opaque].astype(np.float32) / 255.0
    mx = rgb_f.max(axis=1)
    mn = rgb_f.min(axis=1)
    sat = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-6), 0.0)
    halo_count = int(
        ((final_arr[:, :, 3] > 10) & (final_arr[:, :, 3] < 200) & (final_arr[:, :, :3].min(axis=2) > 220)).sum()
    )
    dirty_zero = int(((final_arr[:, :, 3] == 0) & (final_arr[:, :, :3].max(axis=2) > 0)).sum())
    print(
        f"[ROCK] {nw}x{nh}, {size_bytes/1024:.1f} KB, halo={halo_count}, dirtyZero={dirty_zero}, "
        f"meanSat={sat.mean():.4f}, medianSat={np.median(sat):.4f}"
    )

    return {
        "sourceUnityPath": "tools/art-sources/prop-cracked-rock-source.png.png",
        "width": nw,
        "height": nh,
        "colorType": read_png_color_type(DST_ROCK),
        "hasAlpha": True,
        "bytes": size_bytes,
        "sha256": sha256_file(DST_ROCK),
    }


def process_lore_000() -> dict[str, Any]:
    im = Image.open(SRC_LORE).convert("RGB")
    sw, sh = im.size
    ratio = sw / sh
    if abs(ratio - (16.0 / 9.0)) > 0.01:
        raise ValueError(f"Expected 16:9 lore source, got {sw}x{sh} ({ratio:.4f})")

    # 1600x900 indexed 256-color palette preserves razor-sharp engraving linework at ~625 KB (< 1.5 MB)
    tw, th = 1600, 900
    resized = im.resize((tw, th), Image.Resampling.LANCZOS)
    quantized = resized.quantize(
        colors=256,
        method=Image.Quantize.FASTOCTREE,
        dither=Image.Dither.FLOYDSTEINBERG,
    )
    quantized.save(DST_LORE, format="PNG", optimize=True)
    size_bytes = DST_LORE.stat().st_size
    color_type = read_png_color_type(DST_LORE)
    print(f"[LORE-000] {tw}x{th}, colorType={color_type}, {size_bytes/1024:.1f} KB")

    return {
        "sourceUnityPath": "tools/art-sources/lore-000-source.png.jpeg",
        "width": tw,
        "height": th,
        "colorType": color_type,
        "hasAlpha": color_type in (4, 6),
        "bytes": size_bytes,
        "sha256": sha256_file(DST_LORE),
    }


def main() -> None:
    rock_meta = process_cracked_rock()
    lore_meta = process_lore_000()

    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    for entry in manifest:
        if entry["id"] == "prop-cracked-rock":
            entry.update(rock_meta)
        elif entry["id"] == "lore-000":
            entry.update(lore_meta)

    MANIFEST_PATH.write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    print("[MANIFEST] Updated prop-cracked-rock and lore-000.")


if __name__ == "__main__":
    main()
