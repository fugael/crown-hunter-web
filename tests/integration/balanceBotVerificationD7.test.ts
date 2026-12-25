import { describe, expect, it } from 'vitest';
import { createArenaSimulation } from '../../src/core/ArenaSimulation';
import type { CrowInstance } from '../../src/core/ai/CrowArchetypeSystem';
import { DEFAULT_GRAVITY } from '../../src/core/ballistics/BallisticsEngine';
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
const MAX_SIM_SEC = 140;
const MAX_TICKS = Math.ceil(MAX_SIM_SEC / FIXED_DT);

interface BotConfig {
  readonly persona: 'novice' | 'skilled';
  readonly nodeId: 1 | 2 | 3;
  readonly seed: number;
}

interface BotRunResult {
  readonly outcome: 'victory' | 'defeat' | 'timeout';
  readonly elapsedSec: number;
  readonly hpLeft: number;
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
    const dist = Math.hypot(dx - 0.5 * ax * t * t, dy - 0.5 * DEFAULT_GRAVITY * t * t);
    t = Math.max(0.05, dist / Math.max(1, launchSpeed));
    if (i === 1) {
      return Math.atan2(reqVy, reqVx);
    }
  }
  return Math.atan2(dy, dx);
}

function pickPriorityTarget(
  crows: readonly CrowInstance[],
  persona: 'novice' | 'skilled',
): CrowInstance | null {
  if (crows.length === 0) return null;
  let best: CrowInstance | null = null;
  let bestScore = -Infinity;

  for (const crow of crows) {
    const dist = Math.hypot(crow.x - HUNTER_ORIGIN.x, crow.y - HUNTER_ORIGIN.y);
    let score = -dist;
    if (persona === 'skilled') {
      if (crow.aiState === 'diving') {
        score += 100 - Math.max(0, crow.timeToImpactSec) * 18;
      } else if (crow.aiState === 'telegraph') {
        score += 45;
      } else if (crow.archetypeId === 'shrieker') {
        score += 20;
      }
    } else {
      if (crow.aiState === 'diving') score += 8;
    }
    if (score > bestScore) {
      bestScore = score;
      best = crow;
    }
  }
  return best;
}

function runBotSession(config: BotConfig): BotRunResult {
  const encounter = encountersConfig.encounters.find((e) => e.nodeId === config.nodeId)!;
  const rng = createSeededRng(config.seed * 7919 + config.nodeId * 31);
  const unlockedBows: BowId[] = config.nodeId >= 3 ? ['hunter', 'bone'] : ['hunter'];
  const unlockDisruptor = config.nodeId >= 2;

  const sim = createArenaSimulation({
    seed: config.seed,
    bowsConfig,
    crowsConfig,
    encounter,
    initialUnlockedBows: unlockedBows,
    initiallyUnlockDisruptor: unlockDisruptor,
    enableParryShowcase: false,
    consecutiveNodeLosses: 0,
  });

  const prevPos = new Map<number, { x: number; y: number }>();
  const estVel = new Map<number, { vx: number; vy: number }>();

  let cooldownTicks = config.persona === 'novice' ? 40 : 12;
  let drawTargetRatio = config.persona === 'novice' ? 0.85 : 0.96;
  let targetCrowId: number | null = null;

  for (let tick = 0; tick < MAX_TICKS; tick++) {
    const snap = sim.getSnapshot();
    if (snap.outcome !== 'ongoing') {
      return {
        outcome: snap.outcome,
        elapsedSec: snap.elapsedSimTime,
        hpLeft: snap.hunter.hp,
      };
    }

    // Estimate instantaneous crow velocity from previous snapshot
    for (const crow of snap.crows) {
      const prev = prevPos.get(crow.id);
      if (prev) {
        const vx = Math.max(-18, Math.min(18, (crow.x - prev.x) / FIXED_DT));
        const vy = Math.max(-18, Math.min(18, (crow.y - prev.y) / FIXED_DT));
        estVel.set(crow.id, { vx, vy });
      }
      prevPos.set(crow.id, { x: crow.x, y: crow.y });
    }

    // Skilled Bot always re-evaluates threats so an incoming diver overrides a sticky orbit target
    const activeCrow =
      config.persona === 'skilled'
        ? pickPriorityTarget(snap.crows, config.persona)
        : (snap.crows.find((c) => c.id === targetCrowId) ??
          pickPriorityTarget(snap.crows, config.persona));
    targetCrowId = activeCrow?.id ?? null;

    if (config.persona === 'skilled') {
      const imminentDiver = snap.crows.some(
        (c) => c.aiState === 'diving' && c.timeToImpactSec > 0 && c.timeToImpactSec <= 0.75,
      );
      sim.setFocusActive(
        imminentDiver &&
          (snap.focusAndParry.focusActive ||
            snap.focusAndParry.focusRatio >= 0.25),
      );
    }

    if (activeCrow) {
      // Skilled Bot: Disruptor Pin & Shatter when ready on pinned target,
      // or break intact front armor if out of steel arrows
      if (
        config.persona === 'skilled' &&
        snap.disruptor.unlocked &&
        snap.disruptor.ready &&
        (snap.embeddedCounts[activeCrow.id] ?? 0) >= 1
      ) {
        const dAngle = solveBallisticAngle(
          activeCrow.x,
          activeCrow.y,
          36,
          0,
          0,
          false,
        );
        sim.fireDisruptor(dAngle);
      }

      // Skilled Bot: switch to Bone Bow against intact Armored Ravens (when >= 2 steel arrows)
      // and cancel slow Bone draw only if an unarmored diver gets critically close
      if (config.persona === 'skilled' && config.nodeId >= 3) {
        const wantBone =
          activeCrow.frontArmorIntact && snap.quiver.steelArrows >= 2;
        const desiredBow: BowId = wantBone ? 'bone' : 'hunter';
        if (snap.activeBowId !== desiredBow) {
          if (
            snap.charge.isDrawing &&
            snap.activeBowId === 'bone' &&
            !activeCrow.frontArmorIntact &&
            activeCrow.aiState === 'diving' &&
            activeCrow.timeToImpactSec < 1.0
          ) {
            sim.cancelDraw();
          }
          if (!sim.getSnapshot().charge.isDrawing) {
            sim.selectBow(desiredBow);
          }
        }
      }

      const activeBow = bowById.get(snap.activeBowId)!;
      const crowProfile = crowById.get(activeCrow.archetypeId)!;
      const vel = estVel.get(activeCrow.id) ?? { vx: 0, vy: 0 };

      const approxDist = Math.hypot(
        activeCrow.x - HUNTER_ORIGIN.x,
        activeCrow.y - HUNTER_ORIGIN.y,
      );
      const speedMult = config.persona === 'skilled' ? 1.12 : 0.85;
      const flightSpeed = activeBow.launchSpeed * speedMult;
      const leadTime =
        config.persona === 'skilled'
          ? Math.min(0.65, approxDist / Math.max(1, flightSpeed))
          : 0;

      // Aim slightly toward head zone for Skilled Bot
      const headOffsetY =
        config.persona === 'skilled'
          ? crowProfile.hitboxRadius * (1 - crowProfile.headHitboxRatio) * 0.45
          : 0;
      const aimX = activeCrow.x + vel.vx * leadTime;
      const aimY = activeCrow.y + vel.vy * leadTime + headOffsetY;

      let aimAngle = solveBallisticAngle(
        aimX,
        aimY,
        flightSpeed,
        snap.wind.currentForce,
        activeBow.windSensitivity,
        config.persona === 'skilled',
      );
      if (config.persona === 'novice') {
        const jitter = (rng.next() - 0.5) * 0.24;
        aimAngle += jitter;
      }
      sim.setAimAngle(aimAngle);

      if (!snap.charge.isDrawing) {
        if (cooldownTicks > 0) {
          cooldownTicks -= 1;
        } else if (snap.recoveryLockRemainingSec <= 0) {
          // Skilled Bot holds steady into sweet spot; Novice hesitates and under-draws slightly
          drawTargetRatio =
            config.persona === 'skilled'
              ? 0.96
              : 0.72 + rng.next() * 0.2;
          sim.beginDraw();
        }
      } else {
        const shouldEmergencyParry =
          config.persona === 'skilled' &&
          activeCrow.aiState === 'diving' &&
          activeCrow.timeToImpactSec > 0 &&
          activeCrow.timeToImpactSec <= 0.36 &&
          snap.charge.drawRatio >= 0.35;

        if (snap.charge.drawRatio >= drawTargetRatio || shouldEmergencyParry) {
          sim.releaseShot();
          cooldownTicks =
            config.persona === 'skilled'
              ? activeCrow.aiState === 'diving'
                ? 4
                : 10
              : 32 + Math.floor(rng.next() * 18);
        }
      }
    } else if (snap.charge.isDrawing) {
      sim.cancelDraw();
    }

    sim.stepFixedTick(FIXED_DT);
  }

  const end = sim.getSnapshot();
  return {
    outcome: end.outcome === 'ongoing' ? 'timeout' : end.outcome,
    elapsedSec: end.elapsedSimTime,
    hpLeft: end.hunter.hp,
  };
}

function summarizeRuns(results: readonly BotRunResult[]) {
  const wins = results.filter((r) => r.outcome === 'victory');
  const clearRate = wins.length / Math.max(1, results.length);
  const avgWinSec =
    wins.length > 0
      ? wins.reduce((sum, r) => sum + r.elapsedSec, 0) / wins.length
      : 0;
  return { wins: wins.length, total: results.length, clearRate, avgWinSec };
}

describe('Paket D-7: 2-Persona Headless Balance Bot Verification', () => {
  const NOVICE_SEEDS = Array.from({ length: 12 }, (_, i) => 1001 + i);
  const SKILLED_SEEDS = Array.from({ length: 12 }, (_, i) => 2001 + i);

  it('proves Node 1 welcomes Novice players while Node 3 genuinely escalates challenge', () => {
    const noviceD1 = summarizeRuns(
      NOVICE_SEEDS.map((seed) =>
        runBotSession({ persona: 'novice', nodeId: 1, seed }),
      ),
    );
    const noviceD3 = summarizeRuns(
      NOVICE_SEEDS.map((seed) =>
        runBotSession({ persona: 'novice', nodeId: 3, seed }),
      ),
    );
    const skilledD1 = summarizeRuns(
      SKILLED_SEEDS.map((seed) =>
        runBotSession({ persona: 'skilled', nodeId: 1, seed }),
      ),
    );
    const skilledD2 = summarizeRuns(
      SKILLED_SEEDS.map((seed) =>
        runBotSession({ persona: 'skilled', nodeId: 2, seed }),
      ),
    );
    const skilledD3 = summarizeRuns(
      SKILLED_SEEDS.map((seed) =>
        runBotSession({ persona: 'skilled', nodeId: 3, seed }),
      ),
    );

    // Emit readable telemetry for the verification report
    console.info(
      `[D-7 BOT TELEMETRY] Novice D1=${noviceD1.wins}/${noviceD1.total} (${Math.round(noviceD1.clearRate * 100)}%, avg ${noviceD1.avgWinSec.toFixed(1)}s) | ` +
        `Novice D3=${noviceD3.wins}/${noviceD3.total} (${Math.round(noviceD3.clearRate * 100)}%, avg ${noviceD3.avgWinSec.toFixed(1)}s) | ` +
        `Skilled D1=${skilledD1.wins}/${skilledD1.total} (${Math.round(skilledD1.clearRate * 100)}%, avg ${skilledD1.avgWinSec.toFixed(1)}s) | ` +
        `Skilled D2=${skilledD2.wins}/${skilledD2.total} (${Math.round(skilledD2.clearRate * 100)}%, avg ${skilledD2.avgWinSec.toFixed(1)}s) | ` +
        `Skilled D3=${skilledD3.wins}/${skilledD3.total} (${Math.round(skilledD3.clearRate * 100)}%, avg ${skilledD3.avgWinSec.toFixed(1)}s)`,
    );

    expect(noviceD1.clearRate).toBeGreaterThanOrEqual(0.75);
    expect(noviceD3.clearRate).toBeLessThanOrEqual(0.75);
    expect(noviceD3.clearRate).toBeLessThan(skilledD3.clearRate);

    expect(skilledD1.clearRate).toBeGreaterThanOrEqual(0.9);
    expect(skilledD2.clearRate).toBeGreaterThanOrEqual(0.9);
    expect(skilledD3.clearRate).toBeGreaterThanOrEqual(0.9);
    expect(skilledD1.avgWinSec).toBeGreaterThanOrEqual(15);
    expect(skilledD1.avgWinSec).toBeLessThanOrEqual(120);
  });
});
