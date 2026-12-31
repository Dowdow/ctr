// Order = engine IDs (enum LevelID 0–17, enum Characters 0–15).
import type { Family } from './engine/pads.ts';

export const TRACKS = [
  'Dingo Canyon',
  'Dragon Mines',
  'Blizzard Bluff',
  'Crash Cove',
  'Tiger Temple',
  "Papu's Pyramid",
  "Roo's Tubes",
  'Hot Air Skyway',
  'Sewer Speedway',
  'Mystery Caves',
  'Cortex Castle',
  'N. Gin Labs',
  'Polar Pass',
  'Oxide Station',
  'Coco Park',
  'Tiny Arena',
  'Slide Coliseum',
  'Turbo Track',
];
export const TRACK_ORDER = TRACKS.map((_, i) => i).sort((a, b) => TRACKS[a].localeCompare(TRACKS[b]));
export const CHARACTERS = [
  'Crash',
  'Cortex',
  'Tiny',
  'Coco',
  'N. Gin',
  'Dingodile',
  'Polar',
  'Pura',
  'Pinstripe',
  'Papu Papu',
  'Ripper Roo',
  'Komodo Joe',
  'N. Tropy',
  'Penta Penguin',
  'Fake Crash',
  'Nitros Oxide',
];
// Each character's dot on the race's minimap (g_colors, upstream/game/DecalFont.c), as classes Tailwind can find
export const CHARACTER_COLOURS = [
  '[--kart:#0066f5]',
  '[--kart:#f60000]',
  '[--kart:#5bdc00]',
  '[--kart:#f500f5]',
  '[--kart:#a900ff]',
  '[--kart:#aacc00]',
  '[--kart:#00e6e6]',
  '[--kart:#5500ff]',
  '[--kart:#406080]',
  '[--kart:#e6d300]',
  '[--kart:#ff7f00]',
  '[--kart:#cc9747]',
  '[--kart:#40bfff]',
  '[--kart:#ffffff]',
  '[--kart:#808080]',
  '[--kart:#80e650]',
];
// Same list as server/src/room.rs (CUPS). Online the room runs the cup, solo uses the engine's own.
export const CUPS = [
  { name: 'Wumpa Cup', tracks: [3, 4, 2, 14] },
  { name: 'Crystal Cup', tracks: [6, 0, 1, 8] },
  { name: 'Nitro Cup', tracks: [9, 5, 10, 15] },
  { name: 'Crash Cup', tracks: [12, 11, 7, 16] },
];

export type Option = { value: number; label: string };
export const MODES: Option[] = [
  { value: 0, label: 'Single race' },
  ...CUPS.map((cup, i) => ({ value: i + 1, label: cup.name })),
];
export const LAPS: Option[] = [1, 3, 5, 7].map((n) => ({ value: n, label: String(n) }));
export const BOT_MODES: Option[] = ['Original', 'None', 'Custom'].map((label, value) => ({ value, label }));
export const DIFFICULTIES: Option[] = ['Easy', 'Medium', 'Hard', 'Extreme'].map((label, value) => ({ value, label }));
export const RENDERINGS: Option[] = [
  { value: 8, label: 'Sharp' },
  { value: 1, label: 'Original' },
];
// engine gameMode2 bits (WebRace_StartRace, src/web_lobby.c); the engine gives a single starting item
export const ITEMS: Option[] = [
  { value: 0, label: 'Normal' },
  { value: 1024, label: 'Infinite masks' },
  { value: 2048, label: 'Infinite turbos' },
  { value: 4194304, label: 'Infinite bombs' },
];
export const CHEATS: Option[] = [
  { value: 512, label: 'Max Wumpa' },
  { value: 65536, label: 'Super engine' },
  { value: 524288, label: 'Icy tracks' },
  { value: 1048576, label: 'Super turbo pads' },
  { value: 134217728, label: 'Turbo counter' },
];

export const ICONS: Record<Family, Record<string, string>> = {
  playstation: {
    cross: 'playstation_button_color_cross',
    circle: 'playstation_button_color_circle',
    square: 'playstation_button_color_square',
    triangle: 'playstation_button_color_triangle',
    l1: 'playstation_trigger_l1',
    r1: 'playstation_trigger_r1',
    l2: 'playstation_trigger_l2',
    r2: 'playstation_trigger_r2',
    start: 'playstation3_button_start',
    dpad: 'playstation_dpad',
    stick: 'playstation_stick_l_horizontal',
  },
  switch: {
    cross: 'switch_button_b',
    circle: 'switch_button_a',
    square: 'switch_button_y',
    triangle: 'switch_button_x',
    l1: 'switch_button_l',
    r1: 'switch_button_r',
    l2: 'switch_button_zl',
    r2: 'switch_button_zr',
    start: 'switch_button_plus',
    dpad: 'switch_dpad',
    stick: 'switch_stick_l_horizontal',
  },
  xbox: {
    cross: 'xbox_button_color_a',
    circle: 'xbox_button_color_b',
    square: 'xbox_button_color_x',
    triangle: 'xbox_button_color_y',
    l1: 'xbox_lb',
    r1: 'xbox_rb',
    l2: 'xbox_lt',
    r2: 'xbox_rt',
    start: 'xbox_button_menu',
    dpad: 'xbox_dpad',
    stick: 'xbox_stick_l_horizontal',
  },
};
export const ACTION_NAMES: Record<string, string> = {
  cross: 'Accelerate',
  square: 'Brake',
  circle: 'Item',
  triangle: 'Back',
  l1: 'L1',
  r1: 'R1',
  l2: 'L2',
  r2: 'R2',
  select: 'Select',
  start: 'Start',
  up: 'D-pad up',
  down: 'D-pad down',
  left: 'D-pad left',
  right: 'D-pad right',
};
// a row: gamepad buttons, keyboard (layout:action of pads.KEYS, or key codes), on-screen buttons
type ControlRow = { label: string; pad: string[]; keys: string[]; touch: string[] };
export const CONTROLS: { title: string; rows: ControlRow[] }[] = [
  {
    title: 'Driving',
    rows: [
      { label: 'Accelerate', pad: ['cross'], keys: ['race:cross'], touch: ['touch_swipe_move', 'cross'] },
      { label: 'Brake / reverse', pad: ['dpad'], keys: ['race:down'], touch: ['square'] }, // ◻ only brakes (engine/pads.ts)
      { label: 'Steer', pad: ['stick', 'dpad'], keys: ['race:left', 'race:right'], touch: ['touch_swipe_horizontal'] },
      { label: 'Hop / powerslide', pad: ['r1'], keys: ['race:r1'], touch: ['r1'] },
      { label: 'Powerslide boost', pad: ['l1'], keys: ['race:l1'], touch: ['r1', 'touch_swipe_move'] },
      { label: 'Use item', pad: ['circle'], keys: ['race:circle'], touch: ['circle'] },
      { label: 'Look back', pad: ['r2'], keys: ['race:r2'], touch: ['r2'] },
      { label: 'Camera distance', pad: ['l2'], keys: ['race:l2'], touch: ['l2'] },
      { label: 'Pause (online: menu)', pad: ['start'], keys: ['race:start'], touch: ['start'] },
    ],
  },
  {
    title: 'Menus',
    rows: [
      { label: 'Navigate', pad: ['dpad'], keys: ['menu:up', 'menu:down'], touch: ['touch_swipe_move'] },
      { label: 'Confirm', pad: ['cross'], keys: ['menu:cross'], touch: ['cross'] },
      { label: 'Back', pad: ['triangle'], keys: ['menu:triangle'], touch: ['triangle'] },
    ],
  },
  { title: 'Window', rows: [{ label: 'Fullscreen', pad: [], keys: ['F11'], touch: [] }] },
];
export const KEY_ICONS: Record<string, string> = {
  ArrowUp: 'arrow_up',
  ArrowDown: 'arrow_down',
  ArrowLeft: 'arrow_left',
  ArrowRight: 'arrow_right',
  Escape: 'escape',
  Backspace: 'backspace',
  Enter: 'enter',
  Space: 'space',
  ShiftLeft: 'shift',
  F11: 'f11',
};
export const LETTER_ICONS = new Set(['w', 'a', 's', 'd', 'c', 'v', 'x', 'z', 'q']);
