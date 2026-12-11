/* Test harness: drives the shipped beat engine with the same signal the browser feeds it.
   The browser hands the engine an AnalyserNode byte spectrum 60 times a second; this does the
   same thing offline from a WAV file, so a Node run exercises the real code path. */
'use strict';
const fs = require('fs');

// ---------- WAV ----------
function readWav(path) {
  const buf = fs.readFileSync(path);
  if (buf.toString('ascii', 0, 4) !== 'RIFF') throw new Error('not a wav: ' + path);
  let off = 12, fmt = null, data = null;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'fmt ') fmt = { format: buf.readUInt16LE(body), channels: buf.readUInt16LE(body + 2), sr: buf.readUInt32LE(body + 4), bits: buf.readUInt16LE(body + 14) };
    else if (id === 'data') { data = { start: body, len: Math.min(size, buf.length - body) }; break; }
    off = body + size + (size % 2);
  }
  if (!fmt || !data) throw new Error('bad wav');
  const bytes = fmt.bits / 8, n = Math.floor(data.len / (bytes * fmt.channels));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let c = 0; c < fmt.channels; c++) {
      const p = data.start + (i * fmt.channels + c) * bytes;
      s += bytes === 2 ? buf.readInt16LE(p) / 32768 : bytes === 4 ? buf.readFloatLE(p) : (buf[p] - 128) / 128;
    }
    out[i] = s / fmt.channels;
  }
  return { sr: fmt.sr, data: out };
}

// ---------- FFT ----------
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}

// ---------- AnalyserNode-style frames ----------
// 1024-point window, 60 frames a second, magnitude in dB mapped onto 0..255 over -100..-30 dB,
// which is what getByteFrequencyData does with its default range.
const FFT_SIZE = 1024;
function makeFrames(sample, sr) {
  const hop = Math.round(sr / 60), win = new Float32Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (FFT_SIZE - 1)); // hann
  const frames = [], re = new Float64Array(FFT_SIZE), im = new Float64Array(FFT_SIZE);
  for (let pos = 0; pos + FFT_SIZE <= sample.length; pos += hop) {
    re.fill(0); im.fill(0);
    for (let i = 0; i < FFT_SIZE; i++) re[i] = sample[pos + i] * win[i];
    fft(re, im);
    const bins = new Uint8Array(FFT_SIZE / 2);
    for (let k = 0; k < bins.length; k++) {
      const mag = Math.hypot(re[k], im[k]) / FFT_SIZE;
      const db = 20 * Math.log10(mag + 1e-12);
      bins[k] = Math.max(0, Math.min(255, Math.round(255 * (db + 100) / 70)));
    }
    frames.push(bins);
  }
  return { frames, hz: sr / FFT_SIZE };
}

// ---------- run the engine exactly as app.js does ----------
function runEngine(frames, hz, opts) {
  opts = opts || {};
  const BE = require('../public/beat-engine.js');
  const onset = BE.createOnset({ minHz: opts.minHz || 120, maxHz: opts.maxHz || 5200 });
  const tempo = BE.createTempo({ minBpm: opts.minBpm || 50, maxBpm: opts.maxBpm || 90 });
  const tr = BE.createTransitions({});
  const meter = BE.createStrength({});
  const readings = [];
  const beats = [];
  let maxPulse = 0, t = 0;
  for (let i = 0; i < frames.length; i++) {
    t = i * (1000 / 60);
    const v = onset.update(frames[i], hz);
    meter.push(t, v, onset.gate);
    tempo.push(t, v);
    if (i % 18 === 0 && i > 0) {
      tempo.analyse(t);
      if (tempo.locked) readings.push({ t, bpm: tempo.bpm, conf: tempo.conf });
    }
    if (tempo.locked && tempo.next && t >= tempo.next) {
      beats.push({ t, bpm: tempo.bpm });
      const T = 60000 / tempo.bpm;
      tr.beat(t, meter.at(t), T);
      do { tempo.next += T; } while (tempo.next <= t);
    }
    maxPulse = Math.max(maxPulse, tr.frame(t).pulse);
  }
  return { readings, beats, tempo, onset, maxPulse };
}

// settled BPM: median of the readings after the first lock plus 4 seconds
function settledBpm(readings) {
  if (!readings.length) return null;
  const start = readings[0].t + 4000;
  const vals = readings.filter(r => r.t >= start).map(r => r.bpm).sort((a, b) => a - b);
  if (!vals.length) return readings[readings.length - 1].bpm;
  return vals[Math.floor(vals.length / 2)];
}

module.exports = { readWav, makeFrames, runEngine, settledBpm };
