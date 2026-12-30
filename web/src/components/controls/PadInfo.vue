<script setup lang="ts">
import { ref, watch } from 'vue';
import { ACTION_NAMES } from '../../data.ts';
import { pads } from '../../engine/pads.ts';
import { cancelRemap, firstPad, remapping, resetPad, skipRemap, startRemap } from '../../stores/controls.ts';
import { copyText } from '../../utils.ts';
import BaseButton from '../ui/BaseButton.vue';
import NoteText from '../ui/NoteText.vue';

const SOURCES = { standard: 'Recognized by the browser', profile: 'Known model', custom: 'Your own button layout' };
const copied = ref(false);
watch(firstPad, () => {
  copied.value = false;
});
async function copyProfile() {
  if (firstPad.value) await copyText(pads.profileText(firstPad.value.pad));
  copied.value = true;
}
</script>

<template>
  <div class="mb-[0.8rem] flex flex-col gap-[0.4rem]">
    <NoteText v-if="!firstPad" class="mt-2">No gamepad: plug one in and press a button.</NoteText>
    <template v-else>
      <div class="font-bold">
        🎮 {{ firstPad.name
        }}<span v-if="firstPad.source !== 'guess'" class="cursor-help font-black text-ok" :title="SOURCES[firstPad.source]">
          ✓</span
        >
      </div>
      <NoteText v-if="firstPad.source === 'guess'">Unknown model: if buttons are wrong, remap them.</NoteText>
      <div class="flex gap-[0.6rem] *:flex-1">
        <BaseButton variant="secondary" size="small" :disabled="!!remapping.action" @click="startRemap">Remap buttons</BaseButton>
        <template v-if="firstPad.source === 'custom'">
          <BaseButton variant="secondary" size="small" @click="resetPad">Default layout</BaseButton>
          <BaseButton variant="secondary" size="small" @click="copyProfile">{{
            copied ? 'Copied' : 'Copy as profile'
          }}</BaseButton>
        </template>
      </div>
    </template>
  </div>
  <div v-if="remapping.action" class="mb-[0.8rem] rounded-box border-2 border-yellow p-[0.6rem]">
    <p class="mb-2">
      Press the button for <b class="text-yellow">{{ ACTION_NAMES[remapping.action] }}</b>
      <span class="text-note text-muted"> ({{ remapping.step + 1 }}/{{ pads.REMAP_ORDER.length }})</span>
    </p>
    <div class="flex gap-[0.6rem] *:flex-1">
      <BaseButton variant="secondary" @click="skipRemap">Skip</BaseButton>
      <BaseButton variant="secondary" @click="cancelRemap">Cancel</BaseButton>
    </div>
  </div>
</template>
