// Loads the player's ctr-u.bin into the virtual file system, then starts main().
// The page's elements (web/index.html), typed as inputs so that .value / .disabled are checked (scripts/typecheck.sh)
/** @param {string} id @returns {HTMLInputElement} */
const $ = (id) => /** @type {HTMLInputElement} */ (document.getElementById(id));
/** @type {File | null} */
let disc = null;
let discRemembered = false; // disc is the copy in the browser's private storage (rememberDisc)
let engineReady = false; // Module.FS exists as soon as ctr_web.js loads, but is usable only once the wasm is initialized

/** @type {CtrModule} (web/types.d.ts) */
var Module = {
  canvas: $('canvas'),
  ctrNet: net, // web/net.js
  ctrPads: pads, // web/pads.js
  // SDL listens to the keyboard on the canvas only (default: the whole window, which blocks typing in the lobby)
  preRun: [() => { if (Module.ENV) Module.ENV.SDL_EMSCRIPTEN_KEYBOARD_ELEMENT = 'canvas'; }],
  print: (t) => console.log(t),
  printErr: (t) => console.error(t),
  onRuntimeInitialized() { engineReady = true; if (!disc) $('status').textContent = 'Engine ready, waiting for the disc.'; refresh(); },
  // the engine crashed: leave the room, or the others would wait for our inputs (a lost player becomes a bot)
  onAbort: () => { net.leave(); clearInterval(loadingTimer); },
};

function refresh() { $('start').disabled = !(disc && engineReady); }

// The disc is picked, dropped, or remembered from a previous visit: a copy is kept in this browser's private
// storage for this site (OPFS, https or localhost only), never sent anywhere. Removed by "Forget" or by clearing the site's data.
// A page racing from the stored copy reads it all along (discReader below): the copy is never rewritten once complete,
// and "Forget" waits until no page holds the 'ctr-disc' lock (taken at Start from the stored copy).
const DISC_FILE = 'ctr-u.bin';
const DISC_SIZE = 605698800; // NTSC-U raw BIN (upstream/match.sh): anything else is not remembered
const storage = () => navigator.storage?.getDirectory?.() ?? Promise.reject(new Error('no OPFS'));
/** @param {File} file */
async function rememberDisc(file) {
  try { // already stored (same size: the same disc): another tab may be racing from it, keep it
    if ((await (await (await storage()).getFileHandle(DISC_FILE)).getFile()).size === DISC_SIZE) { $('forget').hidden = false; return; }
  } catch { /* not stored yet */ }
  try {
    const out = await (await (await storage()).getFileHandle(DISC_FILE, { create: true })).createWritable();
    await file.stream().pipeTo(out); // written to a temporary file, committed only once complete
    $('forget').hidden = false;
  } catch (e) {
    console.warn('[disc] not remembered:', e); // e.g. not enough space: don't leave an empty file behind
    storage().then((dir) => dir.removeEntry(DISC_FILE)).catch(() => {});
  }
}
/** @param {File | null} file */
function setDisc(file, remembered = false) {
  disc = file;
  discRemembered = remembered;
  $('status').textContent = file ? `${remembered ? 'Remembered disc' : file.name} — ${(file.size / 1048576).toFixed(0)} MB` : '';
  // one disc at a time: the drop zone comes back once it is forgotten
  $('forget').hidden = !file;
  $('pick').hidden = !!file;
  if (file && !remembered && file.size === DISC_SIZE) rememberDisc(file);
  refresh();
}
$('disc').addEventListener('change', (e) => setDisc(/** @type {HTMLInputElement} */ (e.target).files?.[0] ?? null));
// a copy cut short (tab closed mid-write) or of another size is dropped
storage().then((dir) => dir.getFileHandle(DISC_FILE)).then((h) => h.getFile()).then((f) => {
  if (f.size !== DISC_SIZE) return storage().then((dir) => dir.removeEntry(DISC_FILE));
  if (!disc) setDisc(f, true);
}).catch(() => {});
$('forget').onclick = () => {
  const forget = () => { $('disc').value = ''; setDisc(null); return storage().then((dir) => dir.removeEntry(DISC_FILE)).catch(() => {}); };
  if (!navigator.locks) return forget();
  // the lock is held until the file is gone (returned promise): a tab starting meanwhile waits, then sees it missing
  navigator.locks.request('ctr-disc', { ifAvailable: true }, (lock) => {
    if (lock) return forget();
    $('status').textContent = 'Another tab is playing with this disc: close it first.';
  });
};
// drag and drop on the disc panel
$('setup').addEventListener('dragover', (e) => { e.preventDefault(); if (!disc) $('setup').classList.add('drag'); });
$('setup').addEventListener('dragleave', (e) => { if (!$('setup').contains(/** @type {Node} */ (e.relatedTarget))) $('setup').classList.remove('drag'); });
$('setup').addEventListener('drop', (e) => {
  e.preventDefault();
  $('setup').classList.remove('drag');
  const file = e.dataTransfer?.files[0];
  if (file && !disc) setDisc(file);
});
// a file dropped anywhere else would make the browser open it in place of the page
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => e.preventDefault());

// keyboard goes to the canvas: clicking the game screen gives it focus back (but not the lobby's selects)
$('screen').addEventListener('click', (e) => { if (!$('canvas').hidden && !/** @type {Element} */ (e.target).closest('#lobby')) $('canvas').focus(); });

// The engine reads the disc a sector at a time (src/web_disc.c, patch 014): the File stays where it is (on disk or in
// the browser's private storage) and is read by chunks of 448 sectors (~1 MB, so a sector never spans two chunks), the
// last DISC_CACHE kept: a level load reads a few MB, the music a few hundred KB. Before, the whole disc was in memory.
const DISC_CHUNK = 2352 * 448;
const DISC_CACHE = 24;
/** @param {File} file */
function discReader(file) {
  /** @type {Map<number, Uint8Array>} chunk index -> bytes, least recently used first */
  const cache = new Map();
  return {
    reads: 0, // chunks read from the File (the test logs it)
    /** @param {number} offset @param {number} size @returns {Uint8Array | null} the bytes, if their chunk is cached */
    cached(offset, size) {
      const index = Math.floor(offset / DISC_CHUNK), at = offset - index * DISC_CHUNK, chunk = cache.get(index);
      if (!chunk || at + size > chunk.length) return null;
      cache.delete(index); cache.set(index, chunk);
      return chunk.subarray(at, at + size);
    },
    /** @param {number} offset @returns {Promise<number>} 1 once the chunk is cached, 0 if the File can't be read */
    async fetch(offset) {
      const index = Math.floor(offset / DISC_CHUNK);
      try {
        cache.set(index, new Uint8Array(await file.slice(index * DISC_CHUNK, (index + 1) * DISC_CHUNK).arrayBuffer()));
      } catch (e) { // the picked file moved or was deleted since
        console.error('[disc] read failed:', e);
        toast('Could not read the disc: reload the page and pick it again.');
        return 0;
      }
      this.reads++;
      if (cache.size > DISC_CACHE) cache.delete(cache.keys().next().value);
      return 1;
    },
  };
}

$('start').addEventListener('click', async () => {
  $('start').disabled = true;
  // the stored copy stays readable for this page's whole session: "Forget" in another tab waits (see rememberDisc);
  // wait for the lock, a Forget may be deleting the file right now
  /** @type {(() => void) | undefined} */
  let releaseDisc;
  if (discRemembered && navigator.locks)
    await new Promise((granted) => navigator.locks.request('ctr-disc', { mode: 'shared' }, () => { granted(undefined); return new Promise((r) => { releaseDisc = () => r(undefined); }); }));
  Module.ctrDisc = discReader(/** @type {File} */ (disc)); // Start is enabled only with a disc
  // the file may have moved, or been forgotten by another tab, since it was picked: check before the engine starts
  if (!(await Module.ctrDisc.fetch(16 * 2352))) { // the disc's volume descriptor, the engine's first read
    releaseDisc?.(); // not playing from it after all: "Forget" in this tab must not wait for it
    setDisc(null);
    $('status').textContent = 'Could not read the disc: pick the file again.';
    return;
  }
  // internal resolution limit (src/web_platform.c, read every frame): the Rendering setting, ?scale=n overrides it
  const scale = Number(new URLSearchParams(location.search).get('scale'));
  Module.ctrRenderScale = scale >= 1 && scale <= 8 ? scale : Number($('render').value);
  // the engine looks for the image by name and opens it: an empty file stands in, its sectors come from ctrDisc
  Module.FS?.mkdirTree('/assets');
  Module.FS?.writeFile('/assets/ctr-u.bin', new Uint8Array(0));
  $('setup').hidden = true; $('canvas').hidden = false; $('loading').hidden = false; $('canvas').focus();
  Module.callMain?.([]);
});

// --- Lobby ------------------------------------------------------------------------
// Home: name, then solo / host a room / join a room. Room: players, characters (locked once taken),
// race settings (host only online). Order = engine IDs (enum LevelID 0–17, enum Characters 0–15).
const TRACKS = ['Dingo Canyon', 'Dragon Mines', 'Blizzard Bluff', 'Crash Cove', 'Tiger Temple', 'Papu\'s Pyramid',
  'Roo\'s Tubes', 'Hot Air Skyway', 'Sewer Speedway', 'Mystery Caves', 'Cortex Castle', 'N. Gin Labs',
  'Polar Pass', 'Oxide Station', 'Coco Park', 'Tiny Arena', 'Slide Coliseum', 'Turbo Track'];
const CHARACTERS = ['Crash', 'Cortex', 'Tiny', 'Coco', 'N. Gin', 'Dingodile', 'Polar', 'Pura', 'Pinstripe',
  'Papu Papu', 'Ripper Roo', 'Komodo Joe', 'N. Tropy', 'Penta Penguin', 'Fake Crash', 'Nitros Oxide'];
// Arcade cups, 4 tracks each (engine table ArcadeCups; same list in server/src/main.rs, which picks the tracks).
const CUPS = [['Wumpa Cup', [3, 4, 2, 14]], ['Crystal Cup', [6, 0, 1, 8]], ['Nitro Cup', [9, 5, 10, 15]], ['Crash Cup', [12, 11, 7, 16]]];
const modeSelect = /** @type {HTMLSelectElement} */ (/** @type {unknown} */ ($('mode')));
CUPS.forEach(([name], i) => modeSelect.add(new Option(String(name), String(i + 1))));
const CUP_COUNTDOWN = 10; // seconds in the room between two cup races
// Cheats: engine gameMode2 bits (values of #item and the #cheats checkboxes, src/web_race.c), for everyone
const cheatBoxes = () => /** @type {HTMLInputElement[]} */ ([...document.querySelectorAll('#cheats input')]);
const cheatsValue = () => Number($('item').value) | cheatBoxes().reduce((m, b) => m | (b.checked ? Number(b.value) : 0), 0);
/** @param {number} cheats */
function showCheats(cheats) {
  $('item').value = String([...$('item').querySelectorAll('option')].map((o) => Number(o.value)).find((v) => v && cheats & v) ?? 0);
  cheatBoxes().forEach((b) => { b.checked = (cheats & Number(b.value)) !== 0; });
}
/** @param {boolean} disabled */
function lockOptions(disabled) { for (const e of [$('laps'), $('difficulty'), $('item'), ...cheatBoxes()]) e.disabled = disabled; }
// short list for the room banner, e.g. "icy tracks, infinite bombs"
/** @param {number} cheats */
const cheatNames = (cheats) => [...$('item').querySelectorAll('option'), ...cheatBoxes().map((b) => /** @type {HTMLElement} */ (b.parentElement))]
  .filter((e) => { const v = Number(/** @type {HTMLInputElement} */ (e.querySelector('input') ?? e).value); return v && cheats & v; })
  .map((e) => (e.textContent ?? '').trim().toLowerCase()).join(', ');
// solo options are remembered in this browser
const SOLO_OPTIONS = 'ctr-solo-options';
function saveSoloOptions() { localStorage.setItem(SOLO_OPTIONS, JSON.stringify({ laps: $('laps').value, difficulty: $('difficulty').value, cheats: cheatsValue() })); }
function loadSoloOptions() {
  try {
    const o = JSON.parse(localStorage.getItem(SOLO_OPTIONS) || '{}');
    if (o.laps) $('laps').value = o.laps;
    if (o.difficulty) $('difficulty').value = o.difficulty;
    showCheats(Number(o.cheats) || 0);
  } catch { /* nothing remembered */ }
}
// Rendering (Sharp = up to 8x the PSX resolution, Original = 1x): a local display choice, remembered, never locked
const renderSelect = /** @type {HTMLSelectElement} */ (/** @type {unknown} */ ($('render')));
renderSelect.value = localStorage.getItem('ctr-render') === '1' ? '1' : '8';
renderSelect.onchange = () => { localStorage.setItem('ctr-render', renderSelect.value); Module.ctrRenderScale = Number(renderSelect.value); };
// listed alphabetically, each option keeps the engine ID as value
const trackSelect = /** @type {HTMLSelectElement} */ (/** @type {unknown} */ ($('track')));
TRACKS.map((n, i) => /** @type {[string, number]} */ ([n, i])).sort(([a], [b]) => a.localeCompare(b)).forEach(([n, i]) => trackSelect.add(new Option(n, String(i))));
$('track').value = '3'; // Crash Cove
let online = false, soloCharacter = 0;
let lobbyOpen = false; // the engine runs its main menu behind the lobby until WebRace_Start

/** @param {'home' | 'room'} id */
const show = (id) => { $('home').hidden = id !== 'home'; $('room').hidden = id !== 'room'; };
/** @param {string} id @param {string} text */
const note = (id, text, error = false) => { $(id).textContent = text; $(id).classList.toggle('error', error); };

// The canvas fills #screen (CSS). SDL resizes the canvas pixels and the engine its picture only on the window's
// "resize" event (SDL_emscriptenevents.c), so send one whenever #screen or the canvas changes size: layout, fullscreen, panel.
// Not before the engine has its window (first lobby): SDL reads the canvas CSS size when it creates it.
let windowReady = false;
const resizeGame = () => { if (windowReady) dispatchEvent(new Event('resize')); };
const screenSize = new ResizeObserver(resizeGame);
screenSize.observe($('screen'));
screenSize.observe($('canvas')); // the narrow lobby gives the canvas only a band of the screen (index.html)
// Fullscreen: the game screen (the lobby scrolls in it when taller, index.html). In a race a phone is also turned to
// landscape: browsers only allow the lock in fullscreen (Android; iPhones have neither), and fullscreen needs a touch,
// hence the first touch of each race.
const lockLandscape = () => /** @type {any} */ (screen.orientation)?.lock?.('landscape').catch(() => {});
const enterFullscreen = () => $('screen').requestFullscreen()
  .then(() => { if (document.body.classList.contains('racing')) lockLandscape(); }, () => {});
$('fullscreen').onclick = () => {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); else enterFullscreen();
  $('canvas').focus();
};
let askFullscreen = false;
addEventListener('pointerdown', (e) => {
  if (!askFullscreen || e.pointerType !== 'touch' || !e.isTrusted) return; // a real touch: fullscreen needs one
  askFullscreen = false;
  if (!document.fullscreenElement && document.fullscreenEnabled) enterFullscreen();
}, true);

// Lobby icons from the player's disc (src/web_icons.c, once at boot): kept in memory for this visit only
/** @type {{ character: string[], track: string[] }} data: URLs by character ID / track level ID */
const icons = { character: [], track: [] };
Module.ctrIcon = (kind, index, w, h, rgba) => {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  /** @type {CanvasRenderingContext2D} */ (c.getContext('2d')).putImageData(new ImageData(new Uint8ClampedArray(rgba), w, h), 0, 0);
  (kind ? icons.track : icons.character)[index] = c.toDataURL();
};
/** @param {string | undefined} src @param {string} alt */
const iconImg = (src, alt) => { const i = document.createElement('img'); if (src) i.src = src; i.alt = alt; return i; }; // no icon yet: no request for "undefined"
// track carousel: shows the track select's value (its thumbnail and name); in a cup, the cup's four tracks below
function renderTrackIcons() {
  const track = Number($('track').value), cup = CUPS[Number($('mode').value) - 1];
  const img = /** @type {HTMLImageElement} */ (/** @type {unknown} */ ($('track-img')));
  if (icons.track[track]) img.src = icons.track[track]; else img.removeAttribute('src');
  $('track-name').textContent = TRACKS[track];
  $('track-prev').disabled = $('track-next').disabled = $('track').disabled;
  const tracks = /** @type {number[]} */ (cup ? cup[1] : []);
  $('track-icons').replaceChildren(...tracks.filter((t) => icons.track[t]).map((t) => {
    const i = iconImg(icons.track[t], TRACKS[t]);
    i.className = t === track ? 'current' : '';
    return i;
  }));
}
/** @param {number} step */
function stepTrack(step) {
  const n = trackSelect.options.length;
  trackSelect.selectedIndex = (trackSelect.selectedIndex + step + n) % n;
  trackSelect.dispatchEvent(new Event('change'));
}

// Called by the engine (src/web_race.c) once its main menu level runs (it stays behind the lobby until a race starts).
Module.ctrLobby = () => {
  if (!windowReady) { windowReady = true; resizeGame(); $('fullscreen').hidden = !document.fullscreenEnabled; $('mute').hidden = false; applyVolume(); }
  $('loading').hidden = true; // the boot's: the main menu level is loaded
  renderCharacters(online ? undefined : soloCharacter); renderTrackIcons();
  lobbyOpen = true;
  $('lobby').hidden = false;
  $('pause').hidden = true;
  net.end();
  if (online) { show('room'); net.send({ t: 'lobby' }); } else show('home');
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
  $('characters').replaceChildren(...CHARACTERS.map((name, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    if (icons.character[i]) b.append(iconImg(icons.character[i], ''));
    b.append(name);
    const locked = online && takenBy.has(i);
    b.className = i === mine ? 'mine' : locked ? 'taken' : '';
    b.disabled = locked;
    b.title = locked ? `Taken by ${takenBy.get(i)}` : '';
    b.onclick = () => {
      if (online) net.send({ t: 'pick', character: i });
      else { soloCharacter = i; renderCharacters(i); }
    };
    return b;
  }));
}

// --- home ---
const params = new URLSearchParams(location.search);
$('name').value = localStorage.getItem('ctr-name') || '';
$('code').value = (params.get('room') || '').toUpperCase();
const playerName = () => { localStorage.setItem('ctr-name', $('name').value.trim()); return $('name').value.trim(); };

$('solo').onclick = () => {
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
// online needs a name of 2-16 characters (checked by the server too) and a 4-character code to join; solo needs neither
const NAME_MIN = 2;
const refreshHome = () => {
  const named = [...$('name').value.trim()].length >= NAME_MIN;
  $('host').disabled = !named;
  $('join').disabled = !named || !/^[A-Z0-9]{4}$/.test($('code').value.trim().toUpperCase());
};
$('name').addEventListener('input', () => { note('home-note', ''); refreshHome(); });
$('code').addEventListener('input', refreshHome);
refreshHome();
/** @param {string} code @param {boolean} create */
function connect(code, create) {
  note('home-note', 'Connecting…');
  $('host').disabled = $('join').disabled = true;
  net.connect(playerName(), code, create);
}
$('host').onclick = () => connect(Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ'[b % 24]).join(''), true);
$('join').onclick = () => connect($('code').value.trim().toUpperCase(), false);
$('code').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !$('join').disabled) $('join').click(); });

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
  $('players').replaceChildren(...room.players.map((p) => {
    const li = document.createElement('li');
    li.className = p.slot === net.slot ? 'me' : '';
    const who = document.createElement('span');
    who.textContent = `${p.slot === room.host ? '★ ' : ''}${p.name}${p.slot === net.slot ? ' (you)' : ''}`;
    const what = document.createElement('span');
    what.className = 'char';
    what.textContent = p.inLobby ? CHARACTERS[p.character] : 'racing…';
    li.append(who, what);
    return li;
  }));
  // joined (or back) while the others race: say so, the next race will include us
  const racing = room.players.filter((p) => !p.inLobby);
  $('room-status').hidden = !racing.length;
  $('room-status').textContent = `${room.cup ? `${CUPS[room.cup - 1][0]} in progress, race ${Math.min(room.cupRace + 1, 4)}/4` : 'A race is in progress'}`
    + `${room.cheats ? ` with ${cheatNames(room.cheats)}` : ''} (${racing.map((p) => p.name).join(', ')}): you will join the next one.`;
  const others = room.players.filter((p) => p.slot !== net.slot);
  renderCharacters(room.players.find((p) => p.slot === net.slot)?.character, new Map(others.map((p) => [p.character, p.name])));
  const cup = CUPS[room.cup - 1], over = room.cupRace >= 4, running = cup && room.cupRace > 0 && !over;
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
  $('go').textContent = running ? `Next race (${room.cupRace + 1}/4)` : cup ? `Start the cup${over ? ' again' : ''}` : 'Start race';
  renderStandings(room);
  if (running && !racing.length) startCountdown(host); else stopCountdown();
  if (running && !racing.length) return; // the countdown writes the note
  const leader = cup && over ? room.points.indexOf(Math.max(...room.points)) : -1;
  note('room-note', leader >= 0 ? `${cup[0]} over: ${driverName(room, leader)} wins!`
    : host ? `${room.players.length} player${room.players.length > 1 ? 's' : ''}, ${8 - room.players.length} bots. Share the code, then start.`
    : `Waiting for the host to start the ${cup ? 'cup' : 'race'}.`);
};
/** @param {RoomMessage} room @param {number} character */
const driverName = (room, character) => room.players.find((p) => p.character === character)?.name ?? `${CHARACTERS[character]} (bot)`;
// cup points per character, best first: everyone with points, and the players
/** @param {RoomMessage} room */
function renderStandings(room) {
  const shown = CHARACTERS.map((_, c) => c).filter((c) => room.points[c] > 0 || room.players.some((p) => p.character === c));
  $('standings').hidden = !room.cup || room.cupRace === 0;
  $('standings').replaceChildren(...shown.sort((x, y) => room.points[y] - room.points[x]).map((c, i) => {
    const li = document.createElement('li');
    li.className = room.players.some((p) => p.character === c && p.slot === net.slot) ? 'me' : '';
    li.append(Object.assign(document.createElement('span'), { textContent: `${i + 1}. ${driverName(room, c)}` }),
      Object.assign(document.createElement('span'), { textContent: String(room.points[c]) }));
    return li;
  }));
}
// between cup races: the next one starts by itself (sent by the host's page), the host can start it sooner
/** @type {ReturnType<typeof setInterval> | undefined} */
let countdown;
/** @param {boolean} host */
function startCountdown(host) {
  if (countdown) return;
  const end = Date.now() + CUP_COUNTDOWN * 1000;
  const tick = () => {
    const left = Math.ceil((end - Date.now()) / 1000);
    note('room-note', `Next race in ${Math.max(left, 0)} s.`);
    if (left <= 0) { stopCountdown(); if (host) net.send({ t: 'start' }); }
  };
  countdown = setInterval(tick, 250);
  tick();
}
function stopCountdown() { clearInterval(countdown); countdown = undefined; }
net.onError = (message) => note(online ? 'room-note' : 'home-note', message, true);
// shown over the game for a few seconds (connection lost, desync)
/** @type {ReturnType<typeof setTimeout> | undefined} */
let toastTimer;
/** @param {string} text */
const toast = (text) => { $('toast').textContent = text; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => ($('toast').hidden = true), 6000); };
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
net.onStart = (m) => { stopCountdown(); startRace(m.track, net.race.characters[net.race.me], m.laps); };

const sendSettings = () => net.send({ t: 'settings', track: Number($('track').value), laps: Number($('laps').value), cup: Number($('mode').value),
  cheats: cheatsValue(), difficulty: Number($('difficulty').value) });
for (const e of [$('track'), $('laps'), $('difficulty'), $('item'), ...cheatBoxes()]) e.onchange = () => online ? sendSettings() : saveSoloOptions();
$('track').addEventListener('change', renderTrackIcons);
$('track-prev').onclick = () => stepTrack(-1);
$('track-next').onclick = () => stepTrack(1);
$('mode').onchange = () => online ? sendSettings() : soloMode();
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
function leaveRoom() { stopCountdown(); online = false; net.leave(); history.replaceState(null, '', location.pathname); }
$('leave').onclick = () => { if (online) leaveRoom(); show('home'); };

// Volume (lobby slider) and mute (button on the game screen): the engine's own volumes (WebRace_SetVolume),
// remembered in this browser
const volumeInput = $('volume');
volumeInput.value = localStorage.getItem('ctr-volume') ?? '100';
let muted = localStorage.getItem('ctr-muted') === '1';
function applyVolume() {
  Module._WebRace_SetVolume?.(muted ? 0 : Number(volumeInput.value));
  $('mute').textContent = muted ? '🔇' : '🔊';
  $('mute').title = muted ? 'Unmute' : 'Mute';
  $('mute').setAttribute('aria-pressed', String(muted));
}
volumeInput.oninput = () => { localStorage.setItem('ctr-volume', volumeInput.value); if (Number(volumeInput.value)) muted = false; localStorage.setItem('ctr-muted', '0'); applyVolume(); };
$('mute').onclick = () => { muted = !muted; localStorage.setItem('ctr-muted', muted ? '1' : '0'); applyVolume(); $('canvas').focus(); };

// Hidden tab: the engine drops to ~1 frame/s (timers are throttled), so the music, ticked once per frame, would hang
// on held notes. Mute it, except during an online race, which keeps real-time speed (src/web_platform.c).
document.addEventListener('visibilitychange', () => {
  const ctx = Module.SDL3?.audioContext; // SDL's own (tests/smoke-web.mjs checks this still works after an SDL update)
  if (ctx) document.hidden && !net.hiddenRace() ? ctx.suspend() : ctx.resume();
});

// Frame rate of the engine (30 at full speed) and, online, round trip to the server: top right of the game screen.
let lastFrames = 0;
setInterval(() => {
  const frames = Module._WebRace_Frames?.() ?? 0; // game frames (src/web_race.c), not vblanks (60 Hz)
  $('stats').hidden = $('canvas').hidden || !$('lobby').hidden || !$('loading').hidden;
  $('stats').textContent = `${frames - lastFrames} fps${net.ping !== null ? ` · ping ${net.ping} ms` : ''}`;
  lastFrames = frames;
}, 1000);

// --- Online race menu ---
// The original pause would freeze every player, so online START opens this menu instead and the race goes on
// (our kart gets neutral inputs while it is open). Called by the engine every online race frame with the buttons
// tapped on the local pad or keyboard (engine bits, src/web_race.c); returns 0 closed, 1 open, 2 quit.
const BTN = { up: 0x1, down: 0x2, cross: 0x4010, start: 0x1000, triangle: 0x40000 };
const MENU_ITEMS = ['resume', 'quit'];
let menuItem = 0, menuClick = -1;
function renderMenu() { MENU_ITEMS.forEach((id, i) => { $(id).className = i === menuItem ? '' : 'secondary'; }); }
/** @param {boolean} open */
function showMenu(open) {
  $('pause').hidden = !open;
  if (open) { menuItem = 0; renderMenu(); } else $('canvas').focus();
}
// applied at the next engine frame; Quit leaves the room at once (a race stalled on a peer then goes on alone)
MENU_ITEMS.forEach((id, i) => { $(id).onclick = () => { menuClick = i; if (id === 'quit' && online) leaveRoom(); }; });
Module.ctrPauseMenu = (tapped) => {
  if (document.hidden) return 1; // hidden tab: the race goes on (src/web_platform.c), our kart gets neutral inputs
  if ($('pause').hidden) {
    menuClick = -1;
    if (tapped & BTN.start) showMenu(true);
    return $('pause').hidden ? 0 : 1;
  }
  if (tapped & BTN.up) menuItem = 0;
  if (tapped & BTN.down) menuItem = MENU_ITEMS.length - 1;
  renderMenu();
  let choice = menuClick;
  menuClick = -1;
  if (tapped & BTN.cross) choice = menuItem;
  if (tapped & (BTN.start | BTN.triangle)) choice = 0;
  if (choice < 0) return 1;
  showMenu(false);
  if (MENU_ITEMS[choice] === 'resume') return 0;
  if (online) leaveRoom();
  return 2;
};
// navigator.clipboard only exists on https or localhost: fall back to a temporary text field
/** @param {string} text */
function copyText(text) {
  const fallback = () => {
    const t = Object.assign(document.createElement('textarea'), { value: text });
    document.body.append(t); t.select(); document.execCommand('copy'); t.remove();
  };
  return (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).catch(fallback);
}
$('copy').onclick = () => {
  const code = $('room-code').textContent;
  copyText(code).finally(() => note('room-note', `Code ${code} copied: send it to your friends.`));
};

// Remove the loading screen once the engine has started, then finished, loading the track.
/** @type {ReturnType<typeof setInterval> | undefined} cleared when done, or if the engine aborts mid-load */
let loadingTimer;
function hideLoadingWhenReady() {
  let seenLoading = false;
  clearInterval(loadingTimer);
  loadingTimer = setInterval(() => {
    const loading = Module._WebRace_IsLoading?.();
    if (loading) seenLoading = true;
    else if (seenLoading) { clearInterval(loadingTimer); $('loading').hidden = true; $('canvas').focus(); }
  }, 250);
}

// --- Controls panel --------------------------------------------------------------
// Icons: Kenney "Input Prompts" (CC0, web/icons/LICENSE-kenney.txt). Buttons by position (bottom face button = ✕).
/** @type {Record<'playstation' | 'switch' | 'xbox', Record<string, string>>} */
const ICONS = {
  playstation: { cross: 'playstation_button_color_cross', circle: 'playstation_button_color_circle', square: 'playstation_button_color_square',
    triangle: 'playstation_button_color_triangle', l1: 'playstation_trigger_l1', r1: 'playstation_trigger_r1', l2: 'playstation_trigger_l2',
    r2: 'playstation_trigger_r2', select: 'playstation3_button_select', start: 'playstation3_button_start', dpad: 'playstation_dpad',
    stick: 'playstation_stick_l_horizontal' },
  switch: { cross: 'switch_button_b', circle: 'switch_button_a', square: 'switch_button_y', triangle: 'switch_button_x', l1: 'switch_button_l',
    r1: 'switch_button_r', l2: 'switch_button_zl', r2: 'switch_button_zr', select: 'switch_button_minus', start: 'switch_button_plus',
    dpad: 'switch_dpad', stick: 'switch_stick_l_horizontal' },
  xbox: { cross: 'xbox_button_color_a', circle: 'xbox_button_color_b', square: 'xbox_button_color_x', triangle: 'xbox_button_color_y',
    l1: 'xbox_lb', r1: 'xbox_rb', l2: 'xbox_lt', r2: 'xbox_rt', select: 'xbox_button_view', start: 'xbox_button_menu', dpad: 'xbox_dpad',
    stick: 'xbox_stick_l_horizontal' },
};
/** @type {Record<string, string>} */
const ACTION_NAMES = { cross: 'Accelerate', square: 'Brake', circle: 'Item', triangle: 'Back', l1: 'L1', r1: 'R1', l2: 'L2', r2: 'R2',
  select: 'Select', start: 'Start', up: 'D-pad up', down: 'D-pad down', left: 'D-pad left', right: 'D-pad right' };
// [action, gamepad buttons, keyboard: layout:action of pads.KEYS (web/pads.js), or key codes]; a string starts a section
/** @type {(string | [string, string[], string[]])[]} */
const CONTROLS = ['Driving',
  ['Accelerate', ['cross'], ['race:cross']],
  ['Brake / reverse', ['square'], ['race:down']],
  ['Steer', ['stick', 'dpad'], ['race:left', 'race:right']],
  ['Hop / powerslide', ['r1'], ['race:r1']],
  ['Powerslide boost', ['l1'], ['race:l1']],
  ['Use item', ['circle'], ['race:circle']],
  ['Look back', ['r2'], ['race:r2']],
  ['Camera distance', ['l2'], ['race:l2']],
  ['Pause (online: menu)', ['start'], ['race:start']],
  'Menus',
  ['Navigate', ['dpad'], ['menu:up', 'menu:down']],
  ['Confirm', ['cross'], ['menu:cross']],
  ['Back', ['triangle'], ['menu:triangle']],
  'Window',
  ['Fullscreen', [], ['F11']]];
// touch column: icons of the on-screen buttons (#touch), by row label
/** @type {Record<string, string[]>} */
const TOUCH_ICONS = { Accelerate: ['touch_swipe_move', 'cross'], 'Brake / reverse': ['square'], Steer: ['touch_swipe_horizontal'], 'Hop / powerslide': ['r1'],
  'Powerslide boost': ['r1', 'touch_swipe_move'], 'Use item': ['circle'], 'Look back': ['r2'], 'Camera distance': ['l2'], 'Pause (online: menu)': ['start'],
  Navigate: ['touch_swipe_move'], Confirm: ['cross'], Back: ['triangle'] };
// touch screens: the on-screen controls and their column in the panel instead of the keyboard's
const isTouch = () => document.body.classList.contains('touch');
function enableTouch() {
  if (isTouch()) return;
  document.body.classList.add('touch');
  renderControls();
}
if (matchMedia('(pointer: coarse)').matches) document.body.classList.add('touch');
addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') enableTouch(); }, true);
// key code -> Kenney icon (web/icons/keyboard_*.svg, only the keys used); letters by the browser's keyboard layout when
// it gives it (Chrome): KeyW shows Z on an AZERTY keyboard. Letters without an icon fall back to the QWERTY one.
/** @type {Record<string, string>} */
const KEY_ICONS = { ArrowUp: 'arrow_up', ArrowDown: 'arrow_down', ArrowLeft: 'arrow_left', ArrowRight: 'arrow_right', Escape: 'escape',
  Backspace: 'backspace', Enter: 'enter', Space: 'space', ShiftLeft: 'shift', F11: 'f11' };
const LETTER_ICONS = new Set(['w', 'a', 's', 'd', 'c', 'v', 'x', 'z', 'q']);
/** @type {Map<string, string> | null} key code -> label on the player's layout */
let keyLabels = null;
navigator.keyboard?.getLayoutMap?.().then((m) => { keyLabels = m; $('azerty').hidden = true; renderControls(); }).catch(() => {});
// Firefox has no layout map: learn it from the letters typed anywhere in the page (the player's name, driving keys)
addEventListener('keydown', (e) => {
  const letter = e.key.toLowerCase();
  if (!/^Key[A-Z]$/.test(e.code) || !/^[a-z]$/.test(letter) || keyLabels?.get(e.code) === letter) return;
  if (!(keyLabels instanceof Map)) keyLabels = new Map(keyLabels ?? []);
  keyLabels.set(e.code, letter);
  if (letter !== e.code.slice(3).toLowerCase()) { $('azerty').hidden = true; renderControls(); } // a layout other than QWERTY
}, true);
/** @param {string} code */
function keyIcon(code) {
  const label = keyLabels?.get(code);
  const name = KEY_ICONS[code] ?? (label && LETTER_ICONS.has(label) ? label : code.replace(/^Key/, '').toLowerCase());
  return icon('keyboard_' + name, label?.toUpperCase() ?? code);
}
/** @param {string} spec */
function keyIcons(spec) {
  const [layout, action] = /** @type {['race' | 'menu', Action]} */ (spec.split(':'));
  // the right Shift is the same action as the left one: not shown
  return (action ? (pads.KEYS[layout][action] ?? []).filter((k) => k !== 'ShiftRight') : [spec]).map(keyIcon);
}

/** @param {string} name @param {string} alt */
const icon = (name, alt) => Object.assign(document.createElement('img'), { src: `icons/${name}.svg`, alt, title: alt, className: 'icon' });
/** @param {string} text @param {(e: MouseEvent) => void} onclick */
const button = (text, onclick) => Object.assign(document.createElement('button'), { className: 'secondary', textContent: text, onclick });

/** @type {{ cancel(): void, skip(): void } | null} */
let remapper = null;
function renderControls() {
  const pad = pads.connected()[0];
  const fam = pad ? pads.family(pad) : null;
  const info = $('pad-info');
  info.replaceChildren();
  if (!pad) info.append(Object.assign(document.createElement('p'), { className: 'note', textContent: 'No gamepad: plug one in and press a button.' }));
  else {
    const src = pads.source(pad);
    const name = Object.assign(document.createElement('div'), { className: 'pad-name', textContent: '🎮 ' + pad.id.replace(/\s*\(.*\)\s*$/, '') });
    // recognized pads get a check mark next to their name (reason in the tooltip); unknown ones a hint
    info.append(name);
    if (src === 'guess') info.append(Object.assign(document.createElement('div'), { className: 'note', textContent: 'Unknown model: if buttons are wrong, remap them.' }));
    else name.append(Object.assign(document.createElement('span'), { className: 'ok', textContent: ' ✓',
      title: { standard: 'Recognized by the browser', profile: 'Known model', custom: 'Your own button layout' }[src] }));
    const row = Object.assign(document.createElement('div'), { className: 'row' });
    row.append(button('Remap buttons', () => startRemap(pad)));
    if (src === 'custom') {
      row.append(button('Default layout', () => { pads.reset(pad); renderControls(); }));
      row.append(button('Copy as profile', (e) => copyText(pads.profileText(pad)).then(() => { /** @type {HTMLElement} */ (e.target).textContent = 'Copied'; })));
    }
    info.append(row);
  }
  const rows = [];
  for (const c of CONTROLS) {
    const tr = document.createElement('tr');
    if (typeof c === 'string') {
      // column titles share the first section's row
      tr.innerHTML = rows.length ? `<th colspan="3">${c}</th>` : `<th>${c}</th><th class="col">${pad ? 'Gamepad' : ''}</th><th class="col">${isTouch() ? 'Touch' : 'Keyboard'}</th>`;
      rows.push(tr);
      continue;
    }
    const [label, gp, keys] = c;
    const cells = [document.createElement('td'), document.createElement('td'), document.createElement('td')];
    cells[0].textContent = label;
    if (pad && fam) cells[1].append(...gp.map((a) => icon(ICONS[fam][a], a)));
    if (!isTouch()) cells[2].append(...keys.flatMap(keyIcons));
    else if (label === 'Fullscreen') cells[2].textContent = '⛶';
    else cells[2].append(...(TOUCH_ICONS[label] ?? []).map((a) => icon(ICONS.playstation[a] ?? a, a)));
    tr.append(...cells);
    rows.push(tr);
  }
  $('controls').replaceChildren(...rows);
}
/** @param {Gamepad} pad */
function startRemap(pad) {
  $('remap').hidden = false;
  remapper = pads.remap(pad, (action, step) => {
    $('remap-action').textContent = ACTION_NAMES[action];
    $('remap-step').textContent = `(${step + 1}/${pads.REMAP_ORDER.length})`;
  }, () => { remapper = null; $('remap').hidden = true; renderControls(); });
}
$('remap-skip').onclick = () => remapper?.skip();
$('remap-cancel').onclick = () => remapper?.cancel();
pads.onChange = renderControls;
pads.listenKeys($('canvas'));
pads.listenTouch($('touch'));
// the touch Back button (△) only matters in menus; the controls fade out 4 s after they appear (race start, back from a menu)
let touchShown = false, touchFade = 0;
setInterval(() => {
  // a race and its loading screen; not the boot (until the first lobby: windowReady)
  const racing = windowReady && !$('canvas').hidden && $('lobby').hidden === true && $('setup').hidden === true;
  if (racing !== document.body.classList.contains('racing')) {
    document.body.classList.toggle('racing', racing);
    askFullscreen = racing; // the touch class may only come with the first touch
    if (!racing) screen.orientation?.unlock?.(); // the lobby turns with the phone
    else if (document.fullscreenElement) lockLandscape();
  }
  const el = $('touch'), shown = getComputedStyle(el).display !== 'none';
  el.classList.toggle('menu', !!pads.inMenu?.());
  if (shown === touchShown) return;
  touchShown = shown;
  clearTimeout(touchFade);
  el.classList.remove('faded');
  if (shown) touchFade = setTimeout(() => el.classList.add('faded'), 4000);
}, 200);
// menu keys while the engine shows a menu (src/web_race.c) or the page's online menu is open
pads.inMenu = () => !$('pause').hidden || !!Module._WebRace_MenuOpen?.();
addEventListener('gamepadconnected', renderControls);
addEventListener('gamepaddisconnected', renderControls);
renderControls();
