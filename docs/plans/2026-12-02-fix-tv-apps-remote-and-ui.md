# Fix remote navigation and UI bugs in the Filimo and Sheyda Samsung TV apps

**Goal:** Fix remote navigation and UI bugs in the Filimo and Sheyda Samsung TV apps
**Status:** in_progress
**Created:** 2026-12-02
**Execution:** Use `/execute-plan-md <path-to-this-file>` to run this plan task-by-task.

## Status at PR (2026-12-02)

The task boxes below predate Revisions 1 and 2 (inspector reached with `scripts/tv-open.sh`, `tv-key.js` unusable), so they are left as written. What is done and checked on the TV:

- [x] Gateway serves Filimo (8090) and Sheyda (8091) and injects `tvfix.js` into both.
- [x] Back: one level per press; on the home screen it exits the app (both apps).
- [x] Filimo media keys drive its player; tvfix leaves Filimo's own player zones alone.
- [x] Arrow fallback only in players and overlays, so it no longer fights either site's own navigation.
- [x] Sheyda text at 125% with a one-line menu (option B).
- [x] Filimo search: TV system keyboard kept shut; Filimo keyboard redrawn as a centred alphabet grid (option A).
- [x] Hands-free TV access: `scripts/tv-open.sh` plus `scripts/tv-cdp.js`.
- [x] `TVFIX_DEBUG` removed from the Home Mac gateway plist.
- [x] Sheyda player and media keys on the TV (2026-12-04): Play, Pause, Play/Pause, fast-forward and rewind drive the episode player; Back leaves the player; the live channel plays and pauses. Back on the quality dialog left the player; it now closes the dialog (Sheyda adapter `closeText`).

---

## Architecture

The gateway (`gateway/server.js`) becomes a two-site proxy in one process: Filimo on 8090 (API through the Iran exit, as now) and Sheyda on 8091 (all direct). It injects one shared script, `gateway/tvfix.js`, into every HTML page of both sites; that script remaps the Samsung remote's Back and media keys, makes player and menu controls reachable with the arrows, and draws a focus ring. Layout and text-input fixes wait for an on-TV reproduction and Ali's A/B/C pick.

---

## Phase 1: Gateway serves both sites and injects the fix script

> Constants for every phase. Worktree: `/Users/aliirani/.t3/worktrees/persian-vod-tv/t3-ad83535c-daca98baadf4445c`, branch `t3/fix-buggy-grill-me`. Ports: Filimo `8090` (env `PORT`), Sheyda `8091` (env `SHEYDA_PORT`), one node process. TV `192.168.1.67`, sdb port `26101`. Live gateway: ssh `personal-mac`, dir `~/filimo-tv` (flat: `server.js` next to `tvfix.js`), label `com.aliirani.filimo-gateway`, node at `/opt/homebrew/bin/node` (not on the ssh PATH). Key codes: Back `10009`, Enter `13`, Left/Up/Right/Down `37/38/39/40`, MediaPlayPause `10252`, MediaPlay `415`, MediaPause `19`, MediaStop `413`, MediaRewind `412`, MediaFastForward `417`.
> Every code task is red, green, refactor: write the failing assertion, run `node gateway/test.js` and see it fail, implement, run again, tidy. No new npm dependencies anywhere.
> Vendor bundles change on every vendor deploy. Never hardcode a minified name, chunk hash or CSS-module class from them; use behaviour, roles and the stable class names listed in the tasks.

### Task 1.1: Per-site table and Sheyda routes
**Files:** Modify: `gateway/server.js`, `gateway/test.js`
- [x] Red: in `gateway/test.js` import `SITES`, `routeFor`, `sheydaRewrite`, `sheydaUnrewrite` from `./server` and assert, with `o = 'http://192.168.0.10:8091'`:
  - `SITES.filimo.port === 8090`, `SITES.sheyda.port === 8091`, `SITES.sheyda.home === 'tv.sheyda.tv'`.
  - `routeFor(SITES.sheyda, '/__s/api/query').host === 'api.sheyda.tv'`, and the same for `mikasa`, `accounts`, `playpal`, `gaze`, `analytics`, `support`; `routeFor(SITES.sheyda, '/watch-list').host === 'tv.sheyda.tv'`; `routeFor(SITES.sheyda, '/__s/evil/x').host === 'tv.sheyda.tv'` (unknown subdomain is not proxied).
  - `routeFor(SITES.filimo, '/__a/x').host === 'api.filimo.com'` and `.iran === true`; every Sheyda route has `iran === false`.
  - `sheydaRewrite('"https://api.sheyda.tv/query"', o) === '"' + o + '/__s/api/query"'`; the JSON-escaped form `https:\/\/mikasa.sheyda.tv\/graphql` maps to the escaped gateway form; `https://www.sheyda.tv/download`, `https://static-s.sheyda.tv/site-assets/logo.svg` and `https://sheyda.tv/atv` stay unchanged.
  - `sheydaRewrite` also maps the site's own absolute host, plain and JSON-escaped: `'"https://tv.sheyda.tv/x"'` becomes `'"' + o + '/x"'` (`c453-<hash>.js` does `window.location.href = "https://tv.sheyda.tv" + path` after a token refresh, which would leave the gateway origin and drop tvfix and the localStorage tokens).
  - `sheydaUnrewrite('/x?r=' + encodeURIComponent(o + '/a'), o) === '/x?r=' + encodeURIComponent('https://tv.sheyda.tv/a')`, and `sheydaUnrewrite(o + '/__s/api/x', o) === 'https://api.sheyda.tv/x'` (replace the `/__s/<sub>` pairs before the bare origin).
- [x] First, before any code: `cp ~/Downloads/Coding/personal/persian-vod-tv/config.local.sh ./config.local.sh` (gitignored; Task 1.4 needs it) and commit this plan file (`docs(plans): fix TV apps remote and UI`), so later `git status` gates stay clean.
- [x] Green: in `gateway/server.js` add `SHEYDA_PORT = Number(process.env.SHEYDA_PORT || 8091)`, `SHEYDA_SUBS = ['api','mikasa','accounts','playpal','gaze','analytics','support']`, `SHEYDA_ROUTES` (one `{ prefix: '/__s/<sub>', host: '<sub>.sheyda.tv', iran: false }` per sub, then `{ prefix: '', host: 'tv.sheyda.tv', iran: false }`), `sheydaRewrite(body, origin)`, `sheydaUnrewrite(s, origin)`, and `routeFor(site, url)` (the existing `ROUTES.find(...)` logic, last route as default).
- [x] Add `const SITES = { filimo: {...}, sheyda: {...} }`. Each site: `name`, `port`, `home`, `routes`, `rewrite(body, origin, route)`, `unrewrite(s, origin)`, `media` (boolean). Filimo: `rewrite` calls the existing `rewriteText` for every route, `media: true`. Sheyda: `rewrite` calls `sheydaRewrite` only when `route.prefix === ''` (the site's own HTML and JS), returns the body untouched for `/__s/*` replies (API JSON carries the video links, which must stay direct), `media: false`.
- [x] Keep the exported signatures `reorderMaster`, `preferHls`, `rewriteText(body, origin)`, `unrewrite(s, origin)` exactly as they are; add the new names to `module.exports`.
- [x] Verify: `node gateway/test.js` prints `gateway tests: ok` and exits 0.
- [x] Commit: `feat(gateway): add per-site table and Sheyda routes`

### Task 1.2: Inject the shim and tvfix.js into every HTML page
**Files:** Create: `gateway/tvfix.js` (stub), Modify: `gateway/server.js`, `gateway/test.js`
- [x] Red: assert in `gateway/test.js`:
  - `shimFor(pairs, extra)` returns a `<script>` string (`extra` is optional code appended inside it; Task 3.2 Contingency B uses it). Run its body in `vm.runInNewContext` with a context that has a fake `XMLHttpRequest` (prototype `open` records its URL), a fake `fetch`, a stub `Request` class, `location = { origin: o }`, and `ctx.window = ctx` (the shim reads `window.fetch`). For `SITES.sheyda.shim`, `open('POST', 'https://api.sheyda.tv/query')` records `o + '/__s/api/query'` and `https://cdn.example/v.m3u8` is unchanged. For `SITES.filimo.shim`, `https://api.filimo.com/x` records `o + '/__a/x'`.
  - `injectHtml('<html><head><title>x</title></head></html>', SITES.sheyda)` contains `SITES.sheyda.shim` followed directly by `<script src="/__tvfix.js" data-site="sheyda"></script>`, both right after `<head>`; the Filimo call carries `data-site="filimo"`; a body with no `<head` returns unchanged; `<header class="x">` is not matched (use `/<head(\s[^>]*)?>/i`, not the current `/<head[^>]*>/i`).
- [x] Green: add `shimFor(pairs)` (generalise the current `SHIM`; `pairs` is `[[regexSource, prefix], ...]`), set `SITES.filimo.shim = shimFor(<the two current Filimo patterns>)` and `SITES.sheyda.shim = shimFor(<one pattern per SHEYDA_SUBS entry>)`, delete the old `SHIM` constant, add `injectHtml(html, site)`.
- [x] Create `gateway/tvfix.js` as a stub: `'use strict'; if (typeof module === 'object' && module.exports) module.exports = {};` (Phase 2 fills it).
- [x] In `server.js` add `const fs = require('fs'); const nodePath = require('path');` (the handler already has a local `const path`, so do not name the module `path`), load it once at module top with `fs.readFileSync(nodePath.join(__dirname, 'tvfix.js'))` and answer `GET /__tvfix.js` (before routing, next to `/__health`) with status 200, `content-type: application/javascript; charset=utf-8`, `cache-control: no-cache`.
- [x] Verify: `node gateway/test.js` prints `gateway tests: ok`.
- [x] Commit: `feat(gateway): inject shared tvfix script into proxied HTML`

### Task 1.3: Second listener and per-site request handling
**Files:** Modify: `gateway/server.js`, `gateway/test.js`
- [x] Refactor the `http.createServer` callback into `handler(site)` that returns `(req, res)`. Replace each Filimo-only line with the site's field:
  - route lookup: `routeFor(site, req.url)`; path: `site.unrewrite(...)`.
  - upstream `origin` header: `'https://' + site.home`; `referer`: `'https://' + site.home + '/'`.
  - `location` header: `site.rewrite(h.location, origin, { prefix: '' })`, then replace the anchored `^https?://<site.home escaped>` with `origin` (keep today's anchored regex form).
  - body: `site.rewrite(body, origin, route)`; `reorderMaster` and `preferHls` only when `site.media`; HTML: `injectHtml(body, site)`.
  - also delete the upstream `x-frame-options` and `referrer-policy` reply headers (the second one lets Task 3.2 set its own).
- [x] In the `require.main === module` block start one server per site: `http.createServer(handler(SITES.filimo)).listen(SITES.filimo.port, '0.0.0.0')`, the same for Sheyda, and log both ports. Update the header comment of the file (routes for both sites, env `SHEYDA_PORT`).
- [x] Red/green: export `handler`; in `gateway/test.js` call `handler(SITES.sheyda)` with a fake `req` (`url: '/__health'`, `socket.remoteAddress: '127.0.0.1'`) and a fake `res`, assert status 200 and body `ok`; the same for `/__tvfix.js` (status 200, javascript content type); `remoteAddress: '8.8.8.8'` gives 403.
- [x] Verify (local, read-only against the vendors): run `PORT=18090 SHEYDA_PORT=18091 node gateway/server.js &`, then
  - `curl -s http://127.0.0.1:18091/ | grep -c '__tvfix.js" data-site="sheyda"'` prints `1`.
  - `B=$(curl -s http://127.0.0.1:18091/ | grep -oE '/main-[a-f0-9]+\.js'); curl -s "http://127.0.0.1:18091$B" | grep -c 'https://api.sheyda.tv'` prints `0`, and `grep -c '127.0.0.1:18091/__s/api'` on the same body prints `1` or more.
  - `curl -s -X POST http://127.0.0.1:18091/__s/api/query -H 'content-type: application/json' -H 'x-source-p: 202316' --data '{"query":"query { getLiveChannels(page: 1) { status { statusCode } } }"}' | grep -c statusCode` prints `1` (Sheyda's own JSON reply, a 412 "no permission" error without a device id, which proves the route reaches `api.sheyda.tv`).
  - `curl -s http://127.0.0.1:18090/fa | grep -c 'data-site="filimo"'` prints `1`.
  - `node gateway/test.js` prints `gateway tests: ok`. Kill the local server afterwards.
- [x] Commit: `feat(gateway): serve Sheyda on its own port`

### Task 1.4: Shared launcher, Sheyda through the gateway, tv.sh
**Files:** Create: `apps/launcher.js`, `scripts/gateways.sh`, Modify: `apps/filimo/index.html`, `apps/sheyda/index.html`, `apps/filimo/config.xml`, `apps/sheyda/config.xml`, `scripts/tv.sh`, `gateway/test.js`
- [x] Red: in `gateway/test.js` require `../apps/launcher.js` and assert the pure function `launcherAction({ navType, persisted })`: `{ navType: 'navigate', persisted: false }` gives `'start'`; `{ navType: 'reload', persisted: false }` gives `'start'`; `{ navType: 'back_forward', persisted: false }` gives `'exit'`; `{ navType: 'navigate', persisted: true }` gives `'exit'`. Only the way the page was reached decides; no stored flag, so a fresh app launch can never exit itself.
- [x] Green: write `apps/launcher.js` (ES5, no build). It reads `window.APP = { title, gateway, path }` and holds everything that `apps/filimo/index.html` has inline today: `registerKey` for the six media key names in a try/catch, keydown (`10009` exits through `tizen.application.getCurrentApplication().exit()`, `13` retries), `fail()` with the Persian retry text (title from `APP.title`), `start()` with the `/__health` check and 5 s timeout. Two changes from today:
  - on success it navigates with `location.href = APP.gateway + APP.path` (not `location.replace`), so the launcher stays as the first session-history entry.
  - one trigger only, `window.addEventListener('pageshow', ...)` (it fires on the first load and on a back-forward-cache restore; do not also call `start()` at the end of the script or on `load`, or the health check runs twice). The handler calls `launcherAction({ navType: performance.getEntriesByType('navigation')[0].type, persisted: event.persisted })`; `'exit'` calls the tizen exit, `'start'` calls `start()`.
  - export `launcherAction` when `module` exists, and wrap ALL browser code (reading `window.APP`, `addEventListener`, `registerKey`) in `if (typeof window !== 'undefined')`, or the Node `require` throws `window is not defined`. Guard `performance.getEntriesByType('navigation')[0]` (may be undefined; treat as `'navigate'`).
- [x] `apps/filimo/index.html`: keep the markup and styles, replace the inline script with `<script>window.APP = { title: 'فیلیمو', gateway: '__GATEWAY__', path: '/fa' };</script><script src="launcher.js"></script>`.
- [x] `apps/sheyda/index.html`: same structure and styles as Filimo's, `APP = { title: 'شیدا', gateway: '__GATEWAY__', path: '/' }`. Persian text follows `~/.claude/conventions/persian-writing.md`.
- [x] Both `config.xml`: `version="0.2.0"`. Nothing else changes (`access origin="*"` and `allow-navigation *` already cover the LAN origin).
- [x] Create `scripts/gateways.sh` (sourced by `tv.sh` and `deploy-gateway.sh`, one place for the derivation): sets `GATEWAY_SHEYDA="${GATEWAY_SHEYDA:-$(printf %s "$GATEWAY" | sed -E 's#:[0-9]+/?$##'):8091}"`.
- [x] `scripts/tv.sh`: after `cp -R "apps/$APP" "$OUT/app"` add `cp apps/launcher.js "$OUT/app/"`. Source `scripts/gateways.sh`; `GW="$GATEWAY"`, for `sheyda` `GW="$GATEWAY_SHEYDA"`; substitute `__GATEWAY__` with `$GW`. Update the usage comment.
- [x] Verify (config.local.sh is sourced after env, so use its real `GATEWAY` host, `G=$(. ./config.local.sh; printf %s "$GATEWAY" | sed -E 's#:[0-9]+/?$##')`): `scripts/tv.sh sheyda --package-only` prints `wgt: <dir>/sheyda.wgt`; `unzip -p <dir>/sheyda.wgt index.html | grep -c "$G:8091"` prints `1`; `unzip -l <dir>/sheyda.wgt | grep -c launcher.js` prints `1`; the same two checks for `filimo` show port `8090`; `node gateway/test.js` prints `gateway tests: ok`.
- [x] Commit: `feat(apps): route Sheyda through the gateway with a shared launcher`

### Task 1.5: Deploy script, config example and READMEs
**Files:** Modify: `scripts/deploy-gateway.sh`, `config.example.sh`, `README.md`, `README.fa.md`, `launchd/local.persian-vod-tv.gateway.plist` (comment only), `.gitignore`
- [x] `scripts/deploy-gateway.sh`: header comment lists `GATEWAY_LABEL` and `GATEWAY_SHEYDA`; `scp -q gateway/server.js gateway/tvfix.js "$HOST:$DIR/"`; kickstart with `ssh "$HOST" "launchctl kickstart -k gui/\$(id -u)/${GATEWAY_LABEL:-local.persian-vod-tv.gateway}"`; source `scripts/gateways.sh`; after `sleep 2` health-check both ports (`$GATEWAY_SHEYDA`) as four separate lines: `curl -sf -m 10 "$GATEWAY/__health"`, `echo " filimo gateway up"`, `curl -sf -m 10 "$GATEWAY_SHEYDA/__health"`, `echo " sheyda gateway up"`. Do not join them with `&&`: `set -e` ignores a failure inside an `&&` list, so a dead port would pass silently. A good run prints `ok filimo gateway up` and `ok sheyda gateway up`.
- [x] `config.example.sh`: add `GATEWAY_SHEYDA=http://192.168.0.10:8091   # optional; default is GATEWAY's host on port 8091` and `GATEWAY_LABEL=local.persian-vod-tv.gateway   # LaunchAgent label on the gateway machine (optional)`.
- [x] Plist template: only add `SHEYDA_PORT` to the leading comment as an optional variable; the job itself needs no change (same process).
- [x] `.gitignore`: add `evidence/`.
- [x] `README.md`: table row for Sheyda becomes "Yes: its API accepts browser calls only from its own origin, and the remote fixes are injected by the gateway"; rename the section to "The gateway"; extend the ASCII diagram with `:8091 ──> tv.sheyda.tv and *.sheyda.tv API hosts (direct)` and `video ──> Sheyda CDN (direct)`; state that only Filimo's API uses `IRAN_PROXY`; add one paragraph on `gateway/tvfix.js` (Back, media keys, focus); install step 4 says both apps need `GATEWAY`; note the one-time Sheyda sign-in after upgrading.
- [x] `README.fa.md`: mirror the same changes. Read `~/.claude/conventions/persian-writing.md` first and name the register before writing.
- [x] Verify: `sh -n scripts/deploy-gateway.sh && sh -n scripts/tv.sh` print nothing and exit 0; `grep -c 8091 README.md README.fa.md config.example.sh` shows at least 1 per file; `grep -c 'GATEWAY_LABEL' scripts/deploy-gateway.sh` prints `2`; `sh -c 'set -e; curl -sf -m 2 http://127.0.0.1:1/__health; echo up'; echo "exit=$?"` prints `exit=7` and no `up` (the line pattern the script now uses fails loudly on a dead port).
- [x] Commit: `chore(deploy): copy tvfix.js, honour GATEWAY_LABEL, check both ports, update docs`

### Task 1.6: Debug channel (replaces the Tizen web inspector)
> Added 2026-12-02 during execution: on this TV (Tizen 10) `sdb shell 0 debug <app>` replies `closed` even after `setRWIAppID`, and no inspector port opens, so `tv-cdp.js` cannot work. The injected script talks to the gateway instead.
**Files:** Modify: `gateway/server.js`, `gateway/tvfix.js`, `gateway/test.js`; Create: `scripts/tv-dbg.js`
- [x] Gateway, only when env `TVFIX_DEBUG=1` (off by default: anyone on the LAN could drive it): `POST /__dbg/report` stores the JSON body in a per-site ring buffer (last 200) and appends it to `gateway-debug.log` next to `server.js`; `GET /__dbg/cmd` returns and clears the queued commands for that site (`[]` when none); `POST /__dbg/cmd` (from 127.0.0.1 or the LAN) queues `{ id, js }`; `GET /__dbg/reports?since=<id>` returns stored reports. With the env unset every `/__dbg/*` path is 404. Test both modes with the fake req/res pattern of Task 1.3.
- [x] tvfix.js: when the gateway answers `/__dbg/cmd` (probe once at install; 404 means off), poll it every 1 s; run each `js` with `(0, eval)`, report `{ id, ok, value | error }` (value JSON-stringified, max 200 KB). Also report every `keydown` (code, action, defaultPrevented) and `window.onerror`. A built-in command `snapshot` reports `{ url, innerWidth, innerHeight, devicePixelRatio, html: document.documentElement.outerHTML }` (scripts stripped) for desktop re-rendering.
- [x] `scripts/tv-dbg.js` (Node, no deps): `eval <site> '<js>'` posts a command to `http://<gateway>:<port>/__dbg/cmd`, waits up to 10 s for the matching report, prints its value; `tail <site>` streams reports; `snapshot <site> <out.png>` takes a `snapshot`, renders the HTML with a `<base href>` of the gateway origin at the reported viewport using the `agent-browser` skill, and saves the PNG (approximate: no video plane, no TV overscan).
- [x] Verify: `node gateway/test.js` prints `gateway tests: ok`; locally `TVFIX_DEBUG=1 PORT=18090 SHEYDA_PORT=18091 node gateway/server.js &`, open `http://127.0.0.1:18091/` in agent-browser, then `GATEWAY=http://127.0.0.1:18090 node scripts/tv-dbg.js eval sheyda 'location.port'` prints `"18091"`; without `TVFIX_DEBUG`, `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:18091/__dbg/cmd` prints `404`.
- [x] Commit: `feat(gateway): env-gated debug channel for the TV`

### Verification
- [x] `node gateway/test.js` prints `gateway tests: ok`.
- [x] The four curl checks of Task 1.3 pass against a local `PORT=18090 SHEYDA_PORT=18091` run.
- [x] Nothing is deployed yet: `ssh personal-mac 'ls ~/filimo-tv'` still lists no `tvfix.js`.

## Phase 2: tvfix.js (pure logic first, then DOM wiring)

> `gateway/tvfix.js` is one ES5 file with a UMD tail: in Node it sets `module.exports`; in the browser it reads `document.currentScript.getAttribute('data-site')` and calls `install(window, site)`. Tests live in `gateway/tvfix.test.js`, and `gateway/test.js` requires that file just before its final `console.log`, so one command runs everything.

### Task 2.1: Key map and Back decision
**Files:** Modify: `gateway/tvfix.js`, `gateway/test.js`; Create: `gateway/tvfix.test.js`
- [x] Red: assert `KEYS` (the twelve codes above by name: Back, Enter, four arrows, six media keys), `isHome(site, pathname, search)` and `keyAction(keyCode, state)` where `state = { site, pathname, search, overlayOpen, hasVideo, paused, fixFocus }`:
  - `isHome('filimo', '/fa', '')` true; `'/fa/'` true; `('filimo', '/fa', '?q=1')` false; `('filimo', '/fa/details/abc', '')` false; `('sheyda', '/', '')` true; `('sheyda', '/watch-list', '')` false.
  - Back `10009`: `overlayOpen` gives `{ do: 'close-overlay' }`; else home gives `{ do: 'exit' }`; else `{ do: 'back' }`.
  - Media keys with `hasVideo: true`: `10252` gives `play` when `paused`, else `pause`; `415` gives `play`; `19` gives `pause`; `413` gives `stop`; `412` gives `{ do: 'seek', delta: -10 }`; `417` gives `{ do: 'seek', delta: 10 }`. With `hasVideo: false` all six give `{ do: 'swallow' }`.
  - Arrows `37/38/39/40`: with `fixFocus: true` give `{ do: 'move', dir: 'left'|'up'|'right'|'down' }`; with `fixFocus: false` give `{ do: 'defer', dir }`. Enter `13`: `fixFocus: true` gives `{ do: 'click' }`, else `null`. Any other code gives `null`.
- [x] Green: implement `KEYS`, `HOME = { filimo: /^\/[a-z]{2}\/?$/, sheyda: /^\/?$/ }`, `isHome`, `keyAction`.
- [x] Verify: `node gateway/test.js` prints `gateway tests: ok`.
- [x] Commit: `feat(tvfix): key map and Back decision`

### Task 2.2: Media commands and exit plan
**Files:** Modify: `gateway/tvfix.js`, `gateway/tvfix.test.js`
- [x] Red: `seekTarget(current, duration, delta)` clamps to `[0, duration]` (`(5, 100, -10)` is `0`; `(95, 100, 10)` is `100`; `(50, NaN, 10)` is `60`). `applyMedia(video, action, goBack)` with a fake video `{ paused, currentTime, duration, play(), pause() }`: `play` calls `play()`; `pause` calls `pause()`; `seek` sets `currentTime` through `seekTarget`; `stop` calls `pause()` then `goBack()` once.
- [x] Red: `exitPlan({ hasTizen, navIndex, historyLength })` returns the ordered attempts. Exact expectations:
  - `({ hasTizen: true, navIndex: 2, historyLength: 5 })` gives `[{ how: 'tizen' }, { how: 'history', delta: -3 }, { how: 'close' }]`.
  - `({ hasTizen: false, navIndex: 0, historyLength: 2 })` gives `[{ how: 'history', delta: -1 }, { how: 'close' }]`.
  - `({ hasTizen: false, navIndex: undefined, historyLength: 4 })` gives `[{ how: 'history', delta: -3 }, { how: 'close' }]`.
  - Rule: the history delta is `-(navIndex + 1)` when `navIndex` is a number, because `navigation.currentEntry.index` is expected to count only same-origin entries (the first gateway page reports 0 and the launcher sits one entry before it); otherwise `-(historyLength - 1)`. Task 3.3 confirms the offset on the TV.
- [x] Green: implement the three functions.
- [x] Verify: `node gateway/test.js` prints `gateway tests: ok`.
- [x] Commit: `feat(tvfix): media commands and exit plan`

### Task 2.3: Spatial pick and fallback decision
**Files:** Modify: `gateway/tvfix.js`, `gateway/tvfix.test.js`
- [x] Red: `nextFocus(from, rects, dir)` takes rectangles `{ left, top, right, bottom }` and returns the index of the nearest rectangle whose centre lies strictly in direction `dir` from the centre of `from`, scoring `primaryDistance + 2 * crossAxisDistance`, or `-1`. Cases: a 2x2 grid in all four directions; nothing in that direction gives `-1`; a rectangle straight ahead beats a nearer diagonal one. The function is geometric, so RTL needs no special case.
- [x] Red: `shouldFallback({ classMutations, activeChanged, scrolled })` is true only when all three are falsy.
- [x] Green: implement both.
- [x] Verify: `node gateway/test.js` prints `gateway tests: ok`.
- [x] Commit: `feat(tvfix): spatial focus pick and fallback decision`

### Task 2.4: install(): keys, focusables, focus ring
**Files:** Modify: `gateway/tvfix.js`, `gateway/tvfix.test.js`
- [x] Red: build a small fake `win` in the test (records `addEventListener(type, fn, capture)` calls; `document` with `querySelectorAll` returning `[]`, `querySelector` returning `null`, `createElement`, `head.appendChild`, `documentElement`, `body: null` (the script runs in `<head>`), `activeElement`; `history.back` and `history.go` spies; `getComputedStyle` stub; a fake `MutationObserver` class; a fake `setTimeout` that queues callbacks so the test runs them itself (`install` must use `win.setTimeout` and `win.MutationObserver`, never globals, or the 500 ms exit fallback fires after the test ends and crashes the run); `location = { pathname, search }`; optional `tizen` stub with `tvinputdevice.registerKey` and `application.getCurrentApplication().exit` spies). Assert:
  - `install(win, 'filimo')` registers a `keydown` and a `keyup` listener with `capture === true`, and a second `install` call adds nothing (`win.__tvfix` guard).
  - with the `tizen` stub, the six names `MediaPlayPause, MediaPlay, MediaPause, MediaStop, MediaRewind, MediaFastForward` are registered again.
  - feeding `{ keyCode: 10009 }` on `/fa/details/x` calls `history.back` once and calls the event's `preventDefault` and `stopImmediatePropagation`; on `/fa` with the stub it calls `exit` and not `history.back`.
  - feeding `{ keyCode: 19 }` with no video calls `stopImmediatePropagation` (Filimo would read 19 as "up").
  - feeding `{ keyCode: 37 }` with `fixFocus` off does not call `stopImmediatePropagation`.
- [x] Green: implement `install(win, site)`:
  - `ADAPTERS[site] = { overlay: [selectors], closeOverlay(el), siteFocus: selector|null, focusable: selector, playButton: null }`. Start values: Filimo `overlay: ['.vjs-menu.vjs-lock-showing', '[role=dialog]', '[aria-modal=true]']`, `siteFocus: '.activeItem, .active-item'` (not yet checked against Filimo's bundle; confirm in Task 3.3); Sheyda `overlay: ['[role=dialog]', '[aria-modal=true]']`, `siteFocus: null`. Shared `focusable`: `'[role=button],[role=menuitem],[role=menuitemradio],[role=option],[role=tab],.vjs-control,.vjs-menu-item,button,a[href],input,select,textarea'`. Task 3.3 tunes these on the TV.
  - `readState()` builds the `keyAction` state: `overlayOpen` is "a visible element matches `overlay`"; `hasVideo` is "a connected `<video>` covers at least half the viewport"; `paused` from that video.
  - one capture-phase `keydown` listener on `win`, added while the script runs in `<head>`, so it is ahead of every site listener. For every action except `defer` and `null` it calls `preventDefault()` and `stopImmediatePropagation()`, then performs the action; a matching capture `keyup` listener swallows the keyup of the same handled code.
  - `exitApp()` walks `exitPlan(...)` in order: tizen exit (inside try/catch), then `history.go(delta)` (the launcher is entry 0 and exits when shown again), then `window.close()`; each later attempt runs only if the page is still alive 500 ms after the one before. `navIndex` comes from `win.navigation.currentEntry.index` when that API exists.
  - `defer` (arrow, site focus mode): snapshot `document.activeElement` and scroll, count `class` attribute mutations with a `MutationObserver` for 80 ms, then `shouldFallback(...)`. When true, move DOM focus with `nextFocus` from the rect of the `siteFocus` element (or the last tvfix-focused element, or the viewport centre) to the best visible focusable, set `data-tvfix-focus` on it, call `.focus()`, set `fixFocus`.
  - `move` (fixFocus mode): `nextFocus` again; `-1` clears `data-tvfix-focus`, blurs, leaves fixFocus mode and lets that key reach the site (no `stopImmediatePropagation`). `click` calls `.click()` on the focused element. Any Back clears fixFocus mode first.
  - focusables: a debounced (200 ms) `MutationObserver` on `document.documentElement` (`document.body` is `null` while the script runs in `<head>`) adds `tabindex="0"` to elements that match `focusable`, plus elements with computed `cursor: pointer` inside the player or an open overlay. It skips elements that already carry a `tabindex` attribute (Filimo's on-screen pad uses `-1` on purpose).
  - one `<style id="tvfix-style">` with TWO separate rules, `[data-tvfix-focus] {…}` and `:focus-visible {…}`, each `outline: 4px solid #fff !important; outline-offset: 3px !important; box-shadow: 0 0 0 8px rgba(0,0,0,.55) !important;`. One combined rule would be dropped whole on Chromium below 86, which does not know `:focus-visible`.
  - `win.__tvfix = { site, version, readState, adapter }` for inspection from the web inspector.
- [x] Verify: `node gateway/test.js` prints `gateway tests: ok`. Then a desktop smoke: kill any local gateway left from earlier tasks (it reads `tvfix.js` once at startup), start a fresh one as in Task 1.3 and, with the `agent-browser` skill, open `http://127.0.0.1:18091/`; `typeof window.__tvfix` evaluates to `'object'` and `document.getElementById('tvfix-style') !== null` is `true`; `node --check gateway/tvfix.js` exits 0 and `curl -s http://127.0.0.1:18090/__tvfix.js | cmp - gateway/tvfix.js` prints nothing.
- [x] Commit: `feat(tvfix): Back, media keys, focusable controls and focus ring`

### Verification
- [x] `node gateway/test.js` prints `gateway tests: ok` and covers Sheyda routes and rewrites, injection for both sites, `keyAction`, `exitPlan`, `nextFocus`, `shouldFallback`, `launcherAction`.
- [x] `git status --short -- . ':!docs/plans'` is clean; `git log --oneline main..HEAD` shows one commit per task.
- [x] Still nothing deployed and nothing installed on the TV.

## Phase 3: On the TV: probes, BEFORE capture, deploy, tuning, bug reproduction

> **Revision 2 (2026-12-02, 7:40 pm): the inspector DOES work.** `sdb shell 0 debug <app>` hangs because the TV shows a native "Fast RWI" dialog and waits for OK on the remote; meanwhile `http://192.168.1.67:7011/json` serves the page (no sdb forward needed). `scripts/tv-cdp.js` (accept/eval/shot) talks to it; CDP cannot dismiss that dialog, so someone presses OK. Probes so far: Chromium 130, `tizen` is `undefined` on the gateway page, `navigation.currentEntry.index` is 0 there, `history.length` 3 in debug mode (about:blank is an extra entry). Sheyda loads through :8091 with `__tvfix` active and is signed out. Remote-control WebSocket (port 8002) opens but never answers, even with Access Notification set to First Time Only: `tv-key.js` is dropped; Ali presses real keys, CDP `Input.dispatchKeyEvent` covers synthetic ones. BEFORE capture waived by Ali. The debug channel (Task 1.6) stays as a backup.
> **Revision 1 (superseded by Revision 2), inspector thought unavailable:** wherever Tasks 3.1 to 3.4 say `tv-debug.sh` + `tv-cdp.js eval`, use `scripts/tv-dbg.js eval <site>` against the live gateway started with `TVFIX_DEBUG=1`; `shot` becomes `tv-dbg.js snapshot` (approximate) plus Ali's phone photos for anything with video or overscan; `cast` recordings come from Ali's phone. `tv-debug.sh` and `tv-cdp.js` are dropped. Probes P1 to P4 move to after the deploy (today's Sheyda build loads `tv.sheyda.tv` directly, so nothing can be injected there). `tv-key.js` (real key presses over port 8002) is unaffected. The BEFORE capture is Ali's phone video of both apps, or his explicit waiver; do not deploy past that gate.
> Order matters. `scripts/deploy-gateway.sh` changes what the installed Filimo app loads at once, so Task 3.1 (probes and BEFORE capture) finishes before Task 3.2 deploys anything.
> Evidence goes to `evidence/` in the worktree (gitignored). The repo is public: frames that show an account name, phone number or watch history stay out of the PR. Follow `~/.claude/conventions/visual-verification.md`.

### Task 3.1: TV tooling, probes and BEFORE capture
**Files:** Create: `scripts/tv-debug.sh`, `scripts/tv-cdp.js`, `scripts/tv-key.js`; Copy (untracked): `config.local.sh`
- [ ] `config.local.sh` was copied in Task 1.1. Confirm it has `GATEWAY_LABEL=com.aliirani.filimo-gateway`, `GATEWAY_DIR=filimo-tv`, `GATEWAY_SSH=personal-mac`; no `GATEWAY_SHEYDA` needed (`scripts/gateways.sh` derives `http://<GATEWAY host>:8091`). Verify with `git status --short` (prints nothing for that file).
- [ ] **BLOCKING GATE (Ali): TV on.** First try Wake-on-LAN yourself (MAC from `arp -n 192.168.1.67`; magic packet to `192.168.1.255:9` with a `node -e` one-liner using `dgram`). If `~/tizen-studio/tools/sdb connect 192.168.1.67:26101` does not report `connected` within 60 s, ask Ali to turn the TV on and stop.
- [ ] `scripts/tv-debug.sh <app>`: sources `config.local.sh`, reads the app id from `apps/<app>/config.xml` (same `sed` as `tv.sh`), runs `"$SDB" -s "$TV_IP:26101" shell 0 debug "$APP_ID"`, parses `port: <n>` from the reply, runs `"$SDB" -s "$TV_IP:26101" forward tcp:<n> tcp:<n>` (the inspector port is usually reachable only through the forward) and prints `TV_DEBUG=127.0.0.1:<n>`. Note: `shell 0 debug` relaunches the app, so page state is lost before each probe. The tizen CLI has no debug command (`tizen run` only launches), and `shell 0 debug` is the sibling of the `shell 0 execute` call that `tv.sh` already uses; its reply format is recalled, not yet seen on this TV, so adjust the parse to the real output on first run.
- [ ] `scripts/tv-cdp.js` (Node 22+, global `WebSocket`, no deps): reads `TV_DEBUG`, fetches `http://$TV_DEBUG/json`, connects to the first page's `webSocketDebuggerUrl`. Commands: `eval '<js>'` (`Runtime.evaluate`, `returnByValue`), `shot <file.png>` (`Page.captureScreenshot`), `key <keyCode>` (`Input.dispatchKeyEvent` `rawKeyDown` then `keyUp` with `windowsVirtualKeyCode`), `cast <dir> <seconds>` (`Page.startScreencast`, answer every `Page.screencastFrame` event with `Page.screencastFrameAck` and its `sessionId` or the TV stops sending frames; one JPEG per frame; `ffmpeg -framerate 10 -pattern_type glob -i '<dir>/*.jpg' out.mp4` joins them).
- [ ] `scripts/tv-key.js <KEY_NAME>...` presses real remote keys through the TV's remote-control WebSocket (`wss://$TV_IP:8002/api/v2/channels/samsung.remote.control?name=<base64 name>&token=$TV_TOKEN`, payload `{"method":"ms.remote.control","params":{"Cmd":"Click","DataOfCmd":"KEY_RETURN","Option":"false","TypeOfRemote":"SendRemoteKey"}}`; run with `NODE_TLS_REJECT_UNAUTHORIZED=0` for this one command because the TV's certificate is self-signed). Names used: `KEY_RETURN`, `KEY_ENTER`, `KEY_UP/DOWN/LEFT/RIGHT`, `KEY_PLAY`, `KEY_PAUSE`, `KEY_STOP`, `KEY_REWIND`, `KEY_FF`. The protocol is recalled; **BLOCKING GATE (Ali): the first connection shows an Allow prompt on the TV.** Save the returned token as `TV_TOKEN` in `config.local.sh`. If this channel does not work on Tizen 10, the fallback is Ali pressing the physical remote while `tv-cdp.js` records, which is also a blocking gate.
- [ ] Probes on the apps as installed today (Filimo loads the live gateway origin; Sheyda loads `https://tv.sheyda.tv`). For each app: `eval $(scripts/tv-debug.sh <app>)`, then record the answers in `evidence/probes.md`:
  - P1 `scripts/tv-cdp.js eval 'typeof tizen + "|" + typeof (window.tizen && tizen.tvinputdevice) + "|" + location.origin'`.
  - P2 key persistence, with a real press (a synthetic CDP key cannot prove registration): `scripts/tv-cdp.js eval 'window.__k=[];addEventListener("keydown",function(e){__k.push(e.keyCode)},true);1'`, then `scripts/tv-key.js KEY_PLAY KEY_PAUSE KEY_REWIND KEY_FF KEY_RETURN`, then `scripts/tv-cdp.js eval 'JSON.stringify(__k)'`. Expected when registration survives navigation: `[415,19,412,417,10009]`.
  - P3 `scripts/tv-cdp.js eval 'typeof navigation + "|" + (window.navigation && navigation.currentEntry ? navigation.currentEntry.index : "none") + "|" + history.length'`. This shows only whether the Navigation API exists; today's builds use `location.replace` and have no launcher entry, so the index offset is confirmed in Task 3.3.
  - P4 `scripts/tv-cdp.js eval 'navigator.userAgent'` (Chromium version of Tizen 10).
  - P5 open a title, start playback, `scripts/tv-cdp.js shot evidence/before/<app>-player.png`; note whether the video plane is visible or black in the capture.
- [ ] BEFORE capture, both apps, into `evidence/before/`: `shot` of home, a details page and the player with its control bar; one `cast` per app that shows, with real key presses, Back on home, Back in the player, Play/Pause, Rewind, Fast-forward, and arrow keys trying to reach the subtitle and quality controls.
- [ ] Verify: `ls evidence/before/*.png | wc -l` is 6 or more, `ls evidence/before/*.mp4 | wc -l` is 2, and `evidence/probes.md` has a recorded value for P1 to P5 for both apps.
- [ ] Commit: `chore(scripts): TV inspector and remote-key helpers` (the three scripts only; `evidence/` and `config.local.sh` stay untracked).

### Task 3.2: Deploy, reinstall, sign in to Sheyda, playback checks
**Files:** Modify (only if a contingency fires): `gateway/server.js`, `gateway/test.js`
- [ ] `scripts/deploy-gateway.sh`. Expected: `ok filimo gateway up` and `ok sheyda gateway up`. Then `ssh personal-mac 'ls ~/filimo-tv'` lists `server.js` and `tvfix.js`, and `ssh personal-mac 'tail -3 ~/filimo-tv/gateway.log'` shows the start line with both ports.
- [ ] `scripts/tv.sh filimo` then `scripts/tv.sh sheyda`. Expected: each prints an `installed` line and a launch line.
- [ ] `eval $(scripts/tv-debug.sh sheyda)`; `scripts/tv-cdp.js eval 'location.origin + "|" + typeof __tvfix'` prints `http://<gateway-ip>:8091|object`. The same for Filimo prints port `8090`.
- [ ] **BLOCKING GATE (Ali): Sheyda sign-in.** The new origin has empty localStorage, so the app shows a code; Ali enters it at sheyda.tv/atv. This registers a new device on his account. Filimo keeps its session (same origin as before).
- [ ] Sheyda VOD check (native `<video src>`): play a title for 30 s. `scripts/tv-cdp.js eval '(function(v){return v.currentTime>5 && !v.error && new URL(v.currentSrc).host})(document.querySelector("video"))'` prints the CDN host (not the gateway host); that `currentSrc` host is the proof for native playback (native `<video>` loads do not show in Resource Timing). For hls.js (live), add a temporary `MEDIA_LOG=1` env to the gateway that logs every proxied path, and `ssh personal-mac 'grep -cE "\.(m3u8|ts|m4s)" ~/filimo-tv/gateway.log'` must not grow during playback; remove the flag after.
  - Contingency A (video gets 403 or `v.error`): first test the CDN with curl on the play link: no Referer, and `Referer: https://tv.sheyda.tv/`. If only the empty Referer passes, add `h['referrer-policy'] = 'no-referrer'` to Sheyda HTML replies in `handler`, with a test on the header, redeploy, retest. If only the Sheyda Referer passes, go straight to "stop and report".
- [ ] Sheyda live check (their live player uses hls.js when Media Source Extensions exist, so playlists and segments are XHR calls from the page): open a live channel; the first `eval` shows `currentTime` advancing and the `MEDIA_LOG` grep count does not grow.
  - Contingency B (`currentTime` stays at 0 or `video.error` is set, which is what a CORS refusal of the playlist looks like from the page): via `shimFor(pairs, extra)` for `SITES.sheyda.shim` add `window.MediaSource = window.ManagedMediaSource = window.WebKitMediaSource = undefined;` so their player takes its native-HLS branch; add a test, redeploy, retest.
  - If A and B both fail, stop and report to Ali. Do not proxy playlists or segments.
- [ ] Filimo regression: play a title; `currentTime` advances and the gateway log shows a `watch` line.
- [ ] Launcher round trip: launch Sheyda, press `KEY_RETURN` on home (app closes), launch it again with `"$SDB" -s 192.168.1.67:26101 shell 0 execute SheydaTV01.SheydaTV`; after 10 s `eval $(scripts/tv-debug.sh sheyda)` and `scripts/tv-cdp.js eval 'location.origin'` prints the `:8091` origin (the launcher started the site and did not exit itself). Repeat for Filimo (`FilimoTV01.FilimoTV`, `:8090`). If exit is not working yet, run this check at the end of Task 3.3.
- [ ] Verify: the playback `eval` checks return the CDN host for VOD and advancing time for live and for Filimo, the `MEDIA_LOG` grep shows no playlist or segment through the gateway, and `node gateway/test.js` prints `gateway tests: ok`.
- [ ] Commit: `fix(gateway): Sheyda playback contingencies` (skip the commit when no contingency fired; note that in `evidence/probes.md`).

### Task 3.3: Tune tvfix on the TV and capture AFTER for keys
**Files:** Modify: `gateway/tvfix.js`, `gateway/tvfix.test.js`
- [ ] Exit path, from P1 and P3. First, right after launch on the first gateway page of each app, run `scripts/tv-cdp.js eval '(window.navigation ? navigation.currentEntry.index : "none") + "|" + history.length'`; expected `0|2` (launcher plus this page). If the index reads `1`, change the rule in `exitPlan` to `-navIndex` and its tests. Then browse two levels deep, return to home and press `KEY_RETURN` once. Expected: the app closes, so `curl -s -m 3 http://$TV_DEBUG/json` stops answering. If the app stays open: with no `tizen` and no `navigation` API, add a session-depth counter in `install` (wrap `history.pushState`, listen to `popstate`, keep the depth in `sessionStorage`) and feed it to `exitPlan` as `navIndex`; cover it with a test.
- [ ] Back: from a details page one press returns one level; in the player one press closes the player and lands on the details page (not two or three levels up); with a subtitle or quality menu open one press closes only the menu. Fill `ADAPTERS.<site>.overlay` and `closeOverlay` with selectors read from the live DOM (`scripts/tv-cdp.js eval` on the open menu). Prefer roles and stable class names (`vjs-*` on Filimo); if Sheyda offers only generated class names, match by structure (for example "a visible list inside the player container that holds the focused item").
- [ ] Media keys: `KEY_PLAY`, `KEY_PAUSE`, `KEY_FF`, `KEY_REWIND`, `KEY_STOP` in each player; check `video.paused` and `video.currentTime` through `eval` after each press (seek moves by 10 s within a 2 s tolerance; Stop pauses and leaves the player). If the site's play icon goes out of sync with the video (Sheyda keeps play state in its own UI state), set `ADAPTERS.sheyda.playButton` and make `play`/`pause` click that button when it exists.
- [ ] Reach every control: with arrows and Enter only, reach and activate subtitle, quality, next-episode and any other visible control in both players, and every item of the side menu. Tune the 80 ms window, the `focusable` selector and the cross-axis weight until the site's own navigation still works unchanged on home rows (compare with the BEFORE recording) and the fallback only takes over on a dead key press.
- [ ] Each tuning change gets a unit test first when it touches a pure function; redeploy with `scripts/deploy-gateway.sh` (the script is served with `no-cache`, so relaunching the app is enough; no reinstall).
- [ ] AFTER capture into `evidence/after/`: the same screenshots and the same two recordings as BEFORE, same order of key presses.
- [ ] Verify: `node gateway/test.js` prints `gateway tests: ok`; `evidence/after/` has 6 or more PNG and 2 MP4; a written pass line per check (exit, Back x3, five media keys, controls reached) for both apps in `evidence/probes.md`.
- [ ] Commit: `fix(tvfix): tune overlay, media and focus handling on the TV`

### Task 3.4: Reproduce layout and text-input bugs, then the A/B/C round
**Files:** none tracked (`evidence/bugs.md`, `evidence/bugs/*.png`, three mockups rendered inline)
- [ ] On both apps walk home, a row far down the page, details, search, sign-in, profile and the player. For each layout or sizing fault (clipped rows, overscan, text too small at 1920x1080, focus ring cut off) and each text-input fault (search field not focusable, on-screen keyboard not opening, typed text lost, Enter or Back misbehaving in the field): one screenshot in `evidence/bugs/`, the page URL, and `scripts/tv-cdp.js eval` of `innerWidth + "x" + innerHeight + "@" + devicePixelRatio`, the viewport meta content and the computed font size of `html`.
- [ ] Write `evidence/bugs.md`: one row per bug (app, page, what happens, expected, screenshot, suspected cause).
- [ ] Build three HTML mockups (A, B, C) of the fix direction for the layout bugs and three for text input, each using the real screenshot as its base, and render them inline for Ali with `html_preview` then `html_render` (no `.html` file is written in T3).
- [ ] **BLOCKING GATE (Ali): pick A, B or C** for layout and for text input. End the turn on this ask.
- [ ] Verify: every row of `evidence/bugs.md` names a file, and `grep -oE 'evidence/bugs/[^ |)]+\.png' evidence/bugs.md | xargs ls` lists them all with no error; at least one row per app.
- [ ] Commit: none in this task (no tracked file changes); record that in the checklist.

### Verification
- [ ] Both apps load through the gateway (`location.origin` on ports 8090 and 8091) and play video with segments going direct.
- [ ] Exit on home, single-level Back, the five media keys and reaching the player controls all pass on both apps with real key presses.
- [ ] BEFORE and AFTER evidence exists for both apps; `evidence/probes.md` answers P1 to P5.
- [ ] Ali's A/B/C pick is recorded.

## Phase 4: Gated fixes, final verification, PR

### Task 4.1: Layout and sizing fix (placeholder, gated on Ali's pick)
**Files:** Modify: `gateway/tvfix.js`, `gateway/tvfix.test.js`
- [ ] Do not start before the Task 3.4 pick. Implement the picked option as per-site CSS in `ADAPTERS.<site>.css`, appended to the `tvfix-style` element; any size computation goes in a pure exported function with a test written first.
- [ ] Redeploy with `scripts/deploy-gateway.sh`, relaunch both apps.
- [ ] Verify: for every layout row in `evidence/bugs.md`, a new screenshot in `evidence/after/` shows the expected state; `node gateway/test.js` prints `gateway tests: ok`.
- [ ] Commit: `fix(tvfix): layout and sizing on the TV (option <A|B|C>)`

### Task 4.2: Text input and search fix (placeholder, gated on Ali's pick)
**Files:** Modify: `gateway/tvfix.js`, `gateway/tvfix.test.js`
- [ ] Do not start before the Task 3.4 pick. Implement the picked option; the decision logic for keys inside a text field (when Enter, Back and arrows belong to the field and when to the page) extends `keyAction` with an `inTextField` state flag, tests first.
- [ ] Verify: on both apps type a three-letter query with the TV keyboard, results appear, Back leaves the field without leaving the page; `scripts/tv-cdp.js eval 'document.activeElement.value'` shows the typed text; `node gateway/test.js` prints `gateway tests: ok`.
- [ ] Commit: `fix(tvfix): text input and search on the TV (option <A|B|C>)`

### Task 4.3: Final verification on the TV
**Files:** none tracked
- [ ] Final `scripts/deploy-gateway.sh`, `scripts/tv.sh filimo`, `scripts/tv.sh sheyda` from the branch head.
- [ ] Re-record the AFTER set for both apps (Back on home, Back in player, Back with a menu open, the five media keys, reaching subtitle and quality controls, plus the picked layout and input fixes).
- [ ] Build side-by-side BEFORE/AFTER images and one BEFORE/AFTER recording per app as `visual-verification.md` describes; drop or crop any frame that shows account data.
- [ ] Verify: `node gateway/test.js` prints `gateway tests: ok`; `curl -sf http://<gateway-ip>:8090/__health` and `:8091/__health` both print `ok`; each side-by-side file opens and shows both halves.
- [ ] Commit: none (evidence is untracked); record that in the checklist.

### Task 4.4: Pull request
**Files:** none
- [ ] Push the branch and open the PR following `~/.claude/conventions/git-pr.md` (the hook injects it). Description: what changed (gateway second origin, tvfix, launcher, deploy script), the probe results, a `## Verification` section with the side-by-side images and recordings, and a line stating which media was left out because it shows account data.
- [ ] Read the PR back once on GitHub. Leave the merge to Ali.
- [ ] Verify: `gh pr view --json state,headRefName -q '.state + " " + .headRefName'` prints `OPEN t3/fix-buggy-grill-me`, and `gh pr checks` shows no failing check (or reports that the repo has no checks).
- [ ] Commit: none (all work is already committed per task).

### Verification
- [ ] PR is open with BEFORE/AFTER screenshots and recordings for both apps.
- [ ] The live gateway and both installed apps run the branch head.
- [ ] `node gateway/test.js` prints `gateway tests: ok` on the branch head.


---

## Decisions Made

| Decision | Rationale |
|---|---|
| Scope: Filimo and Sheyda only (grill R1) | 30nama is a separate repo |
| Patch the vendors' sites with an injected script, no custom UI (grill R2) | Cheapest; keeps their features |
| Sheyda through the Home Mac gateway on its own port (grill R3) | Only way to inject the script; own origin avoids cookie and path clashes |
| Remote keys drive their existing player (grill R3) | Keeps their subtitle and quality menus |
| Back on the site's home screen exits the app (grill R3) | Samsung guideline |
| Layout and search fixes wait for an on-TV A/B/C round (grill) | Can't be decided without seeing the TV |
| Sheyda fonts: option B, root 16px to 20px plus one-line side menu (Ali, 2026-12-02, picked from live TV screenshots); commit `6396f22` | Ali reported Sheyda text too small; Filimo layout still to check in Task 3.4 |
| Validation nit kept open: main checkout's uncommitted `deploy-gateway.sh` comment wording is superseded by Task 1.5's header | Task 1.5 rewrites the header anyway |

---

## Errors Encountered

| Error | Attempt | Resolution |
|---|---|---|
| Task 1.6 Verify as written (`GATEWAY=http://127.0.0.1:18090 node scripts/tv-dbg.js eval sheyda 'location.port'`) printed `fetch failed`: the Sheyda address is derived as GATEWAY's host on port 8091 (the `scripts/gateways.sh` rule), and nothing listens on 127.0.0.1:8091 | 1 | `tv-dbg.js` honours `GATEWAY_SHEYDA`; rerun with `GATEWAY_SHEYDA=http://127.0.0.1:18091` added printed `"18091"` |

## Findings

**Sheyda hosts (read from `https://tv.sheyda.tv/` and its bundles on 2026-12-02).**
- The site is a React single-page app with root-relative assets (webpack public path `/`, chunks, favicon, `../fonts/...` that resolve to `/fonts/...`). On its own gateway origin all of these work with the root route alone.
- It calls seven API hosts with `fetch`/XHR: `api.sheyda.tv/query`, `mikasa.sheyda.tv/graphql`, `accounts.sheyda.tv/query` (GraphQL), `playpal.sheyda.tv` (resume position, GET and PUT), `gaze.sheyda.tv/v1` (view count), `analytics.sheyda.tv/events`, `support.sheyda.tv` (bug report).
- CORS: a preflight with `Origin: https://tv.sheyda.tv` gets `access-control-allow-origin: https://tv.sheyda.tv`; the same preflight with `Origin: http://192.168.1.50:8091` gets no allow-origin header at all (checked on api, mikasa, accounts). So every API call breaks from the gateway origin unless it is same-origin. The plan proxies the seven hosts under `/__s/<sub>` and sends upstream `Origin`/`Referer` as `https://tv.sheyda.tv`.
- Auth is header-based (`atk`, `rtk`, `did`, `tmt`, `x-source-p`), read from localStorage. Cookies play no visible part. The origin change empties localStorage, so Ali signs in once more and Sheyda registers a new device.
- Kept unproxied: `www.sheyda.tv` (download link, phone activation), `static-s.sheyda.tv` (logo images, no CORS needed), Google Tag Manager.
- Video: the main player sets `video.src` to a `tvPlayLinks` URL from the API (native playback, no CORS). The live player uses hls.js when Media Source Extensions exist, so its playlist and segment requests are XHR and need CORS from the CDN for the new origin. The play-link hosts are visible only after sign-in, so they could not be checked. Sheyda rewriting is limited to the site's own HTML and JS, so API replies keep their video URLs and segments stay direct.
- One absolute redirect exists: `c453-<hash>.js` sets `window.location.href = "https://tv.sheyda.tv" + path` after a token refresh, so `sheydaRewrite` maps `https://tv.sheyda.tv` to the gateway origin in the site's JS (validation pass, 2026-12-02).

**Key handling in the two sites (why the script takes Back and media keys in the capture phase).**
- Filimo listens on `window` for Back (`10009`) and calls router go-back with no home check, so Back on home does nothing and the app cannot exit. Its player page adds two more window-level Back handlers, so one press can go back up to three levels. Its key switch uses Android codes: `19` means "up" there, which is Tizen's MediaPause; it handles `415` but not `10252`, `412`, `413`, `417`.
- Sheyda's bundles have no handler for `10009` or any media key. It navigates with a spatial-navigation library that calls `preventDefault()` and `stopPropagation()` on every arrow and Enter, whether or not focus moved.
- So `e.defaultPrevented` cannot tell whether a site handled a key (Sheyda always sets it, Filimo never does), and a listener added from `<head>` on `window` runs before the site's bubble listeners. This departs from the mechanism suggested in decision 4, not from the decision: Back and media keys are taken in capture with `stopImmediatePropagation()`; arrows go to the site first, and the fallback acts only when an 80 ms check sees no class change, no focus change and no scroll.

**Is `tizen` available on the gateway page? Unknown until probed (P1 to P3 in Task 3.1).**
- The one source found in a web search is a Samsung developer-forum thread where `window.tizen` was missing on a remotely loaded page, with no resolution. That hosted Tizen apps normally see `tizen` on remote pages is recall, not a checked source. The TV is off, so this plan assumes neither.
- Options weighed for exit when `tizen` is missing:
  - `window.close()`: Chromium lets a script close only a window it opened or one with a single history entry, so it fails after any navigation. Kept only as the last attempt.
  - The app's `index.html` as a top-frame host with the site in an iframe: rejected. Requests inside a cross-site iframe do not carry the `SameSite=Lax` cookies the gateway sets for Filimo, storage is partitioned, and key focus must be handed to the frame.
  - **Picked:** the launcher stays as session-history entry 0 (`location.href` instead of `location.replace`). On the site's home, Back walks history back to entry 0 and the launcher, which runs on the app's own origin where `tizen` always exists, exits the app. With `tizen` present the script exits directly, so the same build works under either probe result.
- Risks: finding entry 0 needs the page's history index (`navigation.currentEntry.index`, offset confirmed in Task 3.3; fallback is a depth counter). The whole approach depends on probe P2: registered media keys surviving navigation is expected (registration belongs to the app, not the page) but unproven. If P2 fails and `tizen` is missing on the gateway page, no injected-script fix exists and the iframe host has to be reopened with Ali.

**Other.** `scripts/deploy-gateway.sh` hardcodes the label `local.persian-vod-tv.gateway`, while the live job is `com.aliirani.filimo-gateway`; the main checkout carries the uncommitted `GATEWAY_LABEL` fix that Task 1.5 ports. Port 8091 is free on the Home Mac. CDP screenshots may show the video plane as black (hardware overlay); probe P5 records that, and controls and focus rings are still visible.

## Diagrams

```mermaid
flowchart TB
  FA[TV: Filimo app launcher] --> G1[Gateway :8090]
  SA[TV: Sheyda app launcher] --> G2[Gateway :8091]
  G1 --> FX[tvfix.js injected into every HTML page]
  G2 --> FX
  G1 --> TF[tv.filimo.com direct]
  G1 --> IP[Iran proxy 127.0.0.1:10809]
  IP --> FAPI[www and api.filimo.com]
  G2 --> TS[tv.sheyda.tv direct]
  G2 --> SAPI[Seven sheyda.tv API hosts under /__s, direct]
  VP[TV video player] --> FC[Filimo CDN direct]
  VP --> SC[Sheyda CDN direct]
```

One node process on the Home Mac serves each site on its own port and injects the same fix script; only Filimo's API calls leave through the Iran exit, and video never passes through the gateway.
