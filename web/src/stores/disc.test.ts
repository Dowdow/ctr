import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { loadPage, settle } from '../testing.ts';

const CHUNK = 2352 * 448;
const SIZE = 605698800;

/** a disc whose byte at `offset` is the number of its chunk; read slices are counted */
function fakeDisc(size = SIZE) {
  const slices: number[] = [];
  const file = {
    name: 'ctr-u.bin',
    size,
    stream: () => new ReadableStream({ start: (c) => c.close() }),
    slice(from: number, to: number) {
      slices.push(from / CHUNK);
      return { arrayBuffer: async () => new Uint8Array(Math.min(to, size) - from).fill(from / CHUNK).buffer };
    },
  } as unknown as File;
  return { file, slices };
}
/** this browser's private storage */
function fakeStorage(stored: File | null) {
  const files = { stored, writes: 0 };
  const missing = () => Promise.reject(new Error('NotFoundError'));
  const dir = {
    getFileHandle: async (_: string, options?: { create: boolean }) => {
      if (!files.stored && !options?.create) return missing();
      return {
        getFile: async () => files.stored,
        createWritable: async () => {
          files.writes++;
          return new WritableStream();
        },
      };
    },
    removeEntry: async () => {
      files.stored = null;
    },
  };
  Object.defineProperty(navigator, 'storage', { value: { getDirectory: async () => dir }, configurable: true });
  return files;
}
const fakeLocks = (free: boolean) =>
  Object.defineProperty(navigator, 'locks', {
    value: { request: async (_: string, __: object, then: (lock: object | null) => unknown) => then(free ? {} : null) },
    configurable: true,
  });

let store: typeof import('./disc.ts');
beforeEach(async () => {
  loadPage();
  fakeLocks(true);
  fakeStorage(null);
  store = await import('./disc.ts');
});
afterEach(() => vi.restoreAllMocks());

test('sectors come from the right chunk, the last one included', async () => {
  const { file } = fakeDisc(CHUNK * 2 + 2352);
  const reader = store.discReader(file);
  expect(reader.cached(CHUNK, 2352)).toBeNull();
  for (const offset of [CHUNK - 2352, CHUNK, CHUNK * 2]) {
    await reader.fetch(offset);
    expect([...new Set(reader.cached(offset, 2352))]).toEqual([Math.floor(offset / CHUNK)]);
  }
  expect(reader.cached(CHUNK * 2 + 2352, 2352)).toBeNull(); // past the end
});

test('24 chunks kept: the one unused for longest goes first', async () => {
  const reader = store.discReader(fakeDisc().file);
  for (let i = 0; i < 24; i++) await reader.fetch(i * CHUNK);
  reader.cached(0, 1); // used again: chunk 1 is now the oldest
  await reader.fetch(24 * CHUNK);
  expect(reader.cached(0, 1)).not.toBeNull();
  expect(reader.cached(CHUNK, 1)).toBeNull();
  expect(reader.reads).toBe(25);
});

test('a disc unreadable during a race: 0 for the engine and a notice', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const { game } = await import('./game.ts');
  const gone = { slice: () => ({ arrayBuffer: () => Promise.reject(new Error('NotReadableError')) }) };
  expect(await store.discReader(gone as unknown as File).fetch(0)).toBe(0);
  expect(game.toast).toContain('Could not read the disc');
});

test('only a disc of the right size is remembered', async () => {
  const files = fakeStorage(null);
  store.setDisc(fakeDisc(1000).file);
  await settle();
  expect(files.writes).toBe(0);
  store.setDisc(fakeDisc().file);
  await vi.waitFor(() => expect(files.writes).toBe(1));
});

test('a copy already stored is never rewritten: another tab may be racing from it', async () => {
  const files = fakeStorage(fakeDisc().file);
  store.setDisc(fakeDisc().file);
  await new Promise((r) => setTimeout(r, 20));
  expect(files.writes).toBe(0);
});

test('at load: a complete copy is used, one cut short is removed', async () => {
  const cut = fakeStorage(fakeDisc(1000).file);
  await store.loadRemembered();
  expect([store.disc.file, cut.stored]).toEqual([null, null]);
  fakeStorage(fakeDisc().file);
  await store.loadRemembered();
  expect(store.disc.remembered).toBe(true);
  expect(store.discStatus.value).toBe('Remembered disc — 578 MB');
});

test('Forget is refused while another tab plays with the disc', async () => {
  const files = fakeStorage(fakeDisc().file);
  await store.loadRemembered();
  fakeLocks(false);
  await store.forgetDisc();
  expect([!!store.disc.file, !!files.stored]).toEqual([true, true]);
  expect(store.discStatus.value).toContain('Another tab is playing');
  fakeLocks(true);
  await store.forgetDisc();
  expect([store.disc.file, files.stored]).toEqual([null, null]);
});

test('Start with a disc gone since it was picked: the engine is not launched', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const { Module } = await import('../engine/module.ts');
  const { game } = await import('./game.ts');
  Module.callMain = vi.fn();
  const gone = { size: 1, name: 'x', slice: () => ({ arrayBuffer: () => Promise.reject(new Error('gone')) }) };
  store.setDisc(gone as unknown as File);
  await store.startGame();
  expect(Module.callMain).not.toHaveBeenCalled();
  expect([game.started, store.disc.starting, store.disc.file]).toEqual([false, false, null]);
  expect(store.discStatus.value).toContain('pick the file again');
});

test('Start: the canvas is shown before the engine runs, at the resolution asked for', async () => {
  loadPage('/?scale=3');
  store = await import('./disc.ts');
  const { Module } = await import('../engine/module.ts');
  const { game } = await import('./game.ts');
  const started: boolean[] = [];
  Module.callMain = () => started.push(game.started);
  store.setDisc(fakeDisc(CHUNK).file);
  await store.startGame();
  expect([started, Module.ctrRenderScale]).toEqual([[true], 3]);
});
