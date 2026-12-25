import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

interface AssetManifestEntry {
  id: string;
  path: string;
  sourceUnityPath: string;
  role: string;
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
const MANIFEST_PATH = path.resolve(ROOT_DIR, 'src/data/asset-manifest.json');
const SPRITES_DIR = path.resolve(ROOT_DIR, 'public/assets/sprites');

function loadManifest(): AssetManifestEntry[] {
  const raw = fs.readFileSync(MANIFEST_PATH, 'utf8');
  return JSON.parse(raw) as AssetManifestEntry[];
}

function readPngIhdr(buf: Buffer): {
  width: number;
  height: number;
  colorType: number;
} {
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    colorType: buf.readUInt8(25),
  };
}

function readJpegDimensions(buf: Buffer): { width: number; height: number } {
  let offset = 2;
  while (offset + 9 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buf[offset + 1] ?? 0;
    if (
      marker === 0xc0 ||
      marker === 0xc1 ||
      marker === 0xc2
    ) {
      return {
        height: buf.readUInt16BE(offset + 5),
        width: buf.readUInt16BE(offset + 7),
      };
    }
    const segmentLen = buf.readUInt16BE(offset + 2);
    if (segmentLen < 2) break;
    offset += 2 + segmentLen;
  }
  throw new Error('Could not find JPEG SOF marker.');
}

describe('asset-manifest integrity', () => {
  const manifest = loadManifest();

  it('contains exactly 24 unique ids and 24 unique paths', () => {
    expect(manifest).toHaveLength(24);
    expect(new Set(manifest.map((entry) => entry.id)).size).toBe(24);
    expect(new Set(manifest.map((entry) => entry.path)).size).toBe(24);
  });

  it('matches disk files, PNG/JPEG magic bytes, dimensions, byte size, and SHA-256', () => {
    for (const entry of manifest) {
      expect(entry.path.startsWith('/assets/sprites/')).toBe(true);
      const fileName = entry.path.slice('/assets/sprites/'.length);
      const diskPath = path.join(SPRITES_DIR, fileName);

      expect(fs.existsSync(diskPath), `Missing file: ${diskPath}`).toBe(true);
      const buf = fs.readFileSync(diskPath);
      expect(buf.length).toBeGreaterThan(26);

      if (fileName.endsWith('.jpg') || fileName.endsWith('.jpeg')) {
        expect(buf.subarray(0, 3).equals(JPEG_MAGIC)).toBe(true);
        const dims = readJpegDimensions(buf);
        expect(dims.width).toBe(entry.width);
        expect(dims.height).toBe(entry.height);
        expect(entry.hasAlpha).toBe(false);
      } else {
        expect(buf.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
        const ihdr = readPngIhdr(buf);
        expect(ihdr.width).toBe(entry.width);
        expect(ihdr.height).toBe(entry.height);
        expect(ihdr.colorType).toBe(entry.colorType);
        expect(entry.hasAlpha).toBe(
          ihdr.colorType === 4 || ihdr.colorType === 6,
        );
      }
      expect(buf.length).toBe(entry.bytes);

      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      expect(sha256).toBe(entry.sha256);
    }
  });

  it('contains no unexpected extra files in public/assets/sprites', () => {
    const allowed = new Set([
      '.gitkeep',
      ...manifest.map((entry) => path.basename(entry.path)),
    ]);
    const actualFiles = fs
      .readdirSync(SPRITES_DIR, { withFileTypes: true })
      .map((dirent) => dirent.name);

    const extras = actualFiles.filter((name) => !allowed.has(name));
    expect(extras).toEqual([]);
  });
});
