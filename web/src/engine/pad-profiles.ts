import type { Layout } from './pads.ts';

// Button layouts for gamepads the browser does not recognize (its Gamepad API "mapping" is not "standard").
// Data only: add a pad here without touching pads.ts.
//
// Key: "vendor:product" in lowercase hex, as shown by the gamepad test page (/#/pad-test).
// Get a layout: click "Remap buttons" in the controls panel, then "Copy as profile", and paste it below.
// Buttons are named after the PlayStation pad the game was made for, by position:
//   cross = bottom face button (accelerate), circle = right, square = left, triangle = top.
// Sources: "b1" = button 1, "a6+" / "a6-" = axis 6 pushed to + / -, "h9" = d-pad reported as a hat on axis 9.
// sticks: axis numbers of [left X, left Y, right X, right Y].
export const PAD_PROFILES: Record<string, Layout> = {
  // PowerA wired controller for Nintendo Switch. Checked: Chrome on Windows.
  '20d6:a713': {
    name: 'PowerA Switch wired controller',
    cross: 'b1',
    circle: 'b2',
    square: 'b0',
    triangle: 'b3',
    l1: 'b4',
    r1: 'b5',
    l2: 'b6',
    r2: 'b7',
    select: 'b8',
    start: 'b9',
    l3: 'b10',
    r3: 'b11',
    up: 'h9',
    down: 'h9',
    left: 'h9',
    right: 'h9',
    sticks: [0, 1, 2, 5],
  },
};
