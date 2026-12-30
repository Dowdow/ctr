// The original pause would freeze every player: online START opens this menu and the race goes on.
import { ref } from 'vue';
import { Module } from '../engine/module.ts';
import { pads } from '../engine/pads.ts';
import { focusCanvas, game } from './game.ts';
import { leaveRoom, lobby } from './lobby.ts';

const BTN = { up: 0x1, down: 0x2, cross: 0x4010, start: 0x1000, triangle: 0x40000 }; // engine bits
export const PAUSE_ITEMS = [
  { id: 'resume', label: 'Resume' },
  { id: 'quit', label: 'Quit race' },
];
export const pauseItem = ref(0);
let clicked = -1;

function showMenu(open: boolean) {
  game.paused = open;
  if (open) pauseItem.value = 0;
  else focusCanvas();
}
/** applied at the next engine frame; Quit leaves the room at once (a race stalled on a peer then goes on alone) */
export function clickPause(i: number) {
  clicked = i;
  if (PAUSE_ITEMS[i].id === 'quit' && lobby.online) leaveRoom();
}
// Called by the engine every online race frame with the buttons tapped on the local pad or keyboard; returns 0 closed,
// 1 open, 2 quit (WEBNET_MENU_*, src/web_net.c).
Module.ctrPauseMenu = (tapped) => {
  if (document.hidden) return 1; // hidden tab: the race goes on (src/web_platform.c), our kart gets neutral inputs
  if (!game.paused) {
    clicked = -1;
    if (tapped & BTN.start) showMenu(true);
    return game.paused ? 1 : 0;
  }
  if (tapped & BTN.up) pauseItem.value = 0;
  if (tapped & BTN.down) pauseItem.value = PAUSE_ITEMS.length - 1;
  let choice = clicked;
  clicked = -1;
  if (tapped & BTN.cross) choice = pauseItem.value;
  if (tapped & (BTN.start | BTN.triangle)) choice = 0;
  if (choice < 0) return 1;
  showMenu(false);
  if (PAUSE_ITEMS[choice].id === 'resume') return 0;
  if (lobby.online) leaveRoom();
  return 2;
};
// menu keys while the engine shows a menu (WebRace_MenuOpen: ptrActiveMenu, src/web_lobby.c) or this one is open
pads.inMenu = () => game.paused || !!Module._WebRace_MenuOpen?.();
