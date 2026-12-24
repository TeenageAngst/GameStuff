const assert = require('assert').strict;

async function loadGame(page) {
  await page.goto('http://localhost:3000');
  await page.waitForSelector('canvas');
  await page.waitForFunction(() =>
    window.player && window.rooms && window.gameState);
  await page.click('canvas');
}

async function setSeals(page, empty, hallway1) {
  await page.evaluate(({ emptySeal, hallwaySeal }) => {
    window.gameState.set('empty', 'memorySeal', emptySeal);
    window.gameState.set('hallway1', 'memorySeal', hallwaySeal);
  }, { emptySeal: empty, hallwaySeal: hallway1 });
}

async function interactDoor(page, id) {
  return page.evaluate((objectId) => {
    const door = window.k.get(objectId).find((object) =>
      object.exists() && object.isDoor);
    if (!door) throw new Error(`Missing door ${objectId}`);
    const result = door.interact();
    return {
      result,
      room: window.rooms.currentRoom,
      transitioning: window.rooms.isTransitioning(),
      opened: door.opened,
      savedOpened: window.gameState.get(objectId, 'opened', false),
    };
  }, id);
}

async function assertLocked(page, empty, hallway1) {
  await setSeals(page, empty, hallway1);
  const result = await interactDoor(page, 'main.door.north');
  assert.equal(result.result, false);
  assert.equal(result.room, 'main');
  assert.equal(result.transitioning, false);
  assert.equal(result.opened, false);
  assert.equal(result.savedOpened, false);
}

async function waitForRoom(page, target) {
  await page.waitForFunction((room) =>
    window.rooms.currentRoom === room && !window.rooms.isTransitioning(),
  target, { timeout: 8000 });
  const state = await page.evaluate(() => ({
    room: window.rooms.currentRoom,
    transitioning: window.rooms.isTransitioning(),
  }));
  assert.equal(state.room, target);
  assert.equal(state.transitioning, false);
}

async function assertArrivalTextsRegistered(page) {
  const ids = [
    'main.door.north', 'mirror.door.south', 'mirror.door.north',
    'stair.door.south', 'stair.door.north', 'heart.door.south',
  ];
  const missing = await page.evaluate(async (doorIds) => {
    const { TEXTS } = await import('/src/texts.js');
    return doorIds.filter((id) =>
      typeof TEXTS[id] !== 'string' || TEXTS[id].length === 0);
  }, ids);
  assert.deepEqual(missing, []);
}

async function assertArrivalMessage(page, expected) {
  await page.waitForFunction((message) => {
    const ui = window.ui;
    return ui && ui.text.text === message &&
      ui.text.opacity === 1 && ui.msgBox.opacity === 1;
  }, expected, { timeout: 2000 });
}

async function openAndWait(page, doorId, target, expectedMessage) {
  const result = await interactDoor(page, doorId);
  assert.equal(result.result, true);
  assert.equal(result.opened, true);
  assert.equal(result.savedOpened, true);
  await waitForRoom(page, target);
  if (expectedMessage) await assertArrivalMessage(page, expectedMessage);
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await loadGame(page);
    await assertArrivalTextsRegistered(page);

    await assertLocked(page, false, false);
    await assertLocked(page, true, false);
    await assertLocked(page, false, true);
    console.log('PASS: mirror door stays locked with zero or one memory seal');

    await setSeals(page, true, true);
    const unlocked = await interactDoor(page, 'main.door.north');
    assert.equal(unlocked.result, true);
    assert.equal(unlocked.opened, true);
    assert.equal(unlocked.savedOpened, true);
    await waitForRoom(page, 'mirror');
    await assertArrivalMessage(page, 'A mirror room waits ahead.');
    console.log('PASS: two memory seals open the mirror door and display its arrival text');

    // Returning reconstructs main and its door from persistent state.
    await openAndWait(page, 'mirror.door.south', 'main', 'Back to the front room.');
    await setSeals(page, false, true);
    const reopened = await interactDoor(page, 'main.door.north');
    assert.equal(reopened.result, true);
    assert.equal(reopened.opened, true);
    assert.equal(reopened.savedOpened, true);
    await waitForRoom(page, 'mirror');
    await assertArrivalMessage(page, 'A mirror room waits ahead.');
    console.log('PASS: opened door survives reconstruction and permits transition after canOpen becomes false');

    // The confirmed progression gates reject both a missing Prism and a
    // missing mirror puzzle before any fixture flags are supplied.
    const noPrism = await interactDoor(page, 'mirror.door.north');
    assert.equal(noPrism.result, false);
    assert.equal(noPrism.opened, false);
    await page.evaluate(() => window.gameState.set('player', 'hasPrism', true));
    const noPuzzle = await interactDoor(page, 'mirror.door.north');
    assert.equal(noPuzzle.result, false);
    assert.equal(noPuzzle.opened, false);
    console.log('PASS: mirror north door rejects missing Prism and incomplete split-beam puzzle');

    // This test focuses on door semantics and arrival messages. The full
    // player-facing mirror/stair route is covered by finale-regression.test.js.
    await page.evaluate(() => {
      window.gameState.set('empty', 'memorySeal', true);
      window.gameState.set('hallway1', 'memorySeal', true);
      window.gameState.set('mirror', 'receptorsAligned', true);
      window.gameState.set('stair', 'gauntletComplete', true);
    });
    await openAndWait(page, 'mirror.door.north', 'stair', 'A dark stair waits ahead.');

    // The Heart approach requires both the third seal and gauntlet completion.
    const noMirrorSeal = await interactDoor(page, 'stair.door.north');
    assert.equal(noMirrorSeal.result, false);
    assert.equal(noMirrorSeal.opened, false);
    await page.evaluate(() => {
      window.gameState.set('mirror', 'memorySeal', true);
      window.gameState.set('stair', 'gauntletComplete', false);
    });
    const noGauntlet = await interactDoor(page, 'stair.door.north');
    assert.equal(noGauntlet.result, false);
    assert.equal(noGauntlet.opened, false);
    await page.evaluate(() => window.gameState.set('stair', 'gauntletComplete', true));
    await openAndWait(page, 'stair.door.north', 'heart', 'The Heart Lamp waits ahead.');
    const heartLamp = await page.evaluate(() =>
      window.k.get('heart.lamp.heart').some((object) => object.exists()));
    assert.equal(heartLamp, true);
    console.log('PASS: mirror -> stair -> heart route completes with all progression flags');

    // Exercise the remaining new return-door arrival messages as well.
    await openAndWait(page, 'heart.door.south', 'stair', 'Back up the dark stair.');
    await openAndWait(page, 'stair.door.south', 'mirror', 'Back to the mirror room.');
    console.log('PASS: all new door arrival messages are registered and displayed');

    assert.deepEqual(errors, [], `Browser errors: ${errors.join(' | ')}`);
    console.log('ALL CONTENT PROGRESSION TESTS PASSED');
  },
};
