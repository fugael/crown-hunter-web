import { subscribeLocale, t } from './i18n';

export interface PauseMenuCallbacks {
  onResume: () => void;
  onOpenSettings: () => void;
  onOpenNotebook: () => void;
  onReturnMap: () => void;
  onMainMenu: () => void;
}

export interface PauseMenuUI {
  open(): void;
  close(): void;
  isOpen(): boolean;
  dispose(): void;
}

export function createPauseMenuUI(
  container: HTMLElement,
  callbacks: PauseMenuCallbacks,
): PauseMenuUI {
  const backdrop = document.createElement('div');
  backdrop.className = 'ch-modal-backdrop';
  backdrop.hidden = true;

  const card = document.createElement('section');
  card.className = 'ch-modal-card ch-pause-card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');

  const titleEl = document.createElement('h2');
  titleEl.className = 'ch-modal-title';

  const nav = document.createElement('div');
  nav.className = 'ch-pause-nav';

  const resumeBtn = document.createElement('button');
  resumeBtn.type = 'button';
  resumeBtn.className = 'ch-btn ch-btn--gold';
  resumeBtn.addEventListener('click', () => {
    callbacks.onResume();
  });

  const settingsBtn = document.createElement('button');
  settingsBtn.type = 'button';
  settingsBtn.className = 'ch-btn';
  settingsBtn.addEventListener('click', () => {
    callbacks.onOpenSettings();
  });

  const notebookBtn = document.createElement('button');
  notebookBtn.type = 'button';
  notebookBtn.className = 'ch-btn';
  notebookBtn.addEventListener('click', () => {
    callbacks.onOpenNotebook();
  });

  const mapBtn = document.createElement('button');
  mapBtn.type = 'button';
  mapBtn.className = 'ch-btn';
  mapBtn.addEventListener('click', () => {
    callbacks.onReturnMap();
  });

  const menuBtn = document.createElement('button');
  menuBtn.type = 'button';
  menuBtn.className = 'ch-btn ch-btn--subtle';
  menuBtn.addEventListener('click', () => {
    callbacks.onMainMenu();
  });

  nav.append(resumeBtn, settingsBtn, notebookBtn, mapBtn, menuBtn);

  // Compact 2-column Hunter Controls card (zero innerHTML, 1:1 TR/EN)
  const controlsSection = document.createElement('div');
  controlsSection.className = 'ch-controls-card';
  const controlsTitle = document.createElement('h3');
  controlsTitle.className = 'ch-controls-title';
  const controlsGrid = document.createElement('div');
  controlsGrid.className = 'ch-controls-grid';

  const controlSpecs = [
    { key: 'LMB', labelKey: 'controls.drawRelease' },
    { key: 'Q', labelKey: 'controls.cancelDraw' },
    { key: 'RMB', labelKey: 'controls.disruptor' },
    { key: 'SPACE / SHIFT', labelKey: 'controls.focus' },
    { key: '1 / 2 / 3', labelKey: 'controls.bows' },
    { key: 'R', labelKey: 'controls.retry' },
    { key: 'M', labelKey: 'controls.mute' },
    { key: 'ESC', labelKey: 'controls.pause' },
  ] as const;

  const controlLabelRefs: { el: HTMLSpanElement; key: (typeof controlSpecs)[number]['labelKey'] }[] = [];
  for (const spec of controlSpecs) {
    const row = document.createElement('div');
    row.className = 'ch-controls-row';
    const kbd = document.createElement('kbd');
    kbd.className = 'ch-controls-kbd';
    kbd.textContent = spec.key;
    const label = document.createElement('span');
    label.className = 'ch-controls-label';
    row.append(kbd, label);
    controlsGrid.appendChild(row);
    controlLabelRefs.push({ el: label, key: spec.labelKey });
  }
  controlsSection.append(controlsTitle, controlsGrid);

  card.append(titleEl, nav, controlsSection);
  backdrop.append(card);
  container.appendChild(backdrop);

  let disposed = false;

  const renderLabels = (): void => {
    titleEl.textContent = t('pause.title');
    resumeBtn.textContent = t('pause.resume');
    settingsBtn.textContent = t('pause.settings');
    notebookBtn.textContent = t('pause.notebook');
    mapBtn.textContent = t('pause.returnMap');
    menuBtn.textContent = t('pause.mainMenu');
    controlsTitle.textContent = t('controls.title');
    for (const ref of controlLabelRefs) {
      ref.el.textContent = t(ref.key);
    }
  };

  const unsubLocale = subscribeLocale(renderLabels);
  renderLabels();

  const open = (): void => {
    if (disposed) return;
    renderLabels();
    backdrop.hidden = false;
  };

  const close = (): void => {
    backdrop.hidden = true;
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    unsubLocale();
    backdrop.remove();
  };

  return {
    open,
    close,
    isOpen: () => !backdrop.hidden,
    dispose,
  };
}
