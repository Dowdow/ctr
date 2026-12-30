// What tsc cannot see: the Emscripten module object and the wasm exports (src/*.c, EMSCRIPTEN_KEEPALIVE).

/** The page's Module (engine/module.ts) once ctr_web.js has filled it in. Only the members the page uses. */
interface CtrModule {
  canvas: HTMLCanvasElement;
  ctrNet: typeof import('./engine/net.ts').net;
  ctrPads: typeof import('./engine/pads.ts').pads;
  preRun: (() => void)[];
  print: (text: string) => void;
  printErr: (text: string) => void;
  onRuntimeInitialized: () => void;
  onAbort: () => void;
  /** set by the page, called by the engine once its main menu runs behind the lobby (src/web_lobby.c) */
  ctrLobby?: () => void;
  /** src/web_icons.c: one lobby icon (kind 0 = character, 1 = track level ID), w x h RGBA */
  ctrIcon?: (kind: number, index: number, w: number, h: number, rgba: Uint8Array) => void;
  /** src/web_icons.c: a character's stat bars as the garage draws them (out of 0x50) */
  ctrStats?: (character: number, speed: number, accel: number, turn: number) => void;
  /** set by the page, called by the engine with the local pad's taps during an online race (WebNet_JsMenu) */
  ctrPauseMenu?: (tapped: number) => number;
  /** set by the page, called by the engine each time a level finishes loading (src/web_lockstep.c) */
  ctrLoaded?: () => void;
  /** set by the page at Start, read by the engine for every disc sector (src/web_disc.c) */
  ctrDisc?: ReturnType<typeof import('./stores/disc.ts').discReader>;
  /** most times the PSX resolution the engine draws at (src/web_platform.c), 8 when unset */
  ctrRenderScale?: number;
  // filled in by Emscripten
  ENV?: Record<string, string>;
  FS?: { mkdirTree(path: string): void; writeFile(path: string, data: Uint8Array, opts?: { canOwn?: boolean }): void };
  callMain?: (args: string[]) => void;
  /** SDL3's own state (internal: tests/smoke-web.mjs checks it still exists after an SDL update) */
  SDL3?: { audioContext?: AudioContext; audio_playback?: { scriptProcessorNode: ScriptProcessorNode } };
  // wasm exports (src/web_lobby.c, src/web_platform.c, src/web_render.h)
  _WebRace_MenuOpen?: () => number;
  _WebRace_Frames?: () => number;
  _WebRace_IsLoading?: () => number;
  /** level load stage, 0-9 while in LOAD_TenStages, negative otherwise (tests) */
  _WebRace_LoadStage?: () => number;
  /** track | character << 8 | laps << 16 | cup << 24: leaves the main menu for this race */
  _WebRace_Start?: (config: number) => void;
  /** 0-100 % of the engine's default volumes, applied at the next frame */
  _WebRace_SetVolume?: (percent: number) => void;
  /** engine window size, width << 16 | height (tests) */
  _WebRace_WindowSize?: () => number;
  _WebPlatform_RenderScale?: () => number;
  _WebRender_SharpFrames?: () => number;
}

/** Chrome only: the label of each key code on the player's keyboard layout (stores/controls.ts). */
interface Navigator {
  keyboard?: { getLayoutMap(): Promise<Map<string, string>> };
}

interface Window {
  Module: CtrModule;
}
