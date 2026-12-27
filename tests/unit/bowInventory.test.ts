import { describe, expect, it } from 'vitest';
import bowsRaw from '../../src/data/bows.json';
import {
  createBowInventory,
  resolveArmorInteraction,
} from '../../src/core/combat/BowInventory';
import { parseBowsConfig } from '../../src/core/schemas/gameDataSchemas';

describe('BowInventory & bows.json', () => {
  const config = parseBowsConfig(bowsRaw);

  it('loads real src/data/bows.json matching GDD v1.0 3B values', () => {
    expect(config.version).toBe(1);
    expect(config.bows).toHaveLength(3);

    const inv = createBowInventory(config);
    expect(inv.getAllProfiles().map((b) => b.id)).toEqual([
      'hunter',
      'willow',
      'bone',
    ]);

    const hunter = inv.getProfile('hunter');
    expect(hunter.unlockNodeId).toBe(1);
    expect(hunter.fullDrawTimeSec).toBe(0.82);
    expect(hunter.launchSpeed).toBe(21.5);
    expect(hunter.baseDamage).toBe(22);
    expect(hunter.headshotMultiplier).toBe(2.2);
    expect(hunter.armorBehavior).toBe('ricochet_20');
    expect(hunter.pierceCount).toBe(1);
    expect(hunter.windSensitivity).toBe(1.0);
    expect(hunter.knockback).toBe(1.5);
    expect(hunter.steelAmmoCost).toBe(1);
    expect(hunter.recoveryLockSec).toBe(0.22);

    const willow = inv.getProfile('willow');
    expect(willow.unlockNodeId).toBe(5);
    expect(willow.fullDrawTimeSec).toBe(0.32);
    expect(willow.launchSpeed).toBe(18.5);
    expect(willow.baseDamage).toBe(11);
    expect(willow.headshotMultiplier).toBe(1.25);
    expect(willow.armorBehavior).toBe('ricochet_0');
    expect(willow.windSensitivity).toBe(1.6);
    expect(willow.knockback).toBe(0.5);
    expect(willow.steelAmmoCost).toBe(1);
    expect(willow.recoveryLockSec).toBe(0);

    const bone = inv.getProfile('bone');
    expect(bone.unlockNodeId).toBe(3);
    expect(bone.fullDrawTimeSec).toBe(1.55);
    expect(bone.launchSpeed).toBe(28);
    expect(bone.baseDamage).toBe(46);
    expect(bone.headshotMultiplier).toBe(1.5);
    expect(bone.armorBehavior).toBe('shatter_and_pierce');
    expect(bone.pierceCount).toBe(2);
    expect(bone.windSensitivity).toBe(0.35);
    expect(bone.knockback).toBe(4.5);
    expect(bone.steelAmmoCost).toBe(2);
    expect(bone.recoveryLockSec).toBe(0.5);
  });

  it('rejects locked bow selection, unlocks by node, selects by slot, and cycles unlocked bows', () => {
    const inv = createBowInventory(config);
    expect(inv.getActiveBowId()).toBe('hunter');
    expect(inv.getUnlockedIds()).toEqual(['hunter']);

    expect(inv.selectBow('bone')).toBe(false);
    expect(inv.selectBySlot(2)).toBe(false);
    expect(inv.cycleBow(1)).toBe('hunter');

    expect(inv.unlockForNode(3)).toEqual(['bone']);
    expect(inv.isUnlocked('bone')).toBe(true);
    expect(inv.isUnlocked('willow')).toBe(false);
    expect(inv.getUnlockedIds()).toEqual(['hunter', 'bone']);

    expect(inv.cycleBow(1)).toBe('bone');
    expect(inv.cycleBow(1)).toBe('hunter');
    expect(inv.cycleBow(-1)).toBe('bone');

    expect(inv.unlockForNode(5)).toEqual(['willow']);
    expect(inv.unlockBow('willow')).toBe(false);
    expect(inv.getUnlockedIds()).toEqual(['hunter', 'willow', 'bone']);

    expect(inv.selectBySlot(2)).toBe(true);
    expect(inv.getActiveBowId()).toBe('willow');
    expect(inv.selectBySlot(3)).toBe(true);
    expect(inv.getActiveBowId()).toBe('bone');
    expect(inv.selectBySlot(1)).toBe(true);
    expect(inv.getActiveBowId()).toBe('hunter');

    expect(() => createBowInventory(config, [])).toThrow();
    expect(() =>
      createBowInventory(config, ['invalid' as 'hunter']),
    ).toThrow();
  });

  it('resolves armor interactions for unarmored, all 3 bows, twig arrows, and parry shots', () => {
    const inv = createBowInventory(config, ['hunter', 'willow', 'bone']);
    const hunter = inv.getProfile('hunter');
    const willow = inv.getProfile('willow');
    const bone = inv.getProfile('bone');

    // Unarmored
    expect(resolveArmorInteraction(bone, false, true, false)).toEqual({
      ricocheted: false,
      shattersArmor: false,
      damageMultiplier: 1,
      effectivePierceCount: 2,
    });

    // Armored - Hunter (ricochet 20%)
    expect(resolveArmorInteraction(hunter, true, true, false)).toEqual({
      ricocheted: true,
      shattersArmor: false,
      damageMultiplier: 0.2,
      effectivePierceCount: 1,
    });

    // Armored - Willow (ricochet 0%)
    expect(resolveArmorInteraction(willow, true, true, false)).toEqual({
      ricocheted: true,
      shattersArmor: false,
      damageMultiplier: 0,
      effectivePierceCount: 1,
    });

    // Armored - Bone (shatter and pierce)
    expect(resolveArmorInteraction(bone, true, true, false)).toEqual({
      ricocheted: false,
      shattersArmor: true,
      damageMultiplier: 1,
      effectivePierceCount: 2,
    });

    // Armored - Twig arrow (cannot pierce armor)
    expect(resolveArmorInteraction(bone, true, false, false)).toEqual({
      ricocheted: true,
      shattersArmor: false,
      damageMultiplier: 0,
      effectivePierceCount: 1,
    });

    // Parry ignores armor completely
    expect(resolveArmorInteraction(willow, true, true, true)).toEqual({
      ricocheted: false,
      shattersArmor: false,
      damageMultiplier: 1,
      effectivePierceCount: 1,
    });
  });
});
