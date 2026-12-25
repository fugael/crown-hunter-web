import {
  type ArenaSimulation,
  type ArenaSnapshot,
  BOSS_PARRY_THREAT_ID,
} from '../core/ArenaSimulation';
import { PARRY_WINDOW_SEC } from '../core/combat/ParryAndFocusSystem';
import { countTargetsInHazardRange } from '../core/combat/EnvironmentHazardSystem';
import voicesRaw from '../data/voices.json';
import {
  type AmbienceController,
  type AudioScene,
  createAmbienceController,
} from './AmbienceController';
import {
  type AudioEngine,
  type AudioEngineOptions,
  createAudioEngine,
} from './AudioEngine';
import { type CrowVoiceDsp, createCrowVoiceDsp } from './CrowVoiceDsp';
import {
  SFX_ASSET_PATHS,
  type SfxId,
  type SfxLibrary,
  createSfxLibrary,
  getSfxBaseVolume,
} from './SfxLibrary';
import {
  type VoiceTrigger,
  type VoicesCatalog,
  parseVoicesCatalog,
  pickVoiceLineForTrigger,
} from './VoiceCatalog';

export type WhisperCallback = (localeKey: string, durationSec: number) => void;

export type BossHitAudioCue = 'resistant' | 'exposed';

export function resolveBossHitAudioCue(
  isDeafened: boolean,
  isParryStaggered: boolean,
  isCritOrDeafenBreak = false,
): BossHitAudioCue {
  return isDeafened || isParryStaggered || isCritOrDeafenBreak
    ? 'exposed'
    : 'resistant';
}

export function worldXToStereoPan(worldX: number): number {
  if (!Number.isFinite(worldX)) return 0;
  return Math.max(-0.85, Math.min(0.85, worldX / 9.5));
}

export interface ArenaAudioBridge {
  readonly engine: AudioEngine;
  readonly sfx: SfxLibrary;
  readonly ambience: AmbienceController;
  readonly crowVoice: CrowVoiceDsp;
  readonly voices: VoicesCatalog;
  enterScene(scene: AudioScene, opts?: { hasInfested?: boolean }): void;
  setOverlayDucking(active: boolean): void;
  setPaused(paused: boolean): void;
  stepGlobalAudio(dt: number): void;
  playUiClick(): void;
  playUiHover(): void;
  playPageTurn(): void;
  playCharcoalDraw(): void;
  playRelicEquip(): void;
  playRelicUpgrade(): void;
  playCampRaven(): void;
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
const OVERDRAW_STRAIN_INTERVAL_SEC = 0.95;
export const WING_FLAP_MIN_INTERVAL_SEC = 2.8;
export const WING_FLAP_MAX_INTERVAL_SEC = 5.0;

export function createArenaAudioBridge(
  engineOptions: AudioEngineOptions = {},
): ArenaAudioBridge {
  const engine = createAudioEngine(engineOptions);
  const sfx = createSfxLibrary(engine);
  const ambience = createAmbienceController(engine);
  const crowVoice = createCrowVoiceDsp(engine);
  const voices = parseVoicesCatalog(voicesRaw);

  let currentNodeId = 1;
  let currentScene: AudioScene = 'main_menu';
  let isPaused = false;
  let mapHasInfested = false;
  let hunterPan = -0.38;
  let lastBossX = 5.6;
  let activeWhisperCb: WhisperCallback | undefined;
  let whisperCooldownSec = 0;
  let whisperSeq = 0;

  const nextOrganicInterval = (minSec: number, maxSec: number): number => {
    const t = Math.max(0, Math.min(1, engine.nextPitchMultiplier(0.5, 0.5)));
    return minSec + t * (maxSec - minSec);
  };

  let prevSweetSpot = false;
  let prevSteelArrows = 5;
  let prevOutcome: ArenaSnapshot['outcome'] = 'ongoing';
  let overdrawPulseTimer = 0;
  let wingFlapTimer = 2.2;
  let ambientRavenTimer = 14.0;
  const telegraphCrowIds = new Set<number>();
  const parryWindowCrowIds = new Set<number>();
  const hazardHadTargetIds = new Set<number>();
  const hazardAlertCooldownById = new Map<number, number>();
  const lastCrowX = new Map<number, number>();
  let activeUnsubs: (() => void)[] = [];
  let disposed = false;

  // Kick off buffer preloading automatically as soon as Web Audio unlocks
  const unsubUnlock = engine.subscribe((state) => {
    if (state.unlocked && state.hasWebAudio) {
      ambience.start();
      void sfx.preload();
      void crowVoice.preload();
    }
  });

  const detachSimulation = (): void => {
    for (const unsub of activeUnsubs) {
      unsub();
    }
    activeUnsubs = [];
  };

  const playPitchedBossSfx = (
    id: SfxId,
    playbackRate: number,
    volumeScale: number,
    pan: number,
    reverbSend = 0.26,
  ): boolean => {
    if (disposed) return false;
    const buffer = engine.getCachedBuffer(SFX_ASSET_PATHS[id]);
    if (buffer) {
      if (
        !engine.tryAcquireVoice(`boss_pitched:${id}`, {
          maxConcurrent: 2,
          cooldownMs: 45,
          autoReleaseMs: 1200,
        })
      ) {
        return false;
      }
      engine.playBuffer(buffer, {
        bus: 'sfx',
        volume: getSfxBaseVolume(id) * volumeScale,
        playbackRate,
        pan,
        reverbSend,
      });
      return true;
    }
    return sfx.play(id, { volumeScale, pan, reverbSend });
  };

  const triggerWhisper = (
    trigger: VoiceTrigger,
    force = false,
    dryWetOverride?: number,
    customCb?: WhisperCallback,
    pan = 0.25,
  ): void => {
    if (disposed) return;
    if (!force && whisperCooldownSec > 0) return;

    const entry = pickVoiceLineForTrigger(
      voices,
      trigger,
      currentNodeId,
      whisperSeq,
    );
    if (!entry) return;

    whisperSeq += 1;
    if (!force) {
      whisperCooldownSec = WHISPER_COOLDOWN_SEC;
    }

    crowVoice.playPhrase({
      dryWet: dryWetOverride ?? entry.dryWet,
      semitoneShift: entry.semitoneShift,
      clipIndex: whisperSeq,
      pan,
    });

    const cb = customCb ?? activeWhisperCb;
    cb?.(entry.localeKey, entry.durationSec);
  };

  const enterScene = (
    scene: AudioScene,
    opts?: { hasInfested?: boolean },
  ): void => {
    if (disposed) return;
    currentScene = scene;
    mapHasInfested = Boolean(opts?.hasInfested);
    ambience.start();
    ambience.setScene(scene);

    if (scene !== 'arena') {
      sfx.stopDrawCreak();
    }
    if (scene === 'campaign_map') {
      sfx.play('ui_page_turn', { volumeScale: 0.75 });
    } else if (scene === 'camp') {
      ambientRavenTimer = 8.5;
    } else if (scene === 'main_menu') {
      ambientRavenTimer = 14.0;
    }
  };

  const setOverlayDucking = (active: boolean): void => {
    if (disposed) return;
    ambience.setOverlayDucking(active);
  };

  const setPaused = (paused: boolean): void => {
    if (disposed) return;
    isPaused = paused;
    ambience.setPaused(paused);
    if (paused) {
      sfx.stopDrawCreak();
    }
  };

  const stepGlobalAudio = (dt: number): void => {
    if (disposed) return;
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
    if (currentScene !== 'arena' || isPaused) {
      ambience.stepAmbient(safeDt);
    }

    // Distant sparse real raven/crow cries on MainMenu, Camp, and Infested Map (never while paused)
    if (
      !isPaused &&
      (currentScene === 'main_menu' ||
        currentScene === 'camp' ||
        (currentScene === 'campaign_map' && mapHasInfested))
    ) {
      ambientRavenTimer -= safeDt;
      if (ambientRavenTimer <= 0) {
        ambientRavenTimer =
          currentScene === 'camp'
            ? nextOrganicInterval(19, 29)
            : currentScene === 'campaign_map'
              ? nextOrganicInterval(16, 24)
              : nextOrganicInterval(22, 34);
        const pan = ((whisperSeq++ % 2 === 0 ? 1 : -1) * 0.55);
        crowVoice.playPhrase({
          dryWet: currentScene === 'camp' ? 0.35 : 0.78,
          semitoneShift: 1.7,
          pan,
          volumeScale: currentScene === 'camp' ? 0.3 : 0.24,
        });
      }
    }
  };

  const attachSimulation = (
    sim: ArenaSimulation,
    nodeId: number,
    onWhisper?: WhisperCallback,
  ): (() => void) => {
    detachSimulation();
    sfx.stopDrawCreak();
    currentNodeId = nodeId;
    hunterPan = nodeId % 3 === 0 ? 0.38 : -0.38;
    activeWhisperCb = onWhisper;
    prevSweetSpot = false;
    prevSteelArrows = sim.getSnapshot().quiver.steelArrows;
    prevOutcome = sim.getSnapshot().outcome;
    telegraphCrowIds.clear();
    parryWindowCrowIds.clear();
    hazardHadTargetIds.clear();
    hazardAlertCooldownById.clear();
    lastCrowX.clear();
    overdrawPulseTimer = 0;
    ambience.start();

    activeUnsubs.push(
      sim.events.on('arrow:fired', (e) => {
        sfx.stopDrawCreak();
        const opts = { pan: hunterPan };
        if (e.material === 'twig') {
          sfx.play('twig_release', opts);
        } else if (e.bowId === 'willow') {
          sfx.play('bow_release_willow', opts);
        } else if (e.bowId === 'bone') {
          sfx.play('bow_release_bone', opts);
        } else {
          sfx.play('bow_release_hunter', opts);
        }
      }),
    );

    activeUnsubs.push(
      sim.events.on('arrow:hit', (e) => {
        const targetX =
          e.targetId === BOSS_PARRY_THREAT_ID
            ? lastBossX
            : (lastCrowX.get(e.targetId) ?? 2.0);
        const pan = worldXToStereoPan(targetX);
        if (e.targetId === BOSS_PARRY_THREAT_ID) {
          const bossSnap = sim.getSnapshot().boss;
          const cue = resolveBossHitAudioCue(
            Boolean(bossSnap?.isDeafened),
            Boolean(bossSnap?.isParryStaggered),
            e.isCrit,
          );
          if (cue === 'resistant') {
            sfx.play('arrow_ricochet', {
              volumeScale: 0.9,
              pan,
              reverbSend: 0.24,
            });
          } else {
            playPitchedBossSfx('arrow_hit_head', 0.92, 1.05, pan, 0.24);
          }
          return;
        }
        if (e.ricocheted) {
          sfx.play('arrow_ricochet', { pan });
          return;
        }
        if (e.armorBroken) {
          sfx.play('armor_break', { pan });
        }
        if (e.zone === 'head' || e.isCrit) {
          sfx.play('arrow_hit_head', { pan });
        } else {
          sfx.play('arrow_hit_body', { pan });
        }
      }),
    );

    activeUnsubs.push(
      sim.events.on('disruptor:impact', (e) => {
        const targetX =
          e.primaryTargetId === BOSS_PARRY_THREAT_ID
            ? lastBossX
            : (lastCrowX.get(e.primaryTargetId) ?? 2.0);
        const pan = worldXToStereoPan(targetX);
        if (e.triggeredPinShatter) {
          sfx.play('pin_shatter', { pan });
        } else {
          sfx.play('disruptor_hit', { pan });
        }
      }),
    );

    activeUnsubs.push(
      sim.events.on('parry:triggered', () => {
        sfx.play('parry_trigger', { pan: hunterPan * 0.6 });
      }),
    );

    activeUnsubs.push(
      sim.events.on('hazard:triggered', (e) => {
        const pan = worldXToStereoPan(e.x);
        sfx.play(e.kind === 'lantern' ? 'hazard_lantern' : 'hazard_rock', { pan });
      }),
    );

    activeUnsubs.push(
      sim.events.on('hunter:damaged', () => {
        sfx.play('hunter_damage', { pan: hunterPan });
      }),
    );

    activeUnsubs.push(
      sim.events.on('crow:died', (e) => {
        const snap = sim.getSnapshot();
        const pan = worldXToStereoPan(lastCrowX.get(e.crowId) ?? 2.0);
        if (snap.crows.length <= 1) {
          triggerWhisper('last_crow_death', false, undefined, undefined, pan);
        }
      }),
    );

    activeUnsubs.push(
      sim.events.on('boss:spawned', (e) => {
        lastBossX = e.x;
        const pan = worldXToStereoPan(e.x);
        sfx.play('boss_bell_toll', { volumeScale: 1.15, pan });
        triggerWhisper('last_crow_death', true, undefined, undefined, pan);
      }),
    );

    activeUnsubs.push(
      sim.events.on('boss:bell_toll', () => {
        sfx.play('boss_bell_toll', { volumeScale: 1.0, pan: worldXToStereoPan(lastBossX) });
      }),
    );

    activeUnsubs.push(
      sim.events.on('boss:sound_lock', (e) => {
        sfx.play('boss_sound_lock', {
          volumeScale: 1.0,
          pan: worldXToStereoPan(e.targetX),
        });
      }),
    );

    activeUnsubs.push(
      sim.events.on('boss:deafened', (e) => {
        lastBossX = e.x;
        sfx.play('boss_bell_deafen', {
          volumeScale: 1.15,
          pan: worldXToStereoPan(e.x),
        });
      }),
    );

    activeUnsubs.push(
      sim.events.on('boss:stun_break', (e) => {
        lastBossX = e.x;
        playPitchedBossSfx(
          'boss_bell_deafen',
          1.18,
          1.05,
          worldXToStereoPan(e.x),
          0.28,
        );
      }),
    );

    activeUnsubs.push(
      sim.events.on('boss:double_dive_chain', (e) => {
        lastBossX = e.x;
        playPitchedBossSfx(
          'boss_sound_lock',
          1.12,
          1.08,
          worldXToStereoPan(e.x),
          0.26,
        );
      }),
    );

    activeUnsubs.push(
      sim.events.on('boss:phase_changed', () => {
        const pan = worldXToStereoPan(lastBossX);
        playPitchedBossSfx('boss_bell_toll', 0.88, 1.25, pan, 0.34);
        triggerWhisper('last_crow_death', true, undefined, undefined, pan);
      }),
    );

    activeUnsubs.push(
      sim.events.on('boss:died', (e) => {
        lastBossX = e.x;
        sfx.play('boss_bell_deafen', {
          volumeScale: 1.2,
          pan: worldXToStereoPan(e.x),
        });
      }),
    );

    activeUnsubs.push(
      sim.events.on('onboarding:parry_showcase', (e) => {
        playPitchedBossSfx(
          'sweet_spot_chime',
          1.06,
          0.4,
          worldXToStereoPan(e.x),
          0.22,
        );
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

    // Track crow & boss world X for accurate stereo panning
    for (const crow of snapshot.crows) {
      lastCrowX.set(crow.id, crow.x);
    }
    if (snapshot.boss) {
      lastBossX = snapshot.boss.x;
    }

    // 1. Bow draw creak (real wood creak loop, panned to hunter side)
    if (snapshot.charge.isDrawing) {
      if (!sfx.isDrawCreakActive()) {
        sfx.startDrawCreak(hunterPan);
      }
      sfx.updateDrawCreak(snapshot.charge.drawRatio, hunterPan);

      if (snapshot.charge.sweetSpotActive && !prevSweetSpot) {
        sfx.play('sweet_spot_chime', { pan: hunterPan });
      }
      prevSweetSpot = snapshot.charge.sweetSpotActive;

      if (snapshot.charge.phase === 'overdraw') {
        overdrawPulseTimer -= safeDt;
        if (overdrawPulseTimer <= 0) {
          overdrawPulseTimer = OVERDRAW_STRAIN_INTERVAL_SEC;
          sfx.play('overdraw_strain', { pan: hunterPan });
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

    // 2. Quiver empty -> dry twig snap + "Beş... beş... boş..." whisper
    if (snapshot.quiver.steelArrows === 0 && prevSteelArrows > 0) {
      sfx.play('twig_craft', { pan: hunterPan });
      triggerWhisper('quiver_empty', false, undefined, undefined, 0.35);
    }
    prevSteelArrows = snapshot.quiver.steelArrows;

    // 3. Crow dive telegraph screech + Parry-window glint chime + stereo wing flaps
    const currentTelegraphs = new Set<number>();
    const currentParryWindows = new Set<number>();
    for (const crow of snapshot.crows) {
      if (crow.aiState === 'telegraph') {
        currentTelegraphs.add(crow.id);
        if (!telegraphCrowIds.has(crow.id)) {
          const pan = worldXToStereoPan(crow.x);
          sfx.play('crow_dive_telegraph', { pan });
          triggerWhisper('dive_telegraph', false, undefined, undefined, pan);
        }
      } else if (
        crow.aiState === 'diving' &&
        crow.timeToImpactSec > 0 &&
        crow.timeToImpactSec <= PARRY_WINDOW_SEC
      ) {
        currentParryWindows.add(crow.id);
        if (!parryWindowCrowIds.has(crow.id)) {
          playPitchedBossSfx(
            'sweet_spot_chime',
            1.04,
            0.34,
            worldXToStereoPan(crow.x),
            0.16,
          );
        }
      }
    }
    telegraphCrowIds.clear();
    for (const id of currentTelegraphs) {
      telegraphCrowIds.add(id);
    }
    parryWindowCrowIds.clear();
    for (const id of currentParryWindows) {
      parryWindowCrowIds.add(id);
    }

    if (snapshot.crows.length > 0 && snapshot.outcome === 'ongoing') {
      wingFlapTimer -= safeDt;
      if (wingFlapTimer <= 0) {
        wingFlapTimer = nextOrganicInterval(
          WING_FLAP_MIN_INTERVAL_SEC,
          WING_FLAP_MAX_INTERVAL_SEC,
        );
        const sampleCrow = snapshot.crows[whisperSeq % snapshot.crows.length]!;
        sfx.play('crow_wing_flap', {
          volumeScale: 0.55,
          pan: worldXToStereoPan(sampleCrow.x),
        });
      }
    }

    // 3b. Environmental trap enemy-in-range subtle acoustic cues (zero-synth CC0 .ogg)
    if (snapshot.hazards.length > 0 && snapshot.outcome === 'ongoing') {
      const rangeTargets = snapshot.crows.map((c) => ({
        id: c.id,
        active: true,
        x: c.x,
        y: c.y,
      }));
      for (const h of snapshot.hazards) {
        const remCd = Math.max(0, (hazardAlertCooldownById.get(h.id) ?? 0) - safeDt);
        hazardAlertCooldownById.set(h.id, remCd);
        const count = countTargetsInHazardRange(h, rangeTargets);
        if (count > 0) {
          if (!hazardHadTargetIds.has(h.id) && remCd <= 0) {
            hazardAlertCooldownById.set(h.id, 3.5);
            const pan = worldXToStereoPan(h.x);
            if (h.kind === 'lantern') {
              playPitchedBossSfx('sweet_spot_chime', 0.8, 0.26, pan, 0.22);
            } else {
              playPitchedBossSfx('twig_craft', 0.72, 0.42, pan, 0.2);
            }
          }
          hazardHadTargetIds.add(h.id);
        } else {
          hazardHadTargetIds.delete(h.id);
        }
      }
    }

    // 4. Outcome transitions
    if (snapshot.outcome !== prevOutcome) {
      prevOutcome = snapshot.outcome;
      sfx.stopDrawCreak();
      if (snapshot.outcome === 'defeat') {
        sfx.play('hunter_death', { pan: 0 });
      } else if (snapshot.outcome === 'victory') {
        sfx.play('victory_toll', { pan: 0 });
      }
    }

    // 5. Dynamic Arena Ambience
    ambience.update({
      dt: safeDt,
      drawRatio: snapshot.charge.drawRatio,
      isDrawing: snapshot.charge.isDrawing,
      isLastBreath: snapshot.hunter.isLastBreath && snapshot.outcome === 'ongoing',
      isBossTension:
        (snapshot.wave.nodeId === 4 || Boolean(snapshot.boss?.active)) &&
        snapshot.outcome === 'ongoing',
      windPhase: snapshot.wind.phase,
      windForce: snapshot.wind.currentForce,
    });
  };

  const onDisruptorFire = (): void => {
    if (disposed) return;
    sfx.play('disruptor_fire', { pan: hunterPan });
  };

  const testCrowDsp = (dryWet: number, onWhisper?: WhisperCallback): void => {
    if (disposed) return;
    engine.unlock();
    triggerWhisper('dsp_test', true, dryWet, onWhisper, 0);
  };

  const resetForRetry = (): void => {
    isPaused = false;
    sfx.stopDrawCreak();
    ambience.reset();
    prevSweetSpot = false;
    prevSteelArrows = 5;
    prevOutcome = 'ongoing';
    telegraphCrowIds.clear();
    parryWindowCrowIds.clear();
    hazardHadTargetIds.clear();
    hazardAlertCooldownById.clear();
    lastCrowX.clear();
    overdrawPulseTimer = 0;
    wingFlapTimer = nextOrganicInterval(
      WING_FLAP_MIN_INTERVAL_SEC * 0.7,
      WING_FLAP_MAX_INTERVAL_SEC * 0.7,
    );
    whisperCooldownSec = 1.2;
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    unsubUnlock();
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
    enterScene,
    setOverlayDucking,
    setPaused,
    stepGlobalAudio,
    playUiClick: () => {
      sfx.play('ui_click');
    },
    playUiHover: () => {
      sfx.play('ui_hover');
    },
    playPageTurn: () => {
      sfx.play('ui_page_turn');
    },
    playCharcoalDraw: () => {
      sfx.play('ui_charcoal_draw');
    },
    playRelicEquip: () => {
      sfx.play('ui_relic_equip');
    },
    playRelicUpgrade: () => {
      sfx.play('ui_relic_upgrade');
    },
    playCampRaven: () => {
      crowVoice.playPhrase({
        dryWet: 0.45,
        semitoneShift: 1.7,
        clipIndex: 0,
        pan: 0.4,
        volumeScale: 0.65,
      });
    },
    attachSimulation,
    syncFrame,
    onDisruptorFire,
    testCrowDsp,
    resetForRetry,
    dispose,
  };
}
