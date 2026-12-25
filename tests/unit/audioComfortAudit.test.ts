import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { ArenaSnapshot } from '../../src/core/ArenaSimulation';
import {
  WING_FLAP_MIN_INTERVAL_SEC,
  createArenaAudioBridge,
} from '../../src/audio/ArenaAudioBridge';
import {
  type AudioEngine,
  createAudioEngine,
} from '../../src/audio/AudioEngine';
import {
  CROW_DSP_BANDPASS_Q,
  CROW_DSP_DEESSER_GAIN_DB,
} from '../../src/audio/CrowVoiceDsp';
import { createSfxLibrary } from '../../src/audio/SfxLibrary';

const AUDIO_DIR = path.resolve(process.cwd(), 'public/assets/audio');

function readOggMeta(relPath: string): { durationSec: number; channels: number } {
  const bytes = fs.readFileSync(path.join(AUDIO_DIR, relPath));
  expect(bytes.subarray(0, 4).toString('ascii')).toBe('OggS');
  const channels = bytes[39] ?? 0;
  const sampleRate = bytes.readUInt32LE(40);
  const lastPageOffset = bytes.lastIndexOf(Buffer.from('OggS'));
  expect(lastPageOffset).toBeGreaterThanOrEqual(0);
  const granule = Number(bytes.readBigUInt64LE(lastPageOffset + 6));
  return {
    durationSec: sampleRate > 0 ? granule / sampleRate : 0,
    channels,
  };
}

function makeArenaSnapshotWithCrow(): ArenaSnapshot {
  return {
    tick: 100,
    elapsedSimTime: 5,
    outcome: 'ongoing',
    hunter: { hp: 3, maxHp: 3, armorCharges: 0, isLastBreath: false, iFrameRemainingSec: 0 },
    quiver: { steelArrows: 5, maxSteelArrows: 5, twigCrafting: false, twigProgress: 0 },
    charge: {
      phase: 'idle',
      isDrawing: false,
      fullDrawTimeSec: 0.82,
      drawElapsedSec: 0,
      drawRatio: 0,
      sweetSpotActive: false,
      sweetSpotRemainingSec: 0,
      fullHoldElapsedSec: 0,
      overdrawElapsedSec: 0,
      overdrawSpreadDeg: 0,
      tremorAngleRad: 0,
      drawFrameIndex: 0,
    },
    activeBowId: 'hunter',
    activeBowAmmoCost: 1,
    hasFullAmmoForActiveBow: true,
    recoveryLockRemainingSec: 0,
    recoveryLockRatio: 0,
    disruptor: { unlocked: false, ready: false, cooldownRemainingSec: 0, cooldownSec: 4 },
    focusAndParry: {
      focusActive: false,
      focusRemainingSec: 3,
      focusMaxSec: 3,
      focusRatio: 1,
      recommendedTimeScale: 1,
      hitStopRemainingSec: 0,
      negativeFlashFramesRemaining: 0,
      lastBreathBonusActive: false,
    },
    wind: {
      enabled: false,
      phase: 'disabled',
      currentForce: 0,
      upcomingDirection: 1,
      phaseRemainingSec: 0,
    },
    hazards: [],
    arrows: [],
    crows: [
      {
        id: 1,
        archetypeId: 'carrion',
        hp: 40,
        maxHp: 40,
        frontArmorIntact: false,
        aiState: 'orbit',
        stateRemainingSec: 0,
        x: 3.5,
        y: 4.0,
        facingX: -1,
        diveProgress: 0,
        timeToImpactSec: 0,
        hasAttackToken: false,
      },
    ],
    embeddedCounts: {},
    embeddedArrowsByCrow: {},
    funerals: [],
    flockAdaptation: {
      preferredBand: 'mid',
      avoidanceBias: 0,
      highBandHits: 0,
      midBandHits: 0,
      lowBandHits: 0,
    },
    wave: {
      nodeId: 1,
      currentWaveIndex: 0,
      totalWaves: 4,
      elapsedSec: 5,
      pendingSpawnsCount: 0,
      allWavesSpawned: false,
      isVictory: false,
    },
    activeRelicModifiers: {} as ArenaSnapshot['activeRelicModifiers'],
    stolenRelicId: null,
    relicCarrierCrowId: null,
    boss: null,
    parryShowcaseActive: false,
  } as unknown as ArenaSnapshot;
}

describe('Audio Comfort & Seamless Ambience Audit', () => {
  it('uses long, stereo, non-syncing prime-length ambience loops', () => {
    const wind = readOggMeta('ambience/wind_cliff_loop.ogg');
    const drone = readOggMeta('ambience/dark_drone_loop.ogg');
    const fire = readOggMeta('ambience/campfire_loop.ogg');

    expect(wind.channels).toBe(2);
    expect(wind.durationSec).toBeGreaterThanOrEqual(18);
    expect(drone.channels).toBe(2);
    expect(drone.durationSec).toBeGreaterThanOrEqual(17);
    expect(fire.channels).toBe(2);
    expect(fire.durationSec).toBeGreaterThanOrEqual(15);

    const rounded = new Set([
      Math.round(wind.durationSec),
      Math.round(drone.durationSec),
      Math.round(fire.durationSec),
    ]);
    expect(rounded.size).toBe(3);
  });

  it('starts bow draw creak from a varied non-negative startOffsetSec instead of always 0', () => {
    const base = createAudioEngine({ seed: 1337 });
    const fakeBuffer = { duration: 2.08 } as AudioBuffer;
    const capturedOffsets: number[] = [];
    const playBufferSpy = vi.fn((_buf: AudioBuffer, opts?: { startOffsetSec?: number }) => {
      capturedOffsets.push(opts?.startOffsetSec ?? -1);
      return null;
    });
    const fakeEngine = {
      ...base,
      getCachedBuffer: () => fakeBuffer,
      playBuffer: playBufferSpy,
    } as unknown as AudioEngine;

    const sfx = createSfxLibrary(fakeEngine);
    for (let i = 0; i < 6; i++) {
      sfx.startDrawCreak(-0.35);
      sfx.stopDrawCreak();
    }

    expect(capturedOffsets).toHaveLength(6);
    for (const off of capturedOffsets) {
      expect(off).toBeGreaterThanOrEqual(0);
      expect(off).toBeLessThan(fakeBuffer.duration);
    }
    expect(new Set(capturedOffsets.map((n) => n.toFixed(3))).size).toBeGreaterThanOrEqual(3);

    sfx.dispose();
    base.dispose();
  });

  it('removes the old 1.15s crow_wing_flap metronome in favor of spaced organic intervals', () => {
    expect(WING_FLAP_MIN_INTERVAL_SEC).toBeGreaterThanOrEqual(2.5);
    const bridge = createArenaAudioBridge({ seed: 99 });
    const playSpy = vi.spyOn(bridge.sfx, 'play');
    const snap = makeArenaSnapshotWithCrow();

    // Advance 2.0 seconds in 0.1s steps: old metronome would fire 2x; new organic spacing fires <= 1x
    for (let i = 0; i < 20; i++) {
      bridge.syncFrame(snap, 0.1);
    }
    const flaps = playSpy.mock.calls.filter(([id]) => id === 'crow_wing_flap');
    expect(flaps.length).toBeLessThanOrEqual(1);
    bridge.dispose();
  });

  it('keeps CrowVoiceDsp EQ soft and non-piercing', () => {
    expect(CROW_DSP_BANDPASS_Q).toBeLessThanOrEqual(2.0);
    expect(CROW_DSP_DEESSER_GAIN_DB).toBeLessThanOrEqual(-6.0);
  });
});
