#!/usr/bin/env node
// Press real remote keys on the Samsung TV through its remote-control WebSocket (port 8002).
// Usage: node scripts/tv-key.js KEY_RETURN KEY_PLAY ...   (TV_IP and TV_TOKEN from env or config.local.sh)
// The first connection shows an Allow prompt on the TV; the token it returns is printed and must be
// saved as TV_TOKEN in config.local.sh. Needs Node 22+ (global WebSocket).
'use strict';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // the TV's certificate is self-signed
const fs = require('fs');
const path = require('path');

function conf(name) {
  if (process.env[name]) return process.env[name];
  try {
    const m = fs.readFileSync(path.join(__dirname, '..', 'config.local.sh'), 'utf8').match(new RegExp('^' + name + '=([^\\s#]+)', 'm'));
    return m ? m[1] : '';
  } catch {
    return '';
  }
}

const keys = process.argv.slice(2);
const ip = conf('TV_IP');
if (!ip) {
  console.error('set TV_IP');
  process.exit(2);
}
const token = conf('TV_TOKEN');
const name = Buffer.from('persian-vod-tv').toString('base64');
const url = `wss://${ip}:8002/api/v2/channels/samsung.remote.control?name=${name}` + (token ? `&token=${token}` : '');
const ws = new WebSocket(url);
const timer = setTimeout(() => {
  console.error('timeout: no ms.channel.connect (accept the Allow prompt on the TV?)');
  process.exit(1);
}, 90000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

ws.onmessage = async (m) => {
  const msg = JSON.parse(m.data);
  if (msg.event === 'ms.channel.connect') {
    clearTimeout(timer);
    const t = msg.data && msg.data.token;
    if (t && t !== token) console.log(`TV_TOKEN=${t}`);
    for (const k of keys) {
      ws.send(JSON.stringify({ method: 'ms.remote.control', params: { Cmd: 'Click', DataOfCmd: k, Option: 'false', TypeOfRemote: 'SendRemoteKey' } }));
      console.log('sent', k);
      await sleep(700);
    }
    ws.close();
  } else if (msg.event === 'ms.channel.unauthorized') {
    console.error('unauthorized: the TV refused (press Allow, or reset in Settings > General > External Device Manager)');
    process.exit(1);
  }
};
ws.onerror = (e) => {
  console.error('ws error', e.message || e);
  process.exit(1);
};
ws.onclose = () => {
  clearTimeout(timer);
};
