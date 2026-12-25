import { bindResources, shadowStep, useFlare } from "./systems/resources.js";
import { bindPlayerState, cyclePlayerTool } from "./state.js";
import { isInputBlocked } from "./systems/input.js";

export function createPlayer(k, state) {
    const player = k.add([
        k.sprite("player-down.png"),
        k.anchor("center"),
        k.pos(k.center()),
        k.area(),
        k.body(),
        {
            speed: 200,
            // Inset the shadow silhouette so it hugs the opaque pixels
            // instead of the rect's transparent corners/margins.
            shadowInset: 3,
            // Which way the player is facing; sprite swaps to match.
            facing: "down",
        }
    ]);

    bindResources(state, { k, player });
    bindPlayerState(state, player);

    player.onCollide("interactable", () => {
        console.log("Collision detected with interactable!");
    });

    k.onKeyPress("space", () => {
        if (!isInputBlocked() && state) useFlare(state);
    });
    k.onKeyPress("shift", () => {
        if (!isInputBlocked() && state) shadowStep(state, player);
    });
    k.onKeyPress("q", () => {
        if (!isInputBlocked() && player.exists()) cyclePlayerTool(state, player);
    });

    // Keep the player inside the current room's bounds.
    function clampToRoom() {
        const halfW = 16;
        const halfH = 16;
        const [roomW, roomH] = window.rooms.currentRoomDimensions;
        if (player.pos.x < halfW) {
            player.pos.x = halfW;
        }
        if (player.pos.x > roomW - halfW) {
            player.pos.x = roomW - halfW;
        }
        if (player.pos.y < halfH) {
            player.pos.y = halfH;
        }
        if (player.pos.y > roomH - halfH) {
            player.pos.y = roomH - halfH;
        }
    }

    // Collision resolution runs after onUpdate and can push the player
    // past the room edge (e.g. out through the east door, which sits flush
    // with the wall), so clamp again once physics has resolved.
    player.onPhysicsResolve(() => {
        clampToRoom();
    });

    // Swap the sprite to face a new direction (no-op if unchanged).
    function setFacing(dir) {
        if (player.facing === dir) return;
        player.facing = dir;
        player.use(k.sprite(`player-${dir}.png`));
    }
    k.onUpdate(() => {
        // Frozen during room transitions or while a DOM menu owns input.
        if (player.frozen || isInputBlocked()) return;

        const dt = k.dt();
        if (player.shadowStep) {
            const dash = player.shadowStep;
            player.move(dash.x * dash.speed, dash.y * dash.speed);
            dash.remaining -= dt;
            if (dash.remaining <= 0) player.shadowStep = null;
            clampToRoom();
            return;
        }

        let dx = 0;
        let dy = 0;

        if (k.isKeyDown("left")) dx -= 1;
        if (k.isKeyDown("right")) dx += 1;
        if (k.isKeyDown("up")) dy -= 1;
        if (k.isKeyDown("down")) dy += 1;

        if (dx !== 0 || dy !== 0) {
            const length = Math.sqrt(dx * dx + dy * dy);
            player.lastMoveDirection = { x: dx / length, y: dy / length };
            player.move((dx / length) * player.speed, (dy / length) * player.speed);
            // Face the dominant movement axis; keeps last facing when idle.
            if (Math.abs(dx) >= Math.abs(dy)) {
                setFacing(dx < 0 ? "left" : "right");
            } else {
                setFacing(dy < 0 ? "up" : "down");
            }
        }

        clampToRoom();
    });

    return player;
}
