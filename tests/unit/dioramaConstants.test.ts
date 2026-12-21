import { describe, expect, it } from 'vitest';
import {
  DIORAMA_Z_FORE,
  DIORAMA_Z_MID,
  DIORAMA_Z_PLAY,
  DIORAMA_Z_SKY,
  MAX_RENDER_PIXEL_RATIO,
  PARALLAX_MAX_OFFSET_X,
  PARALLAX_MAX_OFFSET_Y,
} from '../../src/render/DioramaScene';

describe('DioramaScene constants', () => {
  it('maintains strict 2.5D diorama Z-depth ordering', () => {
    expect(DIORAMA_Z_SKY).toBe(-20);
    expect(DIORAMA_Z_MID).toBe(-10);
    expect(DIORAMA_Z_PLAY).toBe(0);
    expect(DIORAMA_Z_FORE).toBe(4);
    expect(DIORAMA_Z_SKY).toBeLessThan(DIORAMA_Z_MID);
    expect(DIORAMA_Z_MID).toBeLessThan(DIORAMA_Z_PLAY);
    expect(DIORAMA_Z_PLAY).toBeLessThan(DIORAMA_Z_FORE);
  });

  it('caps pixel ratio and defines bounded parallax offsets', () => {
    expect(MAX_RENDER_PIXEL_RATIO).toBe(2);
    expect(PARALLAX_MAX_OFFSET_X).toBe(0.65);
    expect(PARALLAX_MAX_OFFSET_Y).toBe(0.35);
    expect(PARALLAX_MAX_OFFSET_X).toBeGreaterThan(0);
    expect(PARALLAX_MAX_OFFSET_Y).toBeGreaterThan(0);
  });
});
