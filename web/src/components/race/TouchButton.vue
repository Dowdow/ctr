<script setup lang="ts">
import type { Action } from '../../engine/pads.ts';

const { action, icon, label } = defineProps<{ action: Action; icon: string; label: string }>();
</script>

<template>
  <div :data-action="action"><img :src="`icons/${icon}.svg`" alt=""><slot /><span>{{ label }}</span></div>
</template>
