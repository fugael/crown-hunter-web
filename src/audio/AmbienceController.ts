import type { AudioEngine, PlayingBufferHandle } from './AudioEngine';

export type AmbienceWindPhase = 'disabled' | 'calm' | 'telegraph' | 'gust';

export type AudioScene =
  | 'main_menu'
  | 'cutscene'
  | 'campaign_map'
  | 'camp'
  | 'arena';

export const AMBIENCE_ASSET_PATHS = Object.freeze({
  windCliff: 'ambience/wind_cliff_loop.ogg',
  windGust: 'ambience/wind_gust_swell.ogg',
  campfire: 'ambience/campfire_loop.ogg',
  darkDrone: 'ambience/dark_drone_loop.ogg',
  heartbeat: 'sfx/heartbeat_loop.ogg',
});

export interface AmbienceUpdateInput {
  readonly dt: number;
  readonly drawRatio: number;
  readonly isDrawing: boolean;
  readonly isLastBreath: boolean;
  readonly isBossTension: boolean;
  readonly windPhase: AmbienceWindPhase;
  readonly windForce: number;
}

export interface AmbienceState {
  readonly running: boolean;
  readonly scene: AudioScene;
  readonly duckGain: number;
  readonly overlayDuckGain: number;
  readonly paused: boolean;
  readonly lastBreathActive: boolean;
  readonly ambienceLowpassHz: number;
  readonly sfxLowpassHz: number;
  readonly heartbeatActive: boolean;
  readonly windLayerGain: number;
  readonly campfireLayerGain: number;
  readonly bossDroneGain: number;
  readonly windPhase: AmbienceWindPhase;
  readonly windIntensity: number;
}

export interface AmbienceController {
  start(): void;
  setScene(scene: AudioScene): void;
  setOverlayDucking(active: boolean): void;
  setPaused(paused: boolean): void;
  stepAmbient(dt: number): void;
  update(input: AmbienceUpdateInput): void;
  reset(): void;
  getState(): AmbienceState;
  dispose(): void;
}

/** -3 dB ducking gain when bow is fully drawn for crisp focus clarity. */
export const BOW_DRAW_DUCK_GAIN = Math.pow(10, -3 / 20); // ~0.70795
/** -4 dB ducking gain when Field Notebook or Lore Card overlay is open. */
export const OVERLAY_DUCK_GAIN = Math.pow(10, -4 / 20); // ~0.63096
export const NORMAL_LOWPASS_HZ = 20000;
export const MAP_LOWPASS_HZ = 2800;
export const PAUSE_LOWPASS_HZ = 950;
export const LAST_BREATH_AMBIENCE_LP_HZ = 520;
export const LAST_BREATH_SFX_LP_HZ = 950;

/**
 * 5-Scene Seamless Crossfade Audio Director (zero synthetic oscillators).
 * Continuously blends real recorded wind, campfire, dark drone, and heartbeat loops
 * across MainMenu <-> Cutscene <-> CampaignMap <-> Camp <-> Arena with 0.8-1.5s crossfades.
 */
export function createAmbienceController(
  engine: AudioEngine,
): AmbienceController {
  let running = false;
  let disposed = false;
  let activeScene: AudioScene = 'main_menu';

  // Headless-inspectable live mix state
  let duckGain = 1.0;
  let overlayDuckActive = false;
  let overlayDuckGain = 1.0;
  let paused = false;
  let lastBreathActive = false;
  let bossTensionActive = false;
  let ambienceLowpassHz = NORMAL_LOWPASS_HZ;
  let sfxLowpassHz = NORMAL_LOWPASS_HZ;
  let heartbeatActive = false;
  let windLayerGain = 0.42;
  let campfireLayerGain = 0.0;
  let bossDroneGain = 0.36;
  let currentWindPhase: AmbienceWindPhase = 'calm';
  let windIntensity = 0.25;
  let breathTimeSec = 0;

  // Real looping .ogg Web Audio handles
  let windHandle: PlayingBufferHandle | null = null;
  let campfireHandle: PlayingBufferHandle | null = null;
  let droneHandle: PlayingBufferHandle | null = null;
  let heartbeatHandle: PlayingBufferHandle | null = null;
  let bedsLoading = false;

  const ensureLoopBeds = (): void => {
    if (disposed || !running || bedsLoading || !engine.context) return;
    if (windHandle && campfireHandle && droneHandle && heartbeatHandle) return;

    const missingPaths: string[] = [];
    if (!windHandle && !engine.isLoadBlocked(AMBIENCE_ASSET_PATHS.windCliff)) {
      missingPaths.push(AMBIENCE_ASSET_PATHS.windCliff);
    }
    if (
      !engine.getCachedBuffer(AMBIENCE_ASSET_PATHS.windGust) &&
      !engine.isLoadBlocked(AMBIENCE_ASSET_PATHS.windGust)
    ) {
      missingPaths.push(AMBIENCE_ASSET_PATHS.windGust);
    }
    if (!campfireHandle && !engine.isLoadBlocked(AMBIENCE_ASSET_PATHS.campfire)) {
      missingPaths.push(AMBIENCE_ASSET_PATHS.campfire);
    }
    if (!droneHandle && !engine.isLoadBlocked(AMBIENCE_ASSET_PATHS.darkDrone)) {
      missingPaths.push(AMBIENCE_ASSET_PATHS.darkDrone);
    }
    if (!heartbeatHandle && !engine.isLoadBlocked(AMBIENCE_ASSET_PATHS.heartbeat)) {
      missingPaths.push(AMBIENCE_ASSET_PATHS.heartbeat);
    }
    if (missingPaths.length === 0) return;

    bedsLoading = true;

    void engine
      .preloadBuffers(missingPaths)
      .then(() => {
        bedsLoading = false;
        if (disposed || !running || !engine.context) return;

        const windBuf = engine.getCachedBuffer(AMBIENCE_ASSET_PATHS.windCliff);
        if (windBuf && !windHandle) {
          windHandle = engine.playBuffer(windBuf, {
            bus: 'ambience',
            volume: Math.max(0.0001, windLayerGain),
            loop: true,
            reverbSend: 0,
          });
        }

        const fireBuf = engine.getCachedBuffer(AMBIENCE_ASSET_PATHS.campfire);
        if (fireBuf && !campfireHandle) {
          campfireHandle = engine.playBuffer(fireBuf, {
            bus: 'ambience',
            volume: Math.max(0.0001, campfireLayerGain),
            loop: true,
            reverbSend: 0.06,
          });
        }

        const droneBuf = engine.getCachedBuffer(AMBIENCE_ASSET_PATHS.darkDrone);
        if (droneBuf && !droneHandle) {
          droneHandle = engine.playBuffer(droneBuf, {
            bus: 'ambience',
            volume: Math.max(0.0001, bossDroneGain),
            loop: true,
            reverbSend: 0,
          });
        }

        const heartBuf = engine.getCachedBuffer(AMBIENCE_ASSET_PATHS.heartbeat);
        if (heartBuf && !heartbeatHandle) {
          heartbeatHandle = engine.playBuffer(heartBuf, {
            bus: 'sfx', // Driven by SFX volume slider (independent of Voice mute)
            volume: 0.0001,
            loop: true,
            reverbSend: 0,
          });
        }
      })
      .catch(() => {
        bedsLoading = false;
      });
  };

  const triggerValleyBreathSigh = (): void => {
    const buf = engine.getCachedBuffer(AMBIENCE_ASSET_PATHS.windGust);
    if (!buf || !engine.context) return;
    engine.playBuffer(buf, {
      bus: 'ambience',
      volume: 0.48,
      playbackRate: engine.nextPitchMultiplier(0.95, 0.06),
      reverbSend: 0.2,
    });
  };

  const applyMixToWebAudio = (tauSec: number): void => {
    const ctx = engine.context;
    if (!ctx) return;
    const now = ctx.currentTime;

    engine.ambienceDuckGain?.gain.setTargetAtTime(duckGain, now, 0.06);
    engine.ambienceOverlayDuckGain?.gain.setTargetAtTime(
      overlayDuckGain,
      now,
      0.16,
    );
    engine.ambienceFilter?.frequency.setTargetAtTime(
      Math.max(180, ambienceLowpassHz),
      now,
      0.18,
    );
    engine.sfxFilter?.frequency.setTargetAtTime(
      Math.max(280, sfxLowpassHz),
      now,
      0.14,
    );
    engine.syncWetMix({
      ambienceDuck: duckGain,
      ambienceOverlayDuck: overlayDuckGain,
      ambienceLowpassHz: Math.max(180, ambienceLowpassHz),
      sfxLowpassHz: Math.max(280, sfxLowpassHz),
    });

    const windBreath = paused
      ? 1.0
      : 0.88 +
        0.12 * Math.sin(breathTimeSec * 0.27) +
        0.05 * Math.sin(breathTimeSec * 0.11);
    windHandle?.gain.gain.setTargetAtTime(
      Math.max(0.0001, windLayerGain * windBreath),
      now,
      tauSec,
    );
    if (windHandle && !paused) {
      const pitchDrift = 1.0 + 0.015 * Math.sin(breathTimeSec * 0.19);
      windHandle.source.playbackRate.setTargetAtTime(pitchDrift, now, 0.45);
    }
    campfireHandle?.gain.gain.setTargetAtTime(
      Math.max(0.0001, campfireLayerGain),
      now,
      tauSec,
    );
    droneHandle?.gain.gain.setTargetAtTime(
      Math.max(0.0001, bossDroneGain),
      now,
      tauSec,
    );
    heartbeatHandle?.gain.gain.setTargetAtTime(
      heartbeatActive && !paused ? 0.42 : 0.0001,
      now,
      0.22,
    );
  };

  const getSceneTargets = (): {
    wind: number;
    fire: number;
    drone: number;
    ambLp: number;
    sfxLp: number;
  } => {
    switch (activeScene) {
      case 'main_menu':
        return {
          wind: 0.34,
          fire: 0.0,
          drone: 0.26,
          ambLp: NORMAL_LOWPASS_HZ,
          sfxLp: NORMAL_LOWPASS_HZ,
        };
      case 'cutscene':
        return {
          wind: 0.26,
          fire: 0.0,
          drone: 0.32,
          ambLp: NORMAL_LOWPASS_HZ,
          sfxLp: NORMAL_LOWPASS_HZ,
        };
      case 'campaign_map':
        return {
          wind: 0.2,
          fire: 0.0,
          drone: 0.24,
          ambLp: MAP_LOWPASS_HZ,
          sfxLp: NORMAL_LOWPASS_HZ,
        };
      case 'camp':
        return {
          wind: 0.14,
          fire: 0.64,
          drone: 0.14,
          ambLp: NORMAL_LOWPASS_HZ,
          sfxLp: NORMAL_LOWPASS_HZ,
        };
      case 'arena':
        return {
          wind: 0.2 + windIntensity * 0.3,
          fire: 0.0,
          drone: bossTensionActive ? 0.36 : 0.05,
          ambLp: lastBreathActive ? LAST_BREATH_AMBIENCE_LP_HZ : NORMAL_LOWPASS_HZ,
          sfxLp: lastBreathActive ? LAST_BREATH_SFX_LP_HZ : NORMAL_LOWPASS_HZ,
        };
    }
  };

  const stepTargets = (safeDt: number, drawRatio: number, isDrawing: boolean): void => {
    ensureLoopBeds();
    breathTimeSec += safeDt;

    // Bow draw -3 dB ducking (Arena only)
    const clampedDraw =
      activeScene === 'arena' && isDrawing
        ? Math.max(0, Math.min(1, drawRatio))
        : 0;
    const targetDuck = 1.0 - (1.0 - BOW_DRAW_DUCK_GAIN) * clampedDraw;
    duckGain += (targetDuck - duckGain) * Math.min(1, safeDt * 10);

    // Overlay -4 dB ducking (Notebook / Lore Card)
    const targetOverlayDuck = overlayDuckActive ? OVERLAY_DUCK_GAIN : 1.0;
    overlayDuckGain += (targetOverlayDuck - overlayDuckGain) * Math.min(1, safeDt * 6);

    const targets = getSceneTargets();
    // Smooth 0.8–1.5s crossfade rate between scenes
    const crossfadeAlpha = Math.min(1, safeDt * 2.2);
    windLayerGain += (targets.wind - windLayerGain) * crossfadeAlpha;
    campfireLayerGain += (targets.fire - campfireLayerGain) * crossfadeAlpha;
    bossDroneGain += (targets.drone - bossDroneGain) * crossfadeAlpha;

    const targetAmbLp = paused
      ? Math.min(targets.ambLp, PAUSE_LOWPASS_HZ)
      : targets.ambLp;
    const targetSfxLp = paused
      ? Math.min(targets.sfxLp, PAUSE_LOWPASS_HZ)
      : targets.sfxLp;
    ambienceLowpassHz += (targetAmbLp - ambienceLowpassHz) * Math.min(1, safeDt * 6);
    sfxLowpassHz += (targetSfxLp - sfxLowpassHz) * Math.min(1, safeDt * 6);

    applyMixToWebAudio(0.32);
  };

  const start = (): void => {
    if (disposed) return;
    running = true;
    ensureLoopBeds();
  };

  const setScene = (scene: AudioScene): void => {
    activeScene = scene;
    if (scene !== 'arena') {
      lastBreathActive = false;
      heartbeatActive = false;
      bossTensionActive = false;
      currentWindPhase = 'calm';
      windIntensity = 0.25;
    }
    ensureLoopBeds();
  };

  const setOverlayDucking = (active: boolean): void => {
    overlayDuckActive = active;
    if (active) {
      overlayDuckGain = Math.min(overlayDuckGain, OVERLAY_DUCK_GAIN);
    }
    applyMixToWebAudio(0.12);
  };

  const setPaused = (nextPaused: boolean): void => {
    paused = nextPaused;
    if (paused) {
      ambienceLowpassHz = Math.min(ambienceLowpassHz, PAUSE_LOWPASS_HZ);
      sfxLowpassHz = Math.min(sfxLowpassHz, PAUSE_LOWPASS_HZ);
    }
    applyMixToWebAudio(0.12);
  };

  const stepAmbient = (dt: number): void => {
    if (disposed || !running) return;
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
    stepTargets(safeDt, 0, false);
  };

  const update = (input: AmbienceUpdateInput): void => {
    if (disposed || !running) return;
    const safeDt = Number.isFinite(input.dt) && input.dt > 0 ? Math.min(input.dt, 0.25) : 0;
    activeScene = 'arena';

    if (input.windPhase === 'telegraph' && currentWindPhase !== 'telegraph') {
      triggerValleyBreathSigh();
    }
    currentWindPhase = input.windPhase;

    const absWind = Math.min(1, Math.abs(input.windForce) / 8);
    const targetWindIntensity =
      input.windPhase === 'gust'
        ? Math.max(0.68, absWind)
        : input.windPhase === 'telegraph'
          ? 0.5
          : 0.22;
    windIntensity += (targetWindIntensity - windIntensity) * Math.min(1, safeDt * 4);

    lastBreathActive = input.isLastBreath;
    heartbeatActive = input.isLastBreath;
    bossTensionActive = input.isBossTension;

    stepTargets(safeDt, input.drawRatio, input.isDrawing);
  };

  const reset = (): void => {
    duckGain = 1.0;
    overlayDuckActive = false;
    overlayDuckGain = 1.0;
    paused = false;
    lastBreathActive = false;
    heartbeatActive = false;
    bossTensionActive = false;
    bossDroneGain = activeScene === 'arena' ? 0 : bossDroneGain;
    ambienceLowpassHz = NORMAL_LOWPASS_HZ;
    sfxLowpassHz = NORMAL_LOWPASS_HZ;
    currentWindPhase = 'calm';
    windIntensity = 0.22;
    applyMixToWebAudio(0.15);
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    running = false;
    windHandle?.stop(0.05);
    campfireHandle?.stop(0.05);
    droneHandle?.stop(0.05);
    heartbeatHandle?.stop(0.05);
    windHandle = null;
    campfireHandle = null;
    droneHandle = null;
    heartbeatHandle = null;
  };

  return {
    start,
    setScene,
    setOverlayDucking,
    setPaused,
    stepAmbient,
    update,
    reset,
    getState: () => ({
      running,
      scene: activeScene,
      duckGain,
      overlayDuckGain,
      paused,
      lastBreathActive,
      ambienceLowpassHz,
      sfxLowpassHz,
      heartbeatActive,
      windLayerGain,
      campfireLayerGain,
      bossDroneGain,
      windPhase: currentWindPhase,
      windIntensity,
    }),
    dispose,
  };
}
