<script setup lang="ts">
// A beveled box with a checkered flag strip along the top. It needs a position class (relative, absolute...).
const { tag = 'div' } = defineProps<{ tag?: string }>();
</script>

<template>
  <component
    :is="tag"
    class="bevel shadow-hard rounded-card border-[3px] bg-linear-to-b from-box to-box-2 before:checkered before:absolute before:inset-x-0 before:top-0 before:h-6 before:border-b-2 before:border-ink before:content-['']"
  >
    <slot />
  </component>
</template>
