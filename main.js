import { createPlayer } from './src/player.js';
import { setupInteraction } from './src/interaction.js';
import { createUI } from './src/ui.js';
import { createNarrative, createLight, createStat, createLightDirector, createLightSwitch, createPrismPickup, createPrismSocket, makeGemStrip } from './src/objects.js';
import { createBackground } from './src/background.js';
import { createLighting } from './src/lighting.js';
import { createRooms, ROOMS, ROOM_IDS } from './src/rooms.js';
import { createGameState } from './src/state.js';
import { createSaveStore } from './src/save.js';
import { createHud } from './src/hud.js';
import { TEXTS } from './src/texts.js';
import { damagePlayer, rewindPlayer, shadowStep, useFlare } from './src/systems/resources.js';
import { createMenu } from './src/menu.js';
import { setInputBlocked } from './src/systems/input.js';

const k = kaplay({
    background: [0, 0, 0],
    width: 800,
    height: 600,
    gravity: 0,
});

window.k = k;

const gameState = createGameState();
window.gameState = gameState;

const saveStore = createSaveStore();
let rooms = null;
let player = null;
let applyingSnapshot = false;
let saveSubscription = null;
let menu = null;
let menuPauseActive = false;
let frozenBeforeMenu = false;
window.saveStore = saveStore;

function setMenuPaused(paused) {
    const next = Boolean(paused);
    if (next && player) {
        // A transition owns its freeze while the menu is open. Remember only
        // a pre-existing non-transition freeze for the eventual Resume.
        if (!menuPauseActive) {
            frozenBeforeMenu = Boolean(player.frozen && !rooms?.isTransitioning());
        }
        player.frozen = true;
    } else if (!next && menuPauseActive && player) {
        // Recompute instead of restoring a stale transition freeze captured
        // when the menu opened during a fade.
        player.frozen = Boolean(frozenBeforeMenu || rooms?.isTransitioning());
    }
    menuPauseActive = next;
    setInputBlocked(next);
}

const playerDefaults = {
    health: 6,
    ammo: 3,
    power: 100,
    equipped: "Aperture",
};
for (const [key, value] of Object.entries(playerDefaults)) {
    if (gameState.get("player", key) === undefined) {
        gameState.set("player", key, value);
    }
}

const playerLiveDefaults = {
    ...playerDefaults,
    speed: 200,
    hasPrism: false,
    prismDeployed: false,
};

function applyPlayerDefaults() {
    for (const [key, value] of Object.entries(playerDefaults)) {
        if (gameState.get("player", key) === undefined) {
            gameState.set("player", key, value);
        }
    }
}

function syncPlayerFromState() {
    if (!player) return;
    for (const [key, fallback] of Object.entries(playerLiveDefaults)) {
        player[key] = gameState.get("player", key, fallback);
    }
}

function saveGame() {
    return saveStore.save(gameState);
}

function capturePlayerState() {
    if (!player) return null;
    const values = {};
    for (const key of Object.keys(playerLiveDefaults)) values[key] = player[key];
    return {
        values,
        frozen: Boolean(player.frozen),
        pos: player.pos ? { x: player.pos.x, y: player.pos.y } : null,
        knockVX: player.knockVX || 0,
        knockVY: player.knockVY || 0,
        nextVulnAt: player.nextVulnAt ?? 0,
        shadowStep: player.shadowStep ? { ...player.shadowStep } : null,
        opacity: player.opacity,
    };
}

function restorePlayerState(snapshot) {
    if (!player || !snapshot) return;
    for (const [key, value] of Object.entries(snapshot.values)) player[key] = value;
    if (snapshot.pos && player.pos) {
        player.pos.x = snapshot.pos.x;
        player.pos.y = snapshot.pos.y;
    }
    player.frozen = snapshot.frozen;
    player.knockVX = snapshot.knockVX;
    player.knockVY = snapshot.knockVY;
    player.nextVulnAt = snapshot.nextVulnAt;
    player.shadowStep = snapshot.shadowStep ? { ...snapshot.shadowStep } : null;
    player.opacity = snapshot.opacity;
}

function rollbackLiveState(previousSnapshot, previousPlayer, previousRoom) {
    applyingSnapshot = true;
    try {
        // A room manager build error can leave a different current room. Make
        // a best-effort return before restoring the persistent snapshot.
        if (rooms && previousRoom && rooms.currentRoom !== previousRoom) {
            rooms.rewindTo(
                previousRoom,
                previousPlayer?.pos || rooms.getDefaultSpawn(previousRoom),
                false
            );
        }
        gameState.restore(previousSnapshot);
        syncPlayerFromState();
    } catch {
        // The menu remains modal even if a broken room fixture also prevents
        // a full room rollback. Persistent and input state are still restored.
    } finally {
        applyingSnapshot = false;
    }
    restorePlayerState(previousPlayer);
}

function finishSuccessfulMenuDismissal() {
    if (menu) menu.dismissMenus();
    else setMenuPaused(false);
}

// The title/pause/journal UI calls these composition-root APIs without taking
// ownership of persistence or room lifecycle. Menus stay modal and input stays
// gated until reconstruction and any required storage operation succeed.
function continueGame() {
    const snapshot = saveStore.load();
    if (!snapshot) return false;
    const previousSnapshot = gameState.snapshot();
    const previousPlayer = capturePlayerState();
    const previousRoom = rooms?.currentRoom;
    let targetRoom = null;
    let succeeded = false;

    applyingSnapshot = true;
    try {
        if (!gameState.restore(snapshot)) throw new Error("Snapshot restore failed");
        applyPlayerDefaults();
        syncPlayerFromState();

        if (player && rooms) {
            const checkpointRoom = gameState.get("checkpoint", "room", null);
            const checkpointSpawn = gameState.get("checkpoint", "spawn", null);
            const hasCheckpointRoom = typeof checkpointRoom === "string" &&
                Object.prototype.hasOwnProperty.call(ROOMS, checkpointRoom);
            targetRoom = hasCheckpointRoom ? checkpointRoom : ROOM_IDS.MAIN;
            const spawn = hasCheckpointRoom && checkpointSpawn
                ? checkpointSpawn
                : rooms.getDefaultSpawn(targetRoom);
            // Rebuild transient entities without recording a fallback checkpoint.
            // In particular, an unsafe saved spawn must not overwrite the loaded
            // checkpoint when the room manager chooses a safe arrival position.
            if (!rooms.rewindTo(targetRoom, spawn, false)) {
                throw new Error("Checkpoint room reconstruction failed");
            }
            syncPlayerFromState();
        }
        succeeded = true;
    } catch {
        succeeded = false;
    } finally {
        applyingSnapshot = false;
    }

    if (!succeeded) {
        rollbackLiveState(previousSnapshot, previousPlayer, previousRoom);
        return false;
    }
    finishSuccessfulMenuDismissal();
    if (targetRoom === ROOM_IDS.MAIN) rooms?.showMainTutorial?.();
    return true;
}

function newGame() {
    const previousSnapshot = gameState.snapshot();
    const previousPlayer = capturePlayerState();
    const previousRoom = rooms?.currentRoom;
    let previousSave = null;
    try { previousSave = saveStore.load(); } catch { /* preserve reset failure semantics */ }

    let cleared = false;
    try { cleared = saveStore.clear(); } catch { cleared = false; }
    if (!cleared) return false;

    let succeeded = false;
    applyingSnapshot = true;
    try {
        if (!gameState.restore({})) throw new Error("New Game state restore failed");
        applyPlayerDefaults();
        syncPlayerFromState();
        if (player && rooms) {
            if (!rooms.rewindTo(
                ROOM_IDS.MAIN,
                rooms.getDefaultSpawn(ROOM_IDS.MAIN),
                false
            )) {
                throw new Error("New Game room reconstruction failed");
            }
            syncPlayerFromState();
        }
        succeeded = true;
    } catch {
        succeeded = false;
    } finally {
        applyingSnapshot = false;
    }

    // Room reconstruction can emit checkpoint writes; reset must leave no
    // save behind. A second clear failure is also a failed transaction.
    if (succeeded) {
        try { succeeded = saveStore.clear(); } catch { succeeded = false; }
    }
    if (!succeeded) {
        rollbackLiveState(previousSnapshot, previousPlayer, previousRoom);
        if (previousSave) saveStore.save(gameState);
        return false;
    }

    finishSuccessfulMenuDismissal();
    rooms?.showMainTutorial?.();
    return true;
}

function installSaveHooks() {
    if (saveSubscription) return;
    let previousAmmo = Number(gameState.get("player", "ammo", 3));
    if (!Number.isFinite(previousAmmo)) previousAmmo = 3;
    saveSubscription = gameState.subscribe((id, key, value) => {
        if (id === "player" && key === "ammo") {
            const nextAmmo = Number(value);
            const ammoIncreased = Number.isFinite(nextAmmo) && nextAmmo > previousAmmo;
            if (Number.isFinite(nextAmmo)) previousAmmo = nextAmmo;
            // Spending a flare is an action in progress, not a recovery event.
            // Only a subsequent increase/recovery may trigger an auto-save.
            if (!applyingSnapshot && ammoIncreased) saveGame();
            return;
        }
        if (applyingSnapshot) return;
        const roomTransition = id === "room" && key === "current";
        const checkpoint = id === "checkpoint";
        const lamp = key === "lightOn" || key === "nubOn";
        const seal = key === "memorySeal";
        const narrativeRead = key === "read";
        if (roomTransition || checkpoint || lamp || seal || narrativeRead) {
            saveGame();
        }
    });
}

window.saveGame = saveGame;
window.continueGame = continueGame;
window.newGame = newGame;
window.resetGame = newGame;

menu = createMenu({
    state: gameState,
    onNewGame: () => newGame(),
    onContinue: () => continueGame(),
    onSave: () => saveGame(),
    onReset: () => newGame(),
    onPause: () => setMenuPaused(true),
    onResume: () => setMenuPaused(false),
});
window.menu = menu;
window.showTitle = () => menu.showTitle();
window.showPause = () => menu.showPause();
window.showJournal = (state) => menu.showJournal(state);
window.hideMenus = () => menu.hideMenus();

// HUD side panel: a DOM element left of the canvas, driven by player state.
// Exposed for playtesting and future tests.
const hud = createHud(k, gameState);
window.hud = hud;

// Draws a 32x32 directional player sprite on an offscreen canvas and
// returns it as a data URL for k.loadSprite. This keeps the original
// side-on humanoid — head, torso, arms, legs, pixel-for-pixel from
// player.png — and shows direction the classic way: down = front view
// (two eyes), up = back of head (no eyes, darker), left/right = head
// turned toward that side (eyes shifted). The earlier rounded blob with
// eyes on one edge read as a top-down token; this stays a standing person.
function makePlayerSprite(facing) {
    const S = 32;
    const cv = document.createElement("canvas");
    cv.width = S;
    cv.height = S;
    const ctx = cv.getContext("2d");
    const TAN = "#e5c49d", EDGE = "#aa8f6f", EYE = "#a17d52", BACK = "#bea582";
    const r = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };
    // Head outline: top rows 4-5, sides rows 6-13.
    r(10, 4, 12, 2, EDGE);
    r(8, 6, 2, 8, EDGE); r(22, 6, 2, 8, EDGE);
    r(10, 6, 12, 8, facing === "up" ? BACK : TAN);
    // Eyes by facing (up: back of head, none).
    if (facing === "down") {
        r(12, 10, 2, 2, EYE); r(18, 10, 2, 2, EYE);
    } else if (facing === "left") {
        r(10, 10, 2, 2, EYE); r(15, 10, 2, 2, EYE);
    } else if (facing === "right") {
        r(15, 10, 2, 2, EYE); r(20, 10, 2, 2, EYE);
    }
    // Body (identical for all facings): shoulders, torso, arms, legs.
    r(2, 14, 6, 2, EDGE); r(24, 14, 6, 2, EDGE); r(8, 14, 16, 2, TAN);
    r(0, 16, 2, 6, EDGE); r(30, 16, 2, 6, EDGE); r(2, 16, 28, 6, TAN);
    r(0, 22, 2, 6, EDGE); r(2, 22, 4, 6, TAN); r(6, 22, 2, 6, EDGE);
    r(8, 22, 16, 6, TAN);
    r(24, 22, 2, 6, EDGE); r(26, 22, 4, 6, TAN); r(30, 22, 2, 6, EDGE);
    r(2, 28, 6, 2, EDGE); r(8, 28, 4, 2, TAN); r(12, 28, 8, 2, EDGE);
    r(20, 28, 4, 2, TAN); r(24, 28, 6, 2, EDGE);
    r(6, 30, 2, 2, EDGE); r(8, 30, 4, 2, TAN); r(12, 30, 2, 2, EDGE);
    r(18, 30, 2, 2, EDGE); r(20, 30, 4, 2, TAN); r(24, 30, 2, 2, EDGE);
    return cv.toDataURL("image/png");
}

// Load the player sprite, then start the game once the asset is ready so
// k.sprite() has the image available.
k.loadSprite("player.png", "assets/player.png");
for (const dir of ["down", "up", "left", "right"]) {
    k.loadSprite(`player-${dir}.png`, makePlayerSprite(dir));
}
k.loadSprite("lamp.png", "assets/lamp.png");
k.loadSprite("wisp.png", "assets/wisp.png");
// Floating gems (drawn at runtime): 12-frame spinning strips, one 40x40
// cell per frame. Green narrative gem, red speed gem.
const GEM_FRAMES = 12;
k.loadSprite("gem-green", makeGemStrip([0, 220, 90], GEM_FRAMES), { sliceX: GEM_FRAMES, sliceY: 1 });
k.loadSprite("gem-red", makeGemStrip([230, 40, 40], GEM_FRAMES), { sliceX: GEM_FRAMES, sliceY: 1 });
k.onLoad(() => {
    const ui = createUI(k);
    window.ui = ui;
    player = createPlayer(k, gameState);
    window.player = player;
    if (menuPauseActive) {
        frozenBeforeMenu = Boolean(player.frozen);
        player.frozen = true;
    }
    syncPlayerFromState();
    setupInteraction(k, player);

    createBackground(k, player);

    // Lighting system: darkness overlay with smooth radial holes around lights.
    const lighting = createLighting(k);
    window.lighting = lighting;

    // The player casts a shadow from any active light.
    lighting.registerShadowCaster(player);

    // Expose factories for testing (tests create objects at runtime).
    // Naming convention: <room>.<type>.<name>
    window.createNarrative = (id, pos, ui) => createNarrative(k, id, pos, ui);
    window.createLight = (id, pos) => createLight(k, id, pos, lighting, undefined, gameState);
    window.createStat = (id, pos, player) => createStat(k, id, pos, player, gameState);
    window.createLightDirector = (id, lamp) => createLightDirector(k, id, lamp, lighting, player, gameState);
    window.createLightSwitch = (id, pos, lamp) => createLightSwitch(k, id, pos, lamp, gameState);
    window.createPrismPickup = (id, pos) => createPrismPickup(k, id, pos, player, gameState);
    window.createPrismSocket = (id, pos, director) => createPrismSocket({
        k, id, pos, player, state: gameState,
    }, director);

    // Room manager: builds rooms from the data-driven registry and
    // handles door transitions.
    rooms = createRooms(k, player, lighting, ui, gameState);
    window.rooms = rooms;
    installSaveHooks();
    window.resources = {
        useFlare: () => useFlare(gameState),
        shadowStep: () => shadowStep(gameState, player),
        damagePlayer: (amount, source) => damagePlayer(gameState, amount, source),
        rewindPlayer: () => rewindPlayer(gameState),
    };
});
