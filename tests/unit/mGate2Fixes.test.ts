import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OVERLAY_DUCK_GAIN,
  PAUSE_LOWPASS_HZ,
} from '../../src/audio/AmbienceController';
import { createArenaAudioBridge } from '../../src/audio/ArenaAudioBridge';
import type { AudioEngine } from '../../src/audio/AudioEngine';
import { createCrowVoiceDsp } from '../../src/audio/CrowVoiceDsp';
import {
  BOSS_PARRY_THREAT_ID,
  createArenaSimulation,
} from '../../src/core/ArenaSimulation';
import { createCampaignState } from '../../src/core/campaign/CampaignState';
import { createMemoryStorageAdapter } from '../../src/core/save/SaveManager';
import {
  parseBowsConfig,
  parseCrowsConfig,
  parseEncountersConfig,
  parseRelicsConfig,
} from '../../src/core/schemas/gameDataSchemas';
import bowsRaw from '../../src/data/bows.json';
import crowsRaw from '../../src/data/crows.json';
import encountersRaw from '../../src/data/encounters.json';
import relicsRaw from '../../src/data/relics.json';
import {
  canTriggerRetryKey,
  shouldPersistArenaOutcome,
} from '../../src/render/ArenaController';
import { createAppShell } from '../../src/ui/AppShell';
import { isHudNodeUnlocked } from '../../src/ui/ArenaHud';
import { canOpenCamp } from '../../src/ui/CampaignMapUI';

const bowsConfig = parseBowsConfig(bowsRaw);
const crowsConfig = parseCrowsConfig(crowsRaw);
const encountersConfig = parseEncountersConfig(encountersRaw);
const relicsConfig = parseRelicsConfig(relicsRaw);

describe('M-GATE 2 Red-Team Regression Guards (P0-1, P0-2, P1-3, P1-4, P1-5, P2)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('P0-1: stolen relic after defeat is locked out and spawns a Thief carrier when retrying the active node', () => {
    const storage = createMemoryStorageAdapter();
    const shell = createAppShell(storage);
    shell.startNewExpedition();
    shell.recordArenaVictory(1);
    shell.recordArenaVictory(2);
    expect(shell.equipRelic('tarred_arrowhead')).toBe(true);

    // Lose on Node 2 (NOT Node 3, which is already unlocked!)
    const loss = shell.recordArenaDefeat(2);
    expect(loss.stolenRelicId).toBe('tarred_arrowhead');
    const snap = shell.getCampaignSnapshot();
    expect(snap.unlockedNodeIds).toContain(3);
    expect(snap.stolenRelicState).toEqual({
      relicId: 'tarred_arrowhead',
      nodeId: 2,
    });

    // Rebuild Node 2 using Node 2's active context (not unlockedNodeIds' last element 3)
    const node2Encounter = encountersConfig.encounters.find((e) => e.nodeId === 2)!;
    const sim = createArenaSimulation({
      seed: 1000 + 2 * 137,
      bowsConfig,
      crowsConfig,
      encounter: node2Encounter,
      equippedRelicIds: snap.equippedRelicIds,
      upgradedRelicIds: snap.upgradedRelicIds,
      relicsConfig,
      stolenRelicId:
        snap.stolenRelicState?.nodeId === 2 ? snap.stolenRelicState.relicId : null,
    });
    sim.stepFixedTick();
    const simSnap = sim.getSnapshot();
    expect(simSnap.activeRelicModifiers.equippedRelicIds).not.toContain(
      'tarred_arrowhead',
    );
    expect(simSnap.stolenRelicId).toBe('tarred_arrowhead');
    expect(simSnap.relicCarrierCrowId).not.toBeNull();
  });

  it('P0-2 & P2: HUD node lock gate and KeyR defeat-only guard', () => {
    expect(isHudNodeUnlocked(1, [1, 2])).toBe(true);
    expect(isHudNodeUnlocked(4, [1, 2])).toBe(false);
    expect(isHudNodeUnlocked(4, null)).toBe(true); // Sandbox preview mode

    expect(canTriggerRetryKey('ongoing', false)).toBe(false);
    expect(canTriggerRetryKey('victory', false)).toBe(false);
    expect(canTriggerRetryKey('defeat', true)).toBe(false);
    expect(canTriggerRetryKey('defeat', false)).toBe(true);
  });

  it('P1-5: Camp button unlocks strictly after Node 3 clears, never prematurely after Node 2 relic', () => {
    const campaign = createCampaignState();
    campaign.recordNodeVictory(1);
    campaign.recordNodeVictory(2); // Grants tarred_arrowhead, does NOT open Camp 1
    const afterNode2 = campaign.getSnapshot();
    expect(afterNode2.unlockedRelicIds).toContain('tarred_arrowhead');
    expect(afterNode2.unlockedCampIds).toEqual([]);
    expect(canOpenCamp(afterNode2)).toBe(false);

    campaign.recordNodeVictory(3); // Opens Camp 1
    const afterNode3 = campaign.getSnapshot();
    expect(afterNode3.unlockedCampIds).toContain(1);
    expect(canOpenCamp(afterNode3)).toBe(true);
  });

  it('P1-3: paused arena audio immediately applies pause lowpass and overlay ducking and steps ambience', () => {
    const bridge = createArenaAudioBridge();
    bridge.enterScene('arena');
    bridge.setPaused(true);

    expect(bridge.ambience.getState().paused).toBe(true);
    expect(bridge.ambience.getState().ambienceLowpassHz).toBeLessThanOrEqual(
      PAUSE_LOWPASS_HZ,
    );
    expect(bridge.ambience.getState().sfxLowpassHz).toBeLessThanOrEqual(
      PAUSE_LOWPASS_HZ,
    );

    bridge.setOverlayDucking(true);
    expect(bridge.ambience.getState().overlayDuckGain).toBeLessThanOrEqual(
      OVERLAY_DUCK_GAIN + 1e-6,
    );

    // Stepping global audio while paused in arena advances ambience without freezing
    bridge.stepGlobalAudio(0.1);
    expect(bridge.ambience.getState().ambienceLowpassHz).toBeLessThanOrEqual(
      PAUSE_LOWPASS_HZ,
    );
    bridge.dispose();
  });

  it('P1-4: CrowVoiceDsp disconnects all temporary Web Audio nodes including delay feedback loop after echo tail', () => {
    vi.useFakeTimers();

    const createdNodes: { kind: string; disconnected: boolean; onended?: (() => void) | null }[] = [];
    const makeParam = (initial = 0) => {
      const p = {
        value: initial,
        setValueAtTime: vi.fn((v: number) => {
          p.value = v;
        }),
      };
      return p;
    };
    const makeNode = (kind: string) => {
      const node: {
        kind: string;
        disconnected: boolean;
        onended: (() => void) | null;
        connect: () => void;
        disconnect: () => void;
        start: () => void;
        type: string;
        curve: unknown;
        oversample: string;
        buffer: unknown;
        frequency: ReturnType<typeof makeParam>;
        Q: ReturnType<typeof makeParam>;
        gain: ReturnType<typeof makeParam>;
        pan: ReturnType<typeof makeParam>;
        playbackRate: ReturnType<typeof makeParam>;
        delayTime: ReturnType<typeof makeParam>;
      } = {
        kind,
        disconnected: false,
        onended: null,
        connect: vi.fn(),
        disconnect: vi.fn(() => {
          node.disconnected = true;
        }),
        start: vi.fn(),
        type: '',
        curve: null,
        oversample: 'none',
        buffer: null,
        frequency: makeParam(1000),
        Q: makeParam(1),
        gain: makeParam(1),
        pan: makeParam(0),
        playbackRate: makeParam(1),
        delayTime: makeParam(0.24),
      };
      createdNodes.push(node);
      return node;
    };

    const fakeCtx = {
      currentTime: 0,
      createBiquadFilter: () => makeNode('biquad'),
      createStereoPanner: () => makeNode('panner'),
      createGain: () => makeNode('gain'),
      createBufferSource: () => makeNode('source'),
      createWaveShaper: () => makeNode('shaper'),
      createDelay: () => makeNode('delay'),
    } as unknown as AudioContext;

    const fakeBuffer = { duration: 0.4 } as unknown as AudioBuffer;
    const fakeEngine = {
      context: fakeCtx,
      voiceBus: makeNode('voiceBus'),
      reverbSendBus: makeNode('reverbSendBus'),
      tryAcquireVoice: () => true,
      getCachedBuffer: () => fakeBuffer,
      loadBuffer: async () => fakeBuffer,
      preloadBuffers: async () => {},
    } as unknown as AudioEngine;

    const busNodesCount = createdNodes.length;
    const dsp = createCrowVoiceDsp(fakeEngine);
    dsp.playPhrase({ dryWet: 0.5, semitoneShift: 2.0 });

    const phraseNodes = createdNodes.slice(busNodesCount);
    expect(phraseNodes.length).toBeGreaterThanOrEqual(10);
    expect(phraseNodes.some((n) => n.kind === 'delay')).toBe(true);
    expect(phraseNodes.every((n) => !n.disconnected)).toBe(true);

    // Fire source onended on both dry and wet sources
    for (const node of phraseNodes) {
      if (node.kind === 'source' && node.onended) {
        node.onended();
      }
    }
    // Nodes stay connected during echo tail (< 1500ms)
    vi.advanceTimersByTime(1000);
    expect(phraseNodes.every((n) => !n.disconnected)).toBe(true);

    // After echo tail (1500ms), every node including delay/echoLp/feedback is disconnected
    vi.advanceTimersByTime(600);
    expect(phraseNodes.every((n) => n.disconnected)).toBe(true);

    dsp.dispose();
  });

  it('P1-1: shouldPersistArenaOutcome blocks persistence in sandbox preview or dev unlock-all mode', () => {
    expect(shouldPersistArenaOutcome(false, false)).toBe(true);
    expect(shouldPersistArenaOutcome(true, false)).toBe(false);
    expect(shouldPersistArenaOutcome(false, true)).toBe(false);
    expect(shouldPersistArenaOutcome(true, true)).toBe(false);
  });

  it('P1-2: CrowVoiceDsp.dispose() immediately disconnects active nodes even before onended fires', () => {
    vi.useFakeTimers();

    const createdNodes: { kind: string; disconnected: boolean }[] = [];
    const makeParam = (initial = 0) => {
      const p = {
        value: initial,
        setValueAtTime: vi.fn((v: number) => {
          p.value = v;
        }),
      };
      return p;
    };
    const makeNode = (kind: string) => {
      const node = {
        kind,
        disconnected: false,
        onended: null as (() => void) | null,
        connect: vi.fn(),
        disconnect: vi.fn(() => {
          node.disconnected = true;
        }),
        start: vi.fn(),
        type: '',
        curve: null,
        oversample: 'none',
        buffer: null,
        frequency: makeParam(1000),
        Q: makeParam(1),
        gain: makeParam(1),
        pan: makeParam(0),
        playbackRate: makeParam(1),
        delayTime: makeParam(0.24),
      };
      createdNodes.push(node);
      return node;
    };

    const fakeCtx = {
      currentTime: 0,
      createBiquadFilter: () => makeNode('biquad'),
      createStereoPanner: () => makeNode('panner'),
      createGain: () => makeNode('gain'),
      createBufferSource: () => makeNode('source'),
      createWaveShaper: () => makeNode('shaper'),
      createDelay: () => makeNode('delay'),
    } as unknown as AudioContext;

    const fakeBuffer = { duration: 1.2 } as unknown as AudioBuffer;
    const fakeEngine = {
      context: fakeCtx,
      voiceBus: makeNode('voiceBus'),
      reverbSendBus: makeNode('reverbSendBus'),
      tryAcquireVoice: () => true,
      getCachedBuffer: () => fakeBuffer,
      loadBuffer: async () => fakeBuffer,
      preloadBuffers: async () => {},
    } as unknown as AudioEngine;

    const busNodesCount = createdNodes.length;
    const dsp = createCrowVoiceDsp(fakeEngine);
    dsp.playPhrase({ dryWet: 1.0, semitoneShift: 2.0 });

    const phraseNodes = createdNodes.slice(busNodesCount);
    expect(phraseNodes.every((n) => !n.disconnected)).toBe(true);

    // Dispose mid-playback without firing onended -> must disconnect ALL nodes immediately
    dsp.dispose();
    expect(phraseNodes.every((n) => n.disconnected)).toBe(true);
  });

  it('P2-B: Disruptor hitting Blind Bell body (missing bell) emits disruptor:impact instead of arrow:hit', () => {
    const node4 = encountersConfig.encounters.find((e) => e.nodeId === 4)!;
    const sim = createArenaSimulation({
      seed: 909,
      bowsConfig,
      crowsConfig,
      encounter: {
        ...node4,
        windEnabled: false,
        interactiveHazards: [],
        waves: [{ delaySec: 999, spawns: [{ crowId: 'carrion', count: 1, intervalSec: 0 }] }],
      },
      hunterOrigin: { x: 0, y: 4.5 },
      initiallyUnlockDisruptor: true,
      spawnBossImmediately: true,
    });

    const disruptorHits: number[] = [];
    let bossArrowHits = 0;
    sim.events.on('disruptor:impact', (e) => {
      if (e.primaryTargetId === BOSS_PARRY_THREAT_ID) {
        disruptorHits.push(e.primaryDamage);
      }
    });
    sim.events.on('arrow:hit', (e) => {
      if (e.targetId === BOSS_PARRY_THREAT_ID) bossArrowHits += 1;
    });

    sim.stepFixedTick();
    const boss = sim.getSnapshot().boss!;
    // Aim at upper torso (well above hanging bell)
    expect(sim.fireDisruptor(Math.atan2(boss.y + 0.5 - 4.5, boss.x - 0))).toBe(true);
    for (let i = 0; i < 30; i++) {
      sim.stepFixedTick();
      if (disruptorHits.length > 0) break;
    }

    expect(disruptorHits.length).toBe(1);
    expect(disruptorHits[0]).toBeGreaterThan(0);
    expect(bossArrowHits).toBe(0);
  });
});
