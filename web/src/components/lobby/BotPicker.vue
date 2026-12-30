<script setup lang="ts">
import { bots, isHost, toggleBot } from '../../stores/lobby.ts';
</script>

<template>
  <div id="bots" class="grid grid-cols-8 gap-[0.3rem] max-phone:grid-cols-4">
    <button
      v-for="b in bots"
      :key="b.id"
      type="button"
      class="relative flex h-[2.6rem] items-center justify-center rounded-box border-2 text-[0.6rem] font-bold enabled:cursor-pointer enabled:hover:border-yellow"
      :class="[
        b.order ? 'border-yellow bg-hi' : 'border-box bg-lo',
        // chosen, but a player has its character or its kart
        b.order && !b.races ? 'opacity-45' : '',
      ]"
      :disabled="!isHost || b.full"
      :aria-pressed="!!b.order"
      :aria-label="b.label"
      :title="b.label"
      @click="toggleBot(b.id)"
    >
      <img v-if="b.icon" :src="b.icon" alt="" class="h-[1.8rem] pixelated">
      <template v-else>{{ b.name }}</template>
      <span
        v-if="b.order"
        class="absolute top-0 right-0 rounded-bl-box bg-yellow px-1 text-[0.7rem]/[1rem] font-black text-on-yellow"
        >{{ b.order }}</span
      >
    </button>
  </div>
</template>
