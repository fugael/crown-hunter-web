import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  ARCHER_AIM_HINT_MAX_LENGTH,
  ARCHER_UNITY_HIERARCHY,
} from '../../src/render/ArcherRig';
import {
  CROW_ARCHETYPE_SCALES,
  CROW_EMBEDDED_ARROW_SLOTS,
} from '../../src/render/CrowRig';
import {
  ARROW_POOL_SIZE,
  FEATHER_PARTICLE_POOL_SIZE,
  INK_PUFF_POOL_SIZE,
  SHOCKWAVE_POOL_SIZE,
  SLIPSTREAM_POOL_SIZE,
  SPARK_POOL_SIZE,
  TUMBLE_CROW_POOL_SIZE,
  createProjectileAndParticlePool,
} from '../../src/render/ProjectileAndParticlePool';

describe('ProjectileAndParticlePool (Zero-GC Object Pooling)', () => {
  it('pre-allocates fixed pool counts and never increases totalAllocatedMeshes', () => {
    const parent = new THREE.Group();
    const pool = createProjectileAndParticlePool(parent);
    const expectedTotal =
      ARROW_POOL_SIZE +
      FEATHER_PARTICLE_POOL_SIZE +
      SHOCKWAVE_POOL_SIZE +
      SPARK_POOL_SIZE +
      INK_PUFF_POOL_SIZE +
      TUMBLE_CROW_POOL_SIZE +
      SLIPSTREAM_POOL_SIZE;

    expect(pool.getPoolStats()).toEqual({
      activeArrows: 0,
      activeFeathers: 0,
      activeShockwaves: 0,
      activeSparks: 0,
      activeInkPuffs: 0,
      activeTumbles: 0,
      activeSlipstreams: 0,
      totalAllocatedMeshes: expectedTotal,
    });
    expect(parent.children.length).toBe(expectedTotal);

    pool.syncArrows([
      {
        x: 1,
        y: 2,
        angleRad: 0.3,
        material: 'steel',
        isDisruptor: false,
        isParryShot: false,
        bowId: 'bone',
      },
      {
        x: 3,
        y: 4,
        angleRad: 0.1,
        material: 'twig',
        isDisruptor: true,
        isParryShot: false,
      },
    ]);
    pool.spawnFeatherBurst(4, 2, 16, 0xb81d24);
    pool.spawnShockwave(4, 2, 3.0, 0x29b6c9);
    pool.spawnSparks(4, 2, 10, 0xc9a45c);
    pool.spawnInkPuff(4, 2, 4, 0x101014);
    pool.spawnDeathTumble(4, 2, 2.5, 2.0, -1, 1.0);
    pool.spawnSlipstream(4, 2, -0.4);

    const midStats = pool.getPoolStats();
    expect(midStats.activeArrows).toBe(2);
    expect(midStats.activeFeathers).toBe(16);
    expect(midStats.activeShockwaves).toBe(1);
    expect(midStats.activeSparks).toBe(10);
    expect(midStats.activeInkPuffs).toBe(4);
    expect(midStats.activeTumbles).toBe(1);
    expect(midStats.activeSlipstreams).toBe(1);
    expect(midStats.totalAllocatedMeshes).toBe(expectedTotal);
    expect(parent.children.length).toBe(expectedTotal);

    // Advance past max tumble & particle lifetime so all return cleanly to inactive pool
    for (let i = 0; i < 160; i++) {
      pool.update(1 / 60);
    }

    const afterStats = pool.getPoolStats();
    expect(afterStats.activeFeathers).toBe(0);
    expect(afterStats.activeShockwaves).toBe(0);
    expect(afterStats.activeSparks).toBe(0);
    expect(afterStats.activeInkPuffs).toBe(0);
    expect(afterStats.activeTumbles).toBe(0);
    expect(afterStats.activeSlipstreams).toBe(0);
    expect(afterStats.totalAllocatedMeshes).toBe(expectedTotal);

    pool.syncArrows([]);
    expect(pool.getPoolStats().activeArrows).toBe(0);

    pool.dispose();
    expect(parent.children.length).toBe(0);
  });

  it('exports verified ArcherRig and CrowRig hierarchy/scale constants', () => {
    expect(ARCHER_AIM_HINT_MAX_LENGTH).toBe(1.2);
    expect(ARCHER_UNITY_HIERARCHY.archerBodyDefaultScale).toBe(0.7);
    expect(ARCHER_UNITY_HIERARCHY.archer3Torso.y).toBeCloseTo(1.766, 3);
    expect(ARCHER_UNITY_HIERARCHY.archer1Head.y).toBeCloseTo(0.776, 3);
    expect(ARCHER_UNITY_HIERARCHY.archer0Cloak.y).toBeCloseTo(0.438, 3);
    expect(ARCHER_UNITY_HIERARCHY.archer4AimArm.y).toBeCloseTo(0.5997143, 5);

    expect(CROW_EMBEDDED_ARROW_SLOTS).toBe(6);
    expect(CROW_ARCHETYPE_SCALES.carrion).toBe(1.0);
    expect(CROW_ARCHETYPE_SCALES.scout).toBe(0.82);
    expect(CROW_ARCHETYPE_SCALES.armored).toBe(1.22);
    expect(CROW_ARCHETYPE_SCALES.shrieker).toBe(0.95);
    expect(CROW_ARCHETYPE_SCALES.thief).toBe(0.88);
    expect(CROW_ARCHETYPE_SCALES.carrier).toBe(1.28);
  });
});
