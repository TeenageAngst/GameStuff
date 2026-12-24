const assert = require('assert').strict;
const { sleep } = require('./harness');

async function waitForGame(page) {
  await page.waitForSelector('canvas');
  await page.waitForFunction(() =>
    window.player && window.rooms && window.gameState && window.menu &&
    window.saveGame && window.continueGame);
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

async function inputGate(page) {
  return page.evaluate(async () => {
    const { isInputBlocked } = await import('./src/systems/input.js');
    return isInputBlocked();
  });
}

async function moveRight(page) {
  await page.click('canvas');
  const before = await snapshot(page);
  await page.keyboard.down('ArrowRight');
  await sleep(200);
  await page.keyboard.up('ArrowRight');
  const after = await snapshot(page);
  assert(after.x > before.x, `Player did not move right: ${before.x} -> ${after.x}`);
}

module.exports = {
  async run(page) {
    await page.goto('http://localhost:3000');
    await waitForGame(page);

    // Give Q and E observable effects if the title incorrectly fails to gate
    // them. The interactable has no body, so it cannot impede later movement.
    await page.evaluate(() => {
      window.gameState.set('player', 'hasPrism', true);
      window.gameState.set('player', 'equipped', 'Aperture');
      window.__initialTitleInteracted = false;
      window.__initialTitleInteractable = window.k.add([
        window.k.rect(32, 32),
        window.k.pos(window.player.pos),
        window.k.area(),
        'interactable',
        {
          interact: () => { window.__initialTitleInteracted = true; },
        },
      ]);
    });
    await page.waitForFunction(() =>
      window.player.isColliding(window.__initialTitleInteractable));

    assert.equal(await page.evaluate(() => window.menu.activePanel), 'title');
    assert.equal(await inputGate(page), true);
    assert.equal(await page.evaluate(() => window.player.frozen), true);
    const before = await snapshot(page);

    await page.keyboard.down('ArrowRight');
    await sleep(150);
    await page.keyboard.up('ArrowRight');
    for (const key of ['Space', 'Shift', 'q', 'e']) {
      await page.keyboard.press(key);
      await sleep(75);
    }

    const after = await snapshot(page);
    assert.deepEqual(after, before,
      `Initial title allowed gameplay input: ${JSON.stringify({ before, after })}`);
    assert.equal(await page.evaluate(() => window.__initialTitleInteracted), false);
    console.log('PASS: initial title blocks movement, flare, dash, tool cycling, and interaction');

    await page.evaluate(() => window.__initialTitleInteractable.destroy());
    await page.click('#menu-new-game');
    await page.waitForFunction(() =>
      window.menu.activePanel === null && !window.player.frozen);
    assert.equal(await inputGate(page), false);
    await moveRight(page);
    console.log('PASS: New Game dismisses the title and restores gameplay input');

    // Save a valid run, reload into the title, and verify the Continue path
    // releases the same gate rather than only the New Game path.
    assert.equal(await page.evaluate(() => window.saveGame()), true);
    await page.reload();
    await waitForGame(page);
    assert.equal(await inputGate(page), true);
    assert.equal(await page.evaluate(() => window.player.frozen), true);
    await page.click('#menu-continue');
    await page.waitForFunction(() =>
      window.menu.activePanel === null && !window.player.frozen);
    assert.equal(await inputGate(page), false);
    await moveRight(page);
    console.log('PASS: Continue dismisses the title and restores gameplay input');
  },
};
