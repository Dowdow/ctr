// Online races: room connection (lobby) and lockstep input exchange with the Rust relay (server/src/main.rs).
// The engine calls frame()/waitFrame() once per race frame (src/web_race.c); each client sends its pad
// for frame + delay and plays frame N only once it has every human's pad for N.
// The delay (frames of input delay, 3 = 100 ms at 30 fps) comes from the server (env INPUT_DELAY) in "start".
const URL_PARAMS = new URLSearchParams(location.search); // read at load: the page then rewrites its URL (invite link)
const NEUTRAL = [0, 0x8080];   // no button, sticks centred
const GONE = [0x80000000, 0x8080]; // a human who left: neutral, flagged for the engine (src/web_race.c, WEBNET_GONE)
const BUILD = '__BUILD__';     // replaced by the Docker build: the server refuses pages from another build

// ?trace in the page URL: record a snapshot of the simulation every race frame (src/web_race.c, WebNet_Trace);
// tests/net-web.mjs compares the snapshots of two players to find the first frame and field that differ.
const TRACE_FIELDS = ['randomNumber', 'rand', 'advRng0', 'advRng1', 'particleRng0', 'particleRng1', 'threads', 'instances',
  'smallStacks', 'mediumStacks', 'largeStacks', 'particles', 'oscillators', 'rain', 'gameMode1',
  ...Array.from({ length: 8 }, (_, d) => ['x', 'y', 'z', 'speed', 'item', 'numItems', 'wumpa', 'reserves', 'kartState', 'noItemTimer', 'itemRollTimer',
    'coyoteMS', 'jumpCooldownMS', 'actions', 'padTapped'].map((f) => `driver${d}.${f}`)).flat()];

const net = {
  tracing: URL_PARAMS.has('trace'),
  // tests only, and only when the server runs with CTR_TEST_MODE=1 (src/web_race.c): humans get items every 5 s /
  // the last N humans finish at their first line crossing (end of race timeout 10 s)
  testItems: false,
  testFinish: 0,
  traces: new Map(),           // frame -> snapshot (Uint32Array), only with ?trace
  trace(frame, values) { this.traces.set(frame, values); },
  // For each field, the first frame where it differs from the other player's traces, earliest first:
  // [{ field, frame, mine, theirs }]
  traceDiff(other) {
    const first = new Map();
    for (const [f, mine] of [...this.traces].sort((p, q) => p[0] - q[0])) {
      const theirs = other.get(f);
      if (theirs) TRACE_FIELDS.forEach((field, i) => { if (mine[i] !== theirs[i] && !first.has(field)) first.set(field, { field, frame: f, mine: mine[i], theirs: theirs[i] }); });
    }
    return [...first.values()].sort((p, q) => p.frame - q.frame);
  },
  race: { humans: 1, me: 0, characters: [0] }, // read by the engine when the lobby resolves
  slot: -1,                    // our slot in the room, -1 = offline
  ws: null,
  ping: null,                  // last round trip to the server in ms, null = offline or not measured yet
  code: '',
  onWelcome: null, onRoom: null, onStart: null, onError: null, onClose: null, onDesync: null, // set by boot.js

  // create = host a new room with this code, otherwise join an existing one
  connect(name, code, create) {
    const q = new URLSearchParams({ room: code, name, v: BUILD, ...(create ? { create: '1' } : {}) });
    this.code = code;
    const ws = this.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?${q}`);
    ws.binaryType = 'arraybuffer';
    clearInterval(this.pinger); this.ping = null;
    this.pinger = setInterval(() => this.send({ t: 'ping', id: performance.now() }), 2000);
    // handlers ignore a socket we already left (its close can arrive after we joined another room)
    ws.onmessage = (e) => { if (this.ws === ws) typeof e.data === 'string' ? this.onText(JSON.parse(e.data)) : this.onInput(new DataView(e.data)); };
    ws.onclose = () => { if (this.ws !== ws) return; this.slot = -1; this.ws = null; this.stopPing(); this.alone(); this.onClose?.(); };
  },
  // left on purpose (lobby or the race menu): a race in progress goes on without the others, like a lost connection
  leave() { const ws = this.ws; this.ws = null; this.slot = -1; this.stopPing(); ws?.close(); this.alone(); },
  stopPing() { clearInterval(this.pinger); this.ping = null; },
  // src/web_platform.c: hidden during an online race with another human still in it (alone, nobody waits for us)
  hiddenRace() { return document.hidden && !!this.ws && !!this.driverOf && [...this.driverOf.values()].some((d) => d !== this.race.me && !this.left.has(d)); },
  send(msg) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg)); },

  onText(m) {
    if (m.t === 'welcome') { this.slot = m.slot; this.onWelcome?.(this.code); }
    else if (m.t === 'room') this.onRoom?.(m);
    else if (m.t === 'error') this.onError?.(m.message);
    else if (m.t === 'start') { this.begin(m.roster, m.delay, m.testMode); this.onStart?.(m); }
    else if (m.t === 'left') { const d = this.driverOf.get(m.slot); if (d !== undefined) this.left.set(d, m.after); this.waiter?.(); }
    else if (m.t === 'hash') this.checkHash(m.slot, m.frame, m.hash);
    else if (m.t === 'pong' && typeof m.id === 'number') this.ping = Math.round(performance.now() - m.id);
  },

  // --- lockstep -----------------------------------------------------------------
  begin(roster, delay = 3, testMode = false) {
    this.delay = delay;
    this.testItems = testMode && URL_PARAMS.has('testitems');
    this.testFinish = testMode ? Number(URL_PARAMS.get('testfinish')) || 0 : 0;
    this.traces.clear();
    this.race = { humans: roster.length, me: roster.findIndex((p) => p.slot === this.slot), characters: roster.map((p) => p.character) };
    this.driverOf = new Map(roster.map((p, i) => [p.slot, i]));
    this.inputs = new Map();     // frame -> [[buttons, sticks] per driver]
    this.left = new Map();       // driver -> last frame it sent before leaving
    this.lastFrom = new Map();   // driver -> last frame received from it
    this.lastSent = delay - 1;
    this.played = -1;            // last frame handed to the engine
    this.myHashes = new Map(); this.theirHashes = [];
    for (let f = 0; f < delay; f++) this.inputs.set(f, roster.map(() => NEUTRAL));
  },
  // connection lost: the other humans are treated as gone after their last input, so a race in progress goes on
  alone() {
    if (!this.driverOf) return;
    for (const d of this.driverOf.values()) if (d !== this.race.me && !this.left.has(d)) this.left.set(d, this.lastFrom.get(d) ?? this.delay - 1);
    this.waiter?.();
  },
  solo(character) { this.race = { humans: 1, me: 0, characters: [character] }; },

  onInput(dv) {
    const d = this.driverOf?.get(dv.getUint8(0));
    if (d === undefined) return;
    const frame = dv.getUint32(1, true);
    // the first input for a frame is the one: a second one could reach some clients before they play the frame
    // and others after (desync); one for a frame already played would never be removed
    if (frame <= this.played || this.inputs.get(frame)?.[d]) return;
    if (!this.inputs.has(frame)) this.inputs.set(frame, []);
    this.inputs.get(frame)[d] = [dv.getUint32(5, true), dv.getUint32(9, true)];
    this.lastFrom.set(d, Math.max(frame, this.lastFrom.get(d) ?? 0));
    this.waiter?.();
  },

  // Returns the flat [buttons, sticks, ...] of every human for this frame, or null if one is missing.
  frame(f, buttons, sticks) {
    const target = f + this.delay;
    if (target > this.lastSent) {
      this.lastSent = target;
      if (!this.inputs.has(target)) this.inputs.set(target, []);
      this.inputs.get(target)[this.race.me] = [buttons, sticks];
      const out = new DataView(new ArrayBuffer(12));
      out.setUint32(0, target, true); out.setUint32(4, buttons, true); out.setUint32(8, sticks, true);
      this.ws?.send(out.buffer);
    }
    return this.collect(f);
  },
  collect(f) {
    const row = this.inputs.get(f) || [];
    const flat = new Uint32Array(this.race.humans * 2);
    for (let d = 0; d < this.race.humans; d++) {
      // disconnected: a relayed input that never came (the server drops messages for a full queue) won't come
      const v = row[d] || ((this.left.has(d) && f > this.left.get(d)) || (!this.ws && d !== this.race.me) ? GONE : null);
      if (!v) return null;
      flat[d * 2] = v[0]; flat[d * 2 + 1] = v[1];
    }
    this.inputs.delete(f);
    this.played = f;
    return flat;
  },
  waitFrame(f) {
    return new Promise((resolve) => {
      this.waiter = () => { const v = this.collect(f); if (v) { this.waiter = null; resolve(v); } };
      this.waiter();
    });
  },

  // --- desync detection: every client hashes the karts' positions every 30 frames ---
  hash(f, h) {
    h >>>= 0;
    this.myHashes.set(f, h);
    this.send({ t: 'hash', frame: f, hash: h });
    this.theirHashes = this.theirHashes.filter((x) => !this.compare(x));
  },
  checkHash(slot, frame, hash) {
    const x = { slot, frame, hash };
    if (!this.compare(x)) this.theirHashes.push(x);
  },
  compare({ slot, frame, hash }) {
    if (!this.myHashes.has(frame)) return false;
    if (this.myHashes.get(frame) !== hash) { console.error(`[net] DESYNC at frame ${frame} with slot ${slot}`); this.onDesync?.(slot); }
    else if (frame % 300 === 0) console.log(`[net] in sync at frame ${frame} with slot ${slot}`);
    return true;
  },
};
