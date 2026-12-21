import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MAX_STEEL_ARROWS,
  DEFAULT_TWIG_CRAFT_DURATION_SEC,
  TWIG_DAMAGE_MULTIPLIER,
  TWIG_WIND_SENSITIVITY_MULTIPLIER,
  TWIG_WOBBLE_MAX_DEG,
  createQuiverSystem,
  sampleTwigWobbleRad,
} from '../../src/core/combat/QuiverSystem';
import { createSeededRng } from '../../src/core/rng/SeededRng';

describe('QuiverSystem', () => {
  it('drains 5 steel arrows, crafts twig arrow in 0.4s, and allows unlimited twig shots', () => {
    const quiver = createQuiverSystem();
    expect(quiver.getState().steelArrows).toBe(DEFAULT_MAX_STEEL_ARROWS);
    expect(quiver.getState().nextShotMaterial).toBe('steel');

    for (let i = 0; i < 5; i++) {
      const shot = quiver.consumeArrowForShot();
      expect(shot).not.toBeNull();
      expect(shot!.material).toBe('steel');
      expect(shot!.canPierceArmor).toBe(true);
    }

    const empty = quiver.getState();
    expect(empty.steelArrows).toBe(0);
    expect(empty.isCraftingTwig).toBe(true);
    expect(empty.twigReady).toBe(false);
    expect(empty.nextShotMaterial).toBeNull();
    expect(quiver.canShootNow()).toBe(false);
    expect(quiver.consumeArrowForShot()).toBeNull();

    // Still crafting halfway
    quiver.step(0.2);
    expect(quiver.canShootNow()).toBe(false);
    expect(quiver.consumeArrowForShot()).toBeNull();

    // Finishes at 0.4s
    quiver.step(DEFAULT_TWIG_CRAFT_DURATION_SEC - 0.2);
    expect(quiver.canShootNow()).toBe(true);
    expect(quiver.getState().nextShotMaterial).toBe('twig');

    // Unlimited twig cycle
    for (let i = 0; i < 3; i++) {
      const twigShot = quiver.consumeArrowForShot();
      expect(twigShot).not.toBeNull();
      expect(twigShot!.material).toBe('twig');
      expect(twigShot!.damageMultiplier).toBe(TWIG_DAMAGE_MULTIPLIER);
      expect(twigShot!.windSensitivityMultiplier).toBe(
        TWIG_WIND_SENSITIVITY_MULTIPLIER,
      );
      expect(twigShot!.wobbleMaxDeg).toBe(TWIG_WOBBLE_MAX_DEG);
      expect(twigShot!.canPierceArmor).toBe(false);
      expect(quiver.consumeArrowForShot()).toBeNull();

      quiver.step(0.4);
      expect(quiver.canShootNow()).toBe(true);
    }
  });

  it('refunds steel arrows on kill, pin-shatter (max +2), and parry (+2) and respects capacity upgrades', () => {
    const quiver = createQuiverSystem();
    for (let i = 0; i < 5; i++) {
      quiver.consumeArrowForShot();
    }
    expect(quiver.getState().steelArrows).toBe(0);
    expect(quiver.getState().isCraftingTwig).toBe(true);

    expect(quiver.onNormalKill()).toBe(1);
    expect(quiver.getState().steelArrows).toBe(1);
    expect(quiver.getState().isCraftingTwig).toBe(false);
    expect(quiver.getState().nextShotMaterial).toBe('steel');

    expect(quiver.onPinShatterKill(1)).toBe(1);
    expect(quiver.getState().steelArrows).toBe(2);

    expect(quiver.onPinShatterKill(4)).toBe(2); // capped at +2
    expect(quiver.getState().steelArrows).toBe(4);

    expect(quiver.onParryHit()).toBe(1); // capped at maxSteelArrows (5)
    expect(quiver.getState().steelArrows).toBe(5);

    // Relic upgrade: Three-Notched Quiver (5 -> 7, +0.25s craft)
    quiver.setCapacity(7, 0.65);
    expect(quiver.getState().maxSteelArrows).toBe(7);
    expect(quiver.getState().twigCraftDurationSec).toBe(0.65);
    expect(quiver.onParryHit()).toBe(2);
    expect(quiver.getState().steelArrows).toBe(7);

    // Shrinking capacity clamps current steel arrows
    quiver.setCapacity(4);
    expect(quiver.getState().steelArrows).toBe(4);

    quiver.reset();
    expect(quiver.getState().steelArrows).toBe(4);
    expect(quiver.getState().isCraftingTwig).toBe(false);
  });

  it('samples deterministic twig wobble within [-2 deg, +2 deg]', () => {
    const rngA = createSeededRng(42);
    const rngB = createSeededRng(42);
    const maxRad = (TWIG_WOBBLE_MAX_DEG * Math.PI) / 180;

    for (let i = 0; i < 100; i++) {
      const a = sampleTwigWobbleRad(rngA);
      const b = sampleTwigWobbleRad(rngB);
      expect(a).toBe(b);
      expect(a).toBeGreaterThanOrEqual(-maxRad);
      expect(a).toBeLessThanOrEqual(maxRad);
    }
  });
});
