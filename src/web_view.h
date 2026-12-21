// Driver -> view mapping (included by include/common.h, patch 010).
//
// The engine assumes human i plays in split-screen view i: it indexes the per-view arrays
// (pushBuffer[], cameraDC[], 4 entries) with a driverID. Online every client has a single view (0)
// for its own driver, whatever its driverID, and the other humans have no view on this client.
// Hook sites in game/ go through these macros instead of pushBuffer[driverID] / cameraDC[driverID]:
// - offline they are the original expressions (defaults in include/common.h; WebView_*, src/web_view.c, gives
//   the same with one human);
// - online the local driver gets view 0, every other driver a scratch view that is never shown
//   (its drawing goes to an ordering table nobody renders).
// Simulation must never read a view (lockstep): such sites are fixed separately (e.g. missile target).
#pragma once

struct GameTracker;
struct PushBuffer;
struct CameraDC;
struct Driver;

static int WebView_Index(int driverID);
static int WebView_DriverID(int viewID);
static struct PushBuffer *WebView_PushBuffer(struct GameTracker *gt, int driverID);
static struct CameraDC *WebView_Camera(struct GameTracker *gt, int driverID);
static int WebView_MissileView(struct Driver *d);
static void WebView_Blur(struct Driver *d, struct PushBuffer *pb, s32 strength);

// view index of a driver, -1 if it has none on this client
#define CTR_DRIVER_VIEW_INDEX(gt, driverID) WebView_Index(driverID)
// 1 if the driver is shown in one of this client's views
#define CTR_DRIVER_HAS_VIEW(gt, driverID) (WebView_Index(driverID) >= 0 && WebView_Index(driverID) < (gt)->numPlyrCurrGame)
#define CTR_DRIVER_VIEW(gt, driverID) WebView_PushBuffer((gt), (driverID))
#define CTR_DRIVER_CAMERA(gt, driverID) WebView_Camera((gt), (driverID))
// driverID (= gamepad index) of the human shown in a view
#define CTR_VIEW_DRIVER_ID(gt, viewID) WebView_DriverID(viewID)
// view whose rectangle bounds a missile target on screen (by its shooter)
#define CTR_MISSILE_VIEW(driver) WebView_MissileView(driver)
// clock item blur on the driver's view (pb: retail's view for that human thread)
#define CTR_DRIVER_BLUR(gt, driver, pb, strength) WebView_Blur((driver), (pb), (strength))
