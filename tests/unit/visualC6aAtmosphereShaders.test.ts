import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  ATMOSPHERE_TIME_WRAP,
  GOD_RAYS_FRAGMENT_SHADER,
  VALLEY_MIST_FRAGMENT_SHADER,
  computeAtmosphereProfile,
  createGodRaysMaterial,
  createValleyMistMaterial,
  wrapAtmosphereScalar,
} from '../../src/render/AtmosphereShaders';
import {
  DIORAMA_Z_GOD_RAYS,
  DIORAMA_Z_MID_MIST,
  DIORAMA_Z_NEAR_MIST,
} from '../../src/render/DioramaScene';
import { RENDER_ORDER } from '../../src/render/dioramaConstants';

const ROOT_DIR = process.cwd();
const ATMOSPHERE_SRC_PATH = path.resolve(
  ROOT_DIR,
  'src/render/AtmosphereShaders.ts',
);
const DIORAMA_SRC_PATH = path.resolve(ROOT_DIR, 'src/render/DioramaScene.ts');

describe('PAKET C-6a: 60fps sine-free GLSL valley mist layers & moonlight god rays', () => {
  it('enforces sine-free hash12, protected pow bases, and colorspace_fragment across all shaders', () => {
    const src = fs.readFileSync(ATMOSPHERE_SRC_PATH, 'utf8');
    const hashStart = src.indexOf('float hash12(vec2 p)');
    const hashEnd = src.indexOf('float valueNoise(vec2 p)', hashStart);
    expect(hashStart).toBeGreaterThan(-1);
    expect(hashEnd).toBeGreaterThan(hashStart);
    const hashBody = src.slice(hashStart, hashEnd);
    expect(hashBody).not.toMatch(/\bsin\s*\(/);
    expect(hashBody).toContain('0.1031');
    expect(hashBody).toContain('33.33');

    // No unprotected pow(0...) anywhere in shader sources
    for (const frag of [VALLEY_MIST_FRAGMENT_SHADER, GOD_RAYS_FRAGMENT_SHADER]) {
      expect(frag).toContain('#include <colorspace_fragment>');
      expect(frag).not.toMatch(/\bpow\s*\(\s*0(?:\.0+)?\s*,/);
      const powCalls = frag.match(/\bpow\s*\([^)]*\)/g) ?? [];
      for (const call of powCalls) {
        expect(call).toContain('max(');
      }
    }
    expect(GOD_RAYS_FRAGMENT_SHADER).toContain('exp(-dist *');
    expect(GOD_RAYS_FRAGMENT_SHADER).toContain('max(dist, 0.0001)');
  });

  it('configures Three.js 0.188 single-pass transparent materials and ordered non-culled DioramaScene layers', () => {
    const mistMat = createValleyMistMaterial({
      colorHex: 0xe8e4dc,
      opacity: 0.24,
      scale: 3.4,
      bandBottom: 0.08,
      bandTop: 0.68,
    });
    const raysMat = createGodRaysMaterial({
      colorHex: 0xf2efe9,
      intensity: 0.15,
      spread: 0.62,
      lightOriginX: 0.62,
      lightOriginY: 0.8,
    });

    for (const mat of [mistMat, raysMat]) {
      expect(mat.transparent).toBe(true);
      expect(mat.depthWrite).toBe(false);
      expect(mat.side).toBe(THREE.DoubleSide);
      expect(mat.forceSinglePass).toBe(true);
      expect(mat.blending).toBe(THREE.NormalBlending);
      mat.dispose();
    }

    expect(RENDER_ORDER.MID_MIST).toBe(20);
    expect(RENDER_ORDER.NEAR_MIST).toBe(40);
    expect(RENDER_ORDER.GOD_RAYS).toBe(80);
    expect(RENDER_ORDER.MID_MIST).toBeLessThan(RENDER_ORDER.NEAR_MIST);
    expect(RENDER_ORDER.NEAR_MIST).toBeLessThan(RENDER_ORDER.GOD_RAYS);

    expect(DIORAMA_Z_MID_MIST).toBe(-12);
    expect(DIORAMA_Z_NEAR_MIST).toBe(-3);
    expect(DIORAMA_Z_GOD_RAYS).toBe(2.2);

    const dioramaSrc = fs.readFileSync(DIORAMA_SRC_PATH, 'utf8');
    expect(dioramaSrc).toContain('midMistMesh.renderOrder = RENDER_ORDER.MID_MIST');
    expect(dioramaSrc).toContain('nearMistMesh.renderOrder = RENDER_ORDER.NEAR_MIST');
    expect(dioramaSrc).toContain('godRaysMesh.renderOrder = RENDER_ORDER.GOD_RAYS');
    expect(dioramaSrc).toContain('midMistMesh.frustumCulled = false');
    expect(dioramaSrc).toContain('nearMistMesh.frustumCulled = false');
    expect(dioramaSrc).toContain('godRaysMesh.frustumCulled = false');
  });

  it('computes deterministic Act I Node 1-4 atmosphere profiles with mirrored Node 3 moon origin and safe readability caps', () => {
    const d1 = computeAtmosphereProfile(1, false);
    const d2 = computeAtmosphereProfile(2, false);
    const d3 = computeAtmosphereProfile(3, true);
    const d4 = computeAtmosphereProfile(4, false);

    expect(d1.moonOriginX + d3.moonOriginX).toBeCloseTo(1.0, 5);
    expect(d1.moonOriginY).toBeCloseTo(d3.moonOriginY, 5);

    for (const p of [d1, d2, d3, d4]) {
      expect(p.midMistOpacity).toBeGreaterThanOrEqual(0.2);
      expect(p.midMistOpacity).toBeLessThanOrEqual(0.4);
      expect(p.nearMistOpacity).toBeGreaterThan(0);
      expect(p.nearMistOpacity).toBeLessThanOrEqual(0.3);
      expect(p.godRayIntensity).toBeGreaterThan(0);
      expect(p.godRayIntensity).toBeLessThanOrEqual(0.25);
    }

    expect(d4.godRayColorHex).toBe(0xe8dec8);
    expect(d1.godRayColorHex).toBe(0xf2efe9);
  });

  it('guards long-session float precision with time wrap < 1000, zero-GC update loop, and clean dispose', () => {
    expect(ATMOSPHERE_TIME_WRAP).toBeLessThan(1000);
    expect(wrapAtmosphereScalar(0)).toBe(0);
    expect(wrapAtmosphereScalar(12_345.6)).toBeGreaterThanOrEqual(0);
    expect(wrapAtmosphereScalar(12_345.6)).toBeLessThan(1000);
    expect(wrapAtmosphereScalar(-5000)).toBeGreaterThanOrEqual(0);
    expect(wrapAtmosphereScalar(-5000)).toBeLessThan(1000);
    expect(wrapAtmosphereScalar(Number.NaN)).toBe(0);
    expect(wrapAtmosphereScalar(Number.POSITIVE_INFINITY)).toBe(0);

    const dioramaSrc = fs.readFileSync(DIORAMA_SRC_PATH, 'utf8');
    const updateStart = dioramaSrc.indexOf('const update = (dt: number)');
    const renderStart = dioramaSrc.indexOf('const renderFrame =', updateStart);
    const updateBody = dioramaSrc.slice(updateStart, renderStart);
    expect(updateBody).not.toContain('new THREE.');
    expect(updateBody).toContain('wrapAtmosphereScalar(');
    expect(updateBody).toContain("midMistMatRef.uniforms['uDriftX']!");
    expect(updateBody).toContain("nearMistMatRef.uniforms['uDriftX']!");
    expect(updateBody).toContain("godRaysMatRef.uniforms['uTime']!");

    const disposeStart = dioramaSrc.indexOf('const dispose = (): void =>');
    const disposeBody = dioramaSrc.slice(disposeStart);
    expect(disposeBody).toContain('midMistMeshRef = null');
    expect(disposeBody).toContain('nearMistMeshRef = null');
    expect(disposeBody).toContain('godRaysMeshRef = null');
    expect(disposeBody).toContain('midMistMatRef = null');
    expect(disposeBody).toContain('nearMistMatRef = null');
    expect(disposeBody).toContain('godRaysMatRef = null');
    expect(disposeBody).toContain('managedGeometries');
    expect(disposeBody).toContain('managedMaterials');
  });

  it('replaces legacy static fog-1 drifting quads with zero residual fogConfigs or soft-edge canvas mask', () => {
    const dioramaSrc = fs.readFileSync(DIORAMA_SRC_PATH, 'utf8');
    expect(dioramaSrc).not.toContain('createSoftEdgeMaskTexture');
    expect(dioramaSrc).not.toContain('fogConfigs');
    expect(dioramaSrc).not.toContain('fog-1.png');
    expect(dioramaSrc).not.toContain('driftingLayers');
  });
});
