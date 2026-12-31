<script setup lang="ts">
const { locked = false } = defineProps<{ locked?: boolean }>();
</script>

<template>
  <h3
    class="mt-[0.4rem] font-title text-note font-black tracking-[0.02em] text-yellow uppercase italic [text-shadow:1px_1px_0_var(--color-ink)]"
  >
    <slot />
    <span v-if="locked" role="img" aria-label="Chosen by the host" title="Chosen by the host" class="ml-1 not-italic select-none">🔒</span>
  </h3>
</template>
