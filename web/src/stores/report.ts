// What happened in the last online races, kept in localStorage at every event: it survives a crashed tab. The player
// sends the file (link under the controls); two players' files show who saw what, and the first frame that differs.
import { ref } from 'vue';
import { net } from '../engine/net.ts';

const KEY = 'ctr-races';
const KEEP = 3;
type Race = {
  build: string | null;
  browser: string;
  date: string;
  race: typeof net.race;
  track: number;
  events: string[];
  /** last frame seen, every 10 s: how far a race went before its tab crashed */
  alive: string;
  /** frame, simulation fields (net.traceFields): around the first "Out of sync" only */
  frames?: [number, number[]][];
};
const load = (): Race[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]');
  } catch {
    return [];
  }
};
let races = load();
export const hasReport = ref(races.length > 0);

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(races));
  } catch (e) {
    console.warn('[report] not saved', e); // storage full or blocked
  }
}
export function raceStarted(track: number) {
  races = [
    ...races.slice(1 - KEEP),
    {
      build: document.querySelector<HTMLMetaElement>('meta[name=build]')?.content ?? null,
      browser: navigator.userAgent,
      date: new Date().toISOString(),
      race: net.race,
      track,
      events: [],
      alive: '',
    },
  ];
  hasReport.value = true;
  save();
}
/** ignored before the first online race of this page */
export function raceEvent(text: string) {
  const race = hasReport.value && net.driverOf ? races[races.length - 1] : null;
  if (!race || race.events.length >= 100) return;
  race.events.push(`${new Date().toISOString()} frame ${net.played}: ${text}`);
  save();
}
export function outOfSync(slot: number) {
  const race = races[races.length - 1];
  if (!race || race.frames) return;
  race.frames = [...net.traces].slice(-net.keepTraces).map(([f, v]) => [f, [...v]]);
  raceEvent(`out of sync with slot ${slot}`);
}
export function raceAlive(frame: number) {
  const race = races[races.length - 1];
  if (!race) return;
  // Chrome and Edge only
  const memory = (performance as { memory?: { usedJSHeapSize: number } }).memory;
  race.alive = `frame ${frame}, ping ${net.ping} ms${memory ? `, ${Math.round(memory.usedJSHeapSize / 1e6)} MB` : ''}`;
  save();
}
export function downloadReport() {
  const url = URL.createObjectURL(new Blob([JSON.stringify({ fields: net.traceFields, races })]));
  Object.assign(document.createElement('a'), { href: url, download: 'ctr-races.json' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
