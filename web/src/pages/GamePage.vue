<script setup lang="ts">
import ControlsPanel from '../components/controls/ControlsPanel.vue';
import GameScreen from '../components/race/GameScreen.vue';
</script>

<template>
  <main
    class="grid h-full grid-cols-[minmax(0,1fr)_minmax(320px,440px)] grid-rows-[minmax(0,1fr)] gap-6 p-6 max-wide:h-auto max-wide:grid-cols-1 max-wide:grid-rows-none max-wide:gap-4 max-wide:p-[0.8rem]"
  >
    <GameScreen />
    <ControlsPanel />
  </main>
</template>
