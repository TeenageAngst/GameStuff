# Presentation and Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add title/pause/journal UI, save/continue, procedural audio, and basic accessibility without requiring external assets.

**Architecture:** Keep menus in a focused DOM module, add a versioned localStorage save store around GameState, and use procedural WebAudio for ambience and cues. Preserve the existing sprites and procedural background.

**Tech Stack:** Vanilla ES modules, HTML/CSS, WebAudio, localStorage, Playwright, DDT.

**Spec:** `docs/superpowers/specs/2026-12-24-full-demo-design.md`

## Global Constraints

- Continue restores the last checkpoint room/spawn and all persistent state; transient enemies reset.
- Auto-save on room transition, checkpoint/lamp activation, and memory-seal pickup; the pause menu can also save.
- Missing or corrupt save data falls back cleanly to New Game.
- Narrative gems persist a `read` flag by compound object ID; the journal lists read fragments and missing optional gems never block completion.
- Existing art and procedural background remain the baseline. Blender is optional for later headless asset work and is not required for demo acceptance.
- DDT: implement, playtest, confirm, then lock in high-level tests.

## Review Focus

- Continue with no save or corrupt save data.
- Audio does not block input or violate browser autoplay policies.
- Menus and journal never gate story completion.
- Reduced-motion and colorblind-safe cues remain usable.
- Save/continue does not restore stale room handlers.

### Task 1: Save and continue

**Files:**
- Create: `src/save.js`
- Modify: `src/state.js`, `src/rooms.js`, `main.js`

**Interfaces:**
- Produces: `createSaveStore(storage = localStorage)` returning `{ save(state), load(), clear() }`.
- `save` writes versioned JSON; `load` returns a snapshot or `null`; `clear` removes the save.

- [ ] **Step 1: Implement the save store**

  Serialize persistent GameState and checkpoint data. Do not serialize transient room entities.

- [ ] **Step 2: Add automatic save hooks**

  Save on room transition, checkpoint/lamp activation, and memory-seal pickup. Add pause-menu save and clear/reset.

- [ ] **Step 3: Hand off playtest**

  Test this: Progress, reload the page, choose Continue, then repeat with no save and with corrupt save data.

  Look for: lost persistent flags, stale enemies, or a broken title screen.

  Correct looks like: Continue restores the checkpoint and persistent state; invalid saves fall back cleanly.

- [ ] **Step 4: Lock in confirmed save behavior**

  After confirmation, add high-level browser tests for save/continue, invalid-save fallback, and room transitions after load with no stale handlers.

### Task 2: Title, pause, and journal UI

**Files:**
- Create: `src/menu.js`
- Modify: `index.html`, `src/ui.js`, `src/texts.js`, `main.js`

**Interfaces:**
- Produces: `showTitle()`, `showPause()`, `showJournal(state)`, and `hideMenus()` in `src/menu.js`.
- Keeps: the existing message-box UI in `src/ui.js`.

- [ ] **Step 1: Implement menu and journal presentation**

  Add New Game/Continue, pause/resume/save/reset/controls, and a journal that reads persistent narrative `read` flags and lists read fragments plus memory seals.

- [ ] **Step 2: Hand off playtest**

  Test this: Open each menu, collect narrative gems, and open the journal during play.

  Look for: input leaking through menus or journal entries blocking progression.

  Correct looks like: menus pause input cleanly and the journal is optional reference only.

- [ ] **Step 3: Lock in confirmed menu behavior**

  After confirmation, add high-level browser tests for menu input and journal rendering, including an assertion that closing the journal does not change progression state.

### Task 3: Procedural audio and accessibility

**Files:**
- Create: `src/systems/audio.js`
- Modify: `index.html`, `src/ui.js`, `src/menu.js`

**Interfaces:**
- Produces: `initAudio()`, `playCue(name)`, and `setAmbience(name)`.
- Audio starts only after a user gesture.

- [ ] **Step 1: Add procedural ambience and interaction cues**

  Use WebAudio oscillators/gain envelopes; no external audio files are required.

- [ ] **Step 2: Add basic accessibility options**

  Add reduced-motion and colorblind-safe lighting cues through the pause menu. Exact audio mixing remains an implementation detail.

- [ ] **Step 3: Hand off playtest**

  Test this: Start audio through the title screen, toggle each accessibility option, and play through several interactions.

  Look for: blocked input, harsh audio, or reliance on color alone.

  Correct looks like: audio starts cleanly and accessibility options have observable effect.

- [ ] **Step 4: Lock in confirmed UI/accessibility behavior**

  After confirmation, add high-level browser tests for audio initialization and accessibility toggles.

### Task 4: Final demo validation

- [ ] Run: `npm test`

  Expected: all confirmed tests pass.

- [ ] Hand off final playtest: complete the demo, use Continue after reload, and reach both endings.

  Correct looks like: a cohesive 20–30 minute demo with no external asset dependency, stale handlers, or progression blockers.
