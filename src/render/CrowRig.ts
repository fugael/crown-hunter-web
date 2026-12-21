import * as THREE from 'three';
import type { CrowId } from '../core/schemas/gameDataSchemas';
import type { SpriteAtlasLoader } from './SpriteAtlasLoader';

export const CROW_EMBEDDED_ARROW_SLOTS = 6;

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
const BRUSH_DARK_HEX = 0x6b6b70;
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
}

export interface CrowRigOptions {
  archetypeId: CrowId;
  corrupted?: boolean;
}

export interface CrowRig {
  readonly root: THREE.Group;
  syncState(state: CrowVisualState, dt: number): void;
  triggerHitFlash(colorHex?: number, durationSec?: number): void;
  dispose(): void;
}

export async function createCrowRig(
  atlas: SpriteAtlasLoader,
  options: CrowRigOptions,
): Promise<CrowRig> {
  const { archetypeId, corrupted = false } = options;
  const sheetName = corrupted ? 'crow-002' : 'crow-pieces';
  const wingSliceName = corrupted ? 'Crow002_1' : 'Crow Pieces_0';
  const bodySliceName = corrupted ? 'Crow002_2' : 'Crow Pieces_1';

  // Crow002_2 (corrupted Act III) is 486x415 vs Crow Pieces_1 465x233 (~1.78x taller);
  // normalize corrupted scale by 0.72 so visual silhouette matches physics hitboxRadius.
  const corruptedHeightNorm = corrupted ? 0.72 : 1.0;
  const baseScale = CROW_ARCHETYPE_SCALES[archetypeId] * 0.42 * corruptedHeightNorm;

  const root = new THREE.Group();
  root.name = `CrowRig:${archetypeId}`;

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

  // Mount wing hinge slightly above body center
  wingMesh.position.set(0.06 * baseScale, 0.25 * baseScale, 0.02);
  root.add(bodyMesh, wingMesh);

  // Archetype 4-color diegetic indicators (zero text / zero HP bars)
  const armorGeometry = new THREE.RingGeometry(
    0.42 * baseScale,
    0.66 * baseScale,
    18,
    1,
    Math.PI * 0.65,
    Math.PI * 0.72,
  );
  const armorMaterial = new THREE.MeshBasicMaterial({
    color: OLD_GOLD_HEX,
    transparent: true,
    opacity: 0.88,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const armorShieldMesh = new THREE.Mesh(armorGeometry, armorMaterial);
  armorShieldMesh.position.set(-0.24 * baseScale, 0.06 * baseScale, 0.03);
  armorShieldMesh.visible = archetypeId === 'armored';
  root.add(armorShieldMesh);

  const shriekGeometry = new THREE.RingGeometry(
    0.22 * baseScale,
    0.34 * baseScale,
    16,
  );
  const shriekMaterial = new THREE.MeshBasicMaterial({
    color: BLOOD_RED_HEX,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const shriekRingMesh = new THREE.Mesh(shriekGeometry, shriekMaterial);
  shriekRingMesh.position.set(-0.92 * baseScale, 0.16 * baseScale, 0.03);
  shriekRingMesh.visible = archetypeId === 'shrieker';
  root.add(shriekRingMesh);

  const glintGeometry = new THREE.CircleGeometry(0.14 * baseScale, 8);
  const glintMaterial = new THREE.MeshBasicMaterial({
    color: OLD_GOLD_HEX,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  });
  const thiefGlintMesh = new THREE.Mesh(glintGeometry, glintMaterial);
  thiefGlintMesh.position.set(-0.08 * baseScale, -0.45 * baseScale, 0.03);
  thiefGlintMesh.visible = archetypeId === 'thief';
  root.add(thiefGlintMesh);

  // Pre-allocated pool of 6 diegetic embedded arrows (zero runtime allocations)
  const embeddedArrowGeometry = new THREE.PlaneGeometry(0.75, 0.06);
  const embeddedArrowMeshes: THREE.Mesh<
    THREE.PlaneGeometry,
    THREE.MeshBasicMaterial
  >[] = [];
  for (let i = 0; i < CROW_EMBEDDED_ARROW_SLOTS; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: PAPER_WHITE_HEX,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(embeddedArrowGeometry, mat);
    mesh.visible = false;
    mesh.position.z = 0.04;
    root.add(mesh);
    embeddedArrowMeshes.push(mesh);
  }

  let flapPhase = 0;
  let hitFlashRemainingSec = 0;
  let hitFlashColorHex = PAPER_WHITE_HEX;
  let disposed = false;

  const triggerHitFlash = (
    colorHex: number = PAPER_WHITE_HEX,
    durationSec: number = 0.085,
  ): void => {
    if (disposed) return;
    hitFlashColorHex = colorHex;
    hitFlashRemainingSec = Math.max(hitFlashRemainingSec, durationSec);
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

    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    const flapSpeed =
      state.aiState === 'diving'
        ? 18
        : state.aiState === 'telegraph'
          ? 24
          : state.aiState === 'stunned'
            ? 4
            : 10.5;
    flapPhase += safeDt * flapSpeed;

    if (state.aiState === 'diving') {
      // Swept-back fast dive pose
      wingMesh.rotation.z = -0.68 + Math.sin(flapPhase) * 0.14;
      bodyMesh.rotation.z = 0.28;
    } else if (state.aiState === 'stunned') {
      wingMesh.rotation.z = Math.sin(flapPhase * 5.0) * 0.22;
      bodyMesh.rotation.z = Math.sin(flapPhase * 7.0) * 0.16;
    } else {
      wingMesh.rotation.z = Math.sin(flapPhase) * 0.58;
      bodyMesh.rotation.z = 0;
    }

    if (hitFlashRemainingSec > 0) {
      hitFlashRemainingSec = Math.max(0, hitFlashRemainingSec - safeDt);
    }

    // State-driven tint feedback (hit flash takes brief priority for impact crunch)
    if (hitFlashRemainingSec > 0) {
      bodyMesh.material.color.setHex(hitFlashColorHex);
      wingMesh.material.color.setHex(hitFlashColorHex);
    } else {
      wingMesh.material.color.setHex(0xffffff);
      if (state.aiState === 'telegraph') {
        const pulse = 0.5 + 0.5 * Math.sin(flapPhase * 2.0);
        bodyMesh.material.color.setHex(
          pulse > 0.5 ? BLOOD_RED_HEX : PAPER_WHITE_HEX,
        );
      } else if (state.aiState === 'stunned') {
        bodyMesh.material.color.setHex(ICE_CYAN_HEX);
      } else if (state.aiState === 'silenced') {
        bodyMesh.material.color.setHex(BRUSH_DARK_HEX);
      } else {
        bodyMesh.material.color.setHex(0xffffff);
      }
    }

    // Diegetic archetype overlays
    armorShieldMesh.visible =
      state.archetypeId === 'armored' && state.frontArmorIntact;
    shriekRingMesh.visible =
      state.archetypeId === 'shrieker' && state.aiState !== 'silenced';
    if (shriekRingMesh.visible) {
      const ringScale = 0.92 + Math.sin(flapPhase * 1.1) * 0.14;
      shriekRingMesh.scale.set(ringScale, ringScale, 1);
    }
    thiefGlintMesh.visible = state.archetypeId === 'thief';

    // Sync diegetic embedded arrows (zero HP bar!)
    // Compensate root.scale.x=-1 when facingX===1 so world offsets and angles stay true.
    const mirrorSign = state.facingX === 1 ? -1 : 1;
    const arrows = state.embeddedArrows;
    const count = Math.min(arrows.length, CROW_EMBEDDED_ARROW_SLOTS);
    for (let i = 0; i < CROW_EMBEDDED_ARROW_SLOTS; i++) {
      const mesh = embeddedArrowMeshes[i]!;
      if (i < count) {
        const entry = arrows[i]!;
        mesh.visible = true;
        mesh.position.set(
          entry.localOffsetX * mirrorSign,
          entry.localOffsetY,
          0.04,
        );
        mesh.rotation.z =
          state.facingX === 1
            ? Math.PI - entry.visualAngleRad
            : entry.visualAngleRad;
        mesh.material.color.setHex(
          entry.material === 'twig' ? BRUSH_LIGHT_HEX : PAPER_WHITE_HEX,
        );
      } else {
        mesh.visible = false;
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

    armorGeometry.dispose();
    armorMaterial.dispose();
    shriekGeometry.dispose();
    shriekMaterial.dispose();
    glintGeometry.dispose();
    glintMaterial.dispose();

    embeddedArrowGeometry.dispose();
    for (const mesh of embeddedArrowMeshes) {
      mesh.material.dispose();
    }

    root.clear();
  };

  return {
    root,
    syncState,
    triggerHitFlash,
    dispose,
  };
}
