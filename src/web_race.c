#pragma once // included by MainMain.c, MainRaceTrack.c, MainInit_Drivers.c and LOAD_Assets.c (patches 005, 006, 008, 013)
// Race-only mode: every load that is not a race loads the main menu level, which runs behind the lobby until the page
// starts a race. Part of the game's unity TU: the web_*.c files below are not standalone.
#include <emscripten.h>
#include "web_icons.c"

EM_JS(void, WebRace_JsShowLobby, (void), { Module.ctrLobby(); });
internal void WebRace_MenuFrame(struct GamepadSystem *gs);
internal void WebRace_ApplyVolume(void);

// in this order: each uses what the ones before it define
#include "web_net.c"
#include "web_view.c"
#include "web_humans.c"
#include "web_online.c"
#include "web_trace.c"
#include "web_lockstep.c"
#include "web_lobby.c"
