import type { AudioEngine } from './AudioEngine';

export type AmbienceWindPhase = 'disabled' | 'calm' | 'telegraph' | 'gust';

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
  readonly duckGain: number;
  readonly lastBreathActive: boolean;
  readonly ambienceLowpassHz: number;
  readonly sfxLowpassHz: number;
  readonly heartbeatActive: boolean;
  readonly bossDroneGain: number;
  readonly windPhase: AmbienceWindPhase;
  readonly windIntensity: number;
}

export interface AmbienceController {
  start(): void;
  update(input: AmbienceUpdateInput): void;
  reset(): void;
  getState(): AmbienceState;
  dispose(): void;
}

/** -3 dB ducking gain when bow is fully drawn for crisp focus clarity. */
export const BOW_DRAW_DUCK_GAIN = Math.pow(10, -3 / 20); // ~0.70795
export const NORMAL_LOWPASS_HZ = 20000;
export const LAST_BREATH_AMBIENCE_LP_HZ = 520;
export const LAST_BREATH_SFX_LP_HZ = 950;
export const HEARTBEAT_INTERVAL_SEC = 0.88; // ~68 BPM

function createWindNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);

  let s = 0x31415926;
  let last = 0;
  for (let i = 0; i < length; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    const white = ((s >>> 0) / 0xffffffff) * 2 - 1;
    last = (last + 0.025 * white) / 1.025;
    data[i] = Math.max(-1, Math.min(1, last * 2.8));
  }
  return buffer;
}

export function createAmbienceController(engine: AudioEngine): AmbienceController {
  let running = false;
  let disposed = false;

  // Tracked state (headless-inspectable)
  let duckGain = 1.0;
  let lastBreathActive = false;
  let ambienceLowpassHz = NORMAL_LOWPASS_HZ;
  let sfxLowpassHz = NORMAL_LOWPASS_HZ;
  let heartbeatActive = false;
  let heartbeatTimerSec = 0;
  let bossDroneGain = 0;
  let currentWindPhase: AmbienceWindPhase = 'calm';
  let windIntensity = 0.25;

  // Web Audio continuous bed nodes
  let windSource: AudioBufferSourceNode | null = null;
  let windBedFilter: BiquadFilterNode | null = null;
  let windHowlFilter: BiquadFilterNode | null = null;
  let windBedGain: GainNode | null = null;
  let windHowlGain: GainNode | null = null;

  let droneOscA: OscillatorNode | null = null;
  let droneOscB: OscillatorNode | null = null;
  let droneFilter: BiquadFilterNode | null = null;
  let droneGain: GainNode | null = null;

  const triggerValleyBreathSigh = (): void => {
    const ctx = engine.context;
    const dest = engine.ambienceBus;
    if (!ctx || !dest) return;

    const now = ctx.currentTime;
    const buf = createWindNoiseBuffer(ctx, 1.8);
    const src = ctx.createBufferSource();
    src.buffer = buf;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 3.2;
    bp.frequency.setValueAtTime(190, now);
    bp.frequency.exponentialRampToValueAtTime(540, now + 0.95);
    bp.frequency.exponentialRampToValueAtTime(220, now + 1.75);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.65);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 1.75);

    src.connect(bp);
    bp.connect(g);
    g.connect(dest);
    src.start(now);
    src.stop(now + 1.8);
  };

  const triggerHeartbeatPulse = (): void => {
    const ctx = engine.context;
    const dest = engine.masterBus;
    if (!ctx || !dest) return;

    // Organic lub-dub heartbeat bypassing the ambience lowpass so it feels visceral
    const scheduleBeat = (offsetSec: number, freqStart: number, peakGain: number): void => {
      const now = ctx.currentTime + offsetSec;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqStart, now);
      osc.frequency.exponentialRampToValueAtTime(30, now + 0.14);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 110;

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(peakGain, now + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

      osc.connect(lp);
      lp.connect(g);
      g.connect(dest);
      osc.start(now);
      osc.stop(now + 0.2);
    };

    const effective = Math.max(0.15, engine.getChannelVolume('ambience') * 0.42);
    scheduleBeat(0, 66, effective);
    scheduleBeat(0.21, 56, effective * 0.72);
  };

  const buildNodesIfReady = (): void => {
    if (disposed || windSource || !engine.context || !engine.ambienceBus) return;
    const ctx = engine.context;
    const dest = engine.ambienceBus;
    const now = ctx.currentTime;

    const windBuffer = createWindNoiseBuffer(ctx, 5.0);
    windSource = ctx.createBufferSource();
    windSource.buffer = windBuffer;
    windSource.loop = true;

    // Deep cliff air bed
    windBedFilter = ctx.createBiquadFilter();
    windBedFilter.type = 'lowpass';
    windBedFilter.frequency.setValueAtTime(320, now);
    windBedFilter.Q.value = 0.8;

    windBedGain = ctx.createGain();
    windBedGain.gain.setValueAtTime(0.22, now);

    // Higher hollow valley howl
    windHowlFilter = ctx.createBiquadFilter();
    windHowlFilter.type = 'bandpass';
    windHowlFilter.frequency.setValueAtTime(480, now);
    windHowlFilter.Q.value = 3.4;

    windHowlGain = ctx.createGain();
    windHowlGain.gain.setValueAtTime(0.06, now);

    windSource.connect(windBedFilter);
    windBedFilter.connect(windBedGain);
    windBedGain.connect(dest);

    windSource.connect(windHowlFilter);
    windHowlFilter.connect(windHowlGain);
    windHowlGain.connect(dest);

    windSource.start(now);

    // Boss / High-Tension low bowed-cello drone (D2 = 73.42 Hz + A2 = 110 Hz)
    droneOscA = ctx.createOscillator();
    droneOscA.type = 'sawtooth';
    droneOscA.frequency.setValueAtTime(73.42, now);

    droneOscB = ctx.createOscillator();
    droneOscB.type = 'triangle';
    droneOscB.frequency.setValueAtTime(110.0, now);
    droneOscB.detune.value = -6;

    droneFilter = ctx.createBiquadFilter();
    droneFilter.type = 'lowpass';
    droneFilter.frequency.setValueAtTime(210, now);
    droneFilter.Q.value = 1.6;

    droneGain = ctx.createGain();
    droneGain.gain.setValueAtTime(0.0001, now);

    droneOscA.connect(droneFilter);
    droneOscB.connect(droneFilter);
    droneFilter.connect(droneGain);
    droneGain.connect(dest);

    droneOscA.start(now);
    droneOscB.start(now);
  };

  const start = (): void => {
    if (disposed) return;
    running = true;
    buildNodesIfReady();
  };

  const update = (input: AmbienceUpdateInput): void => {
    if (disposed || !running) return;
    const safeDt = Number.isFinite(input.dt) && input.dt > 0 ? Math.min(input.dt, 0.25) : 0;

    buildNodesIfReady();

    // 1. Bow-draw -3 dB ducking
    const clampedDraw = input.isDrawing
      ? Math.max(0, Math.min(1, input.drawRatio))
      : 0;
    const targetDuck = 1.0 - (1.0 - BOW_DRAW_DUCK_GAIN) * clampedDraw;
    duckGain += (targetDuck - duckGain) * Math.min(1, safeDt * 10);

    // 2. Wind telegraph sigh + gust howl
    if (input.windPhase === 'telegraph' && currentWindPhase !== 'telegraph') {
      triggerValleyBreathSigh();
    }
    currentWindPhase = input.windPhase;

    const absWind = Math.min(1, Math.abs(input.windForce) / 8);
    const targetWindIntensity =
      input.windPhase === 'gust'
        ? Math.max(0.65, absWind)
        : input.windPhase === 'telegraph'
          ? 0.48
          : 0.22;
    windIntensity += (targetWindIntensity - windIntensity) * Math.min(1, safeDt * 4);

    // 3. Last Breath (1 HP) muffled lowpass + rhythmic heartbeat
    lastBreathActive = input.isLastBreath;
    heartbeatActive = input.isLastBreath;
    const targetAmbLp = lastBreathActive ? LAST_BREATH_AMBIENCE_LP_HZ : NORMAL_LOWPASS_HZ;
    const targetSfxLp = lastBreathActive ? LAST_BREATH_SFX_LP_HZ : NORMAL_LOWPASS_HZ;
    ambienceLowpassHz += (targetAmbLp - ambienceLowpassHz) * Math.min(1, safeDt * 6);
    sfxLowpassHz += (targetSfxLp - sfxLowpassHz) * Math.min(1, safeDt * 6);

    if (heartbeatActive) {
      heartbeatTimerSec -= safeDt;
      if (heartbeatTimerSec <= 0) {
        heartbeatTimerSec = HEARTBEAT_INTERVAL_SEC;
        triggerHeartbeatPulse();
      }
    } else {
      heartbeatTimerSec = 0;
    }

    // 4. Boss / Node 4 low cello tension drone
    const targetDrone = input.isBossTension ? 0.14 : 0.0;
    bossDroneGain += (targetDrone - bossDroneGain) * Math.min(1, safeDt * 2.5);

    // Apply live Web Audio node parameters
    const ctx = engine.context;
    if (!ctx) return;
    const now = ctx.currentTime;

    if (engine.ambienceDuckGain) {
      engine.ambienceDuckGain.gain.setTargetAtTime(duckGain, now, 0.04);
    }
    if (engine.ambienceFilter) {
      engine.ambienceFilter.frequency.setTargetAtTime(
        Math.max(120, ambienceLowpassHz),
        now,
        0.08,
      );
    }
    if (engine.sfxFilter) {
      engine.sfxFilter.frequency.setTargetAtTime(
        Math.max(240, sfxLowpassHz),
        now,
        0.08,
      );
    }
    if (windBedGain && windHowlGain && windHowlFilter) {
      windBedGain.gain.setTargetAtTime(0.18 + windIntensity * 0.24, now, 0.08);
      windHowlGain.gain.setTargetAtTime(0.04 + windIntensity * 0.18, now, 0.08);
      windHowlFilter.frequency.setTargetAtTime(340 + windIntensity * 520, now, 0.12);
    }
    if (droneGain) {
      droneGain.gain.setTargetAtTime(Math.max(0.0001, bossDroneGain), now, 0.15);
    }
  };

  const reset = (): void => {
    duckGain = 1.0;
    lastBreathActive = false;
    ambienceLowpassHz = NORMAL_LOWPASS_HZ;
    sfxLowpassHz = NORMAL_LOWPASS_HZ;
    heartbeatActive = false;
    heartbeatTimerSec = 0;
    currentWindPhase = 'calm';
    windIntensity = 0.22;

    const ctx = engine.context;
    if (!ctx) return;
    const now = ctx.currentTime;
    engine.ambienceDuckGain?.gain.setTargetAtTime(1.0, now, 0.04);
    engine.ambienceFilter?.frequency.setTargetAtTime(NORMAL_LOWPASS_HZ, now, 0.05);
    engine.sfxFilter?.frequency.setTargetAtTime(NORMAL_LOWPASS_HZ, now, 0.05);
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    running = false;
    try {
      windSource?.stop();
      droneOscA?.stop();
      droneOscB?.stop();
    } catch {
      // Safe cleanup
    }
    try {
      windSource?.disconnect();
      windBedFilter?.disconnect();
      windHowlFilter?.disconnect();
      windBedGain?.disconnect();
      windHowlGain?.disconnect();
      droneOscA?.disconnect();
      droneOscB?.disconnect();
      droneFilter?.disconnect();
      droneGain?.disconnect();
    } catch {
      // Safe cleanup
    }
    windSource = null;
    windBedFilter = null;
    windHowlFilter = null;
    windBedGain = null;
    windHowlGain = null;
    droneOscA = null;
    droneOscB = null;
    droneFilter = null;
    droneGain = null;
  };

  return {
    start,
    update,
    reset,
    getState: () => ({
      running,
      duckGain,
      lastBreathActive,
      ambienceLowpassHz,
      sfxLowpassHz,
      heartbeatActive,
      bossDroneGain,
      windPhase: currentWindPhase,
      windIntensity,
    }),
    dispose,
  };
}
