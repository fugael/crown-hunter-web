import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FOCUS_MAX_DURATION_SEC,
  FOCUS_SLOW_MO_SCALE,
  LAST_BREATH_FOCUS_BONUS_MULTIPLIER,
  PARRY_ARROW_REFUND_COUNT,
  PARRY_DAMAGE_MULTIPLIER,
  PARRY_DISRUPTOR_COOLDOWN_REDUCTION_SEC,
  PARRY_HIT_STOP_SEC,
  PARRY_NEGATIVE_FLASH_FRAMES,
  createParryAndFocusSystem,
} from '../../src/core/combat/ParryAndFocusSystem';

describe('ParryAndFocusSystem', () => {
  it('manages focus activation threshold, drain, recharge, and recommendedTimeScale', () => {
    const sys = createParryAndFocusSystem();
    expect(sys.getState().focusRatio).toBe(1);
    expect(sys.getState().recommendedTimeScale).toBe(1.0);

    expect(sys.beginFocus()).toBe(true);
    expect(sys.getState().recommendedTimeScale).toBe(FOCUS_SLOW_MO_SCALE);

    sys.step(1.8); // leaves 0.3s (< 25% of 2.1s)
    sys.endFocus();
    expect(sys.getState().recommendedTimeScale).toBe(1.0);
    expect(sys.beginFocus()).toBe(false);

    sys.step(1.0); // recharges by 0.45s -> 0.75s (> 25%)
    expect(sys.beginFocus()).toBe(true);
    sys.step(1.0); // drains to 0 and deactivates
    expect(sys.getState().focusActive).toBe(false);
    expect(sys.getState().focusRemainingSec).toBe(0);
    expect(sys.getState().recommendedTimeScale).toBe(1.0);
  });

  it('applies +20% focus max bonus during Last Breath', () => {
    const sys = createParryAndFocusSystem();
    sys.setLastBreathBonus(true);
    expect(sys.getState().focusMaxSec).toBeCloseTo(
      DEFAULT_FOCUS_MAX_DURATION_SEC * LAST_BREATH_FOCUS_BONUS_MULTIPLIER,
      9,
    );

    sys.setLastBreathBonus(false);
    expect(sys.getState().focusMaxSec).toBe(DEFAULT_FOCUS_MAX_DURATION_SEC);
    expect(sys.getState().focusRemainingSec).toBeLessThanOrEqual(
      DEFAULT_FOCUS_MAX_DURATION_SEC,
    );
  });

  it('triggers parry within 0.40s window with hit-stop and negative flash frames', () => {
    const sys = createParryAndFocusSystem();

    // Outside window
    const missed = sys.evaluateParryShot([
      { threatId: 1, timeToImpactSec: 0.45 },
    ]);
    expect(missed.triggered).toBe(false);
    expect(missed.isParryShot).toBe(false);
    expect(missed.damageMultiplier).toBe(1);

    // Multiple threats -> picks closest valid
    const hit = sys.evaluateParryShot([
      { threatId: 5, timeToImpactSec: 0.28 },
      { threatId: 2, timeToImpactSec: 0.14 },
      { threatId: 9, timeToImpactSec: -0.1 },
    ]);
    expect(hit.triggered).toBe(true);
    expect(hit.threatId).toBe(2);
    expect(hit.isParryShot).toBe(true);
    expect(hit.damageMultiplier).toBe(PARRY_DAMAGE_MULTIPLIER);
    expect(hit.hitStopSec).toBe(PARRY_HIT_STOP_SEC);
    expect(hit.negativeFlashFrames).toBe(PARRY_NEGATIVE_FLASH_FRAMES);
    expect(hit.disruptorCooldownReductionSec).toBe(
      PARRY_DISRUPTOR_COOLDOWN_REDUCTION_SEC,
    );
    expect(hit.arrowRefundCount).toBe(PARRY_ARROW_REFUND_COUNT);

    expect(sys.getState().recommendedTimeScale).toBe(0);
    expect(sys.getState().negativeFlashFramesRemaining).toBe(2);

    sys.step(0.03);
    expect(sys.getState().recommendedTimeScale).toBe(0);
    expect(sys.getState().negativeFlashFramesRemaining).toBe(1);

    sys.step(0.03);
    expect(sys.getState().recommendedTimeScale).toBe(1.0);
    expect(sys.getState().negativeFlashFramesRemaining).toBe(0);
  });
});
