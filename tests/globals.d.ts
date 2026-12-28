// Types for scripts/typecheck.sh: page globals that only the tests use (page.evaluate callbacks).

/** global of the engine script (ctr_web.js): the wasm memory */
declare const HEAPU8: Uint8Array | undefined;
/** set by tests/net-web.mjs: simulated hidden tab */
declare function testHide(hidden: boolean): void;
declare const realHiddenRace: typeof net.hiddenRace;
