// The main menu behind the HTML lobby: level loads redirected, race start from the page, volume, exports to the page.
// Part of src/web_race.c (included in this order into the game's unity TU): not a standalone file.

internal s16 WebRace_OnLevelLoad(s16 levelID)
{
	// a race (including "Retry") goes through unchanged
	if (levelID >= 0 && levelID <= TURBO_TRACK)
		return levelID;
	// anything else (boot level included, patch 006): the main menu level, on its title screen (no menu boxes:
	// WebRace_MenuFrame), behind the lobby. It runs as one local player: after an 8-human race, its 4-player tables
	// indexed by our humans and views crashed the page on quit.
	g_netHumans = 1;
	g_netMe = 0;
	mainMenuState = MAIN_MENU_TITLE;
	g_loadingAddBitsConfig0 |= MAIN_MENU;
	return MAIN_MENU_LEVEL;
}

// Volume from the page (lobby slider and mute button, web/race.js): percent of the engine's default volumes (the
// original options menu's sliders, HOWL_Load.c), applied at the next frame.
static int g_webVolume = 100, g_webVolumeApplied = -1;
EMSCRIPTEN_KEEPALIVE void WebRace_SetVolume(int percent)
{
	g_webVolume = percent < 0 ? 0 : percent > 100 ? 100 : percent;
}
internal void WebRace_ApplyVolume(void)
{
	// a load saves the FX volume and writes it back at its end (LOAD_TenStages.c): apply again once it is over
	if (GAME_TRACKER->gameMode1 & LOADING)
		g_webVolumeApplied = -1;
	if (g_webVolume == g_webVolumeApplied)
		return;
	g_webVolumeApplied = g_webVolume;
	howl_VolumeSet(HOWL_VOLUME_TYPE_FX, (u8)(215 * g_webVolume / 100));
	howl_VolumeSet(HOWL_VOLUME_TYPE_MUSIC, (u8)(175 * g_webVolume / 100));
	howl_VolumeSet(HOWL_VOLUME_TYPE_VOICE, (u8)(255 * g_webVolume / 100));
	// CD audio (race intro, final lap, results) reads its volume when it starts: update the one playing (CDSYS.c)
	const s16 xa = (s16)((XA_Playing_Category == CDSYS_XA_TYPE_MUSIC ? vol_Music : vol_Voice) << CDSYS_XA_VOLUME_SHIFT);
	SpuSetCommonCDVolume(xa, xa);
}

// Set by the page's "Start race" (web/lobby.js), read by WebRace_MenuFrame: track | character << 8 | laps << 16 |
// cup << 24 (cup: 0 = single race, 1..4 = arcade cup, solo only: online cups are run by the room); -1 = none.
static int g_webStartConfig = -1;
static int g_webLobbyShown;
EMSCRIPTEN_KEEPALIVE void WebRace_Start(int config)
{
	g_webStartConfig = config;
}

// Leaves the running main menu for the race picked in the lobby, as the original's track select does
// (MM_TrackSelect.c, QueueLoadTrack.c). The race load stops the menu music by itself (LOAD_TenStages.c, stage 5).
internal void WebRace_StartRace(int cfg)
{
	int track = cfg & 0xff, character = (cfg >> 8) & 0xff, laps = (cfg >> 16) & 0xff, cup = (cfg >> 24) & 0xff;
	if (track > TURBO_TRACK) track = CRASH_COVE;
	if (character > NITROS_OXIDE) character = CRASH_BANDICOOT;
	if (laps != 1 && laps != 3 && laps != 5 && laps != 7) laps = 3;

	struct GameTracker *gt = GAME_TRACKER;
	MM_Title_KillThread(); // while MAIN_MENU is still set: the title's objects would dangle after the level unloads
	ptrActiveMenu = NULL;
	gt->gameMode1 &= ~(BATTLE_MODE | ADVENTURE_MODE | TIME_TRIAL | ADVENTURE_ARENA | ADVENTURE_CUP | MAIN_MENU);
	gt->gameMode1 |= ARCADE_MODE;
	gt->gameMode2 &= ~CUP_ANY_KIND;
	gt->boolDemoMode = 0;
	gt->numPlyrNextGame = 1; // 1 human: the loader fills the other 7 slots with bots (LOAD_Robots1P)
	gt->numLaps = (u8)laps;
	// cheats for everyone (same bits on every client: they are read by the simulation), the main menu's ones are
	// unreachable. Permanent invisibility is left out on purpose (docs/online-audit.md).
	const u32 cheats = CHEAT_WUMPA | CHEAT_MASK | CHEAT_TURBO | CHEAT_BOMBS | CHEAT_ENGINE | CHEAT_ICY | CHEAT_TURBOPAD | CHEAT_TURBOCOUNT;
	gt->gameMode2 = (gt->gameMode2 & ~CHEAT_ALL) | (WebRace_JsCheats() & cheats);
	// bot difficulty as the original's arcade menu sets it (MM_MenuFlow.c: easy, medium, hard); extreme = its
	// "super hard" cheat on top of hard. Never set before: the skipped menu left 0, easier than easy.
	static const int difficulties[4] = {80, 160, 240, 240};
	const int difficulty = WebRace_JsDifficulty();
	gt->arcadeDifficulty = difficulties[difficulty >= 0 && difficulty <= 3 ? difficulty : 1];
	if (difficulty == 3)
		gt->gameMode2 |= CHEAT_SUPERHARD;
	g_characterIDs[0] = (s16)character;
	WebNet_ReadRace();
	// solo cup: the engine's own arcade cup (as the original cup menu sets it up, MM_CupSelect.c); its standings
	// screen loads each next track (a race: passes through) and Gem Stone Valley at the end, which brings the lobby back
	if (cup >= 1 && cup <= 4 && g_netHumans <= 1)
	{
		gt->gameMode2 |= CUP_ANY_KIND;
		gt->cup.cupID = cup - 1;
		gt->cup.trackIndex = 0;
		for (int i = 0; i < 8; i++)
			gt->cup.points[i] = 0;
		track = ArcadeCups[cup - 1].CupTrack[0].trackID;
	}
	gt->currLEV = track;
	MainRaceTrack_RequestLoad((s16)track);
}

// Every frame (WebNet_InstallRemotePads, after the pads are read): while the main menu level runs behind the lobby,
// no input reaches it (the page's keyboard and gamepads must not drive the hidden original menus), no demo race
// starts, no menu box shows (the title animation still plays); the lobby opens once it is loaded.
internal void WebRace_MenuFrame(struct GamepadSystem *gs)
{
	struct GameTracker *gt = GAME_TRACKER;
	if (gt->levelID != MAIN_MENU_LEVEL || (gt->gameMode1 & LOADING))
	{
		g_webLobbyShown = 0;
		return;
	}
	for (int i = 0; i < 8; i++)
	{
		struct GamepadBuffer *p = &gs->gamepad[i];
		p->buttonsHeldCurrFrame = p->buttonsTapped = p->buttonsReleased = 0;
		p->stickLX = p->stickLY = p->stickRX = p->stickRY = p->inputStickLX = p->inputStickLY = 0x80; // centred
	}
	gs->anyoneHeldCurr = gs->anyoneTapped = gs->anyoneReleased = gs->anyoneHeldPrev = 0;
	gt->demoCountdownTimer = TITLE_DEMO_IDLE_FRAMES; // the title's idle timer would start a demo race
	mm_menuMain.state |= INVISIBLE;
	if (!g_webLobbyShown)
	{
		g_webLobbyShown = 1;
		WebIcons_SendAll(); // first time only
		WebRace_JsShowLobby();
	}
	if (g_webStartConfig >= 0)
	{
		const int cfg = g_webStartConfig;
		g_webStartConfig = -1;
		WebRace_StartRace(cfg);
	}
}

// Read by the page's keyboard (web/pads.js) every vblank: an engine menu is open (pause, end of race), menu keys apply.
EMSCRIPTEN_KEEPALIVE int WebRace_MenuOpen(void)
{
	return ptrActiveMenu != NULL;
}

// Polled by the page (web/race.js) once a second for its frame rate counter.
EMSCRIPTEN_KEEPALIVE u32 WebRace_Frames(void)
{
	return g_webFrames;
}

// Read by the tests (tests/smoke-web.mjs). The page no longer polls it: WebRace_JsLoaded tells it a load ended.
EMSCRIPTEN_KEEPALIVE int WebRace_IsLoading(void)
{
	return (GAME_TRACKER->gameMode1 & LOADING) != 0;
}

// Read by the tests (tests/smoke-web.mjs, boot silent): the level load stage, 0-9 in LOAD_TenStages, negative
// outside them. Stage 8 starts the main menu level's music, a few frames before the LOADING flag clears.
EMSCRIPTEN_KEEPALIVE int WebRace_LoadStage(void)
{
	return g_loadingStage;
}

// Read by the tests (tests/smoke-web.mjs): the window size the engine draws into, width << 16 | height. It follows
// the canvas CSS size through SDL's resize events (web/lobby.js).
extern int g_windowWidth, g_windowHeight; // platform/native_renderer.c, included after this file
EMSCRIPTEN_KEEPALIVE u32 WebRace_WindowSize(void)
{
	return ((u32)g_windowWidth << 16) | ((u32)g_windowHeight & 0xffff);
}
