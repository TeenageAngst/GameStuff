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

async function openAndWait(page, doorId, target) {
  const result = await interactDoor(page, doorId);
  assert.equal(result.result, true);
  assert.equal(result.opened, true);
  assert.equal(result.savedOpened, true);
  await waitForRoom(page, target);
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await loadGame(page);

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
    console.log('PASS: two memory seals open the mirror door and enter mirror');

    await openAndWait(page, 'mirror.door.north', 'stair');
    await openAndWait(page, 'stair.door.north', 'heart');
    const heartLamp = await page.evaluate(() =>
      window.k.get('heart.lamp.heart').some((object) => object.exists()));
    assert.equal(heartLamp, true);
    console.log('PASS: mirror -> stair -> heart route completes with transitions false');

    assert.deepEqual(errors, [], `Browser errors: ${errors.join(' | ')}`);
    console.log('ALL CONTENT PROGRESSION TESTS PASSED');
  },
};
