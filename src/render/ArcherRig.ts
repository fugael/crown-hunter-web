import * as THREE from 'three';
import type { SpriteAtlasLoader } from './SpriteAtlasLoader';

export const ARCHER_AIM_HINT_MAX_LENGTH = 1.2;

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
  update(dt: number): void;
  dispose(): void;
}

export async function createArcherRig(
  atlas: SpriteAtlasLoader,
  options: ArcherRigOptions = {},
): Promise<ArcherRig> {
  const scale = options.scale ?? 1;
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new Error(`ArcherRig scale must be positive finite, got ${scale}.`);
  }

  const root = new THREE.Group();
  root.name = 'ArcherRig';

  const bodyGroup = new THREE.Group();
  bodyGroup.name = 'ArcherBodyGroup';
  root.add(bodyGroup);

  const aimPivot = new THREE.Group();
  aimPivot.name = 'ArcherAimPivot';
  aimPivot.position.set(0.18 * scale, 0.72 * scale, 0.04);
  root.add(aimPivot);

  const [
    body0,
    body1,
    body2,
    body3,
    aimArm,
    bow0,
    bow1,
    bow2,
    bow3,
  ] = await Promise.all([
    atlas.createSpriteMesh('archer', 'Archer_0', { scale, zOffset: 0.0 }),
    atlas.createSpriteMesh('archer', 'Archer_1', { scale, zOffset: 0.01 }),
    atlas.createSpriteMesh('archer', 'Archer_2', { scale, zOffset: 0.02 }),
    atlas.createSpriteMesh('archer', 'Archer_3', { scale, zOffset: 0.03 }),
    atlas.createSpriteMesh('archer', 'Archer_4', { scale, zOffset: 0.01 }),
    atlas.createSpriteMesh('bow-frames', 'Bow frames_0', { scale, zOffset: 0.02 }),
    atlas.createSpriteMesh('bow-frames', 'Bow frames_1', { scale, zOffset: 0.02 }),
    atlas.createSpriteMesh('bow-frames', 'Bow frames_2', { scale, zOffset: 0.02 }),
    atlas.createSpriteMesh('bow-frames', 'Bow frames_3', { scale, zOffset: 0.02 }),
  ]);

  // Layered body/cloak/hat assembly (no z-fighting)
  body0.position.set(-0.08 * scale, 0.25 * scale, 0.0);
  body1.position.set(0.0 * scale, 0.52 * scale, 0.01);
  body2.position.set(0.0 * scale, 0.0 * scale, 0.02);
  body3.position.set(0.02 * scale, 0.92 * scale, 0.03);
  bodyGroup.add(body0, body1, body2, body3);

  // Aim arm + 4 pre-created bow frame meshes (zero runtime allocations)
  aimPivot.add(aimArm);

  const bowMeshes: readonly [
    THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>,
    THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>,
    THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>,
    THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>,
  ] = [bow0, bow1, bow2, bow3];

  for (let i = 0; i < bowMeshes.length; i++) {
    const mesh = bowMeshes[i]!;
    mesh.position.set(0.28 * scale, -0.35 * scale, 0.02);
    mesh.visible = i === 0;
    aimPivot.add(mesh);
  }

  // Diegetic 1.2m max aim hint line
  const hintPositions = new Float32Array([0, 0, 0.05, 0, 0, 0.05]);
  const hintGeometry = new THREE.BufferGeometry();
  hintGeometry.setAttribute(
    'position',
    new THREE.BufferAttribute(hintPositions, 3),
  );
  const hintMaterial = new THREE.LineBasicMaterial({
    color: PAPER_WHITE_HEX,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  const aimHintLine = new THREE.Line(hintGeometry, hintMaterial);
  aimHintLine.name = 'ArcherAimHintLine';
  aimHintLine.visible = false;
  aimPivot.add(aimHintLine);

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
      return;
    }

    const hintLength = clampedDraw * ARCHER_AIM_HINT_MAX_LENGTH;
    const posAttr = hintGeometry.getAttribute('position') as THREE.BufferAttribute;
    posAttr.setXYZ(1, hintLength, 0, 0.05);
    posAttr.needsUpdate = true;
    hintMaterial.color.setHex(state.sweetSpotActive ? OLD_GOLD_HEX : PAPER_WHITE_HEX);
    aimHintLine.visible = true;
  };

  const update = (dt: number): void => {
    if (disposed || !Number.isFinite(dt) || dt <= 0) return;
    breathPhaseSec += dt;
    bodyGroup.position.y = Math.sin(breathPhaseSec * 2.1) * 0.025 * scale;
    body0.rotation.z = Math.sin(breathPhaseSec * 1.45) * 0.03;
    root.scale.x = facingSign;
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;

    const meshes = [body0, body1, body2, body3, aimArm, bow0, bow1, bow2, bow3];
    for (const mesh of meshes) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }

    hintGeometry.dispose();
    hintMaterial.dispose();
    root.clear();
  };

  return {
    root,
    setPosition,
    setFacing,
    setAimState,
    update,
    dispose,
  };
}
