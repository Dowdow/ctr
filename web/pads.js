// Gamepads, keyboard and touch controls for the engine (src/web_input.c reads them once per vblank through
// pads.read(), patch 009). The page reads the pads, not SDL: SDL on Emscripten only maps pads the browser reports as
// mapping "standard", and many are not (raw buttons, d-pad as a hat on one axis).
// Browser Gamepad API → PSX buttons, by position: bottom face button = ✕ (accelerate).
// Layouts use the format of web/pad-profiles.js ("b1", "a6+", "h9").
// The keyboard drives the first pad, with a layout common in racing games (KEYS below), and so do the touch controls.
/** @typedef {'select'|'l3'|'r3'|'start'|'up'|'right'|'down'|'left'|'l2'|'r2'|'l1'|'r1'|'triangle'|'circle'|'cross'|'square'} Action */
/** Where each action comes from: "b1" button, "a6+" / "a6-" axis direction, "h9" hat axis; sticks = axes lx, ly, rx, ry.
 * @typedef {Partial<Record<Action, string>> & { sticks?: number[], name?: string }} Layout */
const pads = (() => {
  /** @type {Record<Action, number>} */
  const PSX = {
    select: 0x1,
    l3: 0x2,
    r3: 0x4,
    start: 0x8,
    up: 0x10,
    right: 0x20,
    down: 0x40,
    left: 0x80,
    l2: 0x100,
    r2: 0x200,
    l1: 0x400,
    r1: 0x800,
    triangle: 0x1000,
    circle: 0x2000,
    cross: 0x4000,
    square: 0x8000,
  };
  const CONNECTED = 0x80000000;

  // W3C "standard" layout: the browser already knows the pad.
  /** @type {Layout} */
  const STANDARD = {
    cross: 'b0',
    circle: 'b1',
    square: 'b2',
    triangle: 'b3',
    l1: 'b4',
    r1: 'b5',
    l2: 'b6',
    r2: 'b7',
    select: 'b8',
    start: 'b9',
    l3: 'b10',
    r3: 'b11',
    up: 'b12',
    down: 'b13',
    left: 'b14',
    right: 'b15',
    sticks: [0, 1, 2, 3],
  };

  // Chrome: "Name (Vendor: 20d6 Product: a713)", Firefox: "20d6-a713-Name"
  /** @param {string} id */
  function usbId(id) {
    const m =
      id.match(/Vendor: ([0-9a-f]{4}) Product: ([0-9a-f]{4})/i) || id.match(/^([0-9a-f]{1,4})-([0-9a-f]{1,4})-/i);
    return m ? `${m[1].padStart(4, '0')}:${m[2].padStart(4, '0')}`.toLowerCase() : '';
  }
  // Button labels / icons to show: by name, then by vendor (054c Sony, 057e Nintendo)
  /** @param {Gamepad} pad @returns {'switch' | 'playstation' | 'xbox'} */
  function family(pad) {
    const id = pad.id.toLowerCase(),
      vendor = usbId(pad.id).slice(0, 4);
    if (/switch|nsw|pro controller|joy-con/.test(id) || vendor === '057e') return 'switch';
    if (/dualshock|dualsense|playstation|wireless controller/.test(id) || vendor === '054c') return 'playstation';
    return 'xbox';
  }
  /** @type {() => Record<string, Layout>} */
  const profiles = () => (typeof PAD_PROFILES === 'object' ? PAD_PROFILES : {});
  /** @param {Gamepad} pad @returns {Layout | null} */
  const saved = (pad) => {
    if (!savedLayouts.has(pad.id)) {
      let map = null;
      try {
        map = JSON.parse(localStorage.getItem(`ctr-pad:${pad.id}`) ?? 'null');
      } catch {
        /* not ours: the default layout */
      }
      savedLayouts.set(pad.id, map);
    }
    return savedLayouts.get(pad.id) ?? null;
  };
  /** @type {Map<string, Layout | null>} player remaps by pad id, read once (pads are read every vblank) */
  const savedLayouts = new Map();
  addEventListener('storage', () => savedLayouts.clear()); // remapped in another tab
  /** @param {Gamepad} pad */
  const source = (pad) =>
    saved(pad) ? 'custom' : pad.mapping === 'standard' ? 'standard' : profiles()[usbId(pad.id)] ? 'profile' : 'guess';
  // Layout order: the player's own remap (localStorage) → the browser's "standard" mapping → web/pad-profiles.js by
  // vendor:product → a standard guess.
  /** @param {Gamepad} pad @returns {Layout} */
  const layout = (pad) => saved(pad) || (pad.mapping === 'standard' ? STANDARD : profiles()[usbId(pad.id)]) || STANDARD;

  // DirectInput hat on one axis: -1 = up, then 8 steps of 2/7 clockwise; > 1 = centered.
  /** @param {number} v */
  function hatDir(v) {
    if (v > 1.05 || v < -1.05) return null;
    const k = Math.round((v + 1) * 3.5) % 8;
    return { up: k === 7 || k <= 1, right: k >= 1 && k <= 3, down: k >= 3 && k <= 5, left: k >= 5 && k <= 7 };
  }
  /** @param {Gamepad} pad @param {string | undefined} src @param {Action} action */
  function active(pad, src, action) {
    if (typeof src !== 'string') return false;
    const i = parseInt(src.slice(1), 10);
    if (src[0] === 'b') {
      const btn = pad.buttons[i];
      return !!btn && (btn.pressed || btn.value > 0.5);
    }
    if (src[0] === 'a') return (pad.axes[i] ?? 0) * (src.endsWith('-') ? -1 : 1) > 0.5;
    if (src[0] === 'h') {
      const d = hatDir(pad.axes[i] ?? 9);
      return !!d && !!d[/** @type {'up'|'right'|'down'|'left'} */ (action)];
    }
    return false;
  }
  const DEADZONE = 0.15; // cheap sticks drift a little at rest
  // Worn or round-gated sticks stop short of ±1 (DualShock 4: -0.90 / +0.94), but the engine only steers fully
  // at 127 from the centre (VehPhysJoystick.c): count anything past 0.85 as fully pushed.
  const OUTER = 0.85;
  const stickByte = (v = 0) =>
    Math.abs(v) < DEADZONE ? 0x80 : Math.max(0, Math.min(255, Math.round((v / OUTER + 1) * 127.5)));

  // Keyboard, by key position (KeyboardEvent.code: "KeyW" is the key left of E, Z on an AZERTY keyboard).
  // Brake / reverse is down, not ◻: in the engine down alone (stick or d-pad) brakes then reverses at full speed,
  // ◻ only brakes (◻ + down reverses slowly).
  // Powerslide: hold one shoulder button to slide, tap the other for a boost (R1 Space, L1 Shift).
  // Two layouts: driving, and menus (original pause and end menus, the page's online menu), where the arrows
  // navigate and Enter confirms instead of accelerating and pausing (switched every vblank, keyboardBits).
  // No Select (unused by the game) and no Tab: keys here are taken from the browser, Tab must still move the focus
  // out of the game screen. No Ctrl: Ctrl+W closes the tab and a page can't prevent it.
  // web/controls.js lists them in the controls panel.
  /** @type {Record<'race' | 'menu', Partial<Record<Action, string[]>>>} */
  const KEYS = {
    race: {
      cross: ['ArrowUp', 'KeyW'],
      down: ['ArrowDown', 'KeyS'],
      left: ['ArrowLeft', 'KeyA'],
      right: ['ArrowRight', 'KeyD'],
      r1: ['Space'],
      l1: ['ShiftLeft', 'ShiftRight'],
      circle: ['KeyX'],
      r2: ['KeyC'],
      l2: ['KeyV'],
      start: ['Escape', 'Enter'],
    },
    menu: {
      up: ['ArrowUp', 'KeyW'],
      down: ['ArrowDown', 'KeyS'],
      left: ['ArrowLeft', 'KeyA'],
      right: ['ArrowRight', 'KeyD'],
      cross: ['Enter', 'Space'],
      triangle: ['Escape', 'Backspace'],
    },
  };
  const GAME_KEYS = new Set(Object.values(KEYS).flatMap((m) => Object.values(m).flat()));
  /** @type {Set<string>} codes held on the game screen */
  const keysDown = new Set();
  /** @type {Set<string>} */
  const stale = new Set(); // held when the layout changed: ignored until released (Enter that paused must not confirm)
  let keyMode = 'race';
  /** @param {HTMLElement} el */
  function listenKeys(el) {
    el.addEventListener('keydown', (e) => {
      if (GAME_KEYS.has(e.code)) {
        e.preventDefault();
        keysDown.add(e.code);
      }
    });
    el.addEventListener('keyup', (e) => {
      keysDown.delete(e.code);
      stale.delete(e.code);
    });
    el.addEventListener('blur', () => {
      keysDown.clear();
      stale.clear();
    }); // keys released elsewhere never send keyup here
  }
  function keyboardBits() {
    const mode = api.inMenu?.() ? 'menu' : 'race';
    if (mode !== keyMode) {
      keyMode = mode;
      for (const k of keysDown) stale.add(k);
    }
    let bits = 0;
    for (const [action, codes] of Object.entries(KEYS[mode]))
      if (codes.some((k) => keysDown.has(k) && !stale.has(k))) bits |= PSX[/** @type {Action} */ (action)];
    return bits;
  }

  // Touch controls (#touch in web/index.html, shown on touch screens only): buttons hold PSX actions (data-action), the
  // steering zone is a stick that appears where the thumb lands. Pointer Events, so several fingers at once.
  // A finger holds the buttons under it, not the one it landed on: it can slide from one to another. Drift (R1) is a
  // stick instead: held, the finger keeps R1 wherever it goes; out of its circle (any direction) it adds the boost (L1),
  // back in it lets go (the next boost); on Item it adds ○. While drifting the other buttons (.small) are off.
  /** @type {Map<number, Set<Action>>} pointer -> actions held */
  const touchHeld = new Map();
  /** @type {{ id: number, x0: number, y0: number, x: number, y: number } | null} */
  let touchStick = null;
  const STICK_RADIUS = 42; // CSS px from the centre for a full push
  const REACH = 1.1; // button hit radius, in button radii
  /** @param {HTMLElement} root */
  function listenTouch(root) {
    /** @param {PointerEvent} e */
    const capture = (e) => {
      try {
        /** @type {HTMLElement} */ (e.currentTarget).setPointerCapture(e.pointerId);
      } catch {
        /* synthetic event */
      }
    };
    const buttons = /** @type {HTMLElement[]} */ ([...root.querySelectorAll('[data-action]')]);
    const drift = /** @type {HTMLElement} */ (root.querySelector('#touch-drift'));
    const driftKnob = /** @type {HTMLElement} */ (drift.querySelector('.knob'));
    /** @type {number | null} the finger drifting */
    let drifter = null;
    /** @param {HTMLElement} b @param {number} x @param {number} y @returns {[number, number, number]} offset from its centre, radius */
    const offset = (b, x, y) => {
      const r = b.getBoundingClientRect();
      return [x - r.left - r.width / 2, y - r.top - r.height / 2, b.offsetWidth / 2];
    };
    /** @param {number} x @param {number} y @returns {Set<Action>} */
    const under = (x, y) =>
      new Set(
        buttons
          .filter((b) => {
            if (
              !b.offsetWidth ||
              getComputedStyle(b).visibility === 'hidden' ||
              (drifter !== null && b.classList.contains('small'))
            )
              return false;
            const [dx, dy, radius] = offset(b, x, y); // from the box centre: the pressed scale shrinks the box, offsetWidth is the real size
            return Math.hypot(dx, dy) <= radius * REACH;
          })
          .map((b) => /** @type {Action} */ (b.dataset.action)),
      );
    const refresh = () => {
      const held = new Set([...touchHeld.values()].flatMap((a) => [...a]));
      for (const b of buttons) b.classList.toggle('down', held.has(/** @type {Action} */ (b.dataset.action)));
      root.classList.toggle('drifting', drifter !== null);
    };
    /** @param {PointerEvent} e */
    const press = (e) => {
      const before = touchHeld.get(e.pointerId);
      let now = under(e.clientX, e.clientY);
      if (drifter === null && now.has('r1')) drifter = e.pointerId;
      if (drifter === e.pointerId) {
        const [dx, dy, radius] = offset(drift, e.clientX, e.clientY),
          len = Math.hypot(dx, dy),
          out = len > radius;
        now = new Set(
          /** @type {Action[]} */ (['r1', ...(out ? ['l1'] : []), ...(now.has('circle') ? ['circle'] : [])]),
        );
        const k = Math.min(1, (radius * 0.7) / (len || 1));
        driftKnob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
        drift.classList.toggle('boost', out);
      }
      if ([...now].some((a) => !before?.has(a))) navigator.vibrate?.(12); // a tick under the thumb for each new button (each boost too)
      touchHeld.set(e.pointerId, now);
      refresh();
    };
    root.addEventListener('pointerdown', (e) => {
      if (/** @type {Element} */ (e.target).closest('#touch-steer')) return;
      e.preventDefault();
      capture(e);
      press(e);
    });
    root.addEventListener('pointermove', (e) => {
      if (touchHeld.has(e.pointerId)) press(e);
    });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'])
      root.addEventListener(t, (e) => {
        const id = /** @type {PointerEvent} */ (e).pointerId;
        if (!touchHeld.delete(id)) return;
        if (drifter === id) {
          drifter = null;
          drift.classList.remove('boost');
          driftKnob.style.transform = '';
        }
        refresh();
      });
    const zone = /** @type {HTMLElement} */ (root.querySelector('#touch-steer'));
    const knob = /** @type {HTMLElement} */ (zone.querySelector('.knob'));
    const base = /** @type {HTMLElement} */ (zone.querySelector('.base'));
    /** @param {number} x @param {number} y */
    const place = (x, y) => {
      const r = zone.getBoundingClientRect();
      base.style.left = `${x - r.left}px`;
      base.style.top = `${y - r.top}px`;
    };
    zone.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (touchStick) return;
      capture(e);
      touchStick = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY };
      place(e.clientX, e.clientY);
      zone.classList.add('active');
    });
    zone.addEventListener('pointermove', (e) => {
      if (touchStick?.id !== e.pointerId) return;
      touchStick.x = e.clientX;
      touchStick.y = e.clientY;
      const [dx, dy] = touchStickXY();
      knob.style.transform = `translate(${dx * STICK_RADIUS}px, ${dy * STICK_RADIUS}px)`;
    });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'])
      zone.addEventListener(t, (e) => {
        if (touchStick?.id !== /** @type {PointerEvent} */ (e).pointerId) return;
        touchStick = null;
        zone.classList.remove('active');
        knob.style.transform = '';
      });
  }
  /** @returns {[number, number]} stick position, -1..1 each */
  function touchStickXY() {
    if (!touchStick) return [0, 0];
    const dx = touchStick.x - touchStick.x0,
      dy = touchStick.y - touchStick.y0,
      len = Math.hypot(dx, dy);
    const k = len > STICK_RADIUS ? STICK_RADIUS / len : 1;
    return [(dx * k) / STICK_RADIUS, (dy * k) / STICK_RADIUS];
  }
  // In a race the stick steers (left stick X, like a gamepad) and accelerates while the thumb is on it, so the right
  // thumb stays free to drift and fire; braking is its own button (pulling the stick back to brake was too easy to do
  // by mistake while steering). In menus it is the d-pad.
  /** @returns {[number, number]} [buttons, sticks] */
  function touchPad() {
    let bits = 0;
    for (const held of touchHeld.values()) for (const a of held) bits |= PSX[a];
    const [x, y] = touchStickXY();
    if (keyMode === 'menu') {
      if (y < -0.5) bits |= PSX.up;
      if (y > 0.5) bits |= PSX.down;
      if (x < -0.5) bits |= PSX.left;
      if (x > 0.5) bits |= PSX.right;
      return [bits, 0x80808080];
    }
    if (touchStick) bits |= PSX.cross;
    return [bits, touchStick ? stickByte(x) | 0x80808000 : 0x80808080];
  }

  const connected = () => /** @type {Gamepad[]} */ ([...navigator.getGamepads()].filter((p) => p?.connected));
  let remapping = false; // while remapping, the game gets no gamepad input
  let lastIds = '';

  let padInUse = false; // the first pad was used after the keyboard and the touch controls: it gets the rumble
  let rumbling = false;
  // One effect on the first pad's motors: small (0 = off), big (0-255). Each effect replaces the one before.
  // No vibrationActuator (Firefox, iPhone): no rumble.
  /** @param {number} small @param {number} big */
  function buzz(small, big) {
    const level = api.rumbleLevel;
    connected()[0]
      ?.vibrationActuator?.playEffect?.('dual-rumble', {
        duration: 200, // a few frames more than needed, so a stopped engine can't leave the pad rumbling
        weakMagnitude: small ? level : 0,
        strongMagnitude: (big / 255) * level,
      })
      .catch(() => {}); // a pad without motors
  }
  // Called by the engine every game frame (src/web_lockstep.c) with the first pad's motors
  /** @param {number} small @param {number} big */
  function rumble(small, big) {
    const on = (small > 0 || big > 0) && api.rumbleLevel > 0 && padInUse && document.hasFocus();
    if (on) buzz(small, big);
    else if (rumbling)
      connected()[0]
        ?.vibrationActuator?.reset?.()
        .catch(() => {});
    rumbling = on;
  }

  // Called by the engine every vblank (src/web_input.c): [held | CONNECTED, sticks] for each slot.
  /** @param {number} count @returns {number[]} */
  function read(count) {
    const out = new Array(count * 2).fill(0);
    const list = connected();
    const ids = list.map((p) => p.id).join('|');
    if (ids !== lastIds) {
      lastIds = ids;
      api.onChange?.();
    }
    if (remapping) return out;
    const [touchBits, touchSticks] = touchPad();
    // the keyboard and the touch controls are the first pad (merged with a gamepad there)
    const bits = keyboardBits() | touchBits;
    if (bits) padInUse = false;
    out[0] = CONNECTED | bits;
    out[1] = touchSticks;
    // Chromium gives gamepads to every visible window, not just the focused one: only the focused page drives
    // (the others see the pad connected but at rest, so the engine does not take it as unplugged)
    const focused = document.hasFocus();
    list.slice(0, count).forEach((pad, slot) => {
      if (!focused) {
        out[slot * 2] |= CONNECTED;
        out[slot * 2 + 1] = 0x80808080;
        return;
      }
      const map = layout(pad);
      let held = CONNECTED;
      for (const [action, bit] of Object.entries(PSX))
        if (active(pad, map[/** @type {Action} */ (action)], /** @type {Action} */ (action))) held |= bit;
      const [lx, ly, rx, ry] = (map.sticks || [0, 1, 2, 3]).map((i) => stickByte(pad.axes[i]));
      out[slot * 2] |= held;
      // a stick counts past half way only: a resting pad whose stick drifts must not hide the touch controls
      if (held !== CONNECTED || Math.abs(lx - 0x80) > 0x40 || Math.abs(ly - 0x80) > 0x40) {
        if (slot === 0) padInUse = true;
        api.onPadUsed?.();
      }
      if (slot > 0 || !touchStick) out[slot * 2 + 1] = lx | (ly << 8) | (rx << 16) | (ry << 24);
    });
    return out;
  }

  // Remap: ask for each action in turn, record the first button / axis / hat that moves.
  /** @type {Action[]} */
  const REMAP_ORDER = [
    'cross',
    'square',
    'circle',
    'triangle',
    'l1',
    'r1',
    'l2',
    'r2',
    'select',
    'start',
    'up',
    'down',
    'left',
    'right',
  ];
  /** @param {Gamepad} pad @param {(action: Action, step: number) => void} onStep @param {() => void} onDone */
  function remap(pad, onStep, onDone) {
    const rest = pad.axes.slice();
    /** @type {Layout} */
    const map = { sticks: layout(pad).sticks || STANDARD.sticks };
    let step = 0,
      waitRelease = true;
    remapping = true;
    /** @param {boolean} save */
    const finish = (save) => {
      remapping = false;
      if (save) {
        localStorage.setItem(`ctr-pad:${pad.id}`, JSON.stringify(map));
        savedLayouts.delete(pad.id);
      }
      onDone();
    };
    const tick = () => {
      if (!remapping) return;
      const p = navigator.getGamepads()[pad.index];
      if (!p) return finish(false);
      const pressed = p.buttons.findIndex((x) => x.pressed);
      const moved = p.axes.findIndex((v, i) => Math.abs(v - rest[i]) > 0.6);
      if (waitRelease) {
        if (pressed < 0 && moved < 0) waitRelease = false;
      } else if (pressed >= 0 || moved >= 0) {
        map[REMAP_ORDER[step]] =
          pressed >= 0
            ? `b${pressed}`
            : rest[moved] > 1.05
              ? `h${moved}` // a centered hat rests above 1
              : `a${moved}${p.axes[moved] > rest[moved] ? '+' : '-'}`;
        waitRelease = true;
        if (++step === REMAP_ORDER.length) return finish(true);
      }
      onStep(REMAP_ORDER[step], step);
      requestAnimationFrame(tick);
    };
    tick();
    return {
      cancel: () => finish(false),
      skip: () => {
        if (++step === REMAP_ORDER.length) finish(true);
      },
    };
  }
  /** @param {Gamepad} pad */
  const reset = (pad) => {
    localStorage.removeItem(`ctr-pad:${pad.id}`);
    savedLayouts.delete(pad.id);
  };
  // One entry for web/pad-profiles.js, from the player's saved layout.
  /** @param {Gamepad} pad */
  const profileText = (pad) =>
    `  // ${pad.id}. Checked: ${navigator.userAgent.match(/(Firefox|Chrome)\/\d+/)?.[0] ?? 'browser?'}\n` +
    `  '${usbId(pad.id)}': ${JSON.stringify({ name: pad.id.replace(/\s*\(.*\)\s*$/, ''), ...layout(pad) })},`;

  // inMenu: set by web/controls.js (an engine or page menu is open: menu keys)
  const api = {
    read,
    rumble,
    buzz,
    rumbleLevel: 0, // 0 = off, to 1: the room's "Rumble" settings (web/lobby.js)
    connected,
    family,
    source,
    remap,
    reset,
    profileText,
    REMAP_ORDER,
    KEYS,
    listenKeys,
    listenTouch,
    /** @type {(() => void) | null} */
    onChange: null,
    /** a gamepad button pressed or a stick pushed (every vblank while it lasts) @type {(() => void) | null} */
    onPadUsed: null,
    /** @type {(() => boolean) | null} */
    inMenu: null,
  };
  return api;
})();
