// Run the installer with fake Tizen tools. Never read config.local.sh or contact a TV.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-install-'));
/** @param {string} name @param {string} source */
const command = (name, source) => fs.writeFileSync(path.join(dir, name), '#!/bin/sh\n' + source, { mode: 0o755 });
/** @param {string} app @param {string} install @param {string} launch @param {string} [script] @param {string} [option] */
function run(app, install, launch, script = 'tv.sh', option) {
  const trace = path.join(dir, 'commands');
  fs.writeFileSync(trace, '');
  const result = spawnSync('sh', ['scripts/' + script, app, ...(option ? [option] : [])], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 5000,
    env: {
      PATH: dir + ':' + process.env.PATH,
      TMPDIR: dir,
      GATEWAY: 'http://127.0.0.1:8090',
      TV_IP: '127.0.0.1',
      TIZEN: 'tizen',
      TIZEN_PROFILE: 'test',
      SDB: 'sdb',
      INSTALL: install,
      LAUNCH: launch,
      TRACE: trace,
    },
  });
  assert.ifError(result.error);
  return { ...result, commands: fs.readFileSync(trace, 'utf8').trim() };
}

try {
  fs.cpSync(path.join(__dirname, '../apps'), path.join(dir, 'apps'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'scripts'));
  for (const name of fs.readdirSync(__dirname).filter((n) => n.endsWith('.sh'))) {
    fs.copyFileSync(path.join(__dirname, name), path.join(dir, 'scripts', name));
  }
  command(
    'tizen',
    `
    if [ "$1" = package ]; then for out do :; done; touch "$out/test.wgt"; exit; fi
    echo install >> "$TRACE"
    if [ "$INSTALL" = failed ]; then echo "Failed to install Tizen application."; exit 0; fi
    if [ "$INSTALL" = missing ]; then echo "Tizen application is not successfully installed."; exit 0; fi
    if [ "$INSTALL" = mixed ]; then
      echo "app_id[test] install failed[118012]" >&2
      echo "Tizen application is successfully installed."
      exit 0
    fi
    echo "Tizen application is successfully installed."
    exit "$INSTALL"`
  );
  command(
    'sdb',
    `
    case " $* " in
      *" execute "*) echo launch >> "$TRACE"
        if [ "$LAUNCH" = failed ]; then echo "launch failed"; exit 0; fi
        if [ "$LAUNCH" = mixed ]; then echo 'cmd_ret:-1'; LAUNCH=0; fi
        echo "... successfully launched pid = 123 with debug 0"; exit "$LAUNCH";;
    esac`
  );
  command('nc', 'exit 0');
  command('curl', 'exit 1');
  for (const app of ['filimo', 'sheyda', 'namava']) {
    for (const failure of ['failed', 'mixed', '9']) {
      const install = run(app, failure, '0');
      assert.notEqual(install.status, 0, app + ' must report a failed install');
      assert.equal(install.commands, 'install', 'never launch the previous package');
      assert.notEqual(run(app, '0', failure).status, 0, app + ' must report a failed launch');
    }
    assert.notEqual(run(app, 'missing', '0').status, 0, 'require a positive confirmation');
    const ok = run(app, '0', '0');
    assert.equal(ok.status, 0);
    assert.equal(ok.commands, 'install\nlaunch');
    const pack = run(app, 'failed', 'failed', 'tv.sh', '--package-only');
    assert.equal(pack.status, 0);
    assert.equal(pack.commands, '');
    const index = path.join(path.dirname(pack.stdout.trim().slice(5)), 'app/index.html');
    const port = { filimo: 8090, sheyda: 8091, namava: 8092 }[app];
    assert.ok(fs.readFileSync(index, 'utf8').includes(`gateway: 'http://127.0.0.1:${port}'`), app + ' packaged gateway');
  }
  const debug = run('sheyda', '0', 'failed', 'tv-open.sh');
  assert.notEqual(debug.status, 0);
  assert.match(debug.stderr, /launch failed/, 'report the launch failure before waiting for the inspector');
  console.log('tv.test ok');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
