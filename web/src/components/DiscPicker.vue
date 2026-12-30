<script setup lang="ts">
import { ref } from 'vue';
import { canStart, disc, discStatus, forgetDisc, loadRemembered, setDisc, startGame } from '../stores/disc.ts';
import BaseButton from './ui/BaseButton.vue';
import BaseCard from './ui/BaseCard.vue';

const dragging = ref(false);

function picked(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = ''; // the same file can be picked again after "Forget"
  if (file) setDisc(file);
}
function dropped(e: DragEvent) {
  dragging.value = false;
  const file = e.dataTransfer?.files[0];
  if (file && !disc.file) setDisc(file);
}
function dragLeft(e: DragEvent) {
  if (!(e.currentTarget as Element).contains(e.relatedTarget as Node | null)) dragging.value = false;
}
loadRemembered();
</script>

<template>
  <BaseCard
    id="setup"
    class="relative w-[min(440px,100%)] px-8 pt-[2.4rem] pb-8 text-center"
    @dragover.prevent="dragging = !disc.file"
    @dragleave="dragLeft"
    @drop.prevent="dropped"
  >
    <h2 class="title mb-4 text-heading">Disc image</h2>
    <p class="text-muted">Crash Team Racing · NTSC-U · raw BIN (2352)</p>
    <label
      id="pick"
      :hidden="!!disc.file"
      class="my-[1.2rem] block cursor-pointer rounded-box border-2 border-dashed bg-lo p-4 hover:border-yellow"
      :class="dragging ? 'border-yellow' : 'border-hi'"
      >Choose or drop the file
      <input id="disc" type="file" accept=".bin" class="mx-auto mt-2 block max-w-full text-muted file:mr-2 file:cursor-pointer file:rounded-box file:border-2 file:border-ink file:bg-hi file:px-2 file:py-1 file:text-cream" @change="picked">
    </label>
    <BaseButton id="start" class="mt-4" :disabled="!canStart" @click="startGame">Start</BaseButton>
    <p id="status" role="status" class="my-4 min-h-[1.5em] text-[0.9rem] text-muted">{{ discStatus }}</p>
    <BaseButton id="forget" variant="secondary" :hidden="!disc.file" @click="forgetDisc">Forget this disc</BaseButton>
  </BaseCard>
</template>
