import { describe, expect, it } from 'vitest';
import { createCampaignState } from '../../src/core/campaign/CampaignState';
import { createMemoryStorageAdapter } from '../../src/core/save/SaveManager';
import { parseCutsceneScript } from '../../src/core/schemas/gameDataSchemas';
import openingRaw from '../../src/data/cutscenes/c01_opening.json';
import act1EndRaw from '../../src/data/cutscenes/c02_act1_end.json';
import enLocale from '../../src/data/locales/en.json';
import trLocale from '../../src/data/locales/tr.json';
import { createCutscenePlayer } from '../../src/render/CutsceneDirector';
import { createAppShell } from '../../src/ui/AppShell';

describe('Act I Cinematics (c01_opening, c02_act1_end) & Camp 1 Yarim-Ses (F52-F56)', () => {
  it('validates c01_opening.json and c02_act1_end.json schemas and TR/EN i18n keys, plays and skips cleanly', () => {
    const trDict = trLocale as Record<string, string>;
    const enDict = enLocale as Record<string, string>;

    for (const raw of [openingRaw, act1EndRaw]) {
      const parsed = parseCutsceneScript(raw);
      expect(parsed.skippable).toBe(true);
      for (const cmd of parsed.commands) {
        if (cmd.type === 'showSubtitle') {
          expect(trDict[cmd.i18nKey], `Missing tr key ${cmd.i18nKey}`).toBeTruthy();
          expect(enDict[cmd.i18nKey], `Missing en key ${cmd.i18nKey}`).toBeTruthy();
        }
        if (cmd.type === 'playVoice' && cmd.i18nKey) {
          expect(trDict[cmd.i18nKey], `Missing tr key ${cmd.i18nKey}`).toBeTruthy();
          expect(enDict[cmd.i18nKey], `Missing en key ${cmd.i18nKey}`).toBeTruthy();
        }
      }
    }

    // Play c01_opening to completion -> hands off to Node 1
    let c01Finished: { skipped: boolean; handoffNodeId: number | null } | null = null;
    const c01Voices: number[] = [];
    const p1 = createCutscenePlayer(openingRaw, {
      onPlayVoice: (v) => c01Voices.push(v.dryWet),
      onFinish: (res) => {
        c01Finished = { skipped: res.skipped, handoffNodeId: res.handoffNodeId };
      },
    });
    p1.start();
    for (let i = 0; i < 400; i++) {
      if (p1.step(0.15, false).status === 'completed') break;
    }
    expect(c01Finished).toEqual({ skipped: false, handoffNodeId: 1 });
    expect(c01Voices).toEqual([1.0]);

    // Skip c02_act1_end via 0.60s grace + 1.2s Space hold
    let c02Skipped = false;
    const p2 = createCutscenePlayer(act1EndRaw, {
      onFinish: (res) => {
        c02Skipped = res.skipped;
      },
    });
    p2.start();
    for (let i = 0; i < 20; i++) {
      p2.step(0.1, true);
    }
    expect(c02Skipped).toBe(true);
  });

  it('records distinct notebook entries and yarimSesAffinity for Camp 1 Choice A (threat) vs Choice B (peace), and unlocks Act II after Node 4', () => {
    // Choice A (Silent Threat)
    const campaignA = createCampaignState();
    const resA = campaignA.resolveCamp1Choice('threat');
    expect(resA.notebookEntry).toBe('camp1_threat_know_bird');
    expect(resA.affinityAfter).toBe(-10);
    expect(campaignA.getSnapshot().discoveredNotebookEntries).toContain(
      'camp1_threat_know_bird',
    );

    // Choice B (Wry Peace) via AppShell + persistence + Act I completion
    const storage = createMemoryStorageAdapter();
    const shell = createAppShell(storage);
    shell.startNewExpedition();
    shell.recordArenaVictory(1);
    shell.recordArenaVictory(2);
    shell.recordArenaVictory(3);
    shell.resolveCamp1Choice('peace');

    const afterCamp1 = shell.getCampaignSnapshot();
    expect(afterCamp1.yarimSesAffinity).toBe(15);
    expect(afterCamp1.discoveredNotebookEntries).toContain(
      'camp1_peace_three_notches',
    );

    // Defeat Node 4 (Blind Bell) -> Act II unlocked, 1st Iron Piece & Cracked Bell Shard saved
    const v4 = shell.recordArenaVictory(4);
    expect(v4.unlockedNodeId).toBe(5);
    expect(v4.unlockedRelicId).toBe('cracked_bell_shard');

    const reloaded = createAppShell(storage).getCampaignSnapshot();
    expect(reloaded.currentAct).toBe(2);
    expect(reloaded.unlockedNodeIds).toContain(5);
    expect(reloaded.unlockedRelicIds).toContain('cracked_bell_shard');
    expect(reloaded.discoveredNotebookEntries).toContain('act1_iron_piece_claimed');
    expect(reloaded.discoveredNotebookEntries).toContain('camp1_peace_three_notches');
  });
});
