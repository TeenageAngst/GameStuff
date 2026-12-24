const assert = require('assert').strict;

async function snapshot(page) {
  return page.evaluate(() => ({
    healthPips: document.querySelectorAll('#hud-health-pips .hud-pip').length,
    litHealthPips: document.querySelectorAll('#hud-health-pips .hud-pip.lit').length,
    ammo: document.querySelectorAll('#hud-ammo-pips .hud-bullet').length,
    equipped: document.querySelector('#hud-item-name').textContent,
    power: document.querySelector('#hud-power-fill').style.height,
    slotFilled: document.querySelector('#hud-slot').classList.contains('filled'),
    iconDisplay: document.querySelector('#hud-slot-icon').style.display,
  }));
}

async function setPlayerStats(page, stats) {
  await page.evaluate((values) => {
    for (const [key, value] of Object.entries(values)) {
      window.gameState.set('player', key, value);
    }
  }, stats);
}

async function storedPlayerStats(page) {
  return page.evaluate(() => ({
    health: window.gameState.get('player', 'health'),
    ammo: window.gameState.get('player', 'ammo'),
    power: window.gameState.get('player', 'power'),
  }));
}

module.exports = {
  async run(page) {
    await page.goto('http://localhost:3000');
    await page.waitForSelector('canvas');
    await page.waitForFunction(() =>
      window.gameState && window.hud && document.querySelector('#hud'));

    const initial = await snapshot(page);
    assert.deepEqual(initial, {
      healthPips: 6,
      litHealthPips: 6,
      ammo: 3,
      equipped: 'Aperture',
      power: '100%',
      slotFilled: true,
      iconDisplay: 'block',
    });
    console.log('PASS: default player stats render in the HUD');

    await setPlayerStats(page, {
      health: 7,
      ammo: 4,
      power: 150,
    });
    const highStored = await storedPlayerStats(page);
    const high = await snapshot(page);
    assert.deepEqual(highStored, { health: 6, ammo: 3, power: 100 });
    assert.deepEqual(high, {
      healthPips: 6,
      litHealthPips: 6,
      ammo: 3,
      equipped: 'Aperture',
      power: '100%',
      slotFilled: true,
      iconDisplay: 'block',
    });
    console.log('PASS: high player stat bounds clamp stored state and HUD');

    await setPlayerStats(page, {
      health: -2,
      ammo: -1,
      power: -50,
    });
    const negativeStored = await storedPlayerStats(page);
    const negative = await snapshot(page);
    assert.deepEqual(negativeStored, { health: 0, ammo: 0, power: 0 });
    assert.deepEqual(negative, {
      healthPips: 6,
      litHealthPips: 0,
      ammo: 0,
      equipped: 'Aperture',
      power: '0%',
      slotFilled: true,
      iconDisplay: 'block',
    });
    console.log('PASS: negative player stat bounds clamp stored state and HUD');

    await setPlayerStats(page, {
      health: 3,
      ammo: 1,
      power: 42,
      equipped: 'Prism',
    });
    const updated = await snapshot(page);
    assert.deepEqual(updated, {
      healthPips: 6,
      litHealthPips: 3,
      ammo: 1,
      equipped: 'Prism',
      power: '42%',
      slotFilled: true,
      iconDisplay: 'block',
    });
    console.log('PASS: player state updates render in the HUD');

    await setPlayerStats(page, {
      health: 0,
      ammo: 0,
      power: 0,
      equipped: null,
    });
    const empty = await snapshot(page);
    assert.deepEqual(empty, {
      healthPips: 6,
      litHealthPips: 0,
      ammo: 0,
      equipped: '—',
      power: '0%',
      slotFilled: false,
      iconDisplay: 'none',
    });
    console.log('PASS: zero and empty player stats render in the HUD');
  },
};
