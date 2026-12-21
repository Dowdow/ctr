# Online audit: "1 player = humans" and "driver 0 = me" in the engine

Online, every client runs the engine in 1-player mode (`numPlyrCurrGame == 1`, one view) while
2–8 humans race (drivers `0..n-1`, same IDs everywhere, the local one is any of them). The engine
assumes in 1P that (a) `numPlyrCurrGame` is the number of humans and (b) `drivers[0]` /
`gamepad[0]` / the first `PLAYER` thread is "the" player. This file lists every place where that
matters, what we did about it, and what is left.

- Audit done on 2026-12-11 against upstream `8701b4e89` (2026-12-08); statuses checked against
  patches 008–011 and `src/` on 2026-12-15 (release 0.2.0). Line numbers are upstream's at that commit.
- Rechecked on 2026-12-15 against upstream `654b71bd6` (47 commits later, see `docs/upstream-update.md`):
  same hits apart from renames, no new site. Files and line numbers may have moved: search by function name.
  Same day: local input outside the pads (developer keys, window events), see its section below.
- Rechecked on 2026-12-18 against upstream `3e2c68d27` (31 commits later): 646 hits before and after, the only
  changed lines lost a register hint (`BOTS.c` demo camera, `threadBuckets[PLAYER].thread`), same code, no new site.
- Rechecked on 2026-12-21 against upstream `abdb2a06b` (7 commits after `3e2c68d27`): new hits are the old ones
  rewritten (`frameTracker` → `GAME_TRACKER`, register hints dropped, `LOAD_OvrLOD` simplified), no new site.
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
| 1 | `231/RB_Follower.c:96` (`RB_Follower_Init`, from `VehPickupItem.c:1311/1501`) | Mine "follower" only created if the dropper's camera is not reversed. The flag is set by `CAM.c:674` from the pad, only on a camera that ticks, so it differs between the owner and the others → thread/instance pools diverge. | ✅ patch 011 `CTR_DRIVER_LOOKS_BACK` reads the look-back button from the (lockstep) pad. |
| 2 | `RECTMENU.c:603` `RECTMENU_ProcessInput` | `RngDeadCoed(&advRng)` every frame a menu shows. `advRng` is also simulation (potion throw `VehPickupItem.c:585`, bot paths/accel `BOTS.c:1752-1813`). A menu shown on one client only desyncs the next potion. | ✅ patch 011 `CTR_MENU_RNG`: online, menus use their own RNG. |
| 3 | `MAIN/MainFrame.c:466` auto-pause (`connectedPads`, `MainFrame_HaveAllPads`) | Reads local hardware (`ptrControllerPacket`): a missing pad pauses one client only (and feeds #2). | ✅ patch 011 `CTR_PAD_AUTO_PAUSE`: never online. |
| 4 | Simulation inside the render path | `MainFrame_RenderFrame.c:1219-1230`: `PickupBots_Update`, `PlayLevel_UpdateLapStats` only when `g_loadingStage == LOAD_IDLE`. `UI/UI_RenderFrame.c` (only with `HUD_FLAG_RACE_HUD`, not at end of race): the HUD loop credits Wumpa (`RB_Player_ModifyWumpa`, ~l.380) and the landing boost (`UI_JumpMeter_Update` → `VehFire_Increment`). | ✅ for the HUD part: the HUD loop only runs for the local kart online, `WebNet_HudSimulationForOthers` (`src/web_online.c`) does the same for the other humans. ⚠️ Rule: every client must render exactly once per simulation frame with the same `hudFlags` and loading stage; never skip or gate `RenderFrame` on per-client state online. |

Checked and fine: missile lock-on view matrix (patch 010), `pushBuffer[driverID].rect` for missile
bounds; in 1P `DecalMP` is not written so `pushBuffer[1..3]` stay identical; RNG calls outside the
race are gated by player count (`UI_VsQuip.c:209`) or run on all clients (`MainGameEnd`).

## SIM-HUMANS (8)

| # | Site | Problem | Status |
|---|------|---------|--------|
| 1 | `Vehicle/VehPhysGeneral.c:1777` item odds | `mode = numPlyrCurrGame + numBotsNextGame` = 1 + (8-n), not 8: n=2 → invalid set, uniform random item; n=3/4 → wrong tables (battle/boss sets for last ranks). | ✅ patch 011 `CTR_NUM_HUMANS`. |
| 2 | `PlayLevel.c:405-417` end of race | 1P rule: race ends for all when the first human finishes, others blasted (l.440-470). | ✅ patch 011 `CTR_NUM_HUMANS` + `CTR_HUMANS_TO_FINISH` (connected humans, 60 s timeout), end handled in `src/web_humans.c`. |
| 3 | `PickupBots.c:292` `PickupBots_UpdateArcade` | Bot ahead only shoots back at `drivers[0..numPlyrCurrGame-1]` = driver 0. | ✅ patch 011 `CTR_NUM_HUMANS`. (`PickupBots.c:108` only returns when there are no humans: fine.) |
| 4 | `BOTS.c:2882-2887` rubber band | Bot difficulty rank discounts driver 0 (and 1 in 2P) only. | ✅ patch 011 `CTR_BOT_RANK` discounts the other humans. |
| 5 | Pause and end menus: `MAIN/MainFrame.c:461-469` (START on `gamepad[0]`), `RECTMENU.c:586/619` (`numListen = numPlyrNextGame`), `222.c:479/540/643/712` (`AnyPlayerTap`, Retry/Quit) | Only driver 0's pad opens or drives them; pause stops everyone. | ✅ Pause: START is stripped from every lockstep pad online, the page shows its own menu instead (Resume / Quit race, the race goes on). End menu: kept closed online (`src/web_lockstep.c`, `ptrActiveMenu = NULL`), automatic return to the room. |
| 6 | `BOTS.c:1711-1718` starting grid | `numPlyrCurrGame == 1` keeps the 1P spawn order: humans 1..n-1 take bot slots. | ✅ patch 011 `CTR_NUM_HUMANS` (VS 2P / 3P-4P tables). In arcade `BOTS.c:1738` then copies `arcade_1` (identity order) over it anyway: humans take grid slots `0..n-1`, right up to 8. |
| 7 | `Vehicle/VehBirth.c:749` invisibility cheat | Applies to `driverID < numPlyrCurrGame` = driver 0. | Won't fix: the invisibility cheat is not offered (user's choice, not fun in multiplayer). The other cheats are offered and apply to every kart. |
| 8 | `MAIN/MainGameEnd.c:316-332` VS cup points | `standingsPoints` counted for driver 0 only. | ✅ Not used: online cups are run by the room (the server counts the points from the finish order the host's page reports, `WebNet_JsResult` in `src/web_lockstep.c`), the engine's cup mode stays off. |

## UI-LOCAL (17)

| # | Site | Problem | Status |
|---|------|---------|--------|
| 1 | `UI/UI_RenderFrame.c:276-690` HUD loop | Walks every PLAYER thread with the 1P HUD layout table: local HUD right only if local = driver 0, other humans read past the table. | ✅ patch 008 `WebNet_HudThread` (starts at the local driver) + loop limited to local views. |
| 2 | `UI/UI_RenderFrame.c:709` race clock | `drivers[0]`. | ✅ patch 011 `CTR_VIEW_DRIVER_ID`. |
| 3 | `UI/UI_RenderFrame.c:238` Triangle toggles map/speedometer | `gamepad[0]`. | ✅ patch 011. |
| 4 | `UI/UI_RenderFrame.c:689-699` wrong way | Voice/text state set if any human drives the wrong way. | ✅ via #1: the HUD loop only covers the local kart. |
| 5 | `UI/UI_RenderFrame.c:918-982` item roulette sound stop | Checks `drivers[0..numPlyr-1]`. | ✅ patch 011 `CTR_VIEW_DRIVER_ID`. |
| 6 | `UI/UI_Instance.c:77/88` HUD 3D instances (big rank number, fruit) | Created for every PLAYER thread. | ✅ patch 011 `CTR_VIEWED_HUMAN_FIRST/NEXT`. |
| 7 | `222.c:97/338/721` arcade results | Time, big number, fruit from `drivers[0]`; `numIconsEOR = 1 + bots`. | ✅ patch 011 (`CTR_VIEW_DRIVER_ID`, `CTR_NUM_HUMANS`; also the icon count at `222.c:364`). |
| 8 | `UI/UI_Rank.c:266/361` track progress icons | Loop `< numPlyr + numBots`: last n-1 drivers missing. | ✅ patch 011 `CTR_NUM_HUMANS`. |
| 9 | `PlayLevel.c:131-136` result lap times | `gGT->lapTime[]` overwritten by every human. | ✅ patch 011: only the local human's laps. |
| 10 | `PlayLevel.c:376-388` "passed" voice line | `drivers[0]` only. (`PlayLevel.c:145` final-lap sound follows the leading human: acceptable.) | ✅ patch 011 `CTR_VIEW_DRIVER_ID`. |
| 11 | `PickupBots.c:273-276` bot-attack voice line | Plays when the target is any human (meant for "me"). | ✅ patch 011: `PickupBots_PlayVoice` only for this client's human (`#ifdef CTR_WEB`). |
| 12 | Engine and kart sounds gated on `DYNAMIC_PLAYER`: `HOWL/HOWL_Engine.c:134` via `VehPhysProc.c:1634` and `BOTS.c:4540`; `VehFire.c:216/250`, `VehTurbo.c:322/417`, `VehPhysForce.c:2865`, `BOTS.c:3942/4647/4718` | Every human's engine/turbo/squish/jump plays as the local one; other humans not in the positional engine channels. | ✅ patch 011 `CTR_IS_LOCAL_HUMAN`, `CTR_ENGINE_SOUND_FIRST/NEXT`. ✅ also patch 011: ground/terrain sound `VehEmitter.c:3110`, wall `3310`, skid `3401`, kart crash `VehPhysCrash.c:542`, bot-mode jump `BOTS.c:3865` (sounds only: `audioRNG` is never read by the simulation). `VehFire.c:136` is time trial only (ghost tape). ⏳ Rumble (`VehFire.c:377`, `VehEmitter.c`, `VehPhysCrash.c`) still goes to the pad slot of each human's driver ID, not to the local pad: check whether rumble reaches pads at all on the web build before fixing. |
| 13 | `HOWL/HOWL_Music.c:253` voice banks; `HOWL/HOWL_AudioState.c:140` mask music; `HOWL/HOWL_Voiceline.c:676` wrong-way XA | Only character 0's voice bank loaded; mask music and Aku/Uka voice follow `drivers[0]`. | ✅ mask music and wrong-way XA (patch 011). ⏳ Voice banks: only the first `numPlyrCurrGame` characters' banks are loaded (sound memory budget), other humans' voice lines may be missing (8-human races with all 16 characters are possible since patch 013): listen for it in real online races. |
| 14 | `MAIN/MainVisibility.c:192-290` view-0 visibility fallback | Uses `drivers[0]->underDriver`: wrong culling. | ✅ patch 011 `CTR_VIEW_DRIVER_ID`. |
| 15 | `Vehicle/VehBirth.c:1049` + `RenderBucket/RenderBucket_NativeQueue.c` (`RenderBucket_ApplyOwnerPushBufferGate`) own-kart gate | Driver ID compared with view index. | ✅ patch 011 (`CTR_DRIVER_HAS_VIEW`, `CTR_DRIVER_VIEW_INDEX`). |
| 16 | `231/RB_Follower.c:23` follower visibility | Hidden in view i unless `driverID == i`. | ✅ patch 011. |
| 17 | `231/RB_Bubbles.c:48` Roo's Tubes bubbles | Spawn around `drivers[0]`. Deterministic, cosmetic. | Won't fix: they are particles, a shared pool (`JitPools.particle`) that is part of the simulation state; following the local driver would make pools differ between clients. |

Also found outside this audit: terrain sounds on some tracks followed driver 0
(`HOWL/HOWL_LevelAudio.c:380/425`): ✅ patch 011 `CTR_VIEW_DRIVER_ID`.

## Up to 8 humans: tables sized for 4 players (audit 2026-12-15)

Second audit (3 agents, whole `game/` + `include/`), for humans with driver IDs 4..7 and 5..8 humans:
arrays sized 4 (or 2×7 lap slots) indexed by a driverID, loops over the `PLAYER` bucket, and code that
needs a bot. Retail never had a human above driver 3 (2 in arcade), so these were never reached.

| # | Where | Problem | Status |
|---|---|---|---|
| 1 | `UI/UI_Reward.c:41` lap time digits (`s32[14]` = 2 players × 7 laps), written by `PlayLevel.c:133` (every human) and `UI/UI_Clock.c:387` (local human) | Indexed `driverID*7 + lap`: **out of bounds from driver 2** (already with 3–4 humans before 0.5); the HUD write differed per client (possible desync or crash). | ✅ patch 010: only views write, at their view index (`CTR_DRIVER_HAS_VIEW`, `CTR_DRIVER_VIEW_INDEX`). |
| 2 | `PlayLevel.c:157` `finalLapTextTimer[4]` | Written for every human reaching its last lap: out of bounds for drivers 4..7; banner drawn in `pushBuffer[driverID]` (local human ≠ 0 never saw it). | ✅ patch 010: view index. |
| 3 | `UI/UI_TrackerSelf.c` `trackerTimer/Dist/Type[4]` | Indexed by the local driverID: out of bounds for 4..7 on that client only. | ✅ patch 010: view index. |
| 4 | `MAIN/MainFrame.c:59-100` clock item blur | `pushBuffer++` per `PLAYER` thread: reads past `pushBuffer[4]` from the 5th human (render only); blur of human k drawn on view k. | ✅ patch 010 `CTR_DRIVER_BLUR`: only the local human's blur, on view 0. Counters (simulation) untouched. |
| 5 | `Vehicle/VehPickupItem.c:497-518` missile target on screen | Bounds read `pushBuffer[driverID].rect`: drivers 4..7 read `DecalMP` bytes, driver 5 skipped (retail quirk, bots too): humans 4..7 never locked a target. | ✅ patch 010 `CTR_MISSILE_VIEW`: online humans use view 1 (a 1P view nobody touches online). Bots keep retail behaviour. |
| 6 | Bots read their driver's pad (`VehPickupItem.c:856/1403`, bomb backward / potion forward) | Slots `n..3` held this machine's extra pads (a second pad plugged in): **desync**. | ✅ `WebNet_InstallRemotePads` sets pads `n..7` neutral. |
| 7 | `numBotsNextGame == 0` with 8 humans: `MainInit_Drivers.c:102`, `BOTS.c:1951`, `HOWL/HOWL_Engine.c:655`, `PickupBots.c:666` | No AI engine channels (other humans silent); a human handed to the AI would never use items. | ✅ patch 011 `CTR_NUM_OTHER_KARTS` (bots + other humans). |
| 8 | Engine sound channel `engineID*4 + driverID`: `HOWL/HOWL_Engine.c:134`, `Vehicle/VehBirth.c:926`, `Vehicle/VehStuckProc.c:2265` | Assumes players 0..3: IDs 4..7 alias other classes or the AI channels `0x10/0x11`; one channel started per human, only the local one updated. | ✅ patch 011 `CTR_ENGINE_SOUND_SLOT` (local human = 0), init only for the local human. |
| 9 | `Vehicle/VehBirth.c:1090` `battleSetup.teamOfEachPlayer[4]` | Read for humans 4..7: next field's bytes (0). `teamID` only matters in battle. | ⏳ harmless (battle is not offered online). |
| 10 | Rumble `GAMEPAD.c:1174-1298` | `gamepad[driverID]`; `P1_VIBRATE << driverID` reads other `gameMode1` bits for 4..7. | ⏳ with UI-LOCAL 12 (rumble). |

Checked OK: `GamepadSystem.gamepad[8]`, `g_characterIDs[8]`, `kartSpawnOrderArray[8]` and the other
per-driver `[8]` arrays; JitPools do not depend on the number of humans (8 karts take the 8 large
stacks, as in 1P); per-view arrays loop over `numPlyrCurrGame` (1); `standingsPoints[4*3]` is VS only
(a cup fix must not index it with drivers 4..7); `src/` arrays hold 8 drivers (`g_netHumans` clamped).

## Checked OK (harmless, deterministic, or per-view rendering)

`BOTS.c` (2615, 4557, `bestHumanRank` 1960-1990), `231/RB_Crate.c`, `RB_Fruit.c`, `RB_Crystal.c`,
`RB_CtrLetter.c`, `RB_Teeth.c`, `RB_Seal.c`, `RB_Armadillo.c`, `RB_Fireball.c`, `RB_Orca.c`,
`RB_Spider.c`, `RB_Plant.c`, `RB_Blowup.c`, `RB_Burst.c`, `RB_MaskShieldCloud.c`, `RB_Banner.c`,
`RB_Potion.c`, `RB_Warpball.c`, `RB_MovingExplosive.c`, `RB_FlameJet.c`, `RB_Instance.c`,
`RB_GenericMine.c` (crystal challenge), `RB_Player.c` (battle), `Vehicle/VehStuckProc.c` (85, 303),
`VehPhysProc.c` (406, 624), `VehPickupItem.c` (752, 1244, 1440), `VehEmitter.c` (particles),
`VehPhysForce.c:2684`, `VehGroundShadow.c`, `VehBirth.c` (276, 679, 922), `COLL/COLL_FixedPlayer.c`,
`COLL/COLL_MovedPlayerSearch.c`, `CAM.c`, `INSTANCE.c`, `Vector.c`, `DotLights.c`, `DropRain.c`,
`PushBuffer.c`, `DecalMP.c`, `MAIN/MainInit*.c`, `MAIN/MainFrame_ResetDB.c`, `MAIN/MainDB.c`,
`LOAD/LOAD_TenStages.c`, `LOAD/LOAD_Overlays.c`, `CTR/CTR_RenderLists.c`,
`UI/UI_RaceEndClock.c` (`UI_RaceEnd_GetDriverClock`, called from `MainGameEnd.c` and `BOTS_Driver_Convert`),
`GAMEPAD.c:1150-1166` (debug pad written into `gamepad[0]` before `WebNet_InstallRemotePads`
overwrites held and tapped buttons).

Time trial / adventure only, skipped: `GhostTape.c`, `Vehicle/VehTalkMask.c`,
`MAIN/MainFrame_Services.c:138`, `MAIN/MainStats.c:71`, `221.c`, `223.c`, `224.c`, `225.c`,
`UI/UI_CupStandings.c`, `UI/UI_VsWait.c`, `UI/UI_VsQuip.c`, `UI/UI_LimitClock.c`.

## Local input outside the pads (checked 2026-12-15, upstream `654b71bd6`)

Anything a player does on their own machine that the engine sees without going through the lockstep pads.
Searched in `upstream/platform`: `SDL_SCANCODE_*`, `SDL_EVENT_WINDOW*`, `SDL_GetKeyboardState`, `SDL_GetMouse`.

| Site | Problem | Status |
|------|---------|--------|
| `platform/native_platform.c:189-238` developer keys (`CTR_INTERNAL`): F5 save / F8 load state, F9/F10 replay, F7 VRAM dump, F12 screenshot, F1-F3 render modes; F4/F6 pad assignment (`:496-515`) | F8 loads a state on one client only: instant desync. | ✅ the web build no longer defines `CTR_INTERNAL` (`src/CMakeLists.txt`); `tests/smoke-web.mjs` presses F1 and F8 (`[test] debug keys off`). |
| `native_platform.c:465-481` F11 / Alt+Enter fullscreen, `:447` window resize | Display only. | OK |
| `native_platform.c:534` `NikoGetEnterKey` (raw Return key) | Read by `SubmitName.c:497` (high-score name entry) and `233/CS_Garage.c:491` (adventure garage): never in an online race. | OK |
| `native_platform.c:454` window close → `exit(0)` | Ends this client: the page's `Module.onAbort` / socket close make it leave the room, the others go on (its kart becomes a bot). | OK |
| Page: pads read only by the focused page (`web/pads.js`), the online menu and a hidden tab send neutral inputs | Through the lockstep pads, same on every client. | OK |
| `platform/native_input.c` SDL keyboard mapping (`s_keyboardMapping`) | Replaced: the page reads the keyboard into the first pad (`web/pads.js`, driving / menu layouts switched by `WebRace_MenuOpen()` or the page's menu), the SDL table is emptied in `WebInput_ApplyPads`. The menu layout only depends on local state but only changes the local pad, which goes through the lockstep like any input. | OK |

## Desync fixes found by tests (not from this audit)

- Pad "previous frame" buttons came from the local pad: taps differed, items fired on one client only
  (`WebNet_InstallRemotePads` rebuilds held/tapped from lockstep pads).
- Missile targeting used the human's camera (patch 010).
- The HUD item roulette uses `rand()`: own seed online (`WebNet_HudThread` swaps the BIOS seed).
- Triangle skipping the start fly-in only on the local camera (`CTR_FLYIN_SKIP`: no skip online).

## After an upstream update

Upstream refactors `game/` often. A failing patch is loud, but new code using the old assumptions is
silent. After each update:

1. `scripts/upstream-check.sh` runs the searches above at the pin and at the target and prints the new lines.
2. Classify new hits the same way; fix SIM-LOCAL first (hook macro in `include/common.h` + `src/web_humans.h`).
3. Run `TEST=net-web scripts/smoke-web.sh 40` (desync hash + `?trace`) and update the line numbers here.
