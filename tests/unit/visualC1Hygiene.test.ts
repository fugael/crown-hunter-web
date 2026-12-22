import { describe, expect, it } from 'vitest';
import {
  CROW_ARCHETYPE_SCALES,
  CROW_EMBEDDED_ARROW_SLOTS,
  computeCrowHelmTransform,
} from '../../src/render/CrowRig';
import {
  MAX_RENDER_PIXEL_RATIO,
  computePlatformMirrorLayout,
} from '../../src/render/DioramaScene';
import {
  MAX_DEVICE_PIXEL_RATIO,
  RENDER_ORDER,
  clampDevicePixelRatio,
} from '../../src/render/dioramaConstants';

describe('PAKET C-1 render hygiene, crow-helm alignment, and Node 3 mirror symmetry', () => {
  it('enforces strictly ascending RENDER_ORDER layers and clamps DPR to [1, 2]', () => {
    expect(RENDER_ORDER.SKY).toBe(0);
    expect(RENDER_ORDER.FAR_RIDGE).toBe(10);
    expect(RENDER_ORDER.MID_MIST).toBe(20);
    expect(RENDER_ORDER.TOWER_AND_LANDMARKS).toBe(30);
    expect(RENDER_ORDER.NEAR_MIST).toBe(40);
    expect(RENDER_ORDER.PLATFORM_AND_PROPS).toBe(50);
    expect(RENDER_ORDER.ACTORS).toBe(60);
    expect(RENDER_ORDER.PROJECTILES_AND_VFX).toBe(70);
    expect(RENDER_ORDER.GOD_RAYS).toBe(80);
    expect(RENDER_ORDER.FOREGROUND_FRAME).toBe(90);

    const orderedValues = [
      RENDER_ORDER.SKY,
      RENDER_ORDER.FAR_RIDGE,
      RENDER_ORDER.MID_MIST,
      RENDER_ORDER.TOWER_AND_LANDMARKS,
      RENDER_ORDER.NEAR_MIST,
      RENDER_ORDER.PLATFORM_AND_PROPS,
      RENDER_ORDER.ACTORS,
      RENDER_ORDER.PROJECTILES_AND_VFX,
      RENDER_ORDER.GOD_RAYS,
      RENDER_ORDER.FOREGROUND_FRAME,
    ];
    for (let i = 1; i < orderedValues.length; i++) {
      expect(orderedValues[i]!).toBeGreaterThan(orderedValues[i - 1]!);
    }

    expect(MAX_DEVICE_PIXEL_RATIO).toBe(2);
    expect(MAX_RENDER_PIXEL_RATIO).toBe(MAX_DEVICE_PIXEL_RATIO);
    expect(clampDevicePixelRatio(3)).toBe(2);
    expect(clampDevicePixelRatio(1.5)).toBe(1.5);
    expect(clampDevicePixelRatio(0)).toBe(1);
    expect(clampDevicePixelRatio(-2)).toBe(1);
    expect(clampDevicePixelRatio(Number.NaN)).toBe(1);
  });

  it('positions crow-helm above the skull forehead and mirrors consistently with facingX', () => {
    const right = computeCrowHelmTransform(1);
    const left = computeCrowHelmTransform(-1);

    expect(right.offsetY).toBeGreaterThan(0);
    expect(left.offsetY).toBeGreaterThan(0);
    expect(right.offsetY).toBe(left.offsetY);
    expect(right.scaleY).toBe(left.scaleY);

    expect(right.offsetX).toBeGreaterThan(0);
    expect(left.offsetX).toBeLessThan(0);
    expect(right.offsetX).toBe(-left.offsetX);

    expect(right.scaleX).toBeGreaterThan(0);
    expect(left.scaleX).toBeLessThan(0);
    expect(right.scaleX).toBe(-left.scaleX);

    expect(right.rotationZ).toBe(-left.rotationZ);
  });

  it('mirrors Node 3 platform and soft cliff skirt symmetrically without seam drift', () => {
    const normal = computePlatformMirrorLayout(false);
    const mirrored = computePlatformMirrorLayout(true);

    expect(normal.groupScaleX).toBe(1);
    expect(mirrored.groupScaleX).toBe(-1);

    expect(mirrored.platformX).toBe(-normal.platformX);
    expect(mirrored.rocksPrimaryX).toBe(-normal.rocksPrimaryX);
    expect(mirrored.rocksButtressX).toBe(-normal.rocksButtressX);
    expect(mirrored.abyssBaseX).toBe(-normal.abyssBaseX);

    expect(mirrored.abyssBaseY).toBe(normal.abyssBaseY);
    expect(mirrored.abyssBaseWidth).toBe(normal.abyssBaseWidth);
    expect(mirrored.abyssBaseHeight).toBe(normal.abyssBaseHeight);

    // Skirt extends under both primary rock anchor and platform edge without leaving an inner gap
    const normalSkirtLeft = normal.abyssBaseX - normal.abyssBaseWidth / 2;
    const normalSkirtRight = normal.abyssBaseX + normal.abyssBaseWidth / 2;
    expect(normalSkirtLeft).toBeLessThan(normal.platformX);
    expect(normalSkirtRight).toBeGreaterThan(normal.platformX);
  });

  it('preserves CrowRig slot and armored scale contracts for core hygiene safety', () => {
    expect(CROW_EMBEDDED_ARROW_SLOTS).toBe(6);
    expect(CROW_ARCHETYPE_SCALES.armored).toBeGreaterThan(
      CROW_ARCHETYPE_SCALES.carrion,
    );
  });
});
