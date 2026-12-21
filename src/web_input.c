#pragma once // included by platform/native_input.c (patch 009)
// Web gamepads: read by the page (web/pads.js, browser Gamepad API) instead of SDL, which only knows
// pads the browser reports as "standard". Same API SDL polls, called once per vblank (MainDrawCb.c), as SDL was: no added latency.
#include <emscripten.h>

// out[slot * 2] = PSX buttons held (active high, 0x80000000 = pad connected),
// out[slot * 2 + 1] = sticks as bytes: left X | left Y << 8 | right X << 16 | right Y << 24
EM_JS(void, WebInput_JsRead, (u32 *out, int count), {
	const pads = Module.ctrPads ? Module.ctrPads.read(count) : [];
	for (let i = 0; i < count * 2; i++) HEAPU32[(out >> 2) + i] = pads[i] >>> 0;
});

// Replaces NativeInput_ApplyController for every slot. The keyboard is read by the page too (web/pads.js, two layouts:
// driving and menus), so upstream's keyboard mapping, applied after this on its own slot, is emptied: no key matches.
internal void WebInput_ApplyPads(void)
{
	memset(&s_keyboardMapping, 0, sizeof(s_keyboardMapping)); // SDL_SCANCODE_UNKNOWN (0) is never pressed
	u32 pads[NATIVE_INPUT_MAX_CONTROLLERS * 2] = {0};
	WebInput_JsRead(pads, NATIVE_INPUT_MAX_CONTROLLERS);
	for (s32 slot = 0; slot < NATIVE_INPUT_MAX_CONTROLLERS; slot++)
	{
		const u32 held = pads[slot * 2], sticks = pads[slot * 2 + 1];
		if ((held & 0x80000000u) == 0)
			continue;
		struct PlatformInputPadSnapshot *snapshot = &s_controllers[slot].snapshot;
		snapshot->connected = 1;
		snapshot->status = 0;
		snapshot->id = NATIVE_INPUT_PAD_ANALOG;
		NativeInput_SetSnapshotButtons(snapshot, (u16)~held);
		snapshot->analog[0] = (u8)(sticks >> 16); // right X
		snapshot->analog[1] = (u8)(sticks >> 24); // right Y
		snapshot->analog[2] = (u8)sticks;         // left X
		snapshot->analog[3] = (u8)(sticks >> 8);  // left Y
	}
}
