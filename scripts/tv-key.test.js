// Tests for scripts/tv-key.js against a local TLS WebSocket server with a throwaway certificate.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');
const { test } = require('node:test');
const { WebSocketServer } = require('ws');
const { certificate, listen, run, tempDir } = require('../test-support/run');

const identity = certificate(['127.0.0.1']);

/** @param {object | null} greeting @param {string[]} keys @param {Record<string, string>} [env] */
async function press(greeting, keys, env = {}) {
  const server = https.createServer(identity);
  const sockets = new WebSocketServer({ server });
  /** @type {{ url: string | undefined, keys: string[] }} */
  const seen = { url: undefined, keys: [] };
  sockets.on('connection', (ws, req) => {
    seen.url = req.url;
    ws.on('message', (data) => {
      /** @type {{ method: string, params: { Cmd: string, DataOfCmd: string } }} */
      const m = JSON.parse(String(data));
      assert.deepEqual([m.method, m.params.Cmd], ['ms.remote.control', 'Click']);
      seen.keys.push(m.params.DataOfCmd);
    });
    ws.send(JSON.stringify({ event: 'ms.channel.ready' })); // not the answer it waits for
    if (greeting) ws.send(JSON.stringify(greeting));
  });
  const port = await listen(server);
  const end = await run('scripts/tv-key.js', keys, { TV_IP: '127.0.0.1', TV_KEY_PORT: String(port), ...env });
  sockets.clients.forEach((ws) => ws.terminate());
  server.close();
  return { ...end, ...seen };
}

test('sends each key in order and prints a new token', async () => {
  const end = await press({ event: 'ms.channel.connect', data: { token: '42' } }, ['KEY_RETURN', 'KEY_PLAY']);
  assert.equal(end.status, 0);
  assert.deepEqual(end.keys, ['KEY_RETURN', 'KEY_PLAY']);
  assert.match(end.stdout, /^TV_TOKEN=42\nsent KEY_RETURN\nsent KEY_PLAY\n$/);
  assert.doesNotMatch(end.url || '', /token=/);
});

test('uses the saved token and does not print it again', async () => {
  const end = await press({ event: 'ms.channel.connect', data: { token: '42' } }, [], { TV_TOKEN: '42' });
  assert.match(end.url || '', /&token=42$/);
  assert.equal(end.stdout, '');
  assert.equal((await press({ event: 'ms.channel.connect' }, [])).status, 0, 'a reply without data is fine');
});

test('a refusal, a silent TV, no TV and no address each fail', async () => {
  const refused = await press({ event: 'ms.channel.unauthorized' }, ['KEY_PLAY']);
  assert.deepEqual([refused.status, refused.keys], [1, []]);
  assert.match(refused.stderr, /unauthorized/);
  const silent = await press(null, [], { TEST_SPEED: '100' });
  assert.equal(silent.status, 1);
  assert.match(silent.stderr, /timeout: no ms\.channel\.connect/);
  const nobody = await run('scripts/tv-key.js', [], { TV_IP: '127.0.0.1', TV_KEY_PORT: '1' });
  assert.equal(nobody.status, 1);
  assert.match(nobody.stderr, /ws error/);
  const plain = path.join(tempDir('tv-key-'), 'plain.js');
  fs.writeFileSync(plain, "globalThis.WebSocket = class { constructor() { setTimeout(() => this.onerror(new Event('error'))); } };");
  const unnamed = await run('scripts/tv-key.js', [], { TV_IP: '127.0.0.1', NODE_OPTIONS: `-r ${plain}` });
  assert.equal(unnamed.stderr, 'ws error error\n', 'an error event without a message');
  const usual = await run('scripts/tv-key.js', [], { TV_IP: '127.0.0.1:1/x' }); // the TV's own port goes last
  assert.match(usual.stderr, /ws error/);
  const unset = await run('scripts/tv-key.js', []);
  assert.deepEqual([unset.status, unset.stderr], [2, 'set TV_IP\n']);
});
