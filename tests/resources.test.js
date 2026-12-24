const assert = require('assert').strict;
const { sleep, dismissTitle } = require('./harness');

async function loadGame(page) {
  await page.goto('http://localhost:3000');
  await page.waitForFunction(() =>
    window.player && window.rooms && window.resources && window.gameState
  );
  await page.click('canvas');
  await dismissTitle(page);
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

async function transition(page, doorId, roomId) {
  await interact(page, doorId);
  await page.waitForFunction(
    (target) => window.rooms.currentRoom === target && !window.rooms.isTransitioning(),
    roomId,
    { timeout: 8000 },
  );
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    // Resource spending must stop cleanly at zero without creating another
    // flare or driving ammo below zero.
    await loadGame(page);
    const flare = await page.evaluate(() => {
      gameState.set('player', 'ammo', 3);
      const before = k.get('flare').filter((object) => object.exists()).length;
      const spent = resources.useFlare();
      const afterSpend = k.get('flare').filter((object) => object.exists()).length;
      gameState.set('player', 'ammo', 0);
      const empty = resources.useFlare();
      return {
        spent,
        empty,
        ammo: gameState.get('player', 'ammo'),
        before,
        afterSpend,
        afterEmpty: k.get('flare').filter((object) => object.exists()).length,
      };
    });
    assert.equal(flare.spent, true);
    assert.equal(flare.empty, false);
    assert.equal(flare.ammo, 0);
    assert.equal(flare.afterSpend, flare.before + 1);
    assert.equal(flare.afterEmpty, flare.afterSpend);
    console.log('PASS: flare spends one ammo and is a no-op at zero');

    // Shadow-step spends exactly 25 power, moves the player, and grants
    // invulnerability; insufficient power must not start another dash.
    const dash = await page.evaluate(() => {
      gameState.set('player', 'power', 100);
      player.shadowStep = null;
      player.nextVulnAt = 0;
      player.lastMoveDirection = { x: 1, y: 0 };
      const startX = player.pos.x;
      const started = resources.shadowStep();
      return {
        started,
        startX,
        power: gameState.get('player', 'power'),
        active: !!player.shadowStep,
        invulnerable: player.nextVulnAt > k.time(),
      };
    });
    assert.equal(dash.started, true);
    assert.equal(dash.power, 75);
    assert.equal(dash.active, true);
    assert.equal(dash.invulnerable, true);
    await page.waitForFunction(
      (startX) => player.pos.x > startX + 1,
      dash.startX,
      { timeout: 5000 },
    );
    await page.waitForFunction(() => !player.shadowStep, null, { timeout: 5000 });
    const lowPower = await page.evaluate(() => {
      gameState.set('player', 'power', 24);
      player.shadowStep = null;
      const result = resources.shadowStep();
      return {
        result,
        power: gameState.get('player', 'power'),
        dash: player.shadowStep,
      };
    });
    assert.deepEqual(lowPower, { result: false, power: 24, dash: null });
    console.log('PASS: shadow-step spends 25 power, dashes, and stops below 25');

    // Damage applies one health pip and knockback, while the existing
    // invulnerability window rejects an immediate second hit.
    await loadGame(page);
    const damage = await page.evaluate(() => {
      gameState.set('player', 'health', 6);
      player.nextVulnAt = 0;
      player.knockVX = 0;
      player.knockVY = 0;
      const source = { x: player.pos.x - 10, y: player.pos.y };
      const first = resources.damagePlayer(1, source);
      const second = resources.damagePlayer(1, source);
      return {
        first,
        second,
        health: gameState.get('player', 'health'),
        knockVX: player.knockVX,
        invulnerable: player.nextVulnAt > k.time(),
      };
    });
    assert.equal(damage.first, true);
    assert.equal(damage.second, false);
    assert.equal(damage.health, 5);
    assert(damage.knockVX > 0);
    assert.equal(damage.invulnerable, true);
    console.log('PASS: damage applies health/knockback and blocks immediate repeat damage');

    // Enter the hallway, preserve lamp/speed progress, and activate a lamp
    // at a safe checkpoint. Death must rebuild that checkpoint room and all
    // five transient wisps without losing persistent flags.
    await loadGame(page);
    await interact(page, 'main.environment.light');
    await interact(page, 'main.stat.speed');
    await transition(page, 'main.door.east', 'hallway1');
    await page.evaluate(() => {
      player.pos.x = 700;
      player.pos.y = 150;
      player.nextVulnAt = Infinity;
    });
    await sleep(100);
    await interact(page, 'hallway1.light.0');
    const checkpoint = await page.evaluate(() => ({
      room: gameState.get('checkpoint', 'room'),
      spawn: gameState.get('checkpoint', 'spawn'),
    }));
    assert.equal(checkpoint.room, 'hallway1');
    assert.deepEqual(checkpoint.spawn, { x: 700, y: 150 });

    const deathSetup = await page.evaluate(() => {
      window.__resourceOldEnemies = k.get('enemy').filter((object) => object.exists());
      gameState.set('player', 'ammo', 1);
      const flare = resources.useFlare();
      gameState.set('player', 'ammo', 0);
      gameState.set('player', 'power', 0);
      gameState.set('player', 'health', 1);
      player.nextVulnAt = 0;
      return { flare, oldEnemyCount: window.__resourceOldEnemies.length };
    });
    assert.equal(deathSetup.flare, true);
    assert.equal(deathSetup.oldEnemyCount, 5);
    assert.equal(await page.evaluate(() => resources.damagePlayer(1)), true);

    await page.waitForFunction(() => {
      const oldEnemies = window.__resourceOldEnemies || [];
      return gameState.get('player', 'health') === 6 &&
        gameState.get('player', 'ammo') >= 1 &&
        gameState.get('player', 'power') >= 50 &&
        oldEnemies.length === 5 &&
        oldEnemies.every((enemy) => !enemy.exists());
    }, null, { timeout: 8000 });

    const restored = await page.evaluate(() => {
      const enemies = k.get('enemy').filter((object) => object.exists());
      return {
        health: gameState.get('player', 'health'),
        ammo: gameState.get('player', 'ammo'),
        power: gameState.get('player', 'power'),
        room: rooms.currentRoom,
        x: player.pos.x,
        y: player.pos.y,
        lamp: gameState.get('hallway1.light.0', 'lightOn', false),
        mainLamp: gameState.get('main.environment.light', 'lightOn', false),
        speed: gameState.get('player', 'speed', 200),
        enemyCount: enemies.length,
        oldEnemiesGone: window.__resourceOldEnemies.every((enemy) => !enemy.exists()),
        enemiesRecreated: enemies.every((enemy) => !window.__resourceOldEnemies.includes(enemy)),
        flares: k.get('flare').filter((object) => object.exists()).length,
        checkpointRoom: gameState.get('checkpoint', 'room'),
        checkpointSpawn: gameState.get('checkpoint', 'spawn'),
      };
    });
    assert.equal(restored.health, 6);
    assert(restored.ammo >= 1);
    assert(restored.power >= 50);
    assert.equal(restored.room, 'hallway1');
    assert(Math.abs(restored.x - 700) <= 2);
    assert(Math.abs(restored.y - 150) <= 2);
    assert.equal(restored.lamp, true);
    assert.equal(restored.mainLamp, true);
    assert.equal(restored.speed, 100);
    assert.equal(restored.enemyCount, 5);
    assert.equal(restored.oldEnemiesGone, true);
    assert.equal(restored.enemiesRecreated, true);
    assert.equal(restored.flares, 0);
    assert.equal(restored.checkpointRoom, 'hallway1');
    assert.deepEqual(restored.checkpointSpawn, { x: 700, y: 150 });
    console.log('PASS: death rewinds to the lamp checkpoint with persistent flags and five fresh wisps');

    assert.deepEqual(errors, []);
  },
};
