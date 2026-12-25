import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createBlindBellRig } from '../../src/render/BlindBellRig';
import {
  RIG_LAB_PRESETS,
  buildRigLabBossSnapshot,
  isRigLabRequested,
} from '../../src/render/RigLabPreview';

const ROOT_DIR = process.cwd();
const ALLOWED_HEX_TOKENS = new Set([
  '#0E0E10',
  '#F2EFE9',
  '#6B6B70',
  '#B4B0A8',
  '#B81D24',
  '#29B6C9',
  '#C9A45C',
]);
const FORBIDDEN_FONTS = [
  'Arial',
  'LiberationSans',
  'Helvetica',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
];

describe('PAKET C-2b-4: Isolated ?riglab=1 live Blind Bell preview room', () => {
  it('detects ?riglab=1 / ?riglab=true and keeps RigLabPreview dynamically imported in main.ts', () => {
    expect(isRigLabRequested('?riglab=1')).toBe(true);
    expect(isRigLabRequested('?foo=1&riglab=true')).toBe(true);
    expect(isRigLabRequested('')).toBe(false);
    expect(isRigLabRequested('?riglab=0')).toBe(false);
    expect(isRigLabRequested('?riglab=false')).toBe(false);

    const mainSrc = fs.readFileSync(
      path.resolve(ROOT_DIR, 'src/main.ts'),
      'utf8',
    );
    expect(mainSrc).not.toMatch(/import\s+[^;]*from\s+['"]\.\/render\/RigLabPreview['"]/);
    expect(mainSrc).toContain("import('./render/RigLabPreview')");
  });

  it('builds valid BlindBellSnapshots for all 7 presets and runs cleanly through headless createBlindBellRig', () => {
    expect(RIG_LAB_PRESETS).toHaveLength(7);

    const rig = createBlindBellRig();
    for (const preset of RIG_LAB_PRESETS) {
      const snap = buildRigLabBossSnapshot(preset.id, 0.75, {
        facingX: -1,
        swayMode: 'normal',
      });
      expect(snap.bossId).toBe('blind_bell');
      expect(snap.active).toBe(true);

      if (preset.id === 'double_dive') {
        expect(snap.isDoubleDiveChain).toBe(true);
      } else if (preset.id === 'phase_transition') {
        expect(snap.isPhaseTransition).toBe(true);
      } else if (preset.id === 'parry_staggered') {
        expect(snap.isParryStaggered).toBe(true);
      } else if (preset.id === 'deafened') {
        expect(snap.state).toBe('deafened');
        expect(snap.isDeafened).toBe(true);
      }

      expect(() => rig.syncState(snap, 1 / 60)).not.toThrow();
    }
    rig.dispose();
  });

  it('respects sway modes and binds RigLabPreview to authoritative Blind Bell pendulum/DPR constants', () => {
    const t = 0.4;
    const offSnap = buildRigLabBossSnapshot('patrol', t, { swayMode: 'off' });
    const normalSnap = buildRigLabBossSnapshot('patrol', t, { swayMode: 'normal' });
    const heavySnap = buildRigLabBossSnapshot('patrol', t, { swayMode: 'heavy' });

    expect(offSnap.bellSwayRad).toBe(0);
    expect(Math.abs(heavySnap.bellSwayRad)).toBeGreaterThan(
      Math.abs(normalSnap.bellSwayRad),
    );

    const rigLabSrc = fs.readFileSync(
      path.resolve(ROOT_DIR, 'src/render/RigLabPreview.ts'),
      'utf8',
    );
    expect(rigLabSrc).toContain('BLIND_BELL_PIVOT_OFFSET_Y');
    expect(rigLabSrc).toContain('BLIND_BELL_PENDULUM_LENGTH');
    expect(rigLabSrc).toContain('clampDevicePixelRatio');
  });

  it('prevents innerHTML XSS and stays strictly inside the 4-color palette and offline font list', () => {
    const rigLabSrc = fs.readFileSync(
      path.resolve(ROOT_DIR, 'src/render/RigLabPreview.ts'),
      'utf8',
    );
    expect(rigLabSrc).not.toContain('innerHTML');
    expect(rigLabSrc).not.toContain('outerHTML');

    for (const font of FORBIDDEN_FONTS) {
      expect(rigLabSrc, `Forbidden font "${font}" in RigLabPreview.ts`).not.toContain(
        font,
      );
    }

    const cssHexMatches = rigLabSrc.match(/#[0-9a-fA-F]{6}\b/g) ?? [];
    for (const hex of cssHexMatches) {
      expect(
        ALLOWED_HEX_TOKENS.has(hex.toUpperCase()),
        `Off-palette hex color "${hex}" in RigLabPreview.ts`,
      ).toBe(true);
    }

    const zeroGcStart = rigLabSrc.indexOf('const updateGizmos');
    const resizeStart = rigLabSrc.indexOf('const onResize', zeroGcStart);
    const loopBody = rigLabSrc.slice(zeroGcStart, resizeStart);
    expect(loopBody).not.toContain('new THREE.');
  });
});
