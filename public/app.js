const $ = id => document.getElementById(id);
const BE = window.SteptoesBeat;
const WANT_DEMO = location.hash === '#demo';
// ---- helper connection: when hosted (e.g. Vercel) the page finds the local helper on this computer ----
const HOSTED = !['localhost', '127.0.0.1', ''].includes(location.hostname);
let API = HOSTED ? '' : '', helperOk = !HOSTED;
async function findHelper() {
  if (!HOSTED) { helperOk = true; setHelper(true); return true; }
  const ports = [+localStorage.getItem('wiz_port') || 0, ...Array.from({ length: 21 }, (_, i) => 5757 + i)].filter(Boolean);
  for (const p of ports) { try { const r = await fetch(`http://localhost:${p}/api/ping`, { signal: AbortSignal.timeout(800) }); const j = await r.json(); if (j.wizsync) { API = `http://localhost:${p}`; localStorage.setItem('wiz_port', p); helperOk = true; helperVer = j.version || ''; setHelper(true); return true; } } catch {} }
  helperOk = false; setHelper(false); return false;
}
function setHelper(ok) { const e = $('helper'); if (e) { e.textContent = ok ? 'Computer: connected' : 'Computer: not running'; e.className = 'status' + (ok ? ' live' : ''); } const hb = $('helpbox'); if (hb) hb.hidden = ok || !HOSTED; drawLamp(); }
// ---- is the lamp actually there? ----
// A colour command goes out over UDP and nothing comes back, so a sent packet proves nothing.
// WiZ bulbs do answer getPilot, so every few seconds we ask the selected bulbs and only call the
// lamp connected when one replies. The badge for this computer is about the helper, not the lamp.
let reach = new Set(), lastProbe = 0, probeBusy = false, probeTimer = null;
function drawLamp() {
  const el = $('lamp'); if (!el) return;
  const want = ips(), ok = want.filter(ip => reach.has(ip));
  if (!want.length) { el.textContent = 'No lamp selected'; el.className = 'status'; return; }
  if (!helperOk) { el.textContent = 'Lamp: cannot check'; el.className = 'status warn'; return; }
  if (!lastProbe) { el.textContent = 'Lamp: checking...'; el.className = 'status'; return; }
  if (ok.length === want.length) { el.textContent = want.length > 1 ? `Lamps: ${want.length} answering` : 'Lamp: connected'; el.className = 'status live'; }
  else if (!ok.length) { el.textContent = 'Lamp: not reachable'; el.className = 'status bad'; }
  else { el.textContent = `Lamp: ${ok.length} of ${want.length} answering`; el.className = 'status warn'; }
}
async function probeLamps() {
  if (probeBusy) return;
  const want = ips();
  if (!want.length) { reach = new Set(); lastProbe = 0; drawBulbs(); drawLamp(); return; }
  probeBusy = true;
  try {
    let answered = null;
    try {
      const r = await fetch(API + '/api/probe', { method: 'POST', body: JSON.stringify({ ips: want }) });
      if (r.ok) { const j = await r.json(); answered = want.filter(ip => j[ip]); }
    } catch {}
    if (!answered) { // helper without the probe endpoint: a discovery reply is the same proof
      const r = await fetch(API + '/api/discover');
      if (r.ok) { const l = await r.json(); answered = want.filter(ip => l.includes(ip)); }
    }
    if (answered) { reach = new Set(answered); lastProbe = performance.now(); }
  } catch {}
  probeBusy = false; drawBulbs(); drawLamp();
}
function startProbing() { stopProbing(); probeTimer = setInterval(probeLamps, 10000); probeLamps(); }
function stopProbing() { if (probeTimer) { clearInterval(probeTimer); probeTimer = null; } }
// ---- tabs ----
function go(n) { document.querySelectorAll('.panel').forEach(p => p.classList.toggle('on', p.dataset.tab === n)); document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.dataset.go === n)); location.hash = n; }
document.querySelectorAll('.tab').forEach(t => t.onclick = () => go(t.dataset.go));
go(['play', 'lights', 'sound', 'style'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'play');
// ---- theme ----
{ const t = localStorage.getItem('wiz_theme'); if (t) document.documentElement.dataset.theme = t; }
$('theme').onclick = () => { const t = document.documentElement.dataset.theme === 'evening' ? 'daylight' : 'evening'; document.documentElement.dataset.theme = t; localStorage.setItem('wiz_theme', t); };
$('retry').onclick = async () => { await findHelper(); if (helperOk) scan(); };
// where Steptoes listens: tab audio is the default because it carries the music and none of the
// room, so the beat detector never has to argue with a fan, traffic or people talking
{ const tv = localStorage.getItem('wiz_tab'); $('tab').checked = tv === null ? true : tv === '1'; }
$('tab').onchange = () => localStorage.setItem('wiz_tab', $('tab').checked ? '1' : '0');
let mode = 'pulse', ctx, analyser, analyserBeat, hpFilter, stream, timer, running = false, bins, binsBeat;
let hue = 0, bassAvg = 0, lastBeat = 0, beatHue = 0, level = 0, sm = { b: 0, m: 0, h: 0 };
let helperVer = '';
// beat engine: onset gate, tempo, builds/drops and the transition envelopes live in beat-engine.js
const onsetDet = BE.createOnset({ minHz: 120, maxHz: 5200 });
const tempo = BE.createTempo({ minBpm: 50, maxBpm: 90 });
const drops = BE.createBuildDrop({});
const trans = BE.createTransitions({});
const strength = BE.createStrength({});
const dimGlide = BE.createGlide({ upPerMs: 0.14, downPerMs: 0.08, deadband: 0.6 });
let lastFrameAt = 0, lastAn = 0;
let known = JSON.parse(localStorage.getItem('wiz_known') || '[]'), picked = new Set(JSON.parse(localStorage.getItem('wiz_picked') || '[]'));
const color = { rgb: [142, 51, 64], dim: 20 };
$('auto').onchange = () => { document.querySelectorAll('.manual').forEach(e => e.style.opacity = $('auto').checked ? .4 : 1); };
const ips = () => [...picked];
const msg = t => $('msg').textContent = t || '';
function saveBulbs() { localStorage.setItem('wiz_known', JSON.stringify(known)); localStorage.setItem('wiz_picked', JSON.stringify([...picked])); }
function drawBulbs() {
  $('bulbs').innerHTML = '';
  known.forEach(ip => { const b = document.createElement('div'); const dead = lastProbe && !reach.has(ip);
    b.className = 'bulb' + (picked.has(ip) ? ' on' : '') + (dead ? ' dead' : ''); b.textContent = ip;
    if (dead) b.title = 'Not answering. Check the lamp is on, on the same WiFi, and that "Allow local communication" is on in the WiZ app (Settings, Security).';
    b.onclick = () => { picked.has(ip) ? picked.delete(ip) : picked.add(ip); saveBulbs(); drawBulbs(); drawLamp(); probeLamps(); post({ r: 255, g: 255, b: 255, dimming: 60 }); setTimeout(() => !running && post({ warm: true }), 400); };
    $('bulbs').appendChild(b); });
}
async function scan() {
  $('findmsg').textContent = 'Looking for lights on your WiFi...';
  try { const r = await fetch(API + '/api/discover'); if (!r.ok) throw new Error('http ' + r.status); const l = await r.json();
    const saved = known.slice(), fresh = l.filter(ip => !saved.includes(ip)), silent = saved.filter(ip => !l.includes(ip));
    l.forEach(ip => { if (!known.includes(ip)) { known.push(ip); picked.add(ip); } }); saveBulbs();
    // the scan is itself a round trip: only bulbs that answered are in the list
    lastProbe = performance.now(); reach = new Set(l); drawBulbs(); drawLamp();
    if (l.length) {
      let t = `Found ${l.length} light${l.length > 1 ? 's' : ''}. Tap to select or deselect. Tapping blinks the light.`;
      if (fresh.length) t += ` New address${fresh.length > 1 ? 'es' : ''}: ${fresh.join(', ')}.`;
      if (silent.length) t += ` Saved but not answering: ${silent.join(', ')}. If a lamp changed address, remove the old one by tapping it.`;
      $('findmsg').textContent = t;
    } else if (saved.length) {
      $('findmsg').textContent = 'None of the saved addresses answered (' + saved.join(', ') + '). Either their addresses changed, or this computer cannot reach the lamp: check it is on the same WiFi, and that "Allow local communication" is on in the WiZ app (Settings, Security). If you know the lamp\'s current address (WiZ app, lamp settings, About), add it below.';
    } else {
      $('findmsg').textContent = 'No lights found. Check this computer is on the same WiFi, and that "Allow local communication" is on in the WiZ app (Settings, Security). You can also add one by IP below.';
    } }
  catch { const up = await findHelper();
    if (!up) $('findmsg').textContent = 'Cannot reach the Steptoes app on this computer. Open it (or run node server.js), then tap Scan again.';
    else if (!helperVer) $('findmsg').innerHTML = 'The Steptoes helper on this computer is an old version. <a href="https://github.com/NJ-0803/steptoes/releases/latest" target="_blank" rel="noopener">Get the new app</a> (or pull the latest code), open it, then tap Scan again.';
    else $('findmsg').textContent = 'Scan failed even though the app is up. Tap Scan again, or restart the Steptoes app.'; }
}
$('find').onclick = async () => { if (!helperOk && !(await findHelper())) return; scan(); };
// Adding a light by IP checks it before believing it: an address that nothing answers is kept but
// marked, so a typo or a stale lease does not look like a working lamp.
async function probeOne(ip) {
  try {
    const r = await fetch(API + '/api/probe', { method: 'POST', body: JSON.stringify({ ips: [ip] }) });
    if (r.ok) { const j = await r.json(); return !!j[ip]; }
  } catch {}
  try {
    const r = await fetch(API + '/api/discover');
    if (r.ok) { const l = await r.json(); return l.includes(ip); }
  } catch {}
  return false;
}
$('add').onclick = async () => {
  const ip = $('manual').value.trim();
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) { $('findmsg').textContent = 'That does not look like an IP address. It should look like 192.168.1.42.'; return; }
  if (!known.includes(ip)) known.push(ip);
  picked.add(ip); saveBulbs(); drawBulbs(); $('manual').value = '';
  $('findmsg').textContent = 'Checking ' + ip + '...';
  const answered = await probeOne(ip);
  lastProbe = performance.now();
  if (answered) { reach.add(ip); $('findmsg').textContent = 'Added ' + ip + '. It answered, so that is your lamp.'; }
  else {
    reach.delete(ip);
    $('findmsg').textContent = 'Added ' + ip + ', but nothing answered at that address. If the address is right, this computer cannot reach the lamp: check it is on the same WiFi, and that "Allow local communication" is on in the WiZ app (Settings, Security).';
  }
  drawBulbs(); drawLamp();
  if (answered) { post({ r: 255, g: 255, b: 255, dimming: 60 }); setTimeout(() => !running && post({ warm: true }), 400); }
};
drawBulbs(); findHelper().then(ok => ok ? (scan(), startProbing()) : ($('findmsg').textContent = 'Start the local helper, then press Scan again.'));
document.querySelectorAll('#modes button').forEach(b => b.onclick = () => { mode = b.dataset.m; document.querySelectorAll('#modes button').forEach(x => x.classList.toggle('on', x === b)); });
async function listMics() {
  try { const d = (await navigator.mediaDevices.enumerateDevices()).filter(x => x.kind === 'audioinput'); const cur = $('src').value;
    $('src').innerHTML = '<option value="">Default microphone</option>' + d.map(x => `<option value="${x.deviceId}">${(x.label || 'Microphone').replace(/</g, '')}</option>`).join(''); $('src').value = cur; } catch {}
}
listMics(); navigator.mediaDevices && (navigator.mediaDevices.ondevicechange = listMics);
function hsv(h, s, v) { const f = n => { const k = (n + h * 6) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); }; return [f(5), f(3), f(1)].map(x => Math.round(x * 255)); }
// ---- multi-bulb sweep: bulb i shows the master color/brightness from i * spread ms ago, so colors and beats travel across the room ----
let hist = [];
function sampleAt(t) { for (let i = hist.length - 1; i >= 0; i--) if (hist[i].t <= t) return hist[i]; return hist[0] || { rgb: color.rgb, dim: color.dim }; }
function sendFrame(now) {
  const L = ips(), sp = +($('spread') ? $('spread').value : 0);
  if (blackout) { post({ off: true }); return; }
  if (L.length > 1 && sp > 0) post({ bulbs: L.map((ip, i) => { const f = sampleAt(now - i * sp); return { ip, r: f.rgb[0], g: f.rgb[1], b: f.rgb[2], dimming: Math.round(f.dim) }; }) });
  else post({ r: color.rgb[0], g: color.rgb[1], b: color.rgb[2], dimming: Math.round(color.dim) });
}
let postFails = 0;
const post = o => fetch(API + '/api/set', { method: 'POST', body: JSON.stringify({ ips: ips(), ...o }) }).then(() => { postFails = 0; }).catch(async () => { if (++postFails === 5) { const up = await findHelper(); if (!up) { const fm = $('findmsg'); if (fm) fm.textContent = 'Lost the Steptoes app on this computer. Open it again, then tap Scan again on the Lights tab.'; } } });
function setStatus(t, live) { $('status').textContent = t; $('status').className = 'status' + (live ? ' live' : ''); }
function halt(turnOff) { running = false; stopTicker(); setTimeout(showBpm, 0); stream && stream.getTracks().forEach(t => t.stop()); ctx && ctx.close(); trans.reset(); drops.reset(); setStatus('Idle'); post(turnOff ? { off: true } : { warm: true }); }
$('start').onclick = async () => {
  if (running) return;
  if (!helperOk && !(await findHelper())) { msg('The local helper is not running. Start it (node server.js), then press Start again.'); go('lights'); return; }
  if (!ips().length) { msg('Select at least one light first.'); go('lights'); return; }
  await probeLamps();
  // a lamp that does not answer the probe still gets to run: the probe can miss a lamp that is
  // reachable by unicast (discovery is broadcast only), and blocking him would be worse than a
  // dim lamp. The badge stays honest about it.
  if (!ips().some(ip => reach.has(ip))) msg('Heads up: the lamp is not answering the check. If nothing lights up, see the Lights tab: same WiFi, and "Allow local communication" on in the WiZ app (Settings, Security).');
  else msg('');
  try {
    if ($('tab').checked) {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      if (!stream.getAudioTracks().length) { stream.getTracks().forEach(t => t.stop()); msg('No audio was shared. Choose a tab or screen and tick "share audio".'); return; }
    } else {
      const a = { echoCancellation: false, noiseSuppression: false, autoGainControl: false }; if ($('src').value) a.deviceId = { exact: $('src').value };
      stream = await navigator.mediaDevices.getUserMedia({ audio: a }); listMics();
    }
  } catch { msg('Could not access audio. Allow the microphone for this page in your browser, then press Start again.'); return; }
  ctx = new AudioContext(); if (ctx.state === 'suspended') await ctx.resume();
  const srcNode = ctx.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
  // two analysis paths: the full spectrum drives colour and level, the beat path is high-passed
  // at 120 Hz on the microphone so rumble and traffic never reach the beat detector
  analyser = ctx.createAnalyser(); analyser.fftSize = 1024; analyser.smoothingTimeConstant = 0.6;
  srcNode.connect(analyser);
  analyserBeat = ctx.createAnalyser(); analyserBeat.fftSize = 1024; analyserBeat.smoothingTimeConstant = 0.6;
  if ($('tab').checked) srcNode.connect(analyserBeat);
  else { hpFilter = ctx.createBiquadFilter(); hpFilter.type = 'highpass'; hpFilter.frequency.value = 120; hpFilter.Q.value = 0.7; srcNode.connect(hpFilter); hpFilter.connect(analyserBeat); }
  stream.getAudioTracks()[0].onended = () => running && halt(false);
  if (demoOn) stopDemo(); runStart = performance.now(); hist = []; running = true; silent = false; quietSince = loudSince = 0; peakRaw = .06; resetTempo(); resetDrop(); setStatus('Live', true); bins = null; binsBeat = null; cur = null; beatTimes = []; lastFrameAt = 0; dimGlide.reset(null); cal = $('auto').checked ? (loadCal() ? Object.assign(loadCal(), { n: 1 }) : null) : null; if (cal) { calStart = -1e9; cal.warm = true; } startTicker();
};
$('stop').onclick = () => running && halt(false);
$('off').onclick = () => { running ? halt(true) : post({ off: true }); };
// 3D orb: follows mouse a little
const orb = $('orb'); let rz = 0;
document.addEventListener('mousemove', e => { const x = e.clientX / innerWidth - .5, y = e.clientY / innerHeight - .5; orb.style.setProperty('--rx', (58 - y * 24) + 'deg'); orb.style.setProperty('--rz', (x * 40) + 'deg'); const bc = $('bigcone'); if (bc) { bc.style.setProperty('--rx', (58 - y * 20) + 'deg'); bc.style.setProperty('--rz', (x * 50) + 'deg'); } });
// big stage cone: rings built once, then driven by CSS variables (level and beat pulse)
{ const bc = $('bigcone'); if (bc) { let h = '<div class="bc"><i class="bfloor"></i>'; for (let i = 0; i < 9; i++) h += `<i class="br" style="--i:${i};--sz:${230 - i * 24}px"></i>`; bc.innerHTML = h + '<i class="btip"></i></div>'; } }
function paint(rgb, lvl, pls) { const st = document.documentElement.style; st.setProperty('--glow', rgb.join(',')); { const [h, sa, l] = rgbToHsl(rgb); st.setProperty('--glow2', hslToRgb(h + 55, Math.max(.7, sa), .5).join(',')); st.setProperty('--glow3', hslToRgb(h - 65, Math.max(.7, sa), .45).join(',')); } st.setProperty('--lv', lvl.toFixed(3)); st.setProperty('--pl', (pls || 0).toFixed(3));
  st.setProperty('--gi', (blackout ? 0 : .12 + Math.min(1, color.dim / 100) * .34 + (pls || 0) * .14).toFixed(3)); // page background glow follows the bulb color and brightness
  $('core').style.transform = `translateZ(${80 + lvl * 40}px) scale(${.8 + lvl * .6})`; }
function drawIdle() { if (!running) { paint(color.rgb, 0); } }
// ---- Spotify: PKCE login (no secret), playback polling, per-track memory ----
const SP = { cid: localStorage.getItem('wiz_sp_cid') || '', tok: JSON.parse(localStorage.getItem('wiz_sp_tok') || 'null'), ready: false, playing: false, id: '', name: '', artist: '', prog: 0, at: 0, next: 0, busy: false };
let tracks = JSON.parse(localStorage.getItem('wiz_tracks') || '{}'), lastTrackSave = 0, spBlack = 0;
const spUri = location.origin + '/', spMsg = t => { $('spmsg').textContent = t || ''; };
$('spuri').textContent = spUri; $('spcid').value = SP.cid;
const b64u = a => btoa(String.fromCharCode(...new Uint8Array(a))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function spConnect() {
  SP.cid = $('spcid').value.trim(); if (!SP.cid) { spMsg('Paste your Spotify Client ID first.'); return; }
  if (location.hostname === 'localhost') { spMsg('Spotify does not allow "localhost". Open http://127.0.0.1:' + location.port + ' instead, then connect.'); return; }
  localStorage.setItem('wiz_sp_cid', SP.cid);
  const ver = b64u(crypto.getRandomValues(new Uint8Array(48))); localStorage.setItem('wiz_sp_ver', ver);
  const ch = b64u(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ver)));
  location.href = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({ client_id: SP.cid, response_type: 'code', redirect_uri: spUri, scope: 'user-read-playback-state user-read-currently-playing', code_challenge_method: 'S256', code_challenge: ch });
}
async function spToken(body) {
  const r = await fetch('https://accounts.spotify.com/api/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: SP.cid, ...body }) });
  if (!r.ok) throw new Error('token ' + r.status); const j = await r.json();
  SP.tok = { access: j.access_token, refresh: j.refresh_token || (SP.tok && SP.tok.refresh), exp: Date.now() + (j.expires_in - 60) * 1000 }; localStorage.setItem('wiz_sp_tok', JSON.stringify(SP.tok));
}
(async () => { const q = new URLSearchParams(location.search), code = q.get('code');
  if (q.get('error')) { spMsg('Spotify login was cancelled.'); go('sound'); history.replaceState(null, '', location.pathname); }
  if (code) { try { await spToken({ grant_type: 'authorization_code', code, redirect_uri: spUri, code_verifier: localStorage.getItem('wiz_sp_ver') || '' }); spMsg('Spotify connected. Play a song in Spotify, then press Start.'); } catch { spMsg('Could not finish the Spotify login. Check the Client ID and that the redirect URI matches exactly.'); } history.replaceState(null, '', location.pathname); go('sound'); }
  else if (SP.tok) spMsg('Spotify connected.');
  if (SP.tok) pollSpotify(true); })();
$('spconnect').onclick = spConnect;
$('spdisc').onclick = () => { SP.tok = null; SP.ready = false; localStorage.removeItem('wiz_sp_tok'); $('np').textContent = ''; spMsg('Disconnected.'); };
async function pollSpotify(once) {
  if (SP.busy || !SP.tok) return; SP.busy = true; SP.next = performance.now() + 1000;
  try {
    if (Date.now() > SP.tok.exp) await spToken({ grant_type: 'refresh_token', refresh_token: SP.tok.refresh });
    const t0 = performance.now(), r = await fetch('https://api.spotify.com/v1/me/player?additional_types=track', { headers: { Authorization: 'Bearer ' + SP.tok.access } }), t1 = performance.now();
    if (r.status === 429) { SP.next = performance.now() + (+r.headers.get('Retry-After') || 5) * 1000; }
    else if (r.status === 401) { SP.tok.exp = 0; }
    else if (r.status === 403) { spMsg('Spotify refused this account. Add your Spotify email under User Management in the app (the app owner needs Premium).'); SP.next = performance.now() + 30000; }
    else if (r.status === 204) { SP.ready = true; SP.playing = false; showNp(); }
    else if (r.ok) { const j = await r.json(), it = j.item, id = it ? it.id : 'ad';
      if (id !== SP.id) onTrack(id); SP.ready = true; SP.playing = !!j.is_playing; SP.prog = j.progress_ms || 0; SP.at = (t0 + t1) / 2;
      SP.name = it ? it.name : 'Advertisement'; SP.artist = it && it.artists && it.artists[0] ? it.artists[0].name : ''; showNp(); }
  } catch { SP.next = performance.now() + 4000; }
  SP.busy = false;
}
function showNp() { $('np').textContent = SP.playing ? `${SP.name}${SP.artist ? ' · ' + SP.artist : ''}` : (SP.ready ? 'Spotify paused' : ''); }
const spPos = now => SP.prog + (SP.playing ? now - SP.at : 0);
function onTrack(id) { SP.id = id; spBlack = 0; if (!running) return; resetTempo(); resetDrop(); const t = tracks[id]; if (t && t.bpm) tempo.bpm = t.bpm; }
function saveTracks() { localStorage.setItem('wiz_tracks', JSON.stringify(tracks)); }
function learnDrop(now) { if (!SP.tok || !SP.ready || !SP.playing || !SP.id) return; const t = tracks[SP.id] = tracks[SP.id] || {}; t.drops = t.drops || []; const pos = Math.round(spPos(now) - 300);
  if (!t.drops.some(d => Math.abs(d - pos) < 6000)) { t.drops.push(pos); saveTracks(); } }
// per frame: remember the song's tempo, fire a learned drop (blackout 1.5s ahead, burst on the drop)
function trackLogic(now) {
  if (!SP.tok || !$('sp').checked || !SP.ready || !SP.id) return;
  const t = tracks[SP.id] = tracks[SP.id] || {};
  if (tempo.locked && tempo.conf > .25 && now - lastTrackSave > 5000) { lastTrackSave = now; t.bpm = Math.round((t.bpm ? t.bpm * .5 + tempo.bpm * .5 : tempo.bpm) * 10) / 10; saveTracks(); }
  if (!SP.playing || silent || !$('drops').checked || !t.drops) return;
  const pos = spPos(now);
  for (const d of t.drops) {
    if (!spBlack && pos > d - 1500 && pos < d - 250 && !dropFx.type) { spBlack = d; blackout = true; blackoutAt = now; }
    else if (spBlack === d && pos >= d - 250) { spBlack = 0; blackout = false; dropFx = { type: 'burst', until: now + DROP_MS, hue: Math.random(), fireAt: 0 }; building = false; trans.drop(now, 'burst'); }
  }
  if (spBlack && (pos > spBlack + 1500 || pos < spBlack - 1600)) { spBlack = 0; blackout = false; }
}
// ---- palettes ----
const PALETTES = {
  rainbow: null,
  // DJ club lighting: saturated blues, magentas, cyans, deep purples, warm amber for the slow parts
  purple: [[60,0,130],[110,0,205],[170,0,255],[205,60,255],[140,0,255],[90,0,180]],
  redblue: [[160,0,30],[225,10,50],[20,30,170],[0,60,255],[130,0,130],[190,0,60]],
  ocean: [[0,40,160],[0,90,255],[0,170,255],[0,220,230],[0,120,220],[0,60,200]],
  forest: [[0,90,30],[20,160,60],[90,200,80],[170,220,80],[0,140,90],[0,70,50]],
  crimson: [[120,0,15],[190,0,30],[240,15,45],[255,60,70],[150,0,25],[210,10,40]],
  ice: [[170,215,255],[110,180,255],[60,140,255],[210,240,255],[90,160,250],[140,200,255]],
  candy: [[255,0,140],[255,60,180],[220,0,200],[255,100,210],[180,0,255],[255,20,160]],
  amber: [[255,150,10],[255,190,50],[240,120,5],[255,215,100],[215,90,5],[255,175,35]],
  warm: [[255,170,90],[255,195,130],[255,150,70],[255,215,160],[255,180,110],[240,140,60]],
  aurora: [[10,220,150],[0,180,210],[90,80,240],[160,60,240],[20,200,190],[50,120,230]],
  neon: [[255,0,200],[150,0,255],[0,200,255],[200,0,255],[0,80,255],[255,0,120]],
  sunset: [[255,100,10],[255,150,0],[255,195,35],[255,230,90],[255,120,45],[230,55,25]]
};
let palName = localStorage.getItem('wiz_pal') || 'purple', palT = 0;
let broOn = localStorage.getItem('wiz_bro') === '1', chillOn = localStorage.getItem('wiz_chill') === '1';
function pal(t) { const P = broOn ? null : PALETTES[palName]; if (!P) return hsv(((t % 1) + 1) % 1, 1, 1);
  const n = P.length, x = (((t % 1) + 1) % 1) * n, i = Math.floor(x), f0 = Math.max(0, Math.min(1, (x - i - .3) / .4)), f = f0 * f0 * (3 - 2 * f0), // hold each palette color, then ease to the next, so in-between blends stay short
     A = P[i % n], B = P[(i + 1) % n];
  return A.map((v, k) => Math.round(v + (B[k] - v) * f)); }
// ---- custom palette: he picks 1-3 colors, Steptoes completes to 5 that match the vibe ----
function hexToRgb(h) { h = h.replace('#', ''); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; }
function rgbToHsl([r, g, b]) { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let h = 0, s = 0, l = (mx + mn) / 2;
  if (mx !== mn) { const d = mx - mn; s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn); h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; } return [h, s, l]; }
function hslToRgb(h, s, l) { h = ((h % 360) + 360) % 360; const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2; let p;
  p = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]; return p.map(v => Math.round((v + m) * 255)); }
function midHue(h0, h1) { let d = h1 - h0; if (d > 180) d -= 360; if (d < -180) d += 360; return h0 + d / 2; }
function completePalette(seeds) {
  const hsl = seeds.map(rgbToHsl), cl = (v, a, b) => Math.max(a, Math.min(b, v));
  const keep = ([h, s, l]) => [((h % 360) + 360) % 360, cl(s, .35, .95), cl(l, .3, .65)]; // keep fills saturated and mid-bright, the club look
  const adds = [];
  if (seeds.length <= 1) { const [h, s, l] = hsl[0];
    adds.push([h + 30, s, l], [h - 30, s, l], [h + 180, s, l], [h, s * .85, l * .7], [h + 60, s * .9, l * 1.15]); }
  else if (seeds.length === 2) { const [h0, s0, l0] = hsl[0], [h1, s1, l1] = hsl[1];
    adds.push([midHue(h0, h1), (s0 + s1) / 2, (l0 + l1) / 2], [h0 + 180, s0, l0], [h1 + 30, s1, l1 * 1.15]); }
  else { const [h0, s0, l0] = hsl[0], [h1, s1, l1] = hsl[1];
    adds.push([midHue(h0, h1), (s0 + s1) / 2, Math.min(l0, l1)], [h0 + 180, s0 * .9, l0 * 1.1]); }
  const out = seeds.slice(0, 3);
  for (const a of adds) { if (out.length >= 5) break; const c = hslToRgb(...keep(a));
    if (!out.some(o => Math.abs(o[0] - c[0]) + Math.abs(o[1] - c[1]) + Math.abs(o[2] - c[2]) < 40)) out.push(c); }
  let k = 1; while (out.length < 5) out.push(hslToRgb(...keep([hsl[0][0] + k++ * 72, hsl[0][1], hsl[0][2]])));
  return out;
}
const CUSTOM_DEFAULT = ['#ff00c8', '#00c8ff'];
let customPicks = JSON.parse(localStorage.getItem('wiz_custom') || 'null') || CUSTOM_DEFAULT;
PALETTES.custom = completePalette(customPicks.map(hexToRgb));
// small 3D cone: rings shrink and rise toward the tip, one ring per palette color (tip = last color)
function coneHtml(P) { const n = Math.min(P.length, 6), cols = P.slice(0, n).map(c => `rgb(${c})`);
  let h = '<span class="mc"><span class="mb"></span>'; cols.forEach((c, k) => { const t = k / (n - 1 || 1), sz = 46 - t * 34, z = t * 34;
    h += `<span class="mr" style="width:${sz}px;height:${sz}px;margin:${-sz / 2}px 0 0 ${-sz / 2}px;transform:translateZ(${z}px);border-color:${c};box-shadow:0 0 8px ${c},inset 0 0 6px ${c}"></span>`; });
  return h + `<span class="mt" style="transform:translateZ(${38}px);background:${cols[n - 1]};box-shadow:0 0 12px 3px ${cols[n - 1]}"></span></span>`; }
function drawPalettes() { document.querySelectorAll('#pals button').forEach(b => { b.classList.toggle('on', b.dataset.p === palName);
  const P = PALETTES[b.dataset.p]; b.querySelector('i').innerHTML = coneHtml(P || [[255,0,0],[255,160,0],[255,255,0],[0,255,60],[0,200,255],[0,60,255],[200,0,255]]); });
  $('custombox').style.display = palName === 'custom' ? 'block' : 'none'; }
document.querySelectorAll('#pals button').forEach(b => b.onclick = () => { palName = b.dataset.p; localStorage.setItem('wiz_pal', palName); drawPalettes(); });
function rebuildCustom() {
  const seeds = [$('c1').value]; if ($('on2').checked) seeds.push($('c2').value); if ($('on3').checked) seeds.push($('c3').value);
  customPicks = seeds; localStorage.setItem('wiz_custom', JSON.stringify(seeds));
  PALETTES.custom = completePalette(seeds.map(hexToRgb)); drawPalettes();
}
{ $('c1').value = customPicks[0]; $('c2').value = customPicks[1] || CUSTOM_DEFAULT[1]; $('c3').value = customPicks[2] || '#14b8a6';
  $('on2').checked = customPicks.length >= 2; $('on3').checked = customPicks.length >= 3; }
['c1', 'c2', 'c3', 'on2', 'on3'].forEach(id => { $(id).oninput = rebuildCustom; $(id).onchange = rebuildCustom; });
$('creset').onclick = () => { $('c1').value = CUSTOM_DEFAULT[0]; $('c2').value = CUSTOM_DEFAULT[1]; $('c3').value = '#14b8a6'; $('on2').checked = true; $('on3').checked = false; rebuildCustom(); };
function drawBro() { $('bro').classList.toggle('on', broOn); $('chill').classList.toggle('on', chillOn); $('pals').classList.toggle('off', broOn); }
$('bro').onclick = () => { broOn = !broOn; if (broOn) chillOn = false; saveModes(); drawBro(); };
$('chill').onclick = () => { chillOn = !chillOn; if (chillOn) broOn = false; saveModes(); drawBro(); };
function saveModes() { localStorage.setItem('wiz_bro', broOn ? '1' : '0'); localStorage.setItem('wiz_chill', chillOn ? '1' : '0'); }
drawBro(); drawPalettes();
// ---- auto-tuning ----
// Each band keeps a slow-moving floor (quiet level) and peak (loud level) and is scaled between them,
// so any volume, room or song works. The first seconds after Start are a fast calibration; after that it keeps
// adapting gently (about a 40 second memory), so it follows from one song to the next.
const CAL_MS = 5000, FRAME = 1 / 60;
let cal = null, calStart = 0, prevB = 0, beatTimes = [], tgtT = 0, cur = null, lastSave = 0, bandAvg = 0;
function freshCal() { return { b: { lo: 1, hi: 0 }, m: { lo: 1, hi: 0 }, h: { lo: 1, hi: 0 }, n: 0 }; }
function loadCal() { try { const s = JSON.parse(localStorage.getItem('wiz_cal')); if (s && s.b) return s; } catch {} return null; }
function track(s, v, fast) {
  const up = fast ? .25 : .004, down = fast ? .25 : .004;
  if (s.n === 0 && fast) { s.lo = v; s.hi = v; }
  s.hi = v > s.hi ? s.hi + (v - s.hi) * (fast ? .5 : .3) : s.hi + (v - s.hi) * (fast ? .02 : .0015);
  s.lo = v < s.lo ? s.lo + (v - s.lo) * .3 : s.lo + (v - s.lo) * (fast ? .02 : .0015);
  if (s.hi - s.lo < .03) s.hi = s.lo + .03;
}
const norm = (s, v) => Math.max(0, Math.min(1, (v - s.lo) / (s.hi - s.lo)));
$('recal').onclick = () => { localStorage.removeItem('wiz_cal'); cal = null; if (running) startCal(); };
function startCal() { cal = freshCal(); calStart = performance.now(); setStatus('Learning the room...', true); }
// ---- tempo (BPM) tracking ----
// The onset gate, the tempo search (50-90 BPM, slower reading wins a close call) and the beat
// grid all live in beat-engine.js so the same code can be tested against real songs.
function resetTempo() { tempo.reset(); onsetDet.reset(); strength.reset(); showBpm(); }
function showBpm() { const e = $('bpm'); if (e) e.textContent = tempo.locked ? Math.round(tempo.bpm) + ' BPM' : (running ? 'finding tempo...' : ''); }
// ---- drop detection + effects ----
// The build-then-dip-then-surge pattern is detected in beat-engine.js. On a drop, a short
// special effect takes over the lights, then normal sync resumes.
const DROP_MS = 7000;
let dropFx = { type: null, until: 0, hue: 0 };
let blackout = false, building = false, runStart = 0;
function resetDrop() { blackout = false; dropFx = { type: null, until: 0, hue: 0 }; building = false; drops.reset(); trans.reset(); }
function detectDrop(now, lvl, b) {
  const d = drops.update(now, lvl, b, { enabled: $('drops').checked && !chillOn, runStart });
  blackout = d.blackout;
  building = d.building;
  if (d.drop) {
    const types = ['burst', 'burst', 'burst', 'glitter', 'meteor', 'rise'];
    dropFx = { type: types[Math.floor(Math.random() * types.length)], until: now + DROP_MS, hue: Math.random(), fireAt: 0 };
    trans.drop(now, dropFx.type);
    learnDrop(now);
  }
  if (d.building && tempo.locked) trans.build(now, d.progress, 60000 / tempo.bpm);
}
// returns true on frames where the beat grid crosses a beat; pulse = 1 right on a beat, fading to 0
// Selective: only accent beats are reacted to (bass clearly above the recent beat average), plus a fallback
// beat if none was accented for 4 beats. Tempo detection itself is unchanged.
let broEnv = 0, broPrevB = 0, broLast = 0, broPulse = 0, broHue = 0, strongBeat = false, ufall = 0, beatN = 0, selAt = 0, selT = 600, accAvg = 0;
function gridBeat(now) {
  if (!tempo.locked || !tempo.next) return { beat: false, pulse: 0 };
  const T = 60000 / tempo.bpm; let beat = false;
  if (now >= tempo.next) { do tempo.next += T; while (tempo.next <= now); beatN++;
    const acc = sm.b > .3 && sm.b > accAvg * 1.12 + .03; accAvg += (sm.b - accAvg) * .25;
    beat = true; selAt = now; selT = T * .85; strongBeat = acc || beatN % 4 === 1;
    // the light only hits as hard as the music does: an onset that barely clears the room's
    // gate gives a soft glow, a real kick gives the full pulse
    trans.beat(now, strength.at(now), T);
  }
  return { beat, strong: beat && strongBeat, pulse: 0 };
}
let peakRaw = .06, quietSince = 0, loudSince = 0, silent = false, silentAt = 0;
function silentFrame(now) { // no music: settle to a calm, dim hold of the current color; forget the beat grid so the next song relocks
  sm.b = sm.m = sm.h = 0; level *= .9; prevB = 0;
  if (now - silentAt > 3000 && tempo.bpm) { const r = running; resetTempo(); resetDrop(); }
  cur = cur || color.rgb.slice(); color.dim += (12 - color.dim) * .08; color.rgb = cur.map(Math.round);
  paint(color.rgb, 0, 0); const c = $('viz').getContext('2d'); c.clearRect(0, 0, 600, 90);
}
function loop() {
  if (!running) return;
  { const t0 = performance.now(), rate = broOn ? Math.min(40, +$('rate').value) : +$('rate').value; hist.push({ t: t0, rgb: color.rgb, dim: color.dim }); while (hist.length > 1 && t0 - hist[0].t > 2500) hist.shift(); if (t0 - lastPost >= rate) { lastPost = t0; sendFrame(t0); } }
  if (SP.tok && $('sp').checked && performance.now() - SP.next > 0) pollSpotify();
  trackLogic(performance.now());
  bins = bins || new Uint8Array(analyser.frequencyBinCount); analyser.getByteFrequencyData(bins);
  binsBeat = binsBeat || new Uint8Array(analyserBeat.frequencyBinCount); analyserBeat.getByteFrequencyData(binsBeat);
  const hz = ctx.sampleRate / analyser.fftSize, avg = (a, b) => { let s = 0, n = 0; for (let i = Math.max(1, Math.floor(a / hz)); i <= Math.floor(b / hz); i++) { s += bins[i]; n++; } return n ? s / n / 255 : 0; };
  const auto = $('auto').checked, now = performance.now();
  const onset = onsetDet.update(binsBeat, hz);
  strength.push(now, onset, onsetDet.gate);
  tempo.push(now, onset);
  if (now - lastAn > 300) { lastAn = now; if ($('lock').checked) tempo.analyse(now); }
  const rb = avg(30, 160), rm = avg(160, 2000), rh = avg(2000, 6000);
  // ---- silence detection: raw level (before auto-tune scaling) against its own recent peak ----
  const rawE = rb * .5 + rm * .4 + rh * .1; peakRaw = Math.max(rawE, peakRaw * .9996, .06);
  if (rawE < Math.max(.02, peakRaw * .18)) { quietSince = quietSince || now; loudSince = 0; } else { quietSince = 0; loudSince = loudSince || now; }
  const spPaused = SP.tok && $('sp').checked && SP.ready && !SP.playing;
  if (spPaused && !silent) { silent = true; silentAt = now; resetDrop(); setStatus('Paused: waiting for music', true); }
  if (!silent && quietSince && now - quietSince > ((blackout || building) ? 2500 : 800)) { silent = true; silentAt = now; resetDrop(); setStatus('Paused: waiting for music', true); }
  else if (silent && !spPaused && loudSince && now - loudSince > 200) { silent = false; setStatus('Live', true); }
  if (silent) { silentFrame(now); return; }
  let b, m, h, calibrating = false;
  if (auto) {
    if (!cal) startCal();
    calibrating = now - calStart < CAL_MS;
    track(cal.b, rb, calibrating); track(cal.m, rm, calibrating); track(cal.h, rh, calibrating); cal.n++;
    if (!calibrating && $('status').textContent !== 'Live') setStatus('Live', true);
    if (now - lastSave > 5000 && !calibrating) { lastSave = now; localStorage.setItem('wiz_cal', JSON.stringify(cal)); }
    b = norm(cal.b, rb); m = norm(cal.m, rm); h = norm(cal.h, rh) * .6; // highs count less so hi-hats and shrill sounds do not dominate
  } else {
    const sens = +$('sens').value;
    b = Math.min(1, rb * sens); m = Math.min(1, rm * sens * 1.4); h = Math.min(1, rh * sens * 1.2);
  }
  sm.b += (b - sm.b) * .3; sm.m += (m - sm.m) * .25; sm.h += (h - sm.h) * .25;
  const energy = Math.min(1, sm.b * .55 + sm.m * .35 + sm.h * .1); level += (energy - level) * .1;
  // beat: bass rising above its recent average, rate limited so busy music does not make the lights flicker
  bandAvg += (b - bandAvg) * .05;
  const rec = beatTimes.length > 3 ? beatTimes.slice(-6).map((t, i, A) => i ? t - A[i - 1] : 0).slice(1).sort((x, y) => x - y)[Math.floor((beatTimes.slice(-6).length - 1) / 2)] : 0;
  const gap = Math.max(380, Math.min(900, rec * .7 || 380));
  let beat = false;
  if (!calibrating && !($('lock').checked && tempo.locked) && b > bandAvg * 1.25 + .1 && b - prevB > .05 && now - lastBeat > gap) { beat = true; if (now - lastBeat < 1500) beatTimes.push(now); else beatTimes = [now]; lastBeat = now; }
  prevB = b;
  const useGrid = $('lock').checked && tempo.locked && !calibrating, g = useGrid ? gridBeat(now) : { beat: false, pulse: 0 };
  if (useGrid) { beat = g.beat; if (beat) lastBeat = now; }
  const strong = useGrid ? g.strong : beat; if (!useGrid) { if (beat) ufall = 1; ufall *= .9; } // without a tempo lock, pulse follows detected beats
  const tr = trans.frame(now);
  const pls = useGrid ? Math.max(tr.pulse, tr.riser * .7) : ufall;
  if (!calibrating) detectDrop(now, level, sm.b);
  const speed = auto ? 1 : +$('speed').value, minb = auto ? 28 : +$('minb').value;
  const dimOf = e => minb + (100 - minb) * Math.min(1, e);
  let tgt, dim, k = .06 * speed; // k = how quickly the color eases toward its target
  const rainbow = broOn || !PALETTES[palName];
  if (dropFx.until > now && !calibrating) {
    const P = broOn ? null : PALETTES[palName], fxT = (now - (dropFx.until - DROP_MS)) / 1000, fade = Math.min(1, fxT / .8, (dropFx.until - now) / 1200);
    if (dropFx.type === 'burst') { // hard palette burst: snap to a new palette color on every beat or ~130ms, full brightness, brief dip between
      if (now - (dropFx.last || 0) > (useGrid ? 60000 / tempo.bpm / 2 : 130)) { dropFx.last = now; const n = P ? P.length : 7; let i; do { i = Math.floor(Math.random() * n); } while (n > 1 && i === dropFx.i); dropFx.i = i; dropFx.col = P ? P[i] : hsv(Math.random(), 1, 1); }
      tgt = dropFx.col; dim = 20 + 80 * fade * (.55 + .45 * Math.max(pls, 1 - (now - dropFx.last) / 110)); k = .6;
    } else if (dropFx.type === 'flash') { // colored surge: a slow swell of palette color, no strobing
      dropFx.hue = (dropFx.hue + .003) % 1; tgt = pal(dropFx.hue);
      dropFx.hue = (dropFx.hue + (strong ? .08 : .004)) % 1; dim = 25 + 75 * fade * Math.max(pls, .35 + .3 * Math.sin(fxT * 3)); k = .35;
    } else if (dropFx.type === 'glitter') { // palette sparkles, a new one at most every ~0.3s, eased
      if (now - (dropFx.last || 0) > 170) { dropFx.last = now; dropFx.col = P ? P[Math.floor(Math.random() * P.length)] : hsv(Math.random(), 1, 1); dropFx.d = 70 + Math.random() * 30; }
      tgt = dropFx.col; dim = 20 + (dropFx.d - 20) * fade * (.45 + .55 * Math.max(pls, 1 - (now - dropFx.last) / 170)); k = .45;
    } else if (dropFx.type === 'rise') { // beat up: the colour climbs and the light opens up over a second
      dropFx.hue = (dropFx.hue + .006 * (1 + pls)) % 1; tgt = pal(dropFx.hue);
      dim = 18 + 82 * fade * (.4 + .6 * Math.min(1, fxT / .9)); k = .12;
    } else { // meteor: palette sweep, gentle lift on each beat
      dropFx.hue = (dropFx.hue + .012) % 1; tgt = pal(dropFx.hue);
      dim = 25 + (pls * 70 + 5) * fade; if (strong) dropFx.hue = (dropFx.hue + .05) % 1; k = .3;
    }
    if (broOn && now - (dropFx.until - DROP_MS) < 1100) { dim = Math.floor(now / 70) % 2 ? 100 : 10; k = .9; } // bro mode: brief fast colored flicker right after the drop, on top of any effect
  }
  else if (chillOn) { // Chill: slow breathing in the chosen palette, low intensity, no flashes, no blackouts
    palT += .0005 * speed + level * .0008; tgt = pal(palT); dim = 22 + 36 * Math.min(1, level * .8 + pls * .18); k = .035;
  }
  else if (broOn) { // Let me handle bro: no palette, every hue, instant intensity tracking, hard beat flashes, never white (saturation stays 1)
    const e = Math.min(1, sm.b * .6 + sm.m * .3 + sm.h * .15); broEnv = e > broEnv ? e : broEnv + (e - broEnv) * .35;
    const rise = b - broPrevB; broPrevB += (b - broPrevB) * .5;
    const hit = beat || (rise > .15 && b > .5 && now - broLast > 110);
    if (hit) { broLast = now; broPulse = 1; broHue = (broHue + ((strong || rise > .3) ? .33 + Math.random() * .34 : .12 + Math.random() * .16)) % 1; }
    broPulse *= .82; broHue = (broHue + .0015 + sm.h * .012) % 1;
    tgt = hsv(broHue, 1, 1); dim = 8 + 92 * Math.min(1, broEnv * .65 + broPulse * .55); k = .75;
  }
  else if (calibrating) { tgt = pal(palT); dim = 25 + 15 * Math.sin(now / 400); k = .05; }
  else if (mode === 'pulse') { palT += (.0008 + level * .002) * speed + (strong ? .05 : 0); tgt = pal(palT); dim = dimOf(Math.min(1, level * .35 + pls * .75)); k = .25 * speed; }
  else if (mode === 'beat') { if (strong) tgtT += .11 + Math.random() * .1; palT += (tgtT - palT) * .2; tgt = pal(palT); dim = dimOf(.08 + pls * .92); k = .3; }
  else if (mode === 'spectrum') { const tot = sm.b + sm.m + sm.h + .001; const pos = (sm.m * .5 + sm.h) / tot; palT += (pos * .7 - palT) * .03 + (strong ? .04 : 0); tgt = rainbow ? [sm.b, sm.m, sm.h].map(v => Math.round(255 * Math.pow(v / Math.max(sm.b, sm.m, sm.h, .05), 1.5))) : pal(palT); dim = dimOf(Math.min(1, level * .45 + pls * .6)); k = .22; }
  else { palT += .0004 * speed; tgt = pal(palT); dim = dimOf(.3 + level * .3 + pls * .4); }
  k = Math.min(.5, k);
  cur = cur || tgt.slice(); for (let i = 0; i < 3; i++) cur[i] += (tgt[i] - cur[i]) * k;
  // Brightness 1-10 scales the whole output, and the glide caps how far the level can move in
  // one frame, so nothing snaps: a beat swells over about a tenth of a second, never instantly.
  const dt = lastFrameAt ? Math.min(120, now - lastFrameAt) : 16.7; lastFrameAt = now;
  const lifted = Math.min(100, dim + tr.lift * 18);
  color.dim = dimGlide.step(lifted * BE.brightnessScale(brightLevel), dt, pls > .3 || tr.impact > .1);
  color.rgb = cur.map(Math.round);
  paint(color.rgb, level, pls);
  const c = $('viz').getContext('2d'), W = 600, H = 90; c.clearRect(0, 0, W, H);
  const n = 64; for (let i = 0; i < n; i++) { const v = bins[Math.floor(Math.pow(i / n, 2) * 200) + 1] / 255; c.fillStyle = `rgb(${color.rgb})`; c.globalAlpha = .85; c.fillRect(i * (W / n) + 1, H - v * H, W / n - 3, v * H); }
  c.globalAlpha = 1;
}

// ---- brightness 1-10 ----
// 10 is full, 5 is a little over half, 1 is a dim night light. Saved with the other settings.
let brightLevel = Math.max(1, Math.min(10, +(localStorage.getItem('wiz_bright') || 7)));
function applyBright() { if ($('bright')) { $('bright').value = brightLevel; } if ($('brightout')) $('brightout').textContent = brightLevel; }
applyBright();
if ($('bright')) $('bright').oninput = () => { brightLevel = +$('bright').value; localStorage.setItem('wiz_bright', brightLevel); applyBright(); if (!running && !demoOn) post({ r: color.rgb[0], g: color.rgb[1], b: color.rgb[2], dimming: Math.round(60 * BE.brightnessScale(brightLevel)) }); };

// ---- in-page demo: simulated song (groove, build, blackout, drop) drives the cone, background glow and three virtual bulbs. No mic or bulbs needed ----
let demoOn = false, demoT0 = 0, demoHue = 0, demoCol = null, demoLast = 0, demoBeatIdx = -1, demoDropped = false;
$('demo').onclick = () => demoOn ? stopDemo() : startDemo();
function startDemo() { if (running) return; demoOn = true; hist = []; demoT0 = performance.now(); $('demo').textContent = 'Stop demo'; $('sim').hidden = false; $('sim').innerHTML = '<i></i><i></i><i></i>'; setStatus('Demo', true); requestAnimationFrame(demoFrame); }
function stopDemo() { demoOn = false; blackout = false; $('demo').textContent = 'Watch demo'; $('sim').hidden = true; setStatus('Idle'); paint(color.rgb, 0, 0); }
function demoFrame(now) {
  if (!demoOn) return; requestAnimationFrame(demoFrame);
  const t = (now - demoT0) / 1000, cyc = t % 26, bps = 124 / 60, build = cyc >= 10 && cyc < 16, drop = cyc >= 17 && cyc < 24;
  // the demo drives the same transition envelopes as live playback, so the build, the beat ups
  // and the drop you see here are the real ones
  const bpmNow = 124 * (build ? 2 : 1), beatMs = 60000 / bpmNow, bi = Math.floor(t * bpmNow / 60);
  if (bi !== demoBeatIdx) { demoBeatIdx = bi; trans.beat(now, build ? .8 : 1, beatMs); }
  if (build) trans.build(now, (cyc - 10) / 6, beatMs);
  if (cyc >= 16 && cyc < 17 && !demoDropped) { demoDropped = true; trans.drop(now, 'burst'); }
  if (cyc < 15) demoDropped = false;
  const tr = trans.frame(now), pulse = tr.pulse;
  blackout = cyc >= 16 && cyc < 17;
  let lvl = cyc < 10 ? .4 + .15 * pulse : build ? .35 + .55 * (cyc - 10) / 6 : drop ? .95 : cyc >= 24 ? .25 : .1;
  const P = broOn ? null : PALETTES[palName];
  const scale = BE.brightnessScale(brightLevel);
  if (drop) { if (now - demoLast > 60000 / 124 / 2) { demoLast = now; demoCol = P ? P[Math.floor(Math.random() * P.length)] : hsv(Math.random(), 1, 1); } color.rgb = demoCol || [255, 0, 80]; color.dim = (55 + 45 * pulse) * scale; }
  else { demoHue = (demoHue + .0008 + (Math.floor(t * bps) !== Math.floor((t - .02) * bps) && Math.floor(t * bps) % 4 === 0 ? .06 : 0)) % 1; color.rgb = pal(demoHue).map(Math.round); color.dim = blackout ? 0 : (18 + 82 * Math.min(1, lvl * .4 + pulse * .6 + tr.lift * .25)) * scale; }
  hist.push({ t: now, rgb: color.rgb, dim: color.dim }); while (hist.length > 1 && now - hist[0].t > 2000) hist.shift();
  paint(color.rgb, blackout ? 0 : lvl, blackout ? 0 : pulse);
  [...$('sim').children].forEach((el, i) => { const f = sampleAt(now - i * 150), d = blackout ? 0 : f.dim / 100; el.style.background = `rgb(${f.rgb})`; el.style.opacity = .15 + .85 * d; el.style.boxShadow = `0 0 ${10 + 40 * d}px ${4 + 10 * d}px rgba(${f.rgb},${.7 * d})`; });
}
// ---- background-tab safe driver ----
// requestAnimationFrame stops and main-thread timers slow to ~1/s in hidden tabs. A Web Worker's timer is not
// throttled that way, so it ticks the analysis loop (about 60 per second) and the bulb updates are sent from the same tick.
let ticker = null, lastPost = 0, wakeLock = null, keepAlive = null;
function startTicker() {
  stopTicker(); lastPost = 0;
  try {
    const src = 'let t=null;onmessage=e=>{clearInterval(t);if(e.data==="go")t=setInterval(()=>postMessage(0),16)}';
    ticker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    ticker.onmessage = () => loop(); ticker.postMessage('go');
  } catch { ticker = null; fallbackTick(); }
  try { navigator.wakeLock && navigator.wakeLock.request('screen').then(l => wakeLock = l).catch(() => {}); } catch {}
  try { const o = ctx.createOscillator(), g = ctx.createGain(); g.gain.value = 0.00001; o.connect(g); g.connect(ctx.destination); o.start(); keepAlive = o; } catch {} // keeps the audio engine marked active
}
function fallbackTick() { if (!running || ticker) return; loop(); setTimeout(fallbackTick, 16); }
function stopTicker() { if (ticker) { ticker.postMessage('stop'); ticker.terminate(); ticker = null; } try { wakeLock && wakeLock.release(); } catch {} wakeLock = null; try { keepAlive && keepAlive.stop(); } catch {} keepAlive = null; }
document.addEventListener('visibilitychange', () => { if (running && ctx && ctx.state === 'suspended') ctx.resume(); if (running && !wakeLock && !document.hidden) { try { navigator.wakeLock && navigator.wakeLock.request('screen').then(l => wakeLock = l).catch(() => {}); } catch {} } });
if (WANT_DEMO) { go('play'); startDemo(); } // share a link that opens straight into the simulated demo
