/**
 * Shared helpers for test files.
 *
 * Each test file exports `async function run(page)` and receives a fresh
 * page from the runner (tests/run-all.js), which owns the single shared
 * `npx serve` server and the single shared browser.
 */

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Throw a test failure. The runner catches it and marks the file as failed. */
function fail(message) {
  throw new Error(message);
}

/** Dismiss the initial title through the same UI flow used by players. */
async function dismissTitle(page, flow = 'new') {
  if (flow !== 'new' && flow !== 'continue') {
    throw new Error(`Unknown title flow: ${flow}`);
  }
  await page.waitForFunction(() => window.menu && window.player && window.rooms);
  await page.click(flow === 'continue' ? '#menu-continue' : '#menu-new-game');
  await page.waitForFunction(() => window.menu.activePanel === null);
  await page.click('canvas');
}

module.exports = { sleep, fail, dismissTitle };
