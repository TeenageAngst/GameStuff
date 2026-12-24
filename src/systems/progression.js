import { readFlag } from "../state.js";

// The first two memory rooms are the only seals required to open the mirror.
export function hasBothSeals(state) {
    return readFlag(state, "empty", "memorySeal") &&
        readFlag(state, "hallway1", "memorySeal");
}
