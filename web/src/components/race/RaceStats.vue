<script setup lang="ts">
// 30 at full speed; ping: round trip to the server
import { onUnmounted, ref } from 'vue';
import { Module } from '../../engine/module.ts';
import { net } from '../../engine/net.ts';

const text = ref('');
let last = 0;
const timer = setInterval(() => {
  const frames = Module._WebRace_Frames?.() ?? 0; // game frames, not vblanks (60 Hz)
  text.value = `${frames - last} fps${net.ping !== null ? ` · ping ${net.ping} ms` : ''}`;
  last = frames;
}, 1000);
onUnmounted(() => clearInterval(timer));
</script>

<template>
  <div
    class="pointer-events-none absolute top-2 right-[0.7rem] z-4 rounded-box bg-ink/55 px-[0.4rem] py-[0.1rem] font-mono text-[0.8rem] font-normal"
  >
    {{ text }}
  </div>
</template>
