// Minimal in-memory persistent state, keyed by compound object ID.
// Room entities remain transient; only values explicitly written here survive
// room transitions. Storage and subscriptions are intentionally left for later.
export function createGameState() {
    const objects = new Map();

    return {
        get(id, key, fallback) {
            const values = objects.get(id);
            return values && values.has(key) ? values.get(key) : fallback;
        },
        set(id, key, value) {
            let values = objects.get(id);
            if (!values) {
                values = new Map();
                objects.set(id, values);
            }
            values.set(key, value);
        },
    };
}
