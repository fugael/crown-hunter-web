import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GLOBAL_DIVE_COOLDOWN_SEC,
  DEFAULT_MAX_ACTIVE_TOKENS,
  DEFAULT_POST_RELEASE_LOCKOUT_SEC,
  createAttackTokenCoordinator,
} from '../../src/core/ai/AttackTokenCoordinator';

describe('AttackTokenCoordinator', () => {
  it('enforces max 2 tokens, 0.65s global cooldown, and 1.2s post-release lockout', () => {
    const coord = createAttackTokenCoordinator();
    expect(coord.getState().maxActiveTokens).toBe(DEFAULT_MAX_ACTIVE_TOKENS);

    expect(coord.requestToken(1)).toBe(true);
    expect(coord.hasToken(1)).toBe(true);

    // Blocked by global cooldown
    expect(coord.requestToken(2)).toBe(false);
    coord.step(DEFAULT_GLOBAL_DIVE_COOLDOWN_SEC);

    expect(coord.requestToken(2)).toBe(true);
    coord.step(DEFAULT_GLOBAL_DIVE_COOLDOWN_SEC);

    // 3rd crow denied due to maxActiveTokens = 2
    expect(coord.requestToken(3)).toBe(false);
    expect(coord.getState().activeHolders).toEqual([1, 2]);
    expect(coord.getState().availableTokens).toBe(0);

    // Release 1 with lockout
    expect(coord.releaseToken(1)).toBe(true);
    expect(coord.requestToken(1)).toBe(false);
    coord.step(DEFAULT_POST_RELEASE_LOCKOUT_SEC - 0.1);
    expect(coord.requestToken(1)).toBe(false);
    coord.step(0.1);
    expect(coord.requestToken(1)).toBe(true);
  });

  it('force-breaks tokens immediately with extra lockout for Disruptor/Parry', () => {
    const coord = createAttackTokenCoordinator();
    expect(coord.requestToken(10)).toBe(true);
    coord.step(DEFAULT_GLOBAL_DIVE_COOLDOWN_SEC);

    expect(coord.forceBreakToken(10, 0.8)).toBe(true);
    expect(coord.hasToken(10)).toBe(false);
    expect(coord.getState().availableTokens).toBe(2);

    coord.step(DEFAULT_POST_RELEASE_LOCKOUT_SEC);
    expect(coord.requestToken(10)).toBe(false);
    coord.step(0.8);
    expect(coord.requestToken(10)).toBe(true);
  });
});
