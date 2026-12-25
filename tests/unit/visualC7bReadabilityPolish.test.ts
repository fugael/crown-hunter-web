import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createBlindBellRig } from '../../src/render/BlindBellRig';
import { computeNodeBackdropProfile } from '../../src/render/DioramaScene';
import { createProjectileAndParticlePool } from '../../src/render/ProjectileAndParticlePool';

interface AssetManifestEntry {
  id: string;
  path: string;
  width: number;
  height: number;
  bytes: number;
  sha256: string;
}

const ROOT_DIR = process.cwd();
const ROCK_PATH = path.resolve(
  ROOT_DIR,
  'public/assets/sprites/prop-cracked-rock.png',
);
const MANIFEST_PATH = path.resolve(ROOT_DIR, 'src/data/asset-manifest.json');
const THEME_CSS_PATH = path.resolve(ROOT_DIR, 'src/ui/theme.css');

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodeRgbaPng(buf: Buffer): {
  width: number;
  height: number;
  pixels: Uint8Array;
} {
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const idat: Buffer[] = [];
  let offset = 8;
  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    if (type === 'IDAT') idat.push(buf.subarray(offset + 8, offset + 8 + len));
    else if (type === 'IEND') break;
    offset += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bpp = 4;
  const stride = width * bpp;
  const pixels = new Uint8Array(height * stride);
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++] ?? 0;
    const row = y * stride;
    for (let x = 0; x < stride; x++) {
      const byte = raw[pos++] ?? 0;
      const a = x >= bpp ? (pixels[row + x - bpp] ?? 0) : 0;
      const b = y > 0 ? (pixels[row - stride + x] ?? 0) : 0;
      const c = y > 0 && x >= bpp ? (pixels[row - stride + x - bpp] ?? 0) : 0;
      let val = byte;
      if (filter === 1) val = (byte + a) & 0xff;
      else if (filter === 2) val = (byte + b) & 0xff;
      else if (filter === 3) val = (byte + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (byte + paeth(a, b, c)) & 0xff;
      pixels[row + x] = val;
    }
  }
  return { width, height, pixels };
}

function hexLuma(hex: number): number {
  const r = (hex >> 16) & 0xff;
  const g = (hex >> 8) & 0xff;
  const b = hex & 0xff;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

describe('PAKET C-7b: readability & visual polish', () => {
  it('cleans prop-cracked-rock.png corners and outer border (>=95% alpha=0), 0% white halo, and matches manifest SHA-256', () => {
    const buf = fs.readFileSync(ROCK_PATH);
    const { width, height, pixels } = decodeRgbaPng(buf);
    const alphaAt = (x: number, y: number) => pixels[(y * width + x) * 4 + 3] ?? 0;

    // All 4 corners strictly transparent
    expect(alphaAt(0, 0)).toBe(0);
    expect(alphaAt(width - 1, 0)).toBe(0);
    expect(alphaAt(0, height - 1)).toBe(0);
    expect(alphaAt(width - 1, height - 1)).toBe(0);

    let borderTotal = 0;
    let borderTransparent = 0;
    for (let x = 0; x < width; x++) {
      borderTotal += 2;
      if (alphaAt(x, 0) === 0) borderTransparent += 1;
      if (alphaAt(x, height - 1) === 0) borderTransparent += 1;
    }
    for (let y = 0; y < height; y++) {
      borderTotal += 2;
      if (alphaAt(0, y) === 0) borderTransparent += 1;
      if (alphaAt(width - 1, y) === 0) borderTransparent += 1;
    }
    expect(borderTransparent / borderTotal).toBeGreaterThanOrEqual(0.95);

    let haloCount = 0;
    let dirtyZero = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i] ?? 0;
      const g = pixels[i + 1] ?? 0;
      const b = pixels[i + 2] ?? 0;
      const a = pixels[i + 3] ?? 0;
      if (a > 10 && a < 200 && Math.min(r, g, b) > 220) haloCount += 1;
      if (a === 0 && (r !== 0 || g !== 0 || b !== 0)) dirtyZero += 1;
    }
    expect(haloCount).toBe(0);
    expect(dirtyZero).toBe(0);

    const manifest = JSON.parse(
      fs.readFileSync(MANIFEST_PATH, 'utf8'),
    ) as AssetManifestEntry[];
    const entry = manifest.find((m) => m.id === 'prop-cracked-rock');
    expect(entry).toBeDefined();
    expect(entry!.bytes).toBe(buf.length);
    expect(entry!.sha256).toBe(
      crypto.createHash('sha256').update(buf).digest('hex'),
    );
  });

  it('renders high-contrast ink-black (#0E0E10) arrow silhouette & trail with distinct colored inner cores', () => {
    const parent = new THREE.Group();
    const pool = createProjectileAndParticlePool(parent);

    pool.syncArrows([
      { x: 0, y: 0, angleRad: 0, material: 'steel', isDisruptor: false, isParryShot: false, bowId: 'hunter' },
      { x: 1, y: 0, angleRad: 0, material: 'steel', isDisruptor: false, isParryShot: false, bowId: 'bone' },
      { x: 2, y: 0, angleRad: 0, material: 'steel', isDisruptor: true, isParryShot: false },
    ]);

    const visibleArrows = parent.children.filter(
      (c): c is THREE.Mesh<THREE.ShapeGeometry, THREE.MeshBasicMaterial> =>
        c instanceof THREE.Mesh && c.visible && c.children.length === 2,
    );
    expect(visibleArrows).toHaveLength(3);

    const coreColors = visibleArrows.map((arrowMesh) => {
      expect(arrowMesh.material.color.getHex()).toBe(0x0e0e10);
      const trail = arrowMesh.children[1] as THREE.Mesh<
        THREE.ShapeGeometry,
        THREE.MeshBasicMaterial
      >;
      expect(trail.material.color.getHex()).toBe(0x0e0e10);
      const core = arrowMesh.children[0] as THREE.Mesh<
        THREE.ShapeGeometry,
        THREE.MeshBasicMaterial
      >;
      return core.material.color.getHex();
    });

    expect(coreColors).toEqual([0xc9a45c, 0xb81d24, 0x29b6c9]);
    pool.dispose();
  });

  it('thins Blind Bell soundRing/bellGlint and shockwave RingGeometries to inner/outer ratio >= 0.90', () => {
    const rig = createBlindBellRig();
    for (const ringName of ['BlindBell:BellGlint', 'BlindBell:SoundRing']) {
      const ring = rig.root.getObjectByName(ringName) as THREE.Mesh<THREE.RingGeometry>;
      expect(ring, `Missing ${ringName}`).toBeDefined();
      const { innerRadius, outerRadius } = ring.geometry.parameters;
      expect(innerRadius / outerRadius).toBeGreaterThanOrEqual(0.9);
    }
    rig.dispose();

    const poolSrc = fs.readFileSync(
      path.resolve(ROOT_DIR, 'src/render/ProjectileAndParticlePool.ts'),
      'utf8',
    );
    const ringMatches = [...poolSrc.matchAll(/new THREE\.RingGeometry\(([^,]+),\s*([^,]+),/g)];
    expect(ringMatches.length).toBeGreaterThanOrEqual(2);
    for (const m of ringMatches) {
      const inner = Number(m[1]);
      const outer = Number(m[2]);
      expect(inner / outer).toBeGreaterThanOrEqual(0.9);
    }
  });

  it('darkens Act I D1-D4 backdrop tint contrast and wraps whispers/controls-hint in dark ink scrim', () => {
    const prevLumas = [190, 175, 153, 136];
    for (const [idx, nodeId] of [1, 2, 3, 4].entries()) {
      const profile = computeNodeBackdropProfile(nodeId, nodeId === 3);
      expect(hexLuma(profile.backdropTintHex)).toBeLessThan(prevLumas[idx]! * 0.9);
    }

    const css = fs.readFileSync(THEME_CSS_PATH, 'utf8');
    for (const selector of ['.ch-hud-controls-hint {', '.ch-whisper-subtitle {']) {
      const start = css.indexOf(selector);
      expect(start, `Missing ${selector}`).toBeGreaterThan(-1);
      const block = css.slice(start, css.indexOf('}', start) + 1);
      expect(block).toContain('rgba(14, 14, 16, 0.74)');
      expect(block).toContain('rgba(201, 164, 92, 0.22)');
      expect(block).toContain('text-shadow:');
    }
  });

  it('keeps ProjectileAndParticlePool, BlindBellRig and DioramaScene update loops zero-GC', () => {
    for (const [rel, startMarker, endMarker] of [
      ['src/render/ProjectileAndParticlePool.ts', 'const syncArrows =', 'const spawnFeatherBurst ='],
      ['src/render/BlindBellRig.ts', 'const syncState =', 'const triggerHitFlash ='],
      ['src/render/DioramaScene.ts', 'const update = (dt: number)', 'const renderFrame ='],
    ] as const) {
      const src = fs.readFileSync(path.resolve(ROOT_DIR, rel), 'utf8');
      const start = src.indexOf(startMarker);
      const end = src.indexOf(endMarker, start);
      expect(start).toBeGreaterThan(-1);
      expect(end).toBeGreaterThan(start);
      expect(src.slice(start, end)).not.toContain('new THREE.');
    }
  });
});
