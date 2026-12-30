// Humans vs views (src/web_humans.h, patch 011): rules count every human, sounds and HUD the local one.
// Part of src/web_race.c (included in this order into the game's unity TU): not a standalone file.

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

// Online the local human plays on pad 0, whatever its driver ID. The others' rumble goes to slot 7: at most 4 pads can
// connect, so GAMEPAD_ProcessMotors never plays it.
static int WebHumans_RumblePad(int driverID)
{
	return g_netHumans <= 1 ? driverID : driverID == g_netMe ? 0 : 7;
}
