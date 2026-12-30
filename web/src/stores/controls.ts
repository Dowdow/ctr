import { reactive, shallowRef } from 'vue';
import { KEY_ICONS, LETTER_ICONS } from '../data.ts';
import { type Action, pads } from '../engine/pads.ts';
import { game } from './game.ts';

const readPad = () => {
  const pad = pads.connected()[0];
  return pad && { pad, name: pad.id.replace(/\s*\(.*\)\s*$/, ''), family: pads.family(pad), source: pads.source(pad) };
};
/** the first gamepad as last read (a Gamepad is a snapshot: nothing in it is reactive) */
export const firstPad = shallowRef(readPad());
const refreshPad = () => {
  firstPad.value = readPad();
};
pads.onChange = refreshPad;
addEventListener('gamepadconnected', refreshPad);
addEventListener('gamepaddisconnected', refreshPad);
pads.onPadUsed = () => {
  game.padActive = true;
};

export const remapping = reactive({ action: null as Action | null, step: 0 });
let remapper: ReturnType<typeof pads.remap> | null = null;
export function startRemap() {
  if (!firstPad.value) return;
  remapper = pads.remap(
    firstPad.value.pad,
    (action, step) => Object.assign(remapping, { action, step }),
    () => {
      remapper = null;
      remapping.action = null;
      refreshPad();
    },
  );
}
export const skipRemap = () => remapper?.skip();
export const cancelRemap = () => remapper?.cancel();
export function resetPad() {
  if (firstPad.value) pads.reset(firstPad.value.pad);
  refreshPad();
}

const keyLabels = shallowRef(new Map<string, string>());
export const layoutKnown = shallowRef(false);
navigator.keyboard
  ?.getLayoutMap?.()
  .then((m) => {
    keyLabels.value = new Map(m);
    layoutKnown.value = true;
  })
  .catch(() => {});
// Firefox has no layout map: learn it from the letters typed
addEventListener(
  'keydown',
  (e) => {
    const letter = e.key.toLowerCase();
    if (!/^Key[A-Z]$/.test(e.code) || !/^[a-z]$/.test(letter) || keyLabels.value.get(e.code) === letter) return;
    keyLabels.value = new Map(keyLabels.value).set(e.code, letter);
    if (letter !== e.code.slice(3).toLowerCase()) layoutKnown.value = true;
  },
  true,
);

function keyIcon(code: string) {
  const label = keyLabels.value.get(code);
  const name = KEY_ICONS[code] ?? (label && LETTER_ICONS.has(label) ? label : code.replace(/^Key/, '').toLowerCase());
  return { icon: `keyboard_${name}`, label: label?.toUpperCase() ?? code };
}
/** spec: layout:action of pads.KEYS, or a key code; the right Shift is the same action as the left one: not shown */
export function keyIcons(spec: string) {
  const [layout, action] = spec.split(':') as ['race' | 'menu', Action?];
  return (action ? (pads.KEYS[layout][action] ?? []).filter((k) => k !== 'ShiftRight') : [spec]).map(keyIcon);
}
