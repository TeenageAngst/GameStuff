const assert = require('assert').strict;

const GAME_URL = 'http://localhost:3000';
const SAMPLE_TIMES = [100, 450, 850];

async function waitForGame(page) {
  await page.waitForSelector('canvas');
  await page.waitForFunction(() =>
    window.player && window.rooms && window.lighting && window.menu);
}

async function nextFrames(page, count = 3) {
  await page.evaluate((frames) => new Promise((resolve) => {
    let remaining = frames;
    function tick() {
      remaining -= 1;
      if (remaining <= 0) resolve();
      else requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }), count);
}

async function setCheckbox(page, selector, checked) {
  const checkbox = page.locator(selector);
  if ((await checkbox.isChecked()) === checked) return;
  if (checked) await checkbox.check();
  else await checkbox.uncheck();
}

async function startGame(page, reducedMotion) {
  await page.goto(GAME_URL);
  await waitForGame(page);
  await page.click('#menu-new-game');
  await page.waitForFunction(() =>
    window.menu.activePanel === null && !window.player.frozen);

  // Use the actual pause-menu controls for both accessibility fixtures.
  await page.click('#menu-pause-button');
  await page.waitForFunction(() => window.menu.activePanel === 'pause');
  await setCheckbox(page, '#menu-reduced-motion', reducedMotion);
  await setCheckbox(page, '#menu-colorblind-cues', false);
  await page.click('#menu-resume');
  await page.waitForFunction(() =>
    window.menu.activePanel === null && !window.player.frozen);
  await page.click('canvas');
}

async function installFadeReader(page) {
  await page.evaluate(() => {
    window.__accessibilityFadeOpacity = () => {
      const fade = window.k.get().find((object) =>
        object.exists() && object.z === 100 && object.width === 800 &&
        object.height === 600 && typeof object.opacity === 'number');
      return fade ? fade.opacity : null;
    };
  });
}

async function transitionThroughSouthDoor(page) {
  await installFadeReader(page);
  await page.evaluate(() => {
    const door = window.k.get('main.door.south').find((object) =>
      object.exists() && object.isDoor);
    window.player.nextVulnAt = Infinity;
    window.player.pos.x = door.pos.x + door.width / 2;
    window.player.pos.y = door.pos.y + door.height / 2;
  });
  await page.waitForFunction(() => {
    const door = window.k.get('main.door.south').find((object) =>
      object.exists() && object.isDoor);
    return door && window.player.isColliding(door);
  });
  await page.keyboard.press('e');
  await page.waitForFunction(() => window.rooms.isTransitioning());

  const started = Date.now();
  const samples = [];
  for (const sampleTime of SAMPLE_TIMES) {
    const remaining = sampleTime - (Date.now() - started);
    if (remaining > 0) await page.waitForTimeout(remaining);
    samples.push(await page.evaluate(() => ({
      room: window.rooms.currentRoom,
      frozen: window.player.frozen,
      transitioning: window.rooms.isTransitioning(),
      fade: window.__accessibilityFadeOpacity(),
    })));
  }
  await page.waitForFunction(() =>
    !window.rooms.isTransitioning() && !window.player.frozen,
    null, { timeout: 3000 });
  return samples;
}

async function activateMainLamp(page) {
  await page.evaluate(() => {
    const lamp = window.k.get('main.environment.light').find((object) => object.exists());
    window.player.nextVulnAt = Infinity;
    window.player.pos.x = lamp.pos.x + lamp.width / 2;
    window.player.pos.y = lamp.pos.y + lamp.height / 2;
  });
  await page.waitForFunction(() => {
    const lamp = window.k.get('main.environment.light').find((object) => object.exists());
    return lamp && window.player.isColliding(lamp);
  });
  await page.keyboard.press('e');
  await page.waitForFunction(() => {
    const lamp = window.k.get('main.environment.light')[0];
    return lamp && lamp.lightOn && lamp.intensity >= 0.99;
  });
}

async function lightingSnapshot(page) {
  return page.evaluate(() => {
    const canvas = [...document.querySelectorAll('canvas')].find((element) =>
      element.style.zIndex === '10');
    if (!canvas) throw new Error('Missing lighting canvas');
    return canvas.toDataURL();
  });
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await startGame(page, false);
    const normal = await transitionThroughSouthDoor(page);

    await startGame(page, true);
    const reduced = await transitionThroughSouthDoor(page);

    for (let index = 0; index < SAMPLE_TIMES.length; index++) {
      assert.equal(reduced[index].room, normal[index].room,
        `Room changed at ${SAMPLE_TIMES[index]}ms: ${JSON.stringify({ normal: normal[index], reduced: reduced[index] })}`);
      assert.equal(reduced[index].frozen, normal[index].frozen,
        `Frozen state changed at ${SAMPLE_TIMES[index]}ms`);
      assert.equal(reduced[index].transitioning, normal[index].transitioning,
        `Transition state changed at ${SAMPLE_TIMES[index]}ms`);
    }
    assert(reduced.some((sample, index) => sample.fade !== normal[index].fade),
      'Reduced motion did not change the cosmetic fade');
    assert(reduced.every((sample) => sample.fade === 0 || sample.fade === 1),
      'Reduced-motion fade was not a cosmetic cut');
    console.log('PASS: reduced motion changes only fade opacity, not room/frozen timing');

    await startGame(page, false);
    await activateMainLamp(page);
    await page.click('#menu-pause-button');
    await page.waitForFunction(() => window.menu.activePanel === 'pause');
    await nextFrames(page, 3);
    const beforeCues = await lightingSnapshot(page);
    await page.check('#menu-colorblind-cues');
    await nextFrames(page, 3);
    const withCues = await lightingSnapshot(page);
    assert.notEqual(withCues, beforeCues,
      'Colorblind toggle did not change rendered lighting-canvas output');
    await page.uncheck('#menu-colorblind-cues');
    await nextFrames(page, 3);
    const withoutCues = await lightingSnapshot(page);
    assert.equal(withoutCues, beforeCues,
      'Disabling colorblind cues did not restore the lighting-canvas output');
    console.log('PASS: colorblind toggle changes rendered lighting cues and restores output');

    assert.deepEqual(errors, [], `Browser errors: ${errors.join(' | ')}`);
  },
};
