const assert = require('assert').strict;

async function loadGame(page) {
  await page.goto('http://localhost:3000');
  await page.waitForFunction(() =>
    window.player && window.rooms && window.resources && window.gameState
  );
  await page.click('canvas');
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

async function pressAndWait(page, key, stat, expected) {
  await page.keyboard.press(key);
  await page.waitForFunction(
    ({ stat: keyName, value }) => gameState.get('player', keyName) === value,
    { stat, value: expected },
    { timeout: 5000 },
  );
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await loadGame(page);
    await transition(page, 'main.door.east', 'hallway1');
    assert.equal(await page.evaluate(() => rooms.currentRoom), 'hallway1');

    // Use the real keyboard controls after the hallway-first transition.
    await page.evaluate(() => {
      player.pos.x = 700;
      player.pos.y = 150;
      player.nextVulnAt = Infinity;
      player.lastMoveDirection = { x: 1, y: 0 };
      window.__verticalSliceStartX = player.pos.x;
    });
    await pressAndWait(page, 'Space', 'ammo', 2);
    assert.equal(await page.evaluate(() =>
      k.get('flare').some((object) => object.exists())), true);

    await page.keyboard.press('Shift');
    await page.waitForFunction(
      () =>
        gameState.get('player', 'power') === 75 &&
        (player.shadowStep || player.pos.x > window.__verticalSliceStartX + 1),
      null,
      { timeout: 5000 },
    );
    await page.waitForFunction(() => !player.shadowStep, null, { timeout: 5000 });
    console.log('PASS: hallway-first flow makes flare and shadow-step available');

    // Spend the remaining resources through the same controls.
    await pressAndWait(page, 'Space', 'ammo', 1);
    await pressAndWait(page, 'Space', 'ammo', 0);
    for (const expected of [50, 25, 0]) {
      await page.evaluate(() => {
        player.pos.x = 700;
        player.pos.y = 150;
      });
      await pressAndWait(page, 'Shift', 'power', expected);
      await page.waitForFunction(() => !player.shadowStep, null, { timeout: 5000 });
    }

    // Empty abilities are true no-ops, and the player can still leave.
    const empty = await page.evaluate(() => {
      const before = {
        ammo: gameState.get('player', 'ammo'),
        power: gameState.get('player', 'power'),
        flares: k.get('flare').filter((object) => object.exists()).length,
      };
      const flare = resources.useFlare();
      const shadowStep = resources.shadowStep();
      return {
        before,
        flare,
        shadowStep,
        after: {
          ammo: gameState.get('player', 'ammo'),
          power: gameState.get('player', 'power'),
          flares: k.get('flare').filter((object) => object.exists()).length,
          dash: player.shadowStep ?? null,
          frozen: player.frozen,
          room: rooms.currentRoom,
        },
      };
    });
    assert.equal(empty.before.ammo, 0);
    assert.equal(empty.before.power, 0);
    assert.equal(empty.flare, false);
    assert.equal(empty.shadowStep, false);
    assert.deepEqual(empty.after, {
      ammo: 0,
      power: 0,
      flares: empty.before.flares,
      dash: null,
      frozen: false,
      room: 'hallway1',
    });
    console.log('PASS: exhausted abilities return false without a dead end');

    await transition(page, 'hallway1.door.west', 'main');
    assert.equal(await page.evaluate(() => rooms.currentRoom), 'main');
    assert.deepEqual(errors, [], `Browser errors: ${errors.join(' | ')}`);
    console.log('ALL VERTICAL SLICE TESTS PASSED');
  },
};
