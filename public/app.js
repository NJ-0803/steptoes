const $ = id => document.getElementById(id);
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
function setHelper(ok) { const e = $('helper'); if (e) { e.textContent = ok ? 'Helper: connected' : 'Helper: not found'; e.className = 'status' + (ok ? ' live' : ''); } const hb = $('helpbox'); if (hb) hb.hidden = ok || !HOSTED; }
// ---- tabs ----
function go(n) { document.querySelectorAll('.panel').forEach(p => p.classList.toggle('on', p.dataset.tab === n)); document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.dataset.go === n)); location.hash = n; }
document.querySelectorAll('.tab').forEach(t => t.onclick = () => go(t.dataset.go));
go(['play', 'lights', 'sound', 'style'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'play');
// ---- theme ----
{ const t = localStorage.getItem('wiz_theme'); if (t) document.documentElement.dataset.theme = t; }
$('theme').onclick = () => { const t = document.documentElement.dataset.theme === 'evening' ? 'daylight' : 'evening'; document.documentElement.dataset.theme = t; localStorage.setItem('wiz_theme', t); };
$('retry').onclick = async () => { await findHelper(); if (helperOk) scan(); };
let mode = 'pulse', ctx, analyser, stream, timer, running = false, bins;
let hue = 0, bassAvg = 0, lastBeat = 0, beatHue = 0, level = 0, sm = { b: 0, m: 0, h: 0 };
let helperVer = '';
let known = JSON.parse(localStorage.getItem('wiz_known') || '[]'), picked = new Set(JSON.parse(localStorage.getItem('wiz_picked') || '[]'));
const color = { rgb: [142, 51, 64], dim: 20 };
$('auto').onchange = () => { document.querySelectorAll('.manual').forEach(e => e.style.opacity = $('auto').checked ? .4 : 1); };
const ips = () => [...picked];
const msg = t => $('msg').textContent = t || '';
function saveBulbs() { localStorage.setItem('wiz_known', JSON.stringify(known)); localStorage.setItem('wiz_picked', JSON.stringify([...picked])); }
function drawBulbs() {
  $('bulbs').innerHTML = '';
  known.forEach(ip => { const b = document.createElement('div'); b.className = 'bulb' + (picked.has(ip) ? ' on' : ''); b.textContent = ip;
    b.onclick = () => { picked.has(ip) ? picked.delete(ip) : picked.add(ip); saveBulbs(); drawBulbs(); post({ r: 255, g: 255, b: 255, dimming: 60 }); setTimeout(() => !running && post({ warm: true }), 400); };
    $('bulbs').appendChild(b); });
}
async function scan() {
  $('findmsg').textContent = 'Looking for lights on your WiFi...';
  try { const r = await fetch(API + '/api/discover'); if (!r.ok) throw new Error('http ' + r.status); const l = await r.json();
    l.forEach(ip => { if (!known.includes(ip)) { known.push(ip); picked.add(ip); } }); saveBulbs(); drawBulbs();
    $('findmsg').textContent = l.length ? `Found ${l.length} light${l.length > 1 ? 's' : ''}. Tap to select or deselect. Tapping blinks the light.` : 'No lights found. Check this computer is on the same WiFi, and that "Allow local communication" is on in the WiZ app (Settings, Security). You can also add one by IP below.'; }
  catch { const up = await findHelper();
    if (!up) $('findmsg').textContent = 'Cannot reach the Steptoes app on this computer. Open it (or run node server.js), then tap Scan again.';
    else if (!helperVer) $('findmsg').innerHTML = 'The Steptoes helper on this computer is an old version. <a href="https://github.com/NJ-0803/steptoes/releases/latest" target="_blank" rel="noopener">Get the new app</a> (or pull the latest code), open it, then tap Scan again.';
    else $('findmsg').textContent = 'Scan failed even though the app is up. Tap Scan again, or restart the Steptoes app.'; }
}
$('find').onclick = async () => { if (!helperOk && !(await findHelper())) return; scan(); };
$('add').onclick = () => { const ip = $('manual').value.trim(); if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) { if (!known.includes(ip)) known.push(ip); picked.add(ip); saveBulbs(); drawBulbs(); $('manual').value = ''; } };
drawBulbs(); findHelper().then(ok => ok ? scan() : ($('findmsg').textContent = 'Start the local helper, then press Scan again.'));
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
function halt(turnOff) { running = false; stopTicker(); setTimeout(showBpm, 0); stream && stream.getTracks().forEach(t => t.stop()); ctx && ctx.close(); setStatus('Idle'); post(turnOff ? { off: true } : { warm: true }); }
$('start').onclick = async () => {
  if (running) return;
  if (!helperOk && !(await findHelper())) { msg('The local helper is not running. Start it (node server.js), then press Start again.'); go('lights'); return; }
  if (!ips().length) { msg('Select at least one light first.'); go('lights'); return; }
  msg('');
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
  analyser = ctx.createAnalyser(); analyser.fftSize = 1024; analyser.smoothingTimeConstant = 0.6;
  ctx.createMediaStreamSource(new MediaStream(stream.getAudioTracks())).connect(analyser);
  stream.getAudioTracks()[0].onended = () => running && halt(false);
  if (demoOn) stopDemo(); runStart = performance.now(); hist = []; running = true; silent = false; quietSince = loudSince = 0; peakRaw = .06; resetTempo(); resetDrop(); setStatus('Live', true); bins = null; cur = null; beatTimes = []; cal = $('auto').checked ? (loadCal() ? Object.assign(loadCal(), { n: 1 }) : null) : null; if (cal) { calStart = -1e9; cal.warm = true; } startTicker();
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
    else if (spBlack === d && pos >= d - 250) { spBlack = 0; blackout = false; dropFx = { type: 'burst', until: now + DROP_MS, hue: Math.random(), fireAt: 0 }; building = false; primeT = 0; }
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
// Onset strength (rise in the low/mid spectrum) is recorded every frame. Every ~0.3s the last 8 seconds are
// autocorrelated to find the tempo (50-190 BPM, so slow ~60 BPM songs lock too), then a beat grid is aligned to the onsets and nudged to stay in phase.
const T_ENV = 50, T_SEC = 8, T_N = T_ENV * T_SEC;
let frames = [], prevBins = null, tempo = { bpm: 0, conf: 0, locked: false, cand: 0, miss: 0, next: 0, lastAn: 0, lastGood: 0 };
function resetTempo() { frames = []; prevBins = null; tempo = { bpm: 0, conf: 0, locked: false, cand: 0, miss: 0, next: 0, lastAn: 0, lastGood: 0 }; showBpm(); }
function showBpm() { const e = $('bpm'); if (e) e.textContent = tempo.locked ? Math.round(tempo.bpm) + ' BPM' : (running ? 'finding tempo...' : ''); }
function onsetOf(bins, hz) {
  if (!prevBins) { prevBins = Uint8Array.from(bins); return 0; }
  let s = 0; const top = Math.min(bins.length - 1, Math.floor(4000 / hz));
  for (let i = 1; i <= top; i++) { const d = bins[i] - prevBins[i]; if (d > 0) s += d * (i * hz < 200 ? 1.6 : i * hz < 1500 ? 1 : .35); }
  prevBins = Uint8Array.from(bins); return s / 255;
}
function buildEnv(now) {
  const env = new Float32Array(T_N), t0 = now - T_SEC * 1000;
  for (const f of frames) { if (f.t < t0) continue; const i = Math.min(T_N - 1, Math.floor((f.t - t0) / 1000 * T_ENV)); if (f.v > env[i]) env[i] = f.v; }
  let m = 0; for (const v of env) m += v; m /= T_N; for (let i = 0; i < T_N; i++) env[i] = Math.max(0, env[i] - m * 1.2);
  return env;
}
function acAt(env, lag) { const l0 = Math.floor(lag), fr = lag - l0; let s = 0, n = 0;
  for (let i = Math.ceil(lag); i < T_N; i++) { s += env[i] * (env[i - l0] * (1 - fr) + (env[i - l0 - 1] || 0) * fr); n++; } return n ? s / n : 0; }
function analyseTempo(now) {
  if (frames.length < 120 || now - frames[0].t < 4000) return;
  const env = buildEnv(now); let e0 = 0; for (const v of env) e0 += v * v; e0 /= T_N; if (e0 < 1e-5) { tempo.conf = 0; return; }
  let best = 0, bb = 0, sum = 0, cnt = 0;
  for (let bpm = 50; bpm <= 190; bpm += .5) {
    const L = 60 * T_ENV / bpm; let sc = acAt(env, L) + .5 * acAt(env, L * 2) + .25 * acAt(env, L * 3);
    sc *= Math.exp(-Math.pow(Math.log2(bpm / 125), 2) / (2 * .8 * .8)); sum += sc; cnt++;
    if (sc > best) { best = sc; bb = bpm; }
  }
  const conf = Math.min(1, (best / (sum / cnt + 1e-9) - 1) / 4) * Math.min(1, acAt(env, 60 * T_ENV / bb) / e0 * 2.5);
  tempo.conf = conf;
  if (conf < .12) { if (now - tempo.lastGood > 6000 && tempo.locked) { tempo.locked = false; showBpm(); } return; }
  // fold octave errors: if the candidate is half/double the current lock, keep the current one
  let cand = bb; if (tempo.bpm) for (const r of [2, .5]) if (Math.abs(cand / r - tempo.bpm) / tempo.bpm < .04) cand = cand / r;
  tempo.lastGood = now;
  if (!tempo.bpm) { tempo.bpm = cand; tempo.locked = true; }
  else if (Math.abs(cand - tempo.bpm) / tempo.bpm < .04) { tempo.bpm += (cand - tempo.bpm) * .25; tempo.miss = 0; tempo.locked = true; }
  else if (++tempo.miss >= 4) { tempo.bpm = cand; tempo.miss = 0; tempo.next = 0; tempo.locked = true; }
  // align the grid: pick the offset where onsets pile up on the beat positions
  const T = 60000 / tempo.bpm, Ts = T / 1000 * T_ENV; let bo = 0, bs = -1;
  for (let o = 0; o < Ts; o += .5) { let sc = 0; for (let k = 0; ; k++) { const idx = T_N - 1 - o - k * Ts; if (idx < 1) break; const i = Math.floor(idx); sc += env[i] * (1 - (idx - i)) + env[i + 1 > T_N - 1 ? i : i + 1] * (idx - i); } if (sc > bs) { bs = sc; bo = o; } }
  const lastBeat = now - bo / T_ENV * 1000 - 40; // small allowance for audio latency
  if (!tempo.next) { tempo.next = lastBeat + T; while (tempo.next < now) tempo.next += T; }
  else { let err = (lastBeat - (tempo.next - T)) % T; if (err > T / 2) err -= T; if (err < -T / 2) err += T; tempo.next += err * .3; }
  showBpm();
}
// ---- drop detection + effects ----
// Watches for the classic build (energy climbs for a few seconds) -> brief dip -> bass surge pattern.
// On a drop, a short special effect (flash, glitter or meteor) takes over the lights, then normal sync resumes.
const DROP_MS = 7000;
let levHist = [], dropFx = { type: null, until: 0, hue: 0 }, building = false, buildFrom = 0, primeT = 0;
let blackout = false, blackoutAt = 0, lastDropAt = -1e9, runStart = 0;
function resetDrop() { blackout = false; levHist = []; dropFx = { type: null, until: 0, hue: 0 }; building = false; buildFrom = 0; primeT = 0; }
function detectDrop(now, lvl, b) {
  if (!$('drops').checked || chillOn) { resetDrop(); return; }
  if (dropFx.fireAt && now >= dropFx.fireAt) { dropFx.fireAt = 0; blackout = false; }
  levHist.push({ t: now, v: lvl }); while (levHist.length && now - levHist[0].t > 8000) levHist.shift();
  const recent = a => { let lo = 1, hi = 0; for (const f of levHist) if (now - f.t <= a) { if (f.v < lo) lo = f.v; if (f.v > hi) hi = f.v; } return { lo, hi }; };
  const r3 = recent(3000), r1 = recent(700);
  const r6 = recent(6000), r8 = recent(8000);
  if (!building && now - runStart > 12000 && now - lastDropAt > 25000 && lvl - r6.lo > .25 && lvl > .45 && lvl >= r6.hi - .06) { building = true; buildFrom = now; } // energy steadily climbing over ~6s = buildup (not a fall, not right after a drop)
  if (building && now - buildFrom > 3500 && lvl < r8.hi * .4 && lvl < .3) { primeT = now; if (!blackout) { blackout = true; blackoutAt = now; } } // the quiet moment before it hits: lights go fully dark
  const surge = b > .55 && lvl > .3 && lvl - r1.lo > .12; // bass is back hard after the dip
  if (building && surge && primeT && now - primeT < 4500) { // a real drop = buildup, then the quiet dip, then the surge
    lastDropAt = now;
    const types = ['burst', 'burst', 'burst', 'glitter', 'meteor'], gap = primeT ? 0 : 350; // no dip seen: a short blackout first
    dropFx = { type: types[Math.floor(Math.random() * types.length)], until: now + gap + DROP_MS, hue: Math.random(), fireAt: gap ? now + gap : 0 };
    blackout = gap > 0; blackoutAt = now; learnDrop(now);
    building = false; primeT = 0;
  }
  if (building && now - buildFrom > 26000) building = false;
  if (blackout && !dropFx.fireAt && (!building || now - blackoutAt > 4500 || (primeT && now - primeT > 1500))) blackout = false; // never stay dark by mistake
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
    beat = true; selAt = now; selT = T * .85; strongBeat = acc || beatN % 4 === 1; } // every beat pulses; strong beats (accented, or the downbeat of each bar) also step the color
  const since = Math.max(0, Math.min(1, (now - selAt) / selT));
  return { beat, strong: beat && strongBeat, pulse: selAt ? Math.pow(1 - since, 2) : 0 };
}
let peakRaw = .06, quietSince = 0, loudSince = 0, silent = false, silentAt = 0;
function silentFrame(now) { // no music: settle to a calm, dim hold of the current color; forget the beat grid so the next song relocks
  sm.b = sm.m = sm.h = 0; level *= .9; prevB = 0;
  if (now - silentAt > 3000 && tempo.bpm) { const r = running; resetTempo(); resetDrop(); frames = []; }
  cur = cur || color.rgb.slice(); color.dim += (12 - color.dim) * .08; color.rgb = cur.map(Math.round);
  paint(color.rgb, 0, 0); const c = $('viz').getContext('2d'); c.clearRect(0, 0, 600, 90);
}
function loop() {
  if (!running) return;
  { const t0 = performance.now(), rate = broOn ? Math.min(40, +$('rate').value) : +$('rate').value; hist.push({ t: t0, rgb: color.rgb, dim: color.dim }); while (hist.length > 1 && t0 - hist[0].t > 2500) hist.shift(); if (t0 - lastPost >= rate) { lastPost = t0; sendFrame(t0); } }
  if (SP.tok && $('sp').checked && performance.now() - SP.next > 0) pollSpotify();
  trackLogic(performance.now());
  bins = bins || new Uint8Array(analyser.frequencyBinCount); analyser.getByteFrequencyData(bins);
  const hz = ctx.sampleRate / analyser.fftSize, avg = (a, b) => { let s = 0, n = 0; for (let i = Math.max(1, Math.floor(a / hz)); i <= Math.floor(b / hz); i++) { s += bins[i]; n++; } return n ? s / n / 255 : 0; };
  const auto = $('auto').checked, now = performance.now();
  frames.push({ t: now, v: onsetOf(bins, hz) }); while (frames.length && now - frames[0].t > T_SEC * 1000 + 500) frames.shift();
  if (now - tempo.lastAn > 300) { tempo.lastAn = now; if ($('lock').checked) analyseTempo(now); }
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
  const pls = useGrid ? g.pulse : ufall;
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
  color.dim += (dim - color.dim) * (chillOn ? .04 : dim > color.dim ? .7 : .28); // fast attack so each beat is visible, quick release
    color.rgb = cur.map(Math.round);
  paint(color.rgb, level, pls);
  const c = $('viz').getContext('2d'), W = 600, H = 90; c.clearRect(0, 0, W, H);
  const n = 64; for (let i = 0; i < n; i++) { const v = bins[Math.floor(Math.pow(i / n, 2) * 200) + 1] / 255; c.fillStyle = `rgb(${color.rgb})`; c.globalAlpha = .85; c.fillRect(i * (W / n) + 1, H - v * H, W / n - 3, v * H); }
  c.globalAlpha = 1;
}

// ---- in-page demo: simulated song (groove, build, blackout, drop) drives the cone, background glow and three virtual bulbs. No mic or bulbs needed ----
let demoOn = false, demoT0 = 0, demoHue = 0, demoCol = null, demoLast = 0;
$('demo').onclick = () => demoOn ? stopDemo() : startDemo();
function startDemo() { if (running) return; demoOn = true; hist = []; demoT0 = performance.now(); $('demo').textContent = 'Stop demo'; $('sim').hidden = false; $('sim').innerHTML = '<i></i><i></i><i></i>'; setStatus('Demo', true); requestAnimationFrame(demoFrame); }
function stopDemo() { demoOn = false; blackout = false; $('demo').textContent = 'Watch demo'; $('sim').hidden = true; setStatus('Idle'); paint(color.rgb, 0, 0); }
function demoFrame(now) {
  if (!demoOn) return; requestAnimationFrame(demoFrame);
  const t = (now - demoT0) / 1000, cyc = t % 26, bps = 124 / 60, build = cyc >= 10 && cyc < 16, drop = cyc >= 17 && cyc < 24;
  const ph = (t * bps * (build ? 2 : 1)) % 1, pulse = Math.pow(1 - ph, 2); blackout = cyc >= 16 && cyc < 17;
  let lvl = cyc < 10 ? .4 + .15 * pulse : build ? .35 + .55 * (cyc - 10) / 6 : drop ? .95 : cyc >= 24 ? .25 : .1;
  const P = broOn ? null : PALETTES[palName];
  if (drop) { if (now - demoLast > 60000 / 124 / 2) { demoLast = now; demoCol = P ? P[Math.floor(Math.random() * P.length)] : hsv(Math.random(), 1, 1); } color.rgb = demoCol || [255, 0, 80]; color.dim = 55 + 45 * pulse; }
  else { demoHue = (demoHue + .0008 + (Math.floor(t * bps) !== Math.floor((t - .02) * bps) && Math.floor(t * bps) % 4 === 0 ? .06 : 0)) % 1; color.rgb = pal(demoHue).map(Math.round); color.dim = blackout ? 0 : 18 + 82 * Math.min(1, lvl * .4 + pulse * .6); }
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
