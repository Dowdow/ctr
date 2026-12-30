// Each frame (patch 008): the lockstep pads installed for every human, the online menu, end of race, test switches.

global_variable u32 g_webFrames; // game frames since start, solo too
global_variable int g_netResultSent; // finish order already given to the page
global_variable int g_soloTestFinishDone;
global_variable int g_webWasLoading;
EM_JS(void, WebRace_JsLoaded, (void), { Module.ctrLoaded?.(); });
// Pad 0's motors this frame, as a DualShock gets them: small (0 = off), big (0-255). Read here and not from PadSetAct,
// which the engine calls once, when a pad connects (the PSX library then keeps reading its buffer).
EM_JS(void, WebRace_JsRumble, (int small, int big), { Module.ctrPads.rumble(small, big); });

// Finish order for the room's cup standings, also on the solo path (an online room with only the host in it;
// offline the page sends nothing); read only, the same frame on every client.
internal void WebNet_SendResult(struct GameTracker *gt)
{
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
}

// The HUD drew from its own rand() seed (WebNet_HudThread): back to the simulation's before it steps.
internal void WebNet_RestoreSimSeed(void)
{
	if (g_netHudSeedActive)
	{
		g_netHudSeed = PSX_BIOS_GetRandSeed();
		PSX_BIOS_SetRandSeed(g_netSimSeed);
		g_netHudSeedActive = 0;
	}
}

// Not an online race (solo, menus, loading). Tests (?testfinish in solo): the player starts on the last lap past the
// start line, as online below.
internal void WebNet_NotRacing(struct GameTracker *gt)
{
	if (g_netHumans <= 1 && gt->levelID <= TURBO_TRACK && !(gt->gameMode1 & LOADING) && gt->drivers[0] &&
	    !g_soloTestFinishDone && WebNet_JsTestFinish())
	{
		gt->drivers[0]->lapIndex = (u8)(gt->numLaps - 1);
		gt->drivers[0]->actionsFlagSet &= ~ACTION_BEHIND_START_LINE;
	}
	g_soloTestFinishDone = !(gt->gameMode1 & LOADING);
	g_netFrame = -1;
}

// First lockstep frame of a race: per-race state, and what the main menu advanced reset on every client.
internal void WebNet_StartLockstep(struct GameTracker *gt)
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

// ?testdrive: follows the bots' path, with hops, powerslides, boosts and items at times that differ per player.
internal void WebNet_TestDrive(struct GameTracker *gt, u32 *held, u32 *sticks)
{
	struct Driver *d = gt->drivers[g_netMe];
	if (!d || (d->actionsFlagSet & ACTION_BOT) || NavPath_ptrHeader[0]->numPoints < 2)
		return;
	struct NavFrame *first = NavPath_ptrNavFrameArray[0], *last = NavPath_ptrHeader[0]->last;
	const int ahead = (int)(WebNet_NearestNav(d, 0) - first) + 4;
	struct NavFrame *to = first + ahead % (int)(last - first);
	int turn = (ratan2(to->pos.x - (d->posCurr.x >> 8), to->pos.z - (d->posCurr.z >> 8)) - d->rotCurr.y) & 0xfff;
	if (turn >= 0x800)
		turn -= 0x1000;
	int stick = 0x80 - turn / 3; // angles grow to the left
	stick = stick < 0 ? 0 : stick > 0xff ? 0xff : stick;
	const int t = g_netFrame + g_netMe * 37;
	*held = BTN_CROSS;
	if (t % 200 < 45 && (turn > 60 || turn < -60))
		*held |= BTN_R1; // hop, then powerslide
	if (t % 200 < 45 && t % 14 < 2)
		*held |= BTN_L1; // powerslide boost
	if (t % 90 < 3)
		*held |= BTN_CIRCLE;
	*sticks = (u32)stick | 0x8000;
}

// Sends our pad for frame + delay (neutral while the online menu is open), then waits for every human's pad for this
// frame (asyncify).
internal void WebNet_ExchangePads(struct GamepadSystem *gs)
{
	struct GamepadBuffer *local = &gs->gamepad[0];
	u32 localHeld = (u32)local->buttonsHeldCurrFrame, sticks = (u8)local->stickLX | ((u8)local->stickLY << 8);
	if (WebNet_JsTestDrive())
		WebNet_TestDrive(GAME_TRACKER, &localHeld, &sticks);
	const int menu = WebNet_JsMenu(localHeld & ~g_netLocalPrev);
	g_netLocalPrev = localHeld;
	if (menu != WEBNET_MENU_CLOSED)
		localHeld = 0, sticks = 0x8080;
	if (menu == WEBNET_MENU_QUIT) // the others see us gone (web/src/engine/net.ts); this frame still runs, with neutral inputs
	{
		mainMenuState = MAIN_MENU_TITLE;
		MainRaceTrack_RequestLoad(MAIN_MENU_LEVEL);
	}
	if (!WebNet_JsFrame(g_netFrame, localHeld, sticks, g_netPads))
		WebNet_JsWaitFrame(g_netFrame, g_netPads);

}

// Every human's pad from the lockstep inputs (a departed one handed to the AI), the other slots neutral.
internal void WebNet_InstallPads(struct GamepadSystem *gs, struct GameTracker *gt)
{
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

}

internal void WebNet_EndOfRace(struct GameTracker *gt)
{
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
		// our lap times box (AA_EndEvent_DisplayTime) flies out 10 s after we finished: in solo the race ends then,
		// online it may end much later and the results came without our times. Show it again from the race end, as in
		// solo (render only: the counter is not in the simulation)
		struct Driver *me = gt->drivers[WebView_DriverID(0)];
		if (g_netEndFrames == 0 && me)
			me->framesSinceRaceEnded_forThisDriver = 0;
		// the results list's own counters: only the solo end menu, never shown online, resets them
		if (g_netEndFrames == 0)
		{
			framesSinceRaceEnded = 0;
			numIconsEOR = 1;
		}
		// same frame on every client: back to the lobby (like "Quit"), the page then shows the room
		if (++g_netEndFrames == WEBNET_END_FRAMES)
		{
			mainMenuState = MAIN_MENU_TITLE;
			MainRaceTrack_RequestLoad(MAIN_MENU_LEVEL);
		}
	}
}

// Tests only (server with CTR_TEST_MODE=1, web/src/engine/net.ts): ?testfinish, ?testitems.
internal void WebNet_TestSwitches(struct GameTracker *gt)
{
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
}

// Once per game frame, right after the engine decoded the local pads (patch 008, MainMain.c).
internal void WebNet_InstallRemotePads(struct GamepadSystem *gs)
{
	struct GameTracker *gt = GAME_TRACKER;
	g_webFrames++;
	const int loading = (gt->gameMode1 & LOADING) != 0;
	if (g_webWasLoading && !loading)
		WebRace_JsLoaded();
	g_webWasLoading = loading;
	WebRace_JsRumble(gs->gamepad[0].motorDesired[0], gs->gamepad[0].motorDesired[1]);
	WebRace_ApplyVolume();
	WebRace_MenuFrame(gs);
	WebNet_SendResult(gt);
	WebNet_RestoreSimSeed();
	if (g_netHumans <= 1 || gt->levelID > TURBO_TRACK || (gt->gameMode1 & LOADING))
	{
		WebNet_NotRacing(gt);
		return;
	}
	if (g_netFrame < 0)
		WebNet_StartLockstep(gt);
	WebNet_ExchangePads(gs);
	WebNet_InstallPads(gs, gt);
	if ((g_netFrame % 30) == 0)
		WebNet_JsHash(g_netFrame, WebNet_Hash());
	WebNet_EndOfRace(gt);
	WebNet_TestSwitches(gt);
	WebNet_Trace();
	g_netFrame++;
}
