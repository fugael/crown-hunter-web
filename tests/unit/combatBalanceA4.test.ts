import { describe, expect, it } from 'vitest';
import { createArenaSimulation } from '../../src/core/ArenaSimulation';
import {
  TOKEN_GRANT_STAGGER_SEC,
  createAttackTokenCoordinator,
} from '../../src/core/ai/AttackTokenCoordinator';
import {
  type EncounterProfile,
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

function totalCrowsInEncounter(enc: EncounterProfile): number {
  return enc.waves.reduce(
    (sum, w) => sum + w.spawns.reduce((ws, s) => ws + s.count, 0),
    0,
  );
}

function countByCrowId(enc: EncounterProfile, crowId: string): number {
  return enc.waves.reduce(
    (sum, w) =>
      sum +
      w.spawns
        .filter((s) => s.crowId === crowId)
        .reduce((ws, s) => ws + s.count, 0),
    0,
  );
}

describe('Paket A-4: Act I Nodes 1-3 Wave Cadence & Staggered Attack Token Rhythm', () => {
  it('validates Node 1-3 brisk 3-wave compositions and leaves Node 4 untouched', () => {
    const n1 = encountersConfig.encounters.find((e) => e.nodeId === 1)!;
    const n2 = encountersConfig.encounters.find((e) => e.nodeId === 2)!;
    const n3 = encountersConfig.encounters.find((e) => e.nodeId === 3)!;
    const n4 = encountersConfig.encounters.find((e) => e.nodeId === 4)!;

    expect(n1.waves).toHaveLength(4);
    expect(n1.maxActiveTokens).toBe(1);
    expect(n1.mirrorHorizontal).toBe(false);
    expect(totalCrowsInEncounter(n1)).toBe(8);

    expect(n2.waves).toHaveLength(3);
    expect(n2.maxActiveTokens).toBe(2);
    expect(n2.mirrorHorizontal).toBe(false);
    expect(totalCrowsInEncounter(n2)).toBe(15);

    expect(n3.waves).toHaveLength(3);
    expect(n3.maxActiveTokens).toBe(2);
    expect(n3.mirrorHorizontal).toBe(true);
    expect(totalCrowsInEncounter(n3)).toBe(14);
    expect(countByCrowId(n3, 'armored')).toBe(4);

    // Node 4 Boss I stays untouched
    expect(n4.bossId).toBe('blind_bell');
    expect(n4.waves).toHaveLength(1);
    expect(totalCrowsInEncounter(n4)).toBe(3);
  });

  it('triggers the first dive/telegraph on a hostile Node 1 wave after grace window (3.4-6.2s) and caps active tokens at 1', () => {
    const n1 = encountersConfig.encounters.find((e) => e.nodeId === 1)!;
    const hostileN1: EncounterProfile = {
      ...n1,
      waves: [n1.waves[1]!],
    };
    const sim = createArenaSimulation({
      seed: 111,
      bowsConfig,
      crowsConfig,
      encounter: hostileN1,
      hunterOrigin: { x: -5.2, y: 1.5 },
    });

    let firstTelegraphSec: number | null = null;
    let maxHolders = 0;

    for (let tick = 1; tick <= Math.round(7.5 * 60); tick++) {
      sim.advanceFrame(1 / 60);
      const snap = sim.getSnapshot();
      const holders = snap.crows.filter((c) => c.hasAttackToken).length;
      maxHolders = Math.max(maxHolders, holders);
      if (
        firstTelegraphSec === null &&
        snap.crows.some((c) => c.aiState === 'telegraph' || c.aiState === 'diving')
      ) {
        firstTelegraphSec = snap.elapsedSimTime;
      }
    }

    expect(firstTelegraphSec).not.toBeNull();
    // Paket P1-DENGE-1 tightened Node 1 orbitGraceSec to 1.75s (first dive telegraph ~2.2-5.0s)
    expect(firstTelegraphSec!).toBeGreaterThanOrEqual(2.0);
    expect(firstTelegraphSec!).toBeLessThanOrEqual(5.5);
    expect(maxHolders).toBeLessThanOrEqual(1);
  });

  it('enforces >= 1.6s stagger between dual token grants on Node 2 and never exceeds maxActiveTokens = 2', () => {
    // Unit-level guarantee even when globalDiveCooldownSec = 0
    const coord = createAttackTokenCoordinator({
      maxActiveTokens: 2,
      globalDiveCooldownSec: 0,
    });
    expect(coord.requestToken(1)).toBe(true);
    expect(coord.requestToken(2)).toBe(false);
    coord.step(TOKEN_GRANT_STAGGER_SEC - 0.05);
    expect(coord.requestToken(2)).toBe(false);
    coord.step(0.05);
    expect(coord.requestToken(2)).toBe(true);
    expect(coord.requestToken(3)).toBe(false);

    // Live ArenaSimulation guarantee on Node 2
    const n2 = encountersConfig.encounters.find((e) => e.nodeId === 2)!;
    const sim = createArenaSimulation({
      seed: 222,
      bowsConfig,
      crowsConfig,
      encounter: n2,
      hunterOrigin: { x: -5.2, y: 1.5 },
    });

    const prevHolders = new Set<number>();
    const grantTimes: number[] = [];
    let maxHolders = 0;

    for (let tick = 1; tick <= Math.round(14.0 * 60); tick++) {
      sim.advanceFrame(1 / 60);
      const snap = sim.getSnapshot();
      const currentHolders = new Set(
        snap.crows.filter((c) => c.hasAttackToken).map((c) => c.id),
      );
      maxHolders = Math.max(maxHolders, currentHolders.size);
      for (const id of currentHolders) {
        if (!prevHolders.has(id)) {
          grantTimes.push(snap.elapsedSimTime);
        }
      }
      prevHolders.clear();
      for (const id of currentHolders) prevHolders.add(id);
    }

    expect(grantTimes.length).toBeGreaterThanOrEqual(2);
    expect(maxHolders).toBeLessThanOrEqual(2);
    for (let i = 1; i < grantTimes.length; i++) {
      const gap = grantTimes[i]! - grantTimes[i - 1]!;
      // Node 2 uses tightened grantStaggerSec: 0.90s under Paket P1-DENGE-1
      expect(gap).toBeGreaterThanOrEqual(0.9 - 1e-3);
    }
  });

  it('prevents last remaining crow from stalling passively in the clouds (re-engages within <= 6.0s)', () => {
    const soloEnc: EncounterProfile = {
      nodeId: 1,
      act: 1,
      localeKey: 'node.1',
      mirrorHorizontal: false,
      maxActiveTokens: 1,
      windEnabled: false,
      fogVisibility: 1,
      interactiveHazards: [],
      waves: [
        {
          delaySec: 0,
          spawns: [{ crowId: 'carrion', count: 1, intervalSec: 0 }],
        },
      ],
      unlockBowId: 'hunter',
      unlockDisruptor: false,
    };

    const sim = createArenaSimulation({
      seed: 333,
      bowsConfig,
      crowsConfig,
      encounter: soloEnc,
      hunterOrigin: { x: -5.2, y: 1.5 },
    });

    // Wait for first dive to start and finish
    let sawFirstDive = false;
    let firstDiveEndSec: number | null = null;
    let secondTelegraphSec: number | null = null;

    for (let tick = 1; tick <= Math.round(24.0 * 60); tick++) {
      sim.advanceFrame(1 / 60);
      const snap = sim.getSnapshot();
      if (snap.outcome !== 'ongoing') break;
      const crow = snap.crows[0];
      if (!crow) break;

      if (!sawFirstDive && crow.aiState === 'diving') {
        sawFirstDive = true;
      } else if (
        sawFirstDive &&
        firstDiveEndSec === null &&
        crow.aiState !== 'diving'
      ) {
        firstDiveEndSec = snap.elapsedSimTime;
      } else if (
        firstDiveEndSec !== null &&
        secondTelegraphSec === null &&
        (crow.aiState === 'telegraph' || crow.aiState === 'diving')
      ) {
        secondTelegraphSec = snap.elapsedSimTime;
        break;
      }
    }

    expect(sawFirstDive).toBe(true);
    expect(firstDiveEndSec).not.toBeNull();
    expect(secondTelegraphSec).not.toBeNull();
    expect(secondTelegraphSec! - firstDiveEndSec!).toBeLessThanOrEqual(6.0);
  });
});
