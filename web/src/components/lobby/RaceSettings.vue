<script setup lang="ts">
import { BOT_MODES, CHEATS, DIFFICULTIES, ITEMS, LAPS, MODES } from '../../data.ts';
import { botMode, isHost, modeChanged, settings, settingsChanged } from '../../stores/lobby.ts';
import SelectField from '../ui/SelectField.vue';
import BotPicker from './BotPicker.vue';
import SectionTitle from './SectionTitle.vue';
import TrackPicker from './TrackPicker.vue';
</script>

<template>
  <SectionTitle>Race <span v-if="!isHost">(chosen by the host)</span></SectionTitle>
  <TrackPicker />
  <SelectField id="mode" v-model="settings.cup" label="Mode" :options="MODES" :disabled="!isHost" @change="modeChanged" />
  <SelectField
    id="laps"
    v-model="settings.laps"
    label="Laps"
    :options="LAPS"
    :disabled="!isHost"
    @change="settingsChanged"
  />
  <SelectField id="bot-mode" v-model="botMode" label="Bots" :options="BOT_MODES" :disabled="!isHost" />
  <BotPicker v-if="botMode === 2" />
  <SelectField
    v-if="botMode !== 1"
    id="difficulty"
    v-model="settings.difficulty"
    label="Bot level"
    :options="DIFFICULTIES"
    :disabled="!isHost"
    @change="settingsChanged"
  />
  <SectionTitle>Cheats</SectionTitle>
  <SelectField
    id="item"
    v-model="settings.item"
    label="Items"
    :options="ITEMS"
    :disabled="!isHost"
    @change="settingsChanged"
  />
  <div id="cheats" class="grid grid-cols-2 gap-x-4 gap-y-1 max-phone:grid-cols-1">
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
