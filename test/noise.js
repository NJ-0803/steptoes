/* Debug: noise vs music — confidence, share and envelope contrast, at gateK 1.2. */
'use strict';
const H = require('./harness');
const BE = require('../public/beat-engine.js');
const SR = 48000;
const rnd = (() => { let s = 99991; return () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff * 2 - 1; })();

function noiseOnly(seconds) {
  const n = Math.round(SR * seconds), out = new Float32Array(n);
  let lp = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR, x = rnd();
    lp += (x - lp) * 0.08;
    out[i] = 0.12 * lp * (0.6 + 0.4 * Math.sin(2 * Math.PI * 0.13 * t)) + 0.03 * Math.sin(2 * Math.PI * 50 * t);
  }
  return out;
}
function whiteNoise(seconds, amp) {
  const n = Math.round(SR * seconds), out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * rnd();
  return out;
}
function speechLike(seconds) {
  const n = Math.round(SR * seconds), out = new Float32Array(n);
  let on = 0, amp = 0;
  for (let i = 0; i < n; i++) {
    if (i % Math.round(SR * 0.17) === 0) { on = Math.random() < 0.5 ? 1 : 0; amp = 0.25 + Math.random() * 0.25; }
    if (on) { const t = i / SR; out[i] = amp * (rnd() * 0.6 + 0.4 * Math.sin(2 * Math.PI * (140 + 60 * Math.sin(t * 3)) * t)); }
  }
  return out;
}
function stats(sample, label) {
  const { frames, hz } = H.makeFrames(sample, SR);
  const onset = BE.createOnset({ minHz: 120, maxHz: 5200, gateK: 1.2 });
  const tempo = BE.createTempo({ minBpm: 50, maxBpm: 90 });
  const rows = [];
  const env = [];
  let t = 0;
  for (let i = 0; i < frames.length; i++) {
    t = i * (1000 / 60);
    const v = onset.update(frames[i], hz);
    env.push(v);
    tempo.push(t, v);
    if (i % 18 === 0 && i > 200) {
      const before = tempo.bpm;
      tempo.analyse(t);
      if (tempo.conf > 0.15) {
        const win = env.slice(-480).filter(x => x > 0).sort((a, b) => a - b);
        const med = win[Math.floor(win.length / 2)] || 0, p90 = win[Math.floor(win.length * 0.9)] || 0;
        rows.push({ conf: +tempo.conf.toFixed(2), share: +tempo.share.toFixed(2), score: +tempo.score.toFixed(3), contrast: +(p90 / (med + 1e-6)).toFixed(2), bpm: +tempo.cand.toFixed(1) });
      }
    }
  }
  const med = k => { const v = rows.map(r => r[k]).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
  const max = k => Math.max(...rows.map(r => r[k]));
  console.log(label.padEnd(14), 'windows', String(rows.length).padStart(3),
    'conf med/max', med('conf'), max('conf'),
    '| share med/max', med('share'), max('share'),
    '| score med/max', med('score'), max('score'),
    '| contrast med/max', med('contrast'), max('contrast'),
    '| bpm', med('bpm'));
}

stats(noiseOnly(40), 'room noise');
stats(whiteNoise(40, 0.02), 'white noise');
stats(speechLike(40), 'talking');
for (const f of process.argv.slice(2)) { const { sr, data } = H.readWav(f); stats(data, f.split('/').pop()); }
