#pragma once // included by platform/native_disc_image.c (patch 014)
// Every raw sector the engine reads comes from the page's File (web/src/stores/disc.ts, Module.ctrDisc), read in chunks;
// a miss waits for it (asyncify). Only on the main loop (level loads, music and video streams), never in the audio callback.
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
