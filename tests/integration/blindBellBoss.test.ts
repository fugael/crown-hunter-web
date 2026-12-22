import { describe, expect, it } from 'vitest';
import { createArenaSimulation } from '../../src/core/ArenaSimulation';
import {
  BLIND_BELL_DEAFENED_DAMAGE_MULT,
  BLIND_BELL_DEAFENED_DURATION_SEC,
  BLIND_BELL_DIVE_DURATION_SEC,
  BLIND_BELL_MAX_HP,
  BLIND_BELL_PENDULUM_LENGTH,
  BLIND_BELL_PHASE2_DIVE_SPEED,
  BLIND_BELL_PHASE2_MAX_MINIONS,
  BLIND_BELL_PHASE2_MINION_COUNT,
  BLIND_BELL_PIVOT_OFFSET_Y,
  createBlindBellBoss,
} from '../../src/core/ai/bosses/BlindBellBoss';
import {
  type EncounterProfile,
  parseBowsConfig,
  parseCrowsConfig,
} from '../../src/core/schemas/gameDataSchemas';
import bowsRaw from '../../src/data/bows.json';
import crowsRaw from '../../src/data/crows.json';

const bowsConfig = parseBowsConfig(bowsRaw);
const crowsConfig = parseCrowsConfig(crowsRaw);

function makeBlindBellEncounter(): EncounterProfile {
  return {
    nodeId: 4,
    act: 1,
    localeKey: 'node.4',
    mirrorHorizontal: false,
    maxActiveTokens: 2,
    windEnabled: false,
    fogVisibility: 0.85,
    interactiveHazards: [],
    waves: [
      {
        delaySec: 999, // Hold vanguard so tests isolate Blind Bell directly
        spawns: [{ crowId: 'carrion', count: 1, intervalSec: 0 }],
      },
    ],
    bossId: 'blind_bell',
    unlockDisruptor: true,
    rewardRelicId: 'cracked_bell_shard',
  };
}

describe('Boss I — Blind Bell (Kör Çan) Core AI & Arena Integration (F55)', () => {
  it('patrols and tolls bell when player is silent, locks on >=70% draw creak, and summons 2 minions in Phase 2', () => {
    const boss = createBlindBellBoss({ anchorX: 5.5, anchorY: 4.5, facingX: -1 });
    boss.spawn();
    const hunterPos = { x: -6.0, y: -0.5 };

    // Silent wait -> patrols & tolls bell, never dives
    let tolledCount = 0;
    for (let i = 0; i < 120; i++) {
      const ev = boss.step(0.05, hunterPos);
      if (ev.tolledBell) tolledCount += 1;
      expect(boss.getSnapshot().state).not.toBe('lightning_dive');
    }
    expect(tolledCount).toBeGreaterThanOrEqual(1);

    // Sound event triggers sound_lock -> lightning_dive
    expect(boss.notifySoundEvent(hunterPos.x, hunterPos.y, 'draw_creak')).toBe(true);
    expect(boss.getSnapshot().state).toBe('sound_lock');
    for (let i = 0; i < 20; i++) {
      boss.step(0.05, hunterPos);
      if (boss.getSnapshot().state === 'lightning_dive') break;
    }
    expect(boss.getSnapshot().state).toBe('lightning_dive');

    // Disruptor deafens bell for 3.0s -> 2.0x damage multiplier
    expect(boss.triggerBellDeafen()).toBe(true);
    expect(boss.getSnapshot().isDeafened).toBe(true);
    expect(boss.getSnapshot().deafenedRemainingSec).toBeCloseTo(
      BLIND_BELL_DEAFENED_DURATION_SEC,
      4,
    );
    expect(boss.getSnapshot().damageMultiplier).toBe(
      BLIND_BELL_DEAFENED_DAMAGE_MULT,
    );

    // 70 raw damage while deafened = 140 effective -> crosses <=50% HP (Phase 2!)
    const hit = boss.applyDamage(70);
    expect(hit.effectiveDamage).toBe(140);
    expect(hit.hpAfter).toBe(BLIND_BELL_MAX_HP - 140);
    expect(hit.enteredPhase2).toBe(true);
    expect(boss.getSnapshot().phase).toBe(2);

    // Recover from deafened and wait for Phase 2 bell toll -> summons 2 Carrion Crows
    let summonedInPhase2 = 0;
    for (let i = 0; i < 160; i++) {
      const ev = boss.step(0.05, hunterPos);
      summonedInPhase2 += ev.summonMinionCount;
      if (summonedInPhase2 > 0) break;
    }
    expect(summonedInPhase2).toBe(BLIND_BELL_PHASE2_MINION_COUNT);
  });

  it('integrates draw >=70% sound-lock, Disruptor bell deafen (2x damage), and victory on Boss death in ArenaSimulation', () => {
    const sim = createArenaSimulation({
      seed: 404,
      bowsConfig,
      crowsConfig,
      encounter: makeBlindBellEncounter(),
      hunterOrigin: { x: 0, y: 3.15 },
      initialUnlockedBows: ['hunter', 'bone'],
      initiallyUnlockDisruptor: true,
      spawnBossImmediately: true,
    });

    const soundLocks: string[] = [];
    let deafenedCount = 0;
    let phase2Entered = false;
    let bossDied = false;

    sim.events.on('boss:sound_lock', (e) => soundLocks.push(e.source));
    sim.events.on('boss:deafened', () => {
      deafenedCount += 1;
    });
    sim.events.on('boss:phase_changed', () => {
      phase2Entered = true;
    });
    sim.events.on('boss:died', () => {
      bossDied = true;
    });

    // Tick 1 spawns Blind Bell
    sim.stepFixedTick();
    const initialBoss = sim.getSnapshot().boss!;
    expect(initialBoss.active).toBe(true);
    expect(initialBoss.hp).toBe(BLIND_BELL_MAX_HP);

    // Drawing past 70% triggers draw_creak sound_lock!
    sim.beginDraw();
    for (let i = 0; i < 30; i++) sim.stepFixedTick();
    expect(soundLocks).toContain('draw_creak');
    sim.cancelDraw();

    // Fire Right-Click Disruptor directly at the hanging cracked bell -> deafens Blind Bell!
    const bBefore = sim.getSnapshot().boss!;
    const bellAngle = Math.atan2(bBefore.bellY - 3.15, bBefore.bellX - 0);
    expect(sim.fireDisruptor(bellAngle)).toBe(true);
    for (let i = 0; i < 30; i++) {
      sim.stepFixedTick();
      if (deafenedCount > 0) break;
    }
    expect(deafenedCount).toBe(1);
    expect(sim.getSnapshot().boss?.isDeafened).toBe(true);

    // Switch to Bone Heavy Bow and fire at deafened Blind Bell -> 2x damage!
    sim.selectBow('bone');
    const hpBeforeShot = sim.getSnapshot().boss!.hp;
    sim.beginDraw();
    for (let i = 0; i < 85; i++) sim.stepFixedTick();
    const bDeaf = sim.getSnapshot().boss!;
    sim.setAimAngle(Math.atan2(bDeaf.y - 3.15, bDeaf.x - 0) + 0.04);
    sim.releaseShot();
    for (let i = 0; i < 25; i++) {
      sim.stepFixedTick();
      if ((sim.getSnapshot().boss?.hp ?? 0) < hpBeforeShot) break;
    }
    const dealt = hpBeforeShot - (sim.getSnapshot().boss?.hp ?? 0);
    expect(dealt).toBeGreaterThanOrEqual(90); // Bone 46 * 2x deafened >= 92!

    // Finish off Blind Bell using Combat Chess quick-swap (Hunter Bow hits fast inside deafen window)
    sim.selectBow('hunter');
    for (let shot = 0; shot < 20 && !bossDied; shot++) {
      const bNow = sim.getSnapshot().boss;
      if (!bNow || !bNow.active) break;
      if (sim.getSnapshot().outcome !== 'ongoing') break;
      if (sim.getSnapshot().disruptor.ready && !bNow.isDeafened) {
        sim.fireDisruptor(Math.atan2(bNow.bellY - 3.15, bNow.bellX - 0));
      }
      sim.beginDraw();
      for (let i = 0; i < 42; i++) sim.stepFixedTick();
      const bAim = sim.getSnapshot().boss;
      if (!bAim || !bAim.active) break;
      sim.setAimAngle(Math.atan2(bAim.y - 3.15, bAim.x - 0) + 0.04);
      sim.releaseShot();
      for (let i = 0; i < 16; i++) sim.stepFixedTick();
    }

    expect(phase2Entered).toBe(true);
    expect(bossDied).toBe(true);
    expect(sim.getSnapshot().boss?.state).toBe('dead');
  });

  it('matches bell hitbox sway math, scales Phase 2 timeToImpactSec by diveSpeed, caps Phase 2 minions at 4, and prevents Disruptor from triggering sound_lock (P1-6/7/8)', () => {
    const boss = createBlindBellBoss({ anchorX: 5.6, anchorY: 4.5, facingX: -1 });
    boss.spawn();
    const hunterPos = { x: -5.2, y: 1.15 };

    // P1-6: world bell position matches pendulum pivot + length exactly for both facing directions
    for (let i = 0; i < 12; i++) boss.step(0.05, hunterPos);
    const snap = boss.getSnapshot();
    const expectedBellX = snap.x + Math.sin(snap.bellSwayRad) * BLIND_BELL_PENDULUM_LENGTH;
    const expectedBellY =
      snap.y +
      BLIND_BELL_PIVOT_OFFSET_Y -
      Math.cos(snap.bellSwayRad) * BLIND_BELL_PENDULUM_LENGTH;
    expect(snap.bellX).toBeCloseTo(expectedBellX, 6);
    expect(snap.bellY).toBeCloseTo(expectedBellY, 6);
    // Rig rotates by bellSwayRad * facingX under root.scale.x = facingX => identical world X
    const rigWorldBellX =
      snap.x +
      snap.facingX *
        Math.sin(snap.bellSwayRad * snap.facingX) *
        BLIND_BELL_PENDULUM_LENGTH;
    expect(rigWorldBellX).toBeCloseTo(snap.bellX, 6);

    // P1-7: Phase 2 dive timeToImpactSec is divided by BLIND_BELL_PHASE2_DIVE_SPEED (1.15)
    boss.applyDamage(BLIND_BELL_MAX_HP * 0.55); // Enter Phase 2
    expect(boss.getSnapshot().phase).toBe(2);
    boss.notifySoundEvent(hunterPos.x, hunterPos.y, 'draw_creak');
    for (let i = 0; i < 30; i++) {
      boss.step(0.05, hunterPos);
      if (boss.getSnapshot().state === 'lightning_dive') break;
    }
    const diveSnap = boss.getSnapshot();
    expect(diveSnap.state).toBe('lightning_dive');
    const expectedRemaining =
      ((1 - diveSnap.diveProgress) * BLIND_BELL_DIVE_DURATION_SEC) /
      BLIND_BELL_PHASE2_DIVE_SPEED;
    expect(diveSnap.timeToImpactSec).toBeCloseTo(expectedRemaining, 5);

    // P1-8a: Firing Disruptor does NOT trigger boss:sound_lock
    const sim = createArenaSimulation({
      seed: 707,
      bowsConfig,
      crowsConfig,
      encounter: makeBlindBellEncounter(),
      hunterOrigin: { x: 0, y: 3.15 },
      initialUnlockedBows: ['hunter', 'bone'],
      initiallyUnlockDisruptor: true,
      spawnBossImmediately: true,
    });
    const locks: string[] = [];
    sim.events.on('boss:sound_lock', (e) => locks.push(e.source));
    sim.stepFixedTick();
    // Aim away into open air so Disruptor misses and we isolate sound_lock reaction only
    expect(sim.fireDisruptor(Math.PI)).toBe(true);
    for (let i = 0; i < 20; i++) sim.stepFixedTick();
    expect(locks).toEqual([]);

    // P1-8b: Phase 2 bell toll minion summons are capped at BLIND_BELL_PHASE2_MAX_MINIONS (4)
    const bNow = sim.getSnapshot().boss!;
    sim.selectBow('bone');
    // Deal >=130 raw damage to push boss into Phase 2 without killing it
    for (let shot = 0; shot < 4 && (sim.getSnapshot().boss?.phase ?? 1) === 1; shot++) {
      sim.beginDraw();
      for (let i = 0; i < 65; i++) sim.stepFixedTick();
      const target = sim.getSnapshot().boss!;
      sim.setAimAngle(Math.atan2(target.y - 3.15, target.x - 0) + 0.04);
      sim.releaseShot();
      for (let i = 0; i < 25; i++) sim.stepFixedTick();
    }
    expect(sim.getSnapshot().boss?.phase).toBe(2);
    expect(bNow.active).toBe(true);

    let maxObservedCrows = 0;
    for (let i = 0; i < 900; i++) {
      sim.stepFixedTick();
      if (sim.getSnapshot().outcome !== 'ongoing') break;
      maxObservedCrows = Math.max(maxObservedCrows, sim.getSnapshot().crows.length);
    }
    expect(maxObservedCrows).toBeLessThanOrEqual(BLIND_BELL_PHASE2_MAX_MINIONS);
  });
});
