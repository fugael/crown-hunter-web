import { describe, expect, it } from 'vitest';
import {
  DEFAULT_INK_PAPER_UNIFORMS,
  INK_PAPER_FRAGMENT_SHADER,
  INK_PAPER_VERTEX_SHADER,
} from '../../src/render/shaders/inkPaperShader';

describe('inkPaperShader', () => {
  it('defines GDD-aligned default uniform values', () => {
    expect(DEFAULT_INK_PAPER_UNIFORMS.uTime).toBe(0.0);
    expect(DEFAULT_INK_PAPER_UNIFORMS.uLineBoilFps).toBe(7.0);
    expect(DEFAULT_INK_PAPER_UNIFORMS.uLineBoilStrength).toBeGreaterThan(0);
    expect(DEFAULT_INK_PAPER_UNIFORMS.uLineBoilStrength).toBeLessThan(0.01);
    expect(DEFAULT_INK_PAPER_UNIFORMS.uPaperGrainStrength).toBeGreaterThan(0);
    expect(DEFAULT_INK_PAPER_UNIFORMS.uPaperGrainStrength).toBeLessThan(0.2);
    expect(DEFAULT_INK_PAPER_UNIFORMS.uInkContrast).toBeGreaterThanOrEqual(1.0);
    expect(DEFAULT_INK_PAPER_UNIFORMS.uVignetteStrength).toBeGreaterThan(0);
    expect(DEFAULT_INK_PAPER_UNIFORMS.uVignetteStrength).toBeLessThanOrEqual(1);
    expect(DEFAULT_INK_PAPER_UNIFORMS.uNegativeFlash).toBe(0.0);
    expect(DEFAULT_INK_PAPER_UNIFORMS.uCorruption).toBe(0.0);
  });

  it('contains void main() and all required GLSL uniforms', () => {
    expect(INK_PAPER_VERTEX_SHADER).toContain('void main()');
    expect(INK_PAPER_FRAGMENT_SHADER).toContain('void main()');

    const requiredUniforms = [
      'tDiffuse',
      'uTime',
      'uLineBoilFps',
      'uLineBoilStrength',
      'uPaperGrainStrength',
      'uInkContrast',
      'uVignetteStrength',
      'uNegativeFlash',
      'uCorruption',
    ];

    for (const uniformName of requiredUniforms) {
      expect(INK_PAPER_FRAGMENT_SHADER).toContain(`uniform`);
      expect(INK_PAPER_FRAGMENT_SHADER).toContain(uniformName);
    }

    expect(INK_PAPER_FRAGMENT_SHADER).toContain('floor(uTime * uLineBoilFps)');
    expect(INK_PAPER_FRAGMENT_SHADER).toContain('vec3(1.0) - color');
    expect(INK_PAPER_FRAGMENT_SHADER).toContain('0.722, 0.114, 0.141');
  });
});
