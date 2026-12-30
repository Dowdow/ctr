<script setup lang="ts">
import { back, canGo, go, goLabel, lobby, noteCopied, online, players, roomStatus, standings } from '../../stores/lobby.ts';
import { copyText } from '../../utils.ts';
import BaseButton from '../ui/BaseButton.vue';
import NoteText from '../ui/NoteText.vue';
import CharacterPicker from './CharacterPicker.vue';
import DisplaySettings from './DisplaySettings.vue';
import RaceSettings from './RaceSettings.vue';
import SectionTitle from './SectionTitle.vue';

const copyCode = () => copyText(online.code).finally(noteCopied);
</script>

<template>
  <section id="room" class="flex flex-col gap-[0.8rem]">
    <h2 class="title text-center text-heading">{{ lobby.online ? 'Online room' : 'Solo race' }}</h2>
    <div v-if="lobby.online" class="grid grid-cols-2 gap-[0.6rem]">
      <span
        >Room code
        <span
          id="room-code"
          class="font-mono text-[1.6rem] font-black tracking-[0.25em] text-yellow [text-shadow:2px_2px_0_var(--color-ink)]"
          >{{ online.code }}</span
        ></span
      >
      <BaseButton id="copy" variant="secondary" @click="copyCode">Copy code</BaseButton>
    </div>
    <p
      v-if="roomStatus"
      id="room-status"
      class="rounded-box border-2 border-orange bg-lo px-[0.6rem] py-[0.4rem] text-center text-[0.9rem]"
    >
      {{ roomStatus }}
    </p>
    <div class="grid gap-x-[1.6rem] gap-y-[0.8rem] @min-[600px]:grid-cols-2 @min-[600px]:grid-rows-[auto_1fr]">
      <div class="flex min-w-0 flex-col gap-[0.8rem]">
        <ul v-if="lobby.online" id="players" class="grid grid-cols-2 gap-[0.35rem]">
          <li
            v-for="p in players"
            :key="p.slot"
            class="flex justify-between gap-2 rounded-box border-2 bg-lo px-[0.6rem] py-[0.3rem] text-[0.9rem]"
            :class="p.me ? 'border-yellow' : 'border-box'"
          >
            <span>{{ p.who }}</span><span class="text-muted">{{ p.what }}</span>
          </li>
        </ul>
        <SectionTitle>Character</SectionTitle>
        <CharacterPicker />
      </div>
      <div class="flex min-w-0 flex-col gap-[0.8rem] @min-[600px]:col-start-2 @min-[600px]:row-span-2 @min-[600px]:row-start-1">
        <RaceSettings />
      </div>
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
    <NoteText class="text-center" :error="lobby.roomNote.error">{{ lobby.roomNote.text }}</NoteText>
    <!-- narrow: sticks to the bottom of the window; nothing in between may clip -->
    <div
      class="grid grid-cols-2 gap-[0.6rem] max-wide:sticky max-wide:bottom-0 max-wide:z-1 max-wide:bg-box-2 max-wide:shadow-[0_0_0_0.8rem_var(--color-box-2)]"
    >
      <BaseButton id="leave" variant="secondary" @click="back">{{ lobby.online ? 'Leave room' : 'Back' }}</BaseButton>
      <BaseButton id="go" :disabled="!canGo" @click="go">{{ goLabel }}</BaseButton>
    </div>
  </section>
</template>
