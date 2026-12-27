import * as THREE from 'three';
import type { BowId } from '../core/schemas/gameDataSchemas';
import { RENDER_ORDER } from './dioramaConstants';

export const ARROW_POOL_SIZE = 32;
export const FEATHER_PARTICLE_POOL_SIZE = 96;
export const SHOCKWAVE_POOL_SIZE = 8;
export const SPARK_POOL_SIZE = 24;
export const INK_PUFF_POOL_SIZE = 32;
export const TUMBLE_CROW_POOL_SIZE = 8;
export const SLIPSTREAM_POOL_SIZE = 24;

export const MAX_ORGANIC_PARTICLES = 256;
export const AMBIENT_ASH_TARGET_COUNT = 24;

export const AIM_ARC_SAMPLE_COUNT = 10;
export const AIM_ARC_DURATION_SEC = 0.36;
export const AIM_ARC_INK_HEX = 0x0e0e10;

export interface BallisticAimArc {
  update(
    originX: number,
    originY: number,
    angleRad: number,
    launchSpeed: number,
    windForce: number,
    windSensitivity: number,
    gravity: number,
    drawRatio: number,
  ): void;
  hide(): void;
  getDashCount(): number;
  getVisibleCount(): number;
  dispose(): void;
}

/**
 * Pure, zero-GC trajectory sampler matching simulation gravity & wind acceleration.
 * Writes positions and tangent angles in-place into caller-allocated typed arrays.
 */
export function computeBallisticAimArcSamples(
  originX: number,
  originY: number,
  angleRad: number,
  launchSpeed: number,
  windForce: number,
  windSensitivity: number,
  gravity: number,
  outXs: Float32Array,
  outYs: Float32Array,
  outAngles: Float32Array,
  sampleCount: number = AIM_ARC_SAMPLE_COUNT,
  durationSec: number = AIM_ARC_DURATION_SEC,
): number {
  const count = Math.max(
    0,
    Math.min(sampleCount, outXs.length, outYs.length, outAngles.length),
  );
  if (
    count === 0 ||
    !Number.isFinite(originX) ||
    !Number.isFinite(originY) ||
    !Number.isFinite(angleRad) ||
    !Number.isFinite(launchSpeed) ||
    launchSpeed <= 0
  ) {
    return 0;
  }

  const safeDur =
    Number.isFinite(durationSec) && durationSec > 0
      ? Math.max(0.15, Math.min(0.45, durationSec))
      : AIM_ARC_DURATION_SEC;
  const safeWind = Number.isFinite(windForce) ? windForce : 0;
  const safeWindSens = Number.isFinite(windSensitivity) ? windSensitivity : 0;
  const ax = safeWind * safeWindSens;
  const ay = Number.isFinite(gravity) ? -Math.abs(gravity) : -16.5;
  const vx0 = Math.cos(angleRad) * launchSpeed;
  const vy0 = Math.sin(angleRad) * launchSpeed;

  for (let i = 0; i < count; i++) {
    const frac = (i + 1) / count;
    const t = frac * safeDur;
    outXs[i] = originX + vx0 * t + 0.5 * ax * t * t;
    outYs[i] = originY + vy0 * t + 0.5 * ay * t * t;
    const vx = vx0 + ax * t;
    const vy = vy0 + ay * t;
    outAngles[i] = Math.atan2(vy, vx);
  }
  return count;
}

/**
 * Pre-allocated dark-ink (#0E0E10) fading calligraphic ballistic preview arc.
 * Separated from ProjectileAndParticlePool's mesh budget so existing pool counts stay invariant.
 */
export function createBallisticAimArc(parent: THREE.Object3D): BallisticAimArc {
  const dashGeo = new THREE.PlaneGeometry(0.18, 0.044);
  const group = new THREE.Group();
  group.name = 'BallisticAimArc';
  group.renderOrder = RENDER_ORDER.PROJECTILES_AND_VFX;

  const xs = new Float32Array(AIM_ARC_SAMPLE_COUNT);
  const ys = new Float32Array(AIM_ARC_SAMPLE_COUNT);
  const angles = new Float32Array(AIM_ARC_SAMPLE_COUNT);

  const dashes: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = [];
  for (let i = 0; i < AIM_ARC_SAMPLE_COUNT; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: AIM_ARC_INK_HEX,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(dashGeo, mat);
    mesh.visible = false;
    mesh.position.z = 0.09;
    mesh.renderOrder = RENDER_ORDER.PROJECTILES_AND_VFX + 2;
    group.add(mesh);
    dashes.push(mesh);
  }

  parent.add(group);
  let visibleCount = 0;
  let disposed = false;

  const hide = (): void => {
    if (visibleCount === 0) return;
    for (let i = 0; i < dashes.length; i++) {
      dashes[i]!.visible = false;
    }
    visibleCount = 0;
  };

  const update = (
    originX: number,
    originY: number,
    angleRad: number,
    launchSpeed: number,
    windForce: number,
    windSensitivity: number,
    gravity: number,
    drawRatio: number,
  ): void => {
    if (disposed) return;
    const safeDraw = Number.isFinite(drawRatio)
      ? Math.max(0, Math.min(1, drawRatio))
      : 0;
    if (safeDraw <= 0.08) {
      hide();
      return;
    }
    const dur = AIM_ARC_DURATION_SEC * (0.72 + 0.28 * safeDraw);
    const n = computeBallisticAimArcSamples(
      originX,
      originY,
      angleRad,
      launchSpeed,
      windForce,
      windSensitivity,
      gravity,
      xs,
      ys,
      angles,
      AIM_ARC_SAMPLE_COUNT,
      dur,
    );
    const baseOpacity = 0.42 + 0.44 * safeDraw;
    visibleCount = n;
    for (let i = 0; i < dashes.length; i++) {
      const dash = dashes[i]!;
      if (i >= n) {
        dash.visible = false;
        continue;
      }
      const frac = i / Math.max(1, n - 1);
      const fade = (1 - frac) * (1 - frac * 0.35);
      dash.visible = true;
      dash.position.set(xs[i]!, ys[i]!, 0.09);
      dash.rotation.z = angles[i]!;
      const scaleLen = 1.05 - frac * 0.42;
      const scaleThick = 1.0 - frac * 0.3;
      dash.scale.set(scaleLen, scaleThick, 1);
      dash.material.opacity = baseOpacity * fade;
    }
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    parent.remove(group);
    for (let i = 0; i < dashes.length; i++) {
      dashes[i]!.material.dispose();
    }
    dashGeo.dispose();
  };

  return {
    update,
    hide,
    getDashCount: () => dashes.length,
    getVisibleCount: () => visibleCount,
    dispose,
  };
}

export const OrganicParticleKind = Object.freeze({
  FEATHER: 0,
  INK_DROP: 1,
  SMOKE_PUFF: 2,
  BONE_SHARD: 3,
  SPARK_GLINT: 4,
  ASH_MOTE: 5,
} as const);

export type OrganicParticleKindValue =
  (typeof OrganicParticleKind)[keyof typeof OrganicParticleKind];

const INK_BLACK_HEX = 0x0e0e10;
const PAPER_WHITE_HEX = 0xf2efe9;
const ASH_LIGHT_HEX = 0xb4b0a8;
const BLOOD_RED_HEX = 0xb81d24;
const DISRUPTOR_HEX = 0x29b6c9;
const PARRY_GOLD_HEX = 0xc9a45c;

const MAX_STEP_DT_SEC = 0.05;

export interface OrganicParticleSlot {
  active: boolean;
  kind: OrganicParticleKindValue;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  rotation: number;
  rotSpeed: number;
  scale: number;
  startScale: number;
  endScale: number;
  stretchX: number;
  r: number;
  g: number;
  b: number;
  baseAlpha: number;
  alpha: number;
  ageSec: number;
  maxLifeSec: number;
  seed: number;
  swayPhase: number;
}

export interface HitBurstOptions {
  readonly isCrit?: boolean;
  readonly isKill?: boolean;
  readonly isParry?: boolean;
  readonly count?: number;
}

export interface OrganicParticleCounts {
  readonly total: number;
  readonly feathers: number;
  readonly inkDrops: number;
  readonly smokePuffs: number;
  readonly boneShards: number;
  readonly sparks: number;
  readonly ashMotes: number;
}

export interface PooledArrowRenderState {
  readonly x: number;
  readonly y: number;
  readonly angleRad: number;
  readonly material: 'steel' | 'twig';
  readonly isDisruptor: boolean;
  readonly isParryShot: boolean;
  readonly bowId?: BowId;
}

export interface ProjectilePoolStats {
  activeArrows: number;
  activeFeathers: number;
  activeShockwaves: number;
  activeSparks: number;
  activeInkPuffs: number;
  activeTumbles: number;
  activeSlipstreams: number;
  totalAllocatedMeshes: number;
}

export const ROCK_DEBRIS_POOL_SIZE = 12;
export const ROCK_DEBRIS_GRAVITY = -16.5;
export const ROCK_DEBRIS_GROUND_Y = -0.35;

export interface RockDebrisSnapshot {
  readonly active: boolean;
  readonly x: number;
  readonly y: number;
  readonly vy: number;
  readonly rotationZ: number;
  readonly scale: number;
  readonly opacity: number;
  readonly bounced: boolean;
  readonly quadrant: number;
}

export interface ProjectileAndParticlePool {
  syncArrows(arrows: readonly PooledArrowRenderState[]): void;
  spawnFeatherBurst(
    x: number,
    y: number,
    count: number,
    colorHex?: number,
  ): void;
  spawnHitBurst(x: number, y: number, options?: HitBurstOptions): void;
  spawnArmorShatter(x: number, y: number): void;
  spawnLanternSmokeCloud(x: number, y: number, durationSec?: number): void;
  spawnResistantSpark(x: number, y: number): void;
  setRockDebrisTexture(tex: THREE.Texture | null): void;
  spawnRockDebrisBurst(x: number, y: number, count?: number): number;
  getActiveRockDebrisCount(): number;
  getRockDebrisStates(): readonly RockDebrisSnapshot[];
  spawnShockwave(
    x: number,
    y: number,
    maxRadiusM: number,
    colorHex?: number,
  ): void;
  spawnSparks(
    x: number,
    y: number,
    count: number,
    colorHex?: number,
  ): void;
  spawnInkPuff(
    x: number,
    y: number,
    count: number,
    colorHex?: number,
  ): void;
  spawnDeathTumble(
    x: number,
    y: number,
    vx: number,
    vy: number,
    facingX: 1 | -1,
    scale?: number,
  ): void;
  spawnSlipstream(x: number, y: number, angleRad: number): void;
  clearParticles(): void;
  reset(): void;
  update(dt: number, windX?: number): void;
  getPoolStats(): ProjectilePoolStats;
  getOrganicParticleMesh(): THREE.InstancedMesh<
    THREE.PlaneGeometry,
    THREE.ShaderMaterial
  >;
  getActiveOrganicCounts(): OrganicParticleCounts;
  dispose(): void;
}

const ORGANIC_PARTICLE_VERTEX_SHADER = /* glsl */ `
attribute vec4 aColorAlpha;
attribute vec4 aKindAndSeed;

varying vec2 vUv;
varying vec4 vColorAlpha;
varying vec4 vKindAndSeed;

void main() {
  vUv = uv;
  vColorAlpha = aColorAlpha;
  vKindAndSeed = aKindAndSeed;

  vec3 stretched = position;
  stretched.x *= max(0.25, aKindAndSeed.w);

  vec4 worldPos = modelMatrix * instanceMatrix * vec4(stretched, 1.0);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const ORGANIC_PARTICLE_FRAGMENT_SHADER = /* glsl */ `
varying vec2 vUv;
varying vec4 vColorAlpha;
varying vec4 vKindAndSeed;

void main() {
  float kind = vKindAndSeed.x;
  float seed = vKindAndSeed.y;
  float life = clamp(vKindAndSeed.z, 0.0, 1.0);

  vec2 p = vUv * 2.0 - 1.0;
  vec3 col = vColorAlpha.rgb;
  float alpha = vColorAlpha.a;
  float mask = 0.0;

  if (kind < 0.5) {
    // 0: FEATHER — curved raven feather with rachis slit & slight edge notch
    float curve = p.x * p.x * 0.28 * (step(0.5, fract(seed * 3.7)) * 2.0 - 1.0);
    float y = p.y - curve;
    float width = (1.0 - smoothstep(0.0, 0.96, abs(p.x))) * 0.42;
    width *= mix(0.65, 1.15, smoothstep(-0.9, 0.25, p.x));
    float d = abs(y) / max(0.04, width);
    mask = 1.0 - smoothstep(0.76, 1.0, d);
    float notch = smoothstep(0.08, 0.0, abs(p.x - (fract(seed * 5.1) - 0.35))) * smoothstep(0.18, 0.45, abs(y));
    mask *= (1.0 - notch * 0.72);
    float quill = (1.0 - smoothstep(0.0, 0.045, abs(y))) * (1.0 - smoothstep(0.78, 0.95, abs(p.x)));
    col = mix(col, col * 0.48 + vec3(0.08), quill * 0.55);
  } else if (kind < 1.5) {
    // 1: INK_DROP — elongated ink splatter teardrop with nibbed edge wobble
    vec2 q = vec2(p.x * 0.92, p.y * 1.45);
    float tail = mix(1.0, 0.42, smoothstep(0.25, -0.95, p.x));
    q.y /= max(0.28, tail);
    float wobble = sin(atan(q.y, q.x) * 5.0 + seed * 12.56) * 0.08;
    float dist = length(q) + wobble;
    mask = 1.0 - smoothstep(0.58, 0.92, dist);
  } else if (kind < 2.5) {
    // 2: SMOKE_PUFF — layered charcoal-ink cloud dissolving organically
    float r = length(p);
    float ang = atan(p.y, p.x);
    float lobe = sin(ang * 3.0 + seed * 10.0) * 0.14
               + cos(ang * 5.0 - seed * 7.3 + life * 2.1) * 0.09
               + sin(p.x * 4.5 + p.y * 3.7 + seed * 6.0) * 0.08;
    float dist = r + lobe;
    mask = 1.0 - smoothstep(0.28, 0.94, dist);
    col = mix(col, vec3(0.055, 0.055, 0.063), smoothstep(0.2, 0.85, r) * 0.5);
  } else if (kind < 3.5) {
    // 3: BONE_SHARD — jagged ivory shard with crisp ink-black engraving outline
    float ang = atan(p.y, p.x);
    float jag = 0.62 + 0.18 * sin(ang * 3.0 + seed * 9.1) + 0.12 * cos(ang * 5.0 - seed * 4.7);
    float dist = length(vec2(p.x * 0.88, p.y * 1.32));
    mask = 1.0 - smoothstep(jag - 0.08, jag + 0.04, dist);
    float border = smoothstep(jag - 0.24, jag - 0.08, dist);
    col = mix(col, vec3(0.055, 0.055, 0.063), border * 0.92);
  } else if (kind < 4.5) {
    // 4: SPARK_GLINT — razor-sharp calligraphic tapered diamond needle
    float d = abs(p.x) * 0.85 + abs(p.y) * 3.4;
    float core = 1.0 - smoothstep(0.55, 0.96, d);
    mask = core;
    col = mix(col, vec3(0.95, 0.94, 0.91), (1.0 - smoothstep(0.0, 0.42, d)) * 0.45);
  } else {
    // 5: ASH_MOTE — delicate drifting valley ash fleck
    float ang = atan(p.y, p.x);
    float wobble = sin(ang * 2.0 + seed * 6.28) * 0.16;
    float dist = length(vec2(p.x * 0.95, p.y * 1.45)) + wobble;
    mask = 1.0 - smoothstep(0.32, 0.88, dist);
  }

  float outAlpha = clamp(alpha * mask, 0.0, 1.0);
  if (outAlpha < 0.02) discard;
  gl_FragColor = vec4(col, outAlpha);
}
`;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function smoothstepJS(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / Math.max(1e-6, edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Pure, framerate-independent, in-place physics stepper for all 6 organic particle kinds.
 * Safe against `NaN` and extreme tab-switch `dt` spikes (`dt` clamped to `<= 0.05 s`).
 */
export function stepOrganicParticle(
  slot: OrganicParticleSlot,
  dt: number,
  windX = 0,
): boolean {
  if (!slot.active) return false;
  if (!Number.isFinite(dt) || dt <= 0) return true;

  const safeDt = Math.min(dt, MAX_STEP_DT_SEC);
  const safeWind = Number.isFinite(windX) ? windX : 0;
  if (!Number.isFinite(slot.ageSec) || !Number.isFinite(slot.maxLifeSec) || slot.maxLifeSec <= 0) {
    slot.active = false;
    slot.alpha = 0;
    return false;
  }

  slot.ageSec += safeDt;
  if (slot.ageSec >= slot.maxLifeSec) {
    slot.active = false;
    slot.alpha = 0;
    return false;
  }

  const progress = clamp01(slot.ageSec / slot.maxLifeSec);

  switch (slot.kind) {
    case OrganicParticleKind.FEATHER: {
      // Low gravity, high air drag, sinusoidal horizontal flutter + coupled sway rotation
      const drag = Math.exp(-3.4 * safeDt);
      slot.swayPhase += safeDt * 7.8;
      slot.vx *= drag;
      slot.vy = Math.max(-1.35, slot.vy * drag - 2.1 * safeDt);
      const flutterX = Math.sin(slot.swayPhase) * 1.15;
      slot.x += (slot.vx + flutterX + safeWind * 0.28) * safeDt;
      slot.y += slot.vy * safeDt;
      slot.rotation += (slot.rotSpeed * 0.35 + Math.cos(slot.swayPhase) * 2.4) * safeDt;
      slot.alpha = slot.baseAlpha * (1 - smoothstepJS(0.55, 1.0, progress));
      break;
    }
    case OrganicParticleKind.INK_DROP: {
      const drag = Math.exp(-2.2 * safeDt);
      slot.vx = (slot.vx + safeWind * 0.1 * safeDt) * drag;
      slot.vy = slot.vy * drag - 8.2 * safeDt;
      slot.x += slot.vx * safeDt;
      slot.y += slot.vy * safeDt;
      slot.rotation = Math.atan2(slot.vy, slot.vx);
      slot.alpha = slot.baseAlpha * (1 - progress);
      break;
    }
    case OrganicParticleKind.SMOKE_PUFF: {
      // 4s lantern ink-smoke curtain: rises gently, expands 1.0x -> 2.35x, fades softly
      const drag = Math.exp(-1.45 * safeDt);
      slot.vx = (slot.vx + safeWind * 0.22 * safeDt) * drag;
      slot.vy = (slot.vy + 0.34 * safeDt) * drag;
      slot.x += slot.vx * safeDt;
      slot.y += slot.vy * safeDt;
      slot.rotation += slot.rotSpeed * safeDt;
      const eased = 1 - (1 - progress) * (1 - progress);
      slot.scale = slot.startScale + (slot.endScale - slot.startScale) * eased;
      const fadeIn = smoothstepJS(0.0, 0.15, progress);
      const fadeOut = 1 - smoothstepJS(0.7, 1.0, progress);
      slot.alpha = slot.baseAlpha * fadeIn * fadeOut;
      break;
    }
    case OrganicParticleKind.BONE_SHARD: {
      // Heavy gravity, low drag, fast tumbling bone fragment
      const drag = Math.exp(-0.65 * safeDt);
      slot.vx *= drag;
      slot.vy -= 17.5 * safeDt;
      slot.x += slot.vx * safeDt;
      slot.y += slot.vy * safeDt;
      slot.rotation += slot.rotSpeed * safeDt;
      slot.alpha = slot.baseAlpha * (1 - smoothstepJS(0.72, 1.0, progress));
      break;
    }
    case OrganicParticleKind.SPARK_GLINT: {
      const drag = Math.exp(-6.5 * safeDt);
      slot.vx *= drag;
      slot.vy = slot.vy * drag - 3.0 * safeDt;
      slot.x += slot.vx * safeDt;
      slot.y += slot.vy * safeDt;
      slot.rotation = Math.atan2(slot.vy, slot.vx);
      slot.scale = slot.startScale + (slot.endScale - slot.startScale) * progress;
      slot.alpha = slot.baseAlpha * (1 - progress) * (1 - progress);
      break;
    }
    case OrganicParticleKind.ASH_MOTE: {
      slot.swayPhase += safeDt * (1.2 + (slot.seed % 1) * 0.8);
      const driftX = -0.35 + safeWind * 0.45 + Math.cos(slot.swayPhase * 0.7) * 0.14;
      const driftY = -0.18 + Math.sin(slot.swayPhase) * 0.12;
      slot.x += driftX * safeDt;
      slot.y += driftY * safeDt;
      slot.rotation += slot.rotSpeed * safeDt;
      if (slot.x < -11.5) slot.x = 11.5;
      else if (slot.x > 11.5) slot.x = -11.5;
      if (slot.y < -4.2) slot.y = 7.2;
      else if (slot.y > 7.2) slot.y = -4.2;
      const fadeIn = smoothstepJS(0.0, 0.12, progress);
      const fadeOut = 1 - smoothstepJS(0.85, 1.0, progress);
      slot.alpha = slot.baseAlpha * fadeIn * fadeOut;
      break;
    }
  }

  if (
    !Number.isFinite(slot.x) ||
    !Number.isFinite(slot.y) ||
    !Number.isFinite(slot.alpha)
  ) {
    slot.active = false;
    slot.alpha = 0;
    return false;
  }

  return true;
}

interface ArrowSlot {
  mesh: THREE.Mesh<THREE.ShapeGeometry, THREE.MeshBasicMaterial>;
  core: THREE.Mesh<THREE.ShapeGeometry, THREE.MeshBasicMaterial>;
  trail: THREE.Mesh<THREE.ShapeGeometry, THREE.MeshBasicMaterial>;
}

interface ShockwaveSlot {
  mesh: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  innerRing: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  active: boolean;
  ageSec: number;
  maxLifeSec: number;
  maxRadiusM: number;
}

interface TumbleCrowSlot {
  mesh: THREE.Mesh<THREE.ShapeGeometry, THREE.MeshBasicMaterial>;
  active: boolean;
  vx: number;
  vy: number;
  rotSpeed: number;
  ageSec: number;
  maxLifeSec: number;
  trailTimerSec: number;
  baseScale: number;
  facingSign: number;
}

interface SlipstreamSlot {
  mesh: THREE.Mesh<THREE.ShapeGeometry, THREE.MeshBasicMaterial>;
  active: boolean;
  ageSec: number;
  maxLifeSec: number;
}

function createArrowSilhouetteGeometry(): THREE.ShapeGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.72, -0.024);
  s.lineTo(0.46, -0.022);
  s.lineTo(0.42, -0.095);
  s.lineTo(0.76, 0.0);
  s.lineTo(0.42, 0.095);
  s.lineTo(0.46, 0.022);
  s.lineTo(-0.72, 0.024);
  s.lineTo(-0.84, 0.09);
  s.lineTo(-0.75, 0.0);
  s.lineTo(-0.84, -0.09);
  s.closePath();
  return new THREE.ShapeGeometry(s);
}

function createArrowCoreGeometry(): THREE.ShapeGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.68, -0.011);
  s.lineTo(0.47, -0.011);
  s.lineTo(0.64, 0.0);
  s.lineTo(0.47, 0.011);
  s.lineTo(-0.68, 0.011);
  s.closePath();
  return new THREE.ShapeGeometry(s);
}

function createTaperedBrushTrailGeometry(): THREE.ShapeGeometry {
  const s = new THREE.Shape();
  s.moveTo(0.0, 0.042);
  s.quadraticCurveTo(-0.95, 0.022, -2.05, 0.0);
  s.quadraticCurveTo(-0.95, -0.022, 0.0, -0.042);
  s.closePath();
  return new THREE.ShapeGeometry(s);
}

function createFallingCrowSilhouetteGeometry(): THREE.ShapeGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.62, 0.04);
  s.lineTo(-0.34, 0.16);
  s.quadraticCurveTo(-0.08, 0.54, 0.36, 0.38);
  s.quadraticCurveTo(0.18, 0.14, 0.64, -0.06);
  s.lineTo(0.32, -0.18);
  s.quadraticCurveTo(-0.05, -0.34, -0.26, -0.12);
  s.closePath();
  return new THREE.ShapeGeometry(s);
}

function createSlipstreamGeometry(): THREE.ShapeGeometry {
  const s = new THREE.Shape();
  s.moveTo(0.55, 0.0);
  s.quadraticCurveTo(0.0, 0.032, -0.95, 0.0);
  s.quadraticCurveTo(0.0, -0.032, 0.55, 0.0);
  s.closePath();
  return new THREE.ShapeGeometry(s);
}

export function createProjectileAndParticlePool(
  parent: THREE.Group,
): ProjectileAndParticlePool {
  const arrowGeometry = createArrowSilhouetteGeometry();
  const arrowCoreGeometry = createArrowCoreGeometry();
  const trailGeometry = createTaperedBrushTrailGeometry();
  const shockOuterGeo = new THREE.RingGeometry(0.94, 1.0, 44);
  const shockInnerGeo = new THREE.RingGeometry(0.73, 0.76, 40);
  const tumbleGeometry = createFallingCrowSilhouetteGeometry();
  const slipstreamGeometry = createSlipstreamGeometry();

  // Pre-allocated 4 UV-sliced quadrant geometries + 12 boulder slots for zero-GC cracked-rock collapse
  const rockQuadGeos: THREE.PlaneGeometry[] = [];
  const uvRanges: readonly [number, number, number, number][] = [
    [0.0, 0.5, 0.5, 1.0],
    [0.5, 1.0, 0.5, 1.0],
    [0.0, 0.5, 0.0, 0.5],
    [0.5, 1.0, 0.0, 0.5],
  ];
  for (let q = 0; q < 4; q++) {
    const [u0, u1, v0, v1] = uvRanges[q]!;
    const g = new THREE.PlaneGeometry(1, 1);
    const uvAttr = g.attributes.uv as THREE.BufferAttribute;
    uvAttr.setXY(0, u0, v1);
    uvAttr.setXY(1, u1, v1);
    uvAttr.setXY(2, u0, v0);
    uvAttr.setXY(3, u1, v0);
    uvAttr.needsUpdate = true;
    rockQuadGeos.push(g);
  }
  interface RockDebrisSlot {
    active: boolean;
    quadrant: number;
    x: number;
    y: number;
    vx: number;
    vy: number;
    rotZ: number;
    rotSpeed: number;
    baseScale: number;
    curScale: number;
    opacity: number;
    bounced: boolean;
    fadeAge: number;
    age: number;
    mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  }
  const rockDebrisSlots: RockDebrisSlot[] = [];
  for (let i = 0; i < ROCK_DEBRIS_POOL_SIZE; i++) {
    const q = i % 4;
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      alphaTest: 0.04,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(rockQuadGeos[q]!, mat);
    mesh.name = `VFX:RockDebris:${i}`;
    mesh.visible = false;
    mesh.renderOrder = RENDER_ORDER.PROJECTILES_AND_VFX + 1;
    parent.add(mesh);
    rockDebrisSlots.push({
      active: false,
      quadrant: q,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      rotZ: 0,
      rotSpeed: 0,
      baseScale: 0.6,
      curScale: 0.6,
      opacity: 0,
      bounced: false,
      fadeAge: 0,
      age: 0,
      mesh,
    });
  }
  let rockDebrisTexRef: THREE.Texture | null = null;
  let rockDebrisCursor = 0;
  let rockSpawnSeq = 1;

  // Single-draw-call instanced pool for all 6 organic particle types
  const organicGeo = new THREE.PlaneGeometry(1, 1);
  const colorAlphaData = new Float32Array(MAX_ORGANIC_PARTICLES * 4);
  const kindSeedData = new Float32Array(MAX_ORGANIC_PARTICLES * 4);

  const colorAlphaAttr = new THREE.InstancedBufferAttribute(colorAlphaData, 4);
  colorAlphaAttr.setUsage(THREE.DynamicDrawUsage);
  const kindSeedAttr = new THREE.InstancedBufferAttribute(kindSeedData, 4);
  kindSeedAttr.setUsage(THREE.DynamicDrawUsage);

  organicGeo.setAttribute('aColorAlpha', colorAlphaAttr);
  organicGeo.setAttribute('aKindAndSeed', kindSeedAttr);

  const organicMat = new THREE.ShaderMaterial({
    vertexShader: ORGANIC_PARTICLE_VERTEX_SHADER,
    fragmentShader: ORGANIC_PARTICLE_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  });

  const organicMesh = new THREE.InstancedMesh(
    organicGeo,
    organicMat,
    MAX_ORGANIC_PARTICLES,
  );
  organicMesh.name = 'VFX:OrganicInstancedPool';
  organicMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  organicMesh.frustumCulled = false;
  organicMesh.renderOrder = RENDER_ORDER.PROJECTILES_AND_VFX;
  organicMesh.count = 0;
  parent.add(organicMesh);

  const organicSlots: OrganicParticleSlot[] = [];
  for (let i = 0; i < MAX_ORGANIC_PARTICLES; i++) {
    organicSlots.push({
      active: false,
      kind: OrganicParticleKind.FEATHER,
      x: 0,
      y: 0,
      z: 0.09,
      vx: 0,
      vy: 0,
      rotation: 0,
      rotSpeed: 0,
      scale: 0.3,
      startScale: 0.3,
      endScale: 0.3,
      stretchX: 1,
      r: 0.055,
      g: 0.055,
      b: 0.063,
      baseAlpha: 1,
      alpha: 0,
      ageSec: 0,
      maxLifeSec: 1,
      seed: i * 0.137,
      swayPhase: 0,
    });
  }

  const arrowSlots: ArrowSlot[] = [];
  for (let i = 0; i < ARROW_POOL_SIZE; i++) {
    const material = new THREE.MeshBasicMaterial({
      color: INK_BLACK_HEX,
      transparent: true,
      opacity: 0.98,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(arrowGeometry, material);
    mesh.visible = false;
    mesh.position.z = 0.08;
    mesh.renderOrder = RENDER_ORDER.PROJECTILES_AND_VFX + 1;

    const coreMat = new THREE.MeshBasicMaterial({
      color: PARRY_GOLD_HEX,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const core = new THREE.Mesh(arrowCoreGeometry, coreMat);
    core.position.set(0, 0, 0.004);
    core.renderOrder = RENDER_ORDER.PROJECTILES_AND_VFX + 2;
    mesh.add(core);

    const trailMat = new THREE.MeshBasicMaterial({
      color: INK_BLACK_HEX,
      transparent: true,
      opacity: 0.68,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const trail = new THREE.Mesh(trailGeometry, trailMat);
    trail.position.set(-0.62, 0, -0.005);
    trail.renderOrder = RENDER_ORDER.PROJECTILES_AND_VFX;
    mesh.add(trail);

    parent.add(mesh);
    arrowSlots.push({ mesh, core, trail });
  }

  const shockwaveSlots: ShockwaveSlot[] = [];
  for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i++) {
    const outerMat = new THREE.MeshBasicMaterial({
      color: DISRUPTOR_HEX,
      transparent: true,
      opacity: 1,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(shockOuterGeo, outerMat);
    mesh.visible = false;
    mesh.position.z = 0.1;
    mesh.renderOrder = RENDER_ORDER.PROJECTILES_AND_VFX + 2;

    const innerMat = new THREE.MeshBasicMaterial({
      color: PAPER_WHITE_HEX,
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const innerRing = new THREE.Mesh(shockInnerGeo, innerMat);
    innerRing.position.z = -0.002;
    innerRing.renderOrder = RENDER_ORDER.PROJECTILES_AND_VFX + 2;
    mesh.add(innerRing);

    parent.add(mesh);
    shockwaveSlots.push({
      mesh,
      innerRing,
      active: false,
      ageSec: 0,
      maxLifeSec: 0.36,
      maxRadiusM: 2.0,
    });
  }

  const tumbleSlots: TumbleCrowSlot[] = [];
  for (let i = 0; i < TUMBLE_CROW_POOL_SIZE; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: INK_BLACK_HEX,
      transparent: true,
      opacity: 0.96,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(tumbleGeometry, mat);
    mesh.visible = false;
    mesh.position.z = 0.06;
    mesh.renderOrder = RENDER_ORDER.PROJECTILES_AND_VFX;
    parent.add(mesh);
    tumbleSlots.push({
      mesh,
      active: false,
      vx: 0,
      vy: 0,
      rotSpeed: 0,
      ageSec: 0,
      maxLifeSec: 0.64,
      trailTimerSec: 0,
      baseScale: 1,
      facingSign: 1,
    });
  }

  const slipstreamSlots: SlipstreamSlot[] = [];
  for (let i = 0; i < SLIPSTREAM_POOL_SIZE; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: INK_BLACK_HEX,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(slipstreamGeometry, mat);
    mesh.visible = false;
    mesh.position.z = 0.05;
    mesh.renderOrder = RENDER_ORDER.PROJECTILES_AND_VFX;
    parent.add(mesh);
    slipstreamSlots.push({
      mesh,
      active: false,
      ageSec: 0,
      maxLifeSec: 0.22,
    });
  }

  const totalAllocatedMeshes =
    arrowSlots.length +
    shockwaveSlots.length +
    tumbleSlots.length +
    slipstreamSlots.length +
    rockDebrisSlots.length +
    1; // Single InstancedMesh replaces 152 separate particle meshes

  let activeArrows = 0;
  let organicCursor = 0;
  let shockwaveCursor = 0;
  let tumbleCursor = 0;
  let slipstreamCursor = 0;
  let rngState = 0x51a7c3d1;
  let disposed = false;

  const nextRand = (): number => {
    rngState = (rngState * 1664525 + 1013904223) >>> 0;
    return rngState / 0xffffffff;
  };

  const acquireOrganicSlot = (): OrganicParticleSlot => {
    const slot = organicSlots[organicCursor]!;
    organicCursor = (organicCursor + 1) % MAX_ORGANIC_PARTICLES;
    return slot;
  };

  const setSlotColor = (slot: OrganicParticleSlot, hex: number): void => {
    slot.r = ((hex >> 16) & 0xff) / 255;
    slot.g = ((hex >> 8) & 0xff) / 255;
    slot.b = (hex & 0xff) / 255;
  };

  const syncOrganicInstanceBuffers = (): void => {
    const matArr = organicMesh.instanceMatrix.array as Float32Array;
    let activeCount = 0;

    for (let i = 0; i < MAX_ORGANIC_PARTICLES; i++) {
      const slot = organicSlots[i]!;
      if (!slot.active || slot.alpha < 0.005) continue;

      const c = Math.cos(slot.rotation);
      const s = Math.sin(slot.rotation);
      const sc = slot.scale;
      const mOff = activeCount * 16;

      // Direct 2D affine matrix write (ZERO Matrix4/Quaternion/Vector3 GC)
      matArr[mOff] = c * sc;
      matArr[mOff + 1] = s * sc;
      matArr[mOff + 2] = 0;
      matArr[mOff + 3] = 0;
      matArr[mOff + 4] = -s * sc;
      matArr[mOff + 5] = c * sc;
      matArr[mOff + 6] = 0;
      matArr[mOff + 7] = 0;
      matArr[mOff + 8] = 0;
      matArr[mOff + 9] = 0;
      matArr[mOff + 10] = 1;
      matArr[mOff + 11] = 0;
      matArr[mOff + 12] = slot.x;
      matArr[mOff + 13] = slot.y;
      matArr[mOff + 14] = slot.z;
      matArr[mOff + 15] = 1;

      const aOff = activeCount * 4;
      colorAlphaData[aOff] = slot.r;
      colorAlphaData[aOff + 1] = slot.g;
      colorAlphaData[aOff + 2] = slot.b;
      colorAlphaData[aOff + 3] = slot.alpha;

      kindSeedData[aOff] = slot.kind;
      kindSeedData[aOff + 1] = slot.seed;
      kindSeedData[aOff + 2] = clamp01(slot.ageSec / Math.max(0.0001, slot.maxLifeSec));
      kindSeedData[aOff + 3] = slot.stretchX;

      activeCount += 1;
    }

    organicMesh.count = activeCount;
    organicMesh.instanceMatrix.needsUpdate = true;
    colorAlphaAttr.needsUpdate = true;
    kindSeedAttr.needsUpdate = true;
  };

  const spawnOrganicFeather = (
    x: number,
    y: number,
    colorHex: number,
    speedScale = 1,
  ): void => {
    const slot = acquireOrganicSlot();
    const ang = nextRand() * Math.PI * 2;
    const spd = (1.1 + nextRand() * 2.1) * speedScale;
    const size = 0.28 + nextRand() * 0.22;
    slot.active = true;
    slot.kind = OrganicParticleKind.FEATHER;
    slot.x = x;
    slot.y = y;
    slot.z = 0.09;
    slot.vx = Math.cos(ang) * spd;
    slot.vy = Math.sin(ang) * spd + 1.0;
    slot.rotation = ang;
    slot.rotSpeed = (nextRand() < 0.5 ? -1 : 1) * (2.4 + nextRand() * 3.0);
    slot.scale = size;
    slot.startScale = size;
    slot.endScale = size;
    slot.stretchX = 1.45;
    setSlotColor(slot, colorHex);
    slot.baseAlpha = 0.96;
    slot.alpha = 0.96;
    slot.ageSec = 0;
    slot.maxLifeSec = 0.78 + nextRand() * 0.42;
    slot.seed = nextRand() * 10;
    slot.swayPhase = nextRand() * Math.PI * 2;
  };

  const spawnOrganicInkDrop = (
    x: number,
    y: number,
    colorHex: number,
    speedScale = 1,
  ): void => {
    const slot = acquireOrganicSlot();
    const ang = nextRand() * Math.PI * 2;
    const spd = (1.8 + nextRand() * 3.2) * speedScale;
    const size = 0.16 + nextRand() * 0.18;
    slot.active = true;
    slot.kind = OrganicParticleKind.INK_DROP;
    slot.x = x;
    slot.y = y;
    slot.z = 0.085;
    slot.vx = Math.cos(ang) * spd;
    slot.vy = Math.sin(ang) * spd + 0.85;
    slot.rotation = ang;
    slot.rotSpeed = 0;
    slot.scale = size;
    slot.startScale = size;
    slot.endScale = size * 0.75;
    slot.stretchX = 1.5;
    setSlotColor(slot, colorHex);
    slot.baseAlpha = 0.9;
    slot.alpha = 0.9;
    slot.ageSec = 0;
    slot.maxLifeSec = 0.36 + nextRand() * 0.24;
    slot.seed = nextRand() * 10;
    slot.swayPhase = 0;
  };

  const spawnOrganicBoneShard = (x: number, y: number): void => {
    const slot = acquireOrganicSlot();
    const ang = nextRand() * Math.PI * 2;
    const spd = 2.6 + nextRand() * 3.4;
    const size = 0.26 + nextRand() * 0.18;
    slot.active = true;
    slot.kind = OrganicParticleKind.BONE_SHARD;
    slot.x = x;
    slot.y = y;
    slot.z = 0.1;
    slot.vx = Math.cos(ang) * spd;
    slot.vy = Math.sin(ang) * spd + 2.4;
    slot.rotation = nextRand() * Math.PI * 2;
    slot.rotSpeed = (nextRand() < 0.5 ? -1 : 1) * (6.5 + nextRand() * 7.5);
    slot.scale = size;
    slot.startScale = size;
    slot.endScale = size;
    slot.stretchX = 1.25;
    setSlotColor(slot, PAPER_WHITE_HEX);
    slot.baseAlpha = 1.0;
    slot.alpha = 1.0;
    slot.ageSec = 0;
    slot.maxLifeSec = 0.8 + nextRand() * 0.35;
    slot.seed = nextRand() * 10;
    slot.swayPhase = 0;
  };

  const spawnOrganicSpark = (x: number, y: number, colorHex: number): void => {
    const slot = acquireOrganicSlot();
    const ang = nextRand() * Math.PI * 2;
    const spd = 4.6 + nextRand() * 4.2;
    const size = 0.34 + nextRand() * 0.2;
    slot.active = true;
    slot.kind = OrganicParticleKind.SPARK_GLINT;
    slot.x = x;
    slot.y = y;
    slot.z = 0.11;
    slot.vx = Math.cos(ang) * spd;
    slot.vy = Math.sin(ang) * spd;
    slot.rotation = ang;
    slot.rotSpeed = 0;
    slot.scale = size;
    slot.startScale = size;
    slot.endScale = size * 0.45;
    slot.stretchX = 1.9;
    setSlotColor(slot, colorHex);
    slot.baseAlpha = 1.0;
    slot.alpha = 1.0;
    slot.ageSec = 0;
    slot.maxLifeSec = 0.18 + nextRand() * 0.14;
    slot.seed = nextRand() * 10;
    slot.swayPhase = 0;
  };

  const spawnOrganicSmoke = (
    x: number,
    y: number,
    colorHex: number,
    lifeSec: number,
    startScale: number,
    endScale: number,
    baseAlpha: number,
    spreadSpeed: number,
  ): void => {
    const slot = acquireOrganicSlot();
    const ang = nextRand() * Math.PI * 2;
    const spd = (0.35 + nextRand() * 0.85) * spreadSpeed;
    slot.active = true;
    slot.kind = OrganicParticleKind.SMOKE_PUFF;
    slot.x = x + Math.cos(ang) * (0.18 * spreadSpeed);
    slot.y = y + Math.sin(ang) * (0.14 * spreadSpeed);
    slot.z = 0.075;
    slot.vx = Math.cos(ang) * spd;
    slot.vy = Math.sin(ang) * spd * 0.5 + 0.18;
    slot.rotation = nextRand() * Math.PI * 2;
    slot.rotSpeed = (nextRand() < 0.5 ? -1 : 1) * (0.25 + nextRand() * 0.35);
    slot.scale = startScale;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.stretchX = 1.1;
    setSlotColor(slot, colorHex);
    slot.baseAlpha = Math.min(0.62, baseAlpha);
    slot.alpha = 0;
    slot.ageSec = 0;
    slot.maxLifeSec = lifeSec;
    slot.seed = nextRand() * 10;
    slot.swayPhase = 0;
  };

  const spawnAmbientAshMote = (): void => {
    const slot = acquireOrganicSlot();
    const size = 0.055 + nextRand() * 0.055;
    slot.active = true;
    slot.kind = OrganicParticleKind.ASH_MOTE;
    slot.x = -11.0 + nextRand() * 22.0;
    slot.y = -3.8 + nextRand() * 10.6;
    slot.z = 0.065;
    slot.vx = 0;
    slot.vy = 0;
    slot.rotation = nextRand() * Math.PI * 2;
    slot.rotSpeed = (nextRand() < 0.5 ? -1 : 1) * (0.7 + nextRand() * 1.1);
    slot.scale = size;
    slot.startScale = size;
    slot.endScale = size;
    slot.stretchX = 1.3;
    setSlotColor(slot, nextRand() < 0.35 ? PAPER_WHITE_HEX : ASH_LIGHT_HEX);
    slot.baseAlpha = 0.22 + nextRand() * 0.2;
    slot.alpha = 0;
    slot.ageSec = 0;
    slot.maxLifeSec = 4.5 + nextRand() * 3.5;
    slot.seed = nextRand() * 10;
    slot.swayPhase = nextRand() * Math.PI * 2;
  };

  const stepAmbientAsh = (): void => {
    let ashCount = 0;
    for (let i = 0; i < MAX_ORGANIC_PARTICLES; i++) {
      const slot = organicSlots[i]!;
      if (slot.active && slot.kind === OrganicParticleKind.ASH_MOTE) {
        ashCount += 1;
      }
    }
    const deficit = AMBIENT_ASH_TARGET_COUNT - ashCount;
    for (let i = 0; i < deficit; i++) {
      spawnAmbientAshMote();
    }
  };

  const syncArrows = (arrows: readonly PooledArrowRenderState[]): void => {
    if (disposed) return;

    const count = Math.min(arrows.length, ARROW_POOL_SIZE);
    activeArrows = count;

    for (let i = 0; i < ARROW_POOL_SIZE; i++) {
      const { mesh, core, trail } = arrowSlots[i]!;
      if (i < count) {
        const arrow = arrows[i]!;
        mesh.visible = true;
        mesh.position.set(arrow.x, arrow.y, 0.08);
        mesh.rotation.z = arrow.angleRad;

        const bowScaleX =
          arrow.bowId === 'bone' ? 1.24 : arrow.bowId === 'willow' ? 0.92 : 1.04;
        const bowScaleY =
          arrow.bowId === 'bone' ? 1.52 : arrow.bowId === 'willow' ? 0.94 : 1.12;

        // High-contrast ink-black outer silhouette & trail so arrows never wash out on pale sky
        mesh.material.color.setHex(INK_BLACK_HEX);
        trail.material.color.setHex(INK_BLACK_HEX);

        if (arrow.isDisruptor) {
          core.material.color.setHex(DISRUPTOR_HEX);
          core.material.opacity = 0.98;
          trail.material.opacity = 0.78;
          mesh.scale.set(1.22, 1.52, 1);
        } else if (arrow.isParryShot) {
          core.material.color.setHex(PARRY_GOLD_HEX);
          core.material.opacity = 0.98;
          trail.material.opacity = 0.78;
          mesh.scale.set(bowScaleX * 1.14, bowScaleY * 1.22, 1);
        } else if (arrow.material === 'twig') {
          core.material.color.setHex(ASH_LIGHT_HEX);
          core.material.opacity = 0.76;
          trail.material.opacity = 0.5;
          mesh.scale.set(bowScaleX * 0.95, bowScaleY * 0.9, 1);
        } else if (arrow.bowId === 'bone') {
          core.material.color.setHex(BLOOD_RED_HEX);
          core.material.opacity = 0.96;
          trail.material.opacity = 0.78;
          mesh.scale.set(bowScaleX, bowScaleY, 1);
        } else {
          core.material.color.setHex(PARRY_GOLD_HEX);
          core.material.opacity = 0.92;
          trail.material.opacity = 0.68;
          mesh.scale.set(bowScaleX, bowScaleY, 1);
        }
      } else {
        mesh.visible = false;
      }
    }
  };

  const spawnFeatherBurst = (
    x: number,
    y: number,
    count: number,
    colorHex: number = INK_BLACK_HEX,
  ): void => {
    if (disposed || count <= 0) return;
    const spawnCount = Math.min(Math.floor(count), FEATHER_PARTICLE_POOL_SIZE);
    for (let i = 0; i < spawnCount; i++) {
      spawnOrganicFeather(x, y, colorHex, 1);
    }
    syncOrganicInstanceBuffers();
  };

  const spawnHitBurst = (
    x: number,
    y: number,
    options: HitBurstOptions = {},
  ): void => {
    if (disposed) return;
    const isAccent = Boolean(options.isCrit || options.isKill || options.isParry);
    const totalCount = Math.max(2, Math.floor(options.count ?? (isAccent ? 12 : 7)));
    const inkDrops = Math.max(1, Math.floor(totalCount * 0.35));
    const feathers = Math.max(1, totalCount - inkDrops);

    for (let i = 0; i < feathers; i++) {
      // Normal hits stay dark raven ink; crimson appears ONLY on crit/kill/parry accents
      const useCrimson = isAccent && i < Math.ceil(feathers * 0.4);
      spawnOrganicFeather(x, y, useCrimson ? BLOOD_RED_HEX : INK_BLACK_HEX, isAccent ? 1.2 : 0.95);
    }
    for (let i = 0; i < inkDrops; i++) {
      const useCrimson = isAccent && i === 0;
      spawnOrganicInkDrop(x, y, useCrimson ? BLOOD_RED_HEX : INK_BLACK_HEX, isAccent ? 1.15 : 0.9);
    }
    if (isAccent) {
      spawnOrganicSpark(x, y, options.isParry ? PARRY_GOLD_HEX : PAPER_WHITE_HEX);
      spawnOrganicSpark(x, y, PARRY_GOLD_HEX);
    }
    syncOrganicInstanceBuffers();
  };

  const spawnArmorShatter = (x: number, y: number): void => {
    if (disposed) return;
    for (let i = 0; i < 7; i++) spawnOrganicBoneShard(x, y);
    for (let i = 0; i < 4; i++) spawnOrganicFeather(x, y, INK_BLACK_HEX, 1.1);
    for (let i = 0; i < 2; i++) spawnOrganicSpark(x, y, PARRY_GOLD_HEX);
    syncOrganicInstanceBuffers();
  };

  const spawnLanternSmokeCloud = (
    x: number,
    y: number,
    durationSec = 4.0,
  ): void => {
    if (disposed) return;
    const baseDur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 4.0;
    const puffCount = 16;
    for (let i = 0; i < puffCount; i++) {
      const life = baseDur * (0.9 + nextRand() * 0.16); // ~3.6-4.2s for 4.0s default
      const startScale = 0.85 + nextRand() * 0.35;
      const endScale = startScale * (2.15 + nextRand() * 0.4);
      const col = i % 3 === 0 ? 0x1e1e24 : INK_BLACK_HEX;
      spawnOrganicSmoke(x, y, col, life, startScale, endScale, 0.44 + nextRand() * 0.16, 1.45);
    }
    for (let i = 0; i < 5; i++) {
      spawnOrganicSpark(x, y, PARRY_GOLD_HEX);
    }
    syncOrganicInstanceBuffers();
  };

  const spawnResistantSpark = (x: number, y: number): void => {
    if (disposed) return;
    for (let i = 0; i < 4; i++) spawnOrganicSpark(x, y, PARRY_GOLD_HEX);
    for (let i = 0; i < 2; i++) spawnOrganicSpark(x, y, PAPER_WHITE_HEX);
    syncOrganicInstanceBuffers();
  };

  const spawnShockwave = (
    x: number,
    y: number,
    maxRadiusM: number,
    colorHex: number = DISRUPTOR_HEX,
  ): void => {
    if (disposed || !Number.isFinite(maxRadiusM) || maxRadiusM <= 0) return;

    const slot = shockwaveSlots[shockwaveCursor]!;
    shockwaveCursor = (shockwaveCursor + 1) % SHOCKWAVE_POOL_SIZE;

    slot.active = true;
    slot.ageSec = 0;
    slot.maxLifeSec = 0.34;
    slot.maxRadiusM = maxRadiusM;

    slot.mesh.visible = true;
    slot.mesh.position.set(x, y, 0.1);
    slot.mesh.scale.set(0.1, 0.1, 1);
    slot.mesh.material.color.setHex(colorHex);
    slot.mesh.material.opacity = 0.94;
    slot.innerRing.material.opacity = 0.7;
  };

  const spawnSparks = (
    x: number,
    y: number,
    count: number,
    colorHex: number = PARRY_GOLD_HEX,
  ): void => {
    if (disposed || count <= 0) return;
    const spawnCount = Math.min(Math.floor(count), SPARK_POOL_SIZE);
    for (let i = 0; i < spawnCount; i++) {
      spawnOrganicSpark(x, y, colorHex);
    }
    syncOrganicInstanceBuffers();
  };

  const spawnInkPuff = (
    x: number,
    y: number,
    count: number,
    colorHex: number = INK_BLACK_HEX,
  ): void => {
    if (disposed || count <= 0) return;
    const spawnCount = Math.min(Math.floor(count), INK_PUFF_POOL_SIZE);
    for (let i = 0; i < spawnCount; i++) {
      const startScale = 0.48 + nextRand() * 0.22;
      spawnOrganicSmoke(
        x,
        y,
        colorHex,
        0.5 + nextRand() * 0.22,
        startScale,
        startScale * 2.15,
        0.56,
        0.95,
      );
    }
    syncOrganicInstanceBuffers();
  };

  const spawnDeathTumble = (
    x: number,
    y: number,
    vx: number,
    vy: number,
    facingX: 1 | -1,
    scale: number = 1.0,
  ): void => {
    if (disposed) return;

    const slot = tumbleSlots[tumbleCursor]!;
    tumbleCursor = (tumbleCursor + 1) % TUMBLE_CROW_POOL_SIZE;

    slot.active = true;
    slot.vx = Number.isFinite(vx) ? vx : 2.2;
    slot.vy = Number.isFinite(vy) ? vy : 2.6;
    slot.rotSpeed = (slot.vx >= 0 ? -1 : 1) * 8.2;
    slot.ageSec = 0;
    slot.maxLifeSec = 0.64;
    slot.trailTimerSec = 0;
    slot.baseScale = Math.max(0.65, Math.min(1.5, scale));
    slot.facingSign = facingX === 1 ? -1 : 1;

    slot.mesh.visible = true;
    slot.mesh.position.set(x, y, 0.06);
    slot.mesh.scale.set(slot.facingSign * slot.baseScale, slot.baseScale, 1);
    slot.mesh.rotation.z = 0;
    slot.mesh.material.opacity = 0.96;
  };

  const spawnSlipstream = (x: number, y: number, angleRad: number): void => {
    if (disposed) return;
    const slot = slipstreamSlots[slipstreamCursor]!;
    slipstreamCursor = (slipstreamCursor + 1) % SLIPSTREAM_POOL_SIZE;

    slot.active = true;
    slot.ageSec = 0;
    slot.maxLifeSec = 0.22;

    slot.mesh.visible = true;
    slot.mesh.position.set(x, y, 0.05);
    slot.mesh.rotation.z = angleRad;
    slot.mesh.scale.set(1.0, 1.0, 1);
    slot.mesh.material.opacity = 0.34;
  };

  const setRockDebrisTexture = (tex: THREE.Texture | null): void => {
    if (disposed) return;
    rockDebrisTexRef = tex;
    if (tex) {
      tex.colorSpace = THREE.SRGBColorSpace;
    }
    for (let i = 0; i < rockDebrisSlots.length; i++) {
      const mat = rockDebrisSlots[i]!.mesh.material;
      mat.map = tex;
      mat.color.setHex(tex ? 0xffffff : 0x6b6b70);
      mat.alphaTest = tex ? 0.04 : 0;
      mat.needsUpdate = true;
    }
  };

  const spawnRockDebrisBurst = (x: number, y: number, count = 10): number => {
    if (disposed) return 0;
    const safeCount = Math.max(8, Math.min(ROCK_DEBRIS_POOL_SIZE, Math.round(count)));
    for (let i = 0; i < safeCount; i++) {
      const slot = rockDebrisSlots[rockDebrisCursor]!;
      rockDebrisCursor = (rockDebrisCursor + 1) % ROCK_DEBRIS_POOL_SIZE;
      rockSpawnSeq += 1;
      const frac = i / Math.max(1, safeCount - 1);
      const jitter = Math.sin(rockSpawnSeq * 12.9898) * 0.5;
      const spreadDir = x >= 0 ? -1 : 1;

      slot.active = true;
      slot.bounced = false;
      slot.fadeAge = 0;
      slot.age = 0;
      slot.x = x + (frac - 0.5) * 2.1 + jitter * 0.35;
      slot.y = y + (jitter * 0.65);
      slot.vx = spreadDir * (0.45 + Math.abs(Math.cos(i * 1.7 + rockSpawnSeq)) * 2.2) + (frac - 0.5) * 1.8;
      slot.vy = -0.3 + Math.abs(Math.sin(i * 2.3 + rockSpawnSeq)) * 2.8;
      slot.rotZ = jitter * 3.1;
      slot.rotSpeed = (i % 2 === 0 ? 1 : -1) * (2.6 + (i % 4) * 1.15);
      slot.baseScale = 0.42 + (i % 4) * 0.16;
      slot.curScale = slot.baseScale;
      slot.opacity = 1;

      slot.mesh.visible = true;
      slot.mesh.position.set(slot.x, slot.y, 0.08 + (i % 3) * 0.01);
      slot.mesh.rotation.z = slot.rotZ;
      slot.mesh.scale.set(slot.curScale, slot.curScale, 1);
      slot.mesh.material.opacity = 1;
      if (rockDebrisTexRef && slot.mesh.material.map !== rockDebrisTexRef) {
        slot.mesh.material.map = rockDebrisTexRef;
        slot.mesh.material.needsUpdate = true;
      }
    }
    return safeCount;
  };

  const getActiveRockDebrisCount = (): number => {
    let n = 0;
    for (let i = 0; i < rockDebrisSlots.length; i++) {
      if (rockDebrisSlots[i]!.active) n += 1;
    }
    return n;
  };

  const getRockDebrisStates = (): readonly RockDebrisSnapshot[] =>
    rockDebrisSlots.map((s) => ({
      active: s.active,
      x: s.x,
      y: s.y,
      vy: s.vy,
      rotationZ: s.rotZ,
      scale: s.curScale,
      opacity: s.opacity,
      bounced: s.bounced,
      quadrant: s.quadrant,
    }));

  const clearParticles = (): void => {
    for (let i = 0; i < rockDebrisSlots.length; i++) {
      const s = rockDebrisSlots[i]!;
      s.active = false;
      s.bounced = false;
      s.opacity = 0;
      s.mesh.visible = false;
      s.mesh.material.opacity = 0;
    }
    for (let i = 0; i < MAX_ORGANIC_PARTICLES; i++) {
      const slot = organicSlots[i]!;
      slot.active = false;
      slot.alpha = 0;
    }
    organicMesh.count = 0;
    organicMesh.instanceMatrix.needsUpdate = true;
    colorAlphaAttr.needsUpdate = true;
    kindSeedAttr.needsUpdate = true;

    for (const s of shockwaveSlots) {
      s.active = false;
      s.mesh.visible = false;
    }
    for (const s of tumbleSlots) {
      s.active = false;
      s.mesh.visible = false;
    }
    for (const s of slipstreamSlots) {
      s.active = false;
      s.mesh.visible = false;
    }
  };

  const update = (dt: number, windX = 0): void => {
    if (disposed || !Number.isFinite(dt) || dt <= 0) return;
    const safeDt = Math.min(dt, MAX_STEP_DT_SEC);

    stepAmbientAsh();

    for (let i = 0; i < MAX_ORGANIC_PARTICLES; i++) {
      const slot = organicSlots[i]!;
      if (slot.active) {
        stepOrganicParticle(slot, safeDt, windX);
      }
    }
    syncOrganicInstanceBuffers();

    for (let i = 0; i < shockwaveSlots.length; i++) {
      const slot = shockwaveSlots[i]!;
      if (!slot.active) continue;

      slot.ageSec += safeDt;
      if (slot.ageSec >= slot.maxLifeSec) {
        slot.active = false;
        slot.mesh.visible = false;
        continue;
      }

      const progress = slot.ageSec / slot.maxLifeSec;
      const eased = 1 - (1 - progress) * (1 - progress);
      const radius = Math.max(0.1, eased * slot.maxRadiusM);
      slot.mesh.scale.set(radius, radius, 1);
      slot.mesh.material.opacity = (1 - progress) * 0.94;
      slot.innerRing.material.opacity = (1 - progress) * 0.68;
    }

    for (let i = 0; i < tumbleSlots.length; i++) {
      const slot = tumbleSlots[i]!;
      if (!slot.active) continue;

      slot.ageSec += safeDt;
      if (slot.ageSec >= slot.maxLifeSec) {
        slot.active = false;
        slot.mesh.visible = false;
        continue;
      }

      slot.vy -= 13.5 * safeDt;
      slot.mesh.position.x += slot.vx * safeDt;
      slot.mesh.position.y += slot.vy * safeDt;
      slot.mesh.rotation.z += slot.rotSpeed * safeDt;

      slot.trailTimerSec += safeDt;
      if (slot.trailTimerSec >= 0.085) {
        slot.trailTimerSec = 0;
        spawnOrganicFeather(
          slot.mesh.position.x,
          slot.mesh.position.y,
          INK_BLACK_HEX,
          0.9,
        );
        spawnOrganicSmoke(
          slot.mesh.position.x,
          slot.mesh.position.y,
          INK_BLACK_HEX,
          0.55,
          0.45,
          1.15,
          0.52,
          0.6,
        );
      }

      const progress = slot.ageSec / slot.maxLifeSec;
      slot.mesh.material.opacity = Math.max(0, 1 - progress * progress);
    }

    for (let i = 0; i < rockDebrisSlots.length; i++) {
      const slot = rockDebrisSlots[i]!;
      if (!slot.active) continue;
      slot.age += safeDt;
      slot.vy += ROCK_DEBRIS_GRAVITY * safeDt;
      slot.x += slot.vx * safeDt;
      slot.y += slot.vy * safeDt;
      slot.rotZ += slot.rotSpeed * safeDt;

      if (slot.y <= ROCK_DEBRIS_GROUND_Y && slot.vy < 0) {
        slot.y = ROCK_DEBRIS_GROUND_Y;
        if (!slot.bounced) {
          slot.bounced = true;
          slot.vy = -slot.vy * 0.28;
          slot.vx *= 0.45;
          slot.rotSpeed *= 0.52;
        } else {
          slot.vy = 0;
          slot.vx *= 0.65;
          slot.rotSpeed *= 0.6;
        }
      }

      if (slot.bounced) {
        slot.fadeAge += safeDt;
        const t = Math.min(1, slot.fadeAge / 0.65);
        slot.curScale = slot.baseScale * (1 - t * 0.55);
        slot.opacity = Math.max(0, 1 - t);
        if (t >= 1) {
          slot.active = false;
          slot.mesh.visible = false;
          continue;
        }
      }

      slot.mesh.position.set(slot.x, slot.y, 0.08 + (i % 3) * 0.01);
      slot.mesh.rotation.z = slot.rotZ;
      slot.mesh.scale.set(slot.curScale, slot.curScale, 1);
      slot.mesh.material.opacity = slot.opacity;
    }

    for (let i = 0; i < slipstreamSlots.length; i++) {
      const slot = slipstreamSlots[i]!;
      if (!slot.active) continue;

      slot.ageSec += safeDt;
      if (slot.ageSec >= slot.maxLifeSec) {
        slot.active = false;
        slot.mesh.visible = false;
        continue;
      }

      const progress = slot.ageSec / slot.maxLifeSec;
      slot.mesh.scale.set(1 + progress * 0.35, 1 - progress * 0.65, 1);
      slot.mesh.material.opacity = (1 - progress) * 0.34;
    }
  };

  const getActiveOrganicCounts = (): OrganicParticleCounts => {
    let feathers = 0;
    let inkDrops = 0;
    let smokePuffs = 0;
    let boneShards = 0;
    let sparks = 0;
    let ashMotes = 0;
    for (let i = 0; i < MAX_ORGANIC_PARTICLES; i++) {
      const slot = organicSlots[i]!;
      if (!slot.active) continue;
      if (slot.kind === OrganicParticleKind.FEATHER) feathers += 1;
      else if (slot.kind === OrganicParticleKind.INK_DROP) inkDrops += 1;
      else if (slot.kind === OrganicParticleKind.SMOKE_PUFF) smokePuffs += 1;
      else if (slot.kind === OrganicParticleKind.BONE_SHARD) boneShards += 1;
      else if (slot.kind === OrganicParticleKind.SPARK_GLINT) sparks += 1;
      else if (slot.kind === OrganicParticleKind.ASH_MOTE) ashMotes += 1;
    }
    return {
      total: feathers + inkDrops + smokePuffs + boneShards + sparks + ashMotes,
      feathers,
      inkDrops,
      smokePuffs,
      boneShards,
      sparks,
      ashMotes,
    };
  };

  const getPoolStats = (): ProjectilePoolStats => {
    const organic = getActiveOrganicCounts();
    let activeShockwaves = 0;
    for (let i = 0; i < shockwaveSlots.length; i++) {
      if (shockwaveSlots[i]!.active) activeShockwaves += 1;
    }
    let activeTumbles = 0;
    for (let i = 0; i < tumbleSlots.length; i++) {
      if (tumbleSlots[i]!.active) activeTumbles += 1;
    }
    let activeSlipstreams = 0;
    for (let i = 0; i < slipstreamSlots.length; i++) {
      if (slipstreamSlots[i]!.active) activeSlipstreams += 1;
    }
    return {
      activeArrows,
      activeFeathers: organic.feathers + organic.boneShards,
      activeShockwaves,
      activeSparks: organic.sparks,
      activeInkPuffs: organic.inkDrops + organic.smokePuffs,
      activeTumbles,
      activeSlipstreams,
      totalAllocatedMeshes,
    };
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;

    parent.remove(organicMesh);
    organicGeo.dispose();
    organicMat.dispose();

    for (const slot of arrowSlots) {
      parent.remove(slot.mesh);
      slot.mesh.material.dispose();
      slot.core.material.dispose();
      slot.trail.material.dispose();
    }
    for (const slot of shockwaveSlots) {
      parent.remove(slot.mesh);
      slot.mesh.material.dispose();
      slot.innerRing.material.dispose();
    }
    for (const slot of tumbleSlots) {
      parent.remove(slot.mesh);
      slot.mesh.material.dispose();
    }
    for (const slot of slipstreamSlots) {
      parent.remove(slot.mesh);
      slot.mesh.material.dispose();
    }
    for (const slot of rockDebrisSlots) {
      parent.remove(slot.mesh);
      slot.mesh.material.dispose();
    }
    for (const g of rockQuadGeos) {
      g.dispose();
    }

    arrowGeometry.dispose();
    arrowCoreGeometry.dispose();
    trailGeometry.dispose();
    shockOuterGeo.dispose();
    shockInnerGeo.dispose();
    tumbleGeometry.dispose();
    slipstreamGeometry.dispose();
  };

  return {
    syncArrows,
    spawnFeatherBurst,
    spawnHitBurst,
    spawnArmorShatter,
    spawnLanternSmokeCloud,
    spawnResistantSpark,
    setRockDebrisTexture,
    spawnRockDebrisBurst,
    getActiveRockDebrisCount,
    getRockDebrisStates,
    spawnShockwave,
    spawnSparks,
    spawnInkPuff,
    spawnDeathTumble,
    spawnSlipstream,
    clearParticles,
    reset: clearParticles,
    update,
    getPoolStats,
    getOrganicParticleMesh: () => organicMesh,
    getActiveOrganicCounts,
    dispose,
  };
}
