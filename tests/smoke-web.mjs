// Browser smoke test: open the page, provide the .bin, start, wait, capture screenshots and the console.
// Usage: node smoke-web.mjs <url> <path to ctr-u.bin> <seconds> <output dir>
import { chromium } from 'playwright';
import fs from 'fs';
const [url, bin, secs = '30', out = '/out'] = process.argv.slice(2);
// CHROME_GL=gl -> ANGLE on OpenGL (Mesa llvmpipe), closer to a real GPU than SwiftShader (default)
const gl = process.env.CHROME_GL === 'gl' ? ['--use-angle=gl', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
// a profile on disk: the temporary one has a storage quota too small to remember the disc (OPFS)
const browser = await chromium.launchPersistentContext('/tmp/profile', { viewport: { width: 1280, height: 960 }, args: ['--use-gl=angle', ...gl, '--js-flags=--max-old-space-size=4096'] });
const page = await browser.newPage();
const log = [];
page.on('console', (m) => log.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => log.push(`[pageerror] ${e.message}\n${e.stack}`));
await page.goto(url);
await page.setInputFiles('#disc', bin);
await page.waitForFunction(() => !document.getElementById('start').disabled, null, { timeout: 60000 });
// the disc is remembered in the browser (OPFS): a new tab can start without picking it again
await page.waitForSelector('#forget:not([hidden])', { timeout: 60000 }).catch(() => {});
const tab = await browser.newPage();
await tab.goto(url);
const remembered = await tab.waitForFunction(() => !document.getElementById('start').disabled && /Remembered/.test(document.getElementById('status').textContent), null, { timeout: 60000 })
  .then(async () => (await tab.evaluate(() => disc.size)) === (await page.evaluate(() => disc.size)), () => false); // whole file
log.push(`[test] disc remembered: ${remembered ? 'yes' : 'NO'}`);
await tab.close();
await page.click('#start');
// race-only mode: the lobby must open, start the default race
await page.waitForSelector('#lobby:not([hidden])', { timeout: 60000 });
log.push('[test] lobby shown');
// keyboard layout learned from typed letters (Firefox has no layout map): an AZERTY "z" on the W key, "q" on the A key
// shows Z and Q in the controls panel instead of W and A
const icons = () => page.evaluate(() => [...document.querySelectorAll('#controls img')].map((i) => i.src.match(/keyboard_(\w+)\.svg/)?.[1]).filter(Boolean));
const qwerty = await icons();
await page.evaluate(() => { for (const [code, key] of [['KeyW', 'z'], ['KeyA', 'q']]) document.dispatchEvent(new KeyboardEvent('keydown', { code, key })); });
const azerty = await icons();
log.push(`[test] keyboard layout: ${qwerty.includes('w') && azerty.includes('z') && azerty.includes('q') && !azerty.includes('w') ? 'AZERTY learned (W→Z, A→Q)' : `FAILED (${qwerty} / ${azerty})`}`);
await page.screenshot({ path: `${out}/web-lobby.png` });
await page.click('#solo');
// CHARACTER=n / TRACK=n: pick this character (engine ID, 0-15) / track (0-17) instead of the defaults
if (process.env.TRACK) await page.selectOption('#track', process.env.TRACK);
if (process.env.CHARACTER) await page.click(`#characters button:nth-child(${Number(process.env.CHARACTER) + 1})`);
await page.screenshot({ path: `${out}/web-solo-room.png` });
log.push(`[test] solo race, character ${await page.evaluate(() => soloCharacter)}, track ${await page.inputValue('#track')}`);
if (process.env.CUP) {
  // CUP=n (1-4): solo arcade cup, the engine's own. ?testfinish ends each race at the first line crossing; ↑ (✕) drives
  // and passes the "press ✕" screens; the cup must load its second track by itself
  await page.selectOption('#mode', process.env.CUP);
  // same as opening the page with ?testfinish=1 (read at load)
  await page.evaluate(() => { net.solo = ((solo) => function (c) { solo.call(this, c); this.testFinish = 1; })(net.solo); });
  log.push(`[test] solo cup ${process.env.CUP}, first track ${await page.inputValue('#track')}`);
  await page.click('#go');
  const loads = [];
  let wasLoading = 0;
  const t0 = Date.now();
  while (loads.length < 2 && Date.now() - t0 < 240000) {
    const l = await page.evaluate(() => Module._WebRace_IsLoading());
    if (l && !wasLoading) loads.push(Math.round((Date.now() - t0) / 1000));
    wasLoading = l;
    await page.keyboard.down('ArrowUp'); await page.waitForTimeout(300); await page.keyboard.up('ArrowUp'); await page.waitForTimeout(200);
  }
  const lobby = await page.isVisible('#lobby');
  log.push(`[test] solo cup: ${loads.length === 2 && !lobby ? `OK, second race loaded by the engine (loads at ${loads.join(' s, ')} s)` : `FAILED (loads ${loads}, lobby ${lobby})`}`);
  await page.screenshot({ path: `${out}/web-cup.png` });
  fs.writeFileSync(`${out}/web.log`, log.join('\n'));
  await browser.close();
  process.exit(0);
}
await page.click('#go');
// the race is loaded (the page's loading screen goes away, web/boot.js), then <seconds> of racing (flyover included)
await page.waitForSelector('#loading', { state: 'hidden', timeout: 90000 });
log.push('[test] race loaded');
// one screenshot every 5 s (web-05.png, web-10.png…), the last one also as web.png
for (let t = 5; t <= Number(secs); t += 5) {
  await page.waitForTimeout(5000);
  await page.screenshot({ path: `${out}/web-${String(t).padStart(2, '0')}.png` });
}
await page.screenshot({ path: `${out}/web.png` });
// frame rate counter over the game (web/boot.js): the engine at full speed runs 30 frames/s
const stats = await page.textContent('#stats');
log.push(`[test] stats "${stats}": ${await page.isVisible('#stats') && Number(stats.match(/^(\d+) fps$/)?.[1]) >= 20 ? 'OK' : 'FAILED'}`);
// keyboard (web/pads.js): Esc pauses (driving keys), then Enter confirms "Resume" (menu keys). The Esc that opened the
// menu is still held when the keys switch to the menu layout: it must not act there.
const hold = async (key) => { await page.keyboard.down(key); await page.waitForTimeout(250); await page.keyboard.up(key); await page.waitForTimeout(300); };
const menuOpen = () => page.evaluate(() => Module._WebRace_MenuOpen());
await hold('Escape');
const paused = await menuOpen();
await hold('Enter');
const resumed = await menuOpen();
log.push(`[test] keyboard pause: ${paused === 1 && resumed === 0 ? 'Esc opened it, Enter resumed' : `FAILED (open after Esc ${paused}, after Enter ${resumed})`}`);
// driving keys reach the engine as PSX buttons: powerslide (R1 Space) + boost (L1 Shift), accelerate (✕ ↑)
await page.keyboard.down('Space'); await page.keyboard.down('Shift'); await page.keyboard.down('ArrowUp');
const held = await page.evaluate(() => pads.read(1)[0]);
for (const k of ['Space', 'Shift', 'ArrowUp']) await page.keyboard.up(k);
log.push(`[test] driving keys: ${(held & 0x4c00) === 0x4c00 ? 'OK' : `FAILED (buttons ${(held >>> 0).toString(16)})`}`);
// upstream's developer keys are off in the web build (src/CMakeLists.txt): F1 wireframe, F8 load state (one client only: desync)
const before = log.length;
for (const key of ['F1', 'F8']) await page.keyboard.press(key);
await page.waitForTimeout(1000);
// hidden tab in solo: sound muted (the music would hang on held notes at ~1 frame/s), back when shown again.
// Also checks that SDL's audio context is still where web/boot.js looks for it (Module.SDL3.audioContext).
const audioState = () => page.evaluate(() => Module.SDL3?.audioContext?.state ?? 'no context');
const setHidden = (h) => page.evaluate((h) => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); document.dispatchEvent(new Event('visibilitychange')); }, h);
await setHidden(true); await page.waitForTimeout(500);
const hiddenSound = await audioState();
await setHidden(false); await page.waitForTimeout(500);
const shownSound = await audioState();
log.push(`[test] hidden tab sound: ${hiddenSound === 'suspended' && shownSound === 'running' ? 'muted, then back' : `FAILED (hidden ${hiddenSound}, shown ${shownSound})`}`);
log.push(`[test] debug keys ${log.slice(before).some((l) => /wireframe|state|replay/i.test(l)) ? 'ACTIVE' : 'off'}`);
fs.writeFileSync(`${out}/web.log`, log.join('\n'));
await browser.close();
console.log(`capture: ${out}/web.png, console: ${out}/web.log (${log.length} lines)`);
