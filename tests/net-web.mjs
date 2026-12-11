// Two-player online smoke test: two pages join the same room, the host starts, both hold accelerate.
// Checks lockstep through the console ("[net] in sync" / "[net] DESYNC") and captures both screens.
// Usage: node net-web.mjs <url> <path to ctr-u.bin> <seconds> <output dir>
import { chromium } from 'playwright';
import fs from 'fs';
const [url, bin, secs = '40', out = '/out'] = process.argv.slice(2);
const gl = process.env.CHROME_GL === 'gl' ? ['--use-angle=gl', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const browser = await chromium.launch({ args: ['--use-gl=angle', ...gl, '--js-flags=--max-old-space-size=4096', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] });
const log = [];
// keep the console of a page that crashes (end of race bug): the log is written even when the test throws
process.on('exit', () => fs.writeFileSync(`${out}/net.log`, log.join('\n')));
async function player(name, code) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 960 } })).newPage();
  page.on('console', (m) => log.push(`[${name}] [${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => log.push(`[${name}] [pageerror] ${e.message}\n${e.stack}`));
  page.on('crash', () => log.push(`[${name}] [crash] page crashed`));
  // per-frame simulation snapshots compared at the end; humans get an item every 5 s (same on both pages)
  // FINISH=1: the guest finishes at its first line crossing (end of race test)
  await page.goto(`${url}?trace&testitems${process.env.FINISH ? '&testfinish' : ''}`);
  await page.setInputFiles('#disc', bin);
  await page.waitForFunction(() => !document.getElementById('start').disabled, null, { timeout: 60000 });
  await page.click('#start');
  await page.waitForSelector('#lobby:not([hidden])', { timeout: 90000 });
  // typed key by key: checks SDL does not swallow keyboard input outside the canvas
  await page.locator('#name').pressSequentially(name);
  if (code) { await page.locator('#code').pressSequentially(code); await page.click('#join'); }
  else await page.click('#host');
  await page.waitForSelector('#room:not([hidden])', { timeout: 20000 });
  return page;
}
const a = await player('Ann');
const code = await a.textContent('#room-code');
log.push(`[test] room ${code}, typed name: ${await a.inputValue('#name')}`);
const b = await player('Bob', code);
// the name is remembered (localStorage): a new tab of the same browser has it prefilled
const again = await a.context().newPage();
await again.goto(url);
log.push(`[test] name remembered: ${(await again.inputValue('#name')) === 'Ann' ? 'yes' : 'NO'}`);
await again.close();
await a.waitForFunction(() => document.querySelectorAll('#players li').length === 2, null, { timeout: 20000 });
// host changes the track (TRACK=n, default Coco Park): guests must follow
const track = process.env.TRACK || '14';
await a.selectOption('#track', track);
await b.waitForFunction((t) => document.getElementById('track').value === t, track, { timeout: 5000 });
log.push('[test] guest sees the host track');
log.push('[test] both players in the room');
await a.screenshot({ path: `${out}/net-lobby.png` });
await a.click('#go');
await Promise.all([a, b].map((p) => p.waitForSelector('#lobby', { state: 'hidden', timeout: 20000 })));
log.push('[test] race started on both pages');
await a.waitForTimeout(8000); // loading + flyover
await Promise.all([a, b].map((p) => p.keyboard.down('c')));
// the guest uses its items (key V) twice a second: desyncs were reported when a guest fires items
const fire = setInterval(() => b.keyboard.press('v').catch(() => {}), 500);
// FINISH: watch the guest's wasm memory and frame each 250 ms (the end of race crash killed the tab)
const watch = process.env.FINISH && setInterval(() => b.evaluate(() => `JS heap ${performance.memory.usedJSHeapSize >> 20} MB, frame ${net.traces.size}`)
  .then((m) => log.push(`[test] guest: ${m}`)).catch(() => {}), 250);
for (let t = 5; t <= Number(secs); t += 5) {
  await a.waitForTimeout(5000);
  await a.screenshot({ path: `${out}/net-a-${String(t).padStart(2, '0')}.png` });
  await b.screenshot({ path: `${out}/net-b-${String(t).padStart(2, '0')}.png` });
}
clearInterval(fire);
clearInterval(watch);
// compare the snapshots of both players: first frame and fields that differ
const bTraces = await b.evaluate(() => [...net.traces].map(([f, v]) => [f, [...v]]));
const diff = await a.evaluate((t) => net.traceDiff(new Map(t.map(([f, v]) => [f, Uint32Array.from(v)]))), bTraces);
const heldItems = await b.evaluate(() => [...net.traces.values()].filter((v) => v[TRACE_FIELDS.indexOf(`driver${net.race.me}.numItems`)] > 0).length);
log.push(`[test] traces: ${bTraces.length} frames, guest held an item during ${heldItems} frames`);
// frame at which each human finished the race (ACTION_RACE_FINISHED = 0x2000000), from the guest's traces
log.push(`[test] finished: ${await b.evaluate(() => [0, 1].map((d) => {
  const i = TRACE_FIELDS.indexOf(`driver${d}.actions`);
  const hit = [...net.traces].find(([, v]) => v[i] & 0x2000000);
  return `driver${d} ${hit ? `at frame ${hit[0]}` : 'no'}`;
}).join(', '))}`);
log.push(diff.length ? `[test] TRACE DIFF (first frame per field): ${diff.slice(0, 15).map((d) => `${d.field}@${d.frame} (${d.mine} vs ${d.theirs})`).join(', ')}` : '[test] traces identical');
// B loses its connection mid-race: both races must go on (B alone, A without B), B shows a notice
await b.evaluate(() => net.ws.close());
const frames = () => Promise.all([a, b].map((p) => p.evaluate(() => net.lastSent)));
const before = await frames();
await a.waitForTimeout(3000);
const after = await frames();
log.push(`[test] after disconnect: A ${before[0]}→${after[0]}, B ${before[1]}→${after[1]}, B notice: ${await b.textContent('#toast')}`);
log.push(`[test] ${after[0] > before[0] && after[1] > before[1] && (await b.isVisible('#toast')) ? 'disconnect OK' : 'disconnect FAILED'}`);
await b.screenshot({ path: `${out}/net-b-disconnected.png` });
fs.writeFileSync(`${out}/net.log`, log.join('\n'));
await browser.close();
console.log(`net.log: ${log.filter((l) => l.includes('in sync')).length} in-sync checks, ${log.filter((l) => l.includes('DESYNC')).length} desyncs`);
