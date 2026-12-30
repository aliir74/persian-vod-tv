// Tests for gateway/server.js. Run with npm test.
'use strict';
const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const https = require('https');
const os = require('os');
const nodePath = require('path');
const vm = require('vm');
const {
  episodesFirstToLast,
  noHtmlValidators,
  reorderMaster,
  preferHls,
  rewriteText,
  unrewrite,
  SITES,
  routeFor,
  sheydaRewrite,
  sheydaUnrewrite,
  shimFor,
  injectHtml,
  handler,
} = require('./server');

const master = [
  '#EXTM3U',
  '#360p',
  '#EXT-X-STREAM-INF:BANDWIDTH=461101,RESOLUTION=640x360,NAME=360p',
  'https://s/360.m3u8',
  '#144p',
  '#EXT-X-STREAM-INF:BANDWIDTH=110854,RESOLUTION=264x148,NAME=144p',
  'https://s/144.m3u8',
  '#720p',
  '#EXT-X-STREAM-INF:BANDWIDTH=1537891,RESOLUTION=1280x720,NAME=720p',
  'https://s/720.m3u8',
  '#1080p',
  '#EXT-X-STREAM-INF:BANDWIDTH=3758577,RESOLUTION=1920x1080,NAME=1080p',
  'https://s/1080.m3u8',
  '',
].join('\n');
const uris = reorderMaster(master)
  .split('\n')
  .filter((l) => l.startsWith('https://'));
assert.deepStrictEqual(uris, ['https://s/720.m3u8'], 'only the 720p variant is served');
const no720 = master.replace(/#720p\n[^\n]+\n[^\n]+\n/, '');
assert.deepStrictEqual(
  reorderMaster(no720)
    .split('\n')
    .filter((l) => l.startsWith('https://')),
  ['https://s/1080.m3u8', 'https://s/360.m3u8', 'https://s/144.m3u8'],
  'no 720p: keep all, high to low'
);
assert.ok(reorderMaster(master).startsWith('#EXTM3U\n'));
assert.strictEqual(reorderMaster('#EXTM3U\n#EXTINF:6,\nseg1.ts\n'), '#EXTM3U\n#EXTINF:6,\nseg1.ts\n', 'media playlists untouched');
{
  const audio = '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="fa",NAME="fa",URI="fa.m3u8"';
  const withAudio = [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:RESOLUTION=1280x720,AUDIO="fa"',
    'hd.m3u8',
    audio,
    '#EXT-X-STREAM-INF:RESOLUTION=640x360,AUDIO="fa"',
    'sd.m3u8',
    '',
  ].join('\n');
  const selected = reorderMaster(withAudio);
  assert.ok(selected.includes(audio), 'shared audio survives removal of the following variant');
  assert.ok(selected.includes('hd.m3u8') && !selected.includes('sd.m3u8'));
}

const hls = { src: 'http://gw/__w/external/sb/v1/m3u8/x.m3u8', type: 'application/vnd.apple.mpegurl', label: 'auto' };
const mp4 = { src: 'https://stream1.asset.filimo.com/a-360p.mp4', type: 'video/mp4', label: '360p', default: true };
// A reply whose fields are all present, as preferHls returns it.
/** @typedef {{ movie_src: { src: string }[], moviePseudo: { stream: { src: string, label: string }[] } }} Full */
const pseudo = { stream: [{ src: 'https://stream11.asset.filimo.com/a-720p.mp4', type: 'video/mp4', label: '720p' }] };
for (const [name, wrap] of /** @type {[string, (a: Gateway.Watch) => Gateway.WatchReply][]} */ ([
  ['flat (TV app)', (a) => ({ data: a })],
  ['JSON:API', (a) => ({ data: { attributes: a } })],
])) {
  /** @type {{ data: Full & { attributes?: Full } }} */
  const out = JSON.parse(preferHls(JSON.stringify(wrap({ movie_src: [[hls, mp4]], moviePseudo: pseudo }))));
  const a = out.data.attributes || out.data;
  assert.deepStrictEqual(
    a.movie_src.flat().map((s) => s.src),
    [hls.src],
    `${name}: movie_src HLS only`
  );
  assert.strictEqual(a.moviePseudo.stream.length, 1, `${name}: one pseudo stream`);
  assert.strictEqual(a.moviePseudo.stream[0].src, hls.src, `${name}: pseudo stream is HLS`);
  assert.strictEqual(a.moviePseudo.stream[0].label, '720p', `${name}: labelled 720p so the player picks it`);
}
assert.strictEqual(preferHls('not json'), 'not json');
{
  const noSource = { type: 'application/x-mpegURL' };
  for (const sources of [
    [null, mp4, noSource, hls],
    [null, [null, noSource, mp4, hls]],
    [[mp4], [hls]],
  ]) {
    const reply = preferHls(JSON.stringify({ data: { movie_src: sources, moviePseudo: pseudo } }));
    /** @type {{ data: Full }} */
    const { data } = JSON.parse(reply);
    assert.deepStrictEqual(
      data.movie_src.flat().map((s) => s.src),
      [hls.src],
      'only playable HLS sources survive'
    );
    assert.strictEqual(data.moviePseudo.stream[0].src, hls.src);
  }
  const noHls = JSON.stringify({ data: { movie_src: [null, [noSource, mp4]], moviePseudo: pseudo } });
  assert.strictEqual(preferHls(noHls), noHls, 'no usable HLS link: leave the fallback alone');
  for (const moviePseudo of [undefined, null, { stream: null }]) {
    /** @type {{ data: Full }} */
    const out = JSON.parse(preferHls(JSON.stringify({ data: { movie_src: [hls], moviePseudo } })));
    assert.strictEqual(out.data.moviePseudo?.stream?.[0]?.src, hls.src, 'the TV reads only moviePseudo.stream');
  }
}

const o = 'http://192.168.0.10:8090';
assert.strictEqual(rewriteText('"https://www.filimo.com/api/x"', o), `"${o}/__w/api/x"`);
assert.strictEqual(rewriteText('https://filimo.com/activate', o), 'https://filimo.com/activate', 'phone links keep the real host');
assert.strictEqual(rewriteText('https://stream1.asset.filimo.com/v.ts', o), 'https://stream1.asset.filimo.com/v.ts', 'CDN untouched');
assert.strictEqual(unrewrite(`/sso?return=${encodeURIComponent(o + '/fa/signin')}`, o), `/sso?return=${encodeURIComponent('https://tv.filimo.com/fa/signin')}`);
// Sheyda: per-site table, routes and rewrites
{
  const o = 'http://192.168.0.10:8091';
  const eo = o.replace(/\//g, '\\/');
  assert.strictEqual(SITES.filimo.port, 8090);
  assert.strictEqual(SITES.sheyda.port, 8091);
  assert.strictEqual(SITES.sheyda.home, 'tv.sheyda.ir');
  for (const sub of ['api', 'mikasa', 'accounts', 'playpal', 'gaze', 'analytics', 'support']) {
    assert.strictEqual(routeFor(SITES.sheyda, `/__s/${sub}/query`).host, `${sub}.sheyda.ir`, `route ${sub}`);
    for (const domain of ['sheyda.tv', 'sheyda.ir']) {
      assert.strictEqual(sheydaRewrite(`https://${sub}.${domain}/query`, o), `${o}/__s/${sub}/query`);
    }
    assert.strictEqual(sheydaUnrewrite(`${o}/__s/${sub}/query`, o), `https://${sub}.sheyda.ir/query`);
  }
  assert.strictEqual(routeFor(SITES.sheyda, '/watch-list').host, 'tv.sheyda.ir');
  assert.strictEqual(routeFor(SITES.sheyda, '/__s/other/x').host, 'tv.sheyda.ir', 'unknown subdomain is not proxied');
  assert.strictEqual(routeFor(SITES.sheyda, '/__s/api?lang=fa').host, 'api.sheyda.ir');
  assert.strictEqual(routeFor(SITES.filimo, '/__a?lang=fa').host, 'api.filimo.com');
  assert.strictEqual(routeFor(SITES.filimo, '/__a/x').host, 'api.filimo.com');
  assert.strictEqual(routeFor(SITES.filimo, '/__a/x').iran, true);
  assert.ok(
    SITES.sheyda.routes.every((r) => r.iran === false),
    'Sheyda never uses the Iran exit'
  );
  assert.strictEqual(sheydaRewrite('"https://api.sheyda.tv/query"', o), `"${o}/__s/api/query"`);
  assert.strictEqual(sheydaRewrite('"https:\\/\\/mikasa.sheyda.tv\\/graphql"', o), `"${eo}\\/__s\\/mikasa\\/graphql"`);
  for (const keep of [
    'https://www.sheyda.tv/download',
    'https://static-s.sheyda.tv/site-assets/logo.svg',
    'https://sheyda.tv/atv',
    'https://www.sheyda.ir/download',
    'https://static-s.sheyda.ir/site-assets/logo.svg',
    'https://sheyda.ir/atv',
  ]) {
    assert.strictEqual(sheydaRewrite(keep, o), keep, `${keep} stays`);
  }
  assert.strictEqual(sheydaRewrite('https://tv.sheyda.ir/', o), o + '/', 'the new TV URL stays on the gateway');
  assert.strictEqual(sheydaRewrite('"https:\\/\\/api.sheyda.ir\\/query"', o), `"${eo}\\/__s\\/api\\/query"`);
  const media = 'https://playpal.sheyda.ir/composite/123';
  assert.strictEqual(SITES.sheyda.rewrite(media, o, { prefix: '/__s/api' }), media, 'API media URLs stay direct');
  assert.strictEqual(sheydaRewrite('"https://tv.sheyda.tv/x"', o), `"${o}/x"`);
  assert.strictEqual(sheydaRewrite('"https:\\/\\/tv.sheyda.tv\\/x"', o), `"${eo}\\/x"`);
  assert.strictEqual(sheydaUnrewrite('/x?r=' + encodeURIComponent(o + '/a'), o), '/x?r=' + encodeURIComponent('https://tv.sheyda.ir/a'));
  assert.strictEqual(sheydaUnrewrite(o + '/__s/api/x', o), 'https://api.sheyda.ir/x');
}
// Namava only chooses its production configuration on the TV hostname.
{
  const site = SITES.namava;
  const origin = 'http://192.168.0.10:8092';
  assert.strictEqual(site.port, 8092);
  const home = routeFor(site, '/search');
  const api = routeFor(site, '/__n/api/v1.0/applications/configs');
  assert.strictEqual(home.host, 'tv.namava.ir');
  assert.strictEqual(api.host, 'www.namava.ir');
  assert.ok(site.routes.every((r) => !r.iran));
  const bundle =
    'function host(){if(typeof window!=="undefined")return window.location.hostname;try{return new URL("https://www.namava.ir").hostname}catch(e){return ""}}';
  const rewritten = site.rewrite(bundle + ';[host(),{cookieDomain:".namava.ir"}.cookieDomain,window.location.hostname]', origin, home);
  assert.deepStrictEqual(
    Array.from(vm.runInNewContext(rewritten, { window: { location: new URL(origin) } })),
    ['tv.namava.ir', '', '192.168.0.10'],
    'configure the TV client without changing router checks'
  );
  assert.strictEqual(site.rewrite('https://tv.namava.ir/search', origin, home), origin + '/search');
  assert.strictEqual(site.rewrite('https://tv.namava.ir/search', origin, api), 'https://tv.namava.ir/search');
  assert.strictEqual(site.unrewrite(origin + '/search', origin), 'https://tv.namava.ir/search');
}
// Shim and injection into HTML
{
  const o = 'http://192.168.0.10:8091';
  /** @param {string} shim @param {string} [path] */
  const run = (shim, path = '/') => {
    class XMLHttpRequest {
      /** @param {string} _ @param {string | URL} url */
      open(_, url) {
        ctx.opened.push(url);
      }
    }
    class Request {
      /** @param {string} url */
      constructor(url) {
        /** @type {string} */
        this.url = url;
      }
    }
    const ctx = {
      opened: /** @type {(string | URL)[]} */ ([]),
      fetched: /** @type {(string | URL)[]} */ ([]),
      options: /** @type {{ cache?: string, headers?: { Accept: string } } | undefined} */ (undefined),
      extraRan: 0,
      location: new URL(path, o),
      history: {
        /** @param {unknown} _ @param {string} __ @param {string} url */
        replaceState(_, __, url) {
          ctx.location = new URL(url, o);
        },
      },
      URL,
      XMLHttpRequest,
      Request,
      /** @param {string | URL | Request} u @param {{ cache?: string, headers?: { Accept: string } }} [options] */
      fetch(u, options) {
        ctx.fetched.push(u instanceof Request ? u.url : u);
        ctx.options = options;
        return Promise.resolve();
      },
      window: {},
    };
    ctx.window = ctx;
    assert.ok(shim.startsWith('<script>') && shim.endsWith('</script>'), 'shim is one script tag');
    vm.runInNewContext(shim.slice('<script>'.length, -'</script>'.length), ctx);
    return ctx;
  };
  // A TV that cached the old 301 for / still follows it without contacting the new gateway.
  const launcher = fs.readFileSync(require.resolve('../apps/sheyda/index.html'), 'utf8');
  const path = launcher.match(/path: '([^']+)'/)?.[1] ?? '/';
  assert.notStrictEqual(path, '/', 'Sheyda must bypass cached home redirects');
  const landing = run(SITES.sheyda.shim, path + '#home');
  assert.strictEqual(landing.location.href, o + '/#home', 'the router and Back see the normal home URL');
  assert.deepStrictEqual(landing.fetched, ['/'], 'replace the cached 301 for later full navigations home');
  assert.strictEqual(landing.options?.cache, 'reload');
  assert.strictEqual(landing.options?.headers?.Accept, 'text/html');
  const signIn = run(SITES.sheyda.shim, '/?ru=abc');
  assert.strictEqual(signIn.location.search, '?ru=abc', 'keep vendor query parameters');
  assert.deepStrictEqual(signIn.fetched, [], 'sign-in does not refresh Home');
  const sh = run(SITES.sheyda.shim);
  new sh.XMLHttpRequest().open('POST', 'https://api.sheyda.tv/query');
  new sh.XMLHttpRequest().open('GET', 'https://cdn.example/v.m3u8');
  sh.fetch('https://mikasa.sheyda.tv/graphql');
  sh.fetch(new sh.Request('https://playpal.sheyda.tv/x'));
  assert.deepStrictEqual(sh.opened, [`${o}/__s/api/query`, 'https://cdn.example/v.m3u8']);
  assert.deepStrictEqual(sh.fetched, [`${o}/__s/mikasa/graphql`, `${o}/__s/playpal/x`]);
  new sh.XMLHttpRequest().open('POST', new URL('https://accounts.sheyda.ir/query'));
  sh.fetch(new URL('https://mikasa.sheyda.ir/graphql'));
  assert.strictEqual(sh.opened.at(-1), o + '/__s/accounts/query');
  assert.strictEqual(sh.fetched.at(-1), o + '/__s/mikasa/graphql');
  const na = run(SITES.namava.shim);
  new na.XMLHttpRequest().open('GET', 'https://www.namava.ir/api/v6.0/menus');
  assert.deepStrictEqual(na.opened, [o + '/__n/api/v6.0/menus']);
  for (const url of ['https://static.namava.ir/a.mp4', 'https://www.namava.ir/activate', 'https://www.namava.ir/api2']) {
    na.fetch(url);
    assert.strictEqual(na.fetched.at(-1), url);
  }
  const fi = run(SITES.filimo.shim);
  new fi.XMLHttpRequest().open('GET', 'https://api.filimo.com/x');
  new fi.XMLHttpRequest().open('GET', 'https://www.filimo.com/y');
  assert.deepStrictEqual(fi.opened, [`${o}/__a/x`, `${o}/__w/y`]);
  fi.fetch(new URL('https://api.filimo.com/x'));
  assert.strictEqual(fi.fetched.at(-1), o + '/__a/x');
  const ex = shimFor([], 'window.extraRan = 1;');
  assert.strictEqual(run(ex).extraRan, 1, 'extra code runs inside the shim');

  const html = '<html><head><title>x</title></head></html>';
  /** @param {string} name */
  const tag = (name) => `<script src="/__tvfix.js" data-site="${name}"></script>`;
  assert.strictEqual(injectHtml(html, SITES.sheyda), `<html><head>${SITES.sheyda.shim}${tag('sheyda')}<title>x</title></head></html>`);
  assert.ok(injectHtml(html, SITES.namava).includes(`<head>${SITES.namava.shim}${tag('namava')}`));
  assert.ok(injectHtml(html, SITES.filimo).includes(`<head>${SITES.filimo.shim}${tag('filimo')}`));
  assert.strictEqual(injectHtml('<html><body>x</body></html>', SITES.sheyda), '<html><body>x</body></html>', 'no <head>: unchanged');
  const hdr = '<html><body><header class="x">h</header></body></html>';
  assert.strictEqual(injectHtml(hdr, SITES.sheyda), hdr, '<header> is not <head>');
  assert.ok(injectHtml('<head lang="fa">', SITES.sheyda).startsWith('<head lang="fa"><script>'), '<head attrs> matches');
}
// Per-site request handler: local endpoints
/** @param {Gateway.Site} site @param {string} url @param {string} [ip] @param {string} [method] @param {string} [body] */
const call = (site, url, ip = '127.0.0.1', method = 'GET', body = '') => {
  /** @type {{ status: number, headers: Record<string, string>, body: string, destroyed?: boolean }} */
  const out = { status: 0, headers: {}, body: '' };
  const req = {
    url,
    method,
    headers: { host: '127.0.0.1:8091' },
    socket: { remoteAddress: ip },
    pipe: (/** @type {{ end?: () => void }} */ up) => up.end?.(),
    on: (/** @type {string} */ event, /** @type {(chunk?: Buffer) => void} */ fn) => {
      if (event === 'data' && body) fn(Buffer.from(body));
      if (event === 'end') fn();
      return req;
    },
  };
  const res = {
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    /** @param {number} status @param {Record<string, string>} [headers] */
    writeHead(status, headers = {}) {
      this.headersSent = true;
      Object.assign(out, { status, headers });
    },
    /** @param {string | Buffer} [text] */
    end(text = '') {
      this.writableEnded = true;
      out.body = String(text);
    },
    destroy() {
      this.destroyed = out.destroyed = true;
    },
  };
  // Only the members the handler uses.
  handler(site)(
    /** @type {import('http').IncomingMessage} */ (/** @type {unknown} */ (req)),
    /** @type {import('http').ServerResponse} */ (/** @type {unknown} */ (res))
  );
  return out;
};
{
  const h = call(SITES.sheyda, '/__health');
  assert.strictEqual(h.status, 200);
  assert.strictEqual(h.body, 'ok');
  const t = call(SITES.sheyda, '/__tvfix.js');
  assert.strictEqual(t.status, 200);
  assert.match(t.headers['content-type'], /javascript/);
  assert.strictEqual(call(SITES.filimo, '/__health').body, 'ok');
  assert.strictEqual(call(SITES.sheyda, '/__health', '8.8.8.8').status, 403, 'outside the LAN is refused');
}
// Replay transient Filimo failures only for safe, direct page and bundle requests.
{
  const original = https.request;
  const timer = global.setTimeout;
  let attempts = 0;
  /** @type {number[]} */
  let delays = [];
  /** @type {number[]} */
  let codes = [];
  let responseHeaders = {};
  /** @param {string} url @param {number[]} statuses @param {string} [method] @param {Record<string, string>} [headers] @param {Gateway.Site} [site] */
  function run(url, statuses, method = 'GET', headers = {}, site = SITES.filimo) {
    attempts = 0;
    delays = [];
    codes = statuses;
    responseHeaders = headers;
    const out = call(site, url, '127.0.0.1', method);
    return [out.status, attempts, delays];
  }
  try {
    const now = (/** @type {() => void} */ fn, /** @type {number} */ ms) => {
      delays.push(ms);
      fn();
    };
    Object.assign(global, { setTimeout: now });
    const request = (/** @type {object} */ _, /** @type {(response: EventEmitter) => void} */ respond) =>
      Object.assign(new EventEmitter(), {
        setTimeout() {},
        end() {
          const response = Object.assign(new EventEmitter(), {
            headers: { 'content-type': 'text/html', ...responseHeaders },
            statusCode: codes[attempts++],
            resume() {},
          });
          respond(response);
          response.emit('end');
        },
      });
    Object.assign(https, { request });
    assert.deepStrictEqual(run('/fa', [503, 200]), [200, 2, [500]]);
    assert.deepStrictEqual(run('/index.js?v=1', [502, 504, 200]), [200, 3, [500, 1000]]);
    assert.deepStrictEqual(run('/', [503, 503, 503, 503]), [503, 4, [500, 1000, 2000]]);
    assert.deepStrictEqual(run('/', [503], 'GET', { 'retry-after': '60' }), [503, 1, []]);
    assert.deepStrictEqual(run('/', [404]), [404, 1, []]);
    assert.deepStrictEqual(run('/', [503], 'GET', {}, SITES.sheyda), [503, 1, []]);
    assert.deepStrictEqual(run('/video.m3u8', [503]), [503, 1, []]);
    assert.deepStrictEqual(run('/', [503], 'POST'), [503, 1, []]);
  } finally {
    https.request = original;
    global.setTimeout = timer;
  }
}
// An interrupted response emits an error on the incoming stream, after request setup succeeded.
{
  const original = https.request;
  /** @type {{ emit(name: string, value: unknown): boolean }} */
  let upstream = new EventEmitter();
  /** @type {{ host?: string, path?: string, headers?: Record<string, string> }} */
  let opts = {};
  try {
    const request = (/** @type {typeof opts} */ options, /** @type {(response: typeof upstream) => void} */ onResponse) => {
      opts = options;
      upstream = Object.assign(new EventEmitter(), {
        headers: { 'content-type': options.path === '/media' ? 'application/octet-stream' : 'text/html' },
        statusCode: 200,
        pipe() {},
      });
      onResponse(upstream);
      return Object.assign(new EventEmitter(), { setTimeout() {} });
    };
    Object.assign(https, { request });
    for (const site of Object.values(SITES)) {
      const page = call(site, '/');
      assert.strictEqual(opts.host, site.home);
      upstream.emit('data', Buffer.from('<head>'));
      upstream.emit('error', new Error('reset'));
      assert.strictEqual(page.status, 502, 'interrupted HTML must not hang or serve a partial app');
      const media = call(site, '/media');
      upstream.emit('error', new Error('reset'));
      assert.strictEqual(media.destroyed, true, 'close a partial response after headers have gone out');
    }
    call(SITES.sheyda, '/__s/api?lang=fa');
    assert.strictEqual(opts.host, 'api.sheyda.ir');
    assert.strictEqual(opts.path, '/?lang=fa');
    assert.strictEqual(opts.headers?.referer, 'https://tv.sheyda.ir/');
  } finally {
    https.request = original;
  }
}
// Debug channel: off unless TVFIX_DEBUG=1
{
  const log = nodePath.join(os.tmpdir(), `tvfix-debug-test-${process.pid}.log`);
  process.env.TVFIX_DEBUG_LOG = log;
  process.on('exit', () => fs.rmSync(log, { force: true }));
  delete process.env.TVFIX_DEBUG;
  for (const [m, u] of [
    ['GET', '/__dbg/cmd'],
    ['POST', '/__dbg/cmd'],
    ['POST', '/__dbg/report'],
    ['GET', '/__dbg/reports?since=0'],
  ]) {
    assert.strictEqual(call(SITES.sheyda, u, '127.0.0.1', m, '{}').status, 404, `${m} ${u} is 404 when off`);
  }
  process.env.TVFIX_DEBUG = '1';
  const S = SITES.sheyda;
  assert.deepStrictEqual(JSON.parse(call(S, '/__dbg/cmd').body), [], 'no commands queued');
  const q = call(S, '/__dbg/cmd', '192.168.1.5', 'POST', JSON.stringify({ id: 'c1', js: 'location.port' }));
  assert.strictEqual(q.status, 200);
  assert.strictEqual(/** @type {{ id: string }} */ (JSON.parse(q.body)).id, 'c1');
  assert.deepStrictEqual(JSON.parse(call(SITES.filimo, '/__dbg/cmd').body), [], 'queues are per site');
  assert.deepStrictEqual(JSON.parse(call(S, '/__dbg/cmd').body), [{ id: 'c1', js: 'location.port' }]);
  assert.deepStrictEqual(JSON.parse(call(S, '/__dbg/cmd').body), [], 'GET clears the queue');
  assert.strictEqual(call(S, '/__dbg/cmd', '8.8.8.8', 'POST', JSON.stringify({ js: '1' })).status, 403, 'outside the LAN is refused');
  assert.strictEqual(call(S, '/__dbg/cmd', '127.0.0.1', 'POST', 'not json').status, 400);
  /** @type {{ seq: number }} */
  const r1 = JSON.parse(call(S, '/__dbg/report', '127.0.0.1', 'POST', JSON.stringify({ type: 'eval', id: 'c1', ok: true, value: '"18091"' })).body);
  for (let i = 0; i < 205; i++) call(S, '/__dbg/report', '127.0.0.1', 'POST', JSON.stringify({ type: 'key', code: i }));
  /** @type {{ id?: string }[]} */
  const all = JSON.parse(call(S, '/__dbg/reports?since=0').body);
  assert.strictEqual(all.length, 200, 'ring buffer keeps the last 200');
  assert.ok(!all.some((r) => r.id === 'c1'), 'oldest report dropped');
  /** @type {{ code: number }[]} */
  const since = JSON.parse(call(S, `/__dbg/reports?since=${r1.seq + 204}`).body);
  assert.deepStrictEqual(
    since.map((r) => r.code),
    [204],
    'since returns only newer reports'
  );
  assert.deepStrictEqual(JSON.parse(call(SITES.filimo, '/__dbg/reports?since=0').body), [], 'reports are per site');
  delete process.env.TVFIX_DEBUG;
}
// Found in review (PR #1): the vendors' HTML ETag never changes, so a conditional page request got
// a 304 and the TV kept a cached page without tvfix.
{
  const page = noHtmlValidators({ accept: 'text/html,application/xhtml+xml', 'if-none-match': 'W/"a"', 'if-modified-since': 'x' });
  assert.ok(!('if-none-match' in page) && !('if-modified-since' in page), 'page requests go out unconditional');
  const asset = noHtmlValidators({ accept: '*/*', 'if-none-match': 'W/"a"' });
  assert.strictEqual(asset['if-none-match'], 'W/"a"', 'scripts and images keep their cache');
}
// Filimo's series page (Ali, 2026-12-03): the API lists episodes newest first, so on a right-to-left
// row episode 102 sat on the right where a viewer starts. The row should start at episode 1.
{
  /** @param {number} part */
  const ep = (part) => ({ uid: 'u' + part, movie_title: 'فصل 1 قسمت ' + part, serial: { part: String(part) } });
  /** @param {number[]} parts */
  const page = (parts) => JSON.stringify({ data: { one: { uid: 'x' }, episodeBySeason: { title: 't', data: parts.map(ep) } } });
  /** @param {string} body */
  const list = (body) => {
    /** @type {{ data: { episodeBySeason: { data: { serial: { part: string }, movie_title: string }[] } } }} */
    const reply = JSON.parse(body);
    return reply.data.episodeBySeason.data;
  };
  /** @param {string} body */
  const parts = (body) =>
    list(body)
      .map((e) => e.serial.part)
      .join(',');
  assert.strictEqual(parts(episodesFirstToLast(page([102, 101, 100, 1]))), '1,100,101,102', 'newest first is reversed');
  const up = page([1, 2, 3]);
  assert.strictEqual(episodesFirstToLast(up), up, 'already first to last: body untouched');
  const one = page([7]);
  assert.strictEqual(episodesFirstToLast(one), one, 'a single episode: untouched');
  const noList = JSON.stringify({ data: { one: { uid: 'x' } } });
  assert.strictEqual(episodesFirstToLast(noList), noList, 'a film with no episode list: untouched');
  assert.strictEqual(episodesFirstToLast('not json'), 'not json');
  // No part number: fall back to the number in the title, Persian digits too.
  const titled = JSON.stringify({ data: { episodeBySeason: { data: [{ movie_title: 'قسمت ۱۲' }, { movie_title: 'قسمت ۳' }] } } });
  assert.deepStrictEqual(
    list(episodesFirstToLast(titled)).map((e) => e.movie_title),
    ['قسمت ۳', 'قسمت ۱۲']
  );
}
console.log('gateway tests: ok');
