<script setup lang="ts">
import { computed, ref } from 'vue';
import { CHARACTER_COLOURS } from '../../data.ts';
import { characters, icons, pickCharacter } from '../../stores/lobby.ts';

const BARS = [
  { id: 'speed', label: 'Speed', colour: '[--bar:#d8664a]' },
  { id: 'accel', label: 'Accel', colour: '[--bar:#7cc46a]' },
  { id: 'turn', label: 'Turn', colour: '[--bar:#6b8ee0]' },
];
const hovered = ref<number | null>(null);
const stats = computed(() => icons.stats[hovered.value ?? characters.value.findIndex((c) => c.mine)]);
</script>

<template>
  <!-- biome-ignore lint/a11y/noStaticElementInteractions: only the hover of the buttons in it ends here -->
  <div
    id="characters"
    class="@container grid grid-cols-4 gap-[0.35rem]"
    @mouseleave="hovered = null"
    @focusout="hovered = null"
  >
    <button
      v-for="c in characters"
      :key="c.id"
      type="button"
      class="relative flex flex-col items-center gap-[0.2rem] rounded-box border-2 px-[0.2rem] py-[0.35rem] font-bold enabled:hover:border-yellow"
      :class="[
        c.mine
          ? 'mine border-ink bg-linear-to-b from-yellow to-orange text-on-yellow shadow-[2px_2px_0_var(--color-ink)]'
          : c.takenBy
            ? ['border-(--kart) bg-[color-mix(in_srgb,var(--kart)_40%,var(--color-lo))]', CHARACTER_COLOURS[c.id]]
            : 'border-box bg-lo text-cream',
        c.takenBy ? 'cursor-not-allowed' : 'cursor-pointer',
      ]"
      :disabled="!!c.takenBy"
      :aria-pressed="c.mine"
      :title="c.takenBy ? `${c.name}, taken by ${c.takenBy}` : c.name"
      @mouseenter="hovered = c.id"
      @focus="hovered = c.id"
      @click="pickCharacter(c.id)"
    >
      <span
        v-if="c.host"
        role="img"
        aria-label="Host"
        title="Host"
        class="absolute top-0 left-0 z-1 rounded-br-box bg-ink px-1 text-[0.7rem]/[1rem] text-yellow"
        >★</span
      >
      <img v-if="c.icon" :src="c.icon" alt="" class="h-[2.2rem] pixelated">
      <!-- sized by the grid's width: "Penta Penguin" must stay on one line -->
      <span class="text-[min(0.68rem,3.2cqw)]/[1rem] whitespace-nowrap" :class="{ 'opacity-0': c.player }">{{ c.name }}</span>
      <!-- over the character's name (kept for its height and screen readers): no tile grows. 16 characters at most -->
      <span
        v-if="c.player"
        class="player absolute inset-x-0 bottom-0 truncate bg-ink px-0.5 text-center"
        :class="[c.mine ? 'text-yellow' : 'text-cream', c.player.length > 12 ? 'text-[0.62rem]/[1rem] tracking-tight' : 'text-[0.68rem]/[1rem]']"
        >{{ c.player }}</span
      >
    </button>
  </div>
  <div id="char-stats" class="mt-[0.6rem] grid gap-[0.3rem]" :hidden="!stats">
    <label v-for="(b, i) in BARS" :key="b.id" class="labelled"
      >{{ b.label }}
      <progress
        :id="`stat-${b.id}`"
        max="80"
        :value="stats?.[i] ?? 0"
        class="h-[0.7rem] w-full appearance-none rounded-box border-2 border-ink bg-lo [&::-moz-progress-bar]:bg-(--bar) [&::-webkit-progress-bar]:bg-lo [&::-webkit-progress-value]:bg-(--bar)"
        :class="b.colour"
      />
    </label>
  </div>
</template>
