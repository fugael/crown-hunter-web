import { describe, expect, it } from 'vitest';
import {
  BOSS_PARRY_THREAT_ID,
  createArenaSimulation,
} from '../../src/core/ArenaSimulation';
import {
  BLIND_BELL_DEAFENED_BURST_CAP,
  BLIND_BELL_DEAFENED_DAMAGE_MULT,
  BLIND_BELL_DEAFENED_DURATION_SEC,
  BLIND_BELL_MAX_HP,
  BLIND_BELL_PENDULUM_LENGTH,
  BLIND_BELL_PHASE2_HP_RATIO,
  BLIND_BELL_PHASE2_MAX_MINIONS,
  BLIND_BELL_PHASE_TRANSITION_SEC,
  BLIND_BELL_PIVOT_OFFSET_Y,
  BLIND_BELL_STUN_BREAK_RECOVER_SEC,
  BLIND_BELL_UNDEAFENED_DAMAGE_MULT,
  createBlindBellBoss,
} from '../../src/core/ai/bosses/BlindBellBoss';
import {
  type EncounterProfile,
  parseBowsConfig,
  parseCrowsConfig,
} from '../../src/core/schemas/gameDataSchemas';
import bowsRaw from '../../src/data/bows.json';
import crowsRaw from '../../src/data/crows.json';

const bowsConfig = parseBowsConfig(bowsRaw);
const crowsConfig = parseCrowsConfig(crowsRaw);

function makeBossEncounter(): EncounterProfile {
  return {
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
}

describe('Paket B-1: Blind Bell 420 HP, 0.35x Resist, 120 HP Stun-Break Cap & 50% Phase 2 Gate', () => {
  it('prevents melting in a single deafened window via 120 HP cap and triggers stun-break recovery', () => {
    const boss = createBlindBellBoss();
    boss.spawn();
    expect(boss.getSnapshot().hp).toBe(420);

    expect(boss.triggerBellDeafen()).toBe(true);
    expect(boss.getSnapshot().deafenedRemainingSec).toBeCloseTo(
      BLIND_BELL_DEAFENED_DURATION_SEC,
      4,
    );
    expect(boss.getSnapshot().damageMultiplier).toBe(
      BLIND_BELL_DEAFENED_DAMAGE_MULT,
    );

    const h1 = boss.applyDamage(46); // 92 effective
    expect(h1.effectiveDamage).toBeCloseTo(92, 4);
    expect(h1.stunBreakTriggered).toBe(false);
    expect(boss.getSnapshot().deafenedDamageCapRatio).toBeCloseTo(
      92 / BLIND_BELL_DEAFENED_BURST_CAP,
      4,
    );

    const h2 = boss.applyDamage(50); // Would be 100, clamped to 28 remaining cap
    expect(h2.effectiveDamage).toBeCloseTo(28, 4);
    expect(h2.hpAfter).toBe(300);
    expect(h2.stunBreakTriggered).toBe(true);
    expect(boss.getSnapshot().isDeafened).toBe(false);
    expect(boss.getSnapshot().state).toBe('recovering');
    expect(BLIND_BELL_STUN_BREAK_RECOVER_SEC).toBeCloseTo(0.85, 4);
  });

  it('enforces a hard 50% (210 HP) Phase 2 gate with 1.8s invulnerable phase_transition', () => {
    const boss = createBlindBellBoss();
    boss.spawn();

    // Reach 230 HP cleanly under 0.35x undeafened iron-feather armor (Parry does NOT bypass it)
    const rawTo230 = 190 / BLIND_BELL_UNDEAFENED_DAMAGE_MULT;
    boss.applyDamage(rawTo230, { isParry: true });
    expect(boss.getSnapshot().hp).toBeCloseTo(230, 4);
    expect(boss.getSnapshot().phase).toBe(1);

    // Massive 150 raw damage stops squarely at 210 HP (hard 50% gate)
    const gateHit = boss.applyDamage(150, { isParry: true });
    expect(gateHit.hpAfter).toBe(Math.ceil(BLIND_BELL_MAX_HP * BLIND_BELL_PHASE2_HP_RATIO));
    expect(gateHit.hpAfter).toBe(210);
    expect(gateHit.effectiveDamage).toBeCloseTo(20, 4);
    expect(gateHit.enteredPhase2).toBe(true);
    expect(boss.getSnapshot().phase).toBe(2);
    expect(boss.getSnapshot().state).toBe('phase_transition');
    expect(boss.getSnapshot().isPhaseTransition).toBe(true);

    // Invulnerable during 1.8s transition
    const blocked = boss.applyDamage(100, { isParry: true });
    expect(blocked.applied).toBe(false);
    expect(boss.getSnapshot().hp).toBe(210);

    // Step through transition duration
    for (let i = 0; i < Math.ceil(BLIND_BELL_PHASE_TRANSITION_SEC / 0.05) + 1; i++) {
      boss.step(0.05, { x: -5, y: 1.5 });
    }
    expect(boss.getSnapshot().isPhaseTransition).toBe(false);
    expect(boss.getSnapshot().state).toBe('searching');

    const postHit = boss.applyDamage(100, { isParry: true });
    expect(postHit.applied).toBe(true);
    expect(postHit.hpAfter).toBeCloseTo(210 - 100 * BLIND_BELL_UNDEAFENED_DAMAGE_MULT, 4);
  });

  it('applies 0.35x iron-feather resistance to both normal and Parry shots while undeafened', () => {
    const boss = createBlindBellBoss();
    boss.spawn();

    const normalHit = boss.applyDamage(46);
    expect(normalHit.effectiveDamage).toBeCloseTo(
      46 * BLIND_BELL_UNDEAFENED_DAMAGE_MULT,
      4,
    );
    expect(normalHit.effectiveDamage).toBeCloseTo(16.1, 2);

    const parryHit = boss.applyDamage(46, { isParry: true });
    expect(parryHit.effectiveDamage).toBeCloseTo(
      46 * BLIND_BELL_UNDEAFENED_DAMAGE_MULT,
      4,
    );
  });

  it('requires at least two phases and multiple stun-break/deafen cycles to defeat Blind Bell in ArenaSimulation', () => {
    const sim = createArenaSimulation({
      seed: 1201,
      bowsConfig,
      crowsConfig,
      encounter: makeBossEncounter(),
      hunterOrigin: { x: 0, y: 3.15 },
      initialUnlockedBows: ['hunter', 'bone'],
      initiallyUnlockDisruptor: true,
      spawnBossImmediately: true,
    });

    let stunBreaks = 0;
    let phaseChanged = false;
    sim.events.on('boss:stun_break', () => {
      stunBreaks += 1;
    });
    sim.events.on('boss:phase_changed', () => {
      phaseChanged = true;
    });

    sim.stepFixedTick();
    // Single deafen window cannot drop boss below 300 HP even with heavy shots
    const b0 = sim.getSnapshot().boss!;
    sim.fireDisruptor(Math.atan2(b0.bellY - 3.15, b0.bellX - 0));
    for (let i = 0; i < 20; i++) sim.stepFixedTick();
    expect(sim.getSnapshot().boss?.isDeafened).toBe(true);

    // Track damage strictly dealt inside the single deafened window
    let hpWhenDeafenEnded: number | null = null;
    let wasDeafenedPrev = true;
    const trackDeafen = (): void => {
      const b = sim.getSnapshot().boss;
      if (!b) return;
      if (wasDeafenedPrev && !b.isDeafened && hpWhenDeafenEnded === null) {
        hpWhenDeafenEnded = b.hp;
      }
      wasDeafenedPrev = b.isDeafened;
    };

    sim.selectBow('bone');
    for (let shot = 0; shot < 2; shot++) {
      sim.beginDraw();
      for (let i = 0; i < 85; i++) {
        sim.stepFixedTick();
        trackDeafen();
      }
      const bAim = sim.getSnapshot().boss!;
      sim.setAimAngle(Math.atan2(bAim.y - 3.15, bAim.x - 0) + 0.04);
      sim.releaseShot();
      for (let i = 0; i < 32; i++) {
        sim.stepFixedTick();
        trackDeafen();
      }
    }
    expect(hpWhenDeafenEnded ?? sim.getSnapshot().boss!.hp).toBeGreaterThanOrEqual(300);
    expect(phaseChanged).toBe(false);
    expect(stunBreaks).toBeLessThanOrEqual(1);
  });

  it('preserves required Blind Bell rig and ArenaSimulation constants', () => {
    expect(BLIND_BELL_PIVOT_OFFSET_Y).toBe(-0.58);
    expect(BLIND_BELL_PENDULUM_LENGTH).toBe(0.78);
    expect(BLIND_BELL_PHASE2_MAX_MINIONS).toBe(4);
    expect(BOSS_PARRY_THREAT_ID).toBe(-999);
  });
});
