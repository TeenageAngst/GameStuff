const assert = require('assert').strict;
const { sleep } = require('./harness');

async function loadGame(page) {
  await page.goto('http://localhost:3000');
  await page.waitForFunction(() =>
    window.player && window.rooms && window.resources && window.gameState
  );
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

async function transition(page, doorId, roomId) {
  await interact(page, doorId);
  await page.waitForFunction(
    (target) => window.rooms.currentRoom === target && !window.rooms.isTransitioning(),
    roomId,
    { timeout: 8000 },
  );
}

async function enterHallway(page) {
  await loadGame(page);
  await transition(page, 'main.door.east', 'hallway1');
}

async function areaCollisions(page) {
  return page.evaluate(() => k.get('area')
    .filter((object) => object.exists() && object !== player && player.isColliding(object))
    .map((object) => object.tags));
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    // A successful cross-room rewind must synchronize both room representations.
    await loadGame(page);
    const success = await page.evaluate(() => {
      gameState.set('checkpoint', 'room', 'hallway1');
      gameState.set('checkpoint', 'spawn', { x: 700, y: 150 });
      const restored = rooms.rewindTo('hallway1', { x: 700, y: 150 });
      return {
        restored,
        current: rooms.currentRoom,
        stateRoom: gameState.get('room', 'current'),
        x: player.pos.x,
        y: player.pos.y,
      };
    });
    assert.equal(success.restored.room, 'hallway1');
    assert.equal(success.current, 'hallway1');
    assert.equal(success.stateRoom, 'hallway1');
    assert.equal(success.x, 700);
    assert.equal(success.y, 150);
    await sleep(100);
    assert.deepEqual(await areaCollisions(page), []);
    console.log('PASS: successful rewind synchronizes room state');

    // Force every preview candidate to overlap geometry. The current room and
    // its objects must survive, with minimum resources and an unfrozen player.
    await enterHallway(page);
    const failedRewind = await page.evaluate(() => {
      const previous = k.get('room:hallway1').filter((object) => object.exists());
      const originalRect = k.rect;
      let result;
      try {
        k.rect = () => originalRect(10000, 10000);
        gameState.set('checkpoint', 'room', 'hallway1');
        gameState.set('checkpoint', 'spawn', { x: 700, y: 150 });
        gameState.set('player', 'health', 0);
        gameState.set('player', 'ammo', 0);
        gameState.set('player', 'power', 0);
        player.frozen = true;
        result = rooms.rewindTo('hallway1', { x: 700, y: 150 });
      } finally {
        k.rect = originalRect;
      }
      return {
        result,
        current: rooms.currentRoom,
        stateRoom: gameState.get('room', 'current'),
        health: gameState.get('player', 'health'),
        ammo: gameState.get('player', 'ammo'),
        power: gameState.get('player', 'power'),
        frozen: player.frozen,
        previousKept: previous.every((object) => object.exists()),
        previousCount: previous.length,
        activeCount: k.get('room:hallway1').filter((object) => object.exists()).length,
      };
    });
    assert(!failedRewind.result);
    assert.equal(failedRewind.current, 'hallway1');
    assert.equal(failedRewind.stateRoom, 'hallway1');
    assert(failedRewind.health >= 1);
    assert(failedRewind.ammo >= 1);
    assert(failedRewind.power >= 50);
    assert.equal(failedRewind.frozen, false);
    assert.equal(failedRewind.previousKept, true);
    assert.equal(failedRewind.activeCount, failedRewind.previousCount);
    console.log('PASS: failed rewind preserves the current room and recovers safely');

    // Force failed lethal rewind with an overlapping wisp. The hit must leave
    // a playable player with knockback and a full 1.2-second iframe window.
    await enterHallway(page);
    const firstHit = await page.evaluate(() => {
      const enemy = k.get('enemy').find((object) => object.exists());
      window.__iframeEnemy = enemy;
      window.__originalRewind = rooms.rewindTo;
      window.__rewindCalls = 0;
      rooms.rewindTo = () => { window.__rewindCalls += 1; return null; };
      player.pos.x = enemy.pos.x;
      player.pos.y = enemy.pos.y;
      player.nextVulnAt = 0;
      player.frozen = true;
      gameState.set('player', 'health', 1);
      gameState.set('player', 'ammo', 0);
      gameState.set('player', 'power', 0);
      const result = resources.damagePlayer(1, enemy);
      const immediateResult = resources.damagePlayer(1, enemy);
      return {
        result,
        immediateResult,
        calls: window.__rewindCalls,
        current: rooms.currentRoom,
        stateRoom: gameState.get('room', 'current'),
        health: gameState.get('player', 'health'),
        ammo: gameState.get('player', 'ammo'),
        power: gameState.get('player', 'power'),
        frozen: player.frozen,
        nextVulnAt: player.nextVulnAt,
        now: k.time(),
        knockVX: player.knockVX,
        knockVY: player.knockVY,
      };
    });
    assert.equal(firstHit.result, false);
    assert.equal(firstHit.immediateResult, false);
    assert.equal(firstHit.calls, 1);
    assert.equal(firstHit.current, 'hallway1');
    assert.equal(firstHit.stateRoom, 'hallway1');
    assert.equal(firstHit.health, 1);
    assert.equal(firstHit.ammo, 1);
    assert.equal(firstHit.power, 50);
    assert.equal(firstHit.frozen, false);
    assert.equal(firstHit.knockVY, -380);
    assert(Math.abs(firstHit.nextVulnAt - firstHit.now - 1.2) < 0.05);

    try {
      // A repeat hit at 500 ms must still be blocked by the iframe window.
      await page.waitForFunction(
        (target) => k.time() >= target,
        firstHit.now + 0.5,
        { timeout: 10000 },
      );
      const halfway = await page.evaluate(() => {
        const enemy = window.__iframeEnemy;
        player.pos.x = enemy.pos.x;
        player.pos.y = enemy.pos.y;
        const result = resources.damagePlayer(1, enemy);
        return {
          result,
          calls: window.__rewindCalls,
          health: gameState.get('player', 'health'),
          nextVulnAt: player.nextVulnAt,
          now: k.time(),
        };
      });
      assert.equal(halfway.result, false);
      assert.equal(halfway.calls, 1);
      assert.equal(halfway.health, 1);
      assert(halfway.now < firstHit.nextVulnAt);
      assert(halfway.nextVulnAt > halfway.now);

      // Move away before the window expires so automatic contact cannot
      // trigger another rewind before the deliberate post-window hit.
      await page.evaluate(() => {
        player.pos.x = 700;
        player.pos.y = 150;
      });
      await page.waitForFunction(
        (target) => k.time() >= target,
        firstHit.nextVulnAt + 0.05,
        { timeout: 10000 },
      );
      const after = await page.evaluate(() => {
        const enemy = window.__iframeEnemy;
        gameState.set('player', 'health', 2);
        player.pos.x = enemy.pos.x;
        player.pos.y = enemy.pos.y;
        const result = resources.damagePlayer(1, enemy);
        return {
          result,
          calls: window.__rewindCalls,
          health: gameState.get('player', 'health'),
          nextVulnAt: player.nextVulnAt,
          now: k.time(),
          knockVY: player.knockVY,
        };
      });
      assert.equal(after.result, true);
      assert.equal(after.calls, 1);
      assert.equal(after.health, 1);
      assert(after.nextVulnAt > after.now);
      assert.notEqual(after.knockVY, 0);
    } finally {
      await page.evaluate(() => { rooms.rewindTo = window.__originalRewind; });
    }
    console.log('PASS: failed lethal rewind preserves iframes and blocks repeat damage');

    // Partial bindings must fail before any stat write or subscriber call.
    await loadGame(page);
    const partial = await page.evaluate(async () => {
      const { createGameState } = await import('./src/state.js');
      const api = await import('./src/systems/resources.js');
      const state = createGameState();
      for (const [key, value] of Object.entries({ health: 6, ammo: 3, power: 100 })) {
        state.set('player', key, value);
      }
      let notifications = 0;
      state.subscribe(() => { notifications += 1; });
      const player = { pos: { x: 0, y: 0 }, move() {} };
      api.bindResources(state, { k: { add() {} }, player });
      const results = [
        api.useFlare(state),
        api.shadowStep(state, player),
        api.damagePlayer(state, 1),
        api.rewindPlayer(state),
      ];
      return {
        results,
        health: state.get('player', 'health'),
        ammo: state.get('player', 'ammo'),
        power: state.get('player', 'power'),
        notifications,
        dash: player.shadowStep ?? null,
        knockVX: player.knockVX ?? null,
      };
    });
    assert.deepEqual(partial.results, [false, false, false, false]);
    assert.equal(partial.health, 6);
    assert.equal(partial.ammo, 3);
    assert.equal(partial.power, 100);
    assert.equal(partial.notifications, 0);
    assert.equal(partial.dash, null);
    assert.equal(partial.knockVX, null);
    console.log('PASS: partial runtime bindings are side-effect-free no-ops');

    // A wisp is already a non-static area body without a shadowCaster tag.
    // Spawn validation must reject its area body. At the edge, horizontal
    // overlap is zero, so the player is not inside the obstacle.
    await enterHallway(page);
    const untagged = await page.evaluate(() => {
      const enemy = k.get('enemy').find((object) => object.exists());
      const sx = enemy.scale?.x ?? 1;
      const width = enemy.width * sx;
      const obstacleLeft = enemy.pos.x - width / 2;
      const obstacleRight = enemy.pos.x + width / 2;
      const interior = { x: enemy.pos.x, y: enemy.pos.y };
      const resolved = rooms.resolveSpawn('hallway1', interior);
      player.pos.x = obstacleRight + player.width / 2;
      player.pos.y = enemy.pos.y;
      player.nextVulnAt = Infinity;
      const playerLeft = player.pos.x - player.width / 2;
      const playerRight = player.pos.x + player.width / 2;
      const horizontalOverlap = Math.max(0,
        Math.min(playerRight, obstacleRight) - Math.max(playerLeft, obstacleLeft));
      return {
        interior,
        resolved,
        fallback: rooms.getDefaultSpawn('hallway1'),
        horizontalOverlap,
        tags: enemy.tags,
        isStatic: enemy.isStatic ?? false,
      };
    });
    assert(!untagged.tags.includes('shadowCaster'));
    assert.equal(untagged.isStatic, false);
    assert.notDeepEqual(untagged.resolved, untagged.interior);
    assert.deepEqual(untagged.resolved, {
      x: untagged.fallback[0],
      y: untagged.fallback[1],
    });
    assert.equal(untagged.horizontalOverlap, 0);
    console.log('PASS: untagged area bodies block unsafe spawns and edge contact has zero overlap');

    assert.deepEqual(errors, []);
  },
};
