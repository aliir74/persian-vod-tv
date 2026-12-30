#!/usr/bin/env node
// Run an app in desktop Chrome the way the TV runs it, to test before installing on the TV.
// Usage: node scripts/local.js <filimo|sheyda|namava> [--fresh] [--seed-login] [--gateway-tvfix] [--port N]
//   It serves the app's launcher page locally, opens it in a 1920x1080 Chrome window with a TV user
//   agent, and follows it to the gateway, so Back on the site's home exits through the launcher.
//   The page gets this checkout's gateway/tvfix.js, not the gateway's copy (--gateway-tvfix for that).
//   Keys: Esc or Backspace = Back, Space = Play/Pause, [ = Play, ] = Pause, s = Stop,
//         , = Rewind, . = Fast forward. Arrows and Enter are the remote's own keys.
//   Each app keeps its own Chrome profile in ~/.persian-vod-tv-local/<app>, so a login stays.
//   On a new profile Filimo's login is copied from ~/.persian-vod-tv-backup (made by tv-open.sh).
//   Sheyda's only with --seed-login: its tokens may rotate and sign the TV out.
//   --fresh deletes the profile first. Chrome's DevTools port stays open (filimo 9333, sheyda 9334, namava 9335),
//   so `TV_DEBUG=127.0.0.1:9333 node scripts/tv-cdp.js shot x.png|key 10009|eval ...` works here too.
// Settings from env or config.local.sh: GATEWAY, GATEWAY_SHEYDA, GATEWAY_NAMAVA, TV_UA, CHROME. Needs Node 22+.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { conf } = require('./config');
const { gatewayFor } = require('./gateways');
const { appPage } = require('./tv-cdp');

const ROOT = path.join(__dirname, '..');

// Mac keyboard key -> Samsung remote key the TV sends (keyCode and the KeyboardEvent.key name).
const KEYMAP = {
  Escape: 10009,
  Backspace: 10009,
  ' ': 10252,
  '[': 415,
  ']': 19,
  s: 413,
  ',': 412,
  '.': 417,
};
/** @type {Record<number, string | undefined>} */
const KEY_NAMES = {
  10009: 'XF86Back',
  10252: 'MediaPlayPause',
  415: 'MediaPlay',
  19: 'MediaPause',
  413: 'MediaStop',
  412: 'MediaRewind',
  417: 'MediaFastForward',
};
const DEFAULT_UA = 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 10.0) AppleWebKit/537.36 (KHTML, like Gecko) ' + '130.0.6723.58/10.0 TV Safari/537.36';

// The page script that turns Mac keys into remote keys. A remapped key is swallowed before any site
// listener sees it; Node then presses the remote key through DevTools, so the site gets a trusted
// event with the TV's keyCode. Keys typed into a text field stay as they are (Escape still = Back).
// installBridge runs in the page, from its source text, so it can use nothing from this file.
/** @param {Record<string, number>} map @param {string} binding */
function installBridge(map, binding) {
  if (window.__tvBridge) return;
  window.__tvBridge = true;
  var report = /** @type {Record<string, (code: string) => void>} */ (/** @type {unknown} */ (window))[binding];
  /** @param {EventTarget | null} target */
  function editable(target) {
    var el = /** @type {HTMLElement | null} */ (target);
    return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
  }
  /** @param {KeyboardEvent} e */
  function code(e) {
    if (!e.isTrusted || e.metaKey || e.ctrlKey || e.altKey || !(e.key in map)) return 0;
    if (e.key !== 'Escape' && editable(e.target)) return 0;
    return map[e.key];
  }
  window.addEventListener(
    'keydown',
    function (e) {
      var c = code(e);
      if (!c) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) report(String(c));
    },
    true
  );
  window.addEventListener(
    'keyup',
    function (e) {
      if (code(e)) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    true
  );
}

function bridgeScript() {
  return `(${installBridge})(${JSON.stringify(KEYMAP)}, "__tvRemote");`;
}

// The TV's `tizen` object exists only on the app's own page (the launcher), never on gateway pages.
// Locally the launcher gets a stand-in whose exit() shows that the app would have closed.
const TIZEN_SHIM =
  '<script>window.tizen = { tvinputdevice: { registerKey: function () {} },' +
  ' application: { getCurrentApplication: function () { return { exit: function () {' +
  ' window.__appExited = true; document.title = "exited";' +
  ' document.body.innerHTML = "<div dir=\\"ltr\\"><h1>App exited</h1><p>Back on the home screen closes the app on the TV.</p></div>";' +
  ' } }; } } };</script>';

/** @param {string} indexHtml @param {string} gateway */
function launcherHtml(indexHtml, gateway) {
  return indexHtml.replace(/__GATEWAY__/g, gateway).replace('<script src="launcher.js">', TIZEN_SHIM + '\n<script src="launcher.js">');
}

// Backups are localStorage as an object, or that object JSON-encoded once more (tv-open.sh output).
/** @param {string} text @returns {Record<string, string>} */
function parseStorage(text) {
  /** @type {unknown} */
  let v = JSON.parse(text);
  if (typeof v === 'string') v = JSON.parse(v);
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not a localStorage object');
  return /** @type {Record<string, string>} */ (v);
}

// Runs on every page before the site's scripts; fills an empty localStorage on the gateway origin once.
/** @param {string} origin @param {Record<string, string>} items */
function seedStorage(origin, items) {
  if (location.origin !== origin) return;
  try {
    if (localStorage.length) return;
    Object.keys(items).forEach(function (k) {
      localStorage.setItem(k, items[k]);
    });
  } catch {
    /* storage blocked */
  }
}

/** @param {string} origin @param {Record<string, string>} items */
function seedScript(origin, items) {
  return `(${seedStorage})(${JSON.stringify(origin)}, ${JSON.stringify(items)});`;
}

/** @type {Record<string, number | undefined>} */
const PORTS = { filimo: 9333, sheyda: 9334, namava: 9335 };

/** @param {string[]} argv */
function parseArgs(argv) {
  const o = { app: '', fresh: false, seedLogin: false, gatewayTvfix: false, port: 0 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--fresh') o.fresh = true;
    else if (a === '--seed-login') o.seedLogin = true;
    else if (a === '--gateway-tvfix') o.gatewayTvfix = true;
    else if (a === '--port') o.port = Number(argv[++i]);
    else if (!a.startsWith('-') && !o.app) o.app = a;
    else throw new Error('unknown argument: ' + a);
  }
  // One Chrome per app, each on its own port, so two apps never share a window or a profile.
  if (!o.port) o.port = PORTS[o.app] || 9333;
  return o;
}

module.exports = { KEYMAP, KEY_NAMES, gatewayFor, installBridge, bridgeScript, launcherHtml, parseStorage, seedStorage, seedScript, parseArgs };

// ---- running it ----

/** @typedef {{ name: string, payload: string }} BindingCall */
/** @typedef {{ requestId: string, request: { url: string } }} PausedRequest */
// Only the two events this harness listens to.
/** @typedef {{ 'Runtime.bindingCalled'?: (event: BindingCall) => void, 'Fetch.requestPaused'?: (event: PausedRequest) => void }} Handlers */
// One cookie as DevTools (tv-open.sh) saved it.
/** @typedef {{ name: string, value: string, domain: string, path: string, secure: boolean, httpOnly: boolean, session?: boolean, expires?: number }} Cookie */

/** @param {number} ms */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** @param {unknown} e */
const messageOf = (e) => /** @type {Error} */ (e).message;

/** @param {string} url @returns {Promise<unknown>} */
async function getJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(2000) });
  return r.json();
}

/** @param {string} app @param {string} gateway @returns {Promise<http.Server>} */
function serveLauncher(app, gateway) {
  /** @type {Record<string, [type: string, body: string] | undefined>} */
  const files = {
    '/index.html': ['text/html; charset=utf-8', launcherHtml(fs.readFileSync(path.join(ROOT, 'apps', app, 'index.html'), 'utf8'), gateway)],
    '/launcher.js': ['application/javascript; charset=utf-8', fs.readFileSync(path.join(ROOT, 'apps', 'launcher.js'), 'utf8')],
  };
  const server = http.createServer((req, res) => {
    const f = files[String(req.url).split('?')[0]];
    if (!f) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, { 'content-type': f[0], 'cache-control': 'no-store' });
    res.end(f[1]);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/** @param {string} wsUrl */
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  /** @type {Map<number, { resolve(result: unknown): void, reject(err: Error): void, method: string }>} */
  const waiting = new Map();
  /** @type {Handlers} */
  const handlers = {};
  ws.onmessage = (/** @type {MessageEvent<string>} */ m) => {
    /** @type {{ id?: number, error?: { message: string }, result?: unknown } & ({ method: 'Runtime.bindingCalled', params: BindingCall } | { method: 'Fetch.requestPaused', params: PausedRequest } | { method?: undefined })} */
    const msg = JSON.parse(m.data);
    const id = msg.id || 0;
    const call = waiting.get(id);
    if (call) {
      waiting.delete(id);
      if (msg.error) call.reject(new Error(call.method + ': ' + msg.error.message));
      else call.resolve(msg.result);
    } else if (msg.method === 'Runtime.bindingCalled') handlers[msg.method]?.(msg.params);
    else if (msg.method === 'Fetch.requestPaused') handlers[msg.method]?.(msg.params);
  };
  /** @param {string} method @param {object} [params] @returns {Promise<unknown>} */
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const n = ++id;
      waiting.set(n, { resolve, reject, method });
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  /** @type {Promise<unknown>} */
  const ready = new Promise((r, j) => {
    ws.onopen = r;
    ws.onerror = () => j(new Error('cannot connect to ' + wsUrl));
  });
  return { ws, send, handlers, ready };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.app || !fs.existsSync(path.join(ROOT, 'apps', opts.app, 'index.html'))) {
    throw new Error('usage: node scripts/local.js <filimo|sheyda|namava> [--fresh] [--seed-login] [--gateway-tvfix] [--port N]');
  }
  const app = opts.app;
  const gwBase = conf('GATEWAY');
  if (!gwBase) throw new Error('set GATEWAY (env or config.local.sh), e.g. http://192.168.0.10:8090');
  const gateway = gatewayFor(app, gwBase, conf('GATEWAY_SHEYDA'), conf('GATEWAY_NAMAVA')).replace(/\/$/, '');
  const health = await fetch(gateway + '/__health', { signal: AbortSignal.timeout(5000) }).then(
    (r) => r.status,
    () => 0
  );
  if (health !== 200) throw new Error('gateway not answering at ' + gateway + '/__health (is gateway/server.js running?)');

  const profile = path.join(os.homedir(), '.persian-vod-tv-local', app);
  if (opts.fresh) fs.rmSync(profile, { recursive: true, force: true });
  const isNew = !fs.existsSync(profile);
  fs.mkdirSync(profile, { recursive: true, mode: 0o700 });

  const debug = `http://127.0.0.1:${opts.port}`;
  let reused = true;
  try {
    await getJson(debug + '/json/version');
  } catch {
    reused = false;
  }
  if (!reused) {
    const chrome = conf('CHROME') || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    const child = spawn(
      chrome,
      [
        `--user-data-dir=${profile}`,
        `--remote-debugging-port=${opts.port}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--window-size=1920,1080',
        '--autoplay-policy=no-user-gesture-required',
        '--app=about:blank',
      ],
      { stdio: 'ignore', detached: true }
    );
    child.unref();
    for (let i = 0; i < 50; i++) {
      await sleep(200);
      try {
        await getJson(debug + '/json/version');
        break;
      } catch {
        if (i === 49) throw new Error('Chrome did not open its DevTools port ' + opts.port);
      }
    }
  } else {
    console.log(`Chrome is already open on port ${opts.port}: reloading the app in it.`);
  }
  const pages = /** @type {import('./tv-cdp').Tab[]} */ (await getJson(debug + '/json'));
  const page = appPage(pages) || pages.find((p) => p.type === 'page' && p.url === 'chrome://newtab/');
  if (!page || !page.webSocketDebuggerUrl) throw new Error('no Chrome page on port ' + opts.port);

  const c = cdp(page.webSocketDebuggerUrl);
  await c.ready;
  const { send, handlers } = c;

  // A TV-sized screen and the TV's user agent.
  await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await send('Network.enable');
  await send('Network.setUserAgentOverride', { userAgent: conf('TV_UA') || DEFAULT_UA });

  // Remote keys.
  await send('Runtime.enable');
  await send('Runtime.addBinding', { name: '__tvRemote' });
  handlers['Runtime.bindingCalled'] = async ({ name, payload }) => {
    if (name !== '__tvRemote') return;
    const code = Number(payload);
    const key = KEY_NAMES[code] || '';
    try {
      for (const type of ['rawKeyDown', 'keyUp']) {
        await send('Input.dispatchKeyEvent', { type, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, key, code: key });
      }
      console.log('remote:', key || code);
    } catch (e) {
      console.error('key failed:', messageOf(e));
    }
  };
  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: bridgeScript() });

  // The TV's saved login, on a new profile only.
  const backup = path.join(os.homedir(), '.persian-vod-tv-backup');
  if (isNew && (app === 'filimo' || opts.seedLogin)) {
    const lsFile = path.join(backup, `${app}-ls.json`);
    if (fs.existsSync(lsFile)) {
      await send('Page.addScriptToEvaluateOnNewDocument', { source: seedScript(new URL(gateway).origin, parseStorage(fs.readFileSync(lsFile, 'utf8'))) });
      console.log('login: copying', lsFile);
    }
    const ckFile = path.join(backup, `${app}-cookies.json`);
    if (fs.existsSync(ckFile)) {
      /** @type {Cookie[] | { cookies?: Cookie[] }} */
      const raw = JSON.parse(fs.readFileSync(ckFile, 'utf8'));
      const cookies = (Array.isArray(raw) ? raw : raw.cookies || []).map((k) => ({
        name: k.name,
        value: k.value,
        domain: k.domain,
        path: k.path,
        secure: k.secure,
        httpOnly: k.httpOnly,
        ...(k.session || !k.expires || k.expires < 0 ? {} : { expires: k.expires }),
      }));
      if (cookies.length) await send('Network.setCookies', { cookies });
    }
  }

  // Local tvfix, and CORS for the launcher's gateway check (the TV app's own origin needs none).
  const patterns = [{ urlPattern: '*/__health' }];
  if (!opts.gatewayTvfix) patterns.push({ urlPattern: '*/__tvfix.js' });
  await send('Fetch.enable', { patterns });
  let launching = true;
  handlers['Fetch.requestPaused'] = async ({ requestId, request }) => {
    const url = new URL(request.url);
    /** @param {number} status @param {string} type @param {string} body */
    const fulfill = (status, type, body) =>
      send('Fetch.fulfillRequest', {
        requestId,
        responseCode: status,
        responseHeaders: [
          { name: 'content-type', value: type },
          { name: 'access-control-allow-origin', value: '*' },
          { name: 'cache-control', value: 'no-cache' },
        ],
        body: Buffer.from(body).toString('base64'),
      });
    try {
      if (url.pathname === '/__tvfix.js') {
        await fulfill(200, 'application/javascript; charset=utf-8', fs.readFileSync(path.join(ROOT, 'gateway', 'tvfix.js'), 'utf8'));
      } else if (url.pathname === '/__health') {
        // The launcher is committed and still waiting for this response. Reset here so
        // a fast gateway cannot become the first history entry and lose Back-to-exit.
        if (launching) {
          launching = false;
          await send('Page.resetNavigationHistory').catch(() => {});
        }
        const r = await fetch(request.url, { signal: AbortSignal.timeout(5000) }).catch(() => null);
        await fulfill(r ? r.status : 502, 'text/plain', r ? await r.text() : 'gateway down');
      } else {
        await send('Fetch.continueRequest', { requestId });
      }
    } catch (e) {
      console.error('intercept failed:', messageOf(e));
    }
  };

  const server = await serveLauncher(app, gateway);
  const launcher = `http://127.0.0.1:${/** @type {import('net').AddressInfo} */ (server.address()).port}/index.html`;
  await send('Page.navigate', { url: launcher });

  console.log(`${app} via ${gateway}${opts.gatewayTvfix ? '' : ' (tvfix from this checkout)'}`);
  console.log('keys: Esc/Backspace Back · Space Play/Pause · [ Play · ] Pause · s Stop · , Rewind · . Fast forward');
  console.log(`automation: TV_DEBUG=127.0.0.1:${opts.port} node scripts/tv-cdp.js shot x.png`);
  console.log('close the Chrome window (or Ctrl+C) to stop');
  const stop = () => {
    server.close();
    process.exit(0);
  };
  c.ws.onclose = stop;
  process.on('SIGINT', stop);
}

if (require.main === module)
  main().catch((/** @type {Error} */ e) => {
    console.error(e.message);
    process.exit(1);
  });
