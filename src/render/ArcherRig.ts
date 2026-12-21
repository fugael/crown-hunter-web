import * as THREE from 'three';
import type { SpriteAtlasLoader } from './SpriteAtlasLoader';

export const ARCHER_AIM_HINT_MAX_LENGTH = 1.2;

/**
 * Exact parent-child hierarchy extracted read-only from
 * Assets/Scenes/SampleScene.unity (Archer Body, pixelsPerUnit=100).
 */
export const ARCHER_UNITY_HIERARCHY = Object.freeze({
  archerBodyDefaultScale: 0.7,
  archer2Legs: Object.freeze({ x: 0, y: 0, sortOrder: 0 }),
  archer3Torso: Object.freeze({ x: -0.01, y: 1.766, sortOrder: 2 }),
  archer1Head: Object.freeze({
    x: 0,
    y: 0.776,
    rotZRad: 2 * Math.atan2(-0.14432284, 0.9895307),
    sortOrder: 1,
  }),
  archer0Cloak: Object.freeze({
    x: 0,
    y: 0.438,
    rotZRad: 2 * Math.atan2(-0.2434992, 0.96990114),
    sortOrder: 3,
  }),
  archer4AimArm: Object.freeze({
    x: 0.03,
    y: 0.5997143,
    scale: 1.0714284,
    sortOrder: 5,
  }),
  bowScale: 0.7,
});

const PAPER_WHITE_HEX = 0xf2efe9;
const OLD_GOLD_HEX = 0xc9a45c;

export interface ArcherAimState {
  aimAngleRad: number;
  drawRatio: number;
  drawFrameIndex: 0 | 1 | 2 | 3;
  sweetSpotActive: boolean;
  tremorAngleRad: number;
}

export interface ArcherRigOptions {
  scale?: number;
}

export interface ArcherRig {
  readonly root: THREE.Group;
  setPosition(x: number, y: number, z?: number): void;
  setFacing(facingX: 1 | -1): void;
  setAimState(state: ArcherAimState): void;
  getMuzzleWorldPosition(out: THREE.Vector3): THREE.Vector3;
  update(dt: number): void;
  dispose(): void;
}

export async function createArcherRig(
  atlas: SpriteAtlasLoader,
  options: ArcherRigOptions = {},
): Promise<ArcherRig> {
  const scale = options.scale ?? ARCHER_UNITY_HIERARCHY.archerBodyDefaultScale;
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new Error(`ArcherRig scale must be positive finite, got ${scale}.`);
  }

  const root = new THREE.Group();
  root.name = 'ArcherRig';

  const bodyScaleGroup = new THREE.Group();
  bodyScaleGroup.name = 'ArcherBodyScaleGroup';
  bodyScaleGroup.scale.set(scale, scale, 1);
  root.add(bodyScaleGroup);

  const [
    cloak0,
    head1,
    legs2,
    torso3,
    aimArm4,
    bow0,
    bow1,
    bow2,
    bow3,
  ] = await Promise.all([
    atlas.createSpriteMesh('archer', 'Archer_0', { scale: 1, zOffset: 0.03 }),
    atlas.createSpriteMesh('archer', 'Archer_1', { scale: 1, zOffset: 0.01 }),
    atlas.createSpriteMesh('archer', 'Archer_2', { scale: 1, zOffset: 0.0 }),
    atlas.createSpriteMesh('archer', 'Archer_3', { scale: 1, zOffset: 0.02 }),
    atlas.createSpriteMesh('archer', 'Archer_4', { scale: 1, zOffset: 0.05 }),
    atlas.createSpriteMesh('bow-frames', 'Bow frames_0', { scale: 1, zOffset: 0.06 }),
    atlas.createSpriteMesh('bow-frames', 'Bow frames_1', { scale: 1, zOffset: 0.06 }),
    atlas.createSpriteMesh('bow-frames', 'Bow frames_2', { scale: 1, zOffset: 0.06 }),
    atlas.createSpriteMesh('bow-frames', 'Bow frames_3', { scale: 1, zOffset: 0.06 }),
  ]);

  // Exact SampleScene.unity hierarchy:
  // Archer_2 (legs) -> Archer_3 (torso) -> Archer_1 (head) -> Archer_0 (cloak/hat)
  //                                     -> aimPivot (Archer_4 + Bow frames_0..3)
  legs2.position.set(
    ARCHER_UNITY_HIERARCHY.archer2Legs.x,
    ARCHER_UNITY_HIERARCHY.archer2Legs.y,
    0.0,
  );
  bodyScaleGroup.add(legs2);

  torso3.position.set(
    ARCHER_UNITY_HIERARCHY.archer3Torso.x,
    ARCHER_UNITY_HIERARCHY.archer3Torso.y,
    0.02,
  );
  legs2.add(torso3);

  head1.position.set(
    ARCHER_UNITY_HIERARCHY.archer1Head.x,
    ARCHER_UNITY_HIERARCHY.archer1Head.y,
    -0.01,
  );
  head1.rotation.z = ARCHER_UNITY_HIERARCHY.archer1Head.rotZRad;
  torso3.add(head1);

  cloak0.position.set(
    ARCHER_UNITY_HIERARCHY.archer0Cloak.x,
    ARCHER_UNITY_HIERARCHY.archer0Cloak.y,
    0.02,
  );
  cloak0.rotation.z = ARCHER_UNITY_HIERARCHY.archer0Cloak.rotZRad;
  head1.add(cloak0);

  const aimPivot = new THREE.Group();
  aimPivot.name = 'ArcherAimPivot';
  aimPivot.position.set(
    ARCHER_UNITY_HIERARCHY.archer4AimArm.x,
    ARCHER_UNITY_HIERARCHY.archer4AimArm.y,
    0.04,
  );
  torso3.add(aimPivot);

  aimArm4.position.set(0, 0, 0.01);
  aimArm4.scale.set(
    ARCHER_UNITY_HIERARCHY.archer4AimArm.scale,
    ARCHER_UNITY_HIERARCHY.archer4AimArm.scale,
    1,
  );
  aimPivot.add(aimArm4);

  const bowMeshes: readonly [
    THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>,
    THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>,
    THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>,
    THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>,
  ] = [bow0, bow1, bow2, bow3];

  const bowScale = 0.85;
  for (let i = 0; i < bowMeshes.length; i++) {
    const mesh = bowMeshes[i]!;
    mesh.scale.set(bowScale, bowScale, 1);
    // Align bow grip clearly in front of extended hand of Archer_4
    mesh.position.set(0.26, -1.28 * bowScale, 0.06);
    mesh.visible = i === 0;
    aimPivot.add(mesh);
  }

  // Exact muzzle anchor at bow release point
  const muzzleAnchor = new THREE.Object3D();
  muzzleAnchor.name = 'ArcherMuzzleAnchor';
  muzzleAnchor.position.set(1.25, 0, 0.07);
  aimPivot.add(muzzleAnchor);

  // Diegetic 1.2m max aim hint line in world units (compensate bodyScaleGroup.scale)
  const localHintMax = ARCHER_AIM_HINT_MAX_LENGTH / scale;
  const hintPositions = new Float32Array([
    muzzleAnchor.position.x,
    0,
    0.08,
    muzzleAnchor.position.x,
    0,
    0.08,
  ]);
  const hintGeometry = new THREE.BufferGeometry();
  hintGeometry.setAttribute(
    'position',
    new THREE.BufferAttribute(hintPositions, 3),
  );
  const hintMaterial = new THREE.LineBasicMaterial({
    color: PAPER_WHITE_HEX,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  });
  const aimHintLine = new THREE.Line(hintGeometry, hintMaterial);
  aimHintLine.name = 'ArcherAimHintLine';
  aimHintLine.visible = false;
  aimPivot.add(aimHintLine);

  const tipGeometry = new THREE.CircleGeometry(0.08, 10);
  const tipMaterial = new THREE.MeshBasicMaterial({
    color: PAPER_WHITE_HEX,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  });
  const aimHintTip = new THREE.Mesh(tipGeometry, tipMaterial);
  aimHintTip.name = 'ArcherAimHintTip';
  aimHintTip.visible = false;
  aimPivot.add(aimHintTip);

  const baseCloakRotZ = ARCHER_UNITY_HIERARCHY.archer0Cloak.rotZRad;
  const baseTorsoY = ARCHER_UNITY_HIERARCHY.archer3Torso.y;
  let breathPhaseSec = 0;
  let facingSign: 1 | -1 = 1;
  let disposed = false;

  const setPosition = (x: number, y: number, z: number = 0): void => {
    root.position.set(x, y, z);
  };

  const setFacing = (facingX: 1 | -1): void => {
    facingSign = facingX;
    root.scale.x = facingX;
  };

  const setAimState = (state: ArcherAimState): void => {
    if (disposed) return;

    aimPivot.rotation.z = state.aimAngleRad + state.tremorAngleRad;

    for (let i = 0; i < bowMeshes.length; i++) {
      bowMeshes[i]!.visible = i === state.drawFrameIndex;
    }

    const clampedDraw = Math.max(0, Math.min(1, state.drawRatio));
    if (clampedDraw <= 0) {
      aimHintLine.visible = false;
      aimHintTip.visible = false;
      return;
    }

    const hintLength = clampedDraw * localHintMax;
    const tipX = muzzleAnchor.position.x + hintLength;
    const posAttr = hintGeometry.getAttribute('position') as THREE.BufferAttribute;
    posAttr.setXYZ(1, tipX, 0, 0.08);
    posAttr.needsUpdate = true;
    const colorHex = state.sweetSpotActive ? OLD_GOLD_HEX : PAPER_WHITE_HEX;
    hintMaterial.color.setHex(colorHex);
    tipMaterial.color.setHex(colorHex);
    aimHintTip.position.set(tipX, 0, 0.085);
    aimHintLine.visible = true;
    aimHintTip.visible = true;
  };

  const getMuzzleWorldPosition = (out: THREE.Vector3): THREE.Vector3 => {
    root.updateMatrixWorld(true);
    return muzzleAnchor.getWorldPosition(out);
  };

  const update = (dt: number): void => {
    if (disposed || !Number.isFinite(dt) || dt <= 0) return;
    breathPhaseSec += dt;
    torso3.position.y = baseTorsoY + Math.sin(breathPhaseSec * 2.1) * 0.032;
    cloak0.rotation.z = baseCloakRotZ + Math.sin(breathPhaseSec * 1.45) * 0.04;
    root.scale.x = facingSign;
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;

    const meshes = [cloak0, head1, legs2, torso3, aimArm4, bow0, bow1, bow2, bow3];
    for (const mesh of meshes) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }

    hintGeometry.dispose();
    hintMaterial.dispose();
    tipGeometry.dispose();
    tipMaterial.dispose();
    root.clear();
  };

  return {
    root,
    setPosition,
    setFacing,
    setAimState,
    getMuzzleWorldPosition,
    update,
    dispose,
  };
}
