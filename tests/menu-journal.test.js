const assert = require('assert').strict;

const GAME_URL = 'http://localhost:3000';

async function waitForGame(page) {
  await page.waitForSelector('canvas');
  await page.waitForFunction(() =>
    window.player && window.rooms && window.gameState && window.menu &&
    window.saveGame && window.continueGame);
}

// Hold a key for actual animation frames rather than relying on a short press.
async function nextFrames(page, count = 3) {
  await page.evaluate((frames) => new Promise((resolve) => {
    let remaining = frames;
    function tick() {
      remaining -= 1;
      if (remaining <= 0) resolve();
      else requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }), count);
}

async function holdKey(page, key, frames = 10) {
  await page.keyboard.down(key);
  await nextFrames(page, frames);
  await page.keyboard.up(key);
  await nextFrames(page, 2);
}

async function pressKey(page, key) {
  await page.keyboard.press(key);
  await nextFrames(page, 2);
}

async function inputGate(page) {
  return page.evaluate(async () => {
    const { isInputBlocked } = await import('./src/systems/input.js');
    return isInputBlocked();
  });
}

async function snapshot(page) {
  return page.evaluate(() => ({
    x: window.player.pos.x,
    y: window.player.pos.y,
    ammo: window.gameState.get('player', 'ammo'),
    power: window.gameState.get('player', 'power'),
    equipped: window.player.equipped,
    flares: window.k.get('flare').filter((object) => object.exists()).length,
    dash: Boolean(window.player.shadowStep),
    frozen: window.player.frozen,
  }));
}

async function installProbe(page, flagName) {
  await page.evaluate((name) => {
    if (window.__menuProbe) window.__menuProbe.destroy();
    window[name] = false;
    window.__menuProbe = window.k.add([
      window.k.rect(32, 32),
      window.k.pos(window.player.pos),
      window.k.area(),
      'interactable',
      {
        interact: () => { window[name] = true; },
      },
    ]);
  }, flagName);
  await page.waitForFunction(() =>
    window.player.isColliding(window.__menuProbe));
}

async function removeProbe(page) {
  await page.evaluate(() => {
    if (window.__menuProbe) window.__menuProbe.destroy();
    window.__menuProbe = null;
  });
}

// Position using the same collision-target selection as the real E handler.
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
  await page.waitForFunction((objectId) => {
    const object = window.k.get(objectId).find((candidate) => candidate.exists());
    const first = window.k.get('interactable').find((candidate) =>
      candidate.exists() && window.player.isColliding(candidate));
    return object && first && first.tags.includes(objectId);
  }, id, { timeout: 5000 });
}

async function readGemWithKeyboard(page, id) {
  await positionAt(page, id);
  await page.keyboard.press('e');
  await page.waitForFunction((objectId) =>
    window.gameState.get(objectId, 'read', false) === true,
  id, { timeout: 5000 });
  await nextFrames(page, 2);
}

async function persistentSnapshot(page) {
  return page.evaluate(() => window.gameState.snapshot());
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await page.goto(GAME_URL);
    await waitForGame(page);

    assert.equal(await page.locator('#menu-title-panel').isVisible(), true);
    assert.equal(await page.locator('#menu-pause-panel').isVisible(), false);
    assert.equal(await page.locator('#menu-journal-panel').isVisible(), false);
    assert.equal(await page.evaluate(() => window.menu.activePanel), 'title');
    assert.equal(await inputGate(page), true);

    // Make Q and E observable if the initial title leaks input.
    await page.evaluate(() => {
      window.gameState.set('player', 'hasPrism', true);
      window.gameState.set('player', 'equipped', 'Aperture');
    });
    await installProbe(page, '__titleInteracted');
    const titleBefore = await snapshot(page);
    await holdKey(page, 'ArrowRight', 10);
    for (const key of ['Space', 'Shift', 'q', 'e']) {
      await pressKey(page, key);
    }
    const titleAfter = await snapshot(page);
    assert.deepEqual(titleAfter, titleBefore,
      `Initial title allowed gameplay input: ${JSON.stringify({ titleBefore, titleAfter })}`);
    assert.equal(await page.evaluate(() => window.__titleInteracted), false);
    console.log('PASS: title presentation and frame-spanning initial-title input blocking');

    await removeProbe(page);
    await page.click('#menu-new-game');
    await page.waitForFunction(() =>
      window.menu.activePanel === null && !window.player.frozen);
    assert.equal(await page.locator('#menu-title-panel').isVisible(), false);
    assert.equal(await inputGate(page), false);
    console.log('PASS: New Game dismisses the title and restores input');

    // Focus the canvas so Kaplay receives real keyboard input; the open menu
    // must still block that input rather than activating a focused button.
    await page.evaluate(() => {
      window.gameState.set('player', 'hasPrism', true);
      window.gameState.set('player', 'equipped', 'Aperture');
    });
    await installProbe(page, '__pauseInteracted');
    await page.click('#menu-pause-button');
    await page.waitForFunction(() =>
      window.menu.activePanel === 'pause' && window.player.frozen);
    assert.equal(await page.locator('#menu-pause-panel').isVisible(), true);
    assert.equal(await page.locator('#menu-title-panel').isVisible(), false);
    assert.equal(await page.locator('#menu-journal-panel').isVisible(), false);
    assert.equal(await inputGate(page), true);
    await page.click('canvas');
    const pauseBefore = await snapshot(page);
    await holdKey(page, 'ArrowRight', 10);
    for (const key of ['Space', 'Shift', 'q', 'e']) {
      await pressKey(page, key);
    }
    const pauseAfter = await snapshot(page);
    assert.deepEqual(pauseAfter, pauseBefore,
      `Pause allowed gameplay input: ${JSON.stringify({ pauseBefore, pauseAfter })}`);
    assert.equal(await page.evaluate(() => window.__pauseInteracted), false);
    console.log('PASS: pause presentation and frame-spanning pause input blocking');

    await removeProbe(page);
    await page.click('#menu-resume');
    await page.waitForFunction(() =>
      window.menu.activePanel === null && !window.player.frozen);
    assert.equal(await inputGate(page), false);
    await page.click('canvas');
    const resumeBefore = await snapshot(page);
    await holdKey(page, 'ArrowRight', 12);
    const resumeAfter = await snapshot(page);
    assert(resumeAfter.x > resumeBefore.x,
      `Resume did not restore held-key movement: ${resumeBefore.x} -> ${resumeAfter.x}`);
    console.log('PASS: Resume restores movement with ArrowRight held across frames');

    // Use the real gem handlers and real E keyboard input for both fragments.
    await readGemWithKeyboard(page, 'main.narrative.air');
    assert.equal(await page.evaluate(() =>
      window.gameState.get('main.narrative.air', 'read', false)), true);
    const rewound = await page.evaluate(() => window.rooms.rewindTo(
      'mirror', window.rooms.getDefaultSpawn('mirror'), false));
    assert(rewound, 'Could not enter mirror for narrative journal coverage');
    await page.waitForFunction(() => window.rooms.currentRoom === 'mirror');
    await readGemWithKeyboard(page, 'mirror.narrative.longing');
    assert.equal(await page.evaluate(() =>
      window.gameState.get('mirror.narrative.longing', 'read', false)), true);

    const beforeJournal = await persistentSnapshot(page);
    await page.click('#menu-journal-button');
    await page.waitForFunction(() => window.menu.activePanel === 'journal');
    assert.equal(await page.locator('#menu-journal-panel').isVisible(), true);
    assert.equal(await page.locator('#menu-pause-panel').isVisible(), false);
    assert.equal(await page.locator('#menu-title-panel').isVisible(), false);
    assert.equal(await inputGate(page), true);
    const journal = await page.evaluate(() => ({
      ids: [...document.querySelectorAll('#menu-journal-list li')].map((item) =>
        item.dataset.entryId),
      text: document.querySelector('#menu-journal-list').textContent,
    }));
    assert(journal.ids.includes('main.narrative.air'));
    assert(journal.ids.includes('mirror.narrative.longing'));
    assert(journal.text.includes('The air feels heavy here...'));
    assert(journal.text.includes('A mirror remembers a home that no longer waits for you.'));
    assert.deepEqual(await persistentSnapshot(page), beforeJournal,
      'Opening the journal changed persistent progression');

    await page.click('#menu-close-journal');
    await page.waitForFunction(() =>
      window.menu.activePanel === null && !window.player.frozen);
    assert.equal(await page.locator('#menu-journal-panel').isVisible(), false);
    assert.equal(await inputGate(page), false);
    assert.deepEqual(await persistentSnapshot(page), beforeJournal,
      'Closing the journal changed persistent progression');
    console.log('PASS: narrative read journal entries and close preserve progression');

    assert.deepEqual(errors, [], `Browser errors: ${errors.join(' | ')}`);
  },
};
