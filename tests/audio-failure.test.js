const assert = require('assert').strict;

const GAME_URL = 'http://localhost:3000';

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    // Keep the game composition root out of this fixture so the audio module
    // can be exercised with a deliberately suspended WebAudio context.
    await page.route('**/main.js', (route) => route.fulfill({
      status: 200,
      contentType: 'application/javascript',
      body: '',
    }));
    await page.addInitScript(() => {
      class SuspendedAudioContext {
        constructor() {
          this.state = 'suspended';
          this.currentTime = 0;
          this.destination = {};
        }
        createGain() {
          return { gain: { value: 0 }, connect() {} };
        }
        resume() {
          return Promise.reject(new Error('autoplay denied'));
        }
      }
      window.AudioContext = SuspendedAudioContext;
      window.webkitAudioContext = SuspendedAudioContext;
    });

    await page.goto(GAME_URL);
    const beforeGesture = await page.evaluate(async () => {
      window.__audioFailureModule = await import('./src/systems/audio.js');
      return window.__audioFailureModule.initAudio();
    });
    assert.equal(beforeGesture, false);

    // A real browser click satisfies the gesture gate; the fake context then
    // remains suspended and rejects resume to exercise the failure path.
    await page.click('body');
    const result = await page.evaluate(async () => {
      const audio = window.__audioFailureModule;
      const first = audio.initAudio();
      const cue = audio.playCue('menu');
      const ambience = audio.setAmbience('exploration');
      await new Promise((resolve) => setTimeout(resolve, 0));
      const afterRejectedResume = audio.initAudio();
      return { first, cue, ambience, afterRejectedResume };
    });
    assert.deepEqual(result, {
      first: false,
      cue: false,
      ambience: false,
      afterRejectedResume: false,
    });
    assert.deepEqual(errors, [], `Browser errors: ${errors.join(' | ')}`);
    console.log('PASS: suspended context with rejected resume returns false without throwing');
  },
};
