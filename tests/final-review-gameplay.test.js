const assert = require('assert').strict;
const GAME_URL = 'http://localhost:3000';

async function waitForGame(page) {
  await page.waitForSelector('canvas');
  await page.waitForFunction(() =>
    window.player && window.rooms && window.gameState && window.menu && window.k);
}

async function loadGame(page) {
  await page.goto(GAME_URL);
  await waitForGame(page);
  await page.click('canvas');
  await page.click('#menu-new-game');
  await page.waitForFunction(() => window.menu.activePanel === null);
  await page.click('canvas');
}

async function reloadAndStart(page) {
  await page.reload();
  await waitForGame(page);
  await page.click('#menu-new-game');
  await page.waitForFunction(() => window.menu.activePanel === null);
  await page.click('canvas');
}

async function frames(page, count = 4) {
  await page.evaluate((n) => new Promise((resolve) => {
    let left = n;
    function tick() {
      if (--left <= 0) resolve();
      else requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }), count);
}

async function checkPrismCycle(page) {
  await page.evaluate(() => {
    window.rooms.rewindTo('mirror', window.rooms.getDefaultSpawn('mirror'), false);
    window.gameState.set('player', 'hasPrism', true);
    window.gameState.set('player', 'equipped', 'Prism');
    window.gameState.set('player', 'prismDeployed', true);
  });
  await frames(page, 5);
  const before = await page.evaluate(() => {
    const housing = window.k.get('mirror.director.main').find((object) => object.exists());
    const socket = window.k.get('mirror.director.main.prismSocket')
      .find((object) => object.exists());
    return {
      targets: housing.beamTargets.length,
      deployed: housing.director.prismDeployed,
      socket: socket.deployed,
    };
  });
  assert.deepEqual(before, { targets: 2, deployed: true, socket: true });

  await page.click('canvas');
  await page.keyboard.press('q');
  await page.waitForFunction(() => window.player.equipped === 'Aperture');
  await frames(page, 3);
  const after = await page.evaluate(() => {
    const housing = window.k.get('mirror.director.main').find((object) => object.exists());
    const socket = window.k.get('mirror.director.main.prismSocket')
      .find((object) => object.exists());
    return {
      equipped: window.player.equipped,
      deployed: window.player.prismDeployed,
      stored: window.gameState.get('player', 'prismDeployed', false),
      director: housing.director.prismDeployed,
      targets: housing.beamTargets.length,
      socket: socket.deployed,
      hud: document.querySelector('#hud-item-name').textContent,
    };
  });
  assert.deepEqual(after, {
    equipped: 'Aperture', deployed: false, stored: false, director: false,
    targets: 1, socket: false, hud: 'Aperture',
  });
  console.log('PASS: Q to Aperture clears deployment and synchronizes beams, socket, and HUD');
}

async function checkInteractionFilter(page) {
  await reloadAndStart(page);
  await page.evaluate(() => {
    const k = window.k;
    window.__interactionHits = { destroyed: 0, other: 0, live: 0 };
    window.player.pos.x = 700;
    window.player.pos.y = 500;
    const stale = k.add([
      k.rect(32, 32), k.pos(700, 500), k.area(), k.body({ isStatic: true }),
      'interactable', 'room:main',
      { interact: () => { window.__interactionHits.destroyed++; } },
    ]);
    stale.destroy();
    window.__otherLamp = window.createLight('empty.test.otherLamp', [700, 500]);
    window.__liveLamp = window.createLight('main.test.liveLamp', [700, 500]);
  });
  await page.waitForFunction(() => window.player.isColliding(window.__liveLamp));
  await page.click('canvas');
  await page.keyboard.press('e');
  await page.waitForFunction(() => window.__liveLamp.lightOn);
  const result = await page.evaluate(() => ({
    destroyed: window.__interactionHits.destroyed,
    other: window.__otherLamp.lightOn,
    live: window.__liveLamp.lightOn,
  }));
  assert.deepEqual(result, { destroyed: 0, other: false, live: true });
  console.log('PASS: destroyed and foreign-room targets cannot mask a live overlapping lamp');
}

async function checkListenerWarden(page) {
  await reloadAndStart(page);
  await page.evaluate(() => {
    window.player.nextVulnAt = Infinity;
    window.gameState.set('player', 'hasPrism', true);
    window.gameState.set('player', 'equipped', 'Prism');
    window.gameState.set('player', 'prismDeployed', true);
    window.gameState.set('heart', 'receptorsAligned', true);
    window.gameState.set('heart', 'wispDrivenOff', false);
    window.rooms.rewindTo('heart', window.rooms.getDefaultSpawn('heart'), false);
  });
  await page.waitForFunction(() =>
    window.k.get('heart.enemy.final').some((object) => object.exists()));

  const before = await page.evaluate(() => {
    const wisp = window.k.get('heart.enemy.final').find((object) => object.exists());
    window.player.pos.x = 400;
    window.player.pos.y = 560;
    window.player.frozen = true;
    window.__flareOrigin = { x: 400, y: 560 };
    window.__flareBeforeDistance = Math.hypot(
      wisp.pos.x - window.__flareOrigin.x,
      wisp.pos.y - window.__flareOrigin.y
    );
    return {
      behavior: wisp.behavior,
      listener: wisp.listener,
      warden: wisp.warden,
      health: wisp.health,
      distance: window.__flareBeforeDistance,
    };
  });
  assert.equal(before.behavior, 'listener-warden');
  assert.equal(before.listener, true);
  assert.equal(before.warden, true);
  assert.equal(before.health, 3);
  assert(before.distance > 220 && before.distance <= 420,
    `Flare fixture must be audible but outside damage radius: ${before.distance}`);

  await page.click('canvas');
  await page.keyboard.press('Space');
  await page.waitForFunction(() => window.gameState.get('player', 'ammo') === 2);
  await page.waitForFunction(() => {
    const wisp = window.k.get('heart.enemy.final').find((object) => object.exists());
    if (!wisp) return false;
    const distance = Math.hypot(
      wisp.pos.x - window.__flareOrigin.x,
      wisp.pos.y - window.__flareOrigin.y
    );
    return distance < window.__flareBeforeDistance - 5;
  }, null, { timeout: 4000 });
  const after = await page.evaluate(() => {
    const wisp = window.k.get('heart.enemy.final').find((object) => object.exists());
    return {
      health: wisp.health,
      distance: Math.hypot(
        wisp.pos.x - window.__flareOrigin.x,
        wisp.pos.y - window.__flareOrigin.y
      ),
    };
  });
  assert.equal(after.health, 3, 'Audible-only flare should not damage the listener');
  assert(after.distance < before.distance, 'Listener did not investigate the real flare origin');
  console.log('PASS: final listener-warden investigates the real flare origin');
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await loadGame(page);
    await checkPrismCycle(page);
    await checkInteractionFilter(page);
    await checkListenerWarden(page);

    assert.deepEqual(errors, [], `Browser errors: ${errors.join(' | ')}`);
  },
};
