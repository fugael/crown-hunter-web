import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AMBIENCE_ASSET_PATHS } from '../../src/audio/AmbienceController';
import { REAL_CROW_VOICE_PATHS } from '../../src/audio/CrowVoiceDsp';
import {
  BOW_DRAW_CREAK_PATH,
  SFX_ASSET_PATHS,
} from '../../src/audio/SfxLibrary';

const ROOT_DIR = process.cwd();
const AUDIO_DIR = path.resolve(ROOT_DIR, 'public/assets/audio');
const LICENSES_PATH = path.join(AUDIO_DIR, 'LICENSES.md');
const SRC_AUDIO_DIR = path.resolve(ROOT_DIR, 'src/audio');

describe('Real CC0/PD Audio Assets Integrity & Zero-Synth Audit', () => {
  it('verifies every referenced .ogg file exists on disk, has valid OggS header (>1KB), and is catalogued in LICENSES.md', () => {
    expect(fs.existsSync(LICENSES_PATH)).toBe(true);
    const licensesContent = fs.readFileSync(LICENSES_PATH, 'utf8');

    const allRelativePaths = new Set<string>([
      BOW_DRAW_CREAK_PATH,
      ...Object.values(SFX_ASSET_PATHS),
      ...Object.values(AMBIENCE_ASSET_PATHS),
      ...REAL_CROW_VOICE_PATHS,
    ]);

    expect(allRelativePaths.size).toBe(41);

    for (const relPath of allRelativePaths) {
      const fullPath = path.join(AUDIO_DIR, relPath);
      expect(fs.existsSync(fullPath), `Missing audio asset: ${relPath}`).toBe(true);

      const bytes = fs.readFileSync(fullPath);
      expect(bytes.byteLength, `Audio file too small/empty: ${relPath}`).toBeGreaterThan(
        1000,
      );
      // Verify genuine Ogg container magic bytes "OggS"
      const magic = bytes.subarray(0, 4).toString('ascii');
      expect(magic, `Invalid OggS header in ${relPath}`).toBe('OggS');

      // Verify individual asset entry in LICENSES.md
      expect(
        licensesContent,
        `Missing LICENSES.md entry for ${relPath}`,
      ).toContain(`\`${relPath}\``);
    }
  });

  it('guarantees zero oscillator or constant-source synthesis remains in src/audio/', () => {
    const forbiddenSynthPatterns = [
      'createOscillator',
      'OscillatorNode',
      'createConstantSource',
    ];
    const collectAudioTsFiles = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          out.push(...collectAudioTsFiles(full));
        } else if (entry.isFile() && entry.name.endsWith('.ts')) {
          out.push(full);
        }
      }
      return out;
    };

    const files = collectAudioTsFiles(SRC_AUDIO_DIR);
    expect(files.length).toBeGreaterThanOrEqual(5);

    for (const fullPath of files) {
      const rel = path.relative(ROOT_DIR, fullPath).replace(/\\/g, '/');
      const content = fs.readFileSync(fullPath, 'utf8');
      for (const pattern of forbiddenSynthPatterns) {
        expect(
          content,
          `Synthetic audio API "${pattern}" forbidden in ${rel}`,
        ).not.toContain(pattern);
      }
    }
  });
});
