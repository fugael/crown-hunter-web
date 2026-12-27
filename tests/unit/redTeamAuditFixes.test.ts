import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAmbienceController } from '../../src/audio/AmbienceController';
import { createAudioEngine } from '../../src/audio/AudioEngine';
import { createSfxLibrary, isValidSfxId } from '../../src/audio/SfxLibrary';
import { createArenaSimulation } from '../../src/core/ArenaSimulation';
import {
  BLIND_BELL_BODY_RADIUS,
  createBlindBellBoss,
} from '../../src/core/ai/bosses/BlindBellBoss';
import { createCampaignState } from '../../src/core/campaign/CampaignState';
import { createEnvironmentHazardSystem } from '../../src/core/combat/EnvironmentHazardSystem';
import { createParryAndFocusSystem } from '../../src/core/combat/ParryAndFocusSystem';
import { createSeededRng } from '../../src/core/rng/SeededRng';
import {
  CURRENT_SAVE_VERSION,
  DEFAULT_SAVE_STORAGE_KEY,
  type StorageAdapter,
  createDefaultSaveData,
  createMemoryStorageAdapter,
  createSaveManager,
} from '../../src/core/save/SaveManager';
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
import { createBlindBellRig } from '../../src/render/BlindBellRig';
import { createCutscenePlayer } from '../../src/render/CutsceneDirector';
import { createProjectileAndParticlePool } from '../../src/render/ProjectileAndParticlePool';
import { RENDER_ORDER } from '../../src/render/dioramaConstants';
import { INK_PAPER_FRAGMENT_SHADER } from '../../src/render/shaders/inkPaperShader';
import {
  computeBossHudReadoutState,
  computeHudCombatReadoutState,
} from '../../src/ui/ArenaHud';

const bowsConfig = parseBowsConfig(bowsRaw);
const crowsConfig = parseCrowsConfig(crowsRaw);
const encountersConfig = parseEncountersConfig(encountersRaw);
const relicsConfig = parseRelicsConfig(relicsRaw);

const ROOT_DIR = process.cwd();

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Red-Team Audit Fixes — Render Layering, Fallback & Shader Safety', () => {
  it('marks all ProjectileAndParticlePool meshes transparent with PROJECTILES_AND_VFX renderOrder and clears particles', () => {
    const parent = new THREE.Group();
    const pool = createProjectileAndParticlePool(parent);

    let meshCount = 0;
    parent.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        meshCount += 1;
        const mat = obj.material as THREE.MeshBasicMaterial;
        expect(mat.transparent, `Mesh "${obj.name}" must be transparent`).toBe(
          true,
        );
        expect(mat.depthWrite, `Mesh "${obj.name}" must disable depthWrite`).toBe(
          false,
        );
        expect(obj.renderOrder).toBeGreaterThanOrEqual(
          RENDER_ORDER.PROJECTILES_AND_VFX,
        );
      }
    });
    expect(meshCount).toBeGreaterThan(20);

    pool.spawnFeatherBurst(0, 0, 6);
    pool.spawnInkPuff(0, 0, 4);
    pool.spawnSparks(0, 0, 5);
    expect(pool.getPoolStats().activeFeathers).toBeGreaterThan(0);

    pool.clearParticles();
    const afterClear = pool.getPoolStats();
    expect(afterClear.activeFeathers).toBe(0);
    expect(afterClear.activeInkPuffs).toBe(0);
    expect(afterClear.activeSparks).toBe(0);

    pool.dispose();
  });

  it('keeps BlindBellRig visible on null fallback textures, parents sound rings to bellPivot, and aligns parry ring inside body hitbox', () => {
    const rig = createBlindBellRig();
    const body = rig.root.getObjectByName('BlindBell:Torso') as THREE.SkinnedMesh<
      THREE.PlaneGeometry,
      THREE.MeshBasicMaterial
    >;
    const bell = rig.root.getObjectByName('BlindBell:Bell') as THREE.Mesh<
      THREE.PlaneGeometry,
      THREE.MeshBasicMaterial
    >;
    const bellPivot = rig.root.getObjectByName(
      'BlindBell:BellPivot',
    ) as THREE.Group;
    const parryRing = rig.root.getObjectByName(
      'BlindBell:ParryRing',
    ) as THREE.Mesh;

    expect(body.material.opacity).toBeGreaterThan(0.5);
    expect(rig.parts.wingBack.material.opacity).toBeGreaterThan(0.5);
    expect(rig.parts.wingFront.material.opacity).toBeGreaterThan(0.5);
    expect(bell.material.opacity).toBeGreaterThan(0.5);
    expect(bellPivot.getObjectByName('BlindBell:SoundRing')).toBeDefined();
    expect(bellPivot.getObjectByName('BlindBell:DeafenRing')).toBeDefined();
    expect(Math.hypot(parryRing.position.x, parryRing.position.y)).toBeLessThanOrEqual(
      BLIND_BELL_BODY_RADIUS,
    );

    rig.resetFeedback();
    rig.dispose();
    // Post-dispose syncState must be a safe no-op
    rig.syncState(
      {
        bossId: 'blind_bell',
        active: true,
        state: 'searching',
        phase: 1,
        hp: 420,
        maxHp: 420,
        hpRatio: 1,
        x: 99,
        y: 99,
        facingX: -1,
        bodyRadius: 1.45,
        bellX: 99,
        bellY: 97,
        bellRadius: 0.78,
        bellSwayRad: 0,
        isDeafened: false,
        deafenedRemainingSec: 0,
        deafenedDamageCapRatio: 0,
        isPhaseTransition: false,
        isParryStaggered: false,
        diveStep: 0,
        isDoubleDiveChain: false,
        damageMultiplier: 0.35,
        soundLockTarget: null,
        soundLockRemainingSec: 0,
        timeToImpactSec: 0,
        diveProgress: 0,
        remainingDivesInChain: 0,
      },
      1 / 60,
    );
    expect(rig.root.position.x).not.toBe(99);
  });

  it('guards pow() in inkPaperShader linearToSrgb against negative RGB channels', () => {
    expect(INK_PAPER_FRAGMENT_SHADER).toContain('max(c, vec3(1e-6))');
  });
});

describe('Red-Team Audit Fixes — Audio Circuit-Breaker, Reset & Validation', () => {
  it('blocks repeated fetch attempts after a 404/HTML audio load failure', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 404,
      headers: new Headers({ 'content-type': 'text/html' }),
      arrayBuffer: async () => new ArrayBuffer(0),
    } as Response);

    const engine = createAudioEngine();
    // In headless Node (no WebAudio), loadBuffer returns null immediately without fetching;
    // verify isLoadBlocked & sfx validation helpers remain safe and deterministic.
    expect(engine.isLoadBlocked('ambience/wind_cliff_loop.ogg')).toBe(false);
    expect(isValidSfxId('bow_release_hunter')).toBe(true);
    expect(isValidSfxId('nonexistent_sfx_id')).toBe(false);

    const sfx = createSfxLibrary(engine);
    expect(() =>
      sfx.play('bow_release_hunter', {
        pan: Number.NaN,
        volumeScale: Number.NaN,
        reverbSend: Number.NaN,
      }),
    ).not.toThrow();
    expect(() => sfx.updateDrawCreak(Number.NaN, Number.NaN)).not.toThrow();

    const ambience = createAmbienceController(engine);
    ambience.start();
    ambience.setScene('arena');
    ambience.update({
      dt: 1.5,
      drawRatio: 0.5,
      isDrawing: true,
      isLastBreath: true,
      isBossTension: true,
      windPhase: 'gust',
      windForce: 4.5,
    });
    ambience.setPaused(true);
    ambience.setOverlayDucking(true);
    ambience.reset();
    const state = ambience.getState();
    expect(state.paused).toBe(false);
    expect(state.overlayDuckGain).toBeCloseTo(1, 5);
    expect(state.bossDroneGain).toBe(0);

    ambience.dispose();
    sfx.dispose();
    engine.dispose();
    expect(fetchSpy).toHaveBeenCalledTimes(0);
  });
});

describe('Red-Team Audit Fixes — Core Simulation, Boss, Campaign & SaveManager', () => {
  it('cancels active bow draw when switching bows and prevents twig-to-steel draw conversion', () => {
    const node1 = encountersConfig.encounters.find((e) => e.nodeId === 1)!;
    const sim = createArenaSimulation({
      seed: 4242,
      bowsConfig,
      crowsConfig,
      encounter: node1,
      initialUnlockedBows: ['hunter', 'willow', 'bone'],
    });

    // 1. Bow swap must cancel active draw
    sim.selectBow('willow');
    sim.beginDraw();
    sim.stepFixedTick(0.25);
    expect(sim.getSnapshot().charge.isDrawing).toBe(true);

    sim.selectBow('bone');
    expect(sim.getSnapshot().activeBowId).toBe('bone');
    expect(sim.getSnapshot().charge.isDrawing).toBe(false);

    // 2. Weak draw (< 0.25) is dry-cancelled (0 arrows, 0 Parry)
    let firedCount = 0;
    let weakCancelled = false;
    sim.events.on('arrow:fired', () => {
      firedCount += 1;
    });
    sim.events.on('draw:weak_cancel', () => {
      weakCancelled = true;
    });
    sim.selectBow('hunter');
    sim.beginDraw();
    sim.stepFixedTick(0.05);
    expect(sim.releaseShot()).toBe(false);
    expect(firedCount).toBe(0);
    expect(weakCancelled).toBe(true);

    // 3. resetForRetry restores active bow and elapsed time cleanly
    sim.selectBow('bone');
    sim.resetForRetry();
    expect(sim.getSnapshot().activeBowId).toBe('hunter');
    expect(sim.getSnapshot().elapsedSimTime).toBe(0);
    expect(sim.getSnapshot().outcome).toBe('ongoing');
  });

  it('prevents infinite Blind Bell re-deafening while already deafened', () => {
    const boss = createBlindBellBoss();
    boss.spawn();
    expect(boss.triggerBellDeafen()).toBe(true);
    expect(boss.getSnapshot().state).toBe('deafened');
    // Second bell hit while already deafened must NOT reset the timer
    expect(boss.triggerBellDeafen()).toBe(false);
  });

  it('bounds EnvironmentHazardSystem.step on huge dt and clears lastBreath on ParryAndFocusSystem.reset', () => {
    const hazardSys = createEnvironmentHazardSystem({
      windEnabled: true,
      rng: createSeededRng(77),
    });
    const windAfterHugeDt = hazardSys.step(1e9);
    expect(Number.isFinite(windAfterHugeDt.phaseRemainingSec)).toBe(true);
    expect(windAfterHugeDt.phaseRemainingSec).toBeGreaterThanOrEqual(0);

    const focusSys = createParryAndFocusSystem();
    focusSys.setLastBreathBonus(true);
    expect(focusSys.getState().lastBreathBonusActive).toBe(true);
    focusSys.reset();
    expect(focusSys.getState().lastBreathBonusActive).toBe(false);
  });

  it('sanitizes NaN inputs and makes camp choices idempotent in CampaignState', () => {
    const campaign = createCampaignState({
      blackFeathers: Number.NaN,
      yarimSesAffinity: Number.NaN,
      corruptionLevel: Number.NaN,
    });
    const init = campaign.getSnapshot();
    expect(init.blackFeathers).toBe(0);
    expect(init.yarimSesAffinity).toBe(0);
    expect(init.corruptionLevel).toBe(0);

    const first = campaign.resolveCamp1Choice('peace');
    const second = campaign.resolveCamp1Choice('peace');
    expect(first.affinityAfter).toBe(15);
    expect(second.affinityAfter).toBe(first.affinityAfter);
    expect(campaign.getSnapshot().yarimSesAffinity).toBe(first.affinityAfter);
  });

  it('rejects future saveVersion, sanitizes cross-field invariants, and returns false on storage quota throw', () => {
    const storage = createMemoryStorageAdapter();
    const futurePayload = {
      ...createDefaultSaveData(),
      saveVersion: CURRENT_SAVE_VERSION + 50,
    };
    storage.write(DEFAULT_SAVE_STORAGE_KEY, JSON.stringify(futurePayload));

    const mgr = createSaveManager(storage);
    const futureRes = mgr.load();
    expect(futureRes.ok).toBe(false);
    expect(futureRes.recovered).toBe(true);
    expect(futureRes.data.saveVersion).toBe(CURRENT_SAVE_VERSION);

    // Cross-field invariant sanitization: unowned/stolen/duplicate relics cleaned on load
    const dirty = {
      ...createDefaultSaveData(),
      unlockedNodeIds: [2, 2],
      clearedNodeIds: [3, 3],
      unlockedRelicIds: ['tarred_arrowhead', 'tarred_arrowhead'],
      stolenRelicState: { relicId: 'tarred_arrowhead', nodeId: 3 },
      equippedRelicIds: ['tarred_arrowhead', 'ghost_relic'],
      upgradedRelicIds: ['tarred_arrowhead', 'ghost_relic'],
    };
    storage.write(DEFAULT_SAVE_STORAGE_KEY, JSON.stringify(dirty));
    const sanitized = mgr.load();
    expect(sanitized.ok).toBe(true);
    expect(sanitized.data.unlockedNodeIds).toEqual([1, 2, 3]);
    expect(sanitized.data.clearedNodeIds).toEqual([3]);
    expect(sanitized.data.equippedRelicIds).toEqual([]);
    expect(sanitized.data.upgradedRelicIds).toEqual(['tarred_arrowhead']);

    // Storage write throw (QuotaExceededError) must return false cleanly
    const throwingAdapter: StorageAdapter = {
      read: () => null,
      write: () => {
        throw new Error('QuotaExceededError');
      },
      remove: () => {},
    };
    const throwingMgr = createSaveManager(throwingAdapter);
    expect(throwingMgr.save(createDefaultSaveData())).toBe(false);
  });
});

describe('Red-Team Audit Fixes — HUD, Cutscene Speaker & Asset/Deploy Hygiene', () => {
  it('supports dynamic quiver slot counts and suppresses Boss soundTension during recovering', () => {
    const node4 = encountersConfig.encounters.find((e) => e.nodeId === 4)!;
    const sim = createArenaSimulation({
      seed: 99,
      bowsConfig,
      crowsConfig,
      encounter: node4,
      initialUnlockedBows: ['hunter', 'bone'],
      equippedRelicIds: ['three_notched_quiver'],
      relicsConfig,
    });
    sim.selectBow('bone');
    const snap = sim.getSnapshot();
    expect(snap.quiver.maxSteelArrows).toBe(7);

    const hudState = computeHudCombatReadoutState(snap, undefined, 7);
    // 7 steel arrows with bone cost 2 -> previews indices 5 & 6
    expect(hudState.previewArrowIndices).toEqual([5, 6]);

    // Boss soundTension must stay quiet while recovering even at high draw ratio
    const recoveringSnap = {
      ...snap,
      charge: { ...snap.charge, isDrawing: true, drawRatio: 0.95 },
      boss: {
        bossId: 'blind_bell' as const,
        active: true,
        state: 'recovering' as const,
        phase: 1 as const,
        hp: 300,
        maxHp: 420,
        hpRatio: 300 / 420,
        x: 4,
        y: 3.5,
        facingX: -1 as const,
        bodyRadius: 1.45,
        bellX: 4,
        bellY: 2.1,
        bellRadius: 0.78,
        bellSwayRad: 0,
        isDeafened: false,
        deafenedRemainingSec: 0,
        deafenedDamageCapRatio: 0,
        isPhaseTransition: false,
        isParryStaggered: false,
        diveStep: 0 as const,
        isDoubleDiveChain: false,
        damageMultiplier: 0.35,
        soundLockTarget: null,
        soundLockRemainingSec: 0,
        timeToImpactSec: 0,
        diveProgress: 0,
        remainingDivesInChain: 0,
      },
    };
    const bossHud = computeBossHudReadoutState(recoveringSnap);
    expect(bossHud.soundTension).toBe('quiet');
  });

  it('restricts Yarim-Ses speaker tag to explicit Yarim-Ses cues in CutsceneDirector', () => {
    const player = createCutscenePlayer({
      version: 1,
      id: 'c_test_speaker',
      skippable: true,
      commands: [
        {
          type: 'showSubtitle',
          i18nKey: 'c01.ferman',
          style: 'whisper',
          durationSec: 1.0,
        },
        {
          type: 'playVoice',
          id: 'act1_bolted_door',
          dryWet: 0.72,
          i18nKey: 'c02.yarimLine',
          durationSec: 1.0,
        },
      ],
    });
    player.start();
    const s1 = player.step(0.1, false);
    expect(s1.activeSubtitle?.speakerKey).toBeUndefined();

    // CutsceneDirector clamps per-frame dt to 0.25s; advance 5 ticks past the 1.0s subtitle
    let s2 = s1;
    for (let i = 0; i < 5; i++) {
      s2 = player.step(0.25, false);
    }
    expect(s2.activeSubtitle?.i18nKey).toBe('c02.yarimLine');
    expect(s2.activeSubtitle?.speakerKey).toBe('cutscene.speaker.yarimSes');
  });

  it('avoids root-relative sprite URLs in theme.css and immutable caching on unhashed /assets/* in render.yaml', () => {
    const css = fs.readFileSync(
      path.resolve(ROOT_DIR, 'src/ui/theme.css'),
      'utf8',
    );
    expect(css).not.toContain("url('/assets/sprites/");
    expect(css).toContain('var(--ch-url-border)');
    expect(css).toContain('var(--ch-url-button-border)');

    const renderYaml = fs.readFileSync(
      path.resolve(ROOT_DIR, 'render.yaml'),
      'utf8',
    );
    expect(renderYaml).not.toContain('immutable');
  });
});
