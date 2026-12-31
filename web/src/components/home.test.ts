import { beforeEach, expect, test } from 'vitest';
import { byId, click, FakeSocket, loadPage, mount, settle, type } from '../testing.ts';

async function openHome(url?: string, saved?: Record<string, string>) {
  loadPage(url, saved);
  mount((await import('./lobby/HomePanel.vue')).default);
  await settle();
}
const note = () => byId('home-note').textContent;
const WRONG = { t: 'error', message: 'Wrong server password.', password: true };

beforeEach(() => openHome('/', { 'ctr-name': 'Ann' }));

test('a server without a password: straight to the name', async () => {
  FakeSocket.last.accept();
  await FakeSocket.last.receive({ t: 'unlocked' });
  expect(FakeSocket.last.sent).toEqual([{ t: 'password', password: '' }]);
  expect([byId('locked').hidden, byId('online').hidden]).toEqual([true, false]);
});

test('a server password: asked for without an error, refused with one, then kept for next time', async () => {
  await FakeSocket.last.receive(WRONG);
  expect([byId('locked').hidden, note()]).toEqual([false, '']);

  await type('password', 'nope');
  await click('unlock');
  await FakeSocket.last.receive(WRONG);
  expect([byId('locked').hidden, note()]).toEqual([false, WRONG.message]);
  expect(localStorage.getItem('ctr-password')).toBeNull();

  await type('password', 's3cret');
  await click('unlock');
  await FakeSocket.last.receive({ t: 'unlocked' });
  expect([byId('locked').hidden, note()]).toEqual([true, '']);
  expect(localStorage.getItem('ctr-password')).toBe('s3cret');

  await click('host');
  FakeSocket.last.accept();
  expect(FakeSocket.last.sent[0]).toEqual({ t: 'password', password: 's3cret' });
});

test('server unreachable at load: solo and the name stay available', async () => {
  FakeSocket.last.close();
  await settle();
  expect([byId('locked').hidden, note()]).toEqual([true, '']);
});

test('host and join appear with the second letter, even in the middle of a word on an Android keyboard', async () => {
  await openHome();
  byId('name').dispatchEvent(new Event('compositionstart'));
  await type('name', 'B');
  expect(byId('choice').hidden).toBe(true);
  await type('name', 'Bo');
  expect(byId('choice').hidden).toBe(false);
  await type('name', '  B ');
  expect(byId('choice').hidden).toBe(true);
});

test('an emoji counts as one character of the name, as on the server', async () => {
  await type('name', '🏁');
  expect(byId('choice').hidden).toBe(true);
});

test('joining: the code needs 4 letters or digits, any case', async () => {
  await click('show-join');
  await type('code', 'ab1');
  expect(byId('join').disabled).toBe(true);
  await type('code', 'ab!d');
  expect(byId('join').disabled).toBe(true);
  await type('code', 'ab1d');
  await click('join');
  expect(Object.fromEntries(FakeSocket.last.query)).toMatchObject({ room: 'AB1D', name: 'Ann' });
  expect(FakeSocket.last.query.has('create')).toBe(false);
});

test('an invite link goes to the code step, filled in', async () => {
  await openHome('/?room=wxyz', { 'ctr-name': 'Bob' });
  expect(byId('join-step').hidden).toBe(false);
  await click('join');
  expect(FakeSocket.last.query.get('room')).toBe('WXYZ');
});

test("a refused join shows the server's reason, not the closed connection that follows", async () => {
  await click('host');
  await FakeSocket.last.receive({ t: 'error', message: 'Room full.' });
  FakeSocket.last.close();
  await settle();
  expect([note(), byId('host').disabled]).toEqual(['Room full.', false]);
});

test('no answer: says so, or can be tried again, without a second player left behind', async () => {
  await click('host');
  expect([byId('host').textContent, byId('host').disabled]).toEqual(['Connecting…', true]);
  FakeSocket.last.close();
  await settle();
  expect([note(), byId('host').disabled]).toEqual(['Could not reach the server.', false]);

  await click('host');
  const hanging = FakeSocket.last;
  await click('show-join');
  await click('hide-join');
  expect(byId('host').disabled).toBe(false);
  await click('host');
  expect(FakeSocket.last).not.toBe(hanging);
  expect(hanging.readyState).toBe(3);
  await settle();
  expect([note(), byId('host').textContent]).toEqual(['', 'Connecting…']);
});

test('a solo race drops a connection still opening', async () => {
  await click('host');
  await click('solo');
  expect(FakeSocket.last.readyState).toBe(3);
  const { lobby } = await import('../stores/lobby.ts');
  expect([lobby.view, lobby.online]).toEqual(['room', false]);
});
