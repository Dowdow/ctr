<script setup lang="ts">
// Raw Gamepad API viewer and report to add new pads (engine/pad-profiles.ts).
import { onUnmounted, ref, shallowRef } from 'vue';
import BaseButton from '../components/ui/BaseButton.vue';
import { copyText } from '../utils.ts';
import TextPage from './TextPage.vue';

// What the game should get for each index of the W3C "standard" layout (by position, not by label).
const STANDARD = [
  'bottom face → ✕ accelerate',
  'right face → ○ item',
  'left face → □ brake',
  'top face → △ back',
  'L/LB → L1',
  'R/RB → R1',
  'ZL/LT → L2',
  'ZR/RT → R2',
  'minus/back → Select',
  'plus/start → Start',
  'left stick click → L3',
  'right stick click → R3',
  'd-pad up',
  'd-pad down',
  'd-pad left',
  'd-pad right',
  'home',
];
type Seen = { seen: Set<number>; down: Set<number>; min: number[]; max: number[] };
/** per gamepad index: seen buttons, axis min/max */
const state: Record<number, Seen> = {};
const presses = ref<string[]>([]);
const copied = ref(false);

const readPads = () =>
  navigator
    .getGamepads()
    .filter((p) => !!p)
    .map((p) => {
      state[p.index] ??= { seen: new Set(), down: new Set(), min: [], max: [] };
      const s = state[p.index];
      const meaning = (i: number) => (p.mapping === 'standard' ? STANDARD[i] : undefined);
      return {
        index: p.index,
        id: p.id,
        mapping: p.mapping,
        buttons: p.buttons.map((b, i) => {
          const on = b.pressed || b.value > 0.5;
          if (on && !s.down.has(i)) {
            presses.value.push(`pad ${p.index}  button ${i}${meaning(i) ? `  (${meaning(i)})` : ''}`);
            s.seen.add(i);
          }
          on ? s.down.add(i) : s.down.delete(i);
          return { on, seen: s.seen.has(i), value: b.value, meaning: meaning(i) };
        }),
        axes: p.axes.map((value, i) => {
          s.min[i] = Math.min(s.min[i] ?? value, value);
          s.max[i] = Math.max(s.max[i] ?? value, value);
          return { value, min: s.min[i], max: s.max[i] };
        }),
      };
    });
const pads = shallowRef(readPads());
let frame = requestAnimationFrame(function tick() {
  pads.value = readPads();
  frame = requestAnimationFrame(tick);
});
onUnmounted(() => cancelAnimationFrame(frame));

async function copyReport() {
  const report = pads.value.map((p) => ({
    id: p.id,
    mapping: p.mapping,
    buttons: p.buttons.length,
    axes: p.axes.length,
    axisRange: p.axes.map((a) => [a.min, a.max].map((v) => +v.toFixed(2))),
  }));
  await copyText(JSON.stringify({ browser: navigator.userAgent, pads: report, presses: presses.value }, null, 1));
  copied.value = true;
}
</script>

<template>
  <TextPage title="Gamepad test">
    <p>
      Plug in the gamepad and press any button. Then press every button and stick once, in this order: bottom, right,
      left, top face buttons, L, R, ZL, ZR, minus, plus, left stick click, right stick click, d-pad up, down, left,
      right, home, capture. Then click <b>Copy report</b> and paste it in an issue on the project page.
    </p>
    <p><BaseButton @click="copyReport">Copy report</BaseButton> <span v-if="copied" role="status">Copied.</span></p>
    <p v-if="!pads.length">No gamepad detected yet: press a button.</p>
    <div v-for="p in pads" :key="p.index" class="rounded-box border-2 border-hi bg-lo p-4">
      <b>#{{ p.index }} {{ p.id }}</b><br>
      mapping:
      <template v-if="p.mapping === 'standard'"
        ><b class="text-ok">standard</b> (browser knows this pad)</template
      >
      <template v-else
        ><b class="text-error">"{{ p.mapping }}"</b> (not standard: raw button order, the game needs a profile or a
        remap)</template
      ><br>
      {{ p.buttons.length }} buttons, {{ p.axes.length }} axes
      <div class="my-[0.6rem] grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-[0.3rem] text-note">
        <div
          v-for="(b, i) in p.buttons"
          :key="i"
          class="rounded-box border px-2 py-[0.3rem]"
          :class="[b.on ? 'bg-orange text-on-yellow' : '', b.on || b.seen ? 'border-yellow' : 'border-box']"
        >
          {{ i }} {{ b.value && b.value < 1 ? b.value.toFixed(2) : '' }}<br><small>{{ b.meaning }}</small>
        </div>
      </div>
      <div v-for="(a, i) in p.axes" :key="i" class="flex items-center gap-2 text-note">
        axis {{ i }}
        <span class="relative h-[10px] w-[200px] border border-box bg-page"
          ><i class="absolute inset-y-0 w-1 bg-yellow" :style="{ left: `${(a.value + 1) * 98}px` }"
        /></span>
        {{ a.value.toFixed(2) }} <small>(min {{ a.min.toFixed(2) }} max {{ a.max.toFixed(2) }})</small>
      </div>
    </div>
    <h2 class="title text-heading">Presses, in order</h2>
    <pre class="max-h-[30vh] min-h-10 overflow-y-auto rounded-box bg-black p-[0.6rem] text-note">{{
      presses.join('\n')
    }}</pre>
  </TextPage>
</template>
