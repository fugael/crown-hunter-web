import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMemoryStorageAdapter } from '../../src/core/save/SaveManager';
import enLocale from '../../src/data/locales/en.json';
import trLocale from '../../src/data/locales/tr.json';
import { createAppShell } from '../../src/ui/AppShell';

const ROOT_DIR = process.cwd();
const UI_DIR = path.resolve(ROOT_DIR, 'src/ui');
const CUTSCENE_PATH = path.resolve(ROOT_DIR, 'src/render/CutsceneDirector.ts');

const FORBIDDEN_FONT_TERMS = [
  'Arial',
  'LiberationSans',
  'Helvetica',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
];

function collectFiles(dir: string, ext: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full, ext));
    } else if (entry.isFile() && entry.name.endsWith(ext)) {
      out.push(full);
    }
  }
  return out;
}

describe('AppShell Flow, Save Persistence & Static UI i18n/Font Audit (F51)', () => {
  it('persists full CampaignState + Relics + Half-Voice + Settings across AppShell reload', () => {
    const storage = createMemoryStorageAdapter();
    const shell = createAppShell(storage);

    expect(shell.getScreen()).toBe('main_menu');
    expect(shell.hasExistingSave()).toBe(false);

    // Start new expedition -> cutscene
    shell.startNewExpedition();
    expect(shell.getScreen()).toBe('cutscene');
    expect(shell.hasExistingSave()).toBe(true);

    // Win Node 1 and Node 2 -> unlocks tarred_arrowhead
    shell.setScreen('arena');
    const v1 = shell.recordArenaVictory(1);
    expect(v1.unlockedNodeId).toBe(2);
    expect(shell.getScreen()).toBe('lore_card');
    expect(shell.hasUnreadNotebookEntries()).toBe(true);
    shell.markNotebookSeen();
    expect(shell.hasUnreadNotebookEntries()).toBe(false);

    shell.recordArenaVictory(2);
    expect(shell.equipRelic('tarred_arrowhead')).toBe(true);

    // Defeat on Node 3 steals tarred_arrowhead; mid-combat recovery restores it
    const loss = shell.recordArenaDefeat(3);
    expect(loss.stolenRelicId).toBe('tarred_arrowhead');
    expect(shell.recordMidCombatRelicRecovery()).toBe('tarred_arrowhead');

    // Camp Half-Voice peace choice + settings persistence
    shell.resolveYarimSesChoice('peace');
    shell.applySettings({
      ...shell.getSettings(),
      locale: 'en',
      masterVolume: 0.6,
      shaderIntensity: 0.75,
      screenShakeIntensity: 0.5,
    });

    // Reload a brand-new AppShell from the same storage adapter
    const reloaded = createAppShell(storage);
    expect(reloaded.hasExistingSave()).toBe(true);
    const snap = reloaded.getCampaignSnapshot();
    expect(snap.clearedNodeIds).toEqual([1, 2]);
    expect(snap.equippedRelicIds).toContain('tarred_arrowhead');
    expect(snap.unlockedRelicIds).toContain('yarim_ses_feather');
    expect(snap.yarimSesAffinity).toBe(25);
    expect(reloaded.getSettings().locale).toBe('en');
    expect(reloaded.getSettings().masterVolume).toBe(0.6);
    expect(reloaded.getSettings().screenShakeIntensity).toBe(0.5);
  });

  it('guarantees every literal t(...) key in UI & CutsceneDirector exists in both tr.json and en.json, with zero forbidden fonts', () => {
    const trDict = trLocale as Record<string, string>;
    const enDict = enLocale as Record<string, string>;

    const files = [
      ...collectFiles(UI_DIR, '.ts'),
      ...collectFiles(UI_DIR, '.css'),
      CUTSCENE_PATH,
    ];
    expect(files.length).toBeGreaterThanOrEqual(8);

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      for (const term of FORBIDDEN_FONT_TERMS) {
        expect(content, `Forbidden font/CDN "${term}" in ${file}`).not.toContain(
          term,
        );
      }

      if (file.endsWith('.ts')) {
        const keyMatches = content.matchAll(/\bt\(\s*'([a-zA-Z0-9_.]+)'/g);
        for (const match of keyMatches) {
          const key = match[1]!;
          expect(trDict[key], `Missing tr.json key "${key}" from ${file}`).toBeTruthy();
          expect(enDict[key], `Missing en.json key "${key}" from ${file}`).toBeTruthy();
        }
      }
    }
  });
});
