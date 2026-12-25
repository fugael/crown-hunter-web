import { describe, expect, it } from 'vitest';
import {
  DEATH_SKETCH_DURATION_SEC,
  DEFAULT_HUNTER_MAX_HP,
  DEFAULT_IFRAME_DURATION_SEC,
  LAST_BREATH_CRIT_BONUS,
  createHunterHealthSystem,
} from '../../src/core/combat/HunterHealthSystem';

describe('HunterHealthSystem', () => {
  it('handles i-frames, armor absorption, and Last Breath bonus at 1 HP', () => {
    const sys = createHunterHealthSystem({ initialArmorCharges: 1 });
    expect(sys.getState().hp).toBe(DEFAULT_HUNTER_MAX_HP);
    expect(sys.getState().armorCharges).toBe(1);

    // Absorbed by armor
    const blocked = sys.takeDamage(1);
    expect(blocked.applied).toBe(true);
    expect(blocked.absorbedByArmor).toBe(true);
    expect(blocked.hpAfter).toBe(3);
    expect(blocked.armorAfter).toBe(0);

    // Ignored during i-frames
    const ignored = sys.takeDamage(1);
    expect(ignored.applied).toBe(false);

    // Still invulnerable at 0.8s; expires at 1.15s
    sys.step(0.8);
    expect(sys.getState().isInvulnerable).toBe(true);
    sys.step(DEFAULT_IFRAME_DURATION_SEC - 0.8);
    expect(sys.getState().isInvulnerable).toBe(false);

    // Take 2 damage -> 1 HP (Last Breath)
    const heavy = sys.takeDamage(2);
    expect(heavy.applied).toBe(true);
    expect(heavy.enteredLastBreath).toBe(true);
    expect(sys.getState().isLastBreath).toBe(true);
    expect(sys.getState().lastBreathCritBonus).toBe(LAST_BREATH_CRIT_BONUS);

    // Healing above 1 HP disables Last Breath
    expect(sys.heal(1)).toBe(1);
    expect(sys.getState().isLastBreath).toBe(false);
    expect(sys.getState().lastBreathCritBonus).toBe(0);
  });

  it('tracks consecutive defeat outcomes, death sketch retry gate, and victory reset', () => {
    const sys = createHunterHealthSystem();

    // 1st death -> relic_stolen
    const death1 = sys.takeDamage(3);
    expect(death1.died).toBe(true);
    expect(death1.defeatOutcome).toBe('relic_stolen');
    expect(sys.getState().canInstantRetry).toBe(false);

    sys.step(DEATH_SKETCH_DURATION_SEC);
    expect(sys.getState().canInstantRetry).toBe(true);

    // Retry preserves consecutiveDefeats
    sys.resetForRetry();
    expect(sys.getState().hp).toBe(3);
    expect(sys.getState().isDead).toBe(false);
    expect(sys.getState().consecutiveDefeats).toBe(1);

    // 2nd consecutive death -> backflow_black_feather
    const death2 = sys.takeDamage(3);
    expect(death2.died).toBe(true);
    expect(death2.defeatOutcome).toBe('backflow_black_feather');
    expect(sys.getState().consecutiveDefeats).toBe(2);

    // Node victory clears consecutive defeats
    sys.resetForRetry();
    sys.onNodeVictory();
    expect(sys.getState().consecutiveDefeats).toBe(0);
  });
});
