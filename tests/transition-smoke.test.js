const assert = require('assert').strict;
const { dismissTitle } = require('./harness');

const VIEW_WIDTH = 800;
const VIEW_HEIGHT = 600;
const ROOM_DARKNESS = {
  main: 0.65,
  empty: 0.7,
  hallway1: 0.7,
};

// The fade is a full-screen, topmost object owned by the room manager. It is
// intentionally not tagged, so identify it by its stable render properties.
async function installFadeReader(page) {
  await page.evaluate(() => {
    window.__transitionSmokeFadeOpacity = () => {
      const fade = window.k.get().find((object) =>
        object.exists() &&
        object.z === 100 &&
        object.width === 800 &&
        object.height === 600 &&
        typeof object.opacity === 'number'
      );
      return fade ? fade.opacity : null;
    };
  });
}

// Track the lighting system's registrations, rather than counting update
// handlers. This directly checks for stale lights and shadow casters while
// leaving the room manager's real transition and cleanup code untouched.
async function installLifecycleTracker(page) {
  await page.evaluate(() => {
    const lighting = window.lighting;
    const active = (object) => object.exists();
    const lights = new Set(
      window.k.get('interactable').filter((object) =>
        active(object) && object.lightOn !== undefined
      )
    );
    const casters = new Set(
      window.k.get('shadowCaster').filter(active)
    );
    casters.add(window.player);

    const registerLight = lighting.register.bind(lighting);
    const unregisterLight = lighting.unregister.bind(lighting);
    const registerCaster = lighting.registerShadowCaster.bind(lighting);
    const unregisterCaster = lighting.unregisterShadowCaster.bind(lighting);

    lighting.register = (light) => {
      lights.add(light);
      return registerLight(light);
    };
    lighting.unregister = (light) => {
      lights.delete(light);
      return unregisterLight(light);
    };
    lighting.registerShadowCaster = (caster) => {
      casters.add(caster);
      return registerCaster(caster);
    };
    lighting.unregisterShadowCaster = (caster) => {
      casters.delete(caster);
      return unregisterCaster(caster);
    };

    window.__transitionSmokeLifecycle = { lights, casters };
  });
}

async function assertRoom(page, room, expectedSpawn) {
  await page.waitForFunction(
    ({ room: expectedRoom, spawn }) => {
      const player = window.player.pos;
      return window.rooms.currentRoom === expectedRoom &&
        Math.abs(player.x - spawn.x) <= 4 &&
        Math.abs(player.y - spawn.y) <= 4;
    },
    { room, spawn: expectedSpawn },
    { timeout: 4000 }
  );

  const state = await page.evaluate(() => {
    const [width, height] = window.rooms.currentRoomDimensions;
    const player = window.player.pos;
    const camera = window.k.camPos();
    return {
      room: window.rooms.currentRoom,
      width,
      height,
      player: { x: player.x, y: player.y },
      camera: { x: camera.x, y: camera.y },
    };
  });

  assert.equal(state.room, room);
  assert(state.player.x >= 16 && state.player.x <= state.width - 16,
    `Player x=${state.player.x} is outside ${room} bounds`);
  assert(state.player.y >= 16 && state.player.y <= state.height - 16,
    `Player y=${state.player.y} is outside ${room} bounds`);

  const expectedCamera = {
    x: Math.max(VIEW_WIDTH / 2, Math.min(state.width - VIEW_WIDTH / 2, state.player.x)),
    y: Math.max(VIEW_HEIGHT / 2, Math.min(state.height - VIEW_HEIGHT / 2, state.player.y)),
  };
  await page.waitForFunction(
    (expected) => {
      const camera = window.k.camPos();
      return Math.abs(camera.x - expected.x) <= 1 &&
        Math.abs(camera.y - expected.y) <= 1;
    },
    expectedCamera,
    { timeout: 4000 }
  );

  const alpha = await page.evaluate(() => {
    const overlay = [...document.querySelectorAll('canvas')].find((canvas) =>
      canvas.style.position === 'fixed' &&
      canvas.style.pointerEvents === 'none' &&
      canvas.style.zIndex === '10'
    );
    if (!overlay) return null;
    return overlay.getContext('2d').getImageData(10, 10, 1, 1).data[3];
  });
  const expectedAlpha = Math.round(ROOM_DARKNESS[room] * 255);
  assert(alpha !== null, `Missing lighting overlay in ${room}`);
  assert(Math.abs(alpha - expectedAlpha) <= 12,
    `Wrong darkness in ${room}: alpha=${alpha}, expected=${expectedAlpha}`);

  console.log(`PASS: ${room} door spawn, room bounds, camera clamp, fade, and darkness`);
}

async function assertCleanup(page, source, current) {
  const cleanup = await page.evaluate(({ source: oldRoom, current: newRoom }) => {
    const active = (object) => object.exists();
    const inRoom = (object, room) =>
      object.tags && object.tags.includes(`room:${room}`);
    const { lights, casters } = window.__transitionSmokeLifecycle;
    const currentLightObjects = window.k.get('interactable').filter((object) =>
      active(object) && object.lightOn !== undefined && inRoom(object, newRoom)
    );
    const currentCasterObjects = window.k.get('shadowCaster').filter((object) =>
      active(object) && inRoom(object, newRoom)
    );
    const trackedCurrentLights = [...lights].filter((object) =>
      active(object) && inRoom(object, newRoom)
    ).length;
    const trackedCurrentCasters = [...casters].filter((object) =>
      active(object) && object !== window.player && inRoom(object, newRoom)
    ).length;

    return {
      oldObjects: window.k.get(`room:${oldRoom}`).filter(active).length,
      oldShadows: window.k.get('shadowCaster').filter((object) =>
        active(object) && inRoom(object, oldRoom)
      ).length,
      oldInteractions: window.k.get('interactable').filter((object) =>
        active(object) && inRoom(object, oldRoom)
      ).length,
      staleLights: [...lights].filter((object) =>
        !active(object) || !inRoom(object, newRoom)
      ).length,
      staleCasters: [...casters].filter((object) =>
        object !== window.player && (!active(object) || !inRoom(object, newRoom))
      ).length,
      currentLightObjects: currentLightObjects.length,
      currentCasterObjects: currentCasterObjects.length,
      trackedCurrentLights,
      trackedCurrentCasters,
    };
  }, { source, current });

  assert.equal(cleanup.oldObjects, 0, `${source} objects survived the transition`);
  assert.equal(cleanup.oldShadows, 0, `${source} shadow casters survived the transition`);
  assert.equal(cleanup.oldInteractions, 0, `${source} interactables survived the transition`);
  assert.equal(cleanup.staleLights, 0, `${source} lights remain registered`);
  assert.equal(cleanup.staleCasters, 0, `${source} shadow casters remain registered`);
  assert.equal(cleanup.trackedCurrentLights, cleanup.currentLightObjects,
    'Lighting registration tracker missed destination lights');
  assert.equal(cleanup.trackedCurrentCasters, cleanup.currentCasterObjects,
    'Shadow registration tracker missed destination casters');

  console.log(`PASS: ${source} objects, shadows, interactions, and lighting registrations cleaned up`);
}

async function transition(page, doorId, source, target, expectedSpawn) {
  await page.evaluate((id) => {
    const door = window.k.get(id).find((object) => object.exists() && object.isDoor);
    if (!door) throw new Error(`Missing door ${id}`);
    // Keep patrol enemies from moving the player while the test positions it
    // at a door. This does not replace or bypass the door interaction.
    window.player.nextVulnAt = Infinity;
    window.player.pos.x = door.pos.x + door.width / 2;
    window.player.pos.y = door.pos.y + door.height / 2;
  }, doorId);

  await page.waitForFunction((id) => {
    const door = window.k.get(id).find((object) => object.exists() && object.isDoor);
    return door && window.player.isColliding(door);
  }, doorId, { timeout: 5000 });

  await page.keyboard.press('e');
  await page.waitForFunction(() => window.rooms.isTransitioning(), null, { timeout: 2000 });
  await page.waitForFunction(
    () => window.__transitionSmokeFadeOpacity() >= 1,
    null,
    { timeout: 3000 }
  );
  await page.waitForFunction(
    (expectedRoom) =>
      window.rooms.currentRoom === expectedRoom &&
      !window.rooms.isTransitioning() &&
      window.__transitionSmokeFadeOpacity() === 0,
    target,
    { timeout: 8000 }
  );

  await assertRoom(page, target, expectedSpawn);
  await assertCleanup(page, source, target);
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await page.goto('http://localhost:3000');
    await page.waitForSelector('canvas');
    await page.waitForFunction(() =>
      window.player && window.rooms && window.lighting);
    await page.click('canvas');
    await dismissTitle(page);
    await installFadeReader(page);
    await installLifecycleTracker(page);

    // Use the confirmed route, including both return trips, so every door's
    // arrival position and every old-room cleanup path are exercised.
    await transition(page, 'main.door.south', 'main', 'empty', { x: 400, y: 152 });
    await transition(page, 'empty.door.north', 'empty', 'main', { x: 400, y: 448 });
    await transition(page, 'main.door.east', 'main', 'hallway1', { x: 144, y: 150 });

    // Exercise the long-room camera clamps as well as the spawn clamp.
    await page.evaluate(() => {
      window.player.pos.x = 2000;
      window.player.pos.y = 150;
    });
    await page.waitForFunction(() => {
      const camera = window.k.camPos();
      return Math.abs(camera.x - 2000) <= 1 && Math.abs(camera.y - 300) <= 1;
    }, null, { timeout: 4000 });

    await page.evaluate(() => {
      window.player.pos.x = 3990;
      window.player.pos.y = 150;
    });
    await page.waitForFunction(() => {
      const camera = window.k.camPos();
      return window.player.pos.x === 3984 && Math.abs(camera.x - 3600) <= 1;
    }, null, { timeout: 4000 });
    console.log('PASS: hallway camera follows the player and clamps at the right edge');

    await transition(page, 'hallway1.door.west', 'hallway1', 'main', { x: 680, y: 300 });

    assert.deepEqual(errors, [], `Browser errors: ${errors.join(' | ')}`);
    console.log('ALL TRANSITION SMOKE TESTS PASSED');
  },
};
