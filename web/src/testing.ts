import { vi } from 'vitest';
import { type Component, createApp, nextTick } from 'vue';
import type { RoomMessage } from './engine/net.ts';

/** The server's end of a socket. Like a real one, it closes after the current code. */
export class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  static get last() {
    return FakeSocket.all[FakeSocket.all.length - 1];
  }
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  onopen?: () => void;
  onmessage?: (e: { data: string }) => void;
  onclose?: () => void;
  query: URLSearchParams;
  constructor(url: string) {
    this.query = new URL(url).searchParams;
    FakeSocket.all.push(this);
  }
  send(text: string) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    queueMicrotask(() => this.onclose?.());
  }
  accept() {
    this.readyState = 1;
    this.onopen?.();
  }
  async receive(message: object) {
    this.onmessage?.({ data: JSON.stringify(message) });
    await settle();
  }
  sentOf(t: string) {
    return this.sent.filter((m) => m.t === t);
  }
}

export const settle = async () => {
  for (let i = 0; i < 5; i++) await nextTick();
};

/** A page load: fresh stores (import them after this), this browser's saved values, this URL. */
export function loadPage(url = '/', saved: Record<string, string> = {}) {
  vi.resetModules();
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: false })); // not in jsdom
  Object.defineProperty(navigator, 'getGamepads', { value: () => [], configurable: true });
  FakeSocket.all = [];
  localStorage.clear();
  for (const [key, value] of Object.entries(saved)) localStorage.setItem(key, value);
  history.replaceState(null, '', url);
  document.body.innerHTML = '';
}

export function mount(component: Component, props = {}) {
  const root = document.body.appendChild(document.createElement('div'));
  createApp(component, props).mount(root);
  return root;
}
export const byId = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as T;
export async function type(id: string, text: string) {
  byId(id).value = text;
  byId(id).dispatchEvent(new Event('input'));
  await settle();
}
export async function click(id: string) {
  byId(id).click();
  await settle();
}

const NAMES = ['Ann', 'Bob', 'Cid'];
/** players in slots 0, 1..., with these characters */
export const room = (characters: number[], changes: Partial<RoomMessage> = {}): RoomMessage => ({
  t: 'room',
  host: 0,
  track: 3,
  laps: 3,
  cheats: 0,
  difficulty: 1,
  bots: null,
  cup: 0,
  cupRace: 0,
  points: Array(16).fill(0),
  players: characters.map((character, slot) => ({ slot, name: NAMES[slot], character, inLobby: true })),
  ...changes,
});
