import { Module } from './module.ts';
import { net } from './net.ts';

// Hidden tab: the engine drops to ~1 frame/s (timers are throttled), so the music, ticked once per frame, would hang
// on held notes. Suspend SDL's audio, except during an online race with another human (net.hiddenRace), which keeps
// real-time speed (src/web_platform.c).
document.addEventListener('visibilitychange', () => {
  const ctx = Module.SDL3?.audioContext; // SDL's own (tests/smoke-web.mjs checks this still works after an SDL update)
  if (ctx) document.hidden && !net.hiddenRace() ? ctx.suspend() : ctx.resume();
});
// iPhone Safari: Web Audio follows the silent switch unless the page asks for playback (iOS 16.4+), and it starts only
// after a finished touch (SDL resumes on touchstart, too early for iOS) or stays "interrupted" after a call or a lock:
// resume it on every tap, click or key.
const { audioSession } = navigator as Navigator & { audioSession?: { type: string } };
if (audioSession) audioSession.type = 'playback';
for (const type of ['pointerup', 'keydown'])
  addEventListener(
    type,
    () => {
      const ctx = Module.SDL3?.audioContext;
      if (ctx && ctx.state !== 'running' && ctx.state !== 'closed' && !document.hidden) ctx.resume();
    },
    true,
  );
