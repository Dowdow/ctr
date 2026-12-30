import { expect, test, vi } from 'vitest';
import { loadPage, mount, settle } from '../testing.ts';

async function load(saved = {}) {
  loadPage('/', saved);
  const { prefs } = await import('./prefs.ts');
  const { Module } = await import('../engine/module.ts');
  const { pads } = await import('../engine/pads.ts');
  const volume = vi.fn();
  Object.assign(Module, { _WebRace_SetVolume: volume });
  return { prefs, volume, pads, Module };
}

test('volume, mute and rendering are restored, then follow the page', async () => {
  const { prefs, volume, Module } = await load({ 'ctr-volume': '40', 'ctr-muted': '1', 'ctr-render': '1' });
  expect({ ...prefs }).toMatchObject({ volume: 40, muted: true, render: 1 });
  prefs.volume = 60; // moving the slider unmutes
  await settle();
  expect(volume).toHaveBeenLastCalledWith(60);
  prefs.muted = true;
  prefs.render = 8;
  await settle();
  expect(volume).toHaveBeenLastCalledWith(0);
  expect([localStorage.getItem('ctr-volume'), localStorage.getItem('ctr-muted')]).toEqual(['60', '1']);
  expect(Module.ctrRenderScale).toBe(8);
});

test('the volume is given to the engine once it has its window', async () => {
  const { volume } = await load({ 'ctr-volume': '40' });
  const { game } = await import('./game.ts');
  game.windowReady = true;
  await settle();
  expect(volume.mock.calls).toEqual([[40]]);
});

test('rumble: off by default, felt when turned on or changed, silent when turned off', async () => {
  const { prefs, pads } = await load();
  const buzz = vi.spyOn(pads, 'buzz').mockImplementation(() => {});
  expect(pads.rumbleLevel).toBe(0);
  prefs.rumble = true;
  prefs.rumbleLevel = 50;
  await settle();
  expect([pads.rumbleLevel, buzz.mock.calls.length]).toEqual([0.5, 1]);
  prefs.rumble = false;
  await settle();
  expect([pads.rumbleLevel, buzz.mock.calls.length]).toEqual([0, 1]);
});

test('keys of an AZERTY keyboard, learned from what is typed', async () => {
  loadPage();
  const controls = await import('./controls.ts');
  expect(controls.keyIcons('KeyW')).toEqual([{ icon: 'keyboard_w', label: 'KeyW' }]);
  dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'z' }));
  expect(controls.keyIcons('KeyW')).toEqual([{ icon: 'keyboard_z', label: 'Z' }]);
  expect(controls.layoutKnown.value).toBe(true);
  expect(controls.keyIcons('race:l1').map((k) => k.icon)).toEqual(['keyboard_shift']); // one Shift, not two
});

test('"Copied" goes back to "Copy as profile" when the gamepad\'s layout changes', async () => {
  loadPage();
  const pad = { id: 'Test pad', index: 0, connected: true, mapping: 'standard', axes: [0, 0], buttons: [] };
  Object.defineProperty(navigator, 'getGamepads', { value: () => [pad], configurable: true });
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => {} }, configurable: true });
  const { pads } = await import('../engine/pads.ts');
  vi.spyOn(pads, 'source').mockReturnValue('custom');
  const root = mount((await import('../components/controls/PadInfo.vue')).default);
  const copy = () => [...root.querySelectorAll('button')].pop() as HTMLButtonElement;
  copy().click();
  await settle();
  expect(copy().textContent).toBe('Copied');
  dispatchEvent(new Event('gamepadconnected'));
  await settle();
  expect(copy().textContent).toBe('Copy as profile');
});
