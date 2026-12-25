import { z } from 'zod';

const NonEmptyStringSchema = z.string().min(1);

function assertUnique<T>(
  items: readonly T[],
  getKey: (item: T) => string | number,
  label: string,
  ctx: z.RefinementCtx,
): void {
  const seen = new Set<string | number>();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item === undefined) continue;
    const key = getKey(item);
    if (seen.has(key)) {
      ctx.addIssue({
        code: 'custom',
        message: `Duplicate ${label}: ${String(key)}`,
        path: [i],
      });
    }
    seen.add(key);
  }
}

// ---------------------------------------------------------------------------
// a) Bow Schemas
// ---------------------------------------------------------------------------
export const BowIdSchema = z.enum(['hunter', 'willow', 'bone']);
export const ArmorBehaviorSchema = z.enum([
  'ricochet_20',
  'ricochet_0',
  'shatter_and_pierce',
]);

export const BowProfileSchema = z.object({
  id: BowIdSchema,
  localeKey: NonEmptyStringSchema,
  unlockNodeId: z.number().int().min(1).max(12),
  fullDrawTimeSec: z.number().positive(),
  launchSpeed: z.number().positive(),
  baseDamage: z.number().positive(),
  headshotMultiplier: z.number().min(1),
  armorBehavior: ArmorBehaviorSchema,
  pierceCount: z.number().int().min(1),
  windSensitivity: z.number().min(0),
  knockback: z.number().min(0),
  steelAmmoCost: z.number().int().min(1).max(3).default(1),
  recoveryLockSec: z.number().min(0).max(2).default(0),
});

export const BowsConfigSchema = z
  .object({
    version: z.literal(1),
    bows: z.array(BowProfileSchema).min(1),
  })
  .superRefine((data, ctx) => {
    assertUnique(data.bows, (b) => b.id, 'bow id', ctx);
  });

export type BowId = z.infer<typeof BowIdSchema>;
export type ArmorBehavior = z.infer<typeof ArmorBehaviorSchema>;
export type BowProfile = z.infer<typeof BowProfileSchema>;
export type BowsConfig = z.infer<typeof BowsConfigSchema>;

// ---------------------------------------------------------------------------
// b) Crow Schemas
// ---------------------------------------------------------------------------
export const CrowIdSchema = z.enum([
  'carrion',
  'scout',
  'armored',
  'shrieker',
  'thief',
  'carrier',
]);

export const CrowProfileSchema = z.object({
  id: CrowIdSchema,
  localeKey: NonEmptyStringSchema,
  maxHp: z.number().positive(),
  damageToHunter: z.number().int().min(0),
  hasFrontArmor: z.boolean(),
  canFeint: z.boolean(),
  tokenSpeedMultiplier: z.number().positive(),
  spawnsMiniOnNormalDeath: z.number().int().min(0),
  baseSpeed: z.number().positive(),
  hitboxRadius: z.number().positive(),
  headHitboxRatio: z.number().gt(0).max(1),
});

export const CrowsConfigSchema = z
  .object({
    version: z.literal(1),
    crows: z.array(CrowProfileSchema).min(1),
  })
  .superRefine((data, ctx) => {
    assertUnique(data.crows, (c) => c.id, 'crow id', ctx);
  });

export type CrowId = z.infer<typeof CrowIdSchema>;
export type CrowProfile = z.infer<typeof CrowProfileSchema>;
export type CrowsConfig = z.infer<typeof CrowsConfigSchema>;

// ---------------------------------------------------------------------------
// c) Relic Schemas
// ---------------------------------------------------------------------------
const RelicIdPatternSchema = z
  .string()
  .min(1)
  .regex(/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/, 'Expected snake_case or kebab-case identifier.');

export const RelicProfileSchema = z.object({
  id: RelicIdPatternSchema,
  localeKey: NonEmptyStringSchema,
  unlockSource: NonEmptyStringSchema,
  effectKey: NonEmptyStringSchema,
  effectValue: z.number(),
  drawbackKey: NonEmptyStringSchema,
  drawbackValue: z.number(),
  upgradedEffectValue: z.number().optional(),
  upgradedDrawbackValue: z.number().optional(),
  upgradeCostBlackFeathers: z.number().int().min(1).optional(),
});

export const RelicsConfigSchema = z
  .object({
    version: z.literal(1),
    relics: z.array(RelicProfileSchema).min(1),
  })
  .superRefine((data, ctx) => {
    assertUnique(data.relics, (r) => r.id, 'relic id', ctx);
  });

export type RelicProfile = z.infer<typeof RelicProfileSchema>;
export type RelicsConfig = z.infer<typeof RelicsConfigSchema>;

// ---------------------------------------------------------------------------
// d) Encounter Schemas
// ---------------------------------------------------------------------------
export const HazardTypeSchema = z.enum(['lantern', 'cracked_rock']);
export const BossIdSchema = z.enum([
  'blind_bell',
  'silver_beak',
  'three_eyed_witness',
]);

export const EncounterWaveSpawnSchema = z.object({
  crowId: CrowIdSchema,
  count: z.number().int().min(1),
  intervalSec: z.number().min(0),
});

export const EncounterWaveSchema = z.object({
  delaySec: z.number().min(0),
  spawns: z.array(EncounterWaveSpawnSchema).min(1),
  nonHostile: z.boolean().optional(),
  parryShowcase: z.boolean().optional(),
});

export const EncounterProfileSchema = z.object({
  nodeId: z.number().int().min(1).max(12),
  act: z.number().int().min(1).max(3),
  localeKey: NonEmptyStringSchema,
  mirrorHorizontal: z.boolean(),
  maxActiveTokens: z.number().int().min(1).max(3),
  windEnabled: z.boolean(),
  fogVisibility: z.number().gt(0).max(1),
  interactiveHazards: z.array(HazardTypeSchema),
  waves: z.array(EncounterWaveSchema).min(1),
  bossId: BossIdSchema.optional(),
  unlockBowId: BowIdSchema.optional(),
  unlockDisruptor: z.boolean(),
  rewardRelicId: NonEmptyStringSchema.optional(),
});

export const EncountersConfigSchema = z
  .object({
    version: z.literal(1),
    encounters: z.array(EncounterProfileSchema).min(1),
  })
  .superRefine((data, ctx) => {
    assertUnique(data.encounters, (e) => e.nodeId, 'encounter nodeId', ctx);
  });

export type HazardType = z.infer<typeof HazardTypeSchema>;
export type BossId = z.infer<typeof BossIdSchema>;
export type EncounterWaveSpawn = z.infer<typeof EncounterWaveSpawnSchema>;
export type EncounterWave = z.infer<typeof EncounterWaveSchema>;
export type EncounterProfile = z.infer<typeof EncounterProfileSchema>;
export type EncountersConfig = z.infer<typeof EncountersConfigSchema>;

// ---------------------------------------------------------------------------
// e) Cutscene Schemas
// ---------------------------------------------------------------------------
export const CutsceneEasingSchema = z.enum([
  'linear',
  'easeInOut',
  'easeOut',
  'easeIn',
]);

export const CutsceneFilterPresetSchema = z.enum([
  'none',
  'crow_dsp',
  'clean_voice',
  'muffled',
]);

export const CutsceneSubtitleStyleSchema = z.enum([
  'whisper',
  'narrator',
  'notebook',
  'boss_clean',
]);

export const CutsceneCommandSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('showLayer'),
    asset: NonEmptyStringSchema,
    zDepth: z.number(),
    opacity: z.number().min(0).max(1),
    durationSec: z.number().min(0).optional(),
  }),
  z.object({
    type: z.literal('tweenCamera'),
    x: z.number(),
    y: z.number(),
    z: z.number(),
    durationSec: z.number().positive(),
    easing: CutsceneEasingSchema,
  }),
  z.object({
    type: z.literal('inkReveal'),
    maskCenterX: z.number().min(0).max(1),
    maskCenterY: z.number().min(0).max(1),
    durationSec: z.number().positive(),
  }),
  z.object({
    type: z.literal('playSfx'),
    id: NonEmptyStringSchema,
    filterPreset: CutsceneFilterPresetSchema.optional(),
  }),
  z.object({
    type: z.literal('playVoice'),
    id: NonEmptyStringSchema,
    dryWet: z.number().min(0).max(1),
    semitoneShift: z.number().min(1.5).max(3.0).optional(),
    syllables: z.array(z.number().positive()).min(1).optional(),
    i18nKey: NonEmptyStringSchema.optional(),
    durationSec: z.number().positive().optional(),
  }),
  z.object({
    type: z.literal('showSubtitle'),
    i18nKey: NonEmptyStringSchema,
    style: CutsceneSubtitleStyleSchema,
    durationSec: z.number().positive(),
  }),
  z.object({
    type: z.literal('triggerChoice'),
    choiceId: NonEmptyStringSchema,
    options: z
      .array(
        z.object({
          id: NonEmptyStringSchema,
          i18nKey: NonEmptyStringSchema,
        }),
      )
      .min(2),
  }),
  z.object({
    type: z.literal('handoffToGameplay'),
    targetNodeId: z.number().int().min(1).max(12).optional(),
  }),
]);

export const CutsceneScriptSchema = z.object({
  version: z.literal(1),
  id: NonEmptyStringSchema,
  skippable: z.boolean(),
  commands: z.array(CutsceneCommandSchema).min(1),
});

export type CutsceneCommand = z.infer<typeof CutsceneCommandSchema>;
export type CutsceneScript = z.infer<typeof CutsceneScriptSchema>;

// ---------------------------------------------------------------------------
// Parse helpers
// ---------------------------------------------------------------------------
export function parseBowsConfig(input: unknown): BowsConfig {
  return BowsConfigSchema.parse(input);
}

export function parseCrowsConfig(input: unknown): CrowsConfig {
  return CrowsConfigSchema.parse(input);
}

export function parseRelicsConfig(input: unknown): RelicsConfig {
  return RelicsConfigSchema.parse(input);
}

export function parseEncountersConfig(input: unknown): EncountersConfig {
  return EncountersConfigSchema.parse(input);
}

export function parseCutsceneScript(input: unknown): CutsceneScript {
  return CutsceneScriptSchema.parse(input);
}
