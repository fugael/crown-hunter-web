import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import rigLayoutRaw from '../../src/data/blind-bell-rig-layout.json';
import {
  type SpringScalarState,
  buildLinearBoneChain,
  clampAnimationDt,
  createPuppetSkinnedMesh,
  dampValue,
  solveWingChainAngles,
  stepCriticallyDampedSpring,
  stepUnderdampedSpring,
  uvToMeshOffset,
} from '../../src/render/Puppet2DSkeleton';

interface WingLayoutPart {
  width: number;
  height: number;
  pivotInPartUv: { u: number; v: number };
  tipInPartUv: { u: number; v: number };
}

const wingFront = (
  rigLayoutRaw as { parts: { wingFront: WingLayoutPart } }
).parts.wingFront;

function findNearestVertexIndex(
  geometry: THREE.BufferGeometry,
  targetX: number,
  targetY: number,
): number {
  const pos = geometry.attributes.position as THREE.BufferAttribute;
  let bestIdx = 0;
  let bestDistSq = Number.POSITIVE_INFINITY;
  for (let i = 0; i < pos.count; i++) {
    const dx = pos.getX(i) - targetX;
    const dy = pos.getY(i) - targetY;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestIdx = i;
    }
  }
  return bestIdx;
}

describe('PAKET C-2b-2: Reusable zero-GC Puppet2DSkeleton 2D SkinnedMesh engine', () => {
  it('enforces bottom-left UV contract, normalized Uint16/Float32 skin weights, Three.js 0.188 material flags, fallback, and dispose', () => {
    const width = 3.0;
    const height = width * (wingFront.height / wingFront.width);
    const tipOffset = uvToMeshOffset(
      wingFront.tipInPartUv.u,
      wingFront.tipInPartUv.v,
      width,
      height,
      wingFront.pivotInPartUv.u,
      wingFront.pivotInPartUv.v,
    );
    expect(tipOffset.x).toBeGreaterThan(0);
    expect(tipOffset.y).toBeGreaterThan(0);

    const bones = buildLinearBoneChain(
      ['shoulder', 'elbow', 'wrist', 'tip'],
      tipOffset.x,
      tipOffset.y,
    );
    const part = createPuppetSkinnedMesh({
      name: 'Test:WingFront',
      width,
      height,
      segmentsX: 12,
      segmentsY: 6,
      pivotUv: wingFront.pivotInPartUv,
      bones,
      texture: null,
      renderOrder: 60,
      fallbackColor: 0x3b3532,
    });

    const skinIndex = part.mesh.geometry.attributes
      .skinIndex as THREE.BufferAttribute;
    const skinWeight = part.mesh.geometry.attributes
      .skinWeight as THREE.BufferAttribute;
    expect(skinIndex.array).toBeInstanceOf(Uint16Array);
    expect(skinWeight.array).toBeInstanceOf(Float32Array);

    const pos = part.mesh.geometry.attributes.position as THREE.BufferAttribute;
    for (let v = 0; v < pos.count; v++) {
      const sum =
        skinWeight.getX(v) +
        skinWeight.getY(v) +
        skinWeight.getZ(v) +
        skinWeight.getW(v);
      expect(Math.abs(sum - 1)).toBeLessThanOrEqual(1e-4);
    }

    expect(part.material.transparent).toBe(true);
    expect(part.material.depthWrite).toBe(false);
    expect(part.material.side).toBe(THREE.DoubleSide);
    expect(part.material.forceSinglePass).toBe(true);
    expect(part.material.opacity).toBeGreaterThan(0.5);
    expect(part.mesh.frustumCulled).toBe(false);
    expect(part.mesh.renderOrder).toBe(60);

    // Lazy texture attachment works without creating new Mesh/Material
    const tex = new THREE.Texture();
    tex.colorSpace = THREE.NoColorSpace;
    part.setTexture(tex);
    expect(tex.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(part.material.map).toBe(tex);

    const skelDisposeSpy = vi.spyOn(part.skeleton, 'dispose');
    part.dispose();
    expect(skelDisposeSpy).toHaveBeenCalledTimes(1);
    tex.dispose();
  });

  it('deforms wing tip vertices on CPU via applyBoneTransform while keeping the shoulder pivot anchored', () => {
    const width = 3.2;
    const height = width * (wingFront.height / wingFront.width);
    const tipOffset = uvToMeshOffset(
      wingFront.tipInPartUv.u,
      wingFront.tipInPartUv.v,
      width,
      height,
      wingFront.pivotInPartUv.u,
      wingFront.pivotInPartUv.v,
    );
    const bones = buildLinearBoneChain(
      ['shoulder', 'elbow', 'wrist', 'tip'],
      tipOffset.x,
      tipOffset.y,
    );
    const part = createPuppetSkinnedMesh({
      width,
      height,
      pivotUv: wingFront.pivotInPartUv,
      bones,
      texture: null,
      renderOrder: 60,
    });

    const pos = part.mesh.geometry.attributes.position as THREE.BufferAttribute;
    const pivotIdx = findNearestVertexIndex(part.mesh.geometry, 0, 0);
    const tipIdx = findNearestVertexIndex(
      part.mesh.geometry,
      tipOffset.x,
      tipOffset.y,
    );

    const pivotRest = new THREE.Vector3().fromBufferAttribute(pos, pivotIdx);
    const tipRest = new THREE.Vector3().fromBufferAttribute(pos, tipIdx);

    // Rotate shoulder (bones[0]) and wrist (bones[2])
    part.bones[0]!.rotation.z = 0.55;
    part.bones[2]!.rotation.z = -0.35;
    part.mesh.updateMatrixWorld(true);
    part.skeleton.update();

    const pivotDeformed = pivotRest.clone();
    const tipDeformed = tipRest.clone();
    part.mesh.applyBoneTransform(pivotIdx, pivotDeformed);
    part.mesh.applyBoneTransform(tipIdx, tipDeformed);

    expect(pivotDeformed.distanceTo(pivotRest)).toBeLessThan(0.15);
    expect(tipDeformed.distanceTo(tipRest)).toBeGreaterThan(0.8);

    part.resetPose();
    const tipReset = tipRest.clone();
    part.mesh.applyBoneTransform(tipIdx, tipReset);
    expect(tipReset.distanceTo(tipRest)).toBeLessThan(1e-4);

    part.dispose();
  });

  it('supports branching torso bone trees (torso -> head + torso -> tail) with localized deformation', () => {
    const part = createPuppetSkinnedMesh({
      width: 4.0,
      height: 2.6,
      segmentsX: 16,
      segmentsY: 8,
      pivotUv: { u: 0.5, v: 0.5 },
      bones: [
        { name: 'torso', parentIndex: -1, x: 0, y: 0 },
        { name: 'head', parentIndex: 0, x: -1.5, y: 0.25 },
        { name: 'tail', parentIndex: 0, x: 1.5, y: -0.2 },
      ],
      texture: null,
      renderOrder: 61,
    });

    const pos = part.mesh.geometry.attributes.position as THREE.BufferAttribute;
    const beakIdx = findNearestVertexIndex(part.mesh.geometry, -1.9, 0.25);
    const tailIdx = findNearestVertexIndex(part.mesh.geometry, 1.5, -0.2);

    const beakRest = new THREE.Vector3().fromBufferAttribute(pos, beakIdx);
    const tailRest = new THREE.Vector3().fromBufferAttribute(pos, tailIdx);

    part.getBone('head')!.rotation.z = 0.6;
    part.mesh.updateMatrixWorld(true);
    part.skeleton.update();

    const beakMoved = beakRest.clone();
    const tailMoved = tailRest.clone();
    part.mesh.applyBoneTransform(beakIdx, beakMoved);
    part.mesh.applyBoneTransform(tailIdx, tailMoved);

    expect(beakMoved.distanceTo(beakRest)).toBeGreaterThan(0.18);
    expect(tailMoved.distanceTo(tailRest)).toBeLessThan(0.01);

    part.dispose();
  });

  it('converges identically at 60 Hz vs 144 Hz (< 0.02 drift) and guards dt=10 / NaN spikes', () => {
    expect(clampAnimationDt(Number.NaN)).toBe(0);
    expect(clampAnimationDt(-1)).toBe(0);
    expect(clampAnimationDt(10)).toBe(0.05);

    const runDamp = (hz: number): number => {
      let v = 0;
      const dt = 1 / hz;
      for (let i = 0; i < hz; i++) v = dampValue(v, 1.0, 5.0, dt);
      return v;
    };
    const runCrit = (hz: number): number => {
      const st: SpringScalarState = { value: 0, velocity: 0 };
      const dt = 1 / hz;
      for (let i = 0; i < hz; i++) stepCriticallyDampedSpring(st, 1.0, 0.18, dt);
      return st.value;
    };
    const runUnder = (hz: number): number => {
      const st: SpringScalarState = { value: 0, velocity: 0 };
      const dt = 1 / hz;
      for (let i = 0; i < hz; i++) stepUnderdampedSpring(st, 1.0, 120, 0.45, dt);
      return st.value;
    };

    expect(Math.abs(runDamp(60) - runDamp(144))).toBeLessThan(0.02);
    expect(Math.abs(runCrit(60) - runCrit(144))).toBeLessThan(0.02);
    expect(Math.abs(runUnder(60) - runUnder(144))).toBeLessThan(0.02);

    // Tab-spike & NaN safety
    const badCrit: SpringScalarState = { value: Number.NaN, velocity: Number.POSITIVE_INFINITY };
    expect(Number.isFinite(stepCriticallyDampedSpring(badCrit, 1.0, 0.15, 10))).toBe(true);
    const badUnder: SpringScalarState = { value: 0, velocity: 0 };
    expect(Number.isFinite(stepUnderdampedSpring(badUnder, Number.NaN, 120, 0.4, 10))).toBe(true);
  });

  it('writes phase-lagged wing whip angles in place into Float32Array(4) and separates dive fold poses', () => {
    const neutral = new Float32Array(4);
    const folded = new Float32Array(4);

    solveWingChainAngles(neutral, {
      phaseRad: 0.4,
      baseAngleRad: 0.1,
      flapAmplitudeRad: 0.55,
      whipAmplitudeRad: 0.32,
      phaseLagPerBoneRad: 0.65,
      foldBiasRad: 0,
    });
    solveWingChainAngles(folded, {
      phaseRad: 0.4,
      baseAngleRad: 0.1,
      flapAmplitudeRad: 0.55,
      whipAmplitudeRad: 0.32,
      phaseLagPerBoneRad: 0.65,
      foldBiasRad: -0.75,
    });

    // Shoulder (0) and tip (3) differ significantly due to phase lag
    expect(Math.abs(neutral[0]! - neutral[3]!)).toBeGreaterThan(0.2);
    // Dive fold bias shifts shoulder and outer wing angles distinctly
    expect(Math.abs(folded[0]! - neutral[0]!)).toBeGreaterThan(0.35);
    expect(Math.abs(folded[3]! - neutral[3]!)).toBeGreaterThan(0.35);
  });
});
