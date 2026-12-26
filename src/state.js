// Minimal in-memory persistent state, keyed by compound object ID.
// Room entities remain transient; only values explicitly written here survive
// room transitions. The save store validates snapshots at this boundary.
import { isKnownRoomId } from "./room-ids.js";

const PLAYER_STAT_LIMITS = new Map([
    ["health", [0, 6]],
    ["ammo", [0, 3]],
    ["power", [0, 100]],
]);

const PLAYER_STATE_DEFAULTS = {
    hasPrism: false,
    equipped: "Aperture",
    prismDeployed: false,
};

const SKIP_PERSISTENT = Symbol("skip-persistent");

function isPlainObject(value) {
    if (!value || typeof value !== "object") return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}

function isFiniteNumber(value) {
    return typeof value === "number" && Number.isFinite(value);
}

function isJsonValue(value, seen = new Set()) {
    if (value === null || typeof value === "string" || typeof value === "boolean") {
        return true;
    }
    if (isFiniteNumber(value)) return true;
    if (!value || typeof value !== "object" || seen.has(value)) return false;
    if (!Array.isArray(value) && !isPlainObject(value)) return false;
    seen.add(value);
    const valid = Object.values(value).every((entry) => isJsonValue(entry, seen));
    seen.delete(value);
    return valid;
}

const PLAYER_NUMBER_KEYS = new Set(["health", "ammo", "power", "speed"]);
const PLAYER_BOOLEAN_KEYS = new Set(["hasPrism", "prismDeployed"]);
const PLAYER_EQUIPPED_VALUES = new Set(["Aperture", "Prism"]);
const RESERVED_STATE_BUCKETS = new Set(["player", "checkpoint", "room", "meta"]);
const BOOLEAN_STATE_KEYS = new Set([
    "read",
    "lightOn",
    "nubOn",
    "memorySeal",
    "sealUnlocked",
    "opened",
    "active",
    "receptorsAligned",
    "splitBeamComplete",
    "gauntletComplete",
    "wispDrivenOff",
]);

function isValidSpawn(value) {
    if (Array.isArray(value)) {
        return value.length >= 2 && isFiniteNumber(value[0]) && isFiniteNumber(value[1]);
    }
    return isPlainObject(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y);
}

// Validate the complete snapshot before restore replaces any live state. Most
// flags remain deliberately open-ended, while the fields consumed by gameplay
// have explicit JSON types so corrupt saves cannot be coerced into live stats.
export function validateSnapshot(snapshot) {
    if (!isPlainObject(snapshot)) return false;
    for (const [id, bucket] of Object.entries(snapshot)) {
        if (!id || !isPlainObject(bucket)) return false;
        // Top-level room buckets must name a real room. Compound object IDs
        // and the small reserved system buckets remain open-ended.
        if (!id.includes(".") && !RESERVED_STATE_BUCKETS.has(id) && !isKnownRoomId(id)) {
            return false;
        }
        for (const [key, value] of Object.entries(bucket)) {
            if (!key || !isJsonValue(value)) return false;
            if ((key === "angle" || key === "initialAngle") && !isFiniteNumber(value)) {
                return false;
            }
            if (id === "player") {
                if (PLAYER_NUMBER_KEYS.has(key) && !isFiniteNumber(value)) return false;
                if (PLAYER_BOOLEAN_KEYS.has(key) && typeof value !== "boolean") return false;
                if (key === "equipped" && !PLAYER_EQUIPPED_VALUES.has(value)) return false;
            }
            if (id === "checkpoint") {
                if (key === "room" && !isKnownRoomId(value)) return false;
                if (key === "spawn" && !isValidSpawn(value)) return false;
            }
            if (id === "room" && key === "current" && !isKnownRoomId(value)) return false;
            if (BOOLEAN_STATE_KEYS.has(key) && typeof value !== "boolean") return false;
            if (id === "heart" && key === "ending" && value !== "wake" && value !== "dream") {
                return false;
            }
        }
    }
    return true;
}

// GameState values are expected to be small, JSON-safe persistent values.
// Clone them at the storage boundary so snapshots cannot retain live Kaplay
// objects (or let a caller mutate the live store through a snapshot).
function clonePersistent(value, seen = new Set()) {
    if (value === null || typeof value === "string" || typeof value === "boolean") {
        return value;
    }
    if (typeof value === "number") {
        return Number.isFinite(value) ? value : SKIP_PERSISTENT;
    }
    if (!value || typeof value !== "object" || seen.has(value)) return SKIP_PERSISTENT;

    const prototype = Object.getPrototypeOf(value);
    if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) {
        return SKIP_PERSISTENT;
    }
    // Runtime objects commonly have methods even when their prototype is a
    // plain object. Reject those rather than serializing partial engine state.
    if (!Array.isArray(value) && Object.values(value).some((entry) => typeof entry === "function")) {
        return SKIP_PERSISTENT;
    }

    seen.add(value);
    let cloned;
    if (Array.isArray(value)) {
        cloned = [];
        for (const entry of value) {
            const item = clonePersistent(entry, seen);
            if (item === SKIP_PERSISTENT) {
                seen.delete(value);
                return SKIP_PERSISTENT;
            }
            cloned.push(item);
        }
    } else {
        cloned = {};
        for (const [key, entry] of Object.entries(value)) {
            const item = clonePersistent(entry, seen);
            if (item !== SKIP_PERSISTENT) cloned[key] = item;
        }
    }
    seen.delete(value);
    return cloned;
}

function clampPlayerValue(id, key, value) {
    if (id !== "player") return value;
    const limits = PLAYER_STAT_LIMITS.get(key);
    if (!limits) return value;
    const [min, max] = limits;
    const numericValue = Number(value);
    return Number.isNaN(numericValue)
        ? min
        : Math.min(max, Math.max(min, numericValue));
}

// Read a persistent flag without requiring a concrete GameState instance.
export function readFlag(state, id, key) {
    return Boolean(
        state && typeof state.get === "function" && state.get(id, key, false)
    );
}

// Keep the live player and the persistent player bucket in sync. The
// subscription also makes direct gameState.set("player", ...) calls update
// gameplay code, while setPlayerValue() persists direct live-player writes.
export function bindPlayerState(state, player) {
    if (!player) return player;
    for (const [key, defaultValue] of Object.entries(PLAYER_STATE_DEFAULTS)) {
        const fallback = player[key] === undefined ? defaultValue : player[key];
        const value = state ? state.get("player", key, fallback) : fallback;
        player[key] = value;
    }
    if (state && typeof state.subscribe === "function" && player._prismStateOwner !== state) {
        player._prismStateOwner = state;
        state.subscribe((id, key, value) => {
            if (id !== "player") return;
            if (value === undefined) {
                if (Object.prototype.hasOwnProperty.call(PLAYER_STATE_DEFAULTS, key)) {
                    player[key] = PLAYER_STATE_DEFAULTS[key];
                }
                return;
            }
            player[key] = value;
        });
    }
    return player;
}

export function getPlayerValue(state, player, key, fallback) {
    const stored = state && typeof state.get === "function"
        ? state.get("player", key, undefined)
        : undefined;
    const live = player ? player[key] : undefined;
    if (live !== undefined) {
        // In the normal game the subscription keeps these equal. If code
        // writes the live object directly, treat that as the newest value.
        if (stored !== undefined && live !== stored) {
            setPlayerValue(state, player, key, live);
        }
        return live;
    }
    if (stored !== undefined) {
        if (player) player[key] = stored;
        return stored;
    }
    return fallback !== undefined ? fallback : PLAYER_STATE_DEFAULTS[key];
}

export function setPlayerValue(state, player, key, value) {
    if (player) player[key] = value;
    if (state && typeof state.set === "function") state.set("player", key, value);
    return value;
}

export function cyclePlayerTool(state, player) {
    if (!getPlayerValue(state, player, "hasPrism", false)) return false;
    const equipped = getPlayerValue(state, player, "equipped", "Aperture");
    const next = equipped === "Prism" ? "Aperture" : "Prism";
    setPlayerValue(state, player, "equipped", next);
    // An Aperture cannot use a deployed Prism. Clear the deployment as part
    // of the tool change so HUD, socket, saved state, and beams agree.
    if (next === "Aperture" && getPlayerValue(state, player, "prismDeployed", false)) {
        setPlayerValue(state, player, "prismDeployed", false);
    }
    return true;
}

export function collectPrism(state, player) {
    setPlayerValue(state, player, "hasPrism", true);
    setPlayerValue(state, player, "equipped", "Prism");
    return true;
}

export function togglePrismDeployment(state, player) {
    if (getPlayerValue(state, player, "equipped", "Aperture") !== "Prism") return false;
    const deployed = !getPlayerValue(state, player, "prismDeployed", false);
    setPlayerValue(state, player, "prismDeployed", deployed);
    return deployed;
}

// The final wisp is the only event that unlocks the Heart Lamp's endings.
// Keep this as a state operation so flare damage and other encounter code use
// the same persistent flag and subscription path.
export function driveOffFinalWisp(state) {
    if (!state || typeof state.set !== "function") return false;
    state.set("heart", "wispDrivenOff", true);
    return true;
}

export function chooseEnding(state, choice) {
    // An ending is terminal for this run. Replay/new-game behavior belongs to
    // the presentation plan and must not silently overwrite the choice here.
    if (readFlag(state, "heart", "ending")) return false;
    if (!readFlag(state, "heart", "wispDrivenOff")) return false;
    if (choice !== "wake" && choice !== "dream") return false;
    if (typeof state.set !== "function") return false;
    state.set("heart", "ending", choice);
    return true;
}

export function createGameState() {
    let objects = new Map();
    const listeners = new Set();

    function notify(id, key, value) {
        for (const listener of listeners) {
            listener(id, key, value);
        }
    }

    return {
        get(id, key, fallback) {
            const values = objects.get(id);
            return values && values.has(key) ? values.get(key) : fallback;
        },
        set(id, key, value) {
            value = clampPlayerValue(id, key, value);
            let values = objects.get(id);
            if (!values) {
                values = new Map();
                objects.set(id, values);
            }
            values.set(key, value);
            notify(id, key, value);
        },
        subscribe(listener) {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
        snapshot() {
            const snapshot = {};
            for (const [id, values] of objects) {
                const bucket = {};
                for (const [key, value] of values) {
                    const cloned = clonePersistent(value);
                    if (cloned !== SKIP_PERSISTENT) bucket[key] = cloned;
                }
                if (Object.keys(bucket).length > 0) snapshot[id] = bucket;
            }
            return snapshot;
        },
        restore(snapshot) {
            if (!validateSnapshot(snapshot)) return false;
            const restored = new Map();
            for (const [id, bucket] of Object.entries(snapshot)) {
                if (!id || !isPlainObject(bucket)) return false;
                const values = new Map();
                for (const [key, value] of Object.entries(bucket)) {
                    const cloned = clonePersistent(value);
                    if (cloned === SKIP_PERSISTENT) return false;
                    values.set(key, clampPlayerValue(id, key, cloned));
                }
                restored.set(id, values);
            }

            const previous = objects;
            objects = restored;
            // Replace rather than merge so flags absent from a save do not
            // leak back into the continued run. Notify after the complete
            // replacement, giving subscribers a consistent snapshot.
            for (const [id, values] of previous) {
                for (const key of values.keys()) {
                    if (objects.get(id)?.has(key)) continue;
                    const fallback = id === "player" &&
                        Object.prototype.hasOwnProperty.call(PLAYER_STATE_DEFAULTS, key)
                        ? PLAYER_STATE_DEFAULTS[key]
                        : undefined;
                    notify(id, key, fallback);
                }
            }
            for (const [id, values] of objects) {
                for (const [key, value] of values) notify(id, key, value);
            }
            return true;
        },
    };
}
