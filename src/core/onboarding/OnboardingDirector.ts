export const ONBOARDING_LESSON_IDS = [
  'draw_release',
  'sweet_spot_headshot',
  'quiver_economy',
  'focus_parry',
  'crow_funeral',
  'oil_lantern',
  'disruptor_shatter',
  'armor_bone_bow',
  'boss_bell_silence',
] as const;

export type OnboardingLessonId = (typeof ONBOARDING_LESSON_IDS)[number];

export const ACT1_NODE1_CORE_LESSONS: readonly OnboardingLessonId[] = [
  'draw_release',
  'sweet_spot_headshot',
  'quiver_economy',
  'focus_parry',
];

export const CUE_MIN_COOLDOWN_SEC = 1.6;
export const DRAW_IDLE_TRIGGER_SEC = 2.5;
export const FUNERAL_AUTO_COMPLETE_SEC = 4.0;

export type OnboardingAction =
  | 'weak_tap'
  | 'valid_shot'
  | 'sweet_spot_shot'
  | 'headshot'
  | 'arrow_refund'
  | 'focus_used'
  | 'parry'
  | 'funeral_disrupted'
  | 'lantern_triggered'
  | 'pin_shatter'
  | 'armor_ricochet'
  | 'bone_selected'
  | 'armor_broken'
  | 'boss_resisted_hit'
  | 'boss_deafened';

export type MicroCueAnchor = 'reticle' | 'world' | 'quiver';

export interface ActiveMicroCue {
  readonly lessonId: OnboardingLessonId;
  readonly i18nKey: string;
  readonly keyBadge?: string;
  readonly anchor: MicroCueAnchor;
  readonly worldX?: number;
  readonly worldY?: number;
  readonly accent: 'gold' | 'cyan' | 'paper';
}

export interface OnboardingCrowSnapshot {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly aiState: string;
  readonly timeToImpactSec: number;
  readonly embeddedCount: number;
}

export interface OnboardingFrameInput {
  readonly nodeId: number;
  readonly elapsedSec: number;
  readonly isDrawing: boolean;
  readonly steelArrows: number;
  readonly activeBowId: 'hunter' | 'willow' | 'bone';
  readonly disruptorUnlocked: boolean;
  readonly disruptorReady: boolean;
  readonly crows: readonly OnboardingCrowSnapshot[];
  readonly funerals: readonly { readonly x: number; readonly y: number }[];
  readonly lantern: {
    readonly x: number;
    readonly y: number;
    readonly triggered: boolean;
  } | null;
  readonly boss: {
    readonly active: boolean;
    readonly isDeafened: boolean;
    readonly bellX: number;
    readonly bellY: number;
  } | null;
}

export interface OnboardingDirectorOptions {
  readonly completedLessons?: readonly string[];
  readonly tutorialsEnabled?: boolean;
  readonly onLessonCompleted?: (id: OnboardingLessonId) => void;
}

export interface OnboardingDirector {
  setEnabled(enabled: boolean): void;
  isEnabled(): boolean;
  isLessonCompleted(id: OnboardingLessonId): boolean;
  getCompletedLessons(): readonly OnboardingLessonId[];
  resetLessons(): void;
  beginNode(nodeId: number): void;
  recordAction(action: OnboardingAction): void;
  getActiveCue(): ActiveMicroCue | null;
  step(dt: number, frame: OnboardingFrameInput): ActiveMicroCue | null;
}

const VALID_LESSON_SET: ReadonlySet<string> = new Set(ONBOARDING_LESSON_IDS);

function isValidLessonId(id: string): id is OnboardingLessonId {
  return VALID_LESSON_SET.has(id);
}

export function createOnboardingDirector(
  options: OnboardingDirectorOptions = {},
): OnboardingDirector {
  const completed = new Set<OnboardingLessonId>();
  if (options.completedLessons) {
    for (const raw of options.completedLessons) {
      if (isValidLessonId(raw)) completed.add(raw);
    }
  }

  let enabled = options.tutorialsEnabled ?? true;
  let activeCue: ActiveMicroCue | null = null;
  let cooldownRemainingSec = 0;
  let idleSinceNodeStartSec = 0;
  let sawWeakTap = false;
  let armorRicochetCount = 0;
  let bossResistedHits = 0;
  let funeralVisibleSec = 0;

  const resetTransient = (): void => {
    activeCue = null;
    cooldownRemainingSec = 0;
    idleSinceNodeStartSec = 0;
    sawWeakTap = false;
    armorRicochetCount = 0;
    bossResistedHits = 0;
    funeralVisibleSec = 0;
  };

  const clearActiveCue = (applyCooldown: boolean): void => {
    if (activeCue) {
      activeCue = null;
      if (applyCooldown) {
        cooldownRemainingSec = CUE_MIN_COOLDOWN_SEC;
      }
    }
  };

  const complete = (id: OnboardingLessonId): void => {
    if (completed.has(id)) return;
    completed.add(id);
    if (activeCue?.lessonId === id) {
      clearActiveCue(true);
    }
    options.onLessonCompleted?.(id);
  };

  const setEnabled = (nextEnabled: boolean): void => {
    enabled = nextEnabled;
    if (!enabled) {
      clearActiveCue(false);
    }
  };

  const beginNode = (_nodeId: number): void => {
    void _nodeId;
    resetTransient();
  };

  const resetLessons = (): void => {
    completed.clear();
    resetTransient();
  };

  const recordAction = (action: OnboardingAction): void => {
    switch (action) {
      case 'weak_tap':
        sawWeakTap = true;
        break;
      case 'valid_shot':
        complete('draw_release');
        break;
      case 'sweet_spot_shot':
      case 'headshot':
        complete('draw_release');
        complete('sweet_spot_headshot');
        break;
      case 'arrow_refund':
        complete('quiver_economy');
        break;
      case 'focus_used':
      case 'parry':
        complete('focus_parry');
        break;
      case 'funeral_disrupted':
        complete('crow_funeral');
        break;
      case 'lantern_triggered':
        complete('oil_lantern');
        break;
      case 'pin_shatter':
        complete('disruptor_shatter');
        break;
      case 'armor_ricochet':
        armorRicochetCount += 1;
        break;
      case 'bone_selected':
      case 'armor_broken':
        complete('armor_bone_bow');
        break;
      case 'boss_resisted_hit':
        bossResistedHits += 1;
        break;
      case 'boss_deafened':
        complete('boss_bell_silence');
        break;
    }
  };

  const pickCandidateCue = (
    frame: OnboardingFrameInput,
  ): ActiveMicroCue | null => {
    // 1. Boss I bell silence rule after 2 resisted hits
    if (
      !completed.has('boss_bell_silence') &&
      frame.boss?.active &&
      !frame.boss.isDeafened &&
      bossResistedHits >= 2
    ) {
      return {
        lessonId: 'boss_bell_silence',
        i18nKey: 'cue.bossBellSilence',
        keyBadge: 'RMB',
        anchor: 'world',
        worldX: frame.boss.bellX,
        worldY: frame.boss.bellY + 0.9,
        accent: 'cyan',
      };
    }

    // 2. Focus / Parry window on incoming diver (Node 1-2)
    if (!completed.has('focus_parry') && frame.nodeId <= 2) {
      const diver = frame.crows.find(
        (c) =>
          c.aiState === 'diving' &&
          Number.isFinite(c.timeToImpactSec) &&
          c.timeToImpactSec > 0 &&
          c.timeToImpactSec <= 0.95,
      );
      if (diver) {
        return {
          lessonId: 'focus_parry',
          i18nKey: 'cue.focusParry',
          keyBadge: 'SPACE',
          anchor: 'world',
          worldX: diver.x,
          worldY: diver.y + 0.85,
          accent: 'gold',
        };
      }
    }

    // 3. Draw & hold release (Node 1, after weak tap or 2.5s idle)
    if (
      !completed.has('draw_release') &&
      frame.nodeId === 1 &&
      !frame.isDrawing &&
      (sawWeakTap || idleSinceNodeStartSec >= DRAW_IDLE_TRIGGER_SEC)
    ) {
      return {
        lessonId: 'draw_release',
        i18nKey: 'cue.drawHold',
        keyBadge: 'LMB',
        anchor: 'reticle',
        accent: 'paper',
      };
    }

    // 4. Quiver economy when steel arrows <= 2
    if (!completed.has('quiver_economy') && frame.steelArrows <= 2) {
      return {
        lessonId: 'quiver_economy',
        i18nKey: frame.steelArrows === 0 ? 'cue.quiverTwig' : 'cue.quiverRefund',
        anchor: 'quiver',
        accent: 'gold',
      };
    }

    // 5. Armored raven ricochet -> Bone Bow [3]
    if (
      !completed.has('armor_bone_bow') &&
      frame.nodeId >= 3 &&
      armorRicochetCount >= 1 &&
      frame.activeBowId !== 'bone'
    ) {
      return {
        lessonId: 'armor_bone_bow',
        i18nKey: 'cue.armorBoneBow',
        keyBadge: '3',
        anchor: 'reticle',
        accent: 'gold',
      };
    }

    // 6. Disruptor Pin & Shatter on any pinned crow (1+ embedded arrows)
    if (
      !completed.has('disruptor_shatter') &&
      frame.disruptorUnlocked &&
      frame.disruptorReady
    ) {
      const pinned = frame.crows.find((c) => c.embeddedCount >= 1);
      if (pinned) {
        return {
          lessonId: 'disruptor_shatter',
          i18nKey: 'cue.disruptorShatter',
          keyBadge: 'RMB',
          anchor: 'world',
          worldX: pinned.x,
          worldY: pinned.y + 0.85,
          accent: 'cyan',
        };
      }
    }

    // 7. Hanging oil lantern (Node 2)
    if (
      !completed.has('oil_lantern') &&
      frame.nodeId === 2 &&
      frame.lantern &&
      !frame.lantern.triggered &&
      frame.elapsedSec >= 2.0
    ) {
      return {
        lessonId: 'oil_lantern',
        i18nKey: 'cue.oilLantern',
        anchor: 'world',
        worldX: frame.lantern.x,
        worldY: frame.lantern.y + 0.9,
        accent: 'gold',
      };
    }

    // 8. Crow Funeral visual affordance
    if (!completed.has('crow_funeral') && frame.funerals.length > 0) {
      const site = frame.funerals[0]!;
      return {
        lessonId: 'crow_funeral',
        i18nKey: 'cue.crowFuneral',
        anchor: 'world',
        worldX: site.x,
        worldY: site.y + 0.95,
        accent: 'gold',
      };
    }

    // 9. Sweet Spot & Headshot timing (Node 1 after basic draw learned)
    if (
      !completed.has('sweet_spot_headshot') &&
      frame.nodeId === 1 &&
      completed.has('draw_release') &&
      (frame.isDrawing || frame.elapsedSec >= 6.0)
    ) {
      return {
        lessonId: 'sweet_spot_headshot',
        i18nKey: 'cue.sweetSpot',
        anchor: 'reticle',
        accent: 'gold',
      };
    }

    return null;
  };

  const step = (dt: number, frame: OnboardingFrameInput): ActiveMicroCue | null => {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (!enabled) {
      clearActiveCue(false);
      return null;
    }

    if (!completed.has('draw_release') && !frame.isDrawing) {
      idleSinceNodeStartSec += safeDt;
    }

    if (cooldownRemainingSec > 0) {
      cooldownRemainingSec = Math.max(0, cooldownRemainingSec - safeDt);
    }

    if (activeCue?.lessonId === 'crow_funeral') {
      funeralVisibleSec += safeDt;
      if (funeralVisibleSec >= FUNERAL_AUTO_COMPLETE_SEC) {
        complete('crow_funeral');
      }
    }

    const candidate = pickCandidateCue(frame);
    if (!candidate) {
      if (activeCue) {
        clearActiveCue(false);
      }
      return null;
    }

    if (activeCue?.lessonId === candidate.lessonId) {
      activeCue = candidate;
      return activeCue;
    }

    // High-priority reactive cues (boss bell / incoming parry / weak tap) bypass cooldown
    const isUrgent =
      candidate.lessonId === 'boss_bell_silence' ||
      candidate.lessonId === 'focus_parry' ||
      (candidate.lessonId === 'draw_release' && sawWeakTap);

    if (cooldownRemainingSec > 0 && !isUrgent) {
      return null;
    }

    activeCue = candidate;
    if (candidate.lessonId === 'crow_funeral') {
      funeralVisibleSec = 0;
    }
    return activeCue;
  };

  return {
    setEnabled,
    isEnabled: () => enabled,
    isLessonCompleted: (id) => completed.has(id),
    getCompletedLessons: () => [...completed],
    resetLessons,
    beginNode,
    recordAction,
    getActiveCue: () => (enabled ? activeCue : null),
    step,
  };
}

export interface DefeatInsightInput {
  readonly nodeId: number;
  readonly currentWaveIndex: number;
  readonly totalWaves: number;
  readonly remainingCrowsInArena: number;
  readonly pendingWaveSpawns: number;
  readonly steelArrows: number;
  readonly hadArmorRicochet: boolean;
  readonly lanternUntriggered: boolean;
  readonly boss: {
    readonly active: boolean;
    readonly hp: number;
    readonly maxHp: number;
    readonly everDeafened: boolean;
  } | null;
}

export interface DefeatInsightResult {
  readonly nearMissKey: string;
  readonly nearMissParams?: Record<string, string | number>;
  readonly isCloseCall: boolean;
  readonly tipKey: string;
}

export function computeDefeatInsight(
  input: DefeatInsightInput,
): DefeatInsightResult {
  let nearMissKey: string;
  let nearMissParams: Record<string, string | number> | undefined;
  let isCloseCall: boolean;

  if (input.boss?.active && input.boss.maxHp > 0) {
    const pct = Math.max(
      1,
      Math.round((Math.max(0, input.boss.hp) / input.boss.maxHp) * 100),
    );
    if (pct <= 35) {
      nearMissKey = 'defeat.nearMissBoss';
      nearMissParams = { pct };
      isCloseCall = true;
    } else {
      nearMissKey = 'defeat.progressBoss';
      nearMissParams = { pct };
      isCloseCall = false;
    }
  } else {
    const totalLeft = Math.max(
      0,
      input.remainingCrowsInArena + input.pendingWaveSpawns,
    );
    const totalWaves = Math.max(1, input.totalWaves);
    if (input.currentWaveIndex + 1 >= totalWaves && totalLeft > 0 && totalLeft <= 3) {
      nearMissKey = 'defeat.nearMissCrows';
      nearMissParams = { count: totalLeft };
      isCloseCall = true;
    } else {
      const wave = Math.min(
        totalWaves,
        Math.max(1, input.currentWaveIndex + 1),
      );
      nearMissKey = 'defeat.progressWave';
      nearMissParams = { wave, total: totalWaves };
      isCloseCall = false;
    }
  }

  let tipKey: string;
  if (input.nodeId === 4 && input.boss?.active && !input.boss.everDeafened) {
    tipKey = 'defeat.tipBossBell';
  } else if (input.nodeId === 3 && input.hadArmorRicochet) {
    tipKey = 'defeat.tipArmorBone';
  } else if (input.steelArrows <= 0) {
    tipKey = 'defeat.tipQuiver';
  } else if (input.nodeId === 2 && input.lanternUntriggered) {
    tipKey = 'defeat.tipLantern';
  } else {
    tipKey = 'defeat.tipParry';
  }

  return {
    nearMissKey,
    nearMissParams,
    isCloseCall,
    tipKey,
  };
}
