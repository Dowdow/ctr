// Desync detection: the simulation snapshot, its hash every 30 frames, the ?trace snapshots.
// Part of src/web_race.c (included in this order into the game's unity TU): not a standalone file.

#define WEBNET_SNAPSHOT_LEN (18 + 8 * 17)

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
