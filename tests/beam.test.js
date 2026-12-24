const assert = require('assert').strict;

// Pure lock-in coverage for the playtest-confirmed prism geometry.
module.exports = {
  async run() {
    const { splitBeamAngles } = await import('../src/systems/beam.js');

    for (const angle of [0, 0.5, -1.2, Math.PI]) {
      assert.deepEqual(
        splitBeamAngles(angle),
        [angle - Math.PI / 9, angle + Math.PI / 9]
      );
    }
    assert.deepEqual(splitBeamAngles(0), [-Math.PI / 9, Math.PI / 9]);

    console.log('PASS: splitBeamAngles returns two targets at ±20° in radians');
    console.log('ALL BEAM TESTS PASSED');
  },
};
