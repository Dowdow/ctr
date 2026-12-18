#pragma once // included by MainMain.c, MainRaceTrack.c, MainInit_Drivers.c and LOAD_Assets.c (patches 005, 006, 008, 013)
// Race-only mode (web): every load that is not a race (main menu, intro, cutscenes, adventure...) loads the main
// menu level instead, which runs behind the HTML lobby (its checkered flag and music, no player input), until the
// page starts the race picked there (WebRace_Start).
// Included into the game's unity TU by those patches (direct access to GAME_TRACKER and the enums).
#include <emscripten.h>
#include "web_icons.c" // lobby icons, read from the main menu level

// Show the lobby (web/lobby.js); the main menu keeps running behind it.
EM_JS(void, WebRace_JsShowLobby, (void), { Module.ctrLobby(); });
internal void WebRace_MenuFrame(struct GamepadSystem *gs); // below, called every frame by WebNet_InstallRemotePads
internal void WebRace_ApplyVolume(void);

// The rest, in this order (each part uses what the ones before it define):
#include "web_net.c"
#include "web_view.c"
#include "web_humans.c"
#include "web_online.c"
#include "web_trace.c"
#include "web_lockstep.c"
#include "web_lobby.c"
