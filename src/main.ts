import { ENGINE_VERSION } from './core/version';

const app = document.querySelector<HTMLDivElement>('#app');

if (app) {
  app.style.minHeight = '100vh';
  app.style.display = 'grid';
  app.style.placeItems = 'center';
  app.style.background = '#0E0E10';
  app.style.color = '#F2EFE9';
  app.style.fontFamily = 'serif';
  app.textContent = `Crown Hunter v${ENGINE_VERSION}`;
}
