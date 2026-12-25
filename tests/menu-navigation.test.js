const assert = require('assert').strict;

const GAME_URL = 'http://localhost:3000';

async function waitForGame(page) {
  await page.waitForSelector('canvas');
  await page.waitForFunction(() =>
    window.player && window.rooms && window.gameState && window.menu &&
    window.saveGame && window.continueGame);
}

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

async function holdKey(page, key, frames = 12) {
  await page.keyboard.down(key);
  await nextFrames(page, frames);
  await page.keyboard.up(key);
  await nextFrames(page, 2);
}

async function inputGate(page) {
  return page.evaluate(async () => {
    const { isInputBlocked } = await import('./src/systems/input.js');
    return isInputBlocked();
  });
}

async function menuState(page) {
  return page.evaluate(async () => {
    const { isInputBlocked } = await import('./src/systems/input.js');
    return {
      panel: window.menu.activePanel,
      frozen: window.player.frozen,
      blocked: isInputBlocked(),
      toolbarHidden: document.querySelector('#menu-toolbar').hidden,
      titleVisible: !document.querySelector('#menu-title-panel').hidden,
      newGameVisible: Boolean(document.querySelector('#menu-new-game').offsetParent),
    };
  });
}

async function waitForPanel(page, panel) {
  await page.waitForFunction((expected) => window.menu.activePanel === expected, panel);
}

async function assertHeldMovement(page) {
  // Kaplay receives keyboard input after the canvas has focus.
  await page.click('canvas');
  const before = await page.evaluate(() => window.player.pos.x);
  await holdKey(page, 'ArrowRight', 12);
  const after = await page.evaluate(() => window.player.pos.x);
  assert(after > before, `Held ArrowRight did not move the player: ${before} -> ${after}`);
}

async function clickHiddenControl(page, selector) {
  // The toolbar is intentionally hidden for title-origin panels. Invoke the
  // handler anyway to verify that hidden/public actions cannot release the gate.
  await page.evaluate((selector) => document.querySelector(selector).click(), selector);
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await page.goto(GAME_URL);
    await waitForGame(page);

    // Title-origin Journal remains modal even if hidden Pause/Resume handlers
    // are invoked programmatically.
    await page.evaluate(() => window.showJournal());
    let state = await menuState(page);
    assert.equal(state.panel, 'journal');
    assert.equal(state.toolbarHidden, true);
    assert.equal(state.frozen, true);
    assert.equal(state.blocked, true);

    await clickHiddenControl(page, '#menu-pause-button');
    state = await menuState(page);
    assert.equal(state.panel, 'journal');
    assert.equal(state.toolbarHidden, true);
    assert.equal(state.frozen, true);
    assert.equal(state.blocked, true);

    await clickHiddenControl(page, '#menu-resume');
    state = await menuState(page);
    assert.equal(state.panel, 'journal');
    assert.equal(state.toolbarHidden, true);
    assert.equal(state.frozen, true);
    assert.equal(state.blocked, true);
    console.log('PASS: title-origin Journal → Pause → Resume remains modal and blocked');

    // Closing the journal returns to the title, where New Game is explicit.
    await page.click('#menu-close-journal');
    await waitForPanel(page, 'title');
    state = await menuState(page);
    assert.equal(state.titleVisible, true);
    assert.equal(state.newGameVisible, true);
    assert.equal(state.frozen, true);
    assert.equal(state.blocked, true);

    await page.click('#menu-new-game');
    await page.waitForFunction(() =>
      window.menu.activePanel === null && !window.player.frozen);
    assert.equal(await inputGate(page), false);
    await assertHeldMovement(page);
    console.log('PASS: explicit New Game dismisses the title and restores held-key movement');

    // Save, reload into the title, and verify Continue is also an explicit
    // dismissal even after a title-origin Journal Pause/Resume attempt.
    assert.equal(await page.evaluate(() => window.saveGame()), true);
    await page.reload();
    await waitForGame(page);
    await page.evaluate(() => window.showJournal());
    await clickHiddenControl(page, '#menu-pause-button');
    await clickHiddenControl(page, '#menu-resume');
    state = await menuState(page);
    assert.equal(state.panel, 'journal');
    assert.equal(state.frozen, true);
    assert.equal(state.blocked, true);
    await page.click('#menu-close-journal');
    await waitForPanel(page, 'title');
    await page.click('#menu-continue');
    await page.waitForFunction(() =>
      window.menu.activePanel === null && !window.player.frozen);
    assert.equal(await inputGate(page), false);
    await assertHeldMovement(page);
    console.log('PASS: explicit Continue dismisses the title and restores held-key movement');

    // Pause → Controls → Journal → Close must return to Controls without
    // releasing the pause gate; Back then returns to Pause.
    await page.click('#menu-pause-button');
    await waitForPanel(page, 'pause');
    await page.click('#menu-controls');
    await waitForPanel(page, 'controls');
    await page.click('#menu-journal-button');
    await waitForPanel(page, 'journal');
    await page.click('#menu-close-journal');
    await waitForPanel(page, 'controls');
    state = await menuState(page);
    assert.equal(state.panel, 'controls');
    assert.equal(state.toolbarHidden, false);
    assert.equal(state.frozen, true);
    assert.equal(state.blocked, true);

    await page.click('#menu-close-controls');
    await waitForPanel(page, 'pause');
    state = await menuState(page);
    assert.equal(state.panel, 'pause');
    assert.equal(state.frozen, true);
    assert.equal(state.blocked, true);
    console.log('PASS: Pause → Controls → Journal → Close preserves the pause gate');

    // Resume is the explicit gameplay dismissal and must restore held-key
    // movement across animation frames.
    await page.click('#menu-resume');
    await page.waitForFunction(() =>
      window.menu.activePanel === null && !window.player.frozen);
    assert.equal(await inputGate(page), false);
    await assertHeldMovement(page);
    console.log('PASS: explicit Resume restores held-key movement');

    assert.deepEqual(errors, [], `Browser errors: ${errors.join(' | ')}`);
  },
};
