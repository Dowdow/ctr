#pragma once // included by MainMain.c (boot) and MainRaceTrack.c (patches 005/006)
// Race-only mode (web): every load that is not a race (main menu, intro, cutscenes, adventure...)
// is replaced by the HTML lobby, then by the race picked there.
// Included into the game's unity TU by patches 005/006 (direct access to GAME_TRACKER and the enums).
#include <emscripten.h>

// Show the lobby (web/boot.js) and wait for "Start race". Returns track | character << 8 | laps << 16.
EM_ASYNC_JS(int, WebRace_WaitLobby, (void), {
	return await Module.ctrLobby();
});

internal s16 WebRace_OnLevelLoad(s16 levelID)
{
	// a race (including "Retry") goes through unchanged
	if (levelID >= 0 && levelID <= TURBO_TRACK)
		return levelID;

	const int cfg = WebRace_WaitLobby();
	int track = cfg & 0xff, character = (cfg >> 8) & 0xff, laps = (cfg >> 16) & 0xff;
	if (track > TURBO_TRACK) track = CRASH_COVE;
	if (character > NITROS_OXIDE) character = CRASH_BANDICOOT;
	if (laps != 3 && laps != 5 && laps != 7) laps = 3;

	struct GameTracker *gt = GAME_TRACKER;
	// loading the main menu used to close the "Quit? yes/no" box; we skip that menu, so close it here
	ptrActiveMenu = NULL;
	gt->gameMode1 &= ~(BATTLE_MODE | ADVENTURE_MODE | TIME_TRIAL | ADVENTURE_ARENA | ADVENTURE_CUP | MAIN_MENU);
	gt->gameMode1 |= ARCADE_MODE;
	gt->gameMode2 &= ~CUP_ANY_KIND;
	gt->boolDemoMode = 0;
	gt->numPlyrNextGame = 1; // 1 human: the loader fills the other 7 slots with bots (LOAD_Robots1P)
	gt->numLaps = (u8)laps;
	g_characterIDs[0] = (s16)character;
	return (s16)track;
}

// Polled by the page (web/boot.js) to know when to remove its loading screen.
EMSCRIPTEN_KEEPALIVE int WebRace_IsLoading(void)
{
	return (GAME_TRACKER->gameMode1 & LOADING) != 0;
}
