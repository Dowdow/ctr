<script setup lang="ts">
const model = defineModel<number>({ required: true });
</script>

<template>
  <input v-model.number="model" type="range" class="min-w-0 accent-yellow disabled:opacity-40">
</template>
