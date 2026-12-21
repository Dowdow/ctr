// The controls panel (gamepads, keyboard, touch, remapping) and the touch controls' visibility.

// --- Controls panel --------------------------------------------------------------
// Icons: Kenney "Input Prompts" (CC0, web/icons/LICENSE-kenney.txt). Buttons by position (bottom face button = ✕).
/** @type {Record<'playstation' | 'switch' | 'xbox', Record<string, string>>} */
const ICONS = {
  playstation: {
    cross: 'playstation_button_color_cross',
    circle: 'playstation_button_color_circle',
    square: 'playstation_button_color_square',
    triangle: 'playstation_button_color_triangle',
    l1: 'playstation_trigger_l1',
    r1: 'playstation_trigger_r1',
    l2: 'playstation_trigger_l2',
    r2: 'playstation_trigger_r2',
    select: 'playstation3_button_select',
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
    select: 'switch_button_minus',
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
    select: 'xbox_button_view',
    start: 'xbox_button_menu',
    dpad: 'xbox_dpad',
    stick: 'xbox_stick_l_horizontal',
  },
};
/** @type {Record<string, string>} */
const ACTION_NAMES = {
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
// [action, gamepad buttons, keyboard: layout:action of pads.KEYS (web/pads.js), or key codes]; a string starts a section
/** @type {(string | [string, string[], string[]])[]} */
const CONTROLS = [
  'Driving',
  ['Accelerate', ['cross'], ['race:cross']],
  ['Brake / reverse', ['square'], ['race:down']],
  ['Steer', ['stick', 'dpad'], ['race:left', 'race:right']],
  ['Hop / powerslide', ['r1'], ['race:r1']],
  ['Powerslide boost', ['l1'], ['race:l1']],
  ['Use item', ['circle'], ['race:circle']],
  ['Look back', ['r2'], ['race:r2']],
  ['Camera distance', ['l2'], ['race:l2']],
  ['Pause (online: menu)', ['start'], ['race:start']],
  'Menus',
  ['Navigate', ['dpad'], ['menu:up', 'menu:down']],
  ['Confirm', ['cross'], ['menu:cross']],
  ['Back', ['triangle'], ['menu:triangle']],
  'Window',
  ['Fullscreen', [], ['F11']],
];
// touch column: icons of the on-screen buttons (#touch), by row label
/** @type {Record<string, string[]>} */
const TOUCH_ICONS = {
  Accelerate: ['touch_swipe_move', 'cross'],
  'Brake / reverse': ['square'],
  Steer: ['touch_swipe_horizontal'],
  'Hop / powerslide': ['r1'],
  'Powerslide boost': ['r1', 'touch_swipe_move'],
  'Use item': ['circle'],
  'Look back': ['r2'],
  'Camera distance': ['l2'],
  'Pause (online: menu)': ['start'],
  Navigate: ['touch_swipe_move'],
  Confirm: ['cross'],
  Back: ['triangle'],
};
// touch screens (body.touch): the on-screen controls and their column in the panel instead of the keyboard's. Live:
// a coarse pointer (also DevTools' device mode, switched without a reload) or a real touch; a mouse click on a
// screen without a coarse pointer goes back to the keyboard
const isTouch = () => document.body.classList.contains('touch');
/** @param {boolean} on */
function setTouch(on) {
  if (on === isTouch()) return;
  document.body.classList.toggle('touch', on);
  renderControls();
}
const coarse = matchMedia('(pointer: coarse)');
document.body.classList.toggle('touch', coarse.matches);
coarse.addEventListener('change', () => setTouch(coarse.matches));
// a gamepad in use on a touch screen (a phone with a Bluetooth pad): body.pad-active hides the on-screen controls until
// the next touch; body.touch stays, so the panel keeps its Touch column
pads.onPadUsed = () => document.body.classList.add('pad-active');
addEventListener(
  'pointerdown',
  (e) => {
    if (e.pointerType === 'touch') {
      document.body.classList.remove('pad-active');
      setTouch(true);
    } else if (e.pointerType === 'mouse' && !coarse.matches) setTouch(false);
  },
  true,
);
// key code -> Kenney icon (web/icons/keyboard_*.svg, only the keys used); letters by the browser's keyboard layout when
// it gives it (Chrome): KeyW shows Z on an AZERTY keyboard. Letters without an icon fall back to the QWERTY one.
/** @type {Record<string, string>} */
const KEY_ICONS = {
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
const LETTER_ICONS = new Set(['w', 'a', 's', 'd', 'c', 'v', 'x', 'z', 'q']);
/** @type {Map<string, string> | null} key code -> label on the player's layout */
let keyLabels = null;
navigator.keyboard
  ?.getLayoutMap?.()
  .then((m) => {
    keyLabels = m;
    $('azerty').hidden = true;
    renderControls();
  })
  .catch(() => {});
// Firefox has no layout map: learn it from the letters typed anywhere in the page (the player's name, driving keys)
addEventListener(
  'keydown',
  (e) => {
    const letter = e.key.toLowerCase();
    if (!/^Key[A-Z]$/.test(e.code) || !/^[a-z]$/.test(letter) || keyLabels?.get(e.code) === letter) return;
    if (!(keyLabels instanceof Map)) keyLabels = new Map(keyLabels ?? []);
    keyLabels.set(e.code, letter);
    if (letter !== e.code.slice(3).toLowerCase()) {
      $('azerty').hidden = true;
      renderControls();
    } // a layout other than QWERTY
  },
  true,
);
/** @param {string} code */
function keyIcon(code) {
  const label = keyLabels?.get(code);
  const name = KEY_ICONS[code] ?? (label && LETTER_ICONS.has(label) ? label : code.replace(/^Key/, '').toLowerCase());
  return icon(`keyboard_${name}`, label?.toUpperCase() ?? code);
}
/** @param {string} spec */
function keyIcons(spec) {
  const [layout, action] = /** @type {['race' | 'menu', Action]} */ (spec.split(':'));
  // the right Shift is the same action as the left one: not shown
  return (action ? (pads.KEYS[layout][action] ?? []).filter((k) => k !== 'ShiftRight') : [spec]).map(keyIcon);
}

/** @param {string} name @param {string} alt */
const icon = (name, alt) =>
  Object.assign(document.createElement('img'), { src: `icons/${name}.svg`, alt, title: alt, className: 'icon' });
/** @param {string} text @param {(e: MouseEvent) => void} onclick */
const button = (text, onclick) =>
  Object.assign(document.createElement('button'), { className: 'secondary', textContent: text, onclick });

/** @type {{ cancel(): void, skip(): void } | null} */
let remapper = null;
function renderControls() {
  const pad = pads.connected()[0];
  const fam = pad ? pads.family(pad) : null;
  const info = $('pad-info');
  info.replaceChildren();
  if (!pad)
    info.append(
      Object.assign(document.createElement('p'), {
        className: 'note',
        textContent: 'No gamepad: plug one in and press a button.',
      }),
    );
  else {
    const src = pads.source(pad);
    const name = Object.assign(document.createElement('div'), {
      className: 'pad-name',
      textContent: `🎮 ${pad.id.replace(/\s*\(.*\)\s*$/, '')}`,
    });
    // recognized pads get a check mark next to their name (reason in the tooltip); unknown ones a hint
    info.append(name);
    if (src === 'guess')
      info.append(
        Object.assign(document.createElement('div'), {
          className: 'note',
          textContent: 'Unknown model: if buttons are wrong, remap them.',
        }),
      );
    else
      name.append(
        Object.assign(document.createElement('span'), {
          className: 'ok',
          textContent: ' ✓',
          title: { standard: 'Recognized by the browser', profile: 'Known model', custom: 'Your own button layout' }[
            src
          ],
        }),
      );
    const row = Object.assign(document.createElement('div'), { className: 'row' });
    row.append(button('Remap buttons', () => startRemap(pad)));
    if (src === 'custom') {
      row.append(
        button('Default layout', () => {
          pads.reset(pad);
          renderControls();
        }),
      );
      row.append(
        button('Copy as profile', (e) =>
          copyText(pads.profileText(pad)).then(() => {
            /** @type {HTMLElement} */ (e.target).textContent = 'Copied';
          }),
        ),
      );
    }
    info.append(row);
  }
  const rows = [];
  for (const c of CONTROLS) {
    const tr = document.createElement('tr');
    if (typeof c === 'string') {
      // column titles share the first section's row
      tr.innerHTML = rows.length
        ? `<th colspan="3">${c}</th>`
        : `<th>${c}</th><th class="col">${pad ? 'Gamepad' : ''}</th><th class="col">${isTouch() ? 'Touch' : 'Keyboard'}</th>`;
      rows.push(tr);
      continue;
    }
    const [label, gp, keys] = c;
    const cells = [document.createElement('td'), document.createElement('td'), document.createElement('td')];
    cells[0].textContent = label;
    if (pad && fam) cells[1].append(...gp.map((a) => icon(ICONS[fam][a], a)));
    if (!isTouch()) cells[2].append(...keys.flatMap(keyIcons));
    else if (label === 'Fullscreen') cells[2].textContent = '⛶';
    else cells[2].append(...(TOUCH_ICONS[label] ?? []).map((a) => icon(ICONS.playstation[a] ?? a, a)));
    tr.append(...cells);
    rows.push(tr);
  }
  $('controls').replaceChildren(...rows);
}
/** @param {Gamepad} pad */
function startRemap(pad) {
  $('remap').hidden = false;
  remapper = pads.remap(
    pad,
    (action, step) => {
      $('remap-action').textContent = ACTION_NAMES[action];
      $('remap-step').textContent = `(${step + 1}/${pads.REMAP_ORDER.length})`;
    },
    () => {
      remapper = null;
      $('remap').hidden = true;
      renderControls();
    },
  );
}
$('remap-skip').onclick = () => remapper?.skip();
$('remap-cancel').onclick = () => remapper?.cancel();
pads.onChange = renderControls;
pads.listenKeys($('canvas'));
pads.listenTouch($('touch'));
// the touch Back button (△) only matters in menus; the controls fade out 4 s after they appear (race start, back from a menu)
let touchShown = false,
  touchFade = 0;
setInterval(() => {
  // a race and its loading screen; not the boot (until the first lobby: windowReady)
  const racing = windowReady && !$('canvas').hidden && $('lobby').hidden === true && $('setup').hidden === true;
  if (racing !== document.body.classList.contains('racing')) {
    document.body.classList.toggle('racing', racing);
    askFullscreen = racing; // the first real touch of the race asks for fullscreen (web/lobby.js): browsers need one
    if (!racing)
      screen.orientation?.unlock?.(); // the lobby turns with the phone
    else if (document.fullscreenElement) lockLandscape();
  }
  const el = $('touch'),
    shown = getComputedStyle(el).display !== 'none';
  el.classList.toggle('menu', !!pads.inMenu?.());
  if (shown === touchShown) return;
  touchShown = shown;
  clearTimeout(touchFade);
  el.classList.remove('faded');
  if (shown) touchFade = setTimeout(() => el.classList.add('faded'), 4000);
}, 200);
// menu keys while the engine shows a menu (WebRace_MenuOpen: ptrActiveMenu, src/web_lobby.c) or the page's online
// menu is open
pads.inMenu = () => !$('pause').hidden || !!Module._WebRace_MenuOpen?.();
addEventListener('gamepadconnected', renderControls);
addEventListener('gamepaddisconnected', renderControls);
renderControls();

// a mouse still for 2 s over the game hides its cursor during a race (CSS: body.racing), back at the next move
let cursorTimer = 0;
$('screen').addEventListener('mousemove', () => {
  $('screen').classList.remove('idle-cursor');
  clearTimeout(cursorTimer);
  cursorTimer = setTimeout(() => $('screen').classList.add('idle-cursor'), 2000);
});
