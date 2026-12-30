<script setup lang="ts">
import { computed, ref } from 'vue';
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
    class="grid grid-cols-4 gap-[0.35rem] max-phone:grid-cols-2"
    @mouseleave="hovered = null"
    @focusout="hovered = null"
  >
    <button
      v-for="c in characters"
      :key="c.id"
      type="button"
      class="flex flex-col items-center gap-[0.2rem] rounded-box border-2 px-[0.2rem] py-[0.35rem] text-[0.8rem] font-bold enabled:hover:border-yellow @min-[600px]:text-[0.68rem] @min-[600px]:wrap-anywhere"
      :class="[
        c.mine
          ? 'mine border-ink bg-linear-to-b from-yellow to-orange text-on-yellow shadow-[2px_2px_0_var(--color-ink)]'
          : 'border-box bg-lo text-cream',
        c.takenBy && !c.mine ? 'cursor-not-allowed opacity-45' : 'cursor-pointer',
      ]"
      :disabled="!!c.takenBy"
      :aria-pressed="c.mine"
      :title="c.takenBy ? `Taken by ${c.takenBy}` : ''"
      @mouseenter="hovered = c.id"
      @focus="hovered = c.id"
      @click="pickCharacter(c.id)"
    >
      <span v-if="c.takenBy">🔒</span>
      <img v-if="c.icon" :src="c.icon" alt="" class="h-[2.2rem] pixelated">{{ c.name }}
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
