const assert = require('assert').strict;
const { sleep, dismissTitle } = require('./harness');

async function loadGame(page) {
  await page.goto('http://localhost:3000');
  await page.waitForFunction(() =>
    window.player && window.rooms && window.gameState && window.lighting
  );
  await page.click('canvas');
  await dismissTitle(page);
}

async function waitForRoom(page, target) {
  await page.waitForFunction((room) =>
    window.rooms.currentRoom === room && !window.rooms.isTransitioning(),
  target, { timeout: 8000 });
}

async function pressQ(page, expected) {
  await page.keyboard.press('q');
  await page.waitForFunction((equipped) =>
    window.player.equipped === equipped,
  expected, { timeout: 2000 });
}

function assertAngles(actual, center) {
  assert.equal(actual.length, 2);
  const expected = [center - Math.PI / 9, center + Math.PI / 9];
  for (let i = 0; i < 2; i++) {
    assert(Math.abs(actual[i] - expected[i]) < 1e-9,
      `target ${i} was ${actual[i]}, expected ${expected[i]}`);
  }
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await loadGame(page);

    // Enter the confirmed mirror route while counting light registrations;
    // the mirror has one lamp and the director must not register another.
    await page.evaluate(() => {
      window.gameState.set('empty', 'memorySeal', true);
      window.gameState.set('hallway1', 'memorySeal', true);
      window.__prismOriginalRegister = window.lighting.register;
      window.__prismMirrorRegistrations = 0;
      window.lighting.register = (light) => {
        window.__prismMirrorRegistrations++;
        return window.__prismOriginalRegister(light);
      };
      window.k.get('main.door.north')[0].interact();
    });
    await waitForRoom(page, 'mirror');
    assert.equal(await page.evaluate(() => window.__prismMirrorRegistrations), 1);

    const initial = await page.evaluate(() => ({
      hasPrism: window.player.hasPrism,
      equipped: window.player.equipped,
    }));
    assert.deepEqual(initial, { hasPrism: false, equipped: 'Aperture' });
    await page.keyboard.press('q');
    await sleep(100);
    assert.equal(await page.evaluate(() => window.player.equipped), 'Aperture');
    console.log('PASS: Q before pickup is a no-op');

    // Use the real E-key interaction path for the pickup assertion.
    await page.evaluate(() => {
      const item = window.k.get('mirror.item.prism').find((object) => object.exists());
      if (!item) throw new Error('Prism pickup missing');
      window.__prismPickup = item;
      window.player.pos.x = item.pos.x;
      window.player.pos.y = item.pos.y;
    });
    await page.waitForFunction(() =>
      window.player.isColliding(window.__prismPickup),
    null, { timeout: 5000 });
    await page.keyboard.press('e');
    await page.waitForFunction(() =>
      window.player.hasPrism && window.player.equipped === 'Prism',
    null, { timeout: 2000 });
    const pickup = await page.evaluate(() => ({
      hasPrism: window.player.hasPrism,
      equipped: window.player.equipped,
      storedHasPrism: window.gameState.get('player', 'hasPrism', false),
      storedEquipped: window.gameState.get('player', 'equipped'),
      hud: document.querySelector('#hud-item-name').textContent,
      exists: window.__prismPickup.exists(),
    }));
    assert.deepEqual(pickup, {
      hasPrism: true,
      equipped: 'Prism',
      storedHasPrism: true,
      storedEquipped: 'Prism',
      hud: 'Prism',
      exists: false,
    });
    console.log('PASS: real E-key pickup equips Prism and updates the HUD');

    await pressQ(page, 'Aperture');
    assert.equal(await page.evaluate(() =>
      document.querySelector('#hud-item-name').textContent), 'Aperture');
    await pressQ(page, 'Prism');
    assert.equal(await page.evaluate(() =>
      document.querySelector('#hud-item-name').textContent), 'Prism');
    console.log('PASS: Q cycles Aperture and Prism after pickup');

    await pressQ(page, 'Aperture');
    const wrongTool = await page.evaluate(() => {
      const socket = window.k.get('mirror.director.main.prismSocket')
        .find((object) => object.exists());
      const housing = window.k.get('mirror.director.main')[0];
      const result = socket.interact();
      return {
        result,
        deployed: window.player.prismDeployed,
        storedDeployed: window.gameState.get('player', 'prismDeployed', false),
        targets: housing.beamTargets.length,
      };
    });
    assert.deepEqual(wrongTool, {
      result: false,
      deployed: false,
      storedDeployed: false,
      targets: 1,
    });
    console.log('PASS: Aperture socket interaction is rejected without deployment');

    await pressQ(page, 'Prism');
    const deployed = await page.evaluate(() => {
      const socket = window.k.get('mirror.director.main.prismSocket')
        .find((object) => object.exists());
      const housing = window.k.get('mirror.director.main')[0];
      const lamp = window.k.get('mirror.light.main')[0];
      lamp.setLightOn(true, { checkpoint: false });
      const angle = housing.director.angle;
      const result = socket.interact();
      return {
        result,
        angle,
        deployed: window.player.prismDeployed,
        socketDeployed: socket.deployed,
        targets: housing.beamTargets.map((target) => target.angle),
        lightingTargets: window.lighting.getBeamTargets(lamp)
          .map((target) => target.angle),
        registrations: window.__prismMirrorRegistrations,
      };
    });
    assert.equal(deployed.result, true);
    assert.equal(deployed.deployed, true);
    assert.equal(deployed.socketDeployed, true);
    assertAngles(deployed.targets, deployed.angle);
    assert.deepEqual(deployed.lightingTargets, deployed.targets);
    assert.equal(deployed.registrations, 1);
    await page.waitForFunction(() => {
      const housing = window.k.get('mirror.director.main')[0];
      const lamp = window.k.get('mirror.light.main')[0];
      const masks = lamp._splitStaticCanvases;
      return lamp.intensity > 0 && lamp._splitCompositeCanvas &&
        Array.isArray(masks) && masks.length === 2 &&
        masks.every((mask) => mask && mask.width > 0 && mask.height > 0) &&
        housing.beamTargets.length === 2;
    }, null, { timeout: 5000 });
    const maskState = await page.evaluate(() => {
      const housing = window.k.get('mirror.director.main')[0];
      const lamp = window.k.get('mirror.light.main')[0];
      const masks = lamp._splitStaticCanvases || [];
      return {
        composite: Boolean(lamp._splitCompositeCanvas),
        masks: masks.length,
        initialized: masks.length === 2 && masks.every((mask) =>
          mask && mask.width > 0 && mask.height > 0),
        targets: housing.beamTargets.length,
        intensity: lamp.intensity,
      };
    });
    assert.equal(maskState.composite, true);
    assert.equal(maskState.masks, 2);
    assert.equal(maskState.initialized, true);
    assert.equal(maskState.targets, 2);
    assert(maskState.intensity > 0);
    console.log('PASS: deployed Prism initializes two split masks with one light registration');

    const toggledOff = await page.evaluate(() => {
      const socket = window.k.get('mirror.director.main.prismSocket')
        .find((object) => object.exists());
      const housing = window.k.get('mirror.director.main')[0];
      const lamp = window.k.get('mirror.light.main')[0];
      const result = socket.interact();
      return {
        result,
        angle: housing.director.angle,
        deployed: window.player.prismDeployed,
        socketDeployed: socket.deployed,
        beamAngles: [...housing.director.beamAngles],
        targets: housing.beamTargets.map((target) => target.angle),
        lightingTargets: window.lighting.getBeamTargets(lamp)
          .map((target) => target.angle),
      };
    });
    assert.equal(toggledOff.result, true);
    assert.equal(toggledOff.deployed, false);
    assert.equal(toggledOff.socketDeployed, false);
    assert.deepEqual(toggledOff.beamAngles, [toggledOff.angle]);
    assert.equal(toggledOff.targets.length, 1);
    assert.equal(toggledOff.targets[0], toggledOff.angle);
    assert.deepEqual(toggledOff.lightingTargets, toggledOff.targets);
    console.log('PASS: socket toggle-off restores one beam');

    const rotatedSetup = await page.evaluate(() => {
      const socket = window.k.get('mirror.director.main.prismSocket')
        .find((object) => object.exists());
      socket.interact();
      const housing = window.k.get('mirror.director.main')[0];
      const handle = housing.director.handle;
      window.__prismHandle = handle;
      window.__prismAngleBefore = housing.director.angle;
      window.player.pos.x = handle.pos.x - 20;
      window.player.pos.y = handle.pos.y;
      return { angle: housing.director.angle };
    });
    assert.equal(await page.evaluate(() => window.player.prismDeployed), true);
    await page.waitForFunction((before) => {
      const housing = window.k.get('mirror.director.main')[0];
      return Math.abs(housing.director.angle - before) > 0.0001;
    }, rotatedSetup.angle, { timeout: 5000 });
    await page.evaluate(() => {
      window.player.pos.x = 100;
      window.player.pos.y = 500;
    });
    await sleep(100);

    const rotated = await page.evaluate(() => {
      const housing = window.k.get('mirror.director.main')[0];
      const lamp = window.k.get('mirror.light.main')[0];
      return {
        before: window.__prismAngleBefore,
        after: housing.director.angle,
        housingAngle: housing.angle,
        targets: housing.beamTargets.map((target) => target.angle),
        lightingTargets: window.lighting.getBeamTargets(lamp)
          .map((target) => target.angle),
        registrations: window.__prismMirrorRegistrations,
      };
    });
    assert(Math.abs(rotated.after - rotated.before) > 0.0001);
    assertAngles(rotated.targets, rotated.after);
    assert(Math.abs(rotated.housingAngle - rotated.after * 180 / Math.PI) < 1e-6);
    assert.deepEqual(rotated.lightingTargets, rotated.targets);
    assert.equal(rotated.registrations, 1);
    console.log('PASS: physical director rotation preserves two split beams');

    await page.evaluate(() => {
      window.__prismOldHousing = window.k.get('mirror.director.main')[0];
      window.__prismOldLamp = window.k.get('mirror.light.main')[0];
      window.lighting.register = window.__prismOriginalRegister;
      window.k.get('mirror.door.south')[0].interact();
    });
    await waitForRoom(page, 'main');
    const cleanup = await page.evaluate(() => ({
      mirrorObjects: window.k.get('room:mirror').filter((object) => object.exists()).length,
      directors: window.k.get('mirror.director.main')
        .filter((object) => object.exists()).length,
      lights: window.k.get('mirror.light.main')
        .filter((object) => object.exists()).length,
      sockets: window.k.get('prismSocket').filter((object) =>
        object.exists() && object.tags.includes('room:mirror')).length,
      oldHousingExists: window.__prismOldHousing.exists(),
      oldLampExists: window.__prismOldLamp.exists(),
      oldTargets: window.lighting.getBeamTargets(window.__prismOldLamp).length,
    }));
    assert.deepEqual(cleanup, {
      mirrorObjects: 0,
      directors: 0,
      lights: 0,
      sockets: 0,
      oldHousingExists: false,
      oldLampExists: false,
      oldTargets: 0,
    });
    console.log('PASS: leaving mirror removes objects, directors, lights, and beam targets');

    // Prism state persists, but the tutorial director must remain opt-out.
    await page.evaluate(() => {
      window.gameState.set('player', 'prismDeployed', true);
      window.k.get('main.door.south')[0].interact();
    });
    await waitForRoom(page, 'empty');
    const emptyScope = await page.evaluate(() => {
      const housing = window.k.get('empty.director.main')[0];
      return {
        sockets: window.k.get('prismSocket').filter((object) =>
          object.exists() && object.tags.includes('room:empty')).length,
        prismSocketProperty: Boolean(housing.prismSocket),
        socket: housing.socket ?? null,
        prismEnabled: housing.director.prismEnabled,
        deployed: housing.director.prismDeployed,
        angles: housing.director.beamAngles.length,
        targets: housing.beamTargets.length,
      };
    });
    assert.deepEqual(emptyScope, {
      sockets: 0,
      prismSocketProperty: false,
      socket: null,
      prismEnabled: false,
      deployed: false,
      angles: 1,
      targets: 1,
    });
    console.log('PASS: empty director has no prism socket and stays single-beam with Prism state present');
    assert.deepEqual(errors, [], `Browser errors: ${errors.join(' | ')}`);
    console.log('ALL PRISM TESTS PASSED');
  },
};
