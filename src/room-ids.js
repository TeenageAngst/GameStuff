export const ROOM_IDS = Object.freeze({
    MAIN: "main",
    EMPTY: "empty",
    HALLWAY1: "hallway1",
    MIRROR: "mirror",
    STAIR: "stair",
    HEART: "heart",
});

const KNOWN_ROOM_IDS = new Set(Object.values(ROOM_IDS));

export function isKnownRoomId(value) {
    return typeof value === "string" && KNOWN_ROOM_IDS.has(value);
}
