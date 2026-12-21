import './ui/fonts';
import './ui/theme.css';

import { ENGINE_VERSION } from './core/version';
import { type ArcherRig, createArcherRig } from './render/ArcherRig';
import { type DioramaScene, createDioramaScene } from './render/DioramaScene';
import {
  type SpriteAtlasLoader,
  createSpriteAtlasLoader,
} from './render/SpriteAtlasLoader';
import { getLocale, setLocale, subscribeLocale, t } from './ui/i18n';

const app = document.querySelector<HTMLDivElement>('#app');

if (app) {
  const stage = document.createElement('div');
  stage.className = 'ch-stage';

  const shell = document.createElement('main');
  shell.className = 'ch-shell ch-shell--overlay';

  const title = document.createElement('h1');
  title.className = 'ch-title';

  const rule = document.createElement('div');
  rule.className = 'ch-accent-rule';

  const subtitle = document.createElement('p');
  subtitle.className = 'ch-subtitle';

  const version = document.createElement('p');
  version.className = 'ch-version';

  const toggleButton = document.createElement('button');
  toggleButton.type = 'button';
  toggleButton.className = 'ch-locale-toggle';
  toggleButton.addEventListener('click', () => {
    setLocale(getLocale() === 'tr' ? 'en' : 'tr');
  });

  const renderUiText = (): void => {
    document.documentElement.lang = getLocale();
    title.textContent = t('app.title');
    subtitle.textContent = t('app.subtitle');
    version.textContent = t('app.versionLabel', { version: ENGINE_VERSION });
    toggleButton.textContent = `${t('menu.language')}: ${getLocale().toUpperCase()}`;
  };

  subscribeLocale(renderUiText);
  renderUiText();

  shell.append(title, rule, subtitle, version, toggleButton);
  stage.append(shell);
  app.replaceChildren(stage);

  let diorama: DioramaScene | null = null;
  let atlasLoader: SpriteAtlasLoader | null = null;
  let archerRig: ArcherRig | null = null;
  let rafId = 0;
  let flashFramesRemaining = 0;
  let corruptionActive = false;

  try {
    diorama = createDioramaScene(stage);
  } catch {
    const fallback = document.createElement('div');
    fallback.className = 'ch-webgl-fallback';
    fallback.textContent =
      'WebGL başlatılamadı — 2.5D diorama önizlemesi devre dışı.';
    stage.append(fallback);
  }

  if (diorama) {
    const activeDiorama = diorama;
    atlasLoader = createSpriteAtlasLoader(activeDiorama.loadTexture4K);

    let aimAngleRad = 0.25;
    let isHoldingDraw = false;
    let previewDrawRatio = 0;

    void activeDiorama.mountDefaultArenaBackdrop().catch(() => {
      // Backdrop load errors are surfaced safely without crashing UI shell.
    });

    void createArcherRig(atlasLoader, { scale: 1.0 })
      .then((rig) => {
        archerRig = rig;
        rig.setPosition(-5.4, -0.35, 0);
        activeDiorama.playLayer.add(rig.root);
      })
      .catch(() => {
        // Rig load errors are surfaced safely without crashing UI shell.
      });

    const onPointerMove = (event: PointerEvent): void => {
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      const normX = (event.clientX / w) * 2 - 1;
      const normY = -((event.clientY / h) * 2 - 1);
      activeDiorama.setParallaxTarget(normX, normY);

      // Rotate archer aim toward pointer relative to approximate left-platform anchor
      const anchorX = w * 0.28;
      const anchorY = h * 0.58;
      aimAngleRad = Math.atan2(anchorY - event.clientY, event.clientX - anchorX);
    };

    const onPointerDown = (event: PointerEvent): void => {
      if (event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      if (target && target.closest('button')) return;
      isHoldingDraw = true;
    };

    const onPointerUp = (): void => {
      isHoldingDraw = false;
      previewDrawRatio = 0;
    };

    const onResize = (): void => {
      activeDiorama.resize(window.innerWidth, window.innerHeight);
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });

    // Compact toggleable Technical & Shader Control Strip
    const debugStrip = document.createElement('aside');
    debugStrip.className = 'ch-debug-strip';

    const stripToggle = document.createElement('button');
    stripToggle.type = 'button';
    stripToggle.className = 'ch-debug-toggle';
    stripToggle.textContent = 'Teknik / Shader';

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
    shaderBtn.textContent = 'Shader: Açık';
    shaderBtn.addEventListener('click', () => {
      const next = !activeDiorama.postProcess.isEnabled();
      activeDiorama.postProcess.setEnabled(next);
      shaderBtn.textContent = next ? 'Shader: Açık' : 'Shader: Kapalı';
    });

    const parryBtn = document.createElement('button');
    parryBtn.type = 'button';
    parryBtn.className = 'ch-debug-btn';
    parryBtn.textContent = 'Parry Flaş Testi';
    parryBtn.addEventListener('click', () => {
      flashFramesRemaining = 2;
      activeDiorama.postProcess.setUniforms({ uNegativeFlash: 1.0 });
    });

    const corruptionBtn = document.createElement('button');
    corruptionBtn.type = 'button';
    corruptionBtn.className = 'ch-debug-btn';
    corruptionBtn.textContent = 'Bozulma (Perde III): 0.0';
    corruptionBtn.addEventListener('click', () => {
      corruptionActive = !corruptionActive;
      const value = corruptionActive ? 0.65 : 0.0;
      activeDiorama.postProcess.setUniforms({ uCorruption: value });
      corruptionBtn.textContent = `Bozulma (Perde III): ${value.toFixed(2)}`;
      corruptionBtn.classList.toggle('ch-debug-btn--danger', corruptionActive);
    });

    stripToggle.addEventListener('click', () => {
      panel.hidden = !panel.hidden;
    });

    panel.append(metricsGrid, shaderBtn, parryBtn, corruptionBtn);
    debugStrip.append(stripToggle, panel);
    stage.append(debugStrip);

    let lastTimeMs = performance.now();
    let elapsedSec = 0;
    let accumMs = 0;
    let frameCount = 0;

    const tick = (nowMs: number): void => {
      const dtMs = Math.max(0, Math.min(100, nowMs - lastTimeMs));
      lastTimeMs = nowMs;
      const dtSec = dtMs / 1000;
      elapsedSec += dtSec;

      if (isHoldingDraw) {
        previewDrawRatio = Math.min(1, previewDrawRatio + dtSec / 0.55);
      }

      if (archerRig) {
        const frameIndex: 0 | 1 | 2 | 3 =
          previewDrawRatio < 0.25
            ? 0
            : previewDrawRatio < 0.6
              ? 1
              : previewDrawRatio < 0.92
                ? 2
                : 3;
        archerRig.setAimState({
          aimAngleRad,
          drawRatio: previewDrawRatio,
          drawFrameIndex: frameIndex,
          sweetSpotActive: previewDrawRatio >= 0.92,
          tremorAngleRad: 0,
        });
        archerRig.update(dtSec);
      }

      if (flashFramesRemaining > 0) {
        activeDiorama.postProcess.setUniforms({ uNegativeFlash: 1.0 });
        flashFramesRemaining -= 1;
      } else if (activeDiorama.postProcess.getUniforms().uNegativeFlash !== 0) {
        activeDiorama.postProcess.setUniforms({ uNegativeFlash: 0.0 });
      }

      activeDiorama.update(dtSec);
      activeDiorama.renderFrame(elapsedSec);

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
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerdown', onPointerDown);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('resize', onResize);
        archerRig?.dispose();
        atlasLoader?.dispose();
        activeDiorama.dispose();
      },
      { once: true },
    );
  }
}
