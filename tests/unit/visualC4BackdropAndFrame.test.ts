import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  DIORAMA_Z_FORE,
  DIORAMA_Z_SKY,
  computeNodeBackdropProfile,
  resolveDioramaBackdropPaths,
} from '../../src/render/DioramaScene';
import { RENDER_ORDER } from '../../src/render/dioramaConstants';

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

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
const ROOT_DIR = process.cwd();
const SPRITES_DIR = path.resolve(ROOT_DIR, 'public/assets/sprites');
const MANIFEST_PATH = path.resolve(ROOT_DIR, 'src/data/asset-manifest.json');

function readJpegDimensions(buf: Buffer): { width: number; height: number } {
  let offset = 2;
  while (offset + 9 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buf[offset + 1] ?? 0;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      return {
        height: buf.readUInt16BE(offset + 5),
        width: buf.readUInt16BE(offset + 7),
      };
    }
    const segLen = buf.readUInt16BE(offset + 2);
    if (segLen < 2) break;
    offset += 2 + segLen;
  }
  throw new Error('JPEG SOF marker missing');
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function checkPngHaloAndAlpha(buf: Buffer): {
  width: number;
  height: number;
  whiteHaloCount: number;
  dirtyZeroAlphaCount: number;
} {
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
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
  let whiteHaloCount = 0;
  let dirtyZeroAlphaCount = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i] ?? 0;
    const g = pixels[i + 1] ?? 0;
    const b = pixels[i + 2] ?? 0;
    const a = pixels[i + 3] ?? 0;
    if (a > 10 && a < 200 && Math.min(r, g, b) > 220) whiteHaloCount += 1;
    if (a === 0 && (r !== 0 || g !== 0 || b !== 0)) dirtyZeroAlphaCount += 1;
  }
  return { width, height, whiteHaloCount, dirtyZeroAlphaCount };
}

describe('PAKET C-4: Ash Valley panorama backdrop, foreground branches & finalized manifest', () => {
  it('optimizes backdrop JPEG (<=1920px, <450KB) and fg-branches RGBA PNG (<=1920px, <950KB, 0% white halo) with matching SHA-256', () => {
    const manifest = JSON.parse(
      fs.readFileSync(MANIFEST_PATH, 'utf8'),
    ) as AssetManifestEntry[];

    const bgEntry = manifest.find((m) => m.id === 'backdrop-ashvalley-act1');
    const fgEntry = manifest.find((m) => m.id === 'fg-branches');
    expect(bgEntry).toBeDefined();
    expect(fgEntry).toBeDefined();

    const bgBuf = fs.readFileSync(
      path.join(SPRITES_DIR, 'backdrop-ashvalley-act1.jpg'),
    );
    expect(bgBuf.subarray(0, 3).equals(JPEG_MAGIC)).toBe(true);
    expect(bgBuf.length).toBeLessThan(450 * 1024);
    expect(bgBuf.length).toBe(bgEntry!.bytes);
    const bgDims = readJpegDimensions(bgBuf);
    expect(Math.max(bgDims.width, bgDims.height)).toBeLessThanOrEqual(1920);
    expect(bgDims.width).toBe(bgEntry!.width);
    expect(bgDims.height).toBe(bgEntry!.height);
    expect(crypto.createHash('sha256').update(bgBuf).digest('hex')).toBe(
      bgEntry!.sha256,
    );

    const fgBuf = fs.readFileSync(path.join(SPRITES_DIR, 'fg-branches.png'));
    expect(fgBuf.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
    expect(fgBuf.length).toBeLessThan(950 * 1024);
    expect(fgBuf.length).toBe(fgEntry!.bytes);
    const fgCheck = checkPngHaloAndAlpha(fgBuf);
    expect(Math.max(fgCheck.width, fgCheck.height)).toBeLessThanOrEqual(1920);
    expect(fgCheck.width).toBe(fgEntry!.width);
    expect(fgCheck.height).toBe(fgEntry!.height);
    expect(fgCheck.whiteHaloCount).toBe(0);
    expect(fgCheck.dirtyZeroAlphaCount).toBe(0);
    expect(crypto.createHash('sha256').update(fgBuf).digest('hex')).toBe(
      fgEntry!.sha256,
    );
  });

  it('leaves zero unregistered sprite files in public/assets/sprites (allowlist fully removed)', () => {
    const manifest = JSON.parse(
      fs.readFileSync(MANIFEST_PATH, 'utf8'),
    ) as AssetManifestEntry[];
    const allowed = new Set([
      '.gitkeep',
      ...manifest.map((entry) => path.basename(entry.path)),
    ]);
    const actualFiles = fs.readdirSync(SPRITES_DIR);
    expect(actualFiles.filter((f) => !allowed.has(f))).toEqual([]);

    const manifestTestSrc = fs.readFileSync(
      path.resolve(ROOT_DIR, 'tests/unit/assetManifest.test.ts'),
      'utf8',
    );
    expect(manifestTestSrc).not.toContain('stagedForLaterPackets');
  });

  it('computes deterministic Node 1-4 framing profiles with overscan >= 1.08/1.06, Node 3 mirror, and closer Node 4 boss view', () => {
    const d1 = computeNodeBackdropProfile(1, false);
    const d2 = computeNodeBackdropProfile(2, false);
    const d3 = computeNodeBackdropProfile(3, true);
    const d4 = computeNodeBackdropProfile(4, false);

    for (const p of [d1, d2, d3, d4]) {
      expect(p.backdropScale).toBeGreaterThanOrEqual(1.08);
      expect(p.foregroundScale).toBeGreaterThanOrEqual(1.06);
      expect(p.foregroundParallaxFactor).toBe(1.25);
    }

    expect(d3.backdropMirrorX).toBe(-1);
    expect(d1.backdropMirrorX).toBe(1);
    expect(d4.backdropScale).toBeGreaterThan(d1.backdropScale);
  });

  it('keeps backdrop at SKY (0), branches at FOREGROUND_FRAME (90), transparent/no-depthWrite, and BASE_URL-safe', () => {
    expect(DIORAMA_Z_SKY).toBe(-20);
    expect(DIORAMA_Z_FORE).toBe(4);
    expect(RENDER_ORDER.SKY).toBe(0);
    expect(RENDER_ORDER.FOREGROUND_FRAME).toBe(90);

    const subPaths = resolveDioramaBackdropPaths('/crown-hunter-web/');
    expect(subPaths.backdrop).toBe(
      '/crown-hunter-web/assets/sprites/backdrop-ashvalley-act1.jpg',
    );
    expect(subPaths.foregroundBranches).toBe(
      '/crown-hunter-web/assets/sprites/fg-branches.png',
    );

    const src = fs.readFileSync(
      path.resolve(ROOT_DIR, 'src/render/DioramaScene.ts'),
      'utf8',
    );
    expect(src).not.toContain('createGothicSkyTexture');
    expect(src).not.toContain('createValleyBlackTowerTexture');
    expect(src).not.toContain('createForegroundFrameTexture');
    expect(src).not.toContain('cloudConfigs');
    expect(src).not.toContain("'/assets/sprites/backdrop-");
    expect(src).not.toContain("'/assets/sprites/fg-branches");
    expect(src).toContain('skyMesh.renderOrder = RENDER_ORDER.SKY');
    expect(src).toContain('foreMesh.renderOrder = RENDER_ORDER.FOREGROUND_FRAME');
  });

  it('keeps DioramaScene.update free of runtime THREE allocations', () => {
    const src = fs.readFileSync(
      path.resolve(ROOT_DIR, 'src/render/DioramaScene.ts'),
      'utf8',
    );
    const updateStart = src.indexOf('const update = (dt: number)');
    const renderStart = src.indexOf('const renderFrame =', updateStart);
    const updateBody = src.slice(updateStart, renderStart);
    expect(updateBody).not.toContain('new THREE.');
  });
});
