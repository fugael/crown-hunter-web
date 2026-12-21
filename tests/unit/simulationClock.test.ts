import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FIXED_DT,
  DEFAULT_MAX_FRAME_DELTA,
  DEFAULT_MAX_STEPS_PER_FRAME,
  createSimulationClock,
} from '../../src/core/SimulationClock';

describe('SimulationClock', () => {
  it('produces identical 60 ticks and ~1.0s elapsed time across different frame cadences', () => {
    const runCadence = (deltas: number[]) => {
      const clock = createSimulationClock();
      let steps = 0;
      for (const dt of deltas) {
        clock.advance(dt, () => {
          steps += 1;
        });
      }
      return {
        steps,
        ticks: clock.getTickCount(),
        elapsed: clock.getElapsedSimTime(),
        alpha: clock.getAlpha(),
      };
    };

    const at60 = runCadence(Array.from({ length: 60 }, () => 1 / 60));
    const at30 = runCadence(Array.from({ length: 30 }, () => 1 / 30));
    const at120 = runCadence(Array.from({ length: 120 }, () => 1 / 120));
    const irregular = runCadence([
      0.004, 0.011, 0.032, 0.009, 0.019, 0.025, 0.05, 0.017, 0.008, 0.025,
      0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05,
      0.05, 0.05, 0.05, 0.05, 0.05, 0.05,
    ]);

    for (const result of [at60, at30, at120, irregular]) {
      expect(result.steps).toBe(60);
      expect(result.ticks).toBe(60);
      expect(result.elapsed).toBeCloseTo(1.0, 9);
      expect(result.alpha).toBeGreaterThanOrEqual(0);
      expect(result.alpha).toBeLessThan(1);
    }
  });

  it('guards against spiral of death with maxStepsPerFrame and keeps alpha in [0, 1)', () => {
    const clock = createSimulationClock();
    const ticks: number[] = [];

    const result = clock.advance(5.0, (dt, tick) => {
      expect(dt).toBe(DEFAULT_FIXED_DT);
      ticks.push(tick);
    });

    expect(result.stepsExecuted).toBe(DEFAULT_MAX_STEPS_PER_FRAME);
    expect(result.clampedDeltaSec).toBe(DEFAULT_MAX_FRAME_DELTA);
    expect(result.droppedAccumulator).toBe(true);
    expect(result.alpha).toBeGreaterThanOrEqual(0);
    expect(result.alpha).toBeLessThan(1);
    expect(ticks).toEqual([1, 2, 3, 4, 5]);
  });

  it('supports timeScale 0 (pause/hit-stop), 0.4 (slow-mo), and 1.0 (normal)', () => {
    const clock = createSimulationClock();
    let steps = 0;

    clock.setTimeScale(0);
    const paused = clock.advance(0.1, () => {
      steps += 1;
    });
    expect(paused.stepsExecuted).toBe(0);
    expect(paused.clampedDeltaSec).toBe(0);
    expect(steps).toBe(0);

    clock.setTimeScale(0.4);
    const slowMo = clock.advance(0.1, () => {
      steps += 1;
    });
    expect(slowMo.clampedDeltaSec).toBeCloseTo(0.04, 9);
    expect(slowMo.stepsExecuted).toBe(2);

    clock.setTimeScale(1);
    const normal = clock.advance(0.1, () => {
      steps += 1;
    });
    expect(normal.clampedDeltaSec).toBeCloseTo(0.1, 9);
    expect(steps).toBeGreaterThan(2);

    expect(() => clock.setTimeScale(-0.1)).toThrow();
    expect(() => clock.setTimeScale(Number.NaN)).toThrow();
    expect(() => clock.setTimeScale(Number.POSITIVE_INFINITY)).toThrow();
  });

  it('ignores non-positive deltas, throws on non-finite deltas, validates options, and resets cleanly', () => {
    const clock = createSimulationClock({ initialTimeScale: 0.5 });

    expect(clock.advance(0, () => {}).stepsExecuted).toBe(0);
    expect(clock.advance(-0.2, () => {}).stepsExecuted).toBe(0);
    expect(() => clock.advance(Number.NaN, () => {})).toThrow();
    expect(() => clock.advance(Number.POSITIVE_INFINITY, () => {})).toThrow();

    clock.setTimeScale(1);
    clock.advance(0.1, () => {});
    expect(clock.getTickCount()).toBeGreaterThan(0);

    clock.reset();
    expect(clock.getTickCount()).toBe(0);
    expect(clock.getElapsedSimTime()).toBe(0);
    expect(clock.getAccumulator()).toBe(0);
    expect(clock.getAlpha()).toBe(0);
    expect(clock.getTimeScale()).toBe(0.5);

    expect(() => createSimulationClock({ fixedDt: 0 })).toThrow();
    expect(() => createSimulationClock({ maxFrameDelta: -1 })).toThrow();
    expect(() => createSimulationClock({ maxStepsPerFrame: 0 })).toThrow();
    expect(() => createSimulationClock({ maxStepsPerFrame: 2.5 })).toThrow();
    expect(() => createSimulationClock({ initialTimeScale: -1 })).toThrow();
  });
});
