import { describe, expect, it } from 'vitest';
import spriteSlicesRaw from '../../src/data/spriteslices.json';
import {
  type SpriteSlicesData,
  computeSliceGeometrySpec,
  createSliceGeometry,
} from '../../src/render/SpriteAtlasLoader';

const data = spriteSlicesRaw as SpriteSlicesData;

describe('SpriteAtlasLoader math & UV/pivot mapping', () => {
  it('aligns Archer_4 pivot (0.9223391, 0.9422141) to local origin (0, 0)', () => {
    const sheet = data.sheets.archer!;
    const slice = sheet.slices.find((s) => s.name === 'Archer_4')!;
    const spec = computeSliceGeometrySpec(slice, sheet.pixelsPerUnit);

    expect(spec.widthUnits).toBeCloseTo(0.89, 6);
    expect(spec.heightUnits).toBeCloseTo(0.85, 6);
    expect(spec.offsetX).toBeCloseTo((0.5 - 0.9223391) * 0.89, 6);
    expect(spec.offsetY).toBeCloseTo((0.5 - 0.9422141) * 0.85, 6);

    // Local pivot position in translated geometry space must be (0, 0)
    const minX = spec.offsetX - spec.widthUnits / 2;
    const minY = spec.offsetY - spec.heightUnits / 2;
    expect(minX + slice.pivot.x * spec.widthUnits).toBeCloseTo(0, 6);
    expect(minY + slice.pivot.y * spec.heightUnits).toBeCloseTo(0, 6);
  });

  it('computes exact non-overlapping specs for Bow frames_0..3 (256x256, pivot 0,0)', () => {
    const sheet = data.sheets['bow-frames']!;
    expect(sheet.pixelsPerUnit).toBe(100);
    expect(sheet.slices.length).toBe(4);

    const specs = sheet.slices.map((s) =>
      computeSliceGeometrySpec(s, sheet.pixelsPerUnit),
    );

    for (const spec of specs) {
      expect(spec.widthUnits).toBeCloseTo(2.56, 6);
      expect(spec.heightUnits).toBeCloseTo(2.56, 6);
      expect(spec.offsetX).toBeCloseTo(1.28, 6);
      expect(spec.offsetY).toBeCloseTo(1.28, 6);
      expect(spec.u0).toBeGreaterThanOrEqual(0);
      expect(spec.v0).toBeGreaterThanOrEqual(0);
      expect(spec.u1).toBeLessThanOrEqual(1);
      expect(spec.v1).toBeLessThanOrEqual(1);
    }

    // Verify all 4 UV rectangles are pairwise non-overlapping
    for (let i = 0; i < specs.length; i++) {
      for (let j = i + 1; j < specs.length; j++) {
        const a = specs[i]!;
        const b = specs[j]!;
        const overlapsX = a.u0 < b.u1 && a.u1 > b.u0;
        const overlapsY = a.v0 < b.v1 && a.v1 > b.v0;
        expect(overlapsX && overlapsY).toBe(false);
      }
    }
  });

  it('writes pivot-centered vertices and exact UV corners into PlaneGeometry', () => {
    const sheet = data.sheets['bow-frames']!;
    const slice = sheet.slices.find((s) => s.name === 'Bow frames_1')!;
    const spec = computeSliceGeometrySpec(slice, sheet.pixelsPerUnit);
    const geometry = createSliceGeometry(spec);

    geometry.computeBoundingBox();
    const box = geometry.boundingBox!;
    expect(box.min.x).toBeCloseTo(0, 6);
    expect(box.min.y).toBeCloseTo(0, 6);
    expect(box.max.x).toBeCloseTo(2.56, 6);
    expect(box.max.y).toBeCloseTo(2.56, 6);

    const uvAttr = geometry.getAttribute('uv');
    const us: number[] = [];
    const vs: number[] = [];
    for (let i = 0; i < uvAttr.count; i++) {
      us.push(uvAttr.getX(i));
      vs.push(uvAttr.getY(i));
    }

    expect(Math.min(...us)).toBeCloseTo(spec.u0, 6);
    expect(Math.max(...us)).toBeCloseTo(spec.u1, 6);
    expect(Math.min(...vs)).toBeCloseTo(spec.v0, 6);
    expect(Math.max(...vs)).toBeCloseTo(spec.v1, 6);

    geometry.dispose();
  });
});
