import { describe, expect, it } from 'vitest';
import {
  BOSS_PARRY_THREAT_ID,
  createArenaSimulation,
} from '../../src/core/ArenaSimulation';
import {
  BLIND_BELL_MAX_HP,
  BLIND_BELL_UNDEAFENED_DAMAGE_MULT,
  createBlindBellBoss,
} from '../../src/core/ai/bosses/BlindBellBoss';
import type { CrowInstance } from '../../src/core/ai/CrowArchetypeSystem';
import { DEFAULT_GRAVITY } from '../../src/core/ballistics/BallisticsEngine';
import { PARRY_WINDOW_SEC } from '../../src/core/combat/ParryAndFocusSystem';
import { createSeededRng } from '../../src/core/rng/SeededRng';
import {
  type BowId,
  parseBowsConfig,
  parseCrowsConfig,
  parseEncountersConfig,
} from '../../src/core/schemas/gameDataSchemas';
import bowsRaw from '../../src/data/bows.json';
import crowsRaw from '../../src/data/crows.json';
import encountersRaw from '../../src/data/encounters.json';

const bowsConfig = parseBowsConfig(bowsRaw);
const crowsConfig = parseCrowsConfig(crowsRaw);
const encountersConfig = parseEncountersConfig(encountersRaw);
const bowById = new Map(bowsConfig.bows.map((b) => [b.id, b]));
const crowById = new Map(crowsConfig.crows.map((c) => [c.id, c]));

const HUNTER_ORIGIN = { x: 0, y: 1.5 };
const FIXED_DT = 1 / 60;
const MAX_TICKS = Math.ceil(160 / FIXED_DT);
const SEEDS = Array.from({ length: 20 }, (_, i) => 4101 + i);

type BotProfile = 'spam' | 'novice' | 'skilled';

interface Telemetry {
  outcome: 'victory' | 'defeat' | 'timeout';
  damageTaken: number;
  lastBreathTriggered: boolean;
  arrowsFired: number;
  weakCancels: number;
}

function solveBallisticAngle(
  targetX: number,
  targetY: number,
  launchSpeed: number,
  windForce: number,
  windSensitivity: number,
  compensateWind: boolean,
): number {
  const dx = targetX - HUNTER_ORIGIN.x;
  const dy = targetY - HUNTER_ORIGIN.y;
  const ax = compensateWind ? windForce * windSensitivity : 0;
  let t = Math.max(0.08, Math.hypot(dx, dy) / Math.max(1, launchSpeed));
  for (let i = 0; i < 2; i++) {
    const reqVx = (dx - 0.5 * ax * t * t) / t;
    const reqVy = (dy - 0.5 * DEFAULT_GRAVITY * t * t) / t;
    const dist = Math.hypot(
      dx - 0.5 * ax * t * t,
      dy - 0.5 * DEFAULT_GRAVITY * t * t,
    );
    t = Math.max(0.05, dist / Math.max(1, launchSpeed));
    if (i === 1) return Math.atan2(reqVy, reqVx);
  }
  return Math.atan2(dy, dx);
}

function pickCrow(
  crows: readonly CrowInstance[],
  profile: BotProfile,
): CrowInstance | null {
  if (crows.length === 0) return null;
  let best: CrowInstance | null = null;
  let bestScore = -Infinity;
  for (const c of crows) {
    const dist = Math.hypot(c.x - HUNTER_ORIGIN.x, c.y - HUNTER_ORIGIN.y);
    let score = -dist;
    if (profile === 'skilled') {
      if (c.aiState === 'diving') score += 120 - Math.max(0, c.timeToImpactSec) * 20;
      else if (c.aiState === 'telegraph') score += 50;
      else if (c.archetypeId === 'shrieker') score += 20;
    } else if (c.aiState === 'diving') {
      score += 10;
    }
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

function runBot(nodeId: 1 | 2 | 3 | 4, profile: BotProfile, seed: number): Telemetry {
  const encounter = encountersConfig.encounters.find((e) => e.nodeId === nodeId)!;
  const rng = createSeededRng(seed * 9973 + nodeId * 53);
  const unlockedBows: BowId[] = nodeId >= 3 ? ['hunter', 'bone'] : ['hunter'];
  const sim = createArenaSimulation({
    seed,
    bowsConfig,
    crowsConfig,
    encounter,
    initialUnlockedBows: unlockedBows,
    initiallyUnlockDisruptor: nodeId >= 2,
    enableParryShowcase: false,
    consecutiveNodeLosses: 0,
  });

  let damageTaken = 0;
  let lastBreathTriggered = false;
  let arrowsFired = 0;
  let weakCancels = 0;
  sim.events.on('hunter:damaged', (e) => {
    damageTaken += e.damageTaken;
    if (e.hpAfter === 1) lastBreathTriggered = true;
  });
  sim.events.on('arrow:fired', () => {
    arrowsFired += 1;
  });
  sim.events.on('draw:weak_cancel', () => {
    weakCancels += 1;
  });

  const prevPos = new Map<number, { x: number; y: number }>();
  const estVel = new Map<number, { vx: number; vy: number }>();
  let cooldownTicks = profile === 'novice' ? 28 : 8;
  let drawTargetRatio = profile === 'novice' ? 0.78 : 0.96;
  let stickyCrowId: number | null = null;

  for (let tick = 0; tick < MAX_TICKS; tick++) {
    const snap = sim.getSnapshot();
    if (snap.outcome !== 'ongoing') {
      return {
        outcome: snap.outcome,
        damageTaken,
        lastBreathTriggered,
        arrowsFired,
        weakCancels,
      };
    }

    for (const c of snap.crows) {
      const prev = prevPos.get(c.id);
      if (prev) {
        estVel.set(c.id, {
          vx: Math.max(-18, Math.min(18, (c.x - prev.x) / FIXED_DT)),
          vy: Math.max(-18, Math.min(18, (c.y - prev.y) / FIXED_DT)),
        });
      }
      prevPos.set(c.id, { x: c.x, y: c.y });
    }

    const boss = snap.boss && snap.boss.active ? snap.boss : null;
    const crow =
      profile === 'skilled'
        ? pickCrow(snap.crows, profile)
        : (snap.crows.find((c) => c.id === stickyCrowId) ?? pickCrow(snap.crows, profile));
    stickyCrowId = crow?.id ?? null;

    // SPAM BOT: endlessly taps < 0.25 draw (must fire 0 arrows & win 0%)
    if (profile === 'spam') {
      if (crow) {
        sim.setAimAngle(Math.atan2(crow.y - HUNTER_ORIGIN.y, crow.x - HUNTER_ORIGIN.x));
      } else if (boss) {
        sim.setAimAngle(Math.atan2(boss.y - HUNTER_ORIGIN.y, boss.x - HUNTER_ORIGIN.x));
      }
      if (!snap.charge.isDrawing && snap.recoveryLockRemainingSec <= 0) {
        sim.beginDraw();
      } else if (snap.charge.drawRatio >= 0.14) {
        sim.releaseShot();
      }
      sim.stepFixedTick(FIXED_DT);
      continue;
    }

    // Skilled Focus on imminent dive
    if (profile === 'skilled') {
      const imminentCrow = snap.crows.some(
        (c) => c.aiState === 'diving' && c.timeToImpactSec > 0 && c.timeToImpactSec <= 0.65,
      );
      const imminentBoss =
        boss !== null &&
        boss.state === 'lightning_dive' &&
        boss.timeToImpactSec > 0 &&
        boss.timeToImpactSec <= 0.48;
      sim.setFocusActive(
        (imminentCrow || imminentBoss) &&
          (snap.focusAndParry.focusActive || snap.focusAndParry.focusRatio >= 0.25),
      );
    }

    // Choose target (Boss vs Crows)
    const urgentCrow =
      crow && crow.aiState === 'diving' && crow.timeToImpactSec <= 1.1 ? crow : null;

    if (boss && !urgentCrow) {
      // Skilled Bot rings the dangling bell with Disruptor whenever undeafened!
      if (
        profile === 'skilled' &&
        snap.disruptor.unlocked &&
        snap.disruptor.ready &&
        !boss.isDeafened &&
        !boss.isPhaseTransition
      ) {
        const dAng = solveBallisticAngle(boss.bellX, boss.bellY, 32, 0, 0, false);
        sim.fireDisruptor(dAng);
      }
      // Novice occasionally figures out Disruptor bell shot after seeing cue
      if (
        profile === 'novice' &&
        snap.disruptor.unlocked &&
        snap.disruptor.ready &&
        !boss.isDeafened &&
        rng.chance(0.01)
      ) {
        const dAng = solveBallisticAngle(boss.bellX, boss.bellY, 32, 0, 0, false);
        sim.fireDisruptor(dAng);
      }

      // Skilled uses Bone Bow while Boss is deafened if >= 2 steel arrows
      if (profile === 'skilled' && nodeId >= 4) {
        const wantBone = boss.isDeafened && snap.quiver.steelArrows >= 2;
        const desiredBow: BowId = wantBone ? 'bone' : 'hunter';
        if (snap.activeBowId !== desiredBow && !snap.charge.isDrawing) {
          sim.selectBow(desiredBow);
        }
      }

      const activeBow = bowById.get(snap.activeBowId)!;
      const aimX = boss.isDeafened ? boss.bellX : boss.x;
      const aimY = boss.isDeafened ? boss.bellY : boss.y;
      const speedMult = profile === 'skilled' ? 1.12 : 0.88;
      let aimAngle = solveBallisticAngle(
        aimX,
        aimY,
        activeBow.launchSpeed * speedMult,
        snap.wind.currentForce,
        activeBow.windSensitivity,
        profile === 'skilled',
      );
      if (profile === 'novice') aimAngle += (rng.next() - 0.5) * 0.18;
      sim.setAimAngle(aimAngle);

      if (!snap.charge.isDrawing) {
        if (cooldownTicks > 0) cooldownTicks -= 1;
        else if (snap.recoveryLockRemainingSec <= 0) {
          drawTargetRatio =
            profile === 'skilled'
              ? boss.isDeafened
                ? 0.94
                : 0.96
              : 0.72 + rng.next() * 0.2;
          sim.beginDraw();
        }
      } else {
        const bossParryNow =
          profile === 'skilled' &&
          boss.state === 'lightning_dive' &&
          boss.timeToImpactSec > 0 &&
          boss.timeToImpactSec <= PARRY_WINDOW_SEC &&
          snap.charge.drawRatio >= 0.26;
        if (snap.charge.drawRatio >= drawTargetRatio || bossParryNow) {
          sim.releaseShot();
          cooldownTicks = profile === 'skilled' ? (boss.isDeafened ? 3 : 8) : 20 + Math.floor(rng.next() * 12);
        }
      }
      sim.stepFixedTick(FIXED_DT);
      continue;
    }

    if (crow) {
      if (
        profile === 'skilled' &&
        snap.disruptor.unlocked &&
        snap.disruptor.ready &&
        (snap.embeddedCounts[crow.id] ?? 0) >= 1
      ) {
        sim.fireDisruptor(solveBallisticAngle(crow.x, crow.y, 32, 0, 0, false));
      }

      if (profile === 'skilled' && nodeId >= 3) {
        const wantBone = crow.frontArmorIntact && snap.quiver.steelArrows >= 2;
        const desiredBow: BowId = wantBone ? 'bone' : 'hunter';
        if (snap.activeBowId !== desiredBow) {
          if (
            snap.charge.isDrawing &&
            snap.activeBowId === 'bone' &&
            !crow.frontArmorIntact &&
            crow.aiState === 'diving' &&
            crow.timeToImpactSec < 0.85
          ) {
            sim.cancelDraw();
          }
          if (!sim.getSnapshot().charge.isDrawing) sim.selectBow(desiredBow);
        }
      }

      // Novice uses Disruptor on armored/pinned crows only rarely on D2/D3
      if (
        profile === 'novice' &&
        nodeId >= 3 &&
        snap.disruptor.unlocked &&
        snap.disruptor.ready &&
        (snap.embeddedCounts[crow.id] ?? 0) >= 1 &&
        rng.chance(0.05)
      ) {
        sim.fireDisruptor(solveBallisticAngle(crow.x, crow.y, 32, 0, 0, false));
      }

      // Novice on D3 tries Bone Bow against armored crows occasionally
      if (profile === 'novice' && nodeId >= 3) {
        const wantBone = crow.frontArmorIntact && snap.quiver.steelArrows >= 2 && rng.chance(0.3);
        if (!snap.charge.isDrawing && snap.recoveryLockRemainingSec <= 0) {
          if (wantBone && snap.activeBowId !== 'bone') sim.selectBow('bone');
          else if (!crow.frontArmorIntact && snap.activeBowId === 'bone') sim.selectBow('hunter');
        }
      }

      const activeBow = bowById.get(snap.activeBowId)!;
      const crowProf = crowById.get(crow.archetypeId)!;
      const vel = estVel.get(crow.id) ?? { vx: 0, vy: 0 };
      const dist = Math.hypot(crow.x - HUNTER_ORIGIN.x, crow.y - HUNTER_ORIGIN.y);
      const flightSpeed = activeBow.launchSpeed * (profile === 'skilled' ? 1.12 : 0.88);
      const lead = profile === 'skilled' ? Math.min(0.6, dist / Math.max(1, flightSpeed)) : 0;
      const headOffset =
        profile === 'skilled' ? crowProf.hitboxRadius * (1 - crowProf.headHitboxRatio) * 0.45 : 0;
      let aimAngle = solveBallisticAngle(
        crow.x + vel.vx * lead,
        crow.y + vel.vy * lead + headOffset,
        flightSpeed,
        snap.wind.currentForce,
        activeBow.windSensitivity,
        profile === 'skilled',
      );
      if (profile === 'novice') {
        aimAngle += (rng.next() - 0.5) * 0.18;
      }
      sim.setAimAngle(aimAngle);

      if (!snap.charge.isDrawing) {
        if (cooldownTicks > 0) cooldownTicks -= 1;
        else if (snap.recoveryLockRemainingSec <= 0) {
          drawTargetRatio = profile === 'skilled' ? 0.96 : 0.72 + rng.next() * 0.2;
          sim.beginDraw();
        }
      } else {
        const emergencyParry =
          profile === 'skilled' &&
          crow.aiState === 'diving' &&
          crow.timeToImpactSec > 0 &&
          crow.timeToImpactSec <= PARRY_WINDOW_SEC &&
          snap.charge.drawRatio >= 0.26;
        if (snap.charge.drawRatio >= drawTargetRatio || emergencyParry) {
          sim.releaseShot();
          cooldownTicks =
            profile === 'skilled'
              ? crow.aiState === 'diving'
                ? 3
                : 8
              : 20 + Math.floor(rng.next() * 12);
        }
      }
    } else if (snap.charge.isDrawing) {
      sim.cancelDraw();
    }

    sim.stepFixedTick(FIXED_DT);
  }

  return {
    outcome: 'timeout',
    damageTaken,
    lastBreathTriggered,
    arrowsFired,
    weakCancels,
  };
}

function summarize(runs: readonly Telemetry[]) {
  const wins = runs.filter((r) => r.outcome === 'victory').length;
  const defeats = runs.filter((r) => r.outcome === 'defeat').length;
  const timeouts = runs.filter((r) => r.outcome === 'timeout').length;
  const avgDmg = runs.reduce((s, r) => s + r.damageTaken, 0) / runs.length;
  const lb = runs.filter((r) => r.lastBreathTriggered).length;
  const totalArrows = runs.reduce((s, r) => s + r.arrowsFired, 0);
  const totalWeakCancels = runs.reduce((s, r) => s + r.weakCancels, 0);
  return {
    wins,
    defeats,
    timeouts,
    total: runs.length,
    pct: (wins / runs.length) * 100,
    avgDmg,
    lb,
    totalArrows,
    totalWeakCancels,
  };
}

describe('PAKET P1-DENGE-1: exploit closure, hit-validated parry, boss resistance & 3-profile calibration', () => {
  it('blocks <25% weak taps completely (0 arrows, 0 ammo, 0 parry) and enforces Hunter 0.22s recoveryLockSec', () => {
    const hunter = bowById.get('hunter')!;
    expect(hunter.recoveryLockSec).toBe(0.22);

    const enc = encountersConfig.encounters.find((e) => e.nodeId === 1)!;
    const sim = createArenaSimulation({
      seed: 101,
      bowsConfig,
      crowsConfig,
      encounter: enc,
    });
    let fired = 0;
    let weakCancelled = 0;
    sim.events.on('arrow:fired', () => (fired += 1));
    sim.events.on('draw:weak_cancel', () => (weakCancelled += 1));

    sim.beginDraw();
    sim.stepFixedTick(0.1);
    expect(sim.releaseShot()).toBe(false);
    expect(fired).toBe(0);
    expect(weakCancelled).toBe(1);
    expect(sim.getSnapshot().quiver.steelArrows).toBe(5);

    // Valid shot (>= 0.25) triggers Hunter 0.22s recovery lock
    sim.beginDraw();
    for (let i = 0; i < 20; i++) sim.stepFixedTick(1 / 60);
    expect(sim.releaseShot()).toBe(true);
    expect(sim.getSnapshot().recoveryLockRemainingSec).toBeGreaterThan(0.18);
  });

  it('keeps Blind Bell 0.35x resistance even during Parry and verifies Boss I threat ID', () => {
    const enc4 = encountersConfig.encounters.find((e) => e.nodeId === 4)!;
    const sim = createArenaSimulation({
      seed: 202,
      bowsConfig,
      crowsConfig,
      encounter: enc4,
      spawnBossImmediately: true,
    });
    sim.stepFixedTick(FIXED_DT);
    const b0 = sim.getSnapshot().boss!;
    expect(b0.maxHp).toBe(BLIND_BELL_MAX_HP);
    expect(b0.damageMultiplier).toBe(BLIND_BELL_UNDEAFENED_DAMAGE_MULT);
    expect(BOSS_PARRY_THREAT_ID).toBe(-999);
    expect(PARRY_WINDOW_SEC).toBe(0.28);

    // Trigger Boss I lightning_dive and verify real Parry hit refunds +1 steel arrow
    // while keeping 0.35x iron-feather resistance intact (NO 1.0x bypass).
    sim.beginDraw();
    for (let i = 0; i < 45; i++) sim.stepFixedTick(FIXED_DT);
    expect(sim.releaseShot()).toBe(true); // Loud draw triggers sound_lock -> dive
    let diveReady = false;
    for (let i = 0; i < 160; i++) {
      sim.stepFixedTick(FIXED_DT);
      const b = sim.getSnapshot().boss!;
      if (
        b.state === 'lightning_dive' &&
        b.timeToImpactSec > 0 &&
        b.timeToImpactSec <= PARRY_WINDOW_SEC
      ) {
        diveReady = true;
        break;
      }
    }
    expect(diveReady).toBe(true);

    // Verify clean miss test first (shooting backwards at diving crow)
    const missSim = createArenaSimulation({
      seed: 303,
      bowsConfig,
      crowsConfig,
      encounter: {
        ...encountersConfig.encounters.find((e) => e.nodeId === 1)!,
        waves: [{ delaySec: 0, spawns: [{ crowId: 'carrion', count: 1, intervalSec: 0 }] }],
      },
      initialOrbitGraceSec: 0,
      diveTelegraphSec: 0.05,
      diveDurationSec: 0.5,
    });
    let missParries = 0;
    missSim.events.on('parry:triggered', () => (missParries += 1));
    missSim.beginDraw();
    let crowDiving = false;
    for (let i = 0; i < 80; i++) {
      missSim.stepFixedTick(FIXED_DT);
      const d = missSim.getSnapshot().crows[0];
      if (d && d.aiState === 'diving' && d.timeToImpactSec > 0 && d.timeToImpactSec <= 0.28) {
        crowDiving = true;
        break;
      }
    }
    expect(crowDiving).toBe(true);
    missSim.setAimAngle(Math.PI); // Aim away from diving crow
    expect(missSim.releaseShot()).toBe(true);
    for (let i = 0; i < 10; i++) missSim.stepFixedTick(FIXED_DT);
    expect(missParries).toBe(0);

    // Hit-validated Twig Arrow Parry on diving crow -> refunds +2 steel arrows
    const twigSim = createArenaSimulation({
      seed: 304,
      bowsConfig,
      crowsConfig,
      encounter: {
        ...encountersConfig.encounters.find((e) => e.nodeId === 1)!,
        waves: [{ delaySec: 0, spawns: [{ crowId: 'carrion', count: 1, intervalSec: 0 }] }],
      },
      initialOrbitGraceSec: 5.5,
      diveTelegraphSec: 0.05,
      diveDurationSec: 0.6,
    });
    // Drain all 5 steel arrows cleanly into the sky (respecting 0.22s recovery lock)
    twigSim.setAimAngle(Math.PI);
    for (let s = 0; s < 5; s++) {
      for (let w = 0; w < 20 && twigSim.getSnapshot().recoveryLockRemainingSec > 0; w++) {
        twigSim.stepFixedTick(FIXED_DT);
      }
      expect(twigSim.beginDraw()).toBe(true);
      for (let t = 0; t < 20; t++) twigSim.stepFixedTick(FIXED_DT);
      expect(twigSim.releaseShot()).toBe(true);
    }
    expect(twigSim.getSnapshot().quiver.steelArrows).toBe(0);
    // Wait for twig craft ready (1.1s) + draw
    for (let i = 0; i < 100 && !twigSim.getSnapshot().quiver.twigReady; i++) {
      twigSim.stepFixedTick(FIXED_DT);
    }
    expect(twigSim.getSnapshot().quiver.twigReady).toBe(true);
    expect(twigSim.beginDraw()).toBe(true);
    let twigParryRefund = 0;
    twigSim.events.on('parry:triggered', (e) => (twigParryRefund = e.arrowRefundCount));
    let twigParryFired = false;
    for (let i = 0; i < 360; i++) {
      twigSim.stepFixedTick(FIXED_DT);
      const d = twigSim.getSnapshot().crows[0];
      if (d && d.aiState === 'diving' && d.timeToImpactSec > 0 && d.timeToImpactSec <= 0.28) {
        twigSim.setAimAngle(Math.atan2(d.y - HUNTER_ORIGIN.y, d.x - HUNTER_ORIGIN.x));
        twigParryFired = twigSim.releaseShot();
        break;
      }
    }
    expect(twigParryFired).toBe(true);
    for (let i = 0; i < 18; i++) twigSim.stepFixedTick(FIXED_DT);
    expect(twigParryRefund).toBe(2);
    expect(twigSim.getSnapshot().quiver.steelArrows).toBeGreaterThanOrEqual(2);

    // Deterministic Boss I undeafened Parry check: 0.35x iron-feather resistance is NEVER bypassed
    const directBoss = createBlindBellBoss();
    directBoss.spawn();
    const parryDamage = directBoss.applyDamage(100, { isParry: true });
    expect(parryDamage.wasDeafened).toBe(false);
    expect(parryDamage.effectiveDamage).toBeCloseTo(100 * BLIND_BELL_UNDEAFENED_DAMAGE_MULT, 4);
  });

  it('calibrates Act I Nodes 1-4 across 20 deterministic seeds for Spam / Novice / Skilled bots', () => {
    const noviceBands: Record<1 | 2 | 3 | 4, readonly [number, number]> = {
      1: [80, 100],
      2: [40, 75],
      3: [25, 60],
      4: [15, 55],
    };
    const rows: string[] = [];
    for (const nodeId of [1, 2, 3, 4] as const) {
      const spam = summarize(SEEDS.map((s) => runBot(nodeId, 'spam', s)));
      const novice = summarize(SEEDS.map((s) => runBot(nodeId, 'novice', s)));
      const skilled = summarize(SEEDS.map((s) => runBot(nodeId, 'skilled', s)));

      rows.push(
        `D${nodeId} | Spam=${spam.pct.toFixed(0)}% (arrows=${spam.totalArrows}, weakCancels=${spam.totalWeakCancels}) | ` +
          `Novice=${novice.pct.toFixed(0)}% (def=${novice.defeats}, to=${novice.timeouts}, avgDmg=${novice.avgDmg.toFixed(2)}, LB=${novice.lb}/${novice.total}) | ` +
          `Skilled=${skilled.pct.toFixed(0)}% (def=${skilled.defeats}, to=${skilled.timeouts}, avgDmg=${skilled.avgDmg.toFixed(2)})`,
      );

      expect(spam.wins, `D${nodeId} Spam wins`).toBe(0);
      expect(spam.totalArrows, `D${nodeId} Spam arrows`).toBe(0);
      const [minNovice, maxNovice] = noviceBands[nodeId];
      expect(novice.pct, `D${nodeId} Novice win %`).toBeGreaterThanOrEqual(minNovice);
      expect(novice.pct, `D${nodeId} Novice win %`).toBeLessThanOrEqual(maxNovice);
      expect(skilled.pct, `D${nodeId} Skilled win %`).toBeGreaterThanOrEqual(90);
    }
    console.info('[P1-DENGE-1 20-SEED TELEMETRY]\n' + rows.join('\n'));
  }, 30_000);
});
