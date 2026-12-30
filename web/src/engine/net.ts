// Online races: room connection (lobby) and lockstep input exchange with the Rust relay (server/src/room.rs).
// The engine calls frame()/waitFrame() once per race frame (WebNet_InstallRemotePads, src/web_lockstep.c); each client
// sends its pad for frame + delay and plays frame N only once it has every human's pad for N (waitFrame blocks the
// engine through asyncify). The server only relays: every client simulates the whole race, bots included.
// The delay (frames of input delay, 2 = 67 ms at 30 fps) comes from the server (env INPUT_DELAY) in "start".
const URL_PARAMS = new URLSearchParams(location.search); // read at load: the page then rewrites its URL (invite link)
const NEUTRAL = [0, 0x8080] as Pad; // no button, sticks centred
const GONE = [0x80000000, 0x8080] as Pad; // a human who left: neutral, flagged for the engine (WEBNET_GONE, src/web_net.c)
// written in index.html by the Docker build: the server refuses pages from another build
const build = () => document.querySelector<HTMLMetaElement>('meta[name=build]')?.content ?? '';
// 20 s ahead: a real peer is at most a few frames ahead; without a limit a hostile one could fill our memory
const MAX_AHEAD = 600;
// the engine is blocked meanwhile and can't open its menu: the page does, to let the player quit
const STUCK_AFTER = 5000;
const MAX_HUMANS = 8; // src/web_net.c holds 8 drivers' pads (g_netPads)

// The engine gives a snapshot of the simulation every race frame (WebNet_Trace, src/web_trace.c): the last ones are kept
// for the report of a race out of sync (stores/report.ts), all of them with ?trace in the page URL;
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
      'rank',
      'lap',
      'distance',
    ].map((f) => `driver${d}.${f}`),
  ).flat(),
];

/** engine buttons (BTN_*), left stick (x | y << 8) */
type Pad = [number, number];
type RosterEntry = { slot: number; character: number };
type RoomPlayer = { slot: number; name: string; character: number; inLobby: boolean };
type RaceSettings = {
  track: number;
  laps: number;
  cheats: number;
  difficulty: number;
  cup: number;
  cupRace: number;
  /** characters in order of choice, null = the original's (LOAD_Robots1P) */
  bots: number[] | null;
};
/** cup: 0 = single race, 1..4 = arcade cup; cupRace: cup races counted so far (4 = over); points: per character */
export type RoomMessage = { t: 'room'; host: number; points: number[]; players: RoomPlayer[] } & RaceSettings;
type StartMessage = { t: 'start'; delay: number; testMode: boolean; roster: RosterEntry[] } & RaceSettings;
/** the bots that race: not the players' characters, then as many as there are karts left (the last chosen go first) */
export const botsFor = (bots: number[] | null, players: number[]) =>
  bots?.filter((c) => !players.includes(c)).slice(0, MAX_HUMANS - players.length) ?? null;
type Hash = { slot: number; frame: number; hash: number };
/** Server → page JSON messages (server/src/room.rs) */
type ServerMessage =
  | RoomMessage
  | StartMessage
  | { t: 'unlocked' }
  | { t: 'welcome'; slot: number }
  | { t: 'error'; message: string; password?: boolean }
  | { t: 'left'; slot: number; after: number }
  | ({ t: 'hash' } & Hash)
  | { t: 'pong'; id: unknown };

export const net = {
  traceFields: TRACE_FIELDS, // read by tests/net-web.mjs
  tracing: URL_PARAMS.has('trace'),
  // tests only, and only when the server runs with CTR_TEST_MODE=1 (they change the simulation): humans get an item
  // every 150 frames / the last N humans start on their last lap (end of race timeout 10 s); read by src/web_net.c
  testItems: false,
  testFinish: 0,
  /** tests only, same condition: the engine drives this page's pad (WebNet_TestDrive, src/web_lockstep.c) */
  testDrive: false,
  /** snapshots kept without ?trace: more than the 30 frames between two hashes, plus the network's delay */
  keepTraces: 120,
  /** frame -> snapshot */
  traces: new Map() as Map<number, Uint32Array>,
  trace(frame: number, values: Uint32Array) {
    this.traces.set(frame, values);
    if (!this.tracing) this.traces.delete(frame - this.keepTraces);
  },
  // For each field, the first frame where it differs from the other player's traces, earliest first:
  traceDiff(other: Map<number, Uint32Array>) {
    const first: Map<string, { field: string; frame: number; mine: number; theirs: number }> = new Map();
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
  race: { humans: 1, me: 0, characters: [0], cheats: 0, difficulty: 1, bots: null as number[] | null },
  slot: -1, // our slot in the room, -1 = offline
  ws: null as WebSocket | null,
  /** last round trip to the server in ms, null = offline or not measured yet */
  ping: null as number | null,
  pinger: undefined as ReturnType<typeof setInterval> | undefined,
  code: '',
  // set by stores/lobby.ts
  onWelcome: null as ((code: string) => void) | null,
  onRoom: null as ((room: RoomMessage) => void) | null,
  onStart: null as ((start: StartMessage) => void) | null,
  /** needPassword: refused for the server password */
  onError: null as ((message: string, needPassword: boolean) => void) | null,
  onClose: null as (() => void) | null,
  onDesync: null as ((slot: number) => void) | null,
  /** another human left, or went back to the room, while our race goes on */
  onLeft: null as ((slot: number) => void) | null,
  onCrash: null as ((error: Error) => void) | null,
  /** every 300 frames */
  onAlive: null as ((frame: number) => void) | null,
  /** true: the race has waited STUCK_AFTER for another player; false: it goes on */
  onStuck: null as ((stuck: boolean) => void) | null,
  // lockstep state, set by begin()
  delay: 2,
  /** room slot -> driver */
  driverOf: null as Map<number, number> | null,
  /** frame -> pad per driver */
  inputs: new Map() as Map<number, Pad[]>,
  /** driver -> last frame it sent before leaving */
  left: new Map() as Map<number, number>,
  /** driver -> last frame received from it */
  lastFrom: new Map() as Map<number, number>,
  lastSent: 0,
  /** our race has ended, its results are shown */
  over: false,
  played: -1, // last frame handed to the engine
  myHashes: new Map() as Map<number, number>,
  theirHashes: [] as Hash[],
  /** wakes waitFrame() when an input or a departure arrives */
  waiter: null as (() => void) | null,

  open(query: Record<string, string>, password: string) {
    const q = new URLSearchParams({ ...query, v: build() });
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?${q}`);
    // first message, always (a server without a password ignores it); not in the URL: reverse proxies log it
    ws.onopen = () => ws.send(JSON.stringify({ t: 'password', password }));
    return ws;
  },
  // is this the server's password? null: no answer (offline)
  check(password: string): Promise<ServerMessage | null> {
    return new Promise((resolve) => {
      const ws = this.open({ check: '1' }, password);
      ws.onmessage = (e) => resolve(JSON.parse(e.data));
      ws.onclose = () => resolve(null);
    });
  },

  // create = host a new room with this code, otherwise join an existing one
  connect(name: string, code: string, create: boolean, password: string) {
    this.ws?.close(); // a first try still connecting would join too
    this.code = code;
    const ws = this.open({ room: code, name, ...(create ? { create: '1' } : {}) }, password);
    this.ws = ws;
    ws.binaryType = 'arraybuffer';
    clearInterval(this.pinger);
    this.ping = null;
    // WebSocket pings are invisible to JavaScript: the server answers this one with a pong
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
  // read by src/web_platform.c; driverOf is set only while a race runs
  hiddenRace() {
    // even if the others are back in the room: they wait for us there
    return document.hidden && !!this.ws && !!this.driverOf && this.driverOf.size > 1;
  },
  send(msg: object) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  },

  onText(m: ServerMessage) {
    if (m.t === 'welcome') {
      this.slot = m.slot;
      this.onWelcome?.(this.code);
    } else if (m.t === 'room') this.onRoom?.(m);
    else if (m.t === 'error') this.onError?.(m.message, !!m.password);
    // a roster without us (cannot happen with this server): not our race, the others don't wait for us
    else if (m.t === 'start' && !m.roster.some((p) => p.slot === this.slot))
      console.error('[net] start without us ignored');
    else if (m.t === 'start') {
      this.begin(m.roster, m.delay, m.testMode, m.cheats, m.difficulty, m.bots);
      this.onStart?.(m);
    } else if (m.t === 'left') {
      const d = this.driverOf?.get(m.slot);
      if (d !== undefined && !this.left.has(d)) {
        this.left.set(d, m.after);
        if (!this.over) this.onLeft?.(m.slot);
      }
      this.waiter?.();
    } else if (m.t === 'hash') this.checkHash(m.slot, m.frame, m.hash);
    else if (m.t === 'pong' && typeof m.id === 'number') this.ping = Math.round(performance.now() - m.id);
  },

  // --- lockstep ---
  begin(roster: RosterEntry[], delay = 2, testMode = false, cheats = 0, difficulty = 1, bots: number[] | null = null) {
    roster = roster.slice(0, MAX_HUMANS);
    this.delay = delay;
    this.testItems = testMode && URL_PARAMS.has('testitems');
    this.testFinish = testMode ? Number(URL_PARAMS.get('testfinish')) || 0 : 0;
    this.testDrive = testMode && URL_PARAMS.has('testdrive');
    this.traces.clear();
    this.race = {
      humans: roster.length,
      me: roster.findIndex((p) => p.slot === this.slot),
      characters: roster.map((p) => p.character),
      cheats,
      difficulty,
      bots: botsFor(
        bots,
        roster.map((p) => p.character),
      ),
    };
    this.driverOf = new Map(roster.map((p, i) => [p.slot, i]));
    this.inputs = new Map();
    this.left = new Map();
    this.lastFrom = new Map();
    this.lastSent = delay - 1;
    this.played = -1;
    this.over = false;
    this.myHashes = new Map();
    this.theirHashes = [];
    for (let f = 0; f < delay; f++)
      this.inputs.set(
        f,
        roster.map(() => NEUTRAL),
      );
  },
  // a hidden tab must not keep the race's real-time mode in the lobby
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
  solo(character: number, cheats: number = 0, difficulty: number = 1, bots: number[] | null = null) {
    this.race = { humans: 1, me: 0, characters: [character], cheats, difficulty, bots: botsFor(bots, [character]) };
    this.testFinish = Number(URL_PARAMS.get('testfinish')) || 0;
  },

  /** slot (u8), frame, buttons, sticks (u32 little endian) */
  onInput(dv: DataView) {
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

  frame(f: number, buttons: number, sticks: number): Uint32Array | null {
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
  collect(f: number): Uint32Array | null {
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
  waitFrame(f: number): Promise<Uint32Array> {
    return new Promise((resolve) => {
      let stuck = false;
      const timer = setTimeout(() => {
        stuck = true;
        this.onStuck?.(true);
      }, STUCK_AFTER);
      this.waiter = () => {
        const v = this.collect(f);
        if (v) {
          clearTimeout(timer);
          if (stuck) this.onStuck?.(false);
          this.waiter = null;
          resolve(v);
        }
      };
      this.waiter();
    });
  },

  // end of race (first END_OF_RACE frame, src/web_lockstep.c): characters in finish order; every page sends it,
  // the server counts one (Room::reporter) for the cup standings (9/6/3/1 points by character)
  result(order: number[]) {
    this.over = true;
    this.send({ t: 'result', order });
  },

  // --- desync detection: every 30 frames each client hashes its simulation snapshot (WebNet_Hash, src/web_trace.c) ---
  hash(f: number, h: number) {
    h >>>= 0;
    this.myHashes.set(f, h);
    this.send({ t: 'hash', frame: f, hash: h });
    if (f % 300 === 0) this.onAlive?.(f);
    // compared now, or too old to ever be (a frame this page never hashes)
    this.theirHashes = this.theirHashes.filter((x) => !this.compare(x) && x.frame > f - MAX_AHEAD);
  },
  checkHash(slot: number, frame: number, hash: number) {
    const x = { slot, frame, hash };
    if (this.driverOf && frame <= this.played + MAX_AHEAD && !this.compare(x)) this.theirHashes.push(x);
  },
  compare({ slot, frame, hash }: Hash) {
    if (!this.myHashes.has(frame)) return false;
    if (this.myHashes.get(frame) !== hash) {
      console.error(`[net] DESYNC at frame ${frame} with slot ${slot}`);
      this.onDesync?.(slot);
    } else if (frame % 300 === 0) console.log(`[net] in sync at frame ${frame} with slot ${slot}`);
    return true;
  },
};
