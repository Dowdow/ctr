#pragma once // included by platform/native_platform.c (patch 012)
// Hidden tab during an online race. Every frame the engine waits for the next vblank with SDL_DelayPrecise
// (→ emscripten_sleep → setTimeout), and browsers run timers at most about once a second in hidden tabs: this
// client would slow down to ~1 frame/s and, in lockstep, everyone would wait for it. While hidden the wait yields
// through MessageChannel messages instead (not throttled) until the vblank is due, so the race keeps real-time
// speed (also when several players are hidden, or while a track loads). SDL's own yield at each buffer swap
// (emscripten_sleep(0)) is turned off meanwhile. The player can't steer: web/boot.js sends neutral inputs.
#include <emscripten.h>

// web/net.js: hidden, in a room, at least one other human still in the race (alone, nobody waits for us)
EM_JS(int, WebPlatform_JsHiddenRace, (void), { return Module.ctrNet.hiddenRace() ? 1 : 0; });
EM_ASYNC_JS(void, WebPlatform_JsYield, (void), {
	await new Promise((resolve) => { const c = new MessageChannel(); c.port1.onmessage = resolve; c.port2.postMessage(0); });
});

// Called instead of sleeping in the vblank wait: returns 1 if it yielded (hidden tab), 0 to sleep as usual.
// shortcut: yielding in a loop keeps one CPU core busy while the tab is hidden; a timer in a Web Worker (not
// throttled) could sleep instead if that matters.
internal int WebPlatform_HiddenYield(void)
{
	static int s_hidden;
	const int hidden = WebPlatform_JsHiddenRace();
	if (hidden != s_hidden)
	{
		// While "0", SDL also busy-waits in SDL_Delay*: the vblank wait is the only one in a race, and it yields here.
		s_hidden = hidden;
		SDL_SetHint(SDL_HINT_EMSCRIPTEN_ASYNCIFY, hidden ? "0" : "1");
	}
	if (!hidden)
		return 0;
	WebPlatform_JsYield();
	return 1;
}
