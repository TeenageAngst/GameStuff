# HUD side panel (left of canvas) — design

Date: 2026-11-12

## Intent

The player is starting UI/UX work, but the game has no HUD yet, and equipment /
magic systems do not exist in the game. Add a placeholder side panel so the
look and feel can be iterated on now, without waiting for those systems.

## Goals

- A panel immediately to the left of the game canvas (DOM, in the page — not
  inside the canvas).
- Four display-only elements: health, ammo, equipped item, magical power.
- Driven by a mock state object with setter functions, so values can be
  changed from the console while playtesting.

## Non-goals

- No game wiring: nothing in the game reads or writes the panel yet.
- No interactivity (hover/click states) — display only for now.
- No real sprites: simple shapes/text placeholders until art is decided.
- No changes to the 800×600 canvas, its view, or the in-canvas message-box UI.

## Constraints

- The page currently centers the canvas on a black background; the combined
  panel + canvas group should stay centered.
- Stack is kaplay (vendored) + vanilla ES modules + Playwright tests against a
  served page; the panel should follow suit (plain DOM/CSS, module in `src/`).

## Approaches (considered → chosen)

1. **DOM panel beside the canvas — chosen.** Plain HTML/CSS element directly
   left of the canvas; JS updates its values. The only approach that matches
   "outside the game panel"; fastest to iterate in devtools/CSS; zero
   interference with the game view.
2. In-canvas HUD at the left edge of the kaplay view — rejected: it is inside
   the game panel and overlaps the play area.
3. Widen the canvas and draw a left column — rejected: changes the 800×600
   viewport that existing coordinates assume, and is still inside the canvas.

## Decisions (from the conversation)

- Placement: panel flush against the canvas's left edge; panel + canvas stay
  centered on the page.
- Elements (top to bottom): health (bar + number), ammo (number), equipped
  item (icon slot + label), magical power (bar).
- State: small mock object exposed as `window.hud` — initial values plus
  setters (e.g. `hud.setHealth(30)`); nothing else reads it yet.
- Visuals: simple placeholder styling (dark panel, thin bars, monospace
  text); exact pixels left to the builder, to be refined during playtesting.

## Left to the builder

- Exact sizes, spacing, colors, fonts.
- Code layout: `src/hud.js` built from JS (consistent with the other
  `src/` modules) plus CSS in `index.html`, wired up in `main.js`.
- Keep the DOM inspectable (stable element ids/classes) so later tests can
  assert against it.

## Testing

Per project convention (Development Driven Testing): implement first, hand
off to the player with console commands to try, and only after the player
confirms the behavior, write a high-level test locking mock state → DOM
rendering.
