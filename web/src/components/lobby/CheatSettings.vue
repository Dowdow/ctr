<script setup lang="ts">
import { CHEATS, ITEMS } from '../../data.ts';
import { isHost, settings, settingsChanged } from '../../stores/lobby.ts';
import SelectField from '../ui/SelectField.vue';
import SectionTitle from './SectionTitle.vue';
</script>

<template>
  <SectionTitle :locked="!isHost">Cheats</SectionTitle>
  <SelectField
    id="item"
    v-model="settings.item"
    label="Items"
    :options="ITEMS"
    :disabled="!isHost"
    @change="settingsChanged"
  />
  <div id="cheats" class="grid grid-cols-2 gap-x-4 gap-y-1">
    <label v-for="c in CHEATS" :key="c.value" class="flex items-center gap-2 font-normal">
      <input
        v-model="settings.cheats"
        type="checkbox"
        class="accent-orange"
        :value="c.value"
        :disabled="!isHost"
        @change="settingsChanged"
      >
      {{ c.label }}
    </label>
  </div>
</template>
