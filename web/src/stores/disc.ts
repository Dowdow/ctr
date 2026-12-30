import { computed, nextTick, shallowReactive } from 'vue';
import { Module } from '../engine/module.ts';
import { focusCanvas, game, toast } from './game.ts';
import { prefs } from './prefs.ts';

// A copy is kept in this browser's private storage for this site (OPFS, https or localhost only), never sent anywhere.
// Removed by "Forget" or by clearing the site's data.
// A page racing from the stored copy reads it all along (discReader below): the copy is never rewritten once complete,
// and "Forget" is refused while another page holds the 'ctr-disc' lock (taken at Start from the stored copy).
const DISC_FILE = 'ctr-u.bin';
const DISC_SIZE = 605698800; // NTSC-U raw BIN (upstream/match.sh): anything else is not remembered
const storage = () => navigator.storage?.getDirectory?.() ?? Promise.reject(new Error('no OPFS'));
const removeStored = () =>
  storage()
    .then((dir) => dir.removeEntry(DISC_FILE))
    .catch(() => {});

export const disc = shallowReactive({
  file: null as File | null,
  remembered: false,
  message: '',
  starting: false,
});
export const canStart = computed(() => !!disc.file && game.engineReady && !disc.starting);
export const discStatus = computed(() => {
  if (disc.message) return disc.message;
  if (disc.file)
    return `${disc.remembered ? 'Remembered disc' : disc.file.name} — ${(disc.file.size / 1048576).toFixed(0)} MB`;
  return game.engineReady ? 'Engine ready, waiting for the disc.' : 'Loading the engine…';
});

async function rememberDisc(file: File) {
  try {
    // already stored (same size: the same disc): another tab may be racing from it, keep it
    if ((await (await (await storage()).getFileHandle(DISC_FILE)).getFile()).size === DISC_SIZE) return;
  } catch {
    /* not stored yet */
  }
  try {
    const out = await (await (await storage()).getFileHandle(DISC_FILE, { create: true })).createWritable();
    await file.stream().pipeTo(out); // written to a temporary file, committed only once complete
    if (disc.file !== file) await removeStored(); // forgotten during the copy (the open file could not be removed)
  } catch (e) {
    console.warn('[disc] not remembered:', e); // e.g. not enough space: don't leave an empty file behind
    removeStored();
  }
}
export function setDisc(file: File | null, remembered = false) {
  Object.assign(disc, { file, remembered, message: '' });
  if (file && !remembered && file.size === DISC_SIZE) rememberDisc(file);
}

/** at load: a remembered copy cut short (tab closed mid-write) or of another size is dropped */
export async function loadRemembered() {
  try {
    const file = await (await (await storage()).getFileHandle(DISC_FILE)).getFile();
    if (file.size !== DISC_SIZE) await removeStored();
    else if (!disc.file) setDisc(file, true);
  } catch {
    /* nothing remembered */
  }
}

export function forgetDisc() {
  const forget = () => {
    setDisc(null);
    return removeStored();
  };
  if (!navigator.locks) return forget();
  // the lock is held until the file is gone (returned promise): a tab starting meanwhile waits, then sees it missing
  return navigator.locks.request('ctr-disc', { ifAvailable: true }, (lock) => {
    if (lock) return forget();
    disc.message = 'Another tab is playing with this disc: close it first.';
  });
}

// Read by chunks of 448 sectors (~1 MB, so a sector never spans two), the last DISC_CACHE kept: never whole in memory.
const DISC_CHUNK = 2352 * 448;
const DISC_CACHE = 24;
export function discReader(file: File) {
  const cache = new Map<number, Uint8Array>(); // chunk index -> bytes, least recently used first
  return {
    reads: 0, // read by the tests
    /** the bytes, if their chunk is cached */
    cached(offset: number, size: number): Uint8Array | null {
      const index = Math.floor(offset / DISC_CHUNK),
        at = offset - index * DISC_CHUNK,
        chunk = cache.get(index);
      if (!chunk || at + size > chunk.length) return null;
      cache.delete(index);
      cache.set(index, chunk);
      return chunk.subarray(at, at + size);
    },
    /** 1 once the chunk is cached, 0 if the File can't be read */
    async fetch(offset: number): Promise<number> {
      const index = Math.floor(offset / DISC_CHUNK);
      try {
        cache.set(index, new Uint8Array(await file.slice(index * DISC_CHUNK, (index + 1) * DISC_CHUNK).arrayBuffer()));
      } catch (e) {
        console.error('[disc] read failed:', e);
        toast('Could not read the disc: reload the page and pick it again.');
        return 0;
      }
      this.reads++;
      if (cache.size > DISC_CACHE) cache.delete(cache.keys().next().value as number);
      return 1;
    },
  };
}

export async function startGame() {
  if (!disc.file) return;
  disc.starting = true;
  // the stored copy stays readable for this page's whole session: "Forget" in another tab is refused while this
  // shared lock is held; wait for it, a Forget may be deleting the file right now
  let releaseDisc = () => {};
  if (disc.remembered && navigator.locks)
    await new Promise<void>((granted) => {
      navigator.locks.request('ctr-disc', { mode: 'shared' }, () => {
        granted();
        return new Promise<void>((r) => {
          releaseDisc = r;
        });
      });
    });
  Module.ctrDisc = discReader(disc.file);
  // the file may have moved, or been forgotten by another tab, since it was picked: check before the engine starts
  if (!(await Module.ctrDisc.fetch(16 * 2352))) {
    // the disc's volume descriptor, the engine's first read
    releaseDisc(); // not playing from it after all: "Forget" in this tab must not wait for it
    setDisc(null);
    disc.message = 'Could not read the disc: pick the file again.';
    disc.starting = false;
    return;
  }
  // internal resolution limit (src/web_platform.c, read every frame): the Rendering setting, ?scale=n overrides it
  const scale = Number(new URLSearchParams(location.search).get('scale'));
  Module.ctrRenderScale = scale >= 1 && scale <= 8 ? scale : prefs.render;
  // the engine looks for the image by name and opens it: an empty file stands in, its sectors come from ctrDisc
  Module.FS?.mkdirTree('/assets');
  Module.FS?.writeFile('/assets/ctr-u.bin', new Uint8Array(0));
  game.started = game.loading = true;
  await nextTick(); // SDL reads the canvas CSS size when it creates its window: it must be shown by then
  focusCanvas();
  Module.callMain?.([]);
}
