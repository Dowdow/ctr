<script setup lang="ts">
import { CONTROLS, ICONS } from '../../data.ts';
import { firstPad, keyIcons } from '../../stores/controls.ts';
import { game } from '../../stores/game.ts';
import ControlIcon from '../ui/ControlIcon.vue';

const COLUMN = 'col pb-[0.3rem] text-xs font-normal tracking-[0.08em] text-muted uppercase';
</script>

<template>
  <table id="controls" class="w-full border-collapse text-[0.95rem]">
    <tbody v-for="(section, s) in CONTROLS" :key="section.title">
      <tr>
        <th
          class="title pb-[0.3rem] text-left text-note"
          :class="{ 'pt-4': s > 0 }"
          :colspan="s > 0 ? 3 : firstPad ? 1 : 2"
        >
          {{ section.title }}
        </th>
        <template v-if="s === 0">
          <th v-if="firstPad" class="text-left" :class="COLUMN">Gamepad</th>
          <th class="text-right" :class="COLUMN">{{ game.touch ? 'Touch' : 'Keyboard' }}</th>
        </template>
      </tr>
      <tr v-for="row in section.rows" :key="row.label" class="border-b border-lo *:py-[0.35rem] *:whitespace-nowrap">
        <td class="pr-[0.3rem]">{{ row.label }}</td>
        <td class="px-[0.3rem]">
          <template v-if="firstPad">
            <ControlIcon v-for="a in row.pad" :key="a" :name="ICONS[firstPad.family][a]" :label="a" />
          </template>
        </td>
        <td class="px-[0.3rem] text-right">
          <template v-if="game.touch">
            <template v-if="row.label === 'Fullscreen'">⛶</template>
            <ControlIcon v-for="a in row.touch" :key="a" :name="ICONS.playstation[a] ?? a" :label="a" />
          </template>
          <template v-else>
            <ControlIcon v-for="k in row.keys.flatMap(keyIcons)" :key="k.icon" :name="k.icon" :label="k.label" />
          </template>
        </td>
      </tr>
    </tbody>
  </table>
</template>
