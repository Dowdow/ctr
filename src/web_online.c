// Online race setup: character models, birth resets, fixed frame time, HUD, a departed human handed to the AI.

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

// Zero the free items of a pool (after their list links). The engine reuses them as they are and some objects read a
// field they never set (RB_Snowball_LInB keeps the last pointIndex): it would start differently on each client.
internal void WebNet_ClearFreeItems(struct JitPool *pool)
{
	for (struct Item *item = pool->free.first; item; item = item->next)
		memset(item + 1, 0, (pool->itemSize & ~3u) - sizeof(*item)); // whole words, as JitPool_Clear's stride
}

// Start of MainInit_Drivers (patch 008): models are loaded, drivers not born yet. The main menu ran behind the lobby
// a different number of frames on each client: reset the RNGs here, before BOTS_Adv_AdjustDifficulty draws the
// starting grid and the bots' start acceleration (accelerateOrder, botAccel, botPath) from advRng. What the load
// after birth still advances is reset when the lockstep starts (WebNet_StartLockstep).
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
	// MainInit_JitPoolsReset just ran: every item is free. Offline they keep retail's leftovers.
	WebNet_ClearFreeItems(&GAME_TRACKER->JitPools.thread);
	WebNet_ClearFreeItems(&GAME_TRACKER->JitPools.instance);
	WebNet_ClearFreeItems(&GAME_TRACKER->JitPools.smallStack);
	WebNet_ClearFreeItems(&GAME_TRACKER->JitPools.mediumStack);
	WebNet_ClearFreeItems(&GAME_TRACKER->JitPools.largeStack);
	WebNet_ClearFreeItems(&GAME_TRACKER->JitPools.particle);
	WebNet_ClearFreeItems(&GAME_TRACKER->JitPools.oscillator);
	WebNet_ClearFreeItems(&GAME_TRACKER->JitPools.rain);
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

internal struct NavFrame *WebNet_NearestNav(struct Driver *d, int path)
{
	struct NavFrame *first = NavPath_ptrNavFrameArray[path], *last = NavPath_ptrHeader[path]->last, *nearest = first;
	long long best = -1;
	for (struct NavFrame *f = first; f < last; f++)
	{
		const long long dx = f->pos.x - (d->posCurr.x >> 8), dy = f->pos.y - (d->posCurr.y >> 8), dz = f->pos.z - (d->posCurr.z >> 8);
		const long long dist = dx * dx + dy * dy + dz * dz; // 3D: tracks that cross over themselves differ in height
		if (best < 0 || dist < best)
			best = dist, nearest = f;
	}
	return nearest;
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
	struct NavFrame *first = NavPath_ptrNavFrameArray[path], *last = NavPath_ptrHeader[path]->last, *nearest = WebNet_NearestNav(d, path);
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
