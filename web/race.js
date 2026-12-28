// The race screen: volume and mute, sound of a hidden tab, frame rate / ping counter, the online race menu,
// the loading screen.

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
volumeInput.oninput = () => {
  localStorage.setItem('ctr-volume', volumeInput.value);
  if (Number(volumeInput.value)) muted = false;
  localStorage.setItem('ctr-muted', '0');
  applyVolume();
};
$('mute').onclick = () => {
  muted = !muted;
  localStorage.setItem('ctr-muted', muted ? '1' : '0');
  applyVolume();
  $('canvas').focus();
};

// Hidden tab: the engine drops to ~1 frame/s (timers are throttled), so the music, ticked once per frame, would hang
// on held notes. Suspend SDL's audio, except during an online race with another human (net.hiddenRace), which keeps
// real-time speed (src/web_platform.c).
document.addEventListener('visibilitychange', () => {
  const ctx = Module.SDL3?.audioContext; // SDL's own (tests/smoke-web.mjs checks this still works after an SDL update)
  if (ctx) document.hidden && !net.hiddenRace() ? ctx.suspend() : ctx.resume();
});

// iPhone Safari: Web Audio follows the silent switch unless the page asks for playback (iOS 16.4+), and it starts only
// after a finished touch (SDL resumes on touchstart, too early for iOS) or stays "interrupted" after a call or a lock:
// resume it on every tap, click or key.
const audioSession = /** @type {any} */ (navigator).audioSession;
if (audioSession) audioSession.type = 'playback';
for (const type of ['pointerup', 'keydown'])
  addEventListener(
    type,
    () => {
      const ctx = Module.SDL3?.audioContext;
      if (ctx && ctx.state !== 'running' && ctx.state !== 'closed' && !document.hidden) ctx.resume();
    },
    true,
  );

// Frame rate of the engine (30 at full speed) and, online, round trip to the server: top right of the game screen.
let lastFrames = 0;
setInterval(() => {
  const frames = Module._WebRace_Frames?.() ?? 0; // game frames (WebRace_Frames, src/web_lobby.c), not vblanks (60 Hz)
  $('stats').hidden = $('canvas').hidden || !$('lobby').hidden || !$('loading').hidden;
  $('stats').textContent = `${frames - lastFrames} fps${net.ping !== null ? ` · ping ${net.ping} ms` : ''}`;
  lastFrames = frames;
}, 1000);

// --- Online race menu ---
// The original pause would freeze every player, so online START opens this menu instead and the race goes on
// (our kart gets neutral inputs while it is open). Called by the engine every online race frame with the buttons
// tapped on the local pad or keyboard (engine bits BTN_*); returns 0 closed, 1 open, 2 quit (WEBNET_MENU_*, src/web_net.c).
const BTN = { up: 0x1, down: 0x2, cross: 0x4010, start: 0x1000, triangle: 0x40000 };
const MENU_ITEMS = ['resume', 'quit'];
let menuItem = 0,
  menuClick = -1;
function renderMenu() {
  MENU_ITEMS.forEach((id, i) => {
    $(id).className = i === menuItem ? '' : 'secondary';
  });
}
/** @param {boolean} open */
function showMenu(open) {
  $('pause').hidden = !open;
  if (open) {
    menuItem = 0;
    renderMenu();
  } else $('canvas').focus();
}
// applied at the next engine frame; Quit leaves the room at once (a race stalled on a peer then goes on alone)
MENU_ITEMS.forEach((id, i) => {
  $(id).onclick = () => {
    menuClick = i;
    if (id === 'quit' && online) leaveRoom();
  };
});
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
    document.body.append(t);
    t.select();
    document.execCommand('copy');
    t.remove();
  };
  return (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).catch(fallback);
}
$('copy').onclick = () => {
  const code = $('room-code').textContent;
  copyText(code).finally(() => note('room-note', `Code ${code} copied: send it to your friends.`));
};

// The page's own loading screen (with our attribution notice), shown at boot until the lobby opens and for a race
// until the engine has loaded the track: it calls ctrLoaded at the end of every level load (src/web_lockstep.c, no
// polling); after a race start the next one is the race's.
let awaitingLoad = false;
function hideLoadingWhenReady() {
  awaitingLoad = true;
}
Module.ctrLoaded = () => {
  if (!awaitingLoad) return;
  awaitingLoad = false;
  $('loading').hidden = true;
  $('canvas').focus();
};
