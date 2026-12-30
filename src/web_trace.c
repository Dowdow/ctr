// Desync detection: the simulation snapshot, its hash every 30 frames, the snapshots given to the page.

#define WEBNET_SNAPSHOT_LEN (18 + 8 * 20)

// Where the track's own objects are (snowballs, barrels, seals, crates...).
internal u32 WebNet_ObstaclesHash(void)
{
	u32 h = 2166136261u;
	for (struct Thread *t = GAME_TRACKER->threadBuckets[STATIC].thread; t; t = t->siblingThread)
		for (int i = 0; t->inst && i < 3; i++)
			h = (h ^ (u32)t->inst->matrix.t[i]) * 16777619u;
	return h;
}

// The simulation state every client must agree on: RNGs, pools, per-driver fields. Field order must match
// TRACE_FIELDS in web/src/engine/net.ts. Fields that legitimately differ per client (audio flags, local HUD) are masked.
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
	// free, not taken: threads, stacks, particles and oscillators are never put in their pool's taken list
	v[n++] = (u32)gt->JitPools.thread.free.count;
	v[n++] = (u32)gt->JitPools.instance.free.count;
	v[n++] = (u32)gt->JitPools.smallStack.free.count;
	v[n++] = (u32)gt->JitPools.mediumStack.free.count;
	v[n++] = (u32)gt->JitPools.largeStack.free.count;
	v[n++] = (u32)gt->JitPools.particle.free.count;
	v[n++] = (u32)gt->JitPools.oscillator.free.count;
	v[n++] = (u32)gt->JitPools.rain.free.count;
	v[n++] = gt->gameMode1 & ~(ROLLING_ITEM | AKU_SONG | UKA_SONG); // audio flags, per client (local HUD / local driver)
	v[n++] = (u32)gt->timer; // frame counter: its parity gates particle spawns (exhaust, sparks: VehEmitter.c)
	v[n++] = (u32)gt->elapsedEventTime; // race clock: counts on in the main menu (reset when the lockstep starts)
	v[n++] = WebNet_ObstaclesHash();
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
		v[n++] = d ? (u32)d->driverRank : 0;
		v[n++] = d ? (u32)d->lapIndex : 0;
		v[n++] = d ? (u32)d->distanceToFinish_curr : 0;
	}
	return n;
}

// Every 30 frames: FNV-1a over the whole snapshot (compared by web/src/engine/net.ts).
internal u32 WebNet_Hash(void)
{
	u32 v[WEBNET_SNAPSHOT_LEN], h = 2166136261u;
	const int n = WebNet_Snapshot(v);
	for (int i = 0; i < n; i++)
		h = (h ^ v[i]) * 16777619u;
	return h;
}

// The snapshot of every frame, for the page's race report and tests/net-web.mjs (net.trace in web/src/engine/net.ts).
internal void WebNet_Trace(void)
{
	u32 v[WEBNET_SNAPSHOT_LEN];
	WebNet_JsTrace(g_netFrame, v, WebNet_Snapshot(v));
}
