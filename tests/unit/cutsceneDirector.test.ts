import { describe, expect, it } from 'vitest';
import preludeRaw from '../../src/data/cutscenes/c00_prelude_preview.json';
import {
  CUTSCENE_SKIP_HOLD_SEC,
  createCutscenePlayer,
} from '../../src/render/CutsceneDirector';

describe('CutsceneDirector / CutscenePlayer (F45)', () => {
  it('runs c00_prelude_preview.json commands, pauses on triggerChoice, plays voice/sfx, and hands off to Node 1', () => {
    const playedVoices: { id: string; dryWet: number }[] = [];
    const playedSfx: string[] = [];
    let resolvedChoice: { choiceId: string; optionId: string } | null = null;
    let finishResult: {
      skipped: boolean;
      handoffNodeId: number | null;
      chosenOptions: Readonly<Record<string, string>>;
    } | null = null;

    const player = createCutscenePlayer(preludeRaw, {
      onPlayVoice: (p) => {
        playedVoices.push({ id: p.id, dryWet: p.dryWet });
      },
      onPlaySfx: (id) => {
        playedSfx.push(id);
      },
      onChoiceResolved: (choiceId, optionId) => {
        resolvedChoice = { choiceId, optionId };
      },
      onFinish: (res) => {
        finishResult = res;
      },
    });

    player.start();
    expect(player.getState().status).toBe('playing');
    expect(player.getState().layers).toHaveLength(1);

    // Step through showLayer + inkReveal + tweenCamera + playVoice + 2 subtitles until triggerChoice
    for (let i = 0; i < 120; i++) {
      const state = player.step(0.15, false);
      if (state.status === 'waiting_choice') break;
    }

    const waiting = player.getState();
    expect(waiting.status).toBe('waiting_choice');
    expect(waiting.activeChoice?.choiceId).toBe('prelude_stance');
    expect(waiting.activeChoice?.options).toHaveLength(2);
    expect(playedVoices).toEqual([{ id: 'act1_arrived', dryWet: 1.0 }]);

    // Resolve interactive choice -> plays bow_release_hunter + handoffToGameplay(1)
    expect(player.selectChoice('draw_bow')).toBe(true);
    expect(resolvedChoice).toEqual({
      choiceId: 'prelude_stance',
      optionId: 'draw_bow',
    });
    expect(playedSfx).toContain('bow_release_hunter');
    expect(player.getState().status).toBe('completed');
    expect(finishResult).toEqual({
      skipped: false,
      handoffNodeId: 1,
      chosenOptions: { prelude_stance: 'draw_bow' },
    });
  });

  it('skips cleanly only after holding Space for 1.2s (CUTSCENE_SKIP_HOLD_SEC)', () => {
    let finishResult: {
      skipped: boolean;
      handoffNodeId: number | null;
    } | null = null;

    const player = createCutscenePlayer(preludeRaw, {
      onFinish: (res) => {
        finishResult = { skipped: res.skipped, handoffNodeId: res.handoffNodeId };
      },
    });
    player.start();

    // Advance past 0.60s skip grace window before holding Space
    for (let i = 0; i < 6; i++) {
      player.step(0.1, false);
    }

    // Hold for 0.8s -> should NOT skip yet
    for (let i = 0; i < 8; i++) {
      player.step(0.1, true);
    }
    expect(player.getState().status).toBe('playing');
    expect(player.getState().skipProgress).toBeCloseTo(0.8 / CUTSCENE_SKIP_HOLD_SEC, 2);

    // Release briefly -> skip progress decays
    player.step(0.1, false);
    expect(player.getState().skipHoldSec).toBeLessThan(0.8);

    // Hold continuously for 1.3s -> triggers skip with handoffNodeId preserved
    for (let i = 0; i < 13; i++) {
      player.step(0.1, true);
    }
    expect(player.getState().status).toBe('skipped');
    expect(finishResult).toEqual({ skipped: true, handoffNodeId: 1 });
  });

  it('tweens showLayer opacity smoothly across durationSec instead of snapping instantly (P2)', () => {
    const fadeScript = {
      version: 1,
      id: 'fade_test',
      skippable: true,
      commands: [
        {
          type: 'showLayer',
          asset: '/assets/sprites/lore-000.png',
          zDepth: -4,
          opacity: 1,
          durationSec: 1.0,
        },
        {
          type: 'showLayer',
          asset: '/assets/sprites/lore-000.png',
          zDepth: -4,
          opacity: 0,
          durationSec: 1.0,
        },
      ],
    };

    const player = createCutscenePlayer(fadeScript);
    player.start();
    // Immediately after start, opacity starts at 0 (not snapped to 1)
    expect(player.getState().layers[0]?.opacity).toBeCloseTo(0, 5);

    // Midpoint of fade-in (step respects 0.25s dt clamp)
    player.step(0.25, false);
    player.step(0.25, false);
    expect(player.getState().layers[0]?.opacity).toBeCloseTo(0.5, 4);

    // Finish fade-in -> starts fade-out from 1.0
    player.step(0.25, false);
    player.step(0.25, false);
    expect(player.getState().layers[0]?.opacity).toBeCloseTo(1.0, 4);

    // Midpoint of fade-out
    player.step(0.25, false);
    player.step(0.25, false);
    expect(player.getState().layers[0]?.opacity).toBeCloseTo(0.5, 4);

    // Complete fade-out
    player.step(0.25, false);
    player.step(0.25, false);
    expect(player.getState().layers[0]?.opacity).toBeCloseTo(0, 4);
    expect(player.getState().status).toBe('completed');
  });
});
