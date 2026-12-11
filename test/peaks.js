/* Debug: top tempo candidates with their raw autocorrelation, for one window of a wav. */
'use strict';
const H = require('./harness');
const BE = require('../public/beat-engine.js');

const file = process.argv[2], minHz = +(process.argv[3] || 120), atSec = +(process.argv[4] || 30);
const { sr, data } = H.readWav(file);
const { frames, hz } = H.makeFrames(data, sr);
const onset = BE.createOnset({ minHz, maxHz: 5200 });
const tempo = BE.createTempo({ minBpm: 50, maxBpm: 90 });
let t = 0, shown = false;
for (let i = 0; i < frames.length; i++) {
  t = i * (1000 / 60);
  tempo.push(t, onset.update(frames[i], hz));
  if (!shown && t >= atSec * 1000) {
    shown = true;
    const p = tempo.profile(t).sort((a, b) => b.score - a.score);
    // local maxima only
    const peaks = [];
    for (let k = 1; k < p.length - 1; k++) if (p[k].score > p[k - 1].score && p[k].score >= p[k + 1].score) peaks.push(p[k]);
    console.log(file.split('/').pop(), 'top peaks:', p.slice(0, 6).map(x=>x).map(x => `${x.bpm.toFixed(1)}(${x.score.toFixed(4)}/acf ${x.raw.toFixed(4)})`).join(' '));
  }
}
