// Settings of this browser, never locked by the host.
import { reactive, watch } from 'vue';
import { Module } from '../engine/module.ts';
import { pads } from '../engine/pads.ts';
import { game } from './game.ts';

const stored = (key: string, fallback: string) => localStorage.getItem(key) ?? fallback;

export const prefs = reactive({
  volume: Number(stored('ctr-volume', '100')),
  muted: stored('ctr-muted', '0') === '1',
  render: stored('ctr-render', '8') === '1' ? 1 : 8, // Sharp = up to 8x the PSX resolution, Original = 1x
  rumble: stored('ctr-rumble', '0') === '1',
  rumbleLevel: Number(stored('ctr-rumble-level', '100')),
});

watch([() => prefs.volume, () => prefs.muted, () => game.windowReady], () =>
  Module._WebRace_SetVolume?.(prefs.muted ? 0 : prefs.volume),
);
watch(
  () => prefs.volume,
  (volume) => {
    if (volume) prefs.muted = false;
    localStorage.setItem('ctr-volume', String(volume));
  },
);
watch(
  () => prefs.muted,
  (muted) => localStorage.setItem('ctr-muted', muted ? '1' : '0'),
);

watch(
  () => prefs.render,
  (render) => {
    localStorage.setItem('ctr-render', String(render));
    Module.ctrRenderScale = render;
  },
);

const applyRumble = () => {
  pads.rumbleLevel = prefs.rumble ? prefs.rumbleLevel / 100 : 0;
};
applyRumble();
watch([() => prefs.rumble, () => prefs.rumbleLevel], () => {
  applyRumble();
  localStorage.setItem('ctr-rumble', prefs.rumble ? '1' : '0');
  localStorage.setItem('ctr-rumble-level', String(prefs.rumbleLevel));
  if (pads.rumbleLevel) pads.buzz(255, 255);
});
