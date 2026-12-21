import { describe, expect, it } from 'vitest';
import {
  createSeededRng,
  createSeededRngFromState,
} from '../../src/core/rng/SeededRng';

describe('SeededRng', () => {
  it('produces identical first 100 outputs for the same seed and diverges for different seeds', () => {
    const a = createSeededRng(1337);
    const b = createSeededRng(1337);
    const c = createSeededRng(4242);

    const seqA = Array.from({ length: 100 }, () => a.next());
    const seqB = Array.from({ length: 100 }, () => b.next());
    const seqC = Array.from({ length: 100 }, () => c.next());

    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
  });

  it('keeps next() in [0, 1), nextRange in [min, max), and nextInt within integer bounds', () => {
    const rng = createSeededRng(987654321);

    for (let i = 0; i < 1000; i++) {
      const value = rng.next();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);

      const ranged = rng.nextRange(-5.5, 12.25);
      expect(ranged).toBeGreaterThanOrEqual(-5.5);
      expect(ranged).toBeLessThan(12.25);

      const intVal = rng.nextInt(-3, 7);
      expect(Number.isInteger(intVal)).toBe(true);
      expect(intVal).toBeGreaterThanOrEqual(-3);
      expect(intVal).toBeLessThanOrEqual(7);
    }
  });

  it('handles chance(), pick(), and rejects invalid ranges/empty arrays', () => {
    const rng = createSeededRng(77);

    expect(rng.chance(0)).toBe(false);
    expect(rng.chance(-0.5)).toBe(false);
    expect(rng.chance(1)).toBe(true);
    expect(rng.chance(1.5)).toBe(true);

    const items = ['hunter', 'willow', 'bone'] as const;
    for (let i = 0; i < 50; i++) {
      expect(items).toContain(rng.pick(items));
    }

    expect(() => rng.nextRange(10, 5)).toThrow();
    expect(() => rng.nextInt(5, 2)).toThrow();
    expect(() => rng.nextInt(1.5, 3)).toThrow();
    expect(() => rng.nextInt(1, 3.2)).toThrow();
    expect(() => rng.pick([])).toThrow();
  });

  it('preserves remaining sequence across getState()/createSeededRngFromState() and clone()', () => {
    const primary = createSeededRng(2026);
    for (let i = 0; i < 15; i++) {
      primary.next();
    }

    const savedState = primary.getState();
    const restored = createSeededRngFromState(savedState);
    const cloned = primary.clone();

    const expected = Array.from({ length: 50 }, () => primary.next());
    const fromRestored = Array.from({ length: 50 }, () => restored.next());
    const fromClone = Array.from({ length: 50 }, () => cloned.next());

    expect(fromRestored).toEqual(expected);
    expect(fromClone).toEqual(expected);
  });
});
