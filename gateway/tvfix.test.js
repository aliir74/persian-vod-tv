// Tests for gateway/tvfix.js. Run through node gateway/test.js.
'use strict';
const assert = require('assert');
const T = require('./tvfix');

// Task 2.1: key map and Back decision
assert.deepStrictEqual(T.KEYS, {
  Back: 10009, Enter: 13, Left: 37, Up: 38, Right: 39, Down: 40,
  MediaPlayPause: 10252, MediaPlay: 415, MediaPause: 19, MediaStop: 413, MediaRewind: 412, MediaFastForward: 417,
});
assert.strictEqual(T.isHome('filimo', '/fa', ''), true);
assert.strictEqual(T.isHome('filimo', '/fa/', ''), true);
assert.strictEqual(T.isHome('filimo', '/fa', '?q=1'), false);
assert.strictEqual(T.isHome('filimo', '/fa/details/abc', ''), false);
assert.strictEqual(T.isHome('sheyda', '/', ''), true);
assert.strictEqual(T.isHome('sheyda', '/watch-list', ''), false);

const st = (over) => Object.assign({ site: 'filimo', pathname: '/fa/details/x', search: '', overlayOpen: false, hasVideo: false, paused: false, fixFocus: false }, over);
assert.deepStrictEqual(T.keyAction(10009, st({ overlayOpen: true })), { do: 'close-overlay' });
assert.deepStrictEqual(T.keyAction(10009, st({ overlayOpen: true, pathname: '/fa' })), { do: 'close-overlay' }, 'an open menu closes before exit');
assert.deepStrictEqual(T.keyAction(10009, st({ pathname: '/fa' })), { do: 'exit' });
assert.deepStrictEqual(T.keyAction(10009, st({ site: 'sheyda', pathname: '/' })), { do: 'exit' });
assert.deepStrictEqual(T.keyAction(10009, st()), { do: 'back' });

const v = (over) => st(Object.assign({ hasVideo: true }, over));
assert.deepStrictEqual(T.keyAction(10252, v({ paused: true })), { do: 'play' });
assert.deepStrictEqual(T.keyAction(10252, v({ paused: false })), { do: 'pause' });
assert.deepStrictEqual(T.keyAction(415, v()), { do: 'play' });
assert.deepStrictEqual(T.keyAction(19, v()), { do: 'pause' });
assert.deepStrictEqual(T.keyAction(413, v()), { do: 'stop' });
assert.deepStrictEqual(T.keyAction(412, v()), { do: 'seek', delta: -10 });
assert.deepStrictEqual(T.keyAction(417, v()), { do: 'seek', delta: 10 });
for (const code of [10252, 415, 19, 413, 412, 417]) {
  assert.deepStrictEqual(T.keyAction(code, st({ hasVideo: false })), { do: 'swallow' }, `media key ${code} without video`);
}

const dirs = { 37: 'left', 38: 'up', 39: 'right', 40: 'down' };
for (const code of Object.keys(dirs)) {
  assert.deepStrictEqual(T.keyAction(Number(code), st({ fixFocus: true })), { do: 'move', dir: dirs[code] });
  assert.deepStrictEqual(T.keyAction(Number(code), st({ fixFocus: false })), { do: 'defer', dir: dirs[code] });
}
assert.deepStrictEqual(T.keyAction(13, st({ fixFocus: true })), { do: 'click' });
assert.strictEqual(T.keyAction(13, st({ fixFocus: false })), null);
assert.strictEqual(T.keyAction(65, st()), null, 'other keys are not touched');
