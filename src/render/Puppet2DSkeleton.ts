import * as THREE from 'three';

/** Maximum per-frame animation dt to keep tab-switch spikes harmless. */
export const MAX_ANIMATION_DT_SEC = 0.05;
/** Maximum physics sub-step for underdamped springs (120 Hz). */
export const MAX_SPRING_SUB_STEP_SEC = 1 / 120;

const DEFAULT_SEGMENTS_X = 12;
const DEFAULT_SEGMENTS_Y = 6;
const DEFAULT_FALLBACK_COLOR_HEX = 0x2a2a30;
const PURE_WHITE_HEX = 0xffffff;
const MAX_SKIN_INFLUENCES = 4;

export interface PuppetPivotUv {
  readonly u: number;
  readonly v: number;
}

export interface PuppetBoneDef {
  readonly name: string;
  readonly parentIndex: number;
  /** Bind-pose X coordinate in local mesh space (origin = pivotUv). */
  readonly x: number;
  /** Bind-pose Y coordinate in local mesh space (origin = pivotUv). */
  readonly y: number;
  /** Optional segment endpoint X for `skinMode: 'segment'` leaf bones. */
  readonly tipX?: number;
  /** Optional segment endpoint Y for `skinMode: 'segment'` leaf bones. */
  readonly tipY?: number;
  /** Optional Gaussian falloff sigma override (in local mesh units). */
  readonly weightFalloff?: number;
}

export interface PuppetSkinnedMeshConfig {
  readonly width: number;
  readonly height: number;
  readonly segmentsX?: number;
  readonly segmentsY?: number;
  /** Pivot UV in OpenGL/Three.js convention: u=[0..1] left->right, v=[0..1] bottom->top. */
  readonly pivotUv: PuppetPivotUv;
  readonly bones: readonly PuppetBoneDef[];
  /** Skin weight distance metric: `'point'` (default) or `'segment'` (capsule distance for bent limbs). */
  readonly skinMode?: 'point' | 'segment';
  readonly texture: THREE.Texture | null;
  readonly renderOrder: number;
  readonly fallbackColor?: number;
  readonly tintColor?: number;
  readonly opacity?: number;
  readonly name?: string;
}

export interface PuppetSkinnedPart {
  readonly mesh: THREE.SkinnedMesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  readonly skeleton: THREE.Skeleton;
  readonly bones: readonly THREE.Bone[];
  readonly material: THREE.MeshBasicMaterial;
  getBone(name: string): THREE.Bone | undefined;
  setTexture(texture: THREE.Texture | null): void;
  resetPose(): void;
  dispose(): void;
}

export interface SpringScalarState {
  value: number;
  velocity: number;
}

export interface WingWhipParams {
  readonly phaseRad: number;
  readonly baseAngleRad: number;
  readonly flapAmplitudeRad: number;
  readonly whipAmplitudeRad: number;
  readonly phaseLagPerBoneRad: number;
  readonly foldBiasRad: number;
}

/**
 * Converts bottom-left UV coordinates (`u: 0..1` left->right, `v: 0..1` bottom->top)
 * into pivot-centered local mesh coordinates (+X right, +Y up).
 * Matches `src/data/blind-bell-rig-layout.json` (`uvOrigin: "bottom-left"`).
 */
export function uvToMeshOffset(
  u: number,
  v: number,
  width: number,
  height: number,
  pivotU: number,
  pivotV: number,
): { x: number; y: number } {
  return {
    x: (u - pivotU) * width,
    y: (v - pivotV) * height,
  };
}

/**
 * Generates an evenly spaced linear 2D bone chain from `(0, 0)` to `(tipX, tipY)`
 * in pivot-centered mesh space.
 */
export function buildLinearBoneChain(
  names: readonly string[],
  tipX: number,
  tipY: number,
  weightFalloff?: number,
): PuppetBoneDef[] {
  if (names.length === 0) {
    throw new Error('buildLinearBoneChain requires at least one bone name.');
  }
  const denom = Math.max(1, names.length - 1);
  return names.map((name, idx) => {
    const t = names.length === 1 ? 0 : idx / denom;
    return {
      name,
      parentIndex: idx === 0 ? -1 : idx - 1,
      x: tipX * t,
      y: tipY * t,
      ...(weightFalloff !== undefined ? { weightFalloff } : {}),
    };
  });
}

function computeDefaultBoneSigma(bones: readonly PuppetBoneDef[]): number {
  let sumDist = 0;
  let count = 0;
  for (let i = 0; i < bones.length; i++) {
    const b = bones[i]!;
    if (b.parentIndex >= 0 && b.parentIndex < bones.length) {
      const p = bones[b.parentIndex]!;
      const d = Math.hypot(b.x - p.x, b.y - p.y);
      if (d > 1e-6) {
        sumDist += d;
        count += 1;
      }
    }
  }
  if (count === 0) return 0.5;
  return Math.max(0.08, (sumDist / count) * 0.44);
}

/**
 * Builds a Three.js 0.188 compatible, single-pass, DoubleSide 2D `THREE.SkinnedMesh`
 * with smooth multi-bone Gaussian skin weights normalized to `1.0` per vertex.
 * Supports both linear wing chains and branching torso trees.
 */
export function createPuppetSkinnedMesh(
  config: PuppetSkinnedMeshConfig,
): PuppetSkinnedPart {
  if (!Number.isFinite(config.width) || config.width <= 0) {
    throw new Error(`Invalid puppet width: ${config.width}`);
  }
  if (!Number.isFinite(config.height) || config.height <= 0) {
    throw new Error(`Invalid puppet height: ${config.height}`);
  }
  if (config.bones.length === 0) {
    throw new Error('createPuppetSkinnedMesh requires at least one bone.');
  }

  const segX = Math.max(1, Math.floor(config.segmentsX ?? DEFAULT_SEGMENTS_X));
  const segY = Math.max(1, Math.floor(config.segmentsY ?? DEFAULT_SEGMENTS_Y));
  const geometry = new THREE.PlaneGeometry(
    config.width,
    config.height,
    segX,
    segY,
  );
  // Shift geometry so local origin (0, 0, 0) lands precisely on pivotUv
  geometry.translate(
    (0.5 - config.pivotUv.u) * config.width,
    (0.5 - config.pivotUv.v) * config.height,
    0,
  );

  // Soft Gaussian multi-bone weights (top 4 bones per vertex, sum === 1.0)
  const positionAttr = geometry.attributes.position as THREE.BufferAttribute;
  const vertexCount = positionAttr.count;
  const boneCount = config.bones.length;
  const defaultSigma = computeDefaultBoneSigma(config.bones);
  const useSegmentMode = config.skinMode === 'segment';

  // Precompute segment endpoints for each bone when skinMode === 'segment'
  const segEndX = new Float32Array(boneCount);
  const segEndY = new Float32Array(boneCount);
  if (useSegmentMode) {
    for (let b = 0; b < boneCount; b++) {
      const bone = config.bones[b]!;
      if (bone.tipX !== undefined && bone.tipY !== undefined) {
        segEndX[b] = bone.tipX;
        segEndY[b] = bone.tipY;
      } else {
        // Default segment spans from bone origin to its first child bone
        let childIdx = -1;
        for (let c = 0; c < boneCount; c++) {
          if (config.bones[c]!.parentIndex === b) {
            childIdx = c;
            break;
          }
        }
        if (childIdx >= 0) {
          segEndX[b] = config.bones[childIdx]!.x;
          segEndY[b] = config.bones[childIdx]!.y;
        } else {
          segEndX[b] = bone.x;
          segEndY[b] = bone.y;
        }
      }
    }
  }

  const skinIndices = new Uint16Array(vertexCount * MAX_SKIN_INFLUENCES);
  const skinWeights = new Float32Array(vertexCount * MAX_SKIN_INFLUENCES);

  const topIdx = new Uint16Array(MAX_SKIN_INFLUENCES);
  const topW = new Float32Array(MAX_SKIN_INFLUENCES);

  for (let v = 0; v < vertexCount; v++) {
    const vx = positionAttr.getX(v);
    const vy = positionAttr.getY(v);

    topIdx.fill(0);
    topW.fill(0);

    let nearestBone = 0;
    let nearestDistSq = Number.POSITIVE_INFINITY;

    for (let b = 0; b < boneCount; b++) {
      const bone = config.bones[b]!;
      let distSq: number;
      if (useSegmentMode) {
        const ax = bone.x;
        const ay = bone.y;
        const abx = segEndX[b]! - ax;
        const aby = segEndY[b]! - ay;
        const abLenSq = abx * abx + aby * aby;
        if (abLenSq > 1e-9) {
          let t = ((vx - ax) * abx + (vy - ay) * aby) / abLenSq;
          if (t < 0) t = 0;
          else if (t > 1) t = 1;
          const cx = ax + abx * t;
          const cy = ay + aby * t;
          const dx = vx - cx;
          const dy = vy - cy;
          distSq = dx * dx + dy * dy;
        } else {
          const dx = vx - ax;
          const dy = vy - ay;
          distSq = dx * dx + dy * dy;
        }
      } else {
        const dx = vx - bone.x;
        const dy = vy - bone.y;
        distSq = dx * dx + dy * dy;
      }
      if (distSq < nearestDistSq) {
        nearestDistSq = distSq;
        nearestBone = b;
      }

      const sigma =
        bone.weightFalloff !== undefined && bone.weightFalloff > 0
          ? bone.weightFalloff
          : defaultSigma;
      const weight = Math.exp(-0.5 * (distSq / (sigma * sigma)));

      // Insert into descending top-4 slots (zero per-vertex allocation)
      if (weight > topW[MAX_SKIN_INFLUENCES - 1]!) {
        let insertAt = MAX_SKIN_INFLUENCES - 1;
        while (insertAt > 0 && weight > topW[insertAt - 1]!) {
          topW[insertAt] = topW[insertAt - 1]!;
          topIdx[insertAt] = topIdx[insertAt - 1]!;
          insertAt -= 1;
        }
        topW[insertAt] = weight;
        topIdx[insertAt] = b;
      }
    }

    let sum = 0;
    for (let k = 0; k < MAX_SKIN_INFLUENCES; k++) {
      sum += topW[k]!;
    }

    const base = v * MAX_SKIN_INFLUENCES;
    if (sum <= 1e-12) {
      skinIndices[base] = nearestBone;
      skinWeights[base] = 1;
    } else {
      const invSum = 1 / sum;
      for (let k = 0; k < MAX_SKIN_INFLUENCES; k++) {
        skinIndices[base + k] = topIdx[k]!;
        skinWeights[base + k] = topW[k]! * invSum;
      }
    }
  }

  geometry.setAttribute(
    'skinIndex',
    new THREE.Uint16BufferAttribute(skinIndices, MAX_SKIN_INFLUENCES),
  );
  geometry.setAttribute(
    'skinWeight',
    new THREE.Float32BufferAttribute(skinWeights, MAX_SKIN_INFLUENCES),
  );

  // Material: Three.js 0.188 enables skinning automatically on SkinnedMesh (never set skinning:true)
  const fallbackColorHex = config.fallbackColor ?? DEFAULT_FALLBACK_COLOR_HEX;
  const tintColorHex = config.tintColor ?? PURE_WHITE_HEX;
  const hasTexture = config.texture !== null;
  if (config.texture) {
    config.texture.colorSpace = THREE.SRGBColorSpace;
  }

  const baseOpacity =
    config.opacity !== undefined
      ? Math.max(0, Math.min(1, config.opacity))
      : hasTexture
        ? 1
        : 0.9;

  const material = new THREE.MeshBasicMaterial({
    map: config.texture,
    color: hasTexture ? tintColorHex : fallbackColorHex,
    transparent: true,
    opacity: hasTexture ? baseOpacity : Math.max(0.15, baseOpacity),
    alphaTest: hasTexture ? 0.02 : 0,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    depthWrite: false,
  });

  const mesh = new THREE.SkinnedMesh(geometry, material);
  if (config.name) {
    mesh.name = config.name;
  }
  mesh.frustumCulled = false;
  mesh.renderOrder = config.renderOrder;

  // Build parent-child bone hierarchy with relative offsets from bind-pose positions
  const threeBones: THREE.Bone[] = [];
  const boneByName = new Map<string, THREE.Bone>();
  const bindPositions: { x: number; y: number }[] = [];

  for (let i = 0; i < boneCount; i++) {
    const def = config.bones[i]!;
    const bone = new THREE.Bone();
    bone.name = def.name;
    if (def.parentIndex >= 0) {
      const parentDef = config.bones[def.parentIndex];
      if (!parentDef) {
        throw new Error(
          `Bone "${def.name}" references invalid parentIndex ${def.parentIndex}.`,
        );
      }
      const lx = def.x - parentDef.x;
      const ly = def.y - parentDef.y;
      bone.position.set(lx, ly, 0);
      bindPositions.push({ x: lx, y: ly });
    } else {
      bone.position.set(def.x, def.y, 0);
      bindPositions.push({ x: def.x, y: def.y });
    }
    threeBones.push(bone);
    boneByName.set(def.name, bone);
  }

  let rootAttached = false;
  for (let i = 0; i < boneCount; i++) {
    const def = config.bones[i]!;
    const bone = threeBones[i]!;
    if (def.parentIndex >= 0) {
      threeBones[def.parentIndex]!.add(bone);
    } else {
      mesh.add(bone);
      rootAttached = true;
    }
  }
  if (!rootAttached) {
    throw new Error('createPuppetSkinnedMesh requires a root bone (parentIndex: -1).');
  }

  // Exact Three.js 0.188 bind order
  mesh.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(threeBones);
  mesh.bind(skeleton);
  mesh.normalizeSkinWeights();

  let disposed = false;

  const setTexture = (nextTexture: THREE.Texture | null): void => {
    if (disposed) return;
    if (nextTexture) {
      nextTexture.colorSpace = THREE.SRGBColorSpace;
      material.map = nextTexture;
      material.color.setHex(tintColorHex);
      material.alphaTest = 0.02;
      material.opacity = config.opacity !== undefined ? baseOpacity : 1;
    } else {
      material.map = null;
      material.color.setHex(fallbackColorHex);
      material.alphaTest = 0;
      material.opacity = Math.max(0.15, config.opacity ?? 0.9);
    }
    material.needsUpdate = true;
  };

  const resetPose = (): void => {
    if (disposed) return;
    for (let i = 0; i < threeBones.length; i++) {
      const bone = threeBones[i]!;
      const pos = bindPositions[i]!;
      bone.position.set(pos.x, pos.y, 0);
      bone.rotation.set(0, 0, 0);
      bone.scale.set(1, 1, 1);
    }
    mesh.updateMatrixWorld(true);
    skeleton.update();
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    skeleton.dispose();
    geometry.dispose();
    material.dispose();
  };

  return {
    mesh,
    skeleton,
    bones: threeBones,
    material,
    getBone: (name: string) => boneByName.get(name),
    setTexture,
    resetPose,
    dispose,
  };
}

/** Clamps frame delta time to `[0, MAX_ANIMATION_DT_SEC]`; NaN/negative yields `0`. */
export function clampAnimationDt(dt: number): number {
  if (!Number.isFinite(dt) || dt <= 0) return 0;
  return Math.min(dt, MAX_ANIMATION_DT_SEC);
}

/** Exact exponential damping (framerate-independent across 60/144 Hz). */
export function dampValue(
  current: number,
  target: number,
  lambda: number,
  dt: number,
): number {
  if (!Number.isFinite(current)) return Number.isFinite(target) ? target : 0;
  if (!Number.isFinite(target)) return current;
  const safeDt = clampAnimationDt(dt);
  if (safeDt === 0 || !Number.isFinite(lambda) || lambda <= 0) return current;
  return current + (target - current) * (1 - Math.exp(-lambda * safeDt));
}

/**
 * Analytic critically-damped SmoothDamp (zero overshoot, framerate-independent, zero GC).
 * Mutates `state` in place and returns `state.value`.
 */
export function stepCriticallyDampedSpring(
  state: SpringScalarState,
  target: number,
  smoothTime: number,
  dt: number,
): number {
  if (!Number.isFinite(state.value)) state.value = 0;
  if (!Number.isFinite(state.velocity)) state.velocity = 0;
  const safeTarget = Number.isFinite(target) ? target : state.value;
  const safeDt = clampAnimationDt(dt);
  if (safeDt === 0) return state.value;

  const safeSmoothTime =
    Number.isFinite(smoothTime) && smoothTime > 0.0001 ? smoothTime : 0.0001;
  const omega = 2 / safeSmoothTime;
  const exp = Math.exp(-omega * safeDt);
  const delta = state.value - safeTarget;
  const temp = (state.velocity + omega * delta) * safeDt;
  state.velocity = (state.velocity - omega * temp) * exp;
  state.value = safeTarget + (delta + temp) * exp;

  if (!Number.isFinite(state.value) || !Number.isFinite(state.velocity)) {
    state.value = safeTarget;
    state.velocity = 0;
  }
  return state.value;
}

/**
 * Sub-stepped (`maxSubStep = 1/120`) underdamped harmonic spring (zero GC).
 * Mutates `state` in place and returns `state.value`.
 */
export function stepUnderdampedSpring(
  state: SpringScalarState,
  target: number,
  stiffness: number,
  dampingRatio: number,
  dt: number,
): number {
  if (!Number.isFinite(state.value)) state.value = 0;
  if (!Number.isFinite(state.velocity)) state.velocity = 0;
  const safeTarget = Number.isFinite(target) ? target : state.value;
  const safeDt = clampAnimationDt(dt);
  if (safeDt === 0) return state.value;

  const safeStiffness =
    Number.isFinite(stiffness) && stiffness > 0 ? stiffness : 1;
  const safeDamping =
    Number.isFinite(dampingRatio) && dampingRatio >= 0 ? dampingRatio : 0;
  const c = 2 * safeDamping * Math.sqrt(safeStiffness);

  let remaining = safeDt;
  while (remaining > 1e-9) {
    const h = Math.min(remaining, MAX_SPRING_SUB_STEP_SEC);
    const accel =
      -safeStiffness * (state.value - safeTarget) - c * state.velocity;
    state.velocity += accel * h;
    state.value += state.velocity * h;
    remaining -= h;
  }

  if (!Number.isFinite(state.value) || !Number.isFinite(state.velocity)) {
    state.value = safeTarget;
    state.velocity = 0;
  }
  return state.value;
}

/**
 * Solves local Z-rotations for a wing bone chain `[shoulder, elbow, wrist, tip]`
 * in place (zero allocations), propagating natural phase-lagged feather whip
 * and dive-folding bias from shoulder to tip.
 */
export function solveWingChainAngles(
  outAngles: Float32Array | number[],
  params: WingWhipParams,
): void {
  const count = outAngles.length;
  if (count === 0) return;

  const phase = Number.isFinite(params.phaseRad) ? params.phaseRad : 0;
  const base = Number.isFinite(params.baseAngleRad) ? params.baseAngleRad : 0;
  const flapAmp = Number.isFinite(params.flapAmplitudeRad)
    ? params.flapAmplitudeRad
    : 0;
  const whipAmp = Number.isFinite(params.whipAmplitudeRad)
    ? params.whipAmplitudeRad
    : 0;
  const lagPerBone = Number.isFinite(params.phaseLagPerBoneRad)
    ? params.phaseLagPerBoneRad
    : 0;
  const foldBias = Number.isFinite(params.foldBiasRad) ? params.foldBiasRad : 0;

  outAngles[0] = base + Math.sin(phase) * flapAmp + foldBias * 0.55;
  const denom = Math.max(1, count - 1);
  for (let i = 1; i < count; i++) {
    const whipScale = i / denom;
    const laggedPhase = phase - i * lagPerBone;
    outAngles[i] =
      Math.sin(laggedPhase) * whipAmp * whipScale +
      foldBias * (0.3 + 0.3 * whipScale);
  }
}
