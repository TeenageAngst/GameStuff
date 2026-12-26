const assert = require('assert').strict;

const GAME_URL = 'http://localhost:3000';

async function nextFrames(page, count = 2) {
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

async function createTestMenu(page) {
  await page.evaluate(async () => {
    const { createMenu } = await import('./src/menu.js');
    window.testMenu = createMenu({
      onNewGame: () => true,
      onReset: () => false,
    });
  });
}

async function startExploration(page) {
  await page.click('#menu-new-game');
  await page.waitForFunction(() => window.testMenu.activePanel === null);
  await page.click('#menu-pause-button');
  await page.waitForFunction(() => window.testMenu.activePanel === 'pause');
  const frequencies = await page.evaluate(() => window.__startedFrequencies.slice());
  assert(frequencies.includes(98) && frequencies.includes(146.83),
    `Exploration ambience was not started: ${frequencies.join(', ')}`);
}

async function suspendAndRequestTitle(page) {
  await page.evaluate(() => { window.__fakeAudio.state = 'suspended'; });
  await page.click('#menu-reset');
  await page.waitForFunction(() =>
    document.querySelector('#menu-status').textContent === 'Reset could not be completed.');
}

async function audioCalls(page) {
  return page.evaluate(async () => {
    const audio = await import('./src/systems/audio.js');
    return {
      init: audio.initAudio(),
      cue: audio.playCue('menu'),
      ambience: audio.setAmbience('title'),
    };
  });
}

module.exports = {
  async run(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/main.js', (route) => route.fulfill({
      status: 200,
      contentType: 'application/javascript',
      body: '',
    }));
    await page.addInitScript(() => {
      window.__startedFrequencies = [];
      window.__stoppedFrequencies = [];
      const parameter = () => ({
        value: 0,
        setValueAtTime(value) { this.value = value; },
        exponentialRampToValueAtTime(value) { this.value = value; },
        linearRampToValueAtTime(value) { this.value = value; },
        cancelScheduledValues() {},
      });
      class ControllableAudioContext {
        constructor() {
          this.state = 'running';
          this.currentTime = 0;
          this.destination = {};
          window.__fakeAudio = this;
        }
        createGain() {
          return { gain: parameter(), connect() {}, disconnect() {} };
        }
        createOscillator() {
          return {
            frequency: parameter(),
            detune: parameter(),
            connect() {},
            disconnect() {},
            start() { window.__startedFrequencies.push(this.frequency.value); },
            stop() { window.__stoppedFrequencies.push(this.frequency.value); },
          };
        }
        resume() {
          if (window.__resumeMode === 'reject') {
            return Promise.reject(new Error('autoplay denied'));
          }
          return new Promise((resolve) => {
            window.__resolveAudioResume = () => {
              this.state = 'running';
              resolve();
            };
          });
        }
      }
      window.AudioContext = ControllableAudioContext;
      window.webkitAudioContext = ControllableAudioContext;
    });

    await page.goto(GAME_URL);
    await page.evaluate(() => { window.__resumeMode = 'pending'; });
    await createTestMenu(page);
    await startExploration(page);

    // Existing exploration ambience is playing when Reset requests title during
    // a suspended/pending resume. No API may claim success while it is pending.
    await suspendAndRequestTitle(page);
    await page.waitForFunction(() => Boolean(window.__resolveAudioResume));
    assert.deepEqual(await audioCalls(page), {
      init: false,
      cue: false,
      ambience: false,
    });
    await page.evaluate(() => window.__resolveAudioResume());
    await nextFrames(page);
    await page.waitForFunction(() =>
      window.__startedFrequencies.includes(110) &&
      window.__startedFrequencies.includes(164.81));
    const resumed = await page.evaluate(async () => {
      const audio = await import('./src/systems/audio.js');
      return {
        init: audio.initAudio(),
        started: window.__startedFrequencies.slice(),
        stopped: window.__stoppedFrequencies.slice(),
        status: document.querySelector('#menu-status').textContent,
      };
    });
    assert.equal(resumed.init, true);
    assert(resumed.started.includes(110) && resumed.started.includes(164.81),
      `Title ambience was not started after resume: ${resumed.started.join(', ')}`);
    assert(resumed.stopped.includes(98) && resumed.stopped.includes(146.83),
      `Stale exploration ambience was not stopped: ${resumed.stopped.join(', ')}`);
    assert.equal(resumed.status, 'Reset could not be completed.');
    console.log('PASS: successful resume replaces existing exploration ambience with requested title');

    // Repeat with an existing ambience and a rejected resume. The title request
    // remains pending, and every public audio operation must return false.
    await page.reload();
    await page.evaluate(() => { window.__resumeMode = 'reject'; });
    await createTestMenu(page);
    await startExploration(page);
    await suspendAndRequestTitle(page);
    await nextFrames(page);
    assert.deepEqual(await audioCalls(page), {
      init: false,
      cue: false,
      ambience: false,
    });
    const failedFrequencies = await page.evaluate(() => window.__startedFrequencies.slice());
    assert(!failedFrequencies.includes(110) && !failedFrequencies.includes(164.81),
      `Title ambience started despite failed resume: ${failedFrequencies.join(', ')}`);
    assert.equal(await page.evaluate(() => window.testMenu.activePanel), 'pause');
    assert.deepEqual(errors, [], `Browser errors: ${errors.join(' | ')}`);
    console.log('PASS: pending and rejected resumes return false without starting requested title');
  },
};
