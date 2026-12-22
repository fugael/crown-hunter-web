import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createArenaAudioBridge } from '../../src/audio/ArenaAudioBridge';
import {
  BOSS_PARRY_THREAT_ID,
  createArenaSimulation,
} from '../../src/core/ArenaSimulation';
import {
  BLIND_BELL_PENDULUM_LENGTH,
  BLIND_BELL_PIVOT_OFFSET_Y,
  type BlindBellSnapshot,
} from '../../src/core/ai/bosses/BlindBellBoss';
import {
  type EncounterProfile,
  parseBowsConfig,
  parseCrowsConfig,
} from '../../src/core/schemas/gameDataSchemas';
import bowsRaw from '../../src/data/bows.json';
import crowsRaw from '../../src/data/crows.json';
import { computeBlindBellRigFeedback } from '../../src/render/BlindBellRig';

const bowsConfig = parseBowsConfig(bowsRaw);
const crowsConfig = parseCrowsConfig(crowsRaw);

function makeBossSim() {
  const encounter: EncounterProfile = {
    nodeId: 4,
    act: 1,
    localeKey: 'node.4',
    mirrorHorizontal: false,
    maxActiveTokens: 2,
    windEnabled: false,
    fogVisibility: 0.85,
    interactiveHazards: [],
    waves: [
      {
        delaySec: 999,
        spawns: [{ crowId: 'carrion', count: 1, intervalSec: 0 }],
      },
    ],
    bossId: 'blind_bell',
    unlockDisruptor: true,
    rewardRelicId: 'cracked_bell_shard',
  };
  const sim = createArenaSimulation({
    seed: 3301,
    bowsConfig,
    crowsConfig,
    encounter,
    initialUnlockedBows: ['hunter', 'bone'],
    initiallyUnlockDisruptor: true,
    spawnBossImmediately: true,
  });
  sim.stepFixedTick();
  return sim;
}

describe('Paket B-3b: 3-Channel Blind Bell Feedback (Rig, VFX & Spatial Audio)', () => {
  it('computes distinct deterministic poses and glows for all Blind Bell rig states while preserving pendulum constants', () => {
    const base: BlindBellSnapshot = makeBossSim().getSnapshot().boss!;

    const normal = computeBlindBellRigFeedback(base, 0.5, 0);
    const trans = computeBlindBellRigFeedback(
      { ...base, isPhaseTransition: true },
      0.5,
      0,
    );
    const stunBreak = computeBlindBellRigFeedback(base, 0.5, 0.35);
    const doubleDive = computeBlindBellRigFeedback(
      { ...base, isDoubleDiveChain: true },
      0.5,
      0,
    );
    const stagger = computeBlindBellRigFeedback(
      { ...base, isParryStaggered: true },
      0.5,
      0,
    );

    expect(normal.mode).toBe('normal');
    expect(trans.mode).toBe('phase_transition');
    expect(trans.offsetY).toBeGreaterThan(normal.offsetY);
    expect(stunBreak.mode).toBe('stun_break');
    expect(stunBreak.bodyFlashActive).toBe(true);
    expect(doubleDive.mode).toBe('double_dive');
    expect(doubleDive.glintOpacity).toBeGreaterThan(0.8);
    expect(stagger.mode).toBe('parry_staggered');
    expect(stagger.offsetY).toBeLessThan(0);

    expect(BLIND_BELL_PIVOT_OFFSET_Y).toBe(-0.58);
    expect(BLIND_BELL_PENDULUM_LENGTH).toBe(0.78);
  });

  it('triggers stereo-panned audio cues on boss:stun_break, boss:double_dive_chain and boss:phase_changed', () => {
    const sim = makeBossSim();
    const bridge = createArenaAudioBridge();
    const playSpy = vi.spyOn(bridge.sfx, 'play');
    bridge.attachSimulation(sim, 4);

    sim.events.emit('boss:stun_break', { bossId: 'blind_bell', x: 5.5, y: 4.0 });
    sim.events.emit('boss:double_dive_chain', {
      bossId: 'blind_bell',
      diveStep: 2,
      gapSec: 0.72,
      x: -4.5,
      y: 3.5,
    });
    sim.events.emit('boss:phase_changed', { bossId: 'blind_bell', phase: 2 });

    const playedIds = playSpy.mock.calls.map((c) => c[0]);
    expect(playedIds).toContain('boss_bell_deafen');
    expect(playedIds).toContain('boss_sound_lock');
    expect(playedIds).toContain('boss_bell_toll');

    const stunCall = playSpy.mock.calls.find((c) => c[0] === 'boss_bell_deafen');
    const chainCall = playSpy.mock.calls.find((c) => c[0] === 'boss_sound_lock');
    expect((stunCall?.[1] as { pan?: number })?.pan).toBeGreaterThan(0);
    expect((chainCall?.[1] as { pan?: number })?.pan).toBeLessThan(0);

    bridge.dispose();
  });

  it('plays arrow_ricochet on resistant Boss hits and arrow_hit_head on exposed/deafened/crit Boss hits', () => {
    const sim = makeBossSim();
    const bridge = createArenaAudioBridge();
    const playSpy = vi.spyOn(bridge.sfx, 'play');
    bridge.attachSimulation(sim, 4);

    // Boss is armored (not deafened, not staggered, not crit) -> arrow_ricochet
    sim.events.emit('arrow:hit', {
      arrowId: 1,
      targetId: BOSS_PARRY_THREAT_ID,
      zone: 'body',
      damage: 16,
      isCrit: false,
      ricocheted: false,
      knockbackApplied: 0.4,
      died: false,
      armorBroken: false,
      embeddedCount: 0,
    });
    expect(playSpy.mock.calls.map((c) => c[0])).toEqual(['arrow_ricochet']);

    playSpy.mockClear();
    // Deafened/crit/stun-break arrow -> deep exposed hit (arrow_hit_head)
    sim.events.emit('arrow:hit', {
      arrowId: 2,
      targetId: BOSS_PARRY_THREAT_ID,
      zone: 'body',
      damage: 92,
      isCrit: true,
      ricocheted: false,
      knockbackApplied: 0.4,
      died: false,
      armorBroken: false,
      embeddedCount: 0,
    });
    expect(playSpy.mock.calls.map((c) => c[0])).toEqual(['arrow_hit_head']);

    bridge.dispose();
  });

  it('contains zero createOscillator calls in ArenaAudioBridge.ts (Zero-Synth rule)', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/audio/ArenaAudioBridge.ts'),
      'utf8',
    );
    expect(src).not.toContain('createOscillator');
  });

  it('keeps Blind Bell ArenaController event wiring free of zero-GC violations (no new Mesh/Geometry/Material in syncState)', () => {
    const rigSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/render/BlindBellRig.ts'),
      'utf8',
    );
    const syncBody = rigSrc.slice(rigSrc.indexOf('const syncState'));
    expect(syncBody).not.toContain('new THREE.Mesh');
    expect(syncBody).not.toContain('Geometry(');
    expect(syncBody).not.toContain('Material(');
  });
});
