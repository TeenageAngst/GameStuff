const assert = require('assert').strict;

const GAME_URL = 'http://localhost:3000';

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
      const parameter = () => ({
        value: 0,
        setValueAtTime(value) { this.value = value; },
        exponentialRampToValueAtTime(value) { this.value = value; },
        linearRampToValueAtTime(value) { this.value = value; },
        cancelScheduledValues() {},
      });
      class RunningAudioContext {
        constructor() {
          this.state = 'running';
          this.currentTime = 0;
          this.destination = {};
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
            stop() {},
          };
        }
        resume() {
          this.state = 'running';
          return Promise.resolve();
        }
      }
      window.AudioContext = RunningAudioContext;
      window.webkitAudioContext = RunningAudioContext;
    });

    await page.goto(GAME_URL);
    await page.evaluate(async () => {
      const { createMenu } = await import('./src/menu.js');
      window.testMenu = createMenu({
        onNewGame: () => true,
        onReset: () => false,
      });
    });

    // Real menu clicks initialize audio and exercise the player-facing Reset
    // path rather than calling its callback directly.
    await page.click('#menu-new-game');
    await page.waitForFunction(() => window.testMenu.activePanel === null);
    await page.click('#menu-pause-button');
    await page.waitForFunction(() => window.testMenu.activePanel === 'pause');
    const beforeReset = await page.evaluate(() => window.__startedFrequencies.slice());
    assert(beforeReset.includes(98) && beforeReset.includes(146.83),
      `Exploration ambience was not started: ${beforeReset.join(', ')}`);

    await page.click('#menu-reset');
    await page.waitForFunction(() =>
      document.querySelector('#menu-status').textContent === 'Reset could not be completed.');
    const afterReset = await page.evaluate((count) =>
      window.__startedFrequencies.slice(count), beforeReset.length);
    assert(afterReset.includes(110) && afterReset.includes(164.81),
      `Title ambience was not restored: ${afterReset.join(', ')}`);
    assert.equal(await page.evaluate(() => window.testMenu.activePanel), 'pause');
    assert.deepEqual(errors, [], `Browser errors: ${errors.join(' | ')}`);
    console.log('PASS: failed Reset restores title ambience frequencies and preserves pause status');
  },
};
