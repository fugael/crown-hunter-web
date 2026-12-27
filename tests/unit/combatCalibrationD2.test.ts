import { describe, expect, it } from 'vitest';
import {
  ARROW_BODY_PADDING_BONE_M,
  ARROW_BODY_PADDING_NORMAL_M,
  ARROW_BODY_PADDING_PARRY_M,
  ARROW_HEAD_PADDING_M,
  HEADSHOT_FOCUS_REFUND_SEC,
  HEADSHOT_HIT_STOP_SEC,
  computeInvisibleMercyModifiers,
  computeNodeHoverPauseRange,
  createArenaSimulation,
} from '../../src/core/ArenaSimulation';
import { warpDiveProgressForStoopSnap } from '../../src/core/ai/BezierFlightPath';
import {
  type CrowHitboxTarget,
  computeCrowHeadCircle,
  findSweptArrowHits,
  testArrowAgainstTarget,
} from '../../src/core/ballistics/CollisionSystem';
import {
  SWEET_SPOT_COYOTE_SEC,
  SWEET_SPOT_WINDOW_SEC,
  createBowChargeSystem,
} from '../../src/core/combat/BowChargeSystem';
import { DEFAULT_IFRAME_DURATION_SEC } from '../../src/core/combat/HunterHealthSystem';
import {
  type EncounterProfile,
  parseBowsConfig,
  parseCrowsConfig,
  parseEncountersConfig,
  parseRelicsConfig,
} from '../../src/core/schemas/gameDataSchemas';
import bowsRaw from '../../src/data/bows.json';
import crowsRaw from '../../src/data/crows.json';
import encountersRaw from '../../src/data/encounters.json';
import relicsRaw from '../../src/data/relics.json';

const bowsConfig = parseBowsConfig(bowsRaw);
const crowsConfig = parseCrowsConfig(crowsRaw);
const encountersConfig = parseEncountersConfig(encountersRaw);
const relicsConfig = parseRelicsConfig(relicsRaw);

function makeEncounter(
  nodeId: number,
  spawns: { crowId: 'carrion' | 'scout' | 'armored' | 'shrieker' | 'thief'; count: number }[],
): EncounterProfile {
  return {
    nodeId,
    act: 1,
    localeKey: `node.${nodeId}`,
    mirrorHorizontal: false,
    maxActiveTokens: 1,
    windEnabled: false,
    fogVisibility: 1,
    interactiveHazards: [],
    waves: [
      {
        delaySec: 0,
        spawns: spawns.map((s) => ({ ...s, intervalSec: 0 })),
      },
    ],
    unlockBowId: 'hunter',
    unlockDisruptor: true,
  };
}

describe('Paket D-2: Slow-and-Lethal Calibration, Mini-Shatter, Headshot Rewards & Invisible Mercy', () => {
  it('applies tight sniper hitbox padding without turning into wide auto-aim', () => {
    const target: CrowHitboxTarget = {
      id: 1,
      active: true,
      x: 5.0,
      y: 3.0,
      facingX: -1,
      bodyRadius: 0.5,
      headHitboxRatio: 0.4,
      hasFrontArmor: false,
    };

    // Pass 0.025m below the body bottom edge (y = 2.475)
    expect(
      testArrowAgainstTarget({ x: 3, y: 2.475 }, { x: 7, y: 2.475 }, target, 0, 0, 0),
    ).toBeNull();
    expect(
      findSweptArrowHits(
        { x: 3, y: 2.475 },
        { x: 7, y: 2.475 },
        [target],
        { bodyRadiusPadding: ARROW_BODY_PADDING_NORMAL_M },
      ),
    ).toHaveLength(1);

    // Pass 0.045m below the body edge: misses normal (+0.03), hits Bone (+0.05) and Parry (+0.10)
    expect(
      findSweptArrowHits(
        { x: 3, y: 2.455 },
        { x: 7, y: 2.455 },
        [target],
        { bodyRadiusPadding: ARROW_BODY_PADDING_NORMAL_M },
      ),
    ).toHaveLength(0);
    expect(
      findSweptArrowHits(
        { x: 3, y: 2.455 },
        { x: 7, y: 2.455 },
        [target],
        { bodyRadiusPadding: ARROW_BODY_PADDING_BONE_M },
      ),
    ).toHaveLength(1);
    expect(ARROW_BODY_PADDING_PARRY_M).toBe(0.1);

    // Pass 0.12m outside body edge: even Parry padding still misses (no auto-aim)
    expect(
      findSweptArrowHits(
        { x: 3, y: 2.38 },
        { x: 7, y: 2.38 },
        [target],
        { bodyRadiusPadding: ARROW_BODY_PADDING_PARRY_M },
      ),
    ).toHaveLength(0);

    // Head tight padding (+0.025m) catches a 0.015m graze on the front of the head (outside body X range)
    const headTarget: CrowHitboxTarget = { ...target, headHitboxRatio: 0.6 };
    const head = computeCrowHeadCircle(headTarget);
    const grazeX = head.x - head.radius - 0.015;
    expect(grazeX).toBeLessThan(target.x - target.bodyRadius);
    expect(
      testArrowAgainstTarget(
        { x: grazeX, y: head.y - 1 },
        { x: grazeX, y: head.y + 1 },
        headTarget,
        0,
        0,
        0,
      ),
    ).toBeNull();
    const grazeHit = testArrowAgainstTarget(
      { x: grazeX, y: head.y - 1 },
      { x: grazeX, y: head.y + 1 },
      headTarget,
      0,
      0,
      ARROW_HEAD_PADDING_M,
    );
    expect(grazeHit?.zone).toBe('head');
  });

  it('grants a +0.06s coyote grace window after sweet spot expires', () => {
    const sys = createBowChargeSystem();
    sys.beginDraw(1.0);
    sys.step(0.93);
    expect(sys.getState().sweetSpotActive).toBe(true);

    // Expire window + 0.05s (< 0.06s coyote) -> still sweet_spot
    sys.step(SWEET_SPOT_WINDOW_SEC + 0.05);
    expect(sys.getState().sweetSpotActive).toBe(false);
    expect(sys.release()?.quality).toBe('sweet_spot');

    // Expire window + 0.08s (> 0.06s coyote) -> normal
    sys.beginDraw(1.0);
    sys.step(0.93);
    sys.step(SWEET_SPOT_WINDOW_SEC + SWEET_SPOT_COYOTE_SEC + 0.02);
    expect(sys.release()?.quality).toBe('normal');
  });

  it('cancels <25% weak taps cleanly (0 arrows, 0 steel spent, 0 recovery lock, emits draw:weak_cancel)', () => {
    const sim = createArenaSimulation({
      seed: 12,
      bowsConfig,
      crowsConfig,
      encounter: makeEncounter(3, [{ crowId: 'carrion', count: 1 }]),
      initialUnlockedBows: ['hunter', 'bone'],
      initialOrbitGraceSec: 20,
    });
    sim.selectBow('bone');

    let firedCount = 0;
    let weakCancelled = false;
    sim.events.on('arrow:fired', () => {
      firedCount += 1;
    });
    sim.events.on('draw:weak_cancel', () => {
      weakCancelled = true;
    });

    expect(sim.beginDraw()).toBe(true);
    for (let i = 0; i < 5; i++) sim.advanceFrame(1 / 60); // 0.083s << 25% of 1.55s
    expect(sim.releaseShot()).toBe(false);

    expect(firedCount).toBe(0);
    expect(weakCancelled).toBe(true);
    expect(sim.getSnapshot().quiver.steelArrows).toBe(5);
    expect(sim.getSnapshot().recoveryLockRemainingSec).toBe(0);
  });

  it('triggers 1-arrow Mini-Shatter (+1 refund on kill) and preserves Silver Seal Ring tradeoff', () => {
    const sim = createArenaSimulation({
      seed: 31,
      bowsConfig,
      crowsConfig,
      encounter: makeEncounter(2, [{ crowId: 'carrion', count: 1 }]),
      hunterOrigin: { x: 0, y: 3.0 },
      initialUnlockedBows: ['hunter', 'willow'],
      initiallyUnlockDisruptor: true,
      initialOrbitGraceSec: 30,
    });
    sim.selectBow('willow');
    sim.advanceFrame(1 / 60);

    // Embed 1 willow arrow (11 dmg into 40 HP carrion -> 29 HP remaining, 5 -> 4 arrows)
    sim.beginDraw();
    for (let i = 0; i < 36; i++) sim.advanceFrame(1 / 60);
    const c0 = sim.getSnapshot().crows[0]!;
    sim.setShotOrigin(c0.x - 1.2, c0.y);
    sim.setAimAngle(0);
    expect(sim.releaseShot()).toBe(true);
    for (let i = 0; i < 20; i++) sim.advanceFrame(1 / 60);
    expect(sim.getSnapshot().embeddedCounts[c0.id]).toBe(1);
    expect(sim.getSnapshot().quiver.steelArrows).toBe(4);

    // Fire Disruptor -> Mini-Shatter (35 dmg >= 29 HP -> kills and refunds +1 steel arrow -> 5)
    let shatterInfo: { triggered: boolean; damage: number } | null = null;
    sim.events.on('disruptor:impact', (ev) => {
      shatterInfo = {
        triggered: ev.triggeredPinShatter,
        damage: ev.primaryDamage,
      };
    });
    const c1 = sim.getSnapshot().crows[0]!;
    sim.setShotOrigin(c1.x - 1.2, c1.y);
    expect(sim.fireDisruptor(0)).toBe(true);
    for (let i = 0; i < 20; i++) sim.advanceFrame(1 / 60);

    expect(shatterInfo).toEqual({ triggered: true, damage: 35 });
    expect(sim.getSnapshot().quiver.steelArrows).toBe(5);

    // Silver Seal Ring (minArrowsForShatter = 3) must NOT trigger Mini-Shatter on 1 arrow
    const ringSim = createArenaSimulation({
      seed: 31,
      bowsConfig,
      crowsConfig,
      encounter: makeEncounter(2, [{ crowId: 'carrion', count: 1 }]),
      hunterOrigin: { x: 0, y: 3.0 },
      initialUnlockedBows: ['hunter', 'willow'],
      initiallyUnlockDisruptor: true,
      equippedRelicIds: ['silver_seal_ring'],
      relicsConfig,
      initialOrbitGraceSec: 30,
    });
    ringSim.selectBow('willow');
    ringSim.advanceFrame(1 / 60);
    ringSim.beginDraw();
    for (let i = 0; i < 36; i++) ringSim.advanceFrame(1 / 60);
    const rc0 = ringSim.getSnapshot().crows[0]!;
    ringSim.setShotOrigin(rc0.x - 1.2, rc0.y);
    ringSim.setAimAngle(0);
    expect(ringSim.releaseShot()).toBe(true);
    for (let i = 0; i < 20; i++) ringSim.advanceFrame(1 / 60);
    let ringShattered: boolean | null = null;
    ringSim.events.on('disruptor:impact', (ev) => {
      ringShattered = ev.triggeredPinShatter;
    });
    const rc1 = ringSim.getSnapshot().crows[0]!;
    ringSim.setShotOrigin(rc1.x - 1.2, rc1.y);
    expect(ringSim.fireDisruptor(0)).toBe(true);
    for (let i = 0; i < 20; i++) ringSim.advanceFrame(1 / 60);
    expect(ringShattered).toBe(false);
  });

  it('rewards headshots with 38ms hit-stop and +0.45s focus, and refills Focus at 1 HP with 1.15s i-frames', () => {
    const sim = createArenaSimulation({
      seed: 88,
      bowsConfig,
      crowsConfig,
      encounter: makeEncounter(1, [{ crowId: 'carrion', count: 1 }]),
      hunterOrigin: { x: 0, y: 3.0 },
      initialUnlockedBows: ['hunter'],
      initialOrbitGraceSec: 30,
    });
    sim.advanceFrame(1 / 60);
    // Drain part of Focus first
    expect(sim.setFocusActive(true)).toBe(true);
    for (let i = 0; i < 90; i++) sim.advanceFrame(1 / 60);
    sim.setFocusActive(false);
    const focusBefore = sim.getSnapshot().focusAndParry.focusRemainingSec;
    expect(focusBefore).toBeLessThan(sim.getSnapshot().focusAndParry.focusMaxSec - 0.5);

    // Shoot carrion crow directly at its head from the front
    const carrionProfile = crowsConfig.crows.find((c) => c.id === 'carrion')!;
    sim.beginDraw();
    for (let i = 0; i < 54; i++) sim.advanceFrame(1 / 60);
    const live = sim.getSnapshot().crows[0]!;
    const liveHead = computeCrowHeadCircle({
      id: live.id,
      active: true,
      x: live.x,
      y: live.y,
      facingX: live.facingX,
      bodyRadius: carrionProfile.hitboxRadius,
      headHitboxRatio: carrionProfile.headHitboxRatio,
      hasFrontArmor: false,
    });
    sim.setShotOrigin(liveHead.x + live.facingX * 0.65, liveHead.y);
    sim.setAimAngle(live.facingX > 0 ? Math.PI : 0);

    let sawHeadHit = false;
    let hitStopAtHit = 0;
    let focusAfterHit = 0;
    sim.events.on('arrow:hit', (ev) => {
      if (ev.zone === 'head' && !ev.ricocheted) {
        sawHeadHit = true;
        hitStopAtHit = sim.getSnapshot().focusAndParry.hitStopRemainingSec;
        focusAfterHit = sim.getSnapshot().focusAndParry.focusRemainingSec;
      }
    });
    expect(sim.releaseShot()).toBe(true);
    for (let i = 0; i < 20; i++) sim.advanceFrame(1 / 60);

    expect(sawHeadHit).toBe(true);
    expect(hitStopAtHit).toBeGreaterThanOrEqual(HEADSHOT_HIT_STOP_SEC - 1e-4);
    expect(focusAfterHit).toBeGreaterThanOrEqual(
      focusBefore + HEADSHOT_FOCUS_REFUND_SEC - 0.05,
    );

    // 1 HP Last Breath refills Focus to 100% and applies 1.15s i-frames
    const hpSim = createArenaSimulation({
      seed: 99,
      bowsConfig,
      crowsConfig,
      encounter: makeEncounter(1, [{ crowId: 'armored', count: 1 }]),
      initialOrbitGraceSec: 0,
      diveTelegraphSec: 0,
      diveDurationSec: 0.4,
    });
    // Wait for first hit (3 -> 2), then drain Focus before second hit (2 -> 1 Last Breath)
    for (let i = 0; i < 60 && hpSim.getSnapshot().hunter.hp === 3; i++) {
      hpSim.stepFixedTick();
    }
    expect(hpSim.getSnapshot().hunter.hp).toBe(2);
    hpSim.setFocusActive(true);
    for (let i = 0; i < 90; i++) hpSim.stepFixedTick();
    hpSim.setFocusActive(false);
    expect(hpSim.getSnapshot().focusAndParry.focusRatio).toBeLessThan(0.8);

    for (let i = 0; i < 600 && hpSim.getSnapshot().hunter.hp === 2; i++) {
      hpSim.stepFixedTick();
    }
    expect(hpSim.getSnapshot().hunter.hp).toBe(1);
    expect(hpSim.getSnapshot().hunter.isLastBreath).toBe(true);
    expect(hpSim.getSnapshot().hunter.invulnerableRemainingSec).toBeCloseTo(
      DEFAULT_IFRAME_DURATION_SEC,
      3,
    );
    expect(hpSim.getSnapshot().focusAndParry.focusRatio).toBeCloseTo(1, 3);
  });

  it('scales Hover-Scan pause down from D1 to D3 (and scouts) and warps final 25% into Stoop Snap', () => {
    const d1 = computeNodeHoverPauseRange(1, 'carrion');
    const d2 = computeNodeHoverPauseRange(2, 'carrion');
    const d3 = computeNodeHoverPauseRange(3, 'carrion');
    const d2Scout = computeNodeHoverPauseRange(2, 'scout');

    expect(d1).toEqual({ minSec: 1.3, maxSec: 1.8 });
    expect(d2).toEqual({ minSec: 1.0, maxSec: 1.4 });
    expect(d3).toEqual({ minSec: 0.85, maxSec: 1.2 });
    expect(d2Scout.minSec).toBeCloseTo(0.75, 6);
    expect(d2Scout.maxSec).toBeCloseTo(1.05, 6);

    expect(warpDiveProgressForStoopSnap(0)).toBe(0);
    expect(warpDiveProgressForStoopSnap(1)).toBe(1);
    const earlyDelta =
      warpDiveProgressForStoopSnap(0.25) - warpDiveProgressForStoopSnap(0);
    const lateDelta =
      warpDiveProgressForStoopSnap(1.0) - warpDiveProgressForStoopSnap(0.75);
    expect(lateDelta).toBeGreaterThan(earlyDelta * 1.8);
  });

  it('keeps invisible RE4 mercy completely off for 0-1 losses and activates only at 2+ non-boss losses', () => {
    expect(computeInvisibleMercyModifiers(0)).toEqual({
      active: false,
      diveDurationMultiplier: 1.0,
      extraOrbitGraceSec: 0,
      extraArrowRefundOnKill: false,
    });
    expect(computeInvisibleMercyModifiers(1).active).toBe(false);

    const m2 = computeInvisibleMercyModifiers(2);
    expect(m2.active).toBe(true);
    expect(m2.diveDurationMultiplier).toBeGreaterThan(1.0);
    expect(m2.extraOrbitGraceSec).toBe(0.6);
    expect(m2.extraArrowRefundOnKill).toBe(false);

    const m3 = computeInvisibleMercyModifiers(3);
    expect(m3.active).toBe(true);
    expect(m3.extraArrowRefundOnKill).toBe(true);

    // Boss node 4 never activates mercy even with consecutiveNodeLosses = 5
    const n4 = encountersConfig.encounters.find((e) => e.nodeId === 4)!;
    const bossSim = createArenaSimulation({
      seed: 404,
      bowsConfig,
      crowsConfig,
      encounter: n4,
      consecutiveNodeLosses: 5,
      spawnBossImmediately: true,
    });
    bossSim.advanceFrame(1 / 60);
    expect(bossSim.getSnapshot().boss?.active).toBe(true);
  });
});
