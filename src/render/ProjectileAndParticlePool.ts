import * as THREE from 'three';

export const ARROW_POOL_SIZE = 32;
export const FEATHER_PARTICLE_POOL_SIZE = 96;
export const SHOCKWAVE_POOL_SIZE = 8;

const STEEL_ARROW_HEX = 0xf2efe9;
const TWIG_ARROW_HEX = 0xb4b0a8;
const DISRUPTOR_HEX = 0x29b6c9;
const PARRY_GOLD_HEX = 0xc9a45c;
const DEFAULT_FEATHER_HEX = 0x1a1a1f;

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
  update(dt: number): void;
  getPoolStats(): ProjectilePoolStats;
  dispose(): void;
}

interface FeatherSlot {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  active: boolean;
  vx: number;
  vy: number;
  rotSpeed: number;
  ageSec: number;
  maxLifeSec: number;
}

interface ShockwaveSlot {
  mesh: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  active: boolean;
  ageSec: number;
  maxLifeSec: number;
  maxRadiusM: number;
}

export function createProjectileAndParticlePool(
  parent: THREE.Group,
): ProjectileAndParticlePool {
  // Bold legible arrow shaft + translucent trailing wind streak (zero runtime GC)
  const arrowGeometry = new THREE.PlaneGeometry(1.38, 0.1);
  const trailGeometry = new THREE.PlaneGeometry(1.55, 0.045);
  const featherGeometry = new THREE.PlaneGeometry(0.28, 0.1);
  const shockwaveGeometry = new THREE.RingGeometry(0.76, 1.0, 28);

  const arrowSlots: {
    mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
    trail: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  }[] = [];
  for (let i = 0; i < ARROW_POOL_SIZE; i++) {
    const material = new THREE.MeshBasicMaterial({
      color: STEEL_ARROW_HEX,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(arrowGeometry, material);
    mesh.visible = false;
    mesh.position.z = 0.08;

    const trailMat = new THREE.MeshBasicMaterial({
      color: STEEL_ARROW_HEX,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    const trail = new THREE.Mesh(trailGeometry, trailMat);
    trail.position.set(-1.35, 0, -0.005);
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
      ageSec: 0,
      maxLifeSec: 0.7,
    });
  }

  const shockwaveSlots: ShockwaveSlot[] = [];
  for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i++) {
    const material = new THREE.MeshBasicMaterial({
      color: DISRUPTOR_HEX,
      transparent: true,
      opacity: 1,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(shockwaveGeometry, material);
    mesh.visible = false;
    mesh.position.z = 0.1;
    parent.add(mesh);
    shockwaveSlots.push({
      mesh,
      active: false,
      ageSec: 0,
      maxLifeSec: 0.35,
      maxRadiusM: 2.0,
    });
  }

  const totalAllocatedMeshes =
    arrowSlots.length + featherSlots.length + shockwaveSlots.length;
  let activeArrows = 0;
  let featherCursor = 0;
  let shockwaveCursor = 0;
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
          mesh.scale.set(1.25, 1.7, 1);
        } else if (arrow.isParryShot) {
          mesh.material.color.setHex(PARRY_GOLD_HEX);
          trail.material.color.setHex(PARRY_GOLD_HEX);
          trail.material.opacity = 0.62;
          mesh.scale.set(1.15, 1.35, 1);
        } else if (arrow.material === 'twig') {
          mesh.material.color.setHex(TWIG_ARROW_HEX);
          trail.material.color.setHex(TWIG_ARROW_HEX);
          trail.material.opacity = 0.32;
          mesh.scale.set(0.92, 0.9, 1);
        } else {
          mesh.material.color.setHex(STEEL_ARROW_HEX);
          trail.material.color.setHex(PARRY_GOLD_HEX);
          trail.material.opacity = 0.45;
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

      // Deterministic radial fan scatter (no Math.random())
      const angle = (i / Math.max(1, spawnCount)) * Math.PI * 2 + (i % 3) * 0.27;
      const speed = 1.6 + (i % 5) * 0.55;

      slot.active = true;
      slot.vx = Math.cos(angle) * speed;
      slot.vy = Math.sin(angle) * speed + 1.25;
      slot.rotSpeed = (i % 2 === 0 ? 1 : -1) * (3.2 + (i % 4) * 1.1);
      slot.ageSec = 0;
      slot.maxLifeSec = 0.55 + (i % 4) * 0.12;

      slot.mesh.visible = true;
      slot.mesh.position.set(x, y, 0.09);
      slot.mesh.rotation.z = angle;
      slot.mesh.material.color.setHex(colorHex);
      slot.mesh.material.opacity = 1;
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
    slot.maxLifeSec = 0.36;
    slot.maxRadiusM = maxRadiusM;

    slot.mesh.visible = true;
    slot.mesh.position.set(x, y, 0.1);
    slot.mesh.scale.set(0.1, 0.1, 1);
    slot.mesh.material.color.setHex(colorHex);
    slot.mesh.material.opacity = 0.92;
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

      // Gravity + gentle air drag drift
      slot.vy -= 4.8 * dt;
      slot.vx *= Math.max(0, 1 - 1.4 * dt);
      slot.mesh.position.x += slot.vx * dt;
      slot.mesh.position.y += slot.vy * dt;
      slot.mesh.rotation.z += slot.rotSpeed * dt;
      slot.mesh.material.opacity = 1 - slot.ageSec / slot.maxLifeSec;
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
      slot.mesh.material.opacity = (1 - progress) * 0.92;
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
    return {
      activeArrows,
      activeFeathers,
      activeShockwaves,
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
    }

    arrowGeometry.dispose();
    trailGeometry.dispose();
    featherGeometry.dispose();
    shockwaveGeometry.dispose();
  };

  return {
    syncArrows,
    spawnFeatherBurst,
    spawnShockwave,
    update,
    getPoolStats,
    dispose,
  };
}
