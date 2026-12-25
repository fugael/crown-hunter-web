import type { AudioEngine } from './AudioEngine';

export const CROW_DSP_BANDPASS_HZ = 1100;
export const CROW_DSP_BANDPASS_Q = 1.85;
export const CROW_DSP_MIN_SEMITONES = 1.5;
export const CROW_DSP_MAX_SEMITONES = 3.0;
export const CROW_DSP_ECHO_DELAY_SEC = 0.24;
export const CROW_DSP_ECHO_FEEDBACK = 0.34;
export const CROW_DSP_DEESSER_HZ = 3400;
export const CROW_DSP_DEESSER_GAIN_DB = -7.0;

export const REAL_CROW_VOICE_PATHS: readonly string[] = Object.freeze([
  'voices/raven_call_1.ogg',
  'voices/crow_call_2.ogg',
  'voices/crow_call_3.ogg',
  'voices/crow_call_4.ogg',
]);

export interface CrowVoiceMixParams {
  readonly dryWet: number;
  readonly dryGain: number;
  readonly wetGain: number;
  readonly semitoneShift: number;
  readonly wetPlaybackRate: number;
  readonly dryPlaybackRate: number;
  readonly bandpassHz: number;
  readonly bandpassQ: number;
}

export interface CrowVoicePlayOptions {
  /** 0.0 = clean unshifted voice recording, 1.0 = eerie pitch-shifted Crow Mimicry DSP. */
  dryWet?: number;
  /** Pitch shift applied to the crow-mimicry path (+1.5 to +3.0 semitones). */
  semitoneShift?: number;
  /** Optional index choosing among the 4 real raven/crow recordings. */
  clipIndex?: number;
  /** Stereo pan: -1 (left) .. 0 (center) .. +1 (right). */
  pan?: number;
  /** Optional volume multiplier. */
  volumeScale?: number;
  /** Legacy compatibility field (ignored since robotic formant synthesis is removed). */
  syllables?: readonly number[];
}

export interface CrowVoiceDsp {
  preload(): Promise<void>;
  playPhrase(options?: CrowVoicePlayOptions): CrowVoiceMixParams;
  getLastMix(): CrowVoiceMixParams | null;
  dispose(): void;
}

/**
 * Pure deterministic mix calculator for GDD v1.0 Crow Mimicry DSP.
 * dryWet = 1.0 -> uncanny crow mimicry (+1.5..+3.0 st, 1100 Hz BP, soft rasp, de-essed, valley echo).
 * dryWet = 0.0 -> clean unshifted voice recording (1.0x rate, de-essed, unfiltered).
 */
export function computeCrowVoiceMix(
  dryWet = 1.0,
  semitoneShift = 2.2,
): CrowVoiceMixParams {
  const clampedWet = Number.isFinite(dryWet)
    ? Math.max(0, Math.min(1, dryWet))
    : 1.0;
  const clampedSemitones = Number.isFinite(semitoneShift)
    ? Math.max(
        CROW_DSP_MIN_SEMITONES,
        Math.min(CROW_DSP_MAX_SEMITONES, semitoneShift),
      )
    : 2.2;

  return {
    dryWet: clampedWet,
    dryGain: 1 - clampedWet,
    wetGain: clampedWet,
    semitoneShift: clampedSemitones,
    wetPlaybackRate: Math.pow(2, clampedSemitones / 12),
    dryPlaybackRate: 1.0,
    bandpassHz: CROW_DSP_BANDPASS_HZ,
    bandpassQ: CROW_DSP_BANDPASS_Q,
  };
}

/** Gentle warm asymmetric waveshaper curve (no harsh digital clipping). */
function createSoftRaspCurve(samples = 256): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const drive = 1.6;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh((x + 0.05 * x * x) * drive) / Math.tanh(drive);
  }
  return curve;
}

/**
 * Real-Recording Crow Mimicry DSP (zero robotic formant oscillators).
 * Routes real Public Domain / CC0 raven & crow recordings through
 * BandPass (1100 Hz, Q=2.8) -> Soft WaveShaper -> 3.4 kHz De-Esser -> Pitch Shift ->
 * StereoPanner -> Shared Valley Reverb + Distant Echo.
 */
export function createCrowVoiceDsp(engine: AudioEngine): CrowVoiceDsp {
  let raspCurve: Float32Array<ArrayBuffer> | null = null;
  let lastMix: CrowVoiceMixParams | null = null;
  let clipCursor = 0;
  let preloaded = false;
  let disposed = false;
  const cleanupTimers = new Set<ReturnType<typeof setTimeout>>();
  const activeCleanups = new Set<() => void>();

  const preload = async (): Promise<void> => {
    if (disposed || preloaded) return;
    preloaded = true;
    await engine.preloadBuffers(REAL_CROW_VOICE_PATHS);
  };

  const playWithBuffer = (
    buffer: AudioBuffer,
    mix: CrowVoiceMixParams,
    vol: number,
    pan: number,
  ): void => {
    const ctx = engine.context;
    const dest = engine.voiceBus;
    if (!ctx || !dest || disposed) return;

    if (!raspCurve) {
      raspCurve = createSoftRaspCurve(256);
    }

    const now = ctx.currentTime;
    const clampedPan = Number.isFinite(pan) ? Math.max(-1, Math.min(1, pan)) : 0;
    const safeVol = Number.isFinite(vol) ? Math.max(0.1, Math.min(1.5, vol)) : 1.0;
    const nodesToDisconnect: AudioNode[] = [];
    let feedbackNode: GainNode | null = null;
    let cleaned = false;
    let cleanupTimer: ReturnType<typeof setTimeout> | null = null;

    const disconnectAll = (): void => {
      if (cleaned) return;
      cleaned = true;
      activeCleanups.delete(disconnectAll);
      engine.releaseVoice?.('crow_voice');
      if (cleanupTimer !== null) {
        clearTimeout(cleanupTimer);
        cleanupTimers.delete(cleanupTimer);
        cleanupTimer = null;
      }
      if (feedbackNode) {
        try {
          feedbackNode.gain.setValueAtTime(0, ctx.currentTime);
        } catch {
          // AudioContext may already be closed
        }
      }
      for (const node of nodesToDisconnect) {
        try {
          node.disconnect();
        } catch {
          // Already detached
        }
      }
      nodesToDisconnect.length = 0;
    };

    const scheduleCleanup = (delayMs: number): void => {
      if (cleaned) return;
      if (cleanupTimer !== null) {
        clearTimeout(cleanupTimer);
        cleanupTimers.delete(cleanupTimer);
      }
      cleanupTimer = setTimeout(() => {
        disconnectAll();
      }, Math.max(0, Math.round(delayMs)));
      cleanupTimers.add(cleanupTimer);
    };

    // Shared output panner + 2–5 kHz harshness de-esser
    const deEsser = ctx.createBiquadFilter();
    deEsser.type = 'peaking';
    deEsser.frequency.value = CROW_DSP_DEESSER_HZ;
    deEsser.Q.value = 1.4;
    deEsser.gain.value = CROW_DSP_DEESSER_GAIN_DB;
    nodesToDisconnect.push(deEsser);

    let outNode: AudioNode = deEsser;
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(clampedPan, now);
      deEsser.connect(panner);
      outNode = panner;
      nodesToDisconnect.push(panner);
    }
    outNode.connect(dest);

    // Send 22% into the post-fader voice reverb send (respects Voice volume slider & mute)
    const revDest = engine.voiceReverbSendBus ?? engine.reverbSendBus;
    if (revDest) {
      const revSend = ctx.createGain();
      revSend.gain.value = 0.22;
      outNode.connect(revSend);
      revSend.connect(revDest);
      nodesToDisconnect.push(revSend);
    }

    let pendingSources = 0;
    const onSourceEnded = (): void => {
      pendingSources = Math.max(0, pendingSources - 1);
      if (pendingSources === 0) {
        // Wait ~1.5s for echo/feedback tail to decay before disconnecting graph
        scheduleCleanup(1500);
      }
    };

    // 1. Dry path (clean unshifted recording)
    if (mix.dryGain > 0.005) {
      pendingSources += 1;
      const drySrc = ctx.createBufferSource();
      drySrc.buffer = buffer;
      drySrc.playbackRate.value = mix.dryPlaybackRate;

      const dryGain = ctx.createGain();
      dryGain.gain.setValueAtTime(mix.dryGain * 0.72 * safeVol, now);

      drySrc.connect(dryGain);
      dryGain.connect(deEsser);
      drySrc.onended = onSourceEnded;
      nodesToDisconnect.push(drySrc, dryGain);
      drySrc.start(now);
    }

    // 2. Wet path (BandPass 1100 Hz Q=2.8 -> Soft WaveShaper -> Pitch Shift -> Valley Echo)
    if (mix.wetGain > 0.005) {
      pendingSources += 1;
      const wetSrc = ctx.createBufferSource();
      wetSrc.buffer = buffer;
      wetSrc.playbackRate.value = mix.wetPlaybackRate;

      const bandpass = ctx.createBiquadFilter();
      bandpass.type = 'bandpass';
      bandpass.frequency.setValueAtTime(mix.bandpassHz, now);
      bandpass.Q.value = mix.bandpassQ;

      const shaper = ctx.createWaveShaper();
      shaper.curve = raspCurve;
      shaper.oversample = '2x';

      const wetGain = ctx.createGain();
      wetGain.gain.setValueAtTime(mix.wetGain * 0.88 * safeVol, now);

      const delay = ctx.createDelay(1.0);
      delay.delayTime.value = CROW_DSP_ECHO_DELAY_SEC;

      const feedback = ctx.createGain();
      feedback.gain.value = CROW_DSP_ECHO_FEEDBACK;
      feedbackNode = feedback;

      const echoLp = ctx.createBiquadFilter();
      echoLp.type = 'lowpass';
      echoLp.frequency.value = 1150;

      const echoReturn = ctx.createGain();
      echoReturn.gain.value = 0.35;

      wetSrc.connect(bandpass);
      bandpass.connect(shaper);
      shaper.connect(wetGain);
      wetGain.connect(deEsser);

      wetGain.connect(delay);
      delay.connect(echoLp);
      echoLp.connect(feedback);
      feedback.connect(delay);
      echoLp.connect(echoReturn);
      echoReturn.connect(deEsser);

      wetSrc.onended = onSourceEnded;
      nodesToDisconnect.push(
        wetSrc,
        bandpass,
        shaper,
        wetGain,
        delay,
        feedback,
        echoLp,
        echoReturn,
      );
      wetSrc.start(now);
    }

    if (pendingSources === 0) {
      disconnectAll();
    } else {
      activeCleanups.add(disconnectAll);
      // Safety fallback in case a browser/mock never fires onended
      const maxDurationSec =
        Number.isFinite(buffer.duration) && buffer.duration > 0
          ? buffer.duration
          : 2.0;
      scheduleCleanup(maxDurationSec * 1000 + 2000);
    }
  };

  const playPhrase = (options: CrowVoicePlayOptions = {}): CrowVoiceMixParams => {
    const mix = computeCrowVoiceMix(
      options.dryWet ?? 1.0,
      options.semitoneShift ?? 2.2,
    );
    lastMix = mix;

    if (disposed) return mix;
    if (
      !engine.tryAcquireVoice('crow_voice', {
        maxConcurrent: 2,
        cooldownMs: 180,
        autoReleaseMs: 1800,
      })
    ) {
      return mix;
    }

    const idx =
      options.clipIndex !== undefined
        ? Math.abs(Math.floor(options.clipIndex)) % REAL_CROW_VOICE_PATHS.length
        : clipCursor++ % REAL_CROW_VOICE_PATHS.length;
    const path = REAL_CROW_VOICE_PATHS[idx]!;
    const rawVol = options.volumeScale ?? 1.0;
    const vol = Number.isFinite(rawVol) ? Math.max(0.1, Math.min(1.5, rawVol)) : 1.0;
    const rawPan = options.pan ?? 0;
    const pan = Number.isFinite(rawPan) ? Math.max(-1, Math.min(1, rawPan)) : 0;

    const cached = engine.getCachedBuffer(path);
    if (cached) {
      playWithBuffer(cached, mix, vol, pan);
    } else {
      void engine.loadBuffer(path).then((buf) => {
        if (buf && !disposed) {
          playWithBuffer(buf, mix, vol, pan);
        } else {
          engine.releaseVoice?.('crow_voice');
        }
      });
    }

    return mix;
  };

  const dispose = (): void => {
    disposed = true;
    for (const cleanup of [...activeCleanups]) {
      cleanup();
    }
    activeCleanups.clear();
    for (const timer of cleanupTimers) {
      clearTimeout(timer);
    }
    cleanupTimers.clear();
    raspCurve = null;
  };

  return {
    preload,
    playPhrase,
    getLastMix: () => lastMix,
    dispose,
  };
}
