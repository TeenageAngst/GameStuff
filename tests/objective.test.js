const assert = require('assert').strict;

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
    (expected) => window.rooms.currentRoom === expected && !window.rooms.isTransitioning(),
    roomId,
    { timeout: 10000 },
  );
}

async function getObjective(page) {
  return page.evaluate(async () => {
    const { getObjective } = await import('/src/systems/objective.js');
    return getObjective(window.gameState);
  });
}

async function flag(page, room, key) {
  return page.evaluate(
    ({ roomId, stateKey }) => window.gameState.get(roomId, stateKey, false),
    { roomId: room, stateKey: key },
  );
}

async function sealExists(page, id) {
  return page.evaluate((objectId) =>
    window.k.get(objectId).some((object) => object.exists()), id);
}

async function waitForSeal(page, id) {
  await page.waitForFunction(
    (objectId) => window.k.get(objectId).some((object) => object.exists()),
    id,
    { timeout: 5000 },
  );
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await page.goto('http://localhost:3000');
    await page.waitForSelector('canvas');
    await page.waitForFunction(() =>
      window.player && window.rooms && window.gameState && window.ui);
    await page.click('canvas');

    assert.equal(
      await getObjective(page),
      'Recover the memory seals through the south and east doors.',
    );
    assert.equal(await flag(page, 'empty', 'memorySeal'), false);
    assert.equal(await flag(page, 'hallway1', 'memorySeal'), false);
    console.log('PASS: initial objective and unset memory-seal flags');

    // Complete the empty-room puzzle with the real switch and director handle.
    await transition(page, 'main.door.south', 'empty');
    assert.equal(
      await getObjective(page),
      'Turn on the red lamp and rotate the director.',
    );
    assert.equal(await sealExists(page, 'empty.seal.memory'), false);

    await interact(page, 'empty.switch.red');
    assert.equal(await flag(page, 'empty.light.red', 'lightOn'), true);
    await page.evaluate(() => {
      const housing = window.k.get('empty.director.main')[0];
      const handle = window.k.get('room:empty').find((object) =>
        object !== housing && object.width === 30 && object.height === 4 &&
        typeof object.angle === 'number');
      if (!handle) throw new Error('Missing director handle');
      window.__objectiveDirectorHandle = handle;
      window.player.pos.x = handle.pos.x - 20;
      window.player.pos.y = handle.pos.y;
    });
    await page.waitForFunction(
      () => window.player.isColliding(window.__objectiveDirectorHandle),
      null,
      { timeout: 5000 },
    );
    await page.waitForFunction(() => {
      const angle = window.gameState.get('empty.director.main', 'angle', 0);
      return Number.isFinite(angle) && Math.abs(angle) > 0.0001;
    }, null, { timeout: 5000 });
    await page.evaluate(() => {
      window.player.pos.x = 100;
      window.player.pos.y = 500;
    });
    await waitForSeal(page, 'empty.seal.memory');
    assert.equal(await flag(page, 'empty', 'sealUnlocked'), true);
    assert.equal(await flag(page, 'empty', 'memorySeal'), false);
    assert.equal(await getObjective(page), 'Collect the memory seal.');
    console.log('PASS: red lamp plus physical director rotation unlocks empty seal');

    await interact(page, 'empty.seal.memory');
    assert.equal(await flag(page, 'empty', 'memorySeal'), true);
    assert.equal(await sealExists(page, 'empty.seal.memory'), false);
    assert.equal(await getObjective(page), 'Recover the remaining memory seal.');

    await transition(page, 'empty.door.north', 'main');
    await transition(page, 'main.door.south', 'empty');
    assert.equal(await flag(page, 'empty', 'memorySeal'), true);
    assert.equal(await sealExists(page, 'empty.seal.memory'), false);
    console.log('PASS: empty seal collection persists across main transitions');

    // Complete the hallway puzzle by reaching its west door.
    await transition(page, 'empty.door.north', 'main');
    await transition(page, 'main.door.east', 'hallway1');
    assert.equal(
      await getObjective(page),
      'Reach the west door.',
    );
    assert.equal(await sealExists(page, 'hallway1.seal.memory'), false);
    await page.evaluate(() => {
      window.player.nextVulnAt = Infinity;
      window.player.pos.x = 60;
      window.player.pos.y = 150;
    });
    await waitForSeal(page, 'hallway1.seal.memory');
    assert.equal(await flag(page, 'hallway1', 'sealUnlocked'), true);
    assert.equal(await flag(page, 'hallway1', 'memorySeal'), false);
    assert.equal(await getObjective(page), 'Collect the memory seal.');
    console.log('PASS: reaching the west door unlocks hallway1 seal');

    await interact(page, 'hallway1.seal.memory');
    assert.equal(await flag(page, 'hallway1', 'memorySeal'), true);
    assert.equal(await sealExists(page, 'hallway1.seal.memory'), false);
    const nextText = await page.evaluate(async () => {
      const { TEXTS } = await import('/src/texts.js');
      return TEXTS['objective.mirrorPrism'];
    });
    assert.equal(nextText, 'Find the Prism in the mirror room.');
    assert.equal(await getObjective(page), nextText);

    await transition(page, 'hallway1.door.west', 'main');
    await transition(page, 'main.door.east', 'hallway1');
    assert.equal(await flag(page, 'empty', 'memorySeal'), true);
    assert.equal(await flag(page, 'hallway1', 'memorySeal'), true);
    assert.equal(await sealExists(page, 'hallway1.seal.memory'), false);
    assert.equal(await getObjective(page), nextText);
    console.log('PASS: both seals persist and the objective advances to Prism collection');

    assert.deepEqual(errors, [], `Browser errors: ${errors.join(' | ')}`);
    console.log('ALL OBJECTIVE AND MEMORY-SEAL TESTS PASSED');
  },
};
