/* Debug: how strict is the onset gate, and how many onsets survive at a given gateK. */
'use strict';
const H = require('./harness');
const BE = require('../public/beat-engine.js');
const file = process.argv[2];
const { sr, data } = H.readWav(file);
const { frames, hz } = H.makeFrames(data, sr);
for (const gateK of [0, 0.6, 1.0, 1.6, 2.6]) {
  const onset = BE.createOnset({ minHz: 120, maxHz: 5200, gateK });
  let nz = 0, sum = 0, gateSum = 0, medSum = 0, fluxSum = 0;
  const vals = [];
  for (let i = 0; i < frames.length; i++) {
    const v = onset.update(frames[i], hz);
    vals.push(v);
    if (v > 0) nz++;
    sum += v; gateSum += onset.gate; medSum += onset.median; fluxSum += onset.flux;
  }
  const n = frames.length;
  // peaks above 35% of max
  const max = Math.max(...vals) || 1;
  let peaks = 0;
  for (let i = 1; i < vals.length - 1; i++) if (vals[i] > vals[i - 1] && vals[i] >= vals[i + 1] && vals[i] > max * 0.35) peaks++;
  console.log(`${file.split('/').pop()} gateK=${gateK} nonzero=${(100 * nz / n).toFixed(0)}% peaks=${peaks} (${(peaks / (n / 60)).toFixed(2)}/s) meanFlux=${(fluxSum / n).toFixed(3)} meanMed=${(medSum / n).toFixed(3)} meanGate=${(gateSum / n).toFixed(3)}`);
}
