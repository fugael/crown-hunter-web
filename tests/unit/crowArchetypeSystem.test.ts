import { describe, expect, it } from 'vitest';
import crowsRaw from '../../src/data/crows.json';
import { createCrowArchetypeSystem } from '../../src/core/ai/CrowArchetypeSystem';
import { parseCrowsConfig } from '../../src/core/schemas/gameDataSchemas';

describe('CrowArchetypeSystem & crows.json', () => {
  const config = parseCrowsConfig(crowsRaw);

  it('loads all 6 GDD archetypes from real src/data/crows.json', () => {
    const sys = createCrowArchetypeSystem(config);
    expect(sys.getAllProfiles().map((p) => p.id)).toEqual([
      'carrion',
      'scout',
      'armored',
      'shrieker',
      'thief',
      'carrier',
    ]);
  });

  it('spawns 2 minis only on normal death for carrier, never on pin_shatter or parry', () => {
    const sys = createCrowArchetypeSystem(config);

    sys.spawnCrow({ id: 1, archetypeId: 'carrier', x: 8, y: 4 });
    const normalKill = sys.applyDamage(1, 100, { cause: 'normal' });
    expect(normalKill!.died).toBe(true);
    expect(normalKill!.spawnedMiniCount).toBe(2);

    sys.spawnCrow({ id: 2, archetypeId: 'carrier', x: 8, y: 4 });
    const shatterKill = sys.applyDamage(2, 100, { cause: 'pin_shatter' });
    expect(shatterKill!.died).toBe(true);
    expect(shatterKill!.spawnedMiniCount).toBe(0);

    sys.spawnCrow({ id: 3, archetypeId: 'carrier', x: 8, y: 4 });
    const parryKill = sys.applyDamage(3, 100, { cause: 'parry' });
    expect(parryKill!.died).toBe(true);
    expect(parryKill!.spawnedMiniCount).toBe(0);
  });

  it('handles armored break, shrieker silence, scout dive countdown, and feint retreat', () => {
    const sys = createCrowArchetypeSystem(config);

    sys.spawnCrow({ id: 1, archetypeId: 'armored', x: 10, y: 5 });
    expect(sys.getCrow(1)!.frontArmorIntact).toBe(true);
    const hit = sys.applyDamage(1, 20, { breaksFrontArmor: true });
    expect(hit!.armorBroken).toBe(true);
    expect(sys.getCrow(1)!.frontArmorIntact).toBe(false);

    sys.spawnCrow({ id: 2, archetypeId: 'shrieker', x: 12, y: 7 });
    expect(sys.applySilence(2, 5.0)).toBe(true);
    expect(sys.getCrow(2)!.aiState).toBe('silenced');
    expect(sys.applySilence(1, 5.0)).toBe(false);
    sys.stepCrow(2, 5.0);
    expect(sys.getCrow(2)!.aiState).toBe('orbit');

    sys.spawnCrow({ id: 3, archetypeId: 'scout', x: 12, y: 6 });
    expect(sys.beginDive(3, 0.5)).toBe(true);
    expect(sys.getCrow(3)!.aiState).toBe('telegraph');
    sys.stepCrow(3, 0.5);
    expect(sys.getCrow(3)!.aiState).toBe('diving');

    const diving1 = sys.stepCrow(3, 0.4, { diveDurationSec: 1.6 });
    expect(diving1!.diveProgress).toBeGreaterThan(0);
    expect(diving1!.timeToImpactSec).toBeLessThan(1.6);

    const feinted = sys.stepCrow(3, 0.4, {
      diveDurationSec: 1.6,
      triggerFeint: true,
    });
    expect(feinted!.aiState).toBe('feint_retreat');
    expect(feinted!.hasAttackToken).toBe(false);
    expect(feinted!.timeToImpactSec).toBe(Number.POSITIVE_INFINITY);

    sys.stepCrow(3, 0.6);
    expect(sys.getCrow(3)!.aiState).toBe('orbit');
  });
});
