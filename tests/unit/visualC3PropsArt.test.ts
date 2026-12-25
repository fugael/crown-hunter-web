import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { ArenaHazard } from '../../src/core/combat/EnvironmentHazardSystem';
import {
  CRACKED_ROCK_SPRITE_HEIGHT,
  CRACKED_ROCK_SPRITE_WIDTH,
  LANTERN_CEILING_OFFSET_Y,
  LANTERN_SPRITE_HEIGHT,
  LANTERN_SPRITE_WIDTH,
  buildHazardVisual,
  computeCrackedRockMirrorScaleX,
  resolveHazardPropSpritePaths,
  syncHazardVisualState,
} from '../../src/render/ArenaController';
import { RENDER_ORDER } from '../../src/render/dioramaConstants';

interface AssetManifestEntry {
  id: string;
  path: string;
  width: number;
  height: number;
  colorType: number;
  hasAlpha: boolean;
  bytes: number;
  sha256: string;
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_SINGLE_BYTES = Math.floor(1.2 * 1024 * 1024);
const ROOT_DIR = process.cwd();
const MANIFEST_PATH = path.resolve(ROOT_DIR, 'src/data/asset-manifest.json');

function makeLanternHazard(triggered = false): ArenaHazard {
  return {
    id: 1,
    kind: 'lantern',
    x: 2.6,
    y: 3.4,
    hitRadius: 0.72,
    triggered,
  };
}

function makeRockHazard(mirrorHorizontal: boolean, triggered = false): ArenaHazard {
  return {
    id: 2,
    kind: 'cracked_rock',
    x: mirrorHorizontal ? -4.2 : 4.2,
    y: 5.4,
    hitRadius: 0.85,
    triggered,
  };
}

describe('PAKET C-3: Gothic rusted lantern and cracked rock engraving PNG props', () => {
  it('verifies both prop PNGs exist, valid PNG, long edge <= 1024px, < 1.2 MB, and match asset-manifest.json SHA-256', () => {
    const manifest = JSON.parse(
      fs.readFileSync(MANIFEST_PATH, 'utf8'),
    ) as AssetManifestEntry[];
    const rootPaths = resolveHazardPropSpritePaths('/');
    const subPaths = resolveHazardPropSpritePaths('/crown-hunter-web/');
    const subNoSlash = resolveHazardPropSpritePaths('/crown-hunter-web');

    expect(subPaths.lanternPath).toBe(
      '/crown-hunter-web/assets/sprites/prop-lantern.png',
    );
    expect(subPaths.crackedRockPath).toBe(
      '/crown-hunter-web/assets/sprites/prop-cracked-rock.png',
    );
    expect(subNoSlash).toEqual(subPaths);

    for (const [id, assetPath] of [
      ['prop-lantern', rootPaths.lanternPath],
      ['prop-cracked-rock', rootPaths.crackedRockPath],
    ] as const) {
      const entry = manifest.find((m) => m.id === id);
      expect(entry, `Missing manifest entry for ${id}`).toBeDefined();
      expect(entry!.path).toBe(assetPath);

      const diskPath = path.resolve(ROOT_DIR, 'public', assetPath.slice(1));
      expect(fs.existsSync(diskPath), `Missing file: ${diskPath}`).toBe(true);

      const buf = fs.readFileSync(diskPath);
      expect(buf.length).toBeGreaterThan(10 * 1024);
      expect(buf.length).toBeLessThan(MAX_SINGLE_BYTES);
      expect(buf.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);

      const width = buf.readUInt32BE(16);
      const height = buf.readUInt32BE(20);
      const colorType = buf.readUInt8(25);
      expect(Math.max(width, height)).toBeLessThanOrEqual(1024);
      expect(width).toBe(entry!.width);
      expect(height).toBe(entry!.height);
      expect(colorType).toBe(6);
      expect(entry!.hasAlpha).toBe(true);
      expect(buf.length).toBe(entry!.bytes);

      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      expect(sha256).toBe(entry!.sha256);
    }

    expect(LANTERN_SPRITE_HEIGHT / LANTERN_SPRITE_WIDTH).toBeCloseTo(
      1024 / 768,
      3,
    );
    expect(CRACKED_ROCK_SPRITE_HEIGHT / CRACKED_ROCK_SPRITE_WIDTH).toBeCloseTo(
      479 / 800,
      3,
    );
  });

  it('enforces transparent, depthWrite=false, RENDER_ORDER.PLATFORM_AND_PROPS (50), SRGBColorSpace, and removes legacy button/X shapes', () => {
    const lanternTex = new THREE.Texture();
    lanternTex.colorSpace = THREE.NoColorSpace;
    const rockTex = new THREE.Texture();
    rockTex.colorSpace = THREE.NoColorSpace;

    const lantern = buildHazardVisual(makeLanternHazard(), {
      lanternTexture: lanternTex,
    });
    const rock = buildHazardVisual(makeRockHazard(false), {
      crackedRockTexture: rockTex,
    });

    expect(lanternTex.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(rockTex.colorSpace).toBe(THREE.SRGBColorSpace);

    for (const entry of [lantern, rock]) {
      let meshCount = 0;
      entry.group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          meshCount += 1;
          const mat = obj.material as THREE.MeshBasicMaterial;
          expect(mat.transparent, `${obj.name} must be transparent`).toBe(true);
          expect(mat.depthWrite, `${obj.name} must disable depthWrite`).toBe(
            false,
          );
          expect(
            obj.renderOrder,
            `${obj.name} must use RENDER_ORDER.PLATFORM_AND_PROPS`,
          ).toBe(RENDER_ORDER.PLATFORM_AND_PROPS);
        }
      });
      expect(meshCount).toBeGreaterThanOrEqual(1);
    }

    const src = fs.readFileSync(
      path.resolve(ROOT_DIR, 'src/render/ArenaController.ts'),
      'utf8',
    );
    expect(src).not.toContain('frameGeo');
    expect(src).not.toContain('flameGeo');
    expect(src).not.toContain('haloGeo');
    expect(src).not.toContain('crackGeo');
    expect(src).not.toContain('crackA');
    expect(src).not.toContain('crackB');
    expect(src).not.toContain("'/assets/sprites/prop-");
    expect(src).toContain('resolveHazardPropSpritePaths');

    for (const entry of [lantern, rock]) {
      for (const geo of entry.geometries) geo.dispose();
      for (const mat of entry.materials) mat.dispose();
      for (const tex of entry.ownedTextures) tex.dispose();
    }
    lanternTex.dispose();
    rockTex.dispose();
  });

  it('keeps visible silhouettes on null fallback textures, handles intact->broken transitions, and mirrors Node 3 cracked rock symmetrically', () => {
    const lantern = buildHazardVisual(makeLanternHazard(false), {
      lanternTexture: null,
    });
    const rock = buildHazardVisual(makeRockHazard(false, false), {
      crackedRockTexture: null,
    });

    // Visible fallback silhouettes when textures are absent
    expect(lantern.hasTexture).toBe(false);
    expect(lantern.propMesh.material.opacity).toBeGreaterThan(0.5);
    expect(rock.hasTexture).toBe(false);
    expect(rock.propMesh.material.opacity).toBeGreaterThan(0.5);

    // Intact lantern hangs from ceiling anchor and sways with wind
    const intactLantern = makeLanternHazard(false);
    syncHazardVisualState(lantern, intactLantern, 0.5, 4.5, false);
    expect(lantern.group.visible).toBe(true);
    expect(lantern.group.position.y).toBeCloseTo(
      intactLantern.y + LANTERN_CEILING_OFFSET_Y,
      5,
    );
    const windAngle = lantern.pendulumPivot!.rotation.z;
    syncHazardVisualState(lantern, intactLantern, 0.5, -4.5, false);
    expect(lantern.pendulumPivot!.rotation.z).toBeLessThan(windAngle);

    // Triggered lantern extinguishes and hides cleanly
    syncHazardVisualState(lantern, makeLanternHazard(true), 0.6, 0, false);
    expect(lantern.group.visible).toBe(false);
    expect(lantern.propMesh.material.opacity).toBe(0);
    expect(lantern.chainExtensionMesh?.material.opacity).toBe(0);
    expect(lantern.candleGlowMesh?.material.opacity).toBe(0);

    // Cracked rock mirrors cleanly between normal nodes (x=+4.2) and Node 3 (x=-4.2)
    expect(computeCrackedRockMirrorScaleX(false)).toBe(-1);
    expect(computeCrackedRockMirrorScaleX(true)).toBe(1);

    syncHazardVisualState(rock, makeRockHazard(false, false), 0, 0, false);
    expect(rock.group.visible).toBe(true);
    expect(rock.group.position.x).toBe(4.2);
    expect(rock.propMesh.scale.x).toBe(-1);

    syncHazardVisualState(rock, makeRockHazard(true, false), 0, 0, true);
    expect(rock.group.visible).toBe(true);
    expect(rock.group.position.x).toBe(-4.2);
    expect(rock.propMesh.scale.x).toBe(1);

    // Triggered rock hides cleanly with zero opacity
    syncHazardVisualState(rock, makeRockHazard(true, true), 0, 0, true);
    expect(rock.group.visible).toBe(false);
    expect(rock.propMesh.material.opacity).toBe(0);

    for (const entry of [lantern, rock]) {
      for (const geo of entry.geometries) geo.dispose();
      for (const mat of entry.materials) mat.dispose();
      for (const tex of entry.ownedTextures) tex.dispose();
    }
  });

  it('keeps syncHazardVisualState free of runtime Mesh/Geometry/Material/Texture allocations', () => {
    const src = fs.readFileSync(
      path.resolve(ROOT_DIR, 'src/render/ArenaController.ts'),
      'utf8',
    );
    const fnStart = src.indexOf('export function syncHazardVisualState');
    expect(fnStart).toBeGreaterThan(-1);
    const fnEnd = src.indexOf('export function createArenaController', fnStart);
    expect(fnEnd).toBeGreaterThan(fnStart);
    const syncBody = src.slice(fnStart, fnEnd);

    expect(syncBody).not.toContain('new THREE.Mesh');
    expect(syncBody).not.toContain('Geometry(');
    expect(syncBody).not.toContain('Material(');
    expect(syncBody).not.toContain('Texture(');
  });
});
