// Server robustness test (no browser, no disc): oversized messages, silent clients, rooms.
// Usage: node server-web.mjs ws://host:port   (Node >= 22, global WebSocket)
import net from 'net';
const base = process.argv[2] || 'ws://localhost:8080';
const fail = (m) => { console.error(`FAIL ${m}`); process.exit(1); };
const ok = (m) => console.log(`ok   ${m}`);
const http = base.replace(/^ws/, 'http');
const build = (await (await fetch(`${http}/net.js`)).text()).match(/const BUILD = '(\w+)'/)[1];

// opens a room socket and collects its JSON messages
function join(room, name, create, v = build) {
  const ws = new WebSocket(`${base}/ws?room=${room}&name=${name}&v=${v}${create ? '&create=1' : ''}`);
  ws.msgs = [];
  ws.onmessage = (e) => typeof e.data === 'string' && ws.msgs.push(JSON.parse(e.data));
  ws.closed = new Promise((r) => (ws.onclose = r));
  return new Promise((r, j) => { ws.onopen = () => r(ws); ws.onerror = j; });
}
const until = async (what, cond, ms) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await new Promise((r) => setTimeout(r, 100))) if (cond()) return;
  fail(what);
};
const room = 'T' + Math.random().toString(36).slice(2, 5).toUpperCase();

const wasm = await fetch(`${http}/ctr_web.wasm`, { headers: { 'accept-encoding': 'gzip' } });
if (wasm.headers.get('content-encoding') !== 'gzip') fail('wasm not served gzipped');
ok(`wasm served gzipped (build ${build})`);

const old = await join(room, 'Old', true, 'oldbuild');
await until('old build refused', () => old.msgs.some((m) => m.t === 'error' && /new version/.test(m.message)), 3000);
await old.closed;
ok('page from another build refused');

for (const [r, n, what] of [['AB', 'Host', 'short code'], [room, 'H', 'one-letter name'], [room, 'x'.repeat(17), '17-letter name']]) {
  const bad = await join(r, n, true);
  await until(`${what} refused`, () => bad.msgs.some((m) => m.t === 'error'), 3000);
  await bad.closed;
}
ok('short code and bad name lengths refused');

const host = await join(room, 'Host', true);
await until('host welcome', () => host.msgs.some((m) => m.t === 'welcome' && m.slot === 0), 3000);
const guest = await join(room, 'Guest');
await until('guest in room', () => host.msgs.some((m) => m.t === 'room' && m.players.length === 2), 3000);
ok('host and guest in one room');

const dup = await join(room, 'Dup', true);
await until('duplicate room refused', () => dup.msgs.some((m) => m.t === 'error'), 3000);
await dup.closed;
ok('duplicate room code refused');

guest.send('x'.repeat(4096));
await Promise.race([guest.closed, new Promise((r) => setTimeout(r, 3000))]);
if (guest.readyState !== WebSocket.CLOSED) fail('oversized message did not close the socket');
await until('guest removed after oversized message', () => host.msgs.some((m) => m.t === 'left' && m.slot === 1), 3000);
ok('oversized message closes the socket');

const spammer = await join(room, 'Spam');
for (let i = 0; i < 1000; i++) spammer.send(JSON.stringify({ t: 'pick', character: 0 }));
await Promise.race([spammer.closed, new Promise((r) => setTimeout(r, 3000))]);
if (spammer.readyState !== WebSocket.CLOSED) fail('flooding client not dropped');
if (host.readyState !== WebSocket.OPEN) fail('host dropped by the flood');
ok('flooding client dropped, host kept');

const page = await fetch(`${http}/`);
for (const h of ['content-security-policy', 'x-content-type-options', 'referrer-policy'])
  if (!page.headers.get(h)) fail(`missing header ${h}`);
ok('security headers present');

// a client that completes the handshake then goes silent (dead network, no pong) must be dropped
const raw = net.connect(new URL(base).port || 80, new URL(base).hostname);
raw.write(`GET /ws?room=${room}&name=Ghost&v=${build} HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
  'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n');
await until('ghost joins', () => host.msgs.some((m) => m.t === 'room' && m.players.some((p) => p.name === 'Ghost')), 3000);
const t0 = Date.now(), seen = host.msgs.length;
await until('silent client dropped', () => host.msgs.slice(seen).some((m) => m.t === 'left' && m.slot === 1), 60000);
ok(`silent client dropped after ${((Date.now() - t0) / 1000).toFixed(0)} s, host still connected: ${host.readyState === WebSocket.OPEN}`);
if (host.readyState !== WebSocket.OPEN) fail('host lost its connection while idle');
raw.destroy();
host.close();
console.log('all server checks passed');
