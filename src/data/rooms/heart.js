import { createLight } from "../../objects.js";

export const heartRoom = {
    darkness: 0.65,
    build(k, ctx) {
        const { W, H, createDoor, lighting, state } = ctx;
        const objects = [];

        // The final encounter will own this lamp's interaction in Task 3.
        objects.push(createLight(
            k,
            "heart.lamp.heart",
            [W / 2, H / 2],
            lighting,
            [255, 80, 80],
            state
        ));

        const southDoor = createDoor(
            "heart.door.south",
            [W / 2 - 24, H - 88],
            "stair"
        );
        objects.push(southDoor, southDoor.frame, southDoor.handle);
        return objects;
    },
    playerPos(W, H) {
        return [W / 2, H - 140];
    },
};

export default heartRoom;
