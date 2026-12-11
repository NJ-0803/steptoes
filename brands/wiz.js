// WiZ brand adapter. Speaks UDP JSON to bulbs on the LAN (port 38899).
// Brand adapter interface (all brands implement this):
//   id: string
//   name: string
//   discover(): Promise<string[]>        -> device identifiers reachable on the network (IPs for WiZ)
//   setColor(targets, {r,g,b,dimming})   -> targets: array of identifiers
//   setWarm(targets, {dimming})
//   setOff(targets)
// Future brands (Hue, LIFX, Govee) plug in as sibling modules and are added to the registry in server.js.
const dgram = require('dgram'), os = require('os');
const WIZ_PORT = 38899;
const sock = dgram.createSocket('udp4');
sock.bind(() => sock.setBroadcast(true));
const found = new Map();
sock.on('message', (msg, rinfo) => {
  try { const j = JSON.parse(msg.toString()); if (j.result && (j.method === 'getPilot' || j.method === 'registration')) found.set(rinfo.address, j.result.mac || ''); } catch {}
});
sock.on('error', e => console.error('UDP error:', e.message));
const send = (ip, obj) => sock.send(Buffer.from(JSON.stringify(obj)), WIZ_PORT, ip);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(+v || 0)));

module.exports = {
  id: 'wiz',
  name: 'WiZ',
  discover() {
    return new Promise(resolve => {
      found.clear();
      const msg = { method: 'getPilot', params: {} };
      const bc = new Set(['255.255.255.255']);
      for (const l of Object.values(os.networkInterfaces())) for (const a of l) if (a.family === 'IPv4' && !a.internal) { const ip = a.address.split('.'), m = a.netmask.split('.'); bc.add(ip.map((x, i) => (x | (~m[i] & 255)) & 255).join('.')); }
      bc.forEach(ip => send(ip, msg)); setTimeout(() => bc.forEach(ip => send(ip, msg)), 700);
      setTimeout(() => resolve([...found.keys()].sort()), 1800);
    });
  },
  // Ask each light directly and wait for the reply: { ip: true|false }.
  // WiZ answers getPilot, so a light that is off the network or blocked stays false.
  probe(ips) {
    return new Promise(resolve => {
      const out = {};
      ips.forEach(ip => { out[ip] = false; });
      if (!ips.length) { resolve(out); return; }
      const onMsg = (msg, rinfo) => {
        try { const j = JSON.parse(msg.toString()); if (j && j.result && rinfo.address in out) out[rinfo.address] = true; } catch {}
      };
      sock.on('message', onMsg);
      const ask = () => ips.forEach(ip => send(ip, { method: 'getPilot', params: {} }));
      ask(); setTimeout(ask, 350);
      setTimeout(() => { sock.removeListener('message', onMsg); resolve(out); }, 900);
    });
  },
  setColor(targets, c) {
    targets.forEach(ip => send(ip, { id: 1, method: 'setPilot', params: { state: true, r: clamp(c.r, 0, 255), g: clamp(c.g, 0, 255), b: clamp(c.b, 0, 255), dimming: clamp(c.dimming, 10, 100) } }));
  },
  setWarm(targets, c) {
    targets.forEach(ip => send(ip, { id: 1, method: 'setPilot', params: { state: true, temp: 2700, dimming: clamp(c.dimming || 60, 10, 100) } }));
  },
  setOff(targets) {
    targets.forEach(ip => send(ip, { id: 1, method: 'setPilot', params: { state: false } }));
  },
};
