// Runs gateway/server.js end to end on 127.0.0.1. The vendors' sites are a local TLS server with a
// throwaway certificate, and the Iranian exit is a local proxy, so nothing leaves this computer.
'use strict';
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const path = require('node:path');
const { text } = require('node:stream/consumers');
const { test, before, after } = require('node:test');
const tls = require('node:tls');
const zlib = require('node:zlib');
const { certificate, listen, portOf, start, tempDir } = require('../test-support/run');

/** @typedef {(req: http.IncomingMessage, res: http.ServerResponse) => unknown} Answer */
/** @type {Answer} */
let answer = (_, res) => res.end();
/** @type {{ host: string | undefined, url: string | undefined, headers: http.IncomingHttpHeaders, body: string }[]} */
let asked = [];
/** @type {string[]} */
let connects = [];
let proxyStatus = 200;

const vendors = https.createServer(certificate(['tv.filimo.com', 'www.filimo.com', 'api.filimo.com', 'tv.namava.ir', 'tv.sheyda.ir']), async (req, res) => {
  const body = await text(req);
  asked.push({ host: req.headers.host, url: req.url, headers: req.headers, body });
  answer(req, res);
});
const proxy = http.createServer();
proxy.on('connect', (/** @type {http.IncomingMessage} */ req, /** @type {net.Socket} */ socket) => {
  connects.push(String(req.url));
  if (proxyStatus === 0) return; // never answers
  socket.write(`HTTP/1.1 ${proxyStatus} x\r\n\r\n`);
  if (proxyStatus !== 200) return socket.end();
  const up = net.connect(portOf(vendors), '127.0.0.1');
  socket.pipe(up).pipe(socket);
  for (const s of [up, socket]) s.on('error', () => {});
});

const log = path.join(tempDir('tv-gateway-'), 'debug.log');
/** @type {Record<string, string>} */
const urls = {};
/** @type {http.Server[]} */
let servers = [];

before(async () => {
  const port = await listen(vendors);
  Object.assign(process.env, { PORT: '0', SHEYDA_PORT: '0', NAMAVA_PORT: '0', IRAN_PROXY: `http://127.0.0.1:${await listen(proxy)}`, TVFIX_DEBUG_LOG: log });
  delete process.env.TVFIX_DEBUG;
  // Every https request of this process ends at the local vendors.
  tls.setDefaultCACertificates([/** @type {{ cert: string }} */ (/** @type {unknown} */ (vendors)).cert]);
  https.globalAgent.options.lookup = (_, options, callback) =>
    options.all ? callback(null, [{ address: '127.0.0.1', family: 4 }]) : callback(null, '127.0.0.1', 4);
  Object.assign(https.globalAgent, { defaultPort: port });
  servers = require('./server').start('127.0.0.1');
  await Promise.all(servers.map((s) => s.listening || new Promise((resolve) => s.once('listening', resolve))));
  ['filimo', 'namava', 'sheyda'].forEach((site, i) => (urls[site] = `http://127.0.0.1:${portOf(servers[i])}`));
});
after(() => {
  for (const s of [...servers, proxy, vendors]) {
    s.closeAllConnections();
    s.close();
  }
  https.globalAgent.destroy();
});

/** @param {string} site @param {string} url @param {Answer} respond @param {RequestInit} [init] */
async function ask(site, url, respond, init) {
  asked = [];
  answer = respond;
  const res = await fetch(urls[site] + url, { redirect: 'manual', ...init });
  return { status: res.status, headers: res.headers, body: await res.text() };
}
/** @param {string} type @param {string} body @param {http.OutgoingHttpHeaders} [headers] @returns {Answer} */
const reply =
  (type, body, headers = {}) =>
  (_, res) => {
    res.writeHead(200, { 'content-type': type, ...headers });
    res.end(body);
  };

test('serves the page with tvfix in it and without headers that no longer fit', async () => {
  const page = await ask(
    'filimo',
    '/fa',
    reply('text/html', '<head></head><a href="https://www.filimo.com/x">', {
      etag: 'e',
      'last-modified': 'x',
      'content-security-policy': 'x',
      'strict-transport-security': 'x',
      'set-cookie': ['a=1; Domain=.filimo.com; Secure; SameSite=None; Path=/'],
    }),
    { headers: { accept: 'text/html', origin: urls.filimo } }
  );
  assert.equal(page.status, 200);
  assert.match(page.body, /<head><script>.*<script src="\/__tvfix\.js" data-site="filimo">/s);
  assert.ok(page.body.includes(`href="${urls.filimo}/__w/x"`));
  assert.equal(page.headers.get('content-length'), String(Buffer.byteLength(page.body)));
  for (const name of ['etag', 'last-modified', 'content-security-policy', 'strict-transport-security']) assert.equal(page.headers.get(name), null, name);
  assert.doesNotMatch(String(page.headers.get('set-cookie')), /Domain|Secure|SameSite=None/i, 'the cookie works on the plain LAN address');
  assert.equal(asked[0].host, 'tv.filimo.com');
  assert.equal(asked[0].headers.origin, 'https://tv.filimo.com');
  assert.deepEqual(connects, [], 'the site itself goes direct');
});

test('sends API calls through the Iranian exit, with their body', async () => {
  connects = [];
  const res = await ask('filimo', '/__a/x?r=' + encodeURIComponent(urls.filimo + '/fa'), reply('application/json', '{"u":"https://api.filimo.com/y"}'), {
    method: 'POST',
    body: 'hello',
  });
  assert.equal(res.body, `{"u":"${urls.filimo}/__a/y"}`);
  assert.deepEqual(connects, ['api.filimo.com:443']);
  assert.deepEqual([asked[0].host, asked[0].body], ['api.filimo.com', 'hello']);
  assert.equal(asked[0].url, '/x?r=' + encodeURIComponent('https://tv.filimo.com/fa'));
});

test('a proxy that refuses, is down or never answers gives a 502', async (t) => {
  t.mock.method(console, 'error', () => {});
  proxyStatus = 403;
  assert.deepEqual(await ask('filimo', '/__w/x', reply('text/plain', '')).then((r) => [r.status, r.body]), [502, 'gateway: proxy CONNECT 403']);
  proxyStatus = 0;
  const real = http.ClientRequest.prototype.setTimeout;
  /** @type {number[]} */
  const waits = [];
  t.mock.method(
    http.ClientRequest.prototype,
    'setTimeout',
    /** @this {http.ClientRequest} @param {number} ms @param {() => void} fn */ function (ms, fn) {
      waits.push(ms);
      return real.call(this, 50, fn);
    }
  );
  assert.equal((await ask('filimo', '/__w/x', reply('text/plain', ''))).body, 'gateway: proxy CONNECT timeout');
  proxyStatus = 200;
  assert.equal((await ask('filimo', '/fa', () => {})).body, 'gateway: upstream timeout');
  assert.deepEqual(waits, [20000, 30000]);
});

test('unpacks every encoding it asks for and passes media through', async () => {
  for (const [name, pack] of /** @type {const} */ ([
    ['gzip', zlib.gzipSync],
    ['br', zlib.brotliCompressSync],
    ['deflate', zlib.deflateSync],
  ])) {
    const res = await ask('namava', '/a.js', (_, out) => {
      out.writeHead(200, { 'content-type': 'text/javascript', 'content-encoding': name });
      out.end(pack('var a = 1;'));
    });
    assert.deepEqual([res.body, res.headers.get('content-encoding')], ['var a = 1;', null], name);
  }
  const bad = await ask('namava', '/a.js', reply('text/javascript', 'not gzip', { 'content-encoding': 'gzip' }));
  assert.equal(bad.status, 502);
  assert.match(bad.body, /^gateway: decode /);
  const media = await ask('namava', '/v.ts', reply('video/mp2t', 'https://tv.namava.ir/x', { etag: 'e' }));
  assert.deepEqual([media.body, media.headers.get('etag')], ['https://tv.namava.ir/x', 'e']);
  assert.equal((await ask('namava', '/x', (_, out) => out.end('plain'))).body, 'plain', 'no content type');
});

test('keeps redirects on the gateway', async () => {
  /** @param {string} location @returns {Answer} */
  const redirect = (location) => (_, res) => {
    res.writeHead(302, { location });
    res.end();
  };
  assert.equal((await ask('sheyda', '/', redirect('https://tv.sheyda.ir/login'))).headers.get('location'), urls.sheyda + '/login');
  assert.equal((await ask('filimo', '/', redirect('https://tv.filimo.com/fa'))).headers.get('location'), urls.filimo + '/fa');
});

test("rewrites Filimo's playlists, series and watch replies", async (t) => {
  const logged = t.mock.method(console, 'log', () => {});
  const playlist = '#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=640x360\nlow\n#EXT-X-STREAM-INF:RESOLUTION=1280x720\nhigh\n';
  assert.equal((await ask('filimo', '/m.m3u8', reply('text/plain', playlist))).body, '#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=1280x720\nhigh\n');
  const series = { data: { episodeBySeason: { data: [{ serial: { part: 2 } }, null, { serial: { part: 1 } }] } } };
  await ask('filimo', '/partner/TV/movie/uid/x', reply('application/json', JSON.stringify(series)));
  const watch = { data: { movie_src: [{ src: 'https://cdn/x.m3u8' }] } };
  const res = await ask('filimo', '/partner/TV/watch/uid/x', reply('application/json', JSON.stringify(watch)));
  assert.match(res.body, /"moviePseudo"/);
  assert.equal(logged.mock.callCount(), 1, 'each watch reply is logged');
});

test('retries a failed page, even when the discarded reply breaks off', async (t) => {
  let tries = 0;
  const real = setTimeout;
  /** @param {(...rest: unknown[]) => void} fn @param {number} ms @param {unknown[]} rest */
  const soon = (fn, ms, ...rest) => real(fn, Math.min(ms, 20), ...rest);
  t.mock.method(globalThis, 'setTimeout', soon);
  const res = await ask('filimo', '/', (_, out) => {
    tries += 1;
    if (tries > 1) return void reply('text/html', 'fine')(_, out);
    out.writeHead(503, { 'content-type': 'text/html', 'content-length': '99' });
    out.write('half');
    setTimeout(() => out.destroy(), 1);
  });
  assert.deepEqual([res.status, res.body, tries], [200, 'fine', 2]);
});

test('a client that leaves early gets nothing more', async () => {
  await new Promise((resolve) => {
    answer = (_, res) => {
      client.destroy();
      setTimeout(() => {
        res.destroy();
        setTimeout(resolve, 50);
      }, 50);
    };
    const client = http.get(urls.filimo + '/v.bin').on('error', () => {});
  });
  // Gone before the tunnel is up: no request is made.
  asked = [];
  proxyStatus = 0;
  const gone = http.get(urls.filimo + '/__w/x').on('error', () => {});
  await new Promise((resolve) => proxy.once('connect', resolve));
  gone.destroy();
  await new Promise((resolve) => setTimeout(resolve, 50));
  proxyStatus = 200;
  proxy.closeAllConnections();
  assert.deepEqual(asked, []);
});

test('the debug channel refuses what it does not know, and shortens its log', async (t) => {
  /** @param {string} url @param {RequestInit} [init] */
  const debug = async (url, init) => {
    const res = await fetch(urls.sheyda + url, init);
    return { status: res.status, body: await res.text() };
  };
  assert.equal((await debug('/__dbg')).status, 404);
  process.env.TVFIX_DEBUG = '1';
  /** @param {string} url @param {unknown} body */
  const post = (url, body) => debug(url, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) });
  assert.equal((await debug('/__dbg/other')).status, 404);
  assert.equal((await post('/__dbg/cmd', 'null')).status, 400);
  assert.equal((await post('/__dbg/cmd', { js: 1 })).status, 400);
  assert.deepEqual(JSON.parse((await post('/__dbg/cmd', { js: '1' })).body), { id: 'c1' }, 'a command without an id gets one');
  assert.deepEqual(JSON.parse((await debug('/__dbg/reports')).body), []);
  await post('/__dbg/report', { value: 'x'.repeat(3000) });
  assert.equal((await post('/__dbg/report', JSON.stringify({ value: 'x'.repeat(11e6) }))).status, 400, 'too large');
  while (!fs.existsSync(log) || !fs.readFileSync(log, 'utf8').endsWith('\n')) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.match(fs.readFileSync(log, 'utf8'), /"value":"x{2000}…"/);
  delete process.env.TVFIX_DEBUG_LOG;
  const append = t.mock.method(fs, 'appendFile', () => {});
  await post('/__dbg/report', { value: 1 });
  assert.equal(append.mock.calls[0].arguments[0], path.join(__dirname, 'gateway-debug.log'), 'the log sits next to the gateway');
  process.env.TVFIX_DEBUG_LOG = log;
  delete process.env.TVFIX_DEBUG;
});

test('replies without the expected fields pass unchanged', () => {
  const { episodesFirstToLast, preferHls, reorderMaster } = require('./server');
  const broken = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n';
  assert.equal(reorderMaster(broken), broken, 'a variant without an address');
  assert.equal(reorderMaster(broken + 'a\n'), broken + 'a\n', 'a variant without a size');
  const untitled = JSON.stringify({ data: { episodeBySeason: { data: [null, { movie_title: 'x' }] } } });
  assert.equal(episodesFirstToLast(untitled), untitled);
  assert.equal(preferHls('{"data":{}}'), '{"data":{}}');
});

test('a closed connection has no address and is refused', () => {
  const { handler, SITES } = require('./server');
  let status = 0;
  const res = Object.assign(new EventEmitter(), { writeHead: (/** @type {number} */ s) => (status = s), end() {} });
  const req = { socket: {}, url: '/__health' };
  handler(SITES.sheyda)(/** @type {http.IncomingMessage} */ (/** @type {unknown} */ (req)), /** @type {http.ServerResponse} */ (/** @type {unknown} */ (res)));
  assert.equal(status, 403);
});

test('run as a program it starts all three sites', async () => {
  const gateway = start('gateway/server.js', [], { PORT: '0', SHEYDA_PORT: '0', NAMAVA_PORT: '0' });
  await gateway.printed('sheyda gateway');
  gateway.child.kill();
  const { stdout } = await gateway.done;
  assert.match(stdout, /filimo gateway on :0, Iran exit http:\/\/127\.0\.0\.1:10809/);
  assert.match(stdout, /namava gateway on :0, direct/);
});
