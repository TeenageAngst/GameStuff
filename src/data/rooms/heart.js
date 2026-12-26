import {
    createBeamReceptor,
    createEnemy,
    createHeartLamp,
    createLightDirector,
} from "../../objects.js";
import { driveOffFinalWisp, readFlag } from "../../state.js";
import { refillAmmo } from "../../systems/resources.js";
import { TEXTS } from "../../texts.js";

const RECEPTOR_ANGLES = [200, 240, 280].map((degrees) => degrees * Math.PI / 180);
const RECEPTOR_DISTANCE = 150;

function lampCenter(lamp) {
    const sx = typeof lamp.scale === "number"
        ? Math.abs(lamp.scale)
        : Math.abs(lamp.scale?.x ?? 1);
    const sy = typeof lamp.scale === "number"
        ? Math.abs(lamp.scale)
        : Math.abs(lamp.scale?.y ?? 1);
    const width = (lamp.width || 32) * sx;
    const height = (lamp.height || 32) * sy;
    return {
        x: lamp.pos.x + width / 2,
        y: lamp.pos.y + height / 2,
    };
}

export const heartRoom = {
    darkness: 0.65,
    build(k, ctx) {
        const { W, H, createDoor, lighting, state, player, ui } = ctx;
        const objects = [];

        // Each heart-room instance gets one explicit recovery action.
        // Restoration itself does not call this callback, so saved lamps never
        // refill ammo merely because the room was rebuilt.
        let recoveryUsed = false;
        const recoverAmmo = () => {
            if (recoveryUsed) return false;
            const recovered = refillAmmo(state);
            if (recovered) recoveryUsed = true;
            return recovered;
        };

        const lamp = createHeartLamp(
            k,
            "heart.lamp.heart",
            [W / 2, H / 2],
            lighting,
            [255, 80, 80],
            state,
            ui,
            { recoverAmmo }
        );
        objects.push(lamp);

        const directorObjects = createLightDirector(
            k,
            "heart.director.heart",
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
        // E interaction to the Heart Lamp, which owns recovery and endings.
        housing.interact = () => lamp.interact();

        const center = lampCenter(lamp);
        const receptors = RECEPTOR_ANGLES.map((angle, index) => {
            const receptor = createBeamReceptor(
                k,
                `heart.receptor.${index}`,
                [
                    center.x + Math.cos(angle) * RECEPTOR_DISTANCE,
                    center.y + Math.sin(angle) * RECEPTOR_DISTANCE,
                ],
                director,
                state,
                { lamp, requirePrism: true }
            );
            objects.push(receptor);
            return receptor;
        });

        let finalWisp = null;
        const spawnFinalWisp = () => {
            if (readFlag(state, "heart", "wispDrivenOff")) return null;
            if (finalWisp && finalWisp.exists()) return finalWisp;
            finalWisp = createEnemy(
                k,
                "heart.enemy.final",
                player,
                {
                    x: center.x,
                    y: center.y - 110,
                    xRange: 80,
                    yAmp: 30,
                    speed: 0.75,
                    health: 3,
                    behavior: "listener-warden",
                    guardPos: { x: center.x, y: center.y },
                    onDefeated: () => {
                        driveOffFinalWisp(state);
                        ui?.show?.(TEXTS["heart.wispDrivenOff"]);
                    },
                },
                state
            );
            // Keep a descriptive alias for browser diagnostics while retaining
            // the normal enemy tag used by flare damage and room cleanup.
            finalWisp.tags.push(
                "heart.enemy.wisp", "heart.finalWisp", "finalWisp",
                "listener", "warden", "listener-warden"
            );
            objects.push(finalWisp);
            ui?.show?.(TEXTS["heart.wispExposed"]);
            return finalWisp;
        };

        const checkEncounter = () => {
            if (!lamp.exists() || receptors.some((receptor) => !receptor.exists())) {
                encounterUpdate?.cancel?.();
                return;
            }
            if (readFlag(state, "heart", "ending")) return;
            // Individual active flags are not enough: a fresh alignment must
            // happen while the deployed Prism is producing two beams. This
            // prevents the one-beam Aperture path from exposing the finale.
            const deployed = Boolean(director.prismDeployed);
            const aligned = deployed && receptors.every((receptor) => receptor.active);
            const alreadyAligned = readFlag(state, "heart", "receptorsAligned");
            if (!aligned && !alreadyAligned) return;
            if (!alreadyAligned) {
                state?.set("heart", "receptorsAligned", true);
            }
            if (alreadyAligned && deployed) {
                for (const receptor of receptors) receptor.setActive(true);
            }
            spawnFinalWisp();
        };

        let encounterUpdate;
        encounterUpdate = k.onUpdate(checkEncounter);
        // Restore an already aligned puzzle immediately when re-entering the
        // room; otherwise the first update exposes the wisp.
        checkEncounter();

        lamp.heartEncounter = {
            lamp,
            director,
            receptors,
            get finalWisp() { return finalWisp; },
        };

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
