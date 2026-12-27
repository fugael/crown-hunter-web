import { describe, expect, it } from 'vitest';
import {
  type ArenaSimulation,
  createArenaSimulation,
} from '../../src/core/ArenaSimulation';
import {
  BLIND_BELL_DOUBLE_DIVE_GAP_SEC,
  BLIND_BELL_PHASE1_DRAW_ALERT_RATIO,
  BLIND_BELL_PHASE2_DRAW_ALERT_RATIO,
  BLIND_BELL_PHASE2_MAX_MINIONS,
  BLIND_BELL_PHASE2_SUMMON_COOLDOWN_SEC,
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

const DT = 1 / 60;
const HUNTER_ORIGIN = { x: 0, y: 3.15 };

function makeBossEncounter(): EncounterProfile {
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
        delaySec: 999,
        spawns: [{ crowId: 'carrion', count: 1, intervalSec: 0 }],
      },
    ],
    bossId: 'blind_bell',
    unlockDisruptor: true,
    rewardRelicId: 'cracked_bell_shard',
  };
}

function advanceFrames(sim: ArenaSimulation, frames: number): void {
  for (let i = 0; i < frames; i++) {
    sim.advanceFrame(DT);
  }
}

function createBossSim(seed = 2401): ArenaSimulation {
  const sim = createArenaSimulation({
    seed,
    bowsConfig,
    crowsConfig,
    encounter: makeBossEncounter(),
    hunterOrigin: HUNTER_ORIGIN,
    initialUnlockedBows: ['hunter', 'bone'],
    initiallyUnlockDisruptor: true,
    spawnBossImmediately: true,
  });
  advanceFrames(sim, 1);
  return sim;
}

function pushToPhase2AndFinishTransition(sim: ArenaSimulation): void {
  sim.selectBow('hunter');
  for (let cycle = 0; cycle < 30; cycle++) {
    const b = sim.getSnapshot().boss!;
    if (b.phase === 2 && !b.isPhaseTransition) return;
    if (b.isPhaseTransition) {
      advanceFrames(sim, 15);
      continue;
    }
    if (sim.getSnapshot().disruptor.ready && !b.isDeafened && b.state !== 'lightning_dive') {
      sim.fireDisruptor(Math.atan2(b.bellY - HUNTER_ORIGIN.y, b.bellX - HUNTER_ORIGIN.x));
      advanceFrames(sim, 18);
      continue;
    }
    if (sim.getSnapshot().quiver.steelArrows === 0 && !sim.getSnapshot().quiver.twigReady) {
      advanceFrames(sim, 24);
      continue;
    }
    sim.beginDraw();
    let released = false;
    for (let i = 0; i < 42; i++) {
      advanceFrames(sim, 1);
      const mid = sim.getSnapshot().boss!;
      if (mid.isPhaseTransition) break;
      if (
        mid.state === 'lightning_dive' &&
        mid.timeToImpactSec > 0 &&
        mid.timeToImpactSec <= 0.28 &&
        sim.getSnapshot().charge.drawRatio >= 0.25
      ) {
        sim.setAimAngle(Math.atan2(mid.y - HUNTER_ORIGIN.y, mid.x - HUNTER_ORIGIN.x));
        sim.releaseShot();
        released = true;
        break;
      }
    }
    if (!released) {
      const aim = sim.getSnapshot().boss!;
      if (aim.isDeafened) {
        sim.setAimAngle(Math.atan2(aim.y - HUNTER_ORIGIN.y, aim.x - HUNTER_ORIGIN.x) + 0.04);
        sim.releaseShot();
      } else {
        sim.cancelDraw();
      }
    }
    advanceFrames(sim, 14);
  }
}

function triggerDiveAndWaitParryWindow(sim: ArenaSimulation): boolean {
  // Draw until draw_creak wakes Blind Bell, then cancel so it dives cleanly
  sim.beginDraw();
  for (let i = 0; i < 50; i++) {
    advanceFrames(sim, 1);
    const b = sim.getSnapshot().boss!;
    if (b.state === 'sound_lock' || b.state === 'lightning_dive') break;
  }
  sim.cancelDraw();
  for (let i = 0; i < 120; i++) {
    advanceFrames(sim, 1);
    const b = sim.getSnapshot().boss!;
    if (
      b.state === 'lightning_dive' &&
      b.timeToImpactSec > 0 &&
      b.timeToImpactSec <= 0.28
    ) {
      return true;
    }
  }
  return false;
}

describe('Paket B-2: Blind Bell Phase 2 Double-Dive, Anti-Stunlock, 0.60 Threshold & Boss EventBus', () => {
  it('chains Dive 1 Parry into 0.72s Dive 2 telegraph via boss:double_dive_chain and staggers on Dive 2 Parry', () => {
    const sim = createBossSim(2401);
    pushToPhase2AndFinishTransition(sim);
    expect(sim.getSnapshot().boss?.phase).toBe(2);

    // Wait for searching state
    for (let i = 0; i < 90; i++) {
      const s = sim.getSnapshot().boss!.state;
      if (s === 'searching' || s === 'bell_tolling') break;
      advanceFrames(sim, 1);
    }

    const chainEvents: { diveStep: number; gapSec: number }[] = [];
    sim.events.on('boss:double_dive_chain', (e) => {
      chainEvents.push({ diveStep: e.diveStep, gapSec: e.gapSec });
    });

    // Dive 1 -> Parry!
    expect(triggerDiveAndWaitParryWindow(sim)).toBe(true);
    sim.beginDraw();
    for (let i = 0; i < 16; i++) {
      advanceFrames(sim, 1);
      if (sim.getSnapshot().charge.drawRatio >= 0.26) break;
    }
    const bDive1 = sim.getSnapshot().boss!;
    sim.setAimAngle(Math.atan2(bDive1.y - HUNTER_ORIGIN.y, bDive1.x - HUNTER_ORIGIN.x));
    expect(sim.releaseShot()).toBe(true);
    // Hit-validated Parry triggers once arrow physically hits diving Boss I
    for (let f = 0; f < 16 && chainEvents.length === 0; f++) {
      advanceFrames(sim, 1);
    }

    expect(chainEvents).toHaveLength(1);
    expect(chainEvents[0]?.diveStep).toBe(2);
    expect(chainEvents[0]?.gapSec).toBeCloseTo(BLIND_BELL_DOUBLE_DIVE_GAP_SEC, 4);
    expect(sim.getSnapshot().boss?.diveStep).toBe(2);
    expect(sim.getSnapshot().boss?.isDoubleDiveChain).toBe(true);

    // Wait for Dive 2 Parry window and parry it too -> isParryStaggered!
    let dive2Ready = false;
    for (let i = 0; i < 120; i++) {
      advanceFrames(sim, 1);
      const b = sim.getSnapshot().boss!;
      if (
        b.state === 'lightning_dive' &&
        b.diveStep === 2 &&
        b.timeToImpactSec > 0 &&
        b.timeToImpactSec <= 0.28
      ) {
        dive2Ready = true;
        break;
      }
    }
    expect(dive2Ready).toBe(true);
    sim.beginDraw();
    for (let i = 0; i < 16; i++) {
      advanceFrames(sim, 1);
      if (sim.getSnapshot().charge.drawRatio >= 0.26) break;
    }
    const bDive2 = sim.getSnapshot().boss!;
    sim.setAimAngle(Math.atan2(bDive2.y - HUNTER_ORIGIN.y, bDive2.x - HUNTER_ORIGIN.x));
    expect(sim.releaseShot()).toBe(true);
    for (let f = 0; f < 16 && !sim.getSnapshot().boss?.isParryStaggered; f++) {
      advanceFrames(sim, 1);
    }

    expect(sim.getSnapshot().boss?.isParryStaggered).toBe(true);
    expect(sim.getSnapshot().boss?.diveStep).toBe(0);
    // Undeafened iron-feather 0.35x resistance holds even during parry_staggered
    expect(sim.getSnapshot().boss?.damageMultiplier).toBe(0.35);
  });

  it('cancels Dive 2 immediately when Dive 1 damages the hunter (anti-stunlock guard)', () => {
    const sim = createBossSim(2402);
    pushToPhase2AndFinishTransition(sim);

    for (let i = 0; i < 90; i++) {
      const s = sim.getSnapshot().boss!.state;
      if (s === 'searching' || s === 'bell_tolling') break;
      advanceFrames(sim, 1);
    }

    const hpBefore = sim.getSnapshot().hunter.hp;
    let damagedCount = 0;
    sim.events.on('hunter:damaged', () => {
      damagedCount += 1;
    });

    // Wake boss and take Dive 1 without parrying
    sim.beginDraw();
    for (let i = 0; i < 50; i++) {
      advanceFrames(sim, 1);
      if (sim.getSnapshot().boss!.state === 'sound_lock') break;
    }
    sim.cancelDraw();

    for (let i = 0; i < 150; i++) {
      advanceFrames(sim, 1);
      if (damagedCount > 0) break;
    }
    expect(damagedCount).toBe(1);
    expect(sim.getSnapshot().hunter.hp).toBe(hpBefore - 1);
    expect(sim.getSnapshot().boss?.diveStep).toBe(0);
    expect(sim.getSnapshot().boss?.isDoubleDiveChain).toBe(false);
    expect(sim.getSnapshot().boss?.state).toBe('recovering');

    // Over the next 2.5 seconds, no chained Dive 2 strikes the hunter
    advanceFrames(sim, 150);
    expect(damagedCount).toBe(1);
  });

  it('interrupts Dive 2 telegraph with Disruptor on the bell and starts deafened cleanly', () => {
    const sim = createBossSim(2403);
    pushToPhase2AndFinishTransition(sim);

    for (let i = 0; i < 90; i++) {
      const s = sim.getSnapshot().boss!.state;
      if (s === 'searching' || s === 'bell_tolling') break;
      advanceFrames(sim, 1);
    }

    expect(triggerDiveAndWaitParryWindow(sim)).toBe(true);
    sim.beginDraw();
    for (let i = 0; i < 16; i++) {
      advanceFrames(sim, 1);
      if (sim.getSnapshot().charge.drawRatio >= 0.26) break;
    }
    const bDive1 = sim.getSnapshot().boss!;
    sim.setAimAngle(Math.atan2(bDive1.y - HUNTER_ORIGIN.y, bDive1.x - HUNTER_ORIGIN.x));
    expect(sim.releaseShot()).toBe(true);
    for (let f = 0; f < 16 && sim.getSnapshot().boss?.diveStep !== 2; f++) {
      advanceFrames(sim, 1);
    }
    expect(sim.getSnapshot().boss?.diveStep).toBe(2);
    expect(sim.getSnapshot().boss?.isDoubleDiveChain).toBe(true);

    // Wait briefly so Disruptor is ready if on cooldown, while staying inside telegraph/early dive
    if (!sim.getSnapshot().disruptor.ready) {
      advanceFrames(sim, 10);
    }
    const bChain = sim.getSnapshot().boss!;
    expect(
      sim.fireDisruptor(Math.atan2(bChain.bellY - HUNTER_ORIGIN.y, bChain.bellX - HUNTER_ORIGIN.x)),
    ).toBe(true);
    for (let i = 0; i < 25; i++) {
      advanceFrames(sim, 1);
      if (sim.getSnapshot().boss?.isDeafened) break;
    }
    expect(sim.getSnapshot().boss?.isDeafened).toBe(true);
    expect(sim.getSnapshot().boss?.isDoubleDiveChain).toBe(false);
    expect(sim.getSnapshot().boss?.diveStep).toBe(0);
  });

  it('uses 0.70 draw threshold in Phase 1, 0.60 in Phase 2, and keeps Disruptor silent in Phase 2', () => {
    expect(BLIND_BELL_PHASE1_DRAW_ALERT_RATIO).toBe(0.7);
    expect(BLIND_BELL_PHASE2_DRAW_ALERT_RATIO).toBe(0.6);

    const sim = createBossSim(2404);
    const locks: string[] = [];
    sim.events.on('boss:sound_lock', (e) => locks.push(e.source));

    // Phase 1: draw to ~0.63 -> must NOT alert Blind Bell
    sim.selectBow('hunter');
    sim.beginDraw();
    for (let i = 0; i < 31; i++) advanceFrames(sim, 1); // 31/60 = 0.517s -> 0.63 of 0.82s
    expect(sim.getSnapshot().charge.drawRatio).toBeGreaterThanOrEqual(0.61);
    expect(sim.getSnapshot().charge.drawRatio).toBeLessThan(0.69);
    sim.cancelDraw();
    expect(locks).toEqual([]);

    // Enter Phase 2 and return to searching
    pushToPhase2AndFinishTransition(sim);
    for (let i = 0; i < 120; i++) {
      const s = sim.getSnapshot().boss!.state;
      if (s === 'searching' || s === 'bell_tolling') break;
      advanceFrames(sim, 1);
    }
    // Wait for Disruptor cooldown to finish before testing Phase 2 Disruptor silence
    for (let i = 0; i < 420 && !sim.getSnapshot().disruptor.ready; i++) {
      advanceFrames(sim, 1);
    }
    for (let i = 0; i < 120; i++) {
      const s = sim.getSnapshot().boss!.state;
      if (s === 'searching' || s === 'bell_tolling') break;
      advanceFrames(sim, 1);
    }
    locks.length = 0;

    // Phase 2: firing Disruptor away must STILL be silent
    expect(sim.fireDisruptor(Math.PI)).toBe(true);
    advanceFrames(sim, 15);
    expect(locks).toEqual([]);

    // Phase 2: draw to ~0.63 of active arrow's fullDrawTimeSec (twig=0.50s, steel=0.82s) -> MUST trigger draw_creak sound_lock!
    sim.beginDraw();
    const phase2Ticks = Math.round(0.63 * sim.getSnapshot().charge.fullDrawTimeSec * 60);
    for (let i = 0; i < phase2Ticks; i++) advanceFrames(sim, 1);
    expect(sim.getSnapshot().charge.drawRatio).toBeGreaterThanOrEqual(0.61);
    expect(sim.getSnapshot().charge.drawRatio).toBeLessThan(0.69);
    sim.cancelDraw();
    expect(locks).toContain('draw_creak');
  });

  it('refills up to 2 minions every 14s in Phase 2 (capped at 4) and emits boss:stun_break on 120 HP burst cap', () => {
    const sim = createBossSim(2405);

    let stunBreakEvents = 0;
    sim.events.on('boss:stun_break', () => {
      stunBreakEvents += 1;
    });

    // Trigger 120 HP Stun-Break via Disruptor + rapid Bone shots in Phase 1
    const b0 = sim.getSnapshot().boss!;
    sim.fireDisruptor(Math.atan2(b0.bellY - HUNTER_ORIGIN.y, b0.bellX - HUNTER_ORIGIN.x));
    for (let i = 0; i < 20; i++) {
      advanceFrames(sim, 1);
      if (sim.getSnapshot().boss?.isDeafened) break;
    }
    expect(sim.getSnapshot().boss?.isDeafened).toBe(true);

    // Combat Chess quick-swap: Bone (92 dmg) + Hunter (44 -> capped at 28) inside 3.2s deafen window triggers boss:stun_break!
    sim.selectBow('bone');
    sim.beginDraw();
    for (let i = 0; i < 95; i++) advanceFrames(sim, 1);
    const bAim1 = sim.getSnapshot().boss!;
    sim.setAimAngle(Math.atan2(bAim1.y - HUNTER_ORIGIN.y, bAim1.x - HUNTER_ORIGIN.x) + 0.05);
    expect(sim.releaseShot()).toBe(true);
    advanceFrames(sim, 18);

    // Quick-swap to Hunter (0.15s cap) to beat the 3.2s deafen timer and hit the 120 HP Stun-Break cap
    sim.selectBow('hunter');
    advanceFrames(sim, 2);
    expect(sim.getSnapshot().boss?.isDeafened).toBe(true);
    sim.beginDraw();
    for (let i = 0; i < 51; i++) advanceFrames(sim, 1);
    const bAim2 = sim.getSnapshot().boss!;
    sim.setAimAngle(Math.atan2(bAim2.y - HUNTER_ORIGIN.y, bAim2.x - HUNTER_ORIGIN.x) + 0.05);
    expect(sim.releaseShot()).toBe(true);
    advanceFrames(sim, 30);
    expect(stunBreakEvents).toBe(1);

    // Push to Phase 2 and verify periodic 14.0s minion refill never exceeds cap of 4
    pushToPhase2AndFinishTransition(sim);
    const totalFrames = Math.ceil((BLIND_BELL_PHASE2_SUMMON_COOLDOWN_SEC + 2.0) / DT);
    let maxObservedCrows = 0;
    let totalTollSummons = 0;
    sim.events.on('boss:bell_toll', (e) => {
      if (e.phase === 2) totalTollSummons += e.summonedMinions;
    });
    for (let i = 0; i < totalFrames; i++) {
      advanceFrames(sim, 1);
      if (sim.getSnapshot().outcome !== 'ongoing') break;
      maxObservedCrows = Math.max(maxObservedCrows, sim.getSnapshot().crows.length);
    }
    expect(maxObservedCrows).toBeLessThanOrEqual(BLIND_BELL_PHASE2_MAX_MINIONS);
    expect(totalTollSummons).toBeGreaterThanOrEqual(2);
  });
});
