# Content and Finale Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the mirror, stair, and Heart Lamp rooms, prism beam puzzles, the final wisp encounter, and two endings.

**Architecture:** Use data-driven room definitions with the existing room registry and GameState. Build new content from current object factories and lighting systems rather than introducing a new engine or entity framework.

**Tech Stack:** Vanilla ES modules, vendored Kaplay, Playwright, DDT.

**Spec:** `docs/superpowers/specs/2026-12-24-full-demo-design.md`

## Global Constraints

- The mirror unlocks only after both existing memory seals are recovered.
- The player starts with the Aperture, flares, and shadow-step; the Prism is found in the mirror room.
- **Q** cycles tools. The director handle rotates the beam; its prism socket toggles the Prism only while equipped.
- A deployed Prism splits the beam into two at ±20°.
- The final wisp must be driven off before either ending unlocks. Narrative gems are optional and never gate completion.
- Door `opened` state must have defined gameplay semantics for progression gates and be covered by tests; do not leave a write-only flag.
- New room definitions must tag room-owned objects with `room:<roomId>` so lifecycle cleanup can track them.
- DDT: implement, playtest, confirm, then lock in high-level tests.

## Review Focus

- Door ordering cannot soft-lock the player.
- Prism socket input works only with the correct equipped tool.
- Split beams activate both intended receptors without duplicate lighting handlers.
- The ending choice remains locked until the final wisp is driven off.
- Missing optional narrative gems never block the finale.

### Task 1: Data-driven rooms and progression gate

**Files:**
- Create: `src/data/rooms/mirror.js`, `src/data/rooms/stair.js`, `src/data/rooms/heart.js`
- Create: `src/systems/progression.js`
- Modify: `src/rooms.js`, `src/state.js`

**Interfaces:**
- Produces: `hasBothSeals(state)` returning true only when both memory-seal flags are set.
- Room definitions use the existing `{ darkness, build, playerPos }` shape.

- [ ] **Step 1: Add room definitions and registry entries**

  Create the three rooms using existing object factories and room IDs.

- [ ] **Step 2: Gate the mirror door**

  Use `hasBothSeals(state)` for the mirror door condition; keep the stair and Heart Lamp behind the mirror.

- [ ] **Step 3: Hand off playtest**

  Test this: Try the mirror door with zero, one, and two seals.

  Look for: premature unlock or a soft-lock after completing both rooms.

  Correct looks like: the mirror opens only after both seals.

- [ ] **Step 4: Lock in confirmed progression behavior**

  After confirmation, add a high-level browser test for door gating.

### Task 2: Prism tool and split beam

**Files:**
- Create: `src/systems/beam.js`
- Modify: `src/objects.js`, `src/lighting.js`, `src/hud.js`, `src/state.js`

**Interfaces:**
- Produces: `splitBeamAngles(angle)` returning `[angle - 20, angle + 20]`.
- Produces: `createPrismSocket(ctx, director)` returning an interactable socket.
- Uses: `player.equipped` and `player.prismDeployed` state keys.

- [ ] **Step 1: Implement tool cycling and prism deployment**

  **Q** cycles Aperture/Prism after the Prism is collected. The socket toggles deployment only while Prism is equipped.

- [ ] **Step 2: Implement split-beam lighting**

  Use `splitBeamAngles(angle)` to create two beam targets without duplicating room handlers.

- [ ] **Step 3: Hand off playtest**

  Test this: Equip Aperture and Prism, rotate the director, and toggle the prism socket.

  Look for: socket working with the wrong tool, one beam instead of two, or stale lighting after room exit.

  Correct looks like: tool-specific interaction and two clean beams.

- [ ] **Step 4: Lock in confirmed prism behavior**

  After confirmation, add pure tests for `splitBeamAngles` and a browser test for socket/tool interaction and single-registration split lighting.

### Task 3: Heart Lamp finale and endings

**Files:**
- Modify: `src/data/rooms/heart.js`, `src/objects.js`, `src/ui.js`, `src/texts.js`, `src/state.js`

**Interfaces:**
- Produces: `driveOffFinalWisp(state)` setting `heart.wispDrivenOff`.
- Produces: `chooseEnding(state, choice)` setting `heart.ending` to `wake` or `dream`.

- [ ] **Step 1: Implement the final encounter**

  Aligning three beams exposes the final wisp. Existing light and flare mechanics drive it off and set `heart.wispDrivenOff`.

- [ ] **Step 2: Implement the ending choice**

  After the wisp is driven off, interacting with the Heart Lamp presents wake/dream choices and short epilogue text.

- [ ] **Step 3: Hand off playtest**

  Test this: Reach the Heart Lamp, try interacting before driving off the wisp, then complete the encounter and choose each ending.

  Look for: early ending access, blocked completion, or missing epilogue text.

  Correct looks like: the choice unlocks only after the wisp is driven off, and both endings complete cleanly.

- [ ] **Step 4: Lock in confirmed finale behavior**

  After confirmation, add high-level browser tests for ending gating and both endings.

### Task 4: Verify the complete content route

- [ ] Run: `npm test`

  Expected: all confirmed tests pass.

- [ ] Hand off full-route playtest: both memory-room orders, mirror unlock, prism puzzle, stair, and both endings.

  Correct looks like: no soft-locks, no optional-gem dependency, and clean transitions throughout.

- [ ] **Step 2: Lock in optional-content coverage**

  After confirmation, add a browser test that reaches an ending without collecting optional narrative gems.

  Run: `npm test`

  Expected: PASS.
