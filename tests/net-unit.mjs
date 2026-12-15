// Unit test of the lockstep buffers in web/net.js (no browser, no server, no disc).
// Usage: node net-unit.mjs <path to web/net.js>   (Node >= 22)
import fs from 'fs';
import vm from 'vm';
const fail = (m) => { console.error(`FAIL ${m}`); process.exit(1); };
const ok = (m) => console.log(`ok   ${m}`);

const ctx = { location: { search: '', protocol: 'http:', host: 'x' }, URLSearchParams, console, Map, Uint32Array, DataView, ArrayBuffer };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(process.argv[2] || 'web/net.js', 'utf8') + '\nglobalThis.net = net;', ctx);
const { net } = ctx;
// a relayed input: [slot][frame u32][buttons u32][sticks u32], little endian
const relayed = (slot, frame, buttons) => {
  const dv = new DataView(new ArrayBuffer(13));
  dv.setUint8(0, slot); dv.setUint32(1, frame, true); dv.setUint32(5, buttons, true); dv.setUint32(9, 0x8080, true);
  return dv;
};

net.slot = 0;
net.ws = { send() {}, close() {}, readyState: 1 }; // connected (without a socket, the others count as gone)
net.begin([{ slot: 0, character: 0 }, { slot: 5, character: 1 }], 3);
if (net.race.me !== 0 || net.race.humans !== 2) fail('roster');

// the first input received for a frame is kept: a second one would reach some clients before they play it
net.onInput(relayed(5, 3, 1));
net.onInput(relayed(5, 3, 2));
const f3 = net.inputs.get(3)[1];
if (f3[0] !== 1) fail(`second input for a frame replaced the first (buttons ${f3[0]})`);
ok('first input for a frame kept, a second one ignored');

// frames before the delay are neutral for everyone; once played, a late input for them is dropped (never collected)
const f0 = net.frame(0, 0x10, 0x8080);
if (!f0 || f0[2] !== 0) fail('frame 0 not neutral for the other human');
net.onInput(relayed(5, 0, 7));
if (net.inputs.has(0)) fail('late input for a played frame kept');
ok('late input for a played frame dropped');

// a frame waits for every human, and plays once the missing input arrives
net.frame(1, 0, 0x8080); net.frame(2, 0, 0x8080);
if (net.frame(3, 0, 0x8080)?.[2] !== 1) fail('frame 3 should play with the input received');
if (net.frame(4, 0, 0x8080) !== null) fail('frame 4 played without the other human');
net.onInput(relayed(5, 4, 4));
if (net.collect(4)?.[2] !== 4) fail('frame 4 not played once its input arrived');
ok('a frame waits for every human');

// a human who left: neutral inputs flagged GONE after its last frame, on every client alike
net.onText({ t: 'left', slot: 5, after: 5 });
net.onInput(relayed(5, 5, 9));
if (net.frame(5, 0, 0x8080)?.[2] !== 9) fail('input sent before leaving not played');
if ((net.frame(6, 0, 0x8080)?.[2] >>> 0) !== 0x80000000) fail('no GONE flag after the last frame');
ok('a human who left: its inputs until it left, then GONE');
console.log('all net.js checks passed');
