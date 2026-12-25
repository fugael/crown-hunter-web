import type {
  AudioEngine,
  PlayingBufferHandle,
  PolyphonyOptions,
} from './AudioEngine';

export type SfxId =
  | 'sweet_spot_chime'
  | 'overdraw_strain'
  | 'bow_release_hunter'
  | 'bow_release_willow'
  | 'bow_release_bone'
  | 'twig_craft'
  | 'twig_release'
  | 'arrow_hit_body'
  | 'arrow_hit_head'
  | 'arrow_ricochet'
  | 'armor_break'
  | 'disruptor_fire'
  | 'disruptor_hit'
  | 'pin_shatter'
  | 'parry_trigger'
  | 'hazard_lantern'
  | 'hazard_rock'
  | 'crow_wing_flap'
  | 'crow_dive_telegraph'
  | 'hunter_damage'
  | 'hunter_death'
  | 'victory_toll'
  | 'boss_bell_toll'
  | 'boss_bell_deafen'
  | 'boss_sound_lock'
  | 'ui_page_turn'
  | 'ui_charcoal_draw'
  | 'ui_click'
  | 'ui_hover'
  | 'ui_relic_equip'
  | 'ui_relic_upgrade';

export const BOW_DRAW_CREAK_PATH = 'sfx/bow_draw_creak.ogg';

export const SFX_ASSET_PATHS: Readonly<Record<SfxId, string>> = Object.freeze({
  sweet_spot_chime: 'sfx/sweet_spot_chime.ogg',
  overdraw_strain: 'sfx/overdraw_strain.ogg',
  bow_release_hunter: 'sfx/bow_release_hunter.ogg',
  bow_release_willow: 'sfx/bow_release_willow.ogg',
  bow_release_bone: 'sfx/bow_release_bone.ogg',
  twig_craft: 'sfx/twig_craft.ogg',
  twig_release: 'sfx/twig_release.ogg',
  arrow_hit_body: 'sfx/arrow_hit_body.ogg',
  arrow_hit_head: 'sfx/arrow_hit_head.ogg',
  arrow_ricochet: 'sfx/arrow_ricochet.ogg',
  armor_break: 'sfx/armor_break.ogg',
  disruptor_fire: 'sfx/disruptor_fire.ogg',
  disruptor_hit: 'sfx/disruptor_hit.ogg',
  pin_shatter: 'sfx/pin_shatter.ogg',
  parry_trigger: 'sfx/parry_trigger.ogg',
  hazard_lantern: 'sfx/hazard_lantern.ogg',
  hazard_rock: 'sfx/hazard_rock.ogg',
  crow_wing_flap: 'sfx/crow_wing_flap.ogg',
  crow_dive_telegraph: 'sfx/crow_dive_telegraph.ogg',
  hunter_damage: 'sfx/hunter_damage.ogg',
  hunter_death: 'sfx/hunter_death.ogg',
  victory_toll: 'sfx/victory_toll.ogg',
  boss_bell_toll: 'sfx/boss_bell_toll.ogg',
  boss_bell_deafen: 'sfx/boss_bell_deafen.ogg',
  boss_sound_lock: 'sfx/boss_sound_lock.ogg',
  ui_page_turn: 'ui/page_turn.ogg',
  ui_charcoal_draw: 'ui/charcoal_draw.ogg',
  ui_click: 'ui/ui_click.ogg',
  ui_hover: 'ui/ui_hover.ogg',
  ui_relic_equip: 'ui/relic_equip.ogg',
  ui_relic_upgrade: 'ui/relic_upgrade.ogg',
});

interface SfxMixProfile extends PolyphonyOptions {
  readonly baseVolume: number;
  readonly reverbSend: number;
  readonly pitchJitter: number;
}

const SFX_PROFILES: Readonly<Record<SfxId, SfxMixProfile>> = {
  sweet_spot_chime: { maxConcurrent: 1, cooldownMs: 140, autoReleaseMs: 420, baseVolume: 0.52, reverbSend: 0.2, pitchJitter: 0.03 },
  overdraw_strain: { maxConcurrent: 1, cooldownMs: 480, autoReleaseMs: 360, baseVolume: 0.42, reverbSend: 0.14, pitchJitter: 0.06 },
  bow_release_hunter: { maxConcurrent: 3, cooldownMs: 45, autoReleaseMs: 360, baseVolume: 0.78, reverbSend: 0.16, pitchJitter: 0.08 },
  bow_release_willow: { maxConcurrent: 4, cooldownMs: 35, autoReleaseMs: 300, baseVolume: 0.7, reverbSend: 0.14, pitchJitter: 0.08 },
  bow_release_bone: { maxConcurrent: 2, cooldownMs: 65, autoReleaseMs: 520, baseVolume: 0.92, reverbSend: 0.2, pitchJitter: 0.07 },
  twig_craft: { maxConcurrent: 1, cooldownMs: 180, autoReleaseMs: 320, baseVolume: 0.62, reverbSend: 0.12, pitchJitter: 0.08 },
  twig_release: { maxConcurrent: 3, cooldownMs: 45, autoReleaseMs: 320, baseVolume: 0.64, reverbSend: 0.14, pitchJitter: 0.08 },
  arrow_hit_body: { maxConcurrent: 5, cooldownMs: 25, autoReleaseMs: 350, baseVolume: 0.82, reverbSend: 0.18, pitchJitter: 0.08 },
  arrow_hit_head: { maxConcurrent: 4, cooldownMs: 25, autoReleaseMs: 400, baseVolume: 0.92, reverbSend: 0.2, pitchJitter: 0.08 },
  arrow_ricochet: { maxConcurrent: 4, cooldownMs: 35, autoReleaseMs: 400, baseVolume: 0.64, reverbSend: 0.2, pitchJitter: 0.08 },
  armor_break: { maxConcurrent: 3, cooldownMs: 45, autoReleaseMs: 520, baseVolume: 0.9, reverbSend: 0.22, pitchJitter: 0.08 },
  disruptor_fire: { maxConcurrent: 2, cooldownMs: 80, autoReleaseMs: 380, baseVolume: 0.72, reverbSend: 0.18, pitchJitter: 0.06 },
  disruptor_hit: { maxConcurrent: 3, cooldownMs: 30, autoReleaseMs: 420, baseVolume: 0.82, reverbSend: 0.22, pitchJitter: 0.08 },
  pin_shatter: { maxConcurrent: 2, cooldownMs: 60, autoReleaseMs: 820, baseVolume: 0.96, reverbSend: 0.24, pitchJitter: 0.05 },
  parry_trigger: { maxConcurrent: 1, cooldownMs: 100, autoReleaseMs: 620, baseVolume: 0.94, reverbSend: 0.22, pitchJitter: 0.05 },
  hazard_lantern: { maxConcurrent: 2, cooldownMs: 80, autoReleaseMs: 820, baseVolume: 0.9, reverbSend: 0.22, pitchJitter: 0.06 },
  hazard_rock: { maxConcurrent: 2, cooldownMs: 80, autoReleaseMs: 820, baseVolume: 0.92, reverbSend: 0.22, pitchJitter: 0.06 },
  crow_wing_flap: { maxConcurrent: 3, cooldownMs: 180, autoReleaseMs: 420, baseVolume: 0.28, reverbSend: 0.22, pitchJitter: 0.14 },
  crow_dive_telegraph: { maxConcurrent: 2, cooldownMs: 180, autoReleaseMs: 620, baseVolume: 0.62, reverbSend: 0.22, pitchJitter: 0.08 },
  hunter_damage: { maxConcurrent: 1, cooldownMs: 120, autoReleaseMs: 550, baseVolume: 0.88, reverbSend: 0.14, pitchJitter: 0.06 },
  hunter_death: { maxConcurrent: 1, cooldownMs: 300, autoReleaseMs: 1600, baseVolume: 0.88, reverbSend: 0.26, pitchJitter: 0.02 },
  victory_toll: { maxConcurrent: 1, cooldownMs: 300, autoReleaseMs: 1800, baseVolume: 0.84, reverbSend: 0.28, pitchJitter: 0.02 },
  boss_bell_toll: { maxConcurrent: 2, cooldownMs: 250, autoReleaseMs: 2000, baseVolume: 0.92, reverbSend: 0.28, pitchJitter: 0.04 },
  boss_bell_deafen: { maxConcurrent: 1, cooldownMs: 250, autoReleaseMs: 1400, baseVolume: 0.94, reverbSend: 0.26, pitchJitter: 0.04 },
  boss_sound_lock: { maxConcurrent: 2, cooldownMs: 180, autoReleaseMs: 560, baseVolume: 0.78, reverbSend: 0.22, pitchJitter: 0.06 },
  ui_page_turn: { maxConcurrent: 2, cooldownMs: 60, autoReleaseMs: 420, baseVolume: 0.64, reverbSend: 0.04, pitchJitter: 0.06 },
  ui_charcoal_draw: { maxConcurrent: 2, cooldownMs: 90, autoReleaseMs: 700, baseVolume: 0.56, reverbSend: 0.04, pitchJitter: 0.06 },
  ui_click: { maxConcurrent: 3, cooldownMs: 35, autoReleaseMs: 200, baseVolume: 0.48, reverbSend: 0.04, pitchJitter: 0.05 },
  ui_hover: { maxConcurrent: 2, cooldownMs: 55, autoReleaseMs: 160, baseVolume: 0.18, reverbSend: 0.02, pitchJitter: 0.04 },
  ui_relic_equip: { maxConcurrent: 2, cooldownMs: 70, autoReleaseMs: 480, baseVolume: 0.68, reverbSend: 0.1, pitchJitter: 0.05 },
  ui_relic_upgrade: { maxConcurrent: 1, cooldownMs: 120, autoReleaseMs: 900, baseVolume: 0.78, reverbSend: 0.18, pitchJitter: 0.04 },
};

export function isValidSfxId(id: string): id is SfxId {
  return Object.prototype.hasOwnProperty.call(SFX_PROFILES, id);
}

export function getSfxBaseVolume(id: SfxId): number {
  return SFX_PROFILES[id].baseVolume;
}

export interface SfxPlayOptions {
  volumeScale?: number;
  /** Stereo pan: -1 (left) .. 0 (center) .. +1 (right). */
  pan?: number;
  reverbSend?: number;
  playbackRate?: number;
}

export interface SfxLibrary {
  preload(): Promise<void>;
  play(id: SfxId, optionsOrVolume?: SfxPlayOptions | number): boolean;
  startDrawCreak(pan?: number): void;
  updateDrawCreak(drawRatio: number, pan?: number): void;
  stopDrawCreak(): void;
  isDrawCreakActive(): boolean;
  dispose(): void;
}

/**
 * 100% real recorded CC0/PD foley library (zero oscillator synthesis).
 * Plays decoded .ogg AudioBuffers through StereoPannerNode + shared Valley Reverb Send.
 */
export function createSfxLibrary(engine: AudioEngine): SfxLibrary {
  let drawCreakActive = false;
  let drawCreakHandle: PlayingBufferHandle | null = null;
  let preloaded = false;
  let disposed = false;

  const preload = async (): Promise<void> => {
    if (disposed || preloaded) return;
    preloaded = true;
    const allPaths = [BOW_DRAW_CREAK_PATH, ...Object.values(SFX_ASSET_PATHS)];
    await engine.preloadBuffers(allPaths);
  };

  const play = (
    id: SfxId,
    optionsOrVolume: SfxPlayOptions | number = {},
  ): boolean => {
    if (disposed) return false;
    const profile = SFX_PROFILES[id];
    if (!profile) return false;
    if (!engine.tryAcquireVoice(id, profile)) {
      return false;
    }

    const opts: SfxPlayOptions =
      typeof optionsOrVolume === 'number'
        ? { volumeScale: optionsOrVolume }
        : optionsOrVolume;

    const volScale =
      opts.volumeScale !== undefined && Number.isFinite(opts.volumeScale)
        ? Math.max(0.05, Math.min(1.5, opts.volumeScale))
        : 1.0;
    const path = SFX_ASSET_PATHS[id];
    const pitch =
      opts.playbackRate !== undefined && Number.isFinite(opts.playbackRate)
        ? Math.max(0.25, Math.min(3.0, opts.playbackRate))
        : engine.nextPitchMultiplier(1.0, profile.pitchJitter);
    const pan =
      opts.pan !== undefined && Number.isFinite(opts.pan)
        ? Math.max(-1, Math.min(1, opts.pan))
        : 0;
    const reverbSend =
      opts.reverbSend !== undefined && Number.isFinite(opts.reverbSend)
        ? Math.max(0, Math.min(1, opts.reverbSend))
        : profile.reverbSend;

    const cached = engine.getCachedBuffer(path);
    if (cached) {
      engine.playBuffer(cached, {
        bus: 'sfx',
        volume: profile.baseVolume * volScale,
        playbackRate: pitch,
        pan,
        reverbSend,
      });
      return true;
    }

    // Lazily load & play on first trigger if preload hasn't finished yet
    void engine.loadBuffer(path).then((buf) => {
      if (!buf || disposed) return;
      engine.playBuffer(buf, {
        bus: 'sfx',
        volume: profile.baseVolume * volScale,
        playbackRate: pitch,
        pan,
        reverbSend,
      });
    });

    return true;
  };

  const stopDrawCreak = (): void => {
    drawCreakActive = false;
    if (drawCreakHandle) {
      drawCreakHandle.stop(0.045);
      drawCreakHandle = null;
    }
  };

  const startDrawCreak = (pan = -0.35): void => {
    if (disposed || drawCreakActive) return;
    drawCreakActive = true;

    const startWithBuffer = (buf: AudioBuffer): void => {
      if (disposed || !drawCreakActive || drawCreakHandle) return;
      const startOffsetSec =
        buf.duration > 0.4
          ? Math.max(
              0,
              Math.min(
                buf.duration - 0.15,
                engine.nextPitchMultiplier(0.5, 0.45) * buf.duration * 0.72,
              ),
            )
          : 0;
      drawCreakHandle = engine.playBuffer(buf, {
        bus: 'sfx',
        volume: 0.18,
        playbackRate: 0.9,
        pan,
        reverbSend: 0.14,
        loop: true,
        startOffsetSec,
      });
    };

    const cached = engine.getCachedBuffer(BOW_DRAW_CREAK_PATH);
    if (cached) {
      startWithBuffer(cached);
    } else {
      void engine.loadBuffer(BOW_DRAW_CREAK_PATH).then((buf) => {
        if (buf) startWithBuffer(buf);
      });
    }
  };

  const updateDrawCreak = (drawRatio: number, pan?: number): void => {
    if (!drawCreakActive || !drawCreakHandle || !engine.context) return;
    const clamped = Number.isFinite(drawRatio)
      ? Math.max(0, Math.min(1, drawRatio))
      : 0;
    const now = engine.context.currentTime;
    drawCreakHandle.source.playbackRate.setTargetAtTime(
      0.88 + clamped * 0.3,
      now,
      0.035,
    );
    drawCreakHandle.gain.gain.setTargetAtTime(
      0.12 + clamped * 0.22,
      now,
      0.035,
    );
    if (pan !== undefined && Number.isFinite(pan) && drawCreakHandle.panner) {
      drawCreakHandle.panner.pan.setTargetAtTime(
        Math.max(-1, Math.min(1, pan)),
        now,
        0.04,
      );
    }
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    stopDrawCreak();
  };

  return {
    preload,
    play,
    startDrawCreak,
    updateDrawCreak,
    stopDrawCreak,
    isDrawCreakActive: () => drawCreakActive,
    dispose,
  };
}
