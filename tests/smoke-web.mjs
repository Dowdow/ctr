// Solo browser test: disc, boot, lobby, layouts, then a race. Logs one "[test] ... OK" line per check to <out>/web.log
// and goes on; screenshots web-*.png.
// Usage: [CHARACTER=n] [BOTS=...] [TRACK=n] [CUP=n] [SCALE=n] [CHROME_GL=gl] scripts/smoke-web.sh [seconds of racing, 15]
//   (runs: node smoke-web.mjs <url> <path to ctr-u.bin> <seconds> <output dir>)
// CUP=n plays solo arcade cup n with ?testfinish instead of the race checks (it needs no server test mode in solo).

import fs from 'node:fs';
import { AxeBuilder } from '@axe-core/playwright';
import { chromium } from 'playwright';
import { pageGlobals } from './page-globals.mjs';

// Waits (up to 5 s) until cond holds in the page; the check after it logs OK or FAILED either way.
// Fixed waits are left only where a duration is the point: driving, frame rate windows, keys held across engine frames,
// fades, and checks that something does NOT happen.
const settle = (pg, cond, ms = 5000) => pg.waitForFunction(cond, null, { timeout: ms, polling: 100 }).catch(() => {});
// after a size change: canvas pixels = its CSS size = the engine's window (SDL resizes on the window's resize event)
const resized = () => {
  const c = $('canvas'),
    r = c.getBoundingClientRect(),
    v = Module._WebRace_WindowSize?.() ?? 0;
  return (
    c.width === Math.round(r.width) &&
    c.height === Math.round(r.height) &&
    v >>> 16 === c.width &&
    (v & 0xffff) === c.height
  );
};

// accessibility rules (axe-core) on what the page shows now: names of fields and buttons, roles, tables...
// Contrast only over plain colours: axe can't decide over our gradients.
async function accessible(pg, what) {
  // legacy mode: no extra blank tab to gather the results (there are no iframes)
  const { violations, passes } = await new AxeBuilder({ page: pg }).setLegacyMode().analyze();
  const found = violations.flatMap((v) => v.nodes.map((n) => `\n  ${v.id} (${v.impact}): ${n.target}`));
  const verdict = found.length || !passes.length ? `FAILED${found.join('')}` : 'OK';
  log.push(`[test] accessibility, ${what}: ${verdict}`);
}

const [baseUrl, bin, secs = '30', out = '/out'] = process.argv.slice(2);
const url = baseUrl + (process.env.SCALE ? `?scale=${process.env.SCALE}` : '');
// CHROME_GL=gl -> ANGLE on OpenGL (Mesa llvmpipe), closer to a real GPU than SwiftShader (default)
const gl =
  process.env.CHROME_GL === 'gl'
    ? ['--use-angle=gl', '--enable-gpu', '--ignore-gpu-blocklist']
    : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
// a profile on disk: the temporary one has a storage quota too small to remember the disc (OPFS)
const browser = await chromium.launchPersistentContext('/tmp/profile', {
  viewport: { width: 1280, height: 960 },
  args: ['--use-gl=angle', ...gl, '--js-flags=--max-old-space-size=4096'],
});
await pageGlobals(browser);
const page = await browser.newPage();
const log = [];
// a test that throws still leaves its log
process.on('exit', () => fs.writeFileSync(`${out}/web.log`, log.join('\n')));
page.on('console', (m) => log.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => log.push(`[pageerror] ${e.message}\n${e.stack}`));
await page.goto(url);
await page.setInputFiles('#disc', bin);
await page.waitForFunction(() => !$('start').disabled, null, { timeout: 60000 });
// wait until the stored copy is complete: Forget shows as soon as a disc is picked, before the copy is written
const stored = async (pg) => {
  for (let i = 0; i < 240; i++) {
    // up to 2 min; page.evaluate awaits the promise (waitForFunction may not)
    if (
      await pg.evaluate(() =>
        navigator.storage
          .getDirectory()
          .then((d) => d.getFileHandle('ctr-u.bin'))
          .then((h) => h.getFile())
          .then(
            (f) => f.size === 605698800,
            () => false,
          ),
      )
    )
      return true;
    await pg.waitForTimeout(500);
  }
  return false;
};
await stored(page);
await accessible(page, 'disc');
await page.screenshot({ path: `${out}/web-disc.png` }); // disc picked: no drop zone, Forget shown
const tab = await browser.newPage();
await tab.goto(url);
const remembered = await tab
  .waitForFunction(() => !$('start').disabled && /Remembered/.test($('status').textContent), null, { timeout: 60000 })
  .then(
    async () => (await tab.textContent('#status')).split('—')[1] === (await page.textContent('#status')).split('—')[1],
    () => false,
  ); // whole file
log.push(`[test] disc remembered: ${remembered ? 'OK' : 'FAILED'}`);
// forgotten by another tab before Start: Start says so instead of launching an engine without a disc
await page.click('#forget');
await page.waitForFunction(() =>
  navigator.storage
    .getDirectory()
    .then((d) => d.getFileHandle('ctr-u.bin'))
    .then(
      () => false,
      () => true,
    ),
);
await tab.click('#start');
const unreadable = await tab
  .waitForFunction(() => /Could not read the disc/.test($('status').textContent), null, {
    timeout: 30000,
  })
  .then(
    () => true,
    () => false,
  );
log.push(`[test] forgotten disc at Start: ${unreadable && (await tab.isVisible('#setup')) ? 'OK' : 'FAILED'}`);
await tab.close();
// the pages around the game
for (const [hash, title] of [
  ['#/licenses', 'Licenses'],
  ['#/pad-test', 'Gamepad test'],
]) {
  const around = await browser.newPage();
  await around.goto(url + hash);
  const seen = await around.textContent('h1', { timeout: 10000 }).catch(() => 'nothing');
  log.push(`[test] page ${hash}: ${seen === title ? 'OK' : `FAILED (${seen})`}`);
  await accessible(around, title);
  await around.close();
}
// a server with a password (faked), none saved: asked for as soon as the page loads, without an error
const asked = await browser.newPage();
await asked.routeWebSocket(/\/ws\?/, (ws) =>
  ws.onMessage(() => ws.send(JSON.stringify({ t: 'error', message: 'Wrong server password.', password: true }))),
);
await asked.goto(url);
await settle(asked, () => !$('locked').hidden);
const askedFor = await asked.evaluate(() => !$('locked').hidden && $('home-note').textContent === '');
log.push(`[test] server password asked at load: ${askedFor ? 'OK' : 'FAILED'}`);
await asked.close();
await page.setInputFiles('#disc', bin); // remembered again
await stored(page);
// start from the remembered copy, like a returning player: the engine reads it from the browser's storage all along
await page.reload();
await page.waitForFunction(() => !$('start').disabled && /Remembered/.test($('status').textContent), null, {
  timeout: 60000,
});
// boot: silent until the main menu level's load starts its music (stage 8 of LOAD_TenStages; LOADING only clears after
// stage 9 and the VLC table's disc read: with a busy disk the music reached the analyser and failed the check); the intro
// jingle (patch 007) played from the boot until stage 5 of that load. A late poll can only miss samples: it stops
// before sampling once stage 8 is reached, and the analyser shows output that lags behind the engine.
await page.evaluate(() => {
  const w = /** @type {any} */ (window);
  w.boot = { peak: 0, peakStage: 0, reads: 0, loading: false, done: false };
  let an = null;
  const buf = new Float32Array(2048);
  const timer = setInterval(() => {
    const S = Module.SDL3,
      stage = Module._WebRace_LoadStage?.() ?? -1;
    if (stage >= 0 && stage < 8) w.boot.loading = true;
    else if (w.boot.loading) {
      clearInterval(timer);
      w.boot.done = true;
      return;
    }
    if (!an && S?.audio_playback?.scriptProcessorNode) {
      an = S.audioContext.createAnalyser();
      an.fftSize = 2048;
      S.audio_playback.scriptProcessorNode.connect(an);
    }
    if (an && S.audioContext.state === 'running') {
      an.getFloatTimeDomainData(buf);
      w.boot.reads++;
      const p = buf.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      if (p > w.boot.peak) Object.assign(w.boot, { peak: p, peakStage: stage });
    }
  }, 20);
});
await page.click('#start');
// race-only mode: the boot opens the page's lobby (the original menus run hidden behind it)
await page.waitForSelector('#lobby:not([hidden])', { timeout: 60000 });
log.push('[test] lobby shown: OK');
const boot = await page.evaluate(() => /** @type {any} */ (window).boot);
const bootWhy = !boot.done ? ' (load never seen)' : !boot.reads ? ' (never listened)' : '';
log.push(
  `[test] boot silent: peak ${boot.peak.toFixed(3)} at stage ${boot.peakStage}, ${boot.reads} reads${!bootWhy && boot.peak < 0.005 ? ' OK' : ` FAILED${bootWhy}`}`,
);
// lobby icons decoded from the main menu level's VRAM at boot (src/web_icons.c): every character portrait and arcade
// track thumbnail
const lobbyIcons = await page.evaluate(async () => {
  const tracks = new Set(); // one shown at a time: a full turn of the carousel, back to the first
  for (let i = 0; i < 18; i++) {
    $('track-next').click();
    await rendered();
    if ($('track-img')) tracks.add($('track-img').src);
  }
  return [document.querySelectorAll('#characters img').length, tracks.size];
});
log.push(
  `[test] lobby icons: ${lobbyIcons[0]} characters, ${lobbyIcons[1]} tracks${lobbyIcons[0] === 16 && lobbyIcons[1] === 18 ? ' OK' : ' WRONG'}`,
);
// keyboard layout learned from typed letters (Firefox has no layout map): an AZERTY "z" on the W key, "q" on the A key
// shows Z and Q in the controls panel instead of W and A
const keyIcons = () =>
  page.evaluate(() =>
    /** @type {HTMLImageElement[]} */ ([...document.querySelectorAll('#controls img')])
      .map((i) => i.src.match(/keyboard_(\w+)\.svg/)?.[1])
      .filter(Boolean),
  );
const qwerty = await keyIcons();
await page.evaluate(() => {
  for (const [code, key] of [
    ['KeyW', 'z'],
    ['KeyA', 'q'],
  ])
    document.dispatchEvent(new KeyboardEvent('keydown', { code, key }));
});
const azerty = await keyIcons();
log.push(
  `[test] keyboard layout: ${qwerty.includes('w') && azerty.includes('z') && azerty.includes('q') && !azerty.includes('w') ? 'AZERTY learned (W→Z, A→Q) OK' : `FAILED (${qwerty} / ${azerty})`}`,
);
await accessible(page, 'lobby');
await page.screenshot({ path: `${out}/web-lobby.png` });
// home, one step at a time (web/src/stores/lobby.ts), as on a server with a password (the server's answer is faked here,
// tests/server-web.mjs checks the real one)
const shown = async () => {
  const ids = ['locked', 'online', 'choice', 'join-step'];
  const seen = await Promise.all(ids.map((id) => page.isVisible(`#${id}`)));
  return ids.filter((_, i) => seen[i]).join(' ');
};
const steps = [await shown()];
await page.evaluate(() => {
  net.check = async (given) =>
    given === 's3cret' ? { t: 'unlocked' } : { t: 'error', message: 'Wrong server password.', password: true };
  net.onError('', true); // refused for the password: the home asks for it
});
steps.push(await shown());
await accessible(page, 'server password');
for (const given of ['wrong', 's3cret']) {
  await page.fill('#password', given);
  await page.press('#password', 'Enter');
  await page.waitForFunction(() => !$('unlock').disabled);
  steps.push(await shown());
}
await page.fill('#name', 'Ann');
steps.push(await shown());
await page.click('#show-join');
steps.push(await shown());
await accessible(page, 'join a room');
await page.click('#hide-join');
steps.push(await shown());
const expected = ['online', 'locked', 'locked', 'online', 'online choice', 'online join-step', 'online choice'];
log.push(
  `[test] home steps: ${steps.join(' > ')}${steps.join() === expected.join() && (await page.evaluate(() => localStorage.getItem('ctr-password'))) === 's3cret' ? ' OK' : ' FAILED'}`,
);
await page.click('#solo');
// narrow window: the room's controls must take clicks (the absolute canvas used to cover the lobby there);
// a trial click fails if another element would receive it
await page.setViewportSize({ width: 500, height: 900 });
const narrowClicks = await Promise.all(
  ['#go', '#leave', '#characters button', '#difficulty'].map((sel) =>
    page.click(sel, { trial: true, timeout: 3000 }).then(
      () => 'ok',
      () => sel,
    ),
  ),
);
log.push(
  `[test] narrow lobby clicks: ${narrowClicks.every((r) => r === 'ok') ? 'OK' : `FAILED (covered: ${narrowClicks.filter((r) => r !== 'ok').join(', ')})`}`,
);
// narrow lobby: the original menu stays visible in a band of the game screen above it (the canvas there, the engine
// drawing at its size) and Start race is in the window without scrolling, upright and sideways
const band = [];
for (const [w, h] of [
  [500, 900],
  [800, 360],
]) {
  await page.setViewportSize({ width: w, height: h });
  await settle(page, resized);
  band.push(
    await page.evaluate(() => {
      document.scrollingElement.scrollTop = 0;
      const c = $('canvas').getBoundingClientRect(),
        s = $('screen').getBoundingClientRect();
      const l = $('lobby').getBoundingClientRect(),
        go = $('go').getBoundingClientRect();
      const v = Module._WebRace_WindowSize(),
        engine = `${v >>> 16}x${v & 0xffff}`,
        css = `${Math.round(c.width)}x${Math.round(c.height)}`;
      const ok =
        Math.abs(c.top - s.top) < 8 &&
        c.height >= 100 &&
        l.top >= c.bottom - 1 &&
        engine === css &&
        go.top >= 0 &&
        go.bottom <= innerHeight;
      return `${innerWidth}x${innerHeight}: band ${css}, engine ${engine}, Start race at ${Math.round(go.top)}${ok ? '' : ' WRONG'}`;
    }),
  );
  await page.screenshot({ path: `${out}/web-room-band-${w}x${h}.png` });
}
log.push(`[test] narrow lobby band: ${band.join('; ')}${band.some((b) => b.endsWith('WRONG')) ? ' FAILED' : ' OK'}`);
await page.setViewportSize({ width: 500, height: 900 });
await settle(page, resized);
await page.screenshot({ path: `${out}/web-room-narrow.png`, fullPage: true });
// fullscreen on a phone held upright, the room taller than the screen: Start race must still be reachable (it scrolls).
const fullRoom = [];
for (const touchScreen of [true, false]) {
  await page.evaluate((t) => document.body.classList.toggle('touch', t), touchScreen);
  await page.click('#fullscreen');
  await settle(page, () => !!document.fullscreenElement);
  fullRoom.push(
    await page.evaluate(() => {
      const go = $('go'),
        full = document.fullscreenElement;
      go.scrollIntoView({ block: 'nearest' });
      const r = go.getBoundingClientRect();
      return `${full === document.documentElement ? 'page' : (full?.id ?? 'none')} ${r.top >= 0 && r.bottom <= innerHeight ? 'reachable' : 'cut'}`;
    }),
  );
  if (fullRoom.at(-1).endsWith('reachable'))
    await page.screenshot({ path: `${out}/web-room-fullscreen-${touchScreen ? 'touch' : 'mouse'}.png` });
  await page.evaluate(() => document.exitFullscreen().catch(() => {}));
  await settle(page, () => !document.fullscreenElement);
}
await page.evaluate(() => document.body.classList.remove('touch'));
log.push(
  `[test] fullscreen room: ${fullRoom.join(', ')}${fullRoom.join() === 'screen reachable,screen reachable' ? ' OK' : ' FAILED'}`,
);
await page.setViewportSize({ width: 1280, height: 960 });
// BOTS=0,1,...: bots chosen in the room (none: no bots)
// CHARACTER=n / TRACK=n: pick this character (engine ID, 0-15) / track (0-17) instead of the defaults
// the track select is hidden behind the carousel (web/src/stores/lobby.ts): set it as the carousel does
const pickTrack = (pg, t) =>
  pg.evaluate((t) => {
    const s = $('track');
    s.value = t;
    s.dispatchEvent(new Event('change'));
  }, t);
// track carousel: ▶ then ◀ moves the hidden select and the shown name, back where it was
const carousel = [await page.inputValue('#track')];
await page.click('#track-next');
carousel.push(await page.inputValue('#track'), await page.textContent('#track-name'));
await page.click('#track-prev');
carousel.push(await page.inputValue('#track'));
log.push(
  `[test] track carousel: ${carousel.join(' → ')}${carousel[1] !== carousel[0] && carousel[3] === carousel[0] && carousel[2] ? ' OK' : ' WRONG'}`,
);
// character stats (src/web_icons.c, from the engine's own table): the picked character's, another's on hover,
// back to the picked one when the mouse leaves the grid; the "Rendering" label clear of its select
const statBars = () => page.evaluate(() => ['speed', 'accel', 'turn'].map((k) => $(`stat-${k}`).value).join(','));
const statsSeen = { picked: await statBars(), count: 0 };
statsSeen.count = await page.evaluate(async () => {
  let count = 0;
  for (const b of document.querySelectorAll('#characters button')) {
    b.dispatchEvent(new MouseEvent('mouseenter'));
    await rendered();
    if ($('stat-speed').value) count++;
  }
  $('characters').dispatchEvent(new MouseEvent('mouseleave'));
  return count;
});
await page.hover('#characters button:nth-child(3)');
statsSeen.hovered = await statBars();
await page.mouse.move(0, 0);
statsSeen.back = await statBars();
statsSeen.shown = await page.isVisible('#char-stats');
log.push(
  `[test] character stats: ${JSON.stringify(statsSeen)}${statsSeen.count === 16 && statsSeen.shown && statsSeen.picked !== '0,0,0' && statsSeen.back === statsSeen.picked && statsSeen.hovered !== statsSeen.picked ? ' OK' : ' WRONG'}`,
);
const labelGap = await page.evaluate(() => {
  const label = /** @type {HTMLElement} */ ($('render').parentElement);
  const text = document.createRange();
  text.selectNodeContents(label.firstChild);
  return $('render').getBoundingClientRect().left - text.getBoundingClientRect().right;
});
log.push(`[test] rendering label gap: ${Math.round(labelGap)} px${labelGap >= 8 ? ' OK' : ' WRONG'}`);
if (process.env.TRACK) await pickTrack(page, process.env.TRACK);
if (process.env.CHARACTER) await page.click(`#characters button:nth-child(${Number(process.env.CHARACTER) + 1})`);
if (process.env.BOTS) {
  const wanted = process.env.BOTS === 'none' ? [] : process.env.BOTS.split(',');
  await page.selectOption('#bot-mode', wanted.length ? '2' : '1');
  if (wanted.length) {
    for (const box of await page.$$('#bots [aria-pressed=true]')) await box.click();
    for (const c of wanted) await page.click(`#bots button:nth-child(${Number(c) + 1})`);
  }
}
await accessible(page, 'room');
await page.screenshot({ path: `${out}/web-solo-room.png` });
log.push(
  `[info] solo race, character ${await page.textContent('#characters .mine')}, track ${await page.inputValue('#track')}`,
);
if (process.env.CUP) {
  // CUP=n (1-4): solo arcade cup, the engine's own. ?testfinish ends each race at the first line crossing; ↑ (✕) drives
  // and passes the "press ✕" screens; the cup must load its second track by itself
  await page.selectOption('#mode', process.env.CUP);
  // same as opening the page with ?testfinish=1 (net.solo reads it at each solo start)
  await page.evaluate(() => {
    net.solo = ((solo) =>
      function (...args) {
        solo.apply(this, args);
        this.testFinish = 1;
      })(net.solo);
  });
  log.push(`[info] solo cup ${process.env.CUP}, first track ${await page.inputValue('#track')}`);
  await page.click('#go');
  const loads = [];
  let wasLoading = 0;
  const t0 = Date.now();
  while (loads.length < 2 && Date.now() - t0 < 240000) {
    const l = await page.evaluate(() => Module._WebRace_IsLoading());
    if (l && !wasLoading) loads.push(Math.round((Date.now() - t0) / 1000));
    wasLoading = l;
    await page.keyboard.down('ArrowUp');
    await page.waitForTimeout(300);
    await page.keyboard.up('ArrowUp');
    await page.waitForTimeout(200);
  }
  // the lobby would open only at the end of that load, if it were the main menu's
  const loaded = await page
    .waitForFunction(() => !Module._WebRace_IsLoading(), null, { timeout: 60000, polling: 100 })
    .then(
      () => true,
      () => false,
    );
  await page.waitForTimeout(1000);
  const lobby = !loaded || (await page.isVisible('#lobby'));
  log.push(
    `[test] solo cup: ${loads.length === 2 && !lobby ? `OK, second race loaded by the engine (loads at ${loads.join(' s, ')} s)` : `FAILED (loads ${loads}, lobby ${lobby})`}`,
  );
  await page.screenshot({ path: `${out}/web-cup.png` });
  await browser.close();
  process.exit(0);
}
await page.click('#go');
// the race is loaded (the page's loading screen goes away, web/src/components/race), then <seconds> of racing (flyover included)
await page.waitForSelector('#loading', { state: 'hidden', timeout: 90000 });
log.push('[test] race loaded: OK');
if (process.env.BOTS) {
  const karts = 1 + (process.env.BOTS === 'none' ? 0 : process.env.BOTS.split(',').length);
  log.push(`[test] ${karts} karts: ${log.some((l) => l.includes(`[net] ${karts} karts`)) ? 'OK' : 'WRONG'}`);
}
// internal resolution: 3 times the PSX one for the ~570 px high picture of this window (src/web_platform.c)
// and the frames reach the window at that resolution (they used to go through the PSX-sized VRAM copy)
const sharp0 = await page.evaluate(() => Module._WebRender_SharpFrames());
if (process.env.SCALE === '1')
  await page.waitForTimeout(500); // must NOT rise
else
  await page
    .waitForFunction((n) => Module._WebRender_SharpFrames() >= n + 5, sharp0, { timeout: 5000, polling: 50 })
    .catch(() => {});
const [renderScale, sharp] = await page.evaluate(() => [
  Module._WebPlatform_RenderScale(),
  Module._WebRender_SharpFrames(),
]);
const expectScale = process.env.SCALE ? Math.min(3, Number(process.env.SCALE)) : 3;
log.push(
  `[test] render scale: ${renderScale}, ${sharp - sharp0} sharp frames${renderScale === expectScale && (expectScale === 1 ? sharp === sharp0 : sharp - sharp0 >= 5) ? ' OK' : ' WRONG'}`,
);
// the original resolution for the rest: the frame rate check measures the engine, and software rendering
// (SwiftShader, no GPU in the test container) slows down at higher resolutions
await page.screenshot({ path: `${out}/web-sharp.png` }); // compare with web-original.png
// through the lobby's Rendering setting (the lobby is hidden during the race: set it as its change handler sees it)
await page.evaluate(() => {
  const r = $('render');
  r.value = '1';
  r.dispatchEvent(new Event('change'));
});
await settle(page, () => Module._WebPlatform_RenderScale() === 1);
const original = await page.evaluate(() => [Module._WebPlatform_RenderScale(), localStorage.getItem('ctr-render')]);
log.push(
  `[test] rendering setting: scale ${original[0]}, remembered ${original[1]}${original[0] === 1 && original[1] === '1' ? ' OK' : ' WRONG'}`,
);
await page.screenshot({ path: `${out}/web-original.png` });
// the disc is read by chunks (src/web_disc.c). Measured through CDP: ArrayBuffer bytes must stay far below one disc;
// performance.memory is rounded, cached, and may count the wasm memory.
const memCdp = await page.context().newCDPSession(page);
const heapUsage = await memCdp.send('Runtime.getHeapUsage');
await memCdp.detach();
const pageMem = await page.evaluate(() => ({
  reads: Module.ctrDisc.reads,
  // HEAPU8: global of the classic engine script (ctr_web.js), its buffer is the wasm memory
  wasm: typeof HEAPU8 === 'object' ? Math.round(HEAPU8.length / 1048576) : -1,
}));
const mem = {
  ...pageMem,
  buffers: Math.round((heapUsage.backingStorageSize ?? Number.NaN) / 1048576),
  heap: Math.round(heapUsage.usedSize / 1048576),
};
// another tab can't forget the copy this race reads from (lock 'ctr-disc'), nor rewrite it
const other = await browser.newPage();
await other.goto(url);
await other.waitForSelector('#forget:not([hidden])', { timeout: 60000 });
await other.click('#forget');
await other.waitForTimeout(500);
const kept = await other.evaluate(() =>
  navigator.storage
    .getDirectory()
    .then((d) => d.getFileHandle('ctr-u.bin'))
    .then((h) => h.getFile())
    .then(
      (f) => f.size,
      () => 0,
    ),
);
const refused = /Another tab/.test(await other.textContent('#status'));
await other.close();
log.push(
  `[test] disc kept while racing: ${refused && kept === 605698800 ? 'OK' : `FAILED (refused ${refused}, size ${kept})`}`,
);
log.push(
  `[test] disc in chunks: ${mem.reads} MB read, array buffers ${mem.buffers} MB, JS heap ${mem.heap} MB, ` +
    `wasm memory ${mem.wasm} MB${mem.buffers < 200 && mem.reads > 0 ? ' OK' : ' FAILED'}`,
);
// one screenshot every 5 s (web-05.png, web-10.png…), the last one also as web.png
for (let t = 5; t <= Number(secs); t += 5) {
  await page.waitForTimeout(5000);
  await page.screenshot({ path: `${out}/web-${String(t).padStart(2, '0')}.png` });
}
await page.screenshot({ path: `${out}/web.png` });
// responsive page: at each window size the canvas pixels match its CSS size and the engine draws into that size
// (SDL resize events sent by web/src/stores/lobby.ts); narrow windows put the panel below the 4:3 game screen
const sizes = [];
// first at the size the page loaded with: SDL ignores a resize to the size it already has (src/web_platform.c)
for (const size of [null, [1600, 900], [900, 1200], [500, 900], [1280, 960]]) {
  if (size) await page.setViewportSize({ width: size[0], height: size[1] });
  await settle(page, resized);
  sizes.push(
    await page.evaluate(() => {
      const c = $('canvas'),
        r = c.getBoundingClientRect(),
        v = Module._WebRace_WindowSize();
      const below =
        document.querySelector('aside').getBoundingClientRect().top >= $('screen').getBoundingClientRect().bottom;
      return {
        css: `${Math.round(r.width)}x${Math.round(r.height)}`,
        pixels: `${c.width}x${c.height}`,
        engine: `${v >>> 16}x${v & 0xffff}`,
        below,
      };
    }),
  );
}
const sized =
  sizes.every((s) => s.css === s.pixels && s.css === s.engine) &&
  sizes.map((s) => s.below).join() === 'false,false,true,true,false';
log.push(
  `[test] responsive: ${sized ? 'OK' : 'FAILED'} (${sizes.map((s) => `css ${s.css} canvas ${s.pixels} engine ${s.engine}${s.below ? ' panel below' : ''}`).join('; ')})`,
);
await page.screenshot({ path: `${out}/web-responsive.png` });
// frame rate counter over the game (web/src/components/race): the engine at full speed runs 30 frames/s
// (its best second within 10: the first ones follow five resizes and a screenshot)
await settle(page, () => Number($('stats').textContent.match(/^(\d+) fps$/)?.[1]) >= 20, 10000);
const stats = await page.textContent('#stats');
log.push(
  `[test] stats "${stats}": ${(await page.isVisible('#stats')) && Number(stats.match(/^(\d+) fps$/)?.[1]) >= 20 ? 'OK' : 'FAILED'}`,
);
// keyboard (web/src/engine/pads.ts): Esc pauses (driving keys), then Enter confirms "Resume" (menu keys). The Esc that opened the
// menu is still held when the keys switch to the menu layout: it must not act there.
const hold = async (key) => {
  await page.keyboard.down(key);
  await page.waitForTimeout(250);
  await page.keyboard.up(key);
  await page.waitForTimeout(300);
};
const menuOpen = () => page.evaluate(() => Module._WebRace_MenuOpen());
await hold('Escape');
await settle(page, () => Module._WebRace_MenuOpen() === 1);
const paused = await menuOpen();
await hold('Enter');
await settle(page, () => Module._WebRace_MenuOpen() === 0);
const resumed = await menuOpen();
log.push(
  `[test] keyboard pause: ${paused === 1 && resumed === 0 ? 'Esc opened it, Enter resumed OK' : `FAILED (open after Esc ${paused}, after Enter ${resumed})`}`,
);
// driving keys reach the engine as PSX buttons: powerslide (R1 Space) + boost (L1 Shift), accelerate (✕ ↑)
await page.keyboard.down('Space');
await page.keyboard.down('Shift');
await page.keyboard.down('ArrowUp');
const held = await page.evaluate(() => pads.read(1)[0]);
for (const k of ['Space', 'Shift', 'ArrowUp']) await page.keyboard.up(k);
log.push(`[test] driving keys: ${(held & 0x4c00) === 0x4c00 ? 'OK' : `FAILED (buttons ${(held >>> 0).toString(16)})`}`);
// upstream's developer keys are off in the web build (src/CMakeLists.txt): F1 wireframe, F8 load state (one client only: desync)
const before = log.length;
for (const key of ['F1', 'F8']) await page.keyboard.press(key);
await page.waitForTimeout(1000);
// hidden tab in solo: sound muted, back when shown again. Also checks that SDL's audio context is still where
// web/src/engine/audio.ts looks for it.
const audioState = () => page.evaluate(() => Module.SDL3?.audioContext?.state ?? 'no context');
const setHidden = (h) =>
  page.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
    document.dispatchEvent(new Event('visibilitychange'));
  }, h);
await setHidden(true);
await settle(page, () => Module.SDL3?.audioContext?.state === 'suspended');
const hiddenSound = await audioState();
await setHidden(false);
await settle(page, () => Module.SDL3?.audioContext?.state === 'running');
const shownSound = await audioState();
log.push(
  `[test] hidden tab sound: ${hiddenSound === 'suspended' && shownSound === 'running' ? 'muted, then back OK' : `FAILED (hidden ${hiddenSound}, shown ${shownSound})`}`,
);
// a still mouse over the game hides its cursor during a race (web/src/components/race), back at the next move
const cursor = () => page.evaluate(() => getComputedStyle($('canvas')).cursor);
const box = await page.locator('#canvas').boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
const cursorMoving = await cursor();
await page.waitForTimeout(2500);
const cursorStill = await cursor();
await page.mouse.move(box.x + box.width / 2 + 5, box.y + box.height / 2);
const cursorBack = await cursor();
log.push(
  `[test] idle cursor: ${cursorMoving} → ${cursorStill} → ${cursorBack}${cursorMoving !== 'none' && cursorStill === 'none' && cursorBack !== 'none' ? ' OK' : ' WRONG'}`,
);
// touch controls: hidden without a touch screen, shown after a touch, buttons and steering reach the first pad
const touch = await page.evaluate(async () => {
  const shown = () => getComputedStyle($('touch')).display !== 'none';
  const before = shown();
  /** @param {Element} el @param {string} type @param {number} x @param {number} y */
  const ev = (el, type, x, y, id) =>
    el.dispatchEvent(
      new PointerEvent(type, {
        pointerId: id,
        pointerType: 'touch',
        clientX: x,
        clientY: y,
        bubbles: true,
        cancelable: true,
      }),
    );
  ev(document.body, 'pointerdown', 0, 0, 1);
  ev(document.body, 'pointerup', 0, 0, 1);
  await rendered();
  const after = shown();
  const column = document.querySelector('#controls th.col:last-child')?.textContent;
  const btn = (a) => document.querySelector(`#touch [data-action="${a}"]`);
  const centre = (a) => {
    const r = btn(a).getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  };
  const gas = btn('cross'),
    [gx, gy] = centre('cross');
  const zone = $('touch-steer'),
    r = zone.getBoundingClientRect();
  const x = r.left + r.width / 2,
    y = r.top + r.height / 2;
  ev(gas, 'pointerdown', gx, gy, 2);
  ev(zone, 'pointerdown', x, y, 3);
  ev(zone, 'pointermove', x - 80, y, 3);
  const [held, sticks] = pads.read(1);
  ev(gas, 'pointerup', gx, gy, 2);
  ev(zone, 'pointerup', x - 80, y, 3);
  const [rest, restSticks] = pads.read(1);
  // the stick alone accelerates, pulled back too: it never brakes (too easy by mistake while steering)
  ev(zone, 'pointerdown', x, y, 4);
  ev(zone, 'pointermove', x + 10, y - 10, 4);
  const [stickGas] = pads.read(1);
  ev(zone, 'pointermove', x, y + 40, 4);
  const [stickBack] = pads.read(1); // pulled back
  ev(zone, 'pointerup', x, y + 40, 4);
  // a finger slides from Gas (✕ 0x4000) to Brake (down 0x40): it holds the button under it
  const root = $('touch'),
    [bx, by] = centre('down');
  ev(gas, 'pointerdown', gx, gy, 5);
  const onGas = pads.read(1)[0] & 0x4040;
  ev(root, 'pointermove', bx, by, 5);
  const onBrake = pads.read(1)[0] & 0x4040;
  ev(root, 'pointerup', bx, by, 5);
  // Drift is a stick: held = R1 (0x800); out of its circle = R1 + boost L1 (0x400), back in = R1 again; on Item ○ (0x2000)
  // too; Gas is off while drifting, even for another finger
  const drift = $('touch-drift'),
    [dx, dy] = centre('r1'),
    [ix, iy] = centre('circle'),
    dr = drift.offsetWidth / 2;
  const shoulders = () => pads.read(1)[0] & 0x6c00;
  ev(drift, 'pointerdown', dx, dy, 6);
  const drifting = shoulders();
  ev(root, 'pointermove', dx - dr * 1.3, dy - dr * 0.5, 6);
  const boost = shoulders(),
    boostShown = drift.classList.contains('boost');
  ev(root, 'pointermove', dx - dr * 0.3, dy, 6);
  const backIn = shoulders();
  ev(gas, 'pointerdown', gx, gy, 7);
  const gasOff = (pads.read(1)[0] & 0x4000) === 0 && root.classList.contains('drifting');
  ev(root, 'pointerup', gx, gy, 7);
  ev(root, 'pointermove', ix, iy, 6);
  const onItem = shoulders(); // left held for the screenshot, released below
  return {
    before,
    after,
    column,
    gas: !!(held & 0x4000),
    left: (sticks & 0xff) < 0x20,
    released: (rest & 0xffff) === 0 && restSticks === 0x80808080,
    stickGas: (stickGas & 0x4040) === 0x4000,
    stickBack: (stickBack & 0x4040) === 0x4000,
    slide: onGas === 0x4000 && onBrake === 0x40,
    drift: drifting === 0x800 && backIn === 0x800,
    boost: boost === 0xc00 && boostShown,
    gasOff,
    item: onItem === 0x2c00,
  };
});
await page.screenshot({ path: `${out}/web-touch-drift.png` }); // drift + boost + item held by one thumb
const driftReleased = await page.evaluate(() => {
  document
    .getElementById('touch')
    .dispatchEvent(new PointerEvent('pointerup', { pointerId: 6, pointerType: 'touch', bubbles: true }));
  return (pads.read(1)[0] & 0xffff) === 0 && !document.querySelector('#touch .down, #touch .boost, #touch.drifting');
});
// the test window (1280×960), then a phone held sideways (800×360): the buttons stay on screen and apart
const touchLayout = async (width, height) => {
  await page.setViewportSize({ width, height });
  await settle(page, resized);
  await page.screenshot({ path: `${out}/web-touch-${width}x${height}.png` });
  return page.evaluate(() => {
    const cs = [...document.querySelectorAll('#touch-buttons [data-action]')]
      .filter((b) => getComputedStyle(b).visibility !== 'hidden')
      .map((b) => {
        const r = b.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, r: /** @type {HTMLElement} */ (b).offsetWidth / 2 };
      });
    return (
      cs.every((c) => c.x >= c.r && c.y >= c.r && c.x + c.r <= innerWidth && c.y + c.r <= innerHeight) && // round buttons: on screen, none over another
      cs.every((p, i) => cs.every((q, j) => i === j || Math.hypot(p.x - q.x, p.y - q.y) >= p.r + q.r))
    );
  });
};
const wideLayout = await touchLayout(1280, 960),
  phoneLayout = await touchLayout(800, 360);
// a touch screen in a race: the game screen covers the whole window (no page border, nothing to scroll) and the engine
// draws at that size
const fills = await page.evaluate(() => {
  const r = $('screen').getBoundingClientRect(),
    v = Module._WebRace_WindowSize();
  return r.left === 0 &&
    r.top === 0 &&
    r.width === innerWidth &&
    r.height === innerHeight &&
    v >>> 16 === innerWidth &&
    (v & 0xffff) === innerHeight
    ? 'OK'
    : `FAILED (screen ${r.width}x${r.height} at ${r.left},${r.top}, engine ${v >>> 16}x${v & 0xffff}, window ${innerWidth}x${innerHeight})`;
});
log.push(`[test] touch race fills the window: ${fills}`);
// a real touch drag on the stick (emulated touch screen, so the browser's own panning runs) must not scroll the page
// (the narrow layout scrolls: panel below the game)
const cdp = await page.context().newCDPSession(page);
await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
const liveTouch = [await page.evaluate(() => document.body.classList.contains('touch'))];
const scrolled = async () => page.evaluate(() => document.scrollingElement.scrollTop);
const steer = await page.evaluate(() => {
  const r = $('touch-steer').getBoundingClientRect();
  return [r.left + r.width / 2, r.top + r.height / 2];
});
const drag = async () => {
  const before = await scrolled();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: steer[0], y: steer[1] }] });
  for (let i = 1; i <= 10; i++)
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: steer[0] + i * 3, y: steer[1] - i * 15 }],
    });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(500);
  return (await scrolled()) - before;
};
const stickScroll = await drag();
// that first real touch of the race put the game screen in fullscreen (the landscape lock is refused here: no real screen)
const raceFull = await page.evaluate(() => document.fullscreenElement?.id === 'screen');
log.push(`[test] touch race fullscreen: ${raceFull ? 'OK' : 'FAILED'}`);
await page.evaluate(() => document.exitFullscreen().catch(() => {}));
await settle(page, () => !document.fullscreenElement);
// control: the same drag with the browser's panning allowed scrolls the page (else this check proves nothing)
await page.evaluate(() => {
  $('touch').style.touchAction = 'auto';
  document.body.style.overflow = 'auto';
});
const controlScroll = await drag();
await page.evaluate(() => {
  $('touch').style.touchAction = '';
  document.body.style.overflow = '';
  document.scrollingElement.scrollTop = 0;
});
await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
log.push(
  `[test] touch stick no scroll: ${stickScroll === 0 && controlScroll > 0 ? 'OK' : `FAILED (stick ${stickScroll} px, control ${controlScroll} px)`}`,
);
// emulation off made this a mouse screen again (live, web/src/components/race): a touch makes it a touch screen
await settle(page, () => !document.body.classList.contains('touch')); // the media query change comes asynchronously
await page.evaluate(() => {
  for (const type of ['pointerdown', 'pointerup'])
    document.body.dispatchEvent(new PointerEvent(type, { pointerId: 8, pointerType: 'touch', bubbles: true }));
});
await page.setViewportSize({ width: 900, height: 700 }); // a landscape tablet
await settle(page, resized);
await page.screenshot({ path: `${out}/web-touch.png` });
await settle(page, () => $('touch').dataset.faded === 'true', 8000); // then they fade out
const faded = await page.evaluate(() => $('touch').dataset.faded === 'true');
await page.screenshot({ path: `${out}/web-touch-faded.png` });
// a gamepad used on a touch screen (a phone with a Bluetooth pad): the on-screen controls hide (body.pad-active), the
// panel keeps its Touch column, the controls are back at the next touch
const padOnTouch = await page.evaluate(async () => {
  const shown = () => getComputedStyle($('touch')).display !== 'none';
  const column = () => document.querySelector('#controls th.col:last-child')?.textContent;
  const ev = (type) =>
    document.body.dispatchEvent(new PointerEvent(type, { pointerId: 9, pointerType: 'touch', bubbles: true }));
  ev('pointerdown'); // touch emulation is off by now: a touch makes this a touch screen again
  ev('pointerup');
  await rendered();
  const before = shown() && column() === 'Touch';
  const fake = {
    id: 'Fake pad (Vendor: 045e Product: 028e)',
    index: 0,
    connected: true,
    mapping: 'standard',
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === 0, touched: i === 0, value: i === 0 ? 1 : 0 })),
  };
  const [getGamepads, hasFocus] = [navigator.getGamepads, document.hasFocus];
  navigator.getGamepads = () => [/** @type {any} */ (fake)];
  document.hasFocus = () => true;
  pads.read(1);
  navigator.getGamepads = getGamepads;
  document.hasFocus = hasFocus;
  pads.read(1);
  await rendered();
  const padMode = !shown() && column() === 'Touch'; // the controls hide, the panel stays the touch screen's
  ev('pointerdown');
  ev('pointerup');
  await rendered();
  // no fullscreen (iPhone Safari): the mute button takes the fullscreen button's place
  const full = $('fullscreen');
  const place = full.getBoundingClientRect().left;
  full.hidden = true;
  const muteMoved = $('mute').getBoundingClientRect().left === place;
  full.hidden = false;
  return { before, padMode, back: shown() && column() === 'Touch', muteMoved };
});
log.push(
  `[test] gamepad on a touch screen: ${padOnTouch.before && padOnTouch.padMode && padOnTouch.back ? 'OK' : `FAILED (${JSON.stringify(padOnTouch)})`}`,
);
log.push(`[test] mute without fullscreen: ${padOnTouch.muteMoved ? 'OK' : 'FAILED'}`);
// a mouse click (no coarse pointer any more): back to the keyboard, without a reload (DevTools' device mode switched off)
await page.mouse.click(5, 5);
liveTouch.push(await page.evaluate(() => document.body.classList.contains('touch')));
log.push(
  `[test] touch mode live: emulation on ${liveTouch[0]}, off + mouse ${liveTouch[1]}${liveTouch[0] && !liveTouch[1] ? ' OK' : ' WRONG'}`,
);
log.push(
  `[test] touch buttons: slide ${touch.slide ? 'OK' : 'FAILED'}, drift ${touch.drift ? 'OK' : 'FAILED'}, boost out of the circle ${touch.boost ? 'OK' : 'FAILED'}, gas off while drifting ${touch.gasOff ? 'OK' : 'FAILED'}, item while drifting ${touch.item ? 'OK' : 'FAILED'}, released ${driftReleased ? 'OK' : 'FAILED'}`,
);
log.push(
  `[test] touch layout: on screen and apart ${wideLayout ? 'OK' : 'FAILED'}, phone sideways ${phoneLayout ? 'OK' : 'FAILED'}`,
);
log.push(`[test] touch controls fade: ${faded ? 'OK' : 'FAILED'}`);
log.push(
  `[test] touch controls: ${!touch.before && touch.after && touch.column === 'Touch' && touch.gas && touch.left && touch.released && touch.stickGas && touch.stickBack ? 'OK' : `FAILED (${JSON.stringify(touch)})`}`,
);
log.push(
  `[test] debug keys ${log.slice(before).some((l) => /wireframe|state|replay/i.test(l)) ? 'FAILED (active)' : 'off OK'}`,
);
await browser.close();
console.log(`capture: ${out}/web.png, console: ${out}/web.log (${log.length} lines)`);
