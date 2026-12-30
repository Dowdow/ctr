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
  expect(net.race).toEqual({ humans: 2, me: 1, characters: [7, 11], cheats: 512, difficulty: 3 });
  expect([game.lobbyOpen, game.loading]).toEqual([false, true]);
  Module.ctrLoaded?.();
  expect(game.loading).toBe(false);
  Module.ctrLobby?.();
  await settle();
  expect(FakeSocket.last.sentOf('lobby')).toHaveLength(2);
});
