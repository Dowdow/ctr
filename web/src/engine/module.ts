// The Emscripten module object: the engine (ctr_web.js, a classic script) reads window.Module when it loads and calls
// back the ctr* members, which the stores fill in. Types: engine.d.ts.
import { game } from '../stores/game.ts';
import { net } from './net.ts';
import { pads } from './pads.ts';

export const Module = {
  ctrNet: net,
  ctrPads: pads,
  // SDL listens to the keyboard on the canvas only (default: the whole window, which blocks typing in the lobby)
  preRun: [
    () => {
      if (Module.ENV) Module.ENV.SDL_EMSCRIPTEN_KEYBOARD_ELEMENT = 'canvas';
    },
  ],
  print: (t) => console.log(t),
  printErr: (t) => console.error(t),
  onRuntimeInitialized() {
    game.engineReady = true;
  },
  // the engine aborted: leave the room, or the others would wait for our inputs (a lost player becomes a bot)
  onAbort: () => net.leave(),
} as CtrModule;
window.Module = Module;

// same for a wasm trap (out of bounds, signature mismatch) or a stack overflow (RangeError), which do not go through onAbort
for (const type of ['error', 'unhandledrejection'])
  addEventListener(type, (e) => {
    const { error, reason } = e as ErrorEvent & PromiseRejectionEvent;
    const e2 = error ?? reason;
    if (e2 instanceof WebAssembly.RuntimeError || e2 instanceof RangeError) {
      net.onCrash?.(e2);
      net.leave();
    }
  });

/** Loads the engine once its canvas is in the page. It starts at callMain (stores/disc.ts). */
export function loadEngine(canvas: HTMLCanvasElement) {
  Module.canvas = canvas;
  document.body.append(Object.assign(document.createElement('script'), { src: 'ctr_web.js' }));
}
