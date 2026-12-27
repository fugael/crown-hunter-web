/**
 * Pure, deterministic, WebGL-independent kinematics and secondary physics
 * for the 10-part modular Archer rig (PAKET AVCI-2).
 *
 * ZERO-GC contract: `solveTwoBoneIK` and `SecondOrderDynamics.step` mutate
 * pre-allocated state/output structs in place with zero heap allocations.
 */

const EPS = 1e-6;
const MAX_SUB_STEP_SEC = 1 / 240;
const MAX_FRAME_DT_SEC = 0.05;

export interface IKResult {
  elbowX: number;
  elbowY: number;
  endX: number;
  endY: number;
  upperAngleRad: number;
  lowerAngleRad: number;
  clamped: boolean;
}

export function createIKResult(): IKResult {
  return {
    elbowX: 0,
    elbowY: 0,
    endX: 0,
    endY: 0,
    upperAngleRad: 0,
    lowerAngleRad: 0,
    clamped: false,
  };
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

/**
 * Analytic law-of-cosines 2-bone IK solver.
 *
 * - `bendDir = +1`: middle joint bends CCW relative to root -> target vector.
 * - `bendDir = -1`: middle joint bends CW relative to root -> target vector.
 * - Out-of-reach targets smoothly clamp to `[|L1 - L2| + eps, L1 + L2 - eps]`
 *   with zero NaN risk and zero instantaneous elbow/knee flipping.
 */
export function solveTwoBoneIK(
  rootX: number,
  rootY: number,
  targetX: number,
  targetY: number,
  upperLen: number,
  lowerLen: number,
  bendDir: 1 | -1,
  out: IKResult,
): IKResult {
  const rx = Number.isFinite(rootX) ? rootX : 0;
  const ry = Number.isFinite(rootY) ? rootY : 0;
  const tx = Number.isFinite(targetX) ? targetX : rx + 0.01;
  const ty = Number.isFinite(targetY) ? targetY : ry;
  const l1 = Number.isFinite(upperLen) && upperLen > EPS ? upperLen : 0.01;
  const l2 = Number.isFinite(lowerLen) && lowerLen > EPS ? lowerLen : 0.01;

  const dx = tx - rx;
  const dy = ty - ry;
  const rawDist = Math.hypot(dx, dy);

  const minReach = Math.abs(l1 - l2) + 1e-4;
  const maxReach = Math.max(minReach, l1 + l2 - 1e-4);
  const clampedDist = clamp(rawDist, minReach, maxReach);
  const clamped = rawDist < minReach || rawDist > maxReach;

  const dirX = rawDist > EPS ? dx / rawDist : 1;
  const dirY = rawDist > EPS ? dy / rawDist : 0;
  const baseAngle = Math.atan2(dirY, dirX);

  const cosAlpha = clamp(
    (l1 * l1 + clampedDist * clampedDist - l2 * l2) / (2 * l1 * clampedDist),
    -1,
    1,
  );
  const alpha = Math.acos(cosAlpha);
  const upperAngle = baseAngle + bendDir * alpha;

  const elbowX = rx + Math.cos(upperAngle) * l1;
  const elbowY = ry + Math.sin(upperAngle) * l1;
  const endX = rx + dirX * clampedDist;
  const endY = ry + dirY * clampedDist;
  const lowerAngle = Math.atan2(endY - elbowY, endX - elbowX);

  out.elbowX = Number.isFinite(elbowX) ? elbowX : rx;
  out.elbowY = Number.isFinite(elbowY) ? elbowY : ry;
  out.endX = Number.isFinite(endX) ? endX : rx + l1;
  out.endY = Number.isFinite(endY) ? endY : ry;
  out.upperAngleRad = Number.isFinite(upperAngle) ? upperAngle : 0;
  out.lowerAngleRad = Number.isFinite(lowerAngle) ? lowerAngle : 0;
  out.clamped = clamped;
  return out;
}

/**
 * Unconditionally stable pole-matched Second-Order Dynamics solver (t3ssel8r).
 *
 * - `f`: natural oscillation frequency in Hz (`> 0`).
 * - `zeta`: damping ratio (`0` undamped, `0.15` pluck, `0.4` cloth, `1.0` critical, `>1` overdamped).
 * - `r`: initial response (`0` slow ease, `1` immediate, `>1` anticipation overshoot, `<0` windup).
 */
export class SecondOrderDynamics {
  private w = 0;
  private z = 0;
  private d = 0;
  private k1 = 0;
  private k2 = 0;
  private k3 = 0;
  private xp = 0;
  private y = 0;
  private yd = 0;

  constructor(f: number, zeta: number, r: number, x0 = 0) {
    this.configure(f, zeta, r);
    this.reset(x0);
  }

  configure(f: number, zeta: number, r: number): void {
    const safeF = Number.isFinite(f) && f > 0.05 ? f : 1.0;
    const safeZ = Number.isFinite(zeta) && zeta >= 0 ? zeta : 0.7;
    const safeR = Number.isFinite(r) ? r : 0;

    this.w = 2 * Math.PI * safeF;
    this.z = safeZ;
    this.d = this.w * Math.sqrt(Math.abs(safeZ * safeZ - 1));
    this.k1 = safeZ / (Math.PI * safeF);
    this.k2 = 1 / (this.w * this.w);
    this.k3 = (safeR * safeZ) / this.w;
  }

  reset(x0 = 0): void {
    const safe = Number.isFinite(x0) ? x0 : 0;
    this.xp = safe;
    this.y = safe;
    this.yd = 0;
  }

  impulse(deltaVelocity: number): void {
    if (!Number.isFinite(deltaVelocity)) return;
    this.yd += deltaVelocity;
  }

  getValue(): number {
    return this.y;
  }

  getVelocity(): number {
    return this.yd;
  }

  step(target: number, dt: number): number {
    const x = Number.isFinite(target) ? target : this.xp;
    if (!Number.isFinite(dt) || dt <= 0) return this.y;

    const totalDt = dt > MAX_FRAME_DT_SEC ? MAX_FRAME_DT_SEC : dt;
    const steps = Math.max(1, Math.ceil(totalDt / MAX_SUB_STEP_SEC));
    const h = totalDt / steps;
    const xd = (x - this.xp) / totalDt;
    this.xp = x;

    // Pole-matching guarantees stability across 30/60/144/240 Hz even at stiff frequencies
    let k1Stable: number;
    let k2Stable: number;
    if (this.w * h < this.z) {
      k1Stable = this.k1;
      const floorK2 = (h * h) / 2 + (h * this.k1) / 2;
      const floorK2b = h * this.k1;
      k2Stable = Math.max(this.k2, floorK2, floorK2b);
    } else {
      const t1 = Math.exp(-this.z * this.w * h);
      const alpha =
        2 * t1 * (this.z <= 1 ? Math.cos(h * this.d) : Math.cosh(h * this.d));
      const beta = t1 * t1;
      const t2 = h / Math.max(EPS, 1 + beta - alpha);
      k1Stable = (1 - beta) * t2;
      k2Stable = h * t2;
    }

    const invK2 = 1 / Math.max(EPS, k2Stable);
    for (let i = 0; i < steps; i++) {
      this.y += h * this.yd;
      this.yd +=
        h *
        (x + this.k3 * xd - this.y - k1Stable * this.yd) *
        invK2;
    }

    if (!Number.isFinite(this.y) || !Number.isFinite(this.yd)) {
      this.y = x;
      this.yd = 0;
    }
    return this.y;
  }
}

export interface FourBoneCloakPhysics {
  step(
    baseAngleRad: number,
    windForce: number,
    bodyRecoilVel: number,
    dt: number,
    outAngles: Float32Array,
  ): void;
  impulse(strength: number): void;
  reset(baseAngleRad?: number): void;
}

/**
 * 4-bone cascading cloth simulation (`collar -> midUpper -> midLower -> hemTip`).
 * Each lower link lags in phase behind its parent for organic wind ripples and release whip.
 */
export function createFourBoneCloakPhysics(): FourBoneCloakPhysics {
  const s0 = new SecondOrderDynamics(2.9, 0.56, 0.25, 0);
  const s1 = new SecondOrderDynamics(2.35, 0.46, 0.15, 0);
  const s2 = new SecondOrderDynamics(1.9, 0.39, 0.05, 0);
  const s3 = new SecondOrderDynamics(1.5, 0.32, 0.0, 0);
  let wavePhase = 0;

  const step = (
    baseAngleRad: number,
    windForce: number,
    bodyRecoilVel: number,
    dt: number,
    outAngles: Float32Array,
  ): void => {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, MAX_FRAME_DT_SEC) : 0;
    const safeWind = Number.isFinite(windForce) ? windForce : 0;
    const safeRecoil = Number.isFinite(bodyRecoilVel) ? bodyRecoilVel : 0;
    wavePhase += safeDt * (2.4 + Math.abs(safeWind) * 1.4);

    // Negative wind blows cloak further left/back (+clockwise? handled cleanly by caller sign)
    const windBias = safeWind * 0.085;
    const ripple0 = Math.sin(wavePhase) * (0.025 + Math.abs(safeWind) * 0.018);
    const ripple1 = Math.sin(wavePhase - 0.85) * (0.045 + Math.abs(safeWind) * 0.028);
    const ripple2 = Math.sin(wavePhase - 1.7) * (0.065 + Math.abs(safeWind) * 0.04);
    const ripple3 = Math.sin(wavePhase - 2.55) * (0.085 + Math.abs(safeWind) * 0.052);

    const a0 = s0.step(baseAngleRad + windBias * 0.35 + ripple0 - safeRecoil * 0.04, safeDt);
    const a1 = s1.step(a0 * 0.42 + windBias * 0.55 + ripple1 - safeRecoil * 0.06, safeDt);
    const a2 = s2.step(a1 * 0.45 + windBias * 0.72 + ripple2 - safeRecoil * 0.08, safeDt);
    const a3 = s3.step(a2 * 0.48 + windBias * 0.92 + ripple3 - safeRecoil * 0.1, safeDt);

    if (outAngles.length >= 4) {
      outAngles[0] = a0;
      outAngles[1] = a1;
      outAngles[2] = a2;
      outAngles[3] = a3;
    }
  };

  const impulse = (strength: number): void => {
    const s = Number.isFinite(strength) ? strength : 0;
    s0.impulse(s * 0.8);
    s1.impulse(s * 1.25);
    s2.impulse(s * 1.75);
    s3.impulse(s * 2.25);
  };

  const reset = (baseAngleRad = 0): void => {
    s0.reset(baseAngleRad);
    s1.reset(0);
    s2.reset(0);
    s3.reset(0);
    wavePhase = 0;
  };

  return { step, impulse, reset };
}
