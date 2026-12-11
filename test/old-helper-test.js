/* Does the shipped page's fallback work against the OLD helper (v1.1.0, no /api/probe)?
   Starts the old helper, puts a fake WiZ bulb on the network, then replays exactly the two
   requests the page makes: POST /api/probe (which the old helper does not have) and
   GET /api/discover (the fallback). Checks the CORS headers the browser needs, too. */
'use strict';
const dgram = require('dgram');
const http = require('http');
const { spawn } = require('child_process');

const WIZ = 38899, PORT = 5902, ORIGIN = 'https://steptoes.vercel.app';
let pass = 0, fail = 0;
const ok = (n, c, d) => { if (c) { pass++; console.log('  PASS  ' + n + (d ? '  (' + d + ')' : '')); } else { fail++; console.log('  FAIL  ' + n + (d ? '  (' + d + ')' : '')); } };

const bulb = dgram.createSocket('udp4');
bulb.on('message', (msg, rinfo) => {
  try { const j = JSON.parse(msg.toString()); if (j.method === 'getPilot') bulb.send(JSON.stringify({ method: 'getPilot', result: { mac: 'aabbccddeeff' } }), rinfo.port, rinfo.address); } catch {}
});

function req(method, path, body, extra) {
  return new Promise((resolve, reject) => {
    const headers = { Origin: ORIGIN, ...(extra || {}) };
    if (body) { headers['Content-Type'] = 'text/plain;charset=UTF-8'; headers['Content-Length'] = Buffer.byteLength(body); }
    const r = http.request({ host: '127.0.0.1', port: PORT, path, method, headers }, res => {
      let s = ''; res.on('data', c => s += c); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: s }));
    });
    r.on('error', reject); if (body) r.write(body); r.end();
  });
}

(async () => {
  await new Promise(r => bulb.bind(WIZ, '0.0.0.0', r));
  const srv = spawn(process.execPath, ['/tmp/oldhelper/server.js'], { env: { ...process.env, PORT: String(PORT), NO_OPEN: '1' }, stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 1200));
  try {
    const ping = await req('GET', '/api/ping');
    ok('old helper answers ping', ping.status === 200 && ping.body.includes('1.1.0'), ping.body.slice(0, 60));

    const pre = await req('OPTIONS', '/api/probe', null, { 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Private-Network': 'true' });
    ok('preflight for the new endpoint is allowed', pre.status === 204 && pre.headers['access-control-allow-origin'] === ORIGIN, 'status ' + pre.status);
    ok('preflight allows private network', pre.headers['access-control-allow-private-network'] === 'true', String(pre.headers['access-control-allow-private-network']));

    const probe = await req('POST', '/api/probe', JSON.stringify({ ips: ['127.0.0.1'] }));
    ok('old helper has no /api/probe, so it answers 404', probe.status === 404, 'status ' + probe.status);
    ok('the 404 still carries CORS so the page can read it', probe.headers['access-control-allow-origin'] === ORIGIN, String(probe.headers['access-control-allow-origin']));

    const disc = await req('GET', '/api/discover');
    let ips = [];
    try { ips = JSON.parse(disc.body); } catch {}
    ok('fallback discover answers with the bulbs that replied', disc.status === 200 && Array.isArray(ips) && ips.length > 0, disc.body.slice(0, 80));
    ok('discover carries CORS', disc.headers['access-control-allow-origin'] === ORIGIN, String(disc.headers['access-control-allow-origin']));
  } finally {
    srv.kill(); try { bulb.close(); } catch {}
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
