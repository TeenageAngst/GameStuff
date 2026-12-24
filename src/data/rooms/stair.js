import { createLight } from "../../objects.js";

export const stairRoom = {
    darkness: 0.75,
    build(k, ctx) {
        const { W, H, createDoor, lighting, state } = ctx;
        const objects = [];

        objects.push(createLight(
            k,
            "stair.light.main",
            [W / 2, H / 2],
            lighting,
            [255, 160, 80],
            state
        ));

        const southDoor = createDoor(
            "stair.door.south",
            [W / 2 - 24, H - 88],
            "mirror"
        );
        const northDoor = createDoor(
            "stair.door.north",
            [W / 2 - 24, 24],
            "heart"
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
