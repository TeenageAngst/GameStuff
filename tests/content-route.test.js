const assert = require('assert').strict;
const { sleep, dismissTitle } = require('./harness');

const LOCKED_TEXT = 'The Heart Lamp is silent. Align the three receptors and drive off the final wisp.';
const DRIVE_OFF_TEXT = 'The final wisp dissolves. The Heart Lamp is ready.';
const WAKE_TEXT = 'You wake the house with light. Morning returns to every room.';
const DREAM_TEXT = 'You leave the house dreaming in shadow. Its lanterns glow on.';
const NARRATIVE_TEXT = 'The air feels heavy here...';
const OPTIONAL_GEMS = ['main.narrative.air', 'main.stat.speed'];

async function loadGame(page) {
  await page.goto('http://localhost:3000');
  await page.waitForFunction(() =>
    window.player && window.rooms && window.gameState && window.ui &&
    window.lighting && window.k);
  await page.click('canvas');
  await dismissTitle(page);
  await sleep(50);

  // Both optional gems remain in the main room. Watch the persistent UI and
  // player state so a gem cannot be collected and then hidden by a transition.
  await page.evaluate((narrativeText) => {
    const originalShow = window.ui.show;
    window.__contentRoute = {
      narrativeShows: 0,
      initialSpeed: window.player.speed,
      messages: [],
    };
    window.ui.show = function (message, ...args) {
      window.__contentRoute.messages.push(message);
      if (message === narrativeText) window.__contentRoute.narrativeShows++;
      return originalShow.call(this, message, ...args);
    };
  }, NARRATIVE_TEXT);

  const gemsPresent = await page.evaluate((ids) => ids.every((id) =>
    window.k.get(id).some((object) => object.exists())), OPTIONAL_GEMS);
  assert.equal(gemsPresent, true, 'optional gems should start present');
}

async function waitForRoom(page, target) {
  await page.waitForFunction((room) =>
    window.rooms.currentRoom === room && !window.rooms.isTransitioning(),
  target, { timeout: 8000 });
}

// Position the real player so the same first-interactable selection used by
// the E handler chooses the requested object.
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
  try {
    await page.waitForFunction((objectId) => {
      const object = window.k.get(objectId).find((candidate) => candidate.exists());
      const first = window.k.get('interactable').find((candidate) =>
        candidate.exists() && window.player.isColliding(candidate));
      return object && first && first.tags.includes(objectId);
    }, id, { timeout: 5000 });
  } catch (error) {
    throw new Error(`positionAt ${id}: ${error.message}`);
  }
}

async function pressE(page, id, offset) {
  await positionAt(page, id, offset);
  await page.keyboard.press('e');
}

async function pressSocket(page, id) {
  for (let attempt = 0; attempt < 32; attempt++) {
    await page.evaluate(({ objectId, attemptIndex }) => {
      const socket = window.k.get(objectId).find((object) => object.exists());
      if (!socket) throw new Error(`Missing ${objectId}`);
      const candidates = [{ x: 0, y: 0 }];
      for (const radius of [20, 28, 36, 44]) {
        for (let sector = 0; sector < 8; sector++) {
          const angle = sector * Math.PI / 4;
          candidates.push({
            x: Math.cos(angle) * radius,
            y: Math.sin(angle) * radius,
          });
        }
      }
      const offset = candidates[attemptIndex % candidates.length];
      window.player.frozen = true;
      window.player.nextVulnAt = Infinity;
      window.player.pos.x = socket.pos.x + offset.x;
      window.player.pos.y = socket.pos.y + offset.y;
    }, { objectId: id, attemptIndex: attempt });

    // Teleporting does not synchronously update Kaplay's collision transforms.
    // Wait for the real interaction selection before sending E.
    let selected = false;
    try {
      await page.waitForFunction((objectId) => {
        const socket = window.k.get(objectId).find((object) => object.exists());
        const first = window.k.get('interactable').find((object) =>
          object.exists() && window.player.isColliding(object));
        return socket && first && first.tags.includes(objectId);
      }, id, { timeout: 250 });
      selected = true;
    } catch {}
    if (!selected) continue;

    const before = await page.evaluate(() => window.player.prismDeployed);
    await page.keyboard.press('e');
    try {
      await page.waitForFunction((previous) =>
        window.player.prismDeployed !== previous,
      before, { timeout: 500 });
    } catch {}
    if (await page.evaluate(() => window.player.prismDeployed === true)) return;
  }
  throw new Error(`Could not select ${id} for a real E interaction`);
}

async function transition(page, id, target) {
  await pressE(page, id);
  await waitForRoom(page, target);
}

async function flag(page, room, key) {
  return page.evaluate(({ roomId, stateKey }) =>
    window.gameState.get(roomId, stateKey, false),
  { roomId: room, stateKey: key });
}

async function parkPlayer(page) {
  await page.evaluate(() => {
    window.player.pos.x = 100;
    window.player.pos.y = 100;
    window.player.frozen = true;
    window.player.nextVulnAt = Infinity;
  });
}

async function waitForSeal(page, id) {
  await page.waitForFunction((objectId) =>
    window.k.get(objectId).some((object) => object.exists()),
  id, { timeout: 5000 });
}

async function rotateEmptyDirector(page) {
  await page.evaluate(() => {
    const housing = window.k.get('empty.director.main')[0];
    const handle = window.k.get('room:empty').find((object) =>
      object !== housing && object.width === 30 && object.height === 4 &&
      typeof object.angle === 'number');
    if (!handle) throw new Error('Missing empty-room director handle');
    window.__contentRouteDirectorHandle = handle;
    window.player.frozen = false;
    window.player.nextVulnAt = Infinity;
    window.player.pos.x = handle.pos.x - 20;
    window.player.pos.y = handle.pos.y;
  });
  await page.waitForFunction(() =>
    window.player.isColliding(window.__contentRouteDirectorHandle),
  null, { timeout: 5000 });
  await page.waitForFunction(() => {
    const angle = window.gameState.get('empty.director.main', 'angle', 0);
    return Number.isFinite(angle) && Math.abs(angle) > 0.0001;
  }, null, { timeout: 5000 });
  await parkPlayer(page);
}

async function completeEmpty(page) {
  await transition(page, 'main.door.south', 'empty');
  await pressE(page, 'empty.switch.red');
  await page.waitForFunction(() =>
    window.gameState.get('empty.light.red', 'lightOn', false) === true,
  null, { timeout: 4000 });
  await rotateEmptyDirector(page);
  await waitForSeal(page, 'empty.seal.memory');
  await pressE(page, 'empty.seal.memory');
  await page.waitForFunction(() =>
    window.gameState.get('empty', 'memorySeal', false) === true,
  null, { timeout: 4000 });
  assert.equal(await flag(page, 'empty', 'memorySeal'), true);
}

async function completeHallway(page) {
  await transition(page, 'main.door.east', 'hallway1');
  await page.evaluate(() => {
    window.player.nextVulnAt = Infinity;
    window.player.frozen = true;
    window.player.pos.x = 60;
    window.player.pos.y = 150;
  });
  await waitForSeal(page, 'hallway1.seal.memory');
  await pressE(page, 'hallway1.seal.memory');
  await page.waitForFunction(() =>
    window.gameState.get('hallway1', 'memorySeal', false) === true,
  null, { timeout: 4000 });
  assert.equal(await flag(page, 'hallway1', 'memorySeal'), true);
}

async function deployMirrorPrism(page) {
  await transition(page, 'main.door.north', 'mirror');
  assert.equal(await page.evaluate(() => window.player.hasPrism), false);

  // The mirror lamp is a real switchable light; the Prism socket only works
  // after the pickup and while the Prism is equipped.
  await pressE(page, 'mirror.light.main');
  await page.waitForFunction(() =>
    window.gameState.get('mirror.light.main', 'lightOn', false) === true,
  null, { timeout: 4000 });
  await pressE(page, 'mirror.item.prism');
  await page.waitForFunction(() =>
    window.player.hasPrism && window.player.equipped === 'Prism',
  null, { timeout: 4000 });
  await pressSocket(page, 'mirror.director.main.prismSocket');
  await page.waitForFunction(() => {
    const housing = window.k.get('mirror.director.main')[0];
    const socket = window.k.get('mirror.director.main.prismSocket')[0];
    return window.player.prismDeployed === true && socket.deployed === true &&
      housing.director.getBeamTargets().length === 2;
  }, null, { timeout: 4000 });
  await page.waitForFunction(() => {
    const housing = window.k.get('mirror.director.main')[0];
    const lamp = window.k.get('mirror.light.main')[0];
    const masks = lamp._splitStaticCanvases;
    return lamp.intensity > 0 && lamp._splitCompositeCanvas &&
      Array.isArray(masks) && masks.length === 2 &&
      masks.every((mask) => mask && mask.width > 0 && mask.height > 0) &&
      housing.director.getBeamTargets().length === 2;
  }, null, { timeout: 5000 });

  const prism = await page.evaluate(() => {
    const housing = window.k.get('mirror.director.main')[0];
    const angles = housing.director.beamAngles;
    return {
      deployed: window.player.prismDeployed,
      storedDeployed: window.gameState.get('player', 'prismDeployed', false),
      targets: housing.director.getBeamTargets().length,
      angles,
    };
  });
  assert.equal(prism.deployed, true);
  assert.equal(prism.storedDeployed, true);
  assert.equal(prism.targets, 2);
  assert.equal(prism.angles.length, 2);
  assert(Math.abs((prism.angles[1] - prism.angles[0]) - 2 * Math.PI / 9) < 1e-9);
}

async function setupHeart(page) {
  // Deterministic puzzle setup after the real Prism pickup/socket assertions:
  // aim the deployed split beam at the two mirror receptors, collect the
  // third seal, then cross the stair's north-door completion trigger.
  await page.evaluate(() => {
    const housing = window.k.get('mirror.director.main')[0];
    const receptors = [0, 1].map((index) => window.k.get(`mirror.receptor.${index}`)[0]);
    const angles = receptors.map((receptor) => Math.atan2(
      receptor.pos.y - housing.pos.y,
      receptor.pos.x - housing.pos.x
    ));
    housing.director.angle = (angles[0] + angles[1]) / 2;
    window.player.nextVulnAt = Infinity;
  });
  await page.waitForFunction(() =>
    window.gameState.get('mirror', 'receptorsAligned', false) &&
    window.k.get('mirror.seal.memory').some((object) => object.exists()),
  null, { timeout: 5000 });
  await page.evaluate(() => window.k.get('mirror.seal.memory')[0].interact());
  await page.waitForFunction(() =>
    window.gameState.get('mirror', 'memorySeal', false) === true,
  null, { timeout: 4000 });

  await transition(page, 'mirror.door.north', 'stair');
  await page.evaluate(() => {
    const door = window.k.get('stair.door.north')[0];
    window.player.nextVulnAt = Infinity;
    window.player.frozen = false;
    window.player.pos.x = door.pos.x + 24;
    window.player.pos.y = door.pos.y + 32;
  });
  await page.waitForFunction(() =>
    window.gameState.get('stair', 'gauntletComplete', false),
  null, { timeout: 5000 });
  await transition(page, 'stair.door.north', 'heart');
  await page.evaluate(() => {
    const housing = window.k.get('heart.director.heart')
      .find((object) => object.exists());
    const director = housing?.director;
    const receptors = [0, 1, 2].map((index) =>
      window.k.get(`heart.receptor.${index}`).find((object) => object.exists()));
    if (!housing || !director || receptors.some((receptor) => !receptor)) {
      throw new Error('Heart finale objects are missing');
    }
    window.__contentRouteHeart = {
      housing,
      director,
      receptors,
      socket: director.socket,
      handle: director.handle,
    };
    window.player.nextVulnAt = Infinity;
  });
  await parkPlayer(page);
}

async function primeHeartUI(page) {
  await page.evaluate(() => {
    window.ui.clearChoices?.();
    window.ui.text.text = '__content_route_heart_e_sentinel__';
    window.ui.text.opacity = 0;
    window.ui.msgBox.opacity = 0;
  });
}

// Try valid positions around the housing with real E presses. This avoids the
// overlapping lamp, socket, and handle intercepting the intended interaction.
async function pressHeartLamp(page, expectation) {
  await primeHeartUI(page);
  let lastPosition;
  for (let attempt = 0; attempt < 16; attempt++) {
    lastPosition = await page.evaluate((attemptIndex) => {
      const { housing, director } = window.__contentRouteHeart;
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
  throw new Error(`Heart Lamp E interaction did not produce ${JSON.stringify(expectation)}; last position ${JSON.stringify(lastPosition)}`);
}

async function alignHeartWithSplitPrism(page) {
  await parkPlayer(page);
  const centers = await page.evaluate(() => {
    const { housing, receptors, director } = window.__contentRouteHeart;
    const angles = receptors.map((receptor) => Math.atan2(
      receptor.pos.y - housing.pos.y,
      receptor.pos.x - housing.pos.x
    ));
    if (!director.prismDeployed || director.getBeamTargets().length !== 2) {
      throw new Error('Heart prism must remain deployed with two beams');
    }
    // The receptors are 40 degrees apart and the split beams are 40 degrees
    // apart. These two center angles activate all three through real beam
    // collision updates rather than directly setting receptor state.
    return [(angles[0] + angles[1]) / 2, (angles[1] + angles[2]) / 2];
  });

  await page.evaluate((angle) => {
    window.__contentRouteHeart.director.angle = angle;
  }, centers[0]);
  await page.waitForFunction(() => {
    const { receptors } = window.__contentRouteHeart;
    return receptors[0].active && receptors[1].active;
  }, null, { timeout: 4000 });

  await page.evaluate((angle) => {
    window.__contentRouteHeart.director.angle = angle;
  }, centers[1]);
  await page.waitForFunction(() => {
    const { receptors } = window.__contentRouteHeart;
    return receptors.every((receptor) => receptor.active);
  }, null, { timeout: 4000 });
  await page.waitForFunction(() => {
    const wisp = window.k.get('heart.enemy.final').find((object) => object.exists());
    return Boolean(wisp && wisp.health === 3) &&
      window.gameState.get('heart', 'receptorsAligned', false) === true;
  }, null, { timeout: 4000 });

  const snapshot = await page.evaluate(() => ({
    active: window.__contentRouteHeart.receptors.map((receptor) => receptor.active),
    deployed: window.player.prismDeployed,
    targets: window.__contentRouteHeart.director.getBeamTargets().length,
    drivenOff: window.gameState.get('heart', 'wispDrivenOff', false),
    ending: window.gameState.get('heart', 'ending'),
  }));
  assert.deepEqual(snapshot.active, [true, true, true]);
  assert.equal(snapshot.deployed, true);
  assert.equal(snapshot.targets, 2);
  assert.equal(snapshot.drivenOff, false);
  assert.equal(snapshot.ending, undefined);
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
  // The persistent encounter flag is the completion contract. Objective
  // announcements may immediately replace the transient drive-off message.
  await page.waitForFunction(() =>
    window.gameState.get('heart', 'wispDrivenOff', false),
  null, { timeout: 4000 });
  assert.equal(await page.evaluate((text) =>
    window.__contentRoute.messages.includes(text), DRIVE_OFF_TEXT), true);
  assert.equal(await page.evaluate(() => window.gameState.get('heart', 'ending')), undefined);
}

async function chooseEnding(page, key, expected, epilogue) {
  await pressHeartLamp(page, { choices: 2 });
  assert.equal(await page.evaluate(() => window.gameState.get('heart', 'ending')), undefined);
  await page.keyboard.press(key);
  await page.waitForFunction((choice) =>
    window.gameState.get('heart', 'ending') === choice,
  expected, { timeout: 4000 });
  const snapshot = await page.evaluate((expectedEpilogue) => ({
    ending: window.gameState.get('heart', 'ending'),
    epilogueShown: window.__contentRoute.messages.includes(expectedEpilogue),
  }), epilogue);
  assert.equal(snapshot.ending, expected);
  assert.equal(snapshot.epilogueShown, true);
}

async function assertOptionalGemsUntouched(page) {
  const snapshot = await page.evaluate(() => ({
    narrativeShows: window.__contentRoute.narrativeShows,
    speedStateDefined: window.gameState.get('player', 'speed', undefined) !== undefined,
    speedUnchanged: window.player.speed === window.__contentRoute.initialSpeed,
  }));
  assert.deepEqual(snapshot, {
    narrativeShows: 0,
    speedStateDefined: false,
    speedUnchanged: true,
  });
}

async function runRoute(page, { order, key, ending, epilogue }) {
  await loadGame(page);
  if (order === 'empty-first') {
    await completeEmpty(page);
    assert.equal(await flag(page, 'hallway1', 'memorySeal'), false);
    await transition(page, 'empty.door.north', 'main');
    await completeHallway(page);
    await transition(page, 'hallway1.door.west', 'main');
  } else {
    await completeHallway(page);
    assert.equal(await flag(page, 'empty', 'memorySeal'), false);
    await transition(page, 'hallway1.door.west', 'main');
    await completeEmpty(page);
    await transition(page, 'empty.door.north', 'main');
  }

  assert.equal(await flag(page, 'empty', 'memorySeal'), true);
  assert.equal(await flag(page, 'hallway1', 'memorySeal'), true);
  assert.equal(await page.evaluate(() => window.rooms.currentRoom), 'main');
  await deployMirrorPrism(page);
  await setupHeart(page);

  // The first lamp interaction also exercises the room's one-time ammo
  // recovery before the final wisp is exposed.
  await pressHeartLamp(page, { text: LOCKED_TEXT, ammo: 3 });
  assert.equal(await page.evaluate(() => window.gameState.get('heart', 'ending')), undefined);
  assert.equal(await page.evaluate(() => window.gameState.get('heart', 'wispDrivenOff', false)), false);

  await alignHeartWithSplitPrism(page);
  await driveOffWithSpace(page);
  await chooseEnding(page, key, ending, epilogue);
  await assertOptionalGemsUntouched(page);
  console.log(`PASS: ${order} route reaches ${ending} without optional gems`);
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await runRoute(page, {
      order: 'empty-first', key: '1', ending: 'wake', epilogue: WAKE_TEXT,
    });
    await runRoute(page, {
      order: 'hallway-first', key: '2', ending: 'dream', epilogue: DREAM_TEXT,
    });

    assert.deepEqual(errors, [], `Browser errors: ${errors.join(' | ')}`);
    console.log('ALL CONTENT ROUTE TESTS PASSED');
  },
};
