import { beforeEach, expect, test, vi } from 'vitest';
import { FakeSocket, loadPage, room, settle } from '../testing.ts';

let net: typeof import('./net.ts')['net'];
beforeEach(async () => {
  loadPage();
  await import('../stores/lobby.ts');
  net = (await import('./net.ts')).net;
  net.connect('Ann', 'ABCD', true, '');
  FakeSocket.last.accept();
});

test('an engine crash leaves the room, any other error does not', () => {
  dispatchEvent(Object.assign(new Event('error'), { error: new TypeError('page bug') }));
  expect(net.ws).not.toBeNull();
  dispatchEvent(Object.assign(new Event('error'), { error: new WebAssembly.RuntimeError('unreachable') }));
  expect([net.ws, FakeSocket.last.readyState]).toEqual([null, 3]);
});

/** an online race of slot 0 (us) against slot 1 */
async function race() {
  const roster = [0, 1].map((slot) => ({ slot, character: slot }));
  await FakeSocket.last.receive({ t: 'welcome', slot: 0 });
  await FakeSocket.last.receive(room([0, 1]));
  await FakeSocket.last.receive({ t: 'start', delay: 3, testMode: false, track: 16, laps: 3, cheats: 0, roster });
  return (await import('../stores/game.ts')).game;
}

test('waiting for a player for 5 s opens the menu, by the page: the engine is blocked', async () => {
  const game = await race();
  const { clickPause } = await import('../stores/pause.ts');
  const { Module } = await import('./module.ts');
  vi.useFakeTimers();
  try {
    let played = 0;
    net.waitFrame(3).then(() => played++);
    vi.advanceTimersByTime(4900);
    expect(game.paused).toBe(false);
    vi.advanceTimersByTime(200);
    expect(game.paused).toBe(true);
    net.inputs.set(3, [
      [0, 0],
      [0, 0],
    ]);
    net.waiter?.();
    expect(game.paused).toBe(false); // it goes on by itself
    net.inputs.set(4, [[0, 0]]); // ours only
    net.waitFrame(4).then(() => played++);
    vi.advanceTimersByTime(5100);
    clickPause(1);
    await Promise.resolve();
    expect(played).toBe(2);
    expect(Module.ctrPauseMenu?.(0)).toBe(2); // Quit reaches the engine
  } finally {
    vi.useRealTimers();
  }
});

test('a player who leaves is announced, not one back in the room after the results', async () => {
  const game = await race();
  await FakeSocket.last.receive({ t: 'left', slot: 1, after: 50 });
  expect(game.toast).toContain('Bob left');
  game.toast = '';
  await race();
  net.result([0, 1]);
  await FakeSocket.last.receive({ t: 'left', slot: 1, after: 50 });
  expect(game.toast).toBe('');
});

test('race report: events and the snapshots around the first frame out of sync, kept after a reload', async () => {
  await race();
  for (let f = 0; f < 300; f++) net.trace(f, new Uint32Array([f]));
  net.hash(270, 1);
  for (const frame of [270, 270]) await FakeSocket.last.receive({ t: 'hash', slot: 1, frame, hash: 2 });
  const [saved] = JSON.parse(localStorage.getItem('ctr-races') ?? '');
  expect([saved.track, saved.events.length, saved.frames.length, saved.frames[0]]).toEqual([16, 1, 120, [180, [180]]]);
  dispatchEvent(Object.assign(new Event('error'), { error: new RangeError('stack') }));
  expect(localStorage.getItem('ctr-races')).toContain('engine crash: RangeError');
});

test('a socket already left is ignored, even if it answers late', async () => {
  const late = FakeSocket.last;
  net.connect('Ann', 'WXYZ', false, '');
  await late.receive({ t: 'welcome', slot: 4 });
  expect(net.slot).toBe(-1);
  await FakeSocket.last.receive({ t: 'welcome', slot: 1 });
  late.onclose?.();
  expect(net.slot).toBe(1);
});

test("an online start: our kart, everyone's character, the loading screen until the track is loaded", async () => {
  const { Module } = await import('./module.ts');
  const { game } = await import('../stores/game.ts');
  const start = vi.fn();
  Object.assign(Module, { _WebRace_Start: start });
  await FakeSocket.last.receive({ t: 'welcome', slot: 5 });
  await FakeSocket.last.receive(room([0]));
  Module.ctrLobby?.();
  Module.ctrLoaded?.();
  expect([game.lobbyOpen, game.loading]).toEqual([true, false]);
  await FakeSocket.last.receive({
    t: 'start',
    delay: 3,
    testMode: false,
    roster: [
      { slot: 2, character: 7 },
      { slot: 5, character: 11 },
    ],
    track: 12,
    laps: 5,
    cheats: 512,
    difficulty: 3,
    cup: 0,
    cupRace: 0,
  });
  expect(start.mock.calls).toEqual([[12 | (11 << 8) | (5 << 16)]]);
  expect(net.race).toEqual({ humans: 2, me: 1, characters: [7, 11], cheats: 512, difficulty: 3, bots: null });
  expect([game.lobbyOpen, game.loading]).toEqual([false, true]);
  Module.ctrLoaded?.();
  expect(game.loading).toBe(false);
  Module.ctrLobby?.();
  await settle();
  expect(FakeSocket.last.sentOf('lobby')).toHaveLength(2);
});
