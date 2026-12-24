const assert = require('assert').strict;
const { sleep, dismissTitle } = require('./harness');

async function loadGame(page) {
  await page.goto('http://localhost:3000');
  await page.waitForFunction(() =>
    window.player && window.rooms && window.resources && window.gameState
  );
  await page.click('canvas');
  await dismissTitle(page);
}

async function interact(page, id) {
  await page.evaluate((objectId) => {
    const object = window.k.get(objectId).find((candidate) => candidate.exists());
    if (!object || typeof object.interact !== 'function') {
      throw new Error(`Missing interactable ${objectId}`);
    }
    object.interact();
  }, id);
}

async function transition(page, doorId, roomId) {
  await interact(page, doorId);
  await page.waitForFunction(
    (target) => window.rooms.currentRoom === target && !window.rooms.isTransitioning(),
    roomId,
    { timeout: 8000 },
  );
}

async function enterHallway(page) {
  await loadGame(page);
  await transition(page, 'main.door.east', 'hallway1');
}

async function areaCollisions(page) {
  return page.evaluate(() => k.get('area')
    .filter((object) => object.exists() && object !== player && player.isColliding(object))
    .map((object) => object.tags));
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    // A fresh GameState has no runtime binding. Every gameplay API must be a
    // no-op, including no stat notifications or player mutation.
    await page.goto('http://localhost:3000');
    const unbound = await page.evaluate(async () => {
      const { createGameState } = await import('./src/state.js');
      const api = await import('./src/systems/resources.js');
      const state = createGameState();
      for (const [key, value] of Object.entries({ health: 6, ammo: 3, power: 100 })) {
        state.set('player', key, value);
      }
      let notifications = 0;
      state.subscribe(() => { notifications += 1; });
      const player = { pos: { x: 0, y: 0 }, facing: 'down' };
      const results = [
        api.useFlare(state),
        api.shadowStep(state, player),
        api.damagePlayer(state, 1),
        api.rewindPlayer(state),
      ];
      return {
        results,
        health: state.get('player', 'health'),
        ammo: state.get('player', 'ammo'),
        power: state.get('player', 'power'),
        notifications,
        dash: player.shadowStep ?? null,
        knockVX: player.knockVX ?? null,
      };
    });
    assert.deepEqual(unbound.results, [false, false, false, false]);
    assert.equal(unbound.health, 6);
    assert.equal(unbound.ammo, 3);
    assert.equal(unbound.power, 100);
    assert.equal(unbound.notifications, 0);
    assert.equal(unbound.dash, null);
    assert.equal(unbound.knockVX, null);
    console.log('PASS: unbound resource APIs are no-ops with unchanged stats');

    // A fresh game has no checkpoint until a door or lamp creates one. Death
    // before either uses the main default entrance rather than the initial
    // player's current position.
    await loadGame(page);
    const fresh = await page.evaluate(() => {
      const initial = {
        room: gameState.get('checkpoint', 'room', null),
        spawn: gameState.get('checkpoint', 'spawn', null),
        current: gameState.get('room', 'current', null),
      };
      gameState.set('player', 'health', 1);
      gameState.set('player', 'ammo', 0);
      gameState.set('player', 'power', 0);
      player.nextVulnAt = 0;
      const result = resources.damagePlayer(1);
      return {
        initial,
        result,
        room: rooms.currentRoom,
        x: player.pos.x,
        y: player.pos.y,
        health: gameState.get('player', 'health'),
        ammo: gameState.get('player', 'ammo'),
        power: gameState.get('player', 'power'),
      };
    });
    assert.deepEqual(fresh.initial, { room: null, spawn: null, current: 'main' });
    assert.equal(fresh.result, true);
    assert.equal(fresh.room, 'main');
    assert.equal(fresh.x, 400);
    assert.equal(fresh.y, 460);
    assert.equal(fresh.health, 6);
    assert(fresh.ammo >= 1);
    assert(fresh.power >= 50);
    console.log('PASS: fresh-game death uses the main default entrance without an initial checkpoint');

    // Exercise the real keyboard controls, not only the exported functions.
    await loadGame(page);
    await page.keyboard.press('Space');
    await page.waitForFunction(() =>
      gameState.get('player', 'ammo') === 2 &&
      k.get('flare').some((object) => object.exists())
    );
    const flare = await page.evaluate(() => ({
      ammo: gameState.get('player', 'ammo'),
      bursts: k.get('flare').filter((object) => object.exists()).length,
    }));
    assert.equal(flare.ammo, 2);
    assert(flare.bursts >= 1);

    await page.evaluate(() => {
      gameState.set('player', 'power', 100);
      player.shadowStep = null;
      player.nextVulnAt = 0;
      player.lastMoveDirection = { x: 1, y: 0 };
      window.__controlStartX = player.pos.x;
    });
    await page.keyboard.press('Shift');
    await page.waitForFunction(() => {
      const power = gameState.get('player', 'power');
      return power >= 75 && power <= 100 &&
        player.pos.x > window.__controlStartX + 1;
    }, null, { timeout: 5000 });
    const dash = await page.evaluate(() => ({
      power: gameState.get('player', 'power'),
      moved: player.pos.x > window.__controlStartX + 1,
    }));
    assert(dash.power >= 75 && dash.power <= 100);
    assert.equal(dash.moved, true);
    await page.waitForFunction(() => !player.shadowStep, null, { timeout: 5000 });
    console.log('PASS: Space flare and Shift shadow-step controls');

    // Approach the first hallway lamp at its edge, away from every piston,
    // and activate it with the real E key. The edge contact is a valid
    // checkpoint position; no direct interact() call is used here.
    await enterHallway(page);
    await page.evaluate(() => {
      player.pos.x = 290;
      player.pos.y = 150;
      player.nextVulnAt = Infinity;
    });
    await page.waitForFunction(
      () => player.isColliding(k.get('hallway1.light.0')[0]),
      null,
      { timeout: 5000 },
    );
    await page.keyboard.press('e');
    await page.waitForFunction(() => k.get('hallway1.light.0')[0].lightOn === true);
    const lampCheckpoint = await page.evaluate(() => ({
      lamp: k.get('hallway1.light.0')[0].lightOn,
      room: gameState.get('checkpoint', 'room'),
      spawn: gameState.get('checkpoint', 'spawn'),
    }));
    assert.equal(lampCheckpoint.lamp, true);
    assert.equal(lampCheckpoint.room, 'hallway1');
    assert.deepEqual(lampCheckpoint.spawn, { x: 290, y: 150 });
    console.log('PASS: E-key lamp activation stores a checkpoint');

    // A door-entry checkpoint must survive movement and death without being
    // replaced by a lamp checkpoint. Use a clear position away from pistons.
    await enterHallway(page);
    const entrySpawn = await page.evaluate(() => gameState.get('checkpoint', 'spawn'));
    assert.deepEqual(entrySpawn, { x: 144, y: 150 });
    await page.evaluate(() => {
      player.pos.x = 700;
      player.pos.y = 150;
      player.nextVulnAt = Infinity;
    });
    await sleep(100);
    assert.equal(await page.evaluate(() => {
      gameState.set('player', 'health', 1);
      gameState.set('player', 'ammo', 0);
      gameState.set('player', 'power', 0);
      player.nextVulnAt = 0;
      return resources.damagePlayer(1);
    }), true);
    await page.waitForFunction(() =>
      gameState.get('player', 'health') === 6 &&
      gameState.get('player', 'ammo') >= 1 &&
      gameState.get('player', 'power') >= 50 &&
      rooms.currentRoom === 'hallway1' && !rooms.isTransitioning()
    , null, { timeout: 8000 });
    await sleep(100);
    const entryRewind = await page.evaluate(() => ({
      x: player.pos.x,
      y: player.pos.y,
      spawn: gameState.get('checkpoint', 'spawn'),
      health: gameState.get('player', 'health'),
      ammo: gameState.get('player', 'ammo'),
      power: gameState.get('player', 'power'),
    }));
    assert.equal(entryRewind.x, entrySpawn.x);
    assert.equal(entryRewind.y, entrySpawn.y);
    assert.deepEqual(entryRewind.spawn, entrySpawn);
    assert.equal(entryRewind.health, 6);
    assert(entryRewind.ammo >= 1);
    assert(entryRewind.power >= 50);
    assert.deepEqual(await areaCollisions(page), []);
    console.log('PASS: room-entry checkpoint rewind restores the arrival spawn');

    // Inject an unsafe checkpoint directly instead of putting the player in
    // a piston. Rewind must reject it and use the room-default safe spawn.
    await enterHallway(page);
    const unsafe = await page.evaluate(() => {
      gameState.set('checkpoint', 'room', 'hallway1');
      gameState.set('checkpoint', 'spawn', { x: 800, y: 150 });
      const stored = gameState.get('checkpoint', 'spawn');
      gameState.set('player', 'health', 1);
      gameState.set('player', 'ammo', 0);
      gameState.set('player', 'power', 0);
      player.nextVulnAt = 0;
      const result = resources.rewindPlayer();
      return {
        result,
        stored,
        x: player.pos.x,
        y: player.pos.y,
        spawn: gameState.get('checkpoint', 'spawn'),
        fallback: rooms.getDefaultSpawn('hallway1'),
      };
    });
    assert.equal(unsafe.result, true);
    assert.deepEqual(unsafe.stored, { x: 800, y: 150 });
    assert.equal(unsafe.x, unsafe.fallback[0]);
    assert.equal(unsafe.y, unsafe.fallback[1]);
    assert.deepEqual(unsafe.spawn, { x: unsafe.fallback[0], y: unsafe.fallback[1] });
    await sleep(100);
    assert.deepEqual(await areaCollisions(page), []);
    console.log('PASS: unsafe checkpoint rewind falls back without piston/wall collisions');

    assert.deepEqual(errors, []);
  },
};
