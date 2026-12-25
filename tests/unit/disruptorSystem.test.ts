import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DISRUPTOR_COOLDOWN_SEC,
  DISRUPTOR_BASE_DIRECT_DAMAGE,
  DISRUPTOR_STUN_DURATION_SEC,
  MINI_SHATTER_DAMAGE,
  MINI_SHATTER_RADIUS_M,
  MINI_SHATTER_SPLASH_DAMAGE,
  MINI_SHATTER_SPLASH_STUN_SEC,
  PIN_SHATTER_SPLASH_DAMAGE,
  PIN_SHATTER_SPLASH_STUN_SEC,
  createDisruptorSystem,
} from '../../src/core/combat/DisruptorSystem';

describe('DisruptorSystem', () => {
  it('starts locked, enforces 5.5s cooldown after unlock, and reduces cooldown on parry', () => {
    const sys = createDisruptorSystem();
    expect(sys.isUnlocked()).toBe(false);
    expect(sys.canFire()).toBe(false);
    expect(sys.tryFire()).toBe(false);

    sys.unlock();
    expect(sys.canFire()).toBe(true);
    expect(sys.tryFire()).toBe(true);
    expect(sys.getState().cooldownRemainingSec).toBe(
      DEFAULT_DISRUPTOR_COOLDOWN_SEC,
    );
    expect(sys.tryFire()).toBe(false);

    sys.reduceCooldown(2.0);
    expect(sys.getState().cooldownRemainingSec).toBeCloseTo(3.5, 9);
    sys.step(3.4);
    expect(sys.canFire()).toBe(false);
    sys.step(0.1);
    expect(sys.canFire()).toBe(true);
  });

  it('applies base disrupt for 0 arrows, mini-shatter for 1 arrow, and full pin-and-shatter for 2+ arrows', () => {
    const sys = createDisruptorSystem({ initiallyUnlocked: true });
    const nearby = [
      { id: 1, active: true, x: 0, y: 0 },
      { id: 2, active: true, x: 2.0, y: 0 },
      { id: 3, active: true, x: 3.4, y: 0 },
      { id: 4, active: true, x: 4.5, y: 0 },
    ];

    const base = sys.resolveImpact({
      primaryTargetId: 1,
      impactX: 0,
      impactY: 0,
      primaryHasFrontArmor: true,
      embeddedArrowCount: 0,
      nearbyTargets: nearby,
    });
    expect(base.triggeredPinShatter).toBe(false);
    expect(base.shatterTier).toBe('none');
    expect(base.breaksAttackToken).toBe(true);
    expect(base.primaryStunSec).toBe(DISRUPTOR_STUN_DURATION_SEC);
    expect(base.exposesArmoredBack).toBe(true);
    expect(base.primaryDamage).toBe(DISRUPTOR_BASE_DIRECT_DAMAGE);
    expect(base.consumedEmbeddedArrows).toBe(0);
    expect(base.splashHits).toEqual([]);
    expect(base.triggerJuiceHeavy).toBe(false);

    const mini = sys.resolveImpact({
      primaryTargetId: 1,
      impactX: 0,
      impactY: 0,
      primaryHasFrontArmor: true,
      embeddedArrowCount: 1,
      nearbyTargets: nearby,
    });
    expect(mini.triggeredPinShatter).toBe(true);
    expect(mini.shatterTier).toBe('mini');
    expect(mini.breaksAttackToken).toBe(true);
    expect(mini.exposesArmoredBack).toBe(true);
    expect(mini.primaryDamage).toBe(MINI_SHATTER_DAMAGE);
    expect(mini.shatterRadiusM).toBe(MINI_SHATTER_RADIUS_M);
    expect(mini.consumedEmbeddedArrows).toBe(1);
    expect(mini.triggerJuiceHeavy).toBe(true);
    expect(mini.splashHits.map((h) => h.targetId)).toEqual([2]);
    expect(mini.splashHits[0]!.damage).toBe(MINI_SHATTER_SPLASH_DAMAGE);
    expect(mini.splashHits[0]!.stunSec).toBe(MINI_SHATTER_SPLASH_STUN_SEC);

    const shatter2 = sys.resolveImpact({
      primaryTargetId: 1,
      impactX: 0,
      impactY: 0,
      primaryHasFrontArmor: false,
      embeddedArrowCount: 2,
      nearbyTargets: nearby,
    });
    expect(shatter2.triggeredPinShatter).toBe(true);
    expect(shatter2.shatterTier).toBe('full');
    expect(shatter2.primaryDamage).toBe(60);
    expect(shatter2.consumedEmbeddedArrows).toBe(2);
    expect(shatter2.triggerJuiceHeavy).toBe(true);
    expect(shatter2.splashHits.map((h) => h.targetId)).toEqual([2, 3]);
    expect(shatter2.splashHits[0]!.damage).toBe(PIN_SHATTER_SPLASH_DAMAGE);
    expect(shatter2.splashHits[0]!.stunSec).toBe(PIN_SHATTER_SPLASH_STUN_SEC);

    const shatter4 = sys.resolveImpact({
      primaryTargetId: 1,
      impactX: 0,
      impactY: 0,
      primaryHasFrontArmor: false,
      embeddedArrowCount: 4,
      nearbyTargets: nearby,
    });
    expect(shatter4.primaryDamage).toBe(120);
    expect(shatter4.consumedEmbeddedArrows).toBe(4);
  });

  it('supports Silver Seal Ring and Cracked Bell Shard relic modifiers', () => {
    const sys = createDisruptorSystem({ initiallyUnlocked: true });
    sys.configureModifiers({
      minArrowsForShatter: 3,
      shatterRadiusM: 4.9,
      silenceShriekersSec: 5.0,
    });

    const targets = [
      { id: 1, active: true, x: 0, y: 0 },
      { id: 2, active: true, x: 4.5, y: 0 },
      { id: 9, active: true, x: 25, y: 10, isShrieker: true },
      { id: 10, active: false, x: 2, y: 0, isShrieker: true },
    ];

    // 1 and 2 arrows no longer shatter with Silver Seal Ring
    for (const embedded of [1, 2]) {
      expect(
        sys.resolveImpact({
          primaryTargetId: 1,
          impactX: 0,
          impactY: 0,
          primaryHasFrontArmor: false,
          embeddedArrowCount: embedded,
          nearbyTargets: targets,
        }).triggeredPinShatter,
      ).toBe(false);
    }

    // 3 arrows shatters with 4.9m radius and silences all active shriekers regardless of distance
    const result = sys.resolveImpact({
      primaryTargetId: 1,
      impactX: 0,
      impactY: 0,
      primaryHasFrontArmor: false,
      embeddedArrowCount: 3,
      nearbyTargets: targets,
    });
    expect(result.triggeredPinShatter).toBe(true);
    expect(result.shatterRadiusM).toBe(4.9);
    expect(result.splashHits.map((h) => h.targetId)).toEqual([2]);
    expect(result.silencedShriekerIds).toEqual([9]);
  });
});
