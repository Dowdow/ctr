// Online test: two browser pages (host A "Ann", guest B "Bob") in one room race in lockstep. Writes <out>/net.log
// (every page's console + "[test] ..." lines) and screenshots net-{a,b}-NN.png.
// Usage: TEST=net-web [HUMANS=n] [CHARS=...] [TRACK=n] [CHEATS=1] [BOTS=...] [FINISH=1|full|gone|timeout] [LAPS=n] [LATENCY=ms[,jitter]]
//   scripts/smoke-web.sh [seconds]   (runs: node net-web.mjs <url> <path to ctr-u.bin> <seconds> <output dir>)
// The server must run with CTR_TEST_MODE=1 (smoke-web.sh does): the page switches below change the simulation, so
// the server only lets pages use them in test mode (sent in "start").
//   ?trace         per-frame snapshot of the simulation (net.traces, TRACE_FIELDS in web/src/engine/net.ts), compared at the end
//   ?testitems     every human gets an item every 150 game frames (~5 s), the same on every page
//   ?testfinish=N  the last N humans (in driver order) start on their last lap past the start line; end timeout 10 s
//   ?scale=1       original resolution: this test measures the lockstep, not the software renderer (SwiftShader)
//   ?testdrive     the engine drives this page's pad along the bots' path (hops, powerslides, items)
// FINISH=full: a whole race driven that way (LAPS, default 3): the only run with real laps, falls and drifts for minutes.
// Default run (no HUMANS, CHEATS, LATENCY): the guest races solo first, on another track than the online race. After the race starts: B reverses (engine flag), both accelerate, B fires items; then B opens and closes
// the online menu, B's tab is hidden then shown, B drops its connection (its kart becomes a bot on A), A quits.
// HUMANS=n (2-8): n-2 ghost players (WebSocket only, neutral inputs) join between the two pages, so the guest page
// is driver n-1 (driver IDs 4..7 hit the engine's 4-player tables). CHARS: each human's character in driver order.
// BOTS=a,b,...: these characters as bots, in order (BOTS=none: no bots).
// CHEATS=1: every cheat on and extreme bots. FINISH: end of race runs, see `finish` below.
// Lockstep is checked by the 30-frame hash (console "[net] in sync" / "[net] DESYNC") and by the trace comparison.

import fs from 'node:fs';
import { chromium } from 'playwright';
import { pageGlobals } from './page-globals.mjs';

const [url, bin, secs = '40', out = '/out'] = process.argv.slice(2);
const gl =
  process.env.CHROME_GL === 'gl'
    ? ['--use-angle=gl', '--enable-gpu', '--ignore-gpu-blocklist']
    : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const browser = await chromium.launch({
  args: [
    '--use-gl=angle',
    ...gl,
    '--js-flags=--max-old-space-size=4096',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
  ],
});
const log = [];
// keep the console of a page that crashes (end of race bug): the log is written even when the test throws
process.on('exit', () => fs.writeFileSync(`${out}/net.log`, log.join('\n')));
async function player(name, code, played = false) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 960 } });
  await pageGlobals(context);
  const page = await context.newPage();
  page.on('console', (m) => log.push(`[${name}] [${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => log.push(`[${name}] [pageerror] ${e.message}\n${e.stack}`));
  page.on('crash', () => log.push(`[${name}] [crash] page crashed`));
  // per-frame simulation snapshots compared at the end; humans get an item every 150 frames (same on both pages)
  // FINISH=1|gone|timeout: the last humans start on their last lap and finish at their first line crossing:
  // the last 2 for FINISH=1 (the host too with HUMANS=2), only the guest otherwise (the idle host must not finish)
  const fin = process.env.FINISH;
  // scale=1: this test measures the lockstep's speed, and software rendering (SwiftShader) slows down at higher resolutions
  await page.goto(
    `${url}?scale=1&trace&testitems${fin === 'full' ? '&testdrive' : fin ? `&testfinish=${fin === '1' ? 2 : 1}` : ''}`,
  );
  await page.setInputFiles('#disc', bin);
  await page.waitForFunction(() => !$('start').disabled, null, { timeout: 60000 });
  await page.click('#start');
  await page.waitForSelector('#lobby:not([hidden])', { timeout: 90000 });
  // the engine's rumble for this page's player (no gamepad here: only what the engine sends is checked)
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.rumbles = 0;
    pads.rumble = (small, big) => {
      if (small || big) w.rumbles++;
    };
  });
  // typed key by key: checks SDL does not swallow keyboard input outside the canvas
  await page.locator('#name').pressSequentially(name);
  if (played) await soloFirst(page);
  if (code) {
    await page.click('#show-join');
    await page.locator('#code').pressSequentially(code);
    await page.click('#join');
  } else await page.click('#host');
  await page.waitForSelector('#room:not([hidden])', { timeout: 20000 });
  return page;
}
// A solo race left from the engine's pause menu, before going online: the other page's engine never raced, and nothing
// of what each one did before may show in the online race.
async function soloFirst(page) {
  await page.click('#solo');
  await page.click('#go');
  await page.waitForSelector('#lobby', { state: 'hidden', timeout: 20000 });
  await page.waitForSelector('#loading', { state: 'hidden', timeout: 60000 });
  await page.waitForTimeout(4000); // racing: karts, items and particles use the engine's memory
  // Pause, up twice from "Resume" to "Quit" (wraps), then up from "No" to "Yes"
  for (const key of ['Escape', 'ArrowUp', 'ArrowUp', 'Enter', 'ArrowUp', 'Enter']) {
    await page.keyboard.down(key);
    await page.waitForTimeout(250);
    await page.keyboard.up(key);
    await page.waitForTimeout(400);
  }
  await page.waitForSelector('#lobby:not([hidden]) #home:not([hidden])', { timeout: 60000 });
  log.push('[test] the guest raced solo first: OK');
}
const humans = Number(process.env.HUMANS) || 2;
// the plain run: checks that do not depend on the number of players, cheats or latency are made there only
const plain = humans === 2 && !process.env.CHEATS && !process.env.LATENCY && !process.env.FINISH;
const B = humans - 1; // the guest page's driver ID
// CHARS: character of each human in driver order (A, ghosts, B); by default outside driver 0's pack (12 + base 0-6)
const chars = (process.env.CHARS || '12,8,9,10,11,14,7,13').split(',').map(Number);
async function pick(page, c) {
  await page.click(`#characters button:nth-child(${c + 1})`);
  await page.waitForSelector(`#characters button:nth-child(${c + 1}).mine`, { timeout: 10000 });
}
// A ghost answers every relayed input frame with a neutral one and goes back to the room when the others do.
function ghost(code, i) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(
      `${url.replace(/^http/, 'ws').replace(/\/?$/, '')}/ws?room=${code}&name=Ghost${i}&v=${ghostBuild}`,
    );
    ws.binaryType = 'arraybuffer';
    let lastSent = 0,
      slot;
    ws.onmessage = (e) => {
      if (typeof e.data !== 'string') {
        const f = new DataView(e.data).getUint32(1, true);
        for (; lastSent < f; ) {
          const out = new DataView(new ArrayBuffer(12));
          out.setUint32(0, ++lastSent, true);
          out.setUint32(4, 0, true);
          out.setUint32(8, 0x8080, true);
          ws.send(out.buffer);
        }
        return;
      }
      const m = JSON.parse(e.data);
      if (m.t === 'welcome') {
        slot = m.slot;
        ws.send(JSON.stringify({ t: 'pick', character: chars[i] }));
        resolve(ws);
      } else if (m.t === 'start') lastSent = (m.delay ?? 3) - 1;
      else if (
        m.t === 'room' &&
        m.players.some((p) => p.inLobby && p.slot !== slot) &&
        m.players.some((p) => !p.inLobby && p.slot === slot)
      )
        ws.send(JSON.stringify({ t: 'lobby' }));
      else if (m.t === 'error') reject(new Error(m.message));
    };
    ws.onerror = reject;
  });
}
const a = await player('Ann');
await pick(a, chars[0]);
const code = await a.textContent('#room-code');
log.push(`[info] room ${code}, typed name: ${await a.inputValue('#name')}`);
const ghostBuild = await a.getAttribute('meta[name=build]', 'content');
const ghosts = [];
for (let i = 1; i < B; i++) ghosts.push(await ghost(code, i));
const b = await player('Bob', code, plain);
await pick(b, chars[B]);
// the name is remembered (localStorage): a new tab of the same browser has it prefilled
const again = await a.context().newPage();
await again.goto(url);
log.push(`[test] name remembered: ${(await again.inputValue('#name')) === 'Ann' ? 'OK' : 'FAILED'}`);
await again.close();
await a.waitForFunction((n) => document.querySelectorAll('#characters .player').length === n, humans, {
  timeout: 20000,
});
// host changes the track (TRACK=n, default Coco Park; plain run: Blizzard Bluff, for its snowballs): guests must follow
// FINISH=1 runs a cup (Wumpa Cup: Crash Cove, then Tiger Temple)
const track = process.env.FINISH === '1' ? '3' : process.env.TRACK || (plain ? '2' : '14');
if (process.env.FINISH === '1') await a.selectOption('#mode', '1');
else
  await a.evaluate((t) => {
    const s = $('track');
    s.value = t;
    s.dispatchEvent(new Event('change'));
  }, track); // hidden behind the carousel
await b.waitForFunction((t) => $('track').value === t, track, { timeout: 5000 });
if (process.env.LAPS) await a.selectOption('#laps', process.env.LAPS);
log.push('[test] guest sees the host track: OK');
// CHEATS=1: every cheat on (infinite bombs as the starting item) and extreme bots: the race must stay in sync
if (process.env.CHEATS) {
  await a.selectOption('#item', '4194304');
  for (const box of await a.$$('#cheats input')) await box.check();
  await a.selectOption('#difficulty', '3');
  await b.waitForFunction(
    () =>
      $('difficulty').value === '3' &&
      /** @type {HTMLInputElement[]} */ ([...document.querySelectorAll('#cheats input')]).every((i) => i.checked),
    null,
    { timeout: 5000 },
  );
  log.push('[test] guest sees the host cheats: OK');
}
if (process.env.BOTS) {
  const wanted = process.env.BOTS === 'none' ? [] : process.env.BOTS.split(',').map(Number);
  await a.selectOption('#bot-mode', wanted.length ? '2' : '1');
  if (wanted.length) {
    for (const box of await a.$$('#bots [aria-pressed=true]')) await box.click();
    for (const c of wanted) await a.click(`#bots button:nth-child(${c + 1})`);
  }
  await b.waitForFunction((n) => document.querySelectorAll('#bots [aria-pressed=true]').length === n, wanted.length);
  log.push('[test] guest sees the bots: OK');
}
log.push(`[info] ${humans} players in the room, guest page is driver ${B}`);
await a.screenshot({ path: `${out}/net-lobby.png` });
await b.evaluate(() => {
  /** @type {any} */ (window).rumbles = 0; // the solo race's
});
await a.click('#go');
await Promise.all([a, b].map((p) => p.waitForSelector('#lobby', { state: 'hidden', timeout: 20000 })));
log.push('[test] race started on both pages: OK');
const switches = await b.evaluate(() => [net.testItems, net.testFinish]);
const wantFinish = process.env.FINISH && process.env.FINISH !== 'full' ? (process.env.FINISH === '1' ? 2 : 1) : 0;
if (process.env.BOTS) {
  await Promise.all([a, b].map((p) => p.waitForSelector('#loading', { state: 'hidden', timeout: 90000 })));
  const karts = Math.min(8, humans + (process.env.BOTS === 'none' ? 0 : process.env.BOTS.split(',').length));
  const seen = ['Ann', 'Bob'].filter((n) =>
    log.some((l) => l.startsWith(`[${n}]`) && l.includes(`[net] ${karts} karts`)),
  );
  log.push(`[test] ${karts} karts on both pages: ${seen.length === 2 ? 'OK' : 'WRONG'}`);
}
log.push(
  `[test] test switches: items ${switches[0]}, finish ${switches[1]}${switches[0] && switches[1] === wantFinish ? ' OK' : ' WRONG'}`,
);
await a.waitForTimeout(8000); // loading + flyover
// FINISH=1: the guest finishes first, the host only drives from then on (the race must wait for it);
// FINISH=gone: the host never drives and leaves once the guest has finished (it no longer counts);
// FINISH=timeout: the host never drives, the race ends when the time is up (10 s in tests instead of 60)
const finish = process.env.FINISH;
if (!finish) {
  // ↓ (down: brakes, then reverses) puts the engine in reverse (ACTION_REVERSING_ENGINE = 0x20000), from a standstill
  // after the countdown (kartState KS_NORMAL = 0). Not measured by position: the bots behind push the kart at the start.
  const last = () => b.evaluate(() => Math.max(-1, ...net.traces.keys()));
  await b.waitForFunction(
    () => {
      const f = Math.max(-1, ...net.traces.keys());
      return f > 100 && net.traces.get(f)[TRACE_FIELDS.indexOf(`driver${net.race.me}.kartState`)] === 0;
    },
    null,
    { timeout: 20000, polling: 100 },
  );
  const f0 = await last();
  // held for 90 game frames, not a wall-clock time: with LATENCY the frame rate dips and 3 s once gave only 30 frames
  await b.keyboard.down('ArrowDown');
  await b.waitForFunction((f0) => Math.max(-1, ...net.traces.keys()) >= f0 + 90, f0, { timeout: 20000, polling: 100 });
  await b.keyboard.up('ArrowDown');
  const reversing = await b.evaluate(
    (f0) =>
      [...net.traces].filter(([f, v]) => f > f0 && v[TRACE_FIELDS.indexOf(`driver${net.race.me}.actions`)] & 0x20000)
        .length,
    f0,
  );
  log.push(
    `[test] reverse: ${reversing > 30 ? 'OK' : 'FAILED'} (reversing during ${reversing} of ${(await last()) - f0} frames)`,
  );
}
if (finish !== 'full') await b.keyboard.down('ArrowUp');
const guestFinished = () =>
  b.waitForFunction(
    (B) => [...net.traces.values()].some((v) => v[TRACE_FIELDS.indexOf(`driver${B}.actions`)] & 0x2000000),
    B,
    { timeout: 60000, polling: 250 },
  );
let hostLeftAt; // last frame the host sent before leaving: after it the host races alone, its traces diverge
if (finish === 'gone') {
  // the host leaves 1 s after the guest finished (before the 10 s timeout)
  guestFinished()
    .then(() => a.waitForTimeout(1000))
    .then(() =>
      a.evaluate(() => {
        const f = net.lastSent;
        // as if its engine crashed on a wasm trap (web/src/engine/module.ts): the page must leave the room by itself
        dispatchEvent(new ErrorEvent('error', { error: new WebAssembly.RuntimeError('test') }));
        return f;
      }),
    )
    .then((f) => {
      hostLeftAt = f;
      log.push(`[info] host left at frame ${f}`);
    })
    .catch(() => {});
} else if (finish === 'timeout') {
  /* host stays still */
} else if (finish === 'full') {
  /* both drive themselves */
} else if (finish)
  guestFinished()
    .then(() => a.keyboard.down('ArrowUp'))
    .catch(() => {});
else await a.keyboard.down('ArrowUp');
// the guest uses its items (X) twice a second: desyncs were reported when a guest fires items
const fire = setInterval(() => finish !== 'full' && b.keyboard.press('x').catch(() => {}), 500);
for (let t = 5; t <= Number(secs); t += 5) {
  await a.waitForTimeout(5000);
  if (finish === '1' && (await a.isVisible('#room'))) break; // the cup's next race would start by itself: check this one now
  if (finish && (await b.isVisible('#room'))) break; // race over: nothing more to see
  await a.screenshot({ path: `${out}/net-a-${String(t).padStart(2, '0')}.png` });
  await b.screenshot({ path: `${out}/net-b-${String(t).padStart(2, '0')}.png` });
}
clearInterval(fire);
// counter over the game: frame rate and, online, the round trip to the server (2× LATENCY with LATENCY=ms)
const stats = await Promise.all([a, b].map((p) => p.textContent('#stats')));
// only while racing: the end of race runs (FINISH) are back in the room by now, a host that left has no ping
if (!finish)
  log.push(
    `[test] stats A "${stats[0]}", B "${stats[1]}": ${stats.every((s) => /^\d+ fps · ping \d+ ms$/.test(s)) ? 'OK' : 'FAILED'}`,
  );
// compare the snapshots of both players: first frame and fields that differ
const bTraces = (await b.evaluate(() => [...net.traces].map(([f, v]) => ({ f, v: [...v] })))).filter(
  ({ f }) => hostLeftAt === undefined || f <= hostLeftAt - 15,
); // 15 = max input delay
const diff = await a.evaluate((t) => net.traceDiff(new Map(t.map(({ f, v }) => [f, Uint32Array.from(v)]))), bTraces);
// frames both pages have a snapshot of; 0 when the fields are out of step with src/web_trace.c: nothing was compared
const compared = (t) =>
  a.evaluate(
    (frames) =>
      net.traces.values().next().value?.length === TRACE_FIELDS.length
        ? frames.filter((f) => net.traces.has(f)).length
        : 0,
    t.map(({ f }) => f),
  );
const common = await compared(bTraces);
log.push(`[test] frames compared: ${common}${common >= 200 ? ' OK' : ' FAILED'}`);
const heldItems = await b.evaluate(
  () => [...net.traces.values()].filter((v) => v[TRACE_FIELDS.indexOf(`driver${net.race.me}.numItems`)] > 0).length,
);
log.push(
  `[test] traces: ${bTraces.length} frames, guest held an item during ${heldItems} frames${heldItems > 100 ? ' OK' : ' FAILED'}`,
);
// the guest is not driver 0: its rumble must still reach its first pad
const rumbles = await b.evaluate(() => /** @type {any} */ (window).rumbles);
if (!finish) log.push(`[test] guest rumble: ${rumbles} frames${rumbles > 0 ? ' OK' : ' FAILED'}`);
// frame at which each human finished (ACTION_RACE_FINISHED = 0x2000000) and the race ended (END_OF_RACE = 0x200000),
// from the guest's traces
log.push(
  `[info] finished: ${await b.evaluate((B) => {
    const first = (field, bit) => [...net.traces].find(([, v]) => v[TRACE_FIELDS.indexOf(field)] & bit)?.[0] ?? 'no';
    return `driver0 ${first('driver0.actions', 0x2000000)}, driver${B} ${first(`driver${B}.actions`, 0x2000000)}, race end ${first('gameMode1', 0x200000)}`;
  }, B)}`,
);
if (finish) {
  // the race waits for the host, but no longer than the time limit (300 frames in tests), nor for a host who left
  const [guest, end] = await b.evaluate((B) => {
    const first = (field, bit) => [...net.traces].find(([, v]) => v[TRACE_FIELDS.indexOf(field)] & bit)?.[0] ?? -1;
    return [first(`driver${B}.actions`, 0x2000000), first('gameMode1', 0x200000)];
  }, B);
  const wait = end - guest;
  const right =
    finish === 'full'
      ? wait >= 0
      : finish === '1'
        ? wait >= 20 && wait < 300
        : finish === 'gone'
          ? hostLeftAt !== undefined && wait < 200
          : wait >= 300 && wait <= 310;
  log.push(`[test] race end ${wait} frames after the guest: ${guest > 0 && end > 0 && right ? 'OK' : 'FAILED'}`);
}
if (process.env.CHEATS) {
  // Max Wumpa: every kart, bots included, has 99 fruit from the start (read from the guest's traces)
  const wumpa = await b.evaluate(() => {
    const v = net.traces.get(Math.max(...net.traces.keys()));
    return Array.from({ length: 8 }, (_, d) => v[TRACE_FIELDS.indexOf(`driver${d}.wumpa`)]);
  });
  log.push(`[test] cheats applied: ${wumpa.every((w) => w === 99) ? 'OK' : `FAILED (wumpa ${wumpa})`}`);
}
log.push(
  diff.length
    ? `[test] TRACE DIFF (first frame per field): ${diff
        .slice(0, 15)
        .map((d) => `${d.field}@${d.frame} (${d.mine} vs ${d.theirs})`)
        .join(', ')}`
    : '[test] traces identical: OK',
);
if (finish === 'gone') {
  // the host left: the guest's race ends without it and the guest goes back to the room
  await b.waitForSelector('#room:not([hidden])', { timeout: 60000 });
  log.push('[test] guest back in the room alone: OK');
  await b.screenshot({ path: `${out}/net-b-room.png` });
  await browser.close();
  process.exit(0); // the log is written on exit (also closes the ghosts' sockets)
}
if (finish) {
  // end of race: both pages go back to the room together, then the host starts another race
  await Promise.all([a, b].map((p) => p.waitForSelector('#room:not([hidden])', { timeout: 60000 })));
  await Promise.all([a, b].map((p) => p.keyboard.up('ArrowUp')));
  log.push('[test] both back in the room: OK');
  if (finish === 'full') {
    await browser.close();
    process.exit(0); // nothing more to check than the other end of race runs
  }
  // the main menu runs behind the lobby (src/web_race.c): its music plays, and the mute button silences it
  // (the engine's volumes, CD audio included); the last race's engine voices must be gone
  const peak = () =>
    a.evaluate(async () => {
      const S = Module.SDL3,
        an = S.audioContext.createAnalyser();
      S.audio_playback.scriptProcessorNode.connect(an);
      const buf = new Float32Array(an.fftSize);
      let max = 0;
      for (let i = 0; i < 10; i++) {
        await new Promise((r) => setTimeout(r, 100));
        an.getFloatTimeDomainData(buf);
        for (const v of buf) max = Math.max(max, Math.abs(v));
      }
      return max;
    });
  const music = await peak();
  await a.click('#mute');
  await a.waitForTimeout(300);
  const muted = await peak();
  await a.click('#mute');
  log.push(
    `[test] lobby sound: music ${music.toFixed(3)}, muted ${muted.toFixed(3)}${music > 0.01 && muted < 0.005 ? ' OK' : ' FAILED'}`,
  );
  await a.screenshot({ path: `${out}/net-a-room.png` });
  if (finish === '1') {
    // cup standings: the same on both pages, then the second race starts by itself (countdown) on the cup's next track
    await a.waitForSelector('#standings:not([hidden]) li', { timeout: 10000 });
    const standings = await Promise.all(
      [a, b].map((p) =>
        p.evaluate(() => [...document.querySelectorAll('#standings li')].map((li) => li.textContent).join(' | ')),
      ),
    );
    const next = await b.evaluate(() => $('track').value);
    const total = standings[0].match(/\d+(?= \||$)/g).reduce((x, y) => x + Number(y), 0);
    const points = process.env.BOTS === 'none' && humans === 2 ? 9 + 6 : 9 + 6 + 3 + 1; // one race, 2 karts or at least 4
    log.push(
      `[test] cup standings ${standings[0] === standings[1] && total === points ? 'OK' : `WRONG (${total} points)`}: ${standings[0]}; next track ${next === '4' ? 'OK' : `WRONG (${next})`}`,
    );
    await Promise.all([a, b].map((p) => p.waitForSelector('#lobby', { state: 'hidden', timeout: 30000 })));
    log.push('[test] second race started on both pages (cup countdown): OK');
  } else {
    await a.waitForFunction(() => !$('go').disabled, null, { timeout: 10000 });
    await a.click('#go');
    await Promise.all([a, b].map((p) => p.waitForSelector('#lobby', { state: 'hidden', timeout: 20000 })));
    log.push('[test] second race started on both pages: OK');
  }
  await a.waitForTimeout(12000);
  await Promise.all([a, b].map((p) => p.keyboard.down('ArrowUp'))); // drive, or the race only ends if bots push us
  await a.screenshot({ path: `${out}/net-a-race2.png` });
  await b.screenshot({ path: `${out}/net-b-race2.png` });
  // the second race starts after the main menu ran behind the room (src/web_race.c): its traces must match too
  await b
    .waitForFunction(() => Math.max(-1, ...net.traces.keys()) >= 450, null, { timeout: 40000, polling: 250 })
    .catch(() => {});
  const t2 = await b.evaluate(() => [...net.traces].map(([f, v]) => ({ f, v: [...v] })));
  const common2 = await compared(t2);
  log.push(`[test] race 2 frames compared: ${common2}${common2 >= 400 ? ' OK' : ' FAILED'}`);
  const diff2 = await a.evaluate((t) => net.traceDiff(new Map(t.map(({ f, v }) => [f, Uint32Array.from(v)]))), t2);
  log.push(
    diff2.length
      ? `[test] TRACE DIFF race 2 (first frame per field): ${diff2
          .slice(0, 15)
          .map((d) => `${d.field}@${d.frame} (${d.mine} vs ${d.theirs})`)
          .join(', ')}`
      : `[test] race 2 traces identical: OK (${t2.length} frames)`,
  );
  // ?testfinish applies to every race of the page: this one ends by itself too (the humans start on their last lap),
  // so the checks below (they need a running race) are left to the default run
  await Promise.all([a, b].map((p) => p.waitForSelector('#room:not([hidden])', { timeout: 60000 })));
  log.push('[test] second race over, both back in the room: OK');
  await browser.close();
  process.exit(0); // the log is written on exit (also closes the ghosts' sockets)
}
// a key held across an engine frame (32 ms, ~125 ms with LATENCY=150): a plain press can fall between two frames
const tap = async (p, key) => {
  await p.keyboard.down(key);
  await p.waitForTimeout(250);
  await p.keyboard.up(key);
  await p.waitForTimeout(100);
};
const frames = () => Promise.all([a, b].map((p) => p.evaluate(() => net.lastSent)));
// online menu: START (Enter) opens the page's menu on B only, the race goes on, START closes it
await tap(b, 'Enter');
const menuOpen = await b.isVisible('#pause');
const openAt = await frames();
await a.waitForTimeout(2000);
const openLater = await frames();
await tap(b, 'Enter');
log.push(
  `[test] menu: ${menuOpen && !(await a.isVisible('#pause')) && openLater[0] > openAt[0] && openLater[1] > openAt[1] && !(await b.isVisible('#pause')) ? 'OK' : 'FAILED'} ` +
    `(B open ${menuOpen}, frames A ${openAt[0]}→${openLater[0]}, B ${openAt[1]}→${openLater[1]})`,
);
if (plain) {
  // hidden tab: browsers run timers at most once a second there, which would slow the whole lockstep race down.
  // Simulated on B (headless pages are never hidden): document.hidden + setTimeout clamped to 1 s while hidden.
  await b.evaluate(() => {
    let hidden = false;
    Object.defineProperty(document, 'hidden', { get: () => hidden });
    Object.defineProperty(document, 'visibilityState', { get: () => (hidden ? 'hidden' : 'visible') });
    const w = /** @type {any} */ (window);
    const st = w.setTimeout;
    w.setTimeout = (f, d, ...args) => st(f, hidden ? Math.max(d || 0, 1000) : d, ...args);
    w.testHide = (h) => {
      hidden = h;
      document.dispatchEvent(new Event('visibilitychange'));
    };
    w.realHiddenRace = net.hiddenRace;
  });
  const fps = async (ms) => {
    const s0 = await frames();
    await a.waitForTimeout(ms);
    const s1 = await frames();
    return [s1[0] - s0[0], s1[1] - s0[1]].map((n) => Math.round((n * 1000) / ms));
  };
  const visible = await fps(2000);
  await b.evaluate(() => {
    net.hiddenRace = () => false;
    testHide(true);
  }); // control: without the fix
  const slowed = await fps(3000);
  await b.evaluate(() => {
    net.hiddenRace = realHiddenRace;
  }); // with the fix
  await a.waitForTimeout(1500); // B catches up
  const kept = await fps(3000);
  await b.evaluate(() => testHide(false));
  await a.waitForTimeout(1500);
  const back = await fps(3000);
  log.push(
    `[info] hidden tab frames/s (A, B): visible ${visible}, hidden without fix ${slowed}, hidden ${kept}, visible again ${back}`,
  );
  log.push(
    `[test] ${slowed[0] < visible[0] / 2 && kept[0] > visible[0] * 0.7 && back[0] > visible[0] * 0.7 ? 'hidden tab OK' : 'hidden tab FAILED'}`,
  );
}
// B loses its connection mid-race: both races must go on (B alone, A without B), B shows a notice
await b.evaluate(() => net.ws.close());
const before = await frames();
await a.waitForTimeout(3000);
const after = await frames();
log.push(
  `[info] after disconnect: A ${before[0]}→${after[0]}, B ${before[1]}→${after[1]}, B notice: ${await b.textContent('#toast')}`,
);
log.push(
  `[test] ${after[0] > before[0] && after[1] > before[1] && (await b.isVisible('#toast')) ? 'disconnect OK' : 'disconnect FAILED'}`,
);
await b.screenshot({ path: `${out}/net-b-disconnected.png` });
// on A, B's kart is now driven by the AI (ACTION_BOT = 0x100000) and keeps racing
const botKart = await a.evaluate((B) => {
  const frames = [...net.traces.keys()].sort((p, q) => p - q),
    at = (f, k) => net.traces.get(f)[TRACE_FIELDS.indexOf(k)] | 0;
  const end = frames.at(-1),
    start = frames[frames.length - 61]; // the last 2 s
  const k = (f) => `driver${B}.${f}`;
  const moved = Math.hypot(at(end, k('x')) - at(start, k('x')), at(end, k('z')) - at(start, k('z'))) >> 8;
  return { bot: !!(at(end, k('actions')) & 0x100000), speed: at(end, k('speed')), moved };
}, B);
log.push(
  `[test] ${botKart.bot && botKart.moved > 100 ? 'bot took over OK' : 'bot took over FAILED'} (bot ${botKart.bot}, speed ${botKart.speed}, moved ${botKart.moved} in 2 s)`,
);
await a.screenshot({ path: `${out}/net-a-bot.png` });
// A quits from the online menu (START, down to "Quit race", Enter): leaves the room, back to the home screen
await a.keyboard.up('ArrowUp');
await tap(a, 'Enter');
await tap(a, 'ArrowDown');
await tap(a, 'Enter'); // menu keys: Enter confirms
const quit = await a.waitForSelector('#home:not([hidden])', { timeout: 30000 }).then(
  () => true,
  () => false,
);
log.push(`[test] ${quit && (await a.isVisible('#lobby')) ? 'quit OK' : 'quit FAILED'}`);
await a.screenshot({ path: `${out}/net-a-quit.png` });
// the players' hashes really were compared (frame 0 is before anything moves); a difference logs DESYNC
const synced = log.filter((l) => /in sync at frame [1-9]/.test(l)).length;
log.push(`[test] hash checks after frame 0: ${synced}${synced >= 2 ? ' OK' : ' FAILED'}`);
await browser.close();
for (const g of ghosts) g.close(); // open sockets would keep node running
console.log(
  `net.log: ${log.filter((l) => l.includes('in sync')).length} in-sync checks, ${log.filter((l) => l.includes('DESYNC')).length} desyncs`,
);
