<script setup lang="ts">
import { onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue';
import '../../engine/audio.ts';
import { loadEngine } from '../../engine/module.ts';
import { pads } from '../../engine/pads.ts';
import { focusCanvas, game, inRace, racing, resizeGame } from '../../stores/game.ts';
import DiscPicker from '../DiscPicker.vue';
import LobbyPanel from '../lobby/LobbyPanel.vue';
import LoadingScreen from './LoadingScreen.vue';
import PauseMenu from './PauseMenu.vue';
import RaceStats from './RaceStats.vue';
import ScreenButtons from './ScreenButtons.vue';
import TouchControls from './TouchControls.vue';

const screenEl = useTemplateRef('screenEl');
const canvas = useTemplateRef('canvas');

// SDL and the engine only follow the window's "resize" event: send one when either changes size
const sizes = new ResizeObserver(resizeGame);
onMounted(() => {
  const c = canvas.value as HTMLCanvasElement;
  sizes.observe(screenEl.value as HTMLElement);
  sizes.observe(c);
  pads.listenKeys(c);
  loadEngine(c);
});
onUnmounted(() => sizes.disconnect());

// The landscape lock needs fullscreen, and fullscreen a touch: ask at the first touch of each race.
type Lockable = ScreenOrientation & { lock?: (to: string) => Promise<void> };
const lockLandscape = () => (screen.orientation as Lockable | undefined)?.lock?.('landscape').catch(() => {});
const enterFullscreen = () =>
  screenEl.value?.requestFullscreen().then(
    () => {
      if (racing.value) lockLandscape();
    },
    () => {},
  );
function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else enterFullscreen();
  focusCanvas();
}
let askFullscreen = false;
watch(racing, (on) => {
  askFullscreen = on;
  if (!on)
    screen.orientation?.unlock?.();
  else if (document.fullscreenElement) lockLandscape();
});
addEventListener(
  'pointerdown',
  (e) => {
    if (!askFullscreen || e.pointerType !== 'touch' || !e.isTrusted) return;
    askFullscreen = false;
    if (!document.fullscreenElement && document.fullscreenEnabled) enterFullscreen();
  },
  true,
);

// a file dropped outside the disc picker would replace the page
for (const type of ['dragover', 'drop']) addEventListener(type, (e) => e.preventDefault());

const mouseIdle = ref(false);
let idleTimer = 0;
function mouseMoved() {
  mouseIdle.value = false;
  clearTimeout(idleTimer);
  idleTimer = window.setTimeout(() => {
    mouseIdle.value = true;
  }, 2000);
}
// keyboard goes to the canvas: clicking the game screen gives it focus back (but not the lobby's selects)
function clicked(e: MouseEvent) {
  if (game.started && !(e.target as Element).closest('#lobby')) focusCanvas();
}
</script>

<template>
  <!-- narrow: grows to the lobby's height, which leaves a band for the original menu -->
  <!-- biome-ignore lint/a11y/noStaticElementInteractions: gives the focus back to the canvas, nothing to activate -->
  <!-- biome-ignore lint/a11y/useKeyWithClickEvents: same -->
  <section
    id="screen"
    ref="screenEl"
    class="grid min-h-0 place-items-center [&:fullscreen]:items-center-safe! [&:fullscreen]:overflow-y-auto! [&:fullscreen]:rounded-none! [&:fullscreen]:border-0! [&:fullscreen]:shadow-none!"
    :class="[
      game.touch && racing
        ? 'fixed inset-0 z-10 overflow-hidden bg-black'
        : [
            'relative rounded-card border-[3px]',
            game.started ? 'bevel-in shadow-hard bg-black' : 'overflow-visible border-transparent',
            game.started && (game.lobbyOpen ? 'overflow-hidden max-wide:overflow-visible' : 'overflow-hidden'),
            game.lobbyOpen || !game.started
              ? 'max-wide:w-full'
              : 'max-wide:aspect-4/3 max-wide:max-h-[calc(100svh-1.6rem)] max-wide:w-[min(100%,calc((100svh-1.6rem)*4/3))] max-wide:justify-self-center',
          ],
      { 'max-wide:[--band:min(56vw,38svh)]': game.lobbyOpen },
    ]"
    @click="clicked"
    @mousemove="mouseMoved"
  >
    <DiscPicker v-if="!game.started" />
    <!-- SDL reads this CSS size and sizes the canvas pixels to it (an "external size", SDL_emscriptenvideo.c), the engine
         draws its 4:3 picture in the middle with black bars. cursor: SDL hides it inline for good, hence the "!" -->
    <canvas
      id="canvas"
      ref="canvas"
      tabindex="-1"
      class="absolute inset-0 block size-full outline-none"
      :class="[
        racing && mouseIdle ? 'cursor-none!' : 'cursor-default!',
        { 'max-wide:bottom-auto max-wide:h-(--band)': game.lobbyOpen },
      ]"
      :hidden="!game.started"
    />
    <div
      id="toast"
      role="status"
      class="absolute top-4 left-1/2 z-10 -translate-x-1/2 rounded-box border-2 border-yellow bg-black px-4 py-2 text-white"
      :hidden="!game.toast"
    >
      {{ game.toast }}
    </div>
    <RaceStats id="stats" :hidden="!inRace" />
    <ScreenButtons v-if="game.windowReady" @fullscreen="toggleFullscreen" />
    <TouchControls />
    <PauseMenu id="pause" :hidden="!game.paused" />
    <LoadingScreen id="loading" :hidden="!game.loading" />
    <LobbyPanel :hidden="!game.lobbyOpen" />
  </section>
</template>
