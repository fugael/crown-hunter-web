import { subscribeLocale, t } from './i18n';

export interface FieldNotebookUI {
  open(entries: readonly string[], seenCount?: number): void;
  close(silent?: boolean): void;
  isOpen(): boolean;
  dispose(): void;
}

function formatNotebookEntry(entryId: string): string {
  if (entryId === 'node_cleared:1') return t('notebook.act1.node1');
  if (entryId === 'node_cleared:2') return t('notebook.act1.node2');
  if (entryId === 'node_cleared:3') return t('notebook.act1.node3');
  if (entryId === 'node_cleared:4') return t('notebook.act1.node4');
  if (entryId === 'act1_iron_piece_claimed') return t('c02.act1Complete');
  if (entryId === 'camp1_threat_know_bird') return t('notebook.camp1.threat');
  if (entryId === 'camp1_peace_three_notches') return t('notebook.camp1.peace');
  if (entryId.startsWith('node_cleared:')) {
    const node = entryId.slice('node_cleared:'.length);
    return t('notebook.entryCleared', { node });
  }
  if (entryId.startsWith('node_defeat_intel:')) {
    const node = entryId.slice('node_defeat_intel:'.length);
    return t('notebook.entryDefeat', { node });
  }
  if (entryId.startsWith('infestation_cleared:')) {
    const node = entryId.slice('infestation_cleared:'.length);
    return t('notebook.entryInfestation', { node });
  }
  if (entryId.startsWith('flock_adaptation:')) {
    const key = entryId.slice('flock_adaptation:'.length);
    return t('notebook.entryAdaptation', { key });
  }
  if (entryId === 'camp_2_peace_yarim_ses') {
    return t('notebook.entryCampPeace');
  }
  if (entryId === 'camp_hostile_yarim_ses') {
    return t('notebook.entryCampHostile');
  }
  return entryId;
}

export function createFieldNotebookUI(
  container: HTMLElement,
  onClose?: () => void,
): FieldNotebookUI {
  const backdrop = document.createElement('div');
  backdrop.className = 'ch-modal-backdrop';
  backdrop.hidden = true;

  const dialog = document.createElement('section');
  dialog.className = 'ch-modal-card ch-notebook-card';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');

  const header = document.createElement('header');
  header.className = 'ch-notebook-header';
  const titleEl = document.createElement('h2');
  titleEl.className = 'ch-modal-title';
  const subtitleEl = document.createElement('p');
  subtitleEl.className = 'ch-notebook-subtitle';
  header.append(titleEl, subtitleEl);

  const listEl = document.createElement('ol');
  listEl.className = 'ch-notebook-pages';

  const footer = document.createElement('div');
  footer.className = 'ch-modal-footer';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'ch-btn ch-btn--gold';
  closeBtn.addEventListener('click', () => {
    close();
  });
  footer.append(closeBtn);

  dialog.append(header, listEl, footer);
  backdrop.append(dialog);
  container.appendChild(backdrop);

  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) {
      close();
    }
  });

  let currentEntries: readonly string[] = [];
  let lastSeenCount = 0;
  let disposed = false;

  const render = (): void => {
    titleEl.textContent = t('notebook.title');
    subtitleEl.textContent = t('notebook.subtitle');
    closeBtn.textContent = t('notebook.close');

    listEl.replaceChildren();
    if (currentEntries.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'ch-notebook-empty';
      empty.textContent = t('notebook.empty');
      listEl.appendChild(empty);
      return;
    }

    for (let i = currentEntries.length - 1; i >= 0; i--) {
      const entryId = currentEntries[i]!;
      const item = document.createElement('li');
      item.className = 'ch-notebook-entry';

      const textSpan = document.createElement('span');
      textSpan.textContent = formatNotebookEntry(entryId);
      item.appendChild(textSpan);

      if (i >= lastSeenCount) {
        const badge = document.createElement('span');
        badge.className = 'ch-relic-badge ch-relic-badge--gold';
        badge.textContent = t('notebook.newBadge');
        item.appendChild(badge);
      }

      listEl.appendChild(item);
    }
  };

  const unsubLocale = subscribeLocale(render);

  const open = (entries: readonly string[], seenCount = entries.length): void => {
    if (disposed) return;
    currentEntries = [...entries];
    lastSeenCount = seenCount;
    render();
    backdrop.hidden = false;
  };

  const close = (silent = false): void => {
    if (backdrop.hidden) return;
    backdrop.hidden = true;
    if (!silent) {
      onClose?.();
    }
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
