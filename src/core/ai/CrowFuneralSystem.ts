export const FUNERAL_TRIGGER_RADIUS_M = 4.5;
export const FUNERAL_DURATION_SEC = 3.2;
export const FUNERAL_MAX_GATHERERS = 3;
export const FUNERAL_VULNERABILITY_DAMAGE_MULT = 1.25;

const BOUNDARY_EPSILON = 1e-9;

export interface FuneralSite {
  readonly siteId: number;
  readonly x: number;
  readonly y: number;
  readonly remainingSec: number;
  readonly gatheredCrowIds: readonly number[];
}

export interface FuneralCandidateCrow {
  id: number;
  x: number;
  y: number;
  aiState: string;
  hasAttackToken: boolean;
}

export interface CrowFuneralSystem {
  registerDeathSite(
    x: number,
    y: number,
    candidates: readonly FuneralCandidateCrow[],
  ): FuneralSite;
  getActiveSites(): readonly FuneralSite[];
  isCrowAtFuneral(crowId: number): boolean;
  getDamageMultiplierForCrow(crowId: number): number;
  disruptSiteByCrow(crowId: number): boolean;
  setDurationSec(durationSec: number): void;
  step(dt: number): readonly FuneralSite[];
  reset(): void;
}

interface MutableFuneralSite {
  siteId: number;
  x: number;
  y: number;
  remainingSec: number;
  gatheredCrowIds: number[];
}

function assertFinite(value: number, name: string): number {
  if (!Number.isFinite(value)) {
    throw new Error(`${name} must be a finite number, got ${value}.`);
  }
  return value;
}

function assertPositiveFinite(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive finite number, got ${value}.`);
  }
  return value;
}

function freezeSite(site: MutableFuneralSite): FuneralSite {
  return Object.freeze({
    siteId: site.siteId,
    x: site.x,
    y: site.y,
    remainingSec: site.remainingSec <= BOUNDARY_EPSILON ? 0 : site.remainingSec,
    gatheredCrowIds: Object.freeze([...site.gatheredCrowIds]),
  });
}

export function createCrowFuneralSystem(options?: {
  durationSec?: number;
}): CrowFuneralSystem {
  const sites = new Map<number, MutableFuneralSite>();
  let nextSiteId = 1;
  let funeralDurationSec = assertPositiveFinite(
    options?.durationSec ?? FUNERAL_DURATION_SEC,
    'durationSec',
  );

  const isCrowAtFuneral = (crowId: number): boolean => {
    for (const site of sites.values()) {
      if (site.gatheredCrowIds.includes(crowId)) {
        return true;
      }
    }
    return false;
  };

  const registerDeathSite = (
    x: number,
    y: number,
    candidates: readonly FuneralCandidateCrow[],
  ): FuneralSite => {
    const deathX = assertFinite(x, 'x');
    const deathY = assertFinite(y, 'y');
    const radiusSqr = FUNERAL_TRIGGER_RADIUS_M * FUNERAL_TRIGGER_RADIUS_M;

    const eligible: { id: number; distSqr: number }[] = [];
    for (const crow of candidates) {
      if (crow.aiState !== 'orbit' || crow.hasAttackToken) continue;
      if (isCrowAtFuneral(crow.id)) continue;

      const dx = crow.x - deathX;
      const dy = crow.y - deathY;
      const distSqr = dx * dx + dy * dy;
      if (distSqr <= radiusSqr + BOUNDARY_EPSILON) {
        eligible.push({ id: crow.id, distSqr });
      }
    }

    eligible.sort((a, b) =>
      a.distSqr !== b.distSqr ? a.distSqr - b.distSqr : a.id - b.id,
    );

    const gatheredCrowIds = eligible
      .slice(0, FUNERAL_MAX_GATHERERS)
      .map((item) => item.id);

    const site: MutableFuneralSite = {
      siteId: nextSiteId++,
      x: deathX,
      y: deathY,
      remainingSec: funeralDurationSec,
      gatheredCrowIds,
    };

    if (gatheredCrowIds.length > 0) {
      sites.set(site.siteId, site);
    }

    return freezeSite(site);
  };

  const getActiveSites = (): readonly FuneralSite[] =>
    [...sites.values()]
      .sort((a, b) => a.siteId - b.siteId)
      .map((site) => freezeSite(site));

  const getDamageMultiplierForCrow = (crowId: number): number =>
    isCrowAtFuneral(crowId) ? FUNERAL_VULNERABILITY_DAMAGE_MULT : 1.0;

  const disruptSiteByCrow = (crowId: number): boolean => {
    for (const [siteId, site] of sites.entries()) {
      if (site.gatheredCrowIds.includes(crowId)) {
        sites.delete(siteId);
        return true;
      }
    }
    return false;
  };

  const step = (dt: number): readonly FuneralSite[] => {
    const stepDt = assertPositiveFinite(dt, 'dt');

    for (const [siteId, site] of sites.entries()) {
      site.remainingSec = Math.max(0, site.remainingSec - stepDt);
      if (site.remainingSec <= BOUNDARY_EPSILON) {
        sites.delete(siteId);
      }
    }

    return getActiveSites();
  };

  const reset = (): void => {
    sites.clear();
    nextSiteId = 1;
  };

  return {
    registerDeathSite,
    getActiveSites,
    isCrowAtFuneral,
    getDamageMultiplierForCrow,
    disruptSiteByCrow,
    setDurationSec: (durationSec: number) => {
      funeralDurationSec = assertPositiveFinite(durationSec, 'durationSec');
    },
    step,
    reset,
  };
}
