<script setup lang="ts">
const { variant = 'primary', size = 'normal' } = defineProps<{
  variant?: 'primary' | 'secondary';
  size?: 'normal' | 'small' | 'icon';
}>();
const COLOURS = {
  primary: 'from-yellow to-orange text-on-yellow',
  secondary: 'from-hi to-[#3e52ad] text-cream',
};
// on phones the wide uppercase type would wrap to two lines
const SIZES = {
  normal: 'px-[1.6rem] py-[0.55rem] text-base max-phone:px-[0.7rem] max-phone:py-2 max-phone:text-[0.78rem]',
  small: 'px-[0.6rem] py-[0.3rem] text-note',
  icon: 'px-2 py-[0.1rem] text-[1.1rem]/[1.3]',
};
</script>

<template>
  <button
    type="button"
    class="cursor-pointer rounded-card border-2 border-ink bg-linear-to-b font-title font-black tracking-[0.02em] uppercase italic shadow-[3px_3px_0_var(--color-ink)] enabled:hover:brightness-112 enabled:active:translate-0.5 enabled:active:shadow-[1px_1px_0_var(--color-ink)] disabled:cursor-default disabled:opacity-40 max-phone:tracking-normal"
    :class="[COLOURS[variant], SIZES[size]]"
  >
    <slot />
  </button>
</template>
