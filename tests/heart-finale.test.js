const assert = require('assert').strict;
const { sleep } = require('./harness');

const LOCKED_TEXT = 'The Heart Lamp is silent. Align the three receptors and drive off the final wisp.';
const DRIVE_OFF_TEXT = 'The final wisp dissolves. The Heart Lamp is ready.';
const WAKE_TEXT = 'You wake the house with light. Morning returns to every room.';
const DREAM_TEXT = 'You leave the house dreaming in shadow. Its lanterns glow on.';

async function loadGame(page) {
  await page.goto('http://localhost:3000');
  await page.waitForFunction(() =>
    window.player && window.rooms && window.gameState && window.ui && window.resources);
  await page.click('canvas');
  await sleep(50);
}

async function interact(page, id) {
  return page.evaluate((objectId) => {
    const object = window.k.get(objectId).find((entry) => entry.exists());
    if (!object) throw new Error(`Missing ${objectId}`);
    return object.interact();
  }, id);
}

async function waitForRoom(page, target) {
  await page.waitForFunction((room) =>
    window.rooms.currentRoom === room && !window.rooms.isTransitioning(),
  target, { timeout: 8000 });
}

async function enterHeart(page) {
  // Use only required doors and seals. The optional narrative gem is present
  // but deliberately untouched, so an optional-gem gate would fail this route.
  const optionalGemPresent = await page.evaluate(() =>
    window.k.get('main.narrative.air').some((object) => object.exists()));
  assert.equal(optionalGemPresent, true);
  await page.evaluate(() => {
    window.gameState.set('empty', 'memorySeal', true);
    window.gameState.set('hallway1', 'memorySeal', true);
  });
  await interact(page, 'main.door.north');
  await waitForRoom(page, 'mirror');
  await interact(page, 'mirror.door.north');
  await waitForRoom(page, 'stair');
  await interact(page, 'stair.door.north');
  await waitForRoom(page, 'heart');

  await page.evaluate(() => {
    const lamp = window.k.get('heart.lamp.heart').find((object) => object.exists());
    const housing = window.k.get('heart.director.heart').find((object) => object.exists());
    const receptors = [0, 1, 2].map((index) =>
      window.k.get(`heart.receptor.${index}`).find((object) => object.exists()));
    if (!lamp || !housing || receptors.some((receptor) => !receptor)) {
      throw new Error('Heart finale objects are missing');
    }
    window.__heartFinale = { lamp, housing, director: housing.director, receptors };
    window.player.frozen = true;
    window.player.pos.x = 100;
    window.player.pos.y = 100;
    window.player.nextVulnAt = Infinity;
  });
}

async function assertLampLocked(page, context) {
  const snapshot = await page.evaluate(() => {
    const result = window.__heartFinale.lamp.interact();
    return {
      result,
      ending: window.gameState.get('heart', 'ending'),
      drivenOff: window.gameState.get('heart', 'wispDrivenOff', false),
      text: window.ui.text.text,
      choices: window.ui.choices,
    };
  });
  assert.equal(snapshot.result, false, context);
  assert.equal(snapshot.ending, undefined, context);
  assert.equal(snapshot.drivenOff, false, context);
  assert.equal(snapshot.text, LOCKED_TEXT, context);
  assert.deepEqual(snapshot.choices, [], context);
}

async function alignReceptors(page) {
  const angles = await page.evaluate(() => {
    const { housing, receptors } = window.__heartFinale;
    return receptors.map((receptor) => Math.atan2(
      receptor.pos.y - housing.pos.y,
      receptor.pos.x - housing.pos.x
    ));
  });
  for (let index = 0; index < angles.length; index++) {
    await page.evaluate((angle) => {
      window.__heartFinale.director.angle = angle;
    }, angles[index]);
    await page.waitForFunction((receptorIndex) =>
      window.__heartFinale.receptors[receptorIndex].active,
    index, { timeout: 4000 });
  }
  await page.waitForFunction(() => {
    const wisp = window.k.get('heart.enemy.final').find((object) => object.exists());
    return Boolean(wisp && wisp.health === 3);
  }, null, { timeout: 4000 });
  return page.evaluate(() => ({
    active: window.__heartFinale.receptors.map((receptor) => receptor.active),
    health: window.k.get('heart.enemy.final').find((object) => object.exists()).health,
    drivenOff: window.gameState.get('heart', 'wispDrivenOff', false),
    ending: window.gameState.get('heart', 'ending'),
  }));
}

async function driveOffFinalWisp(page) {
  const snapshot = await page.evaluate(() => {
    const hits = [];
    window.gameState.set('player', 'ammo', 3);
    for (let index = 0; index < 3; index++) {
      const wisp = window.k.get('heart.enemy.final').find((object) => object.exists());
      if (!wisp) throw new Error(`Final wisp missing before hit ${index + 1}`);
      window.player.pos.x = wisp.pos.x;
      window.player.pos.y = wisp.pos.y;
      const before = wisp.health;
      const used = window.resources.useFlare();
      hits.push({ before, after: wisp.health, exists: wisp.exists(), used });
    }
    return {
      hits,
      drivenOff: window.gameState.get('heart', 'wispDrivenOff', false),
      ending: window.gameState.get('heart', 'ending'),
      text: window.ui.text.text,
    };
  });
  assert.deepEqual(snapshot.hits, [
    { before: 3, after: 2, exists: true, used: true },
    { before: 2, after: 1, exists: true, used: true },
    { before: 1, after: 0, exists: false, used: true },
  ]);
  assert.equal(snapshot.drivenOff, true);
  assert.equal(snapshot.ending, undefined);
  await page.waitForFunction((text) => window.ui.text.text === text,
    DRIVE_OFF_TEXT, { timeout: 2000 });
  return snapshot;
}

async function chooseEnding(page, key, expected, epilogue) {
  const prompt = await page.evaluate(() => {
    const result = window.__heartFinale.lamp.interact();
    return {
      result,
      choices: window.ui.choices,
      ending: window.gameState.get('heart', 'ending'),
    };
  });
  assert.equal(prompt.result, true);
  assert.deepEqual(prompt.choices, ['wake', 'dream']);
  assert.equal(prompt.ending, undefined);
  await page.keyboard.press(key);
  await page.waitForFunction((choice) =>
    window.gameState.get('heart', 'ending') === choice,
  expected, { timeout: 2000 });
  const snapshot = await page.evaluate(() => ({
    ending: window.gameState.get('heart', 'ending'),
    text: window.ui.text.text,
  }));
  assert.equal(snapshot.ending, expected);
  assert.equal(snapshot.text, epilogue);
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    // First fresh game: gating, alignment, drive-off, and the wake ending.
    await loadGame(page);
    await enterHeart(page);
    await assertLampLocked(page, 'Heart Lamp unlocked before receptor alignment');
    const exposed = await alignReceptors(page);
    assert.deepEqual(exposed.active, [true, true, true]);
    assert.equal(exposed.health, 3);
    assert.equal(exposed.drivenOff, false);
    assert.equal(exposed.ending, undefined);
    console.log('PASS: three aligned receptors expose a health-3 final wisp');

    await assertLampLocked(page, 'Heart Lamp unlocked after alignment but before drive-off');
    console.log('PASS: Heart Lamp remains locked before alignment and before drive-off');
    await driveOffFinalWisp(page);
    console.log('PASS: three flare hits drive off the wisp and show its epilogue');
    await chooseEnding(page, '1', 'wake', WAKE_TEXT);
    console.log('PASS: wake choice sets heart.ending and shows the wake epilogue');

    // Second fresh game: independently verify dream without assuming that an
    // already chosen ending can be changed, and without optional gems.
    await loadGame(page);
    await enterHeart(page);
    await alignReceptors(page);
    await driveOffFinalWisp(page);
    await chooseEnding(page, '2', 'dream', DREAM_TEXT);
    console.log('PASS: dream choice sets heart.ending and shows the dream epilogue');
    console.log('PASS: finale completes without optional narrative gems');

    assert.deepEqual(errors, [], `Browser errors: ${errors.join(' | ')}`);
    console.log('ALL HEART FINALE TESTS PASSED');
  },
};
