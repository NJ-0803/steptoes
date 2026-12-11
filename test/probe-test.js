/* Checks the helper's lamp probe against a fake WiZ bulb: the one that answers must read true,
   the one that does not must read false. Exercises the real server.js and brands/wiz.js. */
'use strict';
const dgram = require('dgram');
const http = require('http');
const { spawn } = require('child_process');
const path = require('path');

const WIZ = 38899, PORT = 5901;
let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) { pass++; console.log('  PASS  ' + name + (detail ? '  (' + detail + ')' : '')); } else { fail++; console.log('  FAIL  ' + name + (detail ? '  (' + detail + ')' : '')); } };

const bulb = dgram.createSocket('udp4');
bulb.on('message', (msg, rinfo) => {
  try {
    const j = JSON.parse(msg.toString());
    if (j.method === 'getPilot') bulb.send(JSON.stringify({ method: 'getPilot', result: { mac: 'aabbccddeeff', state: true } }), rinfo.port, rinfo.address);
  } catch {}
});

const post = (p, body) => new Promise((resolve, reject) => {
  const data = JSON.stringify(body);
  const req = http.request({ host: '127.0.0.1', port: PORT, path: p, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, res => {
    let s = ''; res.on('data', c => s += c); res.on('end', () => { try { resolve({ status: res.statusCode, json: JSON.parse(s) }); } catch { resolve({ status: res.statusCode, text: s }); } });
  });
  req.on('error', reject); req.end(data);
});
const get = p => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port: PORT, path: p }, res => { let s = ''; res.on('data', c => s += c); res.on('end', () => { try { resolve({ status: res.statusCode, json: JSON.parse(s) }); } catch { resolve({ status: res.statusCode, text: s }); } }); }).on('error', reject);
});

(async () => {
  await new Promise(r => bulb.bind(WIZ, '127.0.0.1', r));
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: String(PORT), NO_OPEN: '1' }, stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 1200));
  try {
    const ping = await get('/api/ping');
    ok('ping advertises the probe endpoint', ping.json && ping.json.probe === true, JSON.stringify(ping.json));

    const r = await post('/api/probe', { ips: ['127.0.0.1', '127.0.0.2'] });
    ok('probe answers 200', r.status === 200);
    ok('a bulb that replies reads true', r.json && r.json['127.0.0.1'] === true, JSON.stringify(r.json));
    ok('a bulb that stays silent reads false', r.json && r.json['127.0.0.2'] === false, JSON.stringify(r.json));

    bulb.close();
    await new Promise(res => setTimeout(res, 200));
    const r2 = await post('/api/probe', { ips: ['127.0.0.1'] });
    ok('the same bulb reads false once it stops answering', r2.json && r2.json['127.0.0.1'] === false, JSON.stringify(r2.json));
  } finally {
    srv.kill();
    try { bulb.close(); } catch {}
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
