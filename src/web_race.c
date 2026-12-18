#pragma once // included by MainMain.c (boot) and MainRaceTrack.c (patches 005/006)
// Race-only mode (web): every load that is not a race (main menu, intro, cutscenes, adventure...) loads the main
// menu level instead, which runs behind the HTML lobby (its checkered flag and music, no player input), until the
// page starts the race picked there (WebRace_Start).
// Included into the game's unity TU by patches 005/006 (direct access to GAME_TRACKER and the enums).
#include <emscripten.h>
#include "web_icons.c" // lobby icons, read from the main menu level

// Show the lobby (web/boot.js); the main menu keeps running behind it.
EM_JS(void, WebRace_JsShowLobby, (void), { Module.ctrLobby(); });
internal void WebRace_MenuFrame(struct GamepadSystem *gs); // below, called every frame by WebNet_InstallRemotePads
internal void WebRace_ApplyVolume(void);

// --- Online race (lockstep) ----------------------------------------------------------
// Every client simulates the same race: humans are drivers 0..humans-1 everywhere, bots fill the rest.
// Each frame, each client sends its pad for frame + delay and waits for everyone's pad for this frame
// (web/net.js), so all simulations get identical inputs. Only the camera and HUD follow the local driver.
global_variable int g_netHumans = 1; // humans in this race (1 = solo)
global_variable int g_netMe;         // local player's driver index
global_variable s16 g_netChars[8];   // character of each human driver
global_variable int g_netFrame = -1; // lockstep frame since the race finished loading, -1 = not racing
global_variable u32 g_netPads[16];   // buttons, sticks for each human driver
global_variable int g_netPrevHeld[8]; // buttons each human held last lockstep frame
global_variable int g_netGone[8];     // human left the race (from the frame after its last input, same on every client)
global_variable int g_netFinishFrames; // lockstep frames since the first human finished, -1 = none yet
global_variable int g_netEndFrames;   // lockstep frames since the race ended (END_OF_RACE)
global_variable int g_netLocalPrev;   // buttons the local pad held last frame (taps for the page's menu)
#define WEBNET_GONE 0x80000000u       // set by web/net.js on the buttons of a human who left
#define WEBNET_FINISH_TIMEOUT (60 * 30) // the others get this long once a human has finished
#define WEBNET_END_FRAMES (8 * 30)    // results shown this long, then everyone goes back to the room together
// rand() also drives the HUD item roulette, which shows a different kart on each client: the HUD gets its own seed,
// swapped in at the HUD (WebNet_HudThread) and back before the next simulation step (WebNet_InstallRemotePads).
// Assumes no simulation rand() runs between the two (today: only RB_Crate thread ticks, before the HUD).
global_variable u32 g_netHudSeed = 1, g_netSimSeed;
global_variable int g_netHudSeedActive;

EM_JS(int, WebNet_JsHumans, (void), { return Module.ctrNet.race.humans; });
// race options picked in the lobby (web/boot.js), solo and online: engine cheat bits, bot difficulty 0-3
EM_JS(u32, WebRace_JsCheats, (void), { return Module.ctrNet.race.cheats >>> 0; });
EM_JS(int, WebRace_JsDifficulty, (void), { return Module.ctrNet.race.difficulty; });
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
// Online pause menu of the page (web/boot.js): gets the buttons tapped on the local pad, returns WEBNET_MENU_*.
// The original pause would freeze every client and read driver 0's pad, so START never reaches the engine online.
EM_JS(int, WebNet_JsMenu, (u32 tapped), { return Module.ctrPauseMenu(tapped >>> 0); });
#define WEBNET_MENU_CLOSED 0
#define WEBNET_MENU_OPEN 1 // the race goes on, our kart gets neutral inputs
#define WEBNET_MENU_QUIT 2 // the page has left the room: go back to the lobby
// End of race: characters in finish order, for the room's cup standings (server/src/main.rs counts the host's).
EM_JS(void, WebNet_JsResult, (const u32 *chars, int n), { Module.ctrNet.result(Array.from(HEAPU32.subarray(chars >> 2, (chars >> 2) + n))); });
EM_JS(void, WebNet_JsHash, (int frame, u32 hash), { Module.ctrNet.hash(frame, hash); });
// Desync diagnosis (page opened with ?trace): a snapshot of the simulation every frame, see WebNet_Trace.
EM_JS(int, WebNet_JsTracing, (void), { return Module.ctrNet.tracing ? 1 : 0; });
// Tests only (?testitems on every page, server with CTR_TEST_MODE=1): every human gets an item every 150 frames.
EM_JS(int, WebNet_JsTestItems, (void), { return Module.ctrNet.testItems ? 1 : 0; });
// Tests only (?testfinish=N on every page, server with CTR_TEST_MODE=1): the last N humans start on the last lap,
// already past the start line, so their first crossing of the line just ahead of the grid finishes their race.
// It also shortens the end of race timeout to 10 s.
EM_JS(int, WebNet_JsTestFinish, (void), { return Module.ctrNet.testFinish; });
EM_JS(void, WebNet_JsTrace, (int frame, const u32 *v, int n), { Module.ctrNet.trace(frame, HEAPU32.slice(v >> 2, (v >> 2) + n)); });

internal void WebNet_ReadRace(int localCharacter)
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
	if (g_netHumans > 1)
		g_characterIDs[0] = g_netChars[0]; // driver 0's character picks the arcade model pack
}

internal int WebNet_NumHumans(int localViews)
{
	return g_netHumans > localViews ? g_netHumans : localViews;
}

// --- Driver -> view mapping (src/web_view.h, patch 010) ---------------------------------------
// Online (more than one human) this client has one view, 0, for its own driver; the others get a scratch view.
global_variable struct PushBuffer g_viewScratch[8];
global_variable struct CameraDC g_cameraScratch[8];
global_variable u32 g_viewScratchOT[1024]; // drawing aimed at a scratch view lands here and is never rendered

static int WebView_Index(int driverID)
{
	if (g_netHumans <= 1)
		return driverID;
	return driverID == g_netMe ? 0 : -1;
}

static int WebView_DriverID(int viewID)
{
	return g_netHumans <= 1 ? viewID : g_netMe;
}

static struct PushBuffer *WebView_PushBuffer(struct GameTracker *gt, int driverID)
{
	int view = WebView_Index(driverID);
	return view >= 0 ? &gt->pushBuffer[view] : &g_viewScratch[driverID & 7];
}

static struct CameraDC *WebView_Camera(struct GameTracker *gt, int driverID)
{
	int view = WebView_Index(driverID);
	return view >= 0 ? &gt->cameraDC[view] : &g_cameraScratch[driverID & 7];
}

// Missile target bounds come from the shooter's view (retail reads past pushBuffer[4] for drivers 4..7, and
// skips driver 5). Online humans aim like bot driver 1: pushBuffer[1] is a full-screen 1P view nobody changes online.
static int WebView_MissileView(struct Driver *d)
{
	return g_netHumans > 1 && d->instSelf->thread->modelIndex == DYNAMIC_PLAYER ? 1 : d->driverID;
}

// Clock item blur: retail walks the human threads and pushBuffer[] side by side (human i = view i).
static void WebView_Blur(struct Driver *d, struct PushBuffer *pb, s32 strength)
{
	if (g_netHumans <= 1)
		DISPLAY_Blur_Main(pb, strength);
	else if (d->driverID == g_netMe)
		DISPLAY_Blur_Main(&GAME_TRACKER->pushBuffer[0], strength);
}

// Scratch views copy view 0 (sane matrices and rectangles for whoever reads them) but draw nowhere.
internal void WebView_RefreshScratch(void)
{
	for (int i = 0; i < 8; i++)
	{
		g_viewScratch[i] = GAME_TRACKER->pushBuffer[0];
		g_viewScratch[i].ptrOT = g_viewScratchOT;
	}
}

// --- Humans vs views (src/web_humans.h, patch 011) ---------------------------------------------
// Offline every function returns the original expression; online (more than one human):
global_variable struct RngDeadCoedState g_menuRng; // menus are per client: they must not advance advRng

static int WebHumans_Count(struct GameTracker *gt)
{
	return g_netHumans > 1 ? g_netHumans : gt->numPlyrCurrGame;
}

static int WebHumans_IsLocal(struct Thread *t)
{
	if (t->modelIndex != DYNAMIC_PLAYER)
		return 0;
	return g_netHumans <= 1 || ((struct Driver *)t->object)->driverID == g_netMe;
}

static int WebHumans_LooksBack(struct GameTracker *gt, int driverID)
{
	if (g_netHumans <= 1)
		return (WebView_Camera(gt, driverID)->flags & CAMERA_FLAG_REVERSE) != 0;
	// what CAM sets CAMERA_FLAG_REVERSE from, read from the lockstep pad instead of a local camera
	struct Driver *d = gt->drivers[driverID];
	return d && (d->actionsFlagSet & ACTION_BOT) == 0 && (gt->gameMode1 & START_OF_RACE) == 0 &&
	       (g_gamepadsPtr->gamepad[driverID].buttonsHeldCurrFrame & 0x200) != 0;
}

// Positional engine sound: bots (ROBOT bucket), then online the humans without a view here (PLAYER bucket).
internal struct Thread *WebHumans_SkipLocal(struct Thread *t)
{
	while (t && WebHumans_IsLocal(t))
		t = t->siblingThread;
	return t;
}

internal struct Thread *WebHumans_SkipRemote(struct Thread *t)
{
	while (t && !WebHumans_IsLocal(t))
		t = t->siblingThread;
	return t;
}

static struct Thread *WebHumans_ViewedFirst(struct GameTracker *gt)
{
	struct Thread *t = gt->threadBuckets[PLAYER].thread;
	return g_netHumans > 1 ? WebHumans_SkipRemote(t) : t;
}

static struct Thread *WebHumans_ViewedNext(struct Thread *t)
{
	return g_netHumans > 1 ? WebHumans_SkipRemote(t->siblingThread) : t->siblingThread;
}

static struct Thread *WebHumans_SoundFirst(struct GameTracker *gt)
{
	struct Thread *t = gt->threadBuckets[ROBOT].thread;
	if (t || g_netHumans <= 1)
		return t;
	return WebHumans_SkipLocal(gt->threadBuckets[PLAYER].thread);
}

static struct Thread *WebHumans_SoundNext(struct GameTracker *gt, struct Thread *t)
{
	if (g_netHumans <= 1)
		return t->siblingThread;
	if (t->modelIndex == DYNAMIC_PLAYER)
		return WebHumans_SkipLocal(t->siblingThread);
	return t->siblingThread ? t->siblingThread : WebHumans_SkipLocal(gt->threadBuckets[PLAYER].thread);
}

static int WebHumans_BotRank(struct GameTracker *gt, int rank)
{
	// retail (1 view) already discounted driver 0; discount the other humans the way it does driver 1
	if (g_netHumans > 1)
		for (int i = 1; i < g_netHumans; i++)
			if (gt->drivers[i] && gt->drivers[i]->driverRank <= rank)
				rank--;
	return rank;
}

static int WebHumans_ToFinish(struct GameTracker *gt)
{
	if (g_netHumans <= 1)
		return gt->numPlyrCurrGame;
	if (g_netFinishFrames >= (WebNet_JsTestFinish() ? 10 * 30 : WEBNET_FINISH_TIMEOUT)) // tests: 10 s
		return 0;
	int n = 0;
	for (int i = 0; i < g_netHumans; i++)
		if (!g_netGone[i] || (gt->drivers[i] && (gt->drivers[i]->actionsFlagSet & ACTION_RACE_FINISHED)))
			n++;
	return n;
}

static int WebHumans_FlyInSkip(int tapped)
{
	return g_netHumans > 1 ? 0 : tapped;
}

static struct RngDeadCoedState *WebHumans_MenuRng(struct RngDeadCoedState *rng)
{
	return g_netHumans > 1 ? &g_menuRng : rng;
}

// Engine sound channels are numbered engine class * 4 + player (4 players): online the local human plays as player 0.
static int WebHumans_EngineSlot(int driverID)
{
	return g_netHumans > 1 && driverID == g_netMe ? 0 : driverID;
}

// Karts not driven by a human of this client: online the other humans count too (heard through the AI engine
// channels, and once handed to the AI they need the bot item logic, even with 8 humans and no bot at the start).
static int WebHumans_OtherKarts(struct GameTracker *gt)
{
	return gt->numBotsNextGame + (g_netHumans > 1 ? g_netHumans - 1 : 0);
}

// 1P arcade model load (patch 013): the pack of driver 0's character holds it plus 7 others (LOAD_Robots1P). Online,
// queue the model of each human's character the pack lacks into the extra model slots (found by name at birth,
// VehBirth_GetModelByName), before the pack whose callback ends the stage; then humans get their characters and
// the bots the pack's characters nobody took (8 in the pack, at most one per human taken: enough for every bot).
internal void WebNet_LoadCharacterModels(struct BigHeader *bigfile)
{
	if (g_netHumans <= 1 || GAME_TRACKER->levelID > TURBO_TRACK)
		return;
	s16 pack[8];
	memcpy(pack, g_characterIDs, sizeof(pack));
	int extra = 0;
	for (int i = 1; i < g_netHumans; i++)
	{
		int inPack = 0;
		for (int j = 0; j < 8; j++)
			inPack |= pack[j] == g_netChars[i];
		if (inPack)
			continue;
		if (extra >= LOAD_DRIVER_MODEL_EXTRA_COUNT || g_loadQueueLength + 1 >= LOAD_QUEUE_SLOT_COUNT) // keep a slot for the pack
		{
			printf("[net] no room to load character %d\n", g_netChars[i]);
			break;
		}
		LOAD_AppendQueue(bigfile, LT_GETADDR, BI_RACERMODELHI + g_netChars[i], &driverModelExtras[extra++].fileBase,
		                 LOAD_QUEUE_CALLBACK_SET_POINTER);
	}
	int d = 0;
	for (; d < g_netHumans; d++)
		g_characterIDs[d] = g_netChars[d];
	for (int j = 0; j < 8 && d < 8; j++)
	{
		int taken = 0;
		for (int i = 0; i < g_netHumans; i++)
			taken |= pack[j] == g_netChars[i];
		if (!taken)
			g_characterIDs[d++] = pack[j];
	}
	printf("[net] %d character models beside the pack\n", extra);
}

// Start of MainInit_Drivers (patch 008): models are loaded, drivers not born yet.
internal void WebNet_BeforeDriverBirth(void)
{
	if (g_netHumans <= 1 || GAME_TRACKER->levelID > TURBO_TRACK)
		return;
	printf("[net] free memory before driver birth: %d bytes\n", MEMPACK_GetFreeBytes());
	// views of the other humans: set up before their birth, which starts their (scratch) camera
	memset(g_cameraScratch, 0, sizeof(g_cameraScratch));
	WebView_RefreshScratch();
	// same random state on every client, whatever each one did before
	randomNumber = 100;
	advRng.state0 = 0x30215400;
	advRng.state1 = 0x493583fe;
	PSX_BIOS_SetRandSeed(1);
}

// 1 during an online race (lockstep running), for engine code that must not depend on this client's view.
internal int WebNet_Online(void)
{
	return g_netFrame >= 0;
}

// MainFrame (patch 008): a fixed 30 fps step instead of the measured one.
internal void WebNet_FixFrameTime(int *elapsedTimeMS)
{
	if (g_netFrame >= 0)
		*elapsedTimeMS = 32;
}

// The HUD loop (UI_RenderFrame_Racing) also runs simulation for the kart it shows: the landing boost after a jump
// and adding picked-up Wumpa fruit once its HUD animation ends. Each client only shows its own kart, so do the same
// for the other humans here, same conditions, without the sounds (kept in sync with UI_RenderFrame.c, upstream).
internal void WebNet_HudSimulationForOthers(void)
{
	struct GameTracker *gt = GAME_TRACKER;
	if ((gt->gameMode1 & PAUSE_ALL) != 0)
		return;
	for (int i = 0; i < g_netHumans; i++)
	{
		struct Driver *d = gt->drivers[i];
		if (i == g_netMe || !d)
			continue;
		UI_JumpMeter_Update(d);
		if (d->PickupWumpaHUD.numCollected == 0)
			continue;
		if (d->PickupWumpaHUD.cooldown != 0)
		{
			d->PickupWumpaHUD.cooldown--;
			continue;
		}
		d->PickupWumpaHUD.numCollected--;
		if (LOAD_IsOpen_RacingOrBattle() && (gt->gameMode1 & ADVENTURE_ARENA) == 0)
			RB_Player_ModifyWumpa(d, 1);
		if (d->PickupWumpaHUD.numCollected != 0)
			d->PickupWumpaHUD.cooldown = 5;
	}
}

// A human who left mid-race is driven by the AI from where its kart is, at the same frame on every client.
// BOTS_Driver_Convert aims the new bot at the first nav frame of its path (right for a human who just crossed the
// finish line, where the game calls it); mid-race it would head back to the start line. Aim it at the nav frame
// after the one nearest to the kart instead, then redo the heading (BOTS_SetRotation: drive from here to there).
internal void WebNet_HandToBot(struct Driver *d)
{
	BOTS_Driver_Convert(d);
	if (!(d->actionsFlagSet & ACTION_BOT) || (d->actionsFlagSet & ACTION_RACE_FINISHED))
		return;
	const s16 path = d->botData.botPath;
	struct NavFrame *first = NavPath_ptrNavFrameArray[path], *last = NavPath_ptrHeader[path]->last, *nearest = first;
	long long best = -1;
	for (struct NavFrame *f = first; f < last; f++)
	{
		const long long dx = f->pos.x - (d->posCurr.x >> 8), dy = f->pos.y - (d->posCurr.y >> 8), dz = f->pos.z - (d->posCurr.z >> 8);
		const long long dist = dx * dx + dy * dy + dz * dz; // 3D: tracks that cross over themselves differ in height
		if (best < 0 || dist < best)
			best = dist, nearest = f;
	}
	d->botData.botNavFrame = nearest + 1 < last ? nearest + 1 : first;
	BOTS_SetRotation(d, 0);
}

// HUD (patch 008): start the HUD loop at the local driver's thread.
internal struct Thread *WebNet_HudThread(struct Thread *first)
{
	if (g_netFrame >= 0)
		WebNet_HudSimulationForOthers();
	if (g_netFrame >= 0 && !g_netHudSeedActive) // swapped back before the next simulation step (WebNet_InstallRemotePads)
	{
		g_netSimSeed = PSX_BIOS_GetRandSeed();
		PSX_BIOS_SetRandSeed(g_netHudSeed);
		g_netHudSeedActive = 1;
	}
	// a human who finished stays in the PLAYER bucket (BOTS_Driver_Convert only changes its tick and ACTION_BOT)
	for (struct Thread *t = first; t; t = t->siblingThread)
		if (((struct Driver *)t->object)->driverID == g_netMe)
			return t;
	return first;
}

#define WEBNET_SNAPSHOT_LEN (17 + 8 * 17)

// The simulation state every client must agree on: RNGs, pools, per-driver fields. Field order must match
// TRACE_FIELDS in web/net.js. Fields that legitimately differ per client (audio flags, local HUD) are masked.
internal int WebNet_Snapshot(u32 v[WEBNET_SNAPSHOT_LEN])
{
	struct GameTracker *gt = GAME_TRACKER;
	int n = 0;
	v[n++] = (u32)randomNumber;
	v[n++] = PSX_BIOS_GetRandSeed();
	v[n++] = advRng.state0;
	v[n++] = advRng.state1;
	v[n++] = gt->deadcoed_struct.state0;
	v[n++] = gt->deadcoed_struct.state1;
	v[n++] = (u32)gt->JitPools.thread.taken.count;
	v[n++] = (u32)gt->JitPools.instance.taken.count;
	v[n++] = (u32)gt->JitPools.smallStack.taken.count;
	v[n++] = (u32)gt->JitPools.mediumStack.taken.count;
	v[n++] = (u32)gt->JitPools.largeStack.taken.count;
	v[n++] = (u32)gt->JitPools.particle.taken.count;
	v[n++] = (u32)gt->JitPools.oscillator.taken.count;
	v[n++] = (u32)gt->JitPools.rain.taken.count;
	v[n++] = gt->gameMode1 & ~(ROLLING_ITEM | AKU_SONG | UKA_SONG); // audio flags, per client (local HUD / local driver)
	v[n++] = (u32)gt->timer; // frame counter: its parity gates particle spawns (exhaust, sparks: VehEmitter.c)
	v[n++] = (u32)gt->elapsedEventTime; // race clock: counts on in the main menu (reset when the lockstep starts)
	for (int i = 0; i < 8; i++)
	{
		struct Driver *d = gt->drivers[i];
		v[n++] = d ? (u32)d->posCurr.x : 0;
		v[n++] = d ? (u32)d->posCurr.y : 0;
		v[n++] = d ? (u32)d->posCurr.z : 0;
		v[n++] = d ? (u32)d->speed : 0;
		v[n++] = d ? (u32)d->heldItemID : 0;
		v[n++] = d ? (u32)d->numHeldItems : 0;
		v[n++] = d ? (u32)d->numWumpas : 0;
		v[n++] = d ? (u32)d->reserves : 0;
		v[n++] = d ? (u32)d->kartState : 0;
		v[n++] = d ? (u32)d->noItemTimer : 0;
		v[n++] = d ? (u32)d->itemRollTimer : 0;
		v[n++] = d ? (u32)d->jump_CoyoteTimerMS : 0;
		v[n++] = d ? (u32)d->jump_CooldownMS : 0;
		v[n++] = d ? (u32)(d->actionsFlagSet & ~ACTION_TRACKER_TARGETED) : 0; // that flag is set by the local HUD only
		v[n++] = (u32)g_gamepadsPtr->gamepad[i].buttonsTapped;
		v[n++] = d ? (u32)d->botData.botAccel : 0; // start-line acceleration and path: drawn from the RNGs at load
		v[n++] = d ? (u32)d->botData.botPath : 0;
	}
	return n;
}

// Desync check every 30 frames (web/net.js compares the players' hashes): FNV-1a over the whole snapshot, so a
// difference in items, Wumpa fruit, RNGs or pools shows up too, not only once karts drive apart.
internal u32 WebNet_Hash(void)
{
	u32 v[WEBNET_SNAPSHOT_LEN], h = 2166136261u;
	const int n = WebNet_Snapshot(v);
	for (int i = 0; i < n; i++)
		h = (h ^ v[i]) * 16777619u;
	return h;
}

// ?trace: the snapshot of every frame, compared by tests/net-web.mjs.
internal void WebNet_Trace(void)
{
	u32 v[WEBNET_SNAPSHOT_LEN];
	WebNet_JsTrace(g_netFrame, v, WebNet_Snapshot(v));
}

// Right after the engine decoded the local pads (patch 008, MainMain.c): replace every human's pad
// with the lockstep inputs for this frame.
global_variable u32 g_webFrames; // game frames since start, solo too: the page's frame rate counter (WebRace_Frames)
global_variable int g_netResultSent; // finish order of this race given to the page (WebNet_JsResult)
global_variable int g_soloTestFinishDone; // ?testfinish applied to this solo race

internal void WebNet_InstallRemotePads(struct GamepadSystem *gs)
{
	struct GameTracker *gt = GAME_TRACKER;
	g_webFrames++;
	WebRace_ApplyVolume();
	WebRace_MenuFrame(gs);
	// finish order for the room's cup standings, also on the solo path (an online room with only the host in it;
	// offline the page sends nothing); read only, the same frame on every client
	if ((gt->gameMode1 & END_OF_RACE) && gt->levelID <= TURBO_TRACK)
	{
		if (!g_netResultSent)
		{
			u32 order[8];
			int n = 0;
			for (int i = 0; i < 8; i++)
				if (gt->driversInRaceOrder[i])
					order[n++] = (u32)g_characterIDs[gt->driversInRaceOrder[i]->driverID];
			WebNet_JsResult(order, n);
			g_netResultSent = 1;
		}
	}
	else
		g_netResultSent = 0;
	if (g_netHudSeedActive)
	{
		g_netHudSeed = PSX_BIOS_GetRandSeed();
		PSX_BIOS_SetRandSeed(g_netSimSeed);
		g_netHudSeedActive = 0;
	}
	if (g_netHumans <= 1 || gt->levelID > TURBO_TRACK || (gt->gameMode1 & LOADING))
	{
		// tests (?testfinish in solo): the player starts on the last lap past the start line, as online below
		if (g_netHumans <= 1 && gt->levelID <= TURBO_TRACK && !(gt->gameMode1 & LOADING) && gt->drivers[0] &&
		    !g_soloTestFinishDone && WebNet_JsTestFinish())
		{
			gt->drivers[0]->lapIndex = (u8)(gt->numLaps - 1);
			gt->drivers[0]->actionsFlagSet &= ~ACTION_BEHIND_START_LINE;
		}
		g_soloTestFinishDone = !(gt->gameMode1 & LOADING);
		g_netFrame = -1;
		return;
	}
	if (g_netFrame < 0)
	{
		g_netFrame = 0;
		for (int i = 0; i < 8; i++)
			g_netPrevHeld[i] = g_netGone[i] = 0;
		g_netFinishFrames = -1;
		g_netEndFrames = 0;
		g_netLocalPrev = 0;
		// state the main menu advances, reset here where every client is at the same point: the menu runs behind the
		// lobby a different time on each client. The particles' RNG (MainInit.c values; the load after driver birth
		// still draws from it), the frame counter, whose parity gates particle spawns (VehEmitter.c), and the event
		// clock, which only stops counting once the traffic lights start (MainFrame.c).
		gt->deadcoed_struct.state0 = 0x30215400;
		gt->deadcoed_struct.state1 = 0x493583fe;
		gt->timer = 0;
		gt->elapsedEventTime = 0;
	}

	struct GamepadBuffer *local = &gs->gamepad[0];
	u32 localHeld = (u32)local->buttonsHeldCurrFrame, sticks = (u8)local->stickLX | ((u8)local->stickLY << 8);
	const int menu = WebNet_JsMenu(localHeld & ~g_netLocalPrev);
	g_netLocalPrev = localHeld;
	if (menu != WEBNET_MENU_CLOSED)
		localHeld = 0, sticks = 0x8080;
	if (menu == WEBNET_MENU_QUIT) // the others see us gone (web/net.js); this frame still runs, with neutral inputs
	{
		mainMenuState = MAIN_MENU_TITLE;
		MainRaceTrack_RequestLoad(MAIN_MENU_LEVEL);
	}
	if (!WebNet_JsFrame(g_netFrame, localHeld, sticks, g_netPads))
		WebNet_JsWaitFrame(g_netFrame, g_netPads);

	gs->anyoneHeldCurr = gs->anyoneTapped = gs->anyoneReleased = gs->anyoneHeldPrev = 0;
	for (int i = 0; i < g_netHumans; i++)
	{
		struct GamepadBuffer *pad = &gs->gamepad[i];
		if ((g_netPads[i * 2] & WEBNET_GONE) && !g_netGone[i])
		{
			g_netGone[i] = 1;
			if (gt->drivers[i] && (gt->gameMode1 & END_OF_RACE) == 0)
				WebNet_HandToBot(gt->drivers[i]);
		}
		const int held = (int)(g_netPads[i * 2] & ~(WEBNET_GONE | BTN_START)); // no engine pause online (WebNet_JsMenu)
		// "previous" must come from the lockstep inputs, not from the pad the engine just decoded on this machine
		// (that one is the local player's own pad: taps would differ between clients and desync item use)
		pad->buttonsHeldPrevFrame = g_netPrevHeld[i];
		g_netPrevHeld[i] = held;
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
	// bots read their driver's pad too (bomb/potion direction): the slots past the humans hold this machine's extra pads
	for (int i = g_netHumans; i < 8; i++)
	{
		struct GamepadBuffer *pad = &gs->gamepad[i];
		pad->buttonsHeldCurrFrame = pad->buttonsHeldPrevFrame = pad->buttonsTapped = pad->buttonsReleased = 0;
		pad->stickLX = pad->stickLY = pad->stickRX = pad->stickRY = 0x80;
		pad->rwd = NULL;
	}
	WebView_RefreshScratch();

	if ((g_netFrame % 30) == 0)
		WebNet_JsHash(g_netFrame, WebNet_Hash());
	// end of race (patch 011, WebHumans_ToFinish): every human still connected finishes, or the time runs out
	if (g_netFinishFrames >= 0)
		g_netFinishFrames++;
	else
		for (int i = 0; i < g_netHumans; i++)
			if (gt->drivers[i] && (gt->drivers[i]->actionsFlagSet & ACTION_RACE_FINISHED))
				g_netFinishFrames = 0;
	if ((gt->gameMode1 & END_OF_RACE) != 0)
	{
		// the solo end menu (Retry, Quit...) would read driver 0's pad for everyone: keep it closed
		ptrActiveMenu = NULL;
		// same frame on every client: back to the lobby (like "Quit"), the page then shows the room
		if (++g_netEndFrames == WEBNET_END_FRAMES)
		{
			mainMenuState = MAIN_MENU_TITLE;
			MainRaceTrack_RequestLoad(MAIN_MENU_LEVEL);
		}
	}
	if (WebNet_JsTestFinish() && g_netFrame == 0)
		for (int i = g_netHumans - WebNet_JsTestFinish(); i >= 0 && i < g_netHumans; i++)
			if (gt->drivers[i])
			{
				gt->drivers[i]->lapIndex = (u8)(gt->numLaps - 1);
				gt->drivers[i]->actionsFlagSet &= ~ACTION_BEHIND_START_LINE;
			}
	if (WebNet_JsTestItems() && g_netFrame > 0 && g_netFrame % 150 == 0)
	{
		static const u8 items[] = {HELD_ITEM_SHIELD, HELD_ITEM_BOMB_1X, HELD_ITEM_MISSILE_1X, HELD_ITEM_TNT, HELD_ITEM_POTION,
		                           HELD_ITEM_WARPBALL, HELD_ITEM_MASK, HELD_ITEM_CLOCK, HELD_ITEM_TURBO, HELD_ITEM_SPRING};
		for (int i = 0; i < g_netHumans; i++)
			if (gt->drivers[i])
			{
				gt->drivers[i]->heldItemID = items[(g_netFrame / 150 + i) % (sizeof(items) / sizeof(items[0]))];
				gt->drivers[i]->numHeldItems = 1;
			}
	}
	if (WebNet_JsTracing())
		WebNet_Trace();
	g_netFrame++;
}

internal s16 WebRace_OnLevelLoad(s16 levelID)
{
	// a race (including "Retry") goes through unchanged
	if (levelID >= 0 && levelID <= TURBO_TRACK)
		return levelID;
	// anything else: the main menu level, on its title screen (no menu boxes: WebRace_MenuFrame), behind the lobby;
	// it runs as one local player (an online race's humans and views would reach its 4-player tables)
	g_netHumans = 1;
	g_netMe = 0;
	mainMenuState = MAIN_MENU_TITLE;
	g_loadingAddBitsConfig0 |= MAIN_MENU;
	return MAIN_MENU_LEVEL;
}

// Volume from the page (lobby slider and mute button, web/boot.js): percent of the engine's default volumes (the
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

// Set by the page's "Start race" (web/boot.js), read by WebRace_MenuFrame: track | character << 8 | laps << 16 |
// cup << 24 (cup: 0 = single race, 1..4 = arcade cup, solo only: online cups are run by the room); -1 = none.
static int g_webStartConfig = -1;
static int g_webLobbyShown;
EMSCRIPTEN_KEEPALIVE void WebRace_Start(int config)
{
	g_webStartConfig = config;
}

// Leaves the running main menu for the race picked in the lobby, as the original's track select does
// (MM_TrackSelect.c, QueueLoadTrack.c).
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
	WebNet_ReadRace(character);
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
// no input reaches it, no demo race starts, no menu box shows; the lobby opens once it is loaded.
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

// Polled by the page (web/boot.js) once a second for its frame rate counter.
EMSCRIPTEN_KEEPALIVE u32 WebRace_Frames(void)
{
	return g_webFrames;
}

// Polled by the page (web/boot.js) to know when to remove its loading screen.
EMSCRIPTEN_KEEPALIVE int WebRace_IsLoading(void)
{
	return (GAME_TRACKER->gameMode1 & LOADING) != 0;
}

// Read by the tests (tests/smoke-web.mjs): the window size the engine draws into, width << 16 | height. It follows
// the canvas CSS size through SDL's resize events (web/boot.js).
extern int g_windowWidth, g_windowHeight; // platform/native_renderer.c, included after this file
EMSCRIPTEN_KEEPALIVE u32 WebRace_WindowSize(void)
{
	return ((u32)g_windowWidth << 16) | ((u32)g_windowHeight & 0xffff);
}
