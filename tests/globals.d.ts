
/** set by tests/page-globals.mjs; typed as an input so that .value / .disabled are checked */
declare function $(id: string): HTMLInputElement;
declare function rendered(): Promise<void>;
declare const net: typeof import('../web/src/engine/net.ts').net;
declare const pads: typeof import('../web/src/engine/pads.ts').pads;
declare const TRACE_FIELDS: string[];
declare const Module: CtrModule;
/** global of the engine script (ctr_web.js): the wasm memory */
declare const HEAPU8: Uint8Array | undefined;
/** set by tests/net-web.mjs: simulated hidden tab */
declare function testHide(hidden: boolean): void;
declare const realHiddenRace: typeof net.hiddenRace;
