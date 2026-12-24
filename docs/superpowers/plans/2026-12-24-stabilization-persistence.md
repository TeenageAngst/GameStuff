# Stabilization and Persistence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stabilize current collision and room lifecycle behavior, then add minimal in-memory persistent state without changing the established feel.

**Architecture:** Keep the existing ROOMS registry and transient room entities. Add a small `createGameState()` store keyed by compound object IDs and a `player` bucket, passed through the existing `ctx` object. Use Kaplay `exists()` for handler cancellation; existing tests are diagnostic until playtest confirmation.

**Tech Stack:** Vanilla ES modules, vendored Kaplay, Playwright, DDT.

**Spec:** `docs/superpowers/specs/2026-12-24-full-demo-design.md`

## Global Constraints

- Preserve existing room/object IDs, tags, browser globals, and the 800×600 canvas.
- DDT: implement, hand off playtest, wait for confirmation, then add high-level tests.
- No save schema, event bus, or large rewrite in this plan.
- Do not change gameplay collision to satisfy stale constants.

## Review Focus

- Bobbing 40×40 center-anchored gem collision and stable room boundaries.
- Departing-room handlers cancelled while destination-room handlers continue.
- Lamp/switch/director/gem flags persist; enemies and pistons reset intentionally.
- No ghost shadows, duplicate handlers, or old-room interactions.
- Door spawn, camera clamp, fade, and darkness remain unchanged.

### Task 1: Confirm collision behavior

**Files:**
- Diagnostic: `tests/collision.test.js:9-47`
- Conditional gameplay fix: `src/player.js`, `src/objects.js`
- Lock-in test: `tests/collision.test.js`

- [ ] **Step 1: Reproduce diagnostically**

  Run: `node tests/run-all.js collision`

  Expected current result: player stops at `236,216`; treat this as evidence about the stale 32×32 fixture, not as desired behavior.

- [ ] **Step 2: Hand off playtest**

  Test this: Move into the green gem and all four room boundaries while the gem bobs.

  Look for: tunneling, jitter, or inconsistent stopping.

  Correct looks like: the player stops at the current gem edge and clamps cleanly at boundaries.

- [ ] **Step 3: Fix only if confirmed wrong**

  If playtest fails, adjust `src/player.js` or `src/objects.js`, then repeat Step 2. Do not preserve the old `248` expectation.

- [ ] **Step 4: Lock in confirmed behavior**

  After confirmation, update `tests/collision.test.js` to current 40×40 center-anchored gem geometry or a deliberate known 32×32 fixture.

  Run: `node tests/run-all.js collision`

  Expected: PASS.

### Task 2: Fix room-scoped lifecycle cleanup

**Files:**
- Modify: `src/objects.js:251-267`, `src/objects.js:303-331`, `src/objects.js:485-499`
- Modify: `src/lighting.js:311-313`, `src/lighting.js:405-407`
- Diagnostic/lock-in test: `tests/room-cleanup.test.js:24-95`

- [ ] **Step 1: Replace stale destruction predicates**

  Use `exists()` so director, enemy, gem, and lighting handlers cancel when their objects or player no longer exist. Keep `destroyRoom()` as the central entity-destruction point; do not add a second handler registry unless playtesting proves one is necessary.

- [ ] **Step 2: Hand off playtest**

  Test this: Repeatedly transition main → hallway → main and main → empty → main.

  Look for: old pistons, wisps, gems, directors, lights, or interactions continuing after departure.

  Correct looks like: departing-room activity stops immediately; destination-room animation continues normally.

- [ ] **Step 3: Lock in room-scoped lifecycle assertions**

  After confirmation, change `tests/room-cleanup.test.js` to track handlers created during the departing room and ignore legitimate destination-room handlers. The current global count of `7` must not be used as the leak assertion.

  Run: `node tests/run-all.js room-cleanup`

  Expected: PASS. Include assertions that departing-room shadows and interactions are gone while destination-room lighting remains.

### Task 3: Add minimal persistent state

**Files:**
- Create: `src/state.js`
- Modify: `main.js`, `src/rooms.js`, `src/objects.js`

**Interfaces:**
- Consumes: existing `ctx` object and compound object IDs.
- Produces: `createGameState()` returning `{ get(id, key, fallback), set(id, key, value) }`; expose the instance as `window.gameState`.

- [ ] **Step 1: Implement the in-memory store**

  `createGameState()` returns the two methods above. Use compound IDs such as `main.environment.light` as `id`; do not add localStorage yet.

- [ ] **Step 2: Wire state through existing context**

  Pass the instance as `ctx.state` through `createRooms()` and object factories. Persist lamp `lightOn`, director `angle`, switch nub state, and gem/speed state by ID. Keep enemies and pistons transient.

- [ ] **Step 3: Hand off playtest**

  Test this: Toggle a lamp, switch, director, and speed gem; transition away and back.

  Look for: reset lamps/doors/director angle or missing collected state.

  Correct looks like: persistent flags remain while enemies and pistons reset.

- [ ] **Step 4: Lock in high-level persistence tests**

  After confirmation, add browser tests using `window.gameState` and room transitions.

  Run: `npm test`

  Expected: all existing and newly confirmed tests pass.

### Task 4: Verify the stabilized baseline

- [ ] Run: `npm test`

  Expected: all existing test files pass after the confirmed fixture/lifecycle updates.

- [ ] Hand off final smoke playtest: main → empty → hallway → main, checking doors, camera, lighting, and interaction.

  Correct looks like: no ghost shadows, stale lights, duplicate handlers, or old-room interactions.

- [ ] **Step 2: Lock in transition smoke coverage**

  After final playtest confirmation, add a browser test for door spawn, camera clamp, fade/darkness, and absence of ghost shadows or old-room interactions.

  Run: `npm test`

  Expected: PASS.
