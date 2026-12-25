import type { AudioAndDisplaySettings } from '../core/save/SaveManager';
import { type TranslationKey, getLocale, setLocale, subscribeLocale, t } from './i18n';

export interface SettingsModalCallbacks {
  onChange: (settings: AudioAndDisplaySettings) => void;
  onResetTutorials?: () => void;
  onClose?: () => void;
}

export interface SettingsModal {
  open(settings: AudioAndDisplaySettings): void;
  syncSettings(settings: AudioAndDisplaySettings): void;
  close(): void;
  isOpen(): boolean;
  dispose(): void;
}

export function createSettingsModal(
  container: HTMLElement,
  callbacks: SettingsModalCallbacks,
): SettingsModal {
  const backdrop = document.createElement('div');
  backdrop.className = 'ch-modal-backdrop';
  backdrop.hidden = true;

  const dialog = document.createElement('section');
  dialog.className = 'ch-modal-card ch-settings-card';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');

  const titleEl = document.createElement('h2');
  titleEl.className = 'ch-modal-title';

  const body = document.createElement('div');
  body.className = 'ch-settings-body';

  let current: AudioAndDisplaySettings = {
    locale: 'tr',
    masterVolume: 0.85,
    sfxVolume: 0.9,
    ambienceVolume: 0.72,
    voiceVolume: 0.92,
    muted: false,
    shaderEnabled: true,
    shaderIntensity: 1,
    screenShakeIntensity: 1,
    tutorialsEnabled: true,
  };

  const emitChange = (): void => {
    callbacks.onChange({ ...current });
  };

  type SliderKey =
    | 'masterVolume'
    | 'sfxVolume'
    | 'ambienceVolume'
    | 'voiceVolume'
    | 'shaderIntensity'
    | 'screenShakeIntensity';

  const sliderConfigs: readonly { key: SliderKey; localeKey: TranslationKey }[] = [
    { key: 'masterVolume', localeKey: 'settings.masterVolume' },
    { key: 'sfxVolume', localeKey: 'settings.sfxVolume' },
    { key: 'ambienceVolume', localeKey: 'settings.ambienceVolume' },
    { key: 'voiceVolume', localeKey: 'settings.voiceVolume' },
    { key: 'shaderIntensity', localeKey: 'settings.shaderIntensity' },
    { key: 'screenShakeIntensity', localeKey: 'settings.screenShake' },
  ];

  const sliderRefs: {
    key: SliderKey;
    localeKey: TranslationKey;
    labelEl: HTMLSpanElement;
    valueEl: HTMLSpanElement;
    inputEl: HTMLInputElement;
  }[] = [];

  for (const cfg of sliderConfigs) {
    const row = document.createElement('label');
    row.className = 'ch-settings-row';

    const labelEl = document.createElement('span');
    labelEl.className = 'ch-settings-label';

    const controlWrap = document.createElement('span');
    controlWrap.className = 'ch-settings-slider-wrap';

    const inputEl = document.createElement('input');
    inputEl.type = 'range';
    inputEl.min = '0';
    inputEl.max = '100';
    inputEl.className = 'ch-settings-slider';

    const valueEl = document.createElement('span');
    valueEl.className = 'ch-settings-pct';

    inputEl.addEventListener('input', () => {
      const pct = Number(inputEl.value);
      current = { ...current, [cfg.key]: pct / 100 };
      valueEl.textContent = `${pct}%`;
      emitChange();
    });

    controlWrap.append(inputEl, valueEl);
    row.append(labelEl, controlWrap);
    body.append(row);
    sliderRefs.push({ key: cfg.key, localeKey: cfg.localeKey, labelEl, valueEl, inputEl });
  }

  // Toggle row: Shader On/Off
  const shaderRow = document.createElement('div');
  shaderRow.className = 'ch-settings-row';
  const shaderLabel = document.createElement('span');
  shaderLabel.className = 'ch-settings-label';
  const shaderToggleBtn = document.createElement('button');
  shaderToggleBtn.type = 'button';
  shaderToggleBtn.className = 'ch-btn ch-btn--compact';
  shaderToggleBtn.addEventListener('click', () => {
    current = { ...current, shaderEnabled: !current.shaderEnabled };
    renderValues();
    emitChange();
  });
  shaderRow.append(shaderLabel, shaderToggleBtn);

  // Toggle row: Mute All
  const muteRow = document.createElement('div');
  muteRow.className = 'ch-settings-row';
  const muteLabel = document.createElement('span');
  muteLabel.className = 'ch-settings-label';
  const muteToggleBtn = document.createElement('button');
  muteToggleBtn.type = 'button';
  muteToggleBtn.className = 'ch-btn ch-btn--compact';
  muteToggleBtn.addEventListener('click', () => {
    current = { ...current, muted: !current.muted };
    renderValues();
    emitChange();
  });
  muteRow.append(muteLabel, muteToggleBtn);

  // Language row: TR / EN
  const langRow = document.createElement('div');
  langRow.className = 'ch-settings-row';
  const langLabel = document.createElement('span');
  langLabel.className = 'ch-settings-label';
  const langToggleBtn = document.createElement('button');
  langToggleBtn.type = 'button';
  langToggleBtn.className = 'ch-btn ch-btn--compact';
  langToggleBtn.addEventListener('click', () => {
    const nextLocale = getLocale() === 'tr' ? 'en' : 'tr';
    setLocale(nextLocale);
    current = { ...current, locale: nextLocale };
    renderValues();
    emitChange();
  });
  langRow.append(langLabel, langToggleBtn);

  // Toggle row: Tutorial Cues On/Off
  const tutorialRow = document.createElement('div');
  tutorialRow.className = 'ch-settings-row';
  const tutorialLabel = document.createElement('span');
  tutorialLabel.className = 'ch-settings-label';
  const tutorialToggleBtn = document.createElement('button');
  tutorialToggleBtn.type = 'button';
  tutorialToggleBtn.className = 'ch-btn ch-btn--compact';
  tutorialToggleBtn.addEventListener('click', () => {
    current = { ...current, tutorialsEnabled: !current.tutorialsEnabled };
    renderValues();
    emitChange();
  });
  tutorialRow.append(tutorialLabel, tutorialToggleBtn);

  // Action row: Reset Tutorial Cues (keeps campaign progress intact)
  const resetRow = document.createElement('div');
  resetRow.className = 'ch-settings-row';
  const resetLabel = document.createElement('span');
  resetLabel.className = 'ch-settings-label';
  const resetTutorialsBtn = document.createElement('button');
  resetTutorialsBtn.type = 'button';
  resetTutorialsBtn.className = 'ch-btn ch-btn--compact';
  let resetFeedbackActive = false;
  let resetFeedbackTimer: ReturnType<typeof setTimeout> | null = null;
  resetTutorialsBtn.addEventListener('click', () => {
    callbacks.onResetTutorials?.();
    current = { ...current, tutorialsEnabled: true };
    resetFeedbackActive = true;
    renderValues();
    if (resetFeedbackTimer !== null) clearTimeout(resetFeedbackTimer);
    resetFeedbackTimer = setTimeout(() => {
      resetFeedbackActive = false;
      renderValues();
    }, 1500);
  });
  resetRow.append(resetLabel, resetTutorialsBtn);

  body.append(shaderRow, muteRow, langRow, tutorialRow, resetRow);

  const footer = document.createElement('div');
  footer.className = 'ch-modal-footer';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'ch-btn ch-btn--gold';
  closeBtn.addEventListener('click', () => {
    close();
  });
  footer.append(closeBtn);

  dialog.append(titleEl, body, footer);
  backdrop.append(dialog);
  container.appendChild(backdrop);

  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) {
      close();
    }
  });

  let disposed = false;

  const renderValues = (): void => {
    titleEl.textContent = t('settings.title');
    closeBtn.textContent = t('settings.close');
    shaderLabel.textContent = t('settings.shaderToggle');
    shaderToggleBtn.textContent = current.shaderEnabled
      ? t('settings.on')
      : t('settings.off');
    muteLabel.textContent = t('settings.muteAll');
    muteToggleBtn.textContent = current.muted
      ? t('settings.on')
      : t('settings.off');
    langLabel.textContent = t('menu.language');
    langToggleBtn.textContent = getLocale().toUpperCase();
    tutorialLabel.textContent = t('settings.tutorialsToggle');
    tutorialToggleBtn.textContent = current.tutorialsEnabled
      ? t('settings.on')
      : t('settings.off');
    resetLabel.textContent = t('settings.resetTutorials');
    resetTutorialsBtn.textContent = resetFeedbackActive
      ? t('settings.tutorialsResetDone')
      : t('settings.resetTutorialsBtn');

    for (const ref of sliderRefs) {
      ref.labelEl.textContent = t(ref.localeKey);
      const pct = Math.round(current[ref.key] * 100);
      ref.inputEl.value = pct.toString();
      ref.valueEl.textContent = `${pct}%`;
    }
  };

  const unsubLocale = subscribeLocale(renderValues);
  renderValues();

  const open = (settings: AudioAndDisplaySettings): void => {
    if (disposed) return;
    current = { ...settings, locale: getLocale() };
    renderValues();
    backdrop.hidden = false;
  };

  const syncSettings = (settings: AudioAndDisplaySettings): void => {
    if (disposed) return;
    current = { ...settings, locale: getLocale() };
    if (!backdrop.hidden) {
      renderValues();
    }
  };

  const close = (): void => {
    if (backdrop.hidden) return;
    backdrop.hidden = true;
    callbacks.onClose?.();
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    if (resetFeedbackTimer !== null) {
      clearTimeout(resetFeedbackTimer);
      resetFeedbackTimer = null;
    }
    unsubLocale();
    backdrop.remove();
  };

  return {
    open,
    syncSettings,
    close,
    isOpen: () => !backdrop.hidden,
    dispose,
  };
}
