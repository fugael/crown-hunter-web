import './ui/fonts';
import './ui/theme.css';

import {
  type ArenaController,
  createArenaController,
} from './render/ArenaController';
import { type DioramaScene, createDioramaScene } from './render/DioramaScene';
import { type ArenaHud, createArenaHud } from './ui/ArenaHud';
import {
  type CalligraphicReticle,
  createCalligraphicReticle,
} from './ui/CalligraphicReticle';
import { getLocale, setLocale, subscribeLocale, t } from './ui/i18n';

const app = document.querySelector<HTMLDivElement>('#app');

if (app) {
  const stage = document.createElement('div');
  stage.className = 'ch-stage';
  app.replaceChildren(stage);

  let diorama: DioramaScene | null = null;
  let hud: ArenaHud | null = null;
  let reticle: CalligraphicReticle | null = null;
  let controller: ArenaController | null = null;
  let rafId = 0;

  try {
    diorama = createDioramaScene(stage);
  } catch {
    const fallback = document.createElement('div');
    fallback.className = 'ch-webgl-fallback';
    fallback.textContent = t('debug.webglFallback');
    stage.append(fallback);
  }

  if (diorama) {
    const activeDiorama = diorama;
    hud = createArenaHud(stage);
    reticle = createCalligraphicReticle(stage);

    controller = createArenaController(activeDiorama, {
      initialNodeId: 1,
      unlockAllForPlaytest: true,
      onSnapshot: (snapshot) => {
        hud?.update(snapshot);
        reticle?.update(snapshot);
      },
    });

    hud.onSelectNode((nodeId) => {
      controller?.switchNode(nodeId);
    });
    hud.onSelectBow((bowId) => {
      controller?.selectBow(bowId);
    });
    hud.onRetry(() => {
      controller?.retry();
    });

    void controller.start().catch(() => {
      // Surface startup errors safely without crashing page shell.
    });

    const onResize = (): void => {
      activeDiorama.resize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', onResize, { passive: true });

    // Compact Technical / Shader / Locale Strip — HIDDEN by default (toggle with F3)
    const debugStrip = document.createElement('aside');
    debugStrip.className = 'ch-debug-strip';
    debugStrip.hidden = true;

    const stripToggle = document.createElement('button');
    stripToggle.type = 'button';
    stripToggle.className = 'ch-debug-toggle';

    const onDebugKeyDown = (event: KeyboardEvent): void => {
      if (event.code === 'F3') {
        event.preventDefault();
        debugStrip.hidden = !debugStrip.hidden;
      }
    };
    window.addEventListener('keydown', onDebugKeyDown);

    const panel = document.createElement('div');
    panel.className = 'ch-debug-panel';

    const metricsGrid = document.createElement('div');
    metricsGrid.className = 'ch-debug-metrics';

    const fpsLabel = document.createElement('span');
    fpsLabel.textContent = 'FPS';
    const fpsValue = document.createElement('span');
    fpsValue.className = 'ch-debug-value';
    fpsValue.textContent = '0';

    const frameLabel = document.createElement('span');
    frameLabel.textContent = 'Frame (ms)';
    const frameValue = document.createElement('span');
    frameValue.className = 'ch-debug-value';
    frameValue.textContent = '0.0';

    const callsLabel = document.createElement('span');
    callsLabel.textContent = 'Draw Calls';
    const callsValue = document.createElement('span');
    callsValue.className = 'ch-debug-value';
    callsValue.textContent = '0';

    metricsGrid.append(
      fpsLabel,
      fpsValue,
      frameLabel,
      frameValue,
      callsLabel,
      callsValue,
    );

    const shaderBtn = document.createElement('button');
    shaderBtn.type = 'button';
    shaderBtn.className = 'ch-debug-btn';

    const updateShaderLabel = (): void => {
      shaderBtn.textContent = activeDiorama.postProcess.isEnabled()
        ? t('debug.shaderOn')
        : t('debug.shaderOff');
    };

    shaderBtn.addEventListener('click', () => {
      const next = !activeDiorama.postProcess.isEnabled();
      activeDiorama.postProcess.setEnabled(next);
      updateShaderLabel();
    });

    const localeBtn = document.createElement('button');
    localeBtn.type = 'button';
    localeBtn.className = 'ch-debug-btn';
    const updateLocalizedDebugLabels = (): void => {
      document.documentElement.lang = getLocale();
      stripToggle.textContent = t('debug.panelToggle');
      localeBtn.textContent = `${t('menu.language')}: ${getLocale().toUpperCase()}`;
      updateShaderLabel();
    };
    localeBtn.addEventListener('click', () => {
      setLocale(getLocale() === 'tr' ? 'en' : 'tr');
    });
    const unsubLocale = subscribeLocale(updateLocalizedDebugLabels);
    updateLocalizedDebugLabels();

    stripToggle.addEventListener('click', () => {
      panel.hidden = !panel.hidden;
    });

    panel.append(metricsGrid, shaderBtn, localeBtn);
    debugStrip.append(stripToggle, panel);
    stage.append(debugStrip);

    let lastTimeMs = performance.now();
    let accumMs = 0;
    let frameCount = 0;

    const tick = (nowMs: number): void => {
      const dtMs = Math.max(0, Math.min(100, nowMs - lastTimeMs));
      lastTimeMs = nowMs;
      const dtSec = dtMs / 1000;

      controller?.update(dtSec);

      accumMs += dtMs;
      frameCount += 1;
      if (accumMs >= 250) {
        const avgMs = accumMs / frameCount;
        const fps = avgMs > 0 ? 1000 / avgMs : 0;
        const metrics = activeDiorama.getMetrics();
        fpsValue.textContent = Math.round(fps).toString();
        frameValue.textContent = avgMs.toFixed(1);
        callsValue.textContent = metrics.drawCalls.toString();
        accumMs = 0;
        frameCount = 0;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    window.addEventListener(
      'beforeunload',
      () => {
        window.cancelAnimationFrame(rafId);
        window.removeEventListener('resize', onResize);
        window.removeEventListener('keydown', onDebugKeyDown);
        unsubLocale();
        controller?.dispose();
        reticle?.dispose();
        hud?.dispose();
        activeDiorama.dispose();
      },
      { once: true },
    );
  }
}
