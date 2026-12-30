// Online race state and its bridge to the page (web/src/engine/net.ts): who races, the lockstep pads, the EM_JS calls.

// Every client simulates the same race: humans are drivers 0..humans-1 everywhere, bots fill the rest. Each frame waits
// for everyone's pad (web/src/engine/net.ts), so all simulations get identical inputs.
// Rule: nothing that differs per client (g_netMe, view 0, camera, HUD, menus, local pad hardware) may change the
// simulation; every engine site that broke it: docs/online-audit.md. Part of the simulation runs in the render path
// (WebNet_HudSimulationForOthers), so every client renders once per simulation frame online.
global_variable int g_netHumans = 1; // humans in this race (1 = solo)
global_variable int g_netMe;         // local player's driver index
global_variable s16 g_netChars[8];   // character of each human driver
global_variable s16 g_webBots[8];       // characters of the bots chosen in the lobby, solo too
global_variable int g_webBotCount = -1; // -1 = the original's: the pack's other characters fill the 8 karts
global_variable int g_netFrame = -1; // lockstep frame since the race finished loading, -1 = not racing
global_variable u32 g_netPads[16];   // buttons, sticks for each human driver
global_variable int g_netPrevHeld[8]; // buttons each human held last lockstep frame
global_variable int g_netGone[8];     // human left the race (from the frame after its last input, same on every client)
global_variable int g_netFinishFrames; // lockstep frames since the first human finished, -1 = none yet
global_variable int g_netEndFrames;   // lockstep frames since the race ended (END_OF_RACE)
global_variable int g_netLocalPrev;   // buttons the local pad held last frame (taps for the page's menu)
#define WEBNET_GONE 0x80000000u       // set by web/src/engine/net.ts on the buttons of a human who left
#define WEBNET_FINISH_TIMEOUT (60 * 30) // the others get this long once a human has finished
#define WEBNET_END_FRAMES (8 * 30)    // results shown this long, then everyone goes back to the room together
// rand() also drives the HUD item roulette, which shows a different kart on each client: the HUD gets its own seed,
// swapped in at the HUD (WebNet_HudThread) and back before the next simulation step (WebNet_InstallRemotePads).
// Assumes no simulation rand() runs between the two (today: only RB_Crate's collision handlers, before the HUD).
global_variable u32 g_netHudSeed = 1, g_netSimSeed;
global_variable int g_netHudSeedActive;

EM_JS(int, WebNet_JsHumans, (void), { return Module.ctrNet.race.humans; });
// picked in the lobby, solo too: engine cheat bits, bot difficulty 0-3
EM_JS(u32, WebRace_JsCheats, (void), { return Module.ctrNet.race.cheats >>> 0; });
EM_JS(int, WebRace_JsDifficulty, (void), { return Module.ctrNet.race.difficulty; });
// i-th bot (net.race.bots, already without the humans' characters), -1 = no more, -2 = the original's bots
EM_JS(int, WebRace_JsBot, (int i), { const b = Module.ctrNet.race.bots; return b ? (b[i] ?? -1) : -2; });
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
// The page's online menu: gets the buttons tapped on the local pad, returns WEBNET_MENU_*. The original pause would
// freeze every client and read driver 0's pad, so START never reaches the engine online.
EM_JS(int, WebNet_JsMenu, (u32 tapped), { return Module.ctrPauseMenu(tapped >>> 0); });
#define WEBNET_MENU_CLOSED 0
#define WEBNET_MENU_OPEN 1 // the race goes on, our kart gets neutral inputs
#define WEBNET_MENU_QUIT 2 // the page has left the room: go back to the lobby
// End of race: characters in finish order, for the room's cup standings (server/src/room.rs counts one page's).
EM_JS(void, WebNet_JsResult, (const u32 *chars, int n), { Module.ctrNet.result(Array.from(HEAPU32.subarray(chars >> 2, (chars >> 2) + n))); });
EM_JS(void, WebNet_JsHash, (int frame, u32 hash), { Module.ctrNet.hash(frame, hash); });
// Tests only (?testitems on every page, server with CTR_TEST_MODE=1): every human gets an item every 150 frames.
EM_JS(int, WebNet_JsTestItems, (void), { return Module.ctrNet.testItems ? 1 : 0; });
// Tests only (?testfinish=N on every page, server with CTR_TEST_MODE=1): the last N humans start on the last lap,
// already past the start line, so their first crossing of the line just ahead of the grid finishes their race.
// It also shortens the end of race timeout to 10 s.
EM_JS(int, WebNet_JsTestFinish, (void), { return Module.ctrNet.testFinish; });
// Tests only (?testdrive, server with CTR_TEST_MODE=1): this page's pad drives itself (WebNet_TestDrive). Only a pad: the
// others get it through the lockstep.
EM_JS(int, WebNet_JsTestDrive, (void), { return Module.ctrNet.testDrive ? 1 : 0; });
EM_JS(void, WebNet_JsTrace, (int frame, const u32 *v, int n), { Module.ctrNet.trace(frame, HEAPU32.slice(v >> 2, (v >> 2) + n)); });

internal void WebNet_ReadRace(void)
{
	g_netHumans = WebNet_JsHumans();
	if (g_netHumans > 8) // g_netPads / g_netChars hold 8 drivers
		g_netHumans = 8;
	if (g_netHumans < 1)
		g_netHumans = 1;
	// values from the page (the server's roster): kept in range, they index engine tables
	g_netMe = WebNet_JsMe();
	if (g_netMe < 0 || g_netMe >= g_netHumans)
		g_netMe = 0;
	for (int i = 0; i < g_netHumans; i++)
	{
		const int c = WebNet_JsCharacter(i);
		g_netChars[i] = (s16)(c >= 0 && c < 16 ? c : 0);
	}
	g_webBotCount = WebRace_JsBot(0) == -2 ? -1 : 0;
	for (int i = 0; g_webBotCount >= 0 && i < 8 - g_netHumans; i++)
	{
		const int c = WebRace_JsBot(i);
		if (c < 0 || c >= 16)
			break;
		g_webBots[g_webBotCount++] = (s16)c;
	}
	if (g_netHumans > 1)
		g_characterIDs[0] = g_netChars[0]; // driver 0's character picks the arcade model pack
}

internal int WebNet_NumHumans(int localViews)
{
	return g_netHumans > localViews ? g_netHumans : localViews;
}

// Karts of an arcade race (patch 019, MainInit_Drivers.c)
internal int WebRace_KartCount(int retail)
{
	const int karts = g_webBotCount < 0 ? retail : g_netHumans + g_webBotCount;
	printf("[net] %d karts\n", karts); // read by the tests
	return karts;
}
