import { getPlayerValue, readFlag } from "../state.js";

// The first two memory rooms remain the hub's mirror-door requirement.
export function hasBothSeals(state) {
    return readFlag(state, "empty", "memorySeal") &&
        readFlag(state, "hallway1", "memorySeal");
}

// The Heart approach also requires the mirror's third memory seal.
export function hasAllSeals(state) {
    return hasBothSeals(state) && readFlag(state, "mirror", "memorySeal");
}

export function hasPrism(state, player) {
    return getPlayerValue(state, player, "hasPrism", false);
}

// A mirror puzzle is complete only after both receptors have been activated
// by the deployed Prism. The aliases keep older save fixtures readable while
// new gameplay writes the canonical `receptorsAligned` flag.
export function hasMirrorSplitBeam(state) {
    return readFlag(state, "mirror", "receptorsAligned") ||
        readFlag(state, "mirror", "splitBeamComplete");
}

export function hasStairGauntlet(state) {
    return readFlag(state, "stair", "gauntletComplete") ||
        readFlag(state, "stair", "completed");
}

// The stair's north door is the final approach gate. Reaching it completes
// the gauntlet, but the door still requires every memory seal.
export function canEnterHeart(state) {
    return hasAllSeals(state) && hasStairGauntlet(state);
}

export function canOpenMirrorNorth(state, player) {
    return hasPrism(state, player) && hasMirrorSplitBeam(state);
}
