<script setup lang="ts">
import { ref } from 'vue';
import { back, canGo, go, goLabel, isHost, lobby, online, roomStatus, standings } from '../../stores/lobby.ts';
import { copyText } from '../../utils.ts';
import BaseButton from '../ui/BaseButton.vue';
import NoteText from '../ui/NoteText.vue';
import CharacterPicker from './CharacterPicker.vue';
import CheatSettings from './CheatSettings.vue';
import DisplaySettings from './DisplaySettings.vue';
import RaceSettings from './RaceSettings.vue';
import SectionTitle from './SectionTitle.vue';

const copied = ref(false);
let copiedTimer = 0;
async function copyCode() {
  await copyText(online.code);
  copied.value = true;
  clearTimeout(copiedTimer);
  copiedTimer = window.setTimeout(() => {
    copied.value = false;
  }, 2500);
}
</script>

<template>
  <section id="room" class="flex flex-col gap-[0.8rem]">
    <div v-if="lobby.online" class="flex items-center justify-center gap-8 max-phone:justify-between max-phone:gap-2">
      <h2 class="title flex items-center gap-4 text-heading max-phone:gap-2">
        Room
        <span id="room-code" class="rounded-box border-2 bevel-in bg-lo py-1 pr-2 pl-3 font-mono text-[1.6rem]/none tracking-[0.2em] not-italic max-phone:pr-1 max-phone:pl-2 max-phone:text-[1.4rem]/none">{{ online.code }}</span>
      </h2>
      <BaseButton id="copy" variant="secondary" size="small" @click="copyCode">
        <!-- both texts in one cell: the button keeps its size -->
        <span class="grid *:col-start-1 *:row-start-1" aria-live="polite">
          <span :class="{ invisible: copied }">Copy code</span><span :class="{ invisible: !copied }">Copied!</span>
        </span>
      </BaseButton>
    </div>
    <h2 v-else class="title text-center text-heading">Solo race</h2>
    <p
      v-if="roomStatus"
      id="room-status"
      class="rounded-box border-2 border-orange bg-lo px-[0.6rem] py-[0.4rem] text-center text-[0.9rem]"
    >
      {{ roomStatus }}
    </p>
    <!-- one, two or three columns, by the panel's own width -->
    <div
      class="grid gap-x-[1.6rem] gap-y-[0.8rem] @min-[600px]:grid-cols-2 @min-[1000px]:grid-cols-3 @min-[1000px]:grid-rows-[auto_1fr]"
    >
      <div class="flex min-w-0 flex-col gap-[0.8rem] @min-[1000px]:row-span-2">
        <SectionTitle>Character</SectionTitle>
        <CharacterPicker />
      </div>
      <div class="flex min-w-0 flex-col gap-[0.8rem] @min-[1000px]:row-span-2"><RaceSettings /></div>
      <div class="flex min-w-0 flex-col gap-[0.8rem]"><CheatSettings /></div>
      <div class="flex min-w-0 flex-col gap-[0.8rem]"><DisplaySettings /></div>
    </div>
    <ol
      id="standings"
      class="grid grid-cols-2 gap-x-[1.8rem] text-[0.9rem] max-phone:grid-cols-1"
      :hidden="!standings.length"
    >
      <li v-for="s in standings" :key="s.character" class="flex justify-between" :class="{ 'text-yellow': s.me }">
        <span>{{ s.name }}</span><span>{{ s.points }}</span>
      </li>
    </ol>
    <!-- sticks to the bottom of the panel, inside its padding (narrow: of the window); nothing in between may clip -->
    <div
      class="sticky bottom-[0.8rem] z-1 wide:-bottom-[0.6rem] grid grid-cols-2 gap-[0.6rem] bg-box-2 shadow-[0_0_0_0.8rem_var(--color-box-2)]"
    >
      <NoteText v-if="lobby.roomNote.text" class="col-span-2 text-center" :error="lobby.roomNote.error">
        {{ lobby.roomNote.text }}
      </NoteText>
      <BaseButton id="leave" variant="secondary" @click="back">{{ lobby.online ? 'Leave room' : 'Back' }}</BaseButton>
      <!-- a guest reads it: "Waiting for host" -->
      <BaseButton id="go" :disabled="!canGo" :class="{ 'opacity-70!': !isHost }" @click="go">{{ goLabel }}</BaseButton>
    </div>
  </section>
</template>
