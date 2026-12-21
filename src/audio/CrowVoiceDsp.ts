import type { AudioEngine } from './AudioEngine';

export const CROW_DSP_BANDPASS_HZ = 1100;
export const CROW_DSP_BANDPASS_Q = 2.8;
export const CROW_DSP_MIN_SEMITONES = 1.5;
export const CROW_DSP_MAX_SEMITONES = 3.0;
export const CROW_DSP_ECHO_DELAY_SEC = 0.24;
export const CROW_DSP_ECHO_FEEDBACK = 0.36;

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
  /** 0.0 = crystal-clear human voice, 1.0 = uncanny broken-record crow mimicry. */
  dryWet?: number;
  /** Pitch shift applied to the crow-mimicry path (+1.5 to +3.0 semitones). */
  semitoneShift?: number;
  /** Syllable rhythm pattern (durations in seconds) shaping the vocal phrase. */
  syllables?: readonly number[];
  /** Optional volume multiplier. */
  volumeScale?: number;
}

export interface CrowVoiceDsp {
  playPhrase(options?: CrowVoicePlayOptions): CrowVoiceMixParams;
  getLastMix(): CrowVoiceMixParams | null;
  dispose(): void;
}

/**
 * Pure deterministic mix calculator for GDD v1.0 Crow Mimicry DSP.
 * dryWet = 1.0 -> pure uncanny crow mimicry (+1.5..+3.0 semitones, 1100 Hz BP, rasp, valley echo).
 * dryWet = 0.0 -> pure clean human voice (1.0x rate, unfiltered).
 */
export function computeCrowVoiceMix(
  dryWet = 1.0,
  semitoneShift = 2.2,
): CrowVoiceMixParams {
  const clampedWet = Number.isFinite(dryWet) ? Math.max(0, Math.min(1, dryWet)) : 1.0;
  const clampedSemitones = Number.isFinite(semitoneShift)
    ? Math.max(CROW_DSP_MIN_SEMITONES, Math.min(CROW_DSP_MAX_SEMITONES, semitoneShift))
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

/** Gentle asymmetric throat-rasp waveshaper curve for eerie broken-record texture. */
function createThroatRaspCurve(samples = 256): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const drive = 4.2;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    // Slight asymmetry introduces woody even harmonics + subtle dry throat cackle
    curve[i] = Math.tanh((x + 0.08 * x * x) * drive) / Math.tanh(drive);
  }
  return curve;
}

/**
 * Synthesizes an organic human vocal phrase buffer (glottal pulse train + breathy air
 * sculpted across human vowel formants F1/F2) so the EXACT SAME source sounds clearly
 * human at dryWet=0.0 and eerily avian/broken-record at dryWet=1.0.
 */
function createOrganicVocalPhraseBuffer(
  ctx: AudioContext,
  syllables: readonly number[],
): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const safeSyllables = syllables.length > 0 ? syllables : [0.22, 0.14, 0.28];
  const gapSec = 0.11;
  const totalSec =
    safeSyllables.reduce((acc, s) => acc + Math.max(0.08, Math.min(0.6, s)), 0) +
    gapSec * Math.max(0, safeSyllables.length - 1) +
    0.15;

  const totalSamples = Math.max(1, Math.floor(sampleRate * totalSec));
  const buffer = ctx.createBuffer(1, totalSamples, sampleRate);
  const out = buffer.getChannelData(0);

  let noiseSeed = 0x7a3c91ef;
  const nextNoise = (): number => {
    noiseSeed = (Math.imul(noiseSeed, 1664525) + 1013904223) >>> 0;
    return (noiseSeed / 0xffffffff) * 2 - 1;
  };

  // Vowel formant pairs (F1, F2) cycling naturally across syllables ("eh", "ah", "oh")
  const formants: readonly [number, number][] = [
    [520, 1750],
    [680, 1180],
    [450, 920],
  ];

  let cursorSample = Math.floor(sampleRate * 0.02);
  let phase = 0;

  for (let sIdx = 0; sIdx < safeSyllables.length; sIdx++) {
    const durSec = Math.max(0.08, Math.min(0.6, safeSyllables[sIdx] ?? 0.2));
    const len = Math.floor(sampleRate * durSec);
    const [f1, f2] = formants[sIdx % formants.length]!;
    // Natural falling human cadence around ~185 Hz (female/childlike Ashvalley memory voice)
    const baseF0 = 195 - sIdx * 9;

    // Simple 2-pole resonator state for F1 & F2
    let y1a = 0;
    let y2a = 0;
    let y1b = 0;
    let y2b = 0;
    const r1 = Math.exp((-Math.PI * 95) / sampleRate);
    const r2 = Math.exp((-Math.PI * 130) / sampleRate);
    const c1 = 2 * r1 * Math.cos((2 * Math.PI * f1) / sampleRate);
    const c2 = 2 * r2 * Math.cos((2 * Math.PI * f2) / sampleRate);

    for (let i = 0; i < len && cursorSample + i < totalSamples; i++) {
      const t = i / len;
      // Smooth syllable envelope
      const env = Math.sin(Math.PI * t) * (1 - 0.15 * t);
      const f0 = baseF0 * (1 - 0.08 * t + 0.012 * Math.sin(2 * Math.PI * 5.2 * (i / sampleRate)));
      phase += f0 / sampleRate;
      if (phase >= 1) phase -= 1;

      // Soft glottal pulse + whisper breathiness
      const glottal = (phase < 0.35 ? Math.sin((phase / 0.35) * Math.PI) : -0.18) * 0.72;
      const breath = nextNoise() * 0.16;
      const excite = glottal + breath;

      const out1 = excite * 0.22 + c1 * y1a - r1 * r1 * y2a;
      y2a = y1a;
      y1a = out1;

      const out2 = excite * 0.16 + c2 * y1b - r2 * r2 * y2b;
      y2b = y1b;
      y1b = out2;

      out[cursorSample + i] = Math.max(-0.95, Math.min(0.95, (out1 * 0.65 + out2 * 0.45) * env * 0.52));
    }

    cursorSample += len + Math.floor(sampleRate * gapSec);
  }

  return buffer;
}

export function createCrowVoiceDsp(engine: AudioEngine): CrowVoiceDsp {
  let raspCurve: Float32Array<ArrayBuffer> | null = null;
  let lastMix: CrowVoiceMixParams | null = null;
  let disposed = false;

  const playPhrase = (options: CrowVoicePlayOptions = {}): CrowVoiceMixParams => {
    const mix = computeCrowVoiceMix(options.dryWet ?? 1.0, options.semitoneShift ?? 2.2);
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

    const ctx = engine.context;
    const dest = engine.voiceBus;
    if (!ctx || !dest) return mix;

    if (!raspCurve) {
      raspCurve = createThroatRaspCurve(256);
    }

    const vol = Math.max(0.1, Math.min(1.5, options.volumeScale ?? 1.0));
    const phraseBuffer = createOrganicVocalPhraseBuffer(
      ctx,
      options.syllables ?? [0.22, 0.16, 0.28],
    );
    const now = ctx.currentTime;

    // 1. Dry (Clean Human Voice) path — active whenever dryWet < 1.0
    if (mix.dryGain > 0.005) {
      const drySrc = ctx.createBufferSource();
      drySrc.buffer = phraseBuffer;
      drySrc.playbackRate.value = mix.dryPlaybackRate;

      const dryGainNode = ctx.createGain();
      dryGainNode.gain.setValueAtTime(mix.dryGain * 0.9 * vol, now);

      drySrc.connect(dryGainNode);
      dryGainNode.connect(dest);
      drySrc.start(now);
      drySrc.stop(now + phraseBuffer.duration + 0.05);
    }

    // 2. Wet (Crow Mimicry DSP) path — BandPass 1100 Hz Q=2.8 -> WaveShaper -> +1.5..+3.0 st -> Valley Echo
    if (mix.wetGain > 0.005) {
      const wetSrc = ctx.createBufferSource();
      wetSrc.buffer = phraseBuffer;
      wetSrc.playbackRate.value = mix.wetPlaybackRate;

      const bandpass = ctx.createBiquadFilter();
      bandpass.type = 'bandpass';
      bandpass.frequency.setValueAtTime(mix.bandpassHz, now);
      bandpass.Q.value = mix.bandpassQ;

      const shaper = ctx.createWaveShaper();
      shaper.curve = raspCurve;
      shaper.oversample = '2x';

      const wetGainNode = ctx.createGain();
      wetGainNode.gain.setValueAtTime(mix.wetGain * 1.15 * vol, now);

      // Distant valley delay/feedback echo
      const delay = ctx.createDelay(1.0);
      delay.delayTime.value = CROW_DSP_ECHO_DELAY_SEC;

      const feedback = ctx.createGain();
      feedback.gain.value = CROW_DSP_ECHO_FEEDBACK;

      const echoLowpass = ctx.createBiquadFilter();
      echoLowpass.type = 'lowpass';
      echoLowpass.frequency.value = 1400;

      const echoReturn = ctx.createGain();
      echoReturn.gain.value = 0.42;

      wetSrc.connect(bandpass);
      bandpass.connect(shaper);
      shaper.connect(wetGainNode);
      wetGainNode.connect(dest);

      // Feed echo loop
      wetGainNode.connect(delay);
      delay.connect(echoLowpass);
      echoLowpass.connect(feedback);
      feedback.connect(delay);
      echoLowpass.connect(echoReturn);
      echoReturn.connect(dest);

      const wetDur = phraseBuffer.duration / mix.wetPlaybackRate;
      wetSrc.start(now);
      wetSrc.stop(now + wetDur + 0.05);
    }

    return mix;
  };

  const dispose = (): void => {
    disposed = true;
    raspCurve = null;
  };

  return {
    playPhrase,
    getLastMix: () => lastMix,
    dispose,
  };
}
