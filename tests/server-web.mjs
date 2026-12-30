// The running server from outside: limits, build check, race rules, headers (~1 min: the silent client takes 40 s). The
// rules alone: server/tests/.
// Usage: node server-web.mjs ws://host:port [ws://host:port]   (the second one: a server with SERVER_PASSWORD=s3cret,
//   checked first; Node >= 22, global WebSocket). From the repo:
//   docker run -d --name ctr-web-srv --network ctrnet -e TRUSTED_PROXIES=172.16.0.0/12 ctr:web
//   docker run --rm --network ctrnet -v "$PWD/tests:/t:ro" node:26-alpine node /t/server-web.mjs ws://ctr-web-srv:8080
// The server must run as in production, plus TRUSTED_PROXIES covering this container's address (the test plays the
// reverse proxy to pick its X-Forwarded-For addresses) and without CTR_TEST_MODE (checked).
import net from 'node:net';

const base = process.argv[2] || 'ws://localhost:8080';
const fail = (m) => {
  console.error(`FAIL ${m}`);
  process.exit(1);
};
const ok = (m) => console.log(`ok   ${m}`);
const http = base.replace(/^ws/, 'http');
for (let i = 0; i < 50 && !(await fetch(http).catch(() => null)); i++) await new Promise((r) => setTimeout(r, 200));
const build = (await (await fetch(http)).text()).match(/name="build" content="(\w+)"/)[1];

// opens a room socket and collects its JSON messages
function join(room, name, create, v = build) {
  /** @type {any} the socket, plus what it received */
  const ws = new WebSocket(`${base}/ws?room=${room}&name=${name}&v=${v}${create ? '&create=1' : ''}`);
  ws.msgs = [];
  ws.inputs = [];
  ws.binaryType = 'arraybuffer';
  ws.onmessage = (e) =>
    typeof e.data === 'string' ? ws.msgs.push(JSON.parse(e.data)) : ws.inputs.push(new Uint8Array(e.data));
  ws.closed = new Promise((r) => (ws.onclose = r));
  return new Promise((r, j) => {
    ws.onopen = () => r(ws);
    ws.onerror = j;
  });
}
const until = async (what, cond, ms) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await new Promise((r) => setTimeout(r, 100))) if (cond()) return;
  fail(what);
};
const code = () => `T${Math.random().toString(36).slice(2, 5).toUpperCase().padEnd(3, '0')}`;
const room = code();
const FIRST_FRAME = 2; // sent by a page: the default input delay (server/src/config.rs)
const input = (frame) => new Uint8Array([frame, 0, 0, 0, 1, 0, 0, 0, 0x80, 0x80, 0, 0]);
const error = (ws, re) => ws.msgs.some((m) => m.t === 'error' && re.test(m.message));
// a raw WebSocket handshake (headers of our choice, e.g. X-Forwarded-For); resolves with what the server sent back
function rawJoin(path, headers = '') {
  return new Promise((resolve) => {
    const s = net.connect(Number(new URL(base).port) || 80, new URL(base).hostname);
    let got = '';
    s.on('data', (d) => {
      got += d.toString('latin1');
    });
    s.on('close', () => resolve(got));
    s.write(
      `GET ${path} HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n${headers}` +
        'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n',
    );
    setTimeout(() => s.destroy(), 2000);
  });
}

// server password: rooms only after the right one, as the first message
if (process.argv[3]) {
  for (let i = 0; i < 50 && !(await fetch(process.argv[3].replace(/^ws/, 'http')).catch(() => null)); i++)
    await new Promise((r) => setTimeout(r, 200));
  const enter = async (first, query = `room=${code()}&name=Host&create=1`) => {
    const ws = new WebSocket(`${process.argv[3]}/ws?${query}&v=${build}`);
    ws.onopen = () => ws.send(JSON.stringify(first));
    const { data } = await new Promise((r) => (ws.onmessage = r));
    ws.close(); // open, it would keep node running
    return JSON.parse(data);
  };
  for (const first of [{ t: 'password', password: '' }, { t: 'password', password: 'wrong' }, { t: 'start' }]) {
    const m = await enter(first);
    const c = await enter(first, 'check=1');
    if ([m, c].some((x) => x.t !== 'error' || x.password !== true))
      fail(`server password: ${JSON.stringify([first, m, c])}`);
  }
  if ((await enter({ t: 'password', password: 's3cret' })).t !== 'welcome') fail('right server password refused');
  if ((await enter({ t: 'password', password: 's3cret' }, 'check=1')).t !== 'unlocked') fail('password check refused');
  ok('server password: asked for, wrong one refused, right one accepted');
}

const wasm = await fetch(`${http}/ctr_web.wasm`, { headers: { 'accept-encoding': 'gzip' } });
if (wasm.headers.get('content-encoding') !== 'gzip') fail('wasm not served gzipped');
ok(`wasm served gzipped (build ${build})`);

const old = await join(room, 'Old', true, 'oldbuild');
await until('old build refused', () => old.msgs.some((m) => m.t === 'error' && /new version/.test(m.message)), 3000);
await old.closed;
ok('page from another build refused');

// the other bad codes and names: server/tests/rooms.rs
const bad = await join('AB', 'Host', true);
await until('short code refused', () => bad.msgs.some((m) => m.t === 'error'), 3000);
await bad.closed;
ok('short code refused');

const host = await join(room, 'Host', true);
await until('host welcome', () => host.msgs.some((m) => m.t === 'welcome' && m.slot === 0), 3000);
const guest = await join(room, 'Guest');
await until('guest in room', () => host.msgs.some((m) => m.t === 'room' && m.players.length === 2), 3000);
ok('host and guest in one room');

guest.send(JSON.stringify({ t: 'ping', id: 1234.5 }));
await until('pong to the sender only', () => guest.msgs.some((m) => m.t === 'pong' && m.id === 1234.5), 3000);
if (host.msgs.some((m) => m.t === 'pong')) fail('pong sent to another player');
ok('ping answered to the sender only');

// race rules: only the host starts, characters are distinct, nobody starts while someone races
guest.send(JSON.stringify({ t: 'start' }));
await until('guest start refused', () => error(guest, /Only the host/), 3000);
guest.send(JSON.stringify({ t: 'pick', character: 0 })); // the host's
await until('taken character refused', () => error(guest, /taken/), 3000);
// inputs from someone not in a race are not relayed
guest.send(input(1));
await new Promise((r) => setTimeout(r, 500));
if (host.inputs.length) fail('input relayed from a player in the lobby');
host.send(JSON.stringify({ t: 'start' }));
await until(
  'race started',
  () => [host, guest].every((ws) => ws.msgs.some((m) => m.t === 'start' && m.roster.length === 2)),
  3000,
);
if (host.msgs.find((m) => m.t === 'start').testMode !== false)
  fail('test mode is on (CTR_TEST_MODE): pages could use their test switches');
guest.send(input(FIRST_FRAME));
await until(
  'race input relayed with the sender slot',
  () => host.inputs.some((b) => b.length === 13 && b[0] === 1 && b[1] === FIRST_FRAME),
  3000,
);
host.send(JSON.stringify({ t: 'start' }));
await until('start while racing refused', () => error(host, /still racing/), 3000);
for (const ws of [host, guest]) ws.send(JSON.stringify({ t: 'lobby' }));
await until(
  'both back in the lobby',
  () => host.msgs.at(-1)?.t === 'room' && host.msgs.at(-1).players.every((p) => p.inLobby),
  3000,
);
ok('race rules: host only, distinct characters, not while racing; inputs relayed only from racers');

// a racer whose page froze (no input, but the browser still answers pings) is dropped after 30 s: the others wait for
// it. Runs in the background while the checks below go on.
const stallRoom = code();
const racer = await join(stallRoom, 'Racer', true);
await until('racer welcome', () => racer.msgs.some((m) => m.t === 'welcome'), 3000);
await join(stallRoom, 'Frozen'); // stays silent
await until('frozen in room', () => racer.msgs.some((m) => m.t === 'room' && m.players.length === 2), 3000);
racer.send(JSON.stringify({ t: 'start' }));
// a host alone in its race sends no input (its page runs a solo race): it must not be dropped
const loner = await join(code(), 'Loner', true);
await until('loner welcome', () => loner.msgs.some((m) => m.t === 'welcome'), 3000);
loner.send(JSON.stringify({ t: 'start' }));
let frame = FIRST_FRAME;
const keepRacing = setInterval(() => racer.send(input(frame++ & 0xff)), 1000);
const stallStart = Date.now();
const stalled = until(
  'racer sending no input dropped',
  () => racer.msgs.some((m) => m.t === 'left' && m.slot === 1),
  50000,
).then(() => {
  clearInterval(keepRacing);
  return (Date.now() - stallStart) / 1000;
});

const dup = await join(room, 'Dup', true);
await until('duplicate room refused', () => dup.msgs.some((m) => m.t === 'error'), 3000);
await dup.closed;
ok('duplicate room code refused');

guest.send('x'.repeat(4096));
await Promise.race([guest.closed, new Promise((r) => setTimeout(r, 3000))]);
if (guest.readyState !== WebSocket.CLOSED) fail('oversized message did not close the socket');
await until('guest removed after oversized message', () => host.msgs.some((m) => m.t === 'left' && m.slot === 1), 3000);
ok('oversized message closes the socket');

// over 600 messages per 5 s: dropped (a flood would fill the other players' queues)
const spammer = await join(room, 'Spam');
for (let i = 0; i < 1000; i++) spammer.send(JSON.stringify({ t: 'pick', character: 0 }));
await Promise.race([spammer.closed, new Promise((r) => setTimeout(r, 3000))]);
if (spammer.readyState !== WebSocket.CLOSED) fail('flooding client not dropped');
if (host.readyState !== WebSocket.OPEN) fail('host dropped by the flood');
ok('flooding client dropped, host kept');

const page = await fetch(`${http}/`);
for (const h of ['content-security-policy', 'x-content-type-options', 'referrer-policy', 'permissions-policy'])
  if (!page.headers.get(h)) fail(`missing header ${h}`);
ok('security headers present');

// what index.html loads, and the license files the page links to
const loaded = [...(await page.text()).matchAll(/(?:src|href)="\.\/(assets\/[^"]+)"/g)].map((m) => m[1]);
if (!loaded.some((f) => f.endsWith('.js')) || !loaded.some((f) => f.endsWith('.css'))) fail(`page files: ${loaded}`);
for (const f of loaded) {
  const r = await fetch(`${http}/${f}`, { headers: { 'accept-encoding': 'gzip' } });
  if (!r.ok || r.headers.get('content-encoding') !== 'gzip') fail(`${f}: ${r.status}, not gzipped or missing`);
}
for (const f of [
  'LICENSE-GPL-3.0.txt',
  'ctr-native-THIRD_PARTY_NOTICES.md',
  'rust-crates.txt',
  'LICENSE-vue.txt',
  'LICENSE-tailwindcss.txt',
])
  if (!(await fetch(`${http}/licenses/${f}`)).ok) fail(`licenses/${f} missing`);
ok('page files gzipped, license files present');

// a client that completes the handshake then goes silent (dead network, no pong) must be dropped (40 s of silence)
const raw = net.connect(Number(new URL(base).port) || 80, new URL(base).hostname);
raw.write(
  `GET /ws?room=${room}&name=Ghost&v=${build} HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
    'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n',
);
await until(
  'ghost joins',
  () => host.msgs.some((m) => m.t === 'room' && m.players.some((p) => p.name === 'Ghost')),
  3000,
);
const t0 = Date.now(),
  seen = host.msgs.length;
await until('silent client dropped', () => host.msgs.slice(seen).some((m) => m.t === 'left' && m.slot === 1), 60000);
ok(
  `silent client dropped after ${((Date.now() - t0) / 1000).toFixed(0)} s, host still connected: ${host.readyState === WebSocket.OPEN}`,
);
if (host.readyState !== WebSocket.OPEN) fail('host lost its connection while idle');
raw.destroy();
ok(
  `racer sending no input dropped after ${(await stalled).toFixed(0)} s, the other racer kept: ${racer.readyState === WebSocket.OPEN}`,
);
if (racer.readyState !== WebSocket.OPEN) fail('the racer still sending inputs was dropped');
racer.close();
if (loner.readyState !== WebSocket.OPEN) fail('a racer alone in its race was dropped for sending no input');
ok('racer alone in its race kept without inputs');
loner.close();

// unknown room codes: 10 tries per address and minute, then refused even for a room that exists. The address is
// read from X-Forwarded-For (the test runs on a private network, like a reverse proxy): a random one per run.
const fakeIp = `X-Forwarded-For: 203.0.113.9, 198.51.100.${1 + Math.floor(Math.random() * 254)}\r\n`;
let tries = 0;
while (tries < 12 && !/Too many/.test(await rawJoin(`/ws?room=${code()}&name=Guess&v=${build}`, fakeIp))) tries++;
if (tries !== 10) fail(`unknown room codes: refused after ${tries} tries instead of 10`);
if (!/Too many/.test(await rawJoin(`/ws?room=${room}&name=Guess&v=${build}`, fakeIp)))
  fail('existing room joined after too many tries');
if (!/"welcome"/.test(await rawJoin(`/ws?room=${room}&name=Other&v=${build}`, 'X-Forwarded-For: 198.51.100.255\r\n')))
  fail('another address refused');
ok('unknown room codes: 10 tries per address, then refused (address from X-Forwarded-For)');

// rooms per address (4 by default): one client can't take every room of the server. Each raw socket stays open 2 s.
{
  const from = `X-Forwarded-For: 198.51.100.${1 + Math.floor(Math.random() * 254)}\r\n`;
  const answers = await Promise.all(
    [...Array(5)].map(() => rawJoin(`/ws?room=${code()}&name=Hoarder&v=${build}&create=1`, from)),
  );
  const refused = answers.filter((a) => /Too many rooms/.test(a)).length;
  if (refused !== 1) fail(`rooms per address: ${refused} of 5 refused instead of 1`);
  // IPv6: counted per /64 (a home has billions of addresses)
  const prefix = `X-Forwarded-For: 2001:db8:${Math.floor(Math.random() * 0xffff).toString(16)}:1`;
  const answers6 = await Promise.all(
    [...Array(5)].map((_, i) =>
      rawJoin(`/ws?room=${code()}&name=Hoarder&v=${build}&create=1`, `${prefix}::${i + 1}\r\n`),
    ),
  );
  if (answers6.filter((a) => /Too many rooms/.test(a)).length !== 1)
    fail('rooms per address: an IPv6 /64 is not one address');
  ok('rooms per address: the 5th refused, IPv6 counted per /64');
}

// a WebSocket opened by another site's page (its visitors' browsers) is refused before it reaches a room
if (!/^HTTP\/1.1 403/.test(await rawJoin(`/ws?room=${room}&name=Evil&v=${build}`, 'Origin: https://evil.example\r\n')))
  fail('cross-origin WebSocket accepted');
if (!/^HTTP\/1.1 101/.test(await rawJoin(`/ws?room=${room}&name=Same&v=${build}`, 'Origin: http://x\r\n')))
  fail('same-origin WebSocket refused');
ok('cross-origin WebSocket refused, same origin accepted');
host.close();
// slowloris: a socket that sends nothing, or its headers a byte at a time, is closed after the 10 s header timeout
// (each would otherwise hold a server socket forever)
const closedWithin = (ms, slow) =>
  new Promise((resolve) => {
    const s = net.connect(Number(new URL(base).port) || 80, new URL(base).hostname);
    const t0 = Date.now();
    const drip = slow && setInterval(() => s.write('X'), 1000);
    if (slow) s.write('GET / HTTP/1.1\r\nHost: x\r\nX-Slow: ');
    s.on('error', () => {});
    s.on('close', () => {
      clearInterval(drip);
      const dt = Date.now() - t0;
      resolve(dt > 8000 && dt < ms); // sooner: refused or crashed, not the timeout
    });
    setTimeout(() => s.destroy(), ms);
  });
const [idleClosed, slowClosed] = await Promise.all([closedWithin(13000, false), closedWithin(13000, true)]);
if (!idleClosed) fail('idle socket not closed after about 10 s');
if (!slowClosed) fail('slow headers not closed after about 10 s');
ok('idle socket and slow headers closed by the header timeout');

console.log('all server checks passed');
