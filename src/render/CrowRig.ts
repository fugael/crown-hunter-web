import * as THREE from 'three';
import type { CrowId } from '../core/schemas/gameDataSchemas';
import type { SpriteAtlasLoader } from './SpriteAtlasLoader';
import { RENDER_ORDER } from './dioramaConstants';

export const CROW_EMBEDDED_ARROW_SLOTS = 6;
export const CROW_TELEGRAPH_LINE_LENGTH_M = 2.35;
export const PARRY_SEAL_INNER_RATIO = 0.88;

export interface CrowReadabilityFeedback {
  readonly showTelegraphLine: boolean;
  readonly showParrySeal: boolean;
  readonly parrySealScale: number;
  readonly highlightEmbeddedCyan: boolean;
}

export function computeCrowReadabilityFeedback(input: {
  aiState: CrowVisualAiState;
  inParryWindow: boolean;
  parryWindowRatio: number;
  embeddedCount: number;
  disruptorShatterReady: boolean;
}): CrowReadabilityFeedback {
  const clampedRatio = Math.max(0, Math.min(1, input.parryWindowRatio));
  const showParrySeal = input.aiState === 'diving' && input.inParryWindow;
  return {
    showTelegraphLine: input.aiState === 'telegraph',
    showParrySeal,
    parrySealScale: showParrySeal ? 0.55 + clampedRatio * 0.95 : 1.0,
    highlightEmbeddedCyan:
      input.disruptorShatterReady && input.embeddedCount >= 1,
  };
}

const HELM_TEXTURE_WIDTH = 184;
const HELM_TEXTURE_HEIGHT = 257;
const HELM_UV_BOTTOM_V = 0.44;

export interface CrowHelmTransform {
  readonly offsetX: number;
  readonly offsetY: number;
  readonly rotationZ: number;
  readonly scaleX: number;
  readonly scaleY: number;
}

export function computeCrowHelmTransform(facingX: number): CrowHelmTransform {
  const sign: 1 | -1 = facingX >= 0 ? 1 : -1;
  return {
    offsetX: sign * 1.24,
    offsetY: 1.18,
    rotationZ: sign * 0.16,
    scaleX: sign * 1.0,
    scaleY: 1.0,
  };
}

export const CROW_ARCHETYPE_SCALES: Readonly<Record<CrowId, number>> =
  Object.freeze({
    carrion: 1.0,
    scout: 0.82,
    armored: 1.22,
    shrieker: 0.95,
    thief: 0.88,
    carrier: 1.28,
  });

const PAPER_WHITE_HEX = 0xf2efe9;
const BRUSH_LIGHT_HEX = 0xb4b0a8;
const BLOOD_RED_HEX = 0xb81d24;
const ICE_CYAN_HEX = 0x29b6c9;
const OLD_GOLD_HEX = 0xc9a45c;

export type CrowVisualAiState =
  | 'orbit'
  | 'telegraph'
  | 'diving'
  | 'feint_retreat'
  | 'stunned'
  | 'silenced'
  | 'dead';

export interface CrowEmbeddedArrowVisual {
  readonly arrowId: number;
  readonly localOffsetX: number;
  readonly localOffsetY: number;
  readonly visualAngleRad: number;
  readonly material: 'steel' | 'twig';
}

export interface CrowVisualState {
  archetypeId: CrowId;
  x: number;
  y: number;
  facingX: 1 | -1;
  aiState: CrowVisualAiState;
  frontArmorIntact: boolean;
  embeddedArrows: readonly CrowEmbeddedArrowVisual[];
  vx?: number;
  vy?: number;
  inParryWindow?: boolean;
  parryWindowRatio?: number;
  targetWorldX?: number;
  targetWorldY?: number;
  disruptorShatterReady?: boolean;
}

export interface CrowRigOptions {
  archetypeId: CrowId;
  corrupted?: boolean;
  helmTexture?: THREE.Texture | null;
}

export interface CrowRig {
  readonly root: THREE.Group;
  syncState(state: CrowVisualState, dt: number): void;
  triggerHitFlash(colorHex?: number, durationSec?: number): void;
  triggerHitFlinch(knockbackStrength?: number): void;
  dispose(): void;
}

function createEmbeddedArrowShapeGeometry(): THREE.ShapeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.46, -0.025);
  shape.lineTo(0.28, -0.02);
  shape.lineTo(0.38, 0.0);
  shape.lineTo(0.28, 0.02);
  shape.lineTo(-0.46, 0.025);
  shape.lineTo(-0.54, 0.065);
  shape.lineTo(-0.48, 0.0);
  shape.lineTo(-0.54, -0.065);
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
}

export async function createCrowRig(
  atlas: SpriteAtlasLoader,
  options: CrowRigOptions,
): Promise<CrowRig> {
  const { archetypeId, corrupted = false, helmTexture = null } = options;
  const sheetName = corrupted ? 'crow-002' : 'crow-pieces';
  const wingSliceName = corrupted ? 'Crow002_1' : 'Crow Pieces_0';
  const bodySliceName = corrupted ? 'Crow002_2' : 'Crow Pieces_1';

  // Crow002_2 (corrupted Act III) is 486x415 vs Crow Pieces_1 465x233 (~1.78x taller);
  // normalize corrupted scale by 0.72 so visual silhouette matches physics hitboxRadius.
  const corruptedHeightNorm = corrupted ? 0.72 : 1.0;
  const baseScale = CROW_ARCHETYPE_SCALES[archetypeId] * 0.42 * corruptedHeightNorm;

  const root = new THREE.Group();
  root.name = `CrowRig:${archetypeId}`;

  const bodyPivot = new THREE.Group();
  bodyPivot.name = 'CrowBodyPivot';
  root.add(bodyPivot);

  const pitchGroup = new THREE.Group();
  pitchGroup.name = 'CrowPitchGroup';
  bodyPivot.add(pitchGroup);

  const [wingMesh, bodyMesh] = await Promise.all([
    atlas.createSpriteMesh(sheetName, wingSliceName, {
      scale: baseScale,
      zOffset: 0.02,
      trackForDispose: false,
    }),
    atlas.createSpriteMesh(sheetName, bodySliceName, {
      scale: archetypeId === 'scout' ? baseScale * 0.94 : baseScale,
      zOffset: 0.0,
      trackForDispose: false,
    }),
  ]);

  if (archetypeId === 'scout') {
    bodyMesh.scale.y = 0.84;
  }

  // Crow renderOrder band (64..67) sits cleanly separated from Blind Bell (60..63)
  wingMesh.position.set(0.06 * baseScale, 0.25 * baseScale, 0.02);
  bodyMesh.renderOrder = RENDER_ORDER.ACTORS + 4;
  wingMesh.renderOrder = RENDER_ORDER.ACTORS + 5;
  pitchGroup.add(bodyMesh);
  bodyPivot.add(wingMesh);

  // 1. Armored Crow: authentic hand-drawn Unity Crow helm.png (skull cap + plumes cropped above wireframe)
  //    positioned on the crow's upper forehead/crown via computeCrowHelmTransform(-1) (bodyPivot faces left).
  const helmTransform = computeCrowHelmTransform(-1);
  let armorHelmGeo: THREE.BufferGeometry;
  let armorHelmMat: THREE.MeshBasicMaterial;
  if (helmTexture) {
    const visibleHeightPx = HELM_TEXTURE_HEIGHT * (1 - HELM_UV_BOTTOM_V);
    const helmW = 1.48 * baseScale;
    const helmH = helmW * (visibleHeightPx / HELM_TEXTURE_WIDTH);
    armorHelmGeo = new THREE.PlaneGeometry(helmW, helmH);
    const uvAttr = armorHelmGeo.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uvAttr.count; i++) {
      const rawV = uvAttr.getY(i);
      uvAttr.setY(i, rawV < 0.5 ? HELM_UV_BOTTOM_V : 1.0);
    }
    uvAttr.needsUpdate = true;
    armorHelmMat = new THREE.MeshBasicMaterial({
      map: helmTexture,
      transparent: true,
      alphaTest: 0.04,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
  } else {
    armorHelmGeo = new THREE.RingGeometry(
      0.48 * baseScale,
      0.62 * baseScale,
      16,
      1,
      Math.PI * 0.65,
      Math.PI * 0.72,
    );
    armorHelmMat = new THREE.MeshBasicMaterial({
      color: PAPER_WHITE_HEX,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
  }
  const armorHelmMesh = new THREE.Mesh(armorHelmGeo, armorHelmMat);
  armorHelmMesh.position.set(
    helmTransform.offsetX * baseScale,
    (helmTexture ? helmTransform.offsetY : 0.78) * baseScale,
    0.045,
  );
  armorHelmMesh.rotation.z = helmTransform.rotationZ;
  armorHelmMesh.scale.set(
    Math.abs(helmTransform.scaleX),
    helmTransform.scaleY,
    1,
  );
  armorHelmMesh.renderOrder = RENDER_ORDER.ACTORS + 6;
  armorHelmMesh.visible = archetypeId === 'armored';
  pitchGroup.add(armorHelmMesh);

  // 2. Dive Telegraph: razor-sharp crimson eye glint + delicate calligraphic crescent warning
  //    Aligned to real Crow Pieces_1 eye socket (-1.92, +0.36) * baseScale
  const telegraphGroup = new THREE.Group();
  telegraphGroup.visible = false;
  telegraphGroup.position.set(-1.92 * baseScale, 0.36 * baseScale, 0.05);

  const eyeShape = new THREE.Shape();
  const er = 0.14 * baseScale;
  eyeShape.moveTo(0, er * 1.4);
  eyeShape.lineTo(er * 0.45, er * 0.35);
  eyeShape.lineTo(er * 1.8, 0);
  eyeShape.lineTo(er * 0.45, -er * 0.35);
  eyeShape.lineTo(0, -er * 1.4);
  eyeShape.lineTo(-er * 0.45, -er * 0.35);
  eyeShape.lineTo(-er * 1.8, 0);
  eyeShape.lineTo(-er * 0.45, er * 0.35);
  eyeShape.closePath();

  const eyeGlintGeo = new THREE.ShapeGeometry(eyeShape);
  const eyeGlintMat = new THREE.MeshBasicMaterial({
    color: BLOOD_RED_HEX,
    transparent: true,
    opacity: 0.96,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const eyeGlintMesh = new THREE.Mesh(eyeGlintGeo, eyeGlintMat);
  eyeGlintMesh.renderOrder = RENDER_ORDER.ACTORS + 7;

  const telegraphArcGeo = new THREE.RingGeometry(
    0.42 * baseScale,
    0.48 * baseScale,
    20,
    1,
    Math.PI * 0.62,
    Math.PI * 0.76,
  );
  const telegraphArcMat = new THREE.MeshBasicMaterial({
    color: BLOOD_RED_HEX,
    transparent: true,
    opacity: 0.88,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const telegraphArcMesh = new THREE.Mesh(telegraphArcGeo, telegraphArcMat);
  telegraphArcMesh.renderOrder = RENDER_ORDER.ACTORS + 7;

  // Razor-thin Sekiro-style Old Gold Parry Seal ring (contracts as impact nears)
  const parrySealOuter = 0.56 * baseScale;
  const parrySealGeo = new THREE.RingGeometry(
    parrySealOuter * PARRY_SEAL_INNER_RATIO,
    parrySealOuter,
    28,
  );
  const parrySealMat = new THREE.MeshBasicMaterial({
    color: OLD_GOLD_HEX,
    transparent: true,
    opacity: 0.94,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const parrySealMesh = new THREE.Mesh(parrySealGeo, parrySealMat);
  parrySealMesh.name = 'CrowParrySeal';
  parrySealMesh.visible = false;
  parrySealMesh.renderOrder = RENDER_ORDER.ACTORS + 8;

  telegraphGroup.add(eyeGlintMesh, telegraphArcMesh, parrySealMesh);
  pitchGroup.add(telegraphGroup);

  // Crimson dive-intent directional line attached to root (compensated for facing mirror)
  const telegraphDirPositions = new Float32Array(6);
  const telegraphDirGeo = new THREE.BufferGeometry();
  telegraphDirGeo.setAttribute(
    'position',
    new THREE.BufferAttribute(telegraphDirPositions, 3),
  );
  const telegraphDirMat = new THREE.LineBasicMaterial({
    color: BLOOD_RED_HEX,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  const telegraphDirLine = new THREE.Line(telegraphDirGeo, telegraphDirMat);
  telegraphDirLine.name = 'CrowTelegraphDirLine';
  telegraphDirLine.visible = false;
  telegraphDirLine.renderOrder = RENDER_ORDER.ACTORS + 7;
  root.add(telegraphDirLine);

  // 3. Stunned Effect: 3 orbiting razor-thin Ice Cyan (#29B6C9) spark slashes above head
  //    (NEVER flat-tint the crow body cyan!)
  const stunGroup = new THREE.Group();
  stunGroup.visible = false;
  stunGroup.position.set(-1.15 * baseScale, 0.95 * baseScale, 0.055);
  const stunSlashGeo = new THREE.PlaneGeometry(0.28 * baseScale, 0.045 * baseScale);
  const stunSlashMat = new THREE.MeshBasicMaterial({
    color: ICE_CYAN_HEX,
    transparent: true,
    opacity: 0.95,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const stunSlashes: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const slash = new THREE.Mesh(stunSlashGeo, stunSlashMat);
    slash.renderOrder = RENDER_ORDER.ACTORS + 7;
    stunGroup.add(slash);
    stunSlashes.push(slash);
  }
  bodyPivot.add(stunGroup);

  // 4. Shrieker calligraphic sonic arcs right at the crow beak tip (-2.25, +0.06) * baseScale
  const shriekGroup = new THREE.Group();
  shriekGroup.visible = archetypeId === 'shrieker';
  shriekGroup.position.set(-2.25 * baseScale, 0.06 * baseScale, 0.04);
  const shriekInnerGeo = new THREE.RingGeometry(
    0.22 * baseScale,
    0.26 * baseScale,
    16,
    1,
    Math.PI * 0.65,
    Math.PI * 0.7,
  );
  const shriekOuterGeo = new THREE.RingGeometry(
    0.36 * baseScale,
    0.4 * baseScale,
    16,
    1,
    Math.PI * 0.6,
    Math.PI * 0.8,
  );
  const shriekMat = new THREE.MeshBasicMaterial({
    color: BLOOD_RED_HEX,
    transparent: true,
    opacity: 0.82,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const shriekInner = new THREE.Mesh(shriekInnerGeo, shriekMat);
  const shriekOuter = new THREE.Mesh(shriekOuterGeo, shriekMat);
  shriekInner.renderOrder = RENDER_ORDER.ACTORS + 6;
  shriekOuter.renderOrder = RENDER_ORDER.ACTORS + 6;
  shriekGroup.add(shriekInner, shriekOuter);
  pitchGroup.add(shriekGroup);

  // 5. Thief subtle Old Gold talon glint
  const glintGeo = new THREE.CircleGeometry(0.11 * baseScale, 4);
  const glintMat = new THREE.MeshBasicMaterial({
    color: OLD_GOLD_HEX,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  });
  const thiefGlintMesh = new THREE.Mesh(glintGeo, glintMat);
  thiefGlintMesh.position.set(-0.08 * baseScale, -0.45 * baseScale, 0.04);
  thiefGlintMesh.renderOrder = RENDER_ORDER.ACTORS + 6;
  thiefGlintMesh.visible = archetypeId === 'thief';
  bodyPivot.add(thiefGlintMesh);

  // 6. Pre-allocated pool of 6 diegetic embedded arrows (transparent: true keeps them above crow body)
  const embeddedArrowGeometry = createEmbeddedArrowShapeGeometry();
  const embeddedGlowGeo = new THREE.CircleGeometry(0.085, 4);
  const embeddedGlowMat = new THREE.MeshBasicMaterial({
    color: ICE_CYAN_HEX,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const embeddedArrowMeshes: THREE.Mesh<
    THREE.ShapeGeometry,
    THREE.MeshBasicMaterial
  >[] = [];
  const embeddedGlowMeshes: THREE.Mesh<
    THREE.CircleGeometry,
    THREE.MeshBasicMaterial
  >[] = [];
  for (let i = 0; i < CROW_EMBEDDED_ARROW_SLOTS; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: PAPER_WHITE_HEX,
      transparent: true,
      opacity: 1,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(embeddedArrowGeometry, mat);
    mesh.visible = false;
    mesh.position.z = 0.042;
    mesh.renderOrder = RENDER_ORDER.ACTORS + 6;
    pitchGroup.add(mesh);
    embeddedArrowMeshes.push(mesh);

    const glow = new THREE.Mesh(embeddedGlowGeo, embeddedGlowMat);
    glow.name = 'CrowEmbeddedGlow';
    glow.visible = false;
    glow.position.set(0.32, 0, 0.048);
    glow.renderOrder = RENDER_ORDER.ACTORS + 7;
    mesh.add(glow);
    embeddedGlowMeshes.push(glow);
  }

  let flapPhase = 0;
  let stunOrbitPhase = 0;
  let smoothedPitchRad = 0;
  let hitFlashRemainingSec = 0;
  let flinchRemainingSec = 0;
  let flinchMagnitude = 0;
  let disposed = false;

  const triggerHitFlash = (
    _colorHex: number = PAPER_WHITE_HEX,
    durationSec: number = 0.06,
  ): void => {
    void _colorHex;
    if (disposed) return;
    // Brief subtle silhouette pulse — never flat-paints the crow garish red/cyan
    hitFlashRemainingSec = Math.max(hitFlashRemainingSec, durationSec);
  };

  const triggerHitFlinch = (knockbackStrength: number = 1.0): void => {
    if (disposed) return;
    flinchRemainingSec = 0.14;
    flinchMagnitude = Math.min(1.0, Math.max(0.25, knockbackStrength));
  };

  const syncState = (state: CrowVisualState, dt: number): void => {
    if (disposed) return;

    if (state.aiState === 'dead') {
      root.visible = false;
      return;
    }

    root.visible = true;
    root.position.set(state.x, state.y, 0);
    // Original sprite faces left (-1); mirror X when facing right (+1)
    root.scale.x = state.facingX === 1 ? -1 : 1;

    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    const flapSpeed =
      state.aiState === 'diving'
        ? 17
        : state.aiState === 'telegraph'
          ? 22
          : state.aiState === 'stunned'
            ? 5
            : 10;
    flapPhase += safeDt * flapSpeed;

    if (flinchRemainingSec > 0) {
      flinchRemainingSec = Math.max(0, flinchRemainingSec - safeDt);
      const flinchNorm = flinchRemainingSec / 0.14;
      bodyPivot.position.set(flinchNorm * 0.22 * flinchMagnitude, flinchNorm * 0.08, 0);
      bodyPivot.rotation.z = -flinchNorm * 0.34 * flinchMagnitude;
    } else {
      bodyPivot.position.set(0, 0, 0);
      bodyPivot.rotation.z = 0;
    }

    let targetPitchRad: number;
    if (state.aiState === 'diving') {
      wingMesh.rotation.z = -0.68 + Math.sin(flapPhase) * 0.14;
      // Bank smoothly along actual Bézier dive velocity tangent (clamped, never upside-down)
      const vx = state.vx ?? 0;
      const vy = state.vy ?? 0;
      const speed = Math.hypot(vx, vy);
      if (speed > 0.25) {
        const forward = Math.max(0.4, Math.abs(vx));
        const rawPitch = Math.atan2(-vy, forward);
        targetPitchRad = Math.max(-0.56, Math.min(0.62, rawPitch));
      } else {
        targetPitchRad = 0.26;
      }
    } else if (state.aiState === 'telegraph') {
      // Dramatic wing-spread pose before diving
      wingMesh.rotation.z = 0.42 + Math.sin(flapPhase * 1.4) * 0.18;
      targetPitchRad = -0.14;
    } else if (state.aiState === 'stunned') {
      wingMesh.rotation.z = Math.sin(flapPhase * 4.5) * 0.2;
      targetPitchRad = Math.sin(flapPhase * 6.0) * 0.14;
    } else {
      wingMesh.rotation.z = Math.sin(flapPhase) * 0.56;
      targetPitchRad = 0;
    }

    const pitchBlend = safeDt > 0 ? 1 - Math.exp(-10 * safeDt) : 1;
    smoothedPitchRad += (targetPitchRad - smoothedPitchRad) * pitchBlend;
    pitchGroup.rotation.z = smoothedPitchRad;

    // Preserve pure crisp ink silhouette at all times (ZERO flat red/cyan body paint)
    if (hitFlashRemainingSec > 0) {
      hitFlashRemainingSec = Math.max(0, hitFlashRemainingSec - safeDt);
      bodyMesh.material.opacity = 0.68;
      wingMesh.material.opacity = 0.68;
    } else {
      bodyMesh.material.opacity = state.aiState === 'silenced' ? 0.78 : 1.0;
      wingMesh.material.opacity = state.aiState === 'silenced' ? 0.78 : 1.0;
    }
    bodyMesh.material.color.setHex(0xffffff);
    wingMesh.material.color.setHex(0xffffff);

    // Calligraphic Dive Telegraph (#B81D24) & Sekiro/Hollow Knight Parry Window Seal (#C9A45C/#F2EFE9)
    const mirrorSign = state.facingX === 1 ? -1 : 1;
    const readability = computeCrowReadabilityFeedback({
      aiState: state.aiState,
      inParryWindow: state.inParryWindow === true,
      parryWindowRatio: state.parryWindowRatio ?? 0.5,
      embeddedCount: state.embeddedArrows.length,
      disruptorShatterReady: state.disruptorShatterReady === true,
    });
    const isParryGlint = readability.showParrySeal;
    telegraphGroup.visible = state.aiState === 'telegraph' || isParryGlint;
    parrySealMesh.visible = isParryGlint;
    if (telegraphGroup.visible) {
      if (isParryGlint) {
        const flare = 1.45 + Math.sin(flapPhase * 3.5) * 0.35;
        eyeGlintMat.color.setHex(PAPER_WHITE_HEX);
        telegraphArcMat.color.setHex(OLD_GOLD_HEX);
        eyeGlintMesh.scale.set(flare, flare, 1);
        eyeGlintMesh.rotation.z = flapPhase * 0.5;
        telegraphArcMesh.scale.set(1.25, 1.25, 1);
        parrySealMesh.scale.setScalar(readability.parrySealScale);
      } else {
        const pulse = 0.85 + Math.sin(flapPhase * 1.8) * 0.28;
        eyeGlintMat.color.setHex(BLOOD_RED_HEX);
        telegraphArcMat.color.setHex(BLOOD_RED_HEX);
        eyeGlintMesh.scale.set(pulse, pulse, 1);
        eyeGlintMesh.rotation.z = 0;
        telegraphArcMesh.scale.set(0.95 + pulse * 0.2, 0.95 + pulse * 0.2, 1);
      }
    }

    // Crimson dive-intent directional line toward the hunter
    telegraphDirLine.visible = readability.showTelegraphLine;
    if (readability.showTelegraphLine) {
      const tx = state.targetWorldX ?? state.x + state.facingX * 2.0;
      const ty = state.targetWorldY ?? state.y - 1.5;
      const dx = tx - state.x;
      const dy = ty - state.y;
      const dist = Math.hypot(dx, dy);
      const ux = dist > 1e-4 ? dx / dist : state.facingX;
      const uy = dist > 1e-4 ? dy / dist : -0.6;
      const dirAttr = telegraphDirGeo.getAttribute('position') as THREE.BufferAttribute;
      dirAttr.setXYZ(0, 0, 0, 0.05);
      dirAttr.setXYZ(
        1,
        ux * CROW_TELEGRAPH_LINE_LENGTH_M * mirrorSign,
        uy * CROW_TELEGRAPH_LINE_LENGTH_M,
        0.05,
      );
      dirAttr.needsUpdate = true;
    }

    // Orbiting Ice Cyan stun spark slashes
    stunGroup.visible = state.aiState === 'stunned';
    if (stunGroup.visible) {
      stunOrbitPhase += safeDt * 7.5;
      for (let i = 0; i < stunSlashes.length; i++) {
        const a = stunOrbitPhase + (i * Math.PI * 2) / stunSlashes.length;
        const slash = stunSlashes[i]!;
        slash.position.set(
          Math.cos(a) * 0.45 * baseScale,
          Math.sin(a) * 0.16 * baseScale,
          0,
        );
        slash.rotation.z = a + Math.PI * 0.5;
      }
    }

    // Diegetic archetype details
    armorHelmMesh.visible =
      state.archetypeId === 'armored' && state.frontArmorIntact;

    shriekGroup.visible =
      state.archetypeId === 'shrieker' && state.aiState !== 'silenced';
    if (shriekGroup.visible) {
      const wave = 0.9 + Math.sin(flapPhase * 1.1) * 0.18;
      shriekInner.scale.set(wave, wave, 1);
      shriekOuter.scale.set(0.85 + wave * 0.22, 0.85 + wave * 0.22, 1);
    }

    thiefGlintMesh.visible = state.archetypeId === 'thief';
    if (thiefGlintMesh.visible) {
      thiefGlintMesh.rotation.z = flapPhase * 0.4;
    }

    // Diegetic embedded arrows (compensate mirrored root.scale.x=-1 when facingX===1)
    const arrows = state.embeddedArrows;
    const count = Math.min(arrows.length, CROW_EMBEDDED_ARROW_SLOTS);
    const glowPulse = 0.85 + Math.sin(flapPhase * 2.1) * 0.35;
    for (let i = 0; i < CROW_EMBEDDED_ARROW_SLOTS; i++) {
      const mesh = embeddedArrowMeshes[i]!;
      const glow = embeddedGlowMeshes[i]!;
      if (i < count) {
        const entry = arrows[i]!;
        mesh.visible = true;
        mesh.position.set(
          entry.localOffsetX * mirrorSign,
          entry.localOffsetY,
          0.042,
        );
        mesh.rotation.z =
          state.facingX === 1
            ? Math.PI - entry.visualAngleRad
            : entry.visualAngleRad;
        if (readability.highlightEmbeddedCyan) {
          mesh.material.color.setHex(ICE_CYAN_HEX);
          glow.visible = true;
          glow.scale.setScalar(glowPulse);
        } else {
          mesh.material.color.setHex(
            entry.material === 'twig' ? BRUSH_LIGHT_HEX : PAPER_WHITE_HEX,
          );
          glow.visible = false;
        }
      } else {
        mesh.visible = false;
        glow.visible = false;
      }
    }
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;

    wingMesh.geometry.dispose();
    wingMesh.material.dispose();
    bodyMesh.geometry.dispose();
    bodyMesh.material.dispose();

    armorHelmGeo.dispose();
    armorHelmMat.dispose();
    eyeGlintGeo.dispose();
    eyeGlintMat.dispose();
    telegraphArcGeo.dispose();
    telegraphArcMat.dispose();
    parrySealGeo.dispose();
    parrySealMat.dispose();
    telegraphDirGeo.dispose();
    telegraphDirMat.dispose();
    stunSlashGeo.dispose();
    stunSlashMat.dispose();
    shriekInnerGeo.dispose();
    shriekOuterGeo.dispose();
    shriekMat.dispose();
    glintGeo.dispose();
    glintMat.dispose();

    embeddedArrowGeometry.dispose();
    embeddedGlowGeo.dispose();
    embeddedGlowMat.dispose();
    for (const mesh of embeddedArrowMeshes) {
      mesh.material.dispose();
    }

    root.clear();
  };

  return {
    root,
    syncState,
    triggerHitFlash,
    triggerHitFlinch,
    dispose,
  };
}
