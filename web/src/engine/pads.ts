// Read by src/web_input.c once per vblank (patch 009). The page reads the pads, not SDL: SDL only maps those the browser
// reports as "standard", and many are not (raw buttons, d-pad as a hat on one axis).
import { PAD_PROFILES } from './pad-profiles.ts';

export type Action =
  | 'select'
  | 'l3'
  | 'r3'
  | 'start'
  | 'up'
  | 'right'
  | 'down'
  | 'left'
  | 'l2'
  | 'r2'
  | 'l1'
  | 'r1'
  | 'triangle'
  | 'circle'
  | 'cross'
  | 'square';
/** Where each action comes from: "b1" button, "a6+" / "a6-" axis direction, "h9" hat axis; sticks = axes lx, ly, rx, ry. */
export type Layout = Partial<Record<Action, string>> & { sticks?: number[]; name?: string };
export type Family = 'switch' | 'playstation' | 'xbox';

export const pads = (() => {
  const PSX: Record<Action, number> = {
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
  const STANDARD: Layout = {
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
  function usbId(id: string) {
    const m =
      id.match(/Vendor: ([0-9a-f]{4}) Product: ([0-9a-f]{4})/i) || id.match(/^([0-9a-f]{1,4})-([0-9a-f]{1,4})-/i);
    return m ? `${m[1].padStart(4, '0')}:${m[2].padStart(4, '0')}`.toLowerCase() : '';
  }
  // Button labels / icons to show: by name, then by vendor (054c Sony, 057e Nintendo)
  function family(pad: Gamepad): Family {
    const id = pad.id.toLowerCase(),
      vendor = usbId(pad.id).slice(0, 4);
    if (/switch|nsw|pro controller|joy-con/.test(id) || vendor === '057e') return 'switch';
    if (/dualshock|dualsense|playstation|wireless controller/.test(id) || vendor === '054c') return 'playstation';
    return 'xbox';
  }
  const saved = (pad: Gamepad): Layout | null => {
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
  /** player remaps by pad id, read once (pads are read every vblank) */
  const savedLayouts: Map<string, Layout | null> = new Map();
  addEventListener('storage', () => savedLayouts.clear()); // remapped in another tab
  const source = (pad: Gamepad): 'custom' | 'standard' | 'profile' | 'guess' =>
    saved(pad) ? 'custom' : pad.mapping === 'standard' ? 'standard' : PAD_PROFILES[usbId(pad.id)] ? 'profile' : 'guess';
  // Layout order: the player's own remap (localStorage) → the browser's "standard" mapping → pad-profiles.ts by
  // vendor:product → a standard guess.
  const layout = (pad: Gamepad): Layout =>
    saved(pad) || (pad.mapping === 'standard' ? STANDARD : PAD_PROFILES[usbId(pad.id)]) || STANDARD;

  // DirectInput hat on one axis: -1 = up, then 8 steps of 2/7 clockwise; > 1 = centered.
  function hatDir(v: number) {
    if (v > 1.05 || v < -1.05) return null;
    const k = Math.round((v + 1) * 3.5) % 8;
    return { up: k === 7 || k <= 1, right: k >= 1 && k <= 3, down: k >= 3 && k <= 5, left: k >= 5 && k <= 7 };
  }
  function active(pad: Gamepad, src: string | undefined, action: Action) {
    if (typeof src !== 'string') return false;
    const i = parseInt(src.slice(1), 10);
    if (src[0] === 'b') {
      const btn = pad.buttons[i];
      return !!btn && (btn.pressed || btn.value > 0.5);
    }
    if (src[0] === 'a') return (pad.axes[i] ?? 0) * (src.endsWith('-') ? -1 : 1) > 0.5;
    if (src[0] === 'h') {
      const d = hatDir(pad.axes[i] ?? 9);
      return !!d && !!d[action as 'up' | 'right' | 'down' | 'left'];
    }
    return false;
  }
  const DEADZONE = 0.15; // cheap sticks drift a little at rest
  // Worn or round-gated sticks stop short of ±1 (DualShock 4: -0.90 / +0.94), but the engine only steers fully
  // at 127 from the centre (VehPhysJoystick.c): count anything past 0.85 as fully pushed.
  const OUTER = 0.85;
  const stickByte = (v = 0) =>
    Math.abs(v) < DEADZONE ? 0x80 : Math.max(0, Math.min(255, Math.round((v / OUTER + 1) * 127.5)));

  // Two layouts: race and menus. Brake is down, not ◻: ◻ only brakes, down also reverses.
  // No Tab (must move the focus out) nor Ctrl (Ctrl+W closes the tab, a page can't prevent it).
  const KEYS: Record<'race' | 'menu', Partial<Record<Action, string[]>>> = {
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
  /** codes held on the game screen */
  const keysDown: Set<string> = new Set();
  const stale: Set<string> = new Set(); // held when the layout changed: ignored until released (Enter that paused must not confirm)
  let keyMode = 'race';
  function listenKeys(el: HTMLElement) {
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
      if (codes.some((k) => keysDown.has(k) && !stale.has(k))) bits |= PSX[action as Action];
    return bits;
  }

  // A finger holds the buttons under it and can slide between them. Drift keeps R1 wherever it goes; out of its circle adds L1.
  /** pointer -> actions held */
  const touchHeld: Map<number, Set<Action>> = new Map();
  let touchStick: { id: number; x0: number; y0: number; x: number; y: number } | null = null;
  const STICK_RADIUS = 42; // CSS px from the centre for a full push
  const REACH = 1.1; // button hit radius, in button radii
  function listenTouch(root: HTMLElement) {
    const capture = (e: PointerEvent) => {
      try {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        /* synthetic event */
      }
    };
    const buttons = [...root.querySelectorAll('[data-action]')] as HTMLElement[];
    const drift = root.querySelector('#touch-drift') as HTMLElement;
    const driftKnob = drift.querySelector('.knob') as HTMLElement;
    /** the finger drifting */
    let drifter: number | null = null;
    /** offset from its centre, radius */
    const offset = (b: HTMLElement, x: number, y: number): [number, number, number] => {
      const r = b.getBoundingClientRect();
      return [x - r.left - r.width / 2, y - r.top - r.height / 2, b.offsetWidth / 2];
    };
    const under = (x: number, y: number): Set<Action> =>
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
          .map((b) => b.dataset.action as Action),
      );
    const refresh = () => {
      const held = new Set([...touchHeld.values()].flatMap((a) => [...a]));
      for (const b of buttons) b.classList.toggle('down', held.has(b.dataset.action as Action));
      root.classList.toggle('drifting', drifter !== null);
    };
    const press = (e: PointerEvent) => {
      const before = touchHeld.get(e.pointerId);
      let now = under(e.clientX, e.clientY);
      if (drifter === null && now.has('r1')) drifter = e.pointerId;
      if (drifter === e.pointerId) {
        const [dx, dy, radius] = offset(drift, e.clientX, e.clientY),
          len = Math.hypot(dx, dy),
          out = len > radius;
        now = new Set(['r1', ...(out ? ['l1'] : []), ...(now.has('circle') ? ['circle'] : [])] as Action[]);
        const k = Math.min(1, (radius * 0.7) / (len || 1));
        driftKnob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
        drift.classList.toggle('boost', out);
      }
      if ([...now].some((a) => !before?.has(a))) navigator.vibrate?.(12); // a tick under the thumb for each new button (each boost too)
      touchHeld.set(e.pointerId, now);
      refresh();
    };
    root.addEventListener('pointerdown', (e) => {
      if ((e.target as Element).closest('#touch-steer')) return;
      e.preventDefault();
      capture(e);
      press(e);
    });
    root.addEventListener('pointermove', (e) => {
      if (touchHeld.has(e.pointerId)) press(e);
    });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'])
      root.addEventListener(t, (e) => {
        const id = (e as PointerEvent).pointerId;
        if (!touchHeld.delete(id)) return;
        if (drifter === id) {
          drifter = null;
          drift.classList.remove('boost');
          driftKnob.style.transform = '';
        }
        refresh();
      });
    const zone = root.querySelector('#touch-steer') as HTMLElement;
    const knob = zone.querySelector('.knob') as HTMLElement;
    const base = zone.querySelector('.base') as HTMLElement;
    const place = (x: number, y: number) => {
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
        if (touchStick?.id !== (e as PointerEvent).pointerId) return;
        touchStick = null;
        zone.classList.remove('active');
        knob.style.transform = '';
      });
  }
  function touchStickXY(): [number, number] {
    if (!touchStick) return [0, 0];
    const dx = touchStick.x - touchStick.x0,
      dy = touchStick.y - touchStick.y0,
      len = Math.hypot(dx, dy);
    const k = len > STICK_RADIUS ? STICK_RADIUS / len : 1;
    return [(dx * k) / STICK_RADIUS, (dy * k) / STICK_RADIUS];
  }
  // The stick steers and accelerates, never brakes (too easy by mistake). In menus it is the d-pad.
  function touchPad(): [number, number] {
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

  const connected = () => [...navigator.getGamepads()].filter((p) => p?.connected) as Gamepad[];
  let remapping = false; // while remapping, the game gets no gamepad input
  let lastIds = '';

  let padInUse = false; // the first pad was used after the keyboard and the touch controls: it gets the rumble
  let rumbling = false;
  // One effect on the first pad's motors: small (0 = off), big (0-255). Each effect replaces the one before.
  // No vibrationActuator (Firefox, iPhone): no rumble.
  function buzz(small: number, big: number) {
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
  function rumble(small: number, big: number) {
    const on = (small > 0 || big > 0) && api.rumbleLevel > 0 && padInUse && document.hasFocus();
    if (on) buzz(small, big);
    else if (rumbling)
      connected()[0]
        ?.vibrationActuator?.reset?.()
        .catch(() => {});
    rumbling = on;
  }

  // Called by the engine every vblank (src/web_input.c): [held | CONNECTED, sticks] for each slot.
  function read(count: number): number[] {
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
        if (active(pad, map[action as Action], action as Action)) held |= bit;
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
  const REMAP_ORDER: Action[] = [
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
  function remap(pad: Gamepad, onStep: (action: Action, step: number) => void, onDone: () => void) {
    const rest = pad.axes.slice();
    const map: Layout = { sticks: layout(pad).sticks || STANDARD.sticks };
    let step = 0,
      waitRelease = true;
    remapping = true;
    const finish = (save: boolean) => {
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
  const reset = (pad: Gamepad) => {
    localStorage.removeItem(`ctr-pad:${pad.id}`);
    savedLayouts.delete(pad.id);
  };
  // One entry for pad-profiles.ts, from the player's saved layout.
  const profileText = (pad: Gamepad) =>
    `  // ${pad.id}. Checked: ${navigator.userAgent.match(/(Firefox|Chrome)\/\d+/)?.[0] ?? 'browser?'}\n` +
    `  '${usbId(pad.id)}': ${JSON.stringify({ name: pad.id.replace(/\s*\(.*\)\s*$/, ''), ...layout(pad) })},`;

  const api = {
    read,
    rumble,
    buzz,
    rumbleLevel: 0, // 0 = off, to 1: the room's "Rumble" settings (stores/prefs.ts)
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
    onChange: null as (() => void) | null,
    /** a gamepad button pressed or a stick pushed (every vblank while it lasts) */
    onPadUsed: null as (() => void) | null,
    inMenu: null as (() => boolean) | null,
  };
  return api;
})();
