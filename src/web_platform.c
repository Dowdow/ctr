#pragma once // included by platform/native_platform.c (patch 012), called from the vblank wait
// Hidden tab during an online race: browsers run timers about once a second there, and in lockstep everyone would wait
// for this client. The vblank wait yields through MessageChannel instead (not throttled), so the race keeps real-time
// speed; SDL's own yield at each buffer swap is off meanwhile. The page sends neutral inputs (web/src/stores/pause.ts).
#include <emscripten.h>

// web/src/engine/net.ts: hidden, in a room, in a race started with other humans (back in the room, they wait for us)
EM_JS(int, WebPlatform_JsHiddenRace, (void), { return Module.ctrNet.hiddenRace() ? 1 : 0; });
EM_ASYNC_JS(void, WebPlatform_JsYield, (void), {
	await new Promise((resolve) => { const c = new MessageChannel(); c.port1.onmessage = resolve; c.port2.postMessage(0); });
});

// SDL drops a resize to the size it already has: the engine kept the size it asked for (800x600) until the first real
// resize, drawing in a corner of the canvas. Follow SDL's size at the start of every vblank wait instead.
extern SDL_Window *g_window; // defined just after the #include of this file
extern int g_windowWidth, g_windowHeight;
void NativeRenderer_ResetDevice(void);
// Internal resolution (src/web_render.h): enough multiples of the PSX height (216 lines in a race) to cover the 4:3
// picture in canvas pixels, at most the page's limit (Module.ctrRenderScale, 1 = original, 8 by default).
int g_webRenderScale = 1;
static void WebRender_PresentMainTarget(void); // src/web_render.h, included later by platform/native_renderer.c
EMSCRIPTEN_KEEPALIVE int WebPlatform_RenderScale(void) { return g_webRenderScale; } // for tests/smoke-web.mjs
EM_JS(int, WebPlatform_JsMaxScale, (void), { return Module.ctrRenderScale ?? 8; });
internal void WebPlatform_SyncWindowSize(void)
{
	int w, h;
	if (g_window && SDL_GetWindowSize(g_window, &w, &h) && w > 0 && h > 0 && (w != g_windowWidth || h != g_windowHeight))
	{
		g_windowWidth = w;
		g_windowHeight = h;
		NativeRenderer_ResetDevice();
	}
	const int picture = g_windowHeight < g_windowWidth * 3 / 4 ? g_windowHeight : g_windowWidth * 3 / 4;
	const int max = WebPlatform_JsMaxScale();
	const int lines = activeDispEnv.disp.h > 0 ? activeDispEnv.disp.h : 240;
	int scale = (picture + lines - 1) / lines;
	g_webRenderScale = scale < 1 ? 1 : scale > max ? max : scale;
}

// At the start of every vblank wait: follow the hidden state. Checked here and not only before sleeping: a tab shown
// again behind schedule never sleeps, and kept the hidden mode (no SDL swap yield) until a frame did (~13 fps).
static int s_hidden;
internal void WebPlatform_SyncHidden(void)
{
	const int hidden = WebPlatform_JsHiddenRace();
	if (hidden != s_hidden)
	{
		// While "0", SDL also busy-waits in SDL_Delay*: the vblank wait is the only one in a race, and it yields here.
		s_hidden = hidden;
		SDL_SetHint(SDL_HINT_EMSCRIPTEN_ASYNCIFY, hidden ? "0" : "1");
	}
}

// Called instead of sleeping in the vblank wait: returns 1 if it yielded (hidden tab), 0 to sleep as usual.
// shortcut: yielding in a loop keeps one CPU core busy while the tab is hidden; a timer in a Web Worker (not
// throttled) could sleep instead if that matters.
internal int WebPlatform_HiddenYield(void)
{
	if (!s_hidden)
		return 0;
	WebPlatform_JsYield();
	return 1;
}
