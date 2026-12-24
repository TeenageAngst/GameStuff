// Minimal in-memory persistent state, keyed by compound object ID.
// Room entities remain transient; only values explicitly written here survive
// room transitions. Storage is intentionally left for later.
const PLAYER_STAT_LIMITS = new Map([
    ["health", [0, 6]],
    ["ammo", [0, 3]],
    ["power", [0, 100]],
]);

// Read a persistent flag without requiring a concrete GameState instance.
export function readFlag(state, id, key) {
    return Boolean(
        state && typeof state.get === "function" && state.get(id, key, false)
    );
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
