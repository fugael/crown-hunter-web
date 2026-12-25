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
  type BlindBellRig,
  createBlindBellRig,
  resolveBlindBellSpritePaths,
} from './BlindBellRig';
import { clampDevicePixelRatio } from './dioramaConstants';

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

const SWAY_MODES: readonly { id: RigLabSwayMode; label: string }[] = [
  { id: 'off', label: 'Salınım: Kapalı' },
  { id: 'normal', label: 'Salınım: Normal' },
  { id: 'heavy', label: 'Salınım: Sert' },
];

const SPEED_OPTIONS: readonly number[] = [1.0, 0.5, 0.25];
const SINGLE_FRAME_DT = 1 / 60;
const ORTHO_HALF_HEIGHT = 3.85;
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
 * Isolated `?riglab=1` live preview room for inspecting the 11-bone Blind Bell rig,
 * bone hierarchy gizmo, hitbox circles, and frame-by-frame wing articulation.
 */
export function mountRigLabPreview(container: HTMLElement): RigLabPreviewHandle {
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

  // Lazy-load all 4 engraving textures (visible fallback remains during load or failure)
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
        // Keep visible fallback silhouette cleanly on load error
      },
    );
  };

  loadTex(spritePaths.torsoPath, (tex) => rig.setPartTextures({ torso: tex }));
  loadTex(spritePaths.wingFrontPath, (tex) =>
    rig.setPartTextures({ wingFront: tex }),
  );
  loadTex(spritePaths.wingBackPath, (tex) =>
    rig.setPartTextures({ wingBack: tex }),
  );
  loadTex(spritePaths.bellPath, (tex) => rig.setPartTextures({ bell: tex }));

  // Pre-collect bone pairs once for zero-GC skeleton gizmo updates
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

  const boneLinePositions = new Float32Array(Math.max(1, bonePairs.length) * 6);
  const boneLineGeo = new THREE.BufferGeometry();
  const boneLineAttr = new THREE.BufferAttribute(boneLinePositions, 3);
  boneLineGeo.setAttribute('position', boneLineAttr);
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

  const jointPositions = new Float32Array(Math.max(1, allBones.length) * 3);
  const jointGeo = new THREE.BufferGeometry();
  const jointAttr = new THREE.BufferAttribute(jointPositions, 3);
  jointGeo.setAttribute('position', jointAttr);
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

  // Pre-allocated hitbox & pendulum verification gizmos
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

  // Pre-allocated scratch vectors (ZERO GC in frame loop)
  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();

  // Top gothic header strip (DOM element builders + textContent only)
  const topBar = document.createElement('div');
  topBar.style.position = 'absolute';
  topBar.style.top = '0';
  topBar.style.left = '0';
  topBar.style.right = '0';
  topBar.style.display = 'flex';
  topBar.style.alignItems = 'center';
  topBar.style.justifyContent = 'space-between';
  topBar.style.padding = '10px 16px';
  topBar.style.background = 'rgba(14, 14, 16, 0.86)';
  topBar.style.borderBottom = `1px solid ${PAL_DARK_BRUSH}`;
  wrapper.appendChild(topBar);

  const titleWrap = document.createElement('div');
  titleWrap.style.display = 'flex';
  titleWrap.style.alignItems = 'baseline';
  titleWrap.style.gap = '14px';
  const titleEl = document.createElement('span');
  titleEl.textContent = 'RIG LAB · KÖR ÇAN';
  titleEl.style.fontFamily = "'Cinzel', Georgia, serif";
  titleEl.style.fontWeight = '600';
  titleEl.style.fontSize = '15px';
  titleEl.style.letterSpacing = '0.14em';
  titleEl.style.color = PAL_OLD_GOLD;
  const telemetryEl = document.createElement('span');
  telemetryEl.style.fontFamily = 'monospace';
  telemetryEl.style.fontSize = '12px';
  telemetryEl.style.color = PAL_ASH_PARCHMENT;
  titleWrap.append(titleEl, telemetryEl);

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

  // Bottom gothic director bar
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
  bottomBar.append(presetRow, utilityRow);

  const presetButtons = new Map<RigLabPresetId, HTMLButtonElement>();
  const speedButtons = new Map<number, HTMLButtonElement>();

  const updateControlsUi = (): void => {
    for (const [id, btn] of presetButtons) {
      styleButton(btn, id === preset, 'red');
    }
    for (const [spd, btn] of speedButtons) {
      styleButton(btn, spd === speedMult, 'gold');
    }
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
  };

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
    boneLines.visible = showBones;
    jointPoints.visible = showBones;
    updateControlsUi();
  });

  const hitboxBtn = document.createElement('button');
  hitboxBtn.textContent = 'Hitbox (H)';
  hitboxBtn.addEventListener('click', () => {
    showHitboxes = !showHitboxes;
    bodyHitboxLoop.visible = showHitboxes;
    bellHitboxLoop.visible = showHitboxes;
    pendulumRod.visible = showHitboxes;
    updateControlsUi();
  });

  const bgBtn = document.createElement('button');
  bgBtn.addEventListener('click', () => {
    darkBg = !darkBg;
    const bgHex = darkBg ? BG_INK_HEX : BG_PARCHMENT_HEX;
    scene.background = darkBg ? bgInkColor : bgParchmentColor;
    renderer.setClearColor(bgHex, 1);
    wrapper.style.background = darkBg ? PAL_INK : PAL_ASH_PARCHMENT;
    updateControlsUi();
  });

  utilityRow.append(
    pauseBtn,
    stepBtn,
    facingBtn,
    swayBtn,
    bonesBtn,
    hitboxBtn,
    bgBtn,
  );
  updateControlsUi();

  const updateGizmos = (): void => {
    if (showBones) {
      for (let i = 0; i < bonePairs.length; i++) {
        const [parentBone, childBone] = bonePairs[i]!;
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
      boneLineAttr.needsUpdate = true;

      for (let i = 0; i < allBones.length; i++) {
        allBones[i]!.getWorldPosition(tmpA);
        const o = i * 3;
        jointPositions[o] = tmpA.x;
        jointPositions[o + 1] = tmpA.y;
        jointPositions[o + 2] = 2.05;
      }
      jointAttr.needsUpdate = true;
    }

    if (showHitboxes) {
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
    const nextAspect = w / h;
    camera.left = -ORTHO_HALF_HEIGHT * nextAspect;
    camera.right = ORTHO_HALF_HEIGHT * nextAspect;
    camera.top = ORTHO_HALF_HEIGHT;
    camera.bottom = -ORTHO_HALF_HEIGHT;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(clampDevicePixelRatio(window.devicePixelRatio || 1));
    renderer.setSize(w, h);
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.code === 'Space') {
      event.preventDefault();
      paused = !paused;
      updateControlsUi();
    } else if (event.code === 'KeyB') {
      showBones = !showBones;
      boneLines.visible = showBones;
      jointPoints.visible = showBones;
      updateControlsUi();
    } else if (event.code === 'KeyH') {
      showHitboxes = !showHitboxes;
      bodyHitboxLoop.visible = showHitboxes;
      bellHitboxLoop.visible = showHitboxes;
      pendulumRod.visible = showHitboxes;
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
    for (const tex of loadedTextures) {
      tex.dispose();
    }
    loadedTextures.length = 0;
    boneLineGeo.dispose();
    boneLineMat.dispose();
    jointGeo.dispose();
    jointMat.dispose();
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
