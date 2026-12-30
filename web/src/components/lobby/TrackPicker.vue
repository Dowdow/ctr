<script setup lang="ts">
import { computed } from 'vue';
import { CUPS, TRACK_ORDER, TRACKS } from '../../data.ts';
import { icons, settings, settingsChanged, stepTrack, trackLocked } from '../../stores/lobby.ts';
import BaseButton from '../ui/BaseButton.vue';

const cupTracks = computed(() => (CUPS[settings.cup - 1]?.tracks ?? []).filter((t) => icons.track[t]));
</script>

<template>
  <!-- never shown: the browser tests read and pick a track by ID through it -->
  <select id="track" v-model="settings.track" hidden :disabled="trackLocked" @change="settingsChanged">
    <option v-for="t in TRACK_ORDER" :key="t" :value="t">{{ TRACKS[t] }}</option>
  </select>
  <div class="flex items-center gap-2">
    <BaseButton
      id="track-prev"
      variant="secondary"
      size="small"
      aria-label="Previous track"
      :disabled="trackLocked"
      @click="stepTrack(-1)"
      >◀</BaseButton
    >
    <figure class="flex-1 text-center">
      <img
        v-if="icons.track[settings.track]"
        id="track-img"
        :src="icons.track[settings.track]"
        alt=""
        class="mx-auto aspect-169/71 w-full max-w-[338px] border-2 border-ink bg-lo object-cover shadow-[3px_3px_0_var(--color-ink)] pixelated"
      >
      <figcaption
        id="track-name"
        class="mt-[0.3rem] font-title font-black uppercase italic [text-shadow:2px_2px_0_var(--color-ink)]"
      >
        {{ TRACKS[settings.track] }}
      </figcaption>
    </figure>
    <BaseButton
      id="track-next"
      variant="secondary"
      size="small"
      aria-label="Next track"
      :disabled="trackLocked"
      @click="stepTrack(1)"
      >▶</BaseButton
    >
  </div>
  <div v-if="cupTracks.length" class="flex justify-center gap-[0.4rem]">
    <img
      v-for="t in cupTracks"
      :key="t"
      :src="icons.track[t]"
      :alt="TRACKS[t]"
      class="w-[22%] border-2 pixelated"
      :class="t === settings.track ? 'border-yellow' : 'border-ink opacity-55'"
    >
  </div>
</template>
