import { DEFAULT_SLOW_PER_ARROW } from '../combat/EmbeddedArrowSystem';
import { PIN_SHATTER_DEFAULT_MIN_ARROWS } from '../combat/DisruptorSystem';
import { LANTERN_FOG_CLEAR_SEC } from '../combat/EnvironmentHazardSystem';
import { PARRY_DAMAGE_MULTIPLIER } from '../combat/ParryAndFocusSystem';
import { DEFAULT_MAX_STEEL_ARROWS } from '../combat/QuiverSystem';
import type { RelicProfile, RelicsConfig } from '../schemas/gameDataSchemas';

export const MAX_EQUIPPED_RELICS = 3;
export const DEFAULT_RELIC_UPGRADE_COST = 1;

export type RelicId =
  | 'tarred_arrowhead'
  | 'blind_aim_charm'
  | 'cracked_bell_shard'
  | 'feather_cushion'
  | 'three_notched_quiver'
  | 'scorched_cloak_cord'
  | 'silver_seal_ring'
  | 'yarim_ses_feather';

export const ALL_RELIC_IDS: readonly RelicId[] = Object.freeze([
  'tarred_arrowhead',
  'blind_aim_charm',
  'cracked_bell_shard',
  'feather_cushion',
  'three_notched_quiver',
  'scorched_cloak_cord',
  'silver_seal_ring',
  'yarim_ses_feather',
]);

export interface RelicModifiers {
  readonly equippedRelicIds: readonly string[];
  readonly upgradedRelicIds: readonly string[];
  readonly embeddedSlowPerArrow: number;
  readonly arrowSpeedMultiplier: number;
  readonly parryDamageMultiplier: number;
  readonly crackArmorOnCloseMiss: boolean;
  readonly disruptorSilenceShriekersSec: number;
  readonly disruptorCooldownBonusSec: number;
  readonly windSensitivityMultiplier: number;
  readonly disableBonePierce: boolean;
  readonly maxSteelArrows: number;
  readonly twigCraftBonusSec: number;
  readonly lanternFogClearSec: number;
  readonly pinShatterRadiusMultiplier: number;
  readonly pinShatterMinArrows: number;
  readonly funeralDurationBonusSec: number;
  readonly swarmSpeedMultiplier: number;
}

export const DEFAULT_RELIC_MODIFIERS: Readonly<RelicModifiers> = Object.freeze({
  equippedRelicIds: Object.freeze([]),
  upgradedRelicIds: Object.freeze([]),
  embeddedSlowPerArrow: DEFAULT_SLOW_PER_ARROW,
  arrowSpeedMultiplier: 1.0,
  parryDamageMultiplier: PARRY_DAMAGE_MULTIPLIER,
  crackArmorOnCloseMiss: false,
  disruptorSilenceShriekersSec: 0,
  disruptorCooldownBonusSec: 0,
  windSensitivityMultiplier: 1.0,
  disableBonePierce: false,
  maxSteelArrows: DEFAULT_MAX_STEEL_ARROWS,
  twigCraftBonusSec: 0,
  lanternFogClearSec: LANTERN_FOG_CLEAR_SEC,
  pinShatterRadiusMultiplier: 1.0,
  pinShatterMinArrows: PIN_SHATTER_DEFAULT_MIN_ARROWS,
  funeralDurationBonusSec: 0,
  swarmSpeedMultiplier: 1.0,
});

export interface RelicSystemState {
  readonly unlockedRelicIds: readonly string[];
  readonly equippedRelicIds: readonly string[];
  readonly upgradedRelicIds: readonly string[];
  readonly modifiers: RelicModifiers;
}

export interface RelicSystem {
  getProfile(id: string): RelicProfile | null;
  getAllProfiles(): readonly RelicProfile[];
  getState(): RelicSystemState;
  unlockRelic(id: string): boolean;
  equipRelic(id: string): boolean;
  unequipRelic(id: string): boolean;
  upgradeRelic(id: string, availableBlackFeathers: number): {
    upgraded: boolean;
    cost: number;
  };
  getActiveModifiers(): RelicModifiers;
}

/**
 * Pure deterministic aggregator turning equipped + upgraded relic IDs into exact
 * combat simulation modifiers (both advantages and tradeoffs).
 */
export function computeRelicModifiers(
  equippedIds: readonly string[],
  upgradedIds: readonly string[] = [],
  config?: RelicsConfig,
): RelicModifiers {
  const uniqueEquipped: string[] = [];
  for (const id of equippedIds) {
    if (!uniqueEquipped.includes(id) && uniqueEquipped.length < MAX_EQUIPPED_RELICS) {
      uniqueEquipped.push(id);
    }
  }
  const upgradedSet = new Set(upgradedIds);
  const profileMap = new Map<string, RelicProfile>();
  if (config) {
    for (const r of config.relics) {
      profileMap.set(r.id, r);
    }
  }

  let embeddedSlowPerArrow = DEFAULT_SLOW_PER_ARROW;
  let arrowSpeedMultiplier = 1.0;
  let parryDamageMultiplier = PARRY_DAMAGE_MULTIPLIER;
  let crackArmorOnCloseMiss = false;
  let disruptorSilenceShriekersSec = 0;
  let disruptorCooldownBonusSec = 0;
  let windSensitivityMultiplier = 1.0;
  let disableBonePierce = false;
  let maxSteelArrows = DEFAULT_MAX_STEEL_ARROWS;
  let twigCraftBonusSec = 0;
  let lanternFogClearSec = LANTERN_FOG_CLEAR_SEC;
  let pinShatterRadiusMultiplier = 1.0;
  let pinShatterMinArrows = PIN_SHATTER_DEFAULT_MIN_ARROWS;
  let funeralDurationBonusSec = 0;
  let swarmSpeedMultiplier = 1.0;

  for (const id of uniqueEquipped) {
    const profile = profileMap.get(id);
    const isUpgraded = upgradedSet.has(id);
    const eff = (fallbackBase: number, fallbackUp: number): number => {
      if (profile) {
        return isUpgraded
          ? (profile.upgradedEffectValue ?? profile.effectValue)
          : profile.effectValue;
      }
      return isUpgraded ? fallbackUp : fallbackBase;
    };
    const draw = (fallbackBase: number, fallbackUp: number): number => {
      if (profile) {
        return isUpgraded
          ? (profile.upgradedDrawbackValue ?? profile.drawbackValue)
          : profile.drawbackValue;
      }
      return isUpgraded ? fallbackUp : fallbackBase;
    };

    switch (id) {
      case 'tarred_arrowhead': {
        embeddedSlowPerArrow = eff(0.16, 0.2);
        arrowSpeedMultiplier *= Math.max(0.5, 1 + draw(-0.1, -0.05));
        break;
      }
      case 'blind_aim_charm': {
        parryDamageMultiplier = eff(2.8, 3.3);
        crackArmorOnCloseMiss = draw(1, 1) > 0;
        break;
      }
      case 'cracked_bell_shard': {
        disruptorSilenceShriekersSec = Math.max(
          disruptorSilenceShriekersSec,
          eff(5.0, 6.5),
        );
        disruptorCooldownBonusSec += draw(1.0, 0.5);
        break;
      }
      case 'feather_cushion': {
        const reduction = Math.max(0, Math.min(0.95, eff(0.5, 0.7)));
        windSensitivityMultiplier *= 1 - reduction;
        disableBonePierce = draw(1, 1) > 0;
        break;
      }
      case 'three_notched_quiver': {
        maxSteelArrows = Math.max(maxSteelArrows, Math.round(eff(7, 8)));
        twigCraftBonusSec += draw(0.25, 0.1);
        break;
      }
      case 'scorched_cloak_cord': {
        lanternFogClearSec = Math.max(lanternFogClearSec, eff(7.0, 9.0));
        break;
      }
      case 'silver_seal_ring': {
        pinShatterRadiusMultiplier *= 1 + eff(0.4, 0.6);
        pinShatterMinArrows = Math.max(
          pinShatterMinArrows,
          Math.round(draw(3, 3)),
        );
        break;
      }
      case 'yarim_ses_feather': {
        funeralDurationBonusSec += eff(1.0, 1.8);
        swarmSpeedMultiplier *= 1 + draw(0.08, 0.04);
        break;
      }
      default:
        break;
    }
  }

  return Object.freeze({
    equippedRelicIds: Object.freeze([...uniqueEquipped]),
    upgradedRelicIds: Object.freeze(
      uniqueEquipped.filter((id) => upgradedSet.has(id)),
    ),
    embeddedSlowPerArrow,
    arrowSpeedMultiplier,
    parryDamageMultiplier,
    crackArmorOnCloseMiss,
    disruptorSilenceShriekersSec,
    disruptorCooldownBonusSec,
    windSensitivityMultiplier,
    disableBonePierce,
    maxSteelArrows,
    twigCraftBonusSec,
    lanternFogClearSec,
    pinShatterRadiusMultiplier,
    pinShatterMinArrows,
    funeralDurationBonusSec,
    swarmSpeedMultiplier,
  });
}

export function createRelicSystem(
  config: RelicsConfig,
  initial: {
    unlockedRelicIds?: readonly string[];
    equippedRelicIds?: readonly string[];
    upgradedRelicIds?: readonly string[];
  } = {},
): RelicSystem {
  const byId = new Map<string, RelicProfile>();
  for (const relic of config.relics) {
    byId.set(relic.id, relic);
  }

  const unlocked = new Set<string>(
    (initial.unlockedRelicIds ?? []).filter((id) => byId.has(id)),
  );
  const equipped: string[] = [];
  for (const id of initial.equippedRelicIds ?? []) {
    if (unlocked.has(id) && !equipped.includes(id) && equipped.length < MAX_EQUIPPED_RELICS) {
      equipped.push(id);
    }
  }
  const upgraded = new Set<string>(
    (initial.upgradedRelicIds ?? []).filter((id) => unlocked.has(id)),
  );

  const getActiveModifiers = (): RelicModifiers =>
    computeRelicModifiers(equipped, [...upgraded], config);

  const unlockRelic = (id: string): boolean => {
    if (!byId.has(id) || unlocked.has(id)) return false;
    unlocked.add(id);
    return true;
  };

  const equipRelic = (id: string): boolean => {
    if (!unlocked.has(id)) return false;
    if (equipped.includes(id)) return false;
    if (equipped.length >= MAX_EQUIPPED_RELICS) return false;
    equipped.push(id);
    return true;
  };

  const unequipRelic = (id: string): boolean => {
    const idx = equipped.indexOf(id);
    if (idx === -1) return false;
    equipped.splice(idx, 1);
    return true;
  };

  const upgradeRelic = (
    id: string,
    availableBlackFeathers: number,
  ): { upgraded: boolean; cost: number } => {
    const profile = byId.get(id);
    if (!profile || !unlocked.has(id) || upgraded.has(id)) {
      return { upgraded: false, cost: 0 };
    }
    const cost = profile.upgradeCostBlackFeathers ?? DEFAULT_RELIC_UPGRADE_COST;
    if (availableBlackFeathers < cost) {
      return { upgraded: false, cost };
    }
    upgraded.add(id);
    return { upgraded: true, cost };
  };

  return {
    getProfile: (id) => byId.get(id) ?? null,
    getAllProfiles: () => config.relics,
    getState: () => ({
      unlockedRelicIds: Object.freeze([...unlocked]),
      equippedRelicIds: Object.freeze([...equipped]),
      upgradedRelicIds: Object.freeze([...upgraded]),
      modifiers: getActiveModifiers(),
    }),
    unlockRelic,
    equipRelic,
    unequipRelic,
    upgradeRelic,
    getActiveModifiers,
  };
}
