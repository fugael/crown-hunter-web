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

describe('asset-manifest integrity', () => {
  const manifest = loadManifest();

  it('contains exactly 18 unique ids and 18 unique paths', () => {
    expect(manifest).toHaveLength(18);
    expect(new Set(manifest.map((entry) => entry.id)).size).toBe(18);
    expect(new Set(manifest.map((entry) => entry.path)).size).toBe(18);
  });

  it('matches disk files, PNG magic bytes, IHDR metadata, byte size, and SHA-256', () => {
    for (const entry of manifest) {
      expect(entry.path.startsWith('/assets/sprites/')).toBe(true);
      const fileName = entry.path.slice('/assets/sprites/'.length);
      const diskPath = path.join(SPRITES_DIR, fileName);

      expect(fs.existsSync(diskPath), `Missing file: ${diskPath}`).toBe(true);
      const buf = fs.readFileSync(diskPath);
      expect(buf.length).toBeGreaterThan(26);
      expect(buf.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);

      const ihdr = readPngIhdr(buf);
      expect(ihdr.width).toBe(entry.width);
      expect(ihdr.height).toBe(entry.height);
      expect(ihdr.colorType).toBe(entry.colorType);
      expect(entry.hasAlpha).toBe(
        ihdr.colorType === 4 || ihdr.colorType === 6,
      );
      expect(buf.length).toBe(entry.bytes);

      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      expect(sha256).toBe(entry.sha256);
    }
  });

  it('contains no unexpected extra files in public/assets/sprites', () => {
    // Staged for PAKET C-3/C-4 (pending manifest registration)
    const stagedForLaterPackets = [
      'prop-lantern.png.png',
      'prop-cracked-rock.png.png',
      'backdrop-ashvalley-act1.jpg.jpeg',
      'fg-branches.png.png',
    ];
    const allowed = new Set([
      '.gitkeep',
      ...stagedForLaterPackets,
      ...manifest.map((entry) => path.basename(entry.path)),
    ]);
    const actualFiles = fs
      .readdirSync(SPRITES_DIR, { withFileTypes: true })
      .map((dirent) => dirent.name);

    const extras = actualFiles.filter((name) => !allowed.has(name));
    expect(extras).toEqual([]);
  });
});
