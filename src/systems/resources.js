// Resource, damage, and checkpoint rules. Runtime objects are kept outside
// GameState so the persistent state remains a small, serializable store.
//
// REQUIRED SETUP: call bindResources(state, runtime) before any gameplay API.
// The runtime must include live k/player objects; the room manager adds the
// lighting and rewind hooks. Unbound gameplay calls return false without
// changing state.
const runtimes = new WeakMap();

const FULL_HEALTH = 6;
const SHADOW_STEP_COST = 25;
const SHADOW_STEP_DURATION = 0.18;
const SHADOW_STEP_SPEED = 800;
const SHADOW_STEP_IFRAMES = 0.25;
const DAMAGE_IFRAMES = 1.2;
const KNOCKBACK_POWER = 380;
const FLARE_DURATION = 0.45;
export const FLARE_RADIUS = 220;
export const LIGHT_RADIUS = 220;
const LIGHT_POWER_REGEN = 20;
const MAX_AMMO = 3;
const MAX_POWER = 100;

function canUseWeakMapKey(value) {
    return (typeof value === "object" && value !== null) || typeof value === "function";
}

// Bind the live Kaplay objects without putting them in the persistent store.
// Later bindings merge, so the player can bind first and rooms can add the
// lighting/room-manager hooks afterwards.
export function bindResources(state, runtime) {
    if (!canUseWeakMapKey(state) || !runtime) return;
    const current = runtimes.get(state) || {};
    const merged = { ...current };
    for (const [key, value] of Object.entries(runtime)) {
        if (value !== undefined) merged[key] = value;
    }
    runtimes.set(state, merged);
}

function readStat(state, key, fallback) {
    if (state && typeof state.get === "function") {
        return state.get("player", key, fallback);
    }
    const bucket = state?.player && typeof state.player === "object"
        ? state.player
        : state;
    return bucket?.[key] ?? fallback;
}

function writeStat(state, key, value) {
    if (state && typeof state.set === "function") {
        state.set("player", key, value);
        return;
    }
    const bucket = state?.player && typeof state.player === "object"
        ? state.player
        : state;
    if (bucket) bucket[key] = value;
}

function runtimeFor(state) {
    return canUseWeakMapKey(state) ? runtimes.get(state) : undefined;
}

// Use the same top-left/scale convention as the lighting overlay so gameplay
// pools line up with the visible illumination, including growing flare bursts.
export function lightCenter(light) {
    if (!light?.pos) return null;
    const sx = typeof light.scale === "number"
        ? Math.abs(light.scale)
        : Math.abs(light.scale?.x ?? 1);
    const sy = typeof light.scale === "number"
        ? Math.abs(light.scale)
        : Math.abs(light.scale?.y ?? 1);
    const width = (light.width || (light.radius ? light.radius * 2 : 32)) * sx;
    const height = (light.height || (light.radius ? light.radius * 2 : 32)) * sy;
    return {
        x: light.pos.x + width / 2,
        y: light.pos.y + height / 2,
    };
}

function activeLights(state, room, lampsOnly = false) {
    const k = runtimeFor(state)?.k;
    if (!k || typeof k.get !== "function") return [];
    const tag = lampsOnly ? "lamp" : "light";
    const lights = k.get(tag) || [];
    return lights.filter((light) => {
        if (!light || (typeof light.exists === "function" && !light.exists()) || !light.lightOn) {
            return false;
        }
        const tags = light.tags || [];
        return tags.length === 0 || tags.includes(`room:${room}`);
    });
}

// Return the nearest active lamp pool containing a wisp. The enemy update uses
// this to slow its patrol and apply a persistent push away from the lamp.
export function getLampInfluence(state, object) {
    const point = normalizeSpawn(object?.pos);
    if (!point) return null;
    const runtime = runtimeFor(state);
    const room = runtime?.rooms?.currentRoom ||
        (state && typeof state.get === "function"
            ? state.get("room", "current", "main")
            : "main");
    let nearest = null;
    for (const light of activeLights(state, room, true)) {
        const center = lightCenter(light);
        if (!center) continue;
        const distance = Math.hypot(point.x - center.x, point.y - center.y);
        if (distance <= LIGHT_RADIUS && (!nearest || distance < nearest.distance)) {
            nearest = { light, center, distance };
        }
    }
    return nearest;
}

// Lamp activation is an ammo recovery event; flare bursts deliberately do not
// call this function. Keep it independent of the runtime so standalone state
// users get the same resource rule.
export function refillAmmo(state) {
    if (!state) return false;
    const ammo = Number(readStat(state, "ammo", NaN));
    if (ammo === MAX_AMMO) return false;
    writeStat(state, "ammo", MAX_AMMO);
    return true;
}

// Regenerate once per frame while the player is in any active light pool.
// Multiple overlapping pools do not stack the 20/second rate.
export function updateLightRecovery(state) {
    const runtime = runtimeFor(state);
    const player = playerFor(state);
    if (!runtime?.k || typeof runtime.k.get !== "function" ||
        !hasPlayerPosition(player) || player.frozen) {
        return false;
    }
    const storedPower = Number(readStat(state, "power", MAX_POWER));
    if (!Number.isFinite(storedPower) || storedPower >= MAX_POWER) return false;
    const dt = Number(runtime.k.dt());
    if (!Number.isFinite(dt) || dt <= 0) return false;
    const room = runtime.rooms?.currentRoom ||
        (state && typeof state.get === "function"
            ? state.get("room", "current", "main")
            : "main");
    const inLight = activeLights(state, room).some((light) => {
        const center = lightCenter(light);
        return center && Math.hypot(
            player.pos.x - center.x,
            player.pos.y - center.y,
        ) <= LIGHT_RADIUS;
    });
    if (!inLight) return false;
    const power = Math.min(MAX_POWER, Math.max(0, storedPower) + LIGHT_POWER_REGEN * dt);
    if (power === storedPower) return false;
    writeStat(state, "power", power);
    return true;
}

function playerFor(state, explicitPlayer) {
    return explicitPlayer || runtimeFor(state)?.player || state?.player;
}

function hasMethods(object, names) {
    return names.every((name) => typeof object?.[name] === "function");
}

function hasPlayerPosition(player) {
    return normalizeSpawn(player?.pos) !== null;
}

function hasFlareRuntime(runtime, player) {
    const lightingValid = !runtime?.lighting || hasMethods(runtime.lighting, ["register", "unregister"]);
    return lightingValid && hasMethods(runtime?.k, [
        "add", "circle", "scale", "pos", "color", "opacity", "z",
        "onUpdate", "dt", "time",
    ]) && hasPlayerPosition(player);
}

function hasPlayerRuntime(runtime, player) {
    return hasMethods(runtime?.k, ["time", "dt"]) &&
        hasPlayerPosition(player) && typeof player?.move === "function";
}

function hasRewindRuntime(runtime) {
    return hasMethods(runtime?.k, [
        "add", "get", "onUpdate", "time", "dt", "width", "height", "camPos",
    ]) && hasPlayerPosition(runtime?.player) &&
        typeof runtime?.player?.move === "function" &&
        typeof runtime?.rooms?.rewindTo === "function" &&
        hasMethods(runtime?.lighting, [
            "setDarkness", "register", "unregister",
            "registerShadowCaster", "unregisterShadowCaster",
        ]);
}

function nowFor(state, player) {
    const k = runtimeFor(state)?.k;
    if (k && typeof k.time === "function") return k.time();
    if (player && typeof player.time === "function") return player.time();
    return Date.now() / 1000;
}

function normalizeSpawn(spawn) {
    if (!spawn) return null;
    const x = Number(spawn.x ?? spawn[0]);
    const y = Number(spawn.y ?? spawn[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x, y };
}

// Checkpoints live in their own bucket; all other persistent flags are left
// untouched when a room is rebuilt or the player rewinds.
export function setCheckpoint(state, room, spawn) {
    if (!state || typeof state.set !== "function") return null;
    if (room && typeof room === "object") {
        spawn = room.spawn;
        room = room.room;
    }
    const point = normalizeSpawn(spawn);
    if (!room || !point) return null;
    state.set("checkpoint", "room", room);
    state.set("checkpoint", "spawn", point);
    state.set("room", "current", room);
    return { room, spawn: point };
}

export function getCheckpoint(state) {
    if (!state || typeof state.get !== "function") return null;
    const room = state.get("checkpoint", "room", null);
    const spawn = normalizeSpawn(state.get("checkpoint", "spawn", null));
    return room && spawn ? { room, spawn } : null;
}

// Lamp activation asks the room manager to validate the player's position
// against current solid geometry and enemies. The room manager supplies the
// safe-default fallback; without that hook we do not store an unsafe spawn.
export function checkpointLamp(state, lamp) {
    const runtime = runtimeFor(state);
    if (!runtime?.player || !hasPlayerPosition(runtime.player)) return null;
    const player = runtime.player;
    const room = runtime.rooms?.currentRoom ||
        (state && typeof state.get === "function"
            ? state.get("room", "current", "main")
            : "main");
    const requested = normalizeSpawn(player?.pos) || normalizeSpawn(lamp?.pos);
    if (!requested || typeof runtime.rooms?.resolveSpawn !== "function") return null;
    const spawn = runtime.rooms.resolveSpawn(room, requested);
    return spawn ? setCheckpoint(state, room, spawn) : null;
}

function applyFlareDamage(state, origin, room) {
    const k = runtimeFor(state)?.k;
    if (!k || typeof k.get !== "function") return;
    for (const enemy of k.get("enemy") || []) {
        if (!enemy || (typeof enemy.exists === "function" && !enemy.exists())) continue;
        const tags = enemy.tags || [];
        if (tags.length > 0 && !tags.includes(`room:${room}`)) continue;
        const point = normalizeSpawn(enemy.pos);
        if (!point) continue;
        const distance = Math.hypot(point.x - origin.x, point.y - origin.y);
        // Listeners hear the noise beyond the damage radius. The final
        // listener-warden can investigate without becoming damage-immune.
        if (distance <= (enemy.hearingRange || 420) && typeof enemy.investigate === "function") {
            enemy.investigate(origin);
        }
        if (distance > FLARE_RADIUS) continue;
        if (typeof enemy.takeDamage === "function") {
            enemy.takeDamage(1, origin);
        }
    }
}

function createFlare(state, runtime, player) {
    const { k, lighting } = runtime;
    if (!k || typeof k.add !== "function" || !player?.pos) return;

    const origin = { x: player.pos.x, y: player.pos.y };
    const room = runtime.rooms?.currentRoom || "main";
    const burst = k.add([
        k.circle(1),
        k.scale(1),
        k.pos(origin.x - 1, origin.y - 1),
        k.color(255, 240, 180),
        k.opacity(0.75),
        k.z(4),
        "transient",
        "projectile",
        "flare",
        "light",
        `room:${room}`,
        {
            lightOn: true,
            lightColor: [255, 240, 180],
            transient: true,
        },
    ]);

    if (lighting && typeof lighting.register === "function") {
        lighting.register(burst);
        burst.intensity = 1;
    }

    // Each burst applies one hit to each wisp in its radial area. The wisp's
    // own damage method handles health, repel, destruction, and handler cleanup.
    applyFlareDamage(state, origin, room);

    if (typeof k.onUpdate !== "function") return;
    let elapsed = 0;
    const update = k.onUpdate(() => {
        if (!burst.exists()) {
            if (lighting && typeof lighting.unregister === "function") {
                lighting.unregister(burst);
            }
            update.cancel();
            return;
        }
        elapsed += k.dt();
        const progress = Math.min(1, elapsed / FLARE_DURATION);
        const radius = 12 + (FLARE_RADIUS - 12) * progress;
        // Keep the circle centered while its radius grows. The lighting
        // system also treats this as a temporary radial light source.
        burst.scale.x = radius;
        burst.scale.y = radius;
        burst.pos.x = origin.x - radius;
        burst.pos.y = origin.y - radius;
        burst.opacity = 0.75 * (1 - progress);
        if (progress >= 1) {
            if (lighting && typeof lighting.unregister === "function") {
                lighting.unregister(burst);
            }
            burst.destroy();
            update.cancel();
        }
    });
}

export function useFlare(state) {
    if (!state) return false;
    const runtime = runtimeFor(state);
    const player = playerFor(state);
    if (!hasFlareRuntime(runtime, player)) return false;
    const ammo = Number(readStat(state, "ammo", 3));
    if (!Number.isFinite(ammo) || ammo < 1) return false;

    // Check before writing or creating anything: an empty flare is a true
    // no-op, including no visual burst and no subscriber notification.
    writeStat(state, "ammo", ammo - 1);
    createFlare(state, runtime, player);
    return true;
}

function dashDirection(player) {
    const movement = player.lastMoveDirection;
    if (movement && Number.isFinite(movement.x) && Number.isFinite(movement.y) &&
        Math.hypot(movement.x, movement.y) > 0) {
        const length = Math.hypot(movement.x, movement.y);
        return { x: movement.x / length, y: movement.y / length };
    }
    switch (player.facing) {
        case "left": return { x: -1, y: 0 };
        case "right": return { x: 1, y: 0 };
        case "up": return { x: 0, y: -1 };
        default: return { x: 0, y: 1 };
    }
}

export function shadowStep(state, player) {
    if (!state) return false;
    const runtime = runtimeFor(state);
    const actualPlayer = playerFor(state, player);
    if (!hasPlayerRuntime(runtime, actualPlayer)) return false;
    const power = Number(readStat(state, "power", 100));
    if (!actualPlayer || actualPlayer.frozen || !Number.isFinite(power) || power < SHADOW_STEP_COST) {
        return false;
    }

    const direction = dashDirection(actualPlayer);
    writeStat(state, "power", power - SHADOW_STEP_COST);
    actualPlayer.shadowStep = {
        x: direction.x,
        y: direction.y,
        remaining: SHADOW_STEP_DURATION,
        speed: SHADOW_STEP_SPEED,
    };
    const now = nowFor(state, actualPlayer);
    actualPlayer.nextVulnAt = Math.max(actualPlayer.nextVulnAt || 0, now + SHADOW_STEP_IFRAMES);
    return true;
}

function applyDamageMotion(player, source, fallbackDirection, now) {
    if (!player?.pos) return;
    const sourcePos = source?.pos || source;
    let dx = 0;
    let dy = 0;
    if (sourcePos && Number.isFinite(sourcePos.x) && Number.isFinite(sourcePos.y)) {
        dx = player.pos.x - sourcePos.x;
        dy = player.pos.y - sourcePos.y;
    } else if (player.knockVX || player.knockVY) {
        dx = player.knockVX;
        dy = player.knockVY;
    }
    if (Math.hypot(dx, dy) < 1 && fallbackDirection) {
        dx = Number(fallbackDirection.x) || 0;
        dy = Number(fallbackDirection.y) || 0;
    }
    if (Math.hypot(dx, dy) < 1) {
        // A centered overlap still needs a deterministic knockback.
        dx = 0;
        dy = -1;
    }
    const length = Math.hypot(dx, dy) || 1;
    player.knockVX = (dx / length) * KNOCKBACK_POWER;
    player.knockVY = (dy / length) * KNOCKBACK_POWER;
    player.nextVulnAt = now + DAMAGE_IFRAMES;
}

export function damagePlayer(state, amount, source, fallbackDirection) {
    if (!state) return false;
    const runtime = runtimeFor(state);
    const player = playerFor(state);
    if (!hasPlayerRuntime(runtime, player)) return false;
    const damage = Number(amount);
    if (!Number.isFinite(damage) || damage <= 0) return false;

    const now = nowFor(state, player);
    if (player && now < (player.nextVulnAt || 0)) return false;

    const storedHealth = Number(readStat(state, "health", FULL_HEALTH));
    const health = Number.isFinite(storedHealth) ? storedHealth : FULL_HEALTH;
    const nextHealth = Math.max(0, health - damage);
    if (nextHealth <= 0 && !hasRewindRuntime(runtime)) return false;
    if (nextHealth <= 0) {
        // Preserve the hit's motion and iframes if rewind cannot complete.
        applyDamageMotion(player, source, fallbackDirection, now);
        const rewound = rewindPlayer(state);
        if (!rewound) {
            // A failed safe-spawn resolution must still leave a playable
            // player with at least one health pip.
            player.frozen = false;
            const recoveredHealth = Number(readStat(state, "health", 1));
            if (!Number.isFinite(recoveredHealth) || recoveredHealth < 1) {
                writeStat(state, "health", 1);
            }
        }
        return rewound;
    }
    writeStat(state, "health", nextHealth);

    applyDamageMotion(player, source, fallbackDirection, now);
    return true;
}

function restoreResources(state, fullHealth) {
    const storedHealth = Number(readStat(state, "health", FULL_HEALTH));
    const ammo = Number(readStat(state, "ammo", 3));
    const power = Number(readStat(state, "power", 100));
    writeStat(state, "health", fullHealth
        ? FULL_HEALTH
        : Math.max(1, Number.isFinite(storedHealth) ? storedHealth : 1));
    writeStat(state, "ammo", Number.isFinite(ammo) ? Math.max(1, ammo) : 1);
    writeStat(state, "power", Number.isFinite(power) ? Math.max(50, power) : 50);
}

export function rewindPlayer(state) {
    if (!state) return false;
    const runtime = runtimeFor(state);
    if (!hasRewindRuntime(runtime)) return false;
    const checkpoint = getCheckpoint(state) || (() => {
        const room = "main";
        const spawn = normalizeSpawn(runtime.rooms.getDefaultSpawn?.(room)) ||
            { x: 400, y: 460 };
        return { room, spawn };
    })();

    const restored = runtime.rooms.rewindTo(checkpoint.room, checkpoint.spawn);
    const succeeded = Boolean(restored);
    restoreResources(state, succeeded);

    const player = runtime.player;
    player.frozen = false;
    if (succeeded) {
        player.knockVX = 0;
        player.knockVY = 0;
        player.nextVulnAt = 0;
    }
    player.shadowStep = null;
    player.opacity = 1;

    const currentRoom = restored ? restored.room : runtime.rooms.currentRoom;
    if (restored?.spawn) setCheckpoint(state, restored.room, restored.spawn);
    if (typeof state.set === "function") state.set("room", "current", currentRoom);
    return succeeded;
}
