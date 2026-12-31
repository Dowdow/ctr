<script setup lang="ts">
import { canJoin, home, hostRoom, joinRoom, lobby, named, openSolo, setJoining, submitPassword, unlockSaved } from '../../stores/lobby.ts';
import BaseButton from '../ui/BaseButton.vue';
import NoteText from '../ui/NoteText.vue';
import TextField from '../ui/TextField.vue';

unlockSaved();
</script>

<template>
  <section id="home" class="flex flex-col gap-[0.8rem]">
    <h2 class="title text-center text-heading">Race online</h2>
    <div id="locked" class="grid gap-[0.8rem]" :hidden="!home.locked">
      <TextField
        id="password"
        v-model="home.typedPassword"
        label="Password"
        type="password"
        placeholder="This server's password"
        autocomplete="current-password"
        @keydown.enter="submitPassword"
      />
      <BaseButton id="unlock" :disabled="home.checking" @click="submitPassword">Continue</BaseButton>
    </div>
    <div id="online" class="grid gap-[0.8rem]" :hidden="home.locked">
      <TextField
        id="name"
        v-model="home.name"
        label="Your name"
        minlength="2"
        maxlength="16"
        required
        placeholder="2 to 16 characters"
        autocomplete="nickname"
      />
      <div id="choice" class="grid grid-cols-2 gap-[0.6rem]" :hidden="!named || home.joining">
        <BaseButton id="host" :disabled="home.connecting" @click="hostRoom">{{ home.connecting ? 'Connecting…' : 'Host a room' }}</BaseButton>
        <BaseButton id="show-join" @click="setJoining(true)">Join a room</BaseButton>
      </div>
      <div id="join-step" class="grid gap-[0.8rem]" :hidden="!named || !home.joining">
        <TextField
          id="code"
          v-model="home.code"
          label="Room code"
          class="text-center tracking-[0.2em] uppercase"
          minlength="4"
          maxlength="4"
          placeholder="CODE"
          autocomplete="off"
          @keydown.enter="joinRoom"
        />
        <div class="grid grid-cols-2 gap-[0.6rem]">
          <BaseButton id="hide-join" variant="secondary" @click="setJoining(false)">Back</BaseButton>
          <BaseButton id="join" :disabled="!canJoin" @click="joinRoom">{{ home.connecting ? 'Connecting…' : 'Join' }}</BaseButton>
        </div>
      </div>
    </div>
    <NoteText id="home-note" role="status" class="text-center" :error="lobby.homeNote.error">{{ lobby.homeNote.text }}</NoteText>
    <hr class="my-[0.2rem] border-t-2 border-b border-t-lo border-b-hi">
    <h2 class="title text-center text-heading">Race offline</h2>
    <BaseButton id="solo" @click="openSolo">Solo race</BaseButton>
  </section>
</template>
