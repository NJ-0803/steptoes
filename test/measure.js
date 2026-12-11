/* Print what the shipped engine reads on a wav file: BPM over time, confidence, lock time. */
'use strict';
const H = require('./harness');
const path = require('path');

const file = process.argv[2];
const minHz = +(process.argv[3] || 120);
const { sr, data } = H.readWav(file);
const { frames, hz } = H.makeFrames(data, sr);
const r = H.runEngine(frames, hz, { minHz });
const settled = H.settledBpm(r.readings);
console.log(JSON.stringify({
  file: path.basename(file), minHz, settled: settled && +settled.toFixed(2),
  lockAtSec: r.readings.length ? +(r.readings[0].t / 1000).toFixed(1) : null,
  lastRead: r.readings.length ? +r.readings[r.readings.length - 1].bpm.toFixed(2) : null,
  maxConf: r.readings.length ? +Math.max(...r.readings.map(x => x.conf)).toFixed(2) : 0,
  beats: r.beats.length, maxPulse: +r.maxPulse.toFixed(2),
  series: r.readings.filter((_, i) => i % 4 === 0).map(x => +x.bpm.toFixed(1)).join(' ')
}, null, 1));
