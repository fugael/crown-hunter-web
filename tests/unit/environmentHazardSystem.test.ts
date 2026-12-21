import { describe, expect, it } from 'vitest';
import {
  CRACKED_ROCK_DAMAGE,
  DEFAULT_WIND_CALM_DURATION_SEC,
  DEFAULT_WIND_GUST_DURATION_SEC,
  DEFAULT_WIND_TELEGRAPH_SEC,
  LANTERN_EXPLOSION_DAMAGE,
  LANTERN_FOG_CLEAR_SEC,
  LANTERN_STUN_SEC,
  createEnvironmentHazardSystem,
} from '../../src/core/combat/EnvironmentHazardSystem';
import { createSeededRng } from '../../src/core/rng/SeededRng';

describe('EnvironmentHazardSystem', () => {
  it('stays disabled when windEnabled is false and runs deterministic cycle when enabled', () => {
    const disabled = createEnvironmentHazardSystem({
      windEnabled: false,
      rng: createSeededRng(1),
    });
    expect(disabled.getWindState().phase).toBe('disabled');
    expect(disabled.step(10).currentForce).toBe(0);

    const runCycle = () => {
      const sys = createEnvironmentHazardSystem({
        windEnabled: true,
        rng: createSeededRng(2026),
      });
      expect(sys.getWindState().phase).toBe('calm');

      const telegraph = sys.step(DEFAULT_WIND_CALM_DURATION_SEC);
      expect(telegraph.phase).toBe('telegraph');
      expect(Math.abs(telegraph.upcomingDirection)).toBe(1);

      const gust = sys.step(DEFAULT_WIND_TELEGRAPH_SEC);
      expect(gust.phase).toBe('gust');
      expect(Math.sign(gust.currentForce)).toBe(gust.upcomingDirection);

      const calmAgain = sys.step(DEFAULT_WIND_GUST_DURATION_SEC);
      expect(calmAgain.phase).toBe('calm');
      expect(calmAgain.currentForce).toBe(0);

      return gust.upcomingDirection;
    };

    expect(runCycle()).toBe(runCycle());
  });

  it('triggers lantern explosion once, damages/stuns within 3.5m, and clears fog for 4.0s', () => {
    const sys = createEnvironmentHazardSystem({
      windEnabled: false,
      rng: createSeededRng(5),
      hazards: [{ id: 1, kind: 'lantern', x: 10, y: 5, hitRadius: 0.6 }],
    });

    const targets = [
      { id: 1, active: true, x: 11, y: 5 },
      { id: 2, active: true, x: 13.4, y: 5 },
      { id: 3, active: true, x: 15, y: 5 },
    ];

    const triggered = sys.tryTriggerHazardBySegment(
      { x: 9, y: 5 },
      { x: 11, y: 5 },
      targets,
    );
    expect(triggered).not.toBeNull();
    expect(triggered!.kind).toBe('lantern');
    expect(triggered!.fogClearDurationSec).toBe(LANTERN_FOG_CLEAR_SEC);
    expect(triggered!.affectedTargets).toEqual([
      {
        targetId: 1,
        damage: LANTERN_EXPLOSION_DAMAGE,
        stunSec: LANTERN_STUN_SEC,
        breaksFrontArmor: false,
      },
      {
        targetId: 2,
        damage: LANTERN_EXPLOSION_DAMAGE,
        stunSec: LANTERN_STUN_SEC,
        breaksFrontArmor: false,
      },
    ]);
    expect(sys.getFogClearRemainingSec()).toBe(LANTERN_FOG_CLEAR_SEC);

    // Cannot trigger twice
    expect(
      sys.tryTriggerHazardBySegment({ x: 9, y: 5 }, { x: 11, y: 5 }, targets),
    ).toBeNull();

    sys.step(4.0);
    expect(sys.getFogClearRemainingSec()).toBe(0);
  });

  it('triggers cracked rockfall only below the rock band and breaks front armor', () => {
    const sys = createEnvironmentHazardSystem({
      windEnabled: false,
      rng: createSeededRng(9),
      hazards: [{ id: 2, kind: 'cracked_rock', x: 10, y: 8, hitRadius: 0.8 }],
    });

    const targets = [
      { id: 1, active: true, x: 10.5, y: 4 }, // under rock
      { id: 2, active: true, x: 10.5, y: 10 }, // above rock
      { id: 3, active: true, x: 13.0, y: 4 }, // outside half-width 2.2
    ];

    const result = sys.tryTriggerHazardBySegment(
      { x: 8, y: 8 },
      { x: 12, y: 8 },
      targets,
    );
    expect(result).not.toBeNull();
    expect(result!.kind).toBe('cracked_rock');
    expect(result!.fogClearDurationSec).toBe(0);
    expect(result!.affectedTargets).toEqual([
      {
        targetId: 1,
        damage: CRACKED_ROCK_DAMAGE,
        stunSec: 1.5,
        breaksFrontArmor: true,
      },
    ]);
  });
});
