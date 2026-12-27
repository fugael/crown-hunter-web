"""Generate deterministic 800x450 8-bit grayscale 2.5D depth map for public/assets/sprites/lore-000.png.

Planes (bright = near, dark = far):
  - Near (0.78..1.00): lower-right cliff ledge, bow, red-string decree scroll, left-front rock/feathers.
  - Mid  (0.48..0.72): lying Archer, cape, hat, cracked X-X mask, upper-left rocky bank.
  - Far  (0.05..0.28): foggy valley, distant Black Tower silhouette, stormy sky.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SRC_PATH = ROOT / "public" / "assets" / "sprites" / "lore-000.png"
OUT_PATH = ROOT / "public" / "assets" / "sprites" / "lore-000-depth.png"
MANIFEST_PATH = ROOT / "src" / "data" / "asset-manifest.json"

OUT_W = 800
OUT_H = 450
MAX_BYTES = 150 * 1024


def gaussian_ellipse(
    u: np.ndarray,
    v: np.ndarray,
    cx: float,
    cy: float,
    rx: float,
    ry: float,
    angle_deg: float = 0.0,
) -> np.ndarray:
    a = np.deg2rad(angle_deg)
    ca, sa = np.cos(a), np.sin(a)
    du = u - cx
    dv = v - cy
    ru = du * ca + dv * sa
    rv = -du * sa + dv * ca
    return np.exp(-0.5 * ((ru / rx) ** 2 + (rv / ry) ** 2))


def smoothstep(
    edge0: float | np.ndarray,
    edge1: float | np.ndarray,
    x: np.ndarray,
) -> np.ndarray:
    diff = edge1 - edge0
    safe_diff = np.where(np.abs(diff) < 1e-6, 1e-6, diff)
    t = np.clip((x - edge0) / safe_diff, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def build_depth_map() -> None:
    src = Image.open(SRC_PATH).convert("RGB").resize((OUT_W, OUT_H), Image.Resampling.LANCZOS)
    luma = np.array(src.convert("L"), dtype=np.float32) / 255.0

    yy, xx = np.mgrid[0:OUT_H, 0:OUT_W].astype(np.float32)
    u = xx / float(OUT_W - 1)
    v = yy / float(OUT_H - 1)

    # 1. Base atmospheric perspective gradient: sky/valley far (0.05..0.22)
    depth = 0.05 + 0.14 * smoothstep(0.0, 0.56, v)

    # Keep upper-right stormy sky & valley deep far (0.05..0.24)
    valley_far = smoothstep(0.45, 0.72, u) * (1.0 - smoothstep(0.50, 0.74, v))
    depth = depth * (1.0 - valley_far) + (0.06 + 0.12 * v) * valley_far

    # Distant Black Tower silhouette (far plane 0.16..0.26)
    tower = gaussian_ellipse(u, v, 0.875, 0.30, 0.052, 0.16, -4.0)
    depth = np.maximum(depth, 0.06 + 0.18 * tower)

    # Upper-left cliff rock & dead branches (mid-far -> mid 0.34..0.52)
    left_cliff = smoothstep(0.46, 0.10, u) * (1.0 - smoothstep(0.50, 0.76, v))
    depth = np.maximum(depth, 0.14 + 0.36 * left_cliff)

    # Cliff top slab supporting the Archer (smooth mid 0.50..0.72)
    cliff_top_edge = 0.55 + 0.09 * smoothstep(0.36, 0.84, u)
    cliff_slab = smoothstep(cliff_top_edge - 0.06, cliff_top_edge + 0.08, v) * (
        1.0 - smoothstep(0.79, 0.96, u) * (1.0 - smoothstep(0.68, 0.92, v))
    )
    slab_depth = 0.52 + 0.24 * smoothstep(0.56, 0.96, v)
    depth = np.maximum(depth, slab_depth * cliff_slab)

    # Lying Archer silhouette (clean mid plane 0.52..0.70 — zero luminance hollow on white mask!)
    archer_cloak = gaussian_ellipse(u, v, 0.34, 0.52, 0.19, 0.16, -14.0)
    archer_legs = gaussian_ellipse(u, v, 0.24, 0.74, 0.12, 0.13, -22.0)
    archer_head = gaussian_ellipse(u, v, 0.515, 0.39, 0.085, 0.105, 6.0)
    archer_hat = gaussian_ellipse(u, v, 0.50, 0.23, 0.085, 0.09, -12.0)
    archer_arm = gaussian_ellipse(u, v, 0.555, 0.555, 0.105, 0.08, 22.0)
    archer_body = np.clip(
        np.maximum.reduce([archer_cloak, archer_legs, archer_head, archer_hat, archer_arm]),
        0.0,
        1.0,
    )
    depth = np.maximum(depth, 0.62 * archer_body + 0.08 * archer_head)

    # Near props (0.78..0.99): left-front rock, bow curve, red-string decree scroll, lower-right ledge & branches
    left_fg = smoothstep(0.36, 0.04, u) * smoothstep(0.62, 0.92, v)
    bow_zone = gaussian_ellipse(u, v, 0.525, 0.68, 0.15, 0.15, -34.0)
    decree_zone = gaussian_ellipse(u, v, 0.635, 0.815, 0.07, 0.07, -18.0)
    br_edge = smoothstep(0.56, 0.95, u) * smoothstep(0.66, 0.96, v)
    br_branch = gaussian_ellipse(u, v, 0.82, 0.88, 0.16, 0.11, -18.0)

    depth = np.maximum(depth, 0.88 * np.clip(left_fg, 0.0, 1.0))
    depth = np.maximum(depth, 0.84 * np.clip(bow_zone, 0.0, 1.0))
    depth = np.maximum(depth, 0.96 * np.clip(decree_zone, 0.0, 1.0))
    depth = np.maximum(depth, 0.94 * np.clip(br_edge, 0.0, 1.0))
    depth = np.maximum(depth, 0.92 * np.clip(br_branch, 0.0, 1.0))

    # Very tiny gentle texture breathing (+-0.015) clamped safely off the mask face
    luma_soft = np.array(
        Image.fromarray(np.clip(luma * 255.0, 0, 255).astype(np.uint8), mode="L").filter(
            ImageFilter.GaussianBlur(radius=8.0)
        ),
        dtype=np.float32,
    ) / 255.0
    depth = np.clip(depth + (0.5 - luma_soft) * 0.02 * (1.0 - archer_head), 0.05, 1.0)

    # Heavy Gaussian smoothing eliminates hard steps/ringing during parallax sampling
    depth_u8 = np.clip(np.round(depth * 255.0), 0, 255).astype(np.uint8)
    depth_img = Image.fromarray(depth_u8, mode="L").filter(ImageFilter.GaussianBlur(radius=10.0))

    # Normalize gently into exact [0.05..0.99] dynamic range for crisp parallax separation
    arr = np.array(depth_img, dtype=np.float32)
    lo = float(arr.min())
    hi = float(arr.max())
    norm = (arr - lo) / max(1.0, hi - lo)
    final_u8 = np.clip(np.round((0.05 + norm * 0.94) * 255.0), 12, 253).astype(np.uint8)

    Image.fromarray(final_u8, mode="L").save(OUT_PATH, format="PNG", optimize=True)
    raw = OUT_PATH.read_bytes()
    size_bytes = len(raw)
    if size_bytes >= MAX_BYTES:
        raise RuntimeError(f"{OUT_PATH.name} exceeded {MAX_BYTES} bytes: {size_bytes}")

    sha = hashlib.sha256(raw).hexdigest()

    # Register in src/data/asset-manifest.json cleanly (idempotent)
    manifest: list[dict[str, object]] = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    entry = {
        "id": "lore-000-depth",
        "path": "/assets/sprites/lore-000-depth.png",
        "sourceUnityPath": "tools/generateLoreDepthMap.py",
        "role": "cinematic_depth_map",
        "width": OUT_W,
        "height": OUT_H,
        "colorType": 0,
        "hasAlpha": False,
        "bytes": size_bytes,
        "sha256": sha,
    }
    idx = next((i for i, e in enumerate(manifest) if e.get("id") == "lore-000-depth"), -1)
    if idx >= 0:
        manifest[idx] = entry
    else:
        manifest.append(entry)
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

    print(
        f"Generated {OUT_PATH.name}: {OUT_W}x{OUT_H} | {size_bytes / 1024:.1f} KB "
        f"| min={int(final_u8.min())} ({final_u8.min()/255:.2f}) "
        f"max={int(final_u8.max())} ({final_u8.max()/255:.2f}) "
        f"| sha256={sha[:12]}... | manifest={len(manifest)}"
    )


if __name__ == "__main__":
    build_depth_map()
