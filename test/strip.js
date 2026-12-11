/* Debug: print the onset envelope as a strip plus the peak times, to see the actual beat spacing. */
'use strict';
const H = require('./harness');
const BE = require('../public/beat-engine.js');
const file = process.argv[2], fromSec = +(process.argv[3] || 28), secs = +(process.argv[4] || 10);
const { sr, data } = H.readWav(file);
const { frames, hz } = H.makeFrames(data, sr);
const onset = BE.createOnset({ minHz: 120, maxHz: 5200 });
const vals = [];
for (let i = 0; i < frames.length; i++) vals.push({ t: i / 60, v: onset.update(frames[i], hz) });
const win = vals.filter(x => x.t >= fromSec && x.t < fromSec + secs);
const max = Math.max(...win.map(x => x.v)) || 1;
console.log(win.map(x => ' .:-=+*#%@'[Math.min(9, Math.round(9 * x.v / max))]).join(''));
// peaks: local max above 35% of the window max
const peaks = [];
for (let i = 1; i < win.length - 1; i++) if (win[i].v > win[i - 1].v && win[i].v >= win[i + 1].v && win[i].v > max * 0.35) peaks.push(+win[i].t.toFixed(2));
console.log('peaks:', peaks.join(' '));
const ioi = peaks.slice(1).map((t, i) => +(t - peaks[i]).toFixed(2));
console.log('intervals:', ioi.join(' '));
