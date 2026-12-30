<script setup lang="ts">
import { layoutKnown } from '../../stores/controls.ts';
import { game } from '../../stores/game.ts';
import { downloadReport, hasReport } from '../../stores/report.ts';
import BaseCard from '../ui/BaseCard.vue';
import NoteText from '../ui/NoteText.vue';
import ControlsTable from './ControlsTable.vue';
import PadInfo from './PadInfo.vue';
</script>

<template>
  <BaseCard
    tag="aside"
    class="relative min-h-0 overflow-y-auto px-[1.2rem] pt-[2.4rem] pb-4 max-wide:overflow-visible"
  >
    <h1 class="title mb-[0.6rem] text-[1.7rem]/none [text-shadow:3px_3px_0_var(--color-red)]!">CTR Web</h1>
    <PadInfo />
    <ControlsTable />
    <template v-if="!game.touch">
      <NoteText v-if="!layoutKnown" class="mt-2">Keys go by position: on AZERTY, Z is W and Q is A.</NoteText>
      <NoteText class="mt-2">Click the game screen if the keyboard stops responding.</NoteText>
    </template>
    <!-- new tabs: leaving this page would stop the game -->
    <NoteText class="mt-2 [&_a]:text-yellow [&_a]:underline">
      Unofficial fan project, not affiliated with the owners of Crash Team Racing. No game data is included: you play
      with your own disc. <a href="https://github.com/Dowdow/ctr" target="_blank" rel="noopener">Source code</a>
      (GPL-3.0) · <a href="#/licenses" target="_blank">Licenses</a> ·
      <a href="#/pad-test" target="_blank">Gamepad test</a>
      <template v-if="hasReport">
        ·
        <button
          id="report"
          type="button"
          class="cursor-pointer text-yellow underline"
          title="What happened in your last online races, to report a problem"
          @click="downloadReport"
        >
          Race report
        </button>
      </template>
    </NoteText>
  </BaseCard>
</template>
