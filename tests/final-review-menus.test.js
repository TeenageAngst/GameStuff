const assert = require('assert').strict;
const { sleep } = require('./harness');

const GAME_URL = 'http://localhost:3000';
const SAVE_KEY = 'last-aperture-save';

async function waitForGame(page) {
  await page.waitForSelector('canvas');
  await page.waitForFunction(() =>
    window.player && window.rooms && window.gameState && window.menu && window.k);
}

async function loadGame(page) {
  await page.goto(GAME_URL);
  await waitForGame(page);
  await page.click('canvas');
}

async function reloadTitle(page) {
  await page.reload();
  await waitForGame(page);
}

async function startNewGame(page) {
  await page.click('#menu-new-game');
  await page.waitForFunction(() => window.menu.activePanel === null);
  await page.click('canvas');
}

async function menuState(page) {
  return page.evaluate(async () => {
    const { isInputBlocked } = await import('./src/systems/input.js');
    return {
      panel: window.menu.activePanel,
      frozen: window.player.frozen,
      blocked: isInputBlocked(),
      room: window.rooms.currentRoom,
      status: document.querySelector('#menu-status').textContent,
    };
  });
}

async function holdRight(page) {
  await page.click('canvas');
  const before = await page.evaluate(() => window.player.pos.x);
  await page.keyboard.down('ArrowRight');
  await sleep(250);
  await page.keyboard.up('ArrowRight');
  const after = await page.evaluate(() => window.player.pos.x);
  assert(after > before, `Held ArrowRight did not move: ${before} -> ${after}`);
}

async function continueFailure(page, mode) {
  await page.evaluate(() => window.saveGame());
  await reloadTitle(page);
  await page.evaluate((failureMode) => {
    window.rooms.rewindTo = failureMode === 'throw'
      ? () => { throw new Error('test Continue rebuild failure'); }
      : () => false;
  }, mode);
  await page.click('#menu-continue');
  await page.waitForFunction(() =>
    document.querySelector('#menu-status').textContent === 'No valid save found.');
  const state = await menuState(page);
  assert.equal(state.panel, 'title');
  assert.equal(state.frozen, true);
  assert.equal(state.blocked, true);
  assert.equal(state.room, 'main');
  assert.equal(state.status, 'No valid save found.');
}

async function resetFailure(page, mode) {
  await reloadTitle(page);
  await page.click('#menu-continue');
  await page.waitForFunction(() => window.menu.activePanel === null);
  await page.evaluate(() => {
    window.gameState.set('player', 'speed', 100);
    window.saveGame();
  });
  await page.click('#menu-pause-button');
  await page.evaluate((failureMode) => {
    if (failureMode === 'clear') {
      window.saveStore.clear = () => false;
    } else {
      window.rooms.rewindTo = () => { throw new Error('test Reset rebuild failure'); };
    }
  }, mode);
  await page.click('#menu-reset');
  await page.waitForFunction(() =>
    document.querySelector('#menu-status').textContent === 'Reset could not be completed.');
  const state = await menuState(page);
  assert.equal(state.panel, 'pause');
  assert.equal(state.frozen, true);
  assert.equal(state.blocked, true);
  assert.equal(state.status, 'Reset could not be completed.');
  const saved = await page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw).snapshot : null;
  }, SAVE_KEY);
  assert(saved, 'Failed Reset discarded the prior save');
  assert.equal(saved.player.speed, 100);
  assert.equal(await page.evaluate(() => window.player.speed), 100);
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await loadGame(page);
    await startNewGame(page);

    // Pause during the fade, allow the transition to finish while modal, then
    // Resume and verify real held-key movement.
    await page.evaluate(() => {
      window.k.get('main.door.south').find((object) => object.exists()).interact();
      window.showPause();
    });
    await page.waitForFunction(() => window.rooms.currentRoom === 'empty');
    await page.waitForFunction(() => !window.rooms.isTransitioning());
    let state = await menuState(page);
    assert.equal(state.panel, 'pause');
    assert.equal(state.frozen, true);
    assert.equal(state.blocked, true);
    await page.evaluate(() => { window.player.pos.x = 400; window.player.pos.y = 300; });
    await page.click('#menu-resume');
    await page.waitForFunction(() => !window.player.frozen);
    await holdRight(page);
    console.log('PASS: pause during fade stays modal and Resume restores held-key movement');

    // Both a false rebuild result and a thrown rebuild preserve the title gate.
    await continueFailure(page, 'false');
    await continueFailure(page, 'throw');
    console.log('PASS: failed Continue preserves title, room, and input blocking');

    // A failed clear and a thrown Reset rebuild both preserve pause and save data.
    await resetFailure(page, 'clear');
    await resetFailure(page, 'throw');
    console.log('PASS: failed Reset preserves pause, failure status, player state, and prior save');

    // New Game guidance and immediate locked-door/speed feedback.
    await reloadTitle(page);
    await startNewGame(page);
    const tutorial = await page.evaluate(() => window.ui.text.text);
    for (const word of ['Arrows', 'E', 'Space', 'Shift']) {
      assert(tutorial.includes(word), `Tutorial is missing ${word}`);
    }
    await page.evaluate(() =>
      window.k.get('main.door.north').find((object) => object.exists()).interact());
    const locked = await page.evaluate(() => window.ui.text.text);
    assert(locked.toLowerCase().includes('locked'));

    const speedBefore = await page.evaluate(() => window.player.speed);
    assert.equal(speedBefore, 200);
    await page.evaluate(() => {
      const gem = window.k.get('main.stat.speed').find((object) => object.exists());
      window.__speedGem = gem;
      window.player.pos.x = gem.pos.x;
      window.player.pos.y = gem.pos.y;
      window.player.frozen = false;
    });
    await page.waitForFunction(() => window.player.isColliding(window.__speedGem));
    await page.click('canvas');
    await page.keyboard.press('e');
    await page.waitForFunction(() => window.player.speed === 100);
    assert.equal(await page.evaluate(() =>
      window.gameState.get('player', 'speed', 200)), 100);
    console.log('PASS: New Game guidance, locked-door text, and real E speed toggle');

    // Browser-level schema checks for the confirmed corrupt-save cases.
    const validation = await page.evaluate(async () => {
      const { validateSnapshot } = await import('./src/state.js');
      return {
        valid: validateSnapshot({
          checkpoint: { room: 'main', spawn: { x: 1, y: 2 } },
          'empty.director.main': { angle: 1.2, initialAngle: 0 },
        }),
        equipped: validateSnapshot({ player: { equipped: 'laser' } }),
        angle: validateSnapshot({ 'empty.director.main': { angle: '1.2' } }),
        initialAngle: validateSnapshot({ 'empty.director.main': { initialAngle: '0' } }),
        checkpointRoom: validateSnapshot({ checkpoint: { room: 'void' } }),
        currentRoom: validateSnapshot({ room: { current: 'void' } }),
        roomBucket: validateSnapshot({ void: { memorySeal: true } }),
      };
    });
    assert.equal(validation.valid, true);
    for (const key of [
      'equipped', 'angle', 'initialAngle', 'checkpointRoom', 'currentRoom', 'roomBucket',
    ]) assert.equal(validation[key], false, key);
    console.log('PASS: snapshot validation accepts valid data and rejects bad values');

    assert.deepEqual(errors, [], `Browser errors: ${errors.join(' | ')}`);
  },
};
