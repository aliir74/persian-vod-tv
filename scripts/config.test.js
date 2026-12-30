// Tests for scripts/config.js, with a made-up settings file. The real config.local.sh is never read.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { conf } = require('./config');
const { ROOT, tempDir } = require('../test-support/run');

test('the environment wins, then the file, then an empty string', () => {
  const file = path.join(tempDir('tv-config-'), 'config');
  fs.writeFileSync(file, 'T_PLAIN=old\nT_PLAIN=http://a:1   # note\nT_DOUBLE="two words"\n  T_SINGLE=\'x#y\'\nT_EMPTY=\n#T_OFF=1\n');
  process.env.TV_CONFIG = file;
  assert.equal(conf('T_PLAIN'), 'http://a:1');
  assert.equal(conf('T_DOUBLE'), 'two words');
  assert.equal(conf('T_SINGLE'), 'x#y');
  assert.equal(conf('T_EMPTY'), '');
  assert.equal(conf('T_OFF'), '');
  process.env.T_PLAIN = 'from env';
  assert.equal(conf('T_PLAIN'), 'from env');
});

test('no settings file is fine; the default one is config.local.sh', (t) => {
  delete process.env.TV_CONFIG;
  /** @type {string[]} */
  const asked = [];
  t.mock.method(fs, 'existsSync', (/** @type {string} */ file) => {
    asked.push(file);
    return false;
  });
  assert.equal(conf('T_MISSING'), '');
  assert.deepEqual(asked, [path.join(ROOT, 'config.local.sh')]);
});
