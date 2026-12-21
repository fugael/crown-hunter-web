import { describe, expect, it } from 'vitest';
import {
  parseVoicesCatalog,
  pickVoiceLineForTrigger,
} from '../../src/audio/VoiceCatalog';
import enLocale from '../../src/data/locales/en.json';
import trLocale from '../../src/data/locales/tr.json';
import voicesRaw from '../../src/data/voices.json';

describe('voices.json catalog & TR/EN i18n parity (F40)', () => {
  it('validates voices.json cleanly against VoicesCatalogSchema', () => {
    const catalog = parseVoicesCatalog(voicesRaw);
    expect(catalog.version).toBe(1);
    expect(catalog.voices.length).toBeGreaterThanOrEqual(5);

    const trDict = trLocale as Record<string, string>;
    const enDict = enLocale as Record<string, string>;

    for (const entry of catalog.voices) {
      expect(trDict[entry.localeKey]).toBeTruthy();
      expect(enDict[entry.localeKey]).toBeTruthy();
      expect(entry.dryWet).toBeGreaterThanOrEqual(0);
      expect(entry.dryWet).toBeLessThanOrEqual(1);
      expect(entry.semitoneShift).toBeGreaterThanOrEqual(1.5);
      expect(entry.semitoneShift).toBeLessThanOrEqual(3.0);
    }
  });

  it('picks valid Story Bible lines for dive telegraph, empty quiver, last crow death, and DSP test', () => {
    const catalog = parseVoicesCatalog(voicesRaw);

    const diveLine = pickVoiceLineForTrigger(catalog, 'dive_telegraph', 1, 0);
    const quiverLine = pickVoiceLineForTrigger(catalog, 'quiver_empty', 1, 0);
    const deathLine = pickVoiceLineForTrigger(catalog, 'last_crow_death', 3, 0);
    const dspLine = pickVoiceLineForTrigger(catalog, 'dsp_test', 1, 0);

    expect(diveLine?.localeKey).toBe('voice.act1.arrived');
    expect(quiverLine?.localeKey).toBe('voice.act1.quiverEmpty');
    expect(deathLine?.localeKey).toBe('voice.act1.closeDoor');
    expect(dspLine?.localeKey).toBe('voice.act1.closeDoor');
  });
});
