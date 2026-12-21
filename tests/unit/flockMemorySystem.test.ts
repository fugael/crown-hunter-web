import { describe, expect, it } from 'vitest';
import {
  FLOCK_MEMORY_WINDOW_SIZE,
  MAX_FEINT_BONUS,
  MAX_SPEED_ADAPT_BONUS,
  createFlockMemorySystem,
} from '../../src/core/ai/FlockMemorySystem';

describe('FlockMemorySystem', () => {
  it('stays inactive below 8 samples and activates full adaptation at high headshot/bone/high-alt rates', () => {
    const sys = createFlockMemorySystem();

    for (let i = 0; i < 7; i++) {
      sys.recordShot({
        bowId: 'bone',
        hit: true,
        wasHeadshot: true,
        aimAltitudeBand: 'high',
      });
    }
    expect(sys.getAdaptationProfile().adaptationActive).toBe(false);
    expect(sys.getAdaptationProfile().extraFeintChance).toBe(0);

    for (let i = 0; i < 3; i++) {
      sys.recordShot({
        bowId: 'bone',
        hit: true,
        wasHeadshot: true,
        aimAltitudeBand: 'high',
      });
    }

    const adapted = sys.getAdaptationProfile();
    expect(adapted.adaptationActive).toBe(true);
    expect(adapted.extraFeintChance).toBe(MAX_FEINT_BONUS);
    expect(adapted.diveSpeedBonusMultiplier).toBe(1 + MAX_SPEED_ADAPT_BONUS);
    expect(adapted.preferredAltitudeShift).toBe(-1);
  });

  it('uses a 30-shot FIFO sliding window so new habits replace old memory', () => {
    const sys = createFlockMemorySystem();

    for (let i = 0; i < FLOCK_MEMORY_WINDOW_SIZE; i++) {
      sys.recordShot({
        bowId: 'bone',
        hit: true,
        wasHeadshot: true,
        aimAltitudeBand: 'high',
      });
    }
    expect(sys.getAdaptationProfile().preferredAltitudeShift).toBe(-1);

    for (let i = 0; i < FLOCK_MEMORY_WINDOW_SIZE; i++) {
      sys.recordShot({
        bowId: 'willow',
        hit: true,
        wasHeadshot: false,
        aimAltitudeBand: 'low',
      });
    }

    const shifted = sys.getAdaptationProfile();
    expect(shifted.sampleCount).toBe(FLOCK_MEMORY_WINDOW_SIZE);
    expect(shifted.headshotRate).toBe(0);
    expect(shifted.boneBowRate).toBe(0);
    expect(shifted.extraFeintChance).toBe(0);
    expect(shifted.diveSpeedBonusMultiplier).toBe(1.0);
    expect(shifted.preferredAltitudeShift).toBe(1);
  });
});
