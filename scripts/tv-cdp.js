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
const path = require('path');

// Chrome's own pages can move ahead of the app in /json. Older TV inspectors omit type.
function appPage(pages) {
  const tabs = pages.filter((p) => p.type === 'page' || !p.type);
  return tabs.find((p) => /^(?:https?:|file:)/i.test(p.url)) || tabs.find((p) => p.url === 'about:blank');
}

function conf(name) {
  if (process.env[name]) return process.env[name];
  try {
    const m = fs.readFileSync(path.join(__dirname, '..', 'config.local.sh'), 'utf8').match(new RegExp('^' + name + '=([^\\s#]+)', 'm'));
    return m ? m[1] : '';
  } catch {
    return '';
  }
}

async function main() {
  const [cmd, arg] = process.argv.slice(2);
  const target = conf('TV_DEBUG') || `${conf('TV_IP')}:7011`;
  const pages = await (await fetch(`http://${target}/json`)).json();
  const page = appPage(pages);
  if (!page) throw new Error('no page on ' + target);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const waiting = new Map();
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && waiting.has(msg.id)) {
      waiting.get(msg.id)(msg);
      waiting.delete(msg.id);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const n = ++id;
      waiting.set(n, resolve);
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  await new Promise((r, j) => {
    ws.onopen = r;
    ws.onerror = j;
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
    if (r.error) console.log('error:', r.error.message);
    else if (r.result.exceptionDetails) console.log('exception:', r.result.exceptionDetails.text, r.result.result && r.result.result.description);
    else console.log(JSON.stringify(r.result.result.value));
  } else if (cmd === 'navigate') {
    // Page.navigate works even while the TV's native "Fast RWI" box waits for OK: the box is a TV
    // layer, the page underneath is live, and navigating starts the real load and removes the box.
    const r = await send('Page.navigate', { url: arg });
    console.log(r.error ? 'error: ' + r.error.message : 'navigated');
  } else if (cmd === 'key') {
    // Synthetic key press (keyCode), e.g. 10009 Back, 13 Enter, 37-40 arrows, 415 Play, 19 Pause.
    // It reaches page listeners like a remote key, but cannot prove the app registered the key.
    const code = Number(arg);
    const NAMES = { 13: 'Enter', 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown' };
    const key = NAMES[code] ? { key: NAMES[code], code: NAMES[code] } : {};
    for (const type of ['rawKeyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', { type, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, ...key });
    }
    console.log('pressed', code);
  } else if (cmd === 'shot') {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    if (r.error) throw new Error(r.error.message);
    fs.writeFileSync(arg, Buffer.from(r.result.data, 'base64'));
    console.log('wrote', arg);
  } else {
    console.error('usage: tv-cdp.js accept | eval <js> | shot <file.png>');
  }
  clearTimeout(timer);
  ws.close();
}
module.exports = { appPage };
if (require.main === module)
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
