// Runs scripts/local.js itself: against a scripted DevTools server, and with a fake Chrome program.
// Nothing here opens a browser, and the home folder is a temporary one.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { test, after } = require('node:test');
const { devtools } = require('../test-support/devtools');
const { ROOT, listen, run, start, tempDir } = require('../test-support/run');

/** @typedef {import('../test-support/devtools').Command} Command */

const gatewayServer = http.createServer((req, res) => {
  if (req.url === '/broken') return req.socket.destroy();
  res.end('ok');
});
const gateway = listen(gatewayServer).then((port) => `http://127.0.0.1:${port}`);
after(() => gatewayServer.close());

/** @param {Command} command */
const fulfilled = (command) => {
  const p = /** @type {{ requestId: string, responseCode: number, body: string }} */ (command.params);
  return { id: p.requestId, status: p.responseCode, body: Buffer.from(p.body, 'base64').toString() };
};

// Starts local.js against a scripted Chrome and waits until the app is open.
/** @param {string[]} args @param {{ home?: string, reply?: (c: Command) => import('../test-support/devtools').Answer }} [options] */
async function open(args, { home = tempDir('tv-home-'), reply } = {}) {
  const chrome = await devtools({ reply });
  const url = await gateway;
  const env = { HOME: home, GATEWAY: url, GATEWAY_SHEYDA: url, GATEWAY_NAMAVA: url + '/' };
  const script = start('scripts/local.js', [...args, '--port', String(chrome.port)], env);
  await script.printed('to stop');
  /** @param {string} method */
  const sent = (method) => chrome.commands.filter((c) => c.method === method).map((c) => c.params);
  /** @param {string} requestId @param {string} address */
  const pause = async (requestId, address) => {
    chrome.send({ method: 'Fetch.requestPaused', params: { requestId, request: { url: address } } });
    return chrome.command((c) => c.params.requestId === requestId);
  };
  const quit = async () => {
    chrome.hangUp();
    const end = await script.done;
    chrome.close();
    return end;
  };
  return { chrome, url, home, script, sent, pause, quit };
}

test('opens the launcher as a TV and serves its files', async () => {
  const app = await open(['filimo']);
  assert.deepEqual(app.sent('Emulation.setDeviceMetricsOverride'), [{ width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }]);
  assert.match(String(app.sent('Network.setUserAgentOverride')[0].userAgent), /SMART-TV; LINUX; Tizen/);
  const launcher = String(app.sent('Page.navigate')[0].url);
  const page = await fetch(launcher);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.ok(html.includes(app.url) && !html.includes('__GATEWAY__'));
  assert.equal(await (await fetch(new URL('/launcher.js', launcher))).text(), fs.readFileSync(path.join(ROOT, 'apps/launcher.js'), 'utf8'));
  assert.equal((await fetch(new URL('/other', launcher))).status, 404);
  assert.ok(fs.existsSync(path.join(app.home, '.persian-vod-tv-local/filimo')), 'the profile is kept per app');
  const end = await app.quit();
  assert.equal(end.status, 0);
  assert.match(end.stdout, /already open on port/);
  assert.match(end.stdout, /tvfix from this checkout/);
});

test('answers the page with the local tvfix and the real gateway health', async () => {
  const app = await open(['namava'], {
    reply: ({ method, params }) => (method === 'Page.resetNavigationHistory' || params.requestId === 'gone' ? { error: { message: 'no' } } : { result: {} }),
  });
  const tvfix = fulfilled(await app.pause('fix', app.url + '/__tvfix.js?v=1'));
  assert.deepEqual([tvfix.status, tvfix.body], [200, fs.readFileSync(path.join(ROOT, 'gateway/tvfix.js'), 'utf8')]);
  const up = fulfilled(await app.pause('up', app.url + '/__health'));
  assert.deepEqual([up.status, up.body], [200, 'ok']);
  const down = fulfilled(await app.pause('down', 'http://127.0.0.1:1/__health'));
  assert.deepEqual([down.status, down.body], [502, 'gateway down']);
  assert.equal(app.sent('Page.resetNavigationHistory').length, 1, 'history is reset for the launch only');
  assert.equal((await app.pause('other', app.url + '/x')).method, 'Fetch.continueRequest');
  await app.pause('gone', app.url + '/x');
  const end = await app.quit();
  assert.match(end.stderr, /intercept failed: Fetch\.continueRequest: no/);
});

test('presses the remote key the page asks for', async () => {
  const app = await open(['sheyda', '--gateway-tvfix'], {
    reply: ({ params }) => (params.windowsVirtualKeyCode === 19 ? { error: { message: 'no' } } : { result: {} }),
  });
  assert.deepEqual(app.sent('Fetch.enable'), [{ patterns: [{ urlPattern: '*/__health' }] }], "the gateway's own tvfix is left alone");
  /** @param {string} name @param {string} payload */
  const ask = (name, payload) => app.chrome.send({ method: 'Runtime.bindingCalled', params: { name, payload } });
  app.chrome.send({ method: 'Page.loadEventFired', params: {} });
  ask('somethingElse', '10009');
  ask('__tvRemote', '10009');
  await app.script.printed('remote: XF86Back');
  ask('__tvRemote', '19');
  ask('__tvRemote', '999');
  await app.script.printed('remote: 999');
  const keys = app.sent('Input.dispatchKeyEvent').map((k) => [k.type, k.windowsVirtualKeyCode, k.key]);
  assert.deepEqual(keys.slice(0, 2), [
    ['rawKeyDown', 10009, 'XF86Back'],
    ['keyUp', 10009, 'XF86Back'],
  ]);
  assert.match((await app.quit()).stderr, /key failed: Input\.dispatchKeyEvent: no/);
});

const cookie = { name: 'a', value: '1', domain: '.x', path: '/', secure: true, httpOnly: false };
/** @param {string} home @param {string} app @param {unknown} storage @param {unknown} cookies */
function backup(home, app, storage, cookies) {
  const dir = path.join(home, '.persian-vod-tv-backup');
  fs.mkdirSync(dir, { recursive: true });
  if (storage) fs.writeFileSync(path.join(dir, `${app}-ls.json`), JSON.stringify(storage));
  if (cookies) fs.writeFileSync(path.join(dir, `${app}-cookies.json`), JSON.stringify(cookies));
}
/** @param {Awaited<ReturnType<typeof open>>} app */
const seeds = (app) => app.sent('Page.addScriptToEvaluateOnNewDocument').length - 1; // the first is the key bridge

test('a new Filimo profile gets the saved login, once', async () => {
  const home = tempDir('tv-home-');
  backup(home, 'filimo', { token: 'made-up' }, [
    { ...cookie, session: true, expires: 9 },
    { ...cookie, expires: 2000000000 },
    { ...cookie, expires: -1 },
    { ...cookie },
  ]);
  const first = await open(['filimo'], { home });
  assert.equal(seeds(first), 1);
  const [{ cookies }] = first.sent('Network.setCookies');
  assert.deepEqual(cookies, [cookie, { ...cookie, expires: 2000000000 }, cookie, cookie], 'only a lasting cookie keeps its end date');
  await first.quit();
  const again = await open(['filimo'], { home });
  assert.equal(seeds(again) + again.sent('Network.setCookies').length, 0, 'an existing profile keeps its own login');
  await again.quit();
  const profile = path.join(home, '.persian-vod-tv-local/filimo/old');
  fs.writeFileSync(profile, '');
  const fresh = await open(['filimo', '--fresh'], { home });
  assert.ok(!fs.existsSync(profile), '--fresh starts the profile over');
  assert.equal(seeds(fresh), 1);
  await fresh.quit();
});

test("Sheyda's login is copied only when asked for", async () => {
  const home = tempDir('tv-home-');
  backup(home, 'sheyda', null, { cookies: [cookie] });
  const plain = await open(['sheyda'], { home });
  assert.equal(plain.sent('Network.setCookies').length, 0);
  await plain.quit();
  const seeded = await open(['sheyda', '--fresh', '--seed-login'], { home });
  assert.deepEqual(seeded.sent('Network.setCookies'), [{ cookies: [cookie] }]);
  await seeded.quit();
  backup(home, 'sheyda', null, {});
  const empty = await open(['sheyda', '--fresh', '--seed-login'], { home });
  assert.equal(empty.sent('Network.setCookies').length, 0);
  await empty.quit();
});

test('starts Chrome with its own profile when none is open, and ends with it', async () => {
  const home = tempDir('tv-home-');
  const chrome = path.join(home, 'chrome');
  const args = path.join(home, 'args');
  fs.writeFileSync(chrome, `#!/bin/sh\nprintf '%s\\n' "$@" > "${args}"\nexec "${process.execPath}" "${path.join(ROOT, 'test-support/devtools.js')}" "$@"\n`, {
    mode: 0o755,
  });
  const spare = http.createServer();
  const port = await listen(spare); // a free port, given back for the fake Chrome
  await new Promise((resolve) => spare.close(resolve));
  const end = await run('scripts/local.js', ['filimo', '--port', String(port)], { HOME: home, GATEWAY: await gateway, CHROME: chrome });
  assert.deepEqual([end.status, end.stderr], [0, '']);
  const given = fs.readFileSync(args, 'utf8').split('\n');
  assert.ok(given.includes(`--user-data-dir=${path.join(home, '.persian-vod-tv-local/filimo')}`));
  assert.ok(given.includes(`--remote-debugging-port=${port}`));
});

test('opens the installed Chrome by default', async () => {
  const env = { HOME: tempDir('tv-home-'), GATEWAY: await gateway, TEST_NO_SPAWN: '1', TEST_SPEED: '20' };
  assert.equal((await run('scripts/local.js', ['filimo', '--port', '1'], env)).stdout, 'spawn /Applications/Google Chrome.app/Contents/MacOS/Google Chrome\n');
});

test('says what is wrong when it cannot start', async () => {
  const url = await gateway;
  const home = tempDir('tv-home-');
  /** @param {string[]} args @param {Record<string, string>} env @param {RegExp} message */
  const fails = async (args, env, message) => {
    const end = await run('scripts/local.js', args, { HOME: home, ...env });
    assert.equal(end.status, 1);
    assert.match(end.stderr, message);
  };
  await Promise.all([
    fails([], {}, /^usage: /),
    fails(['nope'], {}, /^usage: /),
    fails(['filimo'], {}, /^set GATEWAY/),
    fails(['filimo'], { GATEWAY: 'http://127.0.0.1:1' }, /gateway not answering/),
    fails(['filimo', '--port', '1'], { GATEWAY: url, CHROME: '/usr/bin/true', TEST_SPEED: '20' }, /did not open its DevTools port 1/),
  ]);
  for (const [tabs, message] of /** @type {const} */ ([
    [[], /no Chrome page on port/],
    [[{ type: 'page', url: 'chrome://newtab/' }], /no Chrome page on port/],
    [[{ type: 'page', url: 'chrome://newtab/', webSocketDebuggerUrl: 'ws://127.0.0.1:1/x' }], /cannot connect to ws/],
  ])) {
    const chrome = await devtools({ tabs: [...tabs] });
    await fails(['filimo', '--port', String(chrome.port)], { GATEWAY: url }, message);
    chrome.close();
  }
});
