const assert = require('assert').strict;
const { sleep } = require('./harness');

async function waitForGame(page) {
  await page.waitForSelector('canvas');
  await page.waitForFunction(() =>
    window.player && window.rooms && window.gameState &&
    window.saveGame && window.continueGame);
}

async function loadGame(page) {
  await page.goto('http://localhost:3000');
  await waitForGame(page);
  await page.click('canvas');
}

async function transition(page, doorId, target) {
  await page.evaluate((id) => {
    const door = window.k.get(id).find((object) =>
      object.exists() && object.isDoor);
    if (!door) throw new Error(`Missing door ${id}`);
    door.interact();
  }, doorId);
  await page.waitForFunction(
    (room) => window.rooms.currentRoom === room && !window.rooms.isTransitioning(),
    target,
    { timeout: 8000 },
  );
}

async function installHandlerTracker(page) {
  await page.evaluate(() => {
    const records = [];
    const original = window.k.onUpdate;
    window.k.onUpdate = (...args) => {
      const controller = original(...args);
      const record = { cancelled: false };
      if (controller && typeof controller.cancel === 'function') {
        const cancel = controller.cancel.bind(controller);
        controller.cancel = () => {
          record.cancelled = true;
          return cancel();
        };
      }
      records.push(record);
      return controller;
    };
    window.__saveHandlers = records;
  });
}

async function roomCleanup(page, room) {
  return page.evaluate((roomId) => {
    const active = (object) => object.exists();
    const inRoom = (object) => object.tags && object.tags.includes(`room:${roomId}`);
    return {
      objects: window.k.get(`room:${roomId}`).filter(active).length,
      interactions: window.k.get('interactable').filter((object) =>
        active(object) && inRoom(object)).length,
      shadows: window.k.get('shadowCaster').filter((object) =>
        active(object) && inRoom(object)).length,
    };
  }, room);
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await loadGame(page);
    assert.equal(await page.evaluate(() => window.newGame()), true);

    // Use the real speed gem for one persistent player value. The remaining
    // progression values are fixtures; the checkpoint and transitions below
    // still use the real room and door implementations.
    await page.evaluate(() => {
      const gem = window.k.get('main.stat.speed')[0];
      if (!gem) throw new Error('Missing speed gem');
      gem.interact();
      const state = window.gameState;
      state.set('empty', 'memorySeal', true);
      state.set('hallway1', 'memorySeal', true);
      state.set('player', 'hasPrism', true);
      state.set('player', 'equipped', 'Prism');
      state.set('player', 'prismDeployed', false);
      window.player.nextVulnAt = Infinity;
    });
    await transition(page, 'main.door.east', 'hallway1');

    const expected = await page.evaluate(() => ({
      room: window.rooms.currentRoom,
      checkpoint: window.gameState.snapshot().checkpoint,
      emptySeal: window.gameState.get('empty', 'memorySeal', false),
      hallwaySeal: window.gameState.get('hallway1', 'memorySeal', false),
      hasPrism: window.gameState.get('player', 'hasPrism', false),
      equipped: window.gameState.get('player', 'equipped', 'Aperture'),
      speed: window.gameState.get('player', 'speed', 200),
      enemyCount: window.k.get('enemy').filter((enemy) => enemy.exists()).length,
    }));
    assert.equal(expected.room, 'hallway1');
    assert.equal(expected.checkpoint.room, 'hallway1');
    assert.equal(expected.checkpoint.spawn.x, 144);
    assert.equal(expected.checkpoint.spawn.y, 150);
    assert.equal(expected.emptySeal, true);
    assert.equal(expected.hallwaySeal, true);
    assert.equal(expected.hasPrism, true);
    assert.equal(expected.equipped, 'Prism');
    assert.equal(expected.speed, 100);
    assert(expected.enemyCount > 0);

    // Transient enemy damage/destruction must not be serialized. A fresh
    // Continue should recreate the original hallway population.
    await page.evaluate(() => {
      const enemy = window.k.get('enemy').find((candidate) => candidate.exists());
      if (!enemy) throw new Error('Missing hallway enemy');
      enemy.destroy();
    });
    await page.waitForFunction((count) =>
      window.k.get('enemy').filter((enemy) => enemy.exists()).length === count - 1,
    expected.enemyCount, { timeout: 3000 });
    assert.equal(await page.evaluate(() => window.saveGame()), true);

    await page.reload();
    await waitForGame(page);
    await page.click('canvas');
    await installHandlerTracker(page);
    assert.equal(await page.evaluate(() => window.continueGame()), true);
    await page.waitForFunction(() =>
      window.rooms.currentRoom === 'hallway1' && !window.rooms.isTransitioning());
    await sleep(150);

    const restored = await page.evaluate(() => ({
      room: window.rooms.currentRoom,
      checkpoint: window.gameState.snapshot().checkpoint,
      player: { x: window.player.pos.x, y: window.player.pos.y },
      emptySeal: window.gameState.get('empty', 'memorySeal', false),
      hallwaySeal: window.gameState.get('hallway1', 'memorySeal', false),
      hasPrism: window.gameState.get('player', 'hasPrism', false),
      equipped: window.gameState.get('player', 'equipped', 'Aperture'),
      speed: window.gameState.get('player', 'speed', 200),
      liveSpeed: window.player.speed,
      enemies: window.k.get('enemy').map((enemy) => enemy.exists()),
    }));
    assert.equal(restored.room, 'hallway1');
    assert.deepEqual(restored.checkpoint, expected.checkpoint);
    assert(Math.abs(restored.player.x - expected.checkpoint.spawn.x) <= 4);
    assert(Math.abs(restored.player.y - expected.checkpoint.spawn.y) <= 4);
    assert.equal(restored.emptySeal, expected.emptySeal);
    assert.equal(restored.hallwaySeal, expected.hallwaySeal);
    assert.equal(restored.hasPrism, expected.hasPrism);
    assert.equal(restored.equipped, expected.equipped);
    assert.equal(restored.speed, expected.speed);
    assert.equal(restored.liveSpeed, expected.speed);
    assert.equal(restored.enemies.length, expected.enemyCount);
    assert(restored.enemies.every(Boolean), 'Continue restored stale/destroyed enemies');
    console.log('PASS: save/Continue restores checkpoint, persistent flags, and fresh enemies');

    // Track handlers created by Continue and subsequent room rebuilds. Leaving
    // each room must cancel its handlers, while the destination remains live.
    const hallwayHandlerCount = await page.evaluate(() => window.__saveHandlers.length);
    assert(hallwayHandlerCount > 0, 'Continue did not register hallway handlers');
    await transition(page, 'hallway1.door.west', 'main');
    await page.waitForFunction((count) =>
      window.__saveHandlers.slice(0, count).every((handler) => handler.cancelled),
    hallwayHandlerCount, { timeout: 4000 });
    assert.deepEqual(await roomCleanup(page, 'hallway1'), {
      objects: 0,
      interactions: 0,
      shadows: 0,
    });
    const mainHandlerCount = await page.evaluate(() => window.__saveHandlers.length);
    assert(mainHandlerCount > hallwayHandlerCount, 'Main room did not register handlers');
    console.log('PASS: post-load hallway transition cancels stale handlers and objects');

    await transition(page, 'main.door.east', 'hallway1');
    await page.waitForFunction(({ start, end }) =>
      window.__saveHandlers.slice(start, end).every((handler) => handler.cancelled),
    { start: hallwayHandlerCount, end: mainHandlerCount }, { timeout: 4000 });
    assert.deepEqual(await roomCleanup(page, 'main'), {
      objects: 0,
      interactions: 0,
      shadows: 0,
    });
    const destinationHandlers = await page.evaluate((count) =>
      window.__saveHandlers.slice(count), mainHandlerCount);
    assert(destinationHandlers.length > 0);
    assert(destinationHandlers.some((handler) => !handler.cancelled),
      'Destination hallway handlers were incorrectly cancelled');
    console.log('PASS: post-load return transition cancels main handlers and preserves destination handlers');

    // Missing and corrupt saves both fail closed to a clean main-room game.
    await page.evaluate(() => window.saveStore.clear());
    await loadGame(page);
    assert.equal(await page.evaluate(() => window.rooms.currentRoom), 'main');
    assert.equal(await page.evaluate(() => window.continueGame()), false);
    assert.equal(await page.evaluate(() => window.rooms.currentRoom), 'main');
    console.log('PASS: missing save falls back cleanly to main');

    await page.evaluate(() => localStorage.setItem('last-aperture-save', '{broken'));
    await loadGame(page);
    assert.equal(await page.evaluate(() => window.rooms.currentRoom), 'main');
    assert.equal(await page.evaluate(() => window.continueGame()), false);
    assert.equal(await page.evaluate(() => window.rooms.currentRoom), 'main');
    assert(await page.evaluate(() =>
      !!(window.player && window.rooms && window.gameState && window.lighting)));
    console.log('PASS: corrupt save falls back cleanly without breaking initialization');

    assert.deepEqual(errors, [], `Browser errors: ${errors.join(' | ')}`);
    console.log('ALL SAVE/CONTINUE TESTS PASSED');
  },
};
