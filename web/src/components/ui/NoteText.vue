<script setup lang="ts">
const { error = false } = defineProps<{ error?: boolean }>();
</script>

<template>
  <p class="text-note" :class="error ? 'text-error' : 'text-muted'"><slot /></p>
</template>
