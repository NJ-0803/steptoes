/* Debug: onset-to-gate ratio distribution for music vs noise, to calibrate beat strength. */
'use strict';
const H = require('./harness');
const BE = require('../public/beat-engine.js');
const SR = 48000;
const rnd = (() => { let s = 777; return () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff * 2 - 1; })();
function noiseOnly(sec) {
  const n = Math.round(SR * sec), out = new Float32Array(n); let lp = 0;
  for (let i = 0; i < n; i++) { const t = i / SR, x = rnd(); lp += (x - lp) * 0.08; out[i] = 0.12 * lp * (0.6 + 0.4 * Math.sin(2 * Math.PI * 0.13 * t)) + 0.03 * Math.sin(2 * Math.PI * 50 * t); }
  return out;
}
function speech(sec) {
  const n = Math.round(SR * sec), out = new Float32Array(n); let on = 0, amp = 0;
  for (let i = 0; i < n; i++) {
    if (i % Math.round(SR * 0.17) === 0) { on = Math.random() < 0.5 ? 1 : 0; amp = 0.25 + Math.random() * 0.25; }
    if (on) { const t = i / SR; out[i] = amp * (rnd() * 0.6 + 0.4 * Math.sin(2 * Math.PI * (140 + 60 * Math.sin(t * 3)) * t)); }
  }
  return out;
}
function makeTrack(bpm, sec) {
  const n = Math.round(SR * sec), out = new Float32Array(n), beat = 60 / bpm, spb = SR * beat;
  const kick = (at, amp) => { for (let i = 0; i < SR * 0.25; i++) { const t = i / SR, env = Math.exp(-t / 0.055), f = 55 + 70 * Math.exp(-t / 0.02), p = Math.round(at + i); if (p < n) out[p] += Math.sin(2 * Math.PI * f * t) * env * amp; } };
  const snare = (at, amp) => { for (let i = 0; i < SR * 0.18; i++) { const t = i / SR, env = Math.exp(-t / 0.05), p = Math.round(at + i); if (p < n) out[p] += (rnd() * 0.7 + Math.sin(2 * Math.PI * 190 * t) * 0.5) * env * amp; } };
  const hat = (at, amp) => { let prev = 0; for (let i = 0; i < SR * 0.05; i++) { const t = i / SR, env = Math.exp(-t / 0.012), x = rnd(), p = Math.round(at + i); if (p < n) out[p] += (x - prev) * env * amp; prev = x; } };
  for (let b = 0; b < Math.floor(sec / (beat * 4)); b++) { const t0 = b * 4 * spb; kick(t0, 0.85); kick(t0 + 2 * spb, 0.85); snare(t0 + spb, 0.5); snare(t0 + 3 * spb, 0.5); for (let k = 0; k < 8; k++) hat(t0 + k * spb / 2, k % 2 ? 0.16 : 0.24); }
  for (let i = 0; i < n; i++) { const t = i / SR; out[i] += 0.06 * (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 277.2 * t) + Math.sin(2 * Math.PI * 329.6 * t)); }
  return out;
}
function ratios(sample, label) {
  const { frames, hz } = H.makeFrames(sample, SR);
  const onset = BE.createOnset({ minHz: 120, maxHz: 5200 });
  const rs = [];
  for (let i = 0; i < frames.length; i++) { const v = onset.update(frames[i], hz); if (i > 300) rs.push(v / (onset.gate + 1e-6)); }
  rs.sort((a, b) => a - b);
  const q = p => rs[Math.floor(rs.length * p)].toFixed(2);
  console.log(label.padEnd(18), 'p50', q(0.5), 'p75', q(0.75), 'p90', q(0.9), 'p99', q(0.99), 'max', rs[rs.length - 1].toFixed(2));
}
ratios(makeTrack(65, 40), 'synthetic 65');
ratios(noiseOnly(40), 'room noise');
ratios(speech(40), 'talking');
for (const f of process.argv.slice(2)) { const { sr, data } = H.readWav(f); ratios(data, f.split('/').pop()); }
