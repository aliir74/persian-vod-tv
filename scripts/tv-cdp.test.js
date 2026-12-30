// Tests for scripts/tv-cdp.js against a local stand-in for the TV's inspector.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { devtools } = require('../test-support/devtools');
const { run, tempDir } = require('../test-support/run');

/** @typedef {import('../test-support/devtools').Answer} Answer */
/** @param {string[]} args @param {(method: string) => Answer} [reply] */
async function cli(args, reply = () => ({ result: {} })) {
  const tv = await devtools({ reply: ({ method }) => reply(method) });
  try {
    const end = await run('scripts/tv-cdp.js', args, { TV_DEBUG: `127.0.0.1:${tv.port}` });
    return { ...end, commands: tv.commands.map(({ method, params }) => ({ method, params })) };
  } finally {
    tv.close();
  }
}
const refused = () => ({ error: { message: 'refused' } });

test('navigate opens the address and reports a refusal', async () => {
  const ok = await cli(['navigate', 'file:///index.html']);
  assert.deepEqual([ok.status, ok.stdout], [0, 'navigated\n']);
  assert.deepEqual(ok.commands, [{ method: 'Page.navigate', params: { url: 'file:///index.html' } }]);
  assert.equal((await cli(['navigate', 'x'], refused)).stdout, 'error: refused\n');
});

test('eval prints the JSON value, an exception or a refusal', async () => {
  const ok = await cli(['eval', '1+1'], () => ({ result: { result: { value: { a: 2 } } } }));
  assert.equal(ok.stdout, '{"a":2}\n');
  assert.deepEqual(ok.commands[0].params, { expression: '1+1', returnByValue: true, awaitPromise: true });
  const threw = await cli(['eval', 'x'], () => ({ result: { result: { description: 'ReferenceError: x' }, exceptionDetails: { text: 'Uncaught' } } }));
  assert.equal(threw.stdout, 'exception: Uncaught ReferenceError: x\n');
  assert.equal((await cli(['eval', 'x'], refused)).stdout, 'error: refused\n');
});

test('accept answers the open dialog', async () => {
  const ok = await cli(['accept']);
  assert.equal(ok.stdout, 'accepted\n');
  assert.deepEqual(ok.commands.at(-1), { method: 'Page.handleJavaScriptDialog', params: { accept: true } });
  assert.equal((await cli(['accept'], refused)).stdout, 'error: refused\n');
});

test('key presses and releases, named only for the keys a browser knows', async () => {
  const enter = await cli(['key', '13']);
  assert.equal(enter.stdout, 'pressed 13\n');
  assert.deepEqual(
    enter.commands.map((c) => [c.params.type, c.params.windowsVirtualKeyCode, c.params.key]),
    [
      ['rawKeyDown', 13, 'Enter'],
      ['keyUp', 13, 'Enter'],
    ]
  );
  const back = await cli(['key', '10009']);
  assert.ok(back.commands.every((c) => !('key' in c.params)));
});

test('shot writes the picture; a failed one is an error', async () => {
  const file = path.join(tempDir('tv-shot-'), 'x.png');
  const ok = await cli(['shot', file], () => ({ result: { data: Buffer.from('png').toString('base64') } }));
  assert.equal(ok.stdout, `wrote ${file}\n`);
  assert.equal(fs.readFileSync(file, 'utf8'), 'png');
  const bad = await cli(['shot', file], refused);
  assert.deepEqual([bad.status, bad.stderr], [1, 'refused\n']);
});

test('an unknown command prints the usage', async () => {
  assert.match((await cli([])).stderr, /^usage: tv-cdp\.js/);
});

test('events between answers are skipped', async () => {
  const tv = await devtools({ reply: () => null });
  const end = run('scripts/tv-cdp.js', ['navigate', 'x'], { TV_DEBUG: `127.0.0.1:${tv.port}` });
  const { id } = await tv.command(() => true);
  tv.send({ method: 'Page.loadEventFired' });
  tv.send({ id, result: {} });
  assert.equal((await end).stdout, 'navigated\n');
  tv.close();
});

test('a silent TV, a TV without a page and a dead socket all fail', async () => {
  const silent = await devtools({ reply: () => null });
  const timeout = await run('scripts/tv-cdp.js', ['accept'], { TV_DEBUG: `127.0.0.1:${silent.port}`, TEST_SPEED: '100' });
  assert.deepEqual([timeout.status, timeout.stderr], [1, 'timeout\n']);
  silent.close();
  for (const [tabs, message] of /** @type {const} */ ([
    [[], /^no page on /],
    [[{ url: 'about:blank' }], /^no page on /],
    [[{ url: 'about:blank', webSocketDebuggerUrl: 'ws://127.0.0.1:1/x' }], /^cannot connect to /],
  ])) {
    const tv = await devtools({ tabs: [...tabs] });
    const end = await run('scripts/tv-cdp.js', ['accept'], { TV_DEBUG: `127.0.0.1:${tv.port}` });
    assert.equal(end.status, 1);
    assert.match(end.stderr, message);
    tv.close();
  }
});

test('without TV_DEBUG it asks the TV itself on port 7011', async () => {
  const end = await run('scripts/tv-cdp.js', ['accept'], { TV_IP: '127.0.0.1:1/x' });
  assert.equal(end.status, 1, 'nothing listens there');
});
