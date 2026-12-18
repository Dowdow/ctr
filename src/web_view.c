// Driver -> view mapping (src/web_view.h, patch 010): online this client has one view, for its own driver.
// Part of src/web_race.c (included in this order into the game's unity TU): not a standalone file.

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
