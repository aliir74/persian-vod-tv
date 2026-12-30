// Tests for apps/launcher.js: every app's own index.html in jsdom, with a fake `tizen` and gateway.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');
const vm = require('node:vm');
const { JSDOM, VirtualConsole } = require('jsdom');
const { launcherAction } = require('./launcher');

const FILE = path.join(__dirname, 'launcher.js');

/** @param {{ app?: string, tv?: boolean, navType?: string, html?: string }} [options] */
function open({ app = 'filimo', tv = true, navType = 'navigate', html } = {}) {
  const page = html ?? fs.readFileSync(path.join(__dirname, app, 'index.html'), 'utf8').replace(/__GATEWAY__/g, 'http://gw:8090');
  const dom = new JSDOM(page, { url: 'file:///index.html', runScripts: 'outside-only', virtualConsole: new VirtualConsole() });
  const seen = { exits: 0, keys: /** @type {string[]} */ ([]), asked: /** @type {string[]} */ ([]) };
  /** @type {{ status: number, timeout: number, onload(): void, onerror(): void, ontimeout(): void }[]} */
  const requests = [];
  const { window } = dom;
  Object.assign(window, {
    XMLHttpRequest: class {
      constructor() {
        requests.push(/** @type {typeof requests[number]} */ (/** @type {unknown} */ (this)));
      }
      /** @param {string} method @param {string} url */
      open(method, url) {
        seen.asked.push(method + ' ' + url);
      }
      send() {}
    },
    ...(tv && {
      tizen: {
        tvinputdevice: { registerKey: (/** @type {string} */ k) => seen.keys.push(k) },
        application: { getCurrentApplication: () => ({ exit: () => (seen.exits += 1) }) },
      },
    }),
  });
  Object.defineProperty(window.performance, 'getEntriesByType', { value: navType ? () => [{ type: navType }] : () => [] });
  const context = dom.getInternalVMContext();
  for (const script of window.document.querySelectorAll('script:not([src])')) vm.runInContext(script.textContent || '', context);
  vm.runInContext(fs.readFileSync(FILE, 'utf8'), context, { filename: pathToFileURL(FILE).href });
  /** @param {boolean} [persisted] */
  const show = (persisted = false) => window.dispatchEvent(new window.PageTransitionEvent('pageshow', { persisted }));
  /** @param {number} keyCode */
  const press = (keyCode) => window.document.dispatchEvent(new window.KeyboardEvent('keydown', { keyCode }));
  const text = () => (window.document.getElementById('msg') || window.document.body).textContent || '';
  return { window, seen, requests, show, press, text };
}

test('only the way the page was reached decides between start and exit', () => {
  assert.equal(launcherAction({ navType: 'navigate', persisted: false }), 'start');
  assert.equal(launcherAction({ navType: 'reload', persisted: false }), 'start');
  assert.equal(launcherAction({ navType: 'back_forward', persisted: false }), 'exit');
  assert.equal(launcherAction({ navType: 'navigate', persisted: true }), 'exit');
});

for (const app of ['filimo', 'sheyda', 'namava']) {
  test(`${app}: a launch registers the media keys and checks the gateway`, () => {
    const page = open({ app });
    page.show();
    assert.deepEqual(page.seen.keys, ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaRewind', 'MediaFastForward']);
    assert.deepEqual(page.seen.asked, ['GET http://gw:8090/__health']);
    assert.equal(page.requests[0].timeout, 5000);
    assert.equal(page.seen.exits, 0);
  });
}

test('a healthy gateway shows no error; any failure explains it, and OK tries again', () => {
  const page = open();
  page.show();
  const before = page.text();
  page.requests[0].status = 200;
  page.requests[0].onload();
  assert.equal(page.text(), before);
  page.requests[0].status = 502;
  page.requests[0].onload();
  assert.match(page.text(), /به سرور واسط وصل نشد/);
  assert.match(page.text(), /http:\/\/gw:8090/);
  assert.equal(page.requests[0].onerror, page.requests[0].ontimeout, 'no answer and no connection read the same');
  page.press(13);
  assert.equal(page.seen.asked.length, 2);
  page.press(65);
  assert.equal(page.seen.asked.length, 2, 'other keys do nothing');
});

test('Back exits, and so does walking back to the launcher', () => {
  const back = open();
  back.press(10009);
  assert.equal(back.seen.exits, 1);
  const restored = open();
  restored.show(true);
  assert.equal(restored.seen.exits, 1);
  const walked = open({ navType: 'back_forward' });
  walked.show();
  assert.equal(walked.seen.exits, 1);
  assert.deepEqual(walked.seen.asked, [], 'it does not open the site again');
});

test('away from a TV nothing throws, and an engine without navigation timing still starts', () => {
  const desktop = open({ tv: false, navType: '' });
  desktop.press(10009);
  desktop.show();
  assert.equal(desktop.seen.asked.length, 1);
});

test('a page without the message box fails quietly', () => {
  const page = open({ html: "<p>x</p><script>window.APP = { title: 't', gateway: 'http://gw', path: '/' };</script>" });
  page.show();
  page.requests[0].onerror();
  assert.match(page.text(), /^x/);
});
