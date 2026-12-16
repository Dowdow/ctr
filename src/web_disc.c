#pragma once // included by platform/native_disc_image.c (patch 014)
// The disc image stays a File in the page (picked, dropped, or remembered in the browser's private storage) instead
// of ~600 MB in memory: every raw sector the engine reads comes here. The page keeps the last chunks it read
// (web/boot.js, Module.ctrDisc); a miss reads the chunk from the File and waits for it (asyncify). Disc reads only
// happen on the engine's main loop: level loads, and music / video streams are read into memory there before they
// play, never in the audio callback.
#include <emscripten.h>

EM_JS(int, WebDisc_JsCached, (double offset, unsigned char *dst, int size), {
	const bytes = Module.ctrDisc.cached(offset, size);
	if (!bytes) return 0;
	HEAPU8.set(bytes, dst);
	return 1;
});
EM_ASYNC_JS(int, WebDisc_JsFetch, (double offset), { return await Module.ctrDisc.fetch(offset); });

static int WebDisc_Read(unsigned long long offset, unsigned char *dst, int size)
{
	// a double holds the offset exactly: the disc is ~600 MB
	return WebDisc_JsCached((double)offset, dst, size) || (WebDisc_JsFetch((double)offset) && WebDisc_JsCached((double)offset, dst, size));
}
