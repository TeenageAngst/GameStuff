const { fail, sleep, dismissTitle } = require('./harness');

module.exports = {
  async run(page) {
    await page.goto('http://localhost:3000');
    await page.waitForSelector('canvas');
    await page.click('canvas');
    await dismissTitle(page);

    // The narrative gem at [200, 200] is a 40x40 center-anchored static body
    // (see src/objects.js createGem). Its box spans x:[180,220], y:[180,220]
    // before bobbing. The player is a 32x32 body (half-extent 16).
    const OBJECT = { x: 200, y: 200, size: 40 };
    const PLAYER_HALF = 16;

    // --- Test 1: Head-on collision with the object. ---
    // Place the player to the right of the gem in a lane that overlaps its
    // bobbing range, then push left. The player must be blocked at the gem's
    // right edge (x = 220) and stop at x = 220 + 16 = 236.
    await page.evaluate(() => {
      window.player.pos.x = 300;
      window.player.pos.y = 208;
    });

    await page.keyboard.down('ArrowLeft');
    await sleep(1500);
    await page.keyboard.up('ArrowLeft');

    const posAfter = await page.evaluate(() => ({ x: window.player.pos.x, y: window.player.pos.y }));
    console.log(`Position after pushing into object: ${posAfter.x}, ${posAfter.y}`);

    const blockedX = OBJECT.x + OBJECT.size / 2 + PLAYER_HALF; // 236
    if (posAfter.x !== blockedX || posAfter.y !== 208) {
      fail(`Player did not stop at gem edge. Expected ${blockedX}, 208, got ${posAfter.x}, ${posAfter.y}`);
    }
    console.log('PASS: Player blocked by object (head-on collision)');

    // --- Test 2: Screen boundaries. ---
    await page.evaluate(() => { window.player.pos.x = 900; });
    await page.waitForFunction(() => window.player.pos.x === 784, { timeout: 2000 });
    console.log('PASS: Player clamped to right boundary (x = 784)');

    await page.evaluate(() => { window.player.pos.x = -100; });
    await page.waitForFunction(() => window.player.pos.x === 16, { timeout: 2000 });
    console.log('PASS: Player clamped to left boundary (x = 16)');

    await page.evaluate(() => { window.player.pos.y = -100; });
    await page.waitForFunction(() => window.player.pos.y === 16, { timeout: 2000 });
    console.log('PASS: Player clamped to top boundary (y = 16)');

    await page.evaluate(() => { window.player.pos.y = 700; });
    await page.waitForFunction(() => window.player.pos.y === 584, { timeout: 2000 });
    console.log('PASS: Player clamped to bottom boundary (y = 584)');

    console.log('ALL COLLISION AND BOUNDARY TESTS PASSED');
  },
};
