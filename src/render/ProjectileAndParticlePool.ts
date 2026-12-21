import * as THREE from 'three';

export const ARROW_POOL_SIZE = 32;
export const FEATHER_PARTICLE_POOL_SIZE = 96;
export const SHOCKWAVE_POOL_SIZE = 8;
export const SPARK_POOL_SIZE = 24;

const STEEL_ARROW_HEX = 0xf2efe9;
const TWIG_ARROW_HEX = 0xb4b0a8;
const DISRUPTOR_HEX = 0x29b6c9;
const PARRY_GOLD_HEX = 0xc9a45c;
const DEFAULT_FEATHER_HEX = 0x16161b;

export interface PooledArrowRenderState {
  readonly x: number;
  readonly y: number;
  readonly angleRad: number;
  readonly material: 'steel' | 'twig';
  readonly isDisruptor: boolean;
  readonly isParryShot: boolean;
}

export interface ProjectilePoolStats {
  activeArrows: number;
  activeFeathers: number;
  activeShockwaves: number;
  activeSparks: number;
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

function createArrowSilhouetteGeometry(): THREE.ShapeGeometry {
  // Recognizable broadhead arrowhead + slender shaft + notched fletching tail
  const s = new THREE.Shape();
  s.moveTo(-0.72, -0.024);
  s.lineTo(0.46, -0.022);
  s.lineTo(0.42, -0.095); // broadhead lower barb
  s.lineTo(0.76, 0.0);    // sharp point
  s.lineTo(0.42, 0.095);  // broadhead upper barb
  s.lineTo(0.46, 0.022);
  s.lineTo(-0.72, 0.024);
  s.lineTo(-0.84, 0.09);  // upper fletching
  s.lineTo(-0.75, 0.0);   // nock notch
  s.lineTo(-0.84, -0.09); // lower fletching
  s.closePath();
  return new THREE.ShapeGeometry(s);
}

function createTaperedBrushTrailGeometry(): THREE.ShapeGeometry {
  // Sleek calligraphic tapered brush stroke fading back from arrow tail
  const s = new THREE.Shape();
  s.moveTo(0.0, 0.042);
  s.quadraticCurveTo(-0.95, 0.022, -2.05, 0.0);
  s.quadraticCurveTo(-0.95, -0.022, 0.0, -0.042);
  s.closePath();
  return new THREE.ShapeGeometry(s);
}

function createPointedFeatherGeometry(): THREE.ShapeGeometry {
  // Graceful pointed curved feather quill silhouette (NOT a square particle!)
  const s = new THREE.Shape();
  s.moveTo(-0.22, 0.0);
  s.quadraticCurveTo(-0.04, 0.095, 0.24, 0.012);
  s.quadraticCurveTo(0.04, -0.068, -0.22, 0.0);
  s.closePath();
  return new THREE.ShapeGeometry(s);
}

export function createProjectileAndParticlePool(
  parent: THREE.Group,
): ProjectileAndParticlePool {
  const arrowGeometry = createArrowSilhouetteGeometry();
  const trailGeometry = createTaperedBrushTrailGeometry();
  const featherGeometry = createPointedFeatherGeometry();
  // Razor-thin calligraphic outer & inner rings (replaces thick flat donut)
  const shockOuterGeo = new THREE.RingGeometry(0.93, 1.0, 40);
  const shockInnerGeo = new THREE.RingGeometry(0.72, 0.76, 36);
  const sparkGeometry = new THREE.PlaneGeometry(0.44, 0.028);

  const arrowSlots: ArrowSlot[] = [];
  for (let i = 0; i < ARROW_POOL_SIZE; i++) {
    const material = new THREE.MeshBasicMaterial({
      color: STEEL_ARROW_HEX,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(arrowGeometry, material);
    mesh.visible = false;
    mesh.position.z = 0.08;

    const trailMat = new THREE.MeshBasicMaterial({
      color: STEEL_ARROW_HEX,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const trail = new THREE.Mesh(trailGeometry, trailMat);
    trail.position.set(-0.62, 0, -0.005);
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

    const innerMat = new THREE.MeshBasicMaterial({
      color: STEEL_ARROW_HEX,
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const innerRing = new THREE.Mesh(shockInnerGeo, innerMat);
    innerRing.position.z = -0.002;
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

  const totalAllocatedMeshes =
    arrowSlots.length +
    featherSlots.length +
    shockwaveSlots.length +
    sparkSlots.length;
  let activeArrows = 0;
  let featherCursor = 0;
  let shockwaveCursor = 0;
  let sparkCursor = 0;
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

        if (arrow.isDisruptor) {
          mesh.material.color.setHex(DISRUPTOR_HEX);
          trail.material.color.setHex(DISRUPTOR_HEX);
          trail.material.opacity = 0.65;
          mesh.scale.set(1.18, 1.45, 1);
        } else if (arrow.isParryShot) {
          mesh.material.color.setHex(PARRY_GOLD_HEX);
          trail.material.color.setHex(PARRY_GOLD_HEX);
          trail.material.opacity = 0.62;
          mesh.scale.set(1.12, 1.25, 1);
        } else if (arrow.material === 'twig') {
          mesh.material.color.setHex(TWIG_ARROW_HEX);
          trail.material.color.setHex(TWIG_ARROW_HEX);
          trail.material.opacity = 0.3;
          mesh.scale.set(0.92, 0.9, 1);
        } else {
          mesh.material.color.setHex(STEEL_ARROW_HEX);
          trail.material.color.setHex(PARRY_GOLD_HEX);
          trail.material.opacity = 0.44;
          mesh.scale.set(1.0, 1.0, 1);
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

  const update = (dt: number): void => {
    if (disposed || !Number.isFinite(dt) || dt <= 0) return;

    for (let i = 0; i < featherSlots.length; i++) {
      const slot = featherSlots[i]!;
      if (!slot.active) continue;

      slot.ageSec += dt;
      if (slot.ageSec >= slot.maxLifeSec) {
        slot.active = false;
        slot.mesh.visible = false;
        continue;
      }

      // Gentle feather flutter & air-drag drift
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
    return {
      activeArrows,
      activeFeathers,
      activeShockwaves,
      activeSparks,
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

    arrowGeometry.dispose();
    trailGeometry.dispose();
    featherGeometry.dispose();
    shockOuterGeo.dispose();
    shockInnerGeo.dispose();
    sparkGeometry.dispose();
  };

  return {
    syncArrows,
    spawnFeatherBurst,
    spawnShockwave,
    spawnSparks,
    update,
    getPoolStats,
    dispose,
  };
}
