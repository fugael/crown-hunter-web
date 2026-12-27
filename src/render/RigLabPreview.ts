import * as THREE from 'three';
import {
  BLIND_BELL_BELL_RADIUS,
  BLIND_BELL_BODY_RADIUS,
  BLIND_BELL_MAX_HP,
  BLIND_BELL_PENDULUM_LENGTH,
  BLIND_BELL_PIVOT_OFFSET_Y,
  type BlindBellSnapshot,
} from '../core/ai/bosses/BlindBellBoss';
import {
  type ArcherRig,
  createArcherRig,
  resolveArcherPartSpritePaths,
} from './ArcherRig';
import {
  type BlindBellRig,
  createBlindBellRig,
  resolveBlindBellSpritePaths,
} from './BlindBellRig';
import type {
  ArcherAnimStateId,
  ArcherWeaponProfileId,
} from './archer/ArcherAnimationMachine';
import { clampDevicePixelRatio } from './dioramaConstants';

export type RigLabTabId = 'blind_bell' | 'archer';

export type RigLabPresetId =
  | 'patrol'
  | 'dive_telegraph'
  | 'diving'
  | 'double_dive'
  | 'phase_transition'
  | 'deafened'
  | 'parry_staggered';

export type RigLabSwayMode = 'off' | 'normal' | 'heavy';

export interface RigLabPresetDef {
  readonly id: RigLabPresetId;
  readonly label: string;
}

export interface RigLabArcherStateDef {
  readonly id: ArcherAnimStateId;
  readonly label: string;
}

export interface RigLabArcherWeaponDef {
  readonly id: ArcherWeaponProfileId;
  readonly label: string;
}

export interface RigLabSnapshotOptions {
  readonly facingX?: 1 | -1;
  readonly swayMode?: RigLabSwayMode;
}

export interface RigLabPreviewHandle {
  dispose(): void;
}

export const RIG_LAB_PRESETS: readonly RigLabPresetDef[] = Object.freeze([
  { id: 'patrol', label: 'Devriye Uçuşu' },
  { id: 'dive_telegraph', label: 'Dalış Telgrafı' },
  { id: 'diving', label: 'Yıldırım Dalışı' },
  { id: 'double_dive', label: 'Çifte Dalış 2/2' },
  { id: 'phase_transition', label: 'Faz II Geçişi' },
  { id: 'deafened', label: 'Sağırlaşmış' },
  { id: 'parry_staggered', label: 'Parry Sersemleme' },
]);

export const RIG_LAB_ARCHER_STATES: readonly RigLabArcherStateDef[] = Object.freeze([
  { id: 'idle', label: 'Idle' },
  { id: 'draw', label: 'Draw' },
  { id: 'release', label: 'Release' },
  { id: 'reload', label: 'Reload' },
  { id: 'focus', label: 'Focus' },
  { id: 'hurt', label: 'Hurt' },
  { id: 'disruptor', label: 'Disruptor' },
  { id: 'defeat', label: 'Defeat' },
]);

export const RIG_LAB_ARCHER_WEAPONS: readonly RigLabArcherWeaponDef[] = Object.freeze([
  { id: 'hunter', label: 'Avcı Yayı' },
  { id: 'willow', label: 'Söğüt Yayı' },
  { id: 'bone', label: 'Kemik Ağır Yay' },
  { id: 'disruptor', label: 'Disruptor' },
]);

const SWAY_MODES: readonly { id: RigLabSwayMode; label: string }[] = [
  { id: 'off', label: 'Salınım: Kapalı' },
  { id: 'normal', label: 'Salınım: Normal' },
  { id: 'heavy', label: 'Salınım: Sert' },
];

const SPEED_OPTIONS: readonly number[] = [1.0, 0.5, 0.25];
const SINGLE_FRAME_DT = 1 / 60;
const ORTHO_HALF_HEIGHT = 3.85;
const ARCHER_ORTHO_HALF_HEIGHT = 1.95;
const CIRCLE_SEGMENTS = 48;

// Strict 4-color gothic engraving palette tokens
const PAL_INK = '#0E0E10';
const PAL_PAPER = '#F2EFE9';
const PAL_DARK_BRUSH = '#6B6B70';
const PAL_ASH_PARCHMENT = '#B4B0A8';
const PAL_BLOOD_RED = '#B81D24';
const PAL_ICE_CYAN = '#29B6C9';
const PAL_OLD_GOLD = '#C9A45C';

const BG_INK_HEX = 0x0e0e10;
const BG_PARCHMENT_HEX = 0xb4b0a8;
const BONE_LINE_HEX = 0xb81d24;
const JOINT_DOT_HEX = 0xc9a45c;
const BODY_HITBOX_HEX = 0x29b6c9;
const BELL_HITBOX_HEX = 0xc9a45c;

/** Returns true when URL query string requests Rig Lab (`?riglab=1` or `?riglab=true`). */
export function isRigLabRequested(search: string): boolean {
  const params = new URLSearchParams(search);
  const flag = params.get('riglab');
  return flag === '1' || flag === 'true';
}

function computeBellSwayRad(swayMode: RigLabSwayMode, t: number): number {
  if (swayMode === 'off') return 0;
  if (swayMode === 'heavy') return Math.sin(t * 4.2) * 0.56;
  return Math.sin(t * 2.4) * 0.24;
}

/** Produces a deterministic BlindBellSnapshot for any Rig Lab preset and preview timestamp. */
export function buildRigLabBossSnapshot(
  preset: RigLabPresetId,
  simTimeSec: number,
  options: RigLabSnapshotOptions = {},
): BlindBellSnapshot {
  const t = Number.isFinite(simTimeSec) ? simTimeSec : 0;
  const facingX: 1 | -1 = options.facingX ?? -1;
  const swayMode: RigLabSwayMode = options.swayMode ?? 'normal';
  const bellSwayRad = computeBellSwayRad(swayMode, t);
  const bellX = Math.sin(bellSwayRad) * BLIND_BELL_PENDULUM_LENGTH * facingX;
  const bellY =
    BLIND_BELL_PIVOT_OFFSET_Y - Math.cos(bellSwayRad) * BLIND_BELL_PENDULUM_LENGTH;

  const base: BlindBellSnapshot = {
    bossId: 'blind_bell',
    active: true,
    state: 'searching',
    phase: 1,
    hp: BLIND_BELL_MAX_HP,
    maxHp: BLIND_BELL_MAX_HP,
    hpRatio: 1,
    x: 0,
    y: 0,
    facingX,
    bodyRadius: BLIND_BELL_BODY_RADIUS,
    bellX,
    bellY,
    bellRadius: BLIND_BELL_BELL_RADIUS,
    bellSwayRad,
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
  };

  switch (preset) {
    case 'patrol':
      return base;
    case 'dive_telegraph':
      return {
        ...base,
        state: 'sound_lock',
        soundLockTarget: { x: facingX * 4.5, y: -0.5 },
        soundLockRemainingSec: 0.4,
      };
    case 'diving':
      return {
        ...base,
        state: 'lightning_dive',
        diveStep: 1,
        diveProgress: 0.65,
        timeToImpactSec: 0.18,
      };
    case 'double_dive':
      return {
        ...base,
        state: 'lightning_dive',
        phase: 2,
        hp: 190,
        hpRatio: 190 / BLIND_BELL_MAX_HP,
        diveStep: 2,
        isDoubleDiveChain: true,
        remainingDivesInChain: 1,
        diveProgress: 0.72,
        timeToImpactSec: 0.16,
      };
    case 'phase_transition':
      return {
        ...base,
        state: 'phase_transition',
        phase: 2,
        hp: Math.floor(BLIND_BELL_MAX_HP * 0.5),
        hpRatio: 0.5,
        isPhaseTransition: true,
      };
    case 'deafened':
      return {
        ...base,
        state: 'deafened',
        isDeafened: true,
        deafenedRemainingSec: 2.4,
        deafenedDamageCapRatio: 0.35,
        damageMultiplier: 2.0,
      };
    case 'parry_staggered':
      return {
        ...base,
        state: 'parry_staggered',
        phase: 2,
        hp: 170,
        hpRatio: 170 / BLIND_BELL_MAX_HP,
        isParryStaggered: true,
        damageMultiplier: 2.0,
      };
  }
}

function buildCircleGeometry(radius: number): THREE.BufferGeometry {
  const positions = new Float32Array(CIRCLE_SEGMENTS * 3);
  for (let i = 0; i < CIRCLE_SEGMENTS; i++) {
    const a = (i / CIRCLE_SEGMENTS) * Math.PI * 2;
    positions[i * 3] = Math.cos(a) * radius;
    positions[i * 3 + 1] = Math.sin(a) * radius;
    positions[i * 3 + 2] = 0;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  return geo;
}

function styleButton(
  btn: HTMLButtonElement,
  active = false,
  accent: 'red' | 'gold' | 'cyan' = 'red',
): void {
  btn.type = 'button';
  btn.style.fontFamily = "'EB Garamond', Georgia, serif";
  btn.style.fontSize = '13px';
  btn.style.letterSpacing = '0.03em';
  btn.style.padding = '5px 10px';
  btn.style.cursor = 'pointer';
  btn.style.borderRadius = '2px';
  btn.style.transition = 'border-color 120ms ease, background 120ms ease';
  btn.style.color = active ? PAL_PAPER : PAL_ASH_PARCHMENT;
  btn.style.background = active ? 'rgba(184, 29, 36, 0.28)' : 'rgba(14, 14, 16, 0.88)';
  const activeBorder =
    accent === 'gold'
      ? PAL_OLD_GOLD
      : accent === 'cyan'
        ? PAL_ICE_CYAN
        : PAL_BLOOD_RED;
  btn.style.border = `1px solid ${active ? activeBorder : PAL_DARK_BRUSH}`;
  if (active && accent === 'gold') {
    btn.style.background = 'rgba(201, 164, 92, 0.22)';
    btn.style.color = PAL_OLD_GOLD;
  } else if (active && accent === 'cyan') {
    btn.style.background = 'rgba(41, 182, 201, 0.18)';
    btn.style.color = PAL_ICE_CYAN;
  }
}

/**
 * Isolated `?riglab=1` live preview room for inspecting both the 11-bone Blind Bell rig
 * and the 10-part modular Archer rig (IK, springs, 3-bone flexing bow, quiver, bowstring).
 */
export function mountRigLabPreview(container: HTMLElement): RigLabPreviewHandle {
  let activeTab: RigLabTabId = 'blind_bell';
  let preset: RigLabPresetId = 'patrol';
  let facingX: 1 | -1 = -1;
  let swayMode: RigLabSwayMode = 'normal';
  let speedMult = 1.0;
  let paused = false;
  let showBones = false;
  let showHitboxes = false;
  let darkBg = true;
  let simTimeSec = 0;
  let lastFrameMs = 0;
  let rafId = 0;
  let disposed = false;

  // Archer tab live control state
  let archerState: ArcherAnimStateId = 'idle';
  let archerWeapon: ArcherWeaponProfileId = 'hunter';
  let archerAimDeg = 12;
  let archerDrawPct = 0;
  let archerWind = 0;
  let archerShowDebug = false;
  let archerRig: ArcherRig | null = null;
  let archerLoading = false;
  let archerBones: THREE.Bone[] = [];
  let archerBonePairs: Array<[THREE.Bone, THREE.Bone]> = [];

  const wrapper = document.createElement('div');
  wrapper.style.position = 'fixed';
  wrapper.style.inset = '0';
  wrapper.style.overflow = 'hidden';
  wrapper.style.background = PAL_INK;
  wrapper.style.fontFamily = "'EB Garamond', Georgia, serif";
  wrapper.style.color = PAL_PAPER;
  container.replaceChildren(wrapper);

  const width = Math.max(1, container.clientWidth || window.innerWidth || 1280);
  const height = Math.max(1, container.clientHeight || window.innerHeight || 720);
  const aspect = width / height;

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setPixelRatio(clampDevicePixelRatio(window.devicePixelRatio || 1));
  renderer.setClearColor(BG_INK_HEX, 1);
  renderer.setSize(width, height);
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  wrapper.appendChild(renderer.domElement);

  const bgInkColor = new THREE.Color(BG_INK_HEX);
  const bgParchmentColor = new THREE.Color(BG_PARCHMENT_HEX);
  const scene = new THREE.Scene();
  scene.background = bgInkColor;

  const camera = new THREE.OrthographicCamera(
    -ORTHO_HALF_HEIGHT * aspect,
    ORTHO_HALF_HEIGHT * aspect,
    ORTHO_HALF_HEIGHT,
    -ORTHO_HALF_HEIGHT,
    0.1,
    40,
  );
  camera.position.set(0, 0.2, 10);
  camera.lookAt(0, 0.2, 0);

  const rig: BlindBellRig = createBlindBellRig();
  scene.add(rig.root);

  const loadedTextures: THREE.Texture[] = [];
  const textureLoader = new THREE.TextureLoader();
  const spritePaths = resolveBlindBellSpritePaths();

  const loadTex = (url: string, apply: (tex: THREE.Texture) => void): void => {
    textureLoader.load(
      url,
      (tex) => {
        if (disposed) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        loadedTextures.push(tex);
        apply(tex);
      },
      undefined,
      () => {
        // Keep visible fallback silhouette on load error
      },
    );
  };

  loadTex(spritePaths.torsoPath, (tex) => rig.setPartTextures({ torso: tex }));
  loadTex(spritePaths.wingFrontPath, (tex) => rig.setPartTextures({ wingFront: tex }));
  loadTex(spritePaths.wingBackPath, (tex) => rig.setPartTextures({ wingBack: tex }));
  loadTex(spritePaths.bellPath, (tex) => rig.setPartTextures({ bell: tex }));

  const ensureArcherRig = (): void => {
    if (archerRig || archerLoading || disposed) return;
    archerLoading = true;
    const archerPaths = resolveArcherPartSpritePaths();
    void createArcherRig(null, { scale: 0.7 }).then((created) => {
      archerLoading = false;
      if (disposed) {
        created.dispose();
        return;
      }
      archerRig = created;
      archerRig.setPosition(-0.2, -1.25, 0);
      archerRig.root.visible = activeTab === 'archer';
      scene.add(archerRig.root);

      archerBones = [];
      archerBonePairs = [];
      archerRig.root.traverse((obj) => {
        if (obj instanceof THREE.Bone) {
          archerBones.push(obj);
          if (obj.parent instanceof THREE.Bone) {
            archerBonePairs.push([obj.parent, obj]);
          }
        }
      });

      const keys = created.getPartNames();
      for (const k of keys) {
        loadTex(archerPaths[k], (tex) => {
          created.setPartTextures({ [k]: tex });
        });
      }
    });
  };

  // Pre-collect Blind Bell bones for zero-GC gizmo updates
  const bonePairs: Array<[THREE.Bone, THREE.Bone]> = [];
  const allBones: THREE.Bone[] = [];
  rig.root.traverse((obj) => {
    if (obj instanceof THREE.Bone) {
      allBones.push(obj);
      if (obj.parent instanceof THREE.Bone) {
        bonePairs.push([obj.parent, obj]);
      }
    }
  });

  const maxBoneSegs = 64;
  const boneLinePositions = new Float32Array(maxBoneSegs * 6);
  const boneLineGeo = new THREE.BufferGeometry();
  const boneLineAttr = new THREE.BufferAttribute(boneLinePositions, 3);
  boneLineGeo.setAttribute('position', boneLineAttr);
  boneLineGeo.setDrawRange(0, 0);
  const boneLineMat = new THREE.LineBasicMaterial({
    color: BONE_LINE_HEX,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    opacity: 0.95,
  });
  const boneLines = new THREE.LineSegments(boneLineGeo, boneLineMat);
  boneLines.renderOrder = 100;
  boneLines.frustumCulled = false;
  boneLines.visible = false;
  scene.add(boneLines);

  const maxJointPts = 64;
  const jointPositions = new Float32Array(maxJointPts * 3);
  const jointGeo = new THREE.BufferGeometry();
  const jointAttr = new THREE.BufferAttribute(jointPositions, 3);
  jointGeo.setAttribute('position', jointAttr);
  jointGeo.setDrawRange(0, 0);
  const jointMat = new THREE.PointsMaterial({
    color: JOINT_DOT_HEX,
    size: 8,
    sizeAttenuation: false,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    opacity: 0.98,
  });
  const jointPoints = new THREE.Points(jointGeo, jointMat);
  jointPoints.renderOrder = 101;
  jointPoints.frustumCulled = false;
  jointPoints.visible = false;
  scene.add(jointPoints);

  // Pre-allocated anchor markers for Archer debug mode (bow tips, grip, nock, quiver grab)
  const archerAnchorPositions = new Float32Array(5 * 3);
  const archerAnchorGeo = new THREE.BufferGeometry();
  const archerAnchorAttr = new THREE.BufferAttribute(archerAnchorPositions, 3);
  archerAnchorGeo.setAttribute('position', archerAnchorAttr);
  const archerAnchorMat = new THREE.PointsMaterial({
    color: BODY_HITBOX_HEX,
    size: 10,
    sizeAttenuation: false,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    opacity: 0.96,
  });
  const archerAnchors = new THREE.Points(archerAnchorGeo, archerAnchorMat);
  archerAnchors.renderOrder = 102;
  archerAnchors.frustumCulled = false;
  archerAnchors.visible = false;
  scene.add(archerAnchors);

  // Pre-allocated Blind Bell hitbox & pendulum gizmos
  const bodyHitboxGeo = buildCircleGeometry(BLIND_BELL_BODY_RADIUS);
  const bodyHitboxMat = new THREE.LineBasicMaterial({
    color: BODY_HITBOX_HEX,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    opacity: 0.85,
  });
  const bodyHitboxLoop = new THREE.LineLoop(bodyHitboxGeo, bodyHitboxMat);
  bodyHitboxLoop.renderOrder = 101;
  bodyHitboxLoop.visible = false;
  scene.add(bodyHitboxLoop);

  const bellHitboxGeo = buildCircleGeometry(BLIND_BELL_BELL_RADIUS);
  const bellHitboxMat = new THREE.LineBasicMaterial({
    color: BELL_HITBOX_HEX,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    opacity: 0.9,
  });
  const bellHitboxLoop = new THREE.LineLoop(bellHitboxGeo, bellHitboxMat);
  bellHitboxLoop.renderOrder = 101;
  bellHitboxLoop.visible = false;
  scene.add(bellHitboxLoop);

  const pendulumRodPositions = new Float32Array(6);
  const pendulumRodGeo = new THREE.BufferGeometry();
  const pendulumRodAttr = new THREE.BufferAttribute(pendulumRodPositions, 3);
  pendulumRodGeo.setAttribute('position', pendulumRodAttr);
  const pendulumRodMat = new THREE.LineBasicMaterial({
    color: BELL_HITBOX_HEX,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    opacity: 0.9,
  });
  const pendulumRod = new THREE.LineSegments(pendulumRodGeo, pendulumRodMat);
  pendulumRod.renderOrder = 101;
  pendulumRod.frustumCulled = false;
  pendulumRod.visible = false;
  scene.add(pendulumRod);

  // Reusable scratch vectors (ZERO GC in frame loop)
  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();

  // Top header bar with Blind Bell / Archer (10-Part) tab switcher
  const topBar = document.createElement('div');
  topBar.style.position = 'absolute';
  topBar.style.top = '0';
  topBar.style.left = '0';
  topBar.style.right = '0';
  topBar.style.display = 'flex';
  topBar.style.alignItems = 'center';
  topBar.style.justifyContent = 'space-between';
  topBar.style.padding = '10px 16px';
  topBar.style.background = 'rgba(14, 14, 16, 0.88)';
  topBar.style.borderBottom = `1px solid ${PAL_DARK_BRUSH}`;
  wrapper.appendChild(topBar);

  const titleWrap = document.createElement('div');
  titleWrap.style.display = 'flex';
  titleWrap.style.alignItems = 'center';
  titleWrap.style.gap = '10px';
  const titleEl = document.createElement('span');
  titleEl.textContent = 'RIG LAB';
  titleEl.style.fontFamily = "'Cinzel', Georgia, serif";
  titleEl.style.fontWeight = '600';
  titleEl.style.fontSize = '15px';
  titleEl.style.letterSpacing = '0.14em';
  titleEl.style.color = PAL_OLD_GOLD;

  const tabBellBtn = document.createElement('button');
  tabBellBtn.textContent = 'Kör Çan';
  const tabArcherBtn = document.createElement('button');
  tabArcherBtn.textContent = 'Avcı (14-Parça)';

  const telemetryEl = document.createElement('span');
  telemetryEl.style.fontFamily = 'monospace';
  telemetryEl.style.fontSize = '12px';
  telemetryEl.style.color = PAL_ASH_PARCHMENT;
  titleWrap.append(titleEl, tabBellBtn, tabArcherBtn, telemetryEl);

  const returnLink = document.createElement('a');
  returnLink.href = import.meta.env.BASE_URL || '/';
  returnLink.textContent = '← Oyuna Dön';
  returnLink.style.fontFamily = "'Cinzel', Georgia, serif";
  returnLink.style.fontSize = '12px';
  returnLink.style.letterSpacing = '0.08em';
  returnLink.style.color = PAL_PAPER;
  returnLink.style.textDecoration = 'none';
  returnLink.style.padding = '5px 12px';
  returnLink.style.border = `1px solid ${PAL_OLD_GOLD}`;
  returnLink.style.background = 'rgba(14, 14, 16, 0.9)';
  topBar.append(titleWrap, returnLink);

  // Bottom bar switching cleanly between Blind Bell controls and Archer controls
  const bottomBar = document.createElement('div');
  bottomBar.style.position = 'absolute';
  bottomBar.style.bottom = '0';
  bottomBar.style.left = '0';
  bottomBar.style.right = '0';
  bottomBar.style.display = 'flex';
  bottomBar.style.flexDirection = 'column';
  bottomBar.style.gap = '6px';
  bottomBar.style.padding = '10px 14px';
  bottomBar.style.background = 'rgba(14, 14, 16, 0.9)';
  bottomBar.style.borderTop = `1px solid ${PAL_DARK_BRUSH}`;
  wrapper.appendChild(bottomBar);

  // --- Blind Bell controls ---
  const bellControlsWrap = document.createElement('div');
  bellControlsWrap.style.display = 'flex';
  bellControlsWrap.style.flexDirection = 'column';
  bellControlsWrap.style.gap = '6px';

  const presetRow = document.createElement('div');
  presetRow.style.display = 'flex';
  presetRow.style.flexWrap = 'wrap';
  presetRow.style.gap = '6px';
  presetRow.style.justifyContent = 'center';

  const utilityRow = document.createElement('div');
  utilityRow.style.display = 'flex';
  utilityRow.style.flexWrap = 'wrap';
  utilityRow.style.gap = '6px';
  utilityRow.style.justifyContent = 'center';
  bellControlsWrap.append(presetRow, utilityRow);

  // --- Archer (10-part) controls ---
  const archerControlsWrap = document.createElement('div');
  archerControlsWrap.style.display = 'none';
  archerControlsWrap.style.flexDirection = 'column';
  archerControlsWrap.style.gap = '6px';

  const archerStateRow = document.createElement('div');
  archerStateRow.style.display = 'flex';
  archerStateRow.style.flexWrap = 'wrap';
  archerStateRow.style.gap = '6px';
  archerStateRow.style.justifyContent = 'center';

  const archerWeaponRow = document.createElement('div');
  archerWeaponRow.style.display = 'flex';
  archerWeaponRow.style.flexWrap = 'wrap';
  archerWeaponRow.style.gap = '6px';
  archerWeaponRow.style.justifyContent = 'center';

  const archerSliderRow = document.createElement('div');
  archerSliderRow.style.display = 'flex';
  archerSliderRow.style.flexWrap = 'wrap';
  archerSliderRow.style.gap = '14px';
  archerSliderRow.style.alignItems = 'center';
  archerSliderRow.style.justifyContent = 'center';
  archerControlsWrap.append(archerStateRow, archerWeaponRow, archerSliderRow);

  bottomBar.append(bellControlsWrap, archerControlsWrap);

  const presetButtons = new Map<RigLabPresetId, HTMLButtonElement>();
  const speedButtons = new Map<number, HTMLButtonElement>();
  const archerStateButtons = new Map<ArcherAnimStateId, HTMLButtonElement>();
  const archerWeaponButtons = new Map<ArcherWeaponProfileId, HTMLButtonElement>();

    const makeSlider = (
    labelText: string,
    min: number,
    max: number,
    step: number,
    value: number,
    formatVal: (v: number) => string,
    onChange: (v: number) => void,
  ): { wrap: HTMLLabelElement; input: HTMLInputElement; valEl: HTMLSpanElement } => {
    const wrap = document.createElement('label');
    wrap.style.display = 'inline-flex';
    wrap.style.alignItems = 'center';
    wrap.style.gap = '6px';
    wrap.style.fontSize = '13px';
    wrap.style.color = PAL_ASH_PARCHMENT;
    const text = document.createElement('span');
    text.textContent = labelText;
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    input.style.width = '112px';
    input.style.accentColor = PAL_OLD_GOLD;
    const valEl = document.createElement('span');
    valEl.style.fontFamily = 'monospace';
    valEl.style.fontSize = '12px';
    valEl.style.color = PAL_OLD_GOLD;
    valEl.style.minWidth = '42px';
    valEl.textContent = formatVal(value);
    input.addEventListener('input', () => {
      const num = Number(input.value);
      valEl.textContent = formatVal(num);
      onChange(num);
    });
    wrap.append(text, input, valEl);
    return { wrap, input, valEl };
  };

  const applyCameraForTab = (): void => {
    const w = Math.max(1, container.clientWidth || window.innerWidth || 1280);
    const h = Math.max(1, container.clientHeight || window.innerHeight || 720);
    const nextAspect = w / h;
    const halfH = activeTab === 'archer' ? ARCHER_ORTHO_HALF_HEIGHT : ORTHO_HALF_HEIGHT;
    camera.left = -halfH * nextAspect;
    camera.right = halfH * nextAspect;
    camera.top = halfH;
    camera.bottom = -halfH;
    camera.position.set(0, activeTab === 'archer' ? -0.05 : 0.2, 10);
    camera.lookAt(0, activeTab === 'archer' ? -0.05 : 0.2, 0);
    camera.updateProjectionMatrix();
  };

  const updateControlsUi = (): void => {
    styleButton(tabBellBtn, activeTab === 'blind_bell', 'gold');
    styleButton(tabArcherBtn, activeTab === 'archer', 'gold');
    bellControlsWrap.style.display = activeTab === 'blind_bell' ? 'flex' : 'none';
    archerControlsWrap.style.display = activeTab === 'archer' ? 'flex' : 'none';
    rig.root.visible = activeTab === 'blind_bell';
    if (archerRig) archerRig.root.visible = activeTab === 'archer';

    for (const [id, btn] of presetButtons) styleButton(btn, id === preset, 'red');
    for (const [spd, btn] of speedButtons) styleButton(btn, spd === speedMult, 'gold');
    styleButton(pauseBtn, paused, 'gold');
    pauseBtn.textContent = paused ? 'Devam (Space)' : 'Duraklat (Space)';
    stepBtn.disabled = !paused;
    stepBtn.style.opacity = paused ? '1' : '0.45';
    facingBtn.textContent = facingX < 0 ? 'Yön: Sol (-X)' : 'Yön: Sağ (+X)';
    styleButton(facingBtn, facingX > 0, 'cyan');
    const swayDef = SWAY_MODES.find((m) => m.id === swayMode) ?? SWAY_MODES[1]!;
    swayBtn.textContent = swayDef.label;
    styleButton(swayBtn, swayMode === 'heavy', 'gold');
    styleButton(bonesBtn, showBones, 'red');
    styleButton(hitboxBtn, showHitboxes, 'cyan');
    bgBtn.textContent = darkBg ? 'Zemin: Koyu Kömür' : 'Zemin: Kül Parşömen';
    styleButton(bgBtn, !darkBg, 'gold');

    for (const [id, btn] of archerStateButtons) styleButton(btn, id === archerState, 'red');
    for (const [id, btn] of archerWeaponButtons) styleButton(btn, id === archerWeapon, 'gold');
    styleButton(archerDebugBtn, archerShowDebug, 'cyan');
    archerBgBtn.textContent = darkBg ? 'Zemin: Koyu Kömür' : 'Zemin: Kül Parşömen';
    styleButton(archerBgBtn, !darkBg, 'gold');
  };

  tabBellBtn.addEventListener('click', () => {
    activeTab = 'blind_bell';
    bodyHitboxLoop.visible = showHitboxes;
    bellHitboxLoop.visible = showHitboxes;
    pendulumRod.visible = showHitboxes;
    archerAnchors.visible = false;
    boneLines.visible = showBones;
    jointPoints.visible = showBones;
    applyCameraForTab();
    updateControlsUi();
  });

  tabArcherBtn.addEventListener('click', () => {
    activeTab = 'archer';
    ensureArcherRig();
    bodyHitboxLoop.visible = false;
    bellHitboxLoop.visible = false;
    pendulumRod.visible = false;
    boneLines.visible = archerShowDebug;
    jointPoints.visible = archerShowDebug;
    archerAnchors.visible = archerShowDebug;
    applyCameraForTab();
    updateControlsUi();
  });

  for (const def of RIG_LAB_PRESETS) {
    const btn = document.createElement('button');
    btn.textContent = def.label;
    btn.addEventListener('click', () => {
      preset = def.id;
      updateControlsUi();
    });
    presetButtons.set(def.id, btn);
    presetRow.appendChild(btn);
  }

  const stunBtn = document.createElement('button');
  stunBtn.textContent = 'Stun-Break Silkinme';
  styleButton(stunBtn, false, 'cyan');
  stunBtn.addEventListener('click', () => rig.triggerStunBreakFeedback());

  const shudderBtn = document.createElement('button');
  shudderBtn.textContent = 'Direnç Darbesi';
  styleButton(shudderBtn, false, 'gold');
  shudderBtn.addEventListener('click', () => rig.triggerResistantHitShudder());
  utilityRow.append(stunBtn, shudderBtn);

  for (const spd of SPEED_OPTIONS) {
    const btn = document.createElement('button');
    btn.textContent = `${spd.toFixed(spd === 0.25 ? 2 : 1)}x`;
    btn.addEventListener('click', () => {
      speedMult = spd;
      updateControlsUi();
    });
    speedButtons.set(spd, btn);
    utilityRow.appendChild(btn);
  }

  const stepOneFrame = (): void => {
    simTimeSec += SINGLE_FRAME_DT * speedMult;
    renderTick(SINGLE_FRAME_DT * speedMult);
  };

  const pauseBtn = document.createElement('button');
  pauseBtn.addEventListener('click', () => {
    paused = !paused;
    updateControlsUi();
  });

  const stepBtn = document.createElement('button');
  stepBtn.textContent = '+1 Kare (16ms)';
  styleButton(stepBtn, false, 'gold');
  stepBtn.addEventListener('click', () => {
    if (paused) stepOneFrame();
  });

  const facingBtn = document.createElement('button');
  facingBtn.addEventListener('click', () => {
    facingX = facingX < 0 ? 1 : -1;
    updateControlsUi();
  });

  const swayBtn = document.createElement('button');
  swayBtn.addEventListener('click', () => {
    const idx = SWAY_MODES.findIndex((m) => m.id === swayMode);
    swayMode = SWAY_MODES[(idx + 1) % SWAY_MODES.length]!.id;
    updateControlsUi();
  });

  const bonesBtn = document.createElement('button');
  bonesBtn.textContent = 'Kemikler (B)';
  bonesBtn.addEventListener('click', () => {
    showBones = !showBones;
    if (activeTab === 'blind_bell') {
      boneLines.visible = showBones;
      jointPoints.visible = showBones;
    }
    updateControlsUi();
  });

  const hitboxBtn = document.createElement('button');
  hitboxBtn.textContent = 'Hitbox (H)';
  hitboxBtn.addEventListener('click', () => {
    showHitboxes = !showHitboxes;
    if (activeTab === 'blind_bell') {
      bodyHitboxLoop.visible = showHitboxes;
      bellHitboxLoop.visible = showHitboxes;
      pendulumRod.visible = showHitboxes;
    }
    updateControlsUi();
  });

  const toggleBg = (): void => {
    darkBg = !darkBg;
    const bgHex = darkBg ? BG_INK_HEX : BG_PARCHMENT_HEX;
    scene.background = darkBg ? bgInkColor : bgParchmentColor;
    renderer.setClearColor(bgHex, 1);
    wrapper.style.background = darkBg ? PAL_INK : PAL_ASH_PARCHMENT;
    updateControlsUi();
  };

  const bgBtn = document.createElement('button');
  bgBtn.addEventListener('click', toggleBg);
  utilityRow.append(pauseBtn, stepBtn, facingBtn, swayBtn, bonesBtn, hitboxBtn, bgBtn);

  // Build Archer tab controls
  let syncDrawSliderUi: ((pct: number) => void) | null = null;
  for (const st of RIG_LAB_ARCHER_STATES) {
    const btn = document.createElement('button');
    btn.textContent = st.label;
    btn.addEventListener('click', () => {
      archerState = st.id;
      if (st.id === 'idle' && archerDrawPct > 0) {
        archerDrawPct = 0;
        syncDrawSliderUi?.(0);
      } else if ((st.id === 'draw' || st.id === 'focus') && archerDrawPct === 0) {
        archerDrawPct = 85;
        syncDrawSliderUi?.(85);
      }
      if (st.id === 'release') archerRig?.triggerRelease();
      if (st.id === 'hurt') archerRig?.triggerHurt();
      if (st.id === 'disruptor') archerRig?.triggerDisruptor();
      archerRig?.setDefeat(st.id === 'defeat');
      updateControlsUi();
    });
    archerStateButtons.set(st.id, btn);
    archerStateRow.appendChild(btn);
  }

  for (const wp of RIG_LAB_ARCHER_WEAPONS) {
    const btn = document.createElement('button');
    btn.textContent = wp.label;
    btn.addEventListener('click', () => {
      archerWeapon = wp.id;
      updateControlsUi();
    });
    archerWeaponButtons.set(wp.id, btn);
    archerWeaponRow.appendChild(btn);
  }

  const aimSlider = makeSlider(
    'Nişan Açısı',
    -45,
    75,
    1,
    archerAimDeg,
    (v) => `${Math.round(v)}°`,
    (v) => {
      archerAimDeg = v;
      // Dragging aim while idle/defeat raises the bow into live Draw preview so aim angle is immediately visible
      if (archerState === 'idle' || archerState === 'defeat') {
        archerState = 'draw';
        archerRig?.setDefeat(false);
        updateControlsUi();
      }
    },
  );
  const drawSlider = makeSlider(
    'Germe',
    0,
    100,
    1,
    archerDrawPct,
    (v) => `${Math.round(v)}%`,
    (v) => {
      archerDrawPct = v;
      if (v > 0 && archerState !== 'draw' && archerState !== 'focus') {
        archerState = 'draw';
        archerRig?.setDefeat(false);
        updateControlsUi();
      } else if (v === 0 && archerState === 'draw') {
        archerState = 'idle';
        updateControlsUi();
      }
    },
  );
  syncDrawSliderUi = (pct: number) => {
    drawSlider.input.value = String(pct);
    drawSlider.valEl.textContent = `${Math.round(pct)}%`;
  };
  const windSlider = makeSlider(
    'Rüzgâr',
    -1,
    1,
    0.05,
    archerWind,
    (v) => v.toFixed(2),
    (v) => {
      archerWind = v;
    },
  );
  const archerDebugBtn = document.createElement('button');
  archerDebugBtn.textContent = 'İskelet / IK / Pivot Göster';
  archerDebugBtn.addEventListener('click', () => {
    archerShowDebug = !archerShowDebug;
    boneLines.visible = archerShowDebug;
    jointPoints.visible = archerShowDebug;
    archerAnchors.visible = archerShowDebug;
    updateControlsUi();
  });
  const archerBgBtn = document.createElement('button');
  archerBgBtn.addEventListener('click', toggleBg);
  archerSliderRow.append(
    aimSlider.wrap,
    drawSlider.wrap,
    windSlider.wrap,
    archerDebugBtn,
    archerBgBtn,
  );

  updateControlsUi();

  const updateGizmos = (): void => {
    const isArcher = activeTab === 'archer';
    const showSkeleton = isArcher ? archerShowDebug : showBones;
    const activePairs = isArcher ? archerBonePairs : bonePairs;
    const activeList = isArcher ? archerBones : allBones;

    if (showSkeleton) {
      const segCount = Math.min(maxBoneSegs, activePairs.length);
      for (let i = 0; i < segCount; i++) {
        const [parentBone, childBone] = activePairs[i]!;
        parentBone.getWorldPosition(tmpA);
        childBone.getWorldPosition(tmpB);
        const o = i * 6;
        boneLinePositions[o] = tmpA.x;
        boneLinePositions[o + 1] = tmpA.y;
        boneLinePositions[o + 2] = 2;
        boneLinePositions[o + 3] = tmpB.x;
        boneLinePositions[o + 4] = tmpB.y;
        boneLinePositions[o + 5] = 2;
      }
      boneLineGeo.setDrawRange(0, segCount * 2);
      boneLineAttr.needsUpdate = true;

      const ptCount = Math.min(maxJointPts, activeList.length);
      for (let i = 0; i < ptCount; i++) {
        activeList[i]!.getWorldPosition(tmpA);
        const o = i * 3;
        jointPositions[o] = tmpA.x;
        jointPositions[o + 1] = tmpA.y;
        jointPositions[o + 2] = 2.05;
      }
      jointGeo.setDrawRange(0, ptCount);
      jointAttr.needsUpdate = true;
    }

    if (isArcher && archerShowDebug && archerRig) {
      const dbg = archerRig.getDebugReadout();
      archerAnchorPositions[0] = dbg.bowUpperTipWorld.x;
      archerAnchorPositions[1] = dbg.bowUpperTipWorld.y;
      archerAnchorPositions[2] = 2.1;
      archerAnchorPositions[3] = dbg.bowLowerTipWorld.x;
      archerAnchorPositions[4] = dbg.bowLowerTipWorld.y;
      archerAnchorPositions[5] = 2.1;
      archerAnchorPositions[6] = dbg.bowGripWorld.x;
      archerAnchorPositions[7] = dbg.bowGripWorld.y;
      archerAnchorPositions[8] = 2.1;
      archerAnchorPositions[9] = dbg.nockWorld.x;
      archerAnchorPositions[10] = dbg.nockWorld.y;
      archerAnchorPositions[11] = 2.1;
      archerAnchorPositions[12] = dbg.quiverGrabWorld.x;
      archerAnchorPositions[13] = dbg.quiverGrabWorld.y;
      archerAnchorPositions[14] = 2.1;
      archerAnchorAttr.needsUpdate = true;
    }

    if (!isArcher && showHitboxes) {
      bodyHitboxLoop.position.set(rig.root.position.x, rig.root.position.y, 2.1);

      rig.parts.bellPivot.getWorldPosition(tmpA);
      const bellAngle = rig.parts.bellPivot.rotation.z;
      const bellWorldX = tmpA.x + Math.sin(bellAngle) * BLIND_BELL_PENDULUM_LENGTH;
      const bellWorldY = tmpA.y - Math.cos(bellAngle) * BLIND_BELL_PENDULUM_LENGTH;

      pendulumRodPositions[0] = tmpA.x;
      pendulumRodPositions[1] = tmpA.y;
      pendulumRodPositions[2] = 2.1;
      pendulumRodPositions[3] = bellWorldX;
      pendulumRodPositions[4] = bellWorldY;
      pendulumRodPositions[5] = 2.1;
      pendulumRodAttr.needsUpdate = true;

      bellHitboxLoop.position.set(bellWorldX, bellWorldY, 2.1);
    }
  };

  const renderTick = (stepDt: number): void => {
    if (activeTab === 'archer') {
      if (archerRig) {
        const drawRatio = archerDrawPct / 100;
        archerRig.setAimState({
          aimAngleRad: (archerAimDeg * Math.PI) / 180,
          drawRatio,
          drawFrameIndex: drawRatio < 0.25 ? 0 : drawRatio < 0.6 ? 1 : drawRatio < 0.9 ? 2 : 3,
          sweetSpotActive: drawRatio >= 0.92,
          tremorAngleRad: 0,
          activeBowId: archerWeapon === 'disruptor' ? 'hunter' : archerWeapon,
          windForce: archerWind * 4.5,
          isFocusActive: archerState === 'focus',
          isDefeated: archerState === 'defeat',
          stateOverride: archerState,
          weaponOverride: archerWeapon,
        });
        archerRig.update(stepDt);
        const dbg = archerRig.getDebugReadout();
        telemetryEl.textContent = `state=${dbg.state} | weapon=${dbg.weaponProfile} | flex=${dbg.bowFlex.toFixed(2)} | bones=${archerBones.length} | t=${simTimeSec.toFixed(2)}s`;
      } else {
        telemetryEl.textContent = 'Avcı 14-Parça yükleniyor...';
      }
      updateGizmos();
      renderer.render(scene, camera);
      return;
    }

    const snap = buildRigLabBossSnapshot(preset, simTimeSec, {
      facingX,
      swayMode,
    });
    rig.syncState(snap, stepDt);
    rig.root.updateMatrixWorld(true);
    updateGizmos();
    telemetryEl.textContent = `clip=${rig.getAnimClip()} | bones=${allBones.length} | t=${simTimeSec.toFixed(2)}s | facing=${facingX < 0 ? '-X' : '+X'}`;
    renderer.render(scene, camera);
  };

  const onResize = (): void => {
    if (disposed) return;
    const w = Math.max(1, container.clientWidth || window.innerWidth || 1280);
    const h = Math.max(1, container.clientHeight || window.innerHeight || 720);
    applyCameraForTab();
    renderer.setPixelRatio(clampDevicePixelRatio(window.devicePixelRatio || 1));
    renderer.setSize(w, h);
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.code === 'Space') {
      event.preventDefault();
      paused = !paused;
      updateControlsUi();
    } else if (event.code === 'KeyB') {
      if (activeTab === 'archer') {
        archerShowDebug = !archerShowDebug;
        boneLines.visible = archerShowDebug;
        jointPoints.visible = archerShowDebug;
        archerAnchors.visible = archerShowDebug;
      } else {
        showBones = !showBones;
        boneLines.visible = showBones;
        jointPoints.visible = showBones;
      }
      updateControlsUi();
    } else if (event.code === 'KeyH') {
      if (activeTab === 'blind_bell') {
        showHitboxes = !showHitboxes;
        bodyHitboxLoop.visible = showHitboxes;
        bellHitboxLoop.visible = showHitboxes;
        pendulumRod.visible = showHitboxes;
      }
      updateControlsUi();
    } else if (paused && (event.code === 'ArrowRight' || event.key === '.')) {
      stepOneFrame();
    }
  };

  window.addEventListener('resize', onResize);
  window.addEventListener('keydown', onKeyDown);

  const animate = (nowMs: number): void => {
    if (disposed) return;
    const rawDt = lastFrameMs === 0 ? SINGLE_FRAME_DT : (nowMs - lastFrameMs) / 1000;
    lastFrameMs = nowMs;
    const safeDt = Number.isFinite(rawDt) && rawDt > 0 ? Math.min(rawDt, 0.05) : 0;
    const stepDt = paused ? 0 : safeDt * speedMult;
    simTimeSec += stepDt;
    renderTick(stepDt);
    rafId = window.requestAnimationFrame(animate);
  };

  renderTick(0);
  rafId = window.requestAnimationFrame(animate);

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    window.cancelAnimationFrame(rafId);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('keydown', onKeyDown);
    rig.dispose();
    archerRig?.dispose();
    archerRig = null;
    for (const tex of loadedTextures) tex.dispose();
    loadedTextures.length = 0;
    boneLineGeo.dispose();
    boneLineMat.dispose();
    jointGeo.dispose();
    jointMat.dispose();
    archerAnchorGeo.dispose();
    archerAnchorMat.dispose();
    bodyHitboxGeo.dispose();
    bodyHitboxMat.dispose();
    bellHitboxGeo.dispose();
    bellHitboxMat.dispose();
    pendulumRodGeo.dispose();
    pendulumRodMat.dispose();
    renderer.dispose();
    wrapper.remove();
  };

  return { dispose };
}
