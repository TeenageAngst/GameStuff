import { createLight, createLightDirector, createPrismPickup } from "../../objects.js";

export const mirrorRoom = {
    darkness: 0.7,
    build(k, ctx) {
        const { W, H, createDoor, lighting, player, state } = ctx;
        const objects = [];

        const lamp = createLight(
            k,
            "mirror.light.main",
            [W / 2, H / 2],
            lighting,
            [160, 200, 255],
            state
        );
        objects.push(lamp);

        const prism = createPrismPickup(
            k,
            "mirror.item.prism",
            [W / 2, H / 2 - 120],
            player,
            state
        );
        if (prism) objects.push(prism);
        objects.push(...createLightDirector(
            k,
            "mirror.director.main",
            lamp,
            lighting,
            player,
            state,
            { prism: true }
        ));

        const southDoor = createDoor(
            "mirror.door.south",
            [W / 2 - 24, H - 88],
            "main"
        );
        const northDoor = createDoor(
            "mirror.door.north",
            [W / 2 - 24, 24],
            "stair"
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

export default mirrorRoom;
