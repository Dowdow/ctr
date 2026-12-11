#pragma once // included by MainMain.c (boot) and MainRaceTrack.c (patches 005/006)
// Race-only mode (web): every load that is not a race (main menu, intro, cutscenes, adventure...)
// is replaced by the HTML lobby, then by the race picked there.
// Included into the game's unity TU by patches 005/006 (direct access to GAME_TRACKER and the enums).
#include <emscripten.h>

// Show the lobby (web/boot.js) and wait for "Start race". Returns track | character << 8 | laps << 16.
EM_ASYNC_JS(int, WebRace_WaitLobby, (void), {
	return await Module.ctrLobby();
});

// --- Online race (lockstep) ----------------------------------------------------------
// Every client simulates the same race: humans are drivers 0..humans-1 everywhere, bots fill the rest.
// Each frame, each client sends its pad for frame + delay and waits for everyone's pad for this frame
// (web/net.js), so all simulations get identical inputs. Only the camera and HUD follow the local driver.
global_variable int g_netHumans = 1; // humans in this race (1 = solo)
global_variable int g_netMe;         // local player's driver index
global_variable s16 g_netChars[8];   // character of each human driver
global_variable int g_netFrame = -1; // lockstep frame since the race finished loading, -1 = not racing
global_variable u32 g_netPads[16];   // buttons, sticks for each human driver

EM_JS(int, WebNet_JsHumans, (void), { return Module.ctrNet.race.humans; });
EM_JS(int, WebNet_JsMe, (void), { return Module.ctrNet.race.me; });
EM_JS(int, WebNet_JsCharacter, (int i), { return Module.ctrNet.race.characters[i]; });
// both write buttons, sticks of every human driver into out[] (2 u32 each)
EM_JS(int, WebNet_JsFrame, (int frame, u32 buttons, u32 sticks, u32 *out), {
	const v = Module.ctrNet.frame(frame, buttons >>> 0, sticks >>> 0);
	if (!v) return 0;
	HEAPU32.set(v, out >> 2);
	return 1;
});
EM_ASYNC_JS(void, WebNet_JsWaitFrame, (int frame, u32 *out), {
	HEAPU32.set(await Module.ctrNet.waitFrame(frame), out >> 2);
});
EM_JS(void, WebNet_JsHash, (int frame, u32 hash), { Module.ctrNet.hash(frame, hash); });

internal void WebNet_ReadRace(int localCharacter)
{
	g_netHumans = WebNet_JsHumans();
	g_netMe = WebNet_JsMe();
	for (int i = 0; i < g_netHumans; i++)
		g_netChars[i] = (s16)WebNet_JsCharacter(i);
	if (g_netHumans > 1)
		g_characterIDs[0] = g_netChars[0]; // driver 0's character picks the arcade model pack
}

internal int WebNet_NumHumans(int localViews)
{
	return g_netHumans > localViews ? g_netHumans : localViews;
}

// Start of MainInit_Drivers (patch 008): models are loaded, drivers not born yet.
internal void WebNet_BeforeDriverBirth(void)
{
	if (g_netHumans <= 1 || GAME_TRACKER->levelID > TURBO_TRACK)
		return;
	// The arcade pack holds driver 0's character plus the 7 others in slots 1..7 (LOAD_Robots1P):
	// move each human's character to its driver slot (the lobby only offers characters in the pack).
	for (int i = 1; i < g_netHumans; i++)
		for (int j = 1; j < 8; j++)
			if (g_characterIDs[j] == g_netChars[i])
			{
				g_characterIDs[j] = g_characterIDs[i];
				g_characterIDs[i] = g_netChars[i];
				break;
			}
	// same random state on every client, whatever each one did before
	randomNumber = 100;
	advRng.state0 = 0x30215400;
	advRng.state1 = 0x493583fe;
	PSX_BIOS_SetRandSeed(1);
}

// MainFrame (patch 008): a fixed 30 fps step instead of the measured one.
internal void WebNet_FixFrameTime(int *elapsedTimeMS)
{
	if (g_netFrame >= 0)
		*elapsedTimeMS = 32;
}

// HUD (patch 008): start the HUD loop at the local driver's thread.
internal struct Thread *WebNet_HudThread(struct Thread *first)
{
	for (struct Thread *t = first; t; t = t->siblingThread)
		if (((struct Driver *)t->object)->driverID == g_netMe)
			return t;
	return first;
}

internal u32 WebNet_Hash(void)
{
	u32 h = 2166136261u ^ (u32)randomNumber;
	for (int i = 0; i < 8; i++)
	{
		struct Driver *d = GAME_TRACKER->drivers[i];
		if (!d) continue;
		h = (h ^ (u32)d->posCurr.x) * 16777619u;
		h = (h ^ (u32)d->posCurr.y) * 16777619u;
		h = (h ^ (u32)d->posCurr.z) * 16777619u;
	}
	return h;
}

// Right after the engine decoded the local pads (patch 008, MainMain.c): replace every human's pad
// with the lockstep inputs for this frame.
internal void WebNet_InstallRemotePads(struct GamepadSystem *gs)
{
	struct GameTracker *gt = GAME_TRACKER;
	if (g_netHumans <= 1 || gt->levelID > TURBO_TRACK || (gt->gameMode1 & LOADING))
	{
		g_netFrame = -1;
		return;
	}
	if (g_netFrame < 0)
	{
		g_netFrame = 0;
		if (gt->drivers[g_netMe])
			gt->cameraDC[0].driverToFollow = gt->drivers[g_netMe];
	}

	struct GamepadBuffer *local = &gs->gamepad[0];
	u32 sticks = (u8)local->stickLX | ((u8)local->stickLY << 8);
	if (!WebNet_JsFrame(g_netFrame, (u32)local->buttonsHeldCurrFrame, sticks, g_netPads))
		WebNet_JsWaitFrame(g_netFrame, g_netPads);

	gs->anyoneHeldCurr = gs->anyoneTapped = gs->anyoneReleased = gs->anyoneHeldPrev = 0;
	for (int i = 0; i < g_netHumans; i++)
	{
		struct GamepadBuffer *pad = &gs->gamepad[i];
		const int held = (int)g_netPads[i * 2];
		pad->buttonsHeldPrevFrame = pad->buttonsHeldCurrFrame;
		pad->buttonsHeldCurrFrame = held;
		pad->buttonsTapped = held & ~pad->buttonsHeldPrevFrame;
		pad->buttonsReleased = pad->buttonsHeldPrevFrame & ~held;
		pad->stickLX = (s16)(g_netPads[i * 2 + 1] & 0xff);
		pad->stickLY = (s16)((g_netPads[i * 2 + 1] >> 8) & 0xff);
		pad->stickRX = pad->stickRY = 0x80;
		gs->anyoneHeldCurr |= pad->buttonsHeldCurrFrame;
		gs->anyoneTapped |= pad->buttonsTapped;
		gs->anyoneReleased |= pad->buttonsReleased;
		gs->anyoneHeldPrev |= pad->buttonsHeldPrevFrame;
	}
	// pickup effects and the HUD read the local driver's view: mirror view 0 there
	if (g_netMe > 0 && g_netMe < 4)
		gt->pushBuffer[g_netMe] = gt->pushBuffer[0];

	if ((g_netFrame % 30) == 0)
		WebNet_JsHash(g_netFrame, WebNet_Hash());
	g_netFrame++;
}

internal s16 WebRace_OnLevelLoad(s16 levelID)
{
	// a race (including "Retry") goes through unchanged
	if (levelID >= 0 && levelID <= TURBO_TRACK)
		return levelID;

	// the skipped main menu would have replaced the race music: silence everything while the lobby is shown
	howl_StopAudio(1, 1, 1);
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
	WebNet_ReadRace(character);
	return (s16)track;
}

// Polled by the page (web/boot.js) to know when to remove its loading screen.
EMSCRIPTEN_KEEPALIVE int WebRace_IsLoading(void)
{
	return (GAME_TRACKER->gameMode1 & LOADING) != 0;
}

