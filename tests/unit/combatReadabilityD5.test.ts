import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createArenaAudioBridge } from '../../src/audio/ArenaAudioBridge';
import { createArenaSimulation } from '../../src/core/ArenaSimulation';
import { PARRY_WINDOW_SEC } from '../../src/core/combat/ParryAndFocusSystem';
import {
  type EncounterProfile,
  parseBowsConfig,
  parseCrowsConfig,
} from '../../src/core/schemas/gameDataSchemas';
import bowsRaw from '../../src/data/bows.json';
import crowsRaw from '../../src/data/crows.json';
import { FUNERAL_VISUAL_POOL_SIZE } from '../../src/render/ArenaController';
import {
  CROW_TELEGRAPH_LINE_LENGTH_M,
  PARRY_SEAL_INNER_RATIO,
  computeCrowReadabilityFeedback,
  createCrowRig,
} from '../../src/render/CrowRig';
import type { SpriteAtlasLoader } from '../../src/render/SpriteAtlasLoader';

const bowsConfig = parseBowsConfig(bowsRaw);
const crowsConfig = parseCrowsConfig(crowsRaw);

function createMockAtlas(): SpriteAtlasLoader {
  return {
    createSpriteMesh: async () => {
      const geo = new THREE.PlaneGeometry(1, 1);
      const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
      return new THREE.Mesh(geo, mat);
    },
  } as unknown as SpriteAtlasLoader;
}

describe('Paket D-5: 3-Layer Readability, Sekiro Parry Seal, Cyan Shatter Glow & Funeral Vortex', () => {
  it('computes telegraph line, contracting Parry seal scale, and cyan embedded glow purely', () => {
    const t = computeCrowReadabilityFeedback({
      aiState: 'telegraph',
      inParryWindow: false,
      parryWindowRatio: 0,
      embeddedCount: 0,
      disruptorShatterReady: false,
    });
    expect(t.showTelegraphLine).toBe(true);
    expect(t.showParrySeal).toBe(false);
    expect(t.highlightEmbeddedCyan).toBe(false);

    const earlyParry = computeCrowReadabilityFeedback({
      aiState: 'diving',
      inParryWindow: true,
      parryWindowRatio: 1.0,
      embeddedCount: 0,
      disruptorShatterReady: false,
    });
    const lateParry = computeCrowReadabilityFeedback({
      aiState: 'diving',
      inParryWindow: true,
      parryWindowRatio: 0.0,
      embeddedCount: 0,
      disruptorShatterReady: false,
    });
    expect(earlyParry.showParrySeal).toBe(true);
    expect(earlyParry.parrySealScale).toBeCloseTo(1.5, 6);
    expect(lateParry.parrySealScale).toBeCloseTo(0.55, 6);
    expect(PARRY_SEAL_INNER_RATIO).toBeGreaterThanOrEqual(0.86);

    const cyan = computeCrowReadabilityFeedback({
      aiState: 'orbit',
      inParryWindow: false,
      parryWindowRatio: 0,
      embeddedCount: 1,
      disruptorShatterReady: true,
    });
    expect(cyan.highlightEmbeddedCyan).toBe(true);

    const noReady = computeCrowReadabilityFeedback({
      aiState: 'orbit',
      inParryWindow: false,
      parryWindowRatio: 0,
      embeddedCount: 2,
      disruptorShatterReady: false,
    });
    expect(noReady.highlightEmbeddedCyan).toBe(false);
  });

  it('pre-allocates telegraph line, Parry seal, and cyan glow on CrowRig with mirrored direction support', async () => {
    const rig = await createCrowRig(createMockAtlas(), { archetypeId: 'carrion' });
    const dirLine = rig.root.getObjectByName('CrowTelegraphDirLine') as THREE.Line;
    const parrySeal = rig.root.getObjectByName('CrowParrySeal') as THREE.Mesh;
    const glow = rig.root.getObjectByName('CrowEmbeddedGlow') as THREE.Mesh;

    expect(dirLine).toBeDefined();
    expect(parrySeal).toBeDefined();
    expect(glow).toBeDefined();
    expect((dirLine.material as THREE.Material).depthWrite).toBe(false);
    expect((parrySeal.material as THREE.Material).depthWrite).toBe(false);
    expect((glow.material as THREE.Material).depthWrite).toBe(false);

    // Telegraph line points toward target in both normal (-1) and mirrored D3 (+1) facings
    for (const facingX of [-1, 1] as const) {
      const targetX = facingX === -1 ? -5.0 : 5.0;
      rig.syncState(
        {
          archetypeId: 'carrion',
          x: 0,
          y: 4,
          facingX,
          aiState: 'telegraph',
          frontArmorIntact: false,
          embeddedArrows: [],
          targetWorldX: targetX,
          targetWorldY: 2,
        },
        1 / 60,
      );
      expect(dirLine.visible).toBe(true);
      const posAttr = dirLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      const worldTipX = posAttr.getX(1) * rig.root.scale.x;
      expect(Math.sign(worldTipX)).toBe(Math.sign(targetX));
      expect(Math.hypot(posAttr.getX(1), posAttr.getY(1))).toBeCloseTo(
        CROW_TELEGRAPH_LINE_LENGTH_M,
        4,
      );
    }

    // Parry seal appears on diving + inParryWindow
    rig.syncState(
      {
        archetypeId: 'carrion',
        x: 2,
        y: 3,
        facingX: -1,
        aiState: 'diving',
        frontArmorIntact: false,
        embeddedArrows: [],
        inParryWindow: true,
        parryWindowRatio: 0.75,
      },
      1 / 60,
    );
    expect(dirLine.visible).toBe(false);
    expect(parrySeal.visible).toBe(true);

    // Cyan glow lights up on pinned arrow when Disruptor is ready
    rig.syncState(
      {
        archetypeId: 'carrion',
        x: 2,
        y: 3,
        facingX: -1,
        aiState: 'orbit',
        frontArmorIntact: false,
        embeddedArrows: [
          {
            arrowId: 1,
            localOffsetX: 0,
            localOffsetY: 0,
            visualAngleRad: 0,
            material: 'steel',
          },
        ],
        disruptorShatterReady: true,
      },
      1 / 60,
    );
    expect(parrySeal.visible).toBe(false);
    expect(glow.visible).toBe(true);

    rig.dispose();
  });

  it('syncs ArenaController Parry window to PARRY_WINDOW_SEC (0.28s) and defines Funeral pool', () => {
    expect(PARRY_WINDOW_SEC).toBe(0.28);
    expect(FUNERAL_VISUAL_POOL_SIZE).toBe(3);

    const ctrlSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/render/ArenaController.ts'),
      'utf8',
    );
    expect(ctrlSrc).toContain('crow.timeToImpactSec <= PARRY_WINDOW_SEC');
    expect(ctrlSrc).not.toContain('crow.timeToImpactSec <= 0.3');

    // Regression guard: buildSimulation must only hide funeralVisualPool, never empty/dispose it
    const buildStart = ctrlSrc.indexOf('const buildSimulation =');
    const ensureCrowStart = ctrlSrc.indexOf('const ensureCrowRig =');
    const buildBody = ctrlSrc.slice(buildStart, ensureCrowStart);
    expect(buildBody).not.toContain('funeralVisualPool.length = 0');
    expect(buildBody).not.toContain('funeralRingGeo.dispose()');
    const disposeStart = ctrlSrc.indexOf('const dispose =');
    expect(ctrlSrc.slice(disposeStart)).toContain('funeralVisualPool.length = 0');
    expect(ctrlSrc.slice(disposeStart)).toContain('funeralRingGeo.dispose()');
  });

  it('plays stereo-panned chime cue once when a diving crow enters PARRY_WINDOW_SEC or showcase fires', () => {
    const bridge = createArenaAudioBridge();
    const playSpy = vi.spyOn(bridge.sfx, 'play');

    const enc: EncounterProfile = {
      nodeId: 1,
      act: 1,
      localeKey: 'node.1',
      mirrorHorizontal: false,
      maxActiveTokens: 1,
      windEnabled: false,
      fogVisibility: 1,
      interactiveHazards: [],
      waves: [
        {
          delaySec: 0,
          parryShowcase: true,
          spawns: [{ crowId: 'scout', count: 1, intervalSec: 0 }],
        },
      ],
      unlockBowId: 'hunter',
      unlockDisruptor: false,
    };

    const sim = createArenaSimulation({
      seed: 55,
      bowsConfig,
      crowsConfig,
      encounter: enc,
      hunterOrigin: { x: -5.2, y: 1.5 },
      initialOrbitGraceSec: 0,
      diveTelegraphSec: 0,
    });
    const detach = bridge.attachSimulation(sim, 1);

    for (let i = 0; i < 420; i++) {
      sim.advanceFrame(1 / 60);
      bridge.syncFrame(sim.getSnapshot(), 1 / 60);
    }

    const chimeCalls = playSpy.mock.calls.filter(([id]) => id === 'sweet_spot_chime');
    expect(chimeCalls.length).toBeGreaterThanOrEqual(1);
    detach();
    bridge.dispose();
  });

  it('keeps CrowRig syncState allocation-free and contains zero enemy health bars', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/render/CrowRig.ts'),
      'utf8',
    );
    const syncStart = src.indexOf('const syncState =');
    const disposeStart = src.indexOf('const dispose =');
    expect(syncStart).toBeGreaterThan(0);
    expect(disposeStart).toBeGreaterThan(syncStart);
    const syncBody = src.slice(syncStart, disposeStart);
    expect(syncBody).not.toContain('new THREE.');
    expect(src.toLowerCase()).not.toContain('healthbar');
    expect(src.toLowerCase()).not.toContain('hpbar');
  });
});
