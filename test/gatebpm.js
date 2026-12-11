/* Debug: settled BPM for each track at several gate strengths. */
'use strict';
const H = require('./harness');
const BE = require('../public/beat-engine.js');
const files = process.argv.slice(2);
for (const f of files) {
  const { sr, data } = H.readWav(f);
  const { frames, hz } = H.makeFrames(data, sr);
  const row = [];
  for (const gateK of [0, 0.6, 1.2, 1.8, 2.6]) {
    const onset = BE.createOnset({ minHz: 120, maxHz: 5200, gateK });
    const tempo = BE.createTempo({ minBpm: 50, maxBpm: 90 });
    const readings = [];
    let t = 0;
    for (let i = 0; i < frames.length; i++) {
      t = i * (1000 / 60);
      tempo.push(t, onset.update(frames[i], hz));
      if (i % 18 === 0 && i > 0) { tempo.analyse(t); if (tempo.locked) readings.push({ t, bpm: tempo.bpm }); }
    }
    row.push(`k${gateK}=${H.settledBpm(readings) === null ? 'none' : H.settledBpm(readings).toFixed(1)}`);
  }
  console.log(f.split('/').pop().padEnd(20), row.join('  '));
}
