<script setup lang="ts">
import { lobby } from '../../stores/lobby.ts';
import BaseCard from '../ui/BaseCard.vue';
import HomePanel from './HomePanel.vue';
import RoomPanel from './RoomPanel.vue';
</script>

<template>
  <!-- wide: a little above the middle, so that the mute and fullscreen buttons never cover Start race -->
  <!-- narrow: relative + z-index, or the canvas takes its clicks; bottom margin clears the mute and fullscreen buttons -->
  <BaseCard
    id="lobby"
    class="@container absolute inset-0 m-auto h-fit max-h-[calc(100%-2.75rem)] wide:bottom-5 max-w-[95%] overflow-y-auto px-[1.8rem] pt-[2.4rem] pb-[1.4rem] max-wide:relative max-wide:z-1 max-wide:mx-0 max-wide:mt-(--band) max-wide:mb-12 max-wide:max-h-none max-wide:w-full max-wide:max-w-none max-wide:overflow-visible max-phone:px-4 max-phone:pb-4"
    :class="lobby.view === 'room' ? 'w-[1320px]' : 'w-[540px]'"
  >
    <HomePanel :hidden="lobby.view !== 'home'" />
    <RoomPanel :hidden="lobby.view !== 'room'" />
  </BaseCard>
</template>
