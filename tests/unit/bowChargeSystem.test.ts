import { describe, expect, it } from 'vitest';
import {
  OVERDRAW_MAX_SPREAD_DEG,
  OVERDRAW_THRESHOLD_SEC,
  SWEET_SPOT_COYOTE_SEC,
  SWEET_SPOT_CRIT_BONUS,
  SWEET_SPOT_SPEED_MULTIPLIER,
  SWEET_SPOT_WINDOW_SEC,
  WEAK_RELEASE_DAMAGE_MULTIPLIER,
  WEAK_RELEASE_SPEED_MULTIPLIER,
  createBowChargeSystem,
} from '../../src/core/combat/BowChargeSystem';

describe('BowChargeSystem', () => {
  it('starts idle, returns null on release, and cancels cleanly', () => {
    const sys = createBowChargeSystem();
    expect(sys.getState().phase).toBe('idle');
    expect(sys.getState().isDrawing).toBe(false);
    expect(sys.getState().drawFrameIndex).toBe(0);
    expect(sys.release()).toBeNull();

    sys.beginDraw(0.55);
    sys.step(0.2);
    expect(sys.getState().isDrawing).toBe(true);
    sys.cancelDraw();
    expect(sys.getState().phase).toBe('idle');
    expect(sys.release()).toBeNull();
  });

  it('produces weak drop below 25% draw ratio', () => {
    const sys = createBowChargeSystem();
    sys.beginDraw(1.0);
    sys.step(0.24);
    const result = sys.release();

    expect(result).not.toBeNull();
    expect(result!.quality).toBe('weak');
    expect(result!.isWeakDrop).toBe(true);
    expect(result!.speedMultiplier).toBe(WEAK_RELEASE_SPEED_MULTIPLIER);
    expect(result!.damageMultiplier).toBe(WEAK_RELEASE_DAMAGE_MULTIPLIER);
    expect(result!.bonusCritChance).toBe(0);
    expect(result!.aimDeviationRad).toBe(0);
    expect(sys.getState().phase).toBe('idle');
  });

  it('scales normal release between 25% and 100% and settles into full_hold after sweet spot', () => {
    const sys = createBowChargeSystem();

    sys.beginDraw(1.0);
    sys.step(0.25);
    const atMin = sys.release();
    expect(atMin!.quality).toBe('normal');
    expect(atMin!.speedMultiplier).toBeCloseTo(0.45, 9);
    expect(atMin!.damageMultiplier).toBeCloseTo(0.5, 9);

    sys.beginDraw(1.0);
    sys.step(0.6);
    const mid = sys.release();
    expect(mid!.quality).toBe('normal');
    expect(mid!.speedMultiplier).toBeGreaterThan(0.45);
    expect(mid!.speedMultiplier).toBeLessThan(1.0);
    expect(mid!.damageMultiplier).toBeGreaterThan(0.5);
    expect(mid!.damageMultiplier).toBeLessThan(1.0);

    sys.beginDraw(0.55);
    sys.step(0.55); // enters sweet spot & full draw
    expect(sys.getState().phase).toBe('sweet_spot');
    sys.step(SWEET_SPOT_WINDOW_SEC + SWEET_SPOT_COYOTE_SEC + 0.01); // expires sweet spot + coyote
    expect(sys.getState().sweetSpotActive).toBe(false);
    expect(sys.getState().phase).toBe('full_hold');

    const held = sys.release();
    expect(held!.quality).toBe('normal');
    expect(held!.speedMultiplier).toBe(1.0);
    expect(held!.damageMultiplier).toBe(1.0);
    expect(held!.bonusCritChance).toBe(0);
  });

  it('triggers the 0.55s sweet spot window for willow (0.24s), hunter (0.55s), and bone (1.05s)', () => {
    for (const fullDrawTimeSec of [0.24, 0.55, 1.05]) {
      const sys = createBowChargeSystem();
      sys.beginDraw(fullDrawTimeSec);

      // Step to just over 92% entry threshold
      sys.step(fullDrawTimeSec * 0.93);
      const entered = sys.getState();
      expect(entered.sweetSpotActive).toBe(true);
      expect(entered.phase).toBe('sweet_spot');
      expect(entered.sweetSpotRemainingSec).toBeCloseTo(
        SWEET_SPOT_WINDOW_SEC,
        9,
      );

      const sweetRelease = sys.release();
      expect(sweetRelease!.quality).toBe('sweet_spot');
      expect(sweetRelease!.speedMultiplier).toBe(SWEET_SPOT_SPEED_MULTIPLIER);
      expect(sweetRelease!.damageMultiplier).toBe(1.0);
      expect(sweetRelease!.bonusCritChance).toBe(SWEET_SPOT_CRIT_BONUS);
      expect(sweetRelease!.aimDeviationRad).toBe(0);

      // Verify window closes after 0.55s
      sys.beginDraw(fullDrawTimeSec);
      sys.step(fullDrawTimeSec * 0.93);
      sys.step(SWEET_SPOT_WINDOW_SEC);
      expect(sys.getState().sweetSpotActive).toBe(false);
    }
  });

  it('applies deterministic overdraw spread and caps at 14.0 deg after 3.4s full hold', () => {
    const runOverdraw = () => {
      const sys = createBowChargeSystem();
      sys.beginDraw(0.55);
      sys.step(0.55);
      sys.step(OVERDRAW_THRESHOLD_SEC);
      const atThreshold = sys.getState();
      expect(atThreshold.phase).toBe('full_hold');
      expect(atThreshold.overdrawSpreadDeg).toBe(0);

      sys.step(1.0);
      const atOneSec = sys.getState();
      expect(atOneSec.phase).toBe('overdraw');
      expect(atOneSec.overdrawSpreadDeg).toBeCloseTo(3.5, 9);
      const maxRadOneSec = (3.5 * Math.PI) / 180;
      expect(Math.abs(atOneSec.tremorAngleRad)).toBeLessThanOrEqual(
        maxRadOneSec + 1e-12,
      );

      sys.step(9.0); // total 10s overdraw
      const capped = sys.getState();
      expect(capped.overdrawSpreadDeg).toBe(OVERDRAW_MAX_SPREAD_DEG);

      const tremor = capped.tremorAngleRad;
      const released = sys.release();
      expect(released!.quality).toBe('overdraw');
      expect(released!.aimDeviationRad).toBe(tremor);
      return tremor;
    };

    expect(runOverdraw()).toBe(runOverdraw());
  });

  it('maps drawFrameIndex across 0 -> 1 -> 2 -> 3 thresholds and rejects invalid inputs', () => {
    const sys = createBowChargeSystem();
    expect(sys.getState().drawFrameIndex).toBe(0);

    sys.beginDraw(1.0);
    sys.step(0.1);
    expect(sys.getState().drawFrameIndex).toBe(0);
    sys.step(0.2); // 0.30
    expect(sys.getState().drawFrameIndex).toBe(1);
    sys.step(0.35); // 0.65
    expect(sys.getState().drawFrameIndex).toBe(2);
    sys.step(0.3); // 0.95
    expect(sys.getState().drawFrameIndex).toBe(3);

    expect(() => sys.beginDraw(0)).toThrow();
    expect(() => sys.beginDraw(-1)).toThrow();
    expect(() => sys.beginDraw(Number.NaN)).toThrow();
    expect(() => sys.step(0)).toThrow();
    expect(() => sys.step(-0.1)).toThrow();
    expect(() => sys.step(Number.POSITIVE_INFINITY)).toThrow();
  });
});
