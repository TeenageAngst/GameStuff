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

async function positionAt(page, id) {
  await page.evaluate((objectId) => {
    const object = window.k.get(objectId).find((candidate) => candidate.exists());
    if (!object) throw new Error(`Missing interactable ${objectId}`);
    const anchor = object.anchor || 'topleft';
    window.player.nextVulnAt = Infinity;
    window.player.pos.x = anchor === 'center'
      ? object.pos.x
      : object.pos.x + object.width / 2;
    window.player.pos.y = anchor === 'center'
      ? object.pos.y
      : object.pos.y + object.height / 2;
  }, id);
  // Match the real E handler's target selection so a stale collision with a
  // previously visited door cannot intercept the intended interaction.
  await page.waitForFunction((objectId) => {
    const object = window.k.get(objectId).find((candidate) => candidate.exists());
    const first = window.k.get('interactable').find((candidate) =>
      candidate.exists() && window.player.isColliding(candidate));
    return object && first && first.tags.includes(objectId);
  }, id, { timeout: 5000 });
}

async function pressE(page, id) {
  await positionAt(page, id);
  await page.keyboard.press('e');
}

async function transition(page, doorId, roomId) {
  await pressE(page, doorId);
  await page.waitForFunction(() => window.rooms.isTransitioning(), null, { timeout: 2000 });
  await page.waitForFunction(
    (target) => window.rooms.currentRoom === target && !window.rooms.isTransitioning(),
    roomId,
    { timeout: 8000 },
  );
}

async function pressAndWait(page, key, stat, expected) {
  await page.keyboard.press(key);
  await page.waitForFunction(
    ({ stat: keyName, value }) => gameState.get('player', keyName) === value,
    { stat, value: expected },
    { timeout: 5000 },
  );
}

async function flag(page, room, key) {
  return page.evaluate(
    ({ roomId, stateKey }) => window.gameState.get(roomId, stateKey, false),
    { roomId: room, stateKey: key },
  );
}

async function getObjective(page) {
  return page.evaluate(async () => {
    const { getObjective } = await import('/src/systems/objective.js');
    return getObjective(window.gameState);
  });
}

async function waitForSeal(page, id) {
  await page.waitForFunction(
    (objectId) => window.k.get(objectId).some((object) => object.exists()),
    id,
    { timeout: 5000 },
  );
}

async function rotateDirector(page) {
  await page.evaluate(() => {
    const housing = window.k.get('empty.director.main')[0];
    const handle = window.k.get('room:empty').find((object) =>
      object !== housing && object.width === 30 && object.height === 4 &&
      typeof object.angle === 'number');
    if (!handle) throw new Error('Missing director handle');
    window.__verticalSliceDirectorHandle = handle;
    window.player.pos.x = handle.pos.x - 20;
    window.player.pos.y = handle.pos.y;
  });
  await page.waitForFunction(
    () => window.player.isColliding(window.__verticalSliceDirectorHandle),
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

async function completeEmpty(page) {
  await transition(page, 'main.door.south', 'empty');
  await pressE(page, 'empty.switch.red');
  await page.waitForFunction(() =>
    window.gameState.get('empty.light.red', 'lightOn', false) === true
  );
  await rotateDirector(page);
  await waitForSeal(page, 'empty.seal.memory');
  await pressE(page, 'empty.seal.memory');
  await page.waitForFunction(() =>
    window.gameState.get('empty', 'memorySeal', false) === true
  );
  assert.equal(await flag(page, 'empty', 'memorySeal'), true);
}

async function completeHallway(page) {
  await transition(page, 'main.door.east', 'hallway1');
  await page.evaluate(() => {
    window.player.nextVulnAt = Infinity;
    window.player.pos.x = 60;
    window.player.pos.y = 150;
  });
  await waitForSeal(page, 'hallway1.seal.memory');
  await pressE(page, 'hallway1.seal.memory');
  await page.waitForFunction(() =>
    window.gameState.get('hallway1', 'memorySeal', false) === true
  );
  assert.equal(await flag(page, 'hallway1', 'memorySeal'), true);
}

async function assertBothSeals(page) {
  assert.equal(await flag(page, 'empty', 'memorySeal'), true);
  assert.equal(await flag(page, 'hallway1', 'memorySeal'), true);
  assert.equal(await getObjective(page), 'Find the Prism in the mirror room.');
}

async function resourceState(page) {
  return page.evaluate(() => ({
    ammo: window.gameState.get('player', 'ammo'),
    power: window.gameState.get('player', 'power'),
    flares: window.k.get('flare').filter((object) => object.exists()).length,
    dash: window.player.shadowStep ?? null,
    frozen: window.player.frozen,
    room: window.rooms.currentRoom,
  }));
}

async function runMemoryOrder(page, order) {
  await loadGame(page);
  if (order === 'empty-first') {
    await completeEmpty(page);
    assert.equal(await flag(page, 'hallway1', 'memorySeal'), false);
    await transition(page, 'empty.door.north', 'main');
    await completeHallway(page);
  } else {
    await completeHallway(page);
    assert.equal(await flag(page, 'empty', 'memorySeal'), false);
    await transition(page, 'hallway1.door.west', 'main');
    await completeEmpty(page);
  }
  await assertBothSeals(page);

  if (order === 'empty-first') {
    await transition(page, 'hallway1.door.west', 'main');
  } else {
    await transition(page, 'empty.door.north', 'main');
  }
  assert.equal(await page.evaluate(() => window.rooms.currentRoom), 'main');
  assert.equal(await page.evaluate(() => window.rooms.isTransitioning()), false);
  await assertBothSeals(page);
  console.log(`PASS: ${order} memory-room order completes both seals and returns to main`);
}

async function runInputCoverage(page) {
  await loadGame(page);
  await transition(page, 'main.door.east', 'hallway1');
  assert.equal(await page.evaluate(() => window.rooms.currentRoom), 'hallway1');

  // Use the real keyboard controls after the hallway-first transition.
  await page.evaluate(() => {
    window.player.pos.x = 700;
    window.player.pos.y = 150;
    window.player.nextVulnAt = Infinity;
    window.player.lastMoveDirection = { x: 1, y: 0 };
    window.__verticalSliceStartX = window.player.pos.x;
  });
  await pressAndWait(page, 'Space', 'ammo', 2);
  assert.equal(await page.evaluate(() =>
    window.k.get('flare').some((object) => object.exists())), true);

  await page.keyboard.press('Shift');
  await page.waitForFunction(
    () => {
      const power = window.gameState.get('player', 'power');
      return power >= 75 && power <= 100 &&
        (window.player.shadowStep || window.player.pos.x > window.__verticalSliceStartX + 1);
    },
    null,
    { timeout: 5000 },
  );
  await page.waitForFunction(() => !window.player.shadowStep, null, { timeout: 5000 });
  console.log('PASS: hallway-first flow makes flare and shadow-step available');

  // Spend the remaining resources through the same real controls. Lit flares
  // can regenerate power during a dash, so assert the confirmed post-dash
  // range and actual dash movement rather than an exact intermediate value.
  await pressAndWait(page, 'Space', 'ammo', 1);
  await pressAndWait(page, 'Space', 'ammo', 0);
  for (const [beforePower, expected] of [[75, 50], [50, 25], [25, 0]]) {
    await page.evaluate((power) => {
      window.player.pos.x = 700;
      window.player.pos.y = 150;
      window.player.knockVX = 0;
      window.player.knockVY = 0;
      window.player.shadowStep = null;
      window.gameState.set('player', 'power', power);
      window.__verticalSliceDashStartX = window.player.pos.x;
    }, beforePower);
    await page.keyboard.press('Shift');
    await page.waitForFunction(
      ({ minimum }) => {
        const power = window.gameState.get('player', 'power');
        return power >= minimum && power <= 100 &&
          (window.player.shadowStep || window.player.pos.x > window.__verticalSliceDashStartX + 1);
      },
      { minimum: expected },
      { timeout: 5000 },
    );
    await page.waitForFunction(() => !window.player.shadowStep, null, { timeout: 5000 });
  }
  await page.waitForFunction(() =>
    !window.player.shadowStep && window.k.get('flare').every((object) => !object.exists())
  );
  // The zero-resource checks need a genuinely dark setup: earlier flares may
  // legitimately have regenerated power before they expired.
  await page.evaluate(() => {
    for (const lamp of window.k.get('lamp')) {
      if (lamp.exists() && lamp.lightOn) lamp.setLightOn(false, { checkpoint: false });
    }
    window.player.pos.x = 700;
    window.player.pos.y = 150;
    window.player.knockVX = 0;
    window.player.knockVY = 0;
    window.player.shadowStep = null;
    window.gameState.set('player', 'ammo', 0);
    window.gameState.set('player', 'power', 0);
  });

  // Real zero-resource keyboard presses must not create a flare or dash.
  const beforeKeyboard = await resourceState(page);
  assert.equal(beforeKeyboard.ammo, 0);
  assert.equal(beforeKeyboard.power, 0);
  await page.keyboard.press('Space');
  await sleep(100);
  assert.deepEqual(await resourceState(page), beforeKeyboard);
  await page.keyboard.press('Shift');
  await sleep(100);
  assert.deepEqual(await resourceState(page), beforeKeyboard);
  console.log('PASS: real Space and Shift presses are no-ops at zero resources');

  // Keep the direct API contract assertions alongside the keyboard coverage.
  const api = await page.evaluate(() => {
    const snapshot = () => ({
      ammo: window.gameState.get('player', 'ammo'),
      power: window.gameState.get('player', 'power'),
      flares: window.k.get('flare').filter((object) => object.exists()).length,
      dash: window.player.shadowStep ?? null,
      frozen: window.player.frozen,
      room: window.rooms.currentRoom,
    });
    const before = snapshot();
    const flare = window.resources.useFlare();
    const shadowStep = window.resources.shadowStep();
    return { before, flare, shadowStep, after: snapshot() };
  });
  assert.equal(api.flare, false);
  assert.equal(api.shadowStep, false);
  assert.deepEqual(api.after, api.before);
  console.log('PASS: exhausted ability APIs return false without side effects');

  // Use positioned players and real E presses for both exhausted-resource exits.
  await transition(page, 'hallway1.door.west', 'main');
  assert.equal(await page.evaluate(() => window.rooms.currentRoom), 'main');
  assert.equal(await page.evaluate(() => window.gameState.get('player', 'ammo')), 0);
  assert.equal(await page.evaluate(() => window.gameState.get('player', 'power')), 0);
  await transition(page, 'main.door.south', 'empty');
  assert.equal(await page.evaluate(() => window.rooms.currentRoom), 'empty');
  assert.equal(await page.evaluate(() => window.gameState.get('player', 'ammo')), 0);
  assert.equal(await page.evaluate(() => window.gameState.get('player', 'power')), 0);
  console.log('PASS: real E-key exits remain available with zero resources');
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await runMemoryOrder(page, 'empty-first');
    await runMemoryOrder(page, 'hallway-first');
    await runInputCoverage(page);

    assert.deepEqual(errors, [], `Browser errors: ${errors.join(' | ')}`);
    console.log('ALL VERTICAL SLICE TESTS PASSED');
  },
};
