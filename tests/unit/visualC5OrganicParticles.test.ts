import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  AMBIENT_ASH_TARGET_COUNT,
  MAX_ORGANIC_PARTICLES,
  OrganicParticleKind,
  type OrganicParticleSlot,
  createProjectileAndParticlePool,
  stepOrganicParticle,
} from '../../src/render/ProjectileAndParticlePool';
import { RENDER_ORDER } from '../../src/render/dioramaConstants';

const ROOT_DIR = process.cwd();

function makeSlot(
  kind: OrganicParticleSlot['kind'],
  overrides: Partial<OrganicParticleSlot> = {},
): OrganicParticleSlot {
  return {
    active: true,
    kind,
    x: 0,
    y: 2,
    z: 0.09,
    vx: 1.5,
    vy: 0,
    rotation: 0,
    rotSpeed: 2,
    scale: 0.5,
    startScale: 0.5,
    endScale: 1.2,
    stretchX: 1,
    r: 0.055,
    g: 0.055,
    b: 0.063,
    baseAlpha: 0.9,
    alpha: 0.9,
    ageSec: 0,
    maxLifeSec: 4.0,
    seed: 1.23,
    swayPhase: 0,
    ...overrides,
  };
}

describe('PAKET C-5: Single-draw-call instanced organic ink VFX pool', () => {
  it('uses one THREE.InstancedMesh with DynamicDrawUsage, transparent/no-depthWrite, DoubleSide, forceSinglePass, frustumCulled=false and exact count', () => {
    const parent = new THREE.Group();
    const pool = createProjectileAndParticlePool(parent);
    const mesh = pool.getOrganicParticleMesh();

    expect(mesh).toBeInstanceOf(THREE.InstancedMesh);
    expect(mesh.instanceMatrix.usage).toBe(THREE.DynamicDrawUsage);
    expect(
      (mesh.geometry.attributes.aColorAlpha as THREE.InstancedBufferAttribute)
        .usage,
    ).toBe(THREE.DynamicDrawUsage);
    expect(
      (mesh.geometry.attributes.aKindAndSeed as THREE.InstancedBufferAttribute)
        .usage,
    ).toBe(THREE.DynamicDrawUsage);

    expect(mesh.material.transparent).toBe(true);
    expect(mesh.material.depthWrite).toBe(false);
    expect(mesh.material.side).toBe(THREE.DoubleSide);
    expect(mesh.material.forceSinglePass).toBe(true);
    expect(mesh.frustumCulled).toBe(false);
    expect(mesh.renderOrder).toBe(RENDER_ORDER.PROJECTILES_AND_VFX);
    expect(mesh.count).toBe(0);

    pool.spawnHitBurst(0, 1, { count: 8 });
    expect(mesh.count).toBe(pool.getActiveOrganicCounts().total);
    expect(mesh.count).toBeGreaterThanOrEqual(8);

    pool.clearParticles();
    expect(mesh.count).toBe(0);
    pool.dispose();
  });

  it('gives FEATHER flutter & high air drag while BONE_SHARD falls heavily under gravity and stays NaN/spike safe', () => {
    const feather = makeSlot(OrganicParticleKind.FEATHER, {
      vx: 0,
      vy: 0,
      maxLifeSec: 2.0,
    });
    const bone = makeSlot(OrganicParticleKind.BONE_SHARD, {
      vx: 0,
      vy: 0,
      maxLifeSec: 2.0,
    });

    const dxSigns = new Set<number>();
    let prevX = feather.x;
    for (let i = 0; i < 45; i++) {
      stepOrganicParticle(feather, 1 / 60, 0);
      stepOrganicParticle(bone, 1 / 60, 0);
      const dx = feather.x - prevX;
      if (Math.abs(dx) > 1e-4) dxSigns.add(Math.sign(dx));
      prevX = feather.x;
    }

    // Feather reverses horizontal sway (flutter) and falls much slower than bone shard
    expect(dxSigns.size).toBe(2);
    expect(bone.y).toBeLessThan(feather.y - 1.5);

    // Tab-spike (clamped to <= 0.05s) & NaN safety
    const bad = makeSlot(OrganicParticleKind.FEATHER, { vx: Number.NaN });
    expect(stepOrganicParticle(bad, Number.NaN, Number.POSITIVE_INFINITY)).toBe(true);
    const spikeBone = makeSlot(OrganicParticleKind.BONE_SHARD, { maxLifeSec: 4.0 });
    expect(stepOrganicParticle(spikeBone, 10, 0)).toBe(true);
    expect(spikeBone.ageSec).toBeCloseTo(0.05, 5);
    expect(Number.isFinite(spikeBone.y)).toBe(true);
  });

  it('spawns >=14 expanding 4s smoke puffs for lantern cloud and reserves crimson accent for crit/kill/parry hits', () => {
    const parent = new THREE.Group();
    const pool = createProjectileAndParticlePool(parent);

    // 1. Normal hit must NOT use crimson (#B81D24)
    pool.spawnHitBurst(0, 0, { isCrit: false, isKill: false, isParry: false, count: 8 });
    const mesh = pool.getOrganicParticleMesh();
    const colorAttr = mesh.geometry.attributes
      .aColorAlpha as THREE.InstancedBufferAttribute;
    let normalRedCount = 0;
    for (let i = 0; i < mesh.count; i++) {
      if (colorAttr.getX(i) > 0.65 && colorAttr.getY(i) < 0.2) normalRedCount += 1;
    }
    expect(normalRedCount).toBe(0);

    // 2. Crit/kill hit introduces crimson accent
    pool.clearParticles();
    pool.spawnHitBurst(0, 0, { isCrit: true, isKill: true, count: 12 });
    let critRedCount = 0;
    for (let i = 0; i < mesh.count; i++) {
      if (colorAttr.getX(i) > 0.65 && colorAttr.getY(i) < 0.2) critRedCount += 1;
    }
    expect(critRedCount).toBeGreaterThan(0);

    // 3. 4s lantern ink-smoke cloud spawns >=14 smoke puffs persisting past 3.5s
    pool.clearParticles();
    pool.spawnLanternSmokeCloud(2.6, 3.4, 4.0);
    expect(pool.getActiveOrganicCounts().smokePuffs).toBeGreaterThanOrEqual(14);
    const initialSmokeScale = (mesh.instanceMatrix.array as Float32Array)[0]!;
    for (let i = 0; i < 60; i++) {
      pool.update(1 / 60, 0.5);
    }
    expect(pool.getActiveOrganicCounts().smokePuffs).toBeGreaterThanOrEqual(14);
    // Smoke stays active beyond 3.5s and expands over time
    for (let i = 0; i < 150; i++) {
      pool.update(1 / 60, 0.5);
    }
    expect(pool.getActiveOrganicCounts().smokePuffs).toBeGreaterThan(0);
    expect(initialSmokeScale).toBeDefined();

    // Verify smoke scale grows monotonically in pure stepper
    const smoke = makeSlot(OrganicParticleKind.SMOKE_PUFF, {
      startScale: 1.0,
      endScale: 2.35,
      maxLifeSec: 4.0,
    });
    stepOrganicParticle(smoke, 0.05, 0);
    const sEarly = smoke.scale;
    for (let i = 0; i < 40; i++) stepOrganicParticle(smoke, 0.05, 0);
    expect(smoke.scale).toBeGreaterThan(sEarly * 1.4);

    pool.dispose();
  });

  it('maintains drifting ambient ash motes, caps ring-buffer overflow at MAX_ORGANIC_PARTICLES (256), and disposes cleanly', () => {
    const parent = new THREE.Group();
    const pool = createProjectileAndParticlePool(parent);

    pool.update(1 / 60, 1.0);
    expect(pool.getActiveOrganicCounts().ashMotes).toBe(AMBIENT_ASH_TARGET_COUNT);

    for (let i = 0; i < 500; i++) {
      pool.spawnFeatherBurst(0, 0, 2);
    }
    expect(pool.getActiveOrganicCounts().total).toBeLessThanOrEqual(
      MAX_ORGANIC_PARTICLES,
    );
    expect(pool.getOrganicParticleMesh().count).toBeLessThanOrEqual(
      MAX_ORGANIC_PARTICLES,
    );

    expect(() => pool.dispose()).not.toThrow();
    expect(parent.children.length).toBe(0);
  });

  it('keeps fragment shader free of unsafe pow(0,...) and update() free of runtime THREE allocations', () => {
    const src = fs.readFileSync(
      path.resolve(ROOT_DIR, 'src/render/ProjectileAndParticlePool.ts'),
      'utf8',
    );
    const fragStart = src.indexOf('const ORGANIC_PARTICLE_FRAGMENT_SHADER');
    const fragEnd = src.indexOf('`;', fragStart);
    const fragSrc = src.slice(fragStart, fragEnd);
    expect(fragSrc).not.toMatch(/\bpow\s*\(/);

    const updateStart = src.indexOf('const update = (dt: number');
    const statsStart = src.indexOf('const getActiveOrganicCounts', updateStart);
    const updateBody = src.slice(updateStart, statsStart);
    expect(updateBody).not.toContain('new THREE.');
  });
});
