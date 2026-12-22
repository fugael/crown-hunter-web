import * as THREE from 'three';
import {
  BLIND_BELL_PENDULUM_LENGTH,
  BLIND_BELL_PIVOT_OFFSET_Y,
  type BlindBellSnapshot,
} from '../core/ai/bosses/BlindBellBoss';

export interface BlindBellRig {
  readonly root: THREE.Group;
  syncState(snapshot: BlindBellSnapshot, dt: number): void;
  triggerHitFlash(colorHex?: number, durationSec?: number): void;
  dispose(): void;
}

const INK_BLACK_HEX = 0x0e0e10;
const PAPER_WHITE_HEX = 0xf2efe9;
const BLOOD_RED_HEX = 0xb81d24;
const ICE_CYAN_HEX = 0x29b6c9;
const OLD_GOLD_HEX = 0xc9a45c;
const BRONZE_HEX = 0x8d6e3f;

function buildWingGeometry(direction: 1 | -1): THREE.ShapeGeometry {
  const s = new THREE.Shape();
  s.moveTo(0, 0.12);
  s.quadraticCurveTo(direction * 1.15, 1.05, direction * 2.55, 0.62);
  s.lineTo(direction * 2.18, 0.14);
  s.lineTo(direction * 2.42, -0.08);
  s.lineTo(direction * 1.65, -0.26);
  s.lineTo(direction * 1.82, -0.52);
  s.quadraticCurveTo(direction * 0.85, -0.42, 0, -0.18);
  s.closePath();
  return new THREE.ShapeGeometry(s);
}

function buildBellBodyGeometry(): THREE.ShapeGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.24, 0.42);
  s.quadraticCurveTo(-0.36, 0.05, -0.58, -0.44);
  s.lineTo(0.58, -0.44);
  s.quadraticCurveTo(0.36, 0.05, 0.24, 0.42);
  s.closePath();
  return new THREE.ShapeGeometry(s);
}

/**
 * Towering monochrome eyeless raven clutching a swinging cracked bronze bell (F55).
 * Purely diegetic cues: cyan/gold sheen on the bell, crimson acoustic wave on sound lock,
 * and vibrating cyan echo rings while deafened.
 */
export function createBlindBellRig(): BlindBellRig {
  const root = new THREE.Group();
  root.name = 'Boss:BlindBell';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const bodyMat = new THREE.MeshBasicMaterial({
    color: INK_BLACK_HEX,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const ivoryMat = new THREE.MeshBasicMaterial({
    color: PAPER_WHITE_HEX,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const bronzeMat = new THREE.MeshBasicMaterial({
    color: BRONZE_HEX,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const goldTrimMat = new THREE.MeshBasicMaterial({
    color: OLD_GOLD_HEX,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const soundRingMat = new THREE.MeshBasicMaterial({
    color: BLOOD_RED_HEX,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const deafenRingMat = new THREE.MeshBasicMaterial({
    color: ICE_CYAN_HEX,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const bellGlintMat = new THREE.MeshBasicMaterial({
    color: ICE_CYAN_HEX,
    transparent: true,
    opacity: 0.45,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const parryGlintMat = new THREE.MeshBasicMaterial({
    color: OLD_GOLD_HEX,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const parryCoreMat = new THREE.MeshBasicMaterial({
    color: PAPER_WHITE_HEX,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  materials.push(
    bodyMat,
    ivoryMat,
    bronzeMat,
    goldTrimMat,
    soundRingMat,
    deafenRingMat,
    bellGlintMat,
    parryGlintMat,
    parryCoreMat,
  );

  // Raven torso + pale tattered shroud
  const torsoGeo = new THREE.CircleGeometry(0.92, 12);
  const torso = new THREE.Mesh(torsoGeo, bodyMat);
  torso.scale.set(1.25, 0.9, 1);

  const shroudGeo = new THREE.RingGeometry(0.55, 0.88, 10, 1, 0.2, Math.PI * 1.4);
  const shroud = new THREE.Mesh(shroudGeo, ivoryMat);
  shroud.position.set(0, 0.08, 0.01);

  // Eyeless blindfolded raven head + sharp curved beak
  const headGroup = new THREE.Group();
  headGroup.position.set(0.88, 0.42, 0.02);
  const headGeo = new THREE.CircleGeometry(0.42, 10);
  const headMesh = new THREE.Mesh(headGeo, bodyMat);

  const blindfoldGeo = new THREE.PlaneGeometry(0.68, 0.16);
  const blindfoldMesh = new THREE.Mesh(blindfoldGeo, ivoryMat);
  blindfoldMesh.position.set(0.06, 0.05, 0.01);
  blindfoldMesh.rotation.z = -0.14;

  const beakShape = new THREE.Shape();
  beakShape.moveTo(0.28, 0.14);
  beakShape.lineTo(0.88, -0.05);
  beakShape.lineTo(0.25, -0.16);
  beakShape.closePath();
  const beakGeo = new THREE.ShapeGeometry(beakShape);
  const beakMesh = new THREE.Mesh(beakGeo, ivoryMat);
  beakMesh.position.z = 0.01;

  // Gold-white Sekiro-style Parry glint on the blindfolded head during the 0.30s dive window
  const parryRingGeo = new THREE.RingGeometry(0.18, 0.34, 16);
  const parryRing = new THREE.Mesh(parryRingGeo, parryGlintMat);
  parryRing.position.set(0.24, 0.06, 0.03);
  const parryStarGeo = new THREE.PlaneGeometry(1.15, 0.08);
  const parryStarH = new THREE.Mesh(parryStarGeo, parryCoreMat);
  parryStarH.position.set(0.24, 0.06, 0.035);
  const parryStarV = new THREE.Mesh(parryStarGeo, parryCoreMat);
  parryStarV.position.set(0.24, 0.06, 0.035);
  parryStarV.rotation.z = Math.PI * 0.5;

  headGroup.add(headMesh, blindfoldMesh, beakMesh, parryRing, parryStarH, parryStarV);

  // Towering tattered left/right wings
  const leftWingPivot = new THREE.Group();
  leftWingPivot.position.set(-0.22, 0.22, -0.02);
  const leftWingGeo = buildWingGeometry(-1);
  const leftWing = new THREE.Mesh(leftWingGeo, bodyMat);
  leftWingPivot.add(leftWing);

  const rightWingPivot = new THREE.Group();
  rightWingPivot.position.set(0.22, 0.22, -0.02);
  const rightWingGeo = buildWingGeometry(1);
  const rightWing = new THREE.Mesh(rightWingGeo, bodyMat);
  rightWingPivot.add(rightWing);

  // Swinging Cracked Bronze Bell hanging beneath talons (exact parity with BlindBellBoss hitbox)
  const bellPivot = new THREE.Group();
  bellPivot.position.set(0, BLIND_BELL_PIVOT_OFFSET_Y, 0.03);

  const chainGeo = new THREE.PlaneGeometry(0.09, 0.52);
  const chainMesh = new THREE.Mesh(chainGeo, goldTrimMat);
  chainMesh.position.y = -0.26;

  const bellBodyGeo = buildBellBodyGeometry();
  const bellMesh = new THREE.Mesh(bellBodyGeo, bronzeMat);
  bellMesh.position.y = -BLIND_BELL_PENDULUM_LENGTH;

  const crackGeo = new THREE.PlaneGeometry(0.07, 0.62);
  const crackMesh = new THREE.Mesh(crackGeo, bodyMat);
  crackMesh.position.set(0.08, -0.82, 0.01);
  crackMesh.rotation.z = 0.22;

  const rimGeo = new THREE.PlaneGeometry(1.22, 0.1);
  const rimMesh = new THREE.Mesh(rimGeo, goldTrimMat);
  rimMesh.position.set(0, -1.2, 0.01);

  const bellGlintGeo = new THREE.RingGeometry(0.62, 0.78, 24);
  const bellGlint = new THREE.Mesh(bellGlintGeo, bellGlintMat);
  bellGlint.position.set(0, -0.82, 0.015);

  bellPivot.add(chainMesh, bellMesh, crackMesh, rimMesh, bellGlint);

  // Acoustic sound-lock crimson wave + deafened cyan echo halo
  const soundRingGeo = new THREE.RingGeometry(1.15, 1.38, 32);
  const soundRing = new THREE.Mesh(soundRingGeo, soundRingMat);
  soundRing.position.set(0, -0.5, 0.04);

  const deafenRingGeo = new THREE.RingGeometry(0.92, 1.14, 28);
  const deafenRing = new THREE.Mesh(deafenRingGeo, deafenRingMat);
  deafenRing.position.set(0, -0.65, 0.04);

  geometries.push(
    torsoGeo,
    shroudGeo,
    headGeo,
    blindfoldGeo,
    beakGeo,
    parryRingGeo,
    parryStarGeo,
    leftWingGeo,
    rightWingGeo,
    chainGeo,
    bellBodyGeo,
    crackGeo,
    rimGeo,
    bellGlintGeo,
    soundRingGeo,
    deafenRingGeo,
  );

  root.add(
    leftWingPivot,
    rightWingPivot,
    torso,
    shroud,
    headGroup,
    bellPivot,
    soundRing,
    deafenRing,
  );

  let flapTime = 0;
  let flashRemaining = 0;

  const syncState = (snapshot: BlindBellSnapshot, dt: number): void => {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    flapTime += safeDt;

    root.visible = snapshot.active;
    if (!snapshot.active) return;

    root.position.set(snapshot.x, snapshot.y, 0.05);
    root.scale.x = snapshot.facingX;

    // Wing flap cadence adapts to state (heavy majestic sweep -> frantic deafened flutter)
    const flapSpeed =
      snapshot.state === 'deafened'
        ? 15
        : snapshot.state === 'lightning_dive'
          ? 2.5
          : snapshot.phase === 2
            ? 7.2
            : 5.4;
    const flapAmp = snapshot.state === 'lightning_dive' ? 0.18 : 0.62;
    const wingAngle = Math.sin(flapTime * flapSpeed) * flapAmp;
    leftWingPivot.rotation.z = wingAngle;
    rightWingPivot.rotation.z = -wingAngle;

    // Swinging cracked bronze bell (compensate root.scale.x mirror so world X matches hitbox)
    bellPivot.rotation.z = snapshot.bellSwayRad * snapshot.facingX;
    bellGlintMat.opacity =
      snapshot.state === 'deafened'
        ? 0.92
        : 0.34 + Math.sin(flapTime * 4.5) * 0.18;
    bellGlintMat.color.setHex(
      snapshot.state === 'bell_tolling' ? OLD_GOLD_HEX : ICE_CYAN_HEX,
    );

    // Parry window glint (sharp gold-white flash during final 0.30s of lightning dive)
    const inParryWindow =
      snapshot.state === 'lightning_dive' &&
      snapshot.timeToImpactSec > 0 &&
      snapshot.timeToImpactSec <= 0.3;
    if (inParryWindow) {
      const pulse = 0.8 + Math.sin(flapTime * 36) * 0.2;
      parryGlintMat.opacity = 0.95;
      parryCoreMat.opacity = 0.98;
      parryRing.scale.setScalar(1.0 + pulse * 0.45);
      parryStarH.scale.setScalar(0.85 + pulse * 0.4);
      parryStarV.scale.setScalar(0.85 + pulse * 0.4);
    } else {
      parryGlintMat.opacity = 0;
      parryCoreMat.opacity = 0;
    }

    // Crimson acoustic wave when locked onto hunter sound
    if (snapshot.state === 'sound_lock' || snapshot.state === 'bell_tolling') {
      const pulse = (flapTime * 2.8) % 1;
      soundRing.scale.setScalar(0.8 + pulse * 2.3);
      soundRingMat.color.setHex(
        snapshot.state === 'sound_lock' ? BLOOD_RED_HEX : OLD_GOLD_HEX,
      );
      soundRingMat.opacity = (1 - pulse) * 0.78;
    } else {
      soundRingMat.opacity = 0;
    }

    // Cyan vibrating echo ring while deafened (2x damage window!)
    if (snapshot.isDeafened) {
      const pulse = (flapTime * 4.2) % 1;
      deafenRing.scale.setScalar(0.95 + pulse * 1.4);
      deafenRingMat.opacity = (1 - pulse) * 0.85;
    } else {
      deafenRingMat.opacity = 0;
    }

    if (flashRemaining > 0) {
      flashRemaining = Math.max(0, flashRemaining - safeDt);
      if (flashRemaining === 0) {
        bodyMat.color.setHex(INK_BLACK_HEX);
      }
    }
  };

  const triggerHitFlash = (
    colorHex = PAPER_WHITE_HEX,
    durationSec = 0.065,
  ): void => {
    bodyMat.color.setHex(colorHex);
    flashRemaining = Math.max(flashRemaining, durationSec);
  };

  const dispose = (): void => {
    for (const geo of geometries) geo.dispose();
    for (const mat of materials) mat.dispose();
  };

  return {
    root,
    syncState,
    triggerHitFlash,
    dispose,
  };
}
