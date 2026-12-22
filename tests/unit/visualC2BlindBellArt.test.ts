import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  BLIND_BELL_PENDULUM_LENGTH,
  BLIND_BELL_PIVOT_OFFSET_Y,
  type BlindBellSnapshot,
} from '../../src/core/ai/bosses/BlindBellBoss';
import {
  BLIND_BELL_BELL_TEXTURE_PATH,
  BLIND_BELL_BODY_TEXTURE_PATH,
  createBlindBellRig,
  resolveBlindBellSpritePaths,
} from '../../src/render/BlindBellRig';
import { RENDER_ORDER } from '../../src/render/dioramaConstants';

interface AssetManifestEntry {
  id: string;
  path: string;
  bytes: number;
  sha256: string;
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ROOT_DIR = process.cwd();
const MANIFEST_PATH = path.resolve(ROOT_DIR, 'src/data/asset-manifest.json');

function makeSnapshot(
  overrides: Partial<BlindBellSnapshot> = {},
): BlindBellSnapshot {
  return {
    bossId: 'blind_bell',
    active: true,
    state: 'searching',
    phase: 1,
    hp: 420,
    maxHp: 420,
    hpRatio: 1,
    x: 4.5,
    y: 3.8,
    facingX: -1,
    bodyRadius: 1.45,
    bellX: 4.5,
    bellY: 2.44,
    bellRadius: 0.78,
    bellSwayRad: 0.24,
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
    ...overrides,
  };
}

describe('PAKET C-2: Blind Bell 2-part gothic engraving PNG rig', () => {
  it('verifies both Blind Bell PNGs exist (>10 KB, valid PNG header) and match asset-manifest.json hashes', () => {
    const manifest = JSON.parse(
      fs.readFileSync(MANIFEST_PATH, 'utf8'),
    ) as AssetManifestEntry[];
    const paths = resolveBlindBellSpritePaths();
    expect(paths.bodyPath).toBe(BLIND_BELL_BODY_TEXTURE_PATH);
    expect(paths.bellPath).toBe(BLIND_BELL_BELL_TEXTURE_PATH);

    for (const [id, assetPath] of [
      ['boss-blind-bell-body', paths.bodyPath],
      ['boss-blind-bell-bell', paths.bellPath],
    ] as const) {
      const entry = manifest.find((m) => m.id === id);
      expect(entry).toBeDefined();
      expect(entry!.path).toBe(assetPath);

      const diskPath = path.resolve(ROOT_DIR, 'public', assetPath.slice(1));
      expect(fs.existsSync(diskPath)).toBe(true);
      const buf = fs.readFileSync(diskPath);
      expect(buf.length).toBeGreaterThan(10 * 1024);
      expect(buf.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
      expect(buf.length).toBe(entry!.bytes);

      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      expect(sha256).toBe(entry!.sha256);
    }
  });

  it('preserves pendulum constants, RENDER_ORDER.ACTORS layering, and headless creation', () => {
    expect(BLIND_BELL_PIVOT_OFFSET_Y).toBe(-0.58);
    expect(BLIND_BELL_PENDULUM_LENGTH).toBe(0.78);
    expect(RENDER_ORDER.ACTORS).toBe(60);

    const rig = createBlindBellRig();
    const body = rig.root.getObjectByName('BlindBell:Body') as THREE.Mesh;
    const bellPivot = rig.root.getObjectByName(
      'BlindBell:BellPivot',
    ) as THREE.Group;
    const bell = rig.root.getObjectByName('BlindBell:Bell') as THREE.Mesh;

    expect(body).toBeDefined();
    expect(bellPivot).toBeDefined();
    expect(bell).toBeDefined();
    expect(bellPivot.position.y).toBe(BLIND_BELL_PIVOT_OFFSET_Y);
    expect(bell.renderOrder).toBe(RENDER_ORDER.ACTORS);
    expect(body.renderOrder).toBe(RENDER_ORDER.ACTORS + 1);

    rig.syncState(makeSnapshot(), 1 / 60);
    expect(rig.root.visible).toBe(true);
    rig.dispose();
  });

  it('mirrors body orientation consistently for facingX=-1/+1 and drives B-3b feedback states with zero GC', () => {
    const rig = createBlindBellRig();
    const body = rig.root.getObjectByName('BlindBell:Body') as THREE.Mesh;
    const bellPivot = rig.root.getObjectByName(
      'BlindBell:BellPivot',
    ) as THREE.Group;

    // Native PNG faces -X: world scaleX for facingX=-1 must stay positive (+1), facingX=+1 must mirror (-1)
    rig.syncState(makeSnapshot({ facingX: -1, bellSwayRad: 0.25 }), 0);
    expect(Math.sign(rig.root.scale.x * body.scale.x)).toBe(1);
    expect(bellPivot.rotation.z).toBeCloseTo(-0.25, 5);

    rig.syncState(makeSnapshot({ facingX: 1, bellSwayRad: 0.25 }), 0);
    expect(Math.sign(rig.root.scale.x * body.scale.x)).toBe(-1);
    expect(bellPivot.rotation.z).toBeCloseTo(0.25, 5);

    // Exercise all B-3b feedback modes without throwing or allocating
    rig.syncState(makeSnapshot({ isPhaseTransition: true }), 1 / 60);
    expect(rig.root.position.y).toBeGreaterThan(3.8);

    rig.triggerStunBreakFeedback();
    rig.syncState(makeSnapshot(), 1 / 60);
    expect(rig.root.position.y).toBeGreaterThan(3.8);

    rig.syncState(
      makeSnapshot({
        state: 'lightning_dive',
        isDoubleDiveChain: true,
        timeToImpactSec: 0.18,
      }),
      0.5,
    );
    const parryRing = rig.root.getObjectByName(
      'BlindBell:ParryRing',
    ) as THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
    expect(parryRing.material.opacity).toBeGreaterThan(0.9);

    rig.syncState(makeSnapshot({ isParryStaggered: true }), 1 / 60);
    expect(rig.root.position.y).toBeLessThan(3.8);

    rig.triggerResistantHitShudder();
    rig.syncState(makeSnapshot({ isDeafened: true }), 1 / 60);
    const bell = rig.root.getObjectByName('BlindBell:Bell') as THREE.Mesh<
      THREE.PlaneGeometry,
      THREE.MeshBasicMaterial
    >;
    expect(bell.material.color.getHex()).toBe(0x8be4f0);

    rig.dispose();
  });

  it('removes legacy programmer shapes and keeps syncState free of runtime Texture/Mesh/Geometry/Material allocations', () => {
    const src = fs.readFileSync(
      path.resolve(ROOT_DIR, 'src/render/BlindBellRig.ts'),
      'utf8',
    );
    expect(src).not.toContain('buildWingGeometry');
    expect(src).not.toContain('buildBellBodyGeometry');
    expect(src).not.toContain('parryStar');
    expect(src).not.toContain('blindfoldMesh');
    expect(src).not.toContain('beakShape');
    expect(src).toContain('RENDER_ORDER.ACTORS');
    expect(src).toContain('depthWrite: false');

    const syncBody = src.slice(src.indexOf('const syncState'));
    expect(syncBody).not.toContain('new THREE.Mesh');
    expect(syncBody).not.toContain('Geometry(');
    expect(syncBody).not.toContain('Material(');
    expect(syncBody).not.toContain('Texture(');
  });
});
