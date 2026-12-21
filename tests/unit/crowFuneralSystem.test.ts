import { describe, expect, it } from 'vitest';
import {
  FUNERAL_DURATION_SEC,
  FUNERAL_MAX_GATHERERS,
  FUNERAL_VULNERABILITY_DAMAGE_MULT,
  createCrowFuneralSystem,
} from '../../src/core/ai/CrowFuneralSystem';

describe('CrowFuneralSystem', () => {
  it('gathers up to 3 closest eligible orbit crows within 4.5m and skips tokenized/far crows', () => {
    const sys = createCrowFuneralSystem();
    const site = sys.registerDeathSite(10, 5, [
      { id: 1, x: 11, y: 5, aiState: 'orbit', hasAttackToken: false }, // 1m
      { id: 2, x: 12, y: 5, aiState: 'orbit', hasAttackToken: true }, // tokenized -> skip
      { id: 3, x: 12.5, y: 5, aiState: 'orbit', hasAttackToken: false }, // 2.5m
      { id: 4, x: 13.5, y: 5, aiState: 'orbit', hasAttackToken: false }, // 3.5m
      { id: 5, x: 14.2, y: 5, aiState: 'orbit', hasAttackToken: false }, // 4.2m (4th -> over cap)
      { id: 6, x: 16, y: 5, aiState: 'orbit', hasAttackToken: false }, // 6m (>4.5m)
    ]);

    expect(site.gatheredCrowIds).toHaveLength(FUNERAL_MAX_GATHERERS);
    expect(site.gatheredCrowIds).toEqual([1, 3, 4]);
    expect(sys.isCrowAtFuneral(1)).toBe(true);
    expect(sys.isCrowAtFuneral(5)).toBe(false);
    expect(sys.getDamageMultiplierForCrow(1)).toBe(
      FUNERAL_VULNERABILITY_DAMAGE_MULT,
    );
    expect(sys.getDamageMultiplierForCrow(5)).toBe(1.0);
  });

  it('disperses immediately when a gathering crow is disrupted and expires after 3.2s', () => {
    const sys = createCrowFuneralSystem();
    sys.registerDeathSite(0, 0, [
      { id: 10, x: 1, y: 0, aiState: 'orbit', hasAttackToken: false },
      { id: 11, x: 2, y: 0, aiState: 'orbit', hasAttackToken: false },
    ]);

    expect(sys.disruptSiteByCrow(10)).toBe(true);
    expect(sys.isCrowAtFuneral(11)).toBe(false);
    expect(sys.getActiveSites()).toEqual([]);

    sys.registerDeathSite(0, 0, [
      { id: 12, x: 1, y: 0, aiState: 'orbit', hasAttackToken: false },
    ]);
    expect(sys.step(FUNERAL_DURATION_SEC - 0.5)).toHaveLength(1);
    expect(sys.step(0.5)).toEqual([]);
  });
});
