import { describe, expect, it } from 'vitest';
import {
  SHRIEKER_BUFF_DURATION_SEC,
  SHRIEKER_CRY_INTERVAL_SEC,
  SHRIEKER_SWARM_SPEED_MULTIPLIER,
  THIEF_ESCAPE_DURATION_SEC,
  createSpecialCrowBehaviors,
} from '../../src/core/ai/SpecialCrowBehaviors';

describe('SpecialCrowBehaviors', () => {
  it('triggers shrieker cry every 6.0s for 1.25x buff and pauses when silenced', () => {
    const sys = createSpecialCrowBehaviors();
    sys.registerShrieker(10);

    // Silenced (not in activeUnsilencedIds) -> timer does not progress
    expect(sys.stepShriekers(10.0, new Set())).toEqual([]);
    expect(sys.getSnapshot().swarmSpeedMultiplier).toBe(1.0);

    // Unsilenced -> advances toward 6.0s
    expect(sys.stepShriekers(3.0, new Set([10]))).toEqual([]);
    const events = sys.stepShriekers(
      SHRIEKER_CRY_INTERVAL_SEC - 3.0,
      new Set([10]),
    );
    expect(events).toEqual([
      {
        shriekerId: 10,
        buffDurationSec: SHRIEKER_BUFF_DURATION_SEC,
        speedMultiplier: SHRIEKER_SWARM_SPEED_MULTIPLIER,
      },
    ]);
    expect(sys.getSnapshot().swarmSpeedMultiplier).toBe(1.25);

    sys.stepShriekers(SHRIEKER_BUFF_DURATION_SEC, new Set());
    expect(sys.getSnapshot().swarmSpeedMultiplier).toBe(1.0);
  });

  it('recovers stolen item when thief is killed before 3.5s, otherwise escapes', () => {
    const sys = createSpecialCrowBehaviors();

    sys.triggerThiefSteal(20, 'relic', 'tarred-arrowhead');
    sys.stepThiefEscapes(1.0);
    const recovered = sys.onThiefKilled(20);
    expect(recovered).not.toBeNull();
    expect(recovered!.stolenType).toBe('relic');
    expect(recovered!.stolenRelicId).toBe('tarred-arrowhead');
    expect(recovered!.escaped).toBe(false);

    sys.triggerThiefSteal(21, 'steel_arrow');
    expect(sys.stepThiefEscapes(2.0)).toEqual([]);
    const escaped = sys.stepThiefEscapes(THIEF_ESCAPE_DURATION_SEC - 2.0);
    expect(escaped).toHaveLength(1);
    expect(escaped[0]!.thiefId).toBe(21);
    expect(escaped[0]!.escaped).toBe(true);
    expect(sys.onThiefKilled(21)).toBeNull();
  });
});
