import {
  type BowId,
  type BowProfile,
  type BowsConfig,
  parseBowsConfig,
} from '../schemas/gameDataSchemas';

const CANONICAL_BOW_ORDER: readonly BowId[] = ['hunter', 'willow', 'bone'];

export interface ArmorInteractionResult {
  readonly ricocheted: boolean;
  readonly shattersArmor: boolean;
  readonly damageMultiplier: number;
  readonly effectivePierceCount: number;
}

export interface BowInventory {
  getActiveBow(): BowProfile;
  getActiveBowId(): BowId;
  getProfile(id: BowId): BowProfile;
  getAllProfiles(): readonly BowProfile[];
  isUnlocked(id: BowId): boolean;
  getUnlockedIds(): readonly BowId[];
  unlockBow(id: BowId): boolean;
  unlockForNode(clearedOrCurrentNodeId: number): readonly BowId[];
  selectBow(id: BowId): boolean;
  selectBySlot(slot: 1 | 2 | 3): boolean;
  cycleBow(direction: 1 | -1): BowId;
}

function freezeProfile(profile: BowProfile): BowProfile {
  return Object.freeze({ ...profile });
}

export function resolveArmorInteraction(
  bow: Readonly<BowProfile>,
  targetHasFrontArmor: boolean,
  arrowCanPierceArmor: boolean,
  isParryShot: boolean,
): ArmorInteractionResult {
  if (!targetHasFrontArmor || isParryShot) {
    return {
      ricocheted: false,
      shattersArmor: false,
      damageMultiplier: 1,
      effectivePierceCount: bow.pierceCount,
    };
  }

  if (!arrowCanPierceArmor) {
    return {
      ricocheted: true,
      shattersArmor: false,
      damageMultiplier: 0,
      effectivePierceCount: 1,
    };
  }

  switch (bow.armorBehavior) {
    case 'shatter_and_pierce':
      return {
        ricocheted: false,
        shattersArmor: true,
        damageMultiplier: 1,
        effectivePierceCount: bow.pierceCount,
      };
    case 'ricochet_20':
      return {
        ricocheted: true,
        shattersArmor: false,
        damageMultiplier: 0.2,
        effectivePierceCount: 1,
      };
    case 'ricochet_0':
      return {
        ricocheted: true,
        shattersArmor: false,
        damageMultiplier: 0,
        effectivePierceCount: 1,
      };
  }
}

export function createBowInventory(
  config: BowsConfig,
  initialUnlockedIds: readonly BowId[] = ['hunter'],
): BowInventory {
  const validated = parseBowsConfig(config);
  const profilesById = new Map<BowId, BowProfile>();

  for (const bow of validated.bows) {
    profilesById.set(bow.id, freezeProfile(bow));
  }

  const allProfiles: readonly BowProfile[] = Object.freeze(
    CANONICAL_BOW_ORDER.flatMap((id) => {
      const profile = profilesById.get(id);
      return profile ? [profile] : [];
    }),
  );

  if (initialUnlockedIds.length === 0) {
    throw new Error('initialUnlockedIds must contain at least one bow id.');
  }

  const unlocked = new Set<BowId>();
  for (const id of initialUnlockedIds) {
    if (!profilesById.has(id)) {
      throw new Error(`Unknown bow id in initialUnlockedIds: "${id}".`);
    }
    unlocked.add(id);
  }

  const firstUnlocked = initialUnlockedIds[0];
  if (firstUnlocked === undefined) {
    throw new Error('initialUnlockedIds must contain at least one bow id.');
  }
  let activeBowId: BowId = firstUnlocked;

  const getProfile = (id: BowId): BowProfile => {
    const profile = profilesById.get(id);
    if (!profile) {
      throw new Error(`Unknown bow id: "${id}".`);
    }
    return profile;
  };

  const getUnlockedIds = (): readonly BowId[] =>
    CANONICAL_BOW_ORDER.filter((id) => unlocked.has(id));

  const unlockBow = (id: BowId): boolean => {
    if (!profilesById.has(id)) {
      throw new Error(`Unknown bow id: "${id}".`);
    }
    if (unlocked.has(id)) return false;
    unlocked.add(id);
    return true;
  };

  const unlockForNode = (clearedOrCurrentNodeId: number): readonly BowId[] => {
    if (!Number.isFinite(clearedOrCurrentNodeId)) {
      throw new Error(
        `nodeId must be a finite number, got ${clearedOrCurrentNodeId}.`,
      );
    }
    const newlyUnlocked: BowId[] = [];
    for (const id of CANONICAL_BOW_ORDER) {
      const profile = profilesById.get(id);
      if (
        profile &&
        profile.unlockNodeId <= clearedOrCurrentNodeId &&
        !unlocked.has(id)
      ) {
        unlocked.add(id);
        newlyUnlocked.push(id);
      }
    }
    return newlyUnlocked;
  };

  const selectBow = (id: BowId): boolean => {
    if (!profilesById.has(id) || !unlocked.has(id)) {
      return false;
    }
    activeBowId = id;
    return true;
  };

  const selectBySlot = (slot: 1 | 2 | 3): boolean => {
    const id = CANONICAL_BOW_ORDER[slot - 1];
    if (!id) return false;
    return selectBow(id);
  };

  const cycleBow = (direction: 1 | -1): BowId => {
    const unlockedList = getUnlockedIds();
    if (unlockedList.length <= 1) {
      return activeBowId;
    }
    const currentIndex = unlockedList.indexOf(activeBowId);
    const safeIndex = currentIndex >= 0 ? currentIndex : 0;
    const nextIndex =
      (safeIndex + direction + unlockedList.length) % unlockedList.length;
    const nextId = unlockedList[nextIndex];
    if (nextId !== undefined) {
      activeBowId = nextId;
    }
    return activeBowId;
  };

  return {
    getActiveBow: () => getProfile(activeBowId),
    getActiveBowId: () => activeBowId,
    getProfile,
    getAllProfiles: () => allProfiles,
    isUnlocked: (id) => unlocked.has(id),
    getUnlockedIds,
    unlockBow,
    unlockForNode,
    selectBow,
    selectBySlot,
    cycleBow,
  };
}
