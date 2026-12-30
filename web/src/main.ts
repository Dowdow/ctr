import { type Component, createApp, defineAsyncComponent } from 'vue';
import GamePage from './pages/GamePage.vue';
import './style.css';

// Leaving the game page would drop the running engine: the others open in a new tab, a changed hash reloads.
const pages: Record<string, Component> = {
  '#/pad-test': defineAsyncComponent(() => import('./pages/PadTestPage.vue')),
  '#/licenses': defineAsyncComponent(() => import('./pages/LicensesPage.vue')),
};
addEventListener('hashchange', () => location.reload());
createApp(pages[location.hash] ?? GamePage).mount('#app');
