import { ENGINE_VERSION } from '../core/version';
import { getLocale, setLocale, subscribeLocale, t } from './i18n';

export interface MainMenuState {
  readonly hasSave: boolean;
  readonly unlockedIronQuiverMode: boolean;
}

export interface MainMenuCallbacks {
  onContinue: () => void;
  onNewGame: () => void;
  onPlayPrelude: () => void;
  onOpenSettings: () => void;
  onToggleLocale?: (nextLocale: 'tr' | 'en') => void;
}

export interface MainMenuUI {
  show(state: MainMenuState): void;
  hide(): void;
  isVisible(): boolean;
  dispose(): void;
}

export function createMainMenuUI(
  container: HTMLElement,
  callbacks: MainMenuCallbacks,
): MainMenuUI {
  const root = document.createElement('section');
  root.className = 'ch-screen ch-main-menu';
  root.hidden = true;

  // 2.5D 4K backdrop with gentle mouse parallax
  const backdrop = document.createElement('div');
  backdrop.className = 'ch-menu-backdrop';
  const baseUrl = import.meta.env.BASE_URL || '/';
  backdrop.style.backgroundImage = `url('${baseUrl}assets/sprites/menu-000.png')`;

  const mistLayer = document.createElement('div');
  mistLayer.className = 'ch-menu-mist';

  const ashLayer = document.createElement('div');
  ashLayer.className = 'ch-menu-ash';
  for (let i = 0; i < 16; i++) {
    const mote = document.createElement('span');
    mote.className = 'ch-menu-ash-mote';
    mote.style.left = `${(i * 19 + 7) % 96}%`;
    mote.style.animationDelay = `${(i * 0.7) % 8}s`;
    mote.style.animationDuration = `${7 + (i % 5) * 1.8}s`;
    ashLayer.appendChild(mote);
  }

  const content = document.createElement('div');
  content.className = 'ch-menu-content';

  const header = document.createElement('header');
  header.className = 'ch-menu-header';

  const titleEl = document.createElement('h1');
  titleEl.className = 'ch-menu-title';

  const subtitleEl = document.createElement('p');
  subtitleEl.className = 'ch-menu-subtitle';

  const ironBadge = document.createElement('div');
  ironBadge.className = 'ch-menu-iron-badge';

  header.append(titleEl, subtitleEl, ironBadge);

  const nav = document.createElement('nav');
  nav.className = 'ch-menu-nav';

  const continueBtn = document.createElement('button');
  continueBtn.type = 'button';
  continueBtn.className = 'ch-btn ch-btn--gold';
  continueBtn.addEventListener('click', () => {
    if (!continueBtn.disabled) {
      callbacks.onContinue();
    }
  });

  const newGameBtn = document.createElement('button');
  newGameBtn.type = 'button';
  newGameBtn.className = 'ch-btn';
  newGameBtn.addEventListener('click', () => {
    if (currentState.hasSave) {
      confirmBackdrop.hidden = false;
      if (typeof confirmCancelBtn.focus === 'function') {
        confirmCancelBtn.focus();
      }
    } else {
      callbacks.onNewGame();
    }
  });

  const preludeBtn = document.createElement('button');
  preludeBtn.type = 'button';
  preludeBtn.className = 'ch-btn ch-btn--subtle';
  preludeBtn.addEventListener('click', () => {
    callbacks.onPlayPrelude();
  });

  const settingsBtn = document.createElement('button');
  settingsBtn.type = 'button';
  settingsBtn.className = 'ch-btn';
  settingsBtn.addEventListener('click', () => {
    callbacks.onOpenSettings();
  });

  const localeBtn = document.createElement('button');
  localeBtn.type = 'button';
  localeBtn.className = 'ch-btn ch-btn--subtle';
  localeBtn.addEventListener('click', () => {
    const nextLocale = getLocale() === 'tr' ? 'en' : 'tr';
    setLocale(nextLocale);
    callbacks.onToggleLocale?.(nextLocale);
  });

  nav.append(continueBtn, newGameBtn, preludeBtn, settingsBtn, localeBtn);

  // Centered high-z gothic overwrite confirmation modal for New Expedition
  const confirmBackdrop = document.createElement('div');
  confirmBackdrop.className = 'ch-modal-backdrop ch-menu-confirm-backdrop';
  confirmBackdrop.hidden = true;
  confirmBackdrop.setAttribute('role', 'dialog');
  confirmBackdrop.setAttribute('aria-modal', 'true');
  confirmBackdrop.addEventListener('click', (event) => {
    if (event.target === confirmBackdrop) {
      confirmBackdrop.hidden = true;
    }
  });

  const confirmCard = document.createElement('div');
  confirmCard.className = 'ch-modal-card ch-menu-confirm-card';

  const confirmTitle = document.createElement('h2');
  confirmTitle.className = 'ch-modal-title';

  const confirmText = document.createElement('p');
  confirmText.className = 'ch-menu-confirm-text';

  const confirmActions = document.createElement('div');
  confirmActions.className = 'ch-modal-footer ch-menu-confirm-actions';

  const confirmCancelBtn = document.createElement('button');
  confirmCancelBtn.type = 'button';
  confirmCancelBtn.className = 'ch-btn';
  confirmCancelBtn.addEventListener('click', () => {
    confirmBackdrop.hidden = true;
  });

  const confirmYesBtn = document.createElement('button');
  confirmYesBtn.type = 'button';
  confirmYesBtn.className = 'ch-btn ch-btn--danger';
  confirmYesBtn.addEventListener('click', () => {
    confirmBackdrop.hidden = true;
    callbacks.onNewGame();
  });

  confirmActions.append(confirmCancelBtn, confirmYesBtn);
  confirmCard.append(confirmTitle, confirmText, confirmActions);
  confirmBackdrop.appendChild(confirmCard);

  const versionEl = document.createElement('footer');
  versionEl.className = 'ch-menu-version';

  content.append(header, nav, versionEl);
  root.append(backdrop, mistLayer, ashLayer, content, confirmBackdrop);
  container.appendChild(root);

  let currentState: MainMenuState = {
    hasSave: false,
    unlockedIronQuiverMode: false,
  };
  let disposed = false;

  const onPointerMove = (event: PointerEvent): void => {
    if (root.hidden || typeof window === 'undefined') return;
    const nx = (event.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
    const ny = (event.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
    const tx = (-nx * 14).toFixed(1);
    const ty = (-ny * 9).toFixed(1);
    backdrop.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(1.05)`;
    mistLayer.style.transform = `translate3d(${(-nx * 24).toFixed(1)}px, ${(-ny * 12).toFixed(1)}px, 0)`;
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (root.hidden) return;
    if (!confirmBackdrop.hidden && event.code === 'Escape') {
      event.preventDefault();
      confirmBackdrop.hidden = true;
      return;
    }
    if (
      confirmBackdrop.hidden &&
      event.code === 'Enter' &&
      !(event.target instanceof HTMLElement && event.target.closest('button'))
    ) {
      event.preventDefault();
      if (currentState.hasSave) {
        callbacks.onContinue();
      } else {
        callbacks.onNewGame();
      }
    }
  };
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('keydown', onKeyDown);

  const renderLabels = (): void => {
    titleEl.textContent = t('app.title');
    subtitleEl.textContent = t('app.subtitle');
    continueBtn.textContent = t('menu.continue');
    newGameBtn.textContent = t('menu.newGame');
    preludeBtn.textContent = t('menu.playPrelude');
    settingsBtn.textContent = t('menu.settings');
    localeBtn.textContent = `${t('menu.language')}: ${getLocale().toUpperCase()}`;
    confirmTitle.textContent = t('menu.newGame');
    confirmText.textContent = t('menu.newGameConfirm');
    confirmYesBtn.textContent = t('menu.confirmYes');
    confirmCancelBtn.textContent = t('menu.confirmCancel');
    versionEl.textContent = t('app.versionLabel', { version: ENGINE_VERSION });

    continueBtn.hidden = !currentState.hasSave;
    continueBtn.disabled = !currentState.hasSave;
    continueBtn.classList.toggle('ch-btn--gold', currentState.hasSave);
    continueBtn.classList.toggle('ch-btn--primary-cta', currentState.hasSave);
    newGameBtn.classList.toggle('ch-btn--gold', !currentState.hasSave);
    newGameBtn.classList.toggle('ch-btn--primary-cta', !currentState.hasSave);
    ironBadge.textContent = currentState.unlockedIronQuiverMode
      ? t('menu.ironQuiverUnlocked')
      : t('menu.ironQuiverLocked');
    ironBadge.classList.toggle(
      'ch-menu-iron-badge--unlocked',
      currentState.unlockedIronQuiverMode,
    );
  };

  const unsubLocale = subscribeLocale(renderLabels);
  renderLabels();

  const show = (state: MainMenuState): void => {
    if (disposed) return;
    currentState = state;
    confirmBackdrop.hidden = true;
    renderLabels();
    root.hidden = false;
  };

  const hide = (): void => {
    root.hidden = true;
    confirmBackdrop.hidden = true;
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    unsubLocale();
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('keydown', onKeyDown);
    root.remove();
  };

  return {
    show,
    hide,
    isVisible: () => !root.hidden,
    dispose,
  };
}
