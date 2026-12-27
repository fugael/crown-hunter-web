import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';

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

interface RigCoord {
  pixel: { x: number; y: number };
  uv: { u: number; v: number };
}

interface RigPartSpec {
  file: string;
  width: number;
  height: number;
  zOrder: number;
  attachTo: string;
  attachOffset: { x: number; y: number };
  worldScale: number;
  pivot: RigCoord;
  joints: Record<string, RigCoord>;
  ikLengths?: {
    upperLenPx: number;
    lowerLenPx: number;
    upperLenNorm: number;
    lowerLenNorm: number;
  };
}

interface ArcherRigLayout {
  version: number;
  uvOrigin: string;
  facing: string;
  calibration: {
    bowSourceTiltDeg: number;
    bowPostDeltaXOverHeight: number;
    legFrontFlippedHorizontal: boolean;
  };
  parts: Record<string, RigPartSpec>;
}

const ROOT_DIR = process.cwd();
const SPRITES_DIR = path.resolve(ROOT_DIR, 'public/assets/sprites');
const MANIFEST_PATH = path.resolve(ROOT_DIR, 'src/data/asset-manifest.json');
const LAYOUT_PATH = path.resolve(ROOT_DIR, 'src/data/archer-rig-layout.json');

const ARCHER_FILES = [
  'archer-hat.png',
  'archer-head.png',
  'archer-capelet.png',
  'archer-torso.png',
  'archer-cloak.png',
  'archer-arm-front.png',
  'archer-arm-back.png',
  'archer-quiver.png',
  'archer-leg-front.png',
  'archer-leg-back.png',
  'archer-bow.png',
] as const;

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_PART_BYTES = 450 * 1024;
const MAX_LONG_EDGE_PX = 768;

function paeth(a: number, b: number, c: number): number {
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
  colorType: number;
  pixels: Uint8Array;
} {
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const colorType = buf.readUInt8(25);
  const idat: Buffer[] = [];
  let offset = 8;
  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    if (type === 'IDAT') idat.push(buf.subarray(offset + 8, offset + 8 + len));
    else if (type === 'IEND') break;
    offset += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bpp = 4;
  const stride = width * bpp;
  const pixels = new Uint8Array(height * stride);
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++] ?? 0;
    const row = y * stride;
    for (let x = 0; x < stride; x++) {
      const byte = raw[pos++] ?? 0;
      const a = x >= bpp ? (pixels[row + x - bpp] ?? 0) : 0;
      const b = y > 0 ? (pixels[row - stride + x] ?? 0) : 0;
      const c = y > 0 && x >= bpp ? (pixels[row - stride + x - bpp] ?? 0) : 0;
      let val = byte;
      if (filter === 1) val = (byte + a) & 0xff;
      else if (filter === 2) val = (byte + b) & 0xff;
      else if (filter === 3) val = (byte + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (byte + paeth(a, b, c)) & 0xff;
      pixels[row + x] = val;
    }
  }
  return { width, height, colorType, pixels };
}

function measureLegBootDirection(decoded: {
  width: number;
  height: number;
  pixels: Uint8Array;
}): { shinMeanX: number; bootMeanX: number } {
  const { width, height, pixels } = decoded;
  let yMin = height;
  let yMax = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if ((pixels[(y * width + x) * 4 + 3] ?? 0) > 128) {
        if (y < yMin) yMin = y;
        if (y > yMax) yMax = y;
      }
    }
  }
  const span = Math.max(1, yMax - yMin);
  let shinSum = 0;
  let shinCnt = 0;
  let bootSum = 0;
  let bootCnt = 0;
  for (let y = yMin; y <= yMax; y++) {
    for (let x = 0; x < width; x++) {
      if ((pixels[(y * width + x) * 4 + 3] ?? 0) > 128) {
        if (y < yMin + span * 0.55) {
          shinSum += x;
          shinCnt += 1;
        } else if (y > yMin + span * 0.8) {
          bootSum += x;
          bootCnt += 1;
        }
      }
    }
  }
  return {
    shinMeanX: shinSum / Math.max(1, shinCnt),
    bootMeanX: bootSum / Math.max(1, bootCnt),
  };
}

describe('PAKET AVCI-1/2c: 11-part modular archer rig assets & layout', () => {
  it('validates all 11 archer-*.png files exist, stay <= 768px and < 450 KB, and match asset-manifest.json SHA-256', () => {
    const manifest = JSON.parse(
      fs.readFileSync(MANIFEST_PATH, 'utf8'),
    ) as AssetManifestEntry[];

    for (const fileName of ARCHER_FILES) {
      const id = fileName.replace('.png', '');
      const diskPath = path.join(SPRITES_DIR, fileName);
      expect(fs.existsSync(diskPath), `Missing ${fileName}`).toBe(true);

      const buf = fs.readFileSync(diskPath);
      expect(buf.length).toBeGreaterThan(10 * 1024);
      expect(buf.length, `${fileName} exceeds 450 KB`).toBeLessThan(MAX_PART_BYTES);
      expect(buf.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);

      const width = buf.readUInt32BE(16);
      const height = buf.readUInt32BE(20);
      const colorType = buf.readUInt8(25);
      expect(Math.max(width, height), `${fileName} exceeds 768px`).toBeLessThanOrEqual(
        MAX_LONG_EDGE_PX,
      );
      expect(colorType).toBe(6);

      const entry = manifest.find((m) => m.id === id);
      expect(entry, `Missing manifest entry for ${id}`).toBeDefined();
      expect(entry!.path).toBe(`/assets/sprites/${fileName}`);
      expect(entry!.width).toBe(width);
      expect(entry!.height).toBe(height);
      expect(entry!.hasAlpha).toBe(true);
      expect(entry!.bytes).toBe(buf.length);
      expect(entry!.sha256).toBe(
        crypto.createHash('sha256').update(buf).digest('hex'),
      );
    }

    // Legacy sprites must remain untouched until AVCI-2
    expect(fs.existsSync(path.join(SPRITES_DIR, 'archer.png'))).toBe(true);
    expect(fs.existsSync(path.join(SPRITES_DIR, 'bow-frames.png'))).toBe(true);
  });

  it('enforces transparent borders, 0.00% white halo, and dirty-zero-RGB == 0 across all 10 parts', () => {
    for (const fileName of ARCHER_FILES) {
      const buf = fs.readFileSync(path.join(SPRITES_DIR, fileName));
      const { width, height, pixels } = decodeRgbaPng(buf);
      const alphaAt = (x: number, y: number) => pixels[(y * width + x) * 4 + 3] ?? 0;

      expect(alphaAt(0, 0), `${fileName} TL corner`).toBe(0);
      expect(alphaAt(width - 1, 0), `${fileName} TR corner`).toBe(0);
      expect(alphaAt(0, height - 1), `${fileName} BL corner`).toBe(0);
      expect(alphaAt(width - 1, height - 1), `${fileName} BR corner`).toBe(0);

      let borderZero = 0;
      const borderTotal = 2 * width + 2 * height;
      for (let x = 0; x < width; x++) {
        if (alphaAt(x, 0) === 0) borderZero += 1;
        if (alphaAt(x, height - 1) === 0) borderZero += 1;
      }
      for (let y = 0; y < height; y++) {
        if (alphaAt(0, y) === 0) borderZero += 1;
        if (alphaAt(width - 1, y) === 0) borderZero += 1;
      }
      expect(borderZero / borderTotal, `${fileName} border alpha`).toBeGreaterThanOrEqual(
        0.99,
      );

      let haloCount = 0;
      let dirtyZero = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const r = pixels[i] ?? 0;
        const g = pixels[i + 1] ?? 0;
        const b = pixels[i + 2] ?? 0;
        const a = pixels[i + 3] ?? 0;
        if (a > 10 && a < 200 && Math.min(r, g, b) > 220) haloCount += 1;
        if (a === 0 && (r !== 0 || g !== 0 || b !== 0)) dirtyZero += 1;
      }
      expect(haloCount, `${fileName} white halo pixels`).toBe(0);
      expect(dirtyZero, `${fileName} dirty RGB on alpha==0`).toBe(0);
    }
  });

  it('calibrates archer-bow.png strictly vertical (|dx|/H < 0.08) and aligns both leg boots rightward', () => {
    const layout = JSON.parse(
      fs.readFileSync(LAYOUT_PATH, 'utf8'),
    ) as ArcherRigLayout;
    const bowSpec = layout.parts.bow!;
    const upper = bowSpec.joints.upperTip!.pixel;
    const lower = bowSpec.joints.lowerTip!.pixel;
    const dxRatio = Math.abs(upper.x - lower.x) / bowSpec.height;
    expect(dxRatio).toBeLessThan(0.08);
    expect(layout.calibration.legFrontFlippedHorizontal).toBe(true);

    const legFront = decodeRgbaPng(
      fs.readFileSync(path.join(SPRITES_DIR, 'archer-leg-front.png')),
    );
    const legBack = decodeRgbaPng(
      fs.readFileSync(path.join(SPRITES_DIR, 'archer-leg-back.png')),
    );

    const frontDirs = measureLegBootDirection(legFront);
    const backDirs = measureLegBootDirection(legBack);
    expect(frontDirs.bootMeanX).toBeGreaterThan(frontDirs.shinMeanX);
    expect(backDirs.bootMeanX).toBeGreaterThan(backDirs.shinMeanX);
  });

  it('verifies archer-rig-layout.json schema, [0..1] UVs, positive 2-bone IK lengths, and opaque bow tips', () => {
    const layout = JSON.parse(
      fs.readFileSync(LAYOUT_PATH, 'utf8'),
    ) as ArcherRigLayout;
    expect(layout.version).toBe(1);
    expect(layout.uvOrigin).toBe('bottom-left');
    expect(layout.facing).toBe('right');

    const expectedKeys = [
      'cloak',
      'quiver',
      'legBack',
      'legFront',
      'torso',
      'armBack',
      'bow',
      'armFront',
      'capelet',
      'head',
      'hat',
    ];
    expect(Object.keys(layout.parts).sort()).toEqual([...expectedKeys].sort());

    const checkCoord = (coord: RigCoord, label: string): void => {
      expect(coord.uv.u, `${label}.u`).toBeGreaterThanOrEqual(0);
      expect(coord.uv.u, `${label}.u`).toBeLessThanOrEqual(1);
      expect(coord.uv.v, `${label}.v`).toBeGreaterThanOrEqual(0);
      expect(coord.uv.v, `${label}.v`).toBeLessThanOrEqual(1);
    };

    for (const [partName, spec] of Object.entries(layout.parts)) {
      expect(spec.width).toBeGreaterThan(0);
      expect(spec.height).toBeGreaterThan(0);
      expect(spec.worldScale).toBeGreaterThan(0);
      checkCoord(spec.pivot, `${partName}.pivot`);
      for (const [jointName, coord] of Object.entries(spec.joints)) {
        checkCoord(coord, `${partName}.${jointName}`);
      }
    }

    // 4-bone cloak chain
    for (const k of ['collar', 'midUpper', 'midLower', 'hemTip']) {
      expect(layout.parts.cloak!.joints[k]).toBeDefined();
    }

    // Positive 2-bone IK lengths for both arms and legs
    for (const limb of ['armFront', 'armBack', 'legFront', 'legBack']) {
      const ik = layout.parts[limb]!.ikLengths;
      expect(ik, `Missing ikLengths for ${limb}`).toBeDefined();
      expect(ik!.upperLenPx).toBeGreaterThan(10);
      expect(ik!.lowerLenPx).toBeGreaterThan(10);
      expect(ik!.upperLenNorm).toBeGreaterThan(0);
      expect(ik!.lowerLenNorm).toBeGreaterThan(0);
    }

    // Bow tips and grip must land on real opaque pixels
    const bowDecoded = decodeRgbaPng(
      fs.readFileSync(path.join(SPRITES_DIR, 'archer-bow.png')),
    );
    const alphaAt = (px: number, py: number) =>
      bowDecoded.pixels[(Math.round(py) * bowDecoded.width + Math.round(px)) * 4 + 3] ?? 0;
    for (const key of ['grip', 'upperTip', 'lowerTip']) {
      const p = layout.parts.bow!.joints[key]!.pixel;
      expect(alphaAt(p.x, p.y), `bow.${key} must sit on opaque pixel`).toBeGreaterThan(128);
    }
  });
});
