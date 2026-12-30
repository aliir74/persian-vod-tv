// Tests for scripts/tv-dbg.js against a local stand-in for the gateway's debug channel.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { text } = require('node:stream/consumers');
const { test } = require('node:test');
const { listen, run, start, tempDir } = require('../test-support/run');

/** @typedef {{ id: string, js: string }} Cmd */
// `page` plays the TV: what it reports after running a command.
/** @param {(cmd: Cmd) => object | null} page @param {number} [status] */
async function gateway(page, status = 200) {
  /** @type {object[]} */
  const reports = [{ seq: 1, type: 'key' }];
  const server = http.createServer(async (req, res) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    if (req.method === 'GET') {
      const since = Number(new URL(String(req.url), 'http://x').searchParams.get('since'));
      return res.end(JSON.stringify(reports.slice(since)));
    }
    const body = await text(req);
    /** @type {Cmd} */
    const cmd = JSON.parse(body);
    const report = page(cmd);
    if (report) reports.push({ seq: reports.length + 1, id: cmd.id, ...report });
    res.end('{}');
  });
  const port = await listen(server);
  const url = `http://127.0.0.1:${port}`;
  return { url, env: { GATEWAY: url + '/' }, reports, close: () => server.close() };
}

test('eval prints the page value, or its error with exit code 1', async () => {
  const tv = await gateway((cmd) => (cmd.js === 'bad' ? { ok: false, error: 'boom' } : { ok: true, value: `"${cmd.js}"` }));
  const ok = await run('scripts/tv-dbg.js', ['eval', 'filimo', 'x'], tv.env);
  assert.deepEqual([ok.status, ok.stdout], [0, '"x"\n']);
  const bad = await run('scripts/tv-dbg.js', ['eval', 'sheyda', 'bad'], { ...tv.env, GATEWAY_SHEYDA: tv.url });
  assert.deepEqual([bad.status, bad.stderr], [1, 'boom\n']);
  tv.close();
});

test('eval gives up after 10 seconds when no page answers', async () => {
  const tv = await gateway(() => null);
  const end = await run('scripts/tv-dbg.js', ['eval', 'filimo', 'x'], { ...tv.env, TEST_SPEED: '20' });
  assert.equal(end.status, 1);
  assert.match(end.stderr, /no answer within 10 s/);
  tv.close();
});

test('a gateway without the debug channel, and one that fails, say so', async () => {
  for (const [status, message] of /** @type {const} */ ([
    [404, /TVFIX_DEBUG=1/],
    [500, /HTTP 500/],
  ])) {
    const tv = await gateway(() => null, status);
    const end = await run('scripts/tv-dbg.js', ['eval', 'filimo', 'x'], tv.env);
    assert.equal(end.status, 1);
    assert.match(end.stderr, message);
    tv.close();
  }
});

test('tail prints each report once', async () => {
  const tv = await gateway(() => null);
  const tail = start('scripts/tv-dbg.js', ['tail', 'filimo'], { ...tv.env, TEST_SPEED: '20' });
  await tail.printed('"seq":1');
  tv.reports.push({ seq: 2, type: 'error' });
  await tail.printed('"seq":2');
  tail.child.kill();
  assert.equal((await tail.done).stdout, '{"seq":1,"type":"key"}\n{"seq":2,"type":"error"}\n');
  tv.close();
});

test('snapshot renders the page with agent-browser, its links pointing at the gateway', async () => {
  const dir = tempDir('tv-snap-');
  const log = path.join(dir, 'log');
  fs.writeFileSync(
    path.join(dir, 'agent-browser'),
    `#!/bin/sh\nshift 2\necho "$*" >> "${log}"\ncase "$1" in open) cp "\${2#file://}" "${dir}/page.html";; esac\n`,
    { mode: 0o755 }
  );
  const page = { html: '<html><head lang="fa"><title>t</title></head></html>', url: 'http://gw/fa', innerWidth: 1920, innerHeight: 1080 };
  for (const [ratio, used] of /** @type {const} */ ([
    [2, '2'],
    [undefined, '1'],
  ])) {
    fs.writeFileSync(log, '');
    const tv = await gateway(() => ({ ok: true, value: JSON.stringify({ ...page, devicePixelRatio: ratio }) }));
    const out = path.join(dir, 'x.png');
    const env = { ...tv.env, PATH: `${dir}:${process.env.PATH}`, TMPDIR: dir };
    const end = await run('scripts/tv-dbg.js', ['snapshot', 'filimo', out], env);
    assert.equal(end.status, 0, end.stderr);
    const steps = fs.readFileSync(log, 'utf8').trim().split('\n');
    assert.equal(steps[0], `set viewport 1920 1080 ${used}`);
    assert.equal(steps.at(-1), `screenshot ${out}`);
    assert.ok(fs.readFileSync(path.join(dir, 'page.html'), 'utf8').includes(`<head lang="fa"><base href="${tv.url}/">`));
    tv.close();
  }
  const tv = await gateway(() => ({ ok: false, error: 'no page' }));
  assert.equal((await run('scripts/tv-dbg.js', ['snapshot', 'filimo', 'x.png'], tv.env)).stderr, 'no page\n');
  tv.close();
});

test('missing arguments print the usage, and a missing gateway is named', async () => {
  const env = { GATEWAY: 'http://127.0.0.1:1' };
  for (const args of [[], ['eval'], ['eval', 'filimo'], ['snapshot', 'filimo'], ['other', 'filimo']]) {
    const end = await run('scripts/tv-dbg.js', args, env);
    assert.equal(end.status, 1);
    assert.match(end.stderr, /^usage: tv-dbg\.js/);
  }
  assert.match((await run('scripts/tv-dbg.js', ['tail', 'filimo'])).stderr, /^set GATEWAY/);
});
