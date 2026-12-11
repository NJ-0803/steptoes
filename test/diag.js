/* Debug: the tempo score curve for one window of a wav, and the onset envelope's peakiness. */
'use strict';
const H = require('./harness');
const BE = require('../public/beat-engine.js');

const file = process.argv[2], minHz = +(process.argv[3] || 120), atSec = +(process.argv[4] || 30);
const { sr, data } = H.readWav(file);
const { frames, hz } = H.makeFrames(data, sr);
const onset = BE.createOnset({ minHz, maxHz: 5200 });
const tempo = BE.createTempo({ minBpm: 50, maxBpm: 90 });
let t = 0;
const envs = [];
for (let i = 0; i < frames.length; i++) {
  t = i * (1000 / 60);
  const v = onset.update(frames[i], hz);
  tempo.push(t, v);
  envs.push(v);
  if (t >= atSec * 1000 && !tempo._shown) { tempo._shown = true; tempo.analyse(t); }
}
const vals = envs.filter(v => v > 0).sort((a, b) => a - b);
const med = vals[Math.floor(vals.length / 2)] || 0, p90 = vals[Math.floor(vals.length * 0.9)] || 0, p99 = vals[Math.floor(vals.length * 0.99)] || 0;
const zeroFrac = envs.filter(v => v <= 0).length / envs.length;
console.log(JSON.stringify({
  file, atSec, zeroFraction: +zeroFrac.toFixed(2), median: +med.toFixed(3), p90: +p90.toFixed(3), p99: +p99.toFixed(3),
  contrast_p90_med: +(p90 / (med + 1e-6)).toFixed(2), cand: +tempo.cand.toFixed(1), conf: +tempo.conf.toFixed(2), share: +tempo.share.toFixed(2)
}));
