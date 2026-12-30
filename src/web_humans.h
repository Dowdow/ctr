// Humans vs views (included by include/common.h, patch 011).
//
// Each client runs the engine in 1-player mode (numPlyrCurrGame = 1: one view), but online
// there are several humans, and the local one is not always driver 0. The engine uses
// numPlyrCurrGame as "number of humans" and drivers[0] / the human threads as "the player"
// in places; hook sites in game/ go through these macros instead. Offline they are the
// original expressions (defaults in include/common.h).
#pragma once

struct GameTracker;
struct Thread;
struct RngDeadCoedState;

static int WebHumans_Count(struct GameTracker *gt);
static int WebHumans_IsLocal(struct Thread *t);
static int WebHumans_LooksBack(struct GameTracker *gt, int driverID);
static struct Thread *WebHumans_ViewedFirst(struct GameTracker *gt);
static struct Thread *WebHumans_ViewedNext(struct Thread *t);
static struct Thread *WebHumans_SoundFirst(struct GameTracker *gt);
static struct Thread *WebHumans_SoundNext(struct GameTracker *gt, struct Thread *t);
static int WebHumans_BotRank(struct GameTracker *gt, int rank);
static int WebHumans_ToFinish(struct GameTracker *gt);
static int WebHumans_FlyInSkip(int tapped);
static struct RngDeadCoedState *WebHumans_MenuRng(struct RngDeadCoedState *rng);
static int WebHumans_EngineSlot(int driverID);
static int WebHumans_OtherKarts(struct GameTracker *gt);
static int WebHumans_RumblePad(int driverID);
static int WebNet_NumHumans(int localViews);

// number of human drivers (rules: item odds, bot targets, starting grid, results icons)
#define CTR_NUM_HUMANS(gt) WebHumans_Count(gt)
// a human thread whose sounds are this client's own (its kart has a view here)
#define CTR_IS_LOCAL_HUMAN(thread) WebHumans_IsLocal(thread)
// the driver holds the look-back button (simulation: must not depend on a camera that only ticks on its own client)
#define CTR_DRIVER_LOOKS_BACK(gt, driverID) WebHumans_LooksBack((gt), (driverID))
// karts heard through the 2 positional engine channels (bots, plus humans without a view here)
#define CTR_ENGINE_SOUND_FIRST(gt) WebHumans_SoundFirst(gt)
#define CTR_ENGINE_SOUND_NEXT(gt, thread) WebHumans_SoundNext((gt), (thread))
// humans who must finish before the race ends (arcade rule): online, those still connected, 0 once the time is up
#define CTR_HUMANS_TO_FINISH(gt) WebHumans_ToFinish(gt)
// skipping the start fly-in (Triangle) ends START_OF_RACE: only this client's camera sees its pad, so never online
#define CTR_FLYIN_SKIP(gt, tapped) WebHumans_FlyInSkip(tapped)
// a bot's rank among bots only (difficulty): retail discounts humans 0 (and 1 in 2P) just before, this discounts the others
#define CTR_BOT_RANK(gt, rank) WebHumans_BotRank((gt), (rank))
// menus advance an RNG on every frame they show: online they use their own (menus are per client)
#define CTR_MENU_RNG(rng) WebHumans_MenuRng(rng)
// pausing because a pad is missing reads this client's hardware: never online
#define CTR_PAD_AUTO_PAUSE(connectedPads) (WebHumans_Count(GAME_TRACKER) > 1 ? 0 : (connectedPads))
// the human threads shown in this client's views, in view order (HUD instances: big rank number, fruit counter)
#define CTR_VIEWED_HUMAN_FIRST(gt) WebHumans_ViewedFirst(gt)
#define CTR_VIEWED_HUMAN_NEXT(gt, thread) WebHumans_ViewedNext(thread)
// player number in the engine sound channel ID (engine class * 4 + player)
#define CTR_ENGINE_SOUND_SLOT(gt, driverID) WebHumans_EngineSlot(driverID)
// karts not driven by this client's humans: bots, plus the other humans online (AI engine channels, bot items)
#define CTR_NUM_OTHER_KARTS(gt) WebHumans_OtherKarts(gt)
// gamepad slot (and vibration option bit) of a human's rumble
#define CTR_RUMBLE_PAD(driverID) WebHumans_RumblePad(driverID)
// player karts born at race start (patch 008, MainInit_Drivers.c): online every human, not only the local views
#define CTR_NUM_PLAYER_KARTS(gt, views) WebNet_NumHumans(views)
