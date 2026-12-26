import { TEXTS } from './texts.js';
import { bindResources, checkpointLamp, damagePlayer, getLampInfluence, refillAmmo } from './systems/resources.js';
import { splitBeamAngles } from './systems/beam.js';
import { chooseEnding, collectPrism, getPlayerValue, readFlag, togglePrismDeployment } from './state.js';
import { playCue } from './systems/audio.js';

// Object factory functions.
//
// Naming convention: <room>.<type>.<name>
//   - `id` is the full compound ID (e.g. "main.narrative.air")
//   - The room is derived from the first segment of `id`
//   - Each object gets two tags: the `id` and `room:<roomId>`
//
// To add a new object type:
//   1. Create a factory function following the pattern below
//   2. Add the text key to TEXTS in src/texts.js (if applicable)
//   3. Call the factory from a room's build function in src/rooms.js

// Creates a narrative object that displays a text message when interacted with.
// The message is looked up from the TEXTS registry by `id`.
export function createNarrative(k, id, pos, ui) {
    const message = TEXTS[id];
    if (message === undefined) {
        console.warn(`[createNarrative] No text found for ID "${id}" in TEXTS registry`);
    }
    const room = id.split('.')[0];
    return k.add([
        k.rect(32, 32),
        k.pos(pos),
        k.color(0, 255, 0),
        k.area(),
        k.body({ isStatic: true }),
        "interactable",
        id,
        `room:${room}`,
        {
            interact: () => {
                ui.show(message);
            }
        }
    ]);
}

// Creates a light-source object. When toggled on (via interact), it
// illuminates the scene within the lighting system's radius; when off, the
// scene returns to darkness. The lighting system handles the actual glow.
//
// `color` is an optional [r, g, b] array that tints the light's glow and
// core (e.g. [80, 255, 120] for green). When omitted, the lighting system
// falls back to warm white. The lamp sprite is also tinted to match.
export function createLight(k, id, pos, lighting, color, state) {
    const room = id.split('.')[0];
    const initialLightOn = state?.get(id, "lightOn", false) ?? false;
    const components = [
        k.sprite("lamp.png"),
        k.scale(2),
        k.pos(pos),
        k.area(),
        k.body({ isStatic: true }),
        "interactable",
        "light",
        "lamp",
        id,
        `room:${room}`,
        {
            lightOn: initialLightOn,
            lightColor: color,
            // When a wall switch (or another fixture) owns this lamp, direct
            // interaction is disabled and only the switch can flip it.
            directToggle: true,
            interact: () => {
                if (light.directToggle) light.setLightOn(!light.lightOn);
            },
        }
    ];
    // Tint the lamp sprite to match the light's color so the source reads
    // as the right hue even before the glow is visible.
    if (color) {
        components.push(k.color(color[0], color[1], color[2]));
    }
    const light = k.add(components);
    // Keep direct interaction and wall-switch writes on one persistence path.
    light.setLightOn = (value, options = {}) => {
        const activated = Boolean(value) && !light.lightOn;
        light.lightOn = value;
        state?.set(id, "lightOn", value);
        if (activated && !options.restore) refillAmmo(state);
        if (value && options.checkpoint !== false) checkpointLamp(state, light);
    };

    if (lighting) {
        lighting.register(light);
    }

    return light;
}

// The Heart Lamp has a special interaction: it cannot be used as an ordinary
// toggle. Its director can still control the lamp's light through setLightOn.
export function createHeartLamp(k, id, pos, lighting, color, state, ui, options = {}) {
    const lamp = createLight(k, id, pos, lighting, color, state);
    lamp.directToggle = false;
    if (!lamp.lightOn) {
        lamp.setLightOn(true, { checkpoint: false, restore: true });
    }

    const showLocked = () => {
        ui?.show?.(TEXTS["heart.lamp.locked"]);
        return false;
    };
    const showEnding = () => {
        const ending = state && typeof state.get === "function"
            ? state.get("heart", "ending", null)
            : null;
        if (!ending) return false;
        const message = TEXTS[`heart.ending.${ending}`] || TEXTS[`heart.lamp.${ending}`];
        if (!message) return false;
        // A terminal ending never reopens the choice UI, even if a stale
        // choice callback or a rebuilt lamp is interacted with afterwards.
        ui?.clearChoices?.();
        ui?.show?.(message);
        return true;
    };
    const choose = (choice) => {
        if (!chooseEnding(state, choice)) {
            if (!showEnding()) showLocked();
            return false;
        }
        ui?.show?.(TEXTS[`heart.ending.${choice}`]);
        return true;
    };
    lamp.chooseEnding = choose;
    if (typeof options.recoverAmmo === "function") {
        lamp.recoverAmmo = options.recoverAmmo;
    }
    lamp.interact = () => {
        if (showEnding()) return true;
        if (!readFlag(state, "heart", "wispDrivenOff")) {
            // Recovery is an explicit player action, never part of restoring
            // a saved lamp during room reconstruction.
            lamp.recoverAmmo?.();
            return showLocked();
        }
        if (typeof ui?.showChoices === "function") {
            ui.showChoices(
                TEXTS["heart.lamp.choice"],
                ["wake", "dream"],
                choose
            );
        } else {
            // Keep the factory usable with a minimal UI test double. The
            // exposed chooseEnding callback still provides the same state API.
            ui?.show?.(TEXTS["heart.lamp.choice"]);
        }
        return true;
    };

    // A choice belongs to this lamp's room. Do not leave its keyboard handler
    // active after the room has been destroyed.
    let cleanup;
    if (typeof k.onUpdate === "function") {
        cleanup = k.onUpdate(() => {
            if (!lamp.exists()) {
                cleanup?.cancel?.();
                ui?.clearChoices?.();
            }
        });
    }
    return lamp;
}

function objectCenter(object) {
    if (!object?.pos) return null;
    const sx = typeof object.scale === "number"
        ? Math.abs(object.scale)
        : Math.abs(object.scale?.x ?? 1);
    const sy = typeof object.scale === "number"
        ? Math.abs(object.scale)
        : Math.abs(object.scale?.y ?? 1);
    const width = (object.width || (object.radius ? object.radius * 2 : 32)) * sx;
    const height = (object.height || (object.radius ? object.radius * 2 : 32)) * sy;
    const anchor = typeof object.anchor === "string" ? object.anchor : "topleft";
    const ax = /right/.test(anchor) ? 1 : /left/.test(anchor) ? 0 : 0.5;
    const ay = /bot/.test(anchor) ? 1 : /top/.test(anchor) ? 0 : 0.5;
    return {
        x: object.pos.x + (0.5 - ax) * width,
        y: object.pos.y + (0.5 - ay) * height,
    };
}

function beamHitsPoint(origin, target, point, radius) {
    const angle = Number(target?.angle);
    if (!origin || !point || !Number.isFinite(angle)) return false;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const rx = point.x - origin.x;
    const ry = point.y - origin.y;
    const along = rx * dx + ry * dy;
    const length = Number.isFinite(Number(target.length)) ? Number(target.length) : 220;
    if (along < -radius || along > length + radius) return false;
    const perpendicular = Math.abs(rx * dy - ry * dx);
    return perpendicular <= radius;
}

// Creates a latched beam receptor. A receptor stays active after being hit so
// a single director can activate three receptors using its Aperture beam and
// the Prism's two split beams without changing the existing beam geometry.
export function createBeamReceptor(k, id, pos, director, state, options = {}) {
    const room = id.split('.')[0];
    const lamp = options.lamp || director?.lamp;
    const inactiveColor = options.inactiveColor || [70, 60, 90];
    const activeColor = options.activeColor || [255, 220, 120];
    const hitRadius = options.hitRadius ?? 18;
    const prismRequired = options.requirePrism === true || options.prismOnly === true;
    const prismDeployed = () => Boolean(director?.prismDeployed);
    const receptor = k.add([
        k.circle(14),
        k.pos(pos),
        k.anchor("center"),
        k.color(70, 60, 90),
        k.area(),
        k.body({ isStatic: true }),
        "receptor",
        id,
        `room:${room}`,
    ]);
    // Prism-only receptors do not restore a visible/active state while the
    // Prism is undeployed. The stored latched value is retained for a later
    // valid split-beam visit, but cannot complete a puzzle with one beam.
    receptor.active = Boolean(state?.get(id, "active", false)) &&
        (!prismRequired || prismDeployed());
    receptor.color = receptor.active ? activeColor : inactiveColor;
    receptor.prismRequired = prismRequired;
    receptor.setActive = (value) => {
        const next = Boolean(value);
        if (next && prismRequired && !prismDeployed()) return false;
        if (receptor.active === next) return next;
        receptor.active = next;
        receptor.color = next ? activeColor : inactiveColor;
        if (state && typeof state.set === "function") {
            state.set(id, "active", next);
        }
        if (next && typeof options.onActivate === "function") {
            options.onActivate(receptor);
        }
        return next;
    };

    const update = k.onUpdate(() => {
        if (!receptor.exists()) {
            update.cancel();
            return;
        }
        // A single Aperture beam is never enough for a prism-only receptor.
        // Keep the persistent latch, but make the live receptor inactive while
        // deployment is off so it cannot contribute to puzzle completion.
        if (prismRequired && !prismDeployed()) {
            if (receptor.active) {
                receptor.active = false;
                receptor.color = inactiveColor;
            }
            return;
        }
        // Restore a previously earned latch only after the Prism is deployed
        // again; this preserves puzzle progress without bypassing the tool.
        if (prismRequired && !receptor.active && state?.get(id, "active", false)) {
            receptor.setActive(true);
            return;
        }
        if (receptor.active) return;
        if (lamp && (!lamp.lightOn || (typeof lamp.exists === "function" && !lamp.exists()))) return;

        const targets = typeof director?.getBeamTargets === "function"
            ? director.getBeamTargets()
            : director?.beamTargets;
        if (!Array.isArray(targets)) return;
        const origin = objectCenter(lamp) || objectCenter(director?.housing) || (() => {
            const target = targets[0];
            if (!target || !Number.isFinite(Number(target.angle))) return null;
            const angle = Number(target.angle);
            const length = Number.isFinite(Number(target.length)) ? Number(target.length) : 220;
            return {
                x: target.x - Math.cos(angle) * length,
                y: target.y - Math.sin(angle) * length,
            };
        })();
        const point = { x: receptor.pos.x, y: receptor.pos.y };
        for (const target of targets) {
            if (beamHitsPoint(origin, target, point, hitRadius)) {
                receptor.setActive(true);
                break;
            }
        }
    });
    return receptor;
}

// Creates a shadow gate that is solid in lamplight but yields in darkness or
// while the player is shadow-stepping. Collision resolution is prevented only
// while open, so the same room-owned body can be reused without leaking
// handlers or recreating geometry on every frame.
export function createShadowGate(k, id, pos, player, state, options = {}) {
    const room = id.split('.')[0];
    const gate = k.add([
        k.rect(options.width ?? 36, options.height ?? 120),
        k.pos(pos),
        k.anchor("center"),
        k.color(35, 25, 60),
        k.opacity(0.85),
        k.z(1),
        k.area(),
        k.body({ isStatic: true }),
        "shadowGate",
        id,
        `room:${room}`,
    ]);
    gate.open = false;
    gate.isOpen = false;
    gate.blocking = true;

    const refresh = () => {
        const illuminated = Boolean(getLampInfluence(state, gate));
        const open = !illuminated || Boolean(player?.shadowStep);
        gate.open = open;
        gate.isOpen = open;
        gate.blocking = !open;
        gate.opacity = open ? 0.25 : 0.85;
        gate.color = open ? [70, 60, 110] : [35, 25, 60];
    };

    // Kaplay's body component emits this event before resolving a collision.
    // Marking the collision resolved lets the player pass only while open.
    const resolution = typeof gate.onBeforePhysicsResolve === "function"
        ? gate.onBeforePhysicsResolve((collision) => {
            if (gate.open) collision.preventResolution();
        })
        : null;
    refresh();

    let update;
    if (typeof k.onUpdate === "function") {
        update = k.onUpdate(() => {
            if (!gate.exists()) {
                update?.cancel?.();
                resolution?.cancel?.();
                return;
            }
            refresh();
        });
    }
    return gate;
}

// Creates a wall-mounted light switch for a lamp: a small plate with a
// toggle nub. Pressing E while touching it flips the target lamp's
// `lightOn`, and the nub visibly flips up (on) / down (off) to match.
// `lamp` is the light object returned by createLight; its own directToggle
// is usually disabled so the switch is the only way to flip it.
export function createLightSwitch(k, id, pos, lamp, state) {
    const room = id.split('.')[0];
    const savedNubOn = state?.get(id, "nubOn", lamp.lightOn);
    const initialNubOn = savedNubOn ?? lamp.lightOn ?? false;
    const setLampLightOn = (value, checkpoint = true, restore = false) => {
        if (typeof lamp.setLightOn === "function") {
            lamp.setLightOn(value, { checkpoint, restore });
            return;
        }
        const activated = Boolean(value) && !lamp.lightOn;
        lamp.lightOn = value;
        // Factories used outside the normal room path may not have the lamp
        // helper; retain persistence when the compound ID is available.
        const lampId = lamp.tags?.find((tag) => tag.includes(".") && !tag.startsWith("room:"));
        if (lampId) state?.set(lampId, "lightOn", value);
        if (activated && !restore) refillAmmo(state);
        if (checkpoint && value) checkpointLamp(state, lamp);
    };
    // Restoring a saved switch during room construction is not a new lamp
    // activation and must not overwrite the room-entry checkpoint or refill ammo.
    setLampLightOn(initialNubOn, false, true);

    const plate = k.add([
        k.rect(16, 24),
        k.pos(pos),
        k.anchor("center"),
        k.color(225, 220, 205),
        k.area(),
        "interactable",
        id,
        `room:${room}`,
        {
            interact: () => {
                const lightOn = !lamp.lightOn;
                setLampLightOn(lightOn);
                nub.pos.y = pos[1] + (lightOn ? -5 : 5);
                state?.set(id, "nubOn", lightOn);
            },
        },
    ]);
    // Toggle nub: rides on the plate, up when the lamp is on.
    const nub = k.add([
        k.rect(6, 10),
        k.pos(pos[0], pos[1] + (initialNubOn ? -5 : 5)),
        k.anchor("center"),
        k.color(90, 85, 75),
        `room:${room}`,
    ]);
    return [plate, nub];
}

// Creates the collectible Prism. The pickup is persistent through the player
// state, so rebuilding a room does not grant the tool a second time.
export function createPrismPickup(k, id, pos, player, state) {
    // Also accept a room context object for callers that keep construction
    // dependencies together.
    if (k && k.k && typeof k.k.add === "function") {
        const ctx = k;
        k = ctx.k;
        id = ctx.id;
        pos = ctx.pos;
        player = ctx.player;
        state = ctx.state;
    }
    if (!k || typeof k.add !== "function") return null;
    id = id || "mirror.item.prism";
    pos = pos || [0, 0];
    if (getPlayerValue(state, player, "hasPrism", false)) return null;

    const room = id.split('.')[0];
    const pickup = k.add([
        k.circle(14),
        k.pos(pos),
        k.anchor("center"),
        k.color(120, 200, 255),
        k.area(),
        k.body({ isStatic: true }),
        k.z(2),
        "interactable",
        "prismPickup",
        id,
        `room:${room}`,
        {
            interact: () => {
                if (pickup.collected || (typeof pickup.exists === "function" && !pickup.exists())) {
                    return false;
                }
                pickup.collected = true;
                collectPrism(state, player);
                if (typeof pickup.destroy === "function") pickup.destroy();
                return true;
            },
        },
    ]);
    pickup.prismPickup = true;
    return pickup;
}

// Creates the director's Prism socket. Deployment is deliberately a player
// state change only; the director and lighting system read it dynamically.
export function createPrismSocket(ctx, director) {
    const hasContext = Boolean(ctx && ctx.k && typeof ctx.k.add === "function");
    const k = hasContext ? ctx.k : ctx;
    const directorList = Array.isArray(director) ? director : null;
    const housing = directorList
        ? directorList[0]
        : director?.housing || director;
    const controller = director?.director || housing?.director || director;
    if (!k || typeof k.add !== "function" || !controller) return null;
    if (controller.prismEnabled === false) return null;
    const existingSocket = controller.socket || housing?.socket;
    if (existingSocket && (typeof existingSocket.exists !== "function" || existingSocket.exists())) {
        return existingSocket;
    }

    const player = (hasContext ? ctx.player : undefined) || controller.player || housing?.player;
    const state = (hasContext ? ctx.state : undefined) || controller.state || housing?.state;
    const tags = housing?.tags || [];
    const directorId = controller.id || tags.find((tag) => tag.includes(".") && !tag.startsWith("room:"));
    const id = (hasContext ? ctx.id : undefined) || `${directorId || "director"}.prismSocket`;
    const room = id.split('.')[0];
    const center = housing?.pos ? { x: housing.pos.x, y: housing.pos.y } : { x: 0, y: 0 };
    const offset = controller.socketOffset || [0, 52];
    const pos = (hasContext ? ctx.pos : undefined) || [center.x + offset[0], center.y + offset[1]];
    const initiallyDeployed = Boolean(getPlayerValue(state, player, "prismDeployed", false));

    const socket = k.add([
        k.circle(8),
        k.pos(pos),
        k.anchor("center"),
        k.color(initiallyDeployed ? 255 : 80, initiallyDeployed ? 215 : 160, initiallyDeployed ? 0 : 255),
        k.area(),
        k.body({ isStatic: true }),
        "interactable",
        "prismSocket",
        id,
        `room:${room}`,
        {
            interact: () => {
                const equipped = getPlayerValue(state, player, "equipped", "Aperture");
                if (equipped !== "Prism") return false;
                const deployed = togglePrismDeployment(state, player);
                socket.deployed = deployed;
                socket.color = deployed ? [255, 215, 0] : [80, 160, 255];
                return true;
            },
        },
    ]);
    socket.director = controller;
    socket.housing = housing;
    socket.prismSocket = true;
    socket.deployed = initiallyDeployed;
    return socket;
}

// Creates a light director: a small ring housing around a lamp, with a
// single aperture the light shines through. The player pushes the housing
// itself to spin it, sweeping the beam around the room.
//
// The housing is a C-shaped annular sector (a ring with a gap). It is baked
// into a sprite texture (a 2D canvas path fills the concave shape correctly)
// and rendered as one sprite entity, rotated as a whole. Its shadow is
// computed by `computeAnnularSectorShadow` (shadowGeometry.js), which
// produces the exact angular wedge of the solid part of the ring — so no
// light leaks between pieces (the old 7-chord approach left ~2° gaps at
// each joint). The entity carries the "interactable" tag so rooms.js
// auto-registers it as a shadow caster; the `annularSector` property tells
// the lighting system to use the sector geometry instead of a box.
//
// `lamp` is the light object returned by createLight. The housing is
// centered on the lamp's rendered center (mirroring lightCenter in
// lighting.js), not on its top-left pos.
export function createLightDirector(k, id, lamp, lighting, player, state, options = {}) {
    const prismEnabled = options === true || options?.prism === true || options?.prismEnabled === true;
    const room = id.split('.')[0];
    const R_IN = 26;         // inner radius of the ring
    const R_OUT = 34;        // outer radius of the ring
    const APERTURE = 40 * Math.PI / 180; // angular size of the opening
    const ROT_SPEED = 2.5;   // radians per second while pushed
    const RING_COLOR = [40, 40, 60];
    // Handle: a thin straight grey bar that sticks out of the back of the ring
    // (opposite the aperture). The player pushes the handle to spin the ring;
    // pushing the ring body itself does nothing.
    const HANDLE_LEN = 30;
    const HANDLE_WIDE = 4;
    const HANDLE_COLOR = [128, 128, 128];
    // Local x of the handle's center (aperture faces +x, so the back is -x).
    const HANDLE_CENTER_X = -(R_OUT + HANDLE_LEN / 2);

    // Rendered center of the lamp.
    const sx = lamp.scale ? lamp.scale.x : 1;
    const sy = lamp.scale ? lamp.scale.y : 1;
    const cx = lamp.pos.x + ((lamp.width || 32) * sx) / 2;
    const cy = lamp.pos.y + ((lamp.height || 32) * sy) / 2;

    // Current rotation in radians (0 = aperture faces east).
    let angle = state?.get(id, "angle", 0) ?? 0;

    // Solid arc bounds (local, aperture centered on the +x axis). These drive
    // the shadow geometry; the rendered sprite is baked to match them.
    const a0 = APERTURE / 2;
    const a1 = Math.PI * 2 - APERTURE / 2;

    // Bake the C-shaped annular sector into a sprite texture.
    //
    // Why a baked sprite instead of k.polygon: Kaboom's drawPolygon
    // triangulates with a triangle fan from vertex 0, which is only valid for
    // convex polygons. The housing is a concave annular sector, so the fan
    // sweeps triangles across the inner hole and fills it in — the ring
    // rendered as a solid dark disc and the lamp's glow sat inside the disc
    // instead of inside the ring's opening. A 2D canvas path fills concave
    // shapes correctly, so we bake the C-shape once and render it as a sprite.
    //
    // The sprite is drawn in canvas coordinates (y-down, angles clockwise from
    // +x) with the aperture centered on the +x axis, matching the shadow
    // geometry's local frame (computeAnnularSectorShadow uses the same
    // cos/sin convention in the y-down overlay canvas). Rotating the sprite by
    // `angle` keeps the rendered aperture aligned with the shadow wedge.
    const PAD = 2;
    const SIZE = Math.ceil((R_OUT + PAD) * 2);
    const ringCanvas = document.createElement("canvas");
    ringCanvas.width = SIZE;
    ringCanvas.height = SIZE;
    const rctx = ringCanvas.getContext("2d");
    const c = SIZE / 2;
    rctx.beginPath();
    // Outer arc: a0 → a1 clockwise (the long way, through the left side).
    rctx.arc(c, c, R_OUT, a0, a1, false);
    // Line to inner radius.
    rctx.lineTo(c + R_IN * Math.cos(a1), c + R_IN * Math.sin(a1));
    // Inner arc: a1 → a0 counterclockwise (back along the inner radius).
    rctx.arc(c, c, R_IN, a1, a0, true);
    // Line back to outer radius.
    rctx.lineTo(c + R_OUT * Math.cos(a0), c + R_OUT * Math.sin(a0));
    rctx.closePath();
    rctx.fillStyle = `rgb(${RING_COLOR[0]}, ${RING_COLOR[1]}, ${RING_COLOR[2]})`;
    rctx.fill();
    // loadSprite with an ImageSource (canvas) resolves synchronously, so the
    // returned Asset is ready to use immediately.
    const ringSprite = k.loadSprite("director-ring", ringCanvas);

    const housing = k.add([
        k.sprite(ringSprite),
        k.pos(cx, cy),
        k.anchor("center"),
        k.rotate(0),
        k.area(),
        // Solid: the player cannot walk through the housing.
        k.body({ isStatic: true }),
        "interactable",
        "shadowCaster",
        id,
        `room:${room}`,
        { interact: () => {} },
    ]);

    // Handle: a thin straight grey bar sticking out of the back of the ring
    // (opposite the aperture). It is a separate solid entity that rotates with
    // the housing. The player pushes the handle to spin the ring; pushing the
    // ring body itself does nothing.
    const handle = k.add([
        k.rect(HANDLE_LEN, HANDLE_WIDE),
        k.pos(cx + HANDLE_CENTER_X, cy),
        k.anchor("center"),
        k.rotate(0),
        k.color(HANDLE_COLOR[0], HANDLE_COLOR[1], HANDLE_COLOR[2]),
        k.area(),
        k.body({ isStatic: true }),
        `room:${room}`,
    ]);

    // Tell the lighting system this caster is an annular sector, not a box.
    // The sector's center is the lamp center; a0/a1 are the solid arc's
    // bounds in world space (updated as the housing rotates).
    housing.annularSector = { cx, cy, rIn: R_IN, rOut: R_OUT, a0, a1 };

    // Rotate the housing and its handle, and keep the annularSector's
    // world-space angles in sync so the shadow geometry stays correct.
    function place() {
        const deg = (angle * 180) / Math.PI;
        housing.angle = deg;
        // The handle's center orbits the ring center at radius |HANDLE_CENTER_X|
        // and points radially outward (same orientation as the housing).
        handle.pos.x = cx + HANDLE_CENTER_X * Math.cos(angle);
        handle.pos.y = cy + HANDLE_CENTER_X * Math.sin(angle);
        handle.angle = deg;
        housing.annularSector.a0 = a0 + angle;
        housing.annularSector.a1 = a1 + angle;
    }
    place();

    // One director controller owns the beam description. The lamp remains the
    // only registered light; targets are derived on demand so rotating the
    // handle or toggling the socket cannot register duplicate lighting.
    const director = {
        id,
        housing,
        handle,
        lamp,
        player,
        state,
        prismEnabled,
        aperture: APERTURE,
        splitAperture: APERTURE / 2,
        socketOffset: [0, R_OUT + 18],
        get angle() {
            return angle;
        },
        set angle(value) {
            const nextAngle = Number(value);
            if (!Number.isFinite(nextAngle)) return;
            angle = nextAngle;
            state?.set(id, "angle", angle);
            place();
        },
        get prismDeployed() {
            return director.prismEnabled &&
                getPlayerValue(state, player, "equipped", "Aperture") === "Prism" &&
                Boolean(getPlayerValue(state, player, "prismDeployed", false));
        },
        get beamAngles() {
            return director.prismDeployed ? splitBeamAngles(angle) : [angle];
        },
        get beamTargets() {
            return director.getBeamTargets();
        },
        getBeamTargets() {
            if (typeof housing.exists === "function" && !housing.exists()) return [];
            const length = 220;
            return director.beamAngles.map((beamAngle, index) => ({
                angle: beamAngle,
                x: cx + Math.cos(beamAngle) * length,
                y: cy + Math.sin(beamAngle) * length,
                length,
                index,
            }));
        },
        updateBeamTargets() {
            return director.getBeamTargets();
        },
    };
    housing.director = director;
    handle.director = director;
    lamp.beamDirector = director;
    for (const obj of [housing, lamp]) {
        Object.defineProperty(obj, "beamAngles", {
            configurable: true,
            get: () => director.beamAngles,
        });
        Object.defineProperty(obj, "beamTargets", {
            configurable: true,
            get: () => director.getBeamTargets(),
        });
        Object.defineProperty(obj, "prismDeployed", {
            configurable: true,
            get: () => director.prismDeployed,
        });
    }

    const socket = prismEnabled ? createPrismSocket({
        k,
        id: `${id}.prismSocket`,
        pos: [cx, cy + R_OUT + 18],
        player,
        state,
    }, director) : null;
    director.socket = socket;
    housing.socket = socket;
    handle.socket = socket;

    function syncSocketDeployment() {
        if (!socket) return;
        const deployed = Boolean(director.prismDeployed);
        socket.deployed = deployed;
        socket.color = deployed ? [255, 215, 0] : [80, 160, 255];
    }
    syncSocketDeployment();

    const update = k.onUpdate(() => {
        if (!housing.exists()) {
            update.cancel(); // housing is gone; stop tracking it
            return;
        }
        syncSocketDeployment();
        // Pushing: the ring only spins while the player is pushing the handle.
        // Pushing the ring body itself does nothing.
        if (player && player.exists() && player.isColliding(handle)) {
            const playerAngle = Math.atan2(player.pos.y - cy, player.pos.x - cx);
            let diff = playerAngle - angle;
            while (diff > Math.PI) diff -= 2 * Math.PI;
            while (diff < -Math.PI) diff += 2 * Math.PI;
            const step = ROT_SPEED * k.dt();
            const nextAngle = Math.abs(diff) < step ? playerAngle : angle + Math.sign(diff) * step;
            if (nextAngle !== angle) {
                angle = nextAngle;
                state?.set(id, "angle", angle);
            }
            place();
        }
    });

    return socket ? [housing, handle, socket] : [housing, handle];
}

// Creates a patrolling shadow-wisp enemy. It drifts along a sinusoidal
// path; touching it knocks the player back and grants brief invulnerability.
// Enemies are NOT "interactable": they can't be E-prompted, and they don't
// block light (they're made of shadow).
//
// `opts`: x, y (patrol center), xRange (horizontal half-extent),
// yAmp (vertical bob amplitude), speed (rad/s), phase, scale, health,
// repelUntil. Health defaults to one so later encounters can use tougher wisps.
export function createEnemy(k, id, player, opts = {}, state) {
    let {
        x = 400,
        y = 150,
        xRange = 150,
        yAmp = 50,
        speed = 0.7,
        phase = 0,
        scale = 0.4,
        health = 1,
        repelUntil = 0,
        onDefeated,
        listener = false,
        warden = false,
        guardPos = null,
        hearingRange = 420,
        behavior = null,
    } = opts;
    const behaviorNames = new Set(
        Array.isArray(behavior)
            ? behavior
            : typeof behavior === "string" ? behavior.split("-") : []
    );
    const listens = listener === true || behaviorNames.has("listener");
    const guards = warden === true || behaviorNames.has("warden");
    const guardPoint = guardPos?.pos || guardPos || { x, y };
    const room = id.split('.')[0];
    bindResources(state, { k, player });
    const enemy = k.add([
        k.sprite("wisp.png"),
        k.scale(scale),
        k.pos(x, y),
        k.anchor("center"),
        k.area(),
        k.z(2),
        "enemy",
        id,
        `room:${room}`,
    ]);
    const initialHealth = Number(health);
    const initialRepelUntil = Number(repelUntil);
    enemy.health = Number.isFinite(initialHealth) && initialHealth > 0 ? initialHealth : 1;
    enemy.repelUntil = Number.isFinite(initialRepelUntil) ? initialRepelUntil : 0;
    enemy.repelFrom = null;
    enemy.listener = listens;
    enemy.warden = guards;
    enemy.behavior = listens && guards ? "listener-warden" : listens ? "listener" : guards ? "warden" : "patrol";
    enemy.guardPos = {
        x: Number(guardPoint?.x ?? guardPoint?.[0] ?? x),
        y: Number(guardPoint?.y ?? guardPoint?.[1] ?? y),
    };
    enemy.hearingRange = Number.isFinite(Number(hearingRange)) ? Number(hearingRange) : 420;
    let investigateTarget = null;
    let investigateUntil = 0;
    enemy.investigate = (position) => {
        if (!listens || !enemy.exists()) return false;
        const point = position?.pos || position;
        const px = Number(point?.x ?? point?.[0]);
        const py = Number(point?.y ?? point?.[1]);
        if (!Number.isFinite(px) || !Number.isFinite(py)) return false;
        investigateTarget = { x: px, y: py };
        investigateUntil = k.time() + 2.5;
        return true;
    };
    let defeatNotified = false;
    const notifyDefeated = () => {
        if (defeatNotified) return;
        defeatNotified = true;
        if (typeof onDefeated === "function") onDefeated(enemy);
    };

    const REPEL_SPEED = 220;
    const LAMP_PUSH_SPEED = 55;
    const MAX_REPEL_OFFSET = 140;
    let t = phase;
    // Offset from the sinusoidal patrol path. Keeping this separate lets a
    // lamp push accumulate instead of being erased by the next patrol update.
    let pushX = 0;
    let pushY = 0;
    const update = k.onUpdate(() => {
        if (!enemy.exists()) {
            update.cancel();
            return;
        }
        if (enemy.health <= 0) {
            enemy.destroy();
            update.cancel();
            notifyDefeated();
            return;
        }
        const dt = k.dt();
        const now = k.time();
        const lamp = getLampInfluence(state, enemy);
        const repelling = now < enemy.repelUntil;
        if (repelling) {
            // A flare interrupts patrol for one second and carries the wisp
            // away from the flare origin. The offset remains after the repel
            // so the patrol does not snap back to its old position.
            const source = enemy.repelFrom || lamp?.center ||
                { x: enemy.pos.x - 1, y: enemy.pos.y };
            let dx = enemy.pos.x - source.x;
            let dy = enemy.pos.y - source.y;
            let length = Math.hypot(dx, dy);
            if (length < 1) {
                dx = 1;
                dy = 0;
                length = 1;
            }
            pushX += (dx / length) * REPEL_SPEED * dt;
            pushY += (dy / length) * REPEL_SPEED * dt;
            const pushLength = Math.hypot(pushX, pushY);
            if (pushLength > MAX_REPEL_OFFSET) {
                pushX = (pushX / pushLength) * MAX_REPEL_OFFSET;
                pushY = (pushY / pushLength) * MAX_REPEL_OFFSET;
            }
            enemy.pos.x = x + Math.sin(t) * xRange + pushX;
            enemy.pos.y = y + Math.sin(t * 1.6 + phase) * yAmp + pushY;
        } else {
            const investigating = Boolean(
                listens && investigateTarget && now < investigateUntil
            );
            if (investigateTarget && !investigating) investigateTarget = null;
            if (investigating) {
                // A listener investigates the flare's noise after its initial
                // repel window, rather than merely repeating its patrol.
                const dx = investigateTarget.x - x;
                const dy = investigateTarget.y - y;
                const length = Math.hypot(dx, dy);
                const step = Math.min(length, 110 * dt);
                if (length > 0) {
                    x += (dx / length) * step;
                    y += (dy / length) * step;
                }
                if (length <= 8) investigateTarget = null;
            } else if (guards) {
                // A warden stays near its guard point and closes in only when
                // the player enters the encounter area. The final Heart wisp
                // combines this with listener behavior.
                const playerNear = player?.pos && Math.hypot(
                    player.pos.x - x, player.pos.y - y
                ) <= 240;
                const target = playerNear ? player.pos : enemy.guardPos;
                const dx = target.x - x;
                const dy = target.y - y;
                const length = Math.hypot(dx, dy);
                const step = Math.min(length, (playerNear ? 65 : 45) * dt);
                if (length > 0 && Number.isFinite(length)) {
                    x += (dx / length) * step;
                    y += (dy / length) * step;
                }
            }
            // Lamp light halves patrol speed even while its push is active.
            t += dt * speed * (lamp ? 0.5 : 1);
            const targetX = x + Math.sin(t) * xRange;
            const targetY = y + Math.sin(t * 1.6 + phase) * yAmp;
            if (lamp) {
                let dx = enemy.pos.x - lamp.center.x;
                let dy = enemy.pos.y - lamp.center.y;
                let length = Math.hypot(dx, dy);
                if (length < 1) {
                    dx = targetX - lamp.center.x;
                    dy = targetY - lamp.center.y;
                    length = Math.hypot(dx, dy);
                }
                if (length < 1) {
                    dx = 1;
                    dy = 0;
                    length = 1;
                }
                pushX += (dx / length) * LAMP_PUSH_SPEED * dt;
                pushY += (dy / length) * LAMP_PUSH_SPEED * dt;
                const pushLength = Math.hypot(pushX, pushY);
                if (pushLength > MAX_REPEL_OFFSET) {
                    pushX = (pushX / pushLength) * MAX_REPEL_OFFSET;
                    pushY = (pushY / pushLength) * MAX_REPEL_OFFSET;
                }
            } else {
                const decay = Math.exp(-4 * dt);
                pushX *= decay;
                pushY *= decay;
                if (Math.hypot(pushX, pushY) < 0.1) {
                    pushX = 0;
                    pushY = 0;
                }
            }
            enemy.pos.x = targetX + pushX;
            enemy.pos.y = targetY + pushY;
        }
        // Wisp contact spends one health pip and uses the shared damage
        // rules for knockback and the 1.2-second invulnerability window.
        if (player && player.exists() && enemy.isColliding(player)) {
            if (state) {
                damagePlayer(state, 1, enemy, {
                    x: Math.cos(t) >= 0 ? 1 : -1,
                    y: -0.3,
                });
            } else {
                // Standalone factory callers do not have a GameState. Keep
                // their original knockback-only behavior as a fallback.
                const now = k.time();
                if (now >= (player.nextVulnAt || 0)) {
                    let dx = player.pos.x - enemy.pos.x;
                    let dy = player.pos.y - enemy.pos.y;
                    if (Math.hypot(dx, dy) < 1) {
                        dx = Math.cos(t) >= 0 ? 1 : -1;
                        dy = -0.3;
                    }
                    const len = Math.hypot(dx, dy);
                    const POWER = 380;
                    player.knockVX = (dx / len) * POWER;
                    player.knockVY = (dy / len) * POWER;
                    player.nextVulnAt = now + 1.2;
                }
            }
        }
    });

    enemy.takeDamage = (amount, source) => {
        const damage = Number(amount);
        if (!enemy.exists() || !Number.isFinite(damage) || damage <= 0) return false;
        const sourcePos = source?.pos || source;
        if (sourcePos && Number.isFinite(sourcePos.x) && Number.isFinite(sourcePos.y)) {
            enemy.repelFrom = { x: sourcePos.x, y: sourcePos.y };
            enemy.repelUntil = k.time() + 1;
        }
        enemy.health = Math.max(0, enemy.health - damage);
        if (enemy.health <= 0) {
            enemy.destroy();
            update.cancel();
            notifyDefeated();
        }
        return true;
    };

    return enemy;
}

// Creates a stat-modifier object that toggles the player's speed.
export function createStat(k, id, pos, player, state) {
    if (!player || typeof player.speed === 'undefined') {
        console.error(`[createStat] Invalid player object provided for "${id}"`);
        return null;
    }
    const room = id.split('.')[0];
    const savedSpeed = state?.get("player", "speed", player.speed);
    if (savedSpeed !== undefined) player.speed = savedSpeed;
    return k.add([
        k.rect(32, 32),
        k.pos(pos),
        k.color(255, 0, 0),
        k.area(),
        k.body({ isStatic: true }),
        "interactable",
        id,
        `room:${room}`,
        {
            interact: () => {
                player.speed = player.speed === 200 ? 100 : 200;
                state?.set("player", "speed", player.speed);
                playCue("select");
                return true;
            }
        }
    ]);
}

// Draws one frame of a spinning side-view cut diamond into ctx at horizontal
// offset ox. `phase` is the spin angle (0..2π). The silhouette stays fixed
// — a flat table, trapezoid crown, wide girdle, pointed pavilion (the
// classic brilliant-cut side profile). What moves is the facet pattern
// inside it: brightness bands travel across the stone and facet boundary
// lines slide with the spin, so the faces read as turning on a 3D stone.
// This is deliberately NOT a squash/flip of the whole picture (scale.x =
// cos(t) — kept in the back pocket as a cheap alternative): that reads as
// a 2D cutout flexing, not as faces moving on a gemstone.
function drawGemFrame(ctx, ox, [r, g, b], phase) {
    const S = 40;
    const shade = (f, add) => `rgb(${Math.min(255, r * f + add) | 0}, ${Math.min(255, g * f + add) | 0}, ${Math.min(255, b * f + add) | 0})`;
    const dark = shade(0.45, 0);
    const base = shade(1, 0);
    const lightest = shade(1, 160);
    // Geometry: table y=6 (x 13..27), girdle y=16 (x 4..36), culet (20,38).
    const T0 = [13 + ox, 6], T1 = [27 + ox, 6];
    const G0 = [4 + ox, 16], G1 = [36 + ox, 16];
    const C = [20 + ox, 16];
    const P = [20 + ox, 38];
    function silhouettePath() {
        ctx.beginPath();
        ctx.moveTo(T0[0], T0[1]); ctx.lineTo(T1[0], T1[1]); ctx.lineTo(G1[0], G1[1]);
        ctx.lineTo(P[0], P[1]); ctx.lineTo(G0[0], G0[1]); ctx.closePath();
    }
    // Base fill
    silhouettePath();
    ctx.fillStyle = base;
    ctx.fill();
    // Moving facet shading, clipped to the silhouette.
    ctx.save();
    silhouettePath();
    ctx.clip();
    // Traveling brightness bands: 2 waves across the stone, sliding with phase.
    for (let x = 0; x < S; x++) {
        const w = Math.sin((x / S) * Math.PI * 4 + phase);
        ctx.fillStyle = w > 0
            ? `rgba(255, 255, 255, ${(w * 0.28).toFixed(3)})`
            : `rgba(0, 0, 0, ${(-w * 0.22).toFixed(3)})`;
        ctx.fillRect(ox + x, 0, 1, S);
    }
    // Sliding facet boundary lines: spacing 11px, offset loops with phase
    // (at phase=2π the offset is exactly one spacing, so the loop is seamless).
    const spacing = 11;
    const offset = (phase / (Math.PI * 2)) * spacing;
    ctx.strokeStyle = dark;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.7;
    ctx.beginPath();
    for (let x = -spacing; x < S + spacing; x += spacing) {
        const lx = ox + x + offset;
        ctx.moveTo(lx, 0);
        ctx.lineTo(lx, S);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.restore();
    // Translucent table face (lets the bands show through)
    ctx.beginPath();
    ctx.moveTo(T0[0], T0[1]); ctx.lineTo(T1[0], T1[1]); ctx.lineTo(C[0], C[1]);
    ctx.closePath();
    ctx.fillStyle = lightest;
    ctx.globalAlpha = 0.35;
    ctx.fill();
    ctx.globalAlpha = 1;
    // Outline + structural lines
    silhouettePath();
    ctx.strokeStyle = dark;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(G0[0], G0[1]); ctx.lineTo(G1[0], G1[1]);
    ctx.moveTo(C[0], C[1]); ctx.lineTo(P[0], P[1]);
    ctx.strokeStyle = dark;
    ctx.lineWidth = 1;
    ctx.stroke();
}

// Pre-renders a horizontal strip of `frameCount` spinning-gem frames (one
// 40x40 cell each) and returns it as a data URL. Load with
// k.loadSprite(name, url, { sliceX: frameCount, sliceY: 1 }) and animate by
// setting obj.frame.
export function makeGemStrip(color, frameCount = 12) {
    const S = 40;
    const cv = document.createElement("canvas");
    cv.width = S * frameCount;
    cv.height = S;
    const ctx = cv.getContext("2d");
    for (let i = 0; i < frameCount; i++) {
        drawGemFrame(ctx, i * S, color, (i / frameCount) * Math.PI * 2);
    }
    return cv.toDataURL("image/png");
}

// Creates a floating gem: a spinning, bobbing interactable. `spriteName`
// must have been loaded as a sliced strip via makeGemStrip (see above).
// `opts.interact` is the E-key behavior; ids are kept stable so existing
// logic still works.
export function createGem(k, id, pos, spriteName, opts = {}) {
    const room = id.split('.')[0];
    const baseY = pos[1];
    const frameCount = opts.frameCount ?? 12;
    const gem = k.add([
        k.sprite(spriteName),
        k.anchor("center"),
        k.pos(pos),
        k.area(),
        k.body({ isStatic: true }),
        "interactable",
        id,
        `room:${room}`,
        {
            interact: opts.interact || (() => {}),
        }
    ]);
    const bobAmp = opts.bobAmp ?? 8;
    const bobSpeed = opts.bobSpeed ?? 1.6;
    // Spin = cycling the pre-rendered facet frames. The silhouette stays
    // fixed; the faces move inside it. (Back-pocket alternative: scale.x =
    // cos(t) flip-spin — cheaper, but reads as a 2D cutout flexing.)
    const spinDuration = opts.spinDuration ?? 2.4; // seconds per full turn
    const phase = opts.phase ?? Math.random() * Math.PI * 2;
    let t = phase;
    let frameTimer = 0;
    let frame = 0;
    const update = k.onUpdate(() => {
        if (!gem.exists()) {
            update.cancel();
            return;
        }
        t += k.dt();
        gem.pos.y = baseY + Math.sin(t * bobSpeed) * bobAmp;
        frameTimer += k.dt();
        const frameTime = spinDuration / frameCount;
        while (frameTimer >= frameTime) {
            frameTimer -= frameTime;
            frame = (frame + 1) % frameCount;
            gem.frame = frame;
        }
    });
    return gem;
}
