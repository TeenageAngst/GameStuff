# Core Gameplay and HUD Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Connect the existing HUD mock state to real health, ammo, equipment, and power, and add a basic memory-seal objective using the existing rooms.

**Architecture:** Extend the in-memory GameState from the stabilization plan with subscriptions and player-stat keys. Keep presentation in the DOM HUD and gameplay rules in focused systems modules. Use checkpoint rewind rather than run reset.

**Tech Stack:** Vanilla ES modules, vendored Kaplay, DOM/CSS, Playwright, DDT.

**Spec:** `docs/superpowers/specs/2026-12-24-full-demo-design.md`

## Global Constraints

- Build on `createGameState()` from the stabilization plan; do not create a second state source. Player stats use the `player` bucket; room objects keep their compound IDs for room state.
- Controls: arrows move, **E** interacts, **Space** flares, **Shift** shadow-steps, **Q** cycles tools.
- Health is six pips; ammo maximum is three; power is 0–100; shadow-step costs 25 power.
- The player starts with the Aperture, flares, and shadow-step after the main-room tutorial. The Prism remains locked until the content plan.
- DDT: implement, playtest, confirm, then lock in high-level tests.

## Review Focus

- HUD updates without feedback loops or stale mock setters.
- Resource exhaustion never creates a dead end.
- Death rewind preserves seals, lamps, doors, and narrative while resetting transient enemies.
- `hallway1` can be completed first because both abilities are available.
- HUD and objective text remain readable at the existing canvas size.

### Task 1: State subscriptions and real HUD

**Files:**
- Modify: `src/state.js`, `src/hud.js`, `main.js`

**Interfaces:**
- Produces: `state.subscribe(listener)` returning an unsubscribe function; existing `get`/`set` remain unchanged.
- Keeps: existing DOM ids/classes and browser globals.

- [ ] **Step 1: Extend the state store**

  Add `subscribe(listener)` and notify listeners after `set`. Do not add storage yet.

- [ ] **Step 2: Replace mock HUD setters**

  Drive health, ammo, equipped item, and power from `player` state keys while preserving the current DOM structure.

- [ ] **Step 3: Hand off playtest**

  Test this: From the console, set `player.health`, `player.ammo`, `player.power`, and `player.equipped` through `window.gameState`.

  Look for: HUD values not updating or updating twice.

  Correct looks like: each change appears once in the existing side panel.

- [ ] **Step 4: Lock in confirmed HUD behavior**

  After confirmation, add a high-level browser test for state → DOM rendering.

### Task 2: Resources, damage, and checkpoint rewind

**Files:**
- Create: `src/systems/resources.js`
- Modify: `src/player.js`, `src/objects.js`, `src/rooms.js`, `src/hud.js`

**Interfaces:**
- Produces: `useFlare(state)` returning `true` when a charge was spent, otherwise `false`.
- Produces: `shadowStep(state, player)` returning `true` when the dash started, otherwise `false`.
- Produces: `damagePlayer(state, amount)` applying health, knockback, and invulnerability frames.
- Produces: `rewindPlayer(state)` restoring checkpoint room/spawn, full health, at least one ammo charge, and power of at least 50.

- [ ] **Step 1: Implement resource and damage rules**

  Flare consumes one ammo charge and creates a radial light burst. Shadow-step consumes 25 power and grants a short dash with brief invulnerability. Wisp contact uses the existing knockback and 1.2-second invulnerability window.

- [ ] **Step 2: Implement checkpoint rewind**

  Store the latest room-entry or lamp-activation checkpoint. On death, preserve persistent flags, reset transient enemies/projectiles, and restore resources according to the interface above.

- [ ] **Step 3: Hand off playtest**

  Test this: Use flares and shadow-step until resources are low, then take wisp contact until health reaches zero.

  Look for: negative resources, dead-end states, lost seals/lamps/doors, or persistent enemy handlers.

  Correct looks like: abilities stop cleanly at zero cost, and death rewinds without losing persistent progress.

- [ ] **Step 4: Lock in confirmed resource/rewind behavior**

  After confirmation, add high-level browser tests for resource spending and death rewind.

### Task 3: Basic objective and memory seal

**Files:**
- Create: `src/systems/objective.js`
- Modify: `src/rooms.js`, `src/texts.js`, `src/ui.js`, `src/state.js`

**Interfaces:**
- Produces: `getObjective(state)` returning the current objective string.
- Uses: `empty.memorySeal` and `hallway1.memorySeal` state keys.

- [ ] **Step 1: Add the vertical-slice objective**

  Show the current objective through the existing message/journal presentation. Completing a room light puzzle sets its memory-seal flag.

- [ ] **Step 2: Hand off playtest**

  Test this: Complete `empty` and `hallway1` in either order.

  Look for: missing objective updates or a seal resetting after transition.

  Correct looks like: the objective advances and each seal persists.

- [ ] **Step 3: Lock in confirmed objective behavior**

  After confirmation, add a high-level browser test for objective progression.

### Task 4: Verify the vertical slice

- [ ] Run: `npm test`

  Expected: all confirmed tests pass.

- [ ] Hand off vertical-slice playtest: main → empty/hallway → main, using both abilities and dying once.

  Correct looks like: clear objective feedback, working HUD, persistent progress, and clean rewind.

- [ ] **Step 2: Lock in vertical-slice coverage**

  After confirmation, add a browser test for either memory-room order, ability availability in `hallway1`, and resource exhaustion without dead ends.

  Run: `npm test`

  Expected: PASS.
