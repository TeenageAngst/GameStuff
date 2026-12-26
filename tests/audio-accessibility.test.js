const assert = require('assert').strict;

const GAME_URL = 'http://localhost:3000';
const AUDIO_EXTENSION = /\.(mp3|wav|ogg|m4a|aac|flac)(\?|$)/i;

async function waitForGame(page) {
  await page.waitForSelector('canvas');
  await page.waitForFunction(() =>
    window.player && window.rooms && window.gameState && window.menu &&
    window.saveGame && window.continueGame);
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

async function inputBlocked(page) {
  return page.evaluate(async () => {
    const { isInputBlocked } = await import('./src/systems/input.js');
    return isInputBlocked();
  });
}

async function assertHeldMovement(page) {
  await page.click('canvas');
  const before = await page.evaluate(() => window.player.pos.x);
  await page.keyboard.down('ArrowRight');
  await nextFrames(page, 12);
  await page.keyboard.up('ArrowRight');
  await nextFrames(page, 2);
  const after = await page.evaluate(() => window.player.pos.x);
  assert(after > before, `Held ArrowRight did not move the player: ${before} -> ${after}`);
}

async function audioCalls(page) {
  return page.evaluate(async () => {
    const audio = await import('./src/systems/audio.js');
    return {
      init: audio.initAudio(),
      cue: audio.playCue('menu'),
      ambience: audio.setAmbience('exploration'),
      contexts: window.__audioAccessibilityContexts.length,
    };
  });
}

async function accessibilityState(page) {
  return page.evaluate(() => {
    const root = document.documentElement;
    return {
      reducedClass: root.classList.contains('reduced-motion'),
      colorblindClass: root.classList.contains('colorblind-safe'),
      reducedDataset: root.dataset.reducedMotion,
      colorblindDataset: root.dataset.colorblindCues,
      reducedChecked: document.querySelector('#menu-reduced-motion').checked,
      colorblindChecked: document.querySelector('#menu-colorblind-cues').checked,
      options: window.menu.accessibility,
      saved: JSON.parse(localStorage.getItem('last-aperture.accessibility.v1') || 'null'),
    };
  });
}

function assertAccessibility(state, expected) {
  assert.equal(state.reducedClass, expected);
  assert.equal(state.colorblindClass, expected);
  assert.equal(state.reducedDataset, String(expected));
  assert.equal(state.colorblindDataset, String(expected));
  assert.equal(state.reducedChecked, expected);
  assert.equal(state.colorblindChecked, expected);
  assert.equal(state.options.reducedMotion, expected);
  assert.equal(state.options.colorblindCues, expected);
  assert.equal(state.saved.reducedMotion, expected);
  assert.equal(state.saved.colorblindCues, expected);
}

async function setAccessibility(page, reducedMotion, colorblindCues) {
  const reduced = page.locator('#menu-reduced-motion');
  const colorblind = page.locator('#menu-colorblind-cues');
  if ((await reduced.isChecked()) !== reducedMotion) {
    if (reducedMotion) await reduced.check();
    else await reduced.uncheck();
  }
  if ((await colorblind.isChecked()) !== colorblindCues) {
    if (colorblindCues) await colorblind.check();
    else await colorblind.uncheck();
  }
}

module.exports = {
  async run(page) {
    const errors = [];
    const audioRequests = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('request', (request) => {
      if (AUDIO_EXTENSION.test(request.url())) audioRequests.push(request.url());
    });
    await page.addInitScript(() => {
      window.__audioAccessibilityContexts = [];
      const NativeAudioContext = window.AudioContext || window.webkitAudioContext;
      if (!NativeAudioContext) return;
      class TrackedAudioContext extends NativeAudioContext {
        constructor(...args) {
          super(...args);
          window.__audioAccessibilityContexts.push(this);
        }
      }
      window.AudioContext = TrackedAudioContext;
      window.webkitAudioContext = TrackedAudioContext;
    });

    await page.goto(GAME_URL);
    await waitForGame(page);

    // No trusted gesture has occurred yet. All public audio operations must
    // remain inert, including the ambience request itself.
    const initialContexts = await page.evaluate(() =>
      window.__audioAccessibilityContexts.length);
    const beforeGesture = await audioCalls(page);
    assert.equal(beforeGesture.contexts, initialContexts);
    assert.equal(beforeGesture.init, false);
    assert.equal(beforeGesture.cue, false);
    assert.equal(beforeGesture.ambience, false);
    console.log('PASS: audio initialization, cues, and ambience are inert before a real gesture');

    // Use Playwright's real browser click, not element.click()/dispatchEvent.
    await page.click('#menu-new-game');
    await page.waitForFunction(() =>
      window.menu.activePanel === null && !window.player.frozen);
    const afterGesture = await audioCalls(page);
    assert.equal(afterGesture.init, true);
    assert.equal(afterGesture.cue, true);
    assert.equal(afterGesture.ambience, true);
    assert(afterGesture.contexts > beforeGesture.contexts,
      'The real click did not create a procedural AudioContext');
    await page.waitForFunction((count) =>
      window.__audioAccessibilityContexts.slice(count)
        .some((context) => context.state === 'running'), beforeGesture.contexts);
    assert.equal(await inputBlocked(page), false);
    await assertHeldMovement(page);
    console.log('PASS: real click initializes audio/cues/ambience without blocking frame-spanning input');

    await page.click('#menu-pause-button');
    await page.waitForFunction(() => window.menu.activePanel === 'pause');
    await setAccessibility(page, true, true);
    assertAccessibility(await accessibilityState(page), true);
    assert.equal(await inputBlocked(page), true, 'Pause menu input gate changed while toggling');
    console.log('PASS: reduced-motion and colorblind-safe options toggle on together');

    await setAccessibility(page, false, false);
    assertAccessibility(await accessibilityState(page), false);
    assert.equal(await inputBlocked(page), true);
    console.log('PASS: both accessibility options toggle off without changing the pause gate');

    // Turn both back on and reload to prove the saved preferences are restored,
    // including hidden checkbox state and root classes/dataset values.
    await setAccessibility(page, true, true);
    assertAccessibility(await accessibilityState(page), true);
    await page.reload();
    await waitForGame(page);
    assertAccessibility(await accessibilityState(page), true);
    assert.equal(await inputBlocked(page), true);
    console.log('PASS: accessibility preferences and checked states persist across reload');

    await page.click('#menu-new-game');
    await page.waitForFunction(() =>
      window.menu.activePanel === null && !window.player.frozen);
    await page.click('#menu-pause-button');
    await page.waitForFunction(() => window.menu.activePanel === 'pause');
    await setAccessibility(page, false, false);
    assertAccessibility(await accessibilityState(page), false);
    await page.click('#menu-resume');
    await page.waitForFunction(() =>
      window.menu.activePanel === null && !window.player.frozen);
    assert.equal(await inputBlocked(page), false);
    await assertHeldMovement(page);
    console.log('PASS: toggling off and resuming preserves frame-spanning gameplay input');

    assert.deepEqual(audioRequests, [], `External audio requests: ${audioRequests.join(', ')}`);
    assert.equal(await page.evaluate(() => document.querySelectorAll('audio').length), 0);
    assert.deepEqual(errors, [], `Browser errors: ${errors.join(' | ')}`);
    console.log('PASS: no external audio files or browser errors are required');
  },
};
