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
  card.append(titleEl, nav);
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
