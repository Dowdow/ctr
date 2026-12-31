<script setup lang="ts">
import { RENDERINGS } from '../../data.ts';
import { prefs } from '../../stores/prefs.ts';
import RangeInput from '../ui/RangeInput.vue';
import SelectField from '../ui/SelectField.vue';
import SectionTitle from './SectionTitle.vue';
</script>

<template>
  <SectionTitle>Sound &amp; display</SectionTitle>
  <SelectField id="render" v-model="prefs.render" label="Rendering" :options="RENDERINGS" />
  <div class="labelled">
    <label for="volume">Volume</label>
    <!-- greyed when muted, not disabled: moving it unmutes (stores/prefs.ts) -->
    <RangeInput id="volume" v-model="prefs.volume" min="0" max="100" step="5" :class="{ 'opacity-40 grayscale': prefs.muted }" />
  </div>
  <div class="grid grid-cols-[5.5rem_auto_1fr] items-center gap-4">
    <label for="rumble">Rumble</label>
    <input id="rumble" v-model="prefs.rumble" type="checkbox" class="accent-orange" title="Gamepad rumble">
    <RangeInput
      id="rumble-level"
      v-model="prefs.rumbleLevel"
      min="10"
      max="100"
      step="10"
      :disabled="!prefs.rumble"
      aria-label="Rumble strength"
    />
  </div>
</template>
