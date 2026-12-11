/* Debug: candidate/conf/share over time for the synthetic bed. */
'use strict';
const H = require('./harness');
const BE = require('../public/beat-engine.js');
const SR = 48000;
const rnd = (() => { let s = 12345; return () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff * 2 - 1; })();
function makeTrack(bpm, seconds) {
  const n = Math.round(SR * seconds), out = new Float32Array(n), beat = 60 / bpm, spb = SR * beat;
  const kick = (at, amp) => { for (let i = 0; i < SR * 0.25; i++) { const t = i / SR, env = Math.exp(-t / 0.055), f = 55 + 70 * Math.exp(-t / 0.02), p = Math.round(at + i); if (p < n) out[p] += Math.sin(2 * Math.PI * f * t) * env * amp; } };
  const snare = (at, amp) => { for (let i = 0; i < SR * 0.18; i++) { const t = i / SR, env = Math.exp(-t / 0.05), p = Math.round(at + i); if (p < n) out[p] += (rnd() * 0.7 + Math.sin(2 * Math.PI * 190 * t) * 0.5) * env * amp; } };
  const hat = (at, amp) => { let prev = 0; for (let i = 0; i < SR * 0.05; i++) { const t = i / SR, env = Math.exp(-t / 0.012), x = rnd(), p = Math.round(at + i); if (p < n) out[p] += (x - prev) * env * amp; prev = x; } };
  for (let b = 0; b < Math.floor(seconds / (beat * 4)); b++) {
    const t0 = b * 4 * spb;
    kick(t0, 0.85); kick(t0 + 2 * spb, 0.85); snare(t0 + spb, 0.5); snare(t0 + 3 * spb, 0.5);
    for (let k = 0; k < 8; k++) hat(t0 + k * spb / 2, k % 2 ? 0.16 : 0.24);
  }
  for (let i = 0; i < n; i++) { const t = i / SR; out[i] += 0.06 * (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 277.2 * t) + Math.sin(2 * Math.PI * 329.6 * t)); }
  return out;
}
const bpm = +(process.argv[2] || 65);
const { frames, hz } = H.makeFrames(makeTrack(bpm, 40), SR);
const onset = BE.createOnset({ minHz: 120, maxHz: 5200 });
const tempo = BE.createTempo({ minBpm: 50, maxBpm: 90 });
let t = 0;
for (let i = 0; i < frames.length; i++) {
  t = i * (1000 / 60);
  tempo.push(t, onset.update(frames[i], hz));
  if (i % 18 === 0 && i > 0) {
    tempo.analyse(t);
    if (i % 90 === 0) console.log((t / 1000).toFixed(0) + 's cand=' + tempo.cand.toFixed(1) + ' conf=' + tempo.conf.toFixed(2) + ' share=' + tempo.share.toFixed(2) + ' locked=' + tempo.locked + ' bpm=' + tempo.bpm.toFixed(1) + ' z=' + (tempo.z || 0).toFixed(1));
  }
}
