// Page core: $ (the page's elements) and the Emscripten Module (engine callbacks), shared by the other scripts.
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
  preRun: [
    () => {
      if (Module.ENV) Module.ENV.SDL_EMSCRIPTEN_KEYBOARD_ELEMENT = 'canvas';
    },
  ],
  print: (t) => console.log(t),
  printErr: (t) => console.error(t),
  onRuntimeInitialized() {
    engineReady = true;
    if (!disc) $('status').textContent = 'Engine ready, waiting for the disc.';
    refresh();
  },
  // the engine aborted: leave the room, or the others would wait for our inputs (a lost player becomes a bot)
  onAbort: () => net.leave(),
};

// same for a wasm trap (out of bounds, signature mismatch), which does not go through onAbort
for (const type of ['error', 'unhandledrejection'])
  addEventListener(type, (e) => {
    const { error, reason } = /** @type {any} */ (e);
    if ((error ?? reason) instanceof WebAssembly.RuntimeError) net.leave();
  });

function refresh() {
  $('start').disabled = !(disc && engineReady);
}
