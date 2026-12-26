const assert = require('assert').strict;

const GAME_URL = 'http://localhost:3000';

async function waitForGame(page) {
  await page.waitForSelector('canvas');
  await page.waitForFunction(() =>
    window.player && window.rooms && window.gameState && window.menu && window.k);
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await page.goto(GAME_URL);
    await waitForGame(page);
    await page.click('canvas');
    await page.click('#menu-new-game');
    await page.waitForFunction(() => window.menu.activePanel === null);

    // Force a real builder exception after an untagged preview object has been
    // created. The previous room and its objects must survive the rollback.
    const result = await page.evaluate(async () => {
      const { ROOMS } = await import('./src/rooms.js');
      const originalBuild = ROOMS.empty.build;
      const previous = window.k.get('room:main').filter((object) => object.exists());
      const lampsBefore = window.k.get('main.environment.light')
        .filter((object) => object.exists()).length;
      let restored;
      try {
        ROOMS.empty.build = (k) => {
          k.add([k.rect(20, 20), k.pos(10, 10), 'test-untagged-preview']);
          throw new Error('test builder exception');
        };
        restored = window.rooms.rewindTo(
          'empty', window.rooms.getDefaultSpawn('empty'), false);
      } finally {
        ROOMS.empty.build = originalBuild;
      }
      return {
        restored: Boolean(restored),
        room: window.rooms.currentRoom,
        preview: window.k.get('test-untagged-preview')
          .filter((object) => object.exists()).length,
        previousKept: previous.every((object) => object.exists()),
        lampsBefore,
        lampsAfter: window.k.get('main.environment.light')
          .filter((object) => object.exists()).length,
      };
    });

    assert.equal(result.restored, false);
    assert.equal(result.room, 'main');
    assert.equal(result.preview, 0);
    assert.equal(result.previousKept, true);
    assert.equal(result.lampsAfter, result.lampsBefore);
    assert.deepEqual(errors, [], `Browser errors: ${errors.join(' | ')}`);
    console.log('PASS: builder exceptions remove untagged previews and preserve the current room');
  },
};
