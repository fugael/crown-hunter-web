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
  readonly hasValleyReverb: boolean;
  readonly cachedBufferCount: number;
}

export interface PolyphonyOptions {
  /** Max concurrent instances of this specific soundId (default 4). */
  maxConcurrent?: number;
  /** Minimum milliseconds between triggers of this soundId (default 25). */
  cooldownMs?: number;
  /** Estimated auto-release duration in ms if caller does not release manually (default 450). */
  autoReleaseMs?: number;
}

export interface PlayBufferOptions {
  bus?: 'sfx' | 'ambience' | 'voice';
  volume?: number;
  playbackRate?: number;
  /** Stereo pan: -1 (far left) .. 0 (center) .. +1 (far right). */
  pan?: number;
  /** Shared valley reverb send ratio (0..1; arena SFX defaults to 0.18). */
  reverbSend?: number;
  loop?: boolean;
  /** Optional start offset in seconds for randomized loop/texture entry. */
  startOffsetSec?: number;
}

export interface PlayingBufferHandle {
  readonly source: AudioBufferSourceNode;
  readonly gain: GainNode;
  readonly panner: StereoPannerNode | null;
  stop(fadeOutSec?: number): void;
}

export interface AudioEngineOptions {
  initialVolumes?: Partial<AudioChannelVolumes>;
  initialMuted?: boolean;
  maxGlobalVoices?: number;
  seed?: number;
  nowMs?: () => number;
}

export interface AudioEngine {
  readonly context: AudioContext | null;
  readonly sfxBus: GainNode | null;
  readonly ambienceBus: GainNode | null;
  readonly ambienceDuckGain: GainNode | null;
  readonly ambienceOverlayDuckGain: GainNode | null;
  readonly ambienceFilter: BiquadFilterNode | null;
  readonly sfxFilter: BiquadFilterNode | null;
  readonly voiceBus: GainNode | null;
  readonly reverbSendBus: GainNode | null;
  readonly sfxReverbSendBus: GainNode | null;
  readonly ambienceReverbSendBus: GainNode | null;
  readonly voiceReverbSendBus: GainNode | null;
  readonly masterBus: GainNode | null;
  readonly masterLimiter: DynamicsCompressorNode | null;
  unlock(): boolean;
  resolveAudioUrl(relativePath: string): string;
  isLoadBlocked(relativePath: string): boolean;
  loadBuffer(relativePath: string): Promise<AudioBuffer | null>;
  getCachedBuffer(relativePath: string): AudioBuffer | null;
  preloadBuffers(relativePaths: readonly string[]): Promise<void>;
  syncWetMix(params: {
    ambienceDuck: number;
    ambienceOverlayDuck: number;
    ambienceLowpassHz: number;
    sfxLowpassHz: number;
  }): void;
  playBuffer(
    buffer: AudioBuffer,
    options?: PlayBufferOptions,
  ): PlayingBufferHandle | null;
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

export const DEFAULT_CHANNEL_VOLUMES: Readonly<AudioChannelVolumes> =
  Object.freeze({
    master: 0.85,
    sfx: 0.84,
    ambience: 0.58,
    voice: 0.86,
  });

export const DEFAULT_MAX_GLOBAL_VOICES = 24;
export const DEFAULT_PITCH_JITTER = 0.08;
export const DEFAULT_VALLEY_REVERB_SEND = 0.18;

function clamp(
  value: number,
  min: number,
  max: number,
  fallback = min,
): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function getAudioContextCtor(): (new () => AudioContext) | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: new () => AudioContext;
    webkitAudioContext?: new () => AudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

/**
 * Generates a natural cold stone-valley acoustic impulse response (1.65s stereo)
 * for the shared ConvolverNode reverb bus. (Not a sound effect; pure room acoustics.)
 */
function createValleyImpulseResponse(
  ctx: AudioContext,
  durationSec = 1.65,
): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const impulse = ctx.createBuffer(2, length, sampleRate);

  let seed = 0x51a7f329;
  const nextRand = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    let lpState = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      // Early pre-delay (18ms) then smooth cold canyon decay with progressive HF absorption
      if (i < sampleRate * 0.018) {
        data[i] = 0;
        continue;
      }
      const decay = Math.pow(1 - t, 2.75);
      const raw = nextRand() * decay;
      // Low-pass air absorption so valley tail feels cavernous and cold, never metallic
      const alpha = 0.18 + 0.12 * (1 - t);
      lpState += (raw - lpState) * alpha;
      data[i] = lpState * 0.62;
    }
  }
  return impulse;
}

export function createAudioEngine(options: AudioEngineOptions = {}): AudioEngine {
  const maxGlobalVoices = Math.max(
    1,
    Math.floor(options.maxGlobalVoices ?? DEFAULT_MAX_GLOBAL_VOICES),
  );
  const nowMs = options.nowMs ?? (() => Date.now());

  const volumes: AudioChannelVolumes = {
    master: clamp(options.initialVolumes?.master ?? DEFAULT_CHANNEL_VOLUMES.master, 0, 1),
    sfx: clamp(options.initialVolumes?.sfx ?? DEFAULT_CHANNEL_VOLUMES.sfx, 0, 1),
    ambience: clamp(
      options.initialVolumes?.ambience ?? DEFAULT_CHANNEL_VOLUMES.ambience,
      0,
      1,
    ),
    voice: clamp(options.initialVolumes?.voice ?? DEFAULT_CHANNEL_VOLUMES.voice, 0, 1),
  };

  let muted = options.initialMuted ?? false;
  let unlocked = false;
  let suspendedByVisibility = false;
  let disposed = false;

  // Deterministic LCG for +/-8% pitch variation
  let rngState = ((options.seed ?? 0x4c524e48) >>> 0) || 1;
  const nextUnitRandom = (): number => {
    rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0;
    return rngState / 0x100000000;
  };

  // Web Audio bus graph
  let ctx: AudioContext | null = null;
  let masterBus: GainNode | null = null;
  let masterLimiter: DynamicsCompressorNode | null = null;
  let sfxBus: GainNode | null = null;
  let sfxFilter: BiquadFilterNode | null = null;
  let ambienceBus: GainNode | null = null;
  let ambienceDuckGain: GainNode | null = null;
  let ambienceOverlayDuckGain: GainNode | null = null;
  let ambienceFilter: BiquadFilterNode | null = null;
  let voiceBus: GainNode | null = null;
  let reverbSendBus: GainNode | null = null;
  let sfxReverbSendBus: GainNode | null = null;
  let sfxWetFilter: BiquadFilterNode | null = null;
  let sfxWetGain: GainNode | null = null;
  let ambienceReverbSendBus: GainNode | null = null;
  let ambienceWetDuckGain: GainNode | null = null;
  let ambienceWetOverlayDuckGain: GainNode | null = null;
  let ambienceWetFilter: BiquadFilterNode | null = null;
  let ambienceWetGain: GainNode | null = null;
  let voiceReverbSendBus: GainNode | null = null;
  let voiceWetGain: GainNode | null = null;
  let valleyConvolver: ConvolverNode | null = null;
  let reverbLowpass: BiquadFilterNode | null = null;
  let reverbReturnGain: GainNode | null = null;

  // Decoded AudioBuffer cache + deduplicated fetch map + failure circuit-breaker
  const bufferCache = new Map<string, AudioBuffer>();
  const inflightLoads = new Map<string, Promise<AudioBuffer | null>>();
  const failedLoads = new Map<
    string,
    { attempts: number; retryAfterMs: number; permanent: boolean }
  >();
  let gestureListenersAttached = false;

  // Polyphony & cooldown tracking
  const activeBySound = new Map<string, number>();
  const lastTriggerBySound = new Map<string, number>();
  const releaseTimers = new Set<ReturnType<typeof setTimeout>>();
  let totalActiveVoices = 0;

  const listeners = new Set<(state: AudioEngineState) => void>();

  const resolveAudioUrl = (relativePath: string): string => {
    const base =
      (typeof import.meta !== 'undefined' &&
        (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL) ||
      '/';
    const clean = relativePath.startsWith('/') ? relativePath.slice(1) : relativePath;
    return `${base}assets/audio/${clean}`;
  };

  const getState = (): AudioEngineState => ({
    unlocked,
    muted,
    suspendedByVisibility,
    volumes: { ...volumes },
    activeVoiceCount: totalActiveVoices,
    hasWebAudio: ctx !== null,
    hasValleyReverb: valleyConvolver !== null,
    cachedBufferCount: bufferCache.size,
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
      // Headless safe
    }

    if (!ctx) return;
    const now = ctx.currentTime;
    masterBus?.gain.setTargetAtTime(effectiveMaster, now, 0.02);
    sfxBus?.gain.setTargetAtTime(volumes.sfx, now, 0.02);
    ambienceBus?.gain.setTargetAtTime(volumes.ambience, now, 0.03);
    voiceBus?.gain.setTargetAtTime(volumes.voice, now, 0.02);
    // Post-fader wet channel gains mirror channel sliders so volume=0 silences wet tails 100%
    sfxWetGain?.gain.setTargetAtTime(volumes.sfx, now, 0.02);
    ambienceWetGain?.gain.setTargetAtTime(volumes.ambience, now, 0.03);
    voiceWetGain?.gain.setTargetAtTime(volumes.voice, now, 0.02);
  };

  const syncWetMix = (params: {
    ambienceDuck: number;
    ambienceOverlayDuck: number;
    ambienceLowpassHz: number;
    sfxLowpassHz: number;
  }): void => {
    if (!ctx || disposed) return;
    const now = ctx.currentTime;
    ambienceWetDuckGain?.gain.setTargetAtTime(
      clamp(params.ambienceDuck, 0, 1, 1),
      now,
      0.06,
    );
    ambienceWetOverlayDuckGain?.gain.setTargetAtTime(
      clamp(params.ambienceOverlayDuck, 0, 1, 1),
      now,
      0.16,
    );
    ambienceWetFilter?.frequency.setTargetAtTime(
      clamp(params.ambienceLowpassHz, 180, 22000, 20000),
      now,
      0.18,
    );
    sfxWetFilter?.frequency.setTargetAtTime(
      clamp(params.sfxLowpassHz, 280, 22000, 20000),
      now,
      0.14,
    );
  };

  const detachGestureListeners = (): void => {
    if (typeof window === 'undefined' || !gestureListenersAttached) return;
    gestureListenersAttached = false;
    window.removeEventListener('pointerdown', onUserGesture, true);
    window.removeEventListener('keydown', onUserGesture, true);
    window.removeEventListener('touchend', onUserGesture, true);
  };

  const attachGestureListeners = (): void => {
    if (typeof window === 'undefined' || gestureListenersAttached || disposed) {
      return;
    }
    gestureListenersAttached = true;
    window.addEventListener('pointerdown', onUserGesture, {
      capture: true,
      passive: true,
    });
    window.addEventListener('keydown', onUserGesture, {
      capture: true,
      passive: true,
    });
    window.addEventListener('touchend', onUserGesture, {
      capture: true,
      passive: true,
    });
  };

  const ensureWebAudioGraph = (): boolean => {
    if (disposed) return false;
    if (ctx) return true;

    const Ctor = getAudioContextCtor();
    if (!Ctor) return false;

    try {
      const howlerCtx = (Howler as unknown as { ctx?: AudioContext | null }).ctx;
      ctx = howlerCtx ?? new Ctor();

      masterBus = ctx.createGain();
      masterLimiter = ctx.createDynamicsCompressor();
      masterLimiter.threshold.value = -3;
      masterLimiter.knee.value = 10;
      masterLimiter.ratio.value = 6;
      masterLimiter.attack.value = 0.002;
      masterLimiter.release.value = 0.09;

      sfxBus = ctx.createGain();
      sfxFilter = ctx.createBiquadFilter();
      sfxFilter.type = 'lowpass';
      sfxFilter.frequency.value = 20000;
      sfxFilter.Q.value = 0.7;

      ambienceBus = ctx.createGain();
      ambienceDuckGain = ctx.createGain();
      ambienceDuckGain.gain.value = 1.0;
      ambienceOverlayDuckGain = ctx.createGain();
      ambienceOverlayDuckGain.gain.value = 1.0;
      ambienceFilter = ctx.createBiquadFilter();
      ambienceFilter.type = 'lowpass';
      ambienceFilter.frequency.value = 20000;
      ambienceFilter.Q.value = 0.7;

      voiceBus = ctx.createGain();

      // Shared Cold Ashvalley Convolver Reverb with post-fader per-channel sends
      reverbSendBus = ctx.createGain();
      sfxReverbSendBus = ctx.createGain();
      sfxWetFilter = ctx.createBiquadFilter();
      sfxWetFilter.type = 'lowpass';
      sfxWetFilter.frequency.value = 20000;
      sfxWetFilter.Q.value = 0.7;
      sfxWetGain = ctx.createGain();

      ambienceReverbSendBus = ctx.createGain();
      ambienceWetDuckGain = ctx.createGain();
      ambienceWetDuckGain.gain.value = 1.0;
      ambienceWetOverlayDuckGain = ctx.createGain();
      ambienceWetOverlayDuckGain.gain.value = 1.0;
      ambienceWetFilter = ctx.createBiquadFilter();
      ambienceWetFilter.type = 'lowpass';
      ambienceWetFilter.frequency.value = 20000;
      ambienceWetFilter.Q.value = 0.7;
      ambienceWetGain = ctx.createGain();

      voiceReverbSendBus = ctx.createGain();
      voiceWetGain = ctx.createGain();

      valleyConvolver = ctx.createConvolver();
      valleyConvolver.buffer = createValleyImpulseResponse(ctx, 1.65);
      reverbLowpass = ctx.createBiquadFilter();
      reverbLowpass.type = 'lowpass';
      reverbLowpass.frequency.value = 2400;
      reverbReturnGain = ctx.createGain();
      reverbReturnGain.gain.value = 0.85;

      sfxBus.connect(sfxFilter);
      sfxFilter.connect(masterBus);

      ambienceBus.connect(ambienceDuckGain);
      ambienceDuckGain.connect(ambienceOverlayDuckGain);
      ambienceOverlayDuckGain.connect(ambienceFilter);
      ambienceFilter.connect(masterBus);

      voiceBus.connect(masterBus);

      sfxReverbSendBus.connect(sfxWetFilter);
      sfxWetFilter.connect(sfxWetGain);
      sfxWetGain.connect(reverbSendBus);

      ambienceReverbSendBus.connect(ambienceWetDuckGain);
      ambienceWetDuckGain.connect(ambienceWetOverlayDuckGain);
      ambienceWetOverlayDuckGain.connect(ambienceWetFilter);
      ambienceWetFilter.connect(ambienceWetGain);
      ambienceWetGain.connect(reverbSendBus);

      voiceReverbSendBus.connect(voiceWetGain);
      voiceWetGain.connect(reverbSendBus);

      reverbSendBus.connect(valleyConvolver);
      valleyConvolver.connect(reverbLowpass);
      reverbLowpass.connect(reverbReturnGain);
      reverbReturnGain.connect(masterBus);

      masterBus.connect(masterLimiter);
      masterLimiter.connect(ctx.destination);

      if (typeof ctx.addEventListener === 'function') {
        ctx.addEventListener('statechange', () => {
          if (disposed || !ctx) return;
          if (ctx.state === 'running') {
            detachGestureListeners();
            if (!unlocked) {
              unlocked = true;
              notifyListeners();
            }
          } else if (!suspendedByVisibility) {
            attachGestureListeners();
          }
        });
      }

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
    if (!ctx) {
      // Headless Node/test fallback: flip unlocked so deterministic unit state matches
      if (!unlocked) {
        unlocked = true;
        notifyListeners();
      }
      return ready;
    }

    if (ctx.state === 'running') {
      detachGestureListeners();
      if (!unlocked) {
        unlocked = true;
        notifyListeners();
      }
      return ready;
    }

    if (ctx.state === 'suspended' && !suspendedByVisibility) {
      const activeCtx = ctx;
      void activeCtx
        .resume()
        .then(() => {
          if (disposed || activeCtx.state !== 'running') return;
          detachGestureListeners();
          if (!unlocked) {
            unlocked = true;
            notifyListeners();
          }
        })
        .catch(() => {
          // Keep gesture listeners attached so next user tap retries cleanly
        });
    }
    return ready;
  };

  const isLoadBlocked = (relativePath: string): boolean => {
    const failed = failedLoads.get(relativePath);
    if (!failed) return false;
    return failed.permanent || nowMs() < failed.retryAfterMs;
  };

  const recordLoadFailure = (relativePath: string, permanent: boolean): void => {
    const prev = failedLoads.get(relativePath);
    const attempts = (prev?.attempts ?? 0) + 1;
    const isPermanent = permanent || attempts >= 3;
    failedLoads.set(relativePath, {
      attempts,
      permanent: isPermanent,
      retryAfterMs: nowMs() + attempts * 15000,
    });
  };

  const loadBuffer = async (relativePath: string): Promise<AudioBuffer | null> => {
    if (disposed) return null;
    const cached = bufferCache.get(relativePath);
    if (cached) return cached;
    if (isLoadBlocked(relativePath)) return null;

    if (!ensureWebAudioGraph() || !ctx || typeof fetch !== 'function') {
      return null;
    }

    const existing = inflightLoads.get(relativePath);
    if (existing) return existing;

    const activeCtx = ctx;
    const promise = (async (): Promise<AudioBuffer | null> => {
      try {
        const res = await fetch(resolveAudioUrl(relativePath));
        if (!res.ok) {
          recordLoadFailure(relativePath, res.status === 404 || res.status === 410);
          return null;
        }
        const contentType = res.headers?.get?.('content-type') ?? '';
        if (contentType.toLowerCase().includes('text/html')) {
          recordLoadFailure(relativePath, true);
          return null;
        }
        const arr = await res.arrayBuffer();
        if (disposed) return null;
        const decoded = await activeCtx.decodeAudioData(arr);
        if (disposed) return null;
        failedLoads.delete(relativePath);
        bufferCache.set(relativePath, decoded);
        return decoded;
      } catch (err) {
        const errName =
          err && typeof err === 'object' && 'name' in err
            ? String((err as { name: unknown }).name)
            : '';
        recordLoadFailure(relativePath, errName === 'EncodingError');
        return null;
      } finally {
        inflightLoads.delete(relativePath);
      }
    })();

    inflightLoads.set(relativePath, promise);
    return promise;
  };

  const preloadBuffers = async (relativePaths: readonly string[]): Promise<void> => {
    if (disposed || !ensureWebAudioGraph()) return;
    await Promise.all(relativePaths.map((p) => loadBuffer(p)));
  };

  const playBuffer = (
    buffer: AudioBuffer,
    playOpts: PlayBufferOptions = {},
  ): PlayingBufferHandle | null => {
    if (disposed || !ctx) return null;
    const bus = playOpts.bus ?? 'sfx';
    const dest =
      bus === 'ambience' ? ambienceBus : bus === 'voice' ? voiceBus : sfxBus;
    if (!dest) return null;

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = Boolean(playOpts.loop);
    source.playbackRate.value = clamp(
      playOpts.playbackRate ?? 1.0,
      0.25,
      3.0,
      1.0,
    );

    const gain = ctx.createGain();
    const vol = clamp(playOpts.volume ?? 1.0, 0, 2.0, 0);
    gain.gain.setValueAtTime(vol, ctx.currentTime);

    let panner: StereoPannerNode | null = null;
    const pan = clamp(playOpts.pan ?? 0, -1, 1, 0);
    if (typeof ctx.createStereoPanner === 'function') {
      panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(pan, ctx.currentTime);
      source.connect(gain);
      gain.connect(panner);
      panner.connect(dest);
    } else {
      source.connect(gain);
      gain.connect(dest);
    }

    // Post-fader per-channel Valley Reverb Send (respects channel sliders, ducking, and lowpass)
    const reverbAmount = clamp(
      playOpts.reverbSend ?? (bus === 'sfx' ? DEFAULT_VALLEY_REVERB_SEND : 0),
      0,
      1,
      0,
    );
    const channelReverbDest =
      bus === 'ambience'
        ? ambienceReverbSendBus
        : bus === 'voice'
          ? voiceReverbSendBus
          : sfxReverbSendBus;
    let sendGain: GainNode | null = null;
    if (reverbAmount > 0.005 && (channelReverbDest ?? reverbSendBus)) {
      sendGain = ctx.createGain();
      sendGain.gain.setValueAtTime(reverbAmount, ctx.currentTime);
      (panner ?? gain).connect(sendGain);
      sendGain.connect((channelReverbDest ?? reverbSendBus)!);
    }

    const disconnectNodes = (): void => {
      try {
        source.disconnect();
        gain.disconnect();
        panner?.disconnect();
        sendGain?.disconnect();
      } catch {
        // Already detached
      }
    };

    source.onended = disconnectNodes;

    const offsetSec =
      playOpts.startOffsetSec !== undefined &&
      Number.isFinite(playOpts.startOffsetSec)
        ? clamp(
            playOpts.startOffsetSec,
            0,
            Math.max(0, (buffer.duration || 0) - 0.05),
            0,
          )
        : 0;
    source.start(ctx.currentTime, offsetSec);

    const activeCtx = ctx;
    return {
      source,
      gain,
      panner,
      stop: (fadeOutSec = 0.04) => {
        try {
          if (activeCtx.state !== 'running') {
            source.stop();
            disconnectNodes();
            return;
          }
          const now = activeCtx.currentTime;
          const safeFade = clamp(fadeOutSec, 0, 2, 0.04);
          if (safeFade > 0.005) {
            gain.gain.cancelScheduledValues(now);
            gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + safeFade);
            source.stop(now + safeFade + 0.02);
          } else {
            source.stop(now);
          }
        } catch {
          disconnectNodes();
        }
      },
    };
  };

  function onUserGesture(): void {
    unlock();
    if (ctx && ctx.state === 'running') {
      detachGestureListeners();
    }
  }

  const onVisibilityChange = (): void => {
    if (disposed || typeof document === 'undefined') return;
    if (document.hidden) {
      suspendedByVisibility = true;
      if (ctx && ctx.state === 'running') {
        void ctx.suspend().catch(() => {});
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
          attachGestureListeners();
        });
      }
      applyGainGraph();
    }
    notifyListeners();
  };

  attachGestureListeners();
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  const setChannelVolume = (channel: AudioChannel, value: number): void => {
    const next = clamp(value, 0, 1);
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
    const safeJitter = clamp(maxJitter, 0, 0.5);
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

    detachGestureListeners();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }

    for (const timer of releaseTimers) {
      clearTimeout(timer);
    }
    releaseTimers.clear();
    activeBySound.clear();
    lastTriggerBySound.clear();
    bufferCache.clear();
    inflightLoads.clear();
    failedLoads.clear();
    totalActiveVoices = 0;
    listeners.clear();

    try {
      sfxBus?.disconnect();
      sfxFilter?.disconnect();
      ambienceBus?.disconnect();
      ambienceDuckGain?.disconnect();
      ambienceOverlayDuckGain?.disconnect();
      ambienceFilter?.disconnect();
      voiceBus?.disconnect();
      sfxReverbSendBus?.disconnect();
      sfxWetFilter?.disconnect();
      sfxWetGain?.disconnect();
      ambienceReverbSendBus?.disconnect();
      ambienceWetDuckGain?.disconnect();
      ambienceWetOverlayDuckGain?.disconnect();
      ambienceWetFilter?.disconnect();
      ambienceWetGain?.disconnect();
      voiceReverbSendBus?.disconnect();
      voiceWetGain?.disconnect();
      reverbSendBus?.disconnect();
      valleyConvolver?.disconnect();
      reverbLowpass?.disconnect();
      reverbReturnGain?.disconnect();
      masterBus?.disconnect();
      masterLimiter?.disconnect();
    } catch {
      // Safe cleanup
    }

    sfxBus = null;
    sfxFilter = null;
    ambienceBus = null;
    ambienceDuckGain = null;
    ambienceOverlayDuckGain = null;
    ambienceFilter = null;
    voiceBus = null;
    sfxReverbSendBus = null;
    sfxWetFilter = null;
    sfxWetGain = null;
    ambienceReverbSendBus = null;
    ambienceWetDuckGain = null;
    ambienceWetOverlayDuckGain = null;
    ambienceWetFilter = null;
    ambienceWetGain = null;
    voiceReverbSendBus = null;
    voiceWetGain = null;
    reverbSendBus = null;
    valleyConvolver = null;
    reverbLowpass = null;
    reverbReturnGain = null;
    masterBus = null;
    masterLimiter = null;

    const howlerCtx = (Howler as unknown as { ctx?: AudioContext | null }).ctx;
    if (ctx && ctx !== howlerCtx && ctx.state !== 'closed') {
      void ctx.close().catch(() => {});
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
    get ambienceOverlayDuckGain() {
      return ambienceOverlayDuckGain;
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
    get reverbSendBus() {
      return reverbSendBus;
    },
    get sfxReverbSendBus() {
      return sfxReverbSendBus;
    },
    get ambienceReverbSendBus() {
      return ambienceReverbSendBus;
    },
    get voiceReverbSendBus() {
      return voiceReverbSendBus;
    },
    get masterBus() {
      return masterBus;
    },
    get masterLimiter() {
      return masterLimiter;
    },
    unlock,
    resolveAudioUrl,
    isLoadBlocked,
    loadBuffer,
    getCachedBuffer: (p) => bufferCache.get(p) ?? null,
    preloadBuffers,
    syncWetMix,
    playBuffer,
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
