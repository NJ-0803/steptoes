// Steptoes local server: serves the UI and relays color commands to WiZ bulbs over UDP (port 38899).
const http = require('http'), dgram = require('dgram'), fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const START_PORT = +process.env.PORT || 5757, WIZ_PORT = 38899, PUB = path.join(__dirname, 'public');
const sock = dgram.createSocket('udp4');
sock.bind(() => sock.setBroadcast(true));
const found = new Map();
sock.on('message', (msg, rinfo) => {
  try { const j = JSON.parse(msg.toString()); if (j.result && (j.method === 'getPilot' || j.method === 'registration')) found.set(rinfo.address, j.result.mac || ''); } catch {}
});
sock.on('error', e => console.error('UDP error:', e.message));
const send = (ip, obj) => sock.send(Buffer.from(JSON.stringify(obj)), WIZ_PORT, ip);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const body = req => new Promise(r => { let d = ''; req.on('data', c => d += c); req.on('end', () => { try { r(JSON.parse(d || '{}')); } catch { r({}); } }); });
const ipOk = ip => /^\d{1,3}(\.\d{1,3}){3}$/.test(ip);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(+v || 0)));
// Origins allowed to control the bulbs: this computer, any *.vercel.app site, and anything in ALLOWED_ORIGINS (comma separated).
const extra = (process.env.ALLOWED_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean);
const originOk = o => !o || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o) || /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.vercel\.app$/.test(o) || extra.includes(o);
const server = http.createServer(async (req, res) => {
  const url = req.url.split('?')[0], origin = req.headers.origin;
  if (origin) {
    if (!originOk(origin)) { res.writeHead(403).end(); return; }
    res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
  if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
  if (url === '/api/ping') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"wizsync":true}'); return; }
  if (req.method === 'POST' && url === '/api/set') {
    const b = await body(req); const ips = (b.ips || []).filter(ipOk);
    let params;
    if (b.off) params = { state: false };
    else if (b.warm) params = { state: true, temp: 2700, dimming: clamp(b.dimming || 60, 10, 100) };
    else params = { state: true, r: clamp(b.r, 0, 255), g: clamp(b.g, 0, 255), b: clamp(b.b, 0, 255), dimming: clamp(b.dimming, 10, 100) };
    if (Array.isArray(b.bulbs) && !b.off && !b.warm) b.bulbs.filter(x => x && ipOk(x.ip)).forEach(x => send(x.ip, { id: 1, method: 'setPilot', params: { state: true, r: clamp(x.r, 0, 255), g: clamp(x.g, 0, 255), b: clamp(x.b, 0, 255), dimming: clamp(x.dimming, 10, 100) } }));
    else ips.forEach(ip => send(ip, { id: 1, method: 'setPilot', params }));
    res.writeHead(204).end(); return;
  }
  if (req.method === 'GET' && url === '/api/discover') {
    found.clear();
    const msg = { method: 'getPilot', params: {} };
    const bc = new Set(['255.255.255.255']);
    for (const l of Object.values(os.networkInterfaces())) for (const a of l) if (a.family === 'IPv4' && !a.internal) { const ip = a.address.split('.'), m = a.netmask.split('.'); bc.add(ip.map((x, i) => (x | (~m[i] & 255)) & 255).join('.')); }
    bc.forEach(ip => send(ip, msg)); setTimeout(() => bc.forEach(ip => send(ip, msg)), 700);
    setTimeout(() => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify([...found.keys()].sort())); }, 1800);
    return;
  }
  const f = path.join(PUB, url === '/' ? 'index.html' : path.normalize(url).replace(/^(\.\.[\/\\])+/, ''));
  if (!f.startsWith(PUB)) { res.writeHead(403).end(); return; }
  fs.readFile(f, (e, d) => { if (e) { res.writeHead(404).end('Not found'); } else { res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); res.end(d); } });
});
function listen(port) {
  server.once('error', e => { if (e.code === 'EADDRINUSE' && port < START_PORT + 20) listen(port + 1); else console.error(e.message); });
  server.listen(port, '127.0.0.1', () => {
    const u = `http://127.0.0.1:${port}`; // 127.0.0.1 (not localhost) so Spotify login can redirect back here
    console.log(`\n  Steptoes is running at ${u}\n  Keep this window open while you use it. Press Ctrl+C to quit.\n`);
    if (!process.env.NO_OPEN) { try {
      if (process.platform === 'darwin') cp.exec(`open ${u}`); else if (process.platform === 'win32') cp.exec(`start "" ${u}`); else cp.exec(`xdg-open ${u}`);
    } catch {} }
  });
}
listen(START_PORT);
