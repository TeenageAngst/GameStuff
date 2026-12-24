import { TEXTS } from "../texts.js";
import {
    hasAllSeals,
    hasMirrorSplitBeam,
    hasPrism,
    hasStairGauntlet,
} from "./progression.js";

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
// rewinding to a checkpoint cannot reset the player's progression. Room-specific
// guidance takes priority, then the next unresolved requirement is shown even
// when the player has returned to the hub.
export function getObjective(state) {
    const room = currentRoom(state);
    const emptySeal = readFlag(state, "empty", "memorySeal");
    const hallwaySeal = readFlag(state, "hallway1", "memorySeal");
    const mirrorSeal = readFlag(state, "mirror", "memorySeal");
    const prism = hasPrism(state);
    const prismDeployed = readFlag(state, "player", "prismDeployed");
    const mirrorAligned = hasMirrorSplitBeam(state);
    const allSeals = hasAllSeals(state);
    const stairComplete = hasStairGauntlet(state);
    const receptorsAligned = readFlag(state, "heart", "receptorsAligned");
    const wispDrivenOff = readFlag(state, "heart", "wispDrivenOff");
    const ending = state && typeof state.get === "function"
        ? state.get("heart", "ending", null)
        : null;

    if (ending) return TEXTS["objective.endingComplete"];

    if (room === "heart") {
        if (!prism) return TEXTS["objective.mirrorPrism"];
        if (!receptorsAligned) {
            return prismDeployed
                ? TEXTS["objective.heart"]
                : TEXTS["objective.heartPrism"];
        }
        if (!wispDrivenOff) return TEXTS["objective.heartWisp"];
        return TEXTS["objective.heartChoice"];
    }

    if (room === "mirror") {
        if (!prism) return TEXTS["objective.mirrorPrism"];
        if (!mirrorAligned) return TEXTS["objective.mirrorSplit"];
        if (!mirrorSeal) return TEXTS["objective.mirrorSeal"];
        return TEXTS["objective.mirrorDone"];
    }

    if (room === "stair") {
        if (!mirrorSeal) return TEXTS["objective.mirrorSeal"];
        if (!emptySeal || !hallwaySeal) return TEXTS["objective.remaining"];
        if (!stairComplete) return TEXTS["objective.stair"];
        return TEXTS["objective.stairDone"];
    }

    // Preserve the original guidance for the two opening memory rooms.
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

    // An unlocked seal remains actionable even after returning to main.
    if (!emptySeal && readFlag(state, "empty", "sealUnlocked")) {
        return TEXTS["objective.emptyReady"];
    }
    if (!hallwaySeal && readFlag(state, "hallway1", "sealUnlocked")) {
        return TEXTS["objective.hallway1Ready"];
    }
    if (!mirrorSeal && readFlag(state, "mirror", "sealUnlocked")) {
        return TEXTS["objective.mirrorSeal"];
    }

    if (!emptySeal || !hallwaySeal) {
        if (emptySeal || hallwaySeal) return TEXTS["objective.remaining"];
        return TEXTS["objective.start"];
    }

    // Both opening seals are not the end of the route: guide the player through
    // the mirror, stair, and Heart Lamp in their actual completion order.
    if (!prism) return TEXTS["objective.mirrorPrism"];
    if (!mirrorAligned) return TEXTS["objective.mirrorSplit"];
    if (!mirrorSeal) return TEXTS["objective.mirrorSeal"];
    if (!allSeals) return TEXTS["objective.remaining"];
    if (!stairComplete) return TEXTS["objective.stair"];
    if (!receptorsAligned) {
        return prismDeployed
            ? TEXTS["objective.heart"]
            : TEXTS["objective.heartPrism"];
    }
    if (!wispDrivenOff) return TEXTS["objective.heartWisp"];
    return TEXTS["objective.heartChoice"];
}
