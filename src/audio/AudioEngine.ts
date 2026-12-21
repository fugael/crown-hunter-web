import { Howler } from 'howler';

export type AudioChannel = 'master' | 'sfx' | 'ambience' | 'voice';

export interface AudioChannelVolumes {
  master: number;
  sfx: number;
  ambience: number;
  voice: number;
}

export interface AudioEngineState {
  readonly unlocked: boolean;
  readonly muted: boolean;
  readonly suspendedByVisibility: boolean;
  readonly volumes: Readonly<AudioChannelVolumes>;
  readonly activeVoiceCount: number;
  readonly hasWebAudio: boolean;
}

export interface PolyphonyOptions {
  /** Max concurrent instances of this specific soundId (default 4). */
  maxConcurrent?: number;
  /** Minimum milliseconds between triggers of this soundId (default 25). */
  cooldownMs?: number;
  /** Estimated auto-release duration in ms if caller does not release manually (default 450). */
  autoReleaseMs?: number;
}

export interface AudioEngineOptions {
  initialVolumes?: Partial<AudioChannelVolumes>;
  initialMuted?: boolean;
  maxGlobalVoices?: number;
  seed?: number;
  /** Optional injection for deterministic tests. */
  nowMs?: () => number;
}

export interface AudioEngine {
  readonly context: AudioContext | null;
  readonly sfxBus: GainNode | null;
  readonly ambienceBus: GainNode | null;
  readonly ambienceDuckGain: GainNode | null;
  readonly ambienceFilter: BiquadFilterNode | null;
  readonly sfxFilter: BiquadFilterNode | null;
  readonly voiceBus: GainNode | null;
  readonly masterBus: GainNode | null;
  readonly masterLimiter: DynamicsCompressorNode | null;
  unlock(): boolean;
  getState(): AudioEngineState;
  getChannelVolume(channel: AudioChannel): number;
  setChannelVolume(channel: AudioChannel, value: number): void;
  isMuted(): boolean;
  setMuted(muted: boolean): void;
  toggleMuted(): boolean;
  subscribe(listener: (state: AudioEngineState) => void): () => void;
  /** Controlled +/-8% pitch jitter to prevent mechanical repetition. */
  nextPitchMultiplier(basePitch?: number, maxJitter?: number): number;
  /** Polyphony + cooldown gate to prevent clipping during dense combat bursts. */
  tryAcquireVoice(soundId: string, options?: PolyphonyOptions): boolean;
  releaseVoice(soundId: string): void;
  getActiveVoices(soundId?: string): number;
  dispose(): void;
}

export const DEFAULT_CHANNEL_VOLUMES: Readonly<AudioChannelVolumes> = Object.freeze({
  master: 0.85,
  sfx: 0.9,
  ambience: 0.72,
  voice: 0.92,
});

export const DEFAULT_MAX_GLOBAL_VOICES = 24;
export const DEFAULT_PITCH_JITTER = 0.08;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function getAudioContextCtor(): (new () => AudioContext) | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: new () => AudioContext;
    webkitAudioContext?: new () => AudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

export function createAudioEngine(options: AudioEngineOptions = {}): AudioEngine {
  const maxGlobalVoices = Math.max(
    1,
    Math.floor(options.maxGlobalVoices ?? DEFAULT_MAX_GLOBAL_VOICES),
  );
  const nowMs = options.nowMs ?? (() => Date.now());

  const volumes: AudioChannelVolumes = {
    master: clamp01(options.initialVolumes?.master ?? DEFAULT_CHANNEL_VOLUMES.master),
    sfx: clamp01(options.initialVolumes?.sfx ?? DEFAULT_CHANNEL_VOLUMES.sfx),
    ambience: clamp01(
      options.initialVolumes?.ambience ?? DEFAULT_CHANNEL_VOLUMES.ambience,
    ),
    voice: clamp01(options.initialVolumes?.voice ?? DEFAULT_CHANNEL_VOLUMES.voice),
  };

  let muted = options.initialMuted ?? false;
  let unlocked = false;
  let suspendedByVisibility = false;
  let disposed = false;

  // Deterministic LCG for +/-8% pitch variation (no Math.random dependency needed)
  let rngState = ((options.seed ?? 0x4c524e48) >>> 0) || 1;
  const nextUnitRandom = (): number => {
    rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0;
    return rngState / 0x100000000;
  };

  // Web Audio graph nodes (lazily created on first unlock in browser; null in headless)
  let ctx: AudioContext | null = null;
  let masterBus: GainNode | null = null;
  let masterLimiter: DynamicsCompressorNode | null = null;
  let sfxBus: GainNode | null = null;
  let sfxFilter: BiquadFilterNode | null = null;
  let ambienceBus: GainNode | null = null;
  let ambienceDuckGain: GainNode | null = null;
  let ambienceFilter: BiquadFilterNode | null = null;
  let voiceBus: GainNode | null = null;

  // Polyphony & cooldown tracking
  const activeBySound = new Map<string, number>();
  const lastTriggerBySound = new Map<string, number>();
  const releaseTimers = new Set<ReturnType<typeof setTimeout>>();
  let totalActiveVoices = 0;

  const listeners = new Set<(state: AudioEngineState) => void>();

  const getState = (): AudioEngineState => ({
    unlocked,
    muted,
    suspendedByVisibility,
    volumes: { ...volumes },
    activeVoiceCount: totalActiveVoices,
    hasWebAudio: ctx !== null,
  });

  const notifyListeners = (): void => {
    const snapshot = getState();
    for (const listener of listeners) {
      listener(snapshot);
    }
  };

  const applyGainGraph = (): void => {
    const effectiveMaster = muted ? 0 : volumes.master;
    try {
      Howler.volume(effectiveMaster);
      Howler.mute(muted);
    } catch {
      // Headless / jsdom environments may not support full Howler audio output.
    }

    if (!ctx) return;
    const now = ctx.currentTime;
    if (masterBus) {
      masterBus.gain.setTargetAtTime(effectiveMaster, now, 0.015);
    }
    if (sfxBus) {
      sfxBus.gain.setTargetAtTime(volumes.sfx, now, 0.015);
    }
    if (ambienceBus) {
      ambienceBus.gain.setTargetAtTime(volumes.ambience, now, 0.025);
    }
    if (voiceBus) {
      voiceBus.gain.setTargetAtTime(volumes.voice, now, 0.015);
    }
  };

  const ensureWebAudioGraph = (): boolean => {
    if (disposed) return false;
    if (ctx) return true;

    const Ctor = getAudioContextCtor();
    if (!Ctor) return false;

    try {
      // Reuse Howler's AudioContext when available so Howl overrides & DSP share one clock
      const howlerCtx = (Howler as unknown as { ctx?: AudioContext | null }).ctx;
      ctx = howlerCtx ?? new Ctor();

      masterBus = ctx.createGain();
      masterLimiter = ctx.createDynamicsCompressor();
      // Brickwall-style soft limiter preventing clipping on 20-crow Pin & Shatter bursts
      masterLimiter.threshold.value = -6;
      masterLimiter.knee.value = 6;
      masterLimiter.ratio.value = 12;
      masterLimiter.attack.value = 0.002;
      masterLimiter.release.value = 0.085;

      sfxBus = ctx.createGain();
      sfxFilter = ctx.createBiquadFilter();
      sfxFilter.type = 'lowpass';
      sfxFilter.frequency.value = 20000;
      sfxFilter.Q.value = 0.7;

      ambienceBus = ctx.createGain();
      ambienceDuckGain = ctx.createGain();
      ambienceDuckGain.gain.value = 1.0;
      ambienceFilter = ctx.createBiquadFilter();
      ambienceFilter.type = 'lowpass';
      ambienceFilter.frequency.value = 20000;
      ambienceFilter.Q.value = 0.7;

      voiceBus = ctx.createGain();

      sfxBus.connect(sfxFilter);
      sfxFilter.connect(masterBus);

      ambienceBus.connect(ambienceDuckGain);
      ambienceDuckGain.connect(ambienceFilter);
      ambienceFilter.connect(masterBus);

      voiceBus.connect(masterBus);

      masterBus.connect(masterLimiter);
      masterLimiter.connect(ctx.destination);

      applyGainGraph();
      return true;
    } catch {
      ctx = null;
      return false;
    }
  };

  const unlock = (): boolean => {
    if (disposed) return false;
    const ready = ensureWebAudioGraph();
    if (ctx && ctx.state === 'suspended' && !suspendedByVisibility) {
      void ctx.resume().catch(() => {
        // Browser may still require a direct user gesture; safe no-op.
      });
    }
    if (!unlocked) {
      unlocked = true;
      notifyListeners();
    }
    return ready;
  };

  const onUserGesture = (): void => {
    unlock();
    if (typeof window !== 'undefined' && unlocked) {
      window.removeEventListener('pointerdown', onUserGesture, true);
      window.removeEventListener('keydown', onUserGesture, true);
    }
  };

  const onVisibilityChange = (): void => {
    if (disposed || typeof document === 'undefined') return;
    if (document.hidden) {
      suspendedByVisibility = true;
      if (ctx && ctx.state === 'running') {
        void ctx.suspend().catch(() => {
          // Safe no-op
        });
      }
      try {
        Howler.mute(true);
      } catch {
        // Safe no-op
      }
    } else {
      suspendedByVisibility = false;
      if (ctx && ctx.state === 'suspended' && unlocked) {
        void ctx.resume().catch(() => {
          // Safe no-op
        });
      }
      applyGainGraph();
    }
    notifyListeners();
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('pointerdown', onUserGesture, { capture: true, passive: true });
    window.addEventListener('keydown', onUserGesture, { capture: true, passive: true });
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  const setChannelVolume = (channel: AudioChannel, value: number): void => {
    const next = clamp01(value);
    if (Math.abs(volumes[channel] - next) < 1e-6) return;
    volumes[channel] = next;
    applyGainGraph();
    notifyListeners();
  };

  const setMuted = (nextMuted: boolean): void => {
    if (muted === nextMuted) return;
    muted = nextMuted;
    applyGainGraph();
    notifyListeners();
  };

  const toggleMuted = (): boolean => {
    setMuted(!muted);
    return muted;
  };

  const nextPitchMultiplier = (
    basePitch = 1.0,
    maxJitter = DEFAULT_PITCH_JITTER,
  ): number => {
    const safeBase = Number.isFinite(basePitch) && basePitch > 0 ? basePitch : 1.0;
    const safeJitter = Number.isFinite(maxJitter) ? Math.max(0, Math.min(0.5, maxJitter)) : 0;
    const offset = (nextUnitRandom() * 2 - 1) * safeJitter;
    return safeBase * (1 + offset);
  };

  const releaseVoice = (soundId: string): void => {
    const current = activeBySound.get(soundId) ?? 0;
    if (current <= 0) return;
    if (current === 1) {
      activeBySound.delete(soundId);
    } else {
      activeBySound.set(soundId, current - 1);
    }
    totalActiveVoices = Math.max(0, totalActiveVoices - 1);
  };

  const tryAcquireVoice = (
    soundId: string,
    polyOptions: PolyphonyOptions = {},
  ): boolean => {
    if (disposed) return false;
    const maxConcurrent = Math.max(1, Math.floor(polyOptions.maxConcurrent ?? 4));
    const cooldownMs = Math.max(0, polyOptions.cooldownMs ?? 25);
    const autoReleaseMs = Math.max(20, polyOptions.autoReleaseMs ?? 450);

    const now = nowMs();
    const lastTime = lastTriggerBySound.get(soundId);
    if (lastTime !== undefined && now - lastTime < cooldownMs) {
      return false;
    }

    const currentForSound = activeBySound.get(soundId) ?? 0;
    if (currentForSound >= maxConcurrent || totalActiveVoices >= maxGlobalVoices) {
      return false;
    }

    lastTriggerBySound.set(soundId, now);
    activeBySound.set(soundId, currentForSound + 1);
    totalActiveVoices += 1;

    const timer = setTimeout(() => {
      releaseTimers.delete(timer);
      releaseVoice(soundId);
    }, autoReleaseMs);
    releaseTimers.add(timer);

    return true;
  };

  const getActiveVoices = (soundId?: string): number => {
    if (soundId === undefined) return totalActiveVoices;
    return activeBySound.get(soundId) ?? 0;
  };

  const subscribe = (listener: (state: AudioEngineState) => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;

    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', onUserGesture, true);
      window.removeEventListener('keydown', onUserGesture, true);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }

    for (const timer of releaseTimers) {
      clearTimeout(timer);
    }
    releaseTimers.clear();
    activeBySound.clear();
    lastTriggerBySound.clear();
    totalActiveVoices = 0;
    listeners.clear();

    try {
      sfxBus?.disconnect();
      sfxFilter?.disconnect();
      ambienceBus?.disconnect();
      ambienceDuckGain?.disconnect();
      ambienceFilter?.disconnect();
      voiceBus?.disconnect();
      masterBus?.disconnect();
      masterLimiter?.disconnect();
    } catch {
      // Safe cleanup even if nodes were already detached.
    }

    sfxBus = null;
    sfxFilter = null;
    ambienceBus = null;
    ambienceDuckGain = null;
    ambienceFilter = null;
    voiceBus = null;
    masterBus = null;
    masterLimiter = null;

    const howlerCtx = (Howler as unknown as { ctx?: AudioContext | null }).ctx;
    if (ctx && ctx !== howlerCtx && ctx.state !== 'closed') {
      void ctx.close().catch(() => {
        // Safe no-op
      });
    }
    ctx = null;
  };

  return {
    get context() {
      return ctx;
    },
    get sfxBus() {
      return sfxBus;
    },
    get ambienceBus() {
      return ambienceBus;
    },
    get ambienceDuckGain() {
      return ambienceDuckGain;
    },
    get ambienceFilter() {
      return ambienceFilter;
    },
    get sfxFilter() {
      return sfxFilter;
    },
    get voiceBus() {
      return voiceBus;
    },
    get masterBus() {
      return masterBus;
    },
    get masterLimiter() {
      return masterLimiter;
    },
    unlock,
    getState,
    getChannelVolume: (channel) => volumes[channel],
    setChannelVolume,
    isMuted: () => muted,
    setMuted,
    toggleMuted,
    subscribe,
    nextPitchMultiplier,
    tryAcquireVoice,
    releaseVoice,
    getActiveVoices,
    dispose,
  };
}
