// Gamepads for the engine (src/web_input.c reads them once per frame through pads.read()).
// Browser Gamepad API → PSX buttons, by position: bottom face button = ✕ (accelerate).
// Layouts use the format of web/pad-profiles.js ("b1", "a6+", "h9").
const pads = (() => {
  const PSX = { select: 0x1, l3: 0x2, r3: 0x4, start: 0x8, up: 0x10, right: 0x20, down: 0x40, left: 0x80,
    l2: 0x100, r2: 0x200, l1: 0x400, r1: 0x800, triangle: 0x1000, circle: 0x2000, cross: 0x4000, square: 0x8000 };
  const CONNECTED = 0x80000000;

  // W3C "standard" layout: the browser already knows the pad.
  const STANDARD = { cross: 'b0', circle: 'b1', square: 'b2', triangle: 'b3', l1: 'b4', r1: 'b5', l2: 'b6', r2: 'b7',
    select: 'b8', start: 'b9', l3: 'b10', r3: 'b11', up: 'b12', down: 'b13', left: 'b14', right: 'b15', sticks: [0, 1, 2, 3] };

  // Chrome: "Name (Vendor: 20d6 Product: a713)", Firefox: "20d6-a713-Name"
  function usbId(id) {
    const m = id.match(/Vendor: ([0-9a-f]{4}) Product: ([0-9a-f]{4})/i) || id.match(/^([0-9a-f]{1,4})-([0-9a-f]{1,4})-/i);
    return m ? `${m[1].padStart(4, '0')}:${m[2].padStart(4, '0')}`.toLowerCase() : '';
  }
  // Button labels / icons to show: by name, then by vendor (054c Sony, 057e Nintendo)
  function family(pad) {
    const id = pad.id.toLowerCase(), vendor = usbId(pad.id).slice(0, 4);
    if (/switch|nsw|pro controller|joy-con/.test(id) || vendor === '057e') return 'switch';
    if (/dualshock|dualsense|playstation|wireless controller/.test(id) || vendor === '054c') return 'playstation';
    return 'xbox';
  }
  const profiles = () => (typeof PAD_PROFILES === 'object' ? PAD_PROFILES : {});
  const saved = (pad) => { try { return JSON.parse(localStorage.getItem('ctr-pad:' + pad.id)); } catch { return null; } };
  const source = (pad) => saved(pad) ? 'custom' : pad.mapping === 'standard' ? 'standard' : profiles()[usbId(pad.id)] ? 'profile' : 'guess';
  const layout = (pad) => saved(pad) || (pad.mapping === 'standard' ? STANDARD : profiles()[usbId(pad.id)]) || STANDARD;

  // DirectInput hat on one axis: -1 = up, then 8 steps of 2/7 clockwise; > 1 = centered.
  function hatDir(v) {
    if (v > 1.05 || v < -1.05) return null;
    const k = Math.round((v + 1) * 3.5) % 8;
    return { up: k === 7 || k <= 1, right: k >= 1 && k <= 3, down: k >= 3 && k <= 5, left: k >= 5 && k <= 7 };
  }
  function active(pad, src, action) {
    if (typeof src !== 'string') return false;
    const i = parseInt(src.slice(1), 10);
    if (src[0] === 'b') { const btn = pad.buttons[i]; return !!btn && (btn.pressed || btn.value > 0.5); }
    if (src[0] === 'a') return (pad.axes[i] ?? 0) * (src.endsWith('-') ? -1 : 1) > 0.5;
    if (src[0] === 'h') { const d = hatDir(pad.axes[i] ?? 9); return !!d && d[action]; }
    return false;
  }
  const DEADZONE = 0.15; // cheap sticks drift a little at rest
  // Worn or round-gated sticks stop short of ±1 (DualShock 4: -0.90 / +0.94), but the engine only steers fully
  // at 127 from the centre (VehPhysJoystick.c): count anything past 0.85 as fully pushed.
  const OUTER = 0.85;
  const stickByte = (v = 0) => Math.abs(v) < DEADZONE ? 0x80 : Math.max(0, Math.min(255, Math.round((v / OUTER + 1) * 127.5)));

  const connected = () => [...navigator.getGamepads()].filter((p) => p && p.connected);
  let remapping = false; // while remapping, the game gets no gamepad input
  let lastIds = '';

  // Called by the engine every frame: [held | CONNECTED, sticks] for each slot.
  function read(count) {
    const out = new Array(count * 2).fill(0);
    const list = connected();
    const ids = list.map((p) => p.id).join('|');
    if (ids !== lastIds) { lastIds = ids; api.onChange?.(); }
    if (remapping) return out;
    // Chromium gives gamepads to every visible window, not just the focused one: only the focused page drives
    // (the others see the pad connected but at rest, so the engine does not take it as unplugged)
    const focused = document.hasFocus();
    list.slice(0, count).forEach((pad, slot) => {
      if (!focused) { out[slot * 2] = CONNECTED; out[slot * 2 + 1] = 0x80808080; return; }
      const map = layout(pad);
      let held = CONNECTED;
      for (const [action, bit] of Object.entries(PSX)) if (active(pad, map[action], action)) held |= bit;
      const [lx, ly, rx, ry] = (map.sticks || STANDARD.sticks).map((i) => stickByte(pad.axes[i]));
      out[slot * 2] = held;
      out[slot * 2 + 1] = lx | (ly << 8) | (rx << 16) | (ry << 24);
    });
    return out;
  }

  // Remap: ask for each action in turn, record the first button / axis / hat that moves.
  const REMAP_ORDER = ['cross', 'square', 'circle', 'triangle', 'l1', 'r1', 'l2', 'r2', 'select', 'start', 'up', 'down', 'left', 'right'];
  function remap(pad, onStep, onDone) {
    const rest = pad.axes.slice();
    const map = { sticks: layout(pad).sticks || STANDARD.sticks };
    let step = 0, waitRelease = true;
    remapping = true;
    const finish = (save) => {
      remapping = false;
      if (save) localStorage.setItem('ctr-pad:' + pad.id, JSON.stringify(map));
      onDone();
    };
    const tick = () => {
      if (!remapping) return;
      const p = navigator.getGamepads()[pad.index];
      if (!p) return finish(false);
      const pressed = p.buttons.findIndex((x) => x.pressed);
      const moved = p.axes.findIndex((v, i) => Math.abs(v - rest[i]) > 0.6);
      if (waitRelease) { if (pressed < 0 && moved < 0) waitRelease = false; }
      else if (pressed >= 0 || moved >= 0) {
        map[REMAP_ORDER[step]] = pressed >= 0 ? `b${pressed}`
          : rest[moved] > 1.05 ? `h${moved}` // a centered hat rests above 1
          : `a${moved}${p.axes[moved] > rest[moved] ? '+' : '-'}`;
        waitRelease = true;
        if (++step === REMAP_ORDER.length) return finish(true);
      }
      onStep(REMAP_ORDER[step], step);
      requestAnimationFrame(tick);
    };
    tick();
    return { cancel: () => finish(false), skip: () => { if (++step === REMAP_ORDER.length) finish(true); } };
  }
  const reset = (pad) => localStorage.removeItem('ctr-pad:' + pad.id);
  // One entry for web/pad-profiles.js, from the player's saved layout.
  const profileText = (pad) => `  // ${pad.id}. Checked: ${navigator.userAgent.match(/(Firefox|Chrome)\/\d+/)?.[0] ?? 'browser?'}\n` +
    `  '${usbId(pad.id)}': ${JSON.stringify({ name: pad.id.replace(/\s*\(.*\)\s*$/, ''), ...layout(pad) })},`;

  const api = { read, connected, family, source, remap, reset, profileText, REMAP_ORDER, onChange: null };
  return api;
})();
