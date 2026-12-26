const assert = require('assert').strict;
const { dismissTitle } = require('./harness');

async function loadGame(page) {
  await page.goto('http://localhost:3000');
  await page.waitForFunction(() =>
    window.player && window.rooms && window.gameState && window.menu && window.k);
  await page.click('canvas');
  await dismissTitle(page);
}

async function waitForRoom(page, target) {
  await page.waitForFunction((room) =>
    window.rooms.currentRoom === room && !window.rooms.isTransitioning(),
  target, { timeout: 8000 });
}

async function enterMirror(page) {
  await page.evaluate(() => {
    window.gameState.set('empty', 'memorySeal', true);
    window.gameState.set('hallway1', 'memorySeal', true);
    window.k.get('main.door.north')[0].interact();
  });
  await waitForRoom(page, 'mirror');
}

async function prepareDeployedPrism(page) {
  const setup = await page.evaluate(() => {
    const pickup = window.k.get('mirror.item.prism')
      .find((object) => object.exists());
    const socket = window.k.get('mirror.director.main.prismSocket')
      .find((object) => object.exists());
    const lamp = window.k.get('mirror.light.main')[0];
    if (!pickup || !socket) throw new Error('Mirror Prism setup objects are missing');
    lamp.setLightOn(false, { checkpoint: false, restore: true });
    const picked = pickup.interact();
    const deployed = socket.interact();
    return {
      picked,
      deployed,
      hasPrism: window.player.hasPrism,
      equipped: window.player.equipped,
      prismDeployed: window.player.prismDeployed,
      socketDeployed: socket.deployed,
      beamCount: window.k.get('mirror.director.main')[0].director.getBeamTargets().length,
    };
  });
  assert.deepEqual(setup, {
    picked: true,
    deployed: true,
    hasPrism: true,
    equipped: 'Prism',
    prismDeployed: true,
    socketDeployed: true,
    beamCount: 2,
  });
}

async function selectHousing(page) {
  const candidates = [
    { x: 0, y: -45 }, { x: 0, y: -55 }, { x: 0, y: -65 }, { x: 0, y: -75 },
    { x: 45, y: 0 }, { x: -45, y: 0 }, { x: 55, y: 0 }, { x: -55, y: 0 },
    { x: 0, y: 45 }, { x: 0, y: 65 },
  ];
  for (const offset of candidates) {
    await page.evaluate((offsetBy) => {
      const housing = window.k.get('mirror.director.main')[0];
      window.player.frozen = true;
      window.player.nextVulnAt = Infinity;
      window.player.pos.x = housing.pos.x + offsetBy.x;
      window.player.pos.y = housing.pos.y + offsetBy.y;
    }, offset);
    try {
      await page.waitForFunction(() => {
        const first = window.k.get('interactable').find((object) =>
          object.exists() && window.player.isColliding(object));
        return first && first.tags.includes('mirror.director.main');
      }, null, { timeout: 250 });
      return;
    } catch {}
  }
  throw new Error('Could not select the Mirror director housing for a real E interaction');
}

async function snapshot(page) {
  return page.evaluate(() => {
    const housing = window.k.get('mirror.director.main')[0];
    const lamp = window.k.get('mirror.light.main')[0];
    const socket = window.k.get('mirror.director.main.prismSocket')[0];
    return {
      lampOn: lamp.lightOn,
      storedLampOn: window.gameState.get('mirror.light.main', 'lightOn', false),
      directorAngle: housing.director.angle,
      beamCount: housing.director.getBeamTargets().length,
      prismDeployed: housing.director.prismDeployed,
      socketDeployed: socket?.deployed ?? null,
    };
  });
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await loadGame(page);
    await enterMirror(page);
    await prepareDeployedPrism(page);
    await selectHousing(page);

    const before = await snapshot(page);
    assert.equal(before.lampOn, false);
    assert.equal(before.beamCount, 2);
    assert.equal(before.prismDeployed, true);
    assert.equal(before.socketDeployed, true);

    // Use the real E-key handler; do not call housing.interact() directly.
    await page.keyboard.press('e');
    await page.waitForFunction((previous) =>
      window.k.get('mirror.light.main')[0].lightOn !== previous,
    before.lampOn, { timeout: 2000 });

    const after = await snapshot(page);
    assert.equal(after.lampOn, true);
    assert.equal(after.storedLampOn, true);
    assert.equal(after.directorAngle, before.directorAngle);
    assert.equal(after.beamCount, before.beamCount);
    assert.equal(after.prismDeployed, before.prismDeployed);
    assert.equal(after.socketDeployed, before.socketDeployed);
    assert.deepEqual(errors, []);
    console.log('PASS: real E at Mirror housing toggles the enclosed lamp');
    console.log('PASS: director angle, beam count, and Prism socket state are unchanged');
  },
};
