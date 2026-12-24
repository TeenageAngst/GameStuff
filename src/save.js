// Versioned localStorage persistence for GameState snapshots. Room entities
// and Kaplay objects deliberately never enter this module's save format.
import { validateSnapshot } from "./state.js";

export const SAVE_KEY = "last-aperture-save";
export const SAVE_VERSION = 1;

function isPlainObject(value) {
    if (!value || typeof value !== "object") return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}

export function createSaveStore(storage = globalThis.localStorage) {
    return {
        save(state) {
            if (!storage || !state || typeof state.snapshot !== "function") return false;
            try {
                const snapshot = state.snapshot();
                if (!validateSnapshot(snapshot)) return false;
                storage.setItem(SAVE_KEY, JSON.stringify({
                    version: SAVE_VERSION,
                    snapshot,
                }));
                return true;
            } catch {
                // Storage can be unavailable (for example, in private browsing
                // or when its quota is exhausted). A failed save must not stop
                // gameplay.
                return false;
            }
        },
        load() {
            if (!storage) return null;
            try {
                const raw = storage.getItem(SAVE_KEY);
                if (raw === null || raw === undefined || raw === "") return null;
                const parsed = JSON.parse(raw);
                if (!isPlainObject(parsed) || parsed.version !== SAVE_VERSION) return null;
                if (!validateSnapshot(parsed.snapshot)) return null;
                return parsed.snapshot;
            } catch {
                // Missing, malformed, and unsupported saves all have the same
                // safe behavior: there is no Continue snapshot.
                return null;
            }
        },
        clear() {
            if (!storage) return false;
            try {
                storage.removeItem(SAVE_KEY);
                return true;
            } catch {
                return false;
            }
        },
    };
}
