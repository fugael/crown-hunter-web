import { z } from 'zod';
import {
  type CampaignSerializableState,
  createDefaultCampaignSerializableState,
} from '../campaign/CampaignState';
import { ACT1_NODE1_CORE_LESSONS } from '../onboarding/OnboardingDirector';

export const CURRENT_SAVE_VERSION = 2;
export const DEFAULT_SAVE_STORAGE_KEY = 'crown_hunter_save_v2';

export interface StorageAdapter {
  read(key: string): string | null;
  write(key: string, value: string): void;
  remove(key: string): void;
}

export const PlayerHabitMetricsSchema = z.object({
  totalShots: z.number().int().min(0),
  totalHits: z.number().int().min(0),
  headshots: z.number().int().min(0),
  parriesLanded: z.number().int().min(0),
  pinShattersTriggered: z.number().int().min(0),
  favoriteBowId: z.enum(['hunter', 'willow', 'bone']),
});

export const AudioAndDisplaySettingsSchema = z.object({
  locale: z.enum(['tr', 'en']),
  masterVolume: z.number().min(0).max(1),
  sfxVolume: z.number().min(0).max(1),
  ambienceVolume: z.number().min(0).max(1),
  voiceVolume: z.number().min(0).max(1),
  muted: z.boolean(),
  shaderEnabled: z.boolean(),
  shaderIntensity: z.number().min(0).max(1).default(1),
  screenShakeIntensity: z.number().min(0).max(1).default(1),
  tutorialsEnabled: z.boolean().default(true),
});

export const StolenRelicStateSchema = z.object({
  relicId: z.string().min(1),
  nodeId: z.number().int().min(1).max(12),
});

export const SaveDataSchema = z.object({
  saveVersion: z.number().int().min(1),
  currentAct: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  unlockedNodeIds: z.array(z.number().int().min(1).max(12)).min(1),
  clearedNodeIds: z.array(z.number().int().min(1).max(12)),
  infestedNodeIds: z.array(z.number().int().min(1).max(12)),
  consecutiveLossesByNode: z.record(z.string(), z.number().int().min(0)),
  stolenRelicState: StolenRelicStateSchema.nullable(),
  unlockedRelicIds: z.array(z.string().min(1)),
  equippedRelicIds: z.array(z.string().min(1)).max(3),
  upgradedRelicIds: z.array(z.string().min(1)),
  blackFeathers: z.number().int().min(0),
  discoveredNotebookEntries: z.array(z.string().min(1)),
  playerHabitMetrics: PlayerHabitMetricsSchema,
  yarimSesAffinity: z.number().min(-100).max(100),
  corruptionLevel: z.number().min(0).max(1),
  audioAndDisplaySettings: AudioAndDisplaySettingsSchema,
  unlockedIronQuiverMode: z.boolean(),
  completedLessons: z.array(z.string().min(1)).default([]),
});

export type PlayerHabitMetrics = z.infer<typeof PlayerHabitMetricsSchema>;
export type AudioAndDisplaySettings = z.infer<typeof AudioAndDisplaySettingsSchema>;
export type SaveData = z.infer<typeof SaveDataSchema>;

export interface SaveLoadResult {
  readonly ok: boolean;
  readonly data: SaveData;
  readonly migrated: boolean;
  readonly recovered: boolean;
  readonly error?: string;
}

export type SaveMigrationFn = (raw: Record<string, unknown>) => Record<string, unknown>;

export interface SaveManagerOptions {
  storageKey?: string;
  migrations?: Readonly<Record<number, SaveMigrationFn>>;
}

export interface SaveManager {
  save(data: SaveData): boolean;
  load(): SaveLoadResult;
  clear(): void;
  fromCampaignState(
    campaign: CampaignSerializableState,
    overrides?: {
      playerHabitMetrics?: Partial<PlayerHabitMetrics>;
      audioAndDisplaySettings?: Partial<AudioAndDisplaySettings>;
      completedLessons?: readonly string[];
    },
  ): SaveData;
}

export function createDefaultSaveData(): SaveData {
  const campaign = createDefaultCampaignSerializableState();
  return {
    saveVersion: CURRENT_SAVE_VERSION,
    currentAct: campaign.currentAct,
    unlockedNodeIds: [...campaign.unlockedNodeIds],
    clearedNodeIds: [...campaign.clearedNodeIds],
    infestedNodeIds: [...campaign.infestedNodeIds],
    consecutiveLossesByNode: { ...campaign.consecutiveLossesByNode },
    stolenRelicState: null,
    unlockedRelicIds: [...campaign.unlockedRelicIds],
    equippedRelicIds: [...campaign.equippedRelicIds],
    upgradedRelicIds: [...campaign.upgradedRelicIds],
    blackFeathers: campaign.blackFeathers,
    discoveredNotebookEntries: [...campaign.discoveredNotebookEntries],
    playerHabitMetrics: {
      totalShots: 0,
      totalHits: 0,
      headshots: 0,
      parriesLanded: 0,
      pinShattersTriggered: 0,
      favoriteBowId: 'hunter',
    },
    yarimSesAffinity: campaign.yarimSesAffinity,
    corruptionLevel: campaign.corruptionLevel,
    audioAndDisplaySettings: {
      locale: 'tr',
      masterVolume: 0.85,
      sfxVolume: 0.9,
      ambienceVolume: 0.72,
      voiceVolume: 0.92,
      muted: false,
      shaderEnabled: true,
      shaderIntensity: 1,
      screenShakeIntensity: 1,
      tutorialsEnabled: true,
    },
    unlockedIronQuiverMode: campaign.unlockedIronQuiverMode,
    completedLessons: [],
  };
}

function dedupeList<T>(items: readonly T[]): T[] {
  const seen = new Set<T>();
  const out: T[] = [];
  for (const item of items) {
    if (!seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

function stripNullishEntries(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {};
  }
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (entry !== null && entry !== undefined) {
      out[key] = entry;
    }
  }
  return out;
}

function sanitizeLoadedSaveData(data: SaveData): SaveData {
  const clearedNodeIds = dedupeList(data.clearedNodeIds);
  const unlockedNodeIds = dedupeList([1, ...data.unlockedNodeIds, ...clearedNodeIds]);
  const unlockedNodeSet = new Set(unlockedNodeIds);
  const infestedNodeIds = dedupeList(data.infestedNodeIds).filter((id) =>
    unlockedNodeSet.has(id),
  );

  const unlockedRelicIds = dedupeList(data.unlockedRelicIds);
  const unlockedRelicSet = new Set(unlockedRelicIds);

  const stolenRelicState =
    data.stolenRelicState && unlockedRelicSet.has(data.stolenRelicState.relicId)
      ? { ...data.stolenRelicState }
      : null;

  const equippedRelicIds = dedupeList(data.equippedRelicIds)
    .filter(
      (id) =>
        unlockedRelicSet.has(id) &&
        (stolenRelicState === null || stolenRelicState.relicId !== id),
    )
    .slice(0, 3);

  const upgradedRelicIds = dedupeList(data.upgradedRelicIds).filter((id) =>
    unlockedRelicSet.has(id),
  );

  const discoveredNotebookEntries = dedupeList(data.discoveredNotebookEntries);
  let completedLessons = dedupeList(data.completedLessons);
  if (completedLessons.length === 0 && clearedNodeIds.includes(1)) {
    completedLessons = [...ACT1_NODE1_CORE_LESSONS];
  }

  return {
    ...data,
    unlockedNodeIds,
    clearedNodeIds,
    infestedNodeIds,
    stolenRelicState,
    unlockedRelicIds,
    equippedRelicIds,
    upgradedRelicIds,
    discoveredNotebookEntries,
    completedLessons,
  };
}

/** Built-in migration from v1 -> v2 (fills newly introduced fields safely). */
const BUILTIN_MIGRATIONS: Readonly<Record<number, SaveMigrationFn>> = {
  1: (raw) => {
    const defaults = createDefaultSaveData();
    const cleanedRaw: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(raw)) {
      if (value !== undefined) {
        cleanedRaw[key] = value;
      }
    }
    return {
      ...defaults,
      ...cleanedRaw,
      saveVersion: 2,
      upgradedRelicIds: Array.isArray(raw['upgradedRelicIds'])
        ? raw['upgradedRelicIds']
        : [],
      unlockedIronQuiverMode:
        typeof raw['unlockedIronQuiverMode'] === 'boolean'
          ? raw['unlockedIronQuiverMode']
          : false,
      audioAndDisplaySettings: {
        ...defaults.audioAndDisplaySettings,
        ...stripNullishEntries(raw['audioAndDisplaySettings']),
      },
      playerHabitMetrics: {
        ...defaults.playerHabitMetrics,
        ...stripNullishEntries(raw['playerHabitMetrics']),
      },
    };
  },
};

export function createMemoryStorageAdapter(): StorageAdapter {
  const store = new Map<string, string>();
  return {
    read: (key) => store.get(key) ?? null,
    write: (key, value) => {
      store.set(key, value);
    },
    remove: (key) => {
      store.delete(key);
    },
  };
}

export function createSaveManager(
  adapter: StorageAdapter,
  options: SaveManagerOptions = {},
): SaveManager {
  const storageKey = options.storageKey ?? DEFAULT_SAVE_STORAGE_KEY;
  const migrations: Record<number, SaveMigrationFn> = {
    ...BUILTIN_MIGRATIONS,
    ...(options.migrations ?? {}),
  };

  const save = (data: SaveData): boolean => {
    try {
      const validated = sanitizeLoadedSaveData(
        SaveDataSchema.parse({
          ...data,
          saveVersion: CURRENT_SAVE_VERSION,
        }),
      );
      adapter.write(storageKey, JSON.stringify(validated));
      return true;
    } catch {
      return false;
    }
  };

  const backupAndRecover = (rawText: string, reason: string): SaveLoadResult => {
    try {
      adapter.write(`${storageKey}:corrupt_backup`, rawText);
    } catch {
      // Ignore secondary storage errors during recovery
    }
    const fresh = createDefaultSaveData();
    try {
      adapter.write(storageKey, JSON.stringify(fresh));
    } catch {
      // Safe fallback even on read-only storage
    }
    return {
      ok: false,
      data: fresh,
      migrated: false,
      recovered: true,
      error: reason,
    };
  };

  const load = (): SaveLoadResult => {
    const rawText = adapter.read(storageKey);
    if (rawText === null) {
      return {
        ok: true,
        data: createDefaultSaveData(),
        migrated: false,
        recovered: false,
      };
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch (err) {
      return backupAndRecover(
        rawText,
        `Corrupt JSON: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    if (
      typeof parsedJson !== 'object' ||
      parsedJson === null ||
      Array.isArray(parsedJson)
    ) {
      return backupAndRecover(rawText, 'Save payload is not a JSON object.');
    }

    let record = parsedJson as Record<string, unknown>;
    const rawVersion = record['saveVersion'];
    if (typeof rawVersion !== 'number' || !Number.isInteger(rawVersion) || rawVersion < 1) {
      return backupAndRecover(rawText, 'Missing or invalid saveVersion.');
    }
    if (rawVersion > CURRENT_SAVE_VERSION) {
      return backupAndRecover(
        rawText,
        `Unsupported future saveVersion ${rawVersion} (max ${CURRENT_SAVE_VERSION}).`,
      );
    }

    let migrated = false;
    let version = rawVersion;
    while (version < CURRENT_SAVE_VERSION) {
      const migrateFn = migrations[version];
      if (!migrateFn) {
        return backupAndRecover(
          rawText,
          `No migration path registered for saveVersion ${version}.`,
        );
      }
      try {
        const nextRecord = migrateFn(record);
        if (
          typeof nextRecord !== 'object' ||
          nextRecord === null ||
          Array.isArray(nextRecord)
        ) {
          return backupAndRecover(
            rawText,
            `Migration from saveVersion ${version} returned invalid payload.`,
          );
        }
        record = nextRecord;
      } catch (err) {
        return backupAndRecover(
          rawText,
          `Migration from saveVersion ${version} threw: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      version += 1;
      migrated = true;
    }

    const result = SaveDataSchema.safeParse(record);
    if (!result.success) {
      return backupAndRecover(rawText, result.error.message);
    }

    const sanitized = sanitizeLoadedSaveData(result.data);

    if (migrated) {
      try {
        adapter.write(storageKey, JSON.stringify(sanitized));
      } catch {
        // Non-fatal if persistence fails during read
      }
    }

    return {
      ok: true,
      data: sanitized,
      migrated,
      recovered: false,
    };
  };

  const clear = (): void => {
    try {
      adapter.remove(storageKey);
    } catch {
      // Safe no-op
    }
  };

  const fromCampaignState = (
    campaign: CampaignSerializableState,
    overrides?: {
      playerHabitMetrics?: Partial<PlayerHabitMetrics>;
      audioAndDisplaySettings?: Partial<AudioAndDisplaySettings>;
      completedLessons?: readonly string[];
    },
  ): SaveData => {
    const defaults = createDefaultSaveData();
    return {
      ...defaults,
      saveVersion: CURRENT_SAVE_VERSION,
      currentAct: campaign.currentAct,
      unlockedNodeIds: [...campaign.unlockedNodeIds],
      clearedNodeIds: [...campaign.clearedNodeIds],
      infestedNodeIds: [...campaign.infestedNodeIds],
      consecutiveLossesByNode: { ...campaign.consecutiveLossesByNode },
      stolenRelicState: campaign.stolenRelicState
        ? { ...campaign.stolenRelicState }
        : null,
      unlockedRelicIds: [...campaign.unlockedRelicIds],
      equippedRelicIds: [...campaign.equippedRelicIds],
      upgradedRelicIds: [...campaign.upgradedRelicIds],
      blackFeathers: campaign.blackFeathers,
      discoveredNotebookEntries: [...campaign.discoveredNotebookEntries],
      yarimSesAffinity: campaign.yarimSesAffinity,
      corruptionLevel: campaign.corruptionLevel,
      unlockedIronQuiverMode: campaign.unlockedIronQuiverMode,
      completedLessons: overrides?.completedLessons
        ? [...overrides.completedLessons]
        : [],
      playerHabitMetrics: {
        ...defaults.playerHabitMetrics,
        ...(overrides?.playerHabitMetrics ?? {}),
      },
      audioAndDisplaySettings: {
        ...defaults.audioAndDisplaySettings,
        ...(overrides?.audioAndDisplaySettings ?? {}),
      },
    };
  };

  return {
    save,
    load,
    clear,
    fromCampaignState,
  };
}
