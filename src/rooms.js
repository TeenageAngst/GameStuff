import { createNarrative, createLight, createStat, createLightDirector, createLightSwitch, createEnemy, createGem } from './objects.js';
import { TEXTS } from './texts.js';
import { bindResources, getCheckpoint, setCheckpoint, updateLightRecovery } from './systems/resources.js';
import { getObjective } from './systems/objective.js';
import { hasBothSeals } from './systems/progression.js';
import { playCue } from './systems/audio.js';
import { isInputBlocked } from './systems/input.js';
import mirrorRoom from './data/rooms/mirror.js';
import stairRoom from './data/rooms/stair.js';
import heartRoom from './data/rooms/heart.js';
import { ROOM_IDS } from './room-ids.js';

export { ROOM_IDS };

// Room manager: builds rooms from a data-driven registry, with fade transitions.
//
// Naming convention: <room>.<type>.<name>
//   - Room IDs: ROOM_IDS.MAIN, ROOM_IDS.EMPTY
//   - Object tags: "main.narrative.air", "main.door.south", etc.
//   - Text keys: same as object tags, looked up in TEXTS (src/texts.js)
//
// Adding a new room:
//   1. Add an ID to ROOM_IDS
//   2. Add an entry to ROOMS with { darkness, build, playerPos }
//   3. Add any text keys to TEXTS in src/texts.js

const FADE_TIME = 0.4; // seconds per half of the transition (out and in)

function pointFrom(value) {
    if (!value) return null;
    const x = Number(value.x ?? value[0]);
    const y = Number(value.y ?? value[1]);
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

// Kaplay caches worldArea() until physics resolves. Compute conservative
// world-space AABBs from the current transforms instead, so validating a
// candidate spawn never requires moving the live player.
function objectBounds(obj, position = obj?.pos) {
    const point = pointFrom(position);
    if (!obj || !point) return null;
    const scale = obj.scale;
    const sx = typeof scale === "number" ? Math.abs(scale) : Math.abs(scale?.x ?? 1);
    const sy = typeof scale === "number" ? Math.abs(scale) : Math.abs(scale?.y ?? 1);
    const width = (obj.width || (obj.radius ? obj.radius * 2 : 32)) * sx;
    const height = (obj.height || (obj.radius ? obj.radius * 2 : 32)) * sy;
    const anchor = typeof obj.anchor === "string" ? obj.anchor : "topleft";
    const ax = /right/.test(anchor) ? 1 : /left/.test(anchor) ? 0 : 0.5;
    const ay = /bot/.test(anchor) ? 1 : /top/.test(anchor) ? 0 : 0.5;
    const left = point.x - ax * width;
    const top = point.y - ay * height;
    const cx = left + width / 2;
    const cy = top + height / 2;
    const angle = (Number(obj.angle) || 0) * Math.PI / 180;
    const cos = Math.abs(Math.cos(angle));
    const sin = Math.abs(Math.sin(angle));
    const rotatedW = width * cos + height * sin;
    const rotatedH = width * sin + height * cos;
    return {
        left: cx - rotatedW / 2,
        right: cx + rotatedW / 2,
        top: cy - rotatedH / 2,
        bottom: cy + rotatedH / 2,
    };
}

function boundsOverlap(a, b) {
    return a.left < b.right && a.right > b.left &&
        a.top < b.bottom && a.bottom > b.top;
}

function objectActive(obj) {
    return typeof obj.exists === "function" ? obj.exists() : true;
}

// Data-driven room registry. Each entry defines:
//   darkness  – lighting darkness level (0 = fully lit, 1 = fully dark)
//   build     – (k, ctx) => objects[]; creates the room's objects
//   playerPos – (W, H) => [x, y]; where to place the player on entry
export const ROOMS = {
    [ROOM_IDS.MAIN]: {
        width: null, // Use default W
        height: null, // Use default H
        darkness: 0.65,
        build(k, ctx) {
            const { W, H, player, lighting, ui, createDoor, state } = ctx;
            const objects = [];
            const savedSpeed = state?.get("player", "speed", player.speed);
            if (savedSpeed !== undefined) player.speed = savedSpeed;
            // Floating gems (were plain squares): green shows the narrative
            // text, red toggles speed. Both bob, spin, and stay interactable.
            objects.push(createGem(k, "main.narrative.air", [200, 200], "gem-green", {
                interact: () => {
                    state?.set("main.narrative.air", "read", true);
                    ui.show(TEXTS["main.narrative.air"]);
                },
            }));
            objects.push(createLight(k, "main.environment.light", [400, 200], lighting, undefined, state));
            objects.push(createGem(k, "main.stat.speed", [600, 200], "gem-red", {
                interact: () => {
                    player.speed = player.speed === 200 ? 100 : 200;
                    state?.set("player", "speed", player.speed);
                    playCue("select");
                    return true;
                },
            }));
            const doorSouth = createDoor("main.door.south", [W / 2 - 24, H - 88], ROOM_IDS.EMPTY);
            objects.push(doorSouth, doorSouth.frame, doorSouth.handle);

            const doorEast = createDoor("main.door.east", [W - 48, H / 2 - 32], ROOM_IDS.HALLWAY1);
            objects.push(doorEast, doorEast.frame, doorEast.handle);

            const doorNorth = createDoor(
                "main.door.north",
                [W / 2 - 24, 24],
                ROOM_IDS.MIRROR,
                { canOpen: () => hasBothSeals(state) }
            );
            objects.push(doorNorth, doorNorth.frame, doorNorth.handle);

            return objects;
        },
        playerPos(W, H) {
            // Enter just above the bottom door.
            return [W / 2, H - 140];
        },
    },
    [ROOM_IDS.EMPTY]: {
        width: null, // Use default W
        height: null, // Use default H
        darkness: 0.7,
        build(k, ctx) {
            const { W, H, createDoor, lighting, player, state } = ctx;
            const objects = [];
            const WALL = 24;
            // Floor: a large, bright, clearly defined surface.
            objects.push(k.add([
                k.rect(W - WALL * 2, H - WALL * 2),
                k.pos(WALL, WALL),
                k.color(235, 228, 210),
                k.z(-50),
            ]));
            // Walls: a darker border framing the room.
            const wallColor = [110, 100, 90];
            objects.push(k.add([k.rect(W, WALL), k.pos(0, 0), k.color(wallColor), k.z(-40)]));
            objects.push(k.add([k.rect(W, WALL), k.pos(0, H - WALL), k.color(wallColor), k.z(-40)]));
            objects.push(k.add([k.rect(WALL, H), k.pos(0, 0), k.color(wallColor), k.z(-40)]));
            objects.push(k.add([k.rect(WALL, H), k.pos(W - WALL, 0), k.color(wallColor), k.z(-40)]));
            // Two colored lamps placed close together so their pools overlap
            // significantly. The room is dark, so each lamp carves out a pool
            // of its own color; where the pools overlap the hues blend.
            objects.push(createLight(k, "empty.light.green", [W * 0.40, H * 0.45], lighting, [80, 255, 120], state));
            // The red lamp lives inside the director housing, so it can't be
            // toggled directly — the wall switch beside the door owns it.
            const redLamp = createLight(k, "empty.light.red", [W * 0.60, H * 0.45], lighting, [255, 70, 60], state);
            redLamp.directToggle = false;
            // Render above the director housing (added later, so it would
            // otherwise cover the lamp sprite).
            redLamp.z = 1;
            objects.push(redLamp);
            // Wall switch for the red lamp, on the north wall by the door.
            objects.push(...createLightSwitch(k, "empty.switch.red", [W / 2 + 60, WALL / 2], redLamp, state));
            // A light director: a small ring housing around the red lamp with a
            // single aperture. The player pushes the housing to spin it,
            // sweeping the beam around the room.
            objects.push(...createLightDirector(k, "empty.director.main", redLamp, lighting, player, state));
            // A door back to the main room.
            const door = createDoor("empty.door.north", [W / 2 - 24, WALL], ROOM_IDS.MAIN);
            objects.push(door, door.frame, door.handle);
            return objects;
        },
        playerPos(W, H) {
            // Enter just below the north door (door spans y=24..88).
            return [W / 2, 140];
        },
    },
    [ROOM_IDS.HALLWAY1]: {
        width: 4000, // 800 * 5
        height: 300, // 600 * 0.5
        darkness: 0.7,
        build(k, ctx) {
            const { W, H, createDoor, lighting, player, state } = ctx;
            const roomW = 4000;
            const roomH = 300;
            const objects = [];
            const WALL = 24;

            // Floor
            objects.push(k.add([
                k.rect(roomW - WALL * 2, roomH - WALL * 2),
                k.pos(WALL, WALL),
                k.color(180, 170, 160),
                k.z(-50),
            ]));

            // Walls (tagged shadowCaster so they block light and cast shadows)
            const wallColor = [80, 70, 60];
            objects.push(k.add([k.rect(roomW, WALL), k.pos(0, 0), k.color(wallColor), k.z(-40), "shadowCaster", `room:${ROOM_IDS.HALLWAY1}`]));
            objects.push(k.add([k.rect(roomW, WALL), k.pos(0, roomH - WALL), k.color(wallColor), k.z(-40), "shadowCaster", `room:${ROOM_IDS.HALLWAY1}`]));
            objects.push(k.add([k.rect(WALL, roomH), k.pos(0, 0), k.color(wallColor), k.z(-40), "shadowCaster", `room:${ROOM_IDS.HALLWAY1}`]));
            objects.push(k.add([k.rect(WALL, roomH), k.pos(roomW - WALL, 0), k.color(wallColor), k.z(-40), "shadowCaster", `room:${ROOM_IDS.HALLWAY1}`]));

            // Alternating lights, spaced so their glow circles (440px diameter)
            // somewhat overlap. 11 lamps × 320px spacing fills the hallway.
            const colors = [
                [255, 80, 80],    // red
                [255, 160, 60],   // orange
                [255, 230, 80],   // yellow
                [160, 255, 80],   // lime
                [80, 255, 120],   // green
                [80, 255, 200],   // teal
                [80, 220, 255],   // cyan
                [100, 160, 255],  // sky
                [120, 100, 255],  // blue
                [200, 100, 255],  // purple
                [255, 100, 200],  // pink
            ];
            const lightSpacing = 320;
            for (let i = 0; i < colors.length; i++) {
                const x = 300 + i * lightSpacing;
                const y = roomH / 2;
                const color = colors[i];
                const sideOffset = (i % 2 === 0) ? -40 : 40;
                const light = createLight(k, `hallway1.light.${i}`, [x, y + sideOffset], lighting, color, state);
                light.z = 1; // Ensure lights are visible above the floor
                objects.push(light);
            }

            // Moving walls: vertical pistons between every other lamp pair.
            // They oscillate up/down, block the player, and cast shadows.
            const wallXs = [780, 1420, 2060, 2700, 3340];
            const wallW = 40, wallH = 140;
            const wallBaseY = roomH / 2;
            const wallAmp = 80;
            wallXs.forEach((wx, wi) => {
                const wall = k.add([
                    k.rect(wallW, wallH),
                    k.pos(wx - wallW / 2, wallBaseY - wallH / 2),
                    k.anchor("topleft"),
                    k.color(70, 70, 80),
                    k.area(),
                    k.body({ isStatic: true }),
                    "shadowCaster",
                    `hallway1.wall.${wi}`,
                    `room:${ROOM_IDS.HALLWAY1}`,
                ]);
                wall.z = 0;
                objects.push(wall);
                // Oscillate vertically with a per-wall phase offset.
                const phase = wi * 1.3;
                const speed = 1.2;
                let t = 0;
                const wallUpdate = k.onUpdate(() => {
                    // Only animate while this room is active; stop the
                    // handler once the wall is destroyed (room transition).
                    if (!wall.exists()) {
                        wallUpdate.cancel();
                        return;
                    }
                    t += k.dt() * speed;
                    const y = wallBaseY + Math.sin(t + phase) * wallAmp - wallH / 2;
                    wall.pos.y = y;
                });
            });
            const door = createDoor("hallway1.door.west", [WALL, roomH / 2 - 32], ROOM_IDS.MAIN);
            objects.push(door, door.frame, door.handle);

            // Shadow wisps: patrolling enemies drifting between the piston
            // walls. They don't block light (they're made of shadow) — the
            // player has to time crossings around them.
            const wispDefs = [
                { x: 500, xRange: 140, speed: 0.70, phase: 0.0 },
                { x: 1150, xRange: 160, speed: 0.85, phase: 2.1 },
                { x: 1800, xRange: 150, speed: 0.65, phase: 4.2 },
                { x: 2450, xRange: 160, speed: 0.90, phase: 1.2 },
                { x: 3100, xRange: 150, speed: 0.75, phase: 3.3 },
            ];
            const enemies = wispDefs.map((def, i) =>
                createEnemy(k, `hallway1.enemy.wisp${i}`, player, {
                    ...def,
                    y: roomH / 2,
                    yAmp: 55,
                }, state)
            );
            objects.push(...enemies);

            // Shared enemy-hit feedback: decay the knockback velocity
            // (applied via move() so walls still block it) and blink the
            // player during the invulnerability window. Cancelled once the
            // room's enemies are gone (room transition).
            const knockUpdate = k.onUpdate(() => {
                if (enemies.every((e) => !e.exists())) {
                    knockUpdate.cancel();
                    return;
                }
                const dt = k.dt();
                if ((player.knockVX || player.knockVY) && !player.frozen) {
                    // move() takes a velocity (px/s) and scales by dt itself.
                    player.move(player.knockVX, player.knockVY);
                    const decay = Math.exp(-5 * dt);
                    player.knockVX *= decay;
                    player.knockVY *= decay;
                    if (Math.hypot(player.knockVX, player.knockVY) < 8) {
                        player.knockVX = 0;
                        player.knockVY = 0;
                    }
                }
                player.opacity = (player.nextVulnAt && k.time() < player.nextVulnAt)
                    ? (Math.floor(k.time() * 14) % 2 === 0 ? 0.35 : 1)
                    : 1;
            });

            return objects;
        },
        playerPos(W, H) {
            return [150, 150];
        },
    },
    [ROOM_IDS.MIRROR]: mirrorRoom,
    [ROOM_IDS.STAIR]: stairRoom,
    [ROOM_IDS.HEART]: heartRoom,
};

export function createRooms(k, player, lighting, ui, state) {
    const W = k.width();
    const H = k.height();

    let currentRoom = null;
    let targetRoom = null;
    let transitioning = false;
    let fadeTarget = 0;
    let transitionProgress = 0;
    let pendingMessage = null;
    let roomObjects = [];
    let lastObjective = null;
    let objectiveReady = false;
    let frozenBeforeTransition = false;

    function hasMemorySeal(roomId) {
        return Boolean(state?.get(roomId, "memorySeal", false));
    }

    function isSealUnlocked(roomId) {
        return Boolean(state?.get(roomId, "sealUnlocked", false));
    }

    function findRoomObject(tag) {
        return roomObjects.find((obj) =>
            obj && objectActive(obj) && obj.tags?.includes(tag)
        );
    }

    function createMemorySeal(roomId) {
        const id = `${roomId}.seal.memory`;
        const pos = roomId === ROOM_IDS.EMPTY
            ? [W / 2, H * 0.65]
            : roomId === ROOM_IDS.MIRROR
                ? [W / 2, H * 0.75]
                : [244, 150];
        return k.add([
            k.circle(14),
            k.pos(pos),
            k.anchor("center"),
            k.color(255, 215, 0),
            k.area(),
            k.body({ isStatic: true }),
            k.z(2),
            "interactable",
            id,
            `room:${roomId}`,
            {
                memorySealRoom: roomId,
                interact: () => collectMemorySeal(roomId),
            },
        ]);
    }

    function addMemorySeal(roomId, collection = roomObjects) {
        if (!state || hasMemorySeal(roomId) || !isSealUnlocked(roomId)) return null;
        const existing = collection.find((obj) =>
            obj?.memorySealRoom === roomId && objectActive(obj)
        );
        if (existing) return existing;
        const seal = createMemorySeal(roomId);
        collection.push(seal);
        return seal;
    }

    function refreshObjective(announce = false) {
        const objective = getObjective(state);
        const changed = objective !== lastObjective;
        if (changed) {
            lastObjective = objective;
            ui?.setObjective?.(objective);
        }
        if (announce) ui?.showObjective?.(objective);
        return changed;
    }

    function showMainTutorial() {
        if (currentRoom === ROOM_IDS.MAIN) ui?.show?.(TEXTS["main.tutorial"]);
    }

    function collectMemorySeal(roomId) {
        if (!state || hasMemorySeal(roomId) || !isSealUnlocked(roomId)) return false;
        state.set(roomId, "memorySeal", true);
        const seal = roomObjects.find((obj) =>
            obj?.memorySealRoom === roomId && objectActive(obj)
        );
        if (seal) {
            roomObjects = roomObjects.filter((obj) => obj !== seal);
            destroyObject(seal);
        }
        refreshObjective(true);
        return true;
    }

    function unlockMemorySeal(roomId) {
        if (!state || hasMemorySeal(roomId)) return;
        if (!isSealUnlocked(roomId)) {
            state.set(roomId, "sealUnlocked", true);
        }
        if (currentRoom === roomId) addMemorySeal(roomId);
        refreshObjective(true);
    }

    function playerAtDoor(door) {
        if (!player?.pos) return false;
        if (typeof player.isColliding === "function" && player.isColliding(door)) {
            return true;
        }
        const playerBox = objectBounds(player);
        const doorBox = objectBounds(door);
        return Boolean(playerBox && doorBox && boundsOverlap(playerBox, doorBox));
    }

    function updateMemorySealConditions() {
        if (transitioning || !state || !currentRoom || hasMemorySeal(currentRoom)) return;
        const roomId = currentRoom;
        if (isSealUnlocked(roomId)) {
            addMemorySeal(roomId);
            return;
        }

        if (roomId === ROOM_IDS.EMPTY) {
            const redLamp = findRoomObject("empty.light.red");
            const director = findRoomObject("empty.director.main");
            // The director factory starts at 0 radians. Once either condition
            // pair is met, sealUnlocked keeps the reward available afterwards.
            const savedAngle = Number(state.get("empty.director.main", "angle", 0));
            const initialAngle = Number(state.get("empty.director.main", "initialAngle", 0)) || 0;
            const housingAngle = Number(director?.angle || 0) * Math.PI / 180;
            const rotated = (Number.isFinite(savedAngle) && Math.abs(savedAngle - initialAngle) > 0.0001) ||
                Math.abs(housingAngle - initialAngle) > 0.0001;
            if (redLamp?.lightOn && rotated) unlockMemorySeal(roomId);
        } else if (roomId === ROOM_IDS.HALLWAY1) {
            const westDoor = findRoomObject("hallway1.door.west");
            if (westDoor && playerAtDoor(westDoor)) unlockMemorySeal(roomId);
        } else if (roomId === ROOM_IDS.MIRROR) {
            // The room's Prism-only receptors latch the puzzle flag. The
            // generic seal manager then makes the third memory reward available.
            if (state.get("mirror", "receptorsAligned", false) ||
                state.get("mirror", "splitBeamComplete", false)) {
                unlockMemorySeal(roomId);
            }
        } else if (roomId === ROOM_IDS.STAIR) {
            // Crossing to the north door completes the gauntlet. The door's
            // own canOpen rule still requires all three seals before Heart.
            const northDoor = findRoomObject("stair.door.north");
            if (northDoor && playerAtDoor(northDoor) &&
                !state.get("stair", "gauntletComplete", false)) {
                state.set("stair", "gauntletComplete", true);
                refreshObjective(true);
            }
        }
    }

    // Full-screen fade overlay, above all game objects.
    const fade = k.add([
        k.rect(W, H),
        k.pos(0, 0),
        k.color(0, 0, 0),
        k.opacity(0),
        k.z(100),
    ]);

    // Creates a door (interactable) plus its frame and handle.
    // `id` follows the convention: <room>.<type>.<name> e.g. "main.door.south"
    // `target` is the ROOM_IDS value of the room this door leads to.
    // The arrival message is looked up from TEXTS by `id`.
    // `canOpen` can enforce progression without changing ordinary doors.
    function createDoor(id, pos, target, { canOpen = () => true } = {}) {
        const room = id.split('.')[0];
        const arrivalMessage = TEXTS[id];
        const door = k.add([
            k.rect(48, 64),
            k.pos(pos),
            k.color(139, 69, 19),
            k.area(),
            k.body({ isStatic: true }),
            "interactable",
            "shadowCaster",
            id,
            `room:${room}`,
            {
                isDoor: true,
                opened: state?.get(id, "opened", false) ?? false,
                // The room this door leads to — used on arrival to spawn
                // the player at the matching door instead of the room's
                // default entry point.
                targetRoom: target,
                interact: () => {
                    if (!door.opened && !canOpen(state)) {
                        ui?.show?.(TEXTS["door.locked"]);
                        return false;
                    }
                    door.opened = true;
                    state?.set(id, "opened", true);
                    transitionTo(target, arrivalMessage);
                    return true;
                },
            }
        ]);
        // Frame sits just behind the door; handle on the right edge.
        const frame = k.add([
            k.rect(56, 72),
            k.pos(pos[0] - 4, pos[1] - 4),
            k.color(80, 40, 20),
            k.z(-1),
            `room:${room}`,
        ]);
        const handle = k.add([
            k.circle(4),
            k.pos(pos[0] + 38, pos[1] + 32),
            k.color(255, 215, 0),
            k.z(1),
            `room:${room}`,
        ]);
        door.frame = frame;
        door.handle = handle;
        return door;
    }

    function buildRoom(roomId) {
        roomObjects = [];
        const room = ROOMS[roomId];
        const ctx = { W, H, player, lighting, ui, createDoor, state };
        const objects = room.build(k, ctx);
        addMemorySeal(roomId, objects);
        roomObjects.push(...objects);
        // Register objects tagged "shadowCaster" so they block light and
        // cast shadows. Light sources are never tagged (they emit, not
        // block).
        for (const obj of objects) {
            if (obj.tags && obj.tags.includes("shadowCaster")) {
                lighting.registerShadowCaster(obj);
            }
        }
    }

    function destroyObject(obj) {
        if (!obj) return;
        // Unregister light sources and shadow casters before destroying so
        // the lighting system never iterates over a destroyed object.
        if (obj.lightOn !== undefined) lighting.unregister(obj);
        if (obj.tags && obj.tags.includes("shadowCaster")) {
            lighting.unregisterShadowCaster(obj);
        }
        if (typeof obj.destroy === "function") obj.destroy();
    }

    function destroyObjects(objects) {
        for (const obj of objects) destroyObject(obj);
    }

    function transientObjects() {
        return new Set([
            ...k.get("transient"),
            ...k.get("projectile"),
            ...k.get("enemy"),
        ]);
    }

    function destroyTransientObjects(except = new Set()) {
        // Flares and future projectiles are transient even though they are
        // created outside the room builder. Include any stray enemies too;
        // their update handlers cancel on the next frame after destruction.
        for (const obj of transientObjects()) {
            const active = typeof obj.exists === "function" ? obj.exists() : true;
            if (!except.has(obj) && active) destroyObject(obj);
        }
    }

    function destroyRoom() {
        const objects = roomObjects;
        destroyObjects(objects);
        destroyTransientObjects(new Set(objects));
        roomObjects = [];
    }

    function placePlayer(roomId, sourceRoom) {
        // This kaplay build exposes pos as a plain {x, y} object (no .set()),
        // so assign the components directly (matches how player.js clamps pos).
        let [x, y] = ROOMS[roomId].playerPos(W, H);
        if (sourceRoom) {
            // Spawn just inside the door that leads back to the room we
            // came from, so walking through a door and back returns you
            // to the door you used. The offset goes inward along the
            // dominant axis (east/west doors shift x, north/south shift y).
            // Falls back to the room's default entry point when no
            // matching door exists.
            const room = ROOMS[roomId];
            const roomW = room.width || W;
            const roomH = room.height || H;
            const door = roomObjects.find(
                (o) => o.isDoor && o.targetRoom === sourceRoom
            );
            if (door) {
                // Door sprite is 48x64 at a topleft-anchored pos.
                const cx = door.pos.x + 24;
                const cy = door.pos.y + 32;
                const dx = cx - roomW / 2;
                const dy = cy - roomH / 2;
                if (Math.abs(dx) > Math.abs(dy)) {
                    x = cx + (dx < 0 ? 96 : -96);
                    y = cy;
                } else {
                    x = cx;
                    y = cy + (dy < 0 ? 96 : -96);
                }
            }
        }
        player.pos.x = x;
        player.pos.y = y;
    }

    function getDefaultSpawn(roomId) {
        const room = ROOMS[roomId] || ROOMS[ROOM_IDS.MAIN];
        return room.playerPos(W, H);
    }

    function clampSpawn(roomId, spawn) {
        const point = pointFrom(spawn);
        const room = ROOMS[roomId];
        if (!point || !room) return null;
        const scale = player.scale;
        const sx = typeof scale === "number" ? Math.abs(scale) : Math.abs(scale?.x ?? 1);
        const sy = typeof scale === "number" ? Math.abs(scale) : Math.abs(scale?.y ?? 1);
        const halfW = (player.width || 32) * sx / 2;
        const halfH = (player.height || 32) * sy / 2;
        const roomW = room.width || W;
        const roomH = room.height || H;
        const minX = Math.min(halfW, roomW / 2);
        const maxX = Math.max(roomW - halfW, roomW / 2);
        const minY = Math.min(halfH, roomH / 2);
        const maxY = Math.max(roomH - halfH, roomH / 2);
        return {
            x: Math.max(minX, Math.min(maxX, point.x)),
            y: Math.max(minY, Math.min(maxY, point.y)),
        };
    }

    function isSafeSpawn(roomId, spawn) {
        const point = pointFrom(spawn);
        const room = ROOMS[roomId];
        if (!point || !room) return false;
        const playerBox = objectBounds(player, point);
        if (!playerBox) return false;
        const roomW = room.width || W;
        const roomH = room.height || H;
        if (playerBox.left < 0 || playerBox.top < 0 ||
            playerBox.right > roomW || playerBox.bottom > roomH) return false;

        for (const obj of roomObjects) {
            if (!obj || !objectActive(obj) || obj === player) continue;
            const tags = obj.tags || [];
            // Include every active area/collision body, including non-static
            // pistons and bodies without a shadowCaster tag.
            const collisionBody = obj.area || obj.body || obj.isStatic === true ||
                tags.includes("shadowCaster");
            const enemy = tags.includes("enemy");
            if (!collisionBody && !enemy) continue;
            const box = objectBounds(obj);
            if (box && boundsOverlap(playerBox, box)) return false;
        }
        return true;
    }

    function resolveSpawn(roomId, spawn) {
        const room = ROOMS[roomId];
        if (!room) return null;
        const roomW = room.width || W;
        const roomH = room.height || H;
        const base = pointFrom(getDefaultSpawn(roomId)) || { x: roomW / 2, y: roomH / 2 };
        const candidates = [spawn, base];
        for (const [dx, dy] of [
            [64, 0], [-64, 0], [0, 64], [0, -64],
            [128, 0], [-128, 0], [0, 128], [0, -128],
        ]) {
            candidates.push({ x: base.x + dx, y: base.y + dy });
        }
        candidates.push({ x: roomW / 2, y: roomH / 2 });
        for (const candidate of candidates) {
            const point = clampSpawn(roomId, candidate);
            if (point && isSafeSpawn(roomId, point)) return point;
        }
        return null;
    }

    function placePlayerAt(roomId, spawn) {
        const safeSpawn = resolveSpawn(roomId, spawn);
        if (!safeSpawn) return null;
        player.pos.x = safeSpawn.x;
        player.pos.y = safeSpawn.y;
        return safeSpawn;
    }

    function resetPlayerMotion(preserveDamage = false) {
        player.frozen = false;
        if (!preserveDamage) {
            player.knockVX = 0;
            player.knockVY = 0;
            player.nextVulnAt = 0;
        }
        player.shadowStep = null;
        player.opacity = 1;
    }

    function restoreMinimumResources() {
        if (!state) return;
        const health = Number(state.get("player", "health", 1));
        const ammo = Number(state.get("player", "ammo", 3));
        const power = Number(state.get("player", "power", 100));
        state.set("player", "health", Math.max(1, Number.isFinite(health) ? health : 1));
        state.set("player", "ammo", Math.max(1, Number.isFinite(ammo) ? ammo : 1));
        state.set("player", "power", Math.max(50, Number.isFinite(power) ? power : 50));
    }

    // Build the target beside the current room and validate before destroying
    // anything. On failure only preview objects are removed, leaving the
    // current room and its transient objects alive. Build exceptions follow
    // the same rollback path so Continue/Reset can remain transactional.
    function rewindTo(roomId, spawn, recordCheckpoint = true) {
        const target = ROOMS[roomId] ? roomId : ROOM_IDS.MAIN;
        const previousRoom = currentRoom;
        const previousObjects = roomObjects;
        const previousTransient = transientObjects();
        let previousAllObjects = new Set();
        try { previousAllObjects = new Set(k.get()); } catch { /* optional cleanup aid */ }
        let previewObjects = [];

        function rollbackPreview(restoreResources = false) {
            // Some factories create objects before a later factory throws, so
            // also remove newly created objects not returned by room.build().
            const candidates = new Set([
                ...previewObjects,
                ...k.get(`room:${target}`),
            ]);
            try {
                for (const obj of k.get()) {
                    if (!previousAllObjects.has(obj)) candidates.add(obj);
                }
            } catch { /* tagged cleanup above remains available */ }
            for (const obj of candidates) {
                if (objectActive(obj) && !previousObjects.includes(obj)) destroyObject(obj);
            }
            for (const obj of transientObjects()) {
                if (!previousTransient.has(obj) && objectActive(obj)) destroyObject(obj);
            }
            roomObjects = previousObjects;
            currentRoom = previousRoom;
            transitioning = false;
            targetRoom = null;
            pendingMessage = null;
            fadeTarget = 0;
            transitionProgress = 0;
            fade.opacity = 0;
            if (ROOMS[previousRoom]) lighting.setDarkness(ROOMS[previousRoom].darkness);
            if (restoreResources) restoreMinimumResources();
            resetPlayerMotion(true);
            if (previousRoom) state?.set("room", "current", previousRoom);
        }

        transitioning = false;
        targetRoom = null;
        pendingMessage = null;
        fadeTarget = 0;
        transitionProgress = 0;
        fade.opacity = 0;

        let restoredSpawn = null;
        try {
            buildRoom(target);
            previewObjects = roomObjects;
            restoredSpawn = resolveSpawn(target, spawn);
        } catch {
            rollbackPreview(false);
            return false;
        }
        if (!restoredSpawn) {
            rollbackPreview(true);
            return false;
        }

        const targetObjects = roomObjects;
        destroyObjects(previousObjects);
        destroyTransientObjects(new Set(targetObjects));
        currentRoom = target;
        lighting.setDarkness(ROOMS[target].darkness);
        player.pos.x = restoredSpawn.x;
        player.pos.y = restoredSpawn.y;
        resetPlayerMotion();
        if (recordCheckpoint) {
            setCheckpoint(state, target, restoredSpawn);
        } else {
            state?.set("room", "current", target);
        }
        return { room: target, spawn: restoredSpawn };
    }

    function transitionTo(target, arrivalMessage) {
        if (transitioning) return;
        updateMemorySealConditions();
        transitioning = true;
        targetRoom = target;
        pendingMessage = arrivalMessage;
        fadeTarget = 1;
        transitionProgress = 0;
        frozenBeforeTransition = Boolean(player.frozen);
        player.frozen = true;
    }

    k.onUpdate(() => {
        if (transitioning) {
            // Gameplay progress is independent of the cosmetic overlay. Reduced
            // motion can cut the overlay without advancing room/state timing.
            const step = k.dt() / FADE_TIME;
            const reducedMotion = document.documentElement.classList.contains("reduced-motion");
            if (fadeTarget === 1) {
                // Fading out.
                transitionProgress = Math.min(1, transitionProgress + step);
                fade.opacity = reducedMotion ? 1 : transitionProgress;
                if (transitionProgress >= 1) {
                    // Fully hidden: swap the room at the original fade deadline.
                    const sourceRoom = currentRoom;
                    destroyRoom();
                    buildRoom(targetRoom);
                    lighting.setDarkness(ROOMS[targetRoom].darkness);
                    currentRoom = targetRoom;
                    state?.set("room", "current", targetRoom);
                    placePlayer(targetRoom, sourceRoom);
                    const safeArrival = placePlayerAt(targetRoom, {
                        x: player.pos.x,
                        y: player.pos.y,
                    });
                    if (safeArrival) setCheckpoint(state, targetRoom, safeArrival);
                    fadeTarget = 0;
                }
            } else {
                // Fading in.
                transitionProgress = Math.max(0, transitionProgress - step);
                fade.opacity = reducedMotion ? 0 : transitionProgress;
                if (transitionProgress <= 0) {
                    transitioning = false;
                    // A menu owns input while open; do not let transition
                    // completion silently release that freeze. Resume recomputes
                    // the transition portion from rooms.isTransitioning().
                    player.frozen = Boolean(isInputBlocked() || frozenBeforeTransition);
                    refreshObjective(true);
                    if (pendingMessage) {
                        ui.show(pendingMessage);
                        pendingMessage = null;
                    }
                }
            }
        } else {
            updateLightRecovery(state);
            updateMemorySealConditions();
            const objectiveChanged = refreshObjective(false);
            if (objectiveChanged && objectiveReady) {
                ui?.showObjective?.(lastObjective);
            }

            // Camera follows player, clamped to room boundaries.
            const room = ROOMS[currentRoom];
            const roomW = room.width || W;
            const roomH = room.height || H;

            // Center camera on player, but clamp to room edges.
            const camX = Math.max(W / 2, Math.min(roomW - W / 2, player.pos.x));
            const camY = Math.max(H / 2, Math.min(roomH - H / 2, player.pos.y));
            
            // Use the standard Kaplay camPos function
            k.camPos(camX, camY);
        }
    });

    // A restored checkpoint selects the initial room. In particular, do not
    // call setCheckpoint() here: reconstruction must not replace the saved
    // room/spawn while rebuilding transient room entities.
    const savedCheckpoint = getCheckpoint(state);
    const hasSavedRoom = savedCheckpoint && typeof savedCheckpoint.room === "string" &&
        Object.prototype.hasOwnProperty.call(ROOMS, savedCheckpoint.room);
    const initialRoom = hasSavedRoom ? savedCheckpoint.room : ROOM_IDS.MAIN;
    buildRoom(initialRoom);
    currentRoom = initialRoom;
    lighting.setDarkness(ROOMS[initialRoom].darkness);

    if (hasSavedRoom) {
        const restoredSpawn = placePlayerAt(initialRoom, savedCheckpoint.spawn);
        if (!restoredSpawn) {
            // Keep Continue playable if a saved position is no longer safe;
            // the persistent checkpoint itself remains untouched.
            placePlayerAt(initialRoom, getDefaultSpawn(initialRoom));
        }
    } else {
        // Preserve the existing new-game room-state representation without
        // creating a checkpoint.
        state?.set("room", "current", currentRoom);
    }

    const rooms = {
        get currentRoom() {
            return currentRoom;
        },
        get currentRoomDimensions() {
            const room = ROOMS[currentRoom];
            return [room.width || W, room.height || H];
        },
        isTransitioning: () => transitioning,
        getDefaultSpawn,
        resolveSpawn,
        rewindTo,
        showMainTutorial,
    };
    bindResources(state, { k, player, lighting, rooms });
    // Do not turn the player's initial position into a checkpoint. If no
    // door-entry or lamp-activation checkpoint exists, rewind uses the main
    // room's default entrance.
    refreshObjective(false);
    objectiveReady = true;
    return rooms;
}
