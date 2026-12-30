# Online audit: "1 player = humans" and "driver 0 = me" in the engine

Online, every client runs the engine in 1-player mode (`numPlyrCurrGame == 1`, one view) while
2–8 humans race (drivers `0..n-1`, same IDs everywhere, the local one is any of them). The engine
assumes in 1P that (a) `numPlyrCurrGame` is the number of humans and (b) `drivers[0]` /
`gamepad[0]` / the first `PLAYER` thread is "the" player. This file lists every place where that
matters, what we did about it, and what is left.

- Audited on 2026-12-11 against upstream `8701b4e89`, humans 5 to 8 on 2026-12-15. Last recheck: 2026-12-28 against
  `ca5d8570c`. The updates in between brought no new site to fix (renames, moved lines, dropped register hints).
- Sites are given as file and function, never as line numbers: those move at every update. The paths are under
  `upstream/game/`.
- Searched: `numPlyrCurrGame`, `numPlyrNextGame`, `drivers[0]`, `threadBuckets[PLAYER]`,
  `DYNAMIC_PLAYER`, `gamepad[0]`, `AnyPlayerTap` / `buttonTapPerPlayer`, the view arrays `pushBuffer[` / `cameraDC[`
  (patch 010) in `upstream/game` (same pattern as `scripts/upstream-check.sh`).
  Skipped: menus (230), adventure hub (232), cutscenes/podium (233), and code reachable only in
  adventure, battle, time trial, relic, crystal challenge.
- View-indexed arrays (`pushBuffer[]`, `cameraDC[]`) are handled by patch 010 (`CTR_DRIVER_VIEW`,
  `CTR_DRIVER_CAMERA`, `src/web_view.h`) and are not listed here.

Categories, most important first:
- **SIM-LOCAL**: the simulation reads something that differs per client (local view, local pad,
  "my driver"). These are desync bugs.
- **SIM-HUMANS**: the simulation uses `numPlyrCurrGame` / driver 0 as "the humans". Deterministic
  (same on every client) but the rules are wrong with several humans.
- **UI-LOCAL**: display, HUD, sound or results showing driver 0 instead of the local driver.

Status: ✅ fixed · ⏳ open · ⚠️ rule to respect (no code fix).

## SIM-LOCAL (4)

| # | Site | Problem | Status |
|---|------|---------|--------|
| 1 | `231/RB_Follower.c` `RB_Follower_Init`, from `Vehicle/VehPickupItem.c` `VehPickupItem_ShootNow` | Mine "follower" only created if the dropper's camera is not reversed. The flag is set by `CAM.c` `CAM_FollowDriver_Normal` from the pad, only on a camera that ticks, so it differs between the owner and the others → thread/instance pools diverge. | ✅ patch 011 `CTR_DRIVER_LOOKS_BACK` reads the look-back button from the (lockstep) pad. |
| 2 | `RECTMENU.c` `RECTMENU_ProcessInput` | `RngDeadCoed(&advRng)` every frame a menu shows. `advRng` is also simulation (`VehPickupItem_PotionThrow`, bot paths/accel in `BOTS.c` `BOTS_Adv_AdjustDifficulty`). A menu shown on one client only desyncs the next potion. | ✅ patch 011 `CTR_MENU_RNG`: online, menus use their own RNG. |
| 3 | `MAIN/MainFrame.c` `MainFrame_GameLogic`: auto-pause (`connectedPads`, `MainFrame_HaveAllPads`) | Reads local hardware (`ptrControllerPacket`): a missing pad pauses one client only (and feeds #2). | ✅ patch 011 `CTR_PAD_AUTO_PAUSE`: never online. |
| 4 | Simulation inside the render path | `MAIN/MainFrame_RenderFrame.c` `MainFrame_RenderFrame`: `PickupBots_Update`, `PlayLevel_UpdateLapStats` only when `g_loadingStage == LOAD_IDLE`. `UI/UI_RenderFrame.c` `UI_RenderFrame_Racing` (only with `HUD_FLAG_RACE_HUD`, not at end of race): the HUD loop credits Wumpa (`RB_Player_ModifyWumpa`) and the landing boost (`UI_JumpMeter_Update` → `VehFire_Increment`). | ✅ for the HUD part: the HUD loop only runs for the local kart online, `WebNet_HudSimulationForOthers` (`src/web_online.c`) does the same for the other humans. ⚠️ Rule: every client must render exactly once per simulation frame with the same `hudFlags` and loading stage; never skip or gate `RenderFrame` on per-client state online. |

Checked and fine: missile lock-on view matrix (patch 010), `pushBuffer[driverID].rect` for missile
bounds; in 1P `DecalMP` is not written so `pushBuffer[1..3]` stay identical; RNG calls outside the
race are gated by player count (`UI/UI_VsQuip.c` `UI_VsQuipAssignAll`) or run on all clients (`MainGameEnd`).

## SIM-HUMANS (8)

| # | Site | Problem | Status |
|---|------|---------|--------|
| 1 | `Vehicle/VehPhysGeneral.c` `VehPhysGeneral_SetHeldItem`: item odds | `mode = numPlyrCurrGame + numBotsNextGame` = 1 + (8-n), not 8: n=2 → invalid set, uniform random item; n=3/4 → wrong tables (battle/boss sets for last ranks). | ✅ patch 011 `CTR_NUM_HUMANS`. |
| 2 | `PlayLevel.c` `PlayLevel_UpdateLapStats`: end of race | 1P rule: race ends for all when the first human finishes, others blasted. | ✅ patch 011 `CTR_NUM_HUMANS` + `CTR_HUMANS_TO_FINISH` (connected humans, 60 s timeout), see `WebHumans_ToFinish` in `src/web_humans.c`. |
| 3 | `PickupBots.c` `PickupBots_UpdateArcade` | Bot ahead only shoots back at `drivers[0..numPlyrCurrGame-1]` = driver 0. | ✅ patch 011 `CTR_NUM_HUMANS`. (Its early return only happens when there are no humans: fine.) |
| 4 | `BOTS.c` `BOTS_ThTick_Drive`: rubber band | Bot difficulty rank discounts driver 0 (and 1 in 2P) only. | ✅ patch 011 `CTR_BOT_RANK` discounts the other humans. |
| 5 | Pause and end menus: `MainFrame_GameLogic` (START on `gamepad[0]`), `RECTMENU.c` `RECTMENU_CollectInput` / `RECTMENU_ProcessInput` (`numListen = numPlyrNextGame`), `222.c` `AA_EndEvent_DrawMenu` / `AA_EndEvent_DisplayTime` (`AnyPlayerTap`, Retry/Quit) | Only driver 0's pad opens or drives them; pause stops everyone. | ✅ Pause: START is stripped from every lockstep pad online (`WebNet_InstallPads`), the page shows its own menu instead (Resume / Quit race, the race goes on). End menu: kept closed online (`WebNet_EndOfRace`, `src/web_lockstep.c`), automatic return to the room. |
| 6 | `BOTS.c` `BOTS_Adv_AdjustDifficulty`: starting grid | `numPlyrCurrGame == 1` keeps the 1P spawn order: humans 1..n-1 take bot slots. | ✅ patch 011 `CTR_NUM_HUMANS` (VS 2P / 3P-4P tables). In arcade the same function then copies `arcade_1` (identity order) over it anyway: humans take grid slots `0..n-1`, right up to 8. |
| 7 | `Vehicle/VehBirth.c` `VehBirth_TeleportSelf`: invisibility cheat | Applies to `driverID < numPlyrCurrGame` = driver 0. | Won't fix: the invisibility cheat is not offered (user's choice, not fun in multiplayer). The other cheats are offered and apply to every kart. |
| 8 | `MAIN/MainGameEnd.c` `MainGameEnd_Initialize`: VS cup points | `standingsPoints` counted for driver 0 only. | ✅ Not used: online cups are run by the room (the server counts the points from the finish order the host's page reports, `WebNet_SendResult` in `src/web_lockstep.c`), the engine's cup mode stays off. |

## UI-LOCAL (18)

| # | Site | Problem | Status |
|---|------|---------|--------|
| 1 | `UI/UI_RenderFrame.c` `UI_RenderFrame_Racing`: HUD loop | Walks every PLAYER thread with the 1P HUD layout table: local HUD right only if local = driver 0, other humans read past the table. | ✅ patch 008 `WebNet_HudThread` (starts at the local driver) + loop limited to local views. |
| 2 | `UI/UI_RenderFrame.c` `UI_RenderFrame_Racing`: race clock | `drivers[0]`. | ✅ patch 011 `CTR_VIEW_DRIVER_ID`. |
| 3 | `UI_RenderFrame_Racing`: Triangle toggles map/speedometer | `gamepad[0]`. | ✅ patch 011. |
| 4 | `UI_RenderFrame_Racing`: wrong way | Voice/text state set if any human drives the wrong way. | ✅ via #1: the HUD loop only covers the local kart. |
| 5 | `UI_RenderFrame_Racing`: item roulette sound stop | Checks `drivers[0..numPlyr-1]`. | ✅ patch 011 `CTR_VIEW_DRIVER_ID`. |
| 6 | `UI/UI_Instance.c` `UI_INSTANCE_BirthWithThread`: HUD 3D instances (big rank number, fruit) | Created for every PLAYER thread. | ✅ patch 011 `CTR_VIEWED_HUMAN_FIRST/NEXT`. |
| 7 | `222.c` `AA_EndEvent_DisplayTime`, `AA_EndEvent_DrawMenu`: arcade results | Time, big number, fruit from `drivers[0]`; `numIconsEOR = 1 + bots`. | ✅ patch 011 (`CTR_VIEW_DRIVER_ID`, `CTR_NUM_HUMANS`; also the icon count). |
| 8 | `UI/UI_Rank.c` `UI_DrawRankedDrivers`: track progress icons | Loop `< numPlyr + numBots`: last n-1 drivers missing. | ✅ patch 011 `CTR_NUM_HUMANS`. |
| 9 | `PlayLevel_UpdateLapStats`: result lap times | `gGT->lapTime[]` overwritten by every human. | ✅ patch 011: only the local human's laps. |
| 10 | `PlayLevel_UpdateLapStats`: "passed" voice line, lap sound; `HOWL/HOWL_AudioState.c` `Audio_Update1`: final lap music, win / lose jingle | `drivers[0]`, or the leading human: its laps and its finish played on every client, whose voice lines then stopped. | ✅ patch 011 `CTR_VIEW_DRIVER_ID`; patch 018: the local human. |
| 11 | `PickupBots_UpdateArcade`: bot-attack voice line | Plays when the target is any human (meant for "me"). | ✅ patch 011: `PickupBots_PlayVoice` only for this client's human (`#ifdef CTR_WEB`). |
| 12 | Engine and kart sounds gated on `DYNAMIC_PLAYER`: `HOWL/HOWL_Engine.c` `EngineSound_Player` via `VehPhysProc_Driving_Audio` and `BOTS_ThTick_Drive`; `VehFire_Increment`, `VehTurbo_ThTick`, `VehPhysForce_TranslateMatrix`, `BOTS_ThTick_Drive`, `BOTS_ChangeState` | Every human's engine/turbo/squish/jump plays as the local one; other humans not in the positional engine channels. | ✅ patch 011 `CTR_IS_LOCAL_HUMAN`, `CTR_ENGINE_SOUND_FIRST/NEXT`. ✅ also patch 011: ground, wall and skid sounds (`VehEmitter_DriverMain`), kart crash (`VehPhysCrash_AnyTwoCars`), bot-mode jump (`BOTS_ThTick_Drive`) (sounds only: `audioRNG` is never read by the simulation). The ghost tape part of `VehFire_Increment` is time trial only. ✅ Rumble: patch 011 `CTR_RUMBLE_PAD` (local human = pad 0, others = a slot never played), pad 0's motors sent to the page every frame (`WebRace_JsRumble`, `web/src/engine/pads.ts` `rumble`); the vibration option bits of `gameMode1` (per client, in the snapshot) are never set: patch 017 removes the option. |
| 18 | Sounds of one kart played without a position (`OtherFX_Play*`, `Voiceline_RequestPlay`), ~40 sites in `Vehicle/`, `COLL/`, `231/`, `BOTS.c`, `UI/` | Falls, jumps, hits, items and voices of the other humans at full volume, wherever they are. | ✅ patch 018 `CTR_IS_LOCAL_DRIVER`: local human only; `CTR_IS_REMOTE_HUMAN`: `PlaySound3D` instead for shield, invisibility and track hazards. Only the sound line is guarded, never the state beside it. Never `PlaySound3D` in `COLL/`: it changes the GTE matrix the collisions still use, on some clients only. Kept global: clock, traffic lights. |
| 13 | `HOWL/HOWL_Music.c` `Music_AsyncParseBanks`: voice banks; `HOWL/HOWL_AudioState.c` `Audio_SetMaskSong`: mask music; `HOWL/HOWL_Voiceline.c` `Voiceline_Update`: wrong-way XA | Only character 0's voice bank loaded; mask music and Aku/Uka voice follow `drivers[0]`. | ✅ mask music and wrong-way XA (patch 011). ⏳ Voice banks: only the first `numPlyrCurrGame` characters' banks are loaded (sound memory budget), other humans' voice lines may be missing (8-human races with all 16 characters are possible since patch 013): listen for it in real online races. |
| 14 | `MAIN/MainVisibility.c` `MainFrame_VisMemFullFrame`: view-0 visibility fallback | Uses `drivers[0]->underDriver`: wrong culling. | ✅ patch 011 `CTR_VIEW_DRIVER_ID`. |
| 15 | `VehBirth_NonGhost` + `RenderBucket/RenderBucket_NativeQueue.c` `RenderBucket_ApplyOwnerPushBufferGate`: own-kart gate | Driver ID compared with view index. | ✅ patch 011 (`CTR_DRIVER_HAS_VIEW`, `CTR_DRIVER_VIEW_INDEX`). |
| 16 | `231/RB_Follower.c` `RB_Follower_ProcessBucket`: follower visibility | Hidden in view i unless `driverID == i`. | ✅ patch 011. |
| 17 | `231/RB_Bubbles.c` `RB_Bubbles_RoosTubes`: Roo's Tubes bubbles | Spawn around `drivers[0]`. Deterministic, cosmetic. | Won't fix: they are particles, a shared pool (`JitPools.particle`) that is part of the simulation state; following the local driver would make pools differ between clients. |

Also found outside this audit: terrain sounds on some tracks followed driver 0
(`HOWL/HOWL_LevelAudio.c` `Level_AmbientSound`): ✅ patch 011 `CTR_VIEW_DRIVER_ID`.

## Up to 8 humans: tables sized for 4 players (audit 2026-12-15)

Second audit (3 agents, whole `game/` + `include/`), for humans with driver IDs 4..7 and 5..8 humans:
arrays sized 4 (or 2×7 lap slots) indexed by a driverID, loops over the `PLAYER` bucket, and code that
needs a bot. Retail never had a human above driver 3 (2 in arcade), so these were never reached.

| # | Where | Problem | Status |
|---|---|---|---|
| 1 | `UI/UI_Reward.c` `UI_SaveLapTime`: lap time digits (`s32[14]` = 2 players × 7 laps), written by `PlayLevel_UpdateLapStats` (every human) and `UI/UI_Clock.c` `UI_DrawRaceClock` (local human) | Indexed `driverID*7 + lap`: **out of bounds from driver 2** (already with 3–4 humans before 0.5); the HUD write differed per client (possible desync or crash). | ✅ patch 010: only views write, at their view index (`CTR_DRIVER_HAS_VIEW`, `CTR_DRIVER_VIEW_INDEX`). |
| 2 | `PlayLevel_UpdateLapStats`: `finalLapTextTimer[4]` | Written for every human reaching its last lap: out of bounds for drivers 4..7; banner drawn in `pushBuffer[driverID]` (local human ≠ 0 never saw it). | ✅ patch 010: view index. |
| 3 | `UI/UI_TrackerSelf.c` `UI_TrackerSelf`: `trackerTimer/Dist/Type[4]` | Indexed by the local driverID: out of bounds for 4..7 on that client only. | ✅ patch 010: view index (also `typeSlot` and `UITracker_TimerSlot`, fixed in 0.16). |
| 4 | `MainFrame_GameLogic`: clock item blur | `pushBuffer++` per `PLAYER` thread: reads past `pushBuffer[4]` from the 5th human (render only); blur of human k drawn on view k. | ✅ patch 010 `CTR_DRIVER_BLUR`: only the local human's blur, on view 0. Counters (simulation) untouched. |
| 5 | `VehPickupItem_MissileGetTargetDriver`: missile target on screen | Bounds read `pushBuffer[driverID].rect`: drivers 4..7 read `DecalMP` bytes, driver 5 skipped (retail quirk, bots too): humans 4..7 never locked a target. | ✅ patch 010 `CTR_MISSILE_VIEW`: online humans use view 1 (a 1P view nobody touches online). Bots keep retail behaviour. |
| 6 | Bots read their driver's pad (`VehPickupItem_ShootNow`, bomb backward / potion forward) | Slots `n..3` held this machine's extra pads (a second pad plugged in): **desync**. | ✅ `WebNet_InstallPads` sets pads `n..7` neutral. |
| 7 | `numBotsNextGame == 0` with 8 humans: `MainInit_Drivers`, `BOTS_UpdateGlobals`, `EngineSound_NearestAIs`, `PickupBots_Update` | No AI engine channels (other humans silent); a human handed to the AI would never use items. | ✅ patch 011 `CTR_NUM_OTHER_KARTS` (bots + other humans). |
| 8 | Engine sound channel `engineID*4 + driverID`: `EngineSound_Player`, `VehBirth_EngineAudio_AllPlayers`, `VehStuckProc_Warp_Init` | Assumes players 0..3: IDs 4..7 alias other classes or the AI channels `0x10/0x11`; one channel started per human, only the local one updated. | ✅ patch 011 `CTR_ENGINE_SOUND_SLOT` (local human = 0), init only for the local human. |
| 9 | `VehBirth_Player`: `battleSetup.teamOfEachPlayer[4]` | Read for humans 4..7: next field's bytes (0). `teamID` only matters in battle. | ⏳ harmless (battle is not offered online). |
| 10 | Rumble: `GAMEPAD.c` `GAMEPAD_ShockFreq`, `GAMEPAD_ShockForce1/2`, `GAMEPAD_JogCon1/2` | `gamepad[driverID]`; `P1_VIBRATE << driverID` reads other `gameMode1` bits for 4..7. | ✅ Shock functions: patch 011 `CTR_RUMBLE_PAD` (UI-LOCAL 12). JogCon ones left: the page never reports a JogCon and nothing else reads their fields. |
| 11 | Fewer than 8 karts (bots chosen in the lobby): `MainInit_Drivers`, item odds `VehPhysGeneral_SetHeldItem` (no table for 1 or 7), rank numbers `UI_DrawRankedDrivers`; solo cup `UI_CupStandings_PublishRanks` (stale places) | Always 8 karts; random items; empty ranks shown; wrong podium. Other loops over `drivers[8]` / `driversInRaceOrder[8]` skip empty places. | ✅ patch 019 (`WebRace_KartCount`), `cupPositionPerPlayer` reset in `WebRace_StartRace`. |

Checked OK: `GamepadSystem.gamepad[8]`, `g_characterIDs[8]`, `kartSpawnOrderArray[8]` and the other
per-driver `[8]` arrays; JitPools do not depend on the number of humans (8 karts take the 8 large
stacks, as in 1P); per-view arrays loop over `numPlyrCurrGame` (1); `standingsPoints[4*3]` is VS only
(a cup fix must not index it with drivers 4..7); `src/` arrays hold 8 drivers (`g_netHumans` clamped).

## Checked OK (harmless, deterministic, or per-view rendering)

`BOTS.c` (`BOTS_ThTick_Drive`, `bestHumanRank` in `BOTS_UpdateGlobals`), `231/RB_Crate.c`, `RB_Fruit.c`, `RB_Crystal.c`,
`RB_CtrLetter.c`, `RB_Teeth.c`, `RB_Seal.c`, `RB_Armadillo.c`, `RB_Fireball.c`, `RB_Orca.c`,
`RB_Spider.c`, `RB_Plant.c`, `RB_Blowup.c`, `RB_Burst.c`, `RB_MaskShieldCloud.c`, `RB_Banner.c`,
`RB_Potion.c`, `RB_Warpball.c`, `RB_MovingExplosive.c`, `RB_FlameJet.c`, `RB_Instance.c`,
`RB_GenericMine.c` (crystal challenge), `RB_Player.c` (battle), `Vehicle/VehStuckProc.c`
(`VehStuckProc_MaskGrab_SearchBsp`, `VehStuckProc_MaskGrab_FindDestPos`), `VehPhysProc.c`
(`VehPhysProc_Driving_PhysLinear`), `VehPickupItem.c` (`VehPickupItem_ShootNow`), `VehEmitter.c` (particles),
`VehPhysForce.c` (`VehPhysForce_TranslateMatrix_UpdateWake`), `VehGroundShadow.c`, `VehBirth.c`
(`VehBirth_TeleportSelf`, `VehBirth_EngineAudio_AllPlayers`), `COLL/COLL_FixedPlayer.c`,
`COLL/COLL_MovedPlayerSearch.c`, `CAM.c`, `INSTANCE.c`, `Vector.c`, `DotLights.c`, `DropRain.c`,
`PushBuffer.c`, `DecalMP.c`, `MAIN/MainInit*.c`, `MAIN/MainFrame_ResetDB.c`, `MAIN/MainDB.c`,
`LOAD/LOAD_TenStages.c`, `LOAD/LOAD_Overlays.c`, `CTR/CTR_RenderLists.c`,
`UI/UI_RaceEndClock.c` (`UI_RaceEnd_GetDriverClock`, called from `MainGameEnd.c` and `BOTS_Driver_Convert`),
`RenderLevel/DrawLevel_NativeFullDynamic.c` (rendering, 1 = one view), `GAMEPAD_ProcessAnyoneVars` (debug pad
written into `gamepad[0]`, `CTR_INTERNAL` only: not in the web build).

Time trial / adventure only, skipped: `GhostTape.c`, `Vehicle/VehTalkMask.c`,
`MAIN/MainFrame_Services.c` (`MainFrame_RequestMaskHint`), `MAIN/MainStats.c` (`MainStats_RestartRaceCountLoss`),
`221.c`, `223.c`, `224.c`, `225.c`, `UI/UI_CupStandings.c`, `UI/UI_VsWait.c`, `UI/UI_VsQuip.c`, `UI/UI_LimitClock.c`.

## Local input outside the pads (rechecked 2026-12-28, upstream `ca5d8570c`)

Anything a player does on their own machine that the engine sees without going through the lockstep pads.
Searched in `upstream/platform`: `SDL_SCANCODE_*`, `SDL_EVENT_WINDOW*`, `SDL_GetKeyboardState`, `SDL_GetMouse`.

| Site | Problem | Status |
|------|---------|--------|
| `platform/native_platform.c` `Platform_HandleKey`: developer keys (`CTR_INTERNAL`): F5 save / F8 load state, F9/F10 replay, F7 VRAM dump, F12 screenshot, F1-F3 render modes | F8 loads a state on one client only: instant desync. | ✅ the web build no longer defines `CTR_INTERNAL` (`src/CMakeLists.txt`); `tests/smoke-web.mjs` presses F1 and F8 (`[test] debug keys off`). |
| `Platform_PollHostEvents`: F4 / F6 give the keyboard / the gamepad to the next player. Not behind `CTR_INTERNAL` since `ca5d8570c` | They only change which slot SDL's keyboard and pads fill. | OK: `WebInput_ApplyPads` (patch 009, `src/web_input.c`) empties the SDL key table and fills the slots from the page's pads every frame. |
| `Platform_PollHostEvents`: F11 / Alt+Enter fullscreen, window resize | Display only. | OK |
| `native_platform.c` `NikoGetEnterKey` (raw Return key) | Read by `SubmitName_DrawMenu` (high-score name entry) and `CS_Garage_MenuProc` (adventure garage): never in an online race. | OK |
| `Platform_PollHostEvents`: window close → `exit(0)` | Ends this client: the socket closes and it leaves the room (an engine crash: `Module.onAbort` and the `error` listeners of `web/src/engine/module.ts`), the others go on (its kart becomes a bot). | OK |
| Page: pads read only by the focused page (`web/src/engine/pads.ts`), the online menu and a hidden tab send neutral inputs | Through the lockstep pads, same on every client. | OK |
| `platform/native_input.c` SDL keyboard mapping (`s_keyboardMapping`) | Replaced: the page reads the keyboard into the first pad (`web/src/engine/pads.ts`, driving / menu layouts switched by `WebRace_MenuOpen()` or the page's menu), the SDL table is emptied in `WebInput_ApplyPads`. The menu layout only depends on local state but only changes the local pad, which goes through the lockstep like any input. | OK |

## Desync fixes found by tests (not from this audit)

- Pad "previous frame" buttons came from the local pad: taps differed, items fired on one client only
  (`WebNet_InstallPads` rebuilds held/tapped from lockstep pads).
- Missile targeting used the human's camera (patch 010).
- Found by reading (2026-12-30): missile targeting also used the projection the renderer left in the GTE
  (`VehPickupItem_MissileGetTargetDriver`). The end of race camera zooms on the client whose human has finished, bots'
  missiles included: patch 010 sets view 1's, which nobody changes.
- The HUD item roulette uses `rand()`: own seed online (`WebNet_HudThread` swaps the BIOS seed).
- Found by reading an upstream fix (2026-12-28), not by a test: pool items keep the bytes of earlier races, and
  `RB_Snowball_LInB` reads its old `pointIndex` (snowball / barrel phase). `WebNet_BeforeDriverBirth` zeroes the pools.
  Since then the trace (`WebNet_Snapshot`, `src/web_trace.c`) counts each pool's free items (threads, stacks, particles
  and oscillators are never in a taken list) and hashes the positions of the track's own objects (`obstacles`).
- Triangle skipping the start fly-in only on the local camera (`CTR_FLYIN_SKIP`: no skip online).

## After an upstream update

Upstream refactors `game/` often. A failing patch is loud, but new code using the old assumptions is
silent. After each update:

1. Read the upstream diff (`docs/upstream-update.md`, step 3): the searches only find the patterns they know.
2. `scripts/upstream-check.sh` runs the searches above at the pin and at the target and prints the new lines.
3. Classify new hits the same way; fix SIM-LOCAL first (hook macro in `include/common.h` + `src/web_humans.h`).
4. Run `TEST=net-web scripts/smoke-web.sh 40` (desync hash + `?trace`), then update the "Last recheck" line above. Add an
   entry only for a new site, or when a status changes: no paragraph per update.
