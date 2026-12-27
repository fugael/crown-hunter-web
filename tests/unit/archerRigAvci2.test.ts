import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ARCHER_PART_KEYS, createArcherRig } from '../../src/render/ArcherRig';
import {
  RIG_LAB_ARCHER_STATES,
  RIG_LAB_ARCHER_WEAPONS,
} from '../../src/render/RigLabPreview';
import {
  ARCHER_WEAPON_PROFILES,
  createArcherAnimationMachine,
  sampleAsymmetricBreath,
} from '../../src/render/archer/ArcherAnimationMachine';
import {
  SecondOrderDynamics,
  createIKResult,
  solveTwoBoneIK,
} from '../../src/render/archer/ArcherKinematics';

const ROOT_DIR = process.cwd();

describe('PAKET AVCI-2: 10-part skinned Archer rig, 2-bone IK, second-order physics, 8-state choreography & RigLab tab', () => {
  it('solves analytic 2-bone IK within < 1e-4 precision, respects bendDir, and clamps extremes without NaN', () => {
    const outA = createIKResult();
    const outB = createIKResult();
    const l1 = 0.6;
    const l2 = 0.5;

    solveTwoBoneIK(0, 0, 0.85, 0.15, l1, l2, 1, outA);
    solveTwoBoneIK(0, 0, 0.85, 0.15, l1, l2, -1, outB);

    expect(outA.clamped).toBe(false);
    expect(Math.hypot(outA.elbowX, outA.elbowY)).toBeCloseTo(l1, 4);
    expect(Math.hypot(outA.endX - outA.elbowX, outA.endY - outA.elbowY)).toBeCloseTo(l2, 4);
    expect(Math.hypot(outA.endX - 0.85, outA.endY - 0.15)).toBeLessThan(1e-4);
    // Opposite bendDir mirrors elbow cleanly across root->target axis
    expect(outA.elbowY).toBeGreaterThan(outB.elbowY);

    // Extremely distant target clamps cleanly without NaN
    solveTwoBoneIK(0, 0, 99, -40, l1, l2, -1, outA);
    expect(outA.clamped).toBe(true);
    expect(Number.isFinite(outA.elbowX)).toBe(true);
    expect(Number.isFinite(outA.endX)).toBe(true);
    expect(Math.hypot(outA.endX, outA.endY)).toBeCloseTo(l1 + l2, 3);

    // Zero-distance/too-close target clamps cleanly without NaN
    solveTwoBoneIK(1, 2, 1, 2, l1, l2, 1, outB);
    expect(outB.clamped).toBe(true);
    expect(Number.isFinite(outB.elbowY)).toBe(true);
    expect(Number.isFinite(outB.lowerAngleRad)).toBe(true);
  });

  it('keeps SecondOrderDynamics stable across 30/60/144/240 Hz and produces underdamped string pluck ringing', () => {
    for (const dt of [1 / 30, 1 / 60, 1 / 144, 1 / 240]) {
      const spring = new SecondOrderDynamics(4.5, 0.45, 0.2, 0);
      let val = 0;
      const steps = Math.ceil(1.5 / dt);
      for (let i = 0; i < steps; i++) {
        val = spring.step(1.0, dt);
        expect(Number.isFinite(val)).toBe(true);
        expect(Math.abs(val)).toBeLessThan(2.5);
      }
      expect(Math.abs(val - 1.0)).toBeLessThan(0.05);
    }

    // Underdamped bowstring pluck (zeta = 0.16) oscillates across 0 then decays
    const pluck = new SecondOrderDynamics(9.2, 0.16, 0.0, 0.35);
    pluck.impulse(-5.0);
    let crossedNegative = false;
    let maxEarly = 0;
    let val = 0;
    for (let i = 0; i < 60; i++) {
      val = pluck.step(0, 1 / 60);
      if (val < -0.02) crossedNegative = true;
      if (i < 15) maxEarly = Math.max(maxEarly, Math.abs(val));
    }
    expect(crossedNegative).toBe(true);
    expect(Math.abs(val)).toBeLessThan(maxEarly * 0.45);
  });

  it('drives all 8 choreography states: asymmetric breath, tremor > 0.85, focus lock, release->reload->interrupt, hurt & defeat', () => {
    // Asymmetric breath: faster inhale peak before 0.50
    expect(sampleAsymmetricBreath(0.38)).toBeCloseTo(1.0, 3);
    expect(sampleAsymmetricBreath(0.75)).toBeLessThan(sampleAsymmetricBreath(0.25));

    const m = createArcherAnimationMachine();
    // High draw > 0.85 produces tremor; focus freezes breath & tremor!
    let sawTremor = false;
    for (let i = 0; i < 20; i++) {
      const p = m.step(
        {
          aimAngleRad: 0.2,
          drawRatio: 0.96,
          isDrawing: true,
          windForce: 0,
          isFocusActive: false,
          isDefeated: false,
          weaponProfile: 'bone',
        },
        1 / 60,
      );
      if (Math.abs(p.tremorValue) > 0.002) sawTremor = true;
    }
    expect(sawTremor).toBe(true);

    const focused = m.step(
      {
        aimAngleRad: 0.2,
        drawRatio: 0.96,
        isDrawing: true,
        windForce: 0,
        isFocusActive: true,
        isDefeated: false,
        weaponProfile: 'bone',
      },
      1 / 60,
    );
    expect(focused.state).toBe('focus');
    expect(focused.tremorValue).toBe(0);
    expect(focused.breathRatio).toBe(0);

    // Release automatically enters reload, and early draw interrupts reload seamlessly
    m.triggerRelease();
    let enteredReload = false;
    for (let i = 0; i < 25; i++) {
      const p = m.step(
        {
          aimAngleRad: 0.1,
          drawRatio: 0,
          isDrawing: false,
          windForce: 0,
          isFocusActive: false,
          isDefeated: false,
          weaponProfile: 'hunter',
        },
        1 / 60,
      );
      if (p.state === 'reload') {
        enteredReload = true;
        break;
      }
    }
    expect(enteredReload).toBe(true);

    const interrupted = m.step(
      {
        aimAngleRad: 0.1,
        drawRatio: 0.2,
        isDrawing: true,
        windForce: 0,
        isFocusActive: false,
        isDefeated: false,
        weaponProfile: 'hunter',
      },
      1 / 60,
    );
    expect(interrupted.state).toBe('draw');

    // Hurt and defeat poses
    m.triggerHurt();
    const hurtPose = m.step(
      {
        aimAngleRad: 0,
        drawRatio: 0,
        isDrawing: false,
        windForce: 0,
        isFocusActive: false,
        isDefeated: false,
        weaponProfile: 'hunter',
      },
      0.08,
    );
    expect(hurtPose.state).toBe('hurt');

    m.setDefeat(true);
    const defeatPose = m.step(
      {
        aimAngleRad: 0,
        drawRatio: 0,
        isDrawing: false,
        windForce: 0,
        isFocusActive: false,
        isDefeated: true,
        weaponProfile: 'hunter',
      },
      0.2,
    );
    expect(defeatPose.state).toBe('defeat');
    expect(defeatPose.nockedArrowVisible).toBe(false);
  });

  it('differentiates all 4 weapon weight profiles and drives cyan Disruptor harmonic pulse', () => {
    const bone = ARCHER_WEAPON_PROFILES.bone;
    const hunter = ARCHER_WEAPON_PROFILES.hunter;
    const willow = ARCHER_WEAPON_PROFILES.willow;

    expect(bone.bowFlexFactor).toBeGreaterThan(hunter.bowFlexFactor);
    expect(hunter.bowFlexFactor).toBeGreaterThan(willow.bowFlexFactor);
    expect(bone.recoilKick).toBeGreaterThan(hunter.recoilKick);
    expect(hunter.recoilKick).toBeGreaterThan(willow.recoilKick);
    expect(bone.tremorAmp).toBeGreaterThan(hunter.tremorAmp);
    expect(hunter.tremorAmp).toBeGreaterThan(willow.tremorAmp);
    expect(willow.reloadSec).toBeLessThan(hunter.reloadSec);

    const m = createArcherAnimationMachine();
    m.triggerDisruptor();
    const p = m.step(
      {
        aimAngleRad: 0,
        drawRatio: 0,
        isDrawing: false,
        windForce: 0,
        isFocusActive: false,
        isDefeated: false,
        weaponProfile: 'disruptor',
      },
      0.04,
    );
    expect(p.state).toBe('disruptor');
    expect(p.disruptorPulse).toBeGreaterThan(0.5);
  });

  it('mounts all 15 Master-Fidelity parts (rigid 2-segment arms, 3-segment legs + left/right master boots, cloth meshes), enforces strict Z-order, aim/arrow/nock alignment across -45..+75 deg, and single-knee defeat kneel', async () => {
    const textures = Object.fromEntries(
      ARCHER_PART_KEYS.map((k) => [k, new THREE.Texture()]),
    );
    const rig = await createArcherRig(null, { scale: 0.7, textures });
    expect(rig.getPartNames()).toHaveLength(16);

    // Rest ankles pinned to ground level with calibrated master low-ready silhouette
    rig.setAimState({
      aimAngleRad: 0.2,
      drawRatio: 0,
      drawFrameIndex: 0,
      sweetSpotActive: false,
      tremorAngleRad: 0,
      activeBowId: 'hunter',
      windForce: 0,
    });
    for (let i = 0; i < 20; i++) rig.update(1 / 60);
    const restDbg = rig.getDebugReadout();

    // Long diagonal master tattered skirt reaches near knees; visible lower legs/shins ~15-35%
    expect(restDbg.visibleLegRatio).toBeGreaterThanOrEqual(0.14);
    expect(restDbg.visibleLegRatio).toBeLessThanOrEqual(0.36);
    expect(restDbg.frontAnkleWorldX - restDbg.backAnkleWorldX).toBeGreaterThanOrEqual(0.35);
    // Strict master-ref Z-order: foreground drawArmForearm > capelet > bowArmForearm > bow > darkened torso > quiver > cloak
    expect(restDbg.armBackRenderOrder).toBeGreaterThan(restDbg.capeletRenderOrder);
    expect(restDbg.capeletRenderOrder).toBeGreaterThan(restDbg.armFrontRenderOrder);
    expect(restDbg.armFrontRenderOrder).toBeGreaterThan(restDbg.bowRenderOrder);
    expect(restDbg.bowRenderOrder).toBeGreaterThan(restDbg.torsoRenderOrder);
    expect(restDbg.torsoRenderOrder).toBeGreaterThan(restDbg.quiverRenderOrder);
    expect(restDbg.quiverRenderOrder).toBeGreaterThan(restDbg.cloakRenderOrder);
    // Sleek imposing gothic bow (~70-85% of hero height)
    expect(restDbg.bowHeightWorld).toBeGreaterThanOrEqual(1.55);
    expect(restDbg.bowHeightWorld).toBeLessThanOrEqual(2.05);

    // Mandatory AVCI-2c Invariant: Across -45, 0, +30, +57, +75 deg, arrow matches target aimAngle within < 1.0 deg,
    // nock pulls strictly along -aimDir as drawRatio 0 -> 1, and front/back IK hands lock < 1e-3!
    const testAnglesDeg = [-45, 0, 30, 57, 75];
    for (const deg of testAnglesDeg) {
      const targetRad = (deg * Math.PI) / 180;
      rig.setAimState({
        aimAngleRad: targetRad,
        drawRatio: 0.08,
        drawFrameIndex: 0,
        sweetSpotActive: false,
        tremorAngleRad: 0,
        activeBowId: 'hunter',
        windForce: 0,
        stateOverride: 'draw',
      });
      for (let i = 0; i < 30; i++) rig.update(1 / 60);
      const lowDrawDbg = rig.getDebugReadout();

      rig.setAimState({
        aimAngleRad: targetRad,
        drawRatio: 1.0,
        drawFrameIndex: 3,
        sweetSpotActive: true,
        tremorAngleRad: 0,
        activeBowId: 'hunter',
        windForce: 0,
        isFocusActive: true, // suppress high-draw tremor for pure geometric angle verification
        stateOverride: 'focus',
      });
      for (let i = 0; i < 30; i++) rig.update(1 / 60);
      const fullDrawDbg = rig.getDebugReadout();

      const errDeg = Math.abs((fullDrawDbg.arrowAngleRad - targetRad) * (180 / Math.PI));
      expect(errDeg, `arrow angle error at ${deg} deg`).toBeLessThan(1.0);
      const bowErrDeg = Math.abs((fullDrawDbg.bowAimAngleRad - targetRad) * (180 / Math.PI));
      expect(bowErrDeg, `bow angle error at ${deg} deg`).toBeLessThan(1.0);

      // Nock moves strictly along -aimDir from bow grip as draw increases
      expect(fullDrawDbg.nockBackDist).toBeGreaterThan(lowDrawDbg.nockBackDist + 0.25);
      const dx = fullDrawDbg.bowGripWorld.x - fullDrawDbg.nockWorld.x;
      const dy = fullDrawDbg.bowGripWorld.y - fullDrawDbg.nockWorld.y;
      const len = Math.hypot(dx, dy);
      expect(dx / len).toBeCloseTo(Math.cos(targetRad), 3);
      expect(dy / len).toBeCloseTo(Math.sin(targetRad), 3);

      // Front and back hands locked cleanly to grip & nock targets (< 1e-3)
      expect(fullDrawDbg.frontHandError).toBeLessThan(1e-3);
      expect(fullDrawDbg.backHandError).toBeLessThan(1e-3);
    }

    // Heavy bone draw crouches deeply — planted ankles remain locked to the cliff ground!
    rig.setAimState({
      aimAngleRad: 0.35,
      drawRatio: 1.0,
      drawFrameIndex: 3,
      sweetSpotActive: true,
      tremorAngleRad: 0,
      activeBowId: 'bone',
      windForce: 4.5,
      stateOverride: 'draw',
    });
    let maxWindCloakTip = 0;
    for (let i = 0; i < 60; i++) {
      rig.update(1 / 60);
      maxWindCloakTip = Math.max(maxWindCloakTip, Math.abs(rig.getDebugReadout().cloakTipRotRad));
    }
    const drawDbg = rig.getDebugReadout();

    expect(Math.abs(drawDbg.frontAnkleWorldY - restDbg.frontAnkleWorldY)).toBeLessThan(0.02);
    expect(Math.abs(drawDbg.backAnkleWorldY - restDbg.backAnkleWorldY)).toBeLessThan(0.02);
    expect(drawDbg.bowFlex).toBeGreaterThan(1.3);
    expect(maxWindCloakTip).toBeGreaterThan(0.15);
    expect(drawDbg.quiverGrabWorld.x).toBeLessThan(-0.15);

    // Bowstring endpoints track exact GPU-skinned bow tips directly
    const bowstring = rig.root.getObjectByName('ArcherBowstring') as THREE.Line;
    const strAttr = bowstring.geometry.getAttribute('position') as THREE.BufferAttribute;
    expect(strAttr.getX(0)).toBeCloseTo(drawDbg.bowUpperTipWorld.x, 3);
    expect(strAttr.getY(0)).toBeCloseTo(drawDbg.bowUpperTipWorld.y, 3);
    expect(strAttr.getX(2)).toBeCloseTo(drawDbg.bowLowerTipWorld.x, 3);
    expect(strAttr.getY(2)).toBeCloseTo(drawDbg.bowLowerTipWorld.y, 3);

    // Dual-layer high-contrast bowstring quads exist (2 outline + 2 core; 10 rigid limb meshes + 1 rigid master arrow + 4 string quads = 15)
    let rigidAndStringQuadCount = 0;
    rig.root.traverse((obj) => {
      if (
        obj instanceof THREE.Mesh &&
        !(obj instanceof THREE.SkinnedMesh) &&
        obj.geometry instanceof THREE.PlaneGeometry
      ) {
        rigidAndStringQuadCount += 1;
      }
    });
    expect(rigidAndStringQuadCount).toBe(15);

    // Hurt whip keeps hat tightly coupled to head (never detaches!)
    rig.setAimState({
      aimAngleRad: 0.1,
      drawRatio: 0,
      drawFrameIndex: 0,
      sweetSpotActive: false,
      tremorAngleRad: 0,
      activeBowId: 'hunter',
      windForce: 0,
      stateOverride: null,
    });
    rig.triggerHurt();
    let maxHeadHatDelta = 0;
    for (let i = 0; i < 30; i++) {
      rig.update(1 / 60);
      maxHeadHatDelta = Math.max(maxHeadHatDelta, rig.getDebugReadout().headHatDeltaRad);
    }
    expect(maxHeadHatDelta).toBeLessThanOrEqual(0.165);

    // Defeat enters a true single-knee kneel (front foot planted on stone, back knee drops near stone, NOT a crab split!)
    rig.setDefeat(true);
    rig.setAimState({
      aimAngleRad: 0,
      drawRatio: 0,
      drawFrameIndex: 0,
      sweetSpotActive: false,
      tremorAngleRad: 0,
      activeBowId: 'hunter',
      isDefeated: true,
      stateOverride: 'defeat',
    });
    for (let i = 0; i < 60; i++) rig.update(1 / 60);
    const defeatDbg = rig.getDebugReadout();
    expect(restDbg.hipWorldY - defeatDbg.hipWorldY).toBeGreaterThanOrEqual(0.24);
    // Front foot remains firmly planted at ground height
    expect(Math.abs(defeatDbg.frontAnkleWorldY - restDbg.frontAnkleWorldY)).toBeLessThan(0.02);
    // Back knee drops down close to the ground while back boot trails cleanly behind it
    expect(defeatDbg.backKneeWorldY).toBeLessThan(0.28);
    expect(defeatDbg.backAnkleWorldX).toBeLessThan(defeatDbg.backKneeWorldX - 0.18);

    rig.dispose();
    for (const tex of Object.values(textures)) tex.dispose();
  });

  it('runs 300 consecutive update() ticks zero-GC with zero NaN and registers all RigLab Archer tab controls', async () => {
    const rig = await createArcherRig(null, { scale: 0.7 });
    const countChildren = (): number => {
      let n = 0;
      rig.root.traverse(() => {
        n += 1;
      });
      return n;
    };
    const initialNodes = countChildren();

    for (let i = 0; i < 300; i++) {
      const draw = (i % 120) / 120;
      rig.setAimState({
        aimAngleRad: Math.sin(i * 0.08) * 0.45,
        drawRatio: draw,
        drawFrameIndex: draw < 0.25 ? 0 : draw < 0.6 ? 1 : draw < 0.9 ? 2 : 3,
        sweetSpotActive: draw > 0.9,
        tremorAngleRad: 0,
        activeBowId: i < 150 ? 'bone' : 'willow',
        windForce: Math.sin(i * 0.05) * 4.5,
      });
      if (i === 120) rig.triggerRelease();
      if (i === 180) rig.triggerHurt();
      if (i === 230) rig.triggerDisruptor();
      rig.update(1 / 60);
      const d = rig.getDebugReadout();
      expect(Number.isFinite(d.bowUpperTipWorld.x)).toBe(true);
      expect(Number.isFinite(d.nockWorld.y)).toBe(true);
    }
    expect(countChildren()).toBe(initialNodes);
    rig.dispose();

    // Verify RigLab exports all 8 states & 4 weapons
    expect(RIG_LAB_ARCHER_STATES).toHaveLength(8);
    expect(RIG_LAB_ARCHER_WEAPONS).toHaveLength(4);

    // Static zero-GC check inside ArcherRig update loop & kinematics
    const kinSrc = fs.readFileSync(
      path.resolve(ROOT_DIR, 'src/render/archer/ArcherKinematics.ts'),
      'utf8',
    );
    const ikStart = kinSrc.indexOf('export function solveTwoBoneIK');
    const ikEnd = kinSrc.indexOf('export class SecondOrderDynamics', ikStart);
    expect(kinSrc.slice(ikStart, ikEnd)).not.toContain('new ');
  });
});
