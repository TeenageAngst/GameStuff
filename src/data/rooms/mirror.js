import {
    createBeamReceptor,
    createGem,
    createLight,
    createLightDirector,
    createPrismPickup,
    createShadowGate,
} from "../../objects.js";
import { readFlag } from "../../state.js";
import { canOpenMirrorNorth } from "../../systems/progression.js";
import { TEXTS } from "../../texts.js";

const RECEPTOR_ANGLES = [200, 240].map((degrees) => degrees * Math.PI / 180);
const RECEPTOR_DISTANCE = 150;

function lampCenter(lamp) {
    const sx = typeof lamp.scale === "number"
        ? Math.abs(lamp.scale)
        : Math.abs(lamp.scale?.x ?? 1);
    const sy = typeof lamp.scale === "number"
        ? Math.abs(lamp.scale)
        : Math.abs(lamp.scale?.y ?? 1);
    return {
        x: lamp.pos.x + (lamp.width || 32) * sx / 2,
        y: lamp.pos.y + (lamp.height || 32) * sy / 2,
    };
}

export const mirrorRoom = {
    darkness: 0.7,
    build(k, ctx) {
        const { W, H, createDoor, lighting, player, state, ui } = ctx;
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
        const directorObjects = createLightDirector(
            k,
            "mirror.director.main",
            lamp,
            lighting,
            player,
            state,
            { prism: true }
        );
        objects.push(...directorObjects);
        const housing = directorObjects[0];
        const director = housing.director;
        // The housing surrounds the lamp and is also interactable. Route its
        // E interaction to the Mirror Lamp.
        housing.interact = () => lamp.interact();
        const center = lampCenter(lamp);

        // The receptors are 40 degrees apart, exactly the separation of the
        // deployed Prism's two beams. Neither can be activated by the single
        // Aperture path, so completing the room requires the split beam.
        const receptors = RECEPTOR_ANGLES.map((angle, index) => {
            const receptor = createBeamReceptor(
                k,
                `mirror.receptor.${index}`,
                [
                    center.x + Math.cos(angle) * RECEPTOR_DISTANCE,
                    center.y + Math.sin(angle) * RECEPTOR_DISTANCE,
                ],
                director,
                state,
                { lamp, requirePrism: true, hitRadius: 20 }
            );
            objects.push(receptor);
            return receptor;
        });

        const checkPuzzle = () => {
            if (!lamp.exists() || receptors.some((receptor) => !receptor.exists())) {
                puzzleUpdate?.cancel?.();
                return;
            }
            if (!director.prismDeployed) return;
            if (!receptors.every((receptor) => receptor.active)) return;
            if (readFlag(state, "mirror", "receptorsAligned")) return;
            state?.set("mirror", "receptorsAligned", true);
        };
        let puzzleUpdate;
        puzzleUpdate = k.onUpdate(checkPuzzle);
        checkPuzzle();
        lamp.mirrorPuzzle = { director, receptors, checkPuzzle };

        // The gate guards only optional lore. Turning the lamp off opens it in
        // darkness; shadow-step also lets the player cross while it is lit.
        objects.push(createShadowGate(
            k,
            "mirror.gate.shadow",
            [W / 2 + 160, H / 2],
            player,
            state
        ));
        objects.push(createGem(
            k,
            "mirror.narrative.longing",
            [W / 2 + 260, H / 2],
            "gem-green",
            {
                interact: () => {
                    state?.set("mirror.narrative.longing", "read", true);
                    ui?.show?.(TEXTS["mirror.narrative.longing"]);
                },
            }
        ));

        const southDoor = createDoor(
            "mirror.door.south",
            [W / 2 - 24, H - 88],
            "main"
        );
        const northDoor = createDoor(
            "mirror.door.north",
            [W / 2 - 24, 24],
            "stair",
            { canOpen: () => canOpenMirrorNorth(state, player) }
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
