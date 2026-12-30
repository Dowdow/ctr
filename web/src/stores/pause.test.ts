import { beforeEach, expect, test } from 'vitest';
import { loadPage } from '../testing.ts';

const START = 0x1000;
const DOWN = 0x2;
const UP = 0x1;
const CROSS = 0x10;
const TRIANGLE = 0x40000;
const [CLOSED, OPEN, QUIT] = [0, 1, 2];

/** one engine frame with these buttons tapped */
let frame: (tapped: number) => number;
let pause: typeof import('./pause.ts');
beforeEach(async () => {
  loadPage();
  pause = await import('./pause.ts');
  const { Module } = await import('../engine/module.ts');
  frame = (tapped) => Module.ctrPauseMenu?.(tapped) ?? -1;
});

test('Start opens and closes it; the other buttons do nothing in a race', () => {
  expect([DOWN, CROSS, TRIANGLE, START, 0, START, 0].map(frame)).toEqual([
    CLOSED,
    CLOSED,
    CLOSED,
    OPEN,
    OPEN,
    CLOSED,
    CLOSED,
  ]);
});

test('✕ picks the item shown, △ always resumes', () => {
  expect([START, CROSS].map(frame)).toEqual([OPEN, CLOSED]);
  expect([START, DOWN, UP, CROSS].map(frame)).toEqual([OPEN, OPEN, OPEN, CLOSED]);
  expect([START, DOWN, TRIANGLE].map(frame)).toEqual([OPEN, OPEN, CLOSED]);
  expect([START, DOWN, CROSS].map(frame)).toEqual([OPEN, OPEN, QUIT]);
});

test('it opens on Resume again after Quit was selected', () => {
  [START, DOWN, START, START].map(frame);
  expect(pause.pauseItem.value).toBe(0);
});

test('a click is applied at the next frame, a stale one is not kept for the next menu', () => {
  frame(START);
  pause.clickPause(1);
  expect(frame(0)).toBe(QUIT);
  pause.clickPause(1); // closed meanwhile
  expect([0, START, 0].map(frame)).toEqual([CLOSED, OPEN, OPEN]);
});

test('Quit leaves the room at once, even if the race is stalled and no frame comes', async () => {
  const { lobby } = await import('./lobby.ts');
  lobby.online = true;
  frame(START);
  pause.clickPause(1);
  expect(lobby.online).toBe(false);
});

test('hidden tab: neutral inputs (menu reported open), without opening it', async () => {
  const { game } = await import('./game.ts');
  Object.defineProperty(document, 'hidden', { value: true, configurable: true });
  expect([frame(START), game.paused]).toEqual([OPEN, false]);
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  expect(frame(0)).toBe(CLOSED);
});
