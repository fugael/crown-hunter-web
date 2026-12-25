import { describe, expect, it } from 'vitest';
import { computeNodePacingProfile } from '../../src/core/ArenaSimulation';
import {
  type EncounterProfile,
  parseEncountersConfig,
} from '../../src/core/schemas/gameDataSchemas';
import encountersRaw from '../../src/data/encounters.json';

const encountersConfig = parseEncountersConfig(encountersRaw);

function countCrow(enc: EncounterProfile, crowId: string): number {
  return enc.waves.reduce(
    (sum, w) =>
      sum +
      w.spawns
        .filter((s) => s.crowId === crowId)
        .reduce((ws, s) => ws + s.count, 0),
    0,
  );
}

describe('Difficulty Curve Escalation Ladder (D1 -> D2 -> D3 -> D4)', () => {
  it('strictly escalates threat timing and wind force from Node 1 to Node 3', () => {
    const p1 = computeNodePacingProfile(1);
    const p2 = computeNodePacingProfile(2);
    const p3 = computeNodePacingProfile(3);

    expect(p1.orbitGraceSec).toBeGreaterThan(p2.orbitGraceSec);
    expect(p2.orbitGraceSec).toBeGreaterThan(p3.orbitGraceSec);

    expect(p1.telegraphSec).toBeGreaterThan(p2.telegraphSec);
    expect(p2.telegraphSec).toBeGreaterThan(p3.telegraphSec);

    expect(p1.diveDurationSec).toBeGreaterThan(p2.diveDurationSec);
    expect(p2.diveDurationSec).toBeGreaterThan(p3.diveDurationSec);

    expect(p1.globalCooldownSec).toBeGreaterThan(p2.globalCooldownSec);
    expect(p2.globalCooldownSec).toBeGreaterThan(p3.globalCooldownSec);

    expect(p1.grantStaggerSec).toBeGreaterThan(p2.grantStaggerSec);
    expect(p2.grantStaggerSec).toBeGreaterThan(p3.grantStaggerSec);

    expect(p1.windGustForce).toBeLessThan(p2.windGustForce);
    expect(p2.windGustForce).toBeLessThan(p3.windGustForce);
  });

  it('keeps Node 1 strict wave gating (0 remaining) and allows overlapped pressure on D2-D3', () => {
    expect(computeNodePacingProfile(1).maxRemainingToAdvanceWave).toBe(0);
    expect(computeNodePacingProfile(2).maxRemainingToAdvanceWave).toBe(1);
    expect(computeNodePacingProfile(3).maxRemainingToAdvanceWave).toBe(1);
  });

  it('introduces Thieves on Node 2 and Carrier on Node 3 while leaving Node 1 and Node 4 intact', () => {
    const n1 = encountersConfig.encounters.find((e) => e.nodeId === 1)!;
    const n2 = encountersConfig.encounters.find((e) => e.nodeId === 2)!;
    const n3 = encountersConfig.encounters.find((e) => e.nodeId === 3)!;
    const n4 = encountersConfig.encounters.find((e) => e.nodeId === 4)!;

    // Node 1 tutorial intact
    expect(n1.waves).toHaveLength(4);
    expect(countCrow(n1, 'thief')).toBe(0);
    expect(countCrow(n1, 'carrier')).toBe(0);

    // Node 2 introduces Thieves & active Shriekers
    expect(countCrow(n2, 'thief')).toBeGreaterThanOrEqual(2);
    expect(countCrow(n2, 'shrieker')).toBeGreaterThanOrEqual(3);

    // Node 3 keeps Armored Ravens and adds Carrier + Thief
    expect(countCrow(n3, 'armored')).toBe(4);
    expect(countCrow(n3, 'carrier')).toBeGreaterThanOrEqual(1);
    expect(countCrow(n3, 'thief')).toBeGreaterThanOrEqual(1);

    // Node 4 Boss I untouched
    expect(n4.bossId).toBe('blind_bell');
    expect(n4.waves).toHaveLength(1);
  });
});
