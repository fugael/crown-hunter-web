import fs from 'node:fs';
import path from 'node:path';
import type * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  BLIND_BELL_PENDULUM_LENGTH,
  BLIND_BELL_PIVOT_OFFSET_Y,
  type BlindBellSnapshot,
} from '../../src/core/ai/bosses/BlindBellBoss';
import {
  BLIND_BELL_ANIM_CLIPS,
  type BlindBellAnimClipId,
  createBlindBellRig,
  evalAsymmetricFlapPhase,
  resolveBlindBellAnimClip,
  resolveBlindBellSpritePaths,
} from '../../src/render/BlindBellRig';
import { RENDER_ORDER } from '../../src/render/dioramaConstants';

const ROOT_DIR = process.cwd();

function makeSnapshot(
  overrides: Partial<BlindBellSnapshot> = {},
): BlindBellSnapshot {
  return {
    bossId: 'blind_bell',
    active: true,
    state: 'searching',
    phase: 1,
    hp: 420,
    maxHp: 420,
    hpRatio: 1,
    x: 4.5,
    y: 3.8,
    facingX: -1,
    bodyRadius: 1.45,
    bellX: 4.5,
    bellY: 2.44,
    bellRadius: 0.78,
    bellSwayRad: 0.24,
    isDeafened: false,
    deafenedRemainingSec: 0,
    deafenedDamageCapRatio: 0,
    isPhaseTransition: false,
    isParryStaggered: false,
    diveStep: 0,
    isDoubleDiveChain: false,
    damageMultiplier: 0.35,
    soundLockTarget: null,
    soundLockRemainingSec: 0,
    timeToImpactSec: 0,
    diveProgress: 0,
    remainingDivesInChain: 0,
    ...overrides,
  };
}

describe('PAKET C-2b-3: 11-bone animated SkinnedMesh Blind Bell rig', () => {
  it('mounts 3 PuppetSkinnedParts (4+3+4 = 11 bones) in strict RENDER_ORDER and mirrors solely via facingGroup', () => {
    const paths = resolveBlindBellSpritePaths('/crown-hunter-web/');
    expect(paths.torsoPath).toBe(
      '/crown-hunter-web/assets/sprites/boss-blind-bell-torso.png',
    );
    expect(paths.wingFrontPath).toBe(
      '/crown-hunter-web/assets/sprites/boss-blind-bell-wing-front.png',
    );
    expect(paths.wingBackPath).toBe(
      '/crown-hunter-web/assets/sprites/boss-blind-bell-wing-back.png',
    );
    expect(paths.bellPath).toBe(
      '/crown-hunter-web/assets/sprites/boss-blind-bell-bell.png',
    );

    const rig = createBlindBellRig();
    const { wingBack, torso, wingFront, facingGroup, bellPivot } = rig.parts;
    const bellMesh = bellPivot.getObjectByName('BlindBell:Bell') as THREE.Mesh;

    expect(wingBack.bones).toHaveLength(4);
    expect(torso.bones).toHaveLength(3);
    expect(wingFront.bones).toHaveLength(4);
    expect(wingBack.bones.length + torso.bones.length + wingFront.bones.length).toBe(
      11,
    );

    expect(wingBack.mesh.renderOrder).toBe(RENDER_ORDER.ACTORS - 1);
    expect(bellMesh.renderOrder).toBe(RENDER_ORDER.ACTORS);
    expect(torso.mesh.renderOrder).toBe(RENDER_ORDER.ACTORS + 1);
    expect(wingFront.mesh.renderOrder).toBe(RENDER_ORDER.ACTORS + 2);

    // Mirror check: only facingGroup flips X; root, SkinnedMeshes and all 11 bones remain +1 scale
    for (const facingX of [-1, 1] as const) {
      rig.syncState(makeSnapshot({ facingX }), 1 / 60);
      expect(rig.root.scale.x).toBe(1);
      expect(Math.sign(facingGroup.scale.x)).toBe(facingX < 0 ? 1 : -1);
      for (const part of [wingBack, torso, wingFront]) {
        expect(part.mesh.scale.x).toBe(1);
        expect(part.mesh.scale.y).toBe(1);
        for (const bone of part.bones) {
          expect(bone.scale.x).toBe(1);
          expect(bone.scale.y).toBe(1);
        }
      }
    }

    rig.dispose();
  });

  it('locks downstroke and falcon-dive wing Z signs and smoothly crossfades across all 6 distinct clips', () => {
    const rig = createBlindBellRig();
    const { wingFront, wingBack } = rig.parts;

    // 1. Patrol downstroke: wingFront moves -Z, wingBack moves +Z symmetrically
    rig.syncState(makeSnapshot(), 0.05);
    const wfStart = wingFront.bones[0]!.rotation.z;
    const wbStart = wingBack.bones[0]!.rotation.z;
    for (let i = 0; i < 14; i++) {
      rig.syncState(makeSnapshot(), 1 / 60);
    }
    const wfDown = wingFront.bones[0]!.rotation.z;
    const wbDown = wingBack.bones[0]!.rotation.z;
    expect(wfDown - wfStart).toBeLessThan(-0.2);
    expect(wbDown - wbStart).toBeGreaterThan(0.2);

    // 2. All 6 animation states resolve distinctly
    const stateMap: ReadonlyArray<[BlindBellAnimClipId, Partial<BlindBellSnapshot>]> = [
      ['patrol', { state: 'searching' }],
      ['dive_telegraph', { state: 'sound_lock' }],
      ['diving', { state: 'lightning_dive', isDoubleDiveChain: true }],
      ['phase_transition', { isPhaseTransition: true }],
      ['deafened', { isDeafened: true, state: 'deafened' }],
      ['parry_staggered', { isParryStaggered: true }],
    ];
    const resolvedSet = new Set<BlindBellAnimClipId>();
    for (const [expectedId, snapOverrides] of stateMap) {
      const snap = makeSnapshot(snapOverrides);
      expect(resolveBlindBellAnimClip(snap)).toBe(expectedId);
      resolvedSet.add(expectedId);
    }
    expect(resolvedSet.size).toBe(6);
    expect(Object.keys(BLIND_BELL_ANIM_CLIPS)).toHaveLength(6);

    // 3. Smooth 1-frame transition from patrol -> diving (no instant jump to full fold)
    const beforeDiveWf = wingFront.bones[0]!.rotation.z;
    const beforeDiveWb = wingBack.bones[0]!.rotation.z;
    rig.syncState(makeSnapshot({ state: 'lightning_dive' }), 1 / 60);
    expect(Math.abs(wingFront.bones[0]!.rotation.z - beforeDiveWf)).toBeLessThan(0.45);
    expect(Math.abs(wingBack.bones[0]!.rotation.z - beforeDiveWb)).toBeLessThan(0.45);

    // After settling into diving, BOTH wings sweep backward (-Z toward tail +X)
    for (let i = 0; i < 40; i++) {
      rig.syncState(makeSnapshot({ state: 'lightning_dive' }), 1 / 60);
    }
    expect(wingFront.bones[0]!.rotation.z).toBeLessThan(-0.3);
    expect(wingBack.bones[0]!.rotation.z).toBeLessThan(-0.45);

    rig.dispose();
  });

  it('produces asymmetric stroke whip, counter-phase body bob, spring stun-break recoil, and preserves bell pendulum', () => {
    // 42% brisk downstroke vs 58% softer upstroke
    const earlyDown = evalAsymmetricFlapPhase(0.21 * Math.PI * 2);
    const lateUp = evalAsymmetricFlapPhase(0.71 * Math.PI * 2);
    expect(Math.abs(earlyDown.strokeValue)).toBeLessThan(0.05);
    expect(Math.abs(lateUp.strokeValue)).toBeLessThan(0.05);
    expect(evalAsymmetricFlapPhase(0.42 * Math.PI * 2).strokeValue).toBeCloseTo(
      -1,
      2,
    );

    const rig = createBlindBellRig();
    const { wingFront, bellPivot } = rig.parts;
    const ySamples: number[] = [];
    let sawWhipLag = false;

    for (let i = 0; i < 60; i++) {
      rig.syncState(makeSnapshot({ bellSwayRad: 0.25, facingX: -1 }), 1 / 60);
      ySamples.push(rig.root.position.y);
      if (Math.abs(wingFront.bones[0]!.rotation.z - wingFront.bones[3]!.rotation.z) > 0.12) {
        sawWhipLag = true;
      }
    }

    expect(Math.max(...ySamples) - Math.min(...ySamples)).toBeGreaterThan(0.12);
    expect(sawWhipLag).toBe(true);
    expect(bellPivot.position.y).toBe(BLIND_BELL_PIVOT_OFFSET_Y);
    expect(BLIND_BELL_PENDULUM_LENGTH).toBe(0.78);
    expect(bellPivot.rotation.z).toBeCloseTo(-0.25, 5);

    // Stun-break kicks underdamped spring recoil immediately on next tick
    const wfBeforeStun = wingFront.bones[0]!.rotation.z;
    rig.triggerStunBreakFeedback();
    rig.syncState(makeSnapshot(), 1 / 60);
    expect(Math.abs(wingFront.bones[0]!.rotation.z - wfBeforeStun)).toBeGreaterThan(
      0.15,
    );

    rig.dispose();
  });

  it('keeps syncState zero-GC, stays visible on null fallback textures, and disposes all 3 skeletons', () => {
    const rig = createBlindBellRig();
    const { wingBack, torso, wingFront } = rig.parts;

    expect(wingBack.material.opacity).toBeGreaterThan(0.5);
    expect(torso.material.opacity).toBeGreaterThan(0.5);
    expect(wingFront.material.opacity).toBeGreaterThan(0.5);

    const src = fs.readFileSync(
      path.resolve(ROOT_DIR, 'src/render/BlindBellRig.ts'),
      'utf8',
    );
    const syncStart = src.indexOf('const syncState');
    const triggerStart = src.indexOf('const triggerHitFlash', syncStart);
    const syncBody = src.slice(syncStart, triggerStart);
    expect(syncBody).not.toContain('new Float32Array');
    expect(syncBody).not.toContain('new THREE.');

    const s1 = vi.spyOn(wingBack.skeleton, 'dispose');
    const s2 = vi.spyOn(torso.skeleton, 'dispose');
    const s3 = vi.spyOn(wingFront.skeleton, 'dispose');
    rig.dispose();
    expect(s1).toHaveBeenCalledTimes(1);
    expect(s2).toHaveBeenCalledTimes(1);
    expect(s3).toHaveBeenCalledTimes(1);
  });

  it('archives legacy boss-blind-bell-body.png into tools/art-sources and removes it from public/assets/sprites', () => {
    expect(
      fs.existsSync(
        path.resolve(ROOT_DIR, 'public/assets/sprites/boss-blind-bell-body.png'),
      ),
    ).toBe(false);
    expect(
      fs.existsSync(
        path.resolve(ROOT_DIR, 'tools/art-sources/boss-blind-bell-body.png'),
      ),
    ).toBe(true);
  });
});
