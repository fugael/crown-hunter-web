import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SFX_ASSET_PATHS, type SfxId } from '../../src/audio/SfxLibrary';
import { parseCutsceneScript } from '../../src/core/schemas/gameDataSchemas';
import c02Raw from '../../src/data/cutscenes/c02_act1_end.json';
import enLocale from '../../src/data/locales/en.json';
import trLocale from '../../src/data/locales/tr.json';
import {
  CUTSCENE_SKIP_DRAIN_MULT,
  CUTSCENE_SKIP_GRACE_SEC,
  CUTSCENE_SKIP_HOLD_SEC,
  createCutscenePlayer,
} from '../../src/render/CutsceneDirector';

const PUBLIC_DIR = path.resolve(process.cwd(), 'public');
const AUDIO_DIR = path.resolve(PUBLIC_DIR, 'assets/audio');

describe('Paket B-4: Cutscene 2 (Names Beneath the Bell) & Grace-Guarded Hold-to-Skip', () => {
  it('runs the full 5-beat c02 storyboard (>=24s), references real PNG/OGG assets, and triggers Yarim-Ses whisper', () => {
    const parsed = parseCutsceneScript(c02Raw);
    const seenAssets = new Set<string>();
    const seenSfx: string[] = [];
    const seenSubtitles: string[] = [];
    const seenVoices: string[] = [];
    let finishCalls = 0;

    for (const cmd of parsed.commands) {
      if (cmd.type === 'showLayer') {
        seenAssets.add(cmd.asset);
        const rel = cmd.asset.startsWith('/') ? cmd.asset.slice(1) : cmd.asset;
        expect(
          fs.existsSync(path.join(PUBLIC_DIR, rel)),
          `Missing sprite asset ${rel}`,
        ).toBe(true);
      }
      if (cmd.type === 'playSfx') {
        const sfxRel = SFX_ASSET_PATHS[cmd.id as SfxId];
        expect(sfxRel, `Unknown SfxId ${cmd.id}`).toBeTruthy();
        expect(
          fs.existsSync(path.join(AUDIO_DIR, sfxRel)),
          `Missing OGG asset ${sfxRel}`,
        ).toBe(true);
      }
    }

    const player = createCutscenePlayer(c02Raw, {
      onPlaySfx: (id) => seenSfx.push(id),
      onPlayVoice: (v) => seenVoices.push(v.i18nKey ?? v.id),
      onFinish: () => {
        finishCalls += 1;
      },
    });
    player.start();

    let totalElapsed = 0;
    const stepDt = 0.2;
    let lastSub: string | null = null;
    for (let i = 0; i < 200; i++) {
      const state = player.step(stepDt, false);
      totalElapsed = state.elapsedSec;
      if (state.activeSubtitle && state.activeSubtitle.i18nKey !== lastSub) {
        lastSub = state.activeSubtitle.i18nKey;
        seenSubtitles.push(lastSub);
      }
      if (state.status === 'completed') break;
    }

    expect(totalElapsed).toBeGreaterThanOrEqual(24);
    expect(seenSubtitles.length).toBeGreaterThanOrEqual(4);
    expect(seenSubtitles).toContain('c02.beat1');
    expect(seenSubtitles).toContain('c02.ironPiece');
    expect(seenSubtitles).toContain('c02.twelveSeals');
    expect(seenSubtitles).toContain('c02.yarimLine');
    expect(seenSubtitles).toContain('c02.act1Complete');
    expect(seenVoices).toContain('c02.yarimLine');
    expect(seenSfx.length).toBeGreaterThanOrEqual(3);
    expect(seenAssets.size).toBe(4);
    expect(finishCalls).toBe(1);
  });

  it('ignores Space input during the initial 0.60s grace period', () => {
    expect(CUTSCENE_SKIP_GRACE_SEC).toBeCloseTo(0.6, 4);
    let finished = false;
    const player = createCutscenePlayer(c02Raw, {
      onFinish: () => {
        finished = true;
      },
    });
    player.start();

    // Hold Space continuously for 0.55s -> progress stays strictly 0
    player.step(0.25, true);
    player.step(0.25, true);
    const state = player.step(0.05, true);

    expect(state.skipHoldSec).toBe(0);
    expect(state.skipProgress).toBe(0);
    expect(state.status).toBe('playing');
    expect(finished).toBe(false);
  });

  it('drains hold progress at 1.5x when released early and skips cleanly after 1.20s continuous hold', () => {
    expect(CUTSCENE_SKIP_HOLD_SEC).toBeCloseTo(1.2, 4);
    expect(CUTSCENE_SKIP_DRAIN_MULT).toBeCloseTo(1.5, 4);

    let finishResult: { skipped: boolean } | null = null;
    const player = createCutscenePlayer(c02Raw, {
      onFinish: (res) => {
        finishResult = { skipped: res.skipped };
      },
    });
    player.start();

    // Advance past 0.60s grace period
    for (let i = 0; i < 6; i++) player.step(0.1, false);

    // Hold for 0.70s -> not skipped yet
    for (let i = 0; i < 7; i++) player.step(0.1, true);
    const heldState = player.getState();
    expect(heldState.status).toBe('playing');
    expect(heldState.skipHoldSec).toBeCloseTo(0.7, 3);

    // Release for 0.20s -> drains by 0.20 * 1.5 = 0.30s -> 0.40s left
    player.step(0.2, false);
    expect(player.getState().skipHoldSec).toBeCloseTo(0.4, 3);

    // Drain completely to 0
    for (let i = 0; i < 5; i++) player.step(0.1, false);
    expect(player.getState().skipHoldSec).toBe(0);

    // Hold continuously for 1.20s -> cleanly skipped
    for (let i = 0; i < 12; i++) player.step(0.1, true);
    expect(player.getState().status).toBe('skipped');
    expect(finishResult).toEqual({ skipped: true });
  });

  it('emits onFinish / handoff exactly once for both natural completion and skip', () => {
    let naturalCalls = 0;
    const pNatural = createCutscenePlayer(c02Raw, {
      onFinish: () => {
        naturalCalls += 1;
      },
    });
    pNatural.start();
    for (let i = 0; i < 200; i++) {
      if (pNatural.step(0.2, false).status === 'completed') break;
    }
    pNatural.step(0.2, false);
    expect(naturalCalls).toBe(1);

    let skipCalls = 0;
    const pSkip = createCutscenePlayer(c02Raw, {
      onFinish: () => {
        skipCalls += 1;
      },
    });
    pSkip.start();
    for (let i = 0; i < 6; i++) pSkip.step(0.1, false);
    for (let i = 0; i < 14; i++) pSkip.step(0.1, true);
    pSkip.step(0.2, true);
    expect(skipCalls).toBe(1);
  });

  it('keeps all c02 TR and EN keys in 1:1 parity with required Yarim-Ses line', () => {
    const tr = trLocale as Record<string, string>;
    const en = enLocale as Record<string, string>;
    for (const key of [
      'cutscene.speaker.yarimSes',
      'c02.beat1',
      'c02.ironPiece',
      'c02.twelveSeals',
      'c02.yarimLine',
      'c02.act1Complete',
    ]) {
      expect(tr[key], `Missing tr key ${key}`).toBeTruthy();
      expect(en[key], `Missing en key ${key}`).toBeTruthy();
    }
    expect(tr['c02.yarimLine']).toContain('Kapıyı... sen sürgüledin.');
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
  });
});
