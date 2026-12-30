// The lobby over the engine's main menu: home (solo / host / join), room (players, characters, race settings),
// cups, and the start of a race (online: web/net.js).

// --- Lobby ------------------------------------------------------------------------
// Home: name, then solo / host a room / join a room. Room: players, characters (locked once taken),
// race settings (host only online). Order = engine IDs (enum LevelID 0–17, enum Characters 0–15).
const TRACKS = [
  'Dingo Canyon',
  'Dragon Mines',
  'Blizzard Bluff',
  'Crash Cove',
  'Tiger Temple',
  "Papu's Pyramid",
  "Roo's Tubes",
  'Hot Air Skyway',
  'Sewer Speedway',
  'Mystery Caves',
  'Cortex Castle',
  'N. Gin Labs',
  'Polar Pass',
  'Oxide Station',
  'Coco Park',
  'Tiny Arena',
  'Slide Coliseum',
  'Turbo Track',
];
const CHARACTERS = [
  'Crash',
  'Cortex',
  'Tiny',
  'Coco',
  'N. Gin',
  'Dingodile',
  'Polar',
  'Pura',
  'Pinstripe',
  'Papu Papu',
  'Ripper Roo',
  'Komodo Joe',
  'N. Tropy',
  'Penta Penguin',
  'Fake Crash',
  'Nitros Oxide',
];
// Arcade cups, 4 tracks each (engine table ArcadeCups; same list in server/src/room.rs, CUPS).
// Online the room runs the cup, not the engine's cup mode: the server picks each race's track and adds points by
// character from the race result (net.result), so characters stay locked until the cup is over. Solo uses the
// engine's own arcade cup (soloMode).
const CUPS = [
  ['Wumpa Cup', [3, 4, 2, 14]],
  ['Crystal Cup', [6, 0, 1, 8]],
  ['Nitro Cup', [9, 5, 10, 15]],
  ['Crash Cup', [12, 11, 7, 16]],
];
const modeSelect = /** @type {HTMLSelectElement} */ (/** @type {unknown} */ ($('mode')));
CUPS.forEach(([name], i) => {
  modeSelect.add(new Option(String(name), String(i + 1)));
});
const CUP_COUNTDOWN = 10; // seconds in the room between two cup races
// Cheats: engine gameMode2 bits (values of #item and the #cheats checkboxes, applied by WebRace_StartRace,
// src/web_lobby.c), for everyone, bots included. #item is a select: the engine gives a single starting item.
const cheatBoxes = () => /** @type {HTMLInputElement[]} */ ([...document.querySelectorAll('#cheats input')]);
const cheatsValue = () =>
  Number($('item').value) | cheatBoxes().reduce((m, b) => m | (b.checked ? Number(b.value) : 0), 0);
/** @param {number} cheats */
function showCheats(cheats) {
  $('item').value = String(
    [...$('item').querySelectorAll('option')].map((o) => Number(o.value)).find((v) => v && cheats & v) ?? 0,
  );
  cheatBoxes().forEach((b) => {
    b.checked = (cheats & Number(b.value)) !== 0;
  });
}
/** @param {boolean} disabled */
function lockOptions(disabled) {
  for (const e of [$('laps'), $('difficulty'), $('item'), ...cheatBoxes()]) e.disabled = disabled;
}
// short list for the room banner, e.g. "icy tracks, infinite bombs"
/** @param {number} cheats */
const cheatNames = (cheats) =>
  [...$('item').querySelectorAll('option'), ...cheatBoxes().map((b) => /** @type {HTMLElement} */ (b.parentElement))]
    .filter((e) => {
      const v = Number(/** @type {HTMLInputElement} */ (e.querySelector('input') ?? e).value);
      return v && cheats & v;
    })
    .map((e) => (e.textContent ?? '').trim().toLowerCase())
    .join(', ');
// solo options are remembered in this browser
const SOLO_OPTIONS = 'ctr-solo-options';
function saveSoloOptions() {
  localStorage.setItem(
    SOLO_OPTIONS,
    JSON.stringify({ laps: $('laps').value, difficulty: $('difficulty').value, cheats: cheatsValue() }),
  );
}
function loadSoloOptions() {
  try {
    const o = JSON.parse(localStorage.getItem(SOLO_OPTIONS) || '{}');
    if (o.laps) $('laps').value = o.laps;
    if (o.difficulty) $('difficulty').value = o.difficulty;
    showCheats(Number(o.cheats) || 0);
  } catch {
    /* nothing remembered */
  }
}
// Rendering (Sharp = up to 8x the PSX resolution, Original = 1x): a local display choice, remembered, never locked
const renderSelect = /** @type {HTMLSelectElement} */ (/** @type {unknown} */ ($('render')));
renderSelect.value = localStorage.getItem('ctr-render') === '1' ? '1' : '8';
renderSelect.onchange = () => {
  localStorage.setItem('ctr-render', renderSelect.value);
  Module.ctrRenderScale = Number(renderSelect.value);
};
// Gamepad rumble: same, off by default. A buzz at each change to feel the strength
$('rumble').checked = localStorage.getItem('ctr-rumble') === '1';
$('rumble-level').value = localStorage.getItem('ctr-rumble-level') ?? '100';
function applyRumble() {
  $('rumble-level').disabled = !$('rumble').checked;
  pads.rumbleLevel = $('rumble').checked ? Number($('rumble-level').value) / 100 : 0;
}
applyRumble();
$('rumble').onchange = $('rumble-level').oninput = () => {
  applyRumble();
  localStorage.setItem('ctr-rumble', $('rumble').checked ? '1' : '0');
  localStorage.setItem('ctr-rumble-level', $('rumble-level').value);
  if (pads.rumbleLevel) pads.buzz(255, 255);
};
// listed alphabetically, each option keeps the engine ID as value
const trackSelect = /** @type {HTMLSelectElement} */ (/** @type {unknown} */ ($('track')));
TRACKS.map((n, i) => /** @type {[string, number]} */ ([n, i]))
  .sort(([a], [b]) => a.localeCompare(b))
  .forEach(([n, i]) => {
    trackSelect.add(new Option(n, String(i)));
  });
$('track').value = '3'; // Crash Cove
let online = false,
  soloCharacter = 0;
let lobbyOpen = false; // the engine runs its main menu behind the lobby until WebRace_Start

/** @param {'home' | 'room'} id */
const show = (id) => {
  $('home').hidden = id !== 'home';
  $('room').hidden = id !== 'room';
};
/** @param {string} id @param {string} text */
const note = (id, text, error = false) => {
  $(id).textContent = text;
  $(id).classList.toggle('error', error);
};

// The canvas fills #screen (CSS). SDL resizes the canvas pixels and the engine its picture only on the window's
// "resize" event (SDL_emscriptenevents.c), so send one whenever #screen or the canvas changes size: layout,
// fullscreen, panel. Not before the engine has its window (first lobby): SDL reads the canvas CSS size when it creates
// it. SDL drops a resize to the size it already has: src/web_platform.c copies its window size into the engine's.
let windowReady = false;
const resizeGame = () => {
  if (windowReady) dispatchEvent(new Event('resize'));
};
const screenSize = new ResizeObserver(resizeGame);
screenSize.observe($('screen'));
screenSize.observe($('canvas')); // the narrow lobby gives the canvas only a band of the screen (style.css)
// Fullscreen: the game screen (the lobby scrolls in it when taller, style.css). In a race a phone is also turned to
// landscape: browsers only allow the lock in fullscreen (Android; iPhones have neither), and fullscreen needs a touch,
// hence the first touch of each race.
const lockLandscape = () => /** @type {any} */ (screen.orientation)?.lock?.('landscape').catch(() => {});
const enterFullscreen = () =>
  $('screen')
    .requestFullscreen()
    .then(
      () => {
        if (document.body.classList.contains('racing')) lockLandscape();
      },
      () => {},
    );
$('fullscreen').onclick = () => {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else enterFullscreen();
  $('canvas').focus();
};
let askFullscreen = false;
addEventListener(
  'pointerdown',
  (e) => {
    if (!askFullscreen || e.pointerType !== 'touch' || !e.isTrusted) return; // a real touch: fullscreen needs one
    askFullscreen = false;
    if (!document.fullscreenElement && document.fullscreenEnabled) enterFullscreen();
  },
  true,
);

// Lobby icons from the player's disc (src/web_icons.c, once at boot): kept in memory for this visit only
/** @type {{ character: string[], track: string[] }} data: URLs by character ID / track level ID */
const icons = { character: [], track: [] };
Module.ctrIcon = (kind, index, w, h, rgba) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  /** @type {CanvasRenderingContext2D} */ (c.getContext('2d')).putImageData(
    new ImageData(new Uint8ClampedArray(rgba), w, h),
    0,
    0,
  );
  (kind ? icons.track : icons.character)[index] = c.toDataURL();
};
/** @type {number[][]} [speed, accel, turn] by character ID (src/web_icons.c, out of 0x50) */
const charStats = [];
Module.ctrStats = (character, speed, accel, turn) => {
  charStats[character] = [speed, accel, turn];
};
let statsCharacter = -1; // the picked character, shown when no other is hovered
/** @param {number} c */
function showStats(c) {
  const s = charStats[c];
  $('char-stats').hidden = !s;
  if (s)
    ['speed', 'accel', 'turn'].forEach((k, i) => {
      /** @type {HTMLProgressElement} */ (/** @type {unknown} */ ($(`stat-${k}`))).value = s[i];
    });
}
$('characters').addEventListener('mouseleave', () => showStats(statsCharacter));
/** @param {string | undefined} src @param {string} alt */
const iconImg = (src, alt) => {
  const i = document.createElement('img');
  if (src) i.src = src;
  i.alt = alt;
  return i;
}; // no icon yet: no request for "undefined"
// track carousel: shows the hidden track select's value (its thumbnail and name); the select stays the value
// (settings, server sync, tests). In a cup, the cup's four tracks below
function renderTrackIcons() {
  const track = Number($('track').value),
    cup = CUPS[Number($('mode').value) - 1];
  const img = /** @type {HTMLImageElement} */ (/** @type {unknown} */ ($('track-img')));
  if (icons.track[track]) img.src = icons.track[track];
  else img.removeAttribute('src');
  $('track-name').textContent = TRACKS[track];
  $('track-prev').disabled = $('track-next').disabled = $('track').disabled;
  const tracks = /** @type {number[]} */ (cup ? cup[1] : []);
  $('track-icons').replaceChildren(
    ...tracks
      .filter((t) => icons.track[t])
      .map((t) => {
        const i = iconImg(icons.track[t], TRACKS[t]);
        i.className = t === track ? 'current' : '';
        return i;
      }),
  );
}
/** @param {number} step */
function stepTrack(step) {
  const n = trackSelect.options.length;
  trackSelect.selectedIndex = (trackSelect.selectedIndex + step + n) % n;
  trackSelect.dispatchEvent(new Event('change'));
}

// Called by the engine (src/web_lobby.c) once its main menu level runs (it stays behind the lobby until a race
// starts): at boot and after every race. Also the end of a race for net.js (net.end).
Module.ctrLobby = () => {
  if (!windowReady) {
    windowReady = true;
    resizeGame();
    $('fullscreen').hidden = !document.fullscreenEnabled;
    $('mute').hidden = false;
    applyVolume();
  }
  $('loading').hidden = true; // the boot's: the main menu level is loaded
  renderCharacters(online ? undefined : soloCharacter);
  renderTrackIcons();
  lobbyOpen = true;
  $('lobby').hidden = false;
  $('pause').hidden = true;
  net.end();
  if (online) {
    show('room');
    net.send({ t: 'lobby' });
  } else show('home');
};
/** @param {number} track @param {number} character @param {number} laps cup: 1..4 = the engine's arcade cup (solo) */
function startRace(track, character, laps, cup = 0) {
  if (!lobbyOpen) return;
  lobbyOpen = false;
  $('lobby').hidden = true;
  $('loading').hidden = false;
  hideLoadingWhenReady();
  $('canvas').focus();
  Module._WebRace_Start?.(track | (character << 8) | (laps << 16) | (cup << 24));
}

// characters: 4×4 buttons; online, characters taken by someone else are locked
/** @param {number | undefined} mine @param {Map<number, string>} takenBy character -> name of the player who took it */
function renderCharacters(mine, takenBy = new Map()) {
  $('characters').replaceChildren(
    ...CHARACTERS.map((name, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      if (icons.character[i]) b.append(iconImg(icons.character[i], ''));
      b.append(name);
      const locked = online && takenBy.has(i);
      b.className = i === mine ? 'mine' : locked ? 'taken' : '';
      b.disabled = locked;
      b.title = locked ? `Taken by ${takenBy.get(i)}` : '';
      b.onmouseenter = b.onfocus = () => showStats(i);
      b.onclick = () => {
        if (online) net.send({ t: 'pick', character: i });
        else {
          soloCharacter = i;
          renderCharacters(i);
        }
      };
      return b;
    }),
  );
  statsCharacter = mine ?? -1;
  showStats(statsCharacter);
}

// --- home ---
const params = new URLSearchParams(location.search);
$('name').value = localStorage.getItem('ctr-name') || '';
$('code').value = (params.get('room') || '').toUpperCase();
const playerName = () => {
  localStorage.setItem('ctr-name', $('name').value.trim());
  return $('name').value.trim();
};

$('solo').onclick = () => {
  net.leave(); // a connection still opening would put us in a room during the solo race
  refreshHome();
  online = false;
  $('room-title').textContent = 'Solo race';
  $('room-share').hidden = true;
  $('players').replaceChildren();
  $('mode').disabled = $('go').disabled = false;
  lockOptions(false);
  loadSoloOptions();
  $('standings').hidden = $('room-status').hidden = true;
  soloMode();
  $('host-only').textContent = '';
  note('room-note', '');
  $('leave').textContent = 'Back';
  renderCharacters(soloCharacter);
  show('room');
};
// online, one step at a time: the server password if it has one, a name of 2-16 characters (checked by the server too),
// then host or join, then the 4-character code (at once with an invite link). Solo needs none of them.
const NAME_MIN = 2;
let password = localStorage.getItem('ctr-password') || '';
let joining = $('code').value !== '';
const refreshHome = () => {
  const named = [...$('name').value.trim()].length >= NAME_MIN;
  $('choice').hidden = !named || joining;
  $('join-step').hidden = !named || !joining;
  $('host').disabled = false;
  $('join').disabled = !/^[A-Z0-9]{4}$/.test($('code').value.trim().toUpperCase());
};
/** @param {boolean} locked */
const showLocked = (locked) => {
  $('locked').hidden = !locked;
  $('online').hidden = locked;
};
/** @param {string} given */
async function unlock(given) {
  $('unlock').disabled = true;
  const m = await net.check(given);
  $('unlock').disabled = false;
  const refused = m?.t === 'error' ? m : null; // no answer (offline): connecting will say so
  showLocked(!!refused?.password);
  // nothing tried yet: the field is enough, no error
  note('home-note', refused && (given || !refused.password) ? refused.message : '', true);
  if (refused) return;
  password = given;
  localStorage.setItem('ctr-password', given);
}
unlock(password);
$('unlock').onclick = async () => {
  await unlock($('password').value);
  $($('locked').hidden ? 'name' : 'password').focus();
};
$('password').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !$('unlock').disabled) $('unlock').click();
});
$('name').addEventListener('input', () => {
  note('home-note', '');
  refreshHome();
});
$('code').addEventListener('input', refreshHome);
/** @param {boolean} on */
const setJoining = (on) => {
  joining = on;
  note('home-note', '');
  refreshHome();
  $(on ? 'code' : 'show-join').focus();
};
$('show-join').onclick = () => setJoining(true);
$('hide-join').onclick = () => setJoining(false);
refreshHome();
/** @param {string} code @param {boolean} create */
function connect(code, create) {
  note('home-note', 'Connecting…');
  $('host').disabled = $('join').disabled = true;
  net.connect(playerName(), code, create, password);
}
$('host').onclick = () =>
  connect(
    Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ'[b % 24]).join(''),
    true,
  );
$('join').onclick = () => connect($('code').value.trim().toUpperCase(), false);
$('code').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !$('join').disabled) $('join').click();
});

// --- room ---
net.onWelcome = (code) => {
  online = true;
  refreshHome();
  note('home-note', '');
  $('room-title').textContent = 'Online room';
  $('room-code').textContent = code;
  $('room-share').hidden = false;
  $('leave').textContent = 'Leave room';
  history.replaceState(null, '', `?room=${code}`);
  show('room');
};
net.onRoom = (room) => {
  const host = room.host === net.slot;
  hosting = host;
  $('players').replaceChildren(
    ...room.players.map((p) => {
      const li = document.createElement('li');
      li.className = p.slot === net.slot ? 'me' : '';
      const who = document.createElement('span');
      who.textContent = `${p.slot === room.host ? '★ ' : ''}${p.name}${p.slot === net.slot ? ' (you)' : ''}`;
      const what = document.createElement('span');
      what.className = 'char';
      what.textContent = p.inLobby ? CHARACTERS[p.character] : 'racing…';
      li.append(who, what);
      return li;
    }),
  );
  // joined (or back) while the others race: say so, the next race will include us
  const racing = room.players.filter((p) => !p.inLobby);
  $('room-status').hidden = !racing.length;
  $('room-status').textContent =
    `${room.cup ? `${CUPS[room.cup - 1][0]} in progress, race ${Math.min(room.cupRace + 1, 4)}/4` : 'A race is in progress'}` +
    `${room.cheats ? ` with ${cheatNames(room.cheats)}` : ''} (${racing.map((p) => p.name).join(', ')}): you will join the next one.`;
  const others = room.players.filter((p) => p.slot !== net.slot);
  renderCharacters(
    room.players.find((p) => p.slot === net.slot)?.character,
    new Map(others.map((p) => [p.character, p.name])),
  );
  const cup = CUPS[room.cup - 1],
    over = room.cupRace >= 4,
    running = cup && room.cupRace > 0 && !over;
  $('mode').value = String(room.cup);
  // in a cup the track is the cup's next one (the server picks it)
  $('track').value = String(cup ? cup[1][over ? 0 : room.cupRace] : room.track);
  $('laps').value = String(room.laps);
  $('difficulty').value = String(room.difficulty);
  showCheats(room.cheats);
  $('mode').disabled = !host;
  lockOptions(!host);
  $('go').disabled = !host || racing.length > 0;
  $('track').disabled = !host || !!cup;
  renderTrackIcons();
  $('host-only').textContent = host ? '' : '(chosen by the host)';
  $('go').textContent = running
    ? `Next race (${room.cupRace + 1}/4)`
    : cup
      ? `Start the cup${over ? ' again' : ''}`
      : 'Start race';
  renderStandings(room);
  if (running && !racing.length) startCountdown();
  else stopCountdown();
  if (running && !racing.length) return; // the countdown writes the note
  const leader = cup && over ? room.points.indexOf(Math.max(...room.points)) : -1;
  note(
    'room-note',
    leader >= 0
      ? `${cup[0]} over: ${driverName(room, leader)} wins!`
      : host
        ? `${room.players.length} player${room.players.length > 1 ? 's' : ''}, ${8 - room.players.length} bots. Share the code, then start.`
        : `Waiting for the host to start the ${cup ? 'cup' : 'race'}.`,
  );
};
/** @param {RoomMessage} room @param {number} character */
const driverName = (room, character) =>
  room.players.find((p) => p.character === character)?.name ?? `${CHARACTERS[character]} (bot)`;
// cup points per character, best first: everyone with points, and the players
/** @param {RoomMessage} room */
function renderStandings(room) {
  const shown = CHARACTERS.map((_, c) => c).filter(
    (c) => room.points[c] > 0 || room.players.some((p) => p.character === c),
  );
  $('standings').hidden = !room.cup || room.cupRace === 0;
  $('standings').replaceChildren(
    ...shown
      .sort((x, y) => room.points[y] - room.points[x])
      .map((c, i) => {
        const li = document.createElement('li');
        li.className = room.players.some((p) => p.character === c && p.slot === net.slot) ? 'me' : '';
        li.append(
          Object.assign(document.createElement('span'), { textContent: `${i + 1}. ${driverName(room, c)}` }),
          Object.assign(document.createElement('span'), { textContent: String(room.points[c]) }),
        );
        return li;
      }),
  );
}
// between cup races: the next one starts by itself (sent by the host's page), the host can start it sooner
/** @type {ReturnType<typeof setInterval> | undefined} */
let countdown;
let hosting = false; // may change during the countdown (the host left)
function startCountdown() {
  if (countdown) return;
  const end = Date.now() + CUP_COUNTDOWN * 1000;
  const tick = () => {
    const left = Math.ceil((end - Date.now()) / 1000);
    note('room-note', `Next race in ${Math.max(left, 0)} s.`);
    if (left <= 0) {
      stopCountdown();
      if (hosting) net.send({ t: 'start' });
    }
  };
  countdown = setInterval(tick, 250);
  tick();
}
function stopCountdown() {
  clearInterval(countdown);
  countdown = undefined;
}
net.onError = (message, needPassword) => {
  note(online ? 'room-note' : 'home-note', message, true);
  if (needPassword) showLocked(true); // changed since the page was opened
};
// shown over the game for a few seconds (connection lost, desync)
/** @type {ReturnType<typeof setTimeout> | undefined} */
let toastTimer;
/** @param {string} text */
const toast = (text) => {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').hidden = true), 6000);
};
net.onDesync = () => toast('Out of sync with another player: positions may differ between screens.');
net.onClose = () => {
  stopCountdown();
  refreshHome();
  if (!online) return;
  if ($('lobby').hidden) toast('Connection lost: the race goes on without the other players.');
  online = false;
  history.replaceState(null, '', location.pathname);
  show('home');
  note('home-note', 'Disconnected from the room.', true);
};
net.onStart = (m) => {
  stopCountdown();
  startRace(m.track, net.race.characters[net.race.me], m.laps);
};

const sendSettings = () =>
  net.send({
    t: 'settings',
    track: Number($('track').value),
    laps: Number($('laps').value),
    cup: Number($('mode').value),
    cheats: cheatsValue(),
    difficulty: Number($('difficulty').value),
  });
for (const e of [$('track'), $('laps'), $('difficulty'), $('item'), ...cheatBoxes()])
  e.onchange = () => (online ? sendSettings() : saveSoloOptions());
$('track').addEventListener('change', renderTrackIcons);
$('track-prev').onclick = () => stepTrack(-1);
$('track-next').onclick = () => stepTrack(1);
$('mode').onchange = () => (online ? sendSettings() : soloMode());
// solo cup: the engine's own cup (standings screen between races, like the original), it starts on the cup's first track
function soloMode() {
  const cup = CUPS[Number($('mode').value) - 1];
  if (cup) $('track').value = String(cup[1][0]);
  $('track').disabled = !!cup;
  $('go').textContent = cup ? 'Start the cup' : 'Start race';
  renderTrackIcons();
}
$('go').onclick = () => {
  if (online) return net.send({ t: 'start' });
  net.solo(soloCharacter, cheatsValue(), Number($('difficulty').value));
  startRace(Number($('track').value), soloCharacter, Number($('laps').value), Number($('mode').value));
};
function leaveRoom() {
  stopCountdown();
  online = false;
  net.leave();
  history.replaceState(null, '', location.pathname);
}
$('leave').onclick = () => {
  if (online) leaveRoom();
  show('home');
};
