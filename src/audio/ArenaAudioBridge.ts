import type { ArenaSimulation, ArenaSnapshot } from '../core/ArenaSimulation';
import voicesRaw from '../data/voices.json';
import {
  type AmbienceController,
  createAmbienceController,
} from './AmbienceController';
import {
  type AudioEngine,
  type AudioEngineOptions,
  createAudioEngine,
} from './AudioEngine';
import { type CrowVoiceDsp, createCrowVoiceDsp } from './CrowVoiceDsp';
import { type SfxLibrary, createSfxLibrary } from './SfxLibrary';
import {
  type VoiceTrigger,
  type VoicesCatalog,
  parseVoicesCatalog,
  pickVoiceLineForTrigger,
} from './VoiceCatalog';

export type WhisperCallback = (localeKey: string, durationSec: number) => void;

export interface ArenaAudioBridge {
  readonly engine: AudioEngine;
  readonly sfx: SfxLibrary;
  readonly ambience: AmbienceController;
  readonly crowVoice: CrowVoiceDsp;
  readonly voices: VoicesCatalog;
  attachSimulation(
    sim: ArenaSimulation,
    nodeId: number,
    onWhisper?: WhisperCallback,
  ): () => void;
  syncFrame(snapshot: ArenaSnapshot, dt: number): void;
  onDisruptorFire(): void;
  testCrowDsp(dryWet: number, onWhisper?: WhisperCallback): void;
  resetForRetry(): void;
  dispose(): void;
}

const WHISPER_COOLDOWN_SEC = 5.5;
const OVERDRAW_STRAIN_INTERVAL_SEC = 0.65;
const WING_FLAP_INTERVAL_SEC = 1.15;

export function createArenaAudioBridge(
  engineOptions: AudioEngineOptions = {},
): ArenaAudioBridge {
  const engine = createAudioEngine(engineOptions);
  const sfx = createSfxLibrary(engine);
  const ambience = createAmbienceController(engine);
  const crowVoice = createCrowVoiceDsp(engine);
  const voices = parseVoicesCatalog(voicesRaw);

  let currentNodeId = 1;
  let activeWhisperCb: WhisperCallback | undefined;
  let whisperCooldownSec = 0;
  let whisperSeq = 0;

  let prevSweetSpot = false;
  let prevSteelArrows = 5;
  let prevOutcome: ArenaSnapshot['outcome'] = 'ongoing';
  let overdrawPulseTimer = 0;
  let wingFlapTimer = 0.6;
  const telegraphCrowIds = new Set<number>();
  let activeUnsubs: (() => void)[] = [];
  let disposed = false;

  const detachSimulation = (): void => {
    for (const unsub of activeUnsubs) {
      unsub();
    }
    activeUnsubs = [];
  };

  const triggerWhisper = (
    trigger: VoiceTrigger,
    force = false,
    dryWetOverride?: number,
    customCb?: WhisperCallback,
  ): void => {
    if (disposed) return;
    if (!force && whisperCooldownSec > 0) return;

    const entry = pickVoiceLineForTrigger(voices, trigger, currentNodeId, whisperSeq);
    if (!entry) return;

    whisperSeq += 1;
    if (!force) {
      whisperCooldownSec = WHISPER_COOLDOWN_SEC;
    }

    crowVoice.playPhrase({
      dryWet: dryWetOverride ?? entry.dryWet,
      semitoneShift: entry.semitoneShift,
      syllables: entry.syllables,
    });

    const cb = customCb ?? activeWhisperCb;
    cb?.(entry.localeKey, entry.durationSec);
  };

  const attachSimulation = (
    sim: ArenaSimulation,
    nodeId: number,
    onWhisper?: WhisperCallback,
  ): (() => void) => {
    detachSimulation();
    currentNodeId = nodeId;
    activeWhisperCb = onWhisper;
    prevSweetSpot = false;
    prevSteelArrows = sim.getSnapshot().quiver.steelArrows;
    prevOutcome = sim.getSnapshot().outcome;
    telegraphCrowIds.clear();
    overdrawPulseTimer = 0;
    ambience.start();

    activeUnsubs.push(
      sim.events.on('arrow:fired', (e) => {
        sfx.stopDrawCreak();
        if (e.material === 'twig') {
          sfx.play('twig_release');
        } else if (e.bowId === 'willow') {
          sfx.play('bow_release_willow');
        } else if (e.bowId === 'bone') {
          sfx.play('bow_release_bone');
        } else {
          sfx.play('bow_release_hunter');
        }
      }),
    );

    activeUnsubs.push(
      sim.events.on('arrow:hit', (e) => {
        if (e.ricocheted) {
          sfx.play('arrow_ricochet');
          return;
        }
        if (e.armorBroken) {
          sfx.play('armor_break');
        }
        if (e.zone === 'head' || e.isCrit) {
          sfx.play('arrow_hit_head');
        } else {
          sfx.play('arrow_hit_body');
        }
      }),
    );

    activeUnsubs.push(
      sim.events.on('disruptor:impact', (e) => {
        if (e.triggeredPinShatter) {
          sfx.play('pin_shatter');
        } else {
          sfx.play('disruptor_hit');
        }
      }),
    );

    activeUnsubs.push(
      sim.events.on('parry:triggered', () => {
        sfx.play('parry_trigger');
      }),
    );

    activeUnsubs.push(
      sim.events.on('hazard:triggered', (e) => {
        sfx.play(e.kind === 'lantern' ? 'hazard_lantern' : 'hazard_rock');
      }),
    );

    activeUnsubs.push(
      sim.events.on('hunter:damaged', () => {
        sfx.play('hunter_damage');
      }),
    );

    activeUnsubs.push(
      sim.events.on('crow:died', () => {
        const snap = sim.getSnapshot();
        // Last crow falling in the encounter or wave -> eerie dying mimicry whisper
        if (snap.crows.length <= 1) {
          triggerWhisper('last_crow_death', false);
        }
      }),
    );

    activeUnsubs.push(
      sim.events.on('boss:spawned', () => {
        sfx.play('boss_bell_toll', 1.15);
        triggerWhisper('last_crow_death', true);
      }),
    );

    activeUnsubs.push(
      sim.events.on('boss:bell_toll', () => {
        sfx.play('boss_bell_toll', 1.0);
      }),
    );

    activeUnsubs.push(
      sim.events.on('boss:sound_lock', () => {
        sfx.play('boss_sound_lock', 1.0);
      }),
    );

    activeUnsubs.push(
      sim.events.on('boss:deafened', () => {
        sfx.play('boss_bell_deafen', 1.15);
      }),
    );

    activeUnsubs.push(
      sim.events.on('boss:phase_changed', () => {
        sfx.play('boss_bell_toll', 1.25);
        triggerWhisper('last_crow_death', true);
      }),
    );

    activeUnsubs.push(
      sim.events.on('boss:died', () => {
        sfx.play('boss_bell_deafen', 1.2);
      }),
    );

    return () => {
      detachSimulation();
    };
  };

  const syncFrame = (snapshot: ArenaSnapshot, dt: number): void => {
    if (disposed) return;
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
    if (whisperCooldownSec > 0) {
      whisperCooldownSec = Math.max(0, whisperCooldownSec - safeDt);
    }

    // 1. Bow draw creak + Sweet Spot chime + Overdraw strain
    if (snapshot.charge.isDrawing) {
      if (!sfx.isDrawCreakActive()) {
        sfx.startDrawCreak();
      }
      sfx.updateDrawCreak(snapshot.charge.drawRatio);

      if (snapshot.charge.sweetSpotActive && !prevSweetSpot) {
        sfx.play('sweet_spot_chime');
      }
      prevSweetSpot = snapshot.charge.sweetSpotActive;

      if (snapshot.charge.phase === 'overdraw') {
        overdrawPulseTimer -= safeDt;
        if (overdrawPulseTimer <= 0) {
          overdrawPulseTimer = OVERDRAW_STRAIN_INTERVAL_SEC;
          sfx.play('overdraw_strain');
        }
      } else {
        overdrawPulseTimer = 0;
      }
    } else {
      if (sfx.isDrawCreakActive()) {
        sfx.stopDrawCreak();
      }
      prevSweetSpot = false;
      overdrawPulseTimer = 0;
    }

    // 2. Quiver empty -> twig snap + "Beş... beş... boş..." whisper
    if (snapshot.quiver.steelArrows === 0 && prevSteelArrows > 0) {
      sfx.play('twig_craft');
      triggerWhisper('quiver_empty', false);
    }
    prevSteelArrows = snapshot.quiver.steelArrows;

    // 3. Crow dive telegraph screech + mimicry whisper + ambient wing flaps
    const currentTelegraphs = new Set<number>();
    for (const crow of snapshot.crows) {
      if (crow.aiState === 'telegraph') {
        currentTelegraphs.add(crow.id);
        if (!telegraphCrowIds.has(crow.id)) {
          sfx.play('crow_dive_telegraph');
          triggerWhisper('dive_telegraph', false);
        }
      }
    }
    telegraphCrowIds.clear();
    for (const id of currentTelegraphs) {
      telegraphCrowIds.add(id);
    }

    if (snapshot.crows.length > 0 && snapshot.outcome === 'ongoing') {
      wingFlapTimer -= safeDt;
      if (wingFlapTimer <= 0) {
        wingFlapTimer = WING_FLAP_INTERVAL_SEC;
        sfx.play('crow_wing_flap', 0.7);
      }
    }

    // 4. Outcome transitions (death toll / victory iron bell)
    if (snapshot.outcome !== prevOutcome) {
      prevOutcome = snapshot.outcome;
      sfx.stopDrawCreak();
      if (snapshot.outcome === 'defeat') {
        sfx.play('hunter_death');
      } else if (snapshot.outcome === 'victory') {
        sfx.play('victory_toll');
      }
    }

    // 5. Dynamic Ambience (wind, -3 dB draw ducking, Last Breath lowpass + heartbeat, Node 4 boss drone)
    ambience.update({
      dt: safeDt,
      drawRatio: snapshot.charge.drawRatio,
      isDrawing: snapshot.charge.isDrawing,
      isLastBreath: snapshot.hunter.isLastBreath && snapshot.outcome === 'ongoing',
      isBossTension: snapshot.wave.nodeId === 4 && snapshot.outcome === 'ongoing',
      windPhase: snapshot.wind.phase,
      windForce: snapshot.wind.currentForce,
    });
  };

  const onDisruptorFire = (): void => {
    if (disposed) return;
    sfx.play('disruptor_fire');
  };

  const testCrowDsp = (dryWet: number, onWhisper?: WhisperCallback): void => {
    if (disposed) return;
    engine.unlock();
    triggerWhisper('dsp_test', true, dryWet, onWhisper);
  };

  const resetForRetry = (): void => {
    sfx.stopDrawCreak();
    ambience.reset();
    prevSweetSpot = false;
    prevOutcome = 'ongoing';
    telegraphCrowIds.clear();
    whisperCooldownSec = 1.2;
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    detachSimulation();
    sfx.dispose();
    ambience.dispose();
    crowVoice.dispose();
    engine.dispose();
  };

  return {
    engine,
    sfx,
    ambience,
    crowVoice,
    voices,
    attachSimulation,
    syncFrame,
    onDisruptorFire,
    testCrowDsp,
    resetForRetry,
    dispose,
  };
}
