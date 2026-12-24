import { createEnemy, createLight } from "../../objects.js";
import { canEnterHeart } from "../../systems/progression.js";

const ROUTE_LIGHTS = [
    { x: 0.30, y: 0.20, color: [255, 170, 80], on: true },
    { x: 0.70, y: 0.36, color: [100, 180, 255], on: false },
    { x: 0.30, y: 0.54, color: [255, 170, 80], on: true },
    { x: 0.70, y: 0.70, color: [100, 180, 255], on: false },
];

const WISPS = [
    { x: 0.50, y: 0.22, xRange: 95, yAmp: 28, speed: 0.78, phase: 0.0 },
    { x: 0.50, y: 0.43, xRange: 110, yAmp: 38, speed: 0.88, phase: 2.1 },
    { x: 0.50, y: 0.62, xRange: 95, yAmp: 28, speed: 0.72, phase: 4.2 },
];

export const stairRoom = {
    darkness: 0.75,
    build(k, ctx) {
        const { W, H, createDoor, lighting, player, state } = ctx;
        const objects = [];

        // Keep the original room lamp and add a compact alternating route.
        // Initial route states are written without checkpoints or ammo refills;
        // subsequent visits restore the saved lamp states instead.
        objects.push(createLight(
            k,
            "stair.light.main",
            [W / 2, H / 2],
            lighting,
            [255, 160, 80],
            state
        ));
        ROUTE_LIGHTS.forEach((definition, index) => {
            const id = `stair.light.route${index}`;
            const lamp = createLight(
                k,
                id,
                [W * definition.x, H * definition.y],
                lighting,
                definition.color,
                state
            );
            const saved = state?.get(id, "lightOn", undefined);
            if (saved === undefined && definition.on) {
                lamp.setLightOn(true, { restore: true, checkpoint: false });
            }
            objects.push(lamp);
        });

        // Three transient wisps provide pressure without making the route
        // dependent on defeating every enemy. Reaching the north door is the
        // explicit gauntlet-completion trigger handled by the room manager.
        WISPS.forEach((definition, index) => {
            objects.push(createEnemy(
                k,
                `stair.enemy.wisp${index}`,
                player,
                {
                    x: W * definition.x,
                    y: H * definition.y,
                    xRange: definition.xRange,
                    yAmp: definition.yAmp,
                    speed: definition.speed,
                    phase: definition.phase,
                },
                state
            ));
        });

        const southDoor = createDoor(
            "stair.door.south",
            [W / 2 - 24, H - 88],
            "mirror"
        );
        const northDoor = createDoor(
            "stair.door.north",
            [W / 2 - 24, 24],
            "heart",
            { canOpen: () => canEnterHeart(state) }
        );
        objects.push(
            southDoor, southDoor.frame, southDoor.handle,
            northDoor, northDoor.frame, northDoor.handle
        );
        return objects;
    },
    playerPos(W, H) {
        return [W / 2, H - 140];
    },
};

export default stairRoom;
