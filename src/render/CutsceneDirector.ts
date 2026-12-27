import {
  type CutsceneCommand,
  type CutsceneScript,
  parseCutsceneScript,
} from '../core/schemas/gameDataSchemas';
import { type TranslationKey, subscribeLocale, t } from '../ui/i18n';
import {
  type CinematicAudioCueId,
  CINEMATIC_OPENING_DURATION_SEC,
  type CinematicStage,
  createCinematicStage,
} from './CinematicStage';

export const CUTSCENE_SKIP_GRACE_SEC = 0.6;
export const CUTSCENE_SKIP_HOLD_SEC = 1.2;
export const CUTSCENE_SKIP_DRAIN_MULT = 1.5;
export const CUTSCENE_SKIP_HINT_DELAY_SEC = 1.5;

export interface CutsceneVideoSpec {
  readonly webm?: string;
  readonly mp4?: string;
  readonly poster?: string;
}

export interface CutsceneMediaOptions {
  readonly scriptId: string;
  readonly cinematicStage?: 'lore_000_25d';
  readonly video?: CutsceneVideoSpec;
}

export type CutsceneRenderMode = 'video' | 'stage_25d' | 'layered_dom';

/** Reads optional media extensions (`video`, `cinematicStage`) without modifying locked `src/core/` schemas. */
export function extractCutsceneMediaOptions(rawScript: unknown): CutsceneMediaOptions {
  if (typeof rawScript !== 'object' || rawScript === null) {
    return { scriptId: '' };
  }
  const obj = rawScript as Record<string, unknown>;
  const scriptId = typeof obj['id'] === 'string' ? obj['id'] : '';
  const cinematicStage =
    obj['cinematicStage'] === 'lore_000_25d' || scriptId === 'c01_opening'
      ? 'lore_000_25d'
      : undefined;

  let video: CutsceneVideoSpec | undefined;
  const rawVideo = obj['video'];
  if (typeof rawVideo === 'object' && rawVideo !== null) {
    const v = rawVideo as Record<string, unknown>;
    const webm = typeof v['webm'] === 'string' && v['webm'].length > 0 ? v['webm'] : undefined;
    const mp4 = typeof v['mp4'] === 'string' && v['mp4'].length > 0 ? v['mp4'] : undefined;
    const poster =
      typeof v['poster'] === 'string' && v['poster'].length > 0 ? v['poster'] : undefined;
    if (webm || mp4) {
      video = {
        ...(webm ? { webm } : {}),
        ...(mp4 ? { mp4 } : {}),
        ...(poster ? { poster } : {}),
      };
    }
  }
  return {
    scriptId,
    ...(cinematicStage ? { cinematicStage } : {}),
    ...(video ? { video } : {}),
  };
}

/** Picks active rendering mode: `<video>` if available & un-errored, else `CinematicStage` 2.5D, else legacy DOM layers. */
export function resolveCutsceneRenderMode(
  media: CutsceneMediaOptions,
  videoFailed = false,
): CutsceneRenderMode {
  if (!videoFailed && media.video && (media.video.webm || media.video.mp4)) {
    return 'video';
  }
  if (media.cinematicStage === 'lore_000_25d') {
    return 'stage_25d';
  }
  return 'layered_dom';
}

export interface CutsceneLayerState {
  readonly asset: string;
  readonly zDepth: number;
  readonly opacity: number;
}

export interface CutsceneCameraState {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface CutsceneSubtitleState {
  readonly i18nKey: string;
  readonly style: 'whisper' | 'narrator' | 'notebook' | 'boss_clean';
  readonly speakerKey?: 'cutscene.speaker.yarimSes';
}

export interface CutsceneChoiceState {
  readonly choiceId: string;
  readonly options: readonly { readonly id: string; readonly i18nKey: string }[];
}

export interface CutscenePlaybackState {
  readonly scriptId: string;
  readonly commandIndex: number;
  readonly totalCommands: number;
  readonly status: 'idle' | 'playing' | 'waiting_choice' | 'completed' | 'skipped';
  readonly skippable: boolean;
  readonly elapsedSec: number;
  readonly skipHoldSec: number;
  readonly skipProgress: number;
  readonly skipHintVisible: boolean;
  readonly layers: readonly CutsceneLayerState[];
  readonly camera: CutsceneCameraState;
  readonly inkRevealProgress: number;
  readonly inkMaskCenterX: number;
  readonly inkMaskCenterY: number;
  readonly activeSubtitle: CutsceneSubtitleState | null;
  readonly activeChoice: CutsceneChoiceState | null;
  readonly chosenOptions: Readonly<Record<string, string>>;
  readonly handoffNodeId: number | null;
}

export interface CutscenePlayerCallbacks {
  onPlaySfx?: (id: string, filterPreset?: string) => void;
  onPlayVoice?: (params: {
    id: string;
    dryWet: number;
    semitoneShift?: number;
    syllables?: readonly number[];
    i18nKey?: string;
    durationSec?: number;
  }) => void;
  onCinematicCue?: (cue: CinematicAudioCueId) => void;
  onCancelAudio?: () => void;
  onChoiceResolved?: (choiceId: string, optionId: string) => void;
  onFinish?: (result: {
    skipped: boolean;
    handoffNodeId: number | null;
    chosenOptions: Readonly<Record<string, string>>;
  }) => void;
}

export interface CutscenePlayer {
  start(): void;
  step(dt: number, skipHeld?: boolean): CutscenePlaybackState;
  selectChoice(optionId: string): boolean;
  getState(): CutscenePlaybackState;
  stop(): void;
}

function resolveAssetUrl(path: string): string {
  const base = import.meta.env.BASE_URL || '/';
  if (path.startsWith('/') && !path.startsWith('//')) {
    return `${base}${path.slice(1)}`;
  }
  return path;
}

function applyEasing(
  tNorm: number,
  easing: 'linear' | 'easeInOut' | 'easeOut' | 'easeIn',
): number {
  const x = Math.max(0, Math.min(1, tNorm));
  switch (easing) {
    case 'easeIn':
      return x * x;
    case 'easeOut':
      return 1 - (1 - x) * (1 - x);
    case 'easeInOut':
      return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
    default:
      return x;
  }
}

/**
 * Pure headless-testable cutscene command runner (F45).
 * Drives showLayer, tweenCamera, inkReveal, playSfx, playVoice, showSubtitle,
 * triggerChoice, handoffToGameplay, and 1.2s Space hold-to-skip.
 */
export function createCutscenePlayer(
  rawScript: unknown,
  callbacks: CutscenePlayerCallbacks = {},
): CutscenePlayer {
  const script: CutsceneScript = parseCutsceneScript(rawScript);

  let status: CutscenePlaybackState['status'] = 'idle';
  let commandIndex = 0;
  let elapsedSec = 0;
  let commandElapsedSec = 0;
  let commandDurationSec = 0;
  let skipHoldSec = 0;
  let handoffNodeId: number | null = null;
  let finishedEmitted = false;

  const layers = new Map<string, CutsceneLayerState>();
  let activeLayerAsset: string | null = null;
  let layerOpacityStart = 0;
  let layerOpacityTarget = 1;
  let camera: CutsceneCameraState = { x: 0, y: 0, z: 1 };
  let camStart: CutsceneCameraState = { x: 0, y: 0, z: 1 };
  let camTarget: CutsceneCameraState = { x: 0, y: 0, z: 1 };
  let camEasing: 'linear' | 'easeInOut' | 'easeOut' | 'easeIn' = 'linear';

  let inkRevealProgress = 1;
  let inkMaskCenterX = 0.5;
  let inkMaskCenterY = 0.5;
  let activeSubtitle: CutsceneSubtitleState | null = null;
  let activeChoice: CutsceneChoiceState | null = null;
  const chosenOptions: Record<string, string> = {};

  const finish = (skipped: boolean): void => {
    if (finishedEmitted) return;
    finishedEmitted = true;
    status = skipped ? 'skipped' : 'completed';
    activeChoice = null;
    if (skipped) {
      for (const cmd of script.commands) {
        if (cmd.type === 'handoffToGameplay' && cmd.targetNodeId !== undefined) {
          handoffNodeId = cmd.targetNodeId;
        }
      }
    }
    callbacks.onFinish?.({
      skipped,
      handoffNodeId,
      chosenOptions: { ...chosenOptions },
    });
  };

  const enterCurrentCommand = (): void => {
    while (commandIndex < script.commands.length && status === 'playing') {
      const cmd: CutsceneCommand | undefined = script.commands[commandIndex];
      if (!cmd) break;
      commandElapsedSec = 0;

      switch (cmd.type) {
        case 'showLayer': {
          const prevOpacity = layers.get(cmd.asset)?.opacity ?? 0;
          commandDurationSec = cmd.durationSec ?? 0;
          if (commandDurationSec <= 0) {
            layers.set(cmd.asset, {
              asset: cmd.asset,
              zDepth: cmd.zDepth,
              opacity: cmd.opacity,
            });
            activeLayerAsset = null;
            commandIndex += 1;
            continue;
          }
          layers.set(cmd.asset, {
            asset: cmd.asset,
            zDepth: cmd.zDepth,
            opacity: prevOpacity,
          });
          activeLayerAsset = cmd.asset;
          layerOpacityStart = prevOpacity;
          layerOpacityTarget = cmd.opacity;
          return;
        }
        case 'tweenCamera': {
          camStart = { ...camera };
          camTarget = { x: cmd.x, y: cmd.y, z: cmd.z };
          camEasing = cmd.easing;
          commandDurationSec = cmd.durationSec;
          return;
        }
        case 'inkReveal': {
          inkMaskCenterX = cmd.maskCenterX;
          inkMaskCenterY = cmd.maskCenterY;
          inkRevealProgress = 0;
          commandDurationSec = cmd.durationSec;
          return;
        }
        case 'playSfx': {
          callbacks.onPlaySfx?.(cmd.id, cmd.filterPreset);
          commandIndex += 1;
          continue;
        }
        case 'playVoice': {
          callbacks.onPlayVoice?.({
            id: cmd.id,
            dryWet: cmd.dryWet,
            semitoneShift: cmd.semitoneShift,
            syllables: cmd.syllables,
            i18nKey: cmd.i18nKey,
            durationSec: cmd.durationSec,
          });
          if (cmd.i18nKey) {
            const isYarim =
              cmd.id === 'act1_bolted_door' ||
              cmd.i18nKey.toLowerCase().includes('yarim');
            activeSubtitle = {
              i18nKey: cmd.i18nKey,
              style: 'whisper',
              ...(isYarim ? { speakerKey: 'cutscene.speaker.yarimSes' } : {}),
            };
          }
          commandDurationSec = cmd.durationSec ?? 0;
          if (commandDurationSec <= 0) {
            commandIndex += 1;
            continue;
          }
          return;
        }
        case 'showSubtitle': {
          const isYarim = cmd.i18nKey.toLowerCase().includes('yarim');
          activeSubtitle = {
            i18nKey: cmd.i18nKey,
            style: cmd.style,
            ...(isYarim ? { speakerKey: 'cutscene.speaker.yarimSes' } : {}),
          };
          commandDurationSec = cmd.durationSec;
          return;
        }
        case 'triggerChoice': {
          activeChoice = {
            choiceId: cmd.choiceId,
            options: cmd.options.map((o) => ({ id: o.id, i18nKey: o.i18nKey })),
          };
          status = 'waiting_choice';
          commandDurationSec = 0;
          return;
        }
        case 'handoffToGameplay': {
          handoffNodeId = cmd.targetNodeId ?? null;
          commandIndex = script.commands.length;
          finish(false);
          return;
        }
      }
    }

    if (commandIndex >= script.commands.length && status === 'playing') {
      finish(false);
    }
  };

  const getState = (): CutscenePlaybackState => ({
    scriptId: script.id,
    commandIndex,
    totalCommands: script.commands.length,
    status,
    skippable: script.skippable,
    elapsedSec,
    skipHoldSec,
    skipProgress: script.skippable
      ? Math.max(0, Math.min(1, skipHoldSec / CUTSCENE_SKIP_HOLD_SEC))
      : 0,
    skipHintVisible:
      script.skippable && elapsedSec >= CUTSCENE_SKIP_HINT_DELAY_SEC,
    layers: [...layers.values()].sort((a, b) => a.zDepth - b.zDepth),
    camera: { ...camera },
    inkRevealProgress,
    inkMaskCenterX,
    inkMaskCenterY,
    activeSubtitle,
    activeChoice,
    chosenOptions: { ...chosenOptions },
    handoffNodeId,
  });

  const start = (): void => {
    if (status !== 'idle') return;
    status = 'playing';
    enterCurrentCommand();
  };

  const selectChoice = (optionId: string): boolean => {
    if (status !== 'waiting_choice' || !activeChoice) return false;
    const matched = activeChoice.options.find((o) => o.id === optionId);
    if (!matched) return false;

    const choiceId = activeChoice.choiceId;
    chosenOptions[choiceId] = optionId;
    activeChoice = null;
    status = 'playing';
    callbacks.onChoiceResolved?.(choiceId, optionId);
    commandIndex += 1;
    enterCurrentCommand();
    return true;
  };

  const step = (dt: number, skipHeld = false): CutscenePlaybackState => {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
    if (status !== 'playing' && status !== 'waiting_choice') {
      return getState();
    }

    elapsedSec += safeDt;

    // Grace-guarded Space hold-to-skip (ignore first 0.60s, 1.20s hold, 1.5x drain)
    if (script.skippable && elapsedSec > CUTSCENE_SKIP_GRACE_SEC) {
      if (skipHeld) {
        skipHoldSec += safeDt;
        if (skipHoldSec >= CUTSCENE_SKIP_HOLD_SEC - 1e-9) {
          skipHoldSec = CUTSCENE_SKIP_HOLD_SEC;
          finish(true);
          return getState();
        }
      } else {
        skipHoldSec = Math.max(
          0,
          skipHoldSec - safeDt * CUTSCENE_SKIP_DRAIN_MULT,
        );
      }
    } else if (skipHoldSec > 0) {
      skipHoldSec = 0;
    }

    if (status !== 'playing') {
      return getState();
    }

    const cmd = script.commands[commandIndex];
    if (!cmd) {
      finish(false);
      return getState();
    }

    commandElapsedSec += safeDt;
    const progress =
      commandDurationSec > 0
        ? Math.max(0, Math.min(1, commandElapsedSec / commandDurationSec))
        : 1;

    if (cmd.type === 'showLayer' && activeLayerAsset !== null) {
      const existing = layers.get(activeLayerAsset);
      if (existing) {
        const nextOpacity =
          layerOpacityStart + (layerOpacityTarget - layerOpacityStart) * progress;
        layers.set(activeLayerAsset, {
          ...existing,
          opacity: nextOpacity,
        });
      }
    } else if (cmd.type === 'tweenCamera') {
      const eased = applyEasing(progress, camEasing);
      camera = {
        x: camStart.x + (camTarget.x - camStart.x) * eased,
        y: camStart.y + (camTarget.y - camStart.y) * eased,
        z: camStart.z + (camTarget.z - camStart.z) * eased,
      };
    } else if (cmd.type === 'inkReveal') {
      inkRevealProgress = progress;
    }

    if (progress >= 1 - 1e-9) {
      if (cmd.type === 'showLayer' && activeLayerAsset !== null) {
        const existing = layers.get(activeLayerAsset);
        if (existing) {
          layers.set(activeLayerAsset, {
            ...existing,
            opacity: layerOpacityTarget,
          });
        }
        activeLayerAsset = null;
      }
      if (cmd.type === 'showSubtitle' || cmd.type === 'playVoice') {
        activeSubtitle = null;
      }
      commandIndex += 1;
      enterCurrentCommand();
    }

    return getState();
  };

  const stop = (): void => {
    finishedEmitted = true;
    status = 'skipped';
    activeChoice = null;
    activeSubtitle = null;
  };

  return {
    start,
    step,
    selectChoice,
    getState,
    stop,
  };
}

export interface CutsceneDirector {
  play(rawScript: unknown, callbacks?: CutscenePlayerCallbacks): void;
  update(dt: number): void;
  isPlaying(): boolean;
  getRenderMode(): CutsceneRenderMode | null;
  skipImmediately(): void;
  cancel(): void;
  dispose(): void;
}

type VideoWithRVFC = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: () => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

/**
 * Live 2.5D CutsceneDirector DOM/WebGL/Video presenter.
 * - Uses Three.js `CinematicStage` (2.5D depth-parallax + ink-bleed + mist + ash + crows) for `c01_opening`.
 * - Supports drop-in hybrid `<video>` (`webm`/`mp4` + `poster`) with automatic zero-error fallback to `CinematicStage`.
 * - Falls back cleanly to layered DOM images for legacy scripts (`c02_act1_end`, `c00_prelude_preview`).
 */
export function createCutsceneDirector(container: HTMLElement): CutsceneDirector {
  const root = document.createElement('section');
  root.className = 'ch-cutscene-overlay';
  root.hidden = true;

  const viewport = document.createElement('div');
  viewport.className = 'ch-cutscene-viewport';

  const inkMask = document.createElement('div');
  inkMask.className = 'ch-cutscene-ink-mask';

  // Subtle lower-right red-cord decree seal shown during Beat 2 of "Uçurumun Dibinde"
  const decreeSeal = document.createElement('div');
  decreeSeal.className = 'ch-cutscene-decree-seal';
  decreeSeal.hidden = true;
  const decreeCord = document.createElement('span');
  decreeCord.className = 'ch-cutscene-decree-cord';
  const decreeText = document.createElement('span');
  decreeText.className = 'ch-cutscene-decree-text';
  decreeText.textContent = t('cutscene.decreeSeal');
  decreeSeal.append(decreeCord, decreeText);

  const subtitleBox = document.createElement('div');
  subtitleBox.className = 'ch-cutscene-subtitle-box';
  subtitleBox.hidden = true;

  const speakerEl = document.createElement('span');
  speakerEl.className = 'ch-cutscene-speaker';
  speakerEl.hidden = true;

  const subtitleEl = document.createElement('p');
  subtitleEl.className = 'ch-cutscene-subtitle';

  subtitleBox.append(speakerEl, subtitleEl);

  const choiceContainer = document.createElement('div');
  choiceContainer.className = 'ch-cutscene-choices';
  choiceContainer.hidden = true;

  // Circular SVG hold-to-skip badge (legacy scripts)
  const skipBadge = document.createElement('div');
  skipBadge.className = 'ch-cutscene-skip';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 36 36');
  svg.setAttribute('width', '28');
  svg.setAttribute('height', '28');
  const ringBg = document.createElementNS(SVG_NS, 'circle');
  ringBg.setAttribute('cx', '18');
  ringBg.setAttribute('cy', '18');
  ringBg.setAttribute('r', '14');
  ringBg.setAttribute('fill', 'none');
  ringBg.setAttribute('stroke', 'rgba(180, 176, 168, 0.3)');
  ringBg.setAttribute('stroke-width', '2.5');
  const ringFill = document.createElementNS(SVG_NS, 'circle');
  ringFill.setAttribute('cx', '18');
  ringFill.setAttribute('cy', '18');
  ringFill.setAttribute('r', '14');
  ringFill.setAttribute('fill', 'none');
  ringFill.setAttribute('stroke', '#C9A45C');
  ringFill.setAttribute('stroke-width', '2.8');
  const circumference = 2 * Math.PI * 14;
  ringFill.setAttribute('stroke-dasharray', `${circumference}`);
  ringFill.setAttribute('stroke-dashoffset', `${circumference}`);
  ringFill.setAttribute('transform', 'rotate(-90 18 18)');
  svg.append(ringBg, ringFill);

  const skipLabel = document.createElement('span');
  skipLabel.className = 'ch-cutscene-skip-label';
  skipLabel.textContent = t('cutscene.holdToSkip');
  skipBadge.append(svg, skipLabel);

  // Instant single-press [Space / Esc] skip button for 2.5D opening / video mode
  const quickSkipBtn = document.createElement('button');
  quickSkipBtn.type = 'button';
  quickSkipBtn.className = 'ch-cutscene-quick-skip';
  quickSkipBtn.textContent = t('cutscene.quickSkip');
  quickSkipBtn.hidden = true;

  root.append(viewport, inkMask, decreeSeal, subtitleBox, choiceContainer, skipBadge, quickSkipBtn);
  container.appendChild(root);

  let player: CutscenePlayer | null = null;
  let activeStage: CinematicStage | null = null;
  let activeVideo: VideoWithRVFC | null = null;
  let activeCallbacks: CutscenePlayerCallbacks = {};
  let activeMedia: CutsceneMediaOptions | null = null;
  let activeRawScript: unknown = null;
  let activeMode: CutsceneRenderMode | null = null;
  let stageElapsedSec = 0;
  let lastStageCue: CinematicAudioCueId | null = null;
  let stageHandoffNodeId: number | null = 1;
  let videoRvfcHandle: number | null = null;
  let videoUnmuteListener: (() => void) | null = null;
  let videoFailed = false;
  let finishGuard = false;
  let spaceHeld = false;
  let lastChoiceKey = '';
  const layerElements = new Map<string, HTMLImageElement>();
  let disposed = false;

  const isQuickSkipMode = (): boolean =>
    activeMode === 'stage_25d' || activeMode === 'video';

  const emitFinishOnce = (
    skipped: boolean,
    handoffNodeId: number | null,
    chosenOptions: Readonly<Record<string, string>> = {},
  ): void => {
    if (finishGuard) return;
    finishGuard = true;
    const cb = activeCallbacks;
    if (skipped) cb.onCancelAudio?.();
    cleanupActivePlayback();
    cb.onFinish?.({ skipped, handoffNodeId, chosenOptions });
  };

  const skipImmediately = (): void => {
    if (disposed || !activeMode) return;
    const targetNode = stageHandoffNodeId;
    emitFinishOnce(true, targetNode);
  };

  quickSkipBtn.addEventListener('click', () => {
    skipImmediately();
  });

  const onKeyDown = (event: KeyboardEvent): void => {
    if (!activeMode) return;
    if (isQuickSkipMode()) {
      if (event.code === 'Space' || event.code === 'Escape') {
        event.preventDefault();
        skipImmediately();
      }
      return;
    }
    if (event.code === 'Space') {
      event.preventDefault();
      spaceHeld = true;
    }
  };

  const onKeyUp = (event: KeyboardEvent): void => {
    if (event.code === 'Space') {
      spaceHeld = false;
    }
  };

  const onFocusOrVisibilityLoss = (): void => {
    spaceHeld = false;
  };

  const onResize = (): void => {
    if (disposed || !activeStage) return;
    activeStage.resize(
      container.clientWidth || window.innerWidth || 1280,
      container.clientHeight || window.innerHeight || 720,
    );
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('resize', onResize);
  window.addEventListener('blur', onFocusOrVisibilityLoss);
  document.addEventListener('visibilitychange', onFocusOrVisibilityLoss);

  const renderSubtitle = (
    i18nKey: string | null,
    style: 'whisper' | 'narrator' | 'notebook' | 'boss_clean',
    speakerKey?: 'cutscene.speaker.yarimSes',
  ): void => {
    if (!i18nKey) {
      subtitleBox.hidden = true;
      speakerEl.hidden = true;
      return;
    }
    subtitleBox.hidden = false;
    subtitleBox.className = `ch-cutscene-subtitle-box ch-cutscene-subtitle-box--${style}`;
    if (speakerKey) {
      speakerEl.hidden = false;
      speakerEl.textContent = t(speakerKey);
    } else {
      speakerEl.hidden = true;
      speakerEl.textContent = '';
    }
    subtitleEl.className = `ch-cutscene-subtitle ch-cutscene-subtitle--${style}`;
    subtitleEl.textContent = t(i18nKey as TranslationKey);
  };

  const renderState = (state: CutscenePlaybackState): void => {
    for (const layer of state.layers) {
      let img = layerElements.get(layer.asset);
      if (!img) {
        img = document.createElement('img');
        img.className = 'ch-cutscene-layer';
        img.src = resolveAssetUrl(layer.asset);
        img.alt = '';
        img.onerror = () => {
          img!.style.visibility = 'hidden';
        };
        viewport.appendChild(img);
        layerElements.set(layer.asset, img);
      }
      img.style.opacity = layer.opacity.toString();
      img.style.zIndex = Math.round(layer.zDepth + 50).toString();
      const depthParallax = 1 + Math.abs(layer.zDepth) * 0.015;
      const tx = -state.camera.x * 120 * depthParallax;
      const ty = state.camera.y * 120 * depthParallax;
      const scale = Math.max(1.0, state.camera.z);
      img.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
    }

    if (state.inkRevealProgress < 1) {
      const radiusPct = Math.round(state.inkRevealProgress * 125);
      const cx = Math.round(state.inkMaskCenterX * 100);
      const cy = Math.round(state.inkMaskCenterY * 100);
      inkMask.hidden = false;
      inkMask.style.background = `radial-gradient(circle at ${cx}% ${cy}%, transparent ${radiusPct}%, #0E0E10 ${radiusPct + 18}%)`;
    } else {
      inkMask.hidden = true;
    }

    if (state.activeSubtitle) {
      renderSubtitle(
        state.activeSubtitle.i18nKey,
        state.activeSubtitle.style,
        state.activeSubtitle.speakerKey,
      );
    } else {
      renderSubtitle(null, 'narrator');
    }

    if (state.activeChoice) {
      const key = `${state.activeChoice.choiceId}:${state.activeChoice.options.length}`;
      choiceContainer.hidden = false;
      if (key !== lastChoiceKey) {
        lastChoiceKey = key;
        choiceContainer.replaceChildren();
        for (const opt of state.activeChoice.options) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ch-cutscene-choice-btn';
          btn.textContent = t(opt.i18nKey as TranslationKey);
          btn.addEventListener('click', () => {
            player?.selectChoice(opt.id);
          });
          choiceContainer.appendChild(btn);
        }
      }
    } else {
      choiceContainer.hidden = true;
      lastChoiceKey = '';
    }

    skipBadge.hidden = !state.skippable;
    skipBadge.classList.toggle(
      'ch-cutscene-skip--visible',
      state.skipHintVisible || state.skipProgress > 0,
    );
    const offset = circumference * (1 - state.skipProgress);
    ringFill.setAttribute('stroke-dashoffset', offset.toFixed(2));
  };

  const cleanupVideo = (): void => {
    if (videoUnmuteListener) {
      window.removeEventListener('pointerdown', videoUnmuteListener);
      videoUnmuteListener = null;
    }
    if (activeVideo) {
      if (
        videoRvfcHandle !== null &&
        typeof activeVideo.cancelVideoFrameCallback === 'function'
      ) {
        activeVideo.cancelVideoFrameCallback(videoRvfcHandle);
      }
      videoRvfcHandle = null;
      activeVideo.pause();
      activeVideo.onerror = null;
      activeVideo.onended = null;
      activeVideo.removeAttribute('src');
      activeVideo.load();
      activeVideo.remove();
      activeVideo = null;
    }
  };

  const cleanupActivePlayback = (): void => {
    cleanupVideo();
    if (activeStage) {
      activeStage.dispose();
      activeStage = null;
    }
    player = null;
    activeMode = null;
    activeMedia = null;
    activeRawScript = null;
    stageElapsedSec = 0;
    lastStageCue = null;
    spaceHeld = false;
    lastChoiceKey = '';
    root.hidden = true;
    inkMask.hidden = true;
    decreeSeal.hidden = true;
    quickSkipBtn.hidden = true;
    skipBadge.hidden = true;
    skipBadge.classList.remove('ch-cutscene-skip--visible');
    ringFill.setAttribute('stroke-dashoffset', circumference.toFixed(2));
    viewport.replaceChildren();
    layerElements.clear();
    choiceContainer.replaceChildren();
    choiceContainer.hidden = true;
    subtitleBox.hidden = true;
    speakerEl.hidden = true;
  };

  const mountStage25d = (): void => {
    activeMode = 'stage_25d';
    stageElapsedSec = 0;
    lastStageCue = null;
    skipBadge.hidden = true;
    quickSkipBtn.hidden = false;
    inkMask.hidden = true;
    activeStage = createCinematicStage(viewport, {
      colorMapUrl: '/assets/sprites/lore-000.png',
      depthMapUrl: '/assets/sprites/lore-000-depth.png',
    });
    const st = activeStage.update(0, 0);
    lastStageCue = st.audioCue;
    activeCallbacks.onCinematicCue?.(st.audioCue);
    renderSubtitle(st.subtitleKey, st.subtitleStyle);
  };

  const mountHybridVideo = (videoSpec: CutsceneVideoSpec): void => {
    activeMode = 'video';
    skipBadge.hidden = true;
    quickSkipBtn.hidden = false;
    inkMask.hidden = true;

    const vid = document.createElement('video') as VideoWithRVFC;
    vid.className = 'ch-cutscene-video';
    vid.playsInline = true;
    vid.preload = 'metadata';
    if (videoSpec.poster) {
      vid.poster = resolveAssetUrl(videoSpec.poster);
    }

    const fallbackToStage = (): void => {
      if (disposed || activeMode !== 'video') return;
      videoFailed = true;
      const savedScript = activeRawScript;
      const savedCallbacks = activeCallbacks;
      const savedMedia = activeMedia;
      cleanupVideo();
      activeRawScript = savedScript;
      activeCallbacks = savedCallbacks;
      activeMedia = savedMedia;
      if (savedMedia?.cinematicStage === 'lore_000_25d') {
        mountStage25d();
      } else if (savedScript) {
        mountLegacyLayeredDom(savedScript);
      }
    };

    const srcUrl = videoSpec.webm
      ? resolveAssetUrl(videoSpec.webm)
      : videoSpec.mp4
        ? resolveAssetUrl(videoSpec.mp4)
        : '';
    if (!srcUrl) {
      fallbackToStage();
      return;
    }

    if (videoSpec.webm) {
      const s = document.createElement('source');
      s.src = resolveAssetUrl(videoSpec.webm);
      s.type = 'video/webm';
      s.onerror = fallbackToStage;
      vid.appendChild(s);
    }
    if (videoSpec.mp4) {
      const s = document.createElement('source');
      s.src = resolveAssetUrl(videoSpec.mp4);
      s.type = 'video/mp4';
      s.onerror = fallbackToStage;
      vid.appendChild(s);
    }

    vid.onerror = fallbackToStage;
    vid.onended = () => {
      emitFinishOnce(false, stageHandoffNodeId);
    };

    const syncSubtitleFromVideoTime = (): void => {
      if (disposed || activeVideo !== vid) return;
      const tSec = vid.currentTime || 0;
      if (tSec < 7.0) {
        renderSubtitle('c01.awakening', 'narrator');
      } else if (tSec < 16.0) {
        renderSubtitle('c01.decree', 'notebook');
      } else if (tSec < 24.0) {
        renderSubtitle('c01.crowWhisper', 'whisper');
      } else {
        renderSubtitle('c01.drawCliff', 'whisper');
      }
      if (typeof vid.requestVideoFrameCallback === 'function') {
        videoRvfcHandle = vid.requestVideoFrameCallback(syncSubtitleFromVideoTime);
      }
    };

    viewport.appendChild(vid);
    activeVideo = vid;

    const tryPlay = vid.play();
    if (tryPlay && typeof tryPlay.catch === 'function') {
      tryPlay.catch(() => {
        // Autoplay blocked -> retry muted and unmute on first user click
        if (disposed || activeVideo !== vid) return;
        vid.muted = true;
        const mutedPlay = vid.play();
        if (mutedPlay && typeof mutedPlay.catch === 'function') {
          mutedPlay.catch(() => fallbackToStage());
        }
        videoUnmuteListener = () => {
          if (activeVideo === vid) vid.muted = false;
          if (videoUnmuteListener) {
            window.removeEventListener('pointerdown', videoUnmuteListener);
            videoUnmuteListener = null;
          }
        };
        window.addEventListener('pointerdown', videoUnmuteListener);
      });
    }

    if (typeof vid.requestVideoFrameCallback === 'function') {
      videoRvfcHandle = vid.requestVideoFrameCallback(syncSubtitleFromVideoTime);
    }
  };

  const mountLegacyLayeredDom = (rawScript: unknown): void => {
    activeMode = 'layered_dom';
    quickSkipBtn.hidden = true;
    decreeSeal.hidden = true;
    const activePlayer = createCutscenePlayer(rawScript, {
      ...activeCallbacks,
      onFinish: (res) => {
        emitFinishOnce(res.skipped, res.handoffNodeId, res.chosenOptions);
      },
    });
    player = activePlayer;
    activePlayer.start();
    if (player === activePlayer) {
      renderState(activePlayer.getState());
    }
  };

  const play = (
    rawScript: unknown,
    callbacks: CutscenePlayerCallbacks = {},
  ): void => {
    if (disposed) return;
    cleanupActivePlayback();

    const parsed = parseCutsceneScript(rawScript);
    const media = extractCutsceneMediaOptions(rawScript);
    activeCallbacks = callbacks;
    activeMedia = media;
    activeRawScript = rawScript;
    finishGuard = false;
    videoFailed = false;
    stageHandoffNodeId = 1;
    for (const cmd of parsed.commands) {
      if (cmd.type === 'handoffToGameplay' && cmd.targetNodeId !== undefined) {
        stageHandoffNodeId = cmd.targetNodeId;
      }
    }

    root.hidden = false;
    const mode = resolveCutsceneRenderMode(media, videoFailed);
    if (mode === 'video' && media.video) {
      mountHybridVideo(media.video);
    } else if (mode === 'stage_25d') {
      mountStage25d();
    } else {
      mountLegacyLayeredDom(rawScript);
    }
  };

  const update = (dt: number): void => {
    if (disposed || !activeMode) return;

    if (activeMode === 'stage_25d' && activeStage) {
      const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
      stageElapsedSec += safeDt;
      const st = activeStage.update(safeDt, stageElapsedSec);
      if (st.audioCue !== lastStageCue) {
        lastStageCue = st.audioCue;
        activeCallbacks.onCinematicCue?.(st.audioCue);
      }
      renderSubtitle(st.subtitleKey, st.subtitleStyle);
      decreeSeal.hidden = st.decreeGlow < 0.08;
      if (!decreeSeal.hidden) {
        decreeSeal.style.opacity = Math.min(1, st.decreeGlow).toFixed(2);
      }
      if (stageElapsedSec >= CINEMATIC_OPENING_DURATION_SEC) {
        emitFinishOnce(false, stageHandoffNodeId);
      }
      return;
    }

    if (activeMode === 'video' && activeVideo) {
      // Fallback subtitle sync if requestVideoFrameCallback is unavailable
      if (typeof activeVideo.requestVideoFrameCallback !== 'function') {
        const tSec = activeVideo.currentTime || 0;
        if (tSec < 7.0) {
          renderSubtitle('c01.awakening', 'narrator');
        } else if (tSec < 16.0) {
          renderSubtitle('c01.decree', 'notebook');
        } else if (tSec < 24.0) {
          renderSubtitle('c01.crowWhisper', 'whisper');
        } else {
          renderSubtitle('c01.drawCliff', 'whisper');
        }
      }
      return;
    }

    if (player) {
      const state = player.step(dt, spaceHeld);
      if (player) {
        renderState(state);
      }
    }
  };

  const unsubLocale = subscribeLocale(() => {
    skipLabel.textContent = t('cutscene.holdToSkip');
    quickSkipBtn.textContent = t('cutscene.quickSkip');
    decreeText.textContent = t('cutscene.decreeSeal');
    if (activeMode === 'stage_25d' && activeStage) {
      const st = activeStage.getState();
      renderSubtitle(st.subtitleKey, st.subtitleStyle);
    } else if (player) {
      lastChoiceKey = '';
      renderState(player.getState());
    }
  });

  const cancel = (): void => {
    const cb = activeCallbacks;
    player?.stop();
    cb.onCancelAudio?.();
    cleanupActivePlayback();
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    cancel();
    unsubLocale();
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('blur', onFocusOrVisibilityLoss);
    document.removeEventListener('visibilitychange', onFocusOrVisibilityLoss);
    root.remove();
  };

  return {
    play,
    update,
    isPlaying: () => activeMode !== null,
    getRenderMode: () => activeMode,
    skipImmediately,
    cancel,
    dispose,
  };
}
