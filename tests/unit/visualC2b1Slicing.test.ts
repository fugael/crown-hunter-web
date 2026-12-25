import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import rigLayoutRaw from '../../src/data/blind-bell-rig-layout.json';

interface AssetManifestEntry {
  id: string;
  path: string;
  width: number;
  height: number;
  colorType: number;
  hasAlpha: boolean;
  bytes: number;
  sha256: string;
}

interface RigPartLayout {
  file: string;
  width: number;
  height: number;
  sourceCrop: { x: number; y: number; width: number; height: number };
  pivotInPartUv: { u: number; v: number };
  pivotInSourceNorm: { x: number; y: number };
  tipInPartUv?: { u: number; v: number };
}

interface BlindBellRigLayout {
  version: number;
  sourceFile: string;
  sourceWidth: number;
  sourceHeight: number;
  uvOrigin: string;
  parts: {
    torso: RigPartLayout;
    wingFront: RigPartLayout;
    wingBack: RigPartLayout;
  };
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_TOTAL_BYTES = Math.floor(1.6 * 1024 * 1024);
const ROOT_DIR = process.cwd();
const SPRITES_DIR = path.resolve(ROOT_DIR, 'public/assets/sprites');
const MANIFEST_PATH = path.resolve(ROOT_DIR, 'src/data/asset-manifest.json');
const rigLayout = rigLayoutRaw as BlindBellRigLayout;

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodeRgbaPng(buf: Buffer): {
  width: number;
  height: number;
  pixels: Uint8Array;
} {
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const bitDepth = buf.readUInt8(24);
  const colorType = buf.readUInt8(25);
  expect(bitDepth).toBe(8);
  expect(colorType).toBe(6);

  const idatChunks: Buffer[] = [];
  let offset = 8;
  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (type === 'IDAT') {
      idatChunks.push(buf.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const bpp = 4;
  const stride = width * bpp;
  const pixels = new Uint8Array(height * stride);

  let inPos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[inPos++] ?? 0;
    const rowStart = y * stride;
    for (let x = 0; x < stride; x++) {
      const byte = raw[inPos++] ?? 0;
      const a = x >= bpp ? (pixels[rowStart + x - bpp] ?? 0) : 0;
      const b = y > 0 ? (pixels[rowStart - stride + x] ?? 0) : 0;
      const c = y > 0 && x >= bpp ? (pixels[rowStart - stride + x - bpp] ?? 0) : 0;
      let val = byte;
      if (filter === 1) val = (byte + a) & 0xff;
      else if (filter === 2) val = (byte + b) & 0xff;
      else if (filter === 3) val = (byte + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (byte + paethPredictor(a, b, c)) & 0xff;
      pixels[rowStart + x] = val;
    }
  }
  return { width, height, pixels };
}

const PARTS = [
  { id: 'boss-blind-bell-torso', file: 'boss-blind-bell-torso.png' },
  { id: 'boss-blind-bell-wing-front', file: 'boss-blind-bell-wing-front.png' },
  { id: 'boss-blind-bell-wing-back', file: 'boss-blind-bell-wing-back.png' },
] as const;

describe('PAKET C-2b-1: Blind Bell 3-part feathered RGBA slicing & shoulder pivot layout', () => {
  it('verifies all 3 RGBA PNGs exist, long edge <= 1024px, total < 1.6 MB, and match asset-manifest.json SHA-256', () => {
    const manifest = JSON.parse(
      fs.readFileSync(MANIFEST_PATH, 'utf8'),
    ) as AssetManifestEntry[];

    let totalBytes = 0;
    for (const part of PARTS) {
      const entry = manifest.find((m) => m.id === part.id);
      expect(entry, `Missing manifest entry for ${part.id}`).toBeDefined();
      expect(entry!.path).toBe(`/assets/sprites/${part.file}`);

      const diskPath = path.join(SPRITES_DIR, part.file);
      expect(fs.existsSync(diskPath), `Missing file: ${diskPath}`).toBe(true);
      const buf = fs.readFileSync(diskPath);
      expect(buf.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);

      const width = buf.readUInt32BE(16);
      const height = buf.readUInt32BE(20);
      const colorType = buf.readUInt8(25);
      expect(Math.max(width, height)).toBeLessThanOrEqual(1024);
      expect(width).toBe(entry!.width);
      expect(height).toBe(entry!.height);
      expect(colorType).toBe(6);
      expect(entry!.hasAlpha).toBe(true);
      expect(buf.length).toBe(entry!.bytes);

      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      expect(sha256).toBe(entry!.sha256);
      totalBytes += buf.length;
    }

    expect(totalBytes).toBeLessThan(MAX_TOTAL_BYTES);
    // Full source bind-pose PNG stays preserved (either in sprites or archived in tools/art-sources)
    expect(
      fs.existsSync(path.join(SPRITES_DIR, 'boss-blind-bell-body.png')) ||
        fs.existsSync(
          path.resolve(ROOT_DIR, 'tools/art-sources/boss-blind-bell-body.png'),
        ),
    ).toBe(true);
  });

  it('proves real anatomical separation with meaningful opaque coverage and 0.00% white halo on semi-alpha edges', () => {
    const dimensions = new Set<string>();

    for (const part of PARTS) {
      const buf = fs.readFileSync(path.join(SPRITES_DIR, part.file));
      const { width, height, pixels } = decodeRgbaPng(buf);
      const pixelCount = width * height;
      dimensions.add(`${width}x${height}`);

      let opaqueCount = 0;
      let semiCount = 0;
      let whiteHaloCount = 0;
      let dirtyZeroAlphaCount = 0;

      for (let i = 0; i < pixels.length; i += 4) {
        const r = pixels[i] ?? 0;
        const g = pixels[i + 1] ?? 0;
        const b = pixels[i + 2] ?? 0;
        const a = pixels[i + 3] ?? 0;
        if (a > 128) opaqueCount += 1;
        if (a > 10 && a < 200) {
          semiCount += 1;
          if (Math.min(r, g, b) > 220) whiteHaloCount += 1;
        }
        if (a === 0 && (r !== 0 || g !== 0 || b !== 0)) {
          dirtyZeroAlphaCount += 1;
        }
      }

      const opaqueRatio = opaqueCount / pixelCount;
      expect(opaqueRatio, `${part.file} too empty`).toBeGreaterThan(0.2);
      expect(opaqueRatio, `${part.file} unexpectedly solid`).toBeLessThan(0.8);
      expect(semiCount, `${part.file} should have feathered edge pixels`).toBeGreaterThan(0);
      expect(whiteHaloCount, `${part.file} white halo pixels`).toBe(0);
      expect(dirtyZeroAlphaCount, `${part.file} non-zero RGB on alpha=0`).toBe(0);
    }

    // All 3 sliced parts must be distinct crops, never copies of the full canvas
    expect(dimensions.size).toBe(3);
  });

  it('validates blind-bell-rig-layout.json schema, [0,1] UVs, and wing pivot->tip axis >= 0.35', () => {
    expect(rigLayout.version).toBe(1);
    expect(rigLayout.sourceFile).toBe('boss-blind-bell-body.png');
    expect(rigLayout.sourceWidth).toBe(1280);
    expect(rigLayout.sourceHeight).toBe(960);
    expect(rigLayout.uvOrigin).toBe('bottom-left');

    for (const [key, part] of Object.entries(rigLayout.parts)) {
      expect(part.width).toBeGreaterThan(0);
      expect(part.height).toBeGreaterThan(0);
      expect(part.sourceCrop.x).toBeGreaterThanOrEqual(0);
      expect(part.sourceCrop.y).toBeGreaterThanOrEqual(0);
      expect(part.sourceCrop.x + part.sourceCrop.width).toBeLessThanOrEqual(
        rigLayout.sourceWidth,
      );
      expect(part.sourceCrop.y + part.sourceCrop.height).toBeLessThanOrEqual(
        rigLayout.sourceHeight,
      );
      expect(part.pivotInPartUv.u).toBeGreaterThanOrEqual(0);
      expect(part.pivotInPartUv.u).toBeLessThanOrEqual(1);
      expect(part.pivotInPartUv.v).toBeGreaterThanOrEqual(0);
      expect(part.pivotInPartUv.v).toBeLessThanOrEqual(1);
      expect(Math.abs(part.pivotInSourceNorm.x)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(part.pivotInSourceNorm.y)).toBeLessThanOrEqual(0.5);

      if (key === 'wingFront' || key === 'wingBack') {
        expect(part.tipInPartUv, `${key} missing tipInPartUv`).toBeDefined();
        const tip = part.tipInPartUv!;
        expect(tip.u).toBeGreaterThanOrEqual(0);
        expect(tip.u).toBeLessThanOrEqual(1);
        expect(tip.v).toBeGreaterThanOrEqual(0);
        expect(tip.v).toBeLessThanOrEqual(1);

        const axisLen = Math.hypot(
          tip.u - part.pivotInPartUv.u,
          tip.v - part.pivotInPartUv.v,
        );
        expect(axisLen, `${key} pivot->tip axis too short`).toBeGreaterThanOrEqual(
          0.35,
        );
      }
    }
  });

  it('keeps layout PNG files aligned byte-for-byte with source crop dimensions and manifest', () => {
    const manifest = JSON.parse(
      fs.readFileSync(MANIFEST_PATH, 'utf8'),
    ) as AssetManifestEntry[];

    for (const part of Object.values(rigLayout.parts)) {
      const manifestEntry = manifest.find((m) =>
        m.path.endsWith(`/${part.file}`),
      );
      expect(manifestEntry).toBeDefined();
      expect(part.width).toBe(manifestEntry!.width);
      expect(part.height).toBe(manifestEntry!.height);
      expect(part.sourceCrop.width).toBe(part.width);
      expect(part.sourceCrop.height).toBe(part.height);
    }
  });
});
