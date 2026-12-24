import { TEXTS } from "../texts.js";

function readFlag(state, room, key) {
    return Boolean(
        state && typeof state.get === "function" && state.get(room, key, false)
    );
}

function currentRoom(state) {
    if (!state || typeof state.get !== "function") return "main";
    return state.get("room", "current", "main") || "main";
}

// Objectives are derived from persistent room flags so rebuilding a room or
// rewinding to a checkpoint cannot reset the player's progression.
export function getObjective(state) {
    const emptySeal = readFlag(state, "empty", "memorySeal");
    const hallwaySeal = readFlag(state, "hallway1", "memorySeal");
    const room = currentRoom(state);

    if (emptySeal && hallwaySeal) {
        return TEXTS["objective.complete"];
    }

    if (room === "empty" && !emptySeal) {
        return readFlag(state, "empty", "sealUnlocked")
            ? TEXTS["objective.emptyReady"]
            : TEXTS["objective.empty"];
    }

    if (room === "hallway1" && !hallwaySeal) {
        return readFlag(state, "hallway1", "sealUnlocked")
            ? TEXTS["objective.hallway1Ready"]
            : TEXTS["objective.hallway1"];
    }

    if (emptySeal || hallwaySeal) {
        return TEXTS["objective.remaining"];
    }

    return TEXTS["objective.start"];
}
