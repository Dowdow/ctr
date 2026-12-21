// Server test (no browser, no disc): gzipped wasm, build check, rooms, ping/pong, race rules, race options, cups,
// limits (oversized messages, floods, silent clients, racers sending no input, unknown room codes, rooms per address,
// cross-origin sockets, slow headers), security headers. ~1 min (the silent client takes 40 s).
// The rules alone are unit tested in server/tests/ (no network); this one checks the running server from outside.
// Usage: node server-web.mjs ws://host:port   (Node >= 22, global WebSocket). From the repo:
//   docker run -d --name ctr-web-srv --network ctrnet -e TRUSTED_PROXIES=172.16.0.0/12 ctr:web
//   docker run --rm --network ctrnet -v "$PWD/tests:/t:ro" node:22-alpine node /t/server-web.mjs ws://ctr-web-srv:8080
// The server must run as in production, plus TRUSTED_PROXIES covering this container's address (the test plays the
// reverse proxy to pick its X-Forwarded-For addresses) and without CTR_TEST_MODE (checked).
// Exits at the first failed check ("FAIL ..."), else prints "all server checks passed".
import net from 'node:net';

const base = process.argv[2] || 'ws://localhost:8080';
const fail = (m) => {
  console.error(`FAIL ${m}`);
  process.exit(1);
};
const ok = (m) => console.log(`ok   ${m}`);
const http = base.replace(/^ws/, 'http');
const build = (await (await fetch(`${http}/net.js`)).text()).match(/const BUILD = '(\w+)'/)[1];

// opens a room socket and collects its JSON messages
function join(room, name, create, v = build) {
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
const input = (frame) => new Uint8Array([frame, 0, 0, 0, 1, 0, 0, 0, 0x80, 0x80, 0, 0]);
const error = (ws, re) => ws.msgs.some((m) => m.t === 'error' && re.test(m.message));
// a raw WebSocket handshake (headers of our choice, e.g. X-Forwarded-For); resolves with what the server sent back
function rawJoin(path, headers = '') {
  return new Promise((resolve) => {
    const s = net.connect(new URL(base).port || 80, new URL(base).hostname);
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

const wasm = await fetch(`${http}/ctr_web.wasm`, { headers: { 'accept-encoding': 'gzip' } });
if (wasm.headers.get('content-encoding') !== 'gzip') fail('wasm not served gzipped');
ok(`wasm served gzipped (build ${build})`);

const old = await join(room, 'Old', true, 'oldbuild');
await until('old build refused', () => old.msgs.some((m) => m.t === 'error' && /new version/.test(m.message)), 3000);
await old.closed;
ok('page from another build refused');

for (const [r, n, what] of [
  ['AB', 'Host', 'short code'],
  [room, 'H', 'one-letter name'],
  [room, 'x'.repeat(17), '17-letter name'],
]) {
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
guest.send(input(3));
await until(
  'race input relayed with the sender slot',
  () => host.inputs.some((b) => b.length === 13 && b[0] === 1 && b[1] === 3),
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

// race options: cheats limited to the allowed bits (no invisibility 0x8000), two starting items drop both, laps 1/3/5/7
// (else 3), bot difficulty 0-3 (medium by default, higher clamped to 3), sent to everyone in "start"
{
  const optRoom = code();
  const h = await join(optRoom, 'OptHost', true);
  await until('options host welcome', () => h.msgs.some((m) => m.t === 'welcome'), 3000);
  const lastRoom = () => h.msgs.findLast((m) => m.t === 'room');
  if (lastRoom().difficulty !== 1 || lastRoom().cheats !== 0) fail('default options');
  h.send(JSON.stringify({ t: 'settings', track: 3, laps: 1, cheats: 0x200 | 0x80000 | 0x8000 | 0x1, difficulty: 9 }));
  await until(
    'options set',
    () => lastRoom().laps === 1 && lastRoom().cheats === (0x200 | 0x80000) && lastRoom().difficulty === 3,
    3000,
  );
  h.send(JSON.stringify({ t: 'settings', track: 3, laps: 3, cheats: 0x400 | 0x400000 | 0x10000 }));
  await until('two starting items dropped', () => lastRoom().cheats === 0x10000 && lastRoom().difficulty === 1, 3000);
  h.send(JSON.stringify({ t: 'start' }));
  await until(
    'options in start',
    () => h.msgs.some((m) => m.t === 'start' && m.cheats === 0x10000 && m.difficulty === 1),
    3000,
  );
  h.close();
  ok('race options: allowed cheats only, one starting item, 1 lap, bot difficulty');
}

// cups: the server picks the cup's tracks, counts the host's result once per race (9/6/3/1 by character),
// locks characters until the cup is over, starts a new cup after the 4th race
{
  const cupRoom = code();
  const h = await join(cupRoom, 'CupHost', true);
  await until('cup host welcome', () => h.msgs.some((m) => m.t === 'welcome'), 3000);
  const g = await join(cupRoom, 'CupGuest');
  await until('cup guest in room', () => h.msgs.some((m) => m.t === 'room' && m.players.length === 2), 3000);
  const lastRoom = () => h.msgs.findLast((m) => m.t === 'room');
  h.send(JSON.stringify({ t: 'settings', track: 3, laps: 3, cup: 2 })); // Crystal Cup: 6, 0, 1, 8
  await until('cup set', () => lastRoom()?.cup === 2, 3000);
  const tracks = [];
  for (let race = 0; race < 4; race++) {
    const seen = h.msgs.length;
    h.send(JSON.stringify({ t: 'start' }));
    await until(`cup race ${race + 1} started`, () => h.msgs.slice(seen).some((m) => m.t === 'start'), 3000);
    tracks.push(h.msgs.slice(seen).find((m) => m.t === 'start').track);
    if (race === 0) {
      g.send(JSON.stringify({ t: 'pick', character: 9 }));
      await until('pick refused during a cup', () => error(g, /locked/), 3000);
    }
    g.send(JSON.stringify({ t: 'result', order: [1, 0, 5] })); // not the host: ignored
    h.send(JSON.stringify({ t: 'result', order: [0, 0, 5, 1, 7, 99] })); // duplicate and out of range skipped
    h.send(JSON.stringify({ t: 'result', order: [5, 1, 0] })); // second result for the race: ignored
    for (const ws of [h, g]) ws.send(JSON.stringify({ t: 'lobby' }));
    await until(
      `cup race ${race + 1} counted`,
      () => lastRoom()?.cupRace === race + 1 && lastRoom().players.every((p) => p.inLobby),
      3000,
    );
  }
  const p = lastRoom().points;
  if (tracks.join() !== '6,0,1,8') fail(`cup tracks ${tracks}`);
  if (p[0] !== 36 || p[5] !== 24 || p[1] !== 12 || p[7] !== 4) fail(`cup points ${p}`);
  g.send(JSON.stringify({ t: 'pick', character: 9 }));
  await until('pick allowed after the cup', () => lastRoom().players.some((pl) => pl.character === 9), 3000);
  h.send(JSON.stringify({ t: 'start' }));
  await until('new cup', () => lastRoom()?.cupRace === 0 && lastRoom().points.every((x) => x === 0), 3000);
  h.close();
  g.close();
  ok('cups: tracks from the server, host result counted once, characters locked, new cup after 4 races');
}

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
let frame = 0;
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

// a client that completes the handshake then goes silent (dead network, no pong) must be dropped (40 s of silence)
const raw = net.connect(new URL(base).port || 80, new URL(base).hostname);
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
if (/Too many/.test(await rawJoin(`/ws?room=${room}&name=Other&v=${build}`, 'X-Forwarded-For: 198.51.100.255\r\n')))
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
    const s = net.connect(new URL(base).port || 80, new URL(base).hostname);
    const t0 = Date.now();
    const drip = slow && setInterval(() => s.write('X'), 1000);
    if (slow) s.write('GET / HTTP/1.1\r\nHost: x\r\nX-Slow: ');
    s.on('error', () => {});
    s.on('close', () => {
      clearInterval(drip);
      resolve(Date.now() - t0 < ms);
    });
    setTimeout(() => s.destroy(), ms);
  });
const [idleClosed, slowClosed] = await Promise.all([closedWithin(13000, false), closedWithin(13000, true)]);
if (!idleClosed) fail('idle socket still open after 13 s');
if (!slowClosed) fail('slow headers still open after 13 s');
ok('idle socket and slow headers closed by the header timeout');

console.log('all server checks passed');
