// Steptoes local server: serves the UI and relays color commands to smart lights on the LAN.
// Light brands are pluggable: each brand lives in brands/<id>.js implementing the adapter
// interface (see brands/wiz.js header). Today only WiZ is implemented; Hue/LIFX/Govee come next.
const http = require('http'), fs = require('fs'), path = require('path'), cp = require('child_process');
const START_PORT = +process.env.PORT || 5757, PUB = path.join(__dirname, 'public');
const brands = [require('./brands/wiz')];
const wiz = brands[0];
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const body = req => new Promise(r => { let d = ''; req.on('data', c => d += c); req.on('end', () => { try { r(JSON.parse(d || '{}')); } catch { r({}); } }); });
const ipOk = ip => /^\d{1,3}(\.\d{1,3}){3}$/.test(ip);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(+v || 0)));
// Origins allowed to control the lights: this computer, any *.vercel.app site, and anything in ALLOWED_ORIGINS (comma separated).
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
  if (url === '/api/ping') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ wizsync: true, version: '1.2.0', brands: brands.map(b => b.id), probe: true })); return; }
  // Round-trip check: which of these lights actually answer right now? A setPilot that goes out
  // over UDP proves nothing, so the UI only calls a lamp connected when it replies here.
  if (req.method === 'POST' && url === '/api/probe') {
    const b = await body(req); const ips = (b.ips || []).filter(ipOk);
    const out = await wiz.probe(ips);
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(out)); return;
  }
  if (req.method === 'POST' && url === '/api/set') {
    const b = await body(req); const ips = (b.ips || []).filter(ipOk);
    if (b.off) wiz.setOff(ips);
    else if (b.warm) wiz.setWarm(ips, { dimming: clamp(b.dimming || 60, 10, 100) });
    else if (Array.isArray(b.bulbs) && b.bulbs.length) b.bulbs.filter(x => x && ipOk(x.ip)).forEach(x => wiz.setColor([x.ip], { r: clamp(x.r, 0, 255), g: clamp(x.g, 0, 255), b: clamp(x.b, 0, 255), dimming: clamp(x.dimming, 10, 100) }));
    else wiz.setColor(ips, { r: clamp(b.r, 0, 255), g: clamp(b.g, 0, 255), b: clamp(b.b, 0, 255), dimming: clamp(b.dimming, 10, 100) });
    res.writeHead(204).end(); return;
  }
  if (req.method === 'GET' && url === '/api/discover') {
    const ips = await wiz.discover();
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(ips)); return;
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
