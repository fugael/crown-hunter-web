import { describe, expect, it } from 'vitest';
import { ENGINE_VERSION } from '../../src/core/version';

describe('smoke', () => {
  it('exposes expected ENGINE_VERSION', () => {
    expect(ENGINE_VERSION).toBe('0.1.0');
  });
});
