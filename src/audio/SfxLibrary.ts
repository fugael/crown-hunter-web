import { Howl } from 'howler';
import type { AudioEngine, PolyphonyOptions } from './AudioEngine';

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
  | 'boss_sound_lock';

export interface SfxOverrideManifest {
  readonly overrides: Partial<Record<SfxId, string>>;
}

export const DEFAULT_SFX_OVERRIDE_MANIFEST: SfxOverrideManifest = {
  overrides: {},
};

const SFX_POLYPHONY_LIMITS: Readonly<Record<SfxId, PolyphonyOptions>> = {
  sweet_spot_chime: { maxConcurrent: 1, cooldownMs: 120, autoReleaseMs: 360 },
  overdraw_strain: { maxConcurrent: 1, cooldownMs: 420, autoReleaseMs: 320 },
  bow_release_hunter: { maxConcurrent: 3, cooldownMs: 45, autoReleaseMs: 320 },
  bow_release_willow: { maxConcurrent: 4, cooldownMs: 35, autoReleaseMs: 260 },
  bow_release_bone: { maxConcurrent: 2, cooldownMs: 65, autoReleaseMs: 480 },
  twig_craft: { maxConcurrent: 1, cooldownMs: 180, autoReleaseMs: 280 },
  twig_release: { maxConcurrent: 3, cooldownMs: 45, autoReleaseMs: 300 },
  arrow_hit_body: { maxConcurrent: 5, cooldownMs: 25, autoReleaseMs: 320 },
  arrow_hit_head: { maxConcurrent: 4, cooldownMs: 25, autoReleaseMs: 380 },
  arrow_ricochet: { maxConcurrent: 4, cooldownMs: 30, autoReleaseMs: 360 },
  armor_break: { maxConcurrent: 3, cooldownMs: 45, autoReleaseMs: 460 },
  disruptor_fire: { maxConcurrent: 2, cooldownMs: 80, autoReleaseMs: 360 },
  disruptor_hit: { maxConcurrent: 3, cooldownMs: 30, autoReleaseMs: 340 },
  pin_shatter: { maxConcurrent: 2, cooldownMs: 60, autoReleaseMs: 650 },
  parry_trigger: { maxConcurrent: 1, cooldownMs: 100, autoReleaseMs: 520 },
  hazard_lantern: { maxConcurrent: 2, cooldownMs: 80, autoReleaseMs: 680 },
  hazard_rock: { maxConcurrent: 2, cooldownMs: 80, autoReleaseMs: 700 },
  crow_wing_flap: { maxConcurrent: 4, cooldownMs: 70, autoReleaseMs: 260 },
  crow_dive_telegraph: { maxConcurrent: 2, cooldownMs: 160, autoReleaseMs: 460 },
  hunter_damage: { maxConcurrent: 1, cooldownMs: 120, autoReleaseMs: 480 },
  hunter_death: { maxConcurrent: 1, cooldownMs: 300, autoReleaseMs: 1100 },
  victory_toll: { maxConcurrent: 1, cooldownMs: 300, autoReleaseMs: 1600 },
  boss_bell_toll: { maxConcurrent: 2, cooldownMs: 250, autoReleaseMs: 1800 },
  boss_bell_deafen: { maxConcurrent: 1, cooldownMs: 250, autoReleaseMs: 1400 },
  boss_sound_lock: { maxConcurrent: 2, cooldownMs: 180, autoReleaseMs: 520 },
};

export interface SfxLibrary {
  play(id: SfxId, volumeScale?: number): boolean;
  startDrawCreak(): void;
  updateDrawCreak(drawRatio: number): void;
  stopDrawCreak(): void;
  registerOverride(id: SfxId, url: string): void;
  isDrawCreakActive(): boolean;
  dispose(): void;
}

function createNoiseBuffer(
  ctx: AudioContext,
  durationSec: number,
  color: 'white' | 'pink' | 'brown',
): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);

  // Deterministic Xorshift32 noise generator
  let s = color === 'white' ? 0x12345678 : color === 'pink' ? 0x87654321 : 0x55aa33cc;
  const nextWhite = (): number => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) / 0xffffffff) * 2 - 1;
  };

  if (color === 'white') {
    for (let i = 0; i < length; i++) {
      data[i] = nextWhite();
    }
    return buffer;
  }

  if (color === 'pink') {
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    for (let i = 0; i < length; i++) {
      const w = nextWhite();
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    }
    return buffer;
  }

  // Brown noise
  let last = 0;
  for (let i = 0; i < length; i++) {
    const w = nextWhite();
    last = (last + 0.02 * w) / 1.02;
    data[i] = Math.max(-1, Math.min(1, last * 3.2));
  }
  return buffer;
}

/** Karplus-Strong plucked acoustic string buffer for organic bow twang. */
function createPluckedStringBuffer(
  ctx: AudioContext,
  frequencyHz: number,
  durationSec: number,
  damping = 0.992,
): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const out = buffer.getChannelData(0);

  const delayLen = Math.max(8, Math.round(sampleRate / Math.max(30, frequencyHz)));
  const ring = new Float32Array(delayLen);
  let seed = 0x9e3779b9;
  for (let i = 0; i < delayLen; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    ring[i] = (seed / 0xffffffff) * 2 - 1;
  }

  let idx = 0;
  for (let i = 0; i < length; i++) {
    const nextIdx = (idx + 1) % delayLen;
    const sample = 0.5 * ((ring[idx] ?? 0) + (ring[nextIdx] ?? 0)) * damping;
    ring[idx] = sample;
    out[i] = sample;
    idx = nextIdx;
  }
  return buffer;
}

export function createSfxLibrary(
  engine: AudioEngine,
  manifest: SfxOverrideManifest = DEFAULT_SFX_OVERRIDE_MANIFEST,
): SfxLibrary {
  const howls = new Map<SfxId, Howl>();
  let whiteNoise: AudioBuffer | null = null;
  let pinkNoise: AudioBuffer | null = null;
  let brownNoise: AudioBuffer | null = null;
  let hunterPluck: AudioBuffer | null = null;
  let willowPluck: AudioBuffer | null = null;
  let bonePluck: AudioBuffer | null = null;

  // Continuous bow-draw creak nodes
  let drawCreakActive = false;
  let drawNoiseSource: AudioBufferSourceNode | null = null;
  let drawWoodFilter: BiquadFilterNode | null = null;
  let drawStringFilter: BiquadFilterNode | null = null;
  let drawGain: GainNode | null = null;
  let drawLfo: OscillatorNode | null = null;
  let drawLfoGain: GainNode | null = null;

  let disposed = false;

  const registerOverride = (id: SfxId, url: string): void => {
    if (disposed) return;
    const existing = howls.get(id);
    if (existing) {
      existing.unload();
    }
    try {
      howls.set(
        id,
        new Howl({
          src: [url],
          preload: true,
        }),
      );
    } catch {
      // Headless safe
    }
  };

  for (const [id, url] of Object.entries(manifest.overrides)) {
    if (url) {
      registerOverride(id as SfxId, url);
    }
  }

  const ensureBuffers = (ctx: AudioContext): void => {
    if (!whiteNoise) whiteNoise = createNoiseBuffer(ctx, 1.8, 'white');
    if (!pinkNoise) pinkNoise = createNoiseBuffer(ctx, 2.2, 'pink');
    if (!brownNoise) brownNoise = createNoiseBuffer(ctx, 2.2, 'brown');
    if (!hunterPluck) hunterPluck = createPluckedStringBuffer(ctx, 118, 0.34, 0.988);
    if (!willowPluck) willowPluck = createPluckedStringBuffer(ctx, 165, 0.24, 0.985);
    if (!bonePluck) bonePluck = createPluckedStringBuffer(ctx, 74, 0.52, 0.992);
  };

  const playNoiseBurst = (
    ctx: AudioContext,
    dest: AudioNode,
    buffer: AudioBuffer,
    opts: {
      startOffset?: number;
      duration: number;
      filterType: BiquadFilterType;
      freqStart: number;
      freqEnd?: number;
      q?: number;
      gainPeak: number;
      attack?: number;
      playbackRate?: number;
    },
  ): void => {
    const now = ctx.currentTime + (opts.startOffset ?? 0);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = opts.playbackRate ?? 1.0;

    const filter = ctx.createBiquadFilter();
    filter.type = opts.filterType;
    filter.Q.value = opts.q ?? 1.2;
    filter.frequency.setValueAtTime(opts.freqStart, now);
    if (opts.freqEnd !== undefined) {
      filter.frequency.exponentialRampToValueAtTime(
        Math.max(20, opts.freqEnd),
        now + opts.duration,
      );
    }

    const gain = ctx.createGain();
    const attack = opts.attack ?? 0.006;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(opts.gainPeak, now + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + opts.duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    src.start(now);
    src.stop(now + opts.duration + 0.02);
  };

  const playBodyThump = (
    ctx: AudioContext,
    dest: AudioNode,
    opts: {
      startOffset?: number;
      freqStart: number;
      freqEnd: number;
      duration: number;
      gainPeak: number;
      type?: OscillatorType;
    },
  ): void => {
    const now = ctx.currentTime + (opts.startOffset ?? 0);
    const osc = ctx.createOscillator();
    osc.type = opts.type ?? 'triangle';
    osc.frequency.setValueAtTime(opts.freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(20, opts.freqEnd),
      now + opts.duration,
    );

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = opts.freqStart * 2.4;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(opts.gainPeak, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + opts.duration);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    osc.start(now);
    osc.stop(now + opts.duration + 0.02);
  };

  const playPluckBuffer = (
    ctx: AudioContext,
    dest: AudioNode,
    buffer: AudioBuffer,
    pitch: number,
    gainPeak: number,
    lowpassHz: number,
  ): void => {
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = pitch;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(lowpassHz, now);
    filter.frequency.exponentialRampToValueAtTime(220, now + buffer.duration);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(gainPeak, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + buffer.duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    src.start(now);
    src.stop(now + buffer.duration + 0.02);
  };

  const synthesizeSfx = (id: SfxId, volumeScale: number): void => {
    const ctx = engine.context;
    const dest = engine.sfxBus;
    if (!ctx || !dest) return;

    ensureBuffers(ctx);
    const pitch = engine.nextPitchMultiplier(1.0, 0.08);
    const vol = Math.max(0.05, Math.min(1.5, volumeScale));

    switch (id) {
      case 'bow_release_hunter': {
        if (hunterPluck) playPluckBuffer(ctx, dest, hunterPluck, pitch, 0.42 * vol, 1900);
        if (pinkNoise) {
          playNoiseBurst(ctx, dest, pinkNoise, {
            duration: 0.14,
            filterType: 'bandpass',
            freqStart: 2200 * pitch,
            freqEnd: 650,
            q: 2.0,
            gainPeak: 0.34 * vol,
            attack: 0.003,
          });
        }
        break;
      }
      case 'bow_release_willow': {
        if (willowPluck) playPluckBuffer(ctx, dest, willowPluck, pitch * 1.08, 0.34 * vol, 2600);
        if (whiteNoise) {
          playNoiseBurst(ctx, dest, whiteNoise, {
            duration: 0.095,
            filterType: 'bandpass',
            freqStart: 3200 * pitch,
            freqEnd: 1100,
            q: 2.6,
            gainPeak: 0.26 * vol,
            attack: 0.002,
          });
        }
        break;
      }
      case 'bow_release_bone': {
        if (bonePluck) playPluckBuffer(ctx, dest, bonePluck, pitch * 0.94, 0.56 * vol, 1250);
        playBodyThump(ctx, dest, {
          freqStart: 125 * pitch,
          freqEnd: 38,
          duration: 0.24,
          gainPeak: 0.48 * vol,
        });
        if (brownNoise) {
          playNoiseBurst(ctx, dest, brownNoise, {
            duration: 0.26,
            filterType: 'bandpass',
            freqStart: 950 * pitch,
            freqEnd: 240,
            q: 1.4,
            gainPeak: 0.4 * vol,
            attack: 0.004,
          });
        }
        break;
      }
      case 'twig_craft': {
        if (whiteNoise) {
          playNoiseBurst(ctx, dest, whiteNoise, {
            duration: 0.055,
            filterType: 'bandpass',
            freqStart: 1950 * pitch,
            freqEnd: 780,
            q: 3.2,
            gainPeak: 0.28 * vol,
            attack: 0.001,
          });
          playNoiseBurst(ctx, dest, whiteNoise, {
            startOffset: 0.045,
            duration: 0.07,
            filterType: 'bandpass',
            freqStart: 1450 * pitch,
            freqEnd: 520,
            q: 2.8,
            gainPeak: 0.22 * vol,
            attack: 0.002,
          });
        }
        break;
      }
      case 'twig_release': {
        if (pinkNoise) {
          playNoiseBurst(ctx, dest, pinkNoise, {
            duration: 0.16,
            filterType: 'bandpass',
            freqStart: 1450 * pitch,
            freqEnd: 480,
            q: 2.4,
            gainPeak: 0.28 * vol,
            attack: 0.005,
          });
        }
        break;
      }
      case 'sweet_spot_chime': {
        // Subtle bowed-glass/string overtone (not a harsh beep)
        const now = ctx.currentTime;
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        osc1.type = 'sine';
        osc2.type = 'triangle';
        osc1.frequency.setValueAtTime(1174.66 * pitch, now); // D6
        osc2.frequency.setValueAtTime(1760 * pitch, now); // A6
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = 1480;
        filter.Q.value = 2.2;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(0.14 * vol, now + 0.018);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
        osc1.connect(filter);
        osc2.connect(filter);
        filter.connect(g);
        g.connect(dest);
        osc1.start(now);
        osc2.start(now);
        osc1.stop(now + 0.36);
        osc2.stop(now + 0.36);
        break;
      }
      case 'overdraw_strain': {
        if (brownNoise) {
          playNoiseBurst(ctx, dest, brownNoise, {
            duration: 0.22,
            filterType: 'bandpass',
            freqStart: 420 * pitch,
            freqEnd: 680 * pitch,
            q: 4.5,
            gainPeak: 0.22 * vol,
            attack: 0.03,
          });
        }
        break;
      }
      case 'arrow_hit_body': {
        playBodyThump(ctx, dest, {
          freqStart: 145 * pitch,
          freqEnd: 46,
          duration: 0.11,
          gainPeak: 0.38 * vol,
        });
        if (pinkNoise) {
          playNoiseBurst(ctx, dest, pinkNoise, {
            duration: 0.16,
            filterType: 'bandpass',
            freqStart: 1650 * pitch,
            freqEnd: 620,
            q: 1.6,
            gainPeak: 0.24 * vol,
            attack: 0.004,
          });
        }
        break;
      }
      case 'arrow_hit_head': {
        playBodyThump(ctx, dest, {
          freqStart: 220 * pitch,
          freqEnd: 52,
          duration: 0.14,
          gainPeak: 0.46 * vol,
        });
        if (whiteNoise) {
          playNoiseBurst(ctx, dest, whiteNoise, {
            duration: 0.12,
            filterType: 'bandpass',
            freqStart: 2800 * pitch,
            freqEnd: 920,
            q: 2.2,
            gainPeak: 0.34 * vol,
            attack: 0.002,
          });
        }
        break;
      }
      case 'arrow_ricochet': {
        // Metallic / bone skull deflection ring
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(1680 * pitch, now);
        osc.frequency.exponentialRampToValueAtTime(920 * pitch, now + 0.19);
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = 1550;
        filter.Q.value = 6.0;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(0.32 * vol, now + 0.003);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
        osc.connect(filter);
        filter.connect(g);
        g.connect(dest);
        osc.start(now);
        osc.stop(now + 0.26);
        if (whiteNoise) {
          playNoiseBurst(ctx, dest, whiteNoise, {
            duration: 0.07,
            filterType: 'highpass',
            freqStart: 2600,
            gainPeak: 0.24 * vol,
            attack: 0.001,
          });
        }
        break;
      }
      case 'armor_break': {
        playBodyThump(ctx, dest, {
          freqStart: 190 * pitch,
          freqEnd: 44,
          duration: 0.22,
          gainPeak: 0.45 * vol,
        });
        if (whiteNoise) {
          playNoiseBurst(ctx, dest, whiteNoise, {
            duration: 0.28,
            filterType: 'bandpass',
            freqStart: 2400 * pitch,
            freqEnd: 540,
            q: 1.8,
            gainPeak: 0.38 * vol,
            attack: 0.002,
          });
        }
        break;
      }
      case 'disruptor_fire': {
        if (pinkNoise) {
          playNoiseBurst(ctx, dest, pinkNoise, {
            duration: 0.22,
            filterType: 'bandpass',
            freqStart: 2600 * pitch,
            freqEnd: 780,
            q: 3.4,
            gainPeak: 0.32 * vol,
            attack: 0.004,
          });
        }
        break;
      }
      case 'disruptor_hit': {
        if (whiteNoise) {
          playNoiseBurst(ctx, dest, whiteNoise, {
            duration: 0.18,
            filterType: 'bandpass',
            freqStart: 3100 * pitch,
            freqEnd: 1200,
            q: 4.0,
            gainPeak: 0.3 * vol,
            attack: 0.002,
          });
        }
        break;
      }
      case 'pin_shatter': {
        // Ice-cyan crystal detonation + deep impact sub
        playBodyThump(ctx, dest, {
          freqStart: 165 * pitch,
          freqEnd: 32,
          duration: 0.38,
          gainPeak: 0.56 * vol,
        });
        if (whiteNoise) {
          playNoiseBurst(ctx, dest, whiteNoise, {
            duration: 0.42,
            filterType: 'bandpass',
            freqStart: 3600 * pitch,
            freqEnd: 920,
            q: 2.2,
            gainPeak: 0.42 * vol,
            attack: 0.002,
          });
        }
        if (pinkNoise) {
          playNoiseBurst(ctx, dest, pinkNoise, {
            startOffset: 0.03,
            duration: 0.35,
            filterType: 'highpass',
            freqStart: 2200,
            gainPeak: 0.28 * vol,
            attack: 0.005,
          });
        }
        break;
      }
      case 'parry_trigger': {
        // Sharp steel clash + vacuum breath drop
        playBodyThump(ctx, dest, {
          freqStart: 260 * pitch,
          freqEnd: 42,
          duration: 0.28,
          gainPeak: 0.52 * vol,
        });
        const now = ctx.currentTime;
        const clang = ctx.createOscillator();
        clang.type = 'triangle';
        clang.frequency.setValueAtTime(2150 * pitch, now);
        clang.frequency.exponentialRampToValueAtTime(1420 * pitch, now + 0.32);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1850;
        bp.Q.value = 5.0;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(0.36 * vol, now + 0.003);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
        clang.connect(bp);
        bp.connect(g);
        g.connect(dest);
        clang.start(now);
        clang.stop(now + 0.38);
        break;
      }
      case 'hazard_lantern': {
        if (whiteNoise) {
          playNoiseBurst(ctx, dest, whiteNoise, {
            duration: 0.16,
            filterType: 'highpass',
            freqStart: 2800,
            gainPeak: 0.32 * vol,
            attack: 0.002,
          });
        }
        if (brownNoise) {
          playNoiseBurst(ctx, dest, brownNoise, {
            startOffset: 0.02,
            duration: 0.55,
            filterType: 'bandpass',
            freqStart: 620,
            freqEnd: 180,
            q: 1.1,
            gainPeak: 0.44 * vol,
            attack: 0.025,
          });
        }
        break;
      }
      case 'hazard_rock': {
        playBodyThump(ctx, dest, {
          freqStart: 95 * pitch,
          freqEnd: 28,
          duration: 0.42,
          gainPeak: 0.52 * vol,
        });
        if (brownNoise) {
          playNoiseBurst(ctx, dest, brownNoise, {
            duration: 0.58,
            filterType: 'lowpass',
            freqStart: 850,
            freqEnd: 220,
            gainPeak: 0.46 * vol,
            attack: 0.012,
          });
        }
        break;
      }
      case 'crow_wing_flap': {
        if (brownNoise) {
          playNoiseBurst(ctx, dest, brownNoise, {
            duration: 0.18,
            filterType: 'bandpass',
            freqStart: 320 * pitch,
            freqEnd: 160,
            q: 1.4,
            gainPeak: 0.18 * vol,
            attack: 0.035,
          });
        }
        break;
      }
      case 'crow_dive_telegraph': {
        if (pinkNoise) {
          playNoiseBurst(ctx, dest, pinkNoise, {
            duration: 0.32,
            filterType: 'bandpass',
            freqStart: 1350 * pitch,
            freqEnd: 820 * pitch,
            q: 4.8,
            gainPeak: 0.28 * vol,
            attack: 0.02,
          });
        }
        break;
      }
      case 'hunter_damage': {
        playBodyThump(ctx, dest, {
          freqStart: 135 * pitch,
          freqEnd: 38,
          duration: 0.26,
          gainPeak: 0.52 * vol,
        });
        if (brownNoise) {
          playNoiseBurst(ctx, dest, brownNoise, {
            startOffset: 0.03,
            duration: 0.24,
            filterType: 'bandpass',
            freqStart: 540 * pitch,
            freqEnd: 240,
            q: 2.2,
            gainPeak: 0.34 * vol,
            attack: 0.015,
          });
        }
        break;
      }
      case 'hunter_death': {
        playBodyThump(ctx, dest, {
          freqStart: 110,
          freqEnd: 28,
          duration: 0.9,
          gainPeak: 0.62 * vol,
        });
        if (brownNoise) {
          playNoiseBurst(ctx, dest, brownNoise, {
            duration: 0.85,
            filterType: 'lowpass',
            freqStart: 520,
            freqEnd: 140,
            gainPeak: 0.38 * vol,
            attack: 0.02,
          });
        }
        break;
      }
      case 'victory_toll': {
        // Distant gothic iron bell toll (D3 + minor 3rd overtone)
        const now = ctx.currentTime;
        const partials = [146.83, 293.66, 349.23, 587.33];
        for (let i = 0; i < partials.length; i++) {
          const osc = ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.value = partials[i]!;
          const g = ctx.createGain();
          const peak = (0.16 / (i + 1)) * vol;
          g.gain.setValueAtTime(0.0001, now);
          g.gain.linearRampToValueAtTime(peak, now + 0.015);
          g.gain.exponentialRampToValueAtTime(0.0001, now + 1.45 - i * 0.2);
          osc.connect(g);
          g.connect(dest);
          osc.start(now);
          osc.stop(now + 1.5);
        }
        break;
      }
      case 'boss_bell_toll': {
        // Deep cracked bronze cathedral bell (dissonant inharmonic partials + low thump)
        playBodyThump(ctx, dest, {
          freqStart: 92,
          freqEnd: 34,
          duration: 0.45,
          gainPeak: 0.48 * vol,
        });
        const now = ctx.currentTime;
        const partials = [110, 223.5, 311.2, 486.4, 712];
        for (let i = 0; i < partials.length; i++) {
          const osc = ctx.createOscillator();
          osc.type = i % 2 === 0 ? 'sine' : 'triangle';
          osc.frequency.value = partials[i]! * pitch;
          const g = ctx.createGain();
          const peak = (0.22 / (i + 1)) * vol;
          g.gain.setValueAtTime(0.0001, now);
          g.gain.linearRampToValueAtTime(peak, now + 0.012);
          g.gain.exponentialRampToValueAtTime(0.0001, now + 1.75 - i * 0.22);
          osc.connect(g);
          g.connect(dest);
          osc.start(now);
          osc.stop(now + 1.8);
        }
        break;
      }
      case 'boss_bell_deafen': {
        // Shattering bronze resonance + icy metallic ringing wash
        playBodyThump(ctx, dest, {
          freqStart: 180,
          freqEnd: 30,
          duration: 0.42,
          gainPeak: 0.56 * vol,
        });
        const now = ctx.currentTime;
        const partials = [587.3, 830.6, 1244.5, 1760];
        for (let i = 0; i < partials.length; i++) {
          const osc = ctx.createOscillator();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(partials[i]! * pitch, now);
          osc.frequency.exponentialRampToValueAtTime(
            partials[i]! * pitch * 0.94,
            now + 1.25,
          );
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, now);
          g.gain.linearRampToValueAtTime((0.18 / (i + 1)) * vol, now + 0.006);
          g.gain.exponentialRampToValueAtTime(0.0001, now + 1.3);
          osc.connect(g);
          g.connect(dest);
          osc.start(now);
          osc.stop(now + 1.35);
        }
        if (whiteNoise) {
          playNoiseBurst(ctx, dest, whiteNoise, {
            duration: 0.45,
            filterType: 'bandpass',
            freqStart: 3200,
            freqEnd: 1100,
            q: 2.5,
            gainPeak: 0.36 * vol,
            attack: 0.003,
          });
        }
        break;
      }
      case 'boss_sound_lock': {
        if (pinkNoise) {
          playNoiseBurst(ctx, dest, pinkNoise, {
            duration: 0.36,
            filterType: 'bandpass',
            freqStart: 920 * pitch,
            freqEnd: 2400 * pitch,
            q: 4.6,
            gainPeak: 0.34 * vol,
            attack: 0.015,
          });
        }
        break;
      }
    }
  };

  const play = (id: SfxId, volumeScale = 1.0): boolean => {
    if (disposed) return false;
    const poly = SFX_POLYPHONY_LIMITS[id];
    if (!engine.tryAcquireVoice(id, poly)) {
      return false;
    }

    const overrideHowl = howls.get(id);
    if (overrideHowl && overrideHowl.state() === 'loaded') {
      const pitch = engine.nextPitchMultiplier(1.0, 0.08);
      const soundId = overrideHowl.play();
      overrideHowl.rate(pitch, soundId);
      overrideHowl.volume(
        Math.max(0, Math.min(1, engine.getChannelVolume('sfx') * volumeScale)),
        soundId,
      );
      return true;
    }

    synthesizeSfx(id, volumeScale);
    return true;
  };

  const stopDrawCreak = (): void => {
    drawCreakActive = false;
    if (drawGain && engine.context) {
      const now = engine.context.currentTime;
      try {
        drawGain.gain.cancelScheduledValues(now);
        drawGain.gain.setTargetAtTime(0.0001, now, 0.02);
      } catch {
        // Safe cleanup
      }
    }
    try {
      drawNoiseSource?.stop();
      drawLfo?.stop();
    } catch {
      // Already stopped
    }
    try {
      drawNoiseSource?.disconnect();
      drawWoodFilter?.disconnect();
      drawStringFilter?.disconnect();
      drawGain?.disconnect();
      drawLfo?.disconnect();
      drawLfoGain?.disconnect();
    } catch {
      // Already disconnected
    }
    drawNoiseSource = null;
    drawWoodFilter = null;
    drawStringFilter = null;
    drawGain = null;
    drawLfo = null;
    drawLfoGain = null;
  };

  const startDrawCreak = (): void => {
    if (disposed || drawCreakActive) return;
    drawCreakActive = true;

    const ctx = engine.context;
    const dest = engine.sfxBus;
    if (!ctx || !dest) return;

    ensureBuffers(ctx);
    if (!brownNoise) return;

    const now = ctx.currentTime;
    drawNoiseSource = ctx.createBufferSource();
    drawNoiseSource.buffer = brownNoise;
    drawNoiseSource.loop = true;

    // Resonant wooden limb & taut sinew creak
    drawWoodFilter = ctx.createBiquadFilter();
    drawWoodFilter.type = 'bandpass';
    drawWoodFilter.frequency.setValueAtTime(360, now);
    drawWoodFilter.Q.value = 6.5;

    drawStringFilter = ctx.createBiquadFilter();
    drawStringFilter.type = 'peaking';
    drawStringFilter.frequency.setValueAtTime(840, now);
    drawStringFilter.gain.value = 6;
    drawStringFilter.Q.value = 3.2;

    // Organic friction grain LFO
    drawLfo = ctx.createOscillator();
    drawLfo.type = 'triangle';
    drawLfo.frequency.value = 11;
    drawLfoGain = ctx.createGain();
    drawLfoGain.gain.value = 65;
    drawLfo.connect(drawLfoGain);
    drawLfoGain.connect(drawWoodFilter.frequency);

    drawGain = ctx.createGain();
    drawGain.gain.setValueAtTime(0.0001, now);
    drawGain.gain.linearRampToValueAtTime(0.11, now + 0.08);

    drawNoiseSource.connect(drawWoodFilter);
    drawWoodFilter.connect(drawStringFilter);
    drawStringFilter.connect(drawGain);
    drawGain.connect(dest);

    drawNoiseSource.start(now);
    drawLfo.start(now);
  };

  const updateDrawCreak = (drawRatio: number): void => {
    if (!drawCreakActive || !engine.context || !drawWoodFilter || !drawGain) return;
    const clamped = Math.max(0, Math.min(1, drawRatio));
    const now = engine.context.currentTime;
    // Pitch and tension rise organically as the bow bends toward full draw
    const targetFreq = 340 + clamped * 560;
    const targetGain = 0.06 + clamped * 0.11;
    drawWoodFilter.frequency.setTargetAtTime(targetFreq, now, 0.03);
    drawGain.gain.setTargetAtTime(targetGain, now, 0.03);
    if (drawLfo) {
      drawLfo.frequency.setTargetAtTime(9 + clamped * 12, now, 0.04);
    }
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    stopDrawCreak();
    for (const howl of howls.values()) {
      try {
        howl.unload();
      } catch {
        // Safe cleanup
      }
    }
    howls.clear();
    whiteNoise = null;
    pinkNoise = null;
    brownNoise = null;
    hunterPluck = null;
    willowPluck = null;
    bonePluck = null;
  };

  return {
    play,
    startDrawCreak,
    updateDrawCreak,
    stopDrawCreak,
    registerOverride,
    isDrawCreakActive: () => drawCreakActive,
    dispose,
  };
}
