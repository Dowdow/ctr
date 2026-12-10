// Loads the player's ctr-u.bin into the virtual file system, then starts main().
const $ = (id) => document.getElementById(id);
let disc = null;

var Module = {
  canvas: $('canvas'),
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

// --- Race-only lobby ------------------------------------------------------------
// Order = engine IDs (enum LevelID 0–17, enum Characters 0–15).
const TRACKS = ['Dingo Canyon', 'Dragon Mines', 'Blizzard Bluff', 'Crash Cove', 'Tiger Temple', 'Papu\'s Pyramid',
  'Roo\'s Tubes', 'Hot Air Skyway', 'Sewer Speedway', 'Mystery Caves', 'Cortex Castle', 'N. Gin Labs',
  'Polar Pass', 'Oxide Station', 'Coco Park', 'Tiny Arena', 'Slide Coliseum', 'Turbo Track'];
const CHARACTERS = ['Crash', 'Cortex', 'Tiny', 'Coco', 'N. Gin', 'Dingodile', 'Polar', 'Pura', 'Pinstripe',
  'Papu Papu', 'Ripper Roo', 'Komodo Joe', 'N. Tropy', 'Penta Penguin', 'Fake Crash', 'Nitros Oxide'];
const fill = (sel, names) => names.forEach((n, i) => sel.add(new Option(n, i)));
fill($('track'), TRACKS);
fill($('character'), CHARACTERS);
$('track').value = 3; // Crash Cove

// Called by the engine (src/web_race.c) whenever it would go to a menu: show the lobby, wait for "Start race".
Module.ctrLobby = () => new Promise((resolve) => {
  $('lobby').hidden = false;
  $('lobby').onsubmit = (e) => {
    e.preventDefault();
    $('lobby').hidden = true;
    $('loading').hidden = false;
    hideLoadingWhenReady();
    $('canvas').focus();
    resolve(Number($('track').value) | (Number($('character').value) << 8) | (Number($('laps').value) << 16));
  };
});

// Remove the loading screen once the engine has started, then finished, loading the track.
function hideLoadingWhenReady() {
  let seenLoading = false;
  const timer = setInterval(() => {
    const loading = Module._WebRace_IsLoading();
    if (loading) seenLoading = true;
    else if (seenLoading) { clearInterval(timer); $('loading').hidden = true; $('canvas').focus(); }
  }, 250);
}
