const assert = require('assert').strict;
const { sleep } = require('./harness');

async function interact(page, id) {
  await page.evaluate((objectId) => {
    const object = window.k.get(objectId)[0];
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

async function snapshotTransient(page) {
  return page.evaluate(() => {
    const active = (object) => object.exists();
    const enemies = window.k.get('enemy').filter(active);
    const pistons = window.k.get('room:hallway1').filter((object) =>
      active(object) && object.tags &&
      object.tags.some((tag) => tag.startsWith('hallway1.wall.')));
    window.__persistenceTransient = { enemies, pistons };
    return { enemyCount: enemies.length, pistonCount: pistons.length };
  });
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await page.goto('http://localhost:3000');
    await page.waitForSelector('canvas');
    await page.waitForFunction(() =>
      window.player && window.rooms && window.gameState);
    await page.click('canvas');

    // Exercise the real main-room interaction handlers, then verify both the
    // live objects and the values exposed through the persistent store.
    await interact(page, 'main.environment.light');
    await interact(page, 'main.stat.speed');
    const mainAfterInteraction = await page.evaluate(() => ({
      lampOn: window.k.get('main.environment.light')[0].lightOn,
      savedLamp: window.gameState.get('main.environment.light', 'lightOn', false),
      speed: window.player.speed,
      savedSpeed: window.gameState.get('player', 'speed', 200),
    }));
    assert.deepEqual(mainAfterInteraction, {
      lampOn: true,
      savedLamp: true,
      speed: 100,
      savedSpeed: 100,
    });
    console.log('PASS: main lamp and speed gem interactions save state');

    await transition(page, 'main.door.south', 'empty');

    // Use the wall switch itself to toggle its lamp and nub.
    await interact(page, 'empty.switch.red');
    const switchAfterInteraction = await page.evaluate(() => {
      const plate = window.k.get('empty.switch.red')[0];
      const redLamp = window.k.get('empty.light.red')[0];
      const nub = window.k.get('room:empty').find((object) =>
        object.width === 6 && object.height === 10);
      if (!nub) throw new Error('Switch nub not found');
      return {
        lampOn: redLamp.lightOn,
        savedLamp: window.gameState.get('empty.light.red', 'lightOn', false),
        nubOn: window.gameState.get('empty.switch.red', 'nubOn', false),
        nubY: nub.pos.y,
        plateY: plate.pos.y,
      };
    });
    assert.equal(switchAfterInteraction.lampOn, true);
    assert.equal(switchAfterInteraction.savedLamp, true);
    assert.equal(switchAfterInteraction.nubOn, true);
    assert.equal(switchAfterInteraction.nubY, switchAfterInteraction.plateY - 5);
    console.log('PASS: wall switch interaction saves lamp and nub state');

    // Locate the director's separate handle and put the player against it.
    // The director update must observe a real player/handle collision before
    // it saves an angle; no state value is seeded by this test.
    await page.evaluate(() => {
      const housing = window.k.get('empty.director.main')[0];
      const handle = window.k.get('room:empty').find((object) =>
        object !== housing && object.width === 30 && object.height === 4 &&
        typeof object.angle === 'number');
      if (!handle) throw new Error('Director handle not found');
      window.__persistenceHandle = handle;
      window.player.pos.x = handle.pos.x - 20;
      window.player.pos.y = handle.pos.y;
    });
    await page.waitForFunction(
      () => window.player.isColliding(window.__persistenceHandle),
      null,
      { timeout: 5000 },
    );
    await page.waitForFunction(() => {
      const angle = window.gameState.get('empty.director.main', 'angle', 0);
      return Number.isFinite(angle) && Math.abs(angle) > 0.0001;
    }, null, { timeout: 5000 });
    const directorAfterPush = await page.evaluate(() => {
      const housing = window.k.get('empty.director.main')[0];
      const angle = window.gameState.get('empty.director.main', 'angle', 0);
      return { angle, housingAngle: housing.angle };
    });
    assert(Math.abs(directorAfterPush.angle) > 0.0001);
    assert(Math.abs(
      directorAfterPush.housingAngle - directorAfterPush.angle * 180 / Math.PI,
    ) < 0.001);
    console.log('PASS: pushing the director handle saves its radian angle');

    // Move away from the handle before leaving so the saved angle is stable.
    await page.evaluate(() => {
      window.player.pos.x = 100;
      window.player.pos.y = 500;
    });
    await sleep(100);
    const savedDirectorAngle = await page.evaluate(() =>
      window.gameState.get('empty.director.main', 'angle', 0));

    // Reset the live value so re-entry must restore speed from the player
    // bucket rather than merely retaining it on the persistent player object.
    await page.evaluate(() => { window.player.speed = 200; });
    await transition(page, 'empty.door.north', 'main');
    const mainAfterReturn = await page.evaluate(() => ({
      lampOn: window.k.get('main.environment.light')[0].lightOn,
      savedLamp: window.gameState.get('main.environment.light', 'lightOn', false),
      speed: window.player.speed,
      savedSpeed: window.gameState.get('player', 'speed', 200),
    }));
    assert.deepEqual(mainAfterReturn, mainAfterInteraction);
    console.log('PASS: main lamp and speed survive a room round trip');

    await transition(page, 'main.door.south', 'empty');
    const emptyAfterReturn = await page.evaluate(() => {
      const housing = window.k.get('empty.director.main')[0];
      const redLamp = window.k.get('empty.light.red')[0];
      const nub = window.k.get('room:empty').find((object) =>
        object.width === 6 && object.height === 10);
      return {
        lampOn: redLamp.lightOn,
        savedLamp: window.gameState.get('empty.light.red', 'lightOn', false),
        nubOn: window.gameState.get('empty.switch.red', 'nubOn', false),
        nubY: nub && nub.pos.y,
        angle: window.gameState.get('empty.director.main', 'angle', 0),
        housingAngle: housing.angle,
      };
    });
    assert.equal(emptyAfterReturn.lampOn, true);
    assert.equal(emptyAfterReturn.savedLamp, true);
    assert.equal(emptyAfterReturn.nubOn, true);
    assert.equal(emptyAfterReturn.nubY, switchAfterInteraction.nubY);
    assert(Math.abs(emptyAfterReturn.angle - savedDirectorAngle) < 0.0001);
    assert(Math.abs(
      emptyAfterReturn.housingAngle - emptyAfterReturn.angle * 180 / Math.PI,
    ) < 0.001);
    console.log('PASS: switch, nub, and director angle survive re-entry');

    // Enter the hallway and retain references to its transient entities.
    await transition(page, 'empty.door.north', 'main');
    await transition(page, 'main.door.east', 'hallway1');
    const transientBefore = await snapshotTransient(page);
    assert(transientBefore.enemyCount > 0);
    assert(transientBefore.pistonCount > 0);

    await transition(page, 'hallway1.door.west', 'main');
    const transientGone = await page.evaluate(() => {
      const { enemies, pistons } = window.__persistenceTransient;
      return {
        enemiesGone: enemies.every((enemy) => !enemy.exists()),
        pistonsGone: pistons.every((piston) => !piston.exists()),
      };
    });
    assert(transientGone.enemiesGone);
    assert(transientGone.pistonsGone);
    console.log('PASS: hallway enemies and pistons are destroyed on departure');

    await transition(page, 'main.door.east', 'hallway1');
    const transientAfter = await page.evaluate(() => {
      const previous = window.__persistenceTransient;
      const active = (object) => object.exists();
      const enemies = window.k.get('enemy').filter(active);
      const pistons = window.k.get('room:hallway1').filter((object) =>
        active(object) && object.tags &&
        object.tags.some((tag) => tag.startsWith('hallway1.wall.')));
      return {
        enemyCount: enemies.length,
        pistonCount: pistons.length,
        enemiesRecreated: enemies.every((enemy) => !previous.enemies.includes(enemy)),
        pistonsRecreated: pistons.every((piston) => !previous.pistons.includes(piston)),
      };
    });
    assert.equal(transientAfter.enemyCount, transientBefore.enemyCount);
    assert.equal(transientAfter.pistonCount, transientBefore.pistonCount);
    assert(transientAfter.enemiesRecreated);
    assert(transientAfter.pistonsRecreated);
    console.log('PASS: hallway enemies and pistons are recreated on re-entry');

    assert.deepEqual(errors, []);
    console.log('ALL PERSISTENT ROOM STATE TESTS PASSED');
  },
};
