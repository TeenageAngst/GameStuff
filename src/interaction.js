import { isInputBlocked } from "./systems/input.js";

export function setupInteraction(k, player) {
    k.onKeyPress("e", () => {
        if (isInputBlocked()) return;
        const currentRoom = window.rooms?.currentRoom;
        const interactable = k.get("interactable").find((obj) => {
            if (!obj || (typeof obj.exists === "function" && !obj.exists())) return false;
            if (typeof obj.interact !== "function") return false;
            const tags = obj.tags || [];
            const roomTags = tags.filter((tag) => tag.startsWith("room:"));
            // Untagged fixtures remain usable in isolation; explicitly tagged
            // objects can never leak interactions from another room.
            if (currentRoom && roomTags.length > 0 && !roomTags.includes(`room:${currentRoom}`)) {
                return false;
            }
            return player.isColliding(obj);
        });
        interactable?.interact();
    });
}
