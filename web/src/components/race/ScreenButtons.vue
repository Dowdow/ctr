<script setup lang="ts">
import { focusCanvas, game } from '../../stores/game.ts';
import { prefs } from '../../stores/prefs.ts';
import BaseButton from '../ui/BaseButton.vue';

const emit = defineEmits<{ fullscreen: [] }>();
const canFullscreen = document.fullscreenEnabled;
function toggleMute() {
  prefs.muted = !prefs.muted;
  focusCanvas();
}
</script>

<template>
  <div
    class="absolute right-[0.7rem] bottom-[0.7rem] z-4 flex flex-row-reverse gap-2 touch:top-[0.7rem] touch:right-auto touch:bottom-auto touch:left-[0.7rem] touch:flex-row"
    :class="{ 'max-wide:top-[0.7rem] max-wide:bottom-auto': game.lobbyOpen }"
  >
    <BaseButton
      id="fullscreen"
      variant="secondary"
      size="icon"
      class="opacity-60 hover:opacity-100 focus-visible:opacity-100"
      title="Fullscreen"
      aria-label="Fullscreen"
      :hidden="!canFullscreen"
      @click="emit('fullscreen')"
      >⛶</BaseButton
    >
    <BaseButton
      id="mute"
      variant="secondary"
      size="icon"
      class="opacity-60 hover:opacity-100 focus-visible:opacity-100"
      :title="prefs.muted ? 'Unmute' : 'Mute'"
      aria-label="Mute"
      :aria-pressed="prefs.muted"
      @click="toggleMute"
      >{{ prefs.muted ? '🔇' : '🔊' }}</BaseButton
    >
  </div>
</template>
