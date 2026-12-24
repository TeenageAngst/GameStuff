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

async function objectiveLabel(page) {
  return page.evaluate(() => {
    const label = window.ui.objectiveText;
    const screen = label.screenPos();
    const width = label.width || 0;
    const height = label.height || 0;
    const onScreen = Boolean(screen &&
      screen.x >= 0 && screen.y >= 0 &&
      screen.x + width <= window.k.width() &&
      screen.y + height <= window.k.height());
    return {
      pos: { x: label.pos.x, y: label.pos.y },
      screenPos: screen ? { x: screen.x, y: screen.y } : null,
      fixed: label.fixed === true,
      text: label.text,
      visible: label.exists() && label.opacity !== 0,
      onScreen,
    };
  });
}

async function rotateDirector(page) {
  await page.evaluate(() => {
    const housing = window.k.get('empty.director.main')[0];
    const handle = window.k.get('room:empty').find((object) =>
      object !== housing && object.width === 30 && object.height === 4 &&
      typeof object.angle === 'number');
    if (!handle) throw new Error('Missing director handle');
    window.__scenarioDirectorHandle = handle;
    window.player.pos.x = handle.pos.x - 20;
    window.player.pos.y = handle.pos.y;
  });
  await page.waitForFunction(
    () => window.player.isColliding(window.__scenarioDirectorHandle),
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

    // Start with the hallway, then unlock its seal without collecting it.
    await transition(page, 'main.door.east', 'hallway1');
    assert.equal(await getObjective(page), 'Reach the west door.');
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

    const beforeCamera = await objectiveLabel(page);
    assert.deepEqual(beforeCamera.pos, { x: 16, y: 16 });
    assert.deepEqual(beforeCamera.screenPos, { x: 16, y: 16 });
    assert.equal(beforeCamera.fixed, true);
    assert.equal(beforeCamera.text, 'Collect the memory seal.');
    assert.equal(beforeCamera.visible, true);
    assert.equal(beforeCamera.onScreen, true);

    await page.evaluate(() => {
      window.player.nextVulnAt = Infinity;
      window.player.pos.x = 3027;
      window.player.pos.y = 150;
    });
    await page.waitForFunction(() => Math.abs(window.k.camPos().x - 3027) < 2,
      null,
      { timeout: 5000 });
    const afterCamera = await objectiveLabel(page);
    assert.deepEqual(afterCamera.pos, { x: 16, y: 16 });
    assert.deepEqual(afterCamera.screenPos, { x: 16, y: 16 });
    assert.equal(afterCamera.fixed, true);
    assert.equal(afterCamera.text, beforeCamera.text);
    assert.equal(afterCamera.visible, true);
    assert.equal(afterCamera.onScreen, true);
    console.log('PASS: objective label remains screen-fixed at (16,16) with on-screen bounds after hallway camera movement');

    // Leave and return while the unlocked seal is still uncollected.
    await transition(page, 'hallway1.door.west', 'main');
    assert.equal(await flag(page, 'hallway1', 'sealUnlocked'), true);
    assert.equal(await flag(page, 'hallway1', 'memorySeal'), false);
    assert.equal(await getObjective(page), 'Collect the memory seal.');
    console.log('PASS: unlocked uncollected seal remains the objective in main');
    await transition(page, 'main.door.east', 'hallway1');
    assert.equal(await sealExists(page, 'hallway1.seal.memory'), true);
    assert.equal(await flag(page, 'hallway1', 'memorySeal'), false);
    assert.equal(await getObjective(page), 'Collect the memory seal.');
    console.log('PASS: unlocked but uncollected hallway seal remains available after return');

    // Complete the hallway first, then the empty room second.
    await interact(page, 'hallway1.seal.memory');
    assert.equal(await flag(page, 'hallway1', 'memorySeal'), true);
    assert.equal(await getObjective(page), 'Recover the remaining memory seal.');
    await transition(page, 'hallway1.door.west', 'main');
    await transition(page, 'main.door.south', 'empty');
    assert.equal(await flag(page, 'empty', 'memorySeal'), false);
    await interact(page, 'empty.switch.red');
    await rotateDirector(page);
    await waitForSeal(page, 'empty.seal.memory');
    await interact(page, 'empty.seal.memory');
    assert.equal(await flag(page, 'empty', 'memorySeal'), true);
    assert.equal(await flag(page, 'hallway1', 'memorySeal'), true);
    const completeText = await page.evaluate(async () => {
      const { TEXTS } = await import('/src/texts.js');
      return TEXTS['objective.complete'];
    });
    assert.equal(completeText, 'Return to the main room.');
    assert.equal(await getObjective(page), completeText);
    console.log('PASS: hallway-first completion reaches objective.complete after empty is completed');

    assert.deepEqual(errors, [], `Browser errors: ${errors.join(' | ')}`);
    console.log('ALL OBJECTIVE SCENARIO TESTS PASSED');
  },
};
