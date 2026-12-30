// Online races: room connection (lobby) and lockstep input exchange with the Rust relay (server/src/room.rs).
// The engine calls frame()/waitFrame() once per race frame (WebNet_InstallRemotePads, src/web_lockstep.c); each client
// sends its pad for frame + delay and plays frame N only once it has every human's pad for N (waitFrame blocks the
// engine through asyncify). The server only relays: every client simulates the whole race, bots included.
// The delay (frames of input delay, 3 = 100 ms at 30 fps) comes from the server (env INPUT_DELAY) in "start".
const URL_PARAMS = new URLSearchParams(location.search); // read at load: the page then rewrites its URL (invite link)
const NEUTRAL = /** @type {Pad} */ ([0, 0x8080]); // no button, sticks centred
const GONE = /** @type {Pad} */ ([0x80000000, 0x8080]); // a human who left: neutral, flagged for the engine (WEBNET_GONE, src/web_net.c)
const BUILD = '__BUILD__'; // replaced by the Docker build: the server refuses pages from another build
// Frames ahead of the one played that a peer's input or hash may be for (20 s): a real peer is at most a few frames
// ahead (it can't play a frame without our input for it); anything further is dropped, or a hostile peer could fill
// the page's memory with frames it never plays.
const MAX_AHEAD = 600;
const MAX_HUMANS = 8; // src/web_net.c holds 8 drivers' pads (g_netPads)

// ?trace in the page URL: record a snapshot of the simulation every race frame (WebNet_Trace, src/web_trace.c);
// tests/net-web.mjs compares the snapshots of two players to find the first frame and field that differ.
const TRACE_FIELDS = [
  'randomNumber',
  'rand',
  'advRng0',
  'advRng1',
  'particleRng0',
  'particleRng1',
  'threads',
  'instances',
  'smallStacks',
  'mediumStacks',
  'largeStacks',
  'particles',
  'oscillators',
  'rain',
  'gameMode1',
  'timer',
  'eventTime',
  'obstacles',
  ...Array.from({ length: 8 }, (_, d) =>
    [
      'x',
      'y',
      'z',
      'speed',
      'item',
      'numItems',
      'wumpa',
      'reserves',
      'kartState',
      'noItemTimer',
      'itemRollTimer',
      'coyoteMS',
      'jumpCooldownMS',
      'actions',
      'padTapped',
      'botAccel',
      'botPath',
    ].map((f) => `driver${d}.${f}`),
  ).flat(),
];

/** @typedef {[number, number]} Pad  engine buttons (BTN_*), left stick (x | y << 8) */
/** @typedef {{ slot: number, character: number }} RosterEntry */
/** @typedef {{ slot: number, name: string, character: number, inLobby: boolean }} RoomPlayer */
/** cup: 0 = single race, 1..4 = arcade cup; cupRace: cup races counted so far (4 = over); points: per character
 * @typedef {{ t: 'room', host: number, track: number, laps: number, cheats: number, difficulty: number, cup: number, cupRace: number, points: number[], players: RoomPlayer[] }} RoomMessage */
/** @typedef {{ t: 'start', track: number, laps: number, cheats: number, difficulty: number, cup: number, cupRace: number, delay: number, testMode: boolean, roster: RosterEntry[] }} StartMessage */
/** @typedef {{ slot: number, frame: number, hash: number }} Hash */
/** Server → page JSON messages (server/src/room.rs). @typedef {RoomMessage | StartMessage
 *   | { t: 'unlocked' } | { t: 'welcome', slot: number } | { t: 'error', message: string, password?: boolean } | { t: 'left', slot: number, after: number }
 *   | ({ t: 'hash' } & Hash) | { t: 'pong', id: unknown }} ServerMessage */

const net = {
  tracing: URL_PARAMS.has('trace'),
  // tests only, and only when the server runs with CTR_TEST_MODE=1 (they change the simulation): humans get an item
  // every 150 frames / the last N humans start on their last lap (end of race timeout 10 s); read by src/web_net.c
  testItems: false,
  testFinish: 0,
  /** @type {Map<number, Uint32Array>} frame -> snapshot, only with ?trace */
  traces: new Map(),
  /** @param {number} frame @param {Uint32Array} values */
  trace(frame, values) {
    this.traces.set(frame, values);
  },
  // For each field, the first frame where it differs from the other player's traces, earliest first:
  /** @param {Map<number, Uint32Array>} other */
  traceDiff(other) {
    /** @type {Map<string, { field: string, frame: number, mine: number, theirs: number }>} */
    const first = new Map();
    for (const [f, mine] of [...this.traces].sort((p, q) => p[0] - q[0])) {
      const theirs = other.get(f);
      if (theirs)
        TRACE_FIELDS.forEach((field, i) => {
          if (mine[i] !== theirs[i] && !first.has(field))
            first.set(field, { field, frame: f, mine: mine[i], theirs: theirs[i] });
        });
    }
    return [...first.values()].sort((p, q) => p.frame - q.frame);
  },
  // read by the engine (src/web_net.c): humans are drivers 0..humans-1 in slot order, me is ours;
  // cheats: engine gameMode2 bits, difficulty: bots 0-3 (applied by WebRace_StartRace, src/web_lobby.c)
  race: { humans: 1, me: 0, characters: [0], cheats: 0, difficulty: 1 },
  slot: -1, // our slot in the room, -1 = offline
  /** @type {WebSocket | null} */
  ws: null,
  /** @type {number | null} last round trip to the server in ms, null = offline or not measured yet */
  ping: null,
  /** @type {ReturnType<typeof setInterval> | undefined} */
  pinger: undefined,
  code: '',
  // set by web/lobby.js
  /** @type {((code: string) => void) | null} */ onWelcome: null,
  /** @type {((room: RoomMessage) => void) | null} */ onRoom: null,
  /** @type {((start: StartMessage) => void) | null} */ onStart: null,
  /** needPassword: refused for the server password @type {((message: string, needPassword: boolean) => void) | null} */ onError:
    null,
  /** @type {(() => void) | null} */ onClose: null,
  /** @type {((slot: number) => void) | null} */ onDesync: null,
  // lockstep state, set by begin()
  delay: 3,
  /** @type {Map<number, number> | null} room slot -> driver */
  driverOf: null,
  /** @type {Map<number, Pad[]>} frame -> pad per driver */
  inputs: new Map(),
  /** @type {Map<number, number>} driver -> last frame it sent before leaving */
  left: new Map(),
  /** @type {Map<number, number>} driver -> last frame received from it */
  lastFrom: new Map(),
  lastSent: 0,
  played: -1, // last frame handed to the engine
  /** @type {Map<number, number>} */
  myHashes: new Map(),
  /** @type {Hash[]} */
  theirHashes: [],
  /** @type {(() => void) | null} wakes waitFrame() when an input or a departure arrives */
  waiter: null,

  /** @param {Record<string, string>} query @param {string} password server's, '' if unknown */
  open(query, password) {
    const q = new URLSearchParams({ ...query, v: BUILD });
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?${q}`);
    // first message, always (a server without a password ignores it); not in the URL: reverse proxies log it
    ws.onopen = () => ws.send(JSON.stringify({ t: 'password', password }));
    return ws;
  },
  // is this the server's password? null: no answer (offline)
  /** @param {string} password @returns {Promise<ServerMessage | null>} 'unlocked' or 'error' */
  check(password) {
    return new Promise((resolve) => {
      const ws = this.open({ check: '1' }, password);
      ws.onmessage = (e) => resolve(JSON.parse(e.data));
      ws.onclose = () => resolve(null);
    });
  },

  // create = host a new room with this code, otherwise join an existing one
  /** @param {string} name @param {string} code @param {boolean} create @param {string} password */
  connect(name, code, create, password) {
    this.code = code;
    const ws = this.open({ room: code, name, ...(create ? { create: '1' } : {}) }, password);
    this.ws = ws;
    ws.binaryType = 'arraybuffer';
    clearInterval(this.pinger);
    this.ping = null;
    // round trip for the stats counter (web/race.js): WebSocket pings are invisible to JavaScript, the server answers
    // this one with a pong to us only
    this.pinger = setInterval(() => this.send({ t: 'ping', id: performance.now() }), 2000);
    // handlers ignore a socket we already left (its close can arrive after we joined another room)
    ws.onmessage = (e) => {
      if (this.ws === ws)
        typeof e.data === 'string' ? this.onText(JSON.parse(e.data)) : this.onInput(new DataView(e.data));
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.slot = -1;
      this.ws = null;
      this.stopPing();
      this.alone();
      this.onClose?.();
    };
  },
  // left on purpose (lobby or the race menu): a race in progress goes on without the others, like a lost connection
  leave() {
    const ws = this.ws;
    this.ws = null;
    this.slot = -1;
    this.stopPing();
    ws?.close();
    this.alone();
  },
  stopPing() {
    clearInterval(this.pinger);
    this.ping = null;
  },
  // src/web_platform.c: hidden during an online race with another human still in it (alone, nobody waits for us)
  // driverOf is set from "start" until end(): a race is running
  hiddenRace() {
    return (
      document.hidden &&
      !!this.ws &&
      !!this.driverOf &&
      [...this.driverOf.values()].some((d) => d !== this.race.me && !this.left.has(d))
    );
  },
  /** @param {object} msg */
  send(msg) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  },

  /** @param {ServerMessage} m */
  onText(m) {
    if (m.t === 'welcome') {
      this.slot = m.slot;
      this.onWelcome?.(this.code);
    } else if (m.t === 'room') this.onRoom?.(m);
    else if (m.t === 'error') this.onError?.(m.message, !!m.password);
    // a roster without us (cannot happen with this server): not our race, the others don't wait for us
    else if (m.t === 'start' && !m.roster.some((p) => p.slot === this.slot))
      console.error('[net] start without us ignored');
    else if (m.t === 'start') {
      this.begin(m.roster, m.delay, m.testMode, m.cheats, m.difficulty);
      this.onStart?.(m);
    } else if (m.t === 'left') {
      const d = this.driverOf?.get(m.slot);
      if (d !== undefined) this.left.set(d, m.after);
      this.waiter?.();
    } else if (m.t === 'hash') this.checkHash(m.slot, m.frame, m.hash);
    else if (m.t === 'pong' && typeof m.id === 'number') this.ping = Math.round(performance.now() - m.id);
  },

  // --- lockstep -----------------------------------------------------------------
  /** @param {RosterEntry[]} roster */
  begin(roster, delay = 3, testMode = false, cheats = 0, difficulty = 1) {
    roster = roster.slice(0, MAX_HUMANS);
    this.delay = delay;
    this.testItems = testMode && URL_PARAMS.has('testitems');
    this.testFinish = testMode ? Number(URL_PARAMS.get('testfinish')) || 0 : 0;
    this.traces.clear();
    this.race = {
      humans: roster.length,
      me: roster.findIndex((p) => p.slot === this.slot),
      characters: roster.map((p) => p.character),
      cheats,
      difficulty,
    };
    this.driverOf = new Map(roster.map((p, i) => [p.slot, i]));
    this.inputs = new Map();
    this.left = new Map();
    this.lastFrom = new Map();
    this.lastSent = delay - 1;
    this.played = -1;
    this.myHashes = new Map();
    this.theirHashes = [];
    for (let f = 0; f < delay; f++)
      this.inputs.set(
        f,
        roster.map(() => NEUTRAL),
      );
  },
  // back in the lobby (web/lobby.js, Module.ctrLobby): no race is running any more (a hidden tab in the room must not
  // keep the race's real-time mode, src/web_platform.c), and inputs or departures for it no longer matter
  end() {
    this.driverOf = null;
    this.inputs = new Map();
    this.theirHashes = [];
  },
  // connection lost: the other humans are treated as gone after their last input, so a race in progress goes on
  alone() {
    if (!this.driverOf) return;
    for (const d of this.driverOf.values())
      if (d !== this.race.me && !this.left.has(d)) this.left.set(d, this.lastFrom.get(d) ?? this.delay - 1);
    this.waiter?.();
  },
  // ?testfinish works in solo without the server's test mode: nobody else's race to desync
  /** @param {number} character @param {number} cheats @param {number} difficulty */
  solo(character, cheats = 0, difficulty = 1) {
    this.race = { humans: 1, me: 0, characters: [character], cheats, difficulty };
    this.testFinish = Number(URL_PARAMS.get('testfinish')) || 0;
  },

  /** @param {DataView} dv slot (u8), frame, buttons, sticks (u32 little endian) */
  onInput(dv) {
    const d = this.driverOf?.get(dv.getUint8(0));
    if (d === undefined) return;
    const frame = dv.getUint32(1, true);
    // the first input for a frame is the one: a second one could reach some clients before they play the frame
    // and others after (desync); one for a frame already played would never be removed
    if (frame <= this.played || frame > this.played + MAX_AHEAD || this.inputs.get(frame)?.[d]) return;
    const row = this.inputs.get(frame) ?? [];
    this.inputs.set(frame, row);
    // engine buttons (BTN_*, up to BTN_TRIANGLE 0x40000) and the left stick (2 bytes) only: the GONE flag is set by
    // this page, never by a peer
    row[d] = [dv.getUint32(5, true) & 0x7ffff, dv.getUint32(9, true) & 0xffff];
    this.lastFrom.set(d, Math.max(frame, this.lastFrom.get(d) ?? 0));
    this.waiter?.();
  },

  // Returns the flat [buttons, sticks, ...] of every human for this frame, or null if one is missing.
  /** @param {number} f @param {number} buttons @param {number} sticks @returns {Uint32Array | null} */
  frame(f, buttons, sticks) {
    const target = f + this.delay;
    if (target > this.lastSent) {
      this.lastSent = target;
      const row = this.inputs.get(target) ?? [];
      this.inputs.set(target, row);
      row[this.race.me] = [buttons, sticks];
      const out = new DataView(new ArrayBuffer(12));
      out.setUint32(0, target, true);
      out.setUint32(4, buttons, true);
      out.setUint32(8, sticks, true);
      this.ws?.send(out.buffer);
    }
    return this.collect(f);
  },
  /** @param {number} f @returns {Uint32Array | null} */
  collect(f) {
    const row = this.inputs.get(f) || [];
    const flat = new Uint32Array(this.race.humans * 2);
    for (let d = 0; d < this.race.humans; d++) {
      // disconnected: a relayed input that never came (the server drops messages for a full queue) won't come
      const v = row[d] || (f > (this.left.get(d) ?? Infinity) || (!this.ws && d !== this.race.me) ? GONE : null);
      if (!v) return null;
      flat[d * 2] = v[0];
      flat[d * 2 + 1] = v[1];
    }
    this.inputs.delete(f);
    this.played = f;
    return flat;
  },
  /** @param {number} f @returns {Promise<Uint32Array>} */
  waitFrame(f) {
    return new Promise((resolve) => {
      this.waiter = () => {
        const v = this.collect(f);
        if (v) {
          this.waiter = null;
          resolve(v);
        }
      };
      this.waiter();
    });
  },

  // end of race (first END_OF_RACE frame, src/web_lockstep.c): characters in finish order; every page sends it,
  // the server counts one (Room::reporter) for the cup standings (9/6/3/1 points by character)
  /** @param {number[]} order */
  result(order) {
    this.send({ t: 'result', order });
  },

  // --- desync detection: every 30 frames each client hashes its simulation snapshot (WebNet_Hash, src/web_trace.c) ---
  /** @param {number} f @param {number} h */
  hash(f, h) {
    h >>>= 0;
    this.myHashes.set(f, h);
    this.send({ t: 'hash', frame: f, hash: h });
    // compared now, or too old to ever be (a frame this page never hashes)
    this.theirHashes = this.theirHashes.filter((x) => !this.compare(x) && x.frame > f - MAX_AHEAD);
  },
  /** @param {number} slot @param {number} frame @param {number} hash */
  checkHash(slot, frame, hash) {
    const x = { slot, frame, hash };
    if (this.driverOf && frame <= this.played + MAX_AHEAD && !this.compare(x)) this.theirHashes.push(x);
  },
  /** @param {Hash} x */
  compare({ slot, frame, hash }) {
    if (!this.myHashes.has(frame)) return false;
    if (this.myHashes.get(frame) !== hash) {
      console.error(`[net] DESYNC at frame ${frame} with slot ${slot}`);
      this.onDesync?.(slot);
    } else if (frame % 300 === 0) console.log(`[net] in sync at frame ${frame} with slot ${slot}`);
    return true;
  },
};
