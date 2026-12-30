<script setup lang="ts">
import { clickPause, PAUSE_ITEMS, pauseItem } from '../../stores/pause.ts';
import BaseButton from '../ui/BaseButton.vue';
import BaseCard from '../ui/BaseCard.vue';
</script>

<template>
  <div class="absolute inset-0 z-5 grid place-items-center bg-black/55">
    <BaseCard
      class="relative flex w-[300px] flex-col gap-[0.7rem] px-[1.8rem] pt-[2.4rem] pb-[1.4rem] text-center"
      role="dialog"
      aria-labelledby="pause-title"
    >
      <h2 id="pause-title" class="title text-heading">Menu</h2>
      <BaseButton
        v-for="(item, i) in PAUSE_ITEMS"
        :id="item.id"
        :key="item.id"
        :variant="i === pauseItem ? 'primary' : 'secondary'"
        @click="clickPause(i)"
        >{{ item.label }}</BaseButton
      >
    </BaseCard>
  </div>
</template>
