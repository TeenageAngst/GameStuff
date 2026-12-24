# Full Demo Design: The Last Aperture

Date: 2026-12-24  
Status: Proposed full-demo architecture based on the existing surreal exploration tech demo

## 1. Intent

Turn the current three-room exploration prototype into a complete, cohesive browser game demo. Preserve the prototype's three technical pillars—narrative delivery, environmental manipulation, and player-state alteration—but give them a shared purpose.

The demo should be a 20–30 minute complete experience with a clear objective, escalating rooms, meaningful resources, a final encounter, and at least two endings. It should feel like a finished small game, not a collection of disconnected mechanics.

## 2. High Concept

**The Last Aperture** is a surreal top-down exploration game about carrying a small light through a house that is forgetting itself.

The player is a small lantern-bearing figure moving through rooms that feel like memories of a home. Colored lamps illuminate safe paths; shadow wisps are the fears and absences left behind when those memories are neglected. The player must recover three memory seals, relight the Heart Lamp, and decide whether to wake the house or let it continue dreaming.

Light is the central verb. Shadow is the central obstacle. Narrative gems reveal what the house remembers, while light puzzles determine how the player can move, fight, and survive.

## 3. Player Experience

- Explore a hub-and-spoke house of six rooms.
- Read narrative gems and collect memory seals.
- Toggle lamps, rotate the light director, and split beams with a prism.
- Use flares and shadow-stepping to escape or repel wisps.
- Manage health, flare charges, magical power, and equipment.
- Reach the Heart Lamp and choose between two endings.
- Resume from a save without losing puzzle or narrative progress.

Death is a rewind, not a run reset. The rewind point is the last checkpoint: the most recent room entered through a door or lamp activated in that room. A checkpoint stores the room ID and a safe spawn position; if no checkpoint exists, the player returns to the main-room entrance. On rewind, health is full, ammo is at least one charge, power is at least 50, enemies and projectiles reset, and all persistent progress remains.

## 4. Goals, Non-Goals, and Anti-Goals

### Goals

- Make the existing lighting, interaction, narrative, and player-state systems support one coherent loop.
- Give the player an objective, a beginning, a middle, and an ending.
- Make room state and narrative progress persist across transitions.
- Connect the existing HUD mock state to real gameplay systems.
- Retain the dark, neon-lit, surreal presentation and the current procedural background.
- Keep the project browser-based, offline-capable, and maintainable with the current stack.

### Non-Goals

- Multiplayer, 3D, or a large open world.
- A complex inventory, crafting, or RPG character system.
- A full engine migration or a large external asset pipeline.
- A long campaign or extensive save-data features beyond demo continue/reset.

### Anti-Goals

- Adding features without a shared player loop.
- Turning exploration into a combat-heavy action game.
- Punishing players with repeated loss of progress.
- Leaving the HUD disconnected from actual stats.
- Expanding content before room lifecycle and persistence problems are fixed.

## 5. Constraints

- Existing stack: vendored Kaplay, vanilla ES modules, HTML/CSS, and Playwright browser tests.
- Existing 800×600 game canvas and DOM side panel.
- Existing sprites and procedural art should remain the baseline; optional external art or audio can be added later.
- Preserve the pure shadow-geometry calculations and the existing room/object ID conventions where practical.
- Follow the project's development-driven testing workflow: implement, playtest, confirm behavior, then add high-level tests that lock in the confirmed behavior.

## 6. Approaches Considered

### 1. Incremental evolution of the current game — chosen

Keep the current modules and expand them with persistent game state, data-driven room definitions, real player systems, and new content. This is the lowest-risk way to preserve the working lighting and interaction systems while turning the prototype into a complete demo.

### 2. Rewrite the current game on the same stack

Build a new entity/component architecture and replace most existing modules. This could produce a cleaner foundation, but it would risk losing working lighting behavior, art, and tests without making the demo faster to deliver.

### 3. Migrate to another engine

Move to a different engine for more built-in tooling. This is rejected because the current browser stack already supports the intended presentation and the migration would create a much larger unrelated project.

## 7. World and Progression

The main room remains the hub. The first two memory rooms can be completed in either order. The mirror room unlocks after both seals are recovered, followed by the final approach and Heart Lamp.

| Room | Role | Established or new content |
| --- | --- | --- |
| `main` — The Front Room | Hub and tutorial | Existing narrative gem, lamp, speed gem, and doors; introduces movement, interaction, light, and the memory-seal objective |
| `empty` — The Empty Room | First memory: Warmth | Existing wall switch and rotating light director; teaches beam aiming and introduces a passive wisp |
| `hallway1` — The Long Hall | Second memory: Fear | Existing pistons and patrolling wisps; combines light management, flares, and shadow-stepping |
| `mirror` — The Mirror Room | Third memory: Longing | New prism equipment and split-beam puzzle; introduces shadow gates that require darkness or a shadow-step |
| `stair` — The Dark Stair | Final approach | New compact gauntlet using alternating light and dark routes, enemy pressure, and resource refills |
| `heart` — The Heart Lamp | Finale | Align three beams to expose the final wisp, drive it off, and choose an ending |

The player starts with the Aperture, flares, and shadow-step. The main-room tutorial introduces **E**, **Space**, and **Shift** before either memory door is opened, so `hallway1` can be completed first without missing an ability. The Prism is found in the mirror room.

Each memory room contains one required memory seal and several optional narrative gems. Narrative gems are strictly optional collectibles. They provide lore and hints but never gate doors, seals, or endings; required clues are also shown in environmental cues and the journal objective text.

The final wisp must be driven off with the existing light and flare mechanics before either ending unlocks. Aligning the beams alone is insufficient; after the wisp is gone, interacting with the Heart Lamp presents the wake/dream choice.

## 8. Core Systems

### Movement and Interaction

The player moves with the existing arrow controls and interacts with overlapping objects using **E**. Interaction results should always have immediate visual or audio feedback. Doors fade between rooms while preserving persistent state.

### Light and Shadow

Lamps create colored light pools. Light slows or repels wisps and restores magical power. Darkness allows certain shadow gates to open but makes wisps more aggressive. The existing static/dynamic lighting split should be retained.

The light director remains a physical, rotatable object. Its aperture aims a beam at receptors, opens doors, or reveals paths. Later puzzles use a prism to split the beam into multiple targets.

### Wisps

The existing sinusoidal patrol behavior is the baseline. Wisps become more aggressive in darkness, retreat or slow in strong light, and damage the player on contact with knockback and invulnerability frames.

Later variants include a listener that investigates flare noise and a warden that guards a memory seal. The final encounter combines those behaviors with the Heart Lamp puzzle.

### Resources and HUD

The existing DOM side panel becomes a real HUD:

| HUD element | Gameplay meaning |
| --- | --- |
| Health | Six pips; wisp contact removes one pip |
| Ammo | Flare charges, maximum three; **Space** creates a radial light burst that repels and damages wisps |
| Equipped item | Current light tool, such as the Aperture or Prism |
| Power | Magical reserve; **Shift** performs a short shadow-step with brief invulnerability |

Flare charges refill at lit lamps. Power regenerates in light. Running out of resources should create a recovery route, not a dead end.

Use **Q** to cycle between equipped light tools. The director has two interaction points: its handle rotates the beam, and its prism socket toggles the Prism only while it is equipped. With the Prism deployed, the beam splits into two at ±20°; with the Aperture equipped, the socket is inert. The HUD updates immediately when the tool changes.

### Items and Player State

Narrative gems store story fragments and clues. The existing speed gem remains a walk/run toggle with clear feedback. Memory seals are permanent progression flags. Later upgrades can increase lantern radius or maximum power, but only after the core loop is stable.

### Puzzles and Objectives

Puzzles use the existing mechanics rather than introducing unrelated systems:

- Turn on a circuit of lamps to open a door.
- Rotate the director so its beam hits a receptor.
- Use darkness to open a shadow gate.
- Split a beam with the prism to activate two receptors.
- Recover a memory seal after completing the room's light puzzle.

The current objective should always be visible through a short message, journal entry, or environmental cue.

## 9. Narrative and Presentation

The story is melancholy and surreal rather than gore-based horror. The house is a memory, the wisps are its fears, and the player is another fragment trying to find their way home.

The demo includes:

- A title screen with **New Game** and **Continue**.
- A pause menu with resume, save/reset, and controls.
- A journal listing collected narrative fragments and memory seals.
- A final choice: wake the house with light, or leave it dreaming in shadow.
- Short epilogue text for each ending.

Progress auto-saves on room transition, checkpoint or lamp activation, and memory-seal pickup; the pause menu can also save. **Continue** restores the last checkpoint room and spawn plus all persistent state, while transient enemies reset.

Presentation retains the tan humanoid, warm lamps, purple/cyan wisps, procedural nebulae, particles, and dark monospace HUD. Optional audio can begin with procedural WebAudio ambience and interaction cues so the demo does not depend on external assets.

## 10. Technical Architecture

The key architectural change is separation of **persistent game state** from **transient room entities**.

- `GameState` stores seals, lamp states, opened doors, narrative entries, upgrades, current room, player stats, and save metadata.
- Room definitions describe what should exist in a room.
- Room instances create transient entities for a visit. Enemies may reset on re-entry, but puzzle flags and collected items must not reset.
- A small event system notifies the HUD, audio, and narrative UI when state changes.
- Room transition and save code live outside individual object factories.

Suggested module organization, migrating incrementally rather than rewriting everything at once:

| Area | Responsibility |
| --- | --- |
| `main.js` | Bootstrap title, game, and existing browser-test globals |
| `src/game.js` | High-level game flow and room transitions |
| `src/state.js` | Persistent state, events, and save/load schema |
| `src/rooms.js` | Room registry, construction, destruction, and camera |
| `src/data/rooms/` | Data-driven room and object definitions |
| `src/entities/` | Player, enemies, and interactable behavior |
| `src/systems/` | Interaction, resources, combat, and audio |
| `src/lighting.js` / `src/shadowGeometry.js` | Lighting rendering and pure shadow calculations |
| `src/ui.js` / `src/hud.js` / `src/texts.js` | Narrative, menus, journal, and HUD presentation |

Lifecycle rules must be explicit. Use Kaplay's `exists()` API rather than `.destroyed`, and give every room object a central disposal path for update handlers, timers, and lighting registrations.

## 11. Rough-Edge Remediation Order

1. Resolve the current collision failure by determining whether the test fixture is stale or the gameplay collision is wrong.
2. Fix room cleanup using `exists()` and centralized disposal; verify that no update handlers survive room transitions.
3. Introduce persistent game state before adding more rooms.
4. Connect the HUD mock state to real health, ammo, equipment, and power systems.
5. Add the objective, memory seals, final room, and ending.
6. Add audio, menus, journal, save/continue, accessibility, and balance polish.

## 12. Delivery Roadmap

### Milestone 0 — Stabilize

Fix the existing collision and room-cleanup failures, establish persistent state, and verify clean room transitions.

### Milestone 1 — Vertical Slice

Connect the existing main, empty, and hallway rooms into a short playable arc with a real objective, one memory seal, basic resources, and one complete wisp encounter.

### Milestone 2 — Complete Content

Add the mirror, stair, and Heart Lamp rooms; prism puzzle, final encounter, narrative, and both endings.

### Milestone 3 — Polish

Add procedural audio, title/pause/journal UI, save/continue, accessibility options, resource balance, and final presentation passes.

New rooms should not be added until the preceding milestone is playable from start to finish.

## 13. Testing and Acceptance

Use the existing Playwright runner for browser-level verification and pure logic tests for state and shadow calculations. Follow development-driven testing for subjective game feel: implement the behavior, hand it off for playtesting, wait for confirmation, and only then add high-level regression tests.

The finished demo is accepted when:

- A player can understand the objective and complete a full 20–30 minute playthrough.
- Lamp, door, seal, narrative, and equipment states persist across room transitions.
- Death rewinds correctly without losing progress.
- Both endings are reachable.
- Save/continue restores the demo correctly.
- Room transitions produce no surviving update handlers.
- Existing tests are resolved and new high-level tests cover the confirmed complete loop.
- The game remains responsive in the browser without external asset dependencies.

## 14. Left to the Builder

Exact room layouts, final art styling, audio mixing, balance numbers, save-schema details, and accessibility presentation can be settled during implementation. The proposed story, room names, and system boundaries are defaults that can be changed without altering the overall architecture.
