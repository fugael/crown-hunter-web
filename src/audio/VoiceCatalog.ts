import { z } from 'zod';

export const VoiceTriggerSchema = z.enum([
  'dive_telegraph',
  'quiver_empty',
  'last_crow_death',
  'dsp_test',
]);

export type VoiceTrigger = z.infer<typeof VoiceTriggerSchema>;

export const VoiceEntrySchema = z.object({
  id: z.string().min(1),
  trigger: VoiceTriggerSchema,
  nodeIds: z.array(z.number().int().min(1).max(16)).min(1),
  localeKey: z.string().min(1),
  dryWet: z.number().min(0).max(1),
  semitoneShift: z.number().min(1.5).max(3.0),
  syllables: z.array(z.number().positive().max(1.5)).min(1),
  durationSec: z.number().positive().max(10),
});

export type VoiceEntry = z.infer<typeof VoiceEntrySchema>;

export const VoicesCatalogSchema = z.object({
  version: z.literal(1),
  voices: z.array(VoiceEntrySchema).min(1),
});

export type VoicesCatalog = z.infer<typeof VoicesCatalogSchema>;

export function parseVoicesCatalog(raw: unknown): VoicesCatalog {
  return VoicesCatalogSchema.parse(raw);
}

export function pickVoiceLineForTrigger(
  catalog: VoicesCatalog,
  trigger: VoiceTrigger,
  nodeId: number,
  sequenceIndex = 0,
): VoiceEntry | null {
  const candidates = catalog.voices.filter(
    (entry) => entry.trigger === trigger && entry.nodeIds.includes(nodeId),
  );
  if (candidates.length === 0) return null;
  const safeIdx =
    ((Math.floor(sequenceIndex) % candidates.length) + candidates.length) %
    candidates.length;
  return candidates[safeIdx] ?? null;
}
