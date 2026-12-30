// gateway/tvfix.js installed on small pages in jsdom. jsdom has no layout, so an element's box comes
// from its data-box attribute ("left top width height"), and the page's timers run only in tick().
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test, mock } = require('node:test');
const { pathToFileURL } = require('node:url');
const vm = require('node:vm');
const { JSDOM, VirtualConsole } = require('jsdom');
const T = require('./tvfix');

const K = T.KEYS;
let clock = 1e12;
mock.method(Date, 'now', () => clock);

/** @typedef {{ method: string, url: string, body: string, status: number, response: unknown, responseText: string, onload?(): void, onerror?(): void, load?(): void }} Xhr */
/** @typedef {{ site?: string, url?: string, before?: (win: import('jsdom').DOMWindow) => void }} Options */

/** @param {string} html @param {Options} [options] */
function open(html, { site = 'sheyda', url = '/w/1', before } = {}) {
  const virtualConsole = new VirtualConsole();
  let reloads = 0;
  virtualConsole.on('jsdomError', () => (reloads += 1)); // all jsdom does for location.reload()
  const dom = new JSDOM(`<!doctype html><head></head><body>${html}</body>`, { url: 'http://gw:8090' + url, runScripts: 'outside-only', virtualConsole });
  const win = dom.window;
  const doc = win.document;
  win.Element.prototype.getBoundingClientRect = function () {
    const [left = 0, top = 0, width = 0, height = 0] = (this.getAttribute('data-box') || '').split(' ').map(Number);
    return /** @type {DOMRect} */ ({ left, top, width, height, right: left + width, bottom: top + height });
  };
  Object.assign(win, { innerWidth: 1920, innerHeight: 1080 });
  /** @type {{ id: number, at: number, fn: () => void }[]} */
  let timers = [];
  let ids = 0;
  Object.assign(win, {
    setTimeout: (/** @type {() => void} */ fn, /** @type {number} */ ms) => {
      timers.push({ id: ++ids, at: clock + ms, fn });
      return ids;
    },
  });
  /** @type {(string | number)[]} */
  const moves = [];
  win.History.prototype.back = () => void moves.push('back');
  win.History.prototype.go = (/** @type {number | undefined} */ delta) => void moves.push(Number(delta));
  Object.assign(win, { close: () => moves.push('close') });
  /** @type {Xhr[]} */
  const requests = [];
  class FakeXhr {
    /** @param {string} method @param {string} address */
    open(method, address) {
      Object.assign(this, { method, url: address });
    }
    /** @param {string} type @param {() => void} fn */
    addEventListener(type, fn) {
      Object.assign(this, { [type]: fn });
    }
    setRequestHeader() {}
    /** @param {string} body */
    send(body) {
      requests.push(Object.assign(/** @type {Xhr} */ (/** @type {unknown} */ (this)), { body }));
    }
  }
  Object.assign(win, { XMLHttpRequest: FakeXhr });
  before?.(win);
  const tv = T.install(/** @type {Tvfix.Win} */ (/** @type {unknown} */ (win)), site);

  /** @param {string} selector @returns {HTMLElement} */
  const $ = (selector) => {
    const el = doc.querySelector(selector);
    assert.ok(el instanceof win.HTMLElement, 'no ' + selector);
    return el;
  };
  // Runs every timer due in the next ms, then lets mutation observers report.
  /** @param {number} ms */
  const tick = async (ms) => {
    await Promise.resolve();
    const end = clock + ms;
    for (;;) {
      const [due] = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at);
      if (!due) break;
      timers = timers.filter((t) => t !== due);
      clock = Math.max(clock, due.at);
      due.fn();
      await Promise.resolve();
    }
    clock = end;
  };
  // Presses and releases; tells whether tvfix kept the key from the site.
  /** @param {number} keyCode */
  const press = (keyCode) => {
    const down = new win.KeyboardEvent('keydown', { keyCode, bubbles: true, cancelable: true });
    doc.body.dispatchEvent(down);
    doc.body.dispatchEvent(new win.KeyboardEvent('keyup', { keyCode, bubbles: true, cancelable: true }));
    return down.defaultPrevented;
  };
  const focused = () => doc.querySelector('[data-tvfix-focus]')?.id ?? null;
  return { win, doc, tv, $, tick, press, focused, moves, requests, reloads: () => reloads };
}

/** @param {HTMLElement} el @param {object} [over] */
function player(el, over) {
  /** @type {string[]} */
  const calls = [];
  const state = { duration: 1000, currentTime: 100, paused: false, ended: false, buffered: { length: 0, end: () => 0 }, ...over };
  for (const [name, value] of Object.entries(state)) Object.defineProperty(el, name, { value, writable: true, configurable: true });
  Object.assign(el, { play: () => calls.push('play'), pause: () => calls.push('pause') });
  return { video: /** @type {HTMLVideoElement} */ (el), calls };
}

const FULL = 'data-box="0 0 1920 1080"';
const PLAYER = `<div id="root"><video ${FULL}></video>
  <button id="a" data-box="800 510 100 60">A</button><button id="b" data-box="1000 510 100 60">B</button>
  <button id="off" disabled data-box="1100 510 100 60">off</button>
  <div id="c" style="cursor: pointer" data-box="1200 510 100 60"></div><a id="link" href="#x" data-box="850 100 100 60">x</a></div>`;

test('arrows the player ignores move a visible focus, and OK clicks it', async () => {
  const page = open(PLAYER);
  player(page.$('video'));
  await page.tick(200);
  assert.equal(page.$('#c').getAttribute('tabindex'), '0', 'a clickable box in the player can take focus');
  assert.equal(page.press(K.Left), false, 'the player sees the arrow first');
  await page.tick(80);
  assert.equal(page.focused(), 'a', 'nothing happened, so tvfix moves');
  assert.equal(page.press(K.Right), true);
  assert.equal(page.focused(), 'b');
  page.press(K.Right);
  assert.equal(page.focused(), 'c', 'the disabled button is skipped');
  let clicks = 0;
  page.$('#c').addEventListener('click', () => (clicks += 1));
  assert.equal(page.press(K.Enter), true);
  assert.equal(clicks, 1);
  assert.equal(page.press(K.Right), false, 'nothing further: the player gets the key back');
  assert.equal(page.focused(), null);
});

test('an arrow the player handles leaves focus alone', async () => {
  const page = open(PLAYER);
  player(page.$('video'));
  await page.tick(200);
  for (const act of [() => page.$('#a').classList.add('on'), () => page.$('#a').focus(), () => page.win.dispatchEvent(new page.win.Event('scroll'))]) {
    page.press(K.Left);
    act();
    await page.tick(80);
    assert.equal(page.focused(), null);
  }
  page.press(K.Up);
  page.$('#link').remove();
  await page.tick(80);
  assert.equal(page.focused(), null, 'nothing that way');
});

test('focus is dropped when its control goes away', async () => {
  const page = open(PLAYER);
  player(page.$('video'));
  const focusA = async () => {
    page.press(K.Left);
    await page.tick(80);
    assert.equal(page.focused(), 'a');
  };
  await focusA();
  page.$('#a').setAttribute('disabled', '');
  page.press(K.Up);
  assert.equal(page.focused(), null, 'disabled');
  page.$('#a').removeAttribute('disabled');
  await focusA();
  page.press(K.Back);
  assert.equal(page.focused(), null, 'Back');
  await focusA();
  page.$('#a').remove();
  await page.tick(0);
  assert.equal(page.tv.readState().fixFocus, false, 'removed');
});

test('old engines that throw on focus calls still move the ring', async () => {
  const fail = () => {
    throw new Error('old');
  };
  const page = open(PLAYER, { before: (win) => Object.assign(win.HTMLElement.prototype, { focus: fail, blur: fail, scrollIntoView: fail }) });
  player(page.$('video'));
  page.press(K.Left);
  await page.tick(80);
  assert.equal(page.focused(), 'a');
  page.press(K.Back);
  assert.equal(page.focused(), null);
});

test('an engine without closest() still makes the player controls reachable', async () => {
  const page = open(PLAYER, { before: (win) => void Reflect.deleteProperty(win.Element.prototype, 'closest') });
  player(page.$('video'));
  await page.tick(200);
  assert.equal(page.$('#c').getAttribute('tabindex'), '0');
});

test('without a working MutationObserver the fallback still runs', async () => {
  const page = open(PLAYER, {
    before: (win) =>
      Object.assign(win, {
        MutationObserver: class {
          observe() {
            throw new Error('no root');
          }
          disconnect() {}
        },
      }),
  });
  player(page.$('video'));
  page.press(K.Left);
  await page.tick(80);
  assert.equal(page.focused(), 'a');
});

test("the site's own highlight is where a move starts", async () => {
  const page = open(PLAYER);
  player(page.$('video'));
  page.tv.adapter.siteFocus = '#a';
  page.press(K.Right);
  await page.tick(80);
  assert.equal(page.focused(), 'b');
  page.tv.adapter.siteFocus = null;
  page.press(K.Up);
  assert.equal(page.focused(), 'link');
});

test("the site's play button is used when it names one, else the video", () => {
  const page = open(PLAYER);
  const { calls } = player(page.$('video'));
  let clicks = 0;
  page.$('#a').addEventListener('click', () => (clicks += 1));
  page.tv.adapter.playButton = '#a';
  page.press(K.MediaPlay);
  page.tv.adapter.playButton = null;
  assert.deepEqual([clicks, calls], [1, []]);
  page.press(K.MediaPause);
  assert.deepEqual(calls, ['pause']);
});

test('what is on screen decides: hidden, off-screen and small videos do not count', () => {
  const page = open(`<div style="opacity: 0"><video ${FULL}></video></div><video data-box="0 0 300 200"></video><video data-box="5000 0 1920 1080"></video>`);
  assert.equal(page.tv.readState().hasVideo, false);
  assert.equal(page.press(K.Left), false);
  const dialogs = open('<div role="dialog" data-box="0 -90 50 50"></div><div role="dialog"></div>');
  assert.equal(dialogs.tv.readState().overlayOpen, false);
  assert.equal(open('', { site: 'unknown' }).tv.adapter, T.ADAPTERS.sheyda);
});

test('scrubbing marks the timeline and wakes the player bar', async () => {
  const page = open(`<div id="root"><video ${FULL}></video><div id="bar" data-box="100 900 1700 8"><i style="width: 40%"></i></div><div><b></b></div>
    <a id="link" href="#x" data-box="100 500 100 60">x</a></div>`);
  const { video } = player(page.$('video'));
  let wakes = 0;
  page.$('#root').addEventListener('mousemove', () => (wakes += 1));
  assert.equal(page.press(K.Right), true);
  assert.deepEqual([video.currentTime, wakes, page.$('#bar').hasAttribute('data-tvfix-scrub')], [110, 1, true]);
  assert.equal(page.press(K.Up), false);
  assert.equal(page.$('#bar').hasAttribute('data-tvfix-scrub'), false, 'Up hands the keys back');
  page.press(K.Down); // the link is below nothing
  page.press(K.Up);
  await page.tick(80);
  assert.equal(page.focused(), 'link');
  page.press(K.Left);
  assert.deepEqual([page.focused(), video.currentTime], [null, 100], 'scrubbing takes over from the fallback focus');
  page.$('#root').remove();
  await page.tick(0);
  assert.equal(page.tv.readState().scrubbing, false, 'the player is gone');
});

test('scrubbing works on an engine without MouseEvent and on a bare video', async () => {
  const page = open(`<video ${FULL}></video>`, { before: (win) => Object.assign(win, { MouseEvent: undefined }) });
  const { video } = player(page.$('video'));
  page.press(K.Right);
  assert.equal(video.currentTime, 110);
  Object.defineProperty(video, 'parentElement', { value: null });
  page.press(K.Right);
  assert.equal(video.currentTime, 120);
  page.press(K.Up);
  assert.equal(page.press(K.Up), false, 'with no controls to look for, the site keeps its arrows');
  await page.tick(80);
  assert.equal(page.focused(), null);
});

test('a leftover focus is dropped once the fallback is off', async () => {
  const page = open(PLAYER);
  player(page.$('video'));
  page.press(K.Left);
  await page.tick(80);
  page.tv.adapter.fallback = false;
  assert.equal(page.press(K.Right), false);
  delete page.tv.adapter.fallback;
  assert.equal(page.focused(), null);
});

test('Back closes a dialog without its own button by sending Escape', () => {
  const page = open('<div role="dialog" id="d" data-box="0 0 500 500">x</div>');
  /** @type {string[]} */
  const keys = [];
  page.doc.addEventListener('keydown', (e) => keys.push(e.key));
  page.press(K.Back);
  assert.deepEqual(keys, ['Escape']);
  Object.defineProperty(page.doc, 'activeElement', { value: null });
  page.press(K.Back);
  assert.deepEqual(keys, ['Escape', 'Escape'], 'with nothing focused the dialog gets it');
  keys.pop();
  Object.assign(page.win, { KeyboardEvent: undefined });
  const { closeOverlay } = page.tv.adapter;
  closeOverlay(page.$('#d'), /** @type {Tvfix.Win} */ (/** @type {unknown} */ (page.win)));
  closeOverlay(null, /** @type {Tvfix.Win} */ (/** @type {unknown} */ (page.win)));
  assert.deepEqual(keys, ['Escape'], 'an old engine sends nothing and does not fail');
  T.ADAPTERS.namava.closeOverlay(null, /** @type {Tvfix.Win} */ (/** @type {unknown} */ (page.win)));
});

test('Back on home tries each way out until one works', async () => {
  const page = open('', {
    url: '/',
    before: (win) =>
      Object.assign(win, {
        tizen: {
          application: {
            getCurrentApplication() {
              throw new Error('not allowed here');
            },
          },
        },
        navigation: { currentEntry: { index: 0 } },
      }),
  });
  page.press(K.Back);
  assert.deepEqual(page.moves, []);
  await page.tick(500);
  assert.deepEqual(page.moves, [-1]);
  await page.tick(2000);
  assert.deepEqual(page.moves, [-1, 'close']);
});

test('media keys that are already registered do no harm', () => {
  const registerKey = () => {
    throw new Error('registered');
  };
  assert.ok(open('', { before: (win) => Object.assign(win, { tizen: { tvinputdevice: { registerKey } } }) }).tv);
});

test("Back in Filimo's player skips the episodes played in a row", () => {
  const urls = ['http://gw:8090/fa', null, 'http://gw:8090/fa/w/a', 'http://gw:8090/fa/w/b'];
  const page = open('', {
    site: 'filimo',
    url: '/fa/w/b',
    before: (win) => Object.assign(win, { navigation: { currentEntry: { index: 3 }, entries: () => urls.map((url) => ({ url })) } }),
  });
  page.press(K.Back);
  assert.deepEqual(page.moves, [-2]);
  assert.equal(T.playerBackSteps([null, null], 1), 1);
});

test("Filimo's search keys move by position, and its text box stays read-only", async () => {
  const key = (/** @type {string} */ id, /** @type {number} */ x) => `<li><button class="selectableItem" id="${id}" data-box="${x} 0 50 50"></button></li>`;
  const page = open(`<div class="keyControlWrapper"><ul class="selectableRow activeRow">${key('k1', 0)}${key('k2', 60)}</ul></div>`, {
    site: 'filimo',
    url: '/fa/search',
  });
  assert.ok(!page.doc.documentElement.classList.contains('tvfix-search'));
  page.$('#k1').classList.add('activeItem');
  page.doc.body.insertAdjacentHTML('beforeend', '<input id="searchInput">');
  await page.tick(0);
  assert.ok(page.doc.documentElement.classList.contains('tvfix-search'));
  assert.equal(page.press(K.Right), true);
  assert.ok(page.$('#k2').classList.contains('activeItem'));
  assert.equal(page.press(K.Right), true, 'the edge is swallowed');
  assert.equal(page.press(K.Down), false, 'below the keys Filimo moves on');
  page.doc.body.insertAdjacentHTML('beforeend', '<input id="other">');
  page.$('#other').focus();
  assert.equal(/** @type {HTMLInputElement} */ (page.$('#searchInput')).readOnly, true);
});

// ---- Filimo's series page ----

/** @param {[uid: string, part: number][]} episodes @param {string} [extra] */
const series = (episodes, extra = '<button class="activeItem" id="play">play</button>') =>
  `<h1 class="interviewTitle">فصل ۱ قسمت ۱</h1>${extra}<div class="horizontal-list" id="list"><div class="selectableRow" id="row">${episodes
    .map(
      ([uid, part], i) =>
        `<div class="videoItem" id="${uid}" route="/fa/w/${uid}" data-box="${1500 - i * 300} 500 280 200"><i class="faTitle">فصل ۱ قسمت ${part}</i></div>`
    )
    .join('')}</div></div>`;
/** @type {[string, number][]} */
const THREE = [
  ['e1', 1],
  ['e2', 2],
  ['e3', 3],
];
/** @param {object} finished */
const watched = (finished) => (/** @type {import('jsdom').DOMWindow} */ win) => win.localStorage.setItem('tvfix.finished', JSON.stringify(finished));

test('the row focuses the page episode and keeps to its end', async () => {
  const page = open(series(THREE), {
    site: 'filimo',
    url: '/fa/m/e3',
    before: (win) => Object.defineProperty(win.Element.prototype, 'clientWidth', { value: 650 }),
  });
  await page.tick(600);
  assert.ok(page.$('#e3').classList.contains('activeItem'));
  assert.equal(page.$('#row').style.marginRight, '-300px');
  page.$('#row').style.marginRight = '-900px';
  await page.tick(0);
  assert.equal(page.$('#row').style.marginRight, '-300px', 'overscroll is pulled back');
  page.$('#row').style.marginRight = '-100px';
  await page.tick(0);
  assert.equal(page.$('#row').style.marginRight, '-100px', 'normal scrolling is left alone');
  page.$('#row').style.marginRight = '0px';
  await page.tick(0);
  page.$('#e2').remove();
  page.$('#e3').remove();
  page.$('#row').style.marginRight = '-900px';
  await page.tick(0);
  assert.equal(page.$('#row').style.marginRight, '-900px', 'one tile has no end to keep to');
});

test('after the player the page shows the episode just played', async () => {
  const events = { pop: 0 };
  const page = open(series(THREE), {
    site: 'filimo',
    url: '/fa/m/e1?x=1',
    before: (win) => {
      win.sessionStorage.setItem('tvfix.lastPath', '/fa/w/e2');
      win.addEventListener('popstate', () => (events.pop += 1));
    },
  });
  assert.deepEqual([page.win.location.pathname + page.win.location.search, events.pop], ['/fa/m/e2?x=1', 1]);
});

test('a finished episode gives way to the next one, also without PopStateEvent or storage', async () => {
  const page = open(series(THREE), {
    site: 'filimo',
    url: '/fa/m/e1',
    before: (win) => {
      watched({ e1: { next: 'e2', at: 1 } })(win);
      Object.assign(win, { PopStateEvent: undefined });
      Object.defineProperty(win, 'sessionStorage', { value: undefined });
    },
  });
  assert.equal(page.win.location.pathname, '/fa/m/e2');
});

test('a series address follows its title to the unfinished episode', async () => {
  const page = open(series(THREE), { site: 'filimo', url: '/fa/m/show', before: watched({ e1: { next: 'e2', at: 1 } }) });
  await page.tick(600);
  assert.equal(page.win.location.pathname, '/fa/m/e2');
  const fresh = open(series(THREE), { site: 'filimo', url: '/fa/m/show' });
  await fresh.tick(600);
  assert.ok(fresh.$('#e1').classList.contains('activeItem'), 'nothing finished: focus the titled episode');
});

test('the restore steps back when the viewer or the site was first', async () => {
  const pressed = open(series(THREE), { site: 'filimo', url: '/fa/m/e2' });
  pressed.press(K.Down);
  await pressed.tick(600);
  assert.ok(pressed.$('#play').classList.contains('activeItem'), 'a key press wins');
  const early = open(series(THREE, ''), { site: 'filimo', url: '/fa/m/e2' });
  early.press(K.Down);
  early.$('#e1').classList.add('activeItem');
  early.doc.body.append('x');
  await early.tick(1000);
  assert.ok(early.$('#e1').classList.contains('activeItem'));
  const chosen = open(series(THREE), { site: 'filimo', url: '/fa/m/e2' });
  chosen.$('#play').classList.remove('activeItem');
  chosen.$('#e1').classList.add('activeItem');
  await chosen.tick(600);
  assert.ok(chosen.$('#e1').classList.contains('activeItem'), 'Filimo already chose a tile');
  const left = open(series(THREE), { site: 'filimo', url: '/fa/m/e2' });
  left.win.history.replaceState(null, '', '/fa');
  await left.tick(600);
  assert.ok(left.$('#play').classList.contains('activeItem'), 'another page by now');
});

test("it waits for Filimo's first focus, but not for ever", async () => {
  const page = open(series(THREE, '<button id="play">play</button>'), { site: 'filimo', url: '/fa/m/e2' });
  await page.tick(400);
  page.$('#play').classList.add('activeItem');
  await page.tick(1000);
  assert.ok(page.$('#e2').classList.contains('activeItem'));
  const never = open(series(THREE, ''), { site: 'filimo', url: '/fa/m/e2' });
  await never.tick(60000);
  never.doc.body.insertAdjacentHTML('beforeend', '<b class="activeItem"></b>');
  await never.tick(1000);
  assert.ok(never.$('#e2').classList.contains('activeItem'), 'a later page change starts it again');
});

test('a page that loads late, and leaving it again', async () => {
  const page = open('', { site: 'filimo', url: '/fa/m/e2' });
  page.doc.body.innerHTML = series(THREE);
  await page.tick(1000);
  assert.ok(page.$('#e2').classList.contains('activeItem'));
  page.win.history.replaceState(null, '', '/fa');
  page.doc.body.append('x');
  await page.tick(0);
  page.$('#row').style.marginRight = '-9000px';
  await page.tick(0);
  assert.equal(page.$('#row').style.marginRight, '-9000px', 'the row is no longer watched');
});

test('tiles without a title, an address or a row are handled', async () => {
  const page = open(
    '<button class="activeItem" id="play"></button><h1 class="interviewTitle">قسمت ۱</h1><div class="horizontal-list"><p class="videoItem" id="t">قسمت ۱</p></div>',
    {
      site: 'filimo',
      url: '/fa/m/x',
    }
  );
  await page.tick(600);
  assert.ok(page.$('#play').classList.contains('activeItem'), 'no row to move into');
  const single = open(series([['e1', 1]]), { site: 'filimo', url: '/fa/m/e1' });
  await single.tick(600);
  assert.equal(single.$('#row').style.marginRight, '0px');
  assert.equal(T.episodeNumbers(null), null);
});

// ---- Filimo's watch progress ----

/** @param {string} uid @param {object} [over] */
const watchReply = (uid, over) => ({
  data: {
    uid,
    serial: { enable: true },
    next_part: { enable: true, uid: uid + 'n' },
    watch_action: { visit_url: { formAction: '/stat/' + uid }, cast_skip_arr: { cast_s: 900 }, ...over },
  },
});

/** @param {Options} [options] @param {object} [over] */
function watching(options, over) {
  const page = open(`<div><video ${FULL}></video></div>`, { site: 'filimo', url: '/fa/w/e1', ...options });
  const { video } = player(page.$('video'), over);
  /** @param {string} method @param {string} url @param {string} [body] */
  const request = (method, url, body) => {
    const x = new page.win.XMLHttpRequest();
    x.open(method, url);
    x.send(body);
    const sent = page.requests.at(-1);
    assert.ok(sent);
    return sent;
  };
  /** @param {Xhr} x @param {unknown} json */
  const answer = (x, json) => {
    Object.assign(x, { status: 200, ...(typeof json === 'string' ? { responseText: json } : { response: json }) });
    x.load?.();
  };
  const load = (reply = /** @type {unknown} */ (watchReply('e1'))) => answer(request('GET', '/__w/partner/TV/watch/uid/e1'), reply);
  /** @param {string} type */
  const fire = (type) => video.dispatchEvent(new page.win.Event(type));
  const posts = () => page.requests.filter((r) => r.method === 'POST' && /stat/.test(r.url));
  /** @param {boolean} hidden */
  const hide = (hidden) => {
    Object.defineProperty(page.doc, 'hidden', { value: hidden, configurable: true });
    page.doc.dispatchEvent(new page.win.Event('visibilitychange'));
  };
  return { ...page, video, request, answer, load, fire, posts, hide };
}

test('Back and Stop save the position before they leave', () => {
  for (const [key, why] of /** @type {const} */ ([
    [K.Back, 'back'],
    [K.MediaStop, 'stop'],
  ])) {
    const page = watching(undefined, { buffered: { length: 1, end: () => 130 } });
    page.load();
    page.press(key);
    assert.match(page.tv.progress.log.join('\n'), new RegExp(`${why} t=100`));
    /** @type {{ current_player_time: number, current_buffer_length: number, current_state: string }[]} */
    const [stat] = JSON.parse(String(new URLSearchParams(page.posts()[0].body).get('data[user_stat]')));
    assert.deepEqual([stat.current_player_time, stat.current_buffer_length, stat.current_state], [100, 130, 'play']);
    assert.deepEqual(page.moves, ['back']);
  }
});

test('one position is saved once, and a video without a buffer still saves', async () => {
  const page = watching(undefined, { buffered: null });
  page.fire('pause');
  assert.equal(page.posts().length, 0, 'nothing is known about the episode yet');
  page.load();
  page.fire('pause');
  page.fire('pause');
  assert.equal(page.posts().length, 1);
  await page.tick(3000);
  page.fire('pause');
  assert.equal(page.posts().length, 2);
  page.doc.body.dispatchEvent(new page.win.Event('pause', { bubbles: true }));
  page.doc.body.dispatchEvent(new page.win.Event('timeupdate', { bubbles: true }));
  assert.equal(page.posts().length, 2, 'other elements do not count');
});

test('leaving the page saves with a beacon, or with a request when that fails', () => {
  /** @type {(() => boolean)[]} */
  const beacons = [
    () => true,
    () => false,
    () => {
      throw new Error('blocked');
    },
  ];
  beacons.forEach((sendBeacon, i) => {
    const page = watching({ before: (win) => Object.defineProperty(win.navigator, 'sendBeacon', { value: sendBeacon }) });
    page.load();
    page.win.dispatchEvent(new page.win.Event('pagehide'));
    assert.equal(page.posts().length, i ? 1 : 0);
  });
});

test('a long standby reloads the player, a short one does not', async () => {
  const page = watching();
  page.load();
  page.hide(false);
  page.hide(true);
  await page.tick(5000);
  page.hide(false);
  assert.equal(page.reloads(), 0);
  page.hide(true);
  await page.tick(11 * 60 * 1000);
  page.hide(false);
  assert.equal(page.reloads(), 1);
  assert.match(page.tv.progress.log.join('\n'), /visible after 660s/);
});

test("the player's next post goes to the newest address", () => {
  const page = watching();
  page.load(watchReply('e1', { visit_url: { formAction: 'https://www.filimo.com/stat/1' } }));
  const body = T.statBody({ movieId: 'e1', movieType: 'film', frmId: undefined }, { time: 5, buffered: 0, paused: false });
  const first = page.request('POST', '/__w/stat/1', body);
  page.answer(first, JSON.stringify({ visitpost: { type: 'success', formAction: 'https://api.filimo.com/stat/2' } }));
  assert.equal(page.tv.progress.statUrl, '/__a/stat/2');
  const second = page.request('post', '/__w/stat/1', body);
  assert.equal(second.url, 'http://gw:8090/__a/stat/2');
  page.answer(second, 'not json');
  assert.equal(page.tv.progress.statUrl, '/__a/stat/2', 'an unreadable reply changes nothing');
  page.answer(page.request('POST', '/__a/stat/2', body), { visitpost: { type: 'success', formAction: 'https://elsewhere.example/x' } });
  assert.equal(page.tv.progress.statUrl, '/__a/stat/2', 'nor does an address outside Filimo');
  const relative = watching();
  relative.load(watchReply('e1', { visit_url: { formAction: 'stat/9' } }));
  assert.equal(relative.tv.progress.statUrl, '/__w/stat/9');
});

test('replies without an episode, a post address or a mark', () => {
  const page = watching();
  page.load({ data: {} });
  assert.equal(page.tv.progress.info, null);
  assert.equal(T.watchInfo({ watch_action: {} }), null);
  assert.deepEqual(T.watchInfo({ watch_action: { visit_url: { formAction: '/x' }, last_watch_position: { percent: 5 } } }), {
    statUrl: '/x',
    frmId: undefined,
    movieId: undefined,
    movieType: 'film',
    castS: 0,
    nextUid: null,
    saved: { percent: 5 },
  });
  assert.match(
    T.statBody({ movieId: undefined, movieType: 'film', frmId: undefined }, { time: 1, buffered: 0, paused: true }),
    /movie_id=&movie_type=film&frm-id=$/
  );
});

test('watching an episode again takes it off the finished list, and the log stays short', () => {
  const page = watching({ before: watched({ e1: { next: 'e2', at: 1 } }) });
  for (let i = 0; i < 70; i++) page.load();
  assert.equal(page.win.localStorage.getItem('tvfix.finished'), '{}');
  assert.equal(page.tv.progress.log.length, 60);
});

test('without storage the player still works', () => {
  const page = watching({
    before: (win) => {
      Object.defineProperty(win, 'localStorage', { value: undefined });
    },
  });
  page.load();
  page.video.currentTime = 950;
  page.fire('timeupdate');
  assert.equal(page.posts().length, 1, 'the credits are still saved');
});

test('a request that was never opened, and a page without XMLHttpRequest', () => {
  const page = watching();
  assert.equal(page.request('GET', '').url, '');
  new page.win.XMLHttpRequest().send();
  assert.equal(page.requests.at(-1)?.url, undefined);
  assert.ok(open('', { site: 'filimo', url: '/fa', before: (win) => Object.assign(win, { XMLHttpRequest: undefined }) }).tv);
});

// ---- debug channel ----

/** @param {Options} [options] @param {string} [html] */
function debugging(options, html = '') {
  const page = open(html, options);
  const reports = () => page.requests.filter((r) => r.url === '/__dbg/report').map((r) => /** @type {Record<string, unknown>} */ (JSON.parse(r.body)));
  /** @param {number} status @param {string} responseText */
  const answer = (status, responseText) => {
    const poll = page.requests.filter((r) => r.url === '/__dbg/cmd').at(-1);
    assert.ok(poll);
    Object.assign(poll, { status, responseText });
    poll.onload?.();
  };
  /** @param {string} js */
  const run = async (js) => {
    answer(200, JSON.stringify([{ id: 'x', js }]));
    await Promise.resolve();
    await Promise.resolve();
    return reports().at(-1);
  };
  const polls = () => page.requests.filter((r) => r.url === '/__dbg/cmd').length;
  return { ...page, reports, answer, run, polls };
}

test('debug: values, promises and errors come back as text', async () => {
  const page = debugging();
  const value = async (/** @type {string} */ js) => (await page.run(js))?.value;
  assert.equal(await value('undefined'), 'undefined');
  assert.equal(await value('Promise.resolve(3)'), '3');
  assert.equal(await value('var o = {}; o.o = o; o'), '[object Object]', 'a circular value');
  assert.equal(String(await value('"x".repeat(300000)')).length, 200 * 1024);
  assert.match(String((await page.run('Promise.reject({ stack: "at x" })'))?.error), /^at x$/, 'an error from another frame keeps its stack');
  assert.deepEqual(await page.run('Promise.reject("no")'), { type: 'eval', id: 'x', ok: false, error: 'no' });
});

test('debug: early errors wait for the gateway, and polling survives a break', async () => {
  const page = debugging();
  /** @param {object} detail */
  const crash = (detail) => page.win.dispatchEvent(new page.win.ErrorEvent('error', detail));
  for (let i = 0; i < 60; i++) crash({ message: 'm' + i });
  page.requests[0].onerror?.();
  await page.tick(1000);
  assert.equal(page.polls(), 1, 'no channel seen yet: no polling');
  page.answer(200, 'not json');
  assert.equal(page.reports().length, 50);
  crash({ message: 'late', error: new Error('boom') });
  assert.match(String(page.reports().at(-1)?.stack), /boom/);
  page.requests[0].onerror?.();
  await page.tick(1000);
  assert.ok(page.polls() > 1);
  Object.assign(page.win, {
    XMLHttpRequest: class {
      constructor() {
        throw new Error('gone');
      }
    },
  });
  crash({ message: 'unsent' });
});

test('debug: keys and progress are reported', async () => {
  const page = debugging({ site: 'filimo', url: '/fa/w/e1' }, `<video ${FULL}></video>`);
  player(page.$('video'));
  page.answer(200, '[]');
  page.press(K.MediaPlay);
  await page.tick(0);
  assert.deepEqual(page.reports().at(-1), { type: 'key', code: K.MediaPlay, action: 'play', defaultPrevented: true });
  Object.defineProperty(page.doc, 'hidden', { value: false });
  page.doc.dispatchEvent(new page.win.Event('visibilitychange'));
  assert.deepEqual(page.reports().at(-1), { type: 'progress', what: 'visible after 0s' });
});

test('debug: a snapshot has the styles in use and no scripts', async () => {
  const page = debugging(undefined, '<style>p { color: red; }</style><script>1</script><p>hi</p>');
  const styles = page.doc.styleSheets[1];
  styles.insertRule('b { color: blue; }');
  const closed = {
    get cssRules() {
      throw new Error('cross-origin');
    },
  };
  Object.defineProperty(page.doc, 'styleSheets', { value: [styles, { href: 'http://x/a.css' }, closed] });
  /** @type {{ url: string, html: string, devicePixelRatio: number }} */
  const snap = JSON.parse(String((await page.run('snapshot'))?.value));
  assert.equal(snap.url, 'http://gw:8090/w/1');
  assert.match(snap.html, /<style>b \{ ?color: blue; ?\}\np \{ ?color: red; ?\}<\/style><\/head>/);
  assert.doesNotMatch(snap.html, /<script/);
  const real = page.doc.documentElement;
  const headless = page.doc.createElement('html');
  headless.innerHTML = '';
  headless.querySelector('head')?.remove();
  Object.defineProperty(page.doc, 'documentElement', { value: headless, configurable: true });
  Object.defineProperty(page.win, 'devicePixelRatio', { value: 0 });
  assert.match(String((await page.run('snapshot'))?.value), /"devicePixelRatio":1,"html":"<html>.*<style>/);
  Object.defineProperty(page.doc, 'documentElement', { value: null, configurable: true });
  assert.match(String((await page.run('snapshot'))?.value), /"html":""/);
  Object.defineProperty(page.doc, 'documentElement', { value: real, configurable: true });
});

test('a page without <head> still gets the focus ring', () => {
  const page = open('', { before: (win) => win.document.head.remove() });
  assert.ok(page.doc.documentElement.lastElementChild?.id === 'tvfix-style');
});

test('the script tag installs tvfix for the site it names', () => {
  const file = path.join(__dirname, 'tvfix.js');
  const source = fs.readFileSync(file, 'utf8');
  for (const [tag, site] of /** @type {const} */ ([
    ['<script data-site="namava"></script>', 'namava'],
    ['<script></script>', undefined],
    ['', undefined],
  ])) {
    const dom = new JSDOM(tag, { url: 'http://gw/', runScripts: 'outside-only' });
    Object.defineProperty(dom.window.document, 'currentScript', { value: dom.window.document.querySelector('script') });
    Object.assign(dom.window, { XMLHttpRequest: undefined });
    vm.runInContext(source, dom.getInternalVMContext(), { filename: pathToFileURL(file).href });
    const { __tvfix } = /** @type {{ __tvfix?: Tvfix.Installed }} */ (/** @type {unknown} */ (dom.window));
    assert.equal(__tvfix?.site, site);
    dom.window.close();
  }
  vm.runInNewContext(source, {}, { filename: pathToFileURL(file).href }); // neither Node nor a browser
});
