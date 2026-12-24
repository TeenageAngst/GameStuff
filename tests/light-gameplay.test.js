const assert = require('assert').strict;

async function loadGame(page) {
  await page.goto('http://localhost:3000');
  await page.waitForFunction(() =>
    window.player && window.rooms && window.resources && window.gameState
  );
  await page.click('canvas');
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    // Use a fixed patrol base and a captured update callback so flare damage,
    // repulsion, destruction, and handler cancellation are deterministic.
    await loadGame(page);
    const flare = await page.evaluate(async () => {
      const { createEnemy } = await import('/src/objects.js');
      const lamp = k.get('main.environment.light')[0];
      lamp.setLightOn(false, { checkpoint: false });
      player.pos.x = 400;
      player.pos.y = 300;
      player.nextVulnAt = Infinity;
      gameState.set('player', 'ammo', 3);
      gameState.set('player', 'power', 100);

      const originalOnUpdate = k.onUpdate;
      let updateCallback;
      let cancelled = false;
      k.onUpdate = (callback) => {
        updateCallback = callback;
        return { cancel() { cancelled = true; } };
      };
      let enemy;
      try {
        enemy = createEnemy(k, 'main.enemy.flareControl', player, {
          x: 450,
          y: 300,
          xRange: 0,
          yAmp: 0,
          speed: 0,
          phase: 0,
          health: 2,
        }, gameState);
      } finally {
        k.onUpdate = originalOnUpdate;
      }

      const first = resources.useFlare();
      const firstHealth = enemy.health;
      const firstRepelAhead = enemy.repelUntil - k.time();
      const firstExists = enemy.exists();
      const before = { x: enemy.pos.x, y: enemy.pos.y };

      // Advance only the captured wisp handler while its flare repel is active.
      const originalDt = k.dt;
      const originalTime = k.time;
      k.dt = () => 0.5;
      k.time = () => enemy.repelUntil - 0.5;
      try {
        updateCallback();
      } finally {
        k.dt = originalDt;
        k.time = originalTime;
      }
      const moved = Math.hypot(enemy.pos.x - before.x, enemy.pos.y - before.y);

      const second = resources.useFlare();
      return {
        first,
        firstHealth,
        firstRepelAhead,
        firstExists,
        moved,
        second,
        secondHealth: enemy.health,
        secondExists: enemy.exists(),
        cancelled,
      };
    });
    assert.equal(flare.first, true);
    assert.equal(flare.firstHealth, 1);
    assert(flare.firstRepelAhead > 0.9 && flare.firstRepelAhead <= 1.1);
    assert.equal(flare.firstExists, true);
    assert(flare.moved > 1, 'flare repel did not move the fixed-base wisp');
    assert.equal(flare.second, true);
    assert.equal(flare.secondHealth, 0);
    assert.equal(flare.secondExists, false);
    assert.equal(flare.cancelled, true);
    console.log('PASS: flare damages, repels, destroys, and cancels a health-2 wisp');

    // Separate patrol from lamp push with identical fixed-base wisps. The
    // fixed wisp measures only push; subtracting its displacement isolates the
    // lit patrol's phase advancement from an unlit control.
    await loadGame(page);
    const influence = await page.evaluate(async () => {
      const { createEnemy } = await import('/src/objects.js');
      const lamp = k.get('main.environment.light')[0];
      lamp.setLightOn(false, { checkpoint: false });
      player.pos.x = 100;
      player.pos.y = 500;
      player.frozen = true;
      player.nextVulnAt = Infinity;

      const originalOnUpdate = k.onUpdate;
      function capture(id, opts) {
        let callback;
        k.onUpdate = (fn) => {
          callback = fn;
          return { cancel() {} };
        };
        try {
          return { enemy: createEnemy(k, id, player, opts, gameState), callback };
        } finally {
          k.onUpdate = originalOnUpdate;
        }
      }
      const fixed = capture('main.enemy.fixed', {
        x: 300, y: 300, xRange: 0, yAmp: 0, speed: 0, phase: 0,
      });
      const lit = capture('main.enemy.lit', {
        x: 300, y: 300, xRange: 100, yAmp: 0, speed: 1, phase: 0,
      });
      const unlit = capture('main.enemy.unlit', {
        x: 300, y: 300, xRange: 100, yAmp: 0, speed: 1, phase: 0,
      });

      const originalDt = k.dt;
      const originalTime = k.time;
      function run(entry) {
        k.dt = () => 0.5;
        k.time = () => 100;
        try {
          entry.callback();
        } finally {
          k.dt = originalDt;
          k.time = originalTime;
        }
      }

      // Unlit control: dt=0.5 advances the patrol phase by 0.5 radians.
      run(unlit);
      const unlitX = unlit.enemy.pos.x;

      lamp.setLightOn(true, { checkpoint: false });
      const sx = typeof lamp.scale === 'number' ? lamp.scale : lamp.scale?.x ?? 1;
      const sy = typeof lamp.scale === 'number' ? lamp.scale : lamp.scale?.y ?? 1;
      const center = {
        x: lamp.pos.x + ((lamp.width || 32) * sx) / 2,
        y: lamp.pos.y + ((lamp.height || 32) * sy) / 2,
      };
      const distance = (enemy) => Math.hypot(enemy.pos.x - center.x, enemy.pos.y - center.y);
      const pushDistanceBefore = distance(fixed.enemy);
      run(fixed);
      run(lit);
      const pushDistanceAfter = distance(fixed.enemy);

      // Both lit wisps started at the same position, so their lamp-push
      // displacement is identical. Remove the fixed wisp's push from the lit
      // patrol position to compare patrol travel with the unlit control.
      const fixedPushX = fixed.enemy.pos.x - 300;
      const litPatrolOnlyX = lit.enemy.pos.x - fixedPushX;
      return {
        pushDistanceBefore,
        pushDistanceAfter,
        litTravel: litPatrolOnlyX - 300,
        unlitTravel: unlitX - 300,
      };
    });
    assert(influence.pushDistanceAfter > influence.pushDistanceBefore + 1,
      'active lamp did not push the fixed-base wisp away from its center');
    assert(influence.litTravel > 0 && influence.unlitTravel > 0);
    assert(Math.abs(influence.litTravel / influence.unlitTravel - 0.5) < 0.05,
      `lamp patrol ratio was ${influence.litTravel / influence.unlitTravel}`);
    console.log('PASS: controlled lamp influence slows patrol and pushes away from light center');

    // Lamp activation refills ammo; a lamp pool then regenerates power without
    // another ammo write. Mock only dt to make the rate deterministic.
    await loadGame(page);
    const lampRecovery = await page.evaluate(async () => {
      const { updateLightRecovery } = await import('/src/systems/resources.js');
      const lamp = k.get('main.environment.light')[0];
      lamp.setLightOn(false, { checkpoint: false });
      player.pos.x = 400;
      player.pos.y = 300;
      player.frozen = false;
      gameState.set('player', 'ammo', 0);
      gameState.set('player', 'power', 0);
      lamp.interact();
      const ammoAfterActivation = gameState.get('player', 'ammo');

      const sx = typeof lamp.scale === 'number' ? lamp.scale : lamp.scale?.x ?? 1;
      const sy = typeof lamp.scale === 'number' ? lamp.scale : lamp.scale?.y ?? 1;
      player.pos.x = lamp.pos.x + ((lamp.width || 32) * sx) / 2;
      player.pos.y = lamp.pos.y + ((lamp.height || 32) * sy) / 2;
      gameState.set('player', 'ammo', 0);
      gameState.set('player', 'power', 0);
      const originalDt = k.dt;
      k.dt = () => 0.5;
      let recovered;
      try {
        recovered = updateLightRecovery(gameState);
      } finally {
        k.dt = originalDt;
      }
      return {
        ammoAfterActivation,
        recovered,
        power: gameState.get('player', 'power'),
        ammo: gameState.get('player', 'ammo'),
      };
    });
    assert.equal(lampRecovery.ammoAfterActivation, 3);
    assert.equal(lampRecovery.recovered, true);
    assert.equal(lampRecovery.power, 10);
    assert.equal(lampRecovery.ammo, 0);
    console.log('PASS: lamp activation refills ammo and lamp light regenerates power');

    // A flare spends its own charge and its burst regenerates power without
    // refilling ammo. The player starts at the burst center.
    await loadGame(page);
    const flareRecovery = await page.evaluate(async () => {
      const { updateLightRecovery } = await import('/src/systems/resources.js');
      const lamp = k.get('main.environment.light')[0];
      lamp.setLightOn(false, { checkpoint: false });
      player.pos.x = 400;
      player.pos.y = 300;
      player.frozen = false;
      gameState.set('player', 'ammo', 1);
      gameState.set('player', 'power', 0);
      const used = resources.useFlare();
      const ammoAfterFlare = gameState.get('player', 'ammo');
      const originalDt = k.dt;
      k.dt = () => 0.5;
      let recovered;
      try {
        recovered = updateLightRecovery(gameState);
      } finally {
        k.dt = originalDt;
      }
      return {
        used,
        ammoAfterFlare,
        recovered,
        power: gameState.get('player', 'power'),
        ammo: gameState.get('player', 'ammo'),
      };
    });
    assert.equal(flareRecovery.used, true);
    assert.equal(flareRecovery.ammoAfterFlare, 0);
    assert.equal(flareRecovery.recovered, true);
    assert.equal(flareRecovery.power, 10);
    assert.equal(flareRecovery.ammo, 0);
    console.log('PASS: flare light regenerates power without refilling ammo');

    assert.deepEqual(errors, [], `Browser errors: ${errors.join(' | ')}`);
    console.log('ALL LIGHT GAMEPLAY TESTS PASSED');
  },
};
