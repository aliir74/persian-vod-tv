'use strict';
const fs = require('fs');
const path = require('path');

// One setting: the environment first, then config.local.sh, then ''. The shell scripts source that
// file, so quotes around a value are dropped here too. TV_CONFIG names another file.
/** @param {string} name */
function conf(name) {
  const fromEnv = process.env[name];
  if (fromEnv) return fromEnv;
  const file = process.env.TV_CONFIG || path.join(__dirname, '..', 'config.local.sh');
  if (!fs.existsSync(file)) return '';
  const matches = fs.readFileSync(file, 'utf8').matchAll(new RegExp(`^\\s*${name}=(?:"([^"]*)"|'([^']*)'|([^\\s#]*))`, 'gm'));
  const m = Array.from(matches).at(-1);
  return m ? (m[1] ?? m[2] ?? m[3]) : '';
}

module.exports = { conf };
