#!/usr/bin/env node
// Talks to tvfix.js on the TV through the gateway's debug channel (gateway started with
// TVFIX_DEBUG=1). Node, no dependencies.
//
//   node scripts/tv-dbg.js eval <site> '<js>'          run js in the page, print its JSON value
//   node scripts/tv-dbg.js tail <site>                 stream reports (keys, errors, eval results)
//   node scripts/tv-dbg.js snapshot <site> <out.png>   render the page's HTML on this computer
//
// site: filimo, sheyda or namava. Gateway addresses come from env, else config.local.sh: GATEWAY (Filimo)
// and optional GATEWAY_SHEYDA and GATEWAY_NAMAVA overrides.
// snapshot is approximate (no video plane, no TV overscan) and needs the agent-browser CLI.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const { conf } = require('./config');
const { gatewayFor } = require('./gateways');

/** @typedef {{ seq: number, id?: string, ok?: boolean, value?: string, error?: string }} Report */
/** @typedef {{ html: string, url: string, innerWidth: number, innerHeight: number, devicePixelRatio?: number }} Snapshot */

/** @param {string} site */
function gatewayAddress(site) {
  const filimo = conf('GATEWAY');
  if (!filimo) throw new Error('set GATEWAY (env or config.local.sh)');
  return gatewayFor(site, filimo, conf('GATEWAY_SHEYDA'), conf('GATEWAY_NAMAVA')).replace(/\/$/, '');
}

/** @param {string} base @param {string} pathAndQuery @param {object} [body] @returns {Promise<unknown>} */
async function api(base, pathAndQuery, body) {
  const res = await fetch(
    base + pathAndQuery,
    body === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }
  );
  if (res.status === 404) throw new Error(`${base}${pathAndQuery}: 404 (is the gateway running with TVFIX_DEBUG=1?)`);
  if (!res.ok) throw new Error(`${base}${pathAndQuery}: HTTP ${res.status}`);
  return res.json();
}

/** @param {number} ms */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Queues js for the page and waits up to 10 s for the report with the same id.
/** @param {string} base @param {string} js */
async function evaluate(base, js) {
  const id = `cli-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await api(base, '/__dbg/cmd', { id, js });
  let since = 0;
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    for (const r of await reportsSince(base, since)) {
      since = Math.max(since, r.seq);
      if (r.id === id) return r;
    }
    await sleep(300);
  }
  throw new Error('no answer within 10 s (is the app open on a gateway page?)');
}

/** @param {string} base @param {number} since */
async function reportsSince(base, since) {
  return /** @type {Report[]} */ (await api(base, `/__dbg/reports?since=${since}`));
}

/** @param {string} base */
async function tail(base) {
  let since = 0;
  for (;;) {
    for (const r of await reportsSince(base, since)) {
      since = Math.max(since, r.seq);
      console.log(JSON.stringify(r));
    }
    await sleep(1000);
  }
}

/** @param {string} base @param {string} out */
async function snapshot(base, out) {
  const r = await evaluate(base, 'snapshot');
  if (!r.ok) throw new Error(r.error);
  /** @type {Snapshot} */
  const snap = JSON.parse(String(r.value));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-dbg-'));
  const html = path.join(dir, 'snapshot.html');
  /** @type {(m: string) => string} */
  const addBase = (m) => `${m}<base href="${base}/">`;
  const withBase = snap.html.replace(/<head(\s[^>]*)?>/i, addBase);
  fs.writeFileSync(html, withBase);
  const abs = path.resolve(out);
  /** @param {string[]} args */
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
  const base = gatewayAddress(site);
  if (cmd === 'eval') {
    if (!arg) throw new Error(usage);
    const r = await evaluate(base, arg);
    if (!r.ok) {
      console.error(r.error);
      process.exit(1);
    }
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

main().catch((/** @type {Error} */ e) => {
  console.error(e.message);
  process.exit(1);
});
