const assert = require('assert').strict;

const SAVE_KEY = 'last-aperture-save';

async function waitForGame(page) {
  await page.waitForSelector('canvas');
  await page.waitForFunction(() =>
    window.player && window.rooms && window.gameState && window.menu &&
    window.saveGame && window.continueGame);
}

async function loadGame(page) {
  await page.goto('http://localhost:3000');
  await waitForGame(page);
  await page.click('canvas');
}

async function freshGame(page) {
  assert.equal(await page.evaluate(() => window.newGame()), true);
  await page.waitForFunction(() =>
    window.rooms.currentRoom === 'main' && window.menu.activePanel === null);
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

async function transition(page, doorId, target) {
  await interact(page, doorId);
  await page.waitForFunction(
    (room) => window.rooms.currentRoom === room && !window.rooms.isTransitioning(),
    target,
    { timeout: 8000 },
  );
}

async function storedSnapshot(page) {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw).snapshot : null;
  }, SAVE_KEY);
}

async function installSaveSpy(page) {
  await page.evaluate(() => {
    const original = window.saveStore.save;
    window.__originalSave = original;
    window.__saveCalls = 0;
    window.saveStore.save = (...args) => {
      window.__saveCalls += 1;
      return original(...args);
    };
  });
}

async function restoreSaveSpy(page) {
  await page.evaluate(() => {
    window.saveStore.save = window.__originalSave;
    delete window.__originalSave;
  });
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await loadGame(page);

    // The title and pause controls are the user-facing entry points, not just
    // the window globals used by older diagnostics.
    await page.click('#menu-new-game');
    await page.waitForFunction(() => window.menu.activePanel === null);
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), SAVE_KEY), null);

    await page.evaluate(() => {
      window.gameState.set('player', 'speed', 100);
      window.gameState.set('checkpoint', 'room', 'hallway1');
      window.gameState.set('checkpoint', 'spawn', { x: 800, y: 150 });
    });
    await page.click('#menu-pause-button');
    assert.equal(await page.locator('#menu-pause-panel').isVisible(), true);
    assert.equal(await page.evaluate(() => window.player.frozen), true);
    await page.click('#menu-save');
    assert.equal(await page.locator('#menu-status').textContent(), 'Saved.');
    const manuallySaved = await storedSnapshot(page);
    assert.equal(manuallySaved.player.speed, 100);
    assert.deepEqual(manuallySaved.checkpoint.spawn, { x: 800, y: 150 });
    await page.click('#menu-resume');
    assert.equal(await page.evaluate(() => window.player.frozen), false);

    // Reload and use the actual Continue button. The unsafe checkpoint must
    // remain unchanged even though the room manager chooses a safe spawn.
    await page.reload();
    await waitForGame(page);
    assert.equal(await page.locator('#menu-title-panel').isVisible(), true);
    await page.click('#menu-continue');
    await page.waitForFunction(() =>
      window.rooms.currentRoom === 'hallway1' && window.menu.activePanel === null);
    const continued = await page.evaluate(() => ({
      checkpoint: window.gameState.get('checkpoint', 'spawn'),
      room: window.rooms.currentRoom,
      x: window.player.pos.x,
      y: window.player.pos.y,
      speed: window.gameState.get('player', 'speed', 200),
    }));
    assert.equal(continued.room, 'hallway1');
    assert.deepEqual(continued.checkpoint, { x: 800, y: 150 });
    assert(Math.abs(continued.x - 150) <= 4, `Unsafe Continue x=${continued.x}`);
    assert(Math.abs(continued.y - 150) <= 4, `Unsafe Continue y=${continued.y}`);
    assert.equal(continued.speed, 100);
    assert.deepEqual((await storedSnapshot(page)).checkpoint.spawn, { x: 800, y: 150 });
    console.log('PASS: user-facing New Game, Pause, Save, Resume, Continue, and checkpoint preservation');

    await page.click('#menu-pause-button');
    await page.click('#menu-reset');
    await page.waitForFunction(() =>
      window.rooms.currentRoom === 'main' && window.menu.activePanel === null);
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), SAVE_KEY), null);
    assert.equal(await page.evaluate(() => window.player.speed), 200);
    console.log('PASS: user-facing Reset clears the save and returns to a fresh main room');

    // Valid JSON with invalid field content must not replace live state.
    await freshGame(page);
    await page.evaluate((key) => {
      window.gameState.set('player', 'speed', 200);
      localStorage.setItem(key, JSON.stringify({
        version: 1,
        snapshot: { player: { speed: { corrupt: true } } },
      }));
    }, SAVE_KEY);
    const invalid = await page.evaluate(() => {
      const before = window.gameState.snapshot();
      const speed = window.player.speed;
      const continued = window.continueGame();
      const direct = window.gameState.restore({ player: { speed: { corrupt: true } } });
      return {
        continued,
        direct,
        before,
        after: window.gameState.snapshot(),
        speed,
        afterSpeed: window.player.speed,
      };
    });
    assert.equal(invalid.continued, false);
    assert.equal(invalid.direct, false);
    assert.deepEqual(invalid.after, invalid.before);
    assert.equal(invalid.speed, 200);
    assert.equal(invalid.afterSpeed, 200);
    console.log('PASS: schema-corrupt saves return false without mutating live state');

    // Use both real narrative gem handlers, then reload and verify that the
    // journal is derived from the restored persistent flags.
    await freshGame(page);
    await interact(page, 'main.narrative.air');
    assert.equal(await page.evaluate(() =>
      window.gameState.get('main.narrative.air', 'read', false)), true);
    assert.equal((await storedSnapshot(page))['main.narrative.air'].read, true);

    await page.evaluate(() => {
      const restored = window.rooms.rewindTo(
        'mirror', window.rooms.getDefaultSpawn('mirror'), false);
      if (!restored) throw new Error('Could not enter mirror for narrative test');
      window.gameState.set('empty', 'memorySeal', true);
    });
    await interact(page, 'mirror.narrative.longing');
    assert.equal(await page.evaluate(() =>
      window.gameState.get('mirror.narrative.longing', 'read', false)), true);
    assert.equal((await storedSnapshot(page))['mirror.narrative.longing'].read, true);

    await page.reload();
    await waitForGame(page);
    assert.equal(await page.evaluate(() => window.continueGame()), true);
    await page.click('#menu-journal-button');
    assert.equal(await page.locator('#menu-journal-panel').isVisible(), true);
    const journal = await page.evaluate(() => ({
      ids: [...document.querySelectorAll('#menu-journal-list li')].map((item) =>
        item.dataset.entryId),
      text: document.querySelector('#menu-journal-list').textContent,
    }));
    assert(journal.ids.includes('main.narrative.air'));
    assert(journal.ids.includes('mirror.narrative.longing'));
    assert(journal.ids.includes('empty.seal.memory'));
    assert(journal.text.includes('The air feels heavy here...'));
    assert(journal.text.includes('A mirror remembers a home that no longer waits for you.'));
    assert(journal.text.includes('Warmth'));
    await page.click('#menu-close-journal');
    assert.equal(await page.locator('#menu-journal-panel').isVisible(), false);
    console.log('PASS: narrative read flags persist and the journal lists fragments and seals after Continue');

    // Establish a save with one ammo, then verify that spending the flare does
    // not overwrite it. Lamp recovery must write the recovered ammo automatically.
    await freshGame(page);
    await page.evaluate(() => {
      window.gameState.set('player', 'ammo', 1);
      if (!window.saveGame()) throw new Error('Could not establish ammo baseline');
    });
    await installSaveSpy(page);
    await page.click('canvas');
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.gameState.get('player', 'ammo') === 0);
    assert.equal(await page.evaluate(() => window.__saveCalls), 0);
    assert.equal((await storedSnapshot(page)).player.ammo, 1);
    console.log('PASS: flare spending does not trigger an ammo autosave');

    const beforeLamp = await page.evaluate(() => window.__saveCalls);
    await interact(page, 'main.environment.light');
    const afterLamp = await page.evaluate(() => ({
      calls: window.__saveCalls,
      ammo: window.gameState.get('player', 'ammo'),
      lightOn: window.gameState.get('main.environment.light', 'lightOn', false),
      checkpoint: window.gameState.get('checkpoint', 'room', null),
    }));
    assert(afterLamp.calls > beforeLamp, 'Lamp activation did not autosave');
    assert.equal(afterLamp.ammo, 3);
    assert.equal(afterLamp.lightOn, true);
    assert.equal(afterLamp.checkpoint, 'main');
    const lampSnapshot = await storedSnapshot(page);
    assert.equal(lampSnapshot.player.ammo, 3);
    assert.equal(lampSnapshot['main.environment.light'].lightOn, true);
    assert.equal(lampSnapshot.checkpoint.room, 'main');
    console.log('PASS: lamp/checkpoint activation and ammo recovery autosave the recovered state');

    const beforeTransition = await page.evaluate(() => window.__saveCalls);
    await transition(page, 'main.door.east', 'hallway1');
    assert((await page.evaluate(() => window.__saveCalls)) > beforeTransition,
      'Room transition did not autosave');
    const transitionSnapshot = await storedSnapshot(page);
    assert.equal(transitionSnapshot.room.current, 'hallway1');
    assert.equal(transitionSnapshot.checkpoint.room, 'hallway1');
    console.log('PASS: room transition autosaves the destination and checkpoint');

    await page.evaluate(() => {
      window.gameState.set('hallway1', 'sealUnlocked', true);
      window.player.nextVulnAt = Infinity;
    });
    await page.waitForFunction(() =>
      window.k.get('hallway1.seal.memory').some((object) => object.exists()));
    const beforeSeal = await page.evaluate(() => window.__saveCalls);
    await interact(page, 'hallway1.seal.memory');
    assert((await page.evaluate(() => window.__saveCalls)) > beforeSeal,
      'Memory-seal pickup did not autosave');
    assert.equal((await storedSnapshot(page)).hallway1.memorySeal, true);
    console.log('PASS: memory-seal pickup autosaves persistent progress');

    await restoreSaveSpy(page);
    assert.deepEqual(errors, [], `Browser errors: ${errors.join(' | ')}`);
    console.log('ALL SAVE FLOW REGRESSION TESTS PASSED');
  },
};
