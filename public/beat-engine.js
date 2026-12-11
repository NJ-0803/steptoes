/* Steptoes beat engine.
   Onset detection with a room-adaptive gate, tempo tracking that refuses to double slow
   songs, build/drop detection, and the transition envelopes that turn all of it into light.
   No DOM and no audio API in here, so the exact code the browser runs can be driven from
   Node against real songs. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SteptoesBeat = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  var clamp01 = function (v) { return clamp(v, 0, 1); };

  // ---- brightness, 1 to 10 ----
  // 10 is full, 5 is about 55%, 1 is about 10%. A straight n/10 curve leaves the middle
  // looking dimmer than people expect, so it starts above zero and eases in.
  function brightnessScale(n) {
    n = clamp(+n || 5, 1, 10);
    return 0.08 + 0.92 * Math.pow((n - 1) / 9, 0.85);
  }

  // ---- onset detection ----
  // Spectral flux over the band that actually carries beats, with a gate that follows the room:
  // a rolling median plus a multiple of the median absolute deviation. A hissing fan or a
  // passing truck raises the median, so it stops counting as an onset. Bins below minHz are
  // ignored entirely, which is the high-pass the mic path needs against rumble.
  function createOnset(o) {
    o = o || {};
    var minHz = o.minHz || 120, maxHz = o.maxHz || 5200;
    var gateK = o.gateK === undefined ? 1.2 : o.gateK;
    var floor = o.floor === undefined ? 0.0012 : o.floor;
    var winFrames = Math.max(24, Math.round((o.windowSec || 1.5) * 60));
    var prev = null, hist = new Float32Array(winFrames), n = 0, at = 0;
    var tmpA = new Float32Array(winFrames), tmpB = new Float32Array(winFrames);
    var api = { flux: 0, gate: 0, median: 0, mad: 0 };

    function medianOf(buf, count) {
      var c = 0;
      for (var i = 0; i < count; i += 2) tmpA[c++] = buf[i]; // every other frame is plenty and keeps this cheap
      var view = tmpA.subarray(0, c); view.sort();
      return c ? view[c >> 1] : 0;
    }

    api.update = function (bins, hz) {
      if (!prev) { prev = Uint8Array.from(bins); return 0; }
      var lo = Math.max(1, Math.floor(minHz / hz)), hi = Math.min(bins.length - 1, Math.floor(maxHz / hz)), s = 0;
      for (var i = lo; i <= hi; i++) {
        var d = bins[i] - prev[i];
        if (d > 0) { var f = i * hz; s += d * (f < 400 ? 1.35 : f < 1600 ? 1 : f < 3200 ? 0.65 : 0.4); }
      }
      prev.set(bins);
      var flux = s / 255;
      api.flux = flux;
      hist[at] = flux; at = (at + 1) % winFrames; if (n < winFrames) n++;
      var med = 0, mad = 0;
      if (n >= 12) {
        med = medianOf(hist, n);
        var c = 0;
        for (var j = 0; j < n; j += 2) tmpB[c++] = Math.abs(hist[j] - med);
        var mv = tmpB.subarray(0, c); mv.sort();
        mad = c ? mv[c >> 1] : 0;
      }
      var gate = med + gateK * mad + floor;
      api.gate = gate; api.median = med; api.mad = mad;
      return Math.max(0, flux - gate);
    };
    api.reset = function () { prev = null; n = 0; at = 0; hist.fill(0); };
    return api;
  }

  // ---- tempo ----
  // The onset envelope is autocorrelated over a BPM grid. Three things keep slow songs honest:
  // the search stops at 90 BPM, so a 65 BPM song has no 130 BPM candidate to double into; the
  // harmonic terms are weighted well below the fundamental, so a half-period candidate cannot
  // inherit the real period's score; and when two candidates are close the slower one wins.
  function createTempo(o) {
    o = o || {};
    var minBpm = o.minBpm || 50, maxBpm = o.maxBpm || 90;
    var rate = o.envRate || 50, secs = o.windowSec || 8, N = Math.round(rate * secs);
    var priorBpm = o.priorBpm || 68, priorOct = o.priorOct === undefined ? 0.95 : o.priorOct;
    var preferSlower = o.preferSlower !== false, slowerTol = o.slowerTol === undefined ? 0.9 : o.slowerTol;
    var frames = [], envBuf = new Float32Array(N), votes = {};
    var st = { bpm: 0, conf: 0, locked: false, cand: 0, miss: 0, next: 0, lastGood: 0, phase: 0, score: 0, share: 0, contrast: 0, z: 0 };

    function buildEnv(now) {
      var t0 = now - secs * 1000, i;
      envBuf.fill(0);
      for (var k = 0; k < frames.length; k++) {
        var f = frames[k];
        if (f.t < t0) continue;
        i = Math.min(N - 1, Math.floor((f.t - t0) / 1000 * rate));
        if (f.v > envBuf[i]) envBuf[i] = f.v;
      }
      var m = 0;
      for (i = 0; i < N; i++) m += envBuf[i];
      m /= N;
      for (i = 0; i < N; i++) envBuf[i] = Math.max(0, envBuf[i] - m * 1.2);
      return envBuf;
    }

    function acAt(env, lag) {
      // normalised autocorrelation: dividing by the energy of both slices keeps short overlaps
      // from looking like strong periodicity just because they use fewer samples
      var l0 = Math.floor(lag), fr = lag - l0, s = 0, a = 0, b = 0;
      if (l0 < 1) return 0;
      for (var i = Math.ceil(lag); i < N; i++) {
        var x = env[i], y = env[i - l0] * (1 - fr) + (env[i - l0 - 1] || 0) * fr;
        s += x * y; a += x * x; b += y * y;
      }
      var d = Math.sqrt(a * b);
      return d > 1e-12 ? s / d : 0;
    }

    function score(env, bpm) {
      var L = 60 * rate / bpm;
      return acAt(env, L) + 0.45 * acAt(env, L * 2) + 0.18 * acAt(env, L * 3);
    }

    function prior(bpm) {
      var d = Math.log2(bpm / priorBpm);
      return Math.exp(-(d * d) / (2 * priorOct * priorOct));
    }

    st.push = function (t, v) { frames.push({ t: t, v: v }); while (frames.length && t - frames[0].t > secs * 1000 + 500) frames.shift(); };
    st.reset = function () { frames = []; votes = {}; st.bpm = 0; st.conf = 0; st.locked = false; st.cand = 0; st.miss = 0; st.next = 0; st.lastGood = 0; st.phase = 0; st.score = 0; st.share = 0; };

    // test hook: the whole scored grid for the current window, so a Node run can show why a
    // candidate won
    st.profile = function (now) {
      var env = buildEnv(now), out = [];
      for (var bpm = minBpm; bpm <= maxBpm; bpm += 0.5) out.push({ bpm: bpm, score: score(env, bpm) * prior(bpm), raw: acAt(env, 60 * rate / bpm) });
      return out;
    };


    st.analyse = function (now) {
      if (frames.length < 120 || now - frames[0].t < 4000) return st;
      var env = buildEnv(now), e0 = 0, i;
      for (i = 0; i < N; i++) e0 += env[i] * env[i];
      e0 /= N;
      if (e0 < 1e-5) { st.conf = 0; return st; }

      // How peaky is the envelope? Music has clear hits over a quiet baseline; a room full of
      // fan, traffic and hum does not. Recorded for diagnostics; the pulse itself is scaled by
      // how far each onset rises above the gate, so weak noise moves the light very little.
      var nz = [];
      for (i = 0; i < N; i++) if (env[i] > 0) nz.push(env[i]);
      nz.sort(function (a, b) { return a - b; });
      st.contrast = nz.length > 8 ? nz[Math.floor(nz.length * 0.9)] / (nz[nz.length >> 1] + 1e-9) : 0;

      var best = 0, bb = 0, sum = 0, cnt = 0, sc, rawSum = 0, rawSq = 0, rawBest = 0;
      for (var bpm = minBpm; bpm <= maxBpm; bpm += 0.5) {
        sc = score(env, bpm) * prior(bpm);
        sum += sc; cnt++;
        var rw = acAt(env, 60 * rate / bpm);
        rawSum += rw; rawSq += rw * rw;
        if (rw > rawBest) rawBest = rw;
        if (sc > best) { best = sc; bb = bpm; }
      }
      var rawMean = rawSum / cnt, rawSd = Math.sqrt(Math.max(1e-12, rawSq / cnt - rawMean * rawMean));
      st.z = (rawBest - rawMean) / rawSd; // how far the winning period stands above the rest
      var peakAcf = acAt(env, 60 * rate / bb); // 0..1, how strongly the winning period repeats
      var contrast = best / (sum / cnt + 1e-9); // how far the winner stands above the average lag
      var conf = clamp01(peakAcf * 2) * clamp01((contrast - 1) / 0.8);
      st.conf = conf;
      if (conf < 0.15) {
        if (now - st.lastGood > 6000 && st.locked) { st.locked = false; }
        return st;
      }
      // close call with the half-tempo candidate: take the slower reading
      var cand = bb;
      if (preferSlower) {
        var half = bb / 2;
        if (half >= minBpm && score(env, half) * prior(half) >= slowerTol * best) cand = half;
      }
      // never jump a full octave away from a lock that is already holding
      if (st.bpm) {
        for (var r = 0; r < 2; r++) {
          var div = r ? 0.5 : 2;
          if (Math.abs(cand / div - st.bpm) / st.bpm < 0.04) cand = cand / div;
        }
      }
      st.cand = cand; st.score = best; st.lastGood = now;

      // One window can land on a subdivision by chance, so the lock follows the reading that
      // keeps winning over the last few seconds instead of whatever the newest window says.
      // That is what stops the tempo, and the light, flickering between two near neighbours.
      var key = Math.round(cand * 2) / 2;
      votes[key] = (votes[key] || 0) + (1 + conf * 2) * 0.5;
      votes[key - 0.5] = (votes[key - 0.5] || 0) + (1 + conf * 2) * 0.25;
      votes[key + 0.5] = (votes[key + 0.5] || 0) + (1 + conf * 2) * 0.25;
      var topK = 0, topV = 0, totalV = 0, vk;
      for (vk in votes) { votes[vk] *= 0.8; if (votes[vk] < 0.08) delete votes[vk]; else totalV += votes[vk]; }
      for (vk in votes) if (votes[vk] > topV) { topV = votes[vk]; topK = +vk; }
      st.share = totalV ? topV / totalV : 0;
      if (!st.bpm) {
        if (topV >= 2.6 && st.share >= 0.34) { st.bpm = topK; st.locked = true; }
        else return st;
      } else {
        var curKey = Math.round(st.bpm * 2) / 2, curV = votes[curKey] || 0;
        if (topK !== curKey && topV > Math.max(2.6, curV * 1.6)) { st.bpm = topK; st.next = 0; }
        else if (Math.abs(topK - st.bpm) / st.bpm < 0.04) st.bpm += (topK - st.bpm) * 0.2;
        st.locked = true;
      }
      st.miss = 0;

      // grid phase: where do the onsets pile up inside the beat period
      var T = 60000 / st.bpm, Ts = T / 1000 * rate, bo = 0, bs = -1;
      for (var o2 = 0; o2 < Ts; o2 += 0.5) {
        var s2 = 0;
        for (var k2 = 0; ; k2++) {
          var idx = N - 1 - o2 - k2 * Ts;
          if (idx < 1) break;
          var fl = Math.floor(idx);
          s2 += env[fl] * (1 - (idx - fl)) + env[fl + 1 > N - 1 ? fl : fl + 1] * (idx - fl);
        }
        if (s2 > bs) { bs = s2; bo = o2; }
      }
      st.phase = bo / rate * 1000;
      var lastBeat = now - st.phase - 40; // small allowance for audio latency
      if (!st.next) { st.next = lastBeat + T; while (st.next < now) st.next += T; }
      else {
        var err = (lastBeat - (st.next - T)) % T;
        if (err > T / 2) err -= T;
        if (err < -T / 2) err += T;
        st.next += err * 0.3;
      }
      return st;
    };
    return st;
  }

  // ---- build and drop ----
  // A build is energy climbing steadily for a few seconds; a drop is the quiet dip that
  // follows it and the surge that ends it. Progress is what the "beat up" transition rides.
  function createBuildDrop(o) {
    o = o || {};
    var dipBelow = o.dipBelow === undefined ? 0.3 : o.dipBelow;
    var st = { building: false, from: 0, prime: 0, lastDrop: -1e9, blackout: false, blackoutAt: 0, progress: 0, drop: null };
    var hist = [], BUILD_MS = o.buildMs || 7000;
    function recent(now, ms) {
      var lo = 1, hi = 0;
      for (var i = 0; i < hist.length; i++) { var f = hist[i]; if (now - f.t <= ms) { if (f.v < lo) lo = f.v; if (f.v > hi) hi = f.v; } }
      return { lo: lo, hi: hi };
    }
    st.update = function (now, level, bass, opts) {
      opts = opts || {};
      st.drop = null;
      if (opts.enabled === false) { st.building = false; st.blackout = false; st.progress = 0; return st; }
      hist.push({ t: now, v: level });
      while (hist.length && now - hist[0].t > 9000) hist.shift();
      var r1 = recent(now, 700), r6 = recent(now, 6000), r8 = recent(now, 8000);
      if (!st.building && now - (opts.runStart || 0) > 12000 && now - st.lastDrop > 25000 &&
          level - r6.lo > 0.25 && level > 0.45 && level >= r6.hi - 0.06) { st.building = true; st.from = now; }
      st.progress = st.building ? clamp01((now - st.from) / BUILD_MS) : 0;
      if (st.building && now - st.from > 3500 && level < r8.hi * 0.4 && level < dipBelow) {
        st.prime = now;
        if (!st.blackout) { st.blackout = true; st.blackoutAt = now; }
      }
      var surge = bass > 0.55 && level > 0.3 && level - r1.lo > 0.12;
      if (st.building && surge && st.prime && now - st.prime < 4500) {
        st.lastDrop = now;
        st.drop = { at: now, hadDip: true };
        st.building = false; st.prime = 0; st.progress = 0;
        st.blackout = false;
      }
      if (st.building && now - st.from > 26000) { st.building = false; st.progress = 0; }
      if (st.blackout && (!st.building || now - st.blackoutAt > 4500 || (st.prime && now - st.prime > 1500))) st.blackout = false;
      return st;
    };
    st.reset = function () { hist = []; st.building = false; st.prime = 0; st.blackout = false; st.progress = 0; st.drop = null; };
    return st;
  }

  // ---- transitions ----
  // Every light move is an envelope, not a jump: a raised-cosine attack (so nothing snaps on)
  // and an exponential tail. Beats, beat-ups through a build, and the drop all add into one
  // pulse value; a phrase wipe and a slow drift do the colour side.
  function envelope(now, at, attackMs, tauMs) {
    var dt = now - at;
    if (dt < 0) return 0;
    if (dt < attackMs) return 0.5 - 0.5 * Math.cos(Math.PI * dt / attackMs);
    return Math.exp(-(dt - attackMs) / tauMs);
  }

  function createTransitions(o) {
    o = o || {};
    var st = {
      pulseAt: -1e9, pulseAmp: 0, pulseTau: 170, pulseAttack: 45,
      impactAt: -1e9, impactAmp: 0, impactKind: '',
      riserAt: -1e9, riserNext: 0, riserAmp: 0, riserStep: 0,
      wipeAt: -1e9, wipeMs: 1400, drift: 0, phraseBeat: 0, stutterAt: -1e9, lastAccent: -1e9
    };
    var stutterEvery = o.stutterBeats || 32;

    st.beat = function (now, strength, periodMs) {
      var amp = clamp01(0.1 + 0.9 * clamp01(strength === undefined ? 1 : strength));
      st.pulseAt = now; st.pulseAmp = amp;
      // slower songs get a longer tail so the glow breathes instead of strobing
      st.pulseTau = clamp(periodMs * 0.26, 140, 320);
      st.pulseAttack = clamp(periodMs * 0.16, 90, 170);
      st.phraseBeat++;
      if (st.phraseBeat % 8 === 0) st.wipeAt = now;
      return st;
    };

    st.build = function (now, progress, periodMs) {
      // beat-ups: the pulse train doubles up as the build climbs, and each hit is softer than
      // the last so it reads as pressure rather than flashing
      if (progress <= 0) { st.riserNext = 0; return st; }
      var step = periodMs * (progress > 0.66 ? 0.25 : progress > 0.33 ? 0.5 : 1);
      if (!st.riserNext || now >= st.riserNext) {
        st.riserNext = now + step; st.riserAt = now; st.riserStep = step;
        st.riserAmp = 0.18 + 0.42 * progress;
      }
      return st;
    };

    st.drop = function (now, kind) {
      st.impactAt = now; st.impactAmp = 1; st.impactKind = kind || 'burst';
      st.pulseAt = now; st.pulseAmp = 1; st.pulseTau = 420; st.pulseAttack = 28;
      st.riserNext = 0;
      return st;
    };

    st.frame = function (now) {
      var pulse = st.pulseAmp * envelope(now, st.pulseAt, st.pulseAttack, st.pulseTau);
      var riser = st.riserAmp * envelope(now, st.riserAt, 18, Math.max(40, st.riserStep * 0.5));
      var impact = st.impactAmp * envelope(now, st.impactAt, 26, 700);
      var wipe = clamp01(1 - (now - st.wipeAt) / st.wipeMs);
      if (now - st.wipeAt > st.wipeMs) wipe = 0;
      return { pulse: clamp01(pulse), riser: clamp01(riser), impact: clamp01(impact), wipe: wipe, lift: clamp01(riser * 0.7 + impact * 0.5) };
    };

    st.reset = function () {
      st.pulseAt = -1e9; st.pulseAmp = 0; st.impactAt = -1e9; st.impactAmp = 0;
      st.riserNext = 0; st.riserAmp = 0; st.wipeAt = -1e9; st.phraseBeat = 0;
    };
    return st;
  }

  // ---- output glide ----
  // Final safety net for "nothing twitchy": a brightness change per frame is capped, and a
  // change smaller than the deadband is ignored unless a beat is asking for it.
  function createGlide(o) {
    o = o || {};
    var upPerMs = o.upPerMs === undefined ? 0.09 : o.upPerMs;
    var downPerMs = o.downPerMs === undefined ? 0.05 : o.downPerMs;
    var deadband = o.deadband === undefined ? 0.8 : o.deadband;
    var v = null;
    return {
      value: function () { return v; },
      reset: function (x) { v = x; },
      step: function (target, dtMs, force) {
        if (v === null) { v = target; return v; }
        var d = target - v;
        if (!force && Math.abs(d) < deadband) return v;
        var cap = (d > 0 ? upPerMs : downPerMs) * Math.max(1, dtMs);
        if (d > cap) d = cap; else if (d < -cap) d = -cap;
        v += d;
        return v;
      }
    };
  }

  // How much of a beat this is. Two tests, and the smaller wins: the onset has to clear the
  // room's gate by a real margin, and it has to stand out against the onsets around it. A
  // hissing fan clears neither, so it barely moves the light; a kick drum clears both.
  function onsetStrength(v, gate) { return clamp01((v - gate) / (gate + 0.35)); }

  function createStrength(o) {
    o = o || {};
    var ms = o.ms || 110, hist = [], recent = [];
    return {
      push: function (t, v, gate) {
        hist.push({ t: t, v: v, g: gate });
        while (hist.length && t - hist[0].t > ms) hist.shift();
        if (v > 0) recent.push(v);
        if (recent.length > 180) recent.shift();
      },
      at: function (t) {
        var best = 0, g = 0;
        for (var i = 0; i < hist.length; i++) if (hist[i].t <= t + 1 && hist[i].v > best) { best = hist[i].v; g = hist[i].g; }
        if (recent.length < 20) return onsetStrength(best, g);
        var s = recent.slice().sort(function (a, b) { return a - b; });
        var p80 = s[Math.floor(s.length * 0.8)] || 0;
        var abs = clamp01((best - g) / 0.35);
        var rel = clamp01((best - g) / (p80 - g + 0.03));
        return Math.min(abs, rel);
      },
      reset: function () { hist = []; recent = []; }
    };
  }

  return {
    brightnessScale: brightnessScale,
    onsetStrength: onsetStrength,
    createStrength: createStrength,
    createOnset: createOnset,
    createTempo: createTempo,
    createBuildDrop: createBuildDrop,
    createTransitions: createTransitions,
    createGlide: createGlide,
    envelope: envelope
  };
});
