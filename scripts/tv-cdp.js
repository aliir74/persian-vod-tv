#!/usr/bin/env node
// Talk to the TV's web inspector (Chrome DevTools Protocol). Start the app in debug mode first:
//   sdb -s <tv>:26101 shell 0 debug <appId>   (the TV then serves the inspector on <tv>:7011)
// Usage: node scripts/tv-cdp.js navigate <url>     load a page (scripts/tv-open.sh uses it)
//        node scripts/tv-cdp.js key <keyCode>      synthetic remote key (10009 Back, 13 Enter, 37-40)
//        node scripts/tv-cdp.js eval '<js>'       print the JSON value
//        node scripts/tv-cdp.js shot <file.png>   screenshot (the video plane may be black)
// TV_DEBUG (host:port) from env, default <TV_IP>:7011. Needs Node 22+ (global WebSocket).
'use strict';
const fs = require('fs');
const { conf } = require('./config');

/** @typedef {{ type?: string, url: string, webSocketDebuggerUrl?: string }} Tab */

// Chrome's own pages can move ahead of the app in /json. Older TV inspectors omit type.
/** @param {Tab[]} pages */
function appPage(pages) {
  const tabs = pages.filter((p) => p.type === 'page' || !p.type);
  return tabs.find((p) => /^(?:https?:|file:)/i.test(p.url)) || tabs.find((p) => p.url === 'about:blank');
}

// What one DevTools command answers.
/** @typedef {{ id?: number, error?: { message: string }, result?: unknown }} Reply */

async function main() {
  const [cmd, arg = ''] = process.argv.slice(2);
  const target = conf('TV_DEBUG') || `${conf('TV_IP')}:7011`;
  const pages = /** @type {Tab[]} */ (await (await fetch(`http://${target}/json`)).json());
  const page = appPage(pages);
  if (!page || !page.webSocketDebuggerUrl) throw new Error('no page on ' + target);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  /** @type {Map<number, (reply: Reply) => void>} */
  const waiting = new Map();
  ws.onmessage = (/** @type {MessageEvent<string>} */ m) => {
    /** @type {Reply} */
    const msg = JSON.parse(m.data);
    const answer = waiting.get(msg.id || 0);
    if (answer) answer(msg);
    waiting.delete(msg.id || 0);
  };
  /** @param {string} method @param {object} [params] @returns {Promise<Reply>} */
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const n = ++id;
      waiting.set(n, resolve);
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  await new Promise((r, j) => {
    ws.onopen = r;
    ws.onerror = () => j(new Error('cannot connect to ' + target));
  });
  const timer = setTimeout(() => {
    console.error('timeout');
    process.exit(1);
  }, 20000);
  if (cmd === 'accept') {
    await send('Page.enable');
    const r = await send('Page.handleJavaScriptDialog', { accept: true });
    console.log(r.error ? 'error: ' + r.error.message : 'accepted');
  } else if (cmd === 'eval') {
    const r = await send('Runtime.evaluate', { expression: arg, returnByValue: true, awaitPromise: true });
    const out = /** @type {{ result: { value?: unknown, description?: string }, exceptionDetails?: { text: string } }} */ (r.result);
    if (r.error) console.log('error:', r.error.message);
    else if (out.exceptionDetails) console.log('exception:', out.exceptionDetails.text, out.result.description);
    else console.log(JSON.stringify(out.result.value));
  } else if (cmd === 'navigate') {
    // Page.navigate works even while the TV's native "Fast RWI" box waits for OK: the box is a TV
    // layer, the page underneath is live, and navigating starts the real load and removes the box.
    const r = await send('Page.navigate', { url: arg });
    console.log(r.error ? 'error: ' + r.error.message : 'navigated');
  } else if (cmd === 'key') {
    // Synthetic key press (keyCode), e.g. 10009 Back, 13 Enter, 37-40 arrows, 415 Play, 19 Pause.
    // It reaches page listeners like a remote key, but cannot prove the app registered the key.
    const code = Number(arg);
    /** @type {Record<number, string | undefined>} */
    const NAMES = { 13: 'Enter', 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown' };
    const key = NAMES[code] ? { key: NAMES[code], code: NAMES[code] } : {};
    for (const type of ['rawKeyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', { type, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, ...key });
    }
    console.log('pressed', code);
  } else if (cmd === 'shot') {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    if (r.error) throw new Error(r.error.message);
    fs.writeFileSync(arg, Buffer.from(/** @type {{ data: string }} */ (r.result).data, 'base64'));
    console.log('wrote', arg);
  } else {
    console.error('usage: tv-cdp.js accept | eval <js> | shot <file.png>');
  }
  clearTimeout(timer);
  ws.close();
}
module.exports = { appPage };
if (require.main === module)
  main().catch((/** @type {Error} */ e) => {
    console.error(e.message);
    process.exit(1);
  });
