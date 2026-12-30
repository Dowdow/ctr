<script setup lang="ts">
const { name, label } = defineProps<{ name: string; label: string }>();
</script>

<template>
  <img :src="`icons/${name}.svg`" :alt="label" :title="label" class="inline size-7">
</template>
