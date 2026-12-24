const assert = require('assert').strict;
const { sleep, dismissTitle } = require('./harness');

const LOCKED_TEXT = 'The Heart Lamp is silent. Align the three receptors and drive off the final wisp.';
const DRIVE_OFF_TEXT = 'The final wisp dissolves. The Heart Lamp is ready.';
const WAKE_TEXT = 'You wake the house with light. Morning returns to every room.';
const DREAM_TEXT = 'You leave the house dreaming in shadow. Its lanterns glow on.';

async function loadGame(page) {
  await page.goto('http://localhost:3000');
  await page.waitForFunction(() =>
    window.player && window.rooms && window.gameState && window.ui && window.resources);
  await page.click('canvas');
  await dismissTitle(page);
  await page.evaluate(() => {
    window.__heartMessages = [];
    const originalShow = window.ui.show;
    window.ui.show = function (message, ...args) {
      window.__heartMessages.push(message);
      return originalShow.call(this, message, ...args);
    };
  });
}

async function waitForRoom(page, target) {
  await page.waitForFunction((room) =>
    window.rooms.currentRoom === room && !window.rooms.isTransitioning(),
  target, { timeout: 8000 });
}

// Position the real player so the same first-interactable selection used by
// the E handler chooses the requested object. Offsets allow the housing to be
// tested without the overlapping lamp winning that selection.
async function positionAt(page, id, offset = { x: 0, y: 0 }) {
  await page.evaluate(({ objectId, offset: offsetBy }) => {
    const object = window.k.get(objectId).find((candidate) => candidate.exists());
    if (!object) throw new Error(`Missing ${objectId}`);
    const anchor = object.anchor || 'topleft';
    const sx = typeof object.scale === 'number'
      ? Math.abs(object.scale) : Math.abs(object.scale?.x ?? 1);
    const sy = typeof object.scale === 'number'
      ? Math.abs(object.scale) : Math.abs(object.scale?.y ?? 1);
    window.player.nextVulnAt = Infinity;
    window.player.frozen = false;
    window.player.pos.x = (anchor === 'center'
      ? object.pos.x : object.pos.x + object.width * sx / 2) + offsetBy.x;
    window.player.pos.y = (anchor === 'center'
      ? object.pos.y : object.pos.y + object.height * sy / 2) + offsetBy.y;
  }, { objectId: id, offset });
  await page.waitForFunction((objectId) => {
    const object = window.k.get(objectId).find((candidate) => candidate.exists());
    const first = window.k.get('interactable').find((candidate) =>
      candidate.exists() && window.player.isColliding(candidate));
    return object && first && first.tags.includes(objectId);
  }, id, { timeout: 5000 });
}

async function pressE(page, id, offset) {
  await positionAt(page, id, offset);
  await page.keyboard.press('e');
}

async function primeHeartE(page) {
  // A previous locked message or choice prompt must not satisfy a new E assertion.
  await page.evaluate(() => {
    window.ui.clearChoices?.();
    window.ui.text.text = '__heart_e_sentinel__';
    window.ui.text.opacity = 0;
    window.ui.msgBox.opacity = 0;
  });
}

async function pressHeartE(page, expectation) {
  // Physics can resolve a teleported player before a single E event arrives.
  // Try valid ring positions with real E presses, and require the observable
  // result instead of calling either interaction handler directly.
  await primeHeartE(page);
  let lastPosition;
  for (let attempt = 0; attempt < 16; attempt++) {
    lastPosition = await page.evaluate((attemptIndex) => {
      const { housing, director } = window.__heartFinale;
      const socket = director.socket;
      const handle = director.handle;
      const candidates = [];
      for (const radius of [28, 36, 44, 52]) {
        for (let sector = 0; sector < 8; sector++) {
          const angle = director.angle + sector * Math.PI / 4;
          const x = housing.pos.x + Math.cos(angle) * radius;
          const y = housing.pos.y + Math.sin(angle) * radius;
          const nearSocket = socket && Math.hypot(x - socket.pos.x, y - socket.pos.y) < 34;
          const nearHandle = handle && Math.hypot(x - handle.pos.x, y - handle.pos.y) < 26;
          if (!nearSocket && !nearHandle) candidates.push({ x, y });
        }
      }
      const position = candidates[attemptIndex % candidates.length] || {
        x: housing.pos.x, y: housing.pos.y,
      };
      window.player.frozen = true;
      window.player.nextVulnAt = Infinity;
      window.player.pos.x = position.x;
      window.player.pos.y = position.y;
      return position;
    }, attempt);
    await page.keyboard.press('e');
    await sleep(35);
    const done = await page.evaluate((expected) => {
      if (expected.text !== undefined && window.ui.text.text !== expected.text) return false;
      if (expected.ammo !== undefined &&
        window.gameState.get('player', 'ammo') !== expected.ammo) return false;
      if (expected.choices !== undefined && window.ui.choices.length !== expected.choices) {
        return false;
      }
      return true;
    }, expectation);
    if (done) return;
  }
  throw new Error(`Heart E interaction did not produce ${JSON.stringify(expectation)}; last position ${JSON.stringify(lastPosition)}`);
}

async function transition(page, id, target) {
  await pressE(page, id);
  await waitForRoom(page, target);
}

async function parkPlayer(page) {
  await page.evaluate(() => {
    window.player.pos.x = 100;
    window.player.pos.y = 100;
    window.player.frozen = true;
    window.player.nextVulnAt = Infinity;
  });
}

async function enterHeart(page, initialAmmo) {
  // Fixture only: required progression flags and starting ammo. The optional
  // narrative gem is present but deliberately untouched throughout every route.
  // Player-facing mirror/stair completion is covered by finale-regression.test.js.
  const optionalGemPresent = await page.evaluate(() =>
    window.k.get('main.narrative.air').some((object) => object.exists()));
  assert.equal(optionalGemPresent, true);
  await page.evaluate((ammo) => {
    window.gameState.set('empty', 'memorySeal', true);
    window.gameState.set('hallway1', 'memorySeal', true);
    window.gameState.set('mirror', 'receptorsAligned', true);
    window.gameState.set('mirror', 'memorySeal', true);
    window.gameState.set('stair', 'gauntletComplete', true);
    window.gameState.set('player', 'ammo', ammo);
  }, initialAmmo);

  await transition(page, 'main.door.north', 'mirror');
  // Acquire the tool through the real E interaction rather than injecting it.
  await pressE(page, 'mirror.item.prism');
  await page.waitForFunction(() =>
    window.player.hasPrism && window.player.equipped === 'Prism',
  null, { timeout: 4000 });
  await transition(page, 'mirror.door.north', 'stair');
  await transition(page, 'stair.door.north', 'heart');

  await page.evaluate(() => {
    const lamp = window.k.get('heart.lamp.heart').find((object) => object.exists());
    const housing = window.k.get('heart.director.heart').find((object) => object.exists());
    const receptors = [0, 1, 2].map((index) =>
      window.k.get(`heart.receptor.${index}`).find((object) => object.exists()));
    if (!lamp || !housing || receptors.some((receptor) => !receptor)) {
      throw new Error('Heart finale objects are missing');
    }
    window.__heartFinale = {
      lamp,
      housing,
      director: housing.director,
      receptors,
      socket: housing.socket,
    };
    // Instrument the real socket method so an E press must produce a new
    // interaction result, including the wrong-tool false return.
    const socket = housing.socket;
    window.__heartSocketInteractions = [];
    const originalInteract = socket.interact;
    socket.interact = (...args) => {
      const result = originalInteract.apply(socket, args);
      window.__heartSocketInteractions.push({ result });
      return result;
    };
    window.player.nextVulnAt = Infinity;
  });
  await parkPlayer(page);
}

async function recoverWithE(page, initialAmmo) {
  await pressHeartE(page, { ammo: 3, text: LOCKED_TEXT });
  const snapshot = await page.evaluate(() => ({
    ammo: window.gameState.get('player', 'ammo'),
    ending: window.gameState.get('heart', 'ending'),
    drivenOff: window.gameState.get('heart', 'wispDrivenOff', false),
    choices: window.ui.choices,
  }));
  assert.equal(snapshot.ammo, 3);
  assert.equal(snapshot.ending, undefined);
  assert.equal(snapshot.drivenOff, false);
  assert.deepEqual(snapshot.choices, []);
  assert(initialAmmo < 3);
}

async function assertLockedWithE(page, context) {
  await pressHeartE(page, { text: LOCKED_TEXT });
  const snapshot = await page.evaluate(() => ({
    ending: window.gameState.get('heart', 'ending'),
    drivenOff: window.gameState.get('heart', 'wispDrivenOff', false),
    choices: window.ui.choices,
  }));
  assert.equal(snapshot.ending, undefined, context);
  assert.equal(snapshot.drivenOff, false, context);
  assert.deepEqual(snapshot.choices, [], context);
}

async function pressQ(page, expected) {
  await page.keyboard.press('q');
  await page.waitForFunction((equipped) =>
    window.player.equipped === equipped &&
    window.gameState.get('player', 'equipped') === equipped,
  expected, { timeout: 4000 });
}

async function pressSocket(page, deployed, targets, expectedResult) {
  const before = await page.evaluate(() => window.__heartSocketInteractions.length);
  await pressE(page, 'heart.director.heart.prismSocket');
  await page.waitForFunction(({
    before: previousCount, expectedDeployed, expectedTargets, expectedResult,
  }) => {
    const socket = window.k.get('heart.director.heart.prismSocket')[0];
    const interactions = window.__heartSocketInteractions;
    const latest = interactions[interactions.length - 1];
    return interactions.length > previousCount && latest?.result === expectedResult &&
      window.player.prismDeployed === expectedDeployed &&
      socket.deployed === expectedDeployed &&
      window.__heartFinale.director.getBeamTargets().length === expectedTargets;
  }, {
    before,
    expectedDeployed: deployed,
    expectedTargets: targets,
    expectedResult,
  }, { timeout: 4000 });
}

async function ensureHeartPrism(page) {
  await page.evaluate(() => {
    if (!window.player.prismDeployed) window.__heartFinale.socket.interact();
  });
  await page.waitForFunction(() =>
    window.player.prismDeployed === true &&
    window.__heartFinale.director.getBeamTargets().length === 2,
  null, { timeout: 4000 });
}

async function rotateHandleWithInput(page) {
  const before = await page.evaluate(() => {
    const { director } = window.__heartFinale;
    const handle = director.handle;
    window.__heartHandle = handle;
    window.player.frozen = false;
    window.player.nextVulnAt = Infinity;
    window.player.pos.x = handle.pos.x - 20;
    window.player.pos.y = handle.pos.y;
    return director.angle;
  });
  await page.waitForFunction(() =>
    window.player.isColliding(window.__heartHandle), null, { timeout: 5000 });
  await page.keyboard.down('ArrowRight');
  try {
    await page.waitForFunction((angle) =>
      Math.abs(window.__heartFinale.director.angle - angle) > 0.0001,
    before, { timeout: 5000 });
  } finally {
    await page.keyboard.up('ArrowRight');
  }
  const rotated = await page.evaluate(() => ({
    angle: window.__heartFinale.director.angle,
    saved: window.gameState.get('heart.director.heart', 'angle', 0),
  }));
  assert(Math.abs(rotated.angle - before) > 0.0001);
  assert.equal(rotated.saved, rotated.angle);
  await parkPlayer(page);
}

async function alignReceptors(page) {
  await parkPlayer(page);
  const centers = await page.evaluate(() => {
    const { housing, receptors, director } = window.__heartFinale;
    if (!director.prismDeployed || director.getBeamTargets().length !== 2) {
      throw new Error('Heart prism must be deployed with two beams');
    }
    const angles = receptors.map((receptor) => Math.atan2(
      receptor.pos.y - housing.pos.y,
      receptor.pos.x - housing.pos.x
    ));
    // The receptors are 40 degrees apart, matching the Prism's split beams.
    return [(angles[0] + angles[1]) / 2, (angles[1] + angles[2]) / 2];
  });
  // Deterministic angle setup follows the separate physical handle-input
  // assertion; the beam/receptor updates themselves remain live gameplay.
  for (let index = 0; index < centers.length; index++) {
    await page.evaluate((angle) => {
      window.__heartFinale.director.angle = angle;
    }, centers[index]);
    const required = index === 0 ? [0, 1] : [0, 1, 2];
    await page.waitForFunction((indices) => indices.every((receptorIndex) =>
      window.__heartFinale.receptors[receptorIndex].active),
    required, { timeout: 4000 });
  }
  await page.waitForFunction(() => {
    const wisp = window.k.get('heart.enemy.final').find((object) => object.exists());
    return Boolean(wisp && wisp.health === 3) &&
      window.gameState.get('heart', 'receptorsAligned', false);
  }, null, { timeout: 4000 });
  return page.evaluate(() => ({
    active: window.__heartFinale.receptors.map((receptor) => receptor.active),
    health: window.k.get('heart.enemy.final').find((object) => object.exists()).health,
    drivenOff: window.gameState.get('heart', 'wispDrivenOff', false),
    ending: window.gameState.get('heart', 'ending'),
  }));
}

async function driveOffWithSpace(page) {
  const hits = [];
  for (let index = 0; index < 3; index++) {
    const before = await page.evaluate(() => {
      const wisp = window.k.get('heart.enemy.final').find((object) => object.exists());
      if (!wisp) throw new Error(`Final wisp missing before hit ${index + 1}`);
      window.player.pos.x = wisp.pos.x;
      window.player.pos.y = wisp.pos.y;
      window.player.frozen = true;
      window.player.nextVulnAt = Infinity;
      return {
        health: wisp.health,
        ammo: window.gameState.get('player', 'ammo'),
      };
    });
    await page.keyboard.press('Space');
    await page.waitForFunction(({ health, ammo }) => {
      const wisp = window.k.get('heart.enemy.final').find((object) => object.exists());
      const currentHealth = wisp ? wisp.health : 0;
      return currentHealth === health - 1 &&
        window.gameState.get('player', 'ammo') === ammo - 1;
    }, before, { timeout: 4000 });
    const after = await page.evaluate(() => {
      const wisp = window.k.get('heart.enemy.final').find((object) => object.exists());
      return {
        health: wisp ? wisp.health : 0,
        exists: Boolean(wisp),
        ammo: window.gameState.get('player', 'ammo'),
      };
    });
    hits.push({ before: before.health, after: after.health, exists: after.exists });
    assert.equal(after.ammo, before.ammo - 1);
  }
  assert.deepEqual(hits, [
    { before: 3, after: 2, exists: true },
    { before: 2, after: 1, exists: true },
    { before: 1, after: 0, exists: false },
  ]);
  // Objective announcements can supersede the transient drive-off message;
  // the persistent flag is the stable completion assertion.
  await page.waitForFunction(() =>
    window.gameState.get('heart', 'wispDrivenOff', false),
  null, { timeout: 4000 });
  assert.equal(await page.evaluate((text) =>
    window.__heartMessages.includes(text), DRIVE_OFF_TEXT), true);
  assert.equal(await page.evaluate(() => window.gameState.get('heart', 'ending')), undefined);
}

async function chooseEndingWithE(page, key, expected, epilogue) {
  await pressHeartE(page, { choices: 2 });
  assert.equal(await page.evaluate(() => window.gameState.get('heart', 'ending')), undefined);
  await page.keyboard.press(key);
  await page.waitForFunction((choice) =>
    window.gameState.get('heart', 'ending') === choice,
  expected, { timeout: 4000 });
  const snapshot = await page.evaluate((expectedEpilogue) => ({
    ending: window.gameState.get('heart', 'ending'),
    epilogueShown: window.__heartMessages.includes(expectedEpilogue),
  }), epilogue);
  assert.equal(snapshot.ending, expected);
  assert.equal(snapshot.epilogueShown, true);
}

async function verifyRecoveryOnce(page) {
  await loadGame(page);
  await enterHeart(page, 0);
  await recoverWithE(page, 0);
  // Reset only the fixture ammo to verify that the same room instance cannot
  // recover a second time through the routed housing interaction.
  await page.evaluate(() => window.gameState.set('player', 'ammo', 0));
  await primeHeartE(page);
  await pressE(page, 'heart.director.heart', { x: 0, y: -48 });
  await page.waitForFunction((text) => window.ui.text.text === text,
    LOCKED_TEXT, { timeout: 4000 });
  const snapshot = await page.evaluate(() => ({
    ammo: window.gameState.get('player', 'ammo'),
    text: window.ui.text.text,
    ending: window.gameState.get('heart', 'ending'),
  }));
  assert.equal(snapshot.ammo, 0);
  assert.equal(snapshot.text, LOCKED_TEXT);
  assert.equal(snapshot.ending, undefined);
  console.log('PASS: real E lamp/housing recovery works once per room instance');
}

async function runFinale(page, initialAmmo, key, expected, epilogue, fullControls) {
  await loadGame(page);
  await enterHeart(page, initialAmmo);
  await recoverWithE(page, initialAmmo);
  await assertLockedWithE(page, 'Heart Lamp unlocked before receptor alignment');

  if (fullControls) {
    await rotateHandleWithInput(page);
    await pressQ(page, 'Aperture');
    await pressSocket(page, false, 1, false);
    await pressQ(page, 'Prism');
    await pressSocket(page, true, 2, true);
    await pressSocket(page, false, 1, true);
    console.log('PASS: handle rotation, Q cycling, and Prism socket use real controls');
  }

  await ensureHeartPrism(page);
  const exposed = await alignReceptors(page);
  assert.deepEqual(exposed.active, [true, true, true]);
  assert.equal(exposed.health, 3);
  assert.equal(exposed.drivenOff, false);
  assert.equal(exposed.ending, undefined);
  await assertLockedWithE(page, 'Heart Lamp unlocked after alignment but before drive-off');
  await driveOffWithSpace(page);
  await chooseEndingWithE(page, key, expected, epilogue);
  console.log(`PASS: ${initialAmmo} starting ammo completes through real E and Space controls (${expected})`);
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await verifyRecoveryOnce(page);
    await runFinale(page, 0, '1', 'wake', WAKE_TEXT, true);
    await runFinale(page, 1, '2', 'dream', DREAM_TEXT, false);
    await runFinale(page, 2, '1', 'wake', WAKE_TEXT, false);
    console.log('PASS: all ammo cases and both endings complete without optional narrative gems');

    assert.deepEqual(errors, [], `Browser errors: ${errors.join(' | ')}`);
    console.log('ALL HEART FINALE TESTS PASSED');
  },
};
