import { afterEach, expect, test, vi } from 'vitest';
import type { RoomMessage } from '../engine/net.ts';
import { byId, click, FakeSocket, loadPage, mount, room, settle } from '../testing.ts';

const select = async (id: string, value: number) => {
  byId(id).value = String(value);
  byId(id).dispatchEvent(new Event('change'));
  await settle();
};
const characters = () => [...document.querySelectorAll<HTMLButtonElement>('#characters button')];

async function openRoom(slot: number, message: RoomMessage) {
  loadPage('/', { 'ctr-name': 'Ann' });
  const lobby = await import('../stores/lobby.ts');
  lobby.hostRoom();
  FakeSocket.last.accept();
  await FakeSocket.last.receive({ t: 'welcome', slot });
  mount((await import('./lobby/RoomPanel.vue')).default);
  await FakeSocket.last.receive(message);
  return lobby;
}
async function openSolo(saved = {}) {
  loadPage('/', saved);
  const lobby = await import('../stores/lobby.ts');
  lobby.openSolo();
  mount((await import('./lobby/RoomPanel.vue')).default);
  await settle();
  return lobby;
}
afterEach(() => vi.useRealTimers());

test('the host changes the race, for everyone', async () => {
  await openRoom(0, room([0, 5]));
  await select('laps', 7);
  expect(FakeSocket.last.sentOf('settings')).toEqual([
    { t: 'settings', track: 3, laps: 7, cup: 0, cheats: 0, difficulty: 1, bots: null },
  ]);
  await click('go');
  expect(FakeSocket.last.sentOf('start')).toHaveLength(1);
});

test("a guest sees the host's settings and can't change them", async () => {
  await openRoom(1, room([0, 5], { track: 14, laps: 5, difficulty: 3, cheats: 512 | 4194304 }));
  expect(['track', 'laps', 'difficulty', 'item'].map((id) => byId(id).value)).toEqual(['14', '5', '3', '4194304']);
  expect(['track', 'track-next', 'mode', 'laps', 'difficulty', 'item', 'go'].every((id) => byId(id).disabled)).toBe(
    true,
  );
  expect(byId('go').textContent).toBe('Waiting for host');
  expect(document.querySelectorAll('[aria-label="Chosen by the host"]')).toHaveLength(2); // race and cheats
  const boxes = [...document.querySelectorAll<HTMLInputElement>('#cheats input')];
  expect(boxes.map((b) => b.checked)).toEqual([true, false, false, false, false]);
  expect(boxes.every((b) => b.disabled)).toBe(true);
});

test("someone else's character is locked, ours is not, each with its player's name", async () => {
  await openRoom(0, room([0, 5]));
  expect([0, 5, 2].map((c) => characters()[c].querySelector('.player')?.textContent)).toEqual([
    'Ann',
    'Bob',
    undefined,
  ]);
  expect([0, 5].map((c) => !!characters()[c].querySelector('[aria-label=Host]'))).toEqual([true, false]);
  expect([characters()[5].disabled, characters()[5].title]).toEqual([true, 'Dingodile, taken by Bob']);
  expect([characters()[0].disabled, characters()[0].getAttribute('aria-pressed')]).toEqual([false, 'true']);
  characters()[2].click();
  expect(FakeSocket.last.sentOf('pick')).toEqual([{ t: 'pick', character: 2 }]);
});

test('copy code: the button says so for a moment', async () => {
  vi.useFakeTimers();
  await openRoom(0, room([0]));
  const writeText = vi.fn(async () => {});
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const shown = () => byId('copy').querySelector('span > span:not(.invisible)')?.textContent;
  expect(shown()).toBe('Copy code');
  await click('copy');
  expect([writeText.mock.calls, shown()]).toEqual([[[byId('room-code').textContent]], 'Copied!']);
  await vi.advanceTimersByTimeAsync(2500);
  expect(shown()).toBe('Copy code');
  vi.unstubAllGlobals();
});

test('joining during a race: told so, no start until they are back', async () => {
  const message = room([0, 5]);
  message.players[1].inLobby = false;
  await openRoom(0, message);
  expect(byId('room-status').textContent).toContain('Race in progress');
  expect(byId('go').disabled).toBe(true);
});

test('between two cup races: a countdown, then the host starts the next one, once', async () => {
  vi.useFakeTimers();
  await openRoom(0, room([0, 5], { cup: 1, cupRace: 1 }));
  expect(byId('go').textContent).toBe('Next race (2/4) · 10 s');
  expect(byId('track').value).toBe('4');
  await vi.advanceTimersByTimeAsync(5000);
  await FakeSocket.last.receive(room([0, 5], { cup: 1, cupRace: 1 })); // a state in between does not restart it
  expect(byId('go').textContent).toBe('Next race (2/4) · 5 s');
  expect(FakeSocket.last.sentOf('start')).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(20000);
  expect(FakeSocket.last.sentOf('start')).toHaveLength(1);
});

test('the host leaves during the countdown: whoever took over starts the race', async () => {
  vi.useFakeTimers();
  await openRoom(1, room([0, 5], { cup: 1, cupRace: 1 }));
  await vi.advanceTimersByTimeAsync(6000);
  const alone = room([0, 5], { cup: 1, cupRace: 1, host: 1 });
  alone.players.shift();
  await FakeSocket.last.receive(alone);
  await vi.advanceTimersByTimeAsync(5000);
  expect(FakeSocket.last.sentOf('start')).toHaveLength(1);
});

test('a guest never starts the next race', async () => {
  vi.useFakeTimers();
  await openRoom(1, room([0, 5], { cup: 1, cupRace: 1 }));
  await vi.advanceTimersByTimeAsync(20000);
  expect(byId('go').textContent).toBe('Next race (2/4)');
  expect(FakeSocket.last.sentOf('start')).toHaveLength(0);
});

test('leaving during the countdown stops it: nothing of it in the solo screen', async () => {
  vi.useFakeTimers();
  const { lobby, openSolo } = await openRoom(0, room([0, 5], { cup: 1, cupRace: 1 }));
  await click('leave');
  expect([lobby.view, lobby.online, location.search]).toEqual(['home', false, '']);
  openSolo();
  await vi.advanceTimersByTimeAsync(1000);
  expect(byId('go').textContent).toBe('Start the cup');
});

test('cup standings: best first, bots included, our line marked', async () => {
  const points = Array(16).fill(0);
  points[5] = 9;
  points[7] = 30;
  await openRoom(0, room([0, 5], { cup: 1, cupRace: 4, points }));
  const lines = [...document.querySelectorAll('#standings li')];
  expect(lines.map((l) => l.textContent)).toEqual(['1. Pura (bot)30', '2. Bob9', '3. Ann0']);
  expect(lines.map((l) => l.classList.contains('text-yellow'))).toEqual([false, false, true]);
  expect(byId('go').textContent).toBe('Start the cup again');
});

test('connection lost: back home with a reason, and a notice over the race if there is one', async () => {
  const { lobby } = await openRoom(0, room([0, 5]));
  const { game } = await import('../stores/game.ts');
  FakeSocket.last.close();
  await settle();
  expect([lobby.view, lobby.homeNote.text, location.search]).toEqual(['home', 'Disconnected from the room.', '']);
  expect(game.toast).toContain('the race goes on');
});

test('solo options are remembered, Easy bots (0) included', async () => {
  await openSolo();
  await select('difficulty', 0);
  await select('laps', 5);
  await select('item', 1024);
  const saved = localStorage.getItem('ctr-solo-options') ?? '';
  await openSolo({ 'ctr-solo-options': saved });
  expect(['difficulty', 'laps', 'item'].map((id) => byId(id).value)).toEqual(['0', '5', '1024']);
});

test('custom bots: ordered, the last ones leave their kart to the players, a taken character is skipped', async () => {
  const { bots } = await openRoom(0, room([0, 5], { bots: [1, 5, 2, 3, 4, 6, 7] }));
  const { net } = await import('../engine/net.ts');
  const racing = () => bots.value.filter((b) => b.races).map((b) => b.id);
  expect(racing()).toEqual([1, 2, 3, 4, 6, 7]); // 5 is Bob's
  await FakeSocket.last.receive(room([0, 5, 8], { bots: [1, 2, 3, 4, 6, 7, 9] }));
  expect(racing()).toEqual([1, 2, 3, 4, 6]);
  expect(byId('bots').querySelectorAll('button')[10].disabled).toBe(true); // 7 already
  byId('bots').querySelectorAll('button')[1].click();
  expect(FakeSocket.last.sentOf('settings').at(-1)).toMatchObject({ bots: [2, 3, 4, 6, 7, 9] });
  await FakeSocket.last.receive({
    ...room([0, 5, 8], { bots: [2, 3] }),
    t: 'start',
    delay: 3,
    testMode: false,
    roster: [0, 5, 8].map((character, slot) => ({ slot, name: '', character })),
  });
  expect(net.race.bots).toEqual([2, 3]);
});

test('no bots, then custom: remembered in solo, unknown characters dropped', async () => {
  const { go } = await openSolo({ 'ctr-solo-options': '{"bots":[3,99,null,0]}' });
  const { net } = await import('../engine/net.ts');
  expect(byId('bot-mode').value).toBe('2');
  go();
  expect(net.race.bots).toEqual([3]); // 0 is ours
  await select('bot-mode', 1);
  expect(document.getElementById('difficulty')).toBeNull();
  expect(JSON.parse(localStorage.getItem('ctr-solo-options') ?? '').bots).toEqual([]);
  await select('bot-mode', 2);
  expect(JSON.parse(localStorage.getItem('ctr-solo-options') ?? '').bots).toEqual([1, 2, 3, 4, 5, 6, 7]);
});

test('unreadable solo options: the defaults', async () => {
  await openSolo({ 'ctr-solo-options': '{oops' });
  expect([byId('laps').value, byId('difficulty').value]).toEqual(['3', '1']);
});

test('the race starts with what the lobby shows', async () => {
  await openSolo();
  const { Module } = await import('../engine/module.ts');
  const { net } = await import('../engine/net.ts');
  const { game } = await import('../stores/game.ts');
  const start = vi.fn();
  Object.assign(Module, { _WebRace_Start: start });
  game.lobbyOpen = true;
  characters()[15].click();
  await select('mode', 2); // Crystal Cup: starts on Roo's Tubes
  document.querySelector<HTMLInputElement>('#cheats input')?.click();
  await click('go');
  await click('go'); // a double click starts one race
  expect(start.mock.calls).toEqual([[6 | (15 << 8) | (3 << 16) | (2 << 24)]]);
  expect(net.race).toMatchObject({ humans: 1, characters: [15], cheats: 512, difficulty: 1 });
});

test('the carousel goes through the 18 tracks and back to the first', async () => {
  await openSolo();
  const seen = new Set<string>();
  for (let i = 0; i < 18; i++) {
    seen.add(byId('track-name').textContent?.trim() ?? '');
    await click('track-next');
  }
  expect([seen.size, byId('track').value]).toEqual([18, '3']);
  await click('track-prev');
  await click('track-next');
  expect(byId('track').value).toBe('3');
});

test("stats: the hovered or focused character's, then back to the picked one's", async () => {
  await openSolo();
  const { Module } = await import('../engine/module.ts');
  Module.ctrStats?.(0, 40, 50, 60);
  Module.ctrStats?.(3, 10, 20, 30);
  await settle();
  const speed = () => byId<HTMLProgressElement>('stat-speed').value;
  expect(speed()).toBe(40);
  characters()[3].dispatchEvent(new Event('focus'));
  await settle();
  expect(speed()).toBe(10);
  characters()[3].dispatchEvent(new Event('focusout', { bubbles: true }));
  await settle();
  expect(speed()).toBe(40);
});
