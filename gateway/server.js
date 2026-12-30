// Gateway for the Filimo, Sheyda and Namava TV apps. One process serves each vendor's own TV web client on
// its own LAN port and injects gateway/tvfix.js (remote-key and focus fixes) into every HTML page.
//
// Filimo (PORT, 8090): sends only Filimo's API calls through an Iranian exit (xray HTTP inbound),
// because Filimo answers some of them (the playback playlist) only to Iranian IPs.
//   /            -> https://tv.filimo.com   (direct)
//   /__w/<path>  -> https://www.filimo.com  (through the Iranian exit)
//   /__a/<path>  -> https://api.filimo.com  (through the Iranian exit)
//
// Sheyda (SHEYDA_PORT, 8091): everything direct. Its API hosts accept browser calls only from their
// own origin, so the page reaches them through this gateway.
//   /                  -> https://tv.sheyda.ir
//   /__s/<sub>/<path>  -> https://<sub>.sheyda.ir  (sub: api, mikasa, accounts, playpal, gaze, analytics, support)
//
// Namava (NAMAVA_PORT, 8092): tv.namava.ir and the www.namava.ir API, direct.
//
// Video segments are never touched: the TV fetches them straight from each vendor's CDN.
//
// Env: PORT (8090), SHEYDA_PORT (8091), NAMAVA_PORT (8092), IRAN_PROXY (an HTTP proxy whose exit is in Iran, default
// http://127.0.0.1:10809), ALLOW (comma list of client IP prefixes, default 192.168.x.x and
// localhost), PREFERRED_HEIGHT (720), TVFIX_DEBUG (1 turns on the /__dbg/* debug channel for the
// TV; off by default because anyone on the LAN could drive it), TVFIX_DEBUG_LOG (its log file,
// default gateway-debug.log next to this file).
'use strict';
const http = require('http');
const https = require('https');
const tls = require('tls');
const zlib = require('zlib');
const fs = require('fs');
const nodePath = require('path');

const PORT = Number(process.env.PORT || 8090);
const SHEYDA_PORT = Number(process.env.SHEYDA_PORT || 8091);
const NAMAVA_PORT = Number(process.env.NAMAVA_PORT || 8092);
const IRAN_PROXY = new URL(process.env.IRAN_PROXY || 'http://127.0.0.1:10809');
const TVFIX = fs.readFileSync(nodePath.join(__dirname, 'tvfix.js'));
const ALLOW = (process.env.ALLOW || '192.168.,127.,::1,::ffff:192.168.,::ffff:127.').split(',');

const ROUTES = [
  { prefix: '/__w', host: 'www.filimo.com', iran: true },
  { prefix: '/__a', host: 'api.filimo.com', iran: true },
  { prefix: '', host: 'tv.filimo.com', iran: false },
];

// tv.sheyda.tv redirects to tv.sheyda.ir. Go there directly so the browser never leaves the
// gateway (and its stored login and remote script). Older bundles still name the .tv hosts.
const SHEYDA_SUBS = ['api', 'mikasa', 'accounts', 'playpal', 'gaze', 'analytics', 'support'];
/** @type {(Gateway.Route & { pattern: string })[]} */
const SHEYDA_ROUTES = [...SHEYDA_SUBS, 'tv'].map((sub) => ({
  prefix: sub === 'tv' ? '' : `/__s/${sub}`,
  host: `${sub}.sheyda.ir`,
  iran: false,
  pattern: `${sub}\\.sheyda\\.(?:ir|tv)(?![\\w.-])`,
}));

/** @param {{ routes: Gateway.Route[] }} site @param {string} url */
function routeFor(site, url) {
  const routes = site.routes;
  const path = url.split('?', 1)[0];
  return routes.find((r) => r.prefix && (path === r.prefix || path.startsWith(r.prefix + '/'))) || routes[routes.length - 1];
}

// Runs in the page before the site's code: any request it builds for a proxied host goes to this
// gateway instead, whatever way the URL was assembled. pairs: [[regexSource, prefix], ...].
// extra: optional code that runs inside the same script.
/** @param {[source: string, prefix: string][]} pairs @param {string} [extra] */
function shimFor(pairs, extra) {
  const m = pairs.map(([src, prefix]) => `[new RegExp(${JSON.stringify(src)},'i'),${JSON.stringify(prefix)}]`).join(',');
  return `<script>(function(){
var M=[${m}];
function fix(u){if(typeof URL!=='undefined'&&u instanceof URL)u=u.href;if(typeof u!=='string')return u;for(var i=0;i<M.length;i++){if(M[i][0].test(u))return u.replace(M[i][0],location.origin+M[i][1]);}return u;}
var o=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u){arguments[1]=fix(u);return o.apply(this,arguments);};
if(window.fetch){var f=window.fetch;window.fetch=function(u,i){if(u&&u.url){var url=fix(u.url);if(url!==u.url)u=new Request(url,u);}else u=fix(u);return f.call(this,u,i);};}
${extra || ''}})();</script>`;
}

/** @param {string} host @param {(err: Error | null, socket?: import("tls").TLSSocket) => void} cb */
function iranTunnel(host, cb) {
  const req = http.request({
    host: IRAN_PROXY.hostname,
    port: IRAN_PROXY.port,
    method: 'CONNECT',
    path: `${host}:443`,
    headers: { Host: `${host}:443` },
  });
  req.setTimeout(20000, () => req.destroy(new Error('proxy CONNECT timeout')));
  req.on('connect', (res, socket) => {
    if (res.statusCode !== 200) return cb(new Error(`proxy CONNECT ${res.statusCode}`));
    cb(null, tls.connect({ socket, servername: host, ALPNProtocols: ['http/1.1'] }));
  });
  req.on('error', cb);
  req.end();
}

// Links meant for a phone (activate page, app download) keep Filimo's real address.
/** @param {string} body @param {string} origin */
function rewriteText(body, origin) {
  return body
    .replace(/https?:\/\/(www\.)?filimo\.com(?!\/(?:activate|app)\b)(?=[/"'?#\s]|$)/gi, `${origin}/__w`)
    .replace(/https?:\\\/\\\/(www\.)?filimo\.com(?!\\\/(?:activate|app)\b)(?=\\\/|["'?#])/gi, `${origin.replace(/\//g, '\\/')}\\/__w`)
    .replace(/https?:\/\/api\.filimo\.com(?![\w.-])/gi, `${origin}/__a`)
    .replace(/https?:\\\/\\\/api\.filimo\.com(?![\w.-])/gi, `${origin.replace(/\//g, '\\/')}\\/__a`);
}

// Filimo's master playlist lists 360p first, and the TV's native HLS player stayed at 360p even
// with 720p listed first (tested 2026-11-27). Video comes straight from Filimo's CDN to Canada at
// about 4 Mbps, so serve only the 720p variant (1.5 Mbps); 1080p (3.8 Mbps) would buffer.
// Env PREFERRED_HEIGHT picks another height; if it is missing, all variants stay, high to low.
const PREFERRED_HEIGHT = Number(process.env.PREFERRED_HEIGHT || 720);
/** @param {string} body */
function reorderMaster(body) {
  if (!/#EXT-X-STREAM-INF/.test(body)) return body;
  const lines = body.split(/\r?\n/);
  /** @type {string[]} */
  const head = [];
  /** @type {string[][]} */
  const blocks = [];
  /** @type {string[]} */
  let pending = [];
  for (const line of lines) {
    // Shared renditions, session keys and other playlist tags apply to every stream. They
    // can appear between two variants, including immediately before one we filter out.
    if (/^#EXT-X-(?!STREAM-INF:)/.test(line)) {
      head.push(line);
      continue;
    }
    if (line.startsWith('#EXT-X-STREAM-INF')) {
      pending.push(line);
      continue;
    }
    if (pending.some((l) => l.startsWith('#EXT-X-STREAM-INF')) && line && !line.startsWith('#')) {
      pending.push(line);
      blocks.push(pending);
      pending = [];
      continue;
    }
    if (!blocks.length && !pending.length && !/^#\d+p$/.test(line)) {
      head.push(line);
      continue;
    }
    if (line) pending.push(line);
  }
  if (!blocks.length) return body;
  /** @param {string[]} b */
  const height = (b) => Number((b.join('\n').match(/RESOLUTION=\d+x(\d+)/) || [])[1] || 0);
  /** @param {string[]} b */
  const rank = (b) => (height(b) === PREFERRED_HEIGHT ? 1e6 : height(b));
  blocks.sort((x, y) => rank(y) - rank(x));
  const keep = blocks.some((b) => height(b) === PREFERRED_HEIGHT) ? blocks.filter((b) => height(b) === PREFERRED_HEIGHT) : blocks;
  return [...head, ...keep.flat(), ...pending].join('\n') + '\n';
}

// Filimo's series page lists episodes newest first; on its right-to-left row that puts the last
// episode where a viewer starts. Reverse a newest-first list so the row starts at episode 1.
// Anything else (no list, already in order, not JSON) goes back unchanged.
/** @param {Gateway.Episode | null | undefined} e */
function episodePart(e) {
  const part = Number(e && e.serial && e.serial.part);
  if (part > 0) return part;
  const m = String((e && e.movie_title) || '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .match(/(\d+)\D*$/);
  return m ? Number(m[1]) : NaN;
}

/** @param {string} body */
function episodesFirstToLast(body) {
  /** @type {Gateway.SeriesReply | null} */
  let j;
  try {
    j = JSON.parse(body);
  } catch {
    return body;
  }
  const list = j && j.data && j.data.episodeBySeason && j.data.episodeBySeason.data;
  if (!Array.isArray(list) || list.length < 2) return body;
  if (!(episodePart(list[0]) > episodePart(list[list.length - 1]))) return body;
  list.reverse();
  return JSON.stringify(j);
}

// Filimo's TV player only reads moviePseudo.stream, preferring the 720p label. Its MP4
// links fail outside Iran, so supply the HLS master whenever the watch reply includes one.
/** @param {string} body */
function preferHls(body) {
  /** @type {Gateway.WatchReply | null} */
  let j;
  try {
    j = JSON.parse(body);
  } catch {
    return body;
  }
  // The TV app gets a flat reply (fields under data); other callers get JSON:API (data.attributes).
  const a = j && j.data && (j.data.attributes || j.data);
  if (!a || !Array.isArray(a.movie_src)) return body;
  /** @param {Gateway.Source | null} s @returns {s is Gateway.Playable} */
  const isHls = (s) => !!s && typeof s.src === 'string' && !!s.src.trim() && ((typeof s.type === 'string' && /mpegurl/i.test(s.type)) || /\.m3u8/i.test(s.src));
  const hls = a.movie_src.flat().find(isHls);
  if (!hls) return body;
  // The TV API returns both flat sources and groups, sometimes with empty entries.
  /** @param {Gateway.Source} s */
  const preferred = (s) => ({ ...s, default: true });
  a.movie_src = a.movie_src.flatMap(
    /** @returns {(Gateway.Source | Gateway.Source[])[]} */ (group) => {
      if (!Array.isArray(group)) return isHls(group) ? [preferred(group)] : [];
      const sources = group.filter(isHls).map(preferred);
      return sources.length ? [sources] : [];
    }
  );
  if (!a.moviePseudo || typeof a.moviePseudo !== 'object' || Array.isArray(a.moviePseudo)) a.moviePseudo = {};
  a.moviePseudo.stream = [{ src: hls.src, type: 'application/x-mpegURL', label: '720p', default: true }];
  return JSON.stringify(j);
}

/** @param {string} s @param {string} origin */
function unrewrite(s, origin) {
  const pairs = [
    [`${origin}/__w`, 'https://www.filimo.com'],
    [`${origin}/__a`, 'https://api.filimo.com'],
    [origin, 'https://tv.filimo.com'],
  ];
  for (const [from, to] of pairs) {
    s = s.split(from).join(to).split(encodeURIComponent(from)).join(encodeURIComponent(to));
  }
  return s;
}

// Rewrites Sheyda's API hosts and its own absolute address in the site's HTML and JS, plain and
// JSON-escaped. Phone links, images and CDN hosts stay direct.
/** @param {string} body @param {string} origin */
function sheydaRewrite(body, origin) {
  const esc = origin.replace(/\//g, '\\/');
  for (const { pattern, prefix } of SHEYDA_ROUTES) {
    body = body
      .replace(new RegExp(`https?://${pattern}`, 'gi'), origin + prefix)
      .replace(new RegExp(`https?:\\\\/\\\\/${pattern}`, 'gi'), esc + prefix.replace(/\//g, '\\/'));
  }
  return body;
}

// The /__s/<sub> pairs go first, ahead of the bare TV origin.
/** @param {string} s @param {string} origin */
function sheydaUnrewrite(s, origin) {
  for (const { prefix, host } of SHEYDA_ROUTES) {
    const from = origin + prefix;
    const to = 'https://' + host;
    s = s.split(from).join(to).split(encodeURIComponent(from)).join(encodeURIComponent(to));
  }
  return s;
}

// Namava selects its API and cookie domain from the page hostname. On a LAN host
// select the normal Iranian TV site and let the browser set host-only cookies.
// Leave the router's other hostname checks, phone links and CDN URLs alone.
/** @param {string} body @param {string} origin @param {Pick<Gateway.Route, "prefix">} route */
function namavaRewrite(body, origin, route) {
  if (route.prefix) return body;
  return body
    .replace(/return window\.location\.hostname;(?=try\{return new URL\(["']https:\/\/www\.namava\.ir["']\))/g, 'return "tv.namava.ir";')
    .replace(/cookieDomain:["']\.namava\.ir["']/g, 'cookieDomain:""')
    .replace(/https?:\/\/tv\.namava\.ir(?=[/?#"'\s]|$)/gi, origin);
}

// Injected into every page of its site, ahead of the site's own scripts.
const FILIMO_SHIM = shimFor([
  ['^https?://(www\\.)?filimo\\.com(?![\\w.-])', '/__w'],
  ['^https?://api\\.filimo\\.com(?![\\w.-])', '/__a'],
]);
// The launcher avoids a cached 301 for /. Restore the home URL before the router runs.
// replaceState only fixes history. Refresh the cache too, for full navigations back to /.
const SHEYDA_SHIM = shimFor(
  SHEYDA_ROUTES.map(({ pattern, prefix }) => [`^https?://${pattern}`, prefix]),
  `if(location.pathname==='/'&&location.search==='?tvlaunch=ir'){
  history.replaceState(history.state,'','/'+location.hash);
  if(window.fetch)fetch('/',{cache:'reload',redirect:'error',headers:{Accept:'text/html'}}).catch(function(){});
}`
);
/** @type {{ namava: Gateway.Site, filimo: Gateway.Site, sheyda: Gateway.Site }} */
const SITES = {
  namava: {
    name: 'namava',
    port: NAMAVA_PORT,
    home: 'tv.namava.ir',
    media: false,
    routes: [
      { prefix: '/__n', host: 'www.namava.ir', iran: false },
      { prefix: '', host: 'tv.namava.ir', iran: false },
    ],
    shim: shimFor([['^https?://www\\.namava\\.ir(?=/api(?:/|[?#]|$))', '/__n']]),
    rewrite: namavaRewrite,
    unrewrite: (s, origin) => s.split(origin).join('https://tv.namava.ir'),
  },
  filimo: {
    name: 'filimo',
    port: PORT,
    home: 'tv.filimo.com',
    routes: ROUTES,
    media: true,
    shim: FILIMO_SHIM,
    rewrite: (body, origin) => rewriteText(body, origin),
    unrewrite: (s, origin) => unrewrite(s, origin),
  },
  sheyda: {
    name: 'sheyda',
    port: SHEYDA_PORT,
    home: SHEYDA_ROUTES[SHEYDA_ROUTES.length - 1].host,
    routes: SHEYDA_ROUTES,
    media: false,
    shim: SHEYDA_SHIM,
    // API replies carry the video links, which must stay direct, so only the site's own files change.
    rewrite: (body, origin, route) => (route.prefix === '' ? sheydaRewrite(body, origin) : body),
    unrewrite: (s, origin) => sheydaUnrewrite(s, origin),
  },
};
// The shim and the shared remote-fix script go right after <head>, ahead of every site script.
/** @param {string} html @param {Pick<Gateway.Site, "name" | "shim">} site */
function injectHtml(html, site) {
  return html.replace(/<head(\s[^>]*)?>/i, (m) => m + site.shim + `<script src="/__tvfix.js" data-site="${site.name}"></script>`);
}

/** @param {string} v */
function fixSetCookie(v) {
  return v
    .replace(/;\s*domain=[^;]*/gi, '')
    .replace(/;\s*secure/gi, '')
    .replace(/;\s*samesite=none/gi, '; SameSite=Lax');
}

/** @param {Buffer} buf @param {string | undefined} enc */
function decode(buf, enc) {
  if (enc === 'gzip') return zlib.gunzipSync(buf);
  if (enc === 'br') return zlib.brotliDecompressSync(buf);
  if (enc === 'deflate') return zlib.inflateSync(buf);
  return buf;
}

// Debug channel for the TV (the Tizen 10 web inspector does not open). tvfix.js polls the queued
// commands, runs them and posts reports. Read per request, so the env can change in tests.
const debugOn = () => process.env.TVFIX_DEBUG === '1';
const debugLog = () => process.env.TVFIX_DEBUG_LOG || nodePath.join(__dirname, 'gateway-debug.log');
const DEBUG_KEEP = 200;
const DEBUG_MAX_BODY = 10 * 1024 * 1024;
/** @type {Record<string, Gateway.DebugState | undefined>} */
const debugState = {};

/** @param {import("http").IncomingMessage} req @param {(text: string | null) => void} cb */
function readBody(req, cb) {
  /** @type {Buffer[]} */
  const chunks = [];
  let size = 0;
  req.on('data', (/** @type {Buffer} */ c) => {
    size += c.length;
    if (size <= DEBUG_MAX_BODY) chunks.push(c);
  });
  req.on('end', () => cb(size > DEBUG_MAX_BODY ? null : Buffer.concat(chunks).toString('utf8')));
}

/** @param {Gateway.Site} site @param {import("http").IncomingMessage} req @param {import("http").ServerResponse} res @param {string} url */
function debugRoute(site, req, res, url) {
  /** @param {number} status @param {unknown} obj */
  const json = (status, obj) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(obj));
  };
  if (!debugOn()) {
    res.writeHead(404);
    return res.end('not found');
  }
  const d = debugState[site.name] || (debugState[site.name] = { cmds: [], reports: [], seq: 0, cmdSeq: 0 });
  const u = new URL(url, 'http://gateway');
  if (req.method === 'GET' && u.pathname === '/__dbg/cmd') {
    const out = d.cmds;
    d.cmds = [];
    return json(200, out);
  }
  if (req.method === 'GET' && u.pathname === '/__dbg/reports') {
    const since = Number(u.searchParams.get('since') || 0);
    return json(
      200,
      d.reports.filter((r) => r.seq > since)
    );
  }
  if (req.method !== 'POST' || (u.pathname !== '/__dbg/cmd' && u.pathname !== '/__dbg/report')) return json(404, { error: 'unknown' });
  readBody(req, (text) => {
    /** @type {{ id?: unknown, js?: unknown, value?: unknown } | null} */
    let body;
    try {
      body = JSON.parse(text || '');
    } catch {
      return json(400, { error: 'bad json' });
    }
    if (!body || typeof body !== 'object') return json(400, { error: 'bad json' });
    if (u.pathname === '/__dbg/cmd') {
      if (typeof body.js !== 'string') return json(400, { error: 'js missing' });
      const cmd = { id: String(body.id || `c${++d.cmdSeq}`), js: body.js };
      d.cmds.push(cmd);
      return json(200, { id: cmd.id });
    }
    const rep = { ...body, seq: ++d.seq, at: new Date().toISOString() };
    d.reports.push(rep);
    if (d.reports.length > DEBUG_KEEP) d.reports.splice(0, d.reports.length - DEBUG_KEEP);
    /** @type {{ site: string, value?: unknown }} */
    const logged = { site: site.name, ...rep };
    if (typeof logged.value === 'string' && logged.value.length > 2000) logged.value = logged.value.slice(0, 2000) + '…';
    fs.appendFile(debugLog(), JSON.stringify(logged) + '\n', () => {});
    return json(200, { seq: rep.seq });
  });
}

/** @param {string} t */
const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// A page request must reach the vendor unconditionally: their HTML keeps one ETag for months
// (Filimo's dates from 2025-12), so a TV that cached a page before the gateway injected tvfix
// would get a 304 and keep the old page without the fix.
/** @template {import("http").IncomingHttpHeaders} H @param {H} headers */
function noHtmlValidators(headers) {
  if (!/text\/html/i.test(String(headers.accept || ''))) return headers;
  delete headers['if-none-match'];
  delete headers['if-modified-since'];
  return headers;
}

/** @param {Gateway.Site} site @returns {(req: import("http").IncomingMessage, res: import("http").ServerResponse) => void} */
function handler(site) {
  const homeRe = new RegExp(`^https?://${escapeRe(site.home)}`, 'i');
  return (req, res) => {
    const url = /** @type {string} */ (req.url); // always set on a request
    const ip = req.socket.remoteAddress || '';
    if (!ALLOW.some((p) => ip.startsWith(p))) {
      res.writeHead(403);
      return res.end('forbidden');
    }
    if (url === '/__health') {
      res.writeHead(200);
      return res.end('ok');
    }
    if (url === '/__tvfix.js') {
      res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'no-cache' });
      return res.end(TVFIX);
    }
    if (url === '/__dbg' || url.startsWith('/__dbg/')) return debugRoute(site, req, res, url);

    const route = routeFor(site, url);
    const origin = `http://${req.headers.host}`;
    // The vendors check return/redirect URLs (SSO sign-in) against their own hosts, so outgoing URLs
    // that name the gateway get the real addresses back, plain and URL-encoded.
    const suffix = url.slice(route.prefix.length);
    const path = site.unrewrite(suffix.startsWith('/') ? suffix : '/' + suffix, origin);

    /** @type {import("http").IncomingHttpHeaders} */
    const headers = { ...req.headers, host: route.host, 'accept-encoding': 'gzip, deflate, br' };
    if (headers.origin) headers.origin = 'https://' + site.home;
    headers.referer = 'https://' + site.home + '/';
    delete headers.connection;
    noHtmlValidators(headers);

    /** @param {Error} err */
    const upstreamFailed = (err) => {
      if (res.writableEnded || res.destroyed) return;
      if (res.headersSent) return res.destroy(); // partial media cannot be replaced with a 502
      res.writeHead(502);
      res.end('gateway: ' + err.message);
    };
    // Filimo intermittently returns its crane page even for JS chunks. Replay only
    // bodyless reads of the TV shell, never API calls, media or an Iranian tunnel.
    const retryShell =
      site === SITES.filimo &&
      route.host === site.home &&
      req.method === 'GET' &&
      !headers['transfer-encoding'] &&
      !Number(headers['content-length']) &&
      !headers.range &&
      /^(?:\/(?:fa|en)?\/?|\/[^?]+\.(?:js|css))$/.test(path.split('?')[0]);
    const delays = [500, 1000, 2000];
    /** @param {Error | null} err @param {import("tls").TLSSocket | null} [socket] @param {number} [attempt] */
    const send = (err, socket, attempt = 0) => {
      if (res.destroyed || res.writableEnded) return;
      if (err) {
        console.error(new Date().toISOString(), route.host, path, err.message);
        return upstreamFailed(err);
      }
      /** @type {https.RequestOptions} */
      const opts = { host: route.host, path, method: req.method, headers, servername: route.host };
      if (socket) opts.createConnection = () => socket;
      else opts.agent = https.globalAgent;
      let discarded = false;
      const up = https.request(opts, (ur) => {
        const status = /** @type {number} */ (ur.statusCode); // always set on a response
        if (retryShell && attempt < delays.length && [502, 503, 504].includes(status) && ur.headers['retry-after'] === undefined) {
          discarded = true;
          ur.on('error', () => {}); // A reset on this discarded response cannot fail its replacement.
          ur.resume();
          setTimeout(() => send(null, null, attempt + 1), delays[attempt]);
          return;
        }
        // A reset after headers arrives on the response, even for buffered HTML and JSON.
        ur.on('error', upstreamFailed);
        /** @type {import("http").IncomingHttpHeaders & { 'content-length'?: string }} */
        const h = { ...ur.headers };
        delete h['strict-transport-security'];
        delete h['content-security-policy'];
        delete h['access-control-allow-origin'];
        delete h['access-control-allow-credentials'];
        delete h['x-frame-options'];
        delete h['referrer-policy'];
        if (h['set-cookie']) h['set-cookie'] = h['set-cookie'].map(fixSetCookie);
        if (h.location) h.location = site.rewrite(h.location, origin, { prefix: '' }).replace(homeRe, origin);
        const type = String(h['content-type'] || '');
        const textual = /text\/html|javascript|json|mpegurl|text\/plain/i.test(type);
        if (!textual) {
          res.writeHead(status, h);
          return ur.pipe(res);
        }
        /** @type {Buffer[]} */
        const chunks = [];
        ur.on('data', (/** @type {Buffer} */ c) => chunks.push(c));
        ur.on('end', () => {
          /** @type {string} */
          let body;
          try {
            body = decode(Buffer.concat(chunks), h['content-encoding']).toString('utf8');
          } catch (e) {
            res.writeHead(502);
            return res.end('gateway: decode ' + /** @type {Error} */ (e).message);
          }
          body = site.rewrite(body, origin, route);
          if (site.media) {
            if (/mpegurl/i.test(type) || /\.m3u8/i.test(path)) body = reorderMaster(body);
            if (/\/partner\/TV\/movie\/uid\//i.test(path)) body = episodesFirstToLast(body);
            if (/\/partner\/TV\/watch\//i.test(path)) {
              const before = body.length;
              body = preferHls(body);
              console.log(new Date().toISOString(), req.method, path, 'watch', before, '->', body.length, type);
            }
          }
          if (/text\/html/i.test(type)) {
            body = injectHtml(body, site);
            // The page now differs from the vendor's, so their validators no longer describe it.
            delete h.etag;
            delete h['last-modified'];
          }
          delete h['content-encoding'];
          delete h['transfer-encoding'];
          h['content-length'] = String(Buffer.byteLength(body));
          res.writeHead(status, h);
          res.end(body);
        });
      });
      up.setTimeout(30000, () => up.destroy(new Error('upstream timeout')));
      up.on('error', (error) => {
        if (!discarded) upstreamFailed(error);
      });
      if (attempt) up.end();
      else req.pipe(up);
    };

    if (route.iran) iranTunnel(route.host, send);
    else send(null, null);
  };
}

// Filimo leaves through Iran; the other sites go direct.
/** @param {string} [host] */
function start(host = '0.0.0.0') {
  return [SITES.filimo, SITES.namava, SITES.sheyda].map((site) => {
    const exit = site === SITES.filimo ? `Iran exit ${IRAN_PROXY.href}` : 'direct';
    return http.createServer(handler(site)).listen(site.port, host, () => console.log(`${site.name} gateway on :${site.port}, ${exit}`));
  });
}

module.exports = {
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
  start,
};
if (require.main === module) start();
