import { computed, reactive, watch } from 'vue';

const coarse = matchMedia('(pointer: coarse)');

export const game = reactive({
  engineReady: false, // Module.FS exists as soon as ctr_web.js loads, but is usable only once the wasm is initialized
  started: false,
  windowReady: false, // the engine has its window (first lobby)
  lobbyOpen: false, // the engine runs its main menu behind the lobby until a race starts
  loading: false,
  paused: false,
  touch: coarse.matches,
  padActive: false, // a gamepad in use on a touch screen hides the on-screen controls until the next touch
  toast: '',
});

/** a race and its loading screen; not the boot */
export const racing = computed(() => game.windowReady && !game.lobbyOpen);
export const inRace = computed(() => game.started && !game.lobbyOpen && !game.loading);
export const touchShown = computed(() => game.touch && !game.padActive && inRace.value && !game.paused);

watch(
  [() => game.touch, racing],
  () => {
    document.body.classList.toggle('touch', game.touch);
    document.body.classList.toggle('racing', racing.value);
  },
  { immediate: true, flush: 'sync' },
);

// live: DevTools switches device mode without a reload; a mouse click goes back to the keyboard
coarse.addEventListener('change', () => {
  game.touch = coarse.matches;
});
addEventListener(
  'pointerdown',
  (e) => {
    if (e.pointerType === 'touch') {
      game.padActive = false;
      game.touch = true;
    } else if (e.pointerType === 'mouse' && !coarse.matches) game.touch = false;
  },
  true,
);

export const focusCanvas = () => document.getElementById('canvas')?.focus();

/** SDL and the engine only follow the window's "resize" event */
export const resizeGame = () => {
  if (game.windowReady) dispatchEvent(new Event('resize'));
};

let toastTimer = 0;
export function toast(text: string) {
  game.toast = text;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    game.toast = '';
  }, 6000);
}
