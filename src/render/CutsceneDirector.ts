import {
  type CutsceneCommand,
  type CutsceneScript,
  parseCutsceneScript,
} from '../core/schemas/gameDataSchemas';
import { type TranslationKey, subscribeLocale, t } from '../ui/i18n';

export const CUTSCENE_SKIP_GRACE_SEC = 0.6;
export const CUTSCENE_SKIP_HOLD_SEC = 1.2;
export const CUTSCENE_SKIP_DRAIN_MULT = 1.5;
export const CUTSCENE_SKIP_HINT_DELAY_SEC = 1.5;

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
  cancel(): void;
  dispose(): void;
}

/**
 * Live 2.5D layered CutsceneDirector DOM presenter (F45).
 * Renders real-time parallax artwork, ink-reveal mask, stylized subtitles,
 * interactive choice cards, and a circular Space-hold (1.2s) skip indicator.
 */
export function createCutsceneDirector(container: HTMLElement): CutsceneDirector {
  const root = document.createElement('section');
  root.className = 'ch-cutscene-overlay';
  root.hidden = true;

  const viewport = document.createElement('div');
  viewport.className = 'ch-cutscene-viewport';

  const inkMask = document.createElement('div');
  inkMask.className = 'ch-cutscene-ink-mask';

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

  // Circular SVG hold-to-skip badge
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

  root.append(viewport, inkMask, subtitleBox, choiceContainer, skipBadge);
  container.appendChild(root);

  let player: CutscenePlayer | null = null;
  let spaceHeld = false;
  let lastChoiceKey = '';
  const layerElements = new Map<string, HTMLImageElement>();
  let disposed = false;

  const onKeyDown = (event: KeyboardEvent): void => {
    if (!player) return;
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

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onFocusOrVisibilityLoss);
  document.addEventListener('visibilitychange', onFocusOrVisibilityLoss);

  const renderState = (state: CutscenePlaybackState): void => {
    // Sync 2.5D layered images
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

    // Ink reveal mask
    if (state.inkRevealProgress < 1) {
      const radiusPct = Math.round(state.inkRevealProgress * 125);
      const cx = Math.round(state.inkMaskCenterX * 100);
      const cy = Math.round(state.inkMaskCenterY * 100);
      inkMask.hidden = false;
      inkMask.style.background = `radial-gradient(circle at ${cx}% ${cy}%, transparent ${radiusPct}%, #0E0E10 ${radiusPct + 18}%)`;
    } else {
      inkMask.hidden = true;
    }

    // Subtitle + optional speaker tag (High-contrast ink band; Yarım-Ses only on explicit Yarım-Ses lines)
    if (state.activeSubtitle) {
      subtitleBox.hidden = false;
      subtitleBox.className = `ch-cutscene-subtitle-box ch-cutscene-subtitle-box--${state.activeSubtitle.style}`;
      if (state.activeSubtitle.speakerKey) {
        speakerEl.hidden = false;
        speakerEl.textContent = t(state.activeSubtitle.speakerKey);
      } else {
        speakerEl.hidden = true;
        speakerEl.textContent = '';
      }
      subtitleEl.className = `ch-cutscene-subtitle ch-cutscene-subtitle--${state.activeSubtitle.style}`;
      subtitleEl.textContent = t(state.activeSubtitle.i18nKey as TranslationKey);
    } else {
      subtitleBox.hidden = true;
      speakerEl.hidden = true;
    }

    // Interactive Choice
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

    // Skip ring (delayed subtle reveal after 1.5s unless already holding)
    skipBadge.hidden = !state.skippable;
    skipBadge.classList.toggle(
      'ch-cutscene-skip--visible',
      state.skipHintVisible || state.skipProgress > 0,
    );
    const offset = circumference * (1 - state.skipProgress);
    ringFill.setAttribute('stroke-dashoffset', offset.toFixed(2));
  };

  const cleanupActivePlayback = (): void => {
    player = null;
    spaceHeld = false;
    lastChoiceKey = '';
    root.hidden = true;
    inkMask.hidden = true;
    skipBadge.classList.remove('ch-cutscene-skip--visible');
    ringFill.setAttribute('stroke-dashoffset', circumference.toFixed(2));
    viewport.replaceChildren();
    layerElements.clear();
    choiceContainer.replaceChildren();
    choiceContainer.hidden = true;
    subtitleBox.hidden = true;
    speakerEl.hidden = true;
  };

  const play = (
    rawScript: unknown,
    callbacks: CutscenePlayerCallbacks = {},
  ): void => {
    if (disposed) return;
    cleanupActivePlayback();

    const activePlayer = createCutscenePlayer(rawScript, {
      ...callbacks,
      onFinish: (res) => {
        cleanupActivePlayback();
        callbacks.onFinish?.(res);
      },
    });
    player = activePlayer;
    root.hidden = false;
    activePlayer.start();
    if (player === activePlayer) {
      renderState(activePlayer.getState());
    }
  };

  const update = (dt: number): void => {
    if (disposed || !player) return;
    const state = player.step(dt, spaceHeld);
    if (player) {
      renderState(state);
    }
  };

  const unsubLocale = subscribeLocale(() => {
    skipLabel.textContent = t('cutscene.holdToSkip');
    if (player) {
      lastChoiceKey = '';
      renderState(player.getState());
    }
  });

  const cancel = (): void => {
    player?.stop();
    cleanupActivePlayback();
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    cancel();
    unsubLocale();
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onFocusOrVisibilityLoss);
    document.removeEventListener('visibilitychange', onFocusOrVisibilityLoss);
    root.remove();
  };

  return {
    play,
    update,
    isPlaying: () => player !== null,
    cancel,
    dispose,
  };
}
