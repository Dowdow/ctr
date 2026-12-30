// Short names for page.evaluate callbacks: the page's modules share no globals except Module. Types: globals.d.ts.
export const pageGlobals = (context) =>
  context.addInitScript(() => {
    const w = /** @type {any} */ (window);
    w.$ = (id) => document.getElementById(id);
    /** Vue renders after the current code: wait before reading what a change shows */
    w.rendered = () => new Promise((r) => setTimeout(r, 0));
    Object.defineProperties(w, {
      net: { get: () => w.Module.ctrNet },
      pads: { get: () => w.Module.ctrPads },
      TRACE_FIELDS: { get: () => w.Module.ctrNet.traceFields },
    });
  });
