<script setup lang="ts">
// engine/pads.ts sets down, drifting, boost and active itself: no render between the thumb and the screen.
import { onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue';
import { pads } from '../../engine/pads.ts';
import { touchShown } from '../../stores/game.ts';
import TouchButton from './TouchButton.vue';
import './touch-controls.css';

const root = useTemplateRef('root');
onMounted(() => pads.listenTouch(root.value as HTMLElement));

const menu = ref(false);
const timer = setInterval(() => {
  menu.value = !!pads.inMenu?.();
}, 200);
onUnmounted(() => clearInterval(timer));

const faded = ref(false);
let fade = 0;
watch(touchShown, (shown) => {
  clearTimeout(fade);
  faded.value = false;
  if (shown)
    fade = window.setTimeout(() => {
      faded.value = true;
    }, 4000);
});
</script>

<template>
  <div
    id="touch"
    ref="root"
    class="absolute inset-0 z-3 touch-none select-none"
    aria-hidden="true"
    :hidden="!touchShown"
    :data-menu="menu"
    :data-faded="faded"
  >
    <div id="touch-steer"><div class="base"><div class="knob" /></div></div>
    <div id="touch-top">
      <TouchButton action="l2" icon="playstation_trigger_l2" label="Camera" />
      <TouchButton action="start" icon="playstation3_button_start" label="Pause" />
      <TouchButton action="r2" icon="playstation_trigger_r2" label="Look back" />
    </div>
    <div id="touch-buttons">
      <TouchButton id="touch-drift" action="r1" icon="playstation_trigger_r1" label="Drift"><div class="knob" /></TouchButton>
      <TouchButton action="circle" icon="playstation_button_color_circle" label="Item" class="big" />
      <TouchButton action="down" icon="playstation_button_color_square" label="Brake" class="small" />
      <TouchButton action="cross" icon="playstation_button_color_cross" label="Gas" class="small" />
      <TouchButton action="triangle" icon="playstation_button_color_triangle" label="Back" class="small" />
    </div>
  </div>
</template>
