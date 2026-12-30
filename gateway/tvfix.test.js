// Tests for gateway/tvfix.js. Run with npm test.
'use strict';
const assert = require('assert');
const T = require('./tvfix');

// The fakes below have only the members a case needs, so they are cast to the real types here.
/** @template R @param {unknown} fake @returns {R} */
const as = (fake) => /** @type {R} */ (fake);
/** @typedef {{ type: string, fn: (event: object) => void, capture?: boolean }} Listener */
/** @typedef {{ tagName: string, id?: string, textContent?: string, setAttribute(name: string, value: string): void }} FakeNode */
/** @typedef {{ add(...names: string[]): void, remove(...names: string[]): void, contains?(name: string): boolean }} FakeClasses */
/**
 * @typedef {{
 *   document: {
 *     querySelectorAll(selector: string): object[], querySelector(selector: string): object | null, getElementById(id: string): null,
 *     createElement(tag: string): FakeNode, head: { appendChild(el: FakeNode): void }, body: null, activeElement: null, hidden?: boolean,
 *     documentElement: { contains(el: object): boolean, classList?: FakeClasses },
 *     addEventListener?(type: string, fn: (event: object) => void): void,
 *   },
 *   history: { length: number, back(): void, go(delta: number): void, replaceState?(state: unknown, title: string, url: string): void },
 *   location: { pathname: string, search: string, origin?: string },
 *   localStorage?: { getItem(key: string): string | null, setItem?(key: string, value: string): void, removeItem?(key: string): void },
 *   getComputedStyle(el: { opacity?: string }): object,
 *   tizen?: Partial<TizenApi>, __tvfix?: Tvfix.Installed, XMLHttpRequest?: unknown, JSON?: JSON, PopStateEvent?: unknown, dispatchEvent?: () => void,
 *   addEventListener(type: string, fn: (event: object) => void, capture?: boolean): void, MutationObserver: unknown,
 *   setTimeout(fn: () => void, ms: number): number, clearTimeout(): void, close(): void,
 *   innerWidth: number, innerHeight: number, scrollX: number, scrollY: number,
 * }} FakeWin
 */
/** @param {FakeWin} win @param {string} site */
const install = (win, site) => T.install(as(win), site);
const emptyWin = /** @type {Tvfix.Win} */ (/** @type {unknown} */ ({}));

// Task 2.1: key map and Back decision
assert.deepStrictEqual(T.KEYS, {
  Back: 10009,
  Enter: 13,
  Left: 37,
  Up: 38,
  Right: 39,
  Down: 40,
  MediaPlayPause: 10252,
  MediaPlay: 415,
  MediaPause: 19,
  MediaStop: 413,
  MediaRewind: 412,
  MediaFastForward: 417,
});
assert.strictEqual(T.isHome('filimo', '/fa', ''), true);
assert.strictEqual(T.isHome('filimo', '/fa/', ''), true);
assert.strictEqual(T.isHome('filimo', '/fa', '?q=1'), false);
assert.strictEqual(T.isHome('filimo', '/fa/details/abc', ''), false);
assert.strictEqual(T.isHome('sheyda', '/', ''), true);
assert.strictEqual(T.isHome('sheyda', '/watch-list', ''), false);

/** @param {Partial<Tvfix.State>} [over] @returns {Tvfix.State} */
const st = (over) =>
  Object.assign({ site: 'filimo', pathname: '/fa/details/x', search: '', overlayOpen: false, hasVideo: false, paused: false, fixFocus: false }, over);
assert.deepStrictEqual(T.keyAction(10009, st({ overlayOpen: true })), { do: 'close-overlay' });
assert.deepStrictEqual(T.keyAction(10009, st({ overlayOpen: true, pathname: '/fa' })), { do: 'close-overlay' }, 'an open menu closes before exit');
assert.deepStrictEqual(T.keyAction(10009, st({ pathname: '/fa' })), { do: 'exit' });
assert.deepStrictEqual(T.keyAction(10009, st({ site: 'sheyda', pathname: '/' })), { do: 'exit' });
assert.deepStrictEqual(T.keyAction(10009, st()), { do: 'back' });

/** @param {Partial<Tvfix.State>} [over] */
const v = (over) => st(Object.assign({ hasVideo: true }, over));
assert.deepStrictEqual(T.keyAction(10252, v({ paused: true })), { do: 'play' });
assert.deepStrictEqual(T.keyAction(10252, v({ paused: false })), { do: 'pause' });
assert.deepStrictEqual(T.keyAction(415, v()), { do: 'play' });
assert.deepStrictEqual(T.keyAction(19, v()), { do: 'pause' });
assert.deepStrictEqual(T.keyAction(413, v()), { do: 'stop' });
assert.deepStrictEqual(T.keyAction(412, v()), { do: 'seek', delta: -10 });
assert.deepStrictEqual(T.keyAction(417, v()), { do: 'seek', delta: 10 });
for (const code of [10252, 415, 19, 413, 412, 417]) {
  assert.deepStrictEqual(T.keyAction(code, st({ hasVideo: false })), { do: 'swallow' }, `media key ${code} without video`);
}

/** @type {Record<string, Tvfix.Dir>} */
const dirs = { 37: 'left', 38: 'up', 39: 'right', 40: 'down' };
// The arrow fallback only works in the player or an open menu/dialog, where controls were
// unreachable. On browse pages the site's own navigation keeps every arrow (found on the TV,
// 2026-12-02: at Sheyda's menu edge the fallback drew a second focus ring and took over).
for (const ctx of [{ hasVideo: true }, { overlayOpen: true }]) {
  for (const code of Object.keys(dirs)) {
    assert.deepStrictEqual(T.keyAction(Number(code), st({ ...ctx, fixFocus: true })), { do: 'move', dir: dirs[code] });
    assert.deepStrictEqual(T.keyAction(Number(code), st({ ...ctx, fixFocus: false })), { do: 'defer', dir: dirs[code] });
  }
  assert.deepStrictEqual(T.keyAction(13, st({ ...ctx, fixFocus: true })), { do: 'click' });
  assert.strictEqual(T.keyAction(13, st({ ...ctx, fixFocus: false })), null);
}
// Filimo's player and pages have their own complete remote model (chunk 6: zones moved with
// Up/Down while paused, Left/Right seek or pick a button), so the fallback is off there.
for (const code of [...Object.keys(dirs), '13']) {
  assert.strictEqual(T.keyAction(Number(code), st({ hasVideo: true, noFallback: true })), null, `noFallback: ${code} stays with the site`);
  assert.deepStrictEqual(T.keyAction(Number(code), st({ hasVideo: true, noFallback: true, fixFocus: true })), { do: 'release' });
}
assert.strictEqual(T.ADAPTERS.filimo.fallback, false, 'Filimo: fallback off');
assert.notStrictEqual(T.ADAPTERS.sheyda.fallback, false, 'Sheyda: fallback stays');
for (const code of [...Object.keys(dirs), '13']) {
  assert.strictEqual(T.keyAction(Number(code), st({ fixFocus: false })), null, `browse page: ${code} stays with the site`);
  assert.deepStrictEqual(T.keyAction(Number(code), st({ fixFocus: true })), { do: 'release' }, `browse page: ${code} drops a stale fallback focus`);
}
assert.strictEqual(T.keyAction(65, st()), null, 'other keys are not touched');

// Scrubbing in Sheyda's player (found on the TV, 2026-12-09): with arrows and OK only, the
// timeline was out of reach. Bar hidden: Left/Right seek and stay in scrub mode until Up, Down or
// OK hand the keys back; with the bar (or the skip prompt) on screen, the player keeps them.
{
  /** @param {Partial<Tvfix.State>} [over] */
  const sp = (over) =>
    st(Object.assign({ site: 'sheyda', pathname: '/w/x', hasVideo: true, scrub: true, seekable: true, controlsShown: false, scrubbing: false }, over));
  assert.deepStrictEqual(T.keyAction(39, sp()), { do: 'scrub', delta: 1 }, 'Right with the bar hidden');
  assert.deepStrictEqual(T.keyAction(37, sp()), { do: 'scrub', delta: -1 }, 'Left with the bar hidden');
  assert.deepStrictEqual(T.keyAction(39, sp({ controlsShown: true, scrubbing: true })), { do: 'scrub', delta: 1 }, 'keeps scrubbing once the bar is up');
  assert.deepStrictEqual(T.keyAction(39, sp({ controlsShown: true })), { do: 'defer', dir: 'right' }, 'bar up, not scrubbing: buttons');
  for (const code of [38, 40, 13]) {
    assert.deepStrictEqual(T.keyAction(code, sp({ scrubbing: true, controlsShown: true })), { do: 'end-scrub' }, `${code} ends scrubbing`);
  }
  assert.deepStrictEqual(T.keyAction(38, sp()), { do: 'defer', dir: 'up' }, 'Up with the bar hidden: the player shows its bar');
  assert.deepStrictEqual(T.keyAction(10009, sp({ scrubbing: true })), { do: 'back' }, 'Back still leaves the player');
  assert.notDeepStrictEqual(T.keyAction(39, sp({ seekable: false })), { do: 'scrub', delta: 1 }, 'live channel: no scrubbing');
  assert.notDeepStrictEqual(T.keyAction(39, sp({ overlayOpen: true })), { do: 'scrub', delta: 1 }, 'quality dialog keeps the arrows');
  assert.notDeepStrictEqual(T.keyAction(39, sp({ hasVideo: false })), { do: 'scrub', delta: 1 }, 'no video: no scrubbing');
  assert.deepStrictEqual(T.keyAction(39, sp({ scrub: false, site: 'filimo', noFallback: true })), null, 'Filimo untouched');
  assert.strictEqual(T.ADAPTERS.sheyda.scrub, true);
  assert.ok(!T.ADAPTERS.filimo.scrub, 'Filimo has its own seeking');
  assert.deepStrictEqual([0, 2, 3, 7, 8, 30].map(T.scrubStep), [10, 10, 30, 30, 60, 60], 'a held key speeds up');
}

// Task 2.2: media commands and exit plan
assert.strictEqual(T.seekTarget(5, 100, -10), 0);
assert.strictEqual(T.seekTarget(95, 100, 10), 100);
assert.strictEqual(T.seekTarget(50, NaN, 10), 60);
assert.strictEqual(T.seekTarget(50, 100, -10), 40);
{
  /** @param {Partial<Tvfix.Player>} [over] */
  const fakeVideo = (over) => {
    /** @type {string[]} */
    const calls = [];
    return Object.assign(
      {
        calls,
        paused: false,
        currentTime: 50,
        duration: 100,
        async play() {
          calls.push('play');
        },
        pause() {
          calls.push('pause');
        },
      },
      over
    );
  };
  let backs = 0;
  const goBack = () => {
    backs += 1;
  };
  let vid = fakeVideo();
  T.applyMedia(vid, { do: 'play' }, goBack);
  assert.deepStrictEqual(vid.calls, ['play']);
  vid = fakeVideo();
  T.applyMedia(vid, { do: 'pause' }, goBack);
  assert.deepStrictEqual(vid.calls, ['pause']);
  vid = fakeVideo({ currentTime: 95 });
  T.applyMedia(vid, { do: 'seek', delta: 10 }, goBack);
  assert.strictEqual(vid.currentTime, 100, 'seek goes through seekTarget');
  vid = fakeVideo({ currentTime: 30 });
  T.applyMedia(vid, { do: 'seek', delta: -10 }, goBack);
  assert.strictEqual(vid.currentTime, 20);
  assert.strictEqual(backs, 0);
  vid = fakeVideo();
  T.applyMedia(vid, { do: 'stop' }, goBack);
  assert.deepStrictEqual(vid.calls, ['pause']);
  assert.strictEqual(backs, 1, 'stop goes back once');
}
assert.deepStrictEqual(T.exitPlan({ hasTizen: true, navIndex: 2, historyLength: 5 }), [{ how: 'tizen' }, { how: 'history', delta: -3 }, { how: 'close' }]);
assert.deepStrictEqual(T.exitPlan({ hasTizen: false, navIndex: 0, historyLength: 2 }), [{ how: 'history', delta: -1 }, { how: 'close' }]);
assert.deepStrictEqual(T.exitPlan({ hasTizen: false, navIndex: undefined, historyLength: 4 }), [{ how: 'history', delta: -3 }, { how: 'close' }]);

// Task 2.3: spatial pick and fallback decision
{
  /** @param {number} left @param {number} top @param {number} right @param {number} bottom */
  const r = (left, top, right, bottom) => ({ left, top, right, bottom });
  const grid = [r(0, 0, 10, 10), r(20, 0, 30, 10), r(0, 20, 10, 30), r(20, 20, 30, 30)];
  assert.strictEqual(T.nextFocus(grid[0], grid, 'right'), 1);
  assert.strictEqual(T.nextFocus(grid[0], grid, 'down'), 2);
  assert.strictEqual(T.nextFocus(grid[3], grid, 'left'), 2);
  assert.strictEqual(T.nextFocus(grid[3], grid, 'up'), 1);
  assert.strictEqual(T.nextFocus(grid[1], grid, 'left'), 0);
  assert.strictEqual(T.nextFocus(grid[2], grid, 'up'), 0);
  assert.strictEqual(T.nextFocus(grid[0], grid, 'left'), -1, 'nothing to the left');
  assert.strictEqual(T.nextFocus(grid[0], grid, 'up'), -1, 'nothing above');
  assert.strictEqual(T.nextFocus(grid[0], [], 'right'), -1);
  // straight ahead (distance 40) beats a nearer diagonal (15 + 2 * 15 = 45)
  const ahead = [r(15, 15, 25, 25), r(40, 0, 50, 10)];
  assert.strictEqual(T.nextFocus(r(0, 0, 10, 10), ahead, 'right'), 1);
}
assert.strictEqual(T.shouldFallback({ classMutations: 0, activeChanged: false, scrolled: false }), true);
assert.strictEqual(T.shouldFallback({}), true);
// Filimo search keyboard, option A (Ali, 2026-12-02): keys sit in a grid, so arrows move by
// position on screen, using Filimo's own classes (activeItem, activeRow, lastActive).
{
  const mk = () => {
    /** @param {string[]} init */
    const cls = (init) => {
      const set = new Set(init);
      return {
        add: (/** @type {string[]} */ ...c) => c.forEach((x) => set.add(x)),
        remove: (/** @type {string[]} */ ...c) => c.forEach((x) => set.delete(x)),
        contains: (/** @type {string} */ c) => set.has(c),
        set,
      };
    };
    // two rows: row p = keys at (0,0) (60,0) / (0,60); row e = key at (0,120)
    const rows = [
      { name: 'p', classList: cls([]) },
      { name: 'e', classList: cls([]) },
    ];
    /** @param {number} row @param {number} x @param {number} y @param {string} t */
    const key = (row, x, y, t) => ({
      t,
      row,
      parentRow: rows[row],
      classList: cls([]),
      getBoundingClientRect: () => ({ left: x, top: y, right: x + 50, bottom: y + 50 }),
    });
    const keys = [key(0, 60, 0, 'a'), key(0, 0, 0, 'b'), key(0, 60, 60, 'c'), key(1, 60, 120, 'd')];
    rows[0].classList.add('activeRow');
    keys[0].classList.add('activeItem', 'lastActive');
    const doc = { querySelector: (/** @type {string} */ sel) => (sel === '.activeItem' ? keys.find((k) => k.classList.contains('activeItem')) || null : null) };
    return { rows, keys, doc };
  };
  const nav = T.ADAPTERS.filimo.keyboardNav;
  assert.ok(nav);
  /** @param {ReturnType<typeof mk>['keys'][number]} k */
  const rowOf = (k) => k.parentRow;
  let t = mk();
  assert.strictEqual(nav(t.doc, 'left', t.keys, rowOf), 'moved');
  assert.ok(t.keys[1].classList.contains('activeItem') && t.keys[1].classList.contains('lastActive'), 'left: next key on screen');
  assert.ok(!t.keys[0].classList.contains('activeItem') && !t.keys[0].classList.contains('lastActive'), 'same row: old key fully cleared');
  t = mk();
  assert.strictEqual(nav(t.doc, 'down', t.keys, rowOf), 'moved');
  assert.ok(t.keys[2].classList.contains('activeItem'), 'down: key below in the same row element');
  t = mk();
  nav(t.doc, 'down', t.keys, rowOf);
  assert.strictEqual(nav(t.doc, 'down', t.keys, rowOf), 'moved');
  assert.ok(t.keys[3].classList.contains('activeItem'), 'down: into the next row element');
  assert.ok(t.rows[1].classList.contains('activeRow') && !t.rows[0].classList.contains('activeRow'), 'activeRow follows');
  assert.ok(t.keys[2].classList.contains('lastActive'), 'leaving a row keeps its lastActive, as Filimo does');
  assert.strictEqual(nav(t.doc, 'down', t.keys, rowOf), 'out', 'below the last key: Filimo moves on to the results');
  t = mk();
  assert.strictEqual(nav(t.doc, 'up', t.keys, rowOf), 'out', 'above the top row: Filimo moves to the search box');
  assert.strictEqual(nav(t.doc, 'right', t.keys, rowOf), 'edge', 'nothing to the right: swallowed, no wrap');
  // Found on the TV: Right at the end of the English row jumped up to the Persian rows (T to غ).
  t = mk();
  nav(t.doc, 'down', t.keys, rowOf);
  assert.strictEqual(nav(t.doc, 'left', t.keys, rowOf), 'edge', 'left/right stay on the same line');
  assert.ok(t.keys[2].classList.contains('activeItem'), 'and focus stays put');
  assert.strictEqual(nav({ querySelector: () => null }, 'left', t.keys, rowOf), null, 'no active key: not ours');
  const other = mk();
  other.keys[0].classList.remove('activeItem');
  assert.strictEqual(nav(other.doc, 'left', other.keys, rowOf), null, 'active item outside the keyboard: not ours');
}
// Found on the TV (Filimo search, 2026-12-02): the focused search box opens the TV's system
// keyboard over half the screen (viewport 1080 to 568), although Filimo draws its own letter keys
// and sets inputMode none. A read-only box keeps the system keyboard shut; Filimo's keys still type.
{
  let blurred = 0;
  const input = {
    id: 'searchInput',
    readOnly: false,
    blur() {
      blurred += 1;
    },
  };
  const { fixInputs } = T.ADAPTERS.filimo;
  assert.ok(fixInputs);
  const doc = { getElementById: (/** @type {string} */ id) => (id === 'searchInput' ? input : null), activeElement: input };
  fixInputs(as(doc));
  assert.strictEqual(input.readOnly, true, 'Filimo search box is read-only');
  assert.strictEqual(blurred, 1, 'and loses focus so the keyboard closes');
  fixInputs(as(doc));
  assert.strictEqual(blurred, 1, 'second run changes nothing');
  fixInputs(as({ getElementById: () => null, activeElement: null }));
  assert.strictEqual(T.ADAPTERS.sheyda.fixInputs, undefined, 'Sheyda has no text field');
}
// Filimo series page (Ali, 2026-12-03, 2026-12-06): the top button and the focused tile named
// different episodes. Back from the player shows the episode just played; the row follows the page.
{
  assert.deepStrictEqual(T.filimoRoute('/fa/m/FNl6W'), { kind: 'm', uid: 'FNl6W' });
  assert.deepStrictEqual(T.filimoRoute('/fa/w/GfjX5'), { kind: 'w', uid: 'GfjX5' });
  assert.strictEqual(T.filimoRoute('/fa'), null);
  const uids = ['FNl6W', 'GfjX5', 'A8nCL'];
  assert.strictEqual(T.switchAfterPlayer('/fa/w/GfjX5', '/fa/m/FNl6W', uids), 'GfjX5', 'watched 25 from the 23 page: show 25');
  assert.strictEqual(T.switchAfterPlayer('/fa/w/FNl6W', '/fa/m/FNl6W', uids), null, 'played the page episode: nothing to do');
  assert.strictEqual(T.switchAfterPlayer('/fa/w/zzzzz', '/fa/m/FNl6W', uids), null, 'another series: leave the page');
  assert.strictEqual(T.switchAfterPlayer('/fa', '/fa/m/FNl6W', uids), null, 'from home: trust the page');
  assert.strictEqual(T.switchAfterPlayer(null, '/fa/m/FNl6W', uids), null);
  assert.strictEqual(T.episodeNumbers('قهوه تلخ - فصل ۱ قسمت ۲۳'), '1:23');
  assert.strictEqual(T.episodeNumbers('فصل 1 قسمت 23'), '1:23');
  assert.strictEqual(T.episodeNumbers('قسمت 4'), '1:4');
  assert.strictEqual(T.episodeNumbers('قهوه تلخ'), null);
  const titles = ['فصل 1 قسمت 23', 'فصل 1 قسمت 25', 'فصل 1 قسمت 26'];
  assert.strictEqual(T.pageEpisode('GfjX5', uids, 'قهوه تلخ - فصل ۱ قسمت ۲۳', titles), 1, 'the page uid wins');
  assert.strictEqual(T.pageEpisode('29454', uids, 'قهوه تلخ - فصل ۱ قسمت ۲۶', titles), 2, 'series uid: match the title numbers');
  assert.strictEqual(T.pageEpisode('29454', uids, 'قهوه تلخ', titles), -1);
  /** @param {string} p */
  const u = (p) => 'http://192.168.1.74:8090' + p;
  assert.strictEqual(T.playerBackSteps([u('/fa'), u('/fa/m/FNl6W'), u('/fa/w/FNl6W'), u('/fa/w/x24'), u('/fa/w/GfjX5')], 4), 3, 'skip the NextEpisode run');
  assert.strictEqual(T.playerBackSteps([u('/fa'), u('/fa/m/FNl6W'), u('/fa/w/FNl6W')], 2), 1);
  assert.strictEqual(T.playerBackSteps([u('/fa'), u('/fa/m/FNl6W')], 1), 1, 'not in the player: one step');
  // Filimo's own row maths: one tile before the focused one stays visible.
  assert.strictEqual(T.rowOffset(0, 313), '0px');
  assert.strictEqual(T.rowOffset(1, 313), '0px');
  assert.strictEqual(T.rowOffset(20, 313), '-5947px');
  assert.strictEqual(T.rowOffset(101, 313, 102, 1834), '-30361px', 'five complete tiles at the end, clear of the remote');
  assert.strictEqual(T.rowOffset(2, 313, 3, 1834), '0px', 'no scrolling when all episodes fit');
  assert.strictEqual(T.rowOffset(20, 313, 102, 1834), '-5947px', 'the middle still leaves a preceding tile');
  assert.strictEqual(T.rowOffset(1, 417, 2, 800), '-417px', 'when only one fits, show the focused tile');
  // moveActive is the class move keyboardNav uses, shared with the restore.
  /** @param {string[]} init */
  const cls = (init) => {
    const set = new Set(init);
    return {
      add: (/** @type {string[]} */ ...c) => c.forEach((x) => set.add(x)),
      remove: (/** @type {string[]} */ ...c) => c.forEach((x) => set.delete(x)),
      contains: (/** @type {string} */ c) => set.has(c),
    };
  };
  const top = { classList: cls(['activeRow']) };
  const row = { classList: cls([]) };
  const btn = { row: top, classList: cls(['activeItem', 'lastActive']) };
  const tiles = [
    { row, classList: cls(['lastActive']) },
    { row, classList: cls([]) },
  ];
  T.moveActive(btn, tiles[1], (k) => k.row, tiles);
  assert.ok(tiles[1].classList.contains('activeItem') && tiles[1].classList.contains('lastActive'), 'tile focused');
  assert.ok(!tiles[0].classList.contains('lastActive'), 'one lastActive per row');
  assert.ok(row.classList.contains('activeRow') && !top.classList.contains('activeRow'), 'row focus moves');
  assert.ok(!btn.classList.contains('activeItem') && btn.classList.contains('lastActive'), 'the button keeps its place for Up');
  const { episodes } = T.ADAPTERS.filimo;
  assert.ok(episodes);
  /** @param {string} t */
  const isEp = (t) => episodes.episode.test(t);
  assert.ok(isEp('فصل 1 قسمت 21Ghahve Ye Talkh S01E...') && isEp('قسمت ۲۱'), 'episode tiles count');
  assert.ok(!isEp('The Red and the Black') && !isEp('قهوه تلخ'), 'a film recommendation does not (review R2)');
  assert.ok(episodes.page.test('/fa/m/29454') && !episodes.page.test('/fa/w/tFgfK'), 'series pages only');
}
// Found in review (PR #1): Back with Filimo's subtitle menu open left the player.
{
  const f = T.ADAPTERS.filimo;
  assert.strictEqual(f.overlay[0], '#subtitle-menu', 'the subtitle menu counts as an open overlay');
  let clicks = 0;
  f.closeOverlay(
    as({
      id: 'subtitle-menu',
      classList: { contains: () => false },
      click() {
        clicks += 1;
      },
    }),
    emptyWin
  );
  assert.strictEqual(clicks, 1, 'Back closes it with a click on its backdrop');
  let lock = true;
  f.closeOverlay(
    as({
      id: '',
      classList: {
        contains: (/** @type {string} */ c) => c === 'vjs-lock-showing' && lock,
        remove: () => {
          lock = false;
        },
      },
    }),
    emptyWin
  );
  assert.strictEqual(lock, false, 'video.js menus still close the default way');
}
// Found on the TV (Sheyda player, 2026-12-04): Back on the quality dialog left the player.
// The dialog has build-hashed classes and closes with its own "بستن" button.
{
  const s = T.ADAPTERS.sheyda;
  assert.strictEqual(s.closeText, 'بستن', 'a visible Close button counts as an open overlay');
  let clicks = 0;
  s.closeOverlay(
    as({
      tagName: 'BUTTON',
      textContent: ' بستن ',
      classList: { contains: () => false },
      click() {
        clicks += 1;
      },
    }),
    emptyWin
  );
  assert.strictEqual(clicks, 1, "Back clicks the dialog's own Close button");
}
// Found on the TV (Filimo player, 2026-12-02): the fallback stopped on the time labels, the
// progress bar and the text span inside a button. Only things that do something on Enter count.
/** @param {string} className @param {string} [tagName] */
const el = (className, tagName) => ({ className, tagName: tagName || 'DIV' });
assert.strictEqual(T.isTarget(el('vjs-remaining-time vjs-time-control vjs-control')), false, 'time label');
assert.strictEqual(T.isTarget(el('vjs-current-time vjs-time-control vjs-control')), false, 'time label');
assert.strictEqual(T.isTarget(el('vjs-progress-control vjs-control')), false, 'progress bar (media keys seek)');
assert.strictEqual(T.isTarget(el('vjs-control-text', 'SPAN')), false, 'text inside a button');
assert.strictEqual(T.isTarget(as({ parentElement: { closest: () => ({ tagName: 'BUTTON' }) } })), false, 'nested icons do not take focus');
assert.strictEqual(T.isTarget(el('fullscreen action-bar-button', 'BUTTON')), true, 'player button');
assert.strictEqual(T.isTarget(el('vjs-play-control vjs-control vjs-button', 'BUTTON')), true, 'play button');
assert.strictEqual(T.isTarget(el('backButton')), true, 'site button div');
const inProgress = {
  className: 'vjs-progress-holder vjs-slider',
  tagName: 'DIV',
  closest: (/** @type {string} */ sel) => (sel === '.vjs-progress-control' ? {} : null),
};
assert.strictEqual(T.isTarget(as(inProgress)), false, 'anything inside the progress bar');
assert.strictEqual(T.isTarget(as({ className: 'x', tagName: 'BUTTON', closest: () => null })), true, 'closest() finding nothing keeps it');
assert.strictEqual(T.shouldFallback({ classMutations: 2, activeChanged: false, scrolled: false }), false);
assert.strictEqual(T.shouldFallback({ classMutations: 0, activeChanged: true, scrolled: false }), false);
assert.strictEqual(T.shouldFallback({ classMutations: 0, activeChanged: false, scrolled: true }), false);

// Task 2.4: install() with a fake browser window
/** @param {string} pathname @param {boolean} withTizen */
function fakeWin(pathname, withTizen) {
  /** @type {{ listeners: Listener[], timers: { fn: () => void, ms: number }[], back: number, go: number[], exit: number, registered: string[], close: number, appended: FakeNode[] }} */
  const calls = { listeners: [], timers: [], back: 0, go: [], exit: 0, registered: [], close: 0, appended: [] };
  /** @type {FakeWin['document']} */
  const doc = {
    querySelectorAll: () => [],
    querySelector: () => null,
    getElementById: () => null,
    createElement: (tag) => ({
      tagName: tag,
      setAttribute() {},
    }),
    head: { appendChild: (el) => calls.appended.push(el) },
    documentElement: { contains: () => false },
    body: null,
    activeElement: null,
  };
  /** @type {FakeWin} */
  const win = {
    document: doc,
    addEventListener: (type, fn, capture) => calls.listeners.push({ type, fn, capture }),
    history: {
      length: 2,
      back: () => {
        calls.back += 1;
      },
      go: (d) => calls.go.push(d),
    },
    getComputedStyle: () => ({ cursor: 'auto', display: 'block', visibility: 'visible' }),
    MutationObserver: class {
      observe() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    },
    setTimeout: (fn, ms) => {
      calls.timers.push({ fn, ms });
      return calls.timers.length;
    },
    clearTimeout: () => {},
    location: { pathname, search: '' },
    innerWidth: 1920,
    innerHeight: 1080,
    scrollX: 0,
    scrollY: 0,
    close: () => {
      calls.close += 1;
    },
  };
  if (withTizen) {
    win.tizen = {
      tvinputdevice: { registerKey: (k) => calls.registered.push(k) },
      application: {
        getCurrentApplication: () => ({
          exit: () => {
            calls.exit += 1;
          },
        }),
      },
    };
  }
  return { win, calls };
}
/** @param {{ listeners: Listener[] }} calls @param {number} keyCode @param {string} [type] */
const press = (calls, keyCode, type = 'keydown') => {
  const ev = {
    keyCode,
    prevented: 0,
    stopped: 0,
    preventDefault() {
      this.prevented += 1;
    },
    stopImmediatePropagation() {
      this.stopped += 1;
    },
  };
  calls.listeners.filter((l) => l.type === type).forEach((l) => l.fn(ev));
  return ev;
};
// Namava's trailer is a dialog over Home, smaller than the normal player.
{
  const { win, calls } = fakeWin('/', true);
  let open = true;
  const close = {
    click() {
      open = false;
    },
    getBoundingClientRect: () => ({ left: 300, top: 100, width: 40, height: 40, right: 340, bottom: 140 }),
  };
  const video = {
    currentTime: 4,
    duration: 58,
    paused: false,
    pause() {
      this.paused = true;
    },
    getBoundingClientRect: () => ({ left: 355, top: 156, right: 1565, bottom: 836 }),
  };
  win.document.documentElement.contains = () => true;
  win.document.querySelectorAll = (sel) => (!open ? [] : sel === 'video' ? [video] : sel.includes('e-close-') ? [close] : []);
  install(win, 'namava');
  assert.strictEqual(press(calls, 37).stopped, 0, 'let Namava handle arrows');
  press(calls, 19);
  assert.ok(video.paused, 'pause reaches the smaller trailer');
  press(calls, 417);
  assert.strictEqual(video.currentTime, 14);
  for (const key of [413, 10009]) {
    open = true;
    press(calls, key);
    assert.ok(!open, 'close trailer without leaving Home');
    assert.strictEqual(calls.exit + calls.back, 0);
  }
  press(calls, 10009);
  assert.strictEqual(calls.exit, 1);
  win.location.pathname = '/search';
  press(calls, 10009);
  assert.strictEqual(calls.back, 1);
}
{
  const { win, calls } = fakeWin('/w/1', false);
  /** @type {Set<string>} */
  const classes = new Set();
  win.document.documentElement.classList = {
    add(c) {
      classes.add(c);
    },
    remove(c) {
      classes.delete(c);
    },
  };
  /** @param {number} left @param {number} top @param {number} width @param {number} height */
  const rect = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height, width, height });
  /** @type {{ opacity: string, parentElement?: object }} */
  const panel = { opacity: '0' };
  const button = { tagName: 'BUTTON', textContent: 'Quality', parentElement: panel, getBoundingClientRect: () => rect(1200, 880, 100, 64) };
  const player = { querySelectorAll: (/** @type {string} */ sel) => (sel === 'button' ? [button] : []) };
  panel.parentElement = player;
  let video = { parentElement: player, currentTime: 120, duration: 1800, getBoundingClientRect: () => rect(0, 0, 1920, 1080) };
  win.document.documentElement.contains = (el) => el === video || el === button || el === player;
  win.document.querySelectorAll = (sel) => (sel === 'video' ? [video] : sel === 'button' ? [button] : []);
  win.getComputedStyle = (el) => ({ opacity: el.opacity || '1', visibility: 'visible', display: 'block' });
  const tv = install(win, 'sheyda');
  assert.strictEqual(tv.readState().controlsShown, false, 'an opacity-zero controls panel is hidden');
  for (let i = 0; i < 4; i++) press(calls, 39);
  assert.strictEqual(video.currentTime, 180, 'holding advances 10 + 10 + 10 + 30');
  press(calls, 37);
  assert.strictEqual(video.currentTime, 170, 'changing direction starts again at 10 seconds');
  panel.opacity = '1';
  video = { ...video, currentTime: 5 };
  assert.strictEqual(press(calls, 39).stopped, 0, 'new player keeps arrows when its buttons are visible');
  assert.strictEqual(video.currentTime, 5);
  assert.ok(!classes.has('tvfix-scrubbing'), 'new episode has no stale scrub ring');
  panel.opacity = '0';
  press(calls, 37);
  assert.strictEqual(video.currentTime, 0);
  press(calls, 13);
  assert.strictEqual(tv.readState().scrubbing, false);
}
{
  const { win, calls } = fakeWin('/w/1', false);
  /** @type {string | undefined} */
  let clicked;
  /** @type {(name: string, left: number) => { parentElement?: object, [member: string]: unknown }} */
  const option = (name, left) => ({
    tagName: 'BUTTON',
    textContent: name,
    setAttribute() {},
    removeAttribute() {},
    click() {
      clicked = name;
    },
    getBoundingClientRect: () => ({ left, top: 500, right: left + 100, bottom: 580, width: 100, height: 80 }),
  });
  const play = option('Play', 975);
  const quality = option('720p', 1100);
  const close = option('بستن', 700);
  let open = true;
  const menu = { querySelectorAll: () => [quality, close], contains: (/** @type {object} */ el) => el === quality || el === close };
  close.parentElement = quality.parentElement = menu;
  win.document.documentElement.contains = (el) => el === play || (open && menu.contains(el));
  win.document.querySelectorAll = (sel) => (sel.includes('button') ? (open ? [play, quality, close] : [play]) : []);
  const tv = install(win, 'sheyda');
  function arrow() {
    press(calls, 39);
    const timer = calls.timers.at(-1);
    assert.ok(timer);
    return timer.fn;
  }
  const delayed = arrow();
  open = false;
  delayed();
  assert.strictEqual(tv.readState().fixFocus, false, 'an old arrow cannot move focus onto the next screen');
  open = true;
  arrow()();
  press(calls, 13);
  assert.strictEqual(clicked, '720p', 'OK stays in the dialog even when Play is closer');
  press(calls, 10009);
  assert.strictEqual(clicked, 'بستن', 'Back closes only the dialog');
  assert.strictEqual(calls.back, 0);
}
{
  const { win, calls } = fakeWin('/fa/m/show', false);
  /** @param {string} id @param {number} part */
  const tile = (id, part) => ({ textContent: 'فصل ۱ قسمت ' + part, getAttribute: () => '/fa/w/' + id, querySelector: () => null, closest: () => null });
  const tiles = [tile('first', 1), tile('second', 2)];
  win.document.querySelectorAll = (sel) => (sel.includes('.videoItem') ? tiles : []);
  win.document.querySelector = (sel) => (sel === '.interviewTitle' ? { textContent: 'فصل ۱ قسمت ۱' } : {});
  win.localStorage = { getItem: (k) => (k === 'tvfix.finished' ? '{"first":{"next":"second"}}' : null) };
  win.history.replaceState = (_, __, path) => {
    win.location.pathname = path;
  };
  win.PopStateEvent = class {};
  win.dispatchEvent = () => {};
  install(win, 'filimo');
  for (const t of calls.timers) if (t.ms === 600) t.fn();
  assert.strictEqual(win.location.pathname, '/fa/m/second', 'a series URL can show a finished episode by title');
}
{
  const { win, calls } = fakeWin('/fa/details/x', false);
  install(win, 'filimo');
  const kd = calls.listeners.filter((l) => l.type === 'keydown');
  const ku = calls.listeners.filter((l) => l.type === 'keyup');
  assert.strictEqual(kd.length, 1, 'one keydown listener');
  assert.strictEqual(ku.length, 1, 'one keyup listener');
  assert.strictEqual(kd[0].capture, true, 'keydown in capture phase');
  assert.strictEqual(ku[0].capture, true, 'keyup in capture phase');
  const n = calls.listeners.length;
  install(win, 'filimo');
  assert.strictEqual(calls.listeners.length, n, 'second install adds nothing');
  assert.strictEqual(typeof win.__tvfix, 'object');
  assert.strictEqual(win.__tvfix?.site, 'filimo');

  const back = press(calls, 10009);
  assert.strictEqual(calls.back, 1, 'Back off home goes back once');
  assert.strictEqual(back.prevented, 1);
  assert.strictEqual(back.stopped, 1);
  const backUp = press(calls, 10009, 'keyup');
  assert.strictEqual(backUp.stopped, 1, 'keyup of a handled key is swallowed');

  const pause = press(calls, 19);
  assert.strictEqual(pause.stopped, 1, 'MediaPause without video never reaches Filimo (19 is "up" there)');
  const left = press(calls, 37);
  assert.strictEqual(left.stopped, 0, 'arrows go to the site first');
  assert.strictEqual(left.prevented, 0);
  assert.strictEqual(calls.exit + calls.close + calls.go.length, 0);
}
{
  const { win, calls } = fakeWin('/fa', true);
  install(win, 'filimo');
  assert.deepStrictEqual(calls.registered, ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaRewind', 'MediaFastForward']);
  const ev = press(calls, 10009);
  assert.strictEqual(calls.exit, 1, 'Back on home exits through tizen');
  assert.strictEqual(calls.back, 0, 'and does not go back');
  assert.strictEqual(ev.stopped, 1);
}
{
  const { win, calls } = fakeWin('/', false);
  install(win, 'sheyda');
  const style = calls.appended.find((el) => el.tagName === 'style');
  const css = String(style?.textContent);
  assert.ok(style && style.id === 'tvfix-style', 'focus ring style added');
  assert.ok(/\[data-tvfix-focus\]\s*\{[^}]*outline: 4px solid #fff !important/.test(css), 'tvfix focus rule');
  assert.ok(/(^|\})\s*:focus-visible\s*\{/.test(css), ':focus-visible is its own rule');
  assert.ok(/\[data-tvfix-scrub\]\s*\{[^}]*outline: 4px solid #fff/.test(css), 'timeline ring while scrubbing');
  assert.ok(/html\.tvfix-scrubbing button\s*\{\s*border-color: transparent !important/.test(css), 'one ring while scrubbing');
  // Ali's pick (2026-12-02, option B): Sheyda text 125% (16px root to 20px), side-menu labels on one line.
  assert.ok(/html\s*\{\s*font-size:\s*20px !important/.test(css), 'Sheyda root font is 20px');
  assert.ok(/nav a, nav a \*\s*\{\s*white-space:\s*nowrap !important/.test(css), 'Sheyda menu labels stay on one line');
}
{
  const { win, calls } = fakeWin('/fa', false);
  install(win, 'filimo');
  const style = calls.appended.find((el) => el.tagName === 'style');
  const css = String(style?.textContent);
  assert.ok(!/html\s*\{[^}]*font-size/.test(css), 'Filimo page text size untouched');
}

// Task 1.6: debug client (only when the gateway answers /__dbg/cmd)
{
  /** @type {FakeXHR[]} */
  const xhrs = [];
  class FakeXHR {
    method = '';
    url = '';
    body = '';
    status = 0;
    responseText = '';
    onload() {}
    constructor() {
      xhrs.push(this);
    }
    /** @param {string} method @param {string} url */
    open(method, url) {
      this.method = method;
      this.url = url;
    }
    setRequestHeader() {}
    /** @param {string} body */
    send(body) {
      this.body = body;
    }
  }
  /** @param {FakeXHR | undefined} x @param {number} status @param {string} text */
  const answer = (x, status, text) => {
    assert.ok(x);
    x.status = status;
    x.responseText = text;
    x.onload();
  };

  // off: the probe gets 404, nothing polls
  {
    const { win, calls } = fakeWin('/', false);
    win.XMLHttpRequest = FakeXHR;
    xhrs.length = 0;
    install(win, 'sheyda');
    const probe = xhrs.find((x) => x.url === '/__dbg/cmd');
    assert.ok(probe && probe.method === 'GET', 'probes /__dbg/cmd once at install');
    const timersBefore = calls.timers.length;
    answer(probe, 404, 'not found');
    assert.strictEqual(calls.timers.length, timersBefore, 'no polling when off');
    press(calls, 37);
    assert.ok(!xhrs.some((x) => x.url === '/__dbg/report'), 'no reports when off');
  }
  // on: commands run and report back
  {
    const { win, calls } = fakeWin('/', false);
    win.XMLHttpRequest = FakeXHR;
    win.JSON = JSON;
    xhrs.length = 0;
    install(win, 'sheyda');
    const probe = xhrs.find((x) => x.url === '/__dbg/cmd');
    answer(
      probe,
      200,
      JSON.stringify([
        { id: 'a', js: '6 * 7' },
        { id: 'b', js: 'throw new Error("boom")' },
      ])
    );
    /** @returns {{ id?: string, type?: string, ok?: boolean, value?: string, error?: string, code?: number, action?: string | null, defaultPrevented?: boolean }[]} */
    const reports = () => xhrs.filter((x) => x.url === '/__dbg/report' && x.method === 'POST').map((x) => JSON.parse(x.body));
    const a = reports().find((r) => r.id === 'a');
    assert.deepStrictEqual([a?.ok, a?.value], [true, '42']);
    const b = reports().find((r) => r.id === 'b');
    assert.strictEqual(b?.ok, false);
    assert.match(String(b?.error), /boom/);
    const poll = calls.timers.find((t) => t.ms === 1000);
    assert.ok(poll, 'polls every second when on');
    poll.fn();
    assert.strictEqual(xhrs.filter((x) => x.url === '/__dbg/cmd').length, 2, 'poll asks again');
    press(calls, 37);
    calls.timers.filter((t) => t.ms === 0).forEach((t) => t.fn());
    const key = reports().find((r) => r.type === 'key');
    assert.ok(key && key.code === 37 && key.action === null && key.defaultPrevented === false, 'keydown is reported');
  }
}

// Filimo watch progress: the watch reply's post address, the player's post format, the credits mark.
{
  const reply = {
    data: {
      attributes: {
        uid: 'ep7',
        serial: { enable: true },
        next_part: { uid: 'ep8', enable: true },
        watch_action: { visit_url: { formAction: '/api/visit/abc', frm_id: 12 }, cast_skip_arr: { cast_s: 2500 } },
      },
    },
  };
  assert.deepStrictEqual(T.watchInfo(reply), {
    statUrl: '/api/visit/abc',
    frmId: 12,
    movieId: 'ep7',
    movieType: 'serial',
    castS: 2500,
    nextUid: 'ep8',
    saved: null,
  });
  assert.strictEqual(T.watchInfo({ data: {} }), null, 'no watch_action');
  assert.strictEqual(T.watchInfo(null), null);

  const body = T.statBody({ movieId: 'ep7', movieType: 'serial', frmId: 12 }, { time: 600, buffered: 630, paused: true });
  assert.ok(T.isStatBody(body), 'our body reads as a stat post');
  const params = new URLSearchParams(body);
  assert.deepStrictEqual(JSON.parse(String(params.get('data[user_stat]'))), [
    { current_buffer_length: 630, current_player_time: 600, playing_buffer_time: 0, current_state: 'pause', playertype: 'vjs' },
  ]);
  assert.deepStrictEqual([params.get('movie_id'), params.get('movie_type'), params.get('frm-id')], ['ep7', 'serial', '12']);
  assert.strictEqual(T.isStatBody('movie_id=1'), false);
  assert.strictEqual(T.isStatBody(null), false);

  const fin = { e32: { next: 'e33', at: 1 }, e33: { next: 'e34', at: 2 }, loop: { next: 'loop', at: 3 } };
  assert.strictEqual(T.nextUnwatched(fin, 'e32'), 'e34', 'follows finished episodes to the first unfinished');
  assert.strictEqual(T.nextUnwatched(fin, 'e34'), null, 'an unfinished episode stays');
  assert.strictEqual(T.nextUnwatched(fin, 'loop'), null, 'a loop ends');
  assert.strictEqual(
    T.nextUnwatched({ a: { next: 'b', at: 1 }, b: { next: 'c', at: 2 }, c: { next: 'b', at: 3 } }, 'a'),
    null,
    'a chain that enters a cycle has no unwatched episode'
  );
  assert.strictEqual(T.nextUnwatched(null, 'e32'), null);
  assert.deepStrictEqual(Object.keys(T.pruneFinished(fin, 2)).sort(), ['e33', 'loop'], 'keeps the newest');

  assert.strictEqual(T.inCredits(2499, 2700, 2500), false);
  assert.strictEqual(T.inCredits(2500, 2700, 2500), true, 'from the credits mark');
  assert.strictEqual(T.inCredits(2560, 2700, 0), false, 'no mark: last 5% only');
  assert.strictEqual(T.inCredits(2566, 2700, 0), true);
  assert.strictEqual(T.inCredits(2500, 2700, 9999), false, 'a mark past the end is ignored');
  assert.strictEqual(T.inCredits(0, 2700, 2500), false);
}

// Delayed replies and videos left behind by the previous page must not write a different
// episode's resume time. Exercise the installed handlers, including the real XHR wrappers.
{
  const { win } = fakeWin('/fa/w/ep1', false);
  /** @type {Xhr[]} */
  const requests = [];
  /** @type {Record<string, string>} */
  const store = {};
  /** @type {Record<string, (event: object) => void>} */
  const events = {};
  const video = {
    tagName: 'VIDEO',
    duration: 1000,
    currentTime: 100,
    paused: true,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 1920, bottom: 1080, width: 1920, height: 1080 }),
  };
  win.location.origin = 'http://gw';
  win.localStorage = {
    getItem: (k) => store[k] ?? null,
    setItem: (k, v) => {
      store[k] = v;
    },
    removeItem: (k) => delete store[k],
  };
  win.document.addEventListener = (type, fn) => {
    events[type] = fn;
  };
  win.document.documentElement.contains = (el) => el === video;
  win.document.querySelectorAll = (sel) => (sel === 'video' ? [video] : []);
  class Xhr {
    method = '';
    url = '';
    body = '';
    status = 0;
    /** @type {unknown} */
    response = null;
    /** @type {() => void} */
    load = () => {};
    /** @param {string} method @param {string} url */
    open(method, url) {
      this.method = method;
      this.url = url;
    }
    /** @param {'load'} type @param {() => void} fn */
    addEventListener(type, fn) {
      this[type] = fn;
    }
    setRequestHeader() {}
    /** @param {string} [body] */
    send(body = '') {
      this.body = body;
      requests.push(this);
    }
    /** @param {unknown} response */
    answer(response) {
      this.response = response;
      this.status = 200;
      this.load();
    }
  }
  win.XMLHttpRequest = Xhr;
  const p = install(win, 'filimo').progress;
  /** @param {string} uid */
  function watch(uid) {
    const x = new Xhr();
    x.open('GET', '/__w/partner/TV/watch/uid/' + uid);
    x.send();
    return () =>
      x.answer({
        data: {
          uid,
          next_part: { enable: true, uid: uid + '-next' },
          watch_action: { visit_url: { formAction: '/stat/' + uid }, cast_skip_arr: { cast_s: 950 } },
        },
      });
  }
  const posts = () => requests.filter((r) => r.method === 'POST');
  /** @returns {Tvfix.Finished} */
  const finished = () => JSON.parse(store['tvfix.finished'] || '{}');
  watch('ep1')();
  events.pause({ target: video });
  assert.strictEqual(posts().length, 1, 'pause saves the active episode');
  const late = watch('ep1');
  win.location.pathname = '/fa/w/ep2';
  watch('ep2')();
  posts()[0].answer({ visitpost: { type: 'success', formAction: '/stat/ep1/again' } });
  assert.strictEqual(p.statUrl, '/__w/stat/ep2', 'late progress reply cannot replace the new post URL');
  late();
  assert.strictEqual(p.info?.movieId, 'ep2', 'late watch reply cannot switch episodes');
  const preview = { ...video, currentTime: 999 };
  events.pause({ target: preview });
  events.timeupdate({ target: preview });
  assert.strictEqual(posts().length, 1, 'a preview never saves playback time');
  assert.deepStrictEqual(finished(), {}, 'a preview cannot finish the episode');
  video.currentTime = 955;
  events.timeupdate({ target: video });
  assert.strictEqual(finished().ep2.next, 'ep2-next');
  const creditPost = posts().at(-1);
  assert.ok(creditPost);
  assert.strictEqual(creditPost.url, 'http://gw/__w/stat/ep2');
  creditPost.answer({ visitpost: { type: 'success', formAction: '/stat/ep2/again' } });
  assert.strictEqual(p.statUrl, '/__w/stat/ep2/again', 'current episode still advances the post URL');
  video.currentTime = 300;
  events.timeupdate({ target: video });
  assert.deepStrictEqual(finished(), {}, 'rewinding out of the credits keeps this episode resumable');
  events.pause({ target: video });
  assert.strictEqual(posts().at(-1)?.url, 'http://gw/__w/stat/ep2/again');
  win.document.hidden = true;
  win.document.querySelector = (sel) => (sel === 'video' ? video : null);
  video.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });
  video.currentTime = 307;
  events.visibilitychange({});
  assert.strictEqual(posts().length, 4, 'TV standby can save the player after it loses its layout');
  win.location.pathname = '/fa/m/ep2';
  video.currentTime = 980;
  events.timeupdate({ target: video });
  events.pause({ target: video });
  assert.strictEqual(posts().length, 4, 'a video outside the player cannot overwrite the episode');
  assert.deepStrictEqual(finished(), {});
}
