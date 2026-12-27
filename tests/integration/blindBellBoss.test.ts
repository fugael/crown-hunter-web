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

    // 70 raw damage while deafened = 140 -> capped at 120 HP burst cap (stun-break!)
    const hit = boss.applyDamage(70);
    expect(hit.effectiveDamage).toBe(120);
    expect(hit.hpAfter).toBe(BLIND_BELL_MAX_HP - 120);
    expect(hit.stunBreakTriggered).toBe(true);
    expect(hit.enteredPhase2).toBe(false);
    expect(boss.getSnapshot().phase).toBe(1);

    // Second deafen cycle pushes across 50% (210 HP) hard Phase 2 gate
    expect(boss.triggerBellDeafen()).toBe(true);
    const hit2 = boss.applyDamage(70);
    expect(hit2.hpAfter).toBe(Math.ceil(BLIND_BELL_MAX_HP * 0.5));
    expect(hit2.enteredPhase2).toBe(true);
    expect(boss.getSnapshot().phase).toBe(2);
    expect(boss.getSnapshot().isPhaseTransition).toBe(true);

    // Wait out 1.8s phase_transition and Phase 2 bell toll -> summons 2 Carrion Crows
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
    for (let i = 0; i < 40; i++) sim.stepFixedTick();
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
    for (let i = 0; i < 96; i++) sim.stepFixedTick();
    const bDeaf = sim.getSnapshot().boss!;
    sim.setAimAngle(Math.atan2(bDeaf.y - 3.15, bDeaf.x - 0) + 0.05);
    sim.releaseShot();
    for (let i = 0; i < 45; i++) {
      sim.stepFixedTick();
      if ((sim.getSnapshot().boss?.hp ?? 0) < hpBeforeShot) break;
    }
    const dealt = hpBeforeShot - (sim.getSnapshot().boss?.hp ?? 0);
    expect(dealt).toBeGreaterThanOrEqual(90); // Bone 46 * 2x deafened >= 92!

    // Finish off Blind Bell across multiple deafen cycles & Phase 2 transition using Hunter Bow + Parry
    sim.selectBow('hunter');
    for (let cycle = 0; cycle < 120 && !bossDied; cycle++) {
      const bNow = sim.getSnapshot().boss;
      if (!bNow || !bNow.active) break;
      if (sim.getSnapshot().outcome !== 'ongoing') break;
      if (bNow.isPhaseTransition) {
        for (let i = 0; i < 24; i++) sim.stepFixedTick();
        continue;
      }
      if (sim.getSnapshot().disruptor.ready && !bNow.isDeafened && bNow.state !== 'lightning_dive') {
        sim.fireDisruptor(Math.atan2(bNow.bellY - 3.15, bNow.bellX - 0));
        for (let i = 0; i < 18; i++) sim.stepFixedTick();
        continue;
      }
      if (sim.getSnapshot().quiver.steelArrows === 0 && !sim.getSnapshot().quiver.twigReady) {
        for (let i = 0; i < 24; i++) sim.stepFixedTick();
        continue;
      }
      // Draw and either parry an incoming dive or release on a deafened/open boss
      sim.beginDraw();
      let released = false;
      for (let i = 0; i < 42; i++) {
        sim.stepFixedTick();
        const mid = sim.getSnapshot().boss;
        if (!mid || !mid.active || mid.isPhaseTransition) break;
        if (
          mid.state === 'lightning_dive' &&
          mid.timeToImpactSec > 0 &&
          mid.timeToImpactSec <= 0.28 &&
          sim.getSnapshot().charge.drawRatio >= 0.25
        ) {
          sim.setAimAngle(Math.atan2(mid.y - 3.15, mid.x - 0));
          sim.releaseShot();
          released = true;
          break;
        }
      }
      if (!released) {
        const bAim = sim.getSnapshot().boss;
        if (bAim && bAim.active && bAim.isDeafened) {
          sim.setAimAngle(Math.atan2(bAim.y - 3.15, bAim.x - 0) + 0.04);
          sim.releaseShot();
        } else {
          sim.cancelDraw();
        }
      }
      for (let i = 0; i < 14; i++) sim.stepFixedTick();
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
    // Parry no longer bypasses 0.35x armor while undeafened; deal enough raw damage to cross 50% gate
    boss.applyDamage(BLIND_BELL_MAX_HP * 1.6, { isParry: true }); // Enter Phase 2 (0.35x iron-feather resist)
    expect(boss.getSnapshot().phase).toBe(2);
    // Finish 1.8s phase_transition before sound_lock
    for (let i = 0; i < 40; i++) boss.step(0.05, hunterPos);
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
    sim.selectBow('hunter');
    // Push boss into Phase 2 via Disruptor deafen + shots (respecting 120 HP burst cap, 0.35x resist & dives)
    for (let cycle = 0; cycle < 45 && (sim.getSnapshot().boss?.phase ?? 1) === 1; cycle++) {
      const target = sim.getSnapshot().boss!;
      if (target.isPhaseTransition) {
        for (let i = 0; i < 15; i++) sim.stepFixedTick();
        continue;
      }
      if (
        sim.getSnapshot().disruptor.ready &&
        !target.isDeafened &&
        target.state !== 'lightning_dive'
      ) {
        const dx = target.bellX - 0;
        const dy = target.bellY - 3.15;
        const t = Math.hypot(dx, dy) / 32;
        sim.fireDisruptor(Math.atan2(dy + 0.5 * 16.5 * t * t, dx));
        for (let i = 0; i < 18; i++) sim.stepFixedTick();
        continue;
      }
      if (sim.getSnapshot().recoveryLockRemainingSec > 0) {
        for (let i = 0; i < 16; i++) sim.stepFixedTick();
        continue;
      }
      if (sim.getSnapshot().quiver.steelArrows === 0 && !sim.getSnapshot().quiver.twigReady) {
        for (let i = 0; i < 24; i++) sim.stepFixedTick();
        continue;
      }
      sim.beginDraw();
      let released = false;
      for (let i = 0; i < 42; i++) {
        sim.stepFixedTick();
        const mid = sim.getSnapshot().boss!;
        if (mid.isPhaseTransition) break;
        if (
          mid.state === 'lightning_dive' &&
          mid.timeToImpactSec > 0 &&
          mid.timeToImpactSec <= 0.28 &&
          sim.getSnapshot().charge.drawRatio >= 0.26
        ) {
          sim.setAimAngle(Math.atan2(mid.y - 3.15, mid.x - 0));
          sim.releaseShot();
          released = true;
          break;
        }
      }
      if (!released && sim.getSnapshot().charge.isDrawing) {
        const bAim = sim.getSnapshot().boss!;
        const dx = bAim.x - 0;
        const dy = bAim.y - 3.15;
        const t = Math.hypot(dx, dy) / 21.5;
        sim.setAimAngle(Math.atan2(dy + 0.5 * 16.5 * t * t, dx));
        sim.releaseShot();
      }
      for (let i = 0; i < 18; i++) sim.stepFixedTick();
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
