const assert = require('assert').strict;

async function settleFrames(page, count = 3) {
  await page.evaluate((frames) => new Promise((resolve) => {
    function tick() {
      frames -= 1;
      if (frames <= 0) resolve();
      else requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }), count);
}

async function loadGame(page) {
  await page.goto('http://localhost:3000');
  await page.waitForFunction(() =>
    window.player && window.rooms && window.gameState && window.ui &&
    window.lighting && window.k);
  await page.click('canvas');
  await settleFrames(page, 2);
}

async function interact(page, id) {
  return page.evaluate((objectId) => {
    const object = window.k.get(objectId).find((candidate) => candidate.exists());
    if (!object || typeof object.interact !== 'function') {
      throw new Error(`Missing interactable ${objectId}`);
    }
    return object.interact();
  }, id);
}

async function transition(page, id, target) {
  const result = await interact(page, id);
  assert.equal(result, true, `${id} should open`);
  await page.waitForFunction((room) =>
    window.rooms.currentRoom === room && !window.rooms.isTransitioning(),
  target, { timeout: 10000 });
}

async function objective(page, key) {
  return page.evaluate(async (textKey) => {
    const { getObjective } = await import('/src/systems/objective.js');
    const { TEXTS } = await import('/src/texts.js');
    return { actual: getObjective(window.gameState), expected: TEXTS[textKey] };
  }, key);
}

async function assertObjective(page, key) {
  const result = await objective(page, key);
  assert.equal(result.actual, result.expected, `objective ${key}`);
}

async function mirrorAlignment(page) {
  await page.evaluate(() => {
    const housing = window.k.get('mirror.director.main')[0];
    const receptors = [0, 1].map((index) => window.k.get(`mirror.receptor.${index}`)[0]);
    const angles = receptors.map((receptor) => Math.atan2(
      receptor.pos.y - housing.pos.y,
      receptor.pos.x - housing.pos.x
    ));
    housing.director.angle = (angles[0] + angles[1]) / 2;
  });
  await page.waitForFunction(() =>
    window.gameState.get('mirror', 'receptorsAligned', false) &&
    [0, 1].every((index) => window.k.get(`mirror.receptor.${index}`)[0].active),
  null, { timeout: 5000 });
}

async function heartAlignment(page) {
  const centers = await page.evaluate(() => {
    const housing = window.k.get('heart.director.heart')[0];
    const receptors = [0, 1, 2].map((index) => window.k.get(`heart.receptor.${index}`)[0]);
    const angles = receptors.map((receptor) => Math.atan2(
      receptor.pos.y - housing.pos.y,
      receptor.pos.x - housing.pos.x
    ));
    return [(angles[0] + angles[1]) / 2, (angles[1] + angles[2]) / 2];
  });
  await page.evaluate((angle) => {
    window.k.get('heart.director.heart')[0].director.angle = angle;
  }, centers[0]);
  await page.waitForFunction(() => {
    const receptors = [0, 1].map((index) => window.k.get(`heart.receptor.${index}`)[0]);
    return receptors.every((receptor) => receptor.active);
  }, null, { timeout: 5000 });
  await page.evaluate((angle) => {
    window.k.get('heart.director.heart')[0].director.angle = angle;
  }, centers[1]);
  await page.waitForFunction(() => {
    const wisp = window.k.get('heart.enemy.final').find((object) => object.exists());
    return window.gameState.get('heart', 'receptorsAligned', false) &&
      Boolean(wisp && wisp.health === 3);
  }, null, { timeout: 5000 });
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await loadGame(page);
    await page.evaluate(() => {
      window.gameState.set('empty', 'memorySeal', true);
      window.gameState.set('hallway1', 'memorySeal', true);
      window.player.nextVulnAt = Infinity;
    });
    await assertObjective(page, 'objective.mirrorPrism');
    await transition(page, 'main.door.north', 'mirror');

    // The north door requires both the tool and a completed split-beam puzzle.
    assert.equal(await interact(page, 'mirror.door.north'), false);
    assert.equal(await page.evaluate(() => window.k.get('mirror.door.north')[0].opened), false);
    await assertObjective(page, 'objective.mirrorPrism');
    const mirrorContent = await page.evaluate(() => ({
      receptors: [0, 1].filter((index) =>
        window.k.get(`mirror.receptor.${index}`).some((object) => object.exists())).length,
      gem: window.k.get('mirror.narrative.longing').some((object) => object.exists()),
      gate: window.k.get('mirror.gate.shadow').some((object) => object.exists()),
      seal: window.k.get('mirror.seal.memory').some((object) => object.exists()),
    }));
    assert.deepEqual(mirrorContent, { receptors: 2, gem: true, gate: true, seal: false });

    await interact(page, 'mirror.item.prism');
    await page.waitForFunction(() => window.player.hasPrism && window.player.equipped === 'Prism');
    assert.equal(await interact(page, 'mirror.door.north'), false);
    await assertObjective(page, 'objective.mirrorSplit');

    // A single Aperture beam cannot activate either Prism-only receptor.
    await page.evaluate(() => {
      const lamp = window.k.get('mirror.light.main')[0];
      lamp.setLightOn(true, { checkpoint: false, restore: true });
      const housing = window.k.get('mirror.director.main')[0];
      const receptor = window.k.get('mirror.receptor.0')[0];
      housing.director.angle = Math.atan2(
        receptor.pos.y - housing.pos.y,
        receptor.pos.x - housing.pos.x
      );
    });
    await settleFrames(page, 4);
    assert.deepEqual(await page.evaluate(() => ({
      active: [0, 1].map((index) => window.k.get(`mirror.receptor.${index}`)[0].active),
      aligned: window.gameState.get('mirror', 'receptorsAligned', false),
      seal: window.k.get('mirror.seal.memory').some((object) => object.exists()),
    })), { active: [false, false], aligned: false, seal: false });

    // Deploy the Prism, then verify rotation reuses the two static masks.
    assert.equal(await interact(page, 'mirror.director.main.prismSocket'), true);
    await page.waitForFunction(() => {
      const lamp = window.k.get('mirror.light.main')[0];
      return lamp.intensity > 0 && lamp._splitStaticCanvases?.every((canvas) =>
        canvas && canvas.width > 0 && canvas.height > 0);
    }, null, { timeout: 5000 });
    await page.evaluate(() => {
      const lamp = window.k.get('mirror.light.main')[0];
      window.__finaleMasks = lamp._splitStaticCanvases.slice();
      window.__finaleMaskKeys = lamp._splitStaticKeys.slice();
      window.k.get('mirror.director.main')[0].director.angle += 0.07;
    });
    await page.waitForFunction(() => {
      const lamp = window.k.get('mirror.light.main')[0];
      return lamp._splitStaticKeys.some((key, index) => key !== window.__finaleMaskKeys[index]);
    }, null, { timeout: 5000 });
    assert.equal(await page.evaluate(() => {
      const lamp = window.k.get('mirror.light.main')[0];
      return lamp._splitStaticCanvases.every((canvas, index) =>
        canvas === window.__finaleMasks[index]);
    }), true);
    console.log('PASS: split-mask canvases are reused during director rotation');

    await mirrorAlignment(page);
    await page.waitForFunction(() =>
      window.k.get('mirror.seal.memory').some((object) => object.exists()),
    null, { timeout: 5000 });
    await assertObjective(page, 'objective.mirrorSeal');

    // The optional lore gem is behind a gate that yields in darkness or during
    // shadow-step, but collecting the required seal never consumes the gem.
    await page.waitForFunction(() => window.k.get('mirror.gate.shadow')[0].open === false);
    await page.evaluate(() => {
      window.k.get('mirror.light.main')[0].setLightOn(false, { checkpoint: false, restore: true });
    });
    await page.waitForFunction(() => window.k.get('mirror.gate.shadow')[0].open === true);
    await page.evaluate(() => {
      const lamp = window.k.get('mirror.light.main')[0];
      lamp.setLightOn(true, { checkpoint: false, restore: true });
      window.player.shadowStep = { x: 1, y: 0, remaining: 5, speed: 0 };
    });
    await page.waitForFunction(() => window.k.get('mirror.gate.shadow')[0].open === true);
    await page.evaluate(() => { window.player.shadowStep = null; });
    await page.waitForFunction(() => window.k.get('mirror.gate.shadow')[0].open === false);
    await interact(page, 'mirror.seal.memory');
    assert.equal(await page.evaluate(() => window.gameState.get('mirror', 'memorySeal', false)), true);
    assert.equal(await page.evaluate(() =>
      window.k.get('mirror.narrative.longing').some((object) => object.exists())), true);
    await assertObjective(page, 'objective.mirrorDone');
    console.log('PASS: mirror seal, Prism receptors, shadow gate, and optional-gem independence');

    await transition(page, 'mirror.door.north', 'stair');
    await assertObjective(page, 'objective.stair');
    const stairContent = await page.evaluate(() => ({
      wisps: window.k.get('enemy').filter((object) =>
        object.exists() && object.tags.includes('room:stair')).length,
      routeLights: [0, 1, 2, 3].filter((index) =>
        window.k.get(`stair.light.route${index}`).some((object) => object.exists())).length,
    }));
    assert.deepEqual(stairContent, { wisps: 3, routeLights: 4 });
    assert.equal(await interact(page, 'stair.door.north'), false);
    assert.equal(await page.evaluate(() =>
      window.gameState.get('stair', 'gauntletComplete', false)), false);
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
    await assertObjective(page, 'objective.stairDone');
    await transition(page, 'stair.door.north', 'heart');
    console.log('PASS: stair gauntlet completion gates the Heart route');

    // Remove deployment and prove that the one-beam Aperture path cannot
    // activate Heart receptors or expose the final wisp.
    assert.equal(await interact(page, 'heart.director.heart.prismSocket'), true);
    await page.waitForFunction(() => window.player.prismDeployed === false);
    await assertObjective(page, 'objective.heartPrism');
    for (let index = 0; index < 3; index++) {
      await page.evaluate((receptorIndex) => {
        const housing = window.k.get('heart.director.heart')[0];
        const receptor = window.k.get(`heart.receptor.${receptorIndex}`)[0];
        housing.director.angle = Math.atan2(
          receptor.pos.y - housing.pos.y,
          receptor.pos.x - housing.pos.x
        );
      }, index);
      await settleFrames(page, 2);
    }
    assert.deepEqual(await page.evaluate(() => ({
      active: [0, 1, 2].map((index) => window.k.get(`heart.receptor.${index}`)[0].active),
      aligned: window.gameState.get('heart', 'receptorsAligned', false),
      wisp: window.k.get('heart.enemy.final').some((object) => object.exists()),
    })), { active: [false, false, false], aligned: false, wisp: false });

    assert.equal(await interact(page, 'heart.director.heart.prismSocket'), true);
    await page.waitForFunction(() => window.player.prismDeployed === true);
    await assertObjective(page, 'objective.heart');
    await heartAlignment(page);
    await assertObjective(page, 'objective.heartWisp');
    console.log('PASS: Heart receptors require deployed Prism split beams');

    for (let hit = 0; hit < 3; hit++) {
      await page.evaluate(() => {
        const wisp = window.k.get('heart.enemy.final').find((object) => object.exists());
        if (!wisp) throw new Error('Final wisp missing before flare hit');
        wisp.takeDamage(1, window.player.pos);
      });
      await settleFrames(page, 2);
    }
    await page.waitForFunction(() => window.gameState.get('heart', 'wispDrivenOff', false));
    await assertObjective(page, 'objective.heartChoice');

    const ending = await page.evaluate(() => {
      const lamp = window.k.get('heart.lamp.heart')[0];
      const choiceOpened = lamp.interact();
      const first = lamp.chooseEnding('wake');
      const second = lamp.chooseEnding('dream');
      lamp.interact();
      return {
        choiceOpened,
        first,
        second,
        ending: window.gameState.get('heart', 'ending'),
        choices: window.ui.choices.length,
        text: window.ui.text.text,
      };
    });
    assert.deepEqual(ending, {
      choiceOpened: true,
      first: true,
      second: false,
      ending: 'wake',
      choices: 0,
      text: 'You wake the house with light. Morning returns to every room.',
    });
    await assertObjective(page, 'objective.endingComplete');
    console.log('PASS: terminal ending cannot be overwritten and only shows its epilogue');

    assert.deepEqual(errors, [], `Browser errors: ${errors.join(' | ')}`);
    console.log('ALL FINALE REGRESSION TESTS PASSED');
  },
};
