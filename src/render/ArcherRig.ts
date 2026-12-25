import * as THREE from 'three';
import type { BowId } from '../core/schemas/gameDataSchemas';
import type { SpriteAtlasLoader } from './SpriteAtlasLoader';
import { RENDER_ORDER } from './dioramaConstants';

export const ARCHER_AIM_HINT_MAX_LENGTH = 1.2;
export const ARCHER_AIM_HINT_SEGMENTS = 6;
export const ARCHER_AIM_HINT_CURVE_EXAGGERATION = 2.6;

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
  bowScale: 0.85,
});

const CHARCOAL_WEAK_HEX = 0x6b6b70;
const OLD_GOLD_HEX = 0xc9a45c;
const INK_BLACK_HEX = 0x0e0e10;

export interface ArcherAimState {
  aimAngleRad: number;
  drawRatio: number;
  drawFrameIndex: 0 | 1 | 2 | 3;
  sweetSpotActive: boolean;
  tremorAngleRad: number;
  activeBowId?: BowId;
  nextShotMaterial?: 'steel' | 'twig' | null;
  windForce?: number;
  windSensitivity?: number;
  launchSpeed?: number;
  gravity?: number;
}

export interface BallisticAimHintInput {
  muzzleLocalX: number;
  rigScale: number;
  facingSign: 1 | -1;
  localAimAngleRad: number;
  drawRatio: number;
  launchSpeed: number;
  gravity: number;
  windForce: number;
  windSensitivity: number;
}

export function computeBallisticAimHintLocalPoints(
  input: BallisticAimHintInput,
  outPositions: Float32Array,
  segments: number = ARCHER_AIM_HINT_SEGMENTS,
): { tipLocalX: number; tipLocalY: number; worldChordLength: number } {
  const clampedDraw = Math.max(0, Math.min(1, input.drawRatio));
  const worldMaxLen = clampedDraw * ARCHER_AIM_HINT_MAX_LENGTH;
  const cosA = Math.cos(input.localAimAngleRad);
  const sinA = Math.sin(input.localAimAngleRad);
  const dirX = input.facingSign * cosA;
  const dirY = sinA;
  const v0 = Math.max(4, input.launchSpeed * Math.max(0.35, clampedDraw));
  const vx = dirX * v0;
  const vy = dirY * v0;
  const ax = input.windForce * input.windSensitivity;
  const ay = input.gravity;
  const tMax = worldMaxLen / v0;
  let lastDist = 0;

  for (let i = 0; i <= segments; i++) {
    const frac = i / segments;
    const t = frac * tMax;
    const halfT2 = 0.5 * t * t * ARCHER_AIM_HINT_CURVE_EXAGGERATION;
    let dwx = vx * t + ax * halfT2;
    let dwy = vy * t + ay * halfT2;
    let dist = Math.hypot(dwx, dwy);
    if (dist > worldMaxLen && dist > 1e-6) {
      const s = worldMaxLen / dist;
      dwx *= s;
      dwy *= s;
      dist = worldMaxLen;
    }
    lastDist = dist;
    const ux = dwx * input.facingSign;
    const uy = dwy;
    const dlx = (ux * cosA + uy * sinA) / input.rigScale;
    const dly = (-ux * sinA + uy * cosA) / input.rigScale;
    outPositions[i * 3] = input.muzzleLocalX + dlx;
    outPositions[i * 3 + 1] = dly;
    outPositions[i * 3 + 2] = 0.07;
  }

  return {
    tipLocalX: outPositions[segments * 3] ?? input.muzzleLocalX,
    tipLocalY: outPositions[segments * 3 + 1] ?? 0,
    worldChordLength: Math.min(worldMaxLen, lastDist),
  };
}

export interface ArcherRigOptions {
  scale?: number;
}

export interface ArcherRig {
  readonly root: THREE.Group;
  setPosition(x: number, y: number, z?: number): void;
  setFacing(facingX: 1 | -1): void;
  setAimState(state: ArcherAimState): void;
  getAimPivotWorldPosition(out: THREE.Vector3): THREE.Vector3;
  getMuzzleWorldPosition(out: THREE.Vector3): THREE.Vector3;
  update(dt: number): void;
  dispose(): void;
}

function createNockedArrowGeometry(): THREE.ShapeGeometry {
  // Crisp arrow resting on the bow: tail nock at x=0, broadhead tip at x=1.22
  const s = new THREE.Shape();
  s.moveTo(0.0, -0.022);
  s.lineTo(0.98, -0.02);
  s.lineTo(0.95, -0.085);
  s.lineTo(1.24, 0.0);
  s.lineTo(0.95, 0.085);
  s.lineTo(0.98, 0.02);
  s.lineTo(0.0, 0.022);
  s.lineTo(-0.1, 0.075);
  s.lineTo(-0.03, 0.0);
  s.lineTo(-0.1, -0.075);
  s.closePath();
  return new THREE.ShapeGeometry(s);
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

  // Soft ink contact shadow anchoring the hunter's boots to the cliff ledge
  const shadowGeo = new THREE.CircleGeometry(0.68 * scale, 20);
  const shadowMat = new THREE.MeshBasicMaterial({
    color: INK_BLACK_HEX,
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
  });
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  contactShadow.name = 'ArcherContactShadow';
  contactShadow.scale.set(1.15, 0.22, 1);
  contactShadow.position.set(0.02, 0.02, -0.02);
  contactShadow.renderOrder = RENDER_ORDER.PLATFORM_AND_PROPS + 4;
  root.add(contactShadow);

  // archer.png sprites are drawn facing LEFT (-X) in texture space.
  // Mirroring bodyScaleGroup by -scale on X makes facingX=+1 genuinely face RIGHT (+X)
  // matching Unity SampleScene's Archer Body localScale=(-0.7, 0.7, 0.7).
  const bodyScaleGroup = new THREE.Group();
  bodyScaleGroup.name = 'ArcherBodyScaleGroup';
  bodyScaleGroup.scale.set(-scale, scale, 1);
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
    atlas.createSpriteMesh('archer', 'Archer_0', {
      scale: 1,
      zOffset: 0.03,
      trackForDispose: false,
    }),
    atlas.createSpriteMesh('archer', 'Archer_1', {
      scale: 1,
      zOffset: 0.01,
      trackForDispose: false,
    }),
    atlas.createSpriteMesh('archer', 'Archer_2', {
      scale: 1,
      zOffset: 0.0,
      trackForDispose: false,
    }),
    atlas.createSpriteMesh('archer', 'Archer_3', {
      scale: 1,
      zOffset: 0.02,
      trackForDispose: false,
    }),
    atlas.createSpriteMesh('archer', 'Archer_4', {
      scale: 1,
      zOffset: 0.05,
      trackForDispose: false,
    }),
    atlas.createSpriteMesh('bow-frames', 'Bow frames_0', {
      scale: 1,
      zOffset: 0.06,
      trackForDispose: false,
    }),
    atlas.createSpriteMesh('bow-frames', 'Bow frames_1', {
      scale: 1,
      zOffset: 0.06,
      trackForDispose: false,
    }),
    atlas.createSpriteMesh('bow-frames', 'Bow frames_2', {
      scale: 1,
      zOffset: 0.06,
      trackForDispose: false,
    }),
    atlas.createSpriteMesh('bow-frames', 'Bow frames_3', {
      scale: 1,
      zOffset: 0.06,
      trackForDispose: false,
    }),
  ]);

  // Exact SampleScene.unity body hierarchy:
  // Archer_2 (legs) -> Archer_3 (torso) -> Archer_1 (head) -> Archer_0 (cloak/hat)
  legs2.position.set(
    ARCHER_UNITY_HIERARCHY.archer2Legs.x,
    ARCHER_UNITY_HIERARCHY.archer2Legs.y,
    0.0,
  );
  legs2.renderOrder = RENDER_ORDER.ACTORS;
  bodyScaleGroup.add(legs2);

  torso3.position.set(
    ARCHER_UNITY_HIERARCHY.archer3Torso.x,
    ARCHER_UNITY_HIERARCHY.archer3Torso.y,
    0.02,
  );
  torso3.renderOrder = RENDER_ORDER.ACTORS;
  legs2.add(torso3);

  head1.position.set(
    ARCHER_UNITY_HIERARCHY.archer1Head.x,
    ARCHER_UNITY_HIERARCHY.archer1Head.y,
    -0.01,
  );
  head1.rotation.z = ARCHER_UNITY_HIERARCHY.archer1Head.rotZRad;
  head1.renderOrder = RENDER_ORDER.ACTORS + 1;
  torso3.add(head1);

  cloak0.position.set(
    ARCHER_UNITY_HIERARCHY.archer0Cloak.x,
    ARCHER_UNITY_HIERARCHY.archer0Cloak.y,
    0.02,
  );
  cloak0.rotation.z = ARCHER_UNITY_HIERARCHY.archer0Cloak.rotZRad;
  cloak0.renderOrder = RENDER_ORDER.ACTORS + 1;
  head1.add(cloak0);

  // Keep aimPivot directly under root with POSITIVE (+scale, +scale, 1)
  // so +X always points forward toward targets when facingX=+1 and mirrors cleanly on facingX=-1.
  const baseShoulderX =
    -(ARCHER_UNITY_HIERARCHY.archer3Torso.x +
      ARCHER_UNITY_HIERARCHY.archer4AimArm.x) *
    scale;
  const baseShoulderY =
    (ARCHER_UNITY_HIERARCHY.archer3Torso.y +
      ARCHER_UNITY_HIERARCHY.archer4AimArm.y) *
    scale;

  const aimPivot = new THREE.Group();
  aimPivot.name = 'ArcherAimPivot';
  aimPivot.scale.set(scale, scale, 1);
  aimPivot.position.set(baseShoulderX, baseShoulderY, 0.06);
  root.add(aimPivot);

  // Archer_4 pivot is top-right shoulder and extends down-left (-135°).
  // Mirroring X (-scale) points it down-right (-45°), and rotating +45° (+PI/4)
  // aligns the forearm & hand directly along +X (0 rad) onto the bow grip.
  aimArm4.position.set(0, 0, 0.01);
  aimArm4.scale.set(
    -ARCHER_UNITY_HIERARCHY.archer4AimArm.scale,
    ARCHER_UNITY_HIERARCHY.archer4AimArm.scale,
    1,
  );
  aimArm4.rotation.z = Math.PI / 4;
  aimArm4.renderOrder = RENDER_ORDER.ACTORS + 1;
  aimPivot.add(aimArm4);

  const bowMeshes: readonly [
    THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>,
    THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>,
    THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>,
    THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>,
  ] = [bow0, bow1, bow2, bow3];

  const bowScale = ARCHER_UNITY_HIERARCHY.bowScale;
  for (let i = 0; i < bowMeshes.length; i++) {
    const mesh = bowMeshes[i]!;
    mesh.scale.set(bowScale, bowScale, 1);
    mesh.position.set(0.98 - 1.48 * bowScale, -1.28 * bowScale, 0.04);
    mesh.visible = i === 0;
    mesh.renderOrder = RENDER_ORDER.ACTORS + 2;
    aimPivot.add(mesh);
  }

  // Dynamic 3-point bowstring (shown softly only while drawing so rest frame matches baked bow art)
  const bowTipX = 0.62;
  const bowTipY = 0.86;
  const stringRestX = 0.56;
  const bowstringPositions = new Float32Array([
    bowTipX,
    bowTipY,
    0.052,
    stringRestX,
    0,
    0.052,
    bowTipX,
    -bowTipY,
    0.052,
  ]);
  const bowstringGeo = new THREE.BufferGeometry();
  bowstringGeo.setAttribute(
    'position',
    new THREE.BufferAttribute(bowstringPositions, 3),
  );
  const bowstringMat = new THREE.LineBasicMaterial({
    color: INK_BLACK_HEX,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const bowstringLine = new THREE.Line(bowstringGeo, bowstringMat);
  bowstringLine.name = 'ArcherBowstring';
  bowstringLine.visible = false;
  bowstringLine.renderOrder = RENDER_ORDER.ACTORS + 2;
  aimPivot.add(bowstringLine);

  // Live Diegetic Nocked Arrow (transparent: true keeps it in the RENDER_ORDER pass above sky/platform)
  const nockedArrowGeo = createNockedArrowGeometry();
  const nockedArrowMat = new THREE.MeshBasicMaterial({
    color: INK_BLACK_HEX,
    transparent: true,
    opacity: 1,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const nockedArrowMesh = new THREE.Mesh(nockedArrowGeo, nockedArrowMat);
  nockedArrowMesh.name = 'ArcherNockedArrow';
  nockedArrowMesh.position.set(stringRestX, 0, 0.058);
  nockedArrowMesh.renderOrder = RENDER_ORDER.ACTORS + 2;
  aimPivot.add(nockedArrowMesh);

  // Sweet Spot gold tip glint on the nocked arrowhead
  const glintShape = new THREE.Shape();
  glintShape.moveTo(0, 0.22);
  glintShape.lineTo(0.06, 0.06);
  glintShape.lineTo(0.24, 0);
  glintShape.lineTo(0.06, -0.06);
  glintShape.lineTo(0, -0.22);
  glintShape.lineTo(-0.06, -0.06);
  glintShape.lineTo(-0.24, 0);
  glintShape.lineTo(-0.06, 0.06);
  glintShape.closePath();

  const sweetGlintGeo = new THREE.ShapeGeometry(glintShape);
  const sweetGlintMat = new THREE.MeshBasicMaterial({
    color: OLD_GOLD_HEX,
    transparent: true,
    opacity: 0.96,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const sweetGlintMesh = new THREE.Mesh(sweetGlintGeo, sweetGlintMat);
  sweetGlintMesh.name = 'ArcherSweetSpotGlint';
  sweetGlintMesh.visible = false;
  sweetGlintMesh.position.set(1.24, 0, 0.065);
  sweetGlintMesh.renderOrder = RENDER_ORDER.ACTORS + 3;
  nockedArrowMesh.add(sweetGlintMesh);

  // Exact muzzle anchor at the bow's front arrow rest
  const muzzleAnchor = new THREE.Object3D();
  muzzleAnchor.name = 'ArcherMuzzleAnchor';
  muzzleAnchor.position.set(1.22, 0, 0.06);
  aimPivot.add(muzzleAnchor);

  // Diegetic curved ballistic aim hint clamped strictly <= 1.2m in world space (zero-GC)
  const hintPositions = new Float32Array((ARCHER_AIM_HINT_SEGMENTS + 1) * 3);
  for (let i = 0; i <= ARCHER_AIM_HINT_SEGMENTS; i++) {
    hintPositions[i * 3] = muzzleAnchor.position.x;
    hintPositions[i * 3 + 1] = 0;
    hintPositions[i * 3 + 2] = 0.07;
  }
  const hintGeometry = new THREE.BufferGeometry();
  hintGeometry.setAttribute(
    'position',
    new THREE.BufferAttribute(hintPositions, 3),
  );
  const hintMaterial = new THREE.LineBasicMaterial({
    color: INK_BLACK_HEX,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  const aimHintLine = new THREE.Line(hintGeometry, hintMaterial);
  aimHintLine.name = 'ArcherAimHintLine';
  aimHintLine.visible = false;
  aimHintLine.renderOrder = RENDER_ORDER.ACTORS + 3;
  aimPivot.add(aimHintLine);

  const tipGeometry = new THREE.CircleGeometry(0.075, 10);
  const tipMaterial = new THREE.MeshBasicMaterial({
    color: OLD_GOLD_HEX,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  const aimHintTip = new THREE.Mesh(tipGeometry, tipMaterial);
  aimHintTip.name = 'ArcherAimHintTip';
  aimHintTip.visible = false;
  aimHintTip.renderOrder = RENDER_ORDER.ACTORS + 3;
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

    aimPivot.rotation.z = state.aimAngleRad + state.tremorAngleRad * facingSign;

    for (let i = 0; i < bowMeshes.length; i++) {
      bowMeshes[i]!.visible = i === state.drawFrameIndex;
    }

    const clampedDraw = Math.max(0, Math.min(1, state.drawRatio));
    const pullDist = clampedDraw * 0.62;
    const nockX = stringRestX - pullDist;

    // Update dynamic bowstring bend (only visible while drawing to avoid clashing with baked rest string)
    const strAttr = bowstringGeo.getAttribute('position') as THREE.BufferAttribute;
    const tipBendX = bowTipX - clampedDraw * 0.14;
    strAttr.setXYZ(0, tipBendX, bowTipY, 0.052);
    strAttr.setXYZ(1, nockX, 0, 0.052);
    strAttr.setXYZ(2, tipBendX, -bowTipY, 0.052);
    strAttr.needsUpdate = true;
    bowstringLine.visible = clampedDraw > 0.04;
    bowstringMat.opacity = state.sweetSpotActive ? 0.92 : Math.min(0.75, clampedDraw * 0.85);
    bowstringMat.color.setHex(
      state.sweetSpotActive ? OLD_GOLD_HEX : INK_BLACK_HEX,
    );

    // Update diegetic nocked arrow visibility, material & bow weight silhouette
    const material = state.nextShotMaterial === undefined ? 'steel' : state.nextShotMaterial;
    if (material === null) {
      nockedArrowMesh.visible = false;
    } else {
      nockedArrowMesh.visible = true;
      nockedArrowMesh.position.set(nockX, 0, 0.058);

      const bowId = state.activeBowId ?? 'hunter';
      const thickness =
        bowId === 'bone' ? 1.38 : bowId === 'willow' ? 0.84 : 1.0;
      const lengthScale = bowId === 'bone' ? 1.12 : bowId === 'willow' ? 0.94 : 1.0;
      nockedArrowMesh.scale.set(
        lengthScale,
        material === 'twig' ? thickness * 0.85 : thickness,
        1,
      );

      nockedArrowMat.color.setHex(
        state.sweetSpotActive
          ? OLD_GOLD_HEX
          : material === 'twig'
            ? CHARCOAL_WEAK_HEX
            : INK_BLACK_HEX,
      );
      sweetGlintMesh.visible = state.sweetSpotActive;
      if (state.sweetSpotActive) {
        const pulse = 0.9 + Math.sin(breathPhaseSec * 28) * 0.25;
        sweetGlintMesh.scale.set(pulse, pulse, 1);
      }
    }

    if (clampedDraw <= 0) {
      aimHintLine.visible = false;
      aimHintTip.visible = false;
      return;
    }

    const isWeak = clampedDraw < 0.25;
    const posAttr = hintGeometry.getAttribute('position') as THREE.BufferAttribute;
    const { tipLocalX, tipLocalY } = computeBallisticAimHintLocalPoints(
      {
        muzzleLocalX: muzzleAnchor.position.x,
        rigScale: scale,
        facingSign,
        localAimAngleRad: aimPivot.rotation.z,
        drawRatio: clampedDraw,
        launchSpeed: state.launchSpeed ?? 21.5,
        gravity: state.gravity ?? -16.5,
        windForce: state.windForce ?? 0,
        windSensitivity: state.windSensitivity ?? 1.0,
      },
      hintPositions,
      ARCHER_AIM_HINT_SEGMENTS,
    );
    posAttr.needsUpdate = true;

    const lineColorHex = state.sweetSpotActive
      ? OLD_GOLD_HEX
      : isWeak
        ? CHARCOAL_WEAK_HEX
        : INK_BLACK_HEX;
    const lineOpacity = isWeak ? 0.45 : state.sweetSpotActive ? 0.98 : 0.9;
    hintMaterial.color.setHex(lineColorHex);
    hintMaterial.opacity = lineOpacity;
    tipMaterial.color.setHex(isWeak ? CHARCOAL_WEAK_HEX : OLD_GOLD_HEX);
    tipMaterial.opacity = isWeak ? 0.5 : 0.96;
    aimHintTip.scale.setScalar(state.sweetSpotActive ? 1.35 : isWeak ? 0.65 : 1.0);
    aimHintTip.position.set(tipLocalX, tipLocalY, 0.075);
    aimHintLine.visible = true;
    aimHintTip.visible = true;
  };

  const getAimPivotWorldPosition = (out: THREE.Vector3): THREE.Vector3 => {
    root.updateMatrixWorld(true);
    return aimPivot.getWorldPosition(out);
  };

  const getMuzzleWorldPosition = (out: THREE.Vector3): THREE.Vector3 => {
    root.updateMatrixWorld(true);
    return muzzleAnchor.getWorldPosition(out);
  };

  const update = (dt: number): void => {
    if (disposed || !Number.isFinite(dt) || dt <= 0) return;
    const safeDt = Math.min(dt, 0.1);
    breathPhaseSec += safeDt;
    const breathOffset = Math.sin(breathPhaseSec * 2.1) * 0.032;
    torso3.position.y = baseTorsoY + breathOffset;
    aimPivot.position.y = baseShoulderY + breathOffset * scale;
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

    shadowGeo.dispose();
    shadowMat.dispose();
    bowstringGeo.dispose();
    bowstringMat.dispose();
    nockedArrowGeo.dispose();
    nockedArrowMat.dispose();
    sweetGlintGeo.dispose();
    sweetGlintMat.dispose();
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
    getAimPivotWorldPosition,
    getMuzzleWorldPosition,
    update,
    dispose,
  };
}
