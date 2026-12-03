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

// Task 2.2: media commands and exit plan
assert.strictEqual(T.seekTarget(5, 100, -10), 0);
assert.strictEqual(T.seekTarget(95, 100, 10), 100);
assert.strictEqual(T.seekTarget(50, NaN, 10), 60);
assert.strictEqual(T.seekTarget(50, 100, -10), 40);
{
  const fakeVideo = (over) => {
    const calls = [];
    return Object.assign({ calls, paused: false, currentTime: 50, duration: 100, play() { calls.push('play'); }, pause() { calls.push('pause'); } }, over);
  };
  let backs = 0;
  const goBack = () => { backs += 1; };
  let vid = fakeVideo();
  T.applyMedia(vid, { do: 'play' }, goBack);
  assert.deepStrictEqual(vid.calls, ['play']);
  vid = fakeVideo();
  T.applyMedia(vid, { do: 'pause' }, goBack);
  assert.deepStrictEqual(vid.calls, ['pause']);
  vid = fakeVideo({ currentTime: 95 });
  T.applyMedia(vid, { do: 'seek', delta: 10 }, goBack);
  assert.strictEqual(vid.currentTime, 100, 'seek goes through seekTarget');
  vid = fakeVideo({ currentTime: 30 });
  T.applyMedia(vid, { do: 'seek', delta: -10 }, goBack);
  assert.strictEqual(vid.currentTime, 20);
  assert.strictEqual(backs, 0);
  vid = fakeVideo();
  T.applyMedia(vid, { do: 'stop' }, goBack);
  assert.deepStrictEqual(vid.calls, ['pause']);
  assert.strictEqual(backs, 1, 'stop goes back once');
}
assert.deepStrictEqual(T.exitPlan({ hasTizen: true, navIndex: 2, historyLength: 5 }), [{ how: 'tizen' }, { how: 'history', delta: -3 }, { how: 'close' }]);
assert.deepStrictEqual(T.exitPlan({ hasTizen: false, navIndex: 0, historyLength: 2 }), [{ how: 'history', delta: -1 }, { how: 'close' }]);
assert.deepStrictEqual(T.exitPlan({ hasTizen: false, navIndex: undefined, historyLength: 4 }), [{ how: 'history', delta: -3 }, { how: 'close' }]);

// Task 2.3: spatial pick and fallback decision
{
  const r = (left, top, right, bottom) => ({ left, top, right, bottom });
  const grid = [r(0, 0, 10, 10), r(20, 0, 30, 10), r(0, 20, 10, 30), r(20, 20, 30, 30)];
  assert.strictEqual(T.nextFocus(grid[0], grid, 'right'), 1);
  assert.strictEqual(T.nextFocus(grid[0], grid, 'down'), 2);
  assert.strictEqual(T.nextFocus(grid[3], grid, 'left'), 2);
  assert.strictEqual(T.nextFocus(grid[3], grid, 'up'), 1);
  assert.strictEqual(T.nextFocus(grid[1], grid, 'left'), 0);
  assert.strictEqual(T.nextFocus(grid[2], grid, 'up'), 0);
  assert.strictEqual(T.nextFocus(grid[0], grid, 'left'), -1, 'nothing to the left');
  assert.strictEqual(T.nextFocus(grid[0], grid, 'up'), -1, 'nothing above');
  assert.strictEqual(T.nextFocus(grid[0], [], 'right'), -1);
  // straight ahead (distance 40) beats a nearer diagonal (15 + 2 * 15 = 45)
  const ahead = [r(15, 15, 25, 25), r(40, 0, 50, 10)];
  assert.strictEqual(T.nextFocus(r(0, 0, 10, 10), ahead, 'right'), 1);
}
assert.strictEqual(T.shouldFallback({ classMutations: 0, activeChanged: false, scrolled: false }), true);
assert.strictEqual(T.shouldFallback({}), true);
assert.strictEqual(T.shouldFallback({ classMutations: 2, activeChanged: false, scrolled: false }), false);
assert.strictEqual(T.shouldFallback({ classMutations: 0, activeChanged: true, scrolled: false }), false);
assert.strictEqual(T.shouldFallback({ classMutations: 0, activeChanged: false, scrolled: true }), false);
