// Minimal in-memory persistent state, keyed by compound object ID.
// Room entities remain transient; only values explicitly written here survive
// room transitions. Storage is intentionally left for later.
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
            if (id === "player" && Object.prototype.hasOwnProperty.call(PLAYER_STATE_DEFAULTS, key)) {
                player[key] = value;
            }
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
    setPlayerValue(state, player, "equipped", equipped === "Prism" ? "Aperture" : "Prism");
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
    const objects = new Map();
    const listeners = new Set();

    return {
        get(id, key, fallback) {
            const values = objects.get(id);
            return values && values.has(key) ? values.get(key) : fallback;
        },
        set(id, key, value) {
            if (id === "player") {
                const limits = PLAYER_STAT_LIMITS.get(key);
                if (limits) {
                    const [min, max] = limits;
                    const numericValue = Number(value);
                    value = Number.isNaN(numericValue)
                        ? min
                        : Math.min(max, Math.max(min, numericValue));
                }
            }
            let values = objects.get(id);
            if (!values) {
                values = new Map();
                objects.set(id, values);
            }
            values.set(key, value);
            for (const listener of listeners) {
                listener(id, key, value);
            }
        },
        subscribe(listener) {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
    };
}
