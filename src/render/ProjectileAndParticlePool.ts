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

const STEEL_ARROW_HEX = 0xf2efe9;
const TWIG_ARROW_HEX = 0xb4b0a8;
const DISRUPTOR_HEX = 0x29b6c9;
const PARRY_GOLD_HEX = 0xc9a45c;
const DEFAULT_FEATHER_HEX = 0x16161b;
const INK_PUFF_HEX = 0x101014;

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

export interface ProjectileAndParticlePool {
  syncArrows(arrows: readonly PooledArrowRenderState[]): void;
  spawnFeatherBurst(
    x: number,
    y: number,
    count: number,
    colorHex?: number,
  ): void;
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
  update(dt: number): void;
  getPoolStats(): ProjectilePoolStats;
  dispose(): void;
}

interface ArrowSlot {
  mesh: THREE.Mesh<THREE.ShapeGeometry, THREE.MeshBasicMaterial>;
  trail: THREE.Mesh<THREE.ShapeGeometry, THREE.MeshBasicMaterial>;
}

interface FeatherSlot {
  mesh: THREE.Mesh<THREE.ShapeGeometry, THREE.MeshBasicMaterial>;
  active: boolean;
  vx: number;
  vy: number;
  rotSpeed: number;
  swayPhase: number;
  ageSec: number;
  maxLifeSec: number;
}

interface ShockwaveSlot {
  mesh: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  innerRing: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  active: boolean;
  ageSec: number;
  maxLifeSec: number;
  maxRadiusM: number;
}

interface SparkSlot {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  active: boolean;
  vx: number;
  vy: number;
  ageSec: number;
  maxLifeSec: number;
}

interface InkPuffSlot {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  active: boolean;
  vx: number;
  vy: number;
  ageSec: number;
  maxLifeSec: number;
  startScale: number;
  endScale: number;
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

function createTaperedBrushTrailGeometry(): THREE.ShapeGeometry {
  const s = new THREE.Shape();
  s.moveTo(0.0, 0.042);
  s.quadraticCurveTo(-0.95, 0.022, -2.05, 0.0);
  s.quadraticCurveTo(-0.95, -0.022, 0.0, -0.042);
  s.closePath();
  return new THREE.ShapeGeometry(s);
}

function createPointedFeatherGeometry(): THREE.ShapeGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.22, 0.0);
  s.quadraticCurveTo(-0.04, 0.095, 0.24, 0.012);
  s.quadraticCurveTo(0.04, -0.068, -0.22, 0.0);
  s.closePath();
  return new THREE.ShapeGeometry(s);
}

function createFallingCrowSilhouetteGeometry(): THREE.ShapeGeometry {
  // Stylized tumbling crow ink silhouette (head/beak + arched wings + tail)
  const s = new THREE.Shape();
  s.moveTo(-0.62, 0.04);   // beak tip
  s.lineTo(-0.34, 0.16);   // head crown
  s.quadraticCurveTo(-0.08, 0.54, 0.36, 0.38);  // upper swept wing
  s.quadraticCurveTo(0.18, 0.14, 0.64, -0.06);  // tail fan
  s.lineTo(0.32, -0.18);   // lower tail
  s.quadraticCurveTo(-0.05, -0.34, -0.26, -0.12); // breast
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

function createInkWashTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, 64, 64);
  const grad = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.92)');
  grad.addColorStop(0.45, 'rgba(255, 255, 255, 0.55)');
  grad.addColorStop(0.78, 'rgba(255, 255, 255, 0.18)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);

  // Subtle irregular ink-splatter lobes around puff edge
  ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
  const lobes = [
    [20, 22, 9],
    [44, 24, 8],
    [24, 44, 10],
    [43, 41, 7],
  ] as const;
  for (const [lx, ly, lr] of lobes) {
    ctx.beginPath();
    ctx.arc(lx, ly, lr, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export function createProjectileAndParticlePool(
  parent: THREE.Group,
): ProjectileAndParticlePool {
  const arrowGeometry = createArrowSilhouetteGeometry();
  const trailGeometry = createTaperedBrushTrailGeometry();
  const featherGeometry = createPointedFeatherGeometry();
  const shockOuterGeo = new THREE.RingGeometry(0.93, 1.0, 40);
  const shockInnerGeo = new THREE.RingGeometry(0.72, 0.76, 36);
  const sparkGeometry = new THREE.PlaneGeometry(0.44, 0.028);
  const inkPuffGeometry = new THREE.PlaneGeometry(0.95, 0.95);
  const tumbleGeometry = createFallingCrowSilhouetteGeometry();
  const slipstreamGeometry = createSlipstreamGeometry();
  const inkWashTexture = createInkWashTexture();

  const arrowSlots: ArrowSlot[] = [];
  for (let i = 0; i < ARROW_POOL_SIZE; i++) {
    const material = new THREE.MeshBasicMaterial({
      color: STEEL_ARROW_HEX,
      transparent: true,
      opacity: 1,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(arrowGeometry, material);
    mesh.visible = false;
    mesh.position.z = 0.08;
    mesh.renderOrder = RENDER_ORDER.PROJECTILES_AND_VFX + 1;

    const trailMat = new THREE.MeshBasicMaterial({
      color: STEEL_ARROW_HEX,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const trail = new THREE.Mesh(trailGeometry, trailMat);
    trail.position.set(-0.62, 0, -0.005);
    trail.renderOrder = RENDER_ORDER.PROJECTILES_AND_VFX;
    mesh.add(trail);

    parent.add(mesh);
    arrowSlots.push({ mesh, trail });
  }

  const featherSlots: FeatherSlot[] = [];
  for (let i = 0; i < FEATHER_PARTICLE_POOL_SIZE; i++) {
    const material = new THREE.MeshBasicMaterial({
      color: DEFAULT_FEATHER_HEX,
      transparent: true,
      opacity: 1,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(featherGeometry, material);
    mesh.visible = false;
    mesh.position.z = 0.09;
    mesh.renderOrder = RENDER_ORDER.PROJECTILES_AND_VFX;
    parent.add(mesh);
    featherSlots.push({
      mesh,
      active: false,
      vx: 0,
      vy: 0,
      rotSpeed: 0,
      swayPhase: i * 0.7,
      ageSec: 0,
      maxLifeSec: 0.9,
    });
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
      color: STEEL_ARROW_HEX,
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

  const sparkSlots: SparkSlot[] = [];
  for (let i = 0; i < SPARK_POOL_SIZE; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: PARRY_GOLD_HEX,
      transparent: true,
      opacity: 1,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(sparkGeometry, mat);
    mesh.visible = false;
    mesh.position.z = 0.11;
    mesh.renderOrder = RENDER_ORDER.PROJECTILES_AND_VFX + 2;
    parent.add(mesh);
    sparkSlots.push({
      mesh,
      active: false,
      vx: 0,
      vy: 0,
      ageSec: 0,
      maxLifeSec: 0.24,
    });
  }

  const inkPuffSlots: InkPuffSlot[] = [];
  for (let i = 0; i < INK_PUFF_POOL_SIZE; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: INK_PUFF_HEX,
      ...(inkWashTexture ? { map: inkWashTexture } : {}),
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(inkPuffGeometry, mat);
    mesh.visible = false;
    mesh.position.z = 0.075;
    mesh.renderOrder = RENDER_ORDER.PROJECTILES_AND_VFX;
    parent.add(mesh);
    inkPuffSlots.push({
      mesh,
      active: false,
      vx: 0,
      vy: 0,
      ageSec: 0,
      maxLifeSec: 0.55,
      startScale: 0.5,
      endScale: 1.8,
    });
  }

  const tumbleSlots: TumbleCrowSlot[] = [];
  for (let i = 0; i < TUMBLE_CROW_POOL_SIZE; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0x111116,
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
      color: STEEL_ARROW_HEX,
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
    featherSlots.length +
    shockwaveSlots.length +
    sparkSlots.length +
    inkPuffSlots.length +
    tumbleSlots.length +
    slipstreamSlots.length;
  let activeArrows = 0;
  let featherCursor = 0;
  let shockwaveCursor = 0;
  let sparkCursor = 0;
  let inkPuffCursor = 0;
  let tumbleCursor = 0;
  let slipstreamCursor = 0;
  let disposed = false;

  const syncArrows = (arrows: readonly PooledArrowRenderState[]): void => {
    if (disposed) return;

    const count = Math.min(arrows.length, ARROW_POOL_SIZE);
    activeArrows = count;

    for (let i = 0; i < ARROW_POOL_SIZE; i++) {
      const { mesh, trail } = arrowSlots[i]!;
      if (i < count) {
        const arrow = arrows[i]!;
        mesh.visible = true;
        mesh.position.set(arrow.x, arrow.y, 0.08);
        mesh.rotation.z = arrow.angleRad;

        const bowScaleX =
          arrow.bowId === 'bone' ? 1.22 : arrow.bowId === 'willow' ? 0.88 : 1.0;
        const bowScaleY =
          arrow.bowId === 'bone' ? 1.42 : arrow.bowId === 'willow' ? 0.82 : 1.0;

        if (arrow.isDisruptor) {
          mesh.material.color.setHex(DISRUPTOR_HEX);
          trail.material.color.setHex(DISRUPTOR_HEX);
          trail.material.opacity = 0.65;
          mesh.scale.set(1.18, 1.45, 1);
        } else if (arrow.isParryShot) {
          mesh.material.color.setHex(PARRY_GOLD_HEX);
          trail.material.color.setHex(PARRY_GOLD_HEX);
          trail.material.opacity = 0.66;
          mesh.scale.set(bowScaleX * 1.12, bowScaleY * 1.22, 1);
        } else if (arrow.material === 'twig') {
          mesh.material.color.setHex(TWIG_ARROW_HEX);
          trail.material.color.setHex(TWIG_ARROW_HEX);
          trail.material.opacity = 0.28;
          mesh.scale.set(bowScaleX * 0.92, bowScaleY * 0.86, 1);
        } else {
          mesh.material.color.setHex(STEEL_ARROW_HEX);
          trail.material.color.setHex(
            arrow.bowId === 'bone' ? STEEL_ARROW_HEX : PARRY_GOLD_HEX,
          );
          trail.material.opacity = arrow.bowId === 'bone' ? 0.58 : 0.42;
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
    colorHex: number = DEFAULT_FEATHER_HEX,
  ): void => {
    if (disposed || count <= 0) return;
    const spawnCount = Math.min(Math.floor(count), FEATHER_PARTICLE_POOL_SIZE);

    for (let i = 0; i < spawnCount; i++) {
      const slot = featherSlots[featherCursor]!;
      featherCursor = (featherCursor + 1) % FEATHER_PARTICLE_POOL_SIZE;

      const angle = (i / Math.max(1, spawnCount)) * Math.PI * 2 + (i % 3) * 0.27;
      const speed = 1.4 + (i % 5) * 0.52;

      slot.active = true;
      slot.vx = Math.cos(angle) * speed;
      slot.vy = Math.sin(angle) * speed + 1.05;
      slot.rotSpeed = (i % 2 === 0 ? 1 : -1) * (2.6 + (i % 4) * 0.95);
      slot.swayPhase = i * 0.91;
      slot.ageSec = 0;
      slot.maxLifeSec = 0.72 + (i % 4) * 0.18;

      const scaleVar = 0.8 + (i % 4) * 0.18;
      slot.mesh.visible = true;
      slot.mesh.position.set(x, y, 0.09);
      slot.mesh.scale.set(scaleVar, scaleVar, 1);
      slot.mesh.rotation.z = angle;
      slot.mesh.material.color.setHex(colorHex);
      slot.mesh.material.opacity = 0.95;
    }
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
      const slot = sparkSlots[sparkCursor]!;
      sparkCursor = (sparkCursor + 1) % SPARK_POOL_SIZE;

      const angle = (i / Math.max(1, spawnCount)) * Math.PI * 2 + (i % 2) * 0.35;
      const speed = 5.5 + (i % 4) * 1.8;

      slot.active = true;
      slot.vx = Math.cos(angle) * speed;
      slot.vy = Math.sin(angle) * speed;
      slot.ageSec = 0;
      slot.maxLifeSec = 0.18 + (i % 3) * 0.04;

      slot.mesh.visible = true;
      slot.mesh.position.set(x, y, 0.11);
      slot.mesh.rotation.z = angle;
      slot.mesh.scale.set(1.0, 1.0, 1);
      slot.mesh.material.color.setHex(colorHex);
      slot.mesh.material.opacity = 1;
    }
  };

  const spawnInkPuff = (
    x: number,
    y: number,
    count: number,
    colorHex: number = INK_PUFF_HEX,
  ): void => {
    if (disposed || count <= 0) return;
    const spawnCount = Math.min(Math.floor(count), INK_PUFF_POOL_SIZE);

    for (let i = 0; i < spawnCount; i++) {
      const slot = inkPuffSlots[inkPuffCursor]!;
      inkPuffCursor = (inkPuffCursor + 1) % INK_PUFF_POOL_SIZE;

      const angle = (i / Math.max(1, spawnCount)) * Math.PI * 2 + (i % 3) * 0.4;
      const speed = 0.55 + (i % 3) * 0.42;

      slot.active = true;
      slot.vx = Math.cos(angle) * speed;
      slot.vy = Math.sin(angle) * speed + 0.25;
      slot.ageSec = 0;
      slot.maxLifeSec = 0.48 + (i % 3) * 0.1;
      slot.startScale = 0.45 + (i % 3) * 0.15;
      slot.endScale = 1.6 + (i % 3) * 0.35;

      slot.mesh.visible = true;
      slot.mesh.position.set(x, y, 0.075);
      slot.mesh.rotation.z = angle;
      slot.mesh.scale.set(slot.startScale, slot.startScale, 1);
      slot.mesh.material.color.setHex(colorHex);
      slot.mesh.material.opacity = 0.68;
    }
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

  const clearParticles = (): void => {
    for (const s of featherSlots) {
      s.active = false;
      s.mesh.visible = false;
    }
    for (const s of shockwaveSlots) {
      s.active = false;
      s.mesh.visible = false;
    }
    for (const s of sparkSlots) {
      s.active = false;
      s.mesh.visible = false;
    }
    for (const s of inkPuffSlots) {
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

  const update = (dt: number): void => {
    if (disposed || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, 0.1);

    for (let i = 0; i < featherSlots.length; i++) {
      const slot = featherSlots[i]!;
      if (!slot.active) continue;

      slot.ageSec += dt;
      if (slot.ageSec >= slot.maxLifeSec) {
        slot.active = false;
        slot.mesh.visible = false;
        continue;
      }

      slot.swayPhase += dt * 7.2;
      slot.vy = Math.max(-1.6, slot.vy - 3.2 * dt);
      slot.vx *= Math.max(0, 1 - 2.2 * dt);
      slot.mesh.position.x += (slot.vx + Math.sin(slot.swayPhase) * 0.65) * dt;
      slot.mesh.position.y += slot.vy * dt;
      slot.mesh.rotation.z += slot.rotSpeed * dt;
      slot.mesh.material.opacity = (1 - slot.ageSec / slot.maxLifeSec) * 0.95;
    }

    for (let i = 0; i < shockwaveSlots.length; i++) {
      const slot = shockwaveSlots[i]!;
      if (!slot.active) continue;

      slot.ageSec += dt;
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

    for (let i = 0; i < sparkSlots.length; i++) {
      const slot = sparkSlots[i]!;
      if (!slot.active) continue;

      slot.ageSec += dt;
      if (slot.ageSec >= slot.maxLifeSec) {
        slot.active = false;
        slot.mesh.visible = false;
        continue;
      }

      const progress = slot.ageSec / slot.maxLifeSec;
      slot.vx *= Math.max(0, 1 - 4.0 * dt);
      slot.vy -= 5.0 * dt;
      slot.mesh.position.x += slot.vx * dt;
      slot.mesh.position.y += slot.vy * dt;
      slot.mesh.rotation.z = Math.atan2(slot.vy, slot.vx);
      slot.mesh.scale.set(1 - progress * 0.6, 1, 1);
      slot.mesh.material.opacity = 1 - progress;
    }

    for (let i = 0; i < inkPuffSlots.length; i++) {
      const slot = inkPuffSlots[i]!;
      if (!slot.active) continue;

      slot.ageSec += dt;
      if (slot.ageSec >= slot.maxLifeSec) {
        slot.active = false;
        slot.mesh.visible = false;
        continue;
      }

      const progress = slot.ageSec / slot.maxLifeSec;
      const eased = 1 - (1 - progress) * (1 - progress);
      const s = slot.startScale + (slot.endScale - slot.startScale) * eased;
      slot.vx *= Math.max(0, 1 - 2.5 * dt);
      slot.mesh.position.x += slot.vx * dt;
      slot.mesh.position.y += slot.vy * dt;
      slot.mesh.scale.set(s, s, 1);
      slot.mesh.material.opacity = (1 - progress) * 0.68;
    }

    for (let i = 0; i < tumbleSlots.length; i++) {
      const slot = tumbleSlots[i]!;
      if (!slot.active) continue;

      slot.ageSec += dt;
      if (slot.ageSec >= slot.maxLifeSec) {
        slot.active = false;
        slot.mesh.visible = false;
        continue;
      }

      slot.vy -= 13.5 * dt;
      slot.mesh.position.x += slot.vx * dt;
      slot.mesh.position.y += slot.vy * dt;
      slot.mesh.rotation.z += slot.rotSpeed * dt;

      // Shed feathers & ink puffs along the downward tumble arc
      slot.trailTimerSec += dt;
      if (slot.trailTimerSec >= 0.085) {
        slot.trailTimerSec = 0;
        spawnFeatherBurst(slot.mesh.position.x, slot.mesh.position.y, 2, DEFAULT_FEATHER_HEX);
        spawnInkPuff(slot.mesh.position.x, slot.mesh.position.y, 1, INK_PUFF_HEX);
      }

      const progress = slot.ageSec / slot.maxLifeSec;
      slot.mesh.material.opacity = Math.max(0, 1 - progress * progress);
    }

    for (let i = 0; i < slipstreamSlots.length; i++) {
      const slot = slipstreamSlots[i]!;
      if (!slot.active) continue;

      slot.ageSec += dt;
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

  const getPoolStats = (): ProjectilePoolStats => {
    let activeFeathers = 0;
    for (let i = 0; i < featherSlots.length; i++) {
      if (featherSlots[i]!.active) activeFeathers += 1;
    }
    let activeShockwaves = 0;
    for (let i = 0; i < shockwaveSlots.length; i++) {
      if (shockwaveSlots[i]!.active) activeShockwaves += 1;
    }
    let activeSparks = 0;
    for (let i = 0; i < sparkSlots.length; i++) {
      if (sparkSlots[i]!.active) activeSparks += 1;
    }
    let activeInkPuffs = 0;
    for (let i = 0; i < inkPuffSlots.length; i++) {
      if (inkPuffSlots[i]!.active) activeInkPuffs += 1;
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
      activeFeathers,
      activeShockwaves,
      activeSparks,
      activeInkPuffs,
      activeTumbles,
      activeSlipstreams,
      totalAllocatedMeshes,
    };
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;

    for (const slot of arrowSlots) {
      parent.remove(slot.mesh);
      slot.mesh.material.dispose();
      slot.trail.material.dispose();
    }
    for (const slot of featherSlots) {
      parent.remove(slot.mesh);
      slot.mesh.material.dispose();
    }
    for (const slot of shockwaveSlots) {
      parent.remove(slot.mesh);
      slot.mesh.material.dispose();
      slot.innerRing.material.dispose();
    }
    for (const slot of sparkSlots) {
      parent.remove(slot.mesh);
      slot.mesh.material.dispose();
    }
    for (const slot of inkPuffSlots) {
      parent.remove(slot.mesh);
      slot.mesh.material.dispose();
    }
    for (const slot of tumbleSlots) {
      parent.remove(slot.mesh);
      slot.mesh.material.dispose();
    }
    for (const slot of slipstreamSlots) {
      parent.remove(slot.mesh);
      slot.mesh.material.dispose();
    }

    arrowGeometry.dispose();
    trailGeometry.dispose();
    featherGeometry.dispose();
    shockOuterGeo.dispose();
    shockInnerGeo.dispose();
    sparkGeometry.dispose();
    inkPuffGeometry.dispose();
    tumbleGeometry.dispose();
    slipstreamGeometry.dispose();
    inkWashTexture?.dispose();
  };

  return {
    syncArrows,
    spawnFeatherBurst,
    spawnShockwave,
    spawnSparks,
    spawnInkPuff,
    spawnDeathTumble,
    spawnSlipstream,
    clearParticles,
    update,
    getPoolStats,
    dispose,
  };
}
