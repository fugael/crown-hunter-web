import { describe, expect, it } from 'vitest';
import {
  BOW_DRAW_DUCK_GAIN,
  LAST_BREATH_AMBIENCE_LP_HZ,
  MAP_LOWPASS_HZ,
  NORMAL_LOWPASS_HZ,
  OVERLAY_DUCK_GAIN,
  PAUSE_LOWPASS_HZ,
  createAmbienceController,
} from '../../src/audio/AmbienceController';
import {
  createArenaAudioBridge,
  worldXToStereoPan,
} from '../../src/audio/ArenaAudioBridge';
import { createAudioEngine } from '../../src/audio/AudioEngine';
import {
  CROW_DSP_BANDPASS_HZ,
  CROW_DSP_BANDPASS_Q,
  computeCrowVoiceMix,
  createCrowVoiceDsp,
} from '../../src/audio/CrowVoiceDsp';
import { createSfxLibrary } from '../../src/audio/SfxLibrary';

describe('EPOCH 4 Audio Architecture (F36-F41)', () => {
  it('AudioEngine runs safely headless, manages 4 channels, mute, and +/-8% pitch jitter', () => {
    const engine = createAudioEngine({ seed: 42 });
    expect(engine.getState().muted).toBe(false);
    expect(engine.unlock()).toBe(false); // No Web Audio in Node -> graceful no-op
    expect(engine.getState().unlocked).toBe(true);

    engine.setChannelVolume('master', 0.5);
    engine.setChannelVolume('sfx', 1.4); // clamps to 1
    engine.setChannelVolume('ambience', -0.2); // clamps to 0
    engine.setChannelVolume('voice', 0.75);

    expect(engine.getChannelVolume('master')).toBe(0.5);
    expect(engine.getChannelVolume('sfx')).toBe(1);
    expect(engine.getChannelVolume('ambience')).toBe(0);
    expect(engine.getChannelVolume('voice')).toBe(0.75);

    let notifiedMuted: boolean | null = null;
    const unsub = engine.subscribe((state) => {
      notifiedMuted = state.muted;
    });
    expect(engine.toggleMuted()).toBe(true);
    expect(notifiedMuted).toBe(true);
    unsub();

    for (let i = 0; i < 40; i++) {
      const pitch = engine.nextPitchMultiplier(1.0, 0.08);
      expect(pitch).toBeGreaterThanOrEqual(0.92);
      expect(pitch).toBeLessThanOrEqual(1.08);
    }

    engine.dispose();
  });

  it('enforces per-sound cooldown, per-sound maxConcurrent, and global polyphony cap (20-crow burst)', () => {
    let clockMs = 1000;
    const engine = createAudioEngine({
      maxGlobalVoices: 6,
      nowMs: () => clockMs,
    });

    // Cooldown rejection inside 30ms window
    expect(engine.tryAcquireVoice('pin_shatter', { maxConcurrent: 2, cooldownMs: 30, autoReleaseMs: 5000 })).toBe(true);
    clockMs += 10;
    expect(engine.tryAcquireVoice('pin_shatter', { maxConcurrent: 2, cooldownMs: 30, autoReleaseMs: 5000 })).toBe(false);
    clockMs += 30;
    expect(engine.tryAcquireVoice('pin_shatter', { maxConcurrent: 2, cooldownMs: 30, autoReleaseMs: 5000 })).toBe(true);
    // 3rd concurrent pin_shatter rejected by maxConcurrent: 2
    clockMs += 40;
    expect(engine.tryAcquireVoice('pin_shatter', { maxConcurrent: 2, cooldownMs: 30, autoReleaseMs: 5000 })).toBe(false);

    // Burst 20 feather hits -> capped by global limit (6 total, 2 already used => at most 4 more)
    let accepted = 0;
    for (let i = 0; i < 20; i++) {
      clockMs += 35;
      if (engine.tryAcquireVoice('arrow_hit_body', { maxConcurrent: 5, cooldownMs: 25, autoReleaseMs: 5000 })) {
        accepted += 1;
      }
    }
    expect(accepted).toBe(4);
    expect(engine.getActiveVoices()).toBe(6);

    engine.dispose();
  });

  it('CrowVoiceDsp computes exact dryWet=1.0 (crow mimicry) vs dryWet=0.0 (clean human) mix', () => {
    const crowMix = computeCrowVoiceMix(1.0, 2.4);
    expect(crowMix.dryWet).toBe(1.0);
    expect(crowMix.wetGain).toBe(1.0);
    expect(crowMix.dryGain).toBe(0.0);
    expect(crowMix.bandpassHz).toBe(CROW_DSP_BANDPASS_HZ);
    expect(crowMix.bandpassQ).toBe(CROW_DSP_BANDPASS_Q);
    expect(crowMix.wetPlaybackRate).toBeCloseTo(Math.pow(2, 2.4 / 12), 5);
    expect(crowMix.dryPlaybackRate).toBe(1.0);

    const cleanMix = computeCrowVoiceMix(0.0, 2.4);
    expect(cleanMix.dryWet).toBe(0.0);
    expect(cleanMix.wetGain).toBe(0.0);
    expect(cleanMix.dryGain).toBe(1.0);
    expect(cleanMix.dryPlaybackRate).toBe(1.0);

    const engine = createAudioEngine();
    const dsp = createCrowVoiceDsp(engine);
    const played = dsp.playPhrase({ dryWet: 0.5, semitoneShift: 2.0 });
    expect(played.dryGain).toBeCloseTo(0.5, 5);
    expect(played.wetGain).toBeCloseTo(0.5, 5);
    expect(dsp.getLastMix()?.dryWet).toBe(0.5);

    dsp.dispose();
    engine.dispose();
  });

  it('AmbienceController applies -3 dB bow-draw ducking, Last Breath lowpass/heartbeat, and Node 4 boss drone', () => {
    const engine = createAudioEngine();
    const ambience = createAmbienceController(engine);
    ambience.start();

    // Draw bow fully for 1 second -> duckGain converges to ~0.708 (-3 dB)
    for (let i = 0; i < 20; i++) {
      ambience.update({
        dt: 0.05,
        drawRatio: 1.0,
        isDrawing: true,
        isLastBreath: false,
        isBossTension: false,
        windPhase: 'calm',
        windForce: 0,
      });
    }
    expect(ambience.getState().duckGain).toBeCloseTo(BOW_DRAW_DUCK_GAIN, 2);

    // Enter Last Breath (1 HP) + Node 4 Boss tension + wind gust
    for (let i = 0; i < 30; i++) {
      ambience.update({
        dt: 0.05,
        drawRatio: 0,
        isDrawing: false,
        isLastBreath: true,
        isBossTension: true,
        windPhase: 'gust',
        windForce: 6.5,
      });
    }
    const tensionState = ambience.getState();
    expect(tensionState.duckGain).toBeGreaterThan(0.98);
    expect(tensionState.lastBreathActive).toBe(true);
    expect(tensionState.heartbeatActive).toBe(true);
    expect(tensionState.ambienceLowpassHz).toBeLessThan(LAST_BREATH_AMBIENCE_LP_HZ + 250);
    expect(tensionState.bossDroneGain).toBeGreaterThan(0.1);
    expect(tensionState.windIntensity).toBeGreaterThan(0.6);

    // Retry reset restores open lowpass and disables Last Breath
    ambience.reset();
    expect(ambience.getState().lastBreathActive).toBe(false);
    expect(ambience.getState().heartbeatActive).toBe(false);
    expect(ambience.getState().ambienceLowpassHz).toBe(NORMAL_LOWPASS_HZ);

    ambience.dispose();
    engine.dispose();
  });

  it('SfxLibrary and ArenaAudioBridge handle draw creak lifecycle and DSP test callback cleanly', () => {
    const engine = createAudioEngine();
    const sfx = createSfxLibrary(engine);
    expect(sfx.isDrawCreakActive()).toBe(false);
    sfx.startDrawCreak();
    expect(sfx.isDrawCreakActive()).toBe(true);
    sfx.updateDrawCreak(0.8);
    sfx.stopDrawCreak();
    expect(sfx.isDrawCreakActive()).toBe(false);
    expect(sfx.play('bow_release_bone')).toBe(true);
    sfx.dispose();
    engine.dispose();

    const bridge = createArenaAudioBridge();
    let capturedKey = '';
    bridge.testCrowDsp(1.0, (localeKey) => {
      capturedKey = localeKey;
    });
    expect(capturedKey).toBe('voice.act1.closeDoor');
    expect(bridge.crowVoice.getLastMix()?.dryWet).toBe(1.0);

    bridge.testCrowDsp(0.0);
    expect(bridge.crowVoice.getLastMix()?.dryWet).toBe(0.0);

    bridge.dispose();
  });

  it('crossfades smoothly across 5 scenes, applies -4 dB overlay ducking, pause muffling, and worldX stereo panning', () => {
    expect(worldXToStereoPan(-9.5)).toBeCloseTo(-0.85, 4);
    expect(worldXToStereoPan(0)).toBe(0);
    expect(worldXToStereoPan(9.5)).toBeCloseTo(0.85, 4);

    const engine = createAudioEngine();
    const ambience = createAmbienceController(engine);
    ambience.start();

    // Camp scene -> campfire rises cleanly while wind recedes
    ambience.setScene('camp');
    for (let i = 0; i < 40; i++) ambience.stepAmbient(0.05);
    expect(ambience.getState().campfireLayerGain).toBeGreaterThan(0.6);
    expect(ambience.getState().windLayerGain).toBeLessThan(0.2);

    // Campaign Map -> wind lowpass warms to MAP_LOWPASS_HZ, campfire fades out
    ambience.setScene('campaign_map');
    for (let i = 0; i < 40; i++) ambience.stepAmbient(0.05);
    expect(ambience.getState().campfireLayerGain).toBeLessThan(0.05);
    expect(ambience.getState().ambienceLowpassHz).toBeLessThan(MAP_LOWPASS_HZ + 400);

    // Notebook / Lore overlay -> -4 dB ducking
    ambience.setOverlayDucking(true);
    for (let i = 0; i < 30; i++) ambience.stepAmbient(0.05);
    expect(ambience.getState().overlayDuckGain).toBeCloseTo(OVERLAY_DUCK_GAIN, 2);
    ambience.setOverlayDucking(false);

    // Pause muffling -> lowpass drops smoothly to PAUSE_LOWPASS_HZ
    ambience.setPaused(true);
    for (let i = 0; i < 30; i++) ambience.stepAmbient(0.05);
    expect(ambience.getState().ambienceLowpassHz).toBeLessThan(PAUSE_LOWPASS_HZ + 200);

    ambience.dispose();
    engine.dispose();
  });
});
