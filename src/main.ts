import './ui/fonts';
import './ui/theme.css';

import { ENGINE_VERSION } from './core/version';
import { getLocale, setLocale, subscribeLocale, t } from './ui/i18n';

const app = document.querySelector<HTMLDivElement>('#app');

if (app) {
  const shell = document.createElement('main');
  shell.className = 'ch-shell';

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

  const render = (): void => {
    document.documentElement.lang = getLocale();
    title.textContent = t('app.title');
    subtitle.textContent = t('app.subtitle');
    version.textContent = t('app.versionLabel', { version: ENGINE_VERSION });
    toggleButton.textContent = `${t('menu.language')}: ${getLocale().toUpperCase()}`;
  };

  subscribeLocale(render);
  render();

  shell.append(title, rule, subtitle, version, toggleButton);
  app.replaceChildren(shell);
}
