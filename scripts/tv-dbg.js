#!/usr/bin/env node
// Talks to tvfix.js on the TV through the gateway's debug channel (gateway started with
// TVFIX_DEBUG=1). Node, no dependencies.
//
//   node scripts/tv-dbg.js eval <site> '<js>'          run js in the page, print its JSON value
//   node scripts/tv-dbg.js tail <site>                 stream reports (keys, errors, eval results)
//   node scripts/tv-dbg.js snapshot <site> <out.png>   render the page's HTML on this computer
//
// site: filimo or sheyda. Gateway addresses come from env, else config.local.sh: GATEWAY (Filimo)
// and GATEWAY_SHEYDA (default: GATEWAY's host on port 8091, as in scripts/gateways.sh).
// snapshot is approximate (no video plane, no TV overscan) and needs the agent-browser CLI.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

function config() {
  const file = path.join(ROOT, 'config.local.sh');
  const out = {};
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z_]+)=("([^"]*)"|'([^']*)'|(\S*))/);
      if (m) out[m[1]] = m[3] ?? m[4] ?? m[5];
    }
  }
  return out;
}

function gatewayFor(site) {
  const c = config();
  const filimo = process.env.GATEWAY || c.GATEWAY;
  if (!filimo) throw new Error('set GATEWAY (env or config.local.sh)');
  if (site === 'filimo') return filimo.replace(/\/$/, '');
  if (site !== 'sheyda') throw new Error(`unknown site: ${site} (filimo or sheyda)`);
  const sheyda = process.env.GATEWAY_SHEYDA || c.GATEWAY_SHEYDA || `${filimo.replace(/:[0-9]+\/?$/, '')}:8091`;
  return sheyda.replace(/\/$/, '');
}

async function api(base, pathAndQuery, body) {
  const res = await fetch(base + pathAndQuery, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  if (res.status === 404) throw new Error(`${base}${pathAndQuery}: 404 (is the gateway running with TVFIX_DEBUG=1?)`);
  if (!res.ok) throw new Error(`${base}${pathAndQuery}: HTTP ${res.status}`);
  return res.json();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Queues js for the page and waits up to 10 s for the report with the same id.
async function evaluate(base, js) {
  const id = `cli-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await api(base, '/__dbg/cmd', { id, js });
  let since = 0;
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const reports = await api(base, `/__dbg/reports?since=${since}`);
    for (const r of reports) {
      since = Math.max(since, r.seq);
      if (r.id === id) return r;
    }
    await sleep(300);
  }
  throw new Error('no answer within 10 s (is the app open on a gateway page?)');
}

async function tail(base) {
  let since = 0;
  for (;;) {
    for (const r of await api(base, `/__dbg/reports?since=${since}`)) {
      since = Math.max(since, r.seq);
      console.log(JSON.stringify(r));
    }
    await sleep(1000);
  }
}

async function snapshot(base, out) {
  const r = await evaluate(base, 'snapshot');
  if (!r.ok) throw new Error(r.error);
  const snap = JSON.parse(r.value);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-dbg-'));
  const html = path.join(dir, 'snapshot.html');
  const withBase = snap.html.replace(/<head(\s[^>]*)?>/i, (m) => `${m}<base href="${base}/">`);
  fs.writeFileSync(html, withBase);
  const abs = path.resolve(out);
  const ab = (...args) => execFileSync('agent-browser', ['--session', 'tv-dbg-snapshot', ...args], { stdio: 'inherit' });
  ab('set', 'viewport', String(snap.innerWidth), String(snap.innerHeight), String(snap.devicePixelRatio || 1));
  ab('open', 'file://' + html);
  ab('wait', '--load', 'networkidle');
  ab('screenshot', abs);
  console.log(`${abs} (${snap.innerWidth}x${snap.innerHeight}@${snap.devicePixelRatio}, ${snap.url})`);
}

async function main() {
  const [cmd, site, arg] = process.argv.slice(2);
  const usage = 'usage: tv-dbg.js eval <site> <js> | tail <site> | snapshot <site> <out.png>';
  if (!cmd || !site) throw new Error(usage);
  const base = gatewayFor(site);
  if (cmd === 'eval') {
    if (!arg) throw new Error(usage);
    const r = await evaluate(base, arg);
    if (!r.ok) { console.error(r.error); process.exit(1); }
    console.log(r.value);
  } else if (cmd === 'tail') {
    await tail(base);
  } else if (cmd === 'snapshot') {
    if (!arg) throw new Error(usage);
    await snapshot(base, arg);
  } else {
    throw new Error(usage);
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
