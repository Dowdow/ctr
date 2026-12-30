<script setup lang="ts">
import BaseCard from '../components/ui/BaseCard.vue';

const { title } = defineProps<{ title: string }>();
document.title = `CTR Web — ${title.toLowerCase()}`;
</script>

<template>
  <div class="h-full overflow-y-auto p-6 max-phone:p-3">
    <BaseCard tag="main" class="relative mx-auto max-w-[60rem] px-[1.8rem] pt-[2.8rem] pb-6 max-phone:px-4">
      <h1 class="title mb-4 text-[1.7rem]/none">{{ title }}</h1>
      <div class="flex flex-col gap-4 font-normal [&_a]:text-yellow [&_a]:underline"><slot /></div>
      <p class="mt-6"><a href="./" class="text-yellow underline">Back to the game</a></p>
    </BaseCard>
  </div>
</template>
