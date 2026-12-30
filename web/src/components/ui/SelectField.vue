<script setup lang="ts">
import type { Option } from '../../data.ts';

defineOptions({ inheritAttrs: false });
const { label, options } = defineProps<{ label: string; options: Option[] }>();
const model = defineModel<number>({ required: true });
</script>

<template>
  <label class="labelled"
    >{{ label }}<select v-model="model" class="field" v-bind="$attrs">
      <option v-for="o in options" :key="o.value" :value="o.value" class="bg-box-2">{{ o.label }}</option>
    </select></label
  >
</template>
