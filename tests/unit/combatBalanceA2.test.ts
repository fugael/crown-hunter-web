import { describe, expect, it } from 'vitest';
import {
  QUICK_SWAP_RECOVERY_CAP_SEC,
  createArenaSimulation,
} from '../../src/core/ArenaSimulation';
import {
  type EncounterProfile,
  parseBowsConfig,
  parseCrowsConfig,
} from '../../src/core/schemas/gameDataSchemas';
import bowsRaw from '../../src/data/bows.json';
import crowsRaw from '../../src/data/crows.json';

const bowsConfig = parseBowsConfig(bowsRaw);
const crowsConfig = parseCrowsConfig(crowsRaw);

const testEncounter: EncounterProfile = {
  nodeId: 3,
  act: 1,
  localeKey: 'node.3',
  mirrorHorizontal: false,
  maxActiveTokens: 1,
  windEnabled: false,
  fogVisibility: 1,
  interactiveHazards: [],
  waves: [
    {
      delaySec: 999,
      spawns: [{ crowId: 'carrion', count: 1, intervalSec: 0 }],
    },
  ],
  unlockBowId: 'bone',
  unlockDisruptor: true,
};

function makeSim() {
  return createArenaSimulation({
    seed: 2026,
    bowsConfig,
    crowsConfig,
    encounter: testEncounter,
    hunterOrigin: { x: -5, y: 1.5 },
    initialUnlockedBows: ['hunter', 'willow', 'bone'],
    initiallyUnlockDisruptor: true,
  });
}

function advanceSeconds(sim: ReturnType<typeof makeSim>, seconds: number): void {
  const steps = Math.round(seconds * 60);
  for (let i = 0; i < steps; i++) {
    sim.advanceFrame(1 / 60);
  }
}

function fireOneBoneArrow(sim: ReturnType<typeof makeSim>): void {
  expect(sim.selectBow('bone')).toBe(true);
  expect(sim.beginDraw()).toBe(true);
  advanceSeconds(sim, 1.4);
  expect(sim.releaseShot()).toBe(true);
}

describe('Paket A-2: Bone Bow recovery lock, Input Buffering & Anti-Exploit Quick-Swap', () => {
  it('enforces 0.50s Bone Bow recovery lock after a real shot and unlocks at 0.50s', () => {
    const sim = makeSim();
    fireOneBoneArrow(sim);

    const afterShot = sim.getSnapshot();
    expect(afterShot.recoveryLockRemainingSec).toBeCloseTo(0.5, 4);
    expect(afterShot.recoveryLockRatio).toBeCloseTo(1.0, 4);

    advanceSeconds(sim, 0.3);
    expect(sim.getSnapshot().recoveryLockRemainingSec).toBeCloseTo(0.2, 2);
    expect(sim.beginDraw()).toBe(false);
    expect(sim.getSnapshot().charge.isDrawing).toBe(false);

    sim.cancelDraw(); // Clear queued flag so we test direct beginDraw at 0.50s
    advanceSeconds(sim, 0.21);
    expect(sim.getSnapshot().recoveryLockRemainingSec).toBe(0);
    expect(sim.getSnapshot().recoveryLockRatio).toBe(0);
    expect(sim.beginDraw()).toBe(true);
    expect(sim.getSnapshot().charge.isDrawing).toBe(true);
  });

  it('buffers draw input held during lock and auto-starts on expiry; releasing early cancels without firing', () => {
    const sim = makeSim();
    let arrowsFired = 0;
    sim.events.on('arrow:fired', () => {
      arrowsFired += 1;
    });

    // Scenario A: hold draw at 0.30s -> auto-starts drawing once 0.50s lock clears
    fireOneBoneArrow(sim);
    expect(arrowsFired).toBe(1);
    advanceSeconds(sim, 0.3);
    expect(sim.beginDraw()).toBe(false); // Queued, not drawing yet
    expect(sim.getSnapshot().charge.isDrawing).toBe(false);

    advanceSeconds(sim, 0.22); // Cross 0.50s boundary
    expect(sim.getSnapshot().charge.isDrawing).toBe(true);

    // Cancel and reset to test Scenario B: release before lock expires
    sim.resetForRetry();
    expect(sim.getSnapshot().recoveryLockRemainingSec).toBe(0);

    fireOneBoneArrow(sim);
    expect(arrowsFired).toBe(2);
    advanceSeconds(sim, 0.25);
    expect(sim.beginDraw()).toBe(false); // Queued
    expect(sim.releaseShot()).toBe(false); // Released early -> drops buffer, no shot
    advanceSeconds(sim, 0.35); // Past 0.50s expiry
    expect(sim.getSnapshot().charge.isDrawing).toBe(false);
    expect(arrowsFired).toBe(2);
  });

  it('allows Combat Chess quick-swap from Bone Bow to Hunter Bow within ~0.16s', () => {
    const sim = makeSim();
    fireOneBoneArrow(sim);

    expect(sim.selectBow('hunter')).toBe(true);
    expect(sim.getSnapshot().recoveryLockRemainingSec).toBeCloseTo(
      QUICK_SWAP_RECOVERY_CAP_SEC,
      4,
    );

    advanceSeconds(sim, 0.16);
    expect(sim.getSnapshot().recoveryLockRemainingSec).toBe(0);
    expect(sim.beginDraw()).toBe(true);
    expect(sim.getSnapshot().charge.isDrawing).toBe(true);
  });

  it('blocks bone -> hunter -> bone quick-swap exploit while preserving Bone Bow own 0.50s lock', () => {
    const sim = makeSim();
    fireOneBoneArrow(sim);

    expect(sim.selectBow('hunter')).toBe(true);
    expect(sim.selectBow('bone')).toBe(true);

    advanceSeconds(sim, 0.2);
    const midLock = sim.getSnapshot();
    expect(midLock.recoveryLockRemainingSec).toBeGreaterThan(0.25);
    expect(sim.beginDraw()).toBe(false);
    expect(sim.getSnapshot().charge.isDrawing).toBe(false);

    sim.cancelDraw();
    advanceSeconds(sim, 0.31); // Total 0.51s elapsed
    expect(sim.getSnapshot().recoveryLockRemainingSec).toBe(0);
    expect(sim.beginDraw()).toBe(true);
  });

  it('enforces Hunter Bow 0.22s lock and allows Disruptor firing during Bone Bow recovery lock', () => {
    const sim = makeSim();
    expect(sim.selectBow('hunter')).toBe(true);
    expect(sim.beginDraw()).toBe(true);
    advanceSeconds(sim, 0.55);
    expect(sim.releaseShot()).toBe(true);
    expect(sim.getSnapshot().recoveryLockRemainingSec).toBeCloseTo(0.22, 4);
    expect(sim.getSnapshot().recoveryLockRatio).toBeCloseTo(1, 3);

    // Wait out Hunter 0.22s lock before switching to Bone Bow check
    advanceSeconds(sim, 0.25);

    // Fire Bone Bow then immediately fire Disruptor while locked
    fireOneBoneArrow(sim);
    expect(sim.getSnapshot().recoveryLockRemainingSec).toBeGreaterThan(0.4);
    expect(sim.fireDisruptor(0.2)).toBe(true);
    expect(sim.getSnapshot().arrows.length).toBeGreaterThanOrEqual(2);
  });
});
