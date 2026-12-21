import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface SpriteSlice {
  name: string;
  unityRect: Rect;
  topLeftRect: Rect;
  pivot: { x: number; y: number };
  uv: { u: number; v: number; uWidth: number; vHeight: number };
}

interface SpriteSheetData {
  assetId: string;
  sheetWidth: number;
  sheetHeight: number;
  spriteMode: 'multiple' | 'single';
  pixelsPerUnit: number;
  source: string;
  slices: SpriteSlice[];
}

interface SpriteSlicesFile {
  version: number;
  coordinateConvention: Record<string, string>;
  sheets: Record<string, SpriteSheetData>;
}

interface AssetManifestEntry {
  id: string;
  width: number;
  height: number;
}

const EXPECTED_SHEETS = ['archer', 'bow-frames', 'crow-pieces', 'crow-002'];
const SLICES_PATH = path.resolve(process.cwd(), 'src/data/spriteslices.json');
const MANIFEST_PATH = path.resolve(process.cwd(), 'src/data/asset-manifest.json');

describe('spriteslices metadata', () => {
  const slicesData = JSON.parse(
    fs.readFileSync(SLICES_PATH, 'utf8'),
  ) as SpriteSlicesFile;
  const manifest = JSON.parse(
    fs.readFileSync(MANIFEST_PATH, 'utf8'),
  ) as AssetManifestEntry[];
  const manifestById = new Map(manifest.map((entry) => [entry.id, entry]));

  it('contains the 4 expected sheets matching asset-manifest dimensions', () => {
    expect(Object.keys(slicesData.sheets).sort()).toEqual(
      [...EXPECTED_SHEETS].sort(),
    );

    for (const key of EXPECTED_SHEETS) {
      const sheet = slicesData.sheets[key];
      const asset = manifestById.get(key);
      expect(sheet, `Missing sheet: ${key}`).toBeDefined();
      expect(asset, `Missing manifest asset: ${key}`).toBeDefined();
      expect(sheet!.assetId).toBe(key);
      expect(sheet!.sheetWidth).toBe(asset!.width);
      expect(sheet!.sheetHeight).toBe(asset!.height);
    }
  });

  it('has unique slice names, valid pixel rects, topLeft conversion, pivots, and UVs', () => {
    for (const key of EXPECTED_SHEETS) {
      const sheet = slicesData.sheets[key]!;
      expect(sheet.slices.length).toBeGreaterThanOrEqual(1);

      const seenNames = new Set<string>();
      for (const slice of sheet.slices) {
        expect(seenNames.has(slice.name)).toBe(false);
        seenNames.add(slice.name);

        for (const rect of [slice.unityRect, slice.topLeftRect]) {
          expect(rect.x).toBeGreaterThanOrEqual(0);
          expect(rect.y).toBeGreaterThanOrEqual(0);
          expect(rect.width).toBeGreaterThan(0);
          expect(rect.height).toBeGreaterThan(0);
          expect(rect.x + rect.width).toBeLessThanOrEqual(sheet.sheetWidth);
          expect(rect.y + rect.height).toBeLessThanOrEqual(sheet.sheetHeight);
        }

        expect(slice.topLeftRect.x).toBe(slice.unityRect.x);
        expect(slice.topLeftRect.width).toBe(slice.unityRect.width);
        expect(slice.topLeftRect.height).toBe(slice.unityRect.height);
        expect(slice.topLeftRect.y).toBe(
          sheet.sheetHeight - (slice.unityRect.y + slice.unityRect.height),
        );

        expect(slice.pivot.x).toBeGreaterThanOrEqual(0);
        expect(slice.pivot.x).toBeLessThanOrEqual(1);
        expect(slice.pivot.y).toBeGreaterThanOrEqual(0);
        expect(slice.pivot.y).toBeLessThanOrEqual(1);

        expect(slice.uv.u).toBeGreaterThanOrEqual(0);
        expect(slice.uv.v).toBeGreaterThanOrEqual(0);
        expect(slice.uv.uWidth).toBeGreaterThan(0);
        expect(slice.uv.vHeight).toBeGreaterThan(0);
        expect(slice.uv.u + slice.uv.uWidth).toBeLessThanOrEqual(1.000001);
        expect(slice.uv.v + slice.uv.vHeight).toBeLessThanOrEqual(1.000001);
        expect(slice.uv.u).toBeCloseTo(slice.unityRect.x / sheet.sheetWidth, 5);
        expect(slice.uv.v).toBeCloseTo(
          slice.unityRect.y / sheet.sheetHeight,
          5,
        );
        expect(slice.uv.uWidth).toBeCloseTo(
          slice.unityRect.width / sheet.sheetWidth,
          5,
        );
        expect(slice.uv.vHeight).toBeCloseTo(
          slice.unityRect.height / sheet.sheetHeight,
          5,
        );
      }
    }
  });
});
