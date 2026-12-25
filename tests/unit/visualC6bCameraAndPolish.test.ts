import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  BLIND_BELL_ANIM_CLIPS,
  createBlindBellRig,
} from '../../src/render/BlindBellRig';
import {
  CAMERA_DRAW_ZOOM_MAX,
  CAMERA_FOCUS_ZOOM_BONUS,
  computeDrawCameraZoomTarget,
  stepCameraZoom,
} from '../../src/render/DioramaScene';
import {
  DEFAULT_INK_PAPER_UNIFORMS,
  INK_PAPER_FRAGMENT_SHADER,
} from '../../src/render/shaders/inkPaperShader';

const ROOT_DIR = process.cwd();
const POST_PROCESS_PATH = path.resolve(
  ROOT_DIR,
  'src/render/PostProcessPipeline.ts',
);
const SHADER_PATH = path.resolve(
  ROOT_DIR,
  'src/render/shaders/inkPaperShader.ts',
);

describe('PAKET C-6b: aim-safe bow draw zoom, 9fps paper grain/vignette polish & Blind Bell dive/ring refinements', () => {
  it('caps camera zoom strictly within [1.0, 1.045] and converges identically at 60Hz and 144Hz', () => {
    expect(CAMERA_DRAW_ZOOM_MAX).toBe(1.032);
    expect(CAMERA_FOCUS_ZOOM_BONUS).toBe(0.013);

    expect(computeDrawCameraZoomTarget(0, false, false)).toBe(1.0);
    expect(computeDrawCameraZoomTarget(1, false, false)).toBeCloseTo(1.032, 6);
    expect(computeDrawCameraZoomTarget(1, true, false)).toBeCloseTo(1.045, 6);
    expect(computeDrawCameraZoomTarget(5, true, false)).toBeLessThanOrEqual(1.045);
    expect(computeDrawCameraZoomTarget(-2, false, false)).toBe(1.0);
    expect(computeDrawCameraZoomTarget(Number.NaN, false, false)).toBe(1.0);
    expect(computeDrawCameraZoomTarget(1, true, true)).toBe(1.0);

    // 0.25s zoom-in equivalence across 60 Hz (15 steps) and 144 Hz (36 steps)
    let z60 = 1.0;
    for (let i = 0; i < 15; i++) {
      z60 = stepCameraZoom(z60, 1.032, 1 / 60);
    }
    let z144 = 1.0;
    for (let i = 0; i < 36; i++) {
      z144 = stepCameraZoom(z144, 1.032, 1 / 144);
    }
    expect(Math.abs(z60 - z144)).toBeLessThan(0.003);
    expect(z60).toBeGreaterThan(1.02);
    expect(z60).toBeLessThanOrEqual(1.032);

    // Release eases back faster than draw-in
    const backAfterStep = stepCameraZoom(1.032, 1.0, 1 / 60);
    const inAfterStep = stepCameraZoom(1.0, 1.032, 1 / 60);
    expect(1.032 - backAfterStep).toBeGreaterThan(inAfterStep - 1.0);
  });

  it('keeps center NDC (0,0) locked and scales edge NDC unproject cleanly by 1 / 1.032 after updateProjectionMatrix', () => {
    const cam = new THREE.OrthographicCamera(-10, 10, 6, -6, 0.1, 50);
    cam.position.set(0, 1.5, 16);
    cam.lookAt(0, 1.5, 0);
    cam.zoom = 1.0;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();

    const centerBase = new THREE.Vector3(0, 0, 0.5).unproject(cam);
    const edgeBase = new THREE.Vector3(1, 0, 0.5).unproject(cam);

    cam.zoom = CAMERA_DRAW_ZOOM_MAX;
    cam.updateProjectionMatrix();

    const centerZoomed = new THREE.Vector3(0, 0, 0.5).unproject(cam);
    const edgeZoomed = new THREE.Vector3(1, 0, 0.5).unproject(cam);

    expect(centerZoomed.x).toBeCloseTo(centerBase.x, 6);
    expect(centerZoomed.y).toBeCloseTo(centerBase.y, 6);
    expect(edgeZoomed.x / edgeBase.x).toBeCloseTo(1 / CAMERA_DRAW_ZOOM_MAX, 5);
  });

  it('enforces safe sine-free 9fps monochrome grain (<=0.032), uDrawTension uniform, and zero-GC PostProcessPipeline', () => {
    expect(DEFAULT_INK_PAPER_UNIFORMS.uPaperGrainStrength).toBeLessThanOrEqual(
      0.032,
    );
    expect(DEFAULT_INK_PAPER_UNIFORMS.uDrawTension).toBe(0.0);

    const shaderSrc = fs.readFileSync(SHADER_PATH, 'utf8');
    const hashStart = shaderSrc.indexOf('float hash12(vec2 p)');
    const hashEnd = shaderSrc.indexOf('float valueNoise(vec2 p)', hashStart);
    expect(shaderSrc.slice(hashStart, hashEnd)).not.toMatch(/\bsin\s*\(/);

    expect(INK_PAPER_FRAGMENT_SHADER).toContain('uniform float uDrawTension;');
    expect(INK_PAPER_FRAGMENT_SHADER).toContain('floor(uTime * 9.0)');
    expect(INK_PAPER_FRAGMENT_SHADER).toContain(
      'smoothstep(0.08, 0.32, luma) * (1.0 - smoothstep(0.78, 0.98, luma))',
    );
    expect(INK_PAPER_FRAGMENT_SHADER).not.toMatch(/\bpow\s*\(\s*0(?:\.0+)?\s*,/);

    const pipelineSrc = fs.readFileSync(POST_PROCESS_PATH, 'utf8');
    expect(pipelineSrc).toContain('uDrawTension');
    expect(pipelineSrc).toContain('POST_PROCESS_TIME_WRAP');
    expect(pipelineSrc).not.toContain('({ ...uniformValues })');

    const renderStart = pipelineSrc.indexOf('const render = (');
    const setEnabledStart = pipelineSrc.indexOf('const setEnabled =', renderStart);
    expect(pipelineSrc.slice(renderStart, setEnabledStart)).not.toContain(
      'new THREE.',
    );
  });

  it('refines Blind Bell diving wingBack fold deeper backward and thins Parry ring to >= 0.86 inner ratio', () => {
    expect(BLIND_BELL_ANIM_CLIPS.diving.wingBackFoldRad).toBeLessThan(-1.25);
    expect(BLIND_BELL_ANIM_CLIPS.diving.wingFrontFoldRad).toBeLessThan(-0.7);

    const rig = createBlindBellRig();
    const parryRing = rig.root.getObjectByName(
      'BlindBell:ParryRing',
    ) as THREE.Mesh<THREE.RingGeometry>;
    expect(parryRing).toBeDefined();
    const { innerRadius, outerRadius } = parryRing.geometry.parameters;
    expect(innerRadius / outerRadius).toBeGreaterThanOrEqual(0.86);
    rig.dispose();
  });

  it('keeps ArenaController screen shake render-only and resets camera zoom cleanly on simulation rebuild/retry', () => {
    const controllerSrc = fs.readFileSync(
      path.resolve(ROOT_DIR, 'src/render/ArenaController.ts'),
      'utf8',
    );
    expect(controllerSrc).toContain('diorama.setDrawCameraZoom(');
    expect(controllerSrc).toContain('diorama.resetCameraZoom();');
    expect(controllerSrc).toContain('diorama.camera.position.x -= sx;');
    expect(controllerSrc).toContain('diorama.camera.position.y -= sy;');
    expect(controllerSrc).toContain('uDrawTension');
  });
});
