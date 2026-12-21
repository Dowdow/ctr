#pragma once // included by src/web_race.c
// Icons for the page's lobby (character portraits, track thumbnails), copied out of the player's own disc data
// in the emulated VRAM. The thumbnails only exist with the main menu level, which runs behind the lobby
// (src/web_lobby.c): the first time it is loaded, WebIcons_SendAll hands every icon to the page. Nothing is stored
// or sent anywhere: the page keeps them in memory for this visit.

static int g_webIconsDone; // 0 until the main menu level has been read once

void NativeRenderer_ReadVRAM(u16 *dst, int x, int y, int dstW, int dstH);

// web/lobby.js: kind 0 = character (index 0-15), 1 = track (level ID); w x h RGBA pixels at rgba
EM_JS(void, WebIcons_JsIcon, (int kind, int index, int w, int h, const u8 *rgba), {
	Module.ctrIcon?.(kind, index, w, h, HEAPU8.slice(rgba, rgba + w * h * 4));
});

// web/lobby.js: a character's stat bars (speed, accel, turn) as the garage draws them, out of 0x50
EM_JS(void, WebIcons_JsStats, (int character, int speed, int accel, int turn), {
	Module.ctrStats?.(character, speed, accel, turn);
});
extern s16 cs_garageStatTargets[3 * 4]; // 233/CS_Garage.c, per engine class (patch 016: not static on the web)

// Decodes ptrIcons[id] as the PSX GPU samples it (texture page, CLUT, 4/8/15 bits per pixel); 0 if not loaded.
internal int WebIcons_Send(int kind, int index, int id)
{
	if (id < 0 || id >= 0x88 || !GAME_TRACKER->ptrIcons[id])
		return 0;
	const struct TextureLayout *t = &GAME_TRACKER->ptrIcons[id]->texLayout;
	const int w = t->u1 - t->u0, h = t->v2 - t->v0;
	enum { MAX = 256 }; // track thumbnails are 169x71
	if (w <= 0 || h <= 0 || w > MAX || h > MAX)
		return 0;
	const int pageX = (t->tpage & 0xF) * 64, pageY = ((t->tpage >> 4) & 1) * 256, depth = (t->tpage >> 7) & 3;
	const int perWord = depth == 0 ? 4 : depth == 1 ? 2 : 1; // texels in one 16-bit VRAM word
	static u16 clut[256], row[MAX];
	static u8 rgba[MAX * MAX * 4];
	const int clutX = (t->clut & 0x3F) * 16, clutY = t->clut >> 6, clutLen = depth == 0 ? 16 : 256;
	const int x0 = t->u0 / perWord, words = (t->u0 + w - 1) / perWord - x0 + 1;
	// inside the 1024x512 VRAM (NativeRenderer_ReadVRAM does not clip): a bad layout skips the icon
	if (depth > 2 || pageX + x0 + words > 1024 || pageY + t->v0 + h > 512 || (depth < 2 && (clutX + clutLen > 1024 || clutY >= 512)))
		return 0;
	if (depth < 2)
		NativeRenderer_ReadVRAM(clut, clutX, clutY, clutLen, 1);
	for (int y = 0; y < h; y++)
	{
		NativeRenderer_ReadVRAM(row, pageX + x0, pageY + t->v0 + y, words, 1);
		for (int x = 0; x < w; x++)
		{
			const int u = t->u0 + x;
			const u16 word = row[u / perWord - x0];
			const u16 c = depth == 0 ? clut[(word >> ((u & 3) * 4)) & 0xF] : depth == 1 ? clut[(word >> ((u & 1) * 8)) & 0xFF] : word;
			u8 *p = rgba + (y * w + x) * 4;
			p[0] = (u8)((c & 31) * 255 / 31);
			p[1] = (u8)(((c >> 5) & 31) * 255 / 31);
			p[2] = (u8)(((c >> 10) & 31) * 255 / 31);
			p[3] = c ? 255 : 0; // colour 0 is transparent
		}
	}
	WebIcons_JsIcon(kind, index, w, h, rgba);
	return 1;
}

// Once, the first time the main menu level runs (WebRace_MenuFrame): every lobby icon to the page.
internal void WebIcons_SendAll(void)
{
	if (g_webIconsDone)
		return;
	g_webIconsDone = 1;
	for (int c = 0; c <= NITROS_OXIDE; c++)
	{
		WebIcons_Send(0, c, MetaDataCharacters[c].iconID);
		const s16 *stats = &cs_garageStatTargets[MetaDataCharacters[c].engineID * 3];
		WebIcons_JsStats(c, stats[0], stats[1], stats[2]);
	}
	for (int i = 0; i < 0x12; i++)
		WebIcons_Send(1, mm_arcadeTracks[i].levID, mm_arcadeTracks[i].videoThumbnail);
}
