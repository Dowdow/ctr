<script setup lang="ts">
defineOptions({ inheritAttrs: false });
const { label } = defineProps<{ label: string }>();
const model = defineModel<string>({ required: true });
// not v-model: it waits for the end of a word on Android keyboards, and the home steps follow each letter
const typed = (e: Event) => {
  model.value = (e.target as HTMLInputElement).value;
};
</script>

<template>
  <label class="labelled">{{ label }}<input :value="model" class="field" v-bind="$attrs" @input="typed"></label>
</template>
