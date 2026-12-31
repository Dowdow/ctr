<script setup lang="ts">
import { BOT_MODES, DIFFICULTIES, LAPS, MODES } from '../../data.ts';
import { botMode, isHost, modeChanged, settings, settingsChanged } from '../../stores/lobby.ts';
import SelectField from '../ui/SelectField.vue';
import BotPicker from './BotPicker.vue';
import SectionTitle from './SectionTitle.vue';
import TrackPicker from './TrackPicker.vue';
</script>

<template>
  <SectionTitle :locked="!isHost">Race</SectionTitle>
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
</template>
