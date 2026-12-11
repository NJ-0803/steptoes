/* Debug: top tempo candidates per analysis window for a wav. */
'use strict';
const H = require('./harness');
const BE = require('../public/beat-engine.js');

const file = process.argv[2], minHz = +(process.argv[3] || 120);
const { sr, data } = H.readWav(file);
const { frames, hz } = H.makeFrames(data, sr);
const onset = BE.createOnset({ minHz, maxHz: 5200 });
const tempo = BE.createTempo({ minBpm: 50, maxBpm: 90 });
const rows = [];
let t = 0;
for (let i = 0; i < frames.length; i++) {
  t = i * (1000 / 60);
  const v = onset.update(frames[i], hz);
  tempo.push(t, v);
  if (i % 18 === 0 && i > 200) {
    tempo.analyse(t);
    rows.push({ t: +(t / 1000).toFixed(1), cand: +tempo.cand.toFixed(1), conf: +tempo.conf.toFixed(2), score: +tempo.score.toFixed(4) });
  }
}
console.log(rows.filter((_, i) => i % 2 === 0).map(r => `${r.t}s cand=${r.cand} conf=${r.conf} score=${r.score}`).join('\n'));
