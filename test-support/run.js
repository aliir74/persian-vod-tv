// Starts this repository's command-line scripts for the tests, away from the developer's settings:
// an empty environment, no config.local.sh and a temporary home folder.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');

/** @param {string} prefix */
function tempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** @param {string} script @param {string[]} args @param {Record<string, string>} [env] */
function start(script, args, env = {}) {
  const coverage = process.env.NODE_V8_COVERAGE;
  const child = spawn(process.execPath, ['-r', path.join(__dirname, 'child.js'), path.join(ROOT, script), ...args], {
    env: {
      PATH: process.env.PATH,
      HOME: path.join(os.tmpdir(), 'no-such-home'),
      TV_CONFIG: path.join(os.tmpdir(), 'no-such-config'),
      ...(coverage ? { NODE_V8_COVERAGE: coverage } : {}),
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const out = { stdout: '', stderr: '' };
  /** @type {Set<() => void>} */
  const watchers = new Set();
  for (const name of /** @type {const} */ (['stdout', 'stderr'])) {
    child[name].setEncoding('utf8').on('data', (/** @type {string} */ text) => {
      out[name] += text;
      for (const check of watchers) check();
    });
  }
  /** @type {Promise<{ status: number | null, stdout: string, stderr: string }>} */
  const done = new Promise((resolve) => child.on('close', (status) => resolve({ status, ...out })));
  // Resolves once the script has printed text on stdout; fails if it ends without doing so.
  /** @param {string} text */
  const printed = (text) =>
    Promise.race([
      /** @type {Promise<void>} */ (
        new Promise((resolve) => {
          const check = () => {
            if (out.stdout.includes(text)) resolve();
          };
          watchers.add(check);
          check();
        })
      ),
      done.then((end) => {
        if (!end.stdout.includes(text)) throw new Error(`ended without printing ${text}: ${JSON.stringify(end)}`);
      }),
    ]);
  return { child, done, printed };
}

/** @param {string} script @param {string[]} args @param {Record<string, string>} [env] */
const run = (script, args, env) => start(script, args, env).done;

// A throwaway certificate for local TLS servers, made on the spot so no key is ever committed.
/** @param {string[]} names */
function certificate(names) {
  const dir = tempDir('tv-cert-');
  const [key, cert, config] = ['key.pem', 'cert.pem', 'openssl.cnf'].map((f) => path.join(dir, f));
  const san = names.map((n) => (/^[\d.]+$/.test(n) ? 'IP:' : 'DNS:') + n).join(',');
  fs.writeFileSync(config, `[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=test\n[ext]\nsubjectAltName=${san}\n`);
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-config', config, '-keyout', key, '-out', cert], {
    stdio: 'ignore',
  });
  return { key: fs.readFileSync(key, 'utf8'), cert: fs.readFileSync(cert, 'utf8') };
}

// Listens on a free local port. A server left open by a failed test does not keep the run alive.
/** @param {import('node:net').Server} server @param {number} [port] */
async function listen(server, port = 0) {
  server.on('connection', (socket) => socket.unref());
  await new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(null)));
  server.unref();
  return portOf(server);
}

/** @param {import('node:net').Server} server */
function portOf(server) {
  const at = server.address();
  if (!at || typeof at === 'string') throw new Error('not listening');
  return at.port;
}

module.exports = { listen, portOf, ROOT, tempDir, start, run, certificate };
