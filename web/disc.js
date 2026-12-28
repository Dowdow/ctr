// The disc: picked, dropped or remembered (OPFS), read by chunks for the engine (src/web_disc.c), and Start.
// Shared page globals ($, Module, toast...) come from the other classic scripts: web/index.html lists their order.

// The disc is picked, dropped, or remembered from a previous visit: a copy is kept in this browser's private
// storage for this site (OPFS, https or localhost only), never sent anywhere. Removed by "Forget" or by clearing the site's data.
// A page racing from the stored copy reads it all along (discReader below): the copy is never rewritten once complete,
// and "Forget" is refused while another page holds the 'ctr-disc' lock (taken at Start from the stored copy).
const DISC_FILE = 'ctr-u.bin';
const DISC_SIZE = 605698800; // NTSC-U raw BIN (upstream/match.sh): anything else is not remembered
const storage = () => navigator.storage?.getDirectory?.() ?? Promise.reject(new Error('no OPFS'));
/** @param {File} file */
async function rememberDisc(file) {
  try {
    // already stored (same size: the same disc): another tab may be racing from it, keep it
    if ((await (await (await storage()).getFileHandle(DISC_FILE)).getFile()).size === DISC_SIZE) {
      $('forget').hidden = false;
      return;
    }
  } catch {
    /* not stored yet */
  }
  try {
    const out = await (await (await storage()).getFileHandle(DISC_FILE, { create: true })).createWritable();
    await file.stream().pipeTo(out); // written to a temporary file, committed only once complete
    if (disc === file) $('forget').hidden = false;
    else await (await storage()).removeEntry(DISC_FILE); // forgotten during the copy (the open file could not be removed)
  } catch (e) {
    console.warn('[disc] not remembered:', e); // e.g. not enough space: don't leave an empty file behind
    storage()
      .then((dir) => dir.removeEntry(DISC_FILE))
      .catch(() => {});
  }
}
/** @param {File | null} file */
function setDisc(file, remembered = false) {
  disc = file;
  discRemembered = remembered;
  $('status').textContent = file
    ? `${remembered ? 'Remembered disc' : file.name} — ${(file.size / 1048576).toFixed(0)} MB`
    : '';
  // one disc at a time: the drop zone comes back once it is forgotten
  $('forget').hidden = !file;
  $('pick').hidden = !!file;
  if (file && !remembered && file.size === DISC_SIZE) rememberDisc(file);
  refresh();
}
$('disc').addEventListener('change', (e) => setDisc(/** @type {HTMLInputElement} */ (e.target).files?.[0] ?? null));
// at load: a remembered copy cut short (tab closed mid-write) or of another size is dropped
storage()
  .then((dir) => dir.getFileHandle(DISC_FILE))
  .then((h) => h.getFile())
  .then((f) => {
    if (f.size !== DISC_SIZE) return storage().then((dir) => dir.removeEntry(DISC_FILE));
    if (!disc) setDisc(f, true);
  })
  .catch(() => {});
$('forget').onclick = () => {
  const forget = () => {
    $('disc').value = '';
    setDisc(null);
    return storage()
      .then((dir) => dir.removeEntry(DISC_FILE))
      .catch(() => {});
  };
  if (!navigator.locks) return forget();
  // the lock is held until the file is gone (returned promise): a tab starting meanwhile waits, then sees it missing
  navigator.locks.request('ctr-disc', { ifAvailable: true }, (lock) => {
    if (lock) return forget();
    $('status').textContent = 'Another tab is playing with this disc: close it first.';
  });
};
// drag and drop on the disc panel
$('setup').addEventListener('dragover', (e) => {
  e.preventDefault();
  if (!disc) $('setup').classList.add('drag');
});
$('setup').addEventListener('dragleave', (e) => {
  if (!$('setup').contains(/** @type {Node} */ (e.relatedTarget))) $('setup').classList.remove('drag');
});
$('setup').addEventListener('drop', (e) => {
  e.preventDefault();
  $('setup').classList.remove('drag');
  const file = e.dataTransfer?.files[0];
  if (file && !disc) setDisc(file);
});
// a file dropped anywhere else would make the browser open it in place of the page
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => e.preventDefault());

// keyboard goes to the canvas: clicking the game screen gives it focus back (but not the lobby's selects)
$('screen').addEventListener('click', (e) => {
  if (!$('canvas').hidden && !(/** @type {Element} */ (e.target).closest('#lobby'))) $('canvas').focus();
});

// The engine reads the disc a sector at a time (src/web_disc.c, patch 014): the File stays where it is (on disk or in
// the browser's private storage) and is read by chunks of 448 sectors (~1 MB, so a sector never spans two chunks), the
// last DISC_CACHE kept: a level load reads a few MB, the music a few hundred KB. Before, the whole disc was in memory.
const DISC_CHUNK = 2352 * 448;
const DISC_CACHE = 24;
/** @param {File} file */
function discReader(file) {
  /** @type {Map<number, Uint8Array>} chunk index -> bytes, least recently used first */
  const cache = new Map();
  return {
    reads: 0, // chunks read from the File (the test logs it)
    /** @param {number} offset @param {number} size @returns {Uint8Array | null} the bytes, if their chunk is cached */
    cached(offset, size) {
      const index = Math.floor(offset / DISC_CHUNK),
        at = offset - index * DISC_CHUNK,
        chunk = cache.get(index);
      if (!chunk || at + size > chunk.length) return null;
      cache.delete(index);
      cache.set(index, chunk);
      return chunk.subarray(at, at + size);
    },
    /** @param {number} offset @returns {Promise<number>} 1 once the chunk is cached, 0 if the File can't be read */
    async fetch(offset) {
      const index = Math.floor(offset / DISC_CHUNK);
      try {
        cache.set(index, new Uint8Array(await file.slice(index * DISC_CHUNK, (index + 1) * DISC_CHUNK).arrayBuffer()));
      } catch (e) {
        // the picked file moved or was deleted since
        console.error('[disc] read failed:', e);
        toast('Could not read the disc: reload the page and pick it again.');
        return 0;
      }
      this.reads++;
      if (cache.size > DISC_CACHE) cache.delete(cache.keys().next().value);
      return 1;
    },
  };
}

$('start').addEventListener('click', async () => {
  $('start').disabled = true;
  // the stored copy stays readable for this page's whole session: "Forget" in another tab is refused while this
  // shared lock is held; wait for it, a Forget may be deleting the file right now
  /** @type {(() => void) | undefined} */
  let releaseDisc;
  if (discRemembered && navigator.locks)
    await new Promise((granted) =>
      navigator.locks.request('ctr-disc', { mode: 'shared' }, () => {
        granted(undefined);
        return new Promise((r) => {
          releaseDisc = () => r(undefined);
        });
      }),
    );
  Module.ctrDisc = discReader(/** @type {File} */ (disc)); // Start is enabled only with a disc
  // the file may have moved, or been forgotten by another tab, since it was picked: check before the engine starts
  if (!(await Module.ctrDisc.fetch(16 * 2352))) {
    // the disc's volume descriptor, the engine's first read
    releaseDisc?.(); // not playing from it after all: "Forget" in this tab must not wait for it
    setDisc(null);
    $('status').textContent = 'Could not read the disc: pick the file again.';
    return;
  }
  // internal resolution limit (src/web_platform.c, read every frame): the Rendering setting, ?scale=n overrides it
  const scale = Number(new URLSearchParams(location.search).get('scale'));
  Module.ctrRenderScale = scale >= 1 && scale <= 8 ? scale : Number($('render').value);
  // the engine looks for the image by name and opens it: an empty file stands in, its sectors come from ctrDisc
  Module.FS?.mkdirTree('/assets');
  Module.FS?.writeFile('/assets/ctr-u.bin', new Uint8Array(0));
  $('setup').hidden = true;
  $('canvas').hidden = false;
  $('loading').hidden = false;
  $('canvas').focus();
  Module.callMain?.([]);
});
