// Loads the player's ctr-u.bin into the virtual file system, then starts main().
const $ = (id) => document.getElementById(id);
let disc = null;

var Module = {
  canvas: $('canvas'),
  ctrNet: net, // web/net.js
  // SDL listens to the keyboard on the canvas only (default: the whole window, which blocks typing in the lobby)
  preRun: [() => { Module.ENV.SDL_EMSCRIPTEN_KEYBOARD_ELEMENT = 'canvas'; }],
  print: (t) => console.log(t),
  printErr: (t) => console.error(t),
  onRuntimeInitialized() { $('status').textContent = disc ? '' : 'Engine ready, waiting for the disc.'; refresh(); },
};

function refresh() { $('start').disabled = !(disc && Module.FS); }

$('disc').addEventListener('change', (e) => {
  disc = e.target.files[0] || null;
  $('status').textContent = disc ? `${disc.name} — ${(disc.size / 1048576).toFixed(0)} MB` : '';
  refresh();
});

// keyboard goes to the canvas: clicking the game screen gives it focus back (but not the lobby's selects)
$('screen').addEventListener('click', (e) => { if (!$('canvas').hidden && !e.target.closest('#lobby')) $('canvas').focus(); });

$('start').addEventListener('click', async () => {
  $('start').disabled = true;
  $('status').textContent = 'Reading the disc…';
  const bytes = new Uint8Array(await disc.arrayBuffer());
  const FS = Module.FS;
  FS.mkdirTree('/assets');
  // shortcut: the whole disc is held in memory (~600 MB), switch to chunked reads (Blob.slice) if RAM becomes an issue
  FS.writeFile('/assets/ctr-u.bin', bytes, { canOwn: true }); // canOwn: no copy
  $('setup').hidden = true; $('canvas').hidden = false; $('canvas').focus();
  Module.callMain([]);
});

// --- Lobby ------------------------------------------------------------------------
// Home: name, then solo / host a room / join a room. Room: players, characters (locked once taken),
// race settings (host only online). Order = engine IDs (enum LevelID 0–17, enum Characters 0–15).
const TRACKS = ['Dingo Canyon', 'Dragon Mines', 'Blizzard Bluff', 'Crash Cove', 'Tiger Temple', 'Papu\'s Pyramid',
  'Roo\'s Tubes', 'Hot Air Skyway', 'Sewer Speedway', 'Mystery Caves', 'Cortex Castle', 'N. Gin Labs',
  'Polar Pass', 'Oxide Station', 'Coco Park', 'Tiny Arena', 'Slide Coliseum', 'Turbo Track'];
const CHARACTERS = ['Crash', 'Cortex', 'Tiny', 'Coco', 'N. Gin', 'Dingodile', 'Polar', 'Pura', 'Pinstripe',
  'Papu Papu', 'Ripper Roo', 'Komodo Joe', 'N. Tropy', 'Penta Penguin', 'Fake Crash', 'Nitros Oxide'];
// Online races use the arcade model pack of driver 0, which only holds the 8 base characters (IDs 0-7).
const BASE_CHARACTERS = 8;
TRACKS.forEach((n, i) => $('track').add(new Option(n, i)));
$('track').value = 3; // Crash Cove
let online = false, soloCharacter = 0, engineWaiting = null;

const show = (id) => { $('home').hidden = id !== 'home'; $('room').hidden = id !== 'room'; };
const note = (id, text, error = false) => { $(id).textContent = text; $(id).classList.toggle('error', error); };

// Called by the engine (src/web_race.c) whenever it would go to a menu; resolves when a race starts.
Module.ctrLobby = () => new Promise((resolve) => {
  engineWaiting = resolve;
  $('lobby').hidden = false;
  if (online) { show('room'); net.send({ t: 'lobby' }); } else show('home');
});
function startRace(track, character, laps) {
  if (!engineWaiting) return;
  $('lobby').hidden = true;
  $('loading').hidden = false;
  hideLoadingWhenReady();
  $('canvas').focus();
  engineWaiting(track | (character << 8) | (laps << 16));
  engineWaiting = null;
}

// characters: 4×4 buttons; online, characters outside the pack or taken by someone else are locked
function renderCharacters(mine, takenBy = new Map()) {
  $('characters').replaceChildren(...CHARACTERS.map((name, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = name;
    const locked = online && (i >= BASE_CHARACTERS || takenBy.has(i));
    b.className = i === mine ? 'mine' : locked ? 'taken' : '';
    b.disabled = locked;
    b.title = !online || !locked ? '' : takenBy.has(i) ? `Taken by ${takenBy.get(i)}` : 'Not available online';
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
  $('track').disabled = $('laps').disabled = $('go').disabled = false;
  $('host-only').textContent = '';
  note('room-note', '7 bots fill the grid.');
  $('leave').textContent = 'Back';
  renderCharacters(soloCharacter);
  show('room');
};
// online needs a name; solo does not
const refreshHome = () => {
  const named = $('name').value.trim() !== '';
  $('host').disabled = !named;
  $('join').disabled = !named || !/^[A-Z0-9]{4}$/.test($('code').value.trim().toUpperCase());
  if (!$('home-note').classList.contains('error')) note('home-note', named ? '' : 'Enter your name to play online.');
};
$('name').addEventListener('input', () => { note('home-note', ''); refreshHome(); });
$('code').addEventListener('input', refreshHome);
refreshHome();
function connect(code, create) {
  if (!playerName()) return note('home-note', 'Enter your name to play online.', true);
  if (!/^[A-Z0-9]{4}$/.test(code)) return note('home-note', 'A room code has 4 letters.', true);
  note('home-note', 'Connecting…');
  $('host').disabled = $('join').disabled = true;
  net.connect(playerName(), code, create);
}
$('host').onclick = () => connect(Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.random() * 24 | 0]).join(''), true);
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
  const others = room.players.filter((p) => p.slot !== net.slot);
  renderCharacters(room.players.find((p) => p.slot === net.slot)?.character, new Map(others.map((p) => [p.character, p.name])));
  $('track').value = room.track;
  $('laps').value = room.laps;
  $('track').disabled = $('laps').disabled = $('go').disabled = !host;
  $('host-only').textContent = host ? '' : '(chosen by the host)';
  note('room-note', host
    ? `${room.players.length} player${room.players.length > 1 ? 's' : ''}, ${8 - room.players.length} bots. Share the code, then start.`
    : 'Waiting for the host to start the race.');
};
net.onError = (message) => note(online ? 'room-note' : 'home-note', message, true);
net.onClose = () => {
  refreshHome();
  if (!online) return;
  online = false;
  history.replaceState(null, '', location.pathname);
  show('home');
  note('home-note', 'Disconnected from the room.', true);
};
net.onStart = (m) => startRace(m.track, net.race.characters[net.race.me], m.laps);

const sendSettings = () => net.send({ t: 'settings', track: Number($('track').value), laps: Number($('laps').value) });
$('track').onchange = $('laps').onchange = () => online && sendSettings();
$('go').onclick = () => {
  if (online) return net.send({ t: 'start' });
  net.solo(soloCharacter);
  startRace(Number($('track').value), soloCharacter, Number($('laps').value));
};
$('leave').onclick = () => { if (online) { online = false; net.leave(); history.replaceState(null, '', location.pathname); } show('home'); };
$('copy').onclick = () => {
  const code = $('room-code').textContent;
  // navigator.clipboard only exists on https or localhost: fall back to a temporary text field
  const fallback = () => {
    const t = Object.assign(document.createElement('textarea'), { value: code });
    document.body.append(t); t.select(); document.execCommand('copy'); t.remove();
  };
  (navigator.clipboard ? navigator.clipboard.writeText(code) : Promise.reject()).catch(fallback)
    .finally(() => note('room-note', `Code ${code} copied: send it to your friends.`));
};

// Remove the loading screen once the engine has started, then finished, loading the track.
function hideLoadingWhenReady() {
  let seenLoading = false;
  const timer = setInterval(() => {
    const loading = Module._WebRace_IsLoading();
    if (loading) seenLoading = true;
    else if (seenLoading) { clearInterval(timer); $('loading').hidden = true; $('canvas').focus(); }
  }, 250);
}
