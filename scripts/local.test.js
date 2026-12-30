// Tests for scripts/local.js (the desktop Chrome harness). Run with npm test.
'use strict';
const assert = require('assert');
const vm = require('vm');
const L = require('./local');
const { appPage } = require('./tv-cdp');

// Chrome can promote its own Settings tab after a key press. Both clients must keep
// targeting the app, including the initial blank page used on a TV.
{
  const settings = { type: 'page', url: 'chrome://settings/help' };
  const worker = { type: 'service_worker', url: 'https://example.com/sw.js' };
  for (const url of ['about:blank', 'file:///index.html', 'http://127.0.0.1:8090/fa', 'https://tv.sheyda.ir/']) {
    const app = { type: 'page', url };
    assert.strictEqual(appPage([settings, worker, app]), app);
  }
  assert.strictEqual(appPage([settings, worker]), undefined);
  assert.strictEqual(appPage([]), undefined);
  const tv = { url: 'file:///index.html' };
  assert.strictEqual(appPage([{ type: 'page', url: 'about:blank' }, tv]), tv);
}

// Sheyda's gateway: GATEWAY_SHEYDA wins, else GATEWAY's host on 8091 (as scripts/gateways.sh).
assert.strictEqual(L.gatewayFor('filimo', 'http://10.0.0.5:8090', ''), 'http://10.0.0.5:8090');
assert.strictEqual(L.gatewayFor('sheyda', 'http://10.0.0.5:8090', ''), 'http://10.0.0.5:8091');
assert.strictEqual(L.gatewayFor('sheyda', 'http://10.0.0.5:8090/', ''), 'http://10.0.0.5:8091');
assert.strictEqual(L.gatewayFor('sheyda', 'http://10.0.0.5:8090', 'http://10.0.0.9:9000'), 'http://10.0.0.9:9000');

assert.strictEqual(L.gatewayFor('namava', 'http://10.0.0.5:8090/', 'http://other:8091'), 'http://10.0.0.5:8092');
assert.strictEqual(L.gatewayFor('namava', 'http://host/', '', 'http://custom:9100'), 'http://custom:9100');
assert.throws(() => L.gatewayFor('unknown', 'http://host'), /unknown site/);

// Each app gets its own Chrome port; --port overrides.
assert.strictEqual(L.parseArgs(['filimo']).port, 9333);
assert.strictEqual(L.parseArgs(['sheyda']).port, 9334);
assert.strictEqual(L.parseArgs(['namava']).port, 9335);
assert.strictEqual(L.parseArgs(['sheyda', '--port', '9500']).port, 9500);
assert.deepStrictEqual(L.parseArgs(['filimo', '--fresh', '--seed-login', '--gateway-tvfix']), {
  app: 'filimo',
  fresh: true,
  seedLogin: true,
  gatewayTvfix: true,
  port: 9333,
});
assert.throws(() => L.parseArgs(['filimo', '--nope']), /unknown argument/);

// Backups: a plain object, or the object JSON-encoded a second time.
assert.deepStrictEqual(L.parseStorage('{"a":"1"}'), { a: '1' });
assert.deepStrictEqual(L.parseStorage(JSON.stringify(JSON.stringify({ a: '1' }))), { a: '1' });
assert.throws(() => L.parseStorage('[1]'), /localStorage/);

// Launcher page: real gateway in, the tizen stand-in loaded before launcher.js.
{
  const html = L.launcherHtml('<script>window.APP = { gateway: \'__GATEWAY__\' };</script>\n<script src="launcher.js"></script>', 'http://gw:8090');
  assert.ok(html.includes("gateway: 'http://gw:8090'"));
  assert.ok(html.indexOf('window.tizen') < html.indexOf('src="launcher.js"'));
}

// Key bridge: Mac keys become remote keys, except typing in a text field; others pass through.
{
  /** @type {Record<string, (e: object) => void>} */
  const listeners = {};
  /** @type {string[]} */
  const sent = [];
  const win = {
    addEventListener: (/** @type {string} */ type, /** @type {() => void} */ fn) => {
      listeners[type] = fn;
    },
    __tvRemote: (/** @type {string} */ c) => sent.push(c),
  };
  vm.runInNewContext(L.bridgeScript(), { window: win });
  /** @param {string} key @param {object | null} [target] @param {object} [extra] */
  function press(key, target, extra) {
    const e = Object.assign(
      {
        key,
        isTrusted: true,
        target: target || { tagName: 'DIV' },
        repeat: false,
        stopped: false,
        preventDefault() {},
        stopImmediatePropagation() {
          this.stopped = true;
        },
      },
      extra
    );
    listeners.keydown(e);
    return e.stopped;
  }
  assert.strictEqual(press('Escape'), true);
  assert.strictEqual(press('Backspace'), true);
  assert.strictEqual(press(' '), true);
  assert.strictEqual(press('.'), true);
  assert.deepStrictEqual(sent, ['10009', '10009', '10252', '417']);
  assert.strictEqual(press('ArrowDown'), false, "arrows are the remote's own keys");
  assert.strictEqual(press('s', { tagName: 'INPUT' }), false, 'typing s in a search box stays s');
  assert.strictEqual(press('Escape', { tagName: 'INPUT' }), true, 'Escape is Back even in a field');
  assert.strictEqual(press('Escape', null, { isTrusted: false }), false, 'the remote key Node sends is not caught again');
  assert.strictEqual(press(' ', null, { metaKey: true }), false);
  assert.strictEqual(sent.length, 5);
}

// The same two page functions called directly, for the paths the generated text cannot show.
{
  /** @type {Record<string, (e: object) => void>} */
  const listeners = {};
  /** @type {string[]} */
  const sent = [];
  const fake = {
    addEventListener: (/** @type {string} */ type, /** @type {() => void} */ fn) => (listeners[type] = fn),
    go: (/** @type {string} */ c) => sent.push(c),
  };
  Object.assign(globalThis, { window: fake });
  L.installBridge(L.KEYMAP, 'go');
  const first = listeners.keydown;
  L.installBridge(L.KEYMAP, 'go');
  assert.strictEqual(listeners.keydown, first, 'a second install adds nothing');
  let stopped = 0;
  const event = { key: 's', isTrusted: true, target: null, repeat: true, preventDefault() {}, stopImmediatePropagation: () => (stopped += 1) };
  listeners.keydown(event);
  assert.deepStrictEqual([sent, stopped], [[], 1], 'a held key is swallowed but sent once');
  listeners.keydown({ ...event, repeat: false });
  assert.deepStrictEqual(sent, ['413']);
  listeners.keyup(event);
  listeners.keyup({ ...event, key: 'x' });
  assert.strictEqual(stopped, 3, 'only our own keyup is swallowed');
  listeners.keydown({ ...event, target: { tagName: 'DIV', isContentEditable: true } });
  listeners.keydown({ ...event, target: { tagName: 'INPUT' } });
  assert.strictEqual(stopped, 3, 'typing in an editable box is left alone');

  /** @type {[string, string][]} */
  const stored = [];
  const storage = { length: 0, setItem: (/** @type {string} */ k, /** @type {string} */ v) => stored.push([k, v]) };
  Object.assign(globalThis, { location: { origin: 'http://gw' } });
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
  L.seedStorage('http://other', { a: '1' });
  assert.deepStrictEqual(stored, []);
  L.seedStorage('http://gw', { a: '1' });
  assert.deepStrictEqual(stored, [['a', '1']]);
  storage.length = 1;
  L.seedStorage('http://gw', { a: '2' });
  assert.strictEqual(stored.length, 1);
  Object.defineProperty(globalThis, 'localStorage', {
    get() {
      throw new Error('blocked');
    },
  });
  L.seedStorage('http://gw', { a: '3' });
}

// Login seed: fills an empty localStorage on the gateway origin only.
{
  /** @param {string} origin @param {Record<string, string>} existing */
  function run(origin, existing) {
    /** @type {Record<string, string>} */
    const store = Object.assign({}, existing);
    const localStorage = {
      get length() {
        return Object.keys(store).length;
      },
      setItem: (/** @type {string} */ k, /** @type {string} */ v) => {
        store[k] = v;
      },
    };
    vm.runInNewContext(L.seedScript('http://gw:8090', { tok: 'x' }), { location: { origin }, localStorage });
    return store;
  }
  assert.deepStrictEqual(run('http://gw:8090', {}), { tok: 'x' });
  assert.deepStrictEqual(run('http://gw:8090', { other: 'y' }), { other: 'y' });
  assert.deepStrictEqual(run('http://127.0.0.1:5000', {}), {});
}

console.log('local.test ok');
