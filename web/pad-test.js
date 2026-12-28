// Gamepad test page (pad-test.html): raw Gamepad API viewer and report to add new pads.
// What the game should get for each index of the W3C "standard" layout (by position, not by label).
const STANDARD = [
  'bottom face → ✕ accelerate',
  'right face → ○ item',
  'left face → □ brake',
  'top face → △ back',
  'L/LB → L1',
  'R/RB → R1',
  'ZL/LT → L2',
  'ZR/RT → R2',
  'minus/back → Select',
  'plus/start → Start',
  'left stick click → L3',
  'right stick click → R3',
  'd-pad up',
  'd-pad down',
  'd-pad left',
  'd-pad right',
  'home',
];
/** @type {Record<number, { seen: Set<number>, down: Set<number>, min: number[], max: number[] }>} per gamepad index: seen buttons, axis min/max */
const state = {};
/** @type {string[]} press order */
const log = [];
/** @param {string} id */
const byId = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
/** pad names come from the device (USB descriptor): shown as text, not markup @param {string} s */
const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

function frame() {
  const pads = /** @type {Gamepad[]} */ ([...navigator.getGamepads()].filter(Boolean));
  const root = /** @type {HTMLElement} */ (byId('pads'));
  if (pads.length) root.innerHTML = '';
  for (const p of pads) {
    state[p.index] ??= { seen: new Set(), down: new Set(), min: [], max: [] };
    const s = state[p.index];
    const standard = p.mapping === 'standard';
    let html =
      `<div class="pad"><b>#${p.index} ${esc(p.id)}</b><br>mapping: ` +
      (standard
        ? '<span class="ok">standard</span> (browser knows this pad)'
        : `<span class="warn">"${esc(p.mapping)}"</span> (not standard: raw button order, the game needs a profile or a remap)`) +
      `<br>${p.buttons.length} buttons, ${p.axes.length} axes<div class="grid">`;
    p.buttons.forEach((b, i) => {
      const on = b.pressed || b.value > 0.5;
      if (on && !s.down.has(i)) {
        log.push(`pad ${p.index}  button ${i}${standard && STANDARD[i] ? `  (${STANDARD[i]})` : ''}`);
        s.seen.add(i);
      }
      on ? s.down.add(i) : s.down.delete(i);
      html +=
        `<div class="b ${on ? 'on' : s.seen.has(i) ? 'seen' : ''}">${i}${b.value && b.value < 1 ? ` ${b.value.toFixed(2)}` : ''}` +
        `${standard && STANDARD[i] ? `<br><small>${STANDARD[i]}</small>` : ''}</div>`;
    });
    html += '</div>';
    p.axes.forEach((a, i) => {
      s.min[i] = Math.min(s.min[i] ?? a, a);
      s.max[i] = Math.max(s.max[i] ?? a, a);
      html +=
        `<div class="axis">axis ${i} <span class="bar"><i data-left="${(a + 1) * 98}"></i></span> ${a.toFixed(2)}` +
        ` <small>(min ${s.min[i].toFixed(2)} max ${s.max[i].toFixed(2)})</small></div>`;
    });
    root.innerHTML += `${html}</div>`;
    // positions set through the DOM: the CSP allows no style attribute in markup (no 'unsafe-inline')
    for (const i of /** @type {NodeListOf<HTMLElement>} */ (root.querySelectorAll('i[data-left]')))
      i.style.left = `${i.dataset.left}px`;
  }
  byId('log').textContent = log.join('\n');
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

byId('copy').onclick = async () => {
  const pads = /** @type {Gamepad[]} */ ([...navigator.getGamepads()].filter(Boolean)).map((p) => ({
    id: p.id,
    mapping: p.mapping,
    buttons: p.buttons.length,
    axes: p.axes.length,
    axisRange: p.axes.map((_, i) => [state[p.index]?.min[i], state[p.index]?.max[i]].map((v) => +(v ?? 0).toFixed(2))),
  }));
  const report = JSON.stringify({ browser: navigator.userAgent, pads, presses: log }, null, 1);
  // no clipboard on plain http over the LAN
  await (navigator.clipboard?.writeText(report) ?? Promise.reject()).then(
    () => (byId('copied').textContent = 'Copied.'),
    () => prompt('Copy this report:', report),
  );
};
