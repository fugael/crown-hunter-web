import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { ArenaHazard } from '../../src/core/combat/EnvironmentHazardSystem';
import {
  buildHazardVisual,
  resolveHazardPropSpritePaths,
  syncHazardVisualState,
} from '../../src/render/ArenaController';
import { resolveCrackedRockVisualState } from '../../src/render/DioramaScene';
import {
  ROCK_DEBRIS_GRAVITY,
  ROCK_DEBRIS_GROUND_Y,
  ROCK_DEBRIS_POOL_SIZE,
  createProjectileAndParticlePool,
} from '../../src/render/ProjectileAndParticlePool';

const ROOT_DIR = process.cwd();
const SPRITES_DIR = path.resolve(ROOT_DIR, 'public/assets/sprites');
const MANIFEST_PATH = path.resolve(ROOT_DIR, 'src/data/asset-manifest.json');

interface ManifestEntry {
  id: string;
  path: string;
  width: number;
  height: number;
  bytes: number;
  sha256: string;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodeRgbaPng(buf: Buffer): { width: number; height: number; pixels: Uint8Array } {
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
  const stride = width * 4;
  const pixels = new Uint8Array(height * stride);
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++] ?? 0;
    const row = y * stride;
    for (let x = 0; x < stride; x++) {
      const byte = raw[pos++] ?? 0;
      const a = x >= 4 ? (pixels[row + x - 4] ?? 0) : 0;
      const b = y > 0 ? (pixels[row - stride + x] ?? 0) : 0;
      const c = y > 0 && x >= 4 ? (pixels[row - stride + x - 4] ?? 0) : 0;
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

describe('PAKET TAŞ-1: cracked-rock broken cliff scar & zero-GC falling boulder debris animation', () => {
  it('validates broken rock & 2x2 debris atlas PNGs, size caps, 0 halo, 0 dirty RGB, all 4 quadrants opaque, and manifest SHA-256', () => {
    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) as ManifestEntry[];
    const paths = resolveHazardPropSpritePaths('/');
    expect(paths.crackedRockBrokenPath).toBe('/assets/sprites/prop-cracked-rock-broken.png');
    expect(paths.crackedRockDebrisPath).toBe('/assets/sprites/prop-cracked-rock-debris.png');

    for (const [id, fileName, maxBytes, expW, expH] of [
      ['prop-cracked-rock-broken', 'prop-cracked-rock-broken.png', 800 * 1024, 960, 667],
      ['prop-cracked-rock-debris', 'prop-cracked-rock-debris.png', 900 * 1024, 1024, 1024],
    ] as const) {
      const diskPath = path.join(SPRITES_DIR, fileName);
      expect(fs.existsSync(diskPath), `Missing ${fileName}`).toBe(true);
      const buf = fs.readFileSync(diskPath);
      expect(buf.length).toBeLessThan(maxBytes);

      const dec = decodeRgbaPng(buf);
      expect(dec.width).toBe(expW);
      expect(dec.height).toBe(expH);

      let halo = 0;
      let dirty = 0;
      for (let i = 0; i < dec.pixels.length; i += 4) {
        const r = dec.pixels[i] ?? 0;
        const g = dec.pixels[i + 1] ?? 0;
        const b = dec.pixels[i + 2] ?? 0;
        const a = dec.pixels[i + 3] ?? 0;
        if (a > 10 && a < 200 && Math.min(r, g, b) > 220) halo += 1;
        if (a === 0 && (r !== 0 || g !== 0 || b !== 0)) dirty += 1;
      }
      expect(halo, `${fileName} halo`).toBe(0);
      expect(dirty, `${fileName} dirty-zero-RGB`).toBe(0);

      const entry = manifest.find((m) => m.id === id);
      expect(entry).toBeDefined();
      expect(entry!.bytes).toBe(buf.length);
      expect(entry!.sha256).toBe(crypto.createHash('sha256').update(buf).digest('hex'));

      if (id === 'prop-cracked-rock-debris') {
        // Verify all 4x 512x512 quadrants contain substantial opaque boulder pixels
        for (const [qx, qy] of [
          [0, 0],
          [512, 0],
          [0, 512],
          [512, 512],
        ] as const) {
          let opaque = 0;
          for (let y = qy; y < qy + 512; y++) {
            for (let x = qx; x < qx + 512; x++) {
              if ((dec.pixels[(y * dec.width + x) * 4 + 3] ?? 0) > 20) opaque += 1;
            }
          }
          expect(opaque, `quadrant (${qx},${qy}) opaque pixels`).toBeGreaterThan(20_000);
        }
      }
    }
  });

  it('transitions cracked rock cleanly from intact -> broken cliff scar and restores intact on reset', () => {
    expect(resolveCrackedRockVisualState(false)).toBe('intact');
    expect(resolveCrackedRockVisualState(true)).toBe('broken');

    const intactTex = new THREE.Texture();
    const brokenTex = new THREE.Texture();
    const rockHazard: ArenaHazard = {
      id: 7,
      kind: 'cracked_rock',
      x: -4.2,
      y: 5.4,
      hitRadius: 0.85,
      triggered: false,
    };

    const entry = buildHazardVisual(rockHazard, {
      crackedRockTexture: intactTex,
      crackedRockBrokenTexture: brokenTex,
    });

    // Intact state
    syncHazardVisualState(entry, rockHazard, 0, 0, true, 0);
    expect(entry.rockState).toBe('intact');
    expect(entry.group.visible).toBe(true);
    expect(entry.propMesh.material.map).toBe(intactTex);
    expect(entry.propMesh.material.opacity).toBe(1);

    // Broken scar remains visible with exact mirrored wall anchor
    syncHazardVisualState(entry, { ...rockHazard, triggered: true }, 0.2, 0, true, 0);
    expect(entry.rockState).toBe('broken');
    expect(entry.group.visible).toBe(true);
    expect(entry.propMesh.material.map).toBe(brokenTex);
    expect(entry.propMesh.material.opacity).toBe(1);
    expect(entry.propMesh.scale.x).toBe(-1);

    // Reset back to intact
    syncHazardVisualState(entry, { ...rockHazard, triggered: false }, 0, 0, true, 0);
    expect(entry.rockState).toBe('intact');
    expect(entry.propMesh.material.map).toBe(intactTex);

    for (const geo of entry.geometries) geo.dispose();
    for (const mat of entry.materials) mat.dispose();
    for (const tex of entry.ownedTextures) tex.dispose();
    intactTex.dispose();
    brokenTex.dispose();
  });

  it('spawns >= 8 rotating falling boulders under -16.5 gravity, bounces once at ground, and crumbles away', () => {
    expect(ROCK_DEBRIS_POOL_SIZE).toBe(12);
    expect(ROCK_DEBRIS_GRAVITY).toBe(-16.5);

    const group = new THREE.Group();
    const pool = createProjectileAndParticlePool(group);
    const debrisTex = new THREE.Texture();
    pool.setRockDebrisTexture(debrisTex);

    const spawned = pool.spawnRockDebrisBurst(-4.2, 5.4, 10);
    expect(spawned).toBeGreaterThanOrEqual(8);
    expect(pool.getActiveRockDebrisCount()).toBe(10);

    const initialY = pool.getRockDebrisStates().filter((s) => s.active).map((s) => s.y);
    const usedQuads = new Set(pool.getRockDebrisStates().filter((s) => s.active).map((s) => s.quadrant));
    expect(usedQuads.size).toBe(4);

    // Advance until boulders drop under gravity and bounce on ground
    let sawBounce = false;
    let sawDrop = false;
    for (let i = 0; i < 90; i++) {
      pool.update(1 / 60, 0);
      const active = pool.getRockDebrisStates().filter((s) => s.active);
      if (active.some((s, idx) => s.y < (initialY[idx] ?? 0) - 1.5)) sawDrop = true;
      if (active.some((s) => s.bounced && s.y >= ROCK_DEBRIS_GROUND_Y)) sawBounce = true;
    }
    expect(sawDrop).toBe(true);
    expect(sawBounce).toBe(true);

    // Continue until all boulders crumble and fade completely
    for (let i = 0; i < 90; i++) {
      pool.update(1 / 60, 0);
    }
    expect(pool.getActiveRockDebrisCount()).toBe(0);

    pool.dispose();
    debrisTex.dispose();
  });

  it('runs 200 consecutive update(dt) ticks zero-GC and NaN-free', () => {
    const group = new THREE.Group();
    const pool = createProjectileAndParticlePool(group);
    const childCountBefore = group.children.length;

    pool.spawnRockDebrisBurst(4.2, 5.4, 12);
    for (let i = 0; i < 200; i++) {
      pool.update(1 / 60, Math.sin(i * 0.1));
      for (const s of pool.getRockDebrisStates()) {
        expect(Number.isFinite(s.x)).toBe(true);
        expect(Number.isFinite(s.y)).toBe(true);
        expect(Number.isFinite(s.vy)).toBe(true);
        expect(Number.isFinite(s.rotationZ)).toBe(true);
        expect(Number.isFinite(s.scale)).toBe(true);
        expect(Number.isFinite(s.opacity)).toBe(true);
      }
    }
    expect(group.children.length).toBe(childCountBefore);

    const src = fs.readFileSync(
      path.resolve(ROOT_DIR, 'src/render/ProjectileAndParticlePool.ts'),
      'utf8',
    );
    const spawnStart = src.indexOf('const spawnRockDebrisBurst');
    const spawnEnd = src.indexOf('const getActiveRockDebrisCount', spawnStart);
    expect(src.slice(spawnStart, spawnEnd)).not.toContain('new THREE.');

    pool.dispose();
  });
});
