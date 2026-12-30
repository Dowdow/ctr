// Unit test of the lockstep buffers in web/net.js and of the gamepad mapping in web/pads.js (same folder; no browser,
// no server, no disc): net.js runs in a vm context with
// just the globals it touches, the socket is a stub, inputs and messages are fed to net.onInput / net.onText.
// Usage: node net-unit.mjs <path to web/net.js>   (Node >= 22). From the repo:
//   docker run --rm -v "$PWD/tests:/t:ro" -v "$PWD/web:/w:ro" node:26-alpine node /t/net-unit.mjs /w/net.js
// Exits at the first failed check ("FAIL ..."), else prints "all net.js checks passed".
import fs from 'node:fs';
import vm from 'node:vm';

const fail = (m) => {
  console.error(`FAIL ${m}`);
  process.exit(1);
};
const ok = (m) => console.log(`ok   ${m}`);

const ctx = {
  location: { search: '', protocol: 'http:', host: 'x' },
  document: { hidden: false },
  URLSearchParams,
  console,
  Map,
  Uint32Array,
  DataView,
  ArrayBuffer,
  Infinity,
  WebSocket: { OPEN: 1 },
  clearInterval,
};
vm.createContext(ctx);
vm.runInContext(`${fs.readFileSync(process.argv[2] || 'web/net.js', 'utf8')}\nglobalThis.net = net;`, ctx);
const { net } = ctx;
// a relayed input: [slot][frame u32][buttons u32][sticks u32], little endian
const relayed = (slot, frame, buttons) => {
  const dv = new DataView(new ArrayBuffer(13));
  dv.setUint8(0, slot);
  dv.setUint32(1, frame, true);
  dv.setUint32(5, buttons, true);
  dv.setUint32(9, 0x8080, true);
  return dv;
};

net.slot = 0;
net.ws = { send() {}, close() {}, readyState: 1 }; // connected (without a socket, the others count as gone)

// someone leaves the room before any race: nothing to do (it threw: driverOf was still null)
net.onText({ t: 'left', slot: 3, after: 0 });
net.checkHash(3, 30, 1);
if (net.theirHashes.length) fail('hash kept outside a race');
ok('departure and hash before the first race ignored');
net.begin(
  [
    { slot: 0, character: 0 },
    { slot: 5, character: 1 },
  ],
  3,
);
if (net.race.me !== 0 || net.race.humans !== 2) fail('roster');

// the first input received for a frame is kept: a second one would reach some clients before they play it
net.onInput(relayed(5, 3, 1));
net.onInput(relayed(5, 3, 2));
const f3 = net.inputs.get(3)[1];
if (f3[0] !== 1) fail(`second input for a frame replaced the first (buttons ${f3[0]})`);
ok('first input for a frame kept, a second one ignored');

// frames before the delay are neutral for everyone; once played, a late input for them is dropped (never collected)
const f0 = net.frame(0, 0x10, 0x8080);
if (f0?.[2] !== 0) fail('frame 0 not neutral for the other human');
net.onInput(relayed(5, 0, 7));
if (net.inputs.has(0)) fail('late input for a played frame kept');
ok('late input for a played frame dropped');

// a frame waits for every human, and plays once the missing input arrives
net.frame(1, 0, 0x8080);
net.frame(2, 0, 0x8080);
if (net.frame(3, 0, 0x8080)?.[2] !== 1) fail('frame 3 should play with the input received');
if (net.frame(4, 0, 0x8080) !== null) fail('frame 4 played without the other human');
net.onInput(relayed(5, 4, 4));
if (net.collect(4)?.[2] !== 4) fail('frame 4 not played once its input arrived');
ok('a frame waits for every human');

// a human who left: neutral inputs flagged GONE after its last frame, on every client alike
net.onText({ t: 'left', slot: 5, after: 5 });
net.onInput(relayed(5, 5, 9));
if (net.frame(5, 0, 0x8080)?.[2] !== 9) fail('input sent before leaving not played');
if (net.frame(6, 0, 0x8080)?.[2] >>> 0 !== 0x80000000) fail('no GONE flag after the last frame');
ok('a human who left: its inputs until it left, then GONE');

// hostile peer (a modified page: the server relays whatever it sends)
net.begin(
  [
    { slot: 0, character: 0 },
    { slot: 5, character: 1 },
  ],
  3,
);
for (let f = 0; f < 10; f++) {
  net.onInput(relayed(5, f + 3, 0));
  net.frame(f, 0, 0x8080);
}
net.onInput(relayed(5, 13, 0xffffffff));
if (net.inputs.get(13)[1][0] !== 0x7ffff)
  fail(`peer input not cut to the engine's buttons: ${net.inputs.get(13)[1][0].toString(16)}`);
net.onInput(relayed(5, 14, 0x40000));
if (net.inputs.get(14)[1][0] !== 0x40000) fail('△ (0x40000) lost from a peer: false "Out of sync"');
ok("peer buttons cut to the engine's, △ included: a peer can't set the GONE flag (its kart handed to the AI)");
const before = net.inputs.size;
for (let f = 0; f < 50; f++) net.onInput(relayed(5, 100000 + f * 1000, 1));
if (net.inputs.size !== before) fail('inputs for far future frames kept');
for (let f = 0; f < 50; f++) net.checkHash(5, 1000000 + f * 30, 1);
if (net.theirHashes.length) fail('hashes for far future frames kept');
net.checkHash(5, 300, 1); // a real one, ahead of us
net.hash(1000, 1); // we are far past it and never hashed frame 300: dropped
if (net.theirHashes.length) fail('old hash never compared kept');
ok('far future inputs and hashes dropped, old hashes forgotten');
net.begin(
  Array.from({ length: 12 }, (_, i) => ({ slot: i, character: i })),
  3,
);
if (net.race.humans !== 8) fail(`roster of 12 gave ${net.race.humans} humans (the engine holds 8)`);
ok('roster cut to 8 humans');

// back in the room: no race runs, a hidden tab must not keep the race's real-time mode (busy loop, sound)
net.begin(
  [
    { slot: 0, character: 0 },
    { slot: 5, character: 1 },
  ],
  3,
);
ctx.document.hidden = true;
if (!net.hiddenRace()) fail('hidden during a race with another human: not seen');
net.end();
if (net.hiddenRace()) fail('hidden in the room after a race: still taken for a race');
net.onText({ t: 'left', slot: 5, after: 9 });
net.onInput(relayed(5, 20, 1));
if (net.left.size || net.inputs.size) fail('departure or input kept after the race');
ok('after the race (end): not racing, departures and inputs ignored');

// desync detection: hashes compared whichever comes first; the trace comparison names the field and frame
const two = [
  { slot: 0, character: 0 },
  { slot: 5, character: 1 },
];
net.begin(two, 3);
const desyncs = [];
net.onDesync = (s) => desyncs.push(s);
net.hash(0, 5);
net.checkHash(5, 0, 5);
if (desyncs.length) fail('equal hashes reported as a desync');
net.hash(30, 1);
net.checkHash(5, 30, 2); // theirs after ours
net.checkHash(5, 60, 9);
net.hash(60, 8); // theirs before ours
if (desyncs.join() !== '5,5') fail(`desync not reported (${desyncs})`);
net.trace(1, Uint32Array.of(1, 2));
const [d, ...more] = net.traceDiff(new Map([[1, Uint32Array.of(1, 3)]]));
if (more.length || d?.field !== 'rand' || d.frame !== 1) fail('trace difference missed');
ok('desync and trace differences detected');

// connection lost while the engine waits for a frame: the race goes on without the others
net.begin(two, 3);
for (let f = 0; f < 3; f++) net.frame(f, 0, 0x8080);
let got;
net.waitFrame(3).then((v) => {
  got = v;
});
net.leave();
await new Promise((r) => setTimeout(r, 0));
if (got?.[2] >>> 0 !== 0x80000000) fail('race stuck after losing the connection');
ok('connection lost while waiting: the race goes on');

// gamepads (web/pads.js): what the engine receives for a pad's raw buttons and axes
let pad;
const web = (process.argv[2] || 'web/net.js').replace(/net\.js$/, '');
const pageCtx = {
  navigator: { getGamepads: () => [pad] },
  document: { hasFocus: () => true },
  localStorage: { getItem: () => null },
  addEventListener() {},
  console,
};
vm.createContext(pageCtx);
const padSources = ['pad-profiles.js', 'pads.js'].map((f) => fs.readFileSync(web + f, 'utf8')).join('\n');
vm.runInContext(`${padSources}\nglobalThis.pads = pads;`, pageCtx);
function expectPad(what, id, mapping, button, axes, buttons, stickX) {
  const pressed = (i) => ({ pressed: i === button, value: 0 });
  pad = { id, mapping, axes, connected: true, index: 0, buttons: Array.from({ length: 17 }, (_, i) => pressed(i)) };
  const [held, sticks] = pageCtx.pads.read(1);
  if ((held & 0xffff) !== buttons || (sticks & 0xff) !== stickX)
    fail(`${what}: buttons ${(held & 0xffff).toString(16)}, stick ${sticks & 0xff}`);
}
expectPad('standard pad, drifting stick', 'Std', 'standard', 0, [0.1, 0, 0, 0], 0x4000, 0x80);
expectPad('worn stick', 'Std', 'standard', -1, [0.9, 0, 0, 0], 0, 255);
const POWERA = 'PowerA (Vendor: 20d6 Product: a713)'; // web/pad-profiles.js: d-pad as a hat on axis 9
const hat = (v) => [0, 0, 0, 0, 0, 0, 0, 0, 0, v];
expectPad('profile button', POWERA, '', 1, hat(1.28), 0x4000, 0x80);
expectPad('hat up', POWERA, '', -1, hat(-1), 0x10, 0x80);
expectPad('hat right', POWERA, '', -1, hat(-3 / 7), 0x20, 0x80);
ok('gamepads: standard, profile, hat, dead zone, worn stick');

// rumble: only to a pad in use (used last, then at rest), stopped once
const effects = [];
const effect = async (e) => {
  effects.push(e);
};
expectPad('pad used', 'Std', 'standard', 0, [0, 0, 0, 0], 0x4000, 0x80);
expectPad('pad at rest', 'Std', 'standard', -1, [0, 0, 0, 0], 0, 0x80);
pad.vibrationActuator = {
  playEffect: (_, e) => effect([e.weakMagnitude, e.strongMagnitude]),
  reset: () => effect('reset'),
};
pageCtx.pads.rumble(255, 255);
if (effects.length) fail('rumble while the option is off (default)');
pageCtx.pads.rumbleLevel = 0.5;
for (const motors of [
  [0, 0],
  [255, 0],
  [0, 255],
  [0, 0],
  [0, 0],
])
  pageCtx.pads.rumble(...motors);
if (JSON.stringify(effects) !== '[[0.5,0],[0,0.5],"reset"]') fail(`rumble: ${JSON.stringify(effects)}`);
pageCtx.document.hasFocus = () => false;
pageCtx.pads.rumble(255, 255);
if (effects.length !== 3) fail('rumble in a page without focus');
ok('rumble: off by default, strength, small and big motors, stop, focus');
console.log('all net.js checks passed');
