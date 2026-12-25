// Lighting system: a 2D canvas overlay (darkness with smooth radial holes)
// drawn on top of the WebGL game canvas.
//
// Model: the whole scene is covered by a semi-transparent black overlay
// (DARKNESS). Each active light erases a smooth radial-gradient hole in the
// overlay (canvas "destination-out" compositing), revealing the scene near
// the light and leaving the rest dim. Lights fade in/out over FADE_TIME
// seconds instead of popping.
//
// This build of Kaboom renders via WebGL, so k.onDraw does not expose a 2D
// context. Instead we use a separate <canvas> positioned exactly over the
// game canvas and redraw it every frame in k.onUpdate.

import { computeShadowPolygon, computeAnnularSectorShadow, SHADOW_MAX_DIST } from "./shadowGeometry.js";

const DARKNESS = 0.65; // overlay opacity when no lights are on (default)
const LIGHT_RADIUS = 220; // radius (px) of a light's illumination
const FADE_TIME = 0.2; // seconds to fade a light in/out
const CORE_RADIUS = 20; // bright core drawn above the darkness at the source
const SHADOW_MARGIN = 2; // px padding around a caster so its body stays in shadow
const SHADOW_FADE = 0.7; // fraction of the light radius over which the shadow fades out
const SHADOW_SOFT = 8; // px blur radius for softening the shadow's edges
const GLOW_STRENGTH = 0.6; // how strongly a light's color tints its lit area

// Colorblind mode keeps the existing colored illumination, then adds a
// deterministic shape + pattern at each source. The palette order also gives
// the hallway's closely related hues distinct symbol combinations.
const LIGHT_CUE_COLORS = [
    [255, 240, 200], [80, 255, 120], [255, 70, 60], [120, 200, 255],
    [255, 80, 80], [255, 160, 60], [255, 230, 80], [160, 255, 80],
    [80, 255, 200], [80, 220, 255], [100, 160, 255], [120, 100, 255],
    [200, 100, 255], [255, 100, 200],
];
const LIGHT_CUE_SHAPES = ["circle", "square", "triangle", "diamond"];
const LIGHT_CUE_PATTERNS = ["dots", "stripes", "cross", "rings"];

export function createLighting(k) {
    const W = k.width();
    const H = k.height();

    // The game canvas (created by kaplay()). Fall back to the first canvas in
    // the DOM if k.canvas() is not available in this build.
    const gameCanvas =
        (typeof k.canvas === "function" && k.canvas()) ||
        document.querySelector("canvas");

    // Overlay canvas sits exactly on top of the game canvas. Its backing store
    // matches the logical game size (W x H), so game coordinates map 1:1.
    const overlay = document.createElement("canvas");
    overlay.width = W;
    overlay.height = H;
    overlay.style.position = "fixed";
    overlay.style.pointerEvents = "none"; // never block input
    overlay.style.zIndex = "10";
    document.body.appendChild(overlay);
    const octx = overlay.getContext("2d");

    // Glow canvas sits ABOVE the darkness overlay. It is purely additive: it
    // holds each light's colored halo and is drawn with "screen"-like blending
    // (via CSS mix-blend-mode) so it tints the scene without adding darkness.
    // Keeping it separate from the darkness overlay is essential — the overlay's
    // alpha IS the darkness level, so adding color there would re-darken the
    // very area the light is meant to illuminate.
    const glow = document.createElement("canvas");
    glow.width = W;
    glow.height = H;
    glow.style.position = "fixed";
    glow.style.pointerEvents = "none";
    glow.style.zIndex = "11";
    glow.style.mixBlendMode = "screen";
    document.body.appendChild(glow);
    const gctx = glow.getContext("2d");

    // Offscreen temp canvas (same size as the overlay) used to compose each
    // light's illumination minus its shadows before carving it into the main
    // overlay. This lets shadows *block* light (subtractive) instead of adding
    // black on top of the already-erased light hole (which made shadows darker
    // than the ambient background).
    const temp = document.createElement("canvas");
    temp.width = W;
    temp.height = H;
    const tctx = temp.getContext("2d");

    // Position both canvases to exactly cover the game canvas (viewport coords).
    function positionOverlay() {
        if (!gameCanvas) return;
        const rect = gameCanvas.getBoundingClientRect();
        for (const c of [overlay, glow]) {
            c.style.left = rect.left + "px";
            c.style.top = rect.top + "px";
            c.style.width = rect.width + "px";
            c.style.height = rect.height + "px";
        }
    }
    positionOverlay();
    window.addEventListener("resize", positionOverlay);
    // Reposition once layout has settled after load.
    setTimeout(() => { if (!destroyed) positionOverlay(); }, 0);
    setTimeout(() => { if (!destroyed) positionOverlay(); }, 100);

    const lights = new Set();
    let destroyed = false;

    // Compute the rendered center of a light object. `pos` is the top-left
    // corner (default anchor), and the sprite is scaled by `light.scale`, so
    // the on-screen size is width*scale x height*scale. Falls back to 32 for
    // objects without a sprite (e.g. the old rect placeholder).
    function lightCenter(light) {
        const sx = light.scale ? light.scale.x : 1;
        const sy = light.scale ? light.scale.y : 1;
        const w = (light.width || 32) * sx;
        const h = (light.height || 32) * sy;
        return { x: light.pos.x + w / 2, y: light.pos.y + h / 2 };
    }

    // Returns the light's color as an [r, g, b] array. Defaults to warm white
    // for lights that don't specify a color (e.g. the main room's lamp).
    function lightColor(light) {
        return light.lightColor || [255, 240, 200];
    }

    function accessibilityCue(light) {
        const color = lightColor(light);
        const key = color.join(",");
        if (light._accessibilityCueKey === key) return light._accessibilityCue;
        let nearest = 0;
        let nearestDistance = Infinity;
        for (let index = 0; index < LIGHT_CUE_COLORS.length; index++) {
            const candidate = LIGHT_CUE_COLORS[index];
            const distance = candidate.reduce((sum, value, channel) =>
                sum + (value - color[channel]) ** 2, 0);
            if (distance < nearestDistance) {
                nearest = index;
                nearestDistance = distance;
            }
        }
        light._accessibilityCueKey = key;
        light._accessibilityCue = {
            shape: LIGHT_CUE_SHAPES[nearest % LIGHT_CUE_SHAPES.length],
            pattern: LIGHT_CUE_PATTERNS[Math.floor(nearest / LIGHT_CUE_SHAPES.length) % LIGHT_CUE_PATTERNS.length],
        };
        return light._accessibilityCue;
    }

    function traceCueShape(ctx, shape, x, y, radius) {
        ctx.beginPath();
        if (shape === "circle") {
            ctx.arc(x, y, radius, 0, Math.PI * 2);
        } else if (shape === "square") {
            ctx.rect(x - radius, y - radius, radius * 2, radius * 2);
        } else if (shape === "triangle") {
            ctx.moveTo(x, y - radius);
            ctx.lineTo(x + radius * 0.9, y + radius * 0.75);
            ctx.lineTo(x - radius * 0.9, y + radius * 0.75);
            ctx.closePath();
        } else {
            ctx.moveTo(x, y - radius);
            ctx.lineTo(x + radius, y);
            ctx.lineTo(x, y + radius);
            ctx.lineTo(x - radius, y);
            ctx.closePath();
        }
    }

    function drawCuePattern(ctx, pattern, x, y, radius) {
        ctx.save();
        traceCueShape(ctx, pattern.shape, x, y, radius);
        ctx.clip();
        ctx.strokeStyle = "rgba(255,255,255,0.95)";
        ctx.fillStyle = "rgba(255,255,255,0.95)";
        ctx.lineWidth = 1.5;
        if (pattern.pattern === "dots") {
            for (let yy = -radius * 0.5; yy <= radius * 0.5; yy += radius * 0.5) {
                for (let xx = -radius * 0.5; xx <= radius * 0.5; xx += radius * 0.5) {
                    ctx.beginPath();
                    ctx.arc(x + xx, y + yy, 1.25, 0, Math.PI * 2);
                    ctx.fill();
                }
            }
        } else if (pattern.pattern === "stripes") {
            for (let offset = -radius * 1.5; offset <= radius * 1.5; offset += 4) {
                ctx.beginPath();
                ctx.moveTo(x - radius + offset, y - radius);
                ctx.lineTo(x + radius + offset, y + radius);
                ctx.stroke();
            }
        } else if (pattern.pattern === "cross") {
            ctx.beginPath();
            ctx.moveTo(x - radius, y); ctx.lineTo(x + radius, y);
            ctx.moveTo(x, y - radius); ctx.lineTo(x, y + radius);
            ctx.stroke();
        } else {
            for (const ring of [3, 7]) {
                ctx.beginPath();
                ctx.arc(x, y, ring, 0, Math.PI * 2);
                ctx.stroke();
            }
        }
        ctx.restore();
    }

    function drawAccessibilityCue(ctx, light, x, y, intensity) {
        const cue = accessibilityCue(light);
        const active = intensity > 0.01;
        const radius = 11;
        ctx.save();
        ctx.globalCompositeOperation = "source-over";
        ctx.globalAlpha = active ? 0.55 + intensity * 0.45 : 0.45;
        ctx.fillStyle = active ? "rgba(0,0,0,0.8)" : "rgba(0,0,0,0.2)";
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        traceCueShape(ctx, cue.shape, x, y, radius);
        ctx.fill();
        ctx.stroke();
        if (active) drawCuePattern(ctx, cue, x, y, radius);
        ctx.restore();
    }

    // A director owns one light and derives its current targets from the
    // housing angle and player deployment state. Keeping this lookup here
    // means split beams share the existing frame update and registration.
    function beamTargets(light) {
        const director = light.beamDirector;
        if (director && typeof director.getBeamTargets === "function") {
            return director.getBeamTargets() || [];
        }
        const targets = typeof light.beamTargets === "function"
            ? light.beamTargets()
            : light.beamTargets;
        return Array.isArray(targets) ? targets : [];
    }

    // --- Shadow casting -------------------------------------------------
    //
    // For each light we compute a "shadow polygon" for every shadow-casting
    // object: the region behind the object (relative to the light) that the
    // light cannot reach. The polygon runs from the object's far-side
    // silhouette out along the two tangent rays, capped by an arc at the
    // shadow distance. The polygon is then re-darkened on the overlay, so
    // the lit hole is carved out except where a shadow falls.
    //
    // Shadow casters are registered via registerShadowCaster() (the player
    // and interactable objects). They are kept in a Set so destroyed objects
    // can be removed.

    const shadowCasters = new Set();

    // Axis-aligned bounding box of an object in world coordinates, padded by
    // `margin` so the object's own body stays inside its shadow.
    //
    // Prefers the object's `area` component (a world-space rect that is
    // anchor-independent), falling back to a pos/width computation that
    // accounts for the object's anchor. This matters because the player uses
    // anchor("center") while most objects use the default top-left anchor.
    function casterBox(obj, margin) {
        let x, y, w, h;
        // For rotated objects, use the unrotated rectangle (from pos/width/
        // height/anchor) so the shadow geometry can rotate it correctly.
        // The `area` component's pos is the AABB of the rotated shape, which
        // would be too large.
        if (obj.area && obj.area.pos && !obj.angle) {
            // `area` is a world-space rect: .pos is its top-left corner.
            x = obj.area.pos.x;
            y = obj.area.pos.y;
            w = obj.area.width;
            h = obj.area.height;
        } else {
            // abs: a flipped sprite (negative scale, e.g. the spinning gems)
            // has the same bounding box as unflipped; a negative width would
            // invert the box and break the shadow geometry.
            const sx = obj.scale ? Math.abs(obj.scale.x) : 1;
            const sy = obj.scale ? Math.abs(obj.scale.y) : 1;
            w = (obj.width || 32) * sx;
            h = (obj.height || 32) * sy;
            // Anchor offset: kaplay anchors are strings like "center",
            // "topleft", "topright", "botleft", "botright", "top", "bottom",
            // "left", "right". Map to (ax, ay) in [0,1] where 0 = left/top
            // and 1 = right/bottom.
            const anchor = typeof obj.anchor === "string" ? obj.anchor : "topleft";
            const ax = /right/.test(anchor) ? 1 : /left/.test(anchor) ? 0 : 0.5;
            const ay = /bot/.test(anchor) ? 1 : /top/.test(anchor) ? 0 : 0.5;
            x = obj.pos.x - ax * w;
            y = obj.pos.y - ay * h;
        }
        return {
            x: x - margin,
            y: y - margin,
            w: w + margin * 2,
            h: h + margin * 2,
            angle: (obj.angle || 0) * Math.PI / 180,
        };
    }

    // Compute the shadow polygon for a caster box relative to light center
    // (lx, ly). Thin wrapper around the pure geometry in shadowGeometry.js
    // (unit-tested in tests/shadow.test.js). Returns { poly, nearDist,
    // farDist } or null if the caster is too far away to matter.
    function shadowPolygon(lx, ly, box) {
        return computeShadowPolygon(lx, ly, box, SHADOW_MAX_DIST, box.angle || 0);
    }

    // A caster's shadow can only affect a light's illumination where the
    // light actually shines (LIGHT_RADIUS), plus the blur margin. Pairs
    // farther apart than this are skipped outright — in a big room this
    // culls most light×caster pairs every frame.
    const SHADOW_CULL_DIST = LIGHT_RADIUS + SHADOW_SOFT;

    // Erase one caster's shadow from ctx (which must already be in
    // "destination-out" mode). (wx, wy) is the light's world position;
    // toLocal maps world coords to ctx coords; peak scales the erase
    // strength (1 = full). Skips the pair when the caster is too far from
    // the light for its shadow to reach the lit disc.
    function eraseShadow(ctx, wx, wy, caster, toLocal, peak) {
        let result;
        let isSectorWedge = false;
        if (caster.annularSector) {
            // Annular-sector caster (e.g. the light director's ring).
            // The ring blocks ALL light sources, not just the one
            // inside it. computeAnnularSectorShadow dispatches on the
            // light's position:
            // - Light at the ring's center (dist < rIn): exact angular
            //   wedge of the solid part [a0, a1]; no light leaks
            //   between pieces. Hard shadow (no fade) across the full
            //   light radius — the ring is a solid barrier.
            // - Exterior light, aperture facing away: tangent-ray disc
            //   shadow covering the interior plus the region behind.
            // - Exterior light, aperture facing it: as above, with a
            //   notch so the light shaft enters through the aperture.
            // See computeAnnularSectorShadow for the full geometry.
            const sec = caster.annularSector;
            const distToCenter = Math.hypot(wx - sec.cx, wy - sec.cy);
            if (distToCenter - sec.rOut > SHADOW_CULL_DIST) return;
            result = computeAnnularSectorShadow(wx, wy, sec, SHADOW_MAX_DIST);
            isSectorWedge = distToCenter < sec.rIn;
        } else {
            const box = casterBox(caster, SHADOW_MARGIN);
            const nx = Math.max(box.x, Math.min(wx, box.x + box.w));
            const ny = Math.max(box.y, Math.min(wy, box.y + box.h));
            if (Math.hypot(wx - nx, wy - ny) > SHADOW_CULL_DIST) return;
            result = shadowPolygon(wx, wy, box);
        }
        if (!result) return;
        const { poly, farDist } = result;
        // Radial gradient centered on the light: fully opaque (full
        // erase) at the object's far edge, fading to transparent at
        // the edge of the light's radius. This makes the shadow
        // soften with distance.
        //
        // For the exact sector wedge (a light at the ring's center),
        // the shadow must fully block the light throughout the entire
        // light radius — the ring is a solid barrier, not a soft
        // occluder. Use LIGHT_RADIUS as the "far edge" so the gradient
        // stays at full opacity across the whole illuminated area.
        // For a box shadow (external light), use the normal gradient
        // (fading with distance).
        const effectiveFarDist = isSectorWedge ? LIGHT_RADIUS : farDist;
        const fadeEnd = effectiveFarDist + SHADOW_FADE * LIGHT_RADIUS;
        // The gradient is centered on the light in ctx's own coordinates
        // (via toLocal): the shadow polygon below is drawn through the
        // same mapping, so a world-space gradient center would be shifted
        // whenever the mapping isn't the identity. (An older version
        // centered it in world space while drawing in screen space, which
        // is why shadows rendered in the empty room — camera at the
        // origin — but vanished in the long hallway.)
        const c = toLocal({ x: wx, y: wy });
        const sgrad = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, Math.max(fadeEnd, 1));
        sgrad.addColorStop(0, `rgba(0, 0, 0, ${peak})`);
        sgrad.addColorStop(Math.min(1, effectiveFarDist / fadeEnd), `rgba(0, 0, 0, ${peak})`);
        sgrad.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = sgrad;
        ctx.beginPath();
        const p0 = toLocal(poly[0]);
        ctx.moveTo(p0.x, p0.y);
        for (let i = 1; i < poly.length; i++) {
            const p = toLocal(poly[i]);
            ctx.lineTo(p.x, p.y);
        }
        ctx.closePath();
        ctx.fill();
    }

    // Half-size of a light's static-shadow canvas: it only needs to cover
    // the light's influence disc (LIGHT_RADIUS) plus the blur margin, in
    // light-local coordinates (origin at the light). Camera-independent.
    const STATIC_R = LIGHT_RADIUS + SHADOW_SOFT;
    // Current darkness level (0 = fully lit, 1 = fully dark). Defaults to the
    // DARKNESS constant; rooms can override it via setDarkness().
    let darkness = DARKNESS;

    // Render a deployed prism as two independent illumination masks. Each
    // pass starts with a radial light, removes the solid annular wedge for
    // that beam, and then applies the other casters. The two masks are
    // composited into the same overlay/glow canvases; no second light is
    // registered. Single-aperture directors keep the original path below.
    function renderSplitBeamLight(light, offsetX, offsetY, staticCasters, staticSig) {
        const director = light.beamDirector;
        if (!director || !director.housing || !Array.isArray(director.beamAngles)) return false;
        const angles = director.beamAngles;
        const housing = director.housing;
        if (angles.length !== 2 ||
            (typeof housing.exists === "function" && !housing.exists()) ||
            !housing.annularSector) return false;

        const { x: lx, y: ly } = lightCenter(light);
        const slx = lx - offsetX;
        const sly = ly - offsetY;
        const wx = slx + offsetX;
        const wy = sly + offsetY;
        const sector = housing.annularSector;
        const baseAperture = Number.isFinite(director.aperture)
            ? director.aperture
            : 2 * Math.PI / 9;
        const aperture = Number.isFinite(director.splitAperture)
            ? director.splitAperture
            : baseAperture / 2;
        const otherStatic = staticCasters.filter((caster) => caster !== housing);
        const dynamicCasters = [...shadowCasters].filter((caster) =>
            caster !== housing && caster.exists() && !caster._shadowStatic
        );
        const toScreen = (p) => ({ x: p.x - offsetX, y: p.y - offsetY });
        const toLocal = (p) => ({
            x: p.x - wx + STATIC_R,
            y: p.y - wy + STATIC_R,
        });

        let composite = light._splitCompositeCanvas;
        if (!composite || composite.width !== W || composite.height !== H) {
            composite = document.createElement("canvas");
            composite.width = W;
            composite.height = H;
            light._splitCompositeCanvas = composite;
        }
        const cctx = composite.getContext("2d");
        cctx.clearRect(0, 0, W, H);
        cctx.globalAlpha = 1;
        cctx.filter = "none";
        cctx.globalCompositeOperation = "source-over";

        if (!light._splitStaticCanvases) {
            light._splitStaticCanvases = [null, null];
            light._splitStaticKeys = [null, null];
        }

        const S = STATIC_R * 2;
        for (let index = 0; index < angles.length; index++) {
            const angle = angles[index];
            if (!Number.isFinite(angle)) continue;
            const staticKey = staticSig + "|" + angle.toFixed(6) + "|" +
                wx.toFixed(1) + "," + wy.toFixed(1) + "|" +
                housing.pos.x + "," + housing.pos.y;
            let scv = light._splitStaticCanvases[index];
            const needsAllocation = !scv || scv.width !== S || scv.height !== S;
            if (needsAllocation) {
                scv = document.createElement("canvas");
                scv.width = S;
                scv.height = S;
            }
            // Angle changes are the normal rotation path. Reuse the existing
            // mask and clear/redraw it instead of allocating a canvas per frame.
            if (light._splitStaticKeys[index] !== staticKey || needsAllocation) {
                const sctx = scv.getContext("2d");
                sctx.clearRect(0, 0, S, S);
                sctx.globalCompositeOperation = "source-over";
                sctx.globalAlpha = 1;
                sctx.filter = `blur(${SHADOW_SOFT}px)`;
                for (const caster of otherStatic) {
                    eraseShadow(sctx, wx, wy, caster, toLocal, 1);
                }
                // The virtual sector's solid arc is the complement of this
                // beam's aperture. Its shadow wedge therefore leaves only
                // the independently illuminated beam, rather than the old
                // single-aperture wedge.
                const beamSector = {
                    ...sector,
                    a0: angle + aperture / 2,
                    a1: angle + Math.PI * 2 - aperture / 2,
                };
                eraseShadow(sctx, wx, wy, { annularSector: beamSector }, toLocal, 1);
                sctx.filter = "none";
                light._splitStaticCanvases[index] = scv;
                light._splitStaticKeys[index] = staticKey;
            }

            // Compose one beam's radial illumination minus its shadows.
            tctx.clearRect(0, 0, W, H);
            tctx.globalCompositeOperation = "source-over";
            tctx.globalAlpha = 1;
            tctx.filter = "none";
            const grad = tctx.createRadialGradient(slx, sly, 0, slx, sly, LIGHT_RADIUS);
            grad.addColorStop(0, `rgba(0, 0, 0, ${light.intensity})`);
            grad.addColorStop(0.6, `rgba(0, 0, 0, ${light.intensity * 0.55})`);
            grad.addColorStop(1, "rgba(0, 0, 0, 0)");
            tctx.fillStyle = grad;
            tctx.beginPath();
            tctx.arc(slx, sly, LIGHT_RADIUS, 0, Math.PI * 2);
            tctx.fill();

            tctx.globalCompositeOperation = "destination-out";
            tctx.globalAlpha = light.intensity;
            tctx.drawImage(scv, slx - STATIC_R, sly - STATIC_R);
            tctx.globalAlpha = 1;
            tctx.filter = `blur(${SHADOW_SOFT}px)`;
            for (const caster of dynamicCasters) {
                eraseShadow(tctx, wx, wy, caster, toScreen, light.intensity);
            }
            tctx.filter = "none";
            cctx.globalCompositeOperation = "source-over";
            cctx.drawImage(temp, 0, 0);
        }

        // Carve the combined two-beam mask out of ambient darkness, then use
        // that same mask for the colored glow. This is illumination, not an
        // additive decorative stroke over a still-radial light pool.
        octx.globalCompositeOperation = "destination-out";
        octx.drawImage(composite, 0, 0);
        const [cr, cg, cb] = lightColor(light);
        cctx.globalAlpha = 1;
        cctx.globalCompositeOperation = "destination-in";
        cctx.fillStyle = `rgba(0, 0, 0, ${GLOW_STRENGTH})`;
        cctx.fillRect(0, 0, W, H);
        cctx.globalCompositeOperation = "source-in";
        cctx.fillStyle = `rgb(${cr}, ${cg}, ${cb})`;
        cctx.fillRect(0, 0, W, H);
        gctx.globalCompositeOperation = "lighter";
        gctx.globalAlpha = 1;
        gctx.drawImage(composite, 0, 0);
        return true;
    }

    const updateController = k.onUpdate(() => {
        if (destroyed) return;

        // 1. Fade each light's intensity toward its target (on = 1, off = 0).
        // Reduced motion snaps this cosmetic fade while leaving light state
        // and all gameplay behavior unchanged.
        const step = document.documentElement.classList.contains("reduced-motion")
            ? 1
            : k.dt() / FADE_TIME;
        for (const light of lights) {
            const target = light.lightOn ? 1 : 0;
            if (light.intensity === target) continue;
            light.intensity =
                light.intensity < target
                    ? Math.min(target, light.intensity + step)
                    : Math.max(target, light.intensity - step);
        }

        // 2. Fill the overlay with darkness and clear the glow canvas. Both
        //    are reset at the start of the frame so the per-light loop below
        //    accumulates fresh content on top.
        octx.globalCompositeOperation = "source-over";
        octx.clearRect(0, 0, W, H);
        octx.fillStyle = `rgba(0, 0, 0, ${darkness})`;
        octx.fillRect(0, 0, W, H);
        gctx.globalCompositeOperation = "source-over";
        gctx.clearRect(0, 0, W, H);

        // The lighting overlay is a separate canvas. To align world coordinates
        // to this canvas, we need the world position of the canvas's top-left corner.
        // In this Kaplay build the camera position is read via k.camPos() (there is
        // no k.cam object). The top-left of the viewport is
        // (camPos.x - W/2, camPos.y - H/2).
        //
        // If the camera is clamped to the room bounds, k.camPos() still returns the
        // center of the viewport in world space, so the offset stays correct.
        const camPos = k.camPos();
        const offsetX = camPos ? camPos.x - W / 2 : 0;
        const offsetY = camPos ? camPos.y - H / 2 : 0;

        // Classify shadow casters as static or dynamic once per frame. A
        // caster that has never moved is static (walls); one that moved is
        // dynamic (player, pistons) and stays dynamic. Static shadows are
        // pre-rendered per light (below) instead of recomputed + blurred
        // for every light every frame — that was the bulk of the frame
        // cost in the lamp hallway (11 lights × 10 casters, most static).
        const staticCasters = [];
        let staticSig = "";
        for (const caster of shadowCasters) {
            if (!caster.exists()) continue;
            const cx0 = caster.pos.x;
            const cy0 = caster.pos.y;
            const ca0 = caster.angle || 0;
            if (caster._ssx === undefined) {
                caster._ssx = cx0;
                caster._ssy = cy0;
                caster._ssa = ca0;
                caster._shadowStatic = true;
            } else if (
                caster._shadowStatic &&
                (cx0 !== caster._ssx || cy0 !== caster._ssy || ca0 !== caster._ssa)
            ) {
                caster._shadowStatic = false;
            }
            if (caster._shadowStatic) {
                staticCasters.push(caster);
                staticSig += cx0 + "," + cy0 + "," + ca0 + ";";
            }
        }

        // 3. Carve a smooth radial hole for each active light, minus its
        //    shadows. For each light we compose its illumination on the temp
        //    canvas, then *erase* the shadow polygons out of it (subtractive),
        //    and finally carve the result into the main overlay.
        //
        //    Why subtractive: a shadow should only block the light and return
        //    that region to the ambient darkness level. The old approach added
        //    black on top of the already-erased light hole, which made the
        //    shadow darker than the surrounding background (and produced a hard
        //    "pop" at the light edge). Erasing the shadow from the light's
        //    illumination instead means the shadow region simply keeps the
        //    ambient darkness — it can never be darker than the background.
        for (const light of lights) {
            if (light.intensity <= 0) continue;
            if (renderSplitBeamLight(light, offsetX, offsetY, staticCasters, staticSig)) {
                continue;
            }
            const { x: lx, y: ly } = lightCenter(light);
            const slx = lx - offsetX;
            const sly = ly - offsetY;

            // 3a. Draw this light's radial illumination onto the temp canvas.
            tctx.clearRect(0, 0, W, H);
            tctx.globalCompositeOperation = "source-over";
            const grad = tctx.createRadialGradient(slx, sly, 0, slx, sly, LIGHT_RADIUS);
            grad.addColorStop(0, `rgba(0, 0, 0, ${light.intensity})`);
            grad.addColorStop(0.6, `rgba(0, 0, 0, ${light.intensity * 0.55})`);
            grad.addColorStop(1, "rgba(0, 0, 0, 0)");
            tctx.fillStyle = grad;
            tctx.beginPath();
            tctx.arc(slx, sly, LIGHT_RADIUS, 0, Math.PI * 2);
            tctx.fill();

            // 3b. Erase each shadow polygon out of the light's illumination.
            //     The shadow is a soft cone: it starts at the object's far
            //     edge (so the object itself stays lit) and fades out over
            //     SHADOW_FADE * LIGHT_RADIUS. A radial gradient centered on
            //     the light provides the fade, and a blur filter softens the
            //     edges so the shadow looks like light bending around the
            //     object rather than a hard polygon.
            //
            //     Static casters (walls) are pre-rendered once per light
            //     into a small light-local canvas and stamped down with a
            //     single drawImage (scaled by the light's intensity).
            //     Dynamic casters (player, pistons) are still computed and
            //     blurred per frame, but culled by distance.
            tctx.globalCompositeOperation = "destination-out";
            const wx = slx + offsetX;
            const wy = sly + offsetY;
            const staticKey = staticSig + "|" + wx.toFixed(1) + "," + wy.toFixed(1);
            if (light._staticKey !== staticKey || !light._staticCanvas) {
                const S = STATIC_R * 2;
                let scv = light._staticCanvas;
                if (!scv || scv.width !== S) {
                    scv = document.createElement("canvas");
                    scv.width = S;
                    scv.height = S;
                    light._staticCanvas = scv;
                }
                const sctx = scv.getContext("2d");
                sctx.clearRect(0, 0, S, S);
                sctx.globalCompositeOperation = "source-over";
                sctx.filter = `blur(${SHADOW_SOFT}px)`;
                const toLocal = (p) => ({ x: p.x - wx + STATIC_R, y: p.y - wy + STATIC_R });
                for (const caster of staticCasters) {
                    eraseShadow(sctx, wx, wy, caster, toLocal, 1);
                }
                sctx.filter = "none";
                light._staticKey = staticKey;
            }
            tctx.globalAlpha = light.intensity;
            tctx.drawImage(light._staticCanvas, slx - STATIC_R, sly - STATIC_R);
            tctx.globalAlpha = 1;
            tctx.filter = `blur(${SHADOW_SOFT}px)`;
            const toScreen = (p) => ({ x: p.x - offsetX, y: p.y - offsetY });
            for (const caster of shadowCasters) {
                if (!caster.exists() || caster._shadowStatic) continue;
                eraseShadow(tctx, wx, wy, caster, toScreen, light.intensity);
            }
            tctx.filter = "none";

            // 3c. Carve the composed illumination (minus shadows) into the
            //     main overlay, erasing the ambient darkness there.
            octx.globalCompositeOperation = "destination-out";
            octx.drawImage(temp, 0, 0);

            // 3d. Tint the illuminated region with the light's color on the
            //     separate glow canvas. The temp canvas still holds the
            //     illumination-minus-shadows shape, so we scale its alpha down
            //     (destination-in), convert it to the light's color (source-in),
            //     and additively composite it onto the glow canvas. The glow
            //     canvas uses CSS mix-blend-mode: screen, so it brightens the
            //     scene with the light's hue without adding any darkness.
            const [cr, cg, cb] = lightColor(light);
            tctx.globalCompositeOperation = "destination-in";
            tctx.fillStyle = `rgba(0, 0, 0, ${GLOW_STRENGTH})`;
            tctx.fillRect(0, 0, W, H);
            tctx.globalCompositeOperation = "source-in";
            tctx.fillStyle = `rgb(${cr}, ${cg}, ${cb})`;
            tctx.fillRect(0, 0, W, H);
            gctx.globalCompositeOperation = "lighter";
            gctx.drawImage(temp, 0, 0);
        }

        // 5. Draw a small bright core above the darkness for each active light
        //    so the source itself stays visible. The core uses the light's own
        //    color so colored lamps glow in their hue.
        octx.globalCompositeOperation = "lighter";
        for (const light of lights) {
            if (light.intensity <= 0) continue;
            const { x, y } = lightCenter(light);
            const sx = x - offsetX;
            const sy = y - offsetY;
            const [cr, cg, cb] = lightColor(light);
            const core = octx.createRadialGradient(sx, sy, 0, sx, sy, CORE_RADIUS);
            core.addColorStop(0, `rgba(${cr}, ${cg}, ${cb}, ${0.9 * light.intensity})`);
            core.addColorStop(1, `rgba(${cr}, ${cg}, ${cb}, 0)`);
            octx.fillStyle = core;
            octx.beginPath();
            octx.arc(sx, sy, CORE_RADIUS, 0, Math.PI * 2);
            octx.fill();
        }
        octx.globalCompositeOperation = "source-over";

        // Accessibility symbols are a final overlay only. They do not alter
        // either the ordinary or split-beam illumination masks above.
        if (document.documentElement.classList.contains("colorblind-safe")) {
            for (const light of lights) {
                const { x, y } = lightCenter(light);
                drawAccessibilityCue(octx, light, x - offsetX, y - offsetY, light.intensity);
            }
        }
    });

    return {
        // Register a game object as a light source. The object must have a
        // boolean `lightOn` property; `intensity` is managed by this system.
        register(light) {
            light.intensity = 0;
            lights.add(light);
        },
        unregister(light) {
            lights.delete(light);
            light._staticCanvas = null;
            light._staticKey = null;
            light._splitCompositeCanvas = null;
            light._splitStaticCanvases = null;
            light._splitStaticKeys = null;
        },
        getBeamTargets(light) {
            return beamTargets(light);
        },
        // Register a game object as a shadow caster. The object's bounding
        // box is used to compute its shadow for each active light.
        registerShadowCaster(obj) {
            shadowCasters.add(obj);
        },
        unregisterShadowCaster(obj) {
            shadowCasters.delete(obj);
        },
        // Set the base darkness level for the current room (0 = fully lit,
        // 1 = fully dark). Called by the room manager on each room change.
        setDarkness(level) {
            darkness = Math.max(0, Math.min(1, level));
        },
        // Tear down the lighting system: stop the update loop, remove the
        // resize listener, and remove both canvases from the DOM.
        destroy() {
            destroyed = true;
            updateController.cancel();
            window.removeEventListener("resize", positionOverlay);
            overlay.remove();
            glow.remove();
            lights.clear();
            shadowCasters.clear();
        },
    };
}
