import { computed, reactive, ref, shallowReactive, watch } from 'vue';
import { CHARACTERS, CHEATS, CUPS, ITEMS, TRACK_ORDER } from '../data.ts';
import { Module } from '../engine/module.ts';
import { botsFor, net, type RoomMessage } from '../engine/net.ts';
import { focusLater } from '../utils.ts';
import { focusCanvas, game, resizeGame, toast } from './game.ts';
import { outOfSync, raceAlive, raceEvent, raceStarted } from './report.ts';

const CUP_COUNTDOWN = 10; // seconds in the room between two cup races
const NAME_MIN = 2;
const MAX_BOTS = 7;
const invite = (new URLSearchParams(location.search).get('room') || '').toUpperCase();

export const lobby = reactive({
  view: 'home' as 'home' | 'room',
  online: false,
  soloCharacter: 0,
  homeNote: { text: '', error: false },
  roomNote: { text: '', error: false },
});
/** the race settings shown: ours in solo or as the host, else the host's */
export const settings = reactive({
  track: 3,
  laps: 3,
  cup: 0,
  difficulty: 1,
  item: 0,
  cheats: [] as number[],
  bots: null as number[] | null,
});

/** stats: [speed, accel, turn], out of 0x50 */
export const icons = reactive({ character: [] as string[], track: [] as string[], stats: [] as number[][] });
Module.ctrIcon = (kind, index, w, h, rgba) => {
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
  c.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(rgba), w, h), 0, 0);
  const key = kind ? 'track' : 'character';
  icons[key][index] = c.toDataURL();
};
Module.ctrStats = (character, speed, accel, turn) => {
  icons.stats[character] = [speed, accel, turn];
};

// Called by the engine once its main menu runs behind the lobby: at boot and after every race.
Module.ctrLobby = () => {
  if (!game.windowReady) {
    game.windowReady = true;
    resizeGame();
  }
  Object.assign(game, { loading: false, lobbyOpen: true, paused: false });
  raceEvent('back in the room');
  net.end();
  lobby.view = lobby.online ? 'room' : 'home';
  if (lobby.online) net.send({ t: 'lobby' });
};
// The engine calls ctrLoaded after every level load: after a race start, the next one is the race's.
let awaitingLoad = false;
Module.ctrLoaded = () => {
  if (!awaitingLoad) return;
  awaitingLoad = false;
  game.loading = false;
  focusCanvas();
};
/** cup: 1..4 = the engine's arcade cup (solo) */
function startRace(track: number, character: number, laps: number, cup = 0) {
  if (!game.lobbyOpen) return;
  game.lobbyOpen = false;
  game.loading = awaitingLoad = true;
  focusCanvas();
  Module._WebRace_Start?.(track | (character << 8) | (laps << 16) | (cup << 24));
}

// Online, one step at a time: password if any, name, host or join, code. Solo needs none.
export const home = reactive({
  name: localStorage.getItem('ctr-name') || '',
  code: invite,
  typedPassword: '',
  locked: false,
  checking: false,
  joining: invite !== '',
  connecting: false,
});
const roomCode = computed(() => home.code.trim().toUpperCase());
export const named = computed(() => [...home.name.trim()].length >= NAME_MIN);
export const canJoin = computed(() => /^[A-Z0-9]{4}$/.test(roomCode.value) && !home.connecting);
let password = localStorage.getItem('ctr-password') || '';

function note(where: 'homeNote' | 'roomNote', text: string, error = false) {
  lobby[where] = { text, error };
}
async function unlock(given: string) {
  home.checking = true;
  const m = await net.check(given);
  home.checking = false;
  const refused = m?.t === 'error' ? m : null; // no answer (offline): connecting will say so
  home.locked = !!refused?.password;
  note('homeNote', refused && (given || !refused.password) ? refused.message : '', true);
  if (refused) return;
  password = given;
  localStorage.setItem('ctr-password', given);
}
export const unlockSaved = () => unlock(password);
watch([() => home.name, () => home.code], () => {
  home.connecting = false;
  note('homeNote', '');
});
export async function submitPassword() {
  if (home.checking) return;
  await unlock(home.typedPassword);
  focusLater(home.locked ? 'password' : 'name');
}
export function setJoining(on: boolean) {
  home.joining = on;
  home.connecting = false; // the server may never answer: let the player retry
  note('homeNote', '');
  focusLater(on ? 'code' : 'show-join');
}
function connect(code: string, create: boolean) {
  const name = home.name.trim();
  localStorage.setItem('ctr-name', name);
  note('homeNote', 'Connecting…');
  home.connecting = true;
  net.connect(name, code, create, password);
}
export const hostRoom = () =>
  connect(
    Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ'[b % 24]).join(''),
    true,
  );
export const joinRoom = () => {
  if (canJoin.value) connect(roomCode.value, false);
};

const SOLO_OPTIONS = 'ctr-solo-options';
const cheatBits = () => settings.cheats.reduce((bits, c) => bits | c, settings.item);
function showCheats(bits: number) {
  settings.item = ITEMS.find((o) => o.value && bits & o.value)?.value ?? 0;
  settings.cheats = CHEATS.filter((o) => bits & o.value).map((o) => o.value);
}
export function openSolo() {
  net.leave(); // a connection still opening would put us in a room during the solo race
  home.connecting = false;
  lobby.online = false;
  try {
    const o = JSON.parse(localStorage.getItem(SOLO_OPTIONS) || '{}');
    if (o.laps) settings.laps = Number(o.laps);
    if (o.difficulty != null) settings.difficulty = Number(o.difficulty);
    showCheats(Number(o.cheats) || 0);
    settings.bots = Array.isArray(o.bots) ? o.bots.filter((c: number) => CHARACTERS[c]).slice(0, MAX_BOTS) : null;
  } catch {
    /* nothing remembered */
  }
  soloCup();
  note('roomNote', '');
  lobby.view = 'room';
}
/** solo cup: the engine's own (standings screen between races, like the original), it starts on the cup's first track */
function soloCup() {
  const cup = CUPS[settings.cup - 1];
  if (cup) settings.track = cup.tracks[0];
}

/** the last state the server sent; mySlot: ours in it */
export const online = shallowReactive({ code: '', mySlot: -1, room: null as RoomMessage | null });
const room = computed(() => (lobby.online ? online.room : null));
const cup = computed(() => CUPS[settings.cup - 1]);
export const isHost = computed(() => !lobby.online || room.value?.host === online.mySlot);
const racers = computed(() => room.value?.players.filter((p) => !p.inLobby) ?? []);
const cupOver = computed(() => (room.value?.cupRace ?? 0) >= 4);
const cupRunning = computed(() => !!room.value?.cup && room.value.cupRace > 0 && !cupOver.value);
export const trackLocked = computed(() => !isHost.value || !!cup.value);
export const canGo = computed(() => isHost.value && !racers.value.length);
export const goLabel = computed(() => {
  if (cupRunning.value) return `Next race (${(room.value?.cupRace ?? 0) + 1}/4)`;
  return cup.value ? `Start the cup${cupOver.value ? ' again' : ''}` : 'Start race';
});
export const players = computed(() =>
  (room.value?.players ?? []).map((p) => ({
    slot: p.slot,
    me: p.slot === online.mySlot,
    who: `${p.slot === room.value?.host ? '★ ' : ''}${p.name}${p.slot === online.mySlot ? ' (you)' : ''}`,
    what: p.inLobby ? CHARACTERS[p.character] : 'racing…',
  })),
);
export const characters = computed(() => {
  const mine = lobby.online
    ? room.value?.players.find((p) => p.slot === online.mySlot)?.character
    : lobby.soloCharacter;
  return CHARACTERS.map((name, id) => ({
    id,
    name,
    icon: icons.character[id],
    mine: id === mine,
    takenBy: room.value?.players.find((p) => p.slot !== online.mySlot && p.character === id)?.name,
  }));
});
export const roomStatus = computed(() => {
  const r = room.value;
  if (!r || !racers.value.length) return '';
  const names = [...ITEMS, ...CHEATS].filter((o) => o.value & r.cheats).map((o) => o.label.toLowerCase());
  return (
    `${r.cup ? `${CUPS[r.cup - 1].name} in progress, race ${Math.min(r.cupRace + 1, 4)}/4` : 'A race is in progress'}` +
    `${names.length ? ` with ${names.join(', ')}` : ''} (${racers.value.map((p) => p.name).join(', ')}): you will join the next one.`
  );
});
const driverName = (r: RoomMessage, character: number) =>
  r.players.find((p) => p.character === character)?.name ?? `${CHARACTERS[character]} (bot)`;
export const standings = computed(() => {
  const r = room.value;
  if (!r?.cup || r.cupRace === 0) return [];
  return CHARACTERS.map((_, c) => c)
    .filter((c) => r.points[c] > 0 || r.players.some((p) => p.character === c))
    .sort((x, y) => r.points[y] - r.points[x])
    .map((c, i) => ({
      character: c,
      name: `${i + 1}. ${driverName(r, c)}`,
      points: r.points[c],
      me: r.players.some((p) => p.character === c && p.slot === online.mySlot),
    }));
});

/** Custom stays shown while its list is emptied, to choose another order */
const choosing = ref(false);
/** BOT_MODES (data.ts): 0 original, 1 none, 2 custom */
export const botMode = computed({
  get: () => (!settings.bots ? 0 : settings.bots.length || (choosing.value && isHost.value) ? 2 : 1),
  set(mode) {
    choosing.value = mode === 2;
    // custom starts from the original's list: the first characters but ours
    const mine = characters.value.find((c) => c.mine)?.id;
    settings.bots =
      mode === 2
        ? CHARACTERS.map((_, id) => id)
            .filter((id) => id !== mine)
            .slice(0, MAX_BOTS)
        : mode
          ? []
          : null;
    settingsChanged();
  },
});
const taken = computed(
  () => (lobby.online ? room.value?.players.map((p) => p.character) : null) ?? [lobby.soloCharacter],
);
const racing = computed(() => botsFor(settings.bots, taken.value));
export const bots = computed(() =>
  CHARACTERS.map((name, id) => {
    const order = (settings.bots?.indexOf(id) ?? -1) + 1;
    const races = !!racing.value?.includes(id);
    return {
      id,
      name,
      icon: icons.character[id],
      order,
      races,
      full: !order && settings.bots?.length === MAX_BOTS,
      label: `${name}${order ? `, bot ${order}${races ? '' : ' (replaced by a player)'}` : ''}`,
    };
  }),
);
export function toggleBot(id: number) {
  const list = settings.bots ?? [];
  settings.bots = list.includes(id) ? list.filter((c) => c !== id) : [...list, id];
  settingsChanged();
}

export function pickCharacter(character: number) {
  if (lobby.online) net.send({ t: 'pick', character });
  else lobby.soloCharacter = character;
}
export function settingsChanged() {
  if (lobby.online) {
    const { track, laps, cup, difficulty, bots } = settings;
    net.send({ t: 'settings', track, laps, cup, cheats: cheatBits(), difficulty, bots });
  } else
    localStorage.setItem(
      SOLO_OPTIONS,
      JSON.stringify({
        laps: settings.laps,
        difficulty: settings.difficulty,
        cheats: cheatBits(),
        bots: settings.bots,
      }),
    );
}
export function modeChanged() {
  if (lobby.online) settingsChanged();
  else soloCup();
}
export function stepTrack(step: number) {
  const n = TRACK_ORDER.length;
  settings.track = TRACK_ORDER[(TRACK_ORDER.indexOf(settings.track) + step + n) % n];
  settingsChanged();
}
export function go() {
  if (lobby.online) return net.send({ t: 'start' });
  net.solo(lobby.soloCharacter, cheatBits(), settings.difficulty, settings.bots);
  startRace(settings.track, lobby.soloCharacter, settings.laps, settings.cup);
}
export function leaveRoom() {
  stopCountdown();
  lobby.online = false;
  net.leave();
  history.replaceState(null, '', location.pathname);
}
export function back() {
  if (lobby.online) leaveRoom();
  lobby.view = 'home';
}
export const noteCopied = () => note('roomNote', `Code ${online.code} copied: send it to your friends.`);

// between cup races: the next one starts by itself (sent by the host's page), the host can start it sooner
let countdown: ReturnType<typeof setInterval> | undefined;
function startCountdown() {
  if (countdown) return;
  const end = Date.now() + CUP_COUNTDOWN * 1000;
  const tick = () => {
    const left = Math.ceil((end - Date.now()) / 1000);
    note('roomNote', `Next race in ${Math.max(left, 0)} s.`);
    if (left > 0) return;
    stopCountdown();
    if (isHost.value) net.send({ t: 'start' }); // may have changed during the countdown (the host left)
  };
  countdown = setInterval(tick, 250);
  tick();
}
function stopCountdown() {
  clearInterval(countdown);
  countdown = undefined;
}

net.onWelcome = (code) => {
  Object.assign(online, { code, mySlot: net.slot, room: null });
  lobby.online = true;
  home.connecting = false;
  note('homeNote', '');
  note('roomNote', '');
  history.replaceState(null, '', `?room=${code}`);
  lobby.view = 'room';
};
net.onRoom = (r) => {
  online.room = r;
  const next = CUPS[r.cup - 1];
  const track = next ? next.tracks[r.cupRace >= 4 ? 0 : r.cupRace] : r.track;
  Object.assign(settings, { track, laps: r.laps, cup: r.cup, difficulty: r.difficulty, bots: r.bots });
  showCheats(r.cheats);
  if (cupRunning.value && !racers.value.length) return startCountdown();
  stopCountdown();
  if (next && cupOver.value)
    note('roomNote', `${next.name} over: ${driverName(r, r.points.indexOf(Math.max(...r.points)))} wins!`);
  else note('roomNote', isHost.value ? '' : `Waiting for the host to start the ${next ? 'cup' : 'race'}.`);
};
net.onError = (message, needPassword) => {
  note(lobby.online ? 'roomNote' : 'homeNote', message, true);
  if (needPassword) home.locked = true; // changed since the page was opened
};
net.onDesync = (slot) => {
  outOfSync(slot);
  toast('Out of sync with another player: positions may differ between screens.');
};
const playerName = (slot: number) => room.value?.players.find((p) => p.slot === slot)?.name ?? 'A player';
net.onLeft = (slot) => {
  raceEvent(`slot ${slot} left`);
  toast(`${playerName(slot)} left the race: a bot drives their kart.`);
};
// the engine, blocked, can't open the menu itself: its Quit button works meanwhile (clickPause, stores/pause.ts)
net.onStuck = (stuck) => {
  raceEvent(stuck ? 'waiting for another player' : 'the race goes on');
  if (stuck) toast('Waiting for another player…');
  // Quit left the room: the menu stays, for the engine to read the click at its next frame
  if (stuck || lobby.online) game.paused = stuck;
};
net.onAlive = raceAlive;
net.onCrash = (e) => raceEvent(`engine crash: ${e.stack ?? e}`);
net.onClose = () => {
  stopCountdown();
  if (home.connecting && !lobby.homeNote.error) note('homeNote', 'Could not reach the server.', true);
  home.connecting = false;
  if (!lobby.online) return;
  raceEvent('connection lost');
  if (!game.lobbyOpen) toast('Connection lost: the race goes on without the other players.');
  lobby.online = false;
  history.replaceState(null, '', location.pathname);
  lobby.view = 'home';
  note('homeNote', 'Disconnected from the room.', true);
};
net.onStart = (m) => {
  stopCountdown();
  raceStarted(m.track);
  startRace(m.track, net.race.characters[net.race.me], m.laps);
};
