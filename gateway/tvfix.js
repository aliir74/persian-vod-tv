// Remote-control fixes for the vendors' TV sites, injected by gateway/server.js into every HTML page
// (right after <head>, ahead of the site's scripts). ES5, no build. In Node it only exports the pure
// functions for gateway/tvfix.test.js; in the browser it installs itself for the site named in its
// data-site attribute.
'use strict';
(function () {
  var KEYS = {
    Back: 10009, Enter: 13, Left: 37, Up: 38, Right: 39, Down: 40,
    MediaPlayPause: 10252, MediaPlay: 415, MediaPause: 19, MediaStop: 413, MediaRewind: 412, MediaFastForward: 417
  };
  var DIRS = { 37: 'left', 38: 'up', 39: 'right', 40: 'down' };
  var MEDIA = [KEYS.MediaPlayPause, KEYS.MediaPlay, KEYS.MediaPause, KEYS.MediaStop, KEYS.MediaRewind, KEYS.MediaFastForward];

  // The site's home screen: Back there exits the app.
  var HOME = { filimo: /^\/[a-z]{2}\/?$/, sheyda: /^\/?$/ };

  function isHome(site, pathname, search) {
    return !!HOME[site] && HOME[site].test(pathname) && !search;
  }

  // state: { site, pathname, search, overlayOpen, hasVideo, paused, fixFocus }
  function keyAction(keyCode, state) {
    if (keyCode === KEYS.Back) {
      if (state.overlayOpen) return { do: 'close-overlay' };
      if (isHome(state.site, state.pathname, state.search)) return { do: 'exit' };
      return { do: 'back' };
    }
    if (MEDIA.indexOf(keyCode) !== -1) {
      if (!state.hasVideo) return { do: 'swallow' };
      if (keyCode === KEYS.MediaPlayPause) return { do: state.paused ? 'play' : 'pause' };
      if (keyCode === KEYS.MediaPlay) return { do: 'play' };
      if (keyCode === KEYS.MediaPause) return { do: 'pause' };
      if (keyCode === KEYS.MediaStop) return { do: 'stop' };
      if (keyCode === KEYS.MediaRewind) return { do: 'seek', delta: -10 };
      return { do: 'seek', delta: 10 };
    }
    if (DIRS[keyCode]) return { do: state.fixFocus ? 'move' : 'defer', dir: DIRS[keyCode] };
    if (keyCode === KEYS.Enter) return state.fixFocus ? { do: 'click' } : null;
    return null;
  }

  // Clamps to [0, duration]; a live stream (duration NaN or Infinity) has no upper bound.
  function seekTarget(current, duration, delta) {
    var t = current + delta;
    if (isFinite(duration) && t > duration) t = duration;
    return t < 0 ? 0 : t;
  }

  // action: a media action from keyAction. goBack leaves the player (Stop).
  function applyMedia(video, action, goBack) {
    if (action.do === 'play') video.play();
    else if (action.do === 'pause') video.pause();
    else if (action.do === 'seek') video.currentTime = seekTarget(video.currentTime, video.duration, action.delta);
    else if (action.do === 'stop') { video.pause(); goBack(); }
  }

  // Ordered exit attempts. The launcher sits one history entry before the first gateway page and
  // exits the app when it is shown again. navigation.currentEntry.index is expected to count only
  // same-origin entries (first gateway page = 0), so the delta is -(navIndex + 1); without that API,
  // walk back to the first entry.
  function exitPlan(o) {
    var plan = [];
    if (o.hasTizen) plan.push({ how: 'tizen' });
    var delta = typeof o.navIndex === 'number' ? -(o.navIndex + 1) : -(o.historyLength - 1);
    if (delta < 0) plan.push({ how: 'history', delta: delta });
    plan.push({ how: 'close' });
    return plan;
  }

  function centre(r) {
    return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 };
  }

  // Index of the nearest rectangle whose centre lies strictly in direction dir from the centre of
  // from, scored primaryDistance + 2 * crossAxisDistance; -1 when none. Geometric, so RTL needs
  // no special case.
  function nextFocus(from, rects, dir) {
    var c = centre(from);
    var best = -1;
    var bestScore = Infinity;
    for (var i = 0; i < rects.length; i++) {
      var p = centre(rects[i]);
      var dx = p.x - c.x;
      var dy = p.y - c.y;
      var primary;
      var cross;
      if (dir === 'left') { primary = -dx; cross = dy; }
      else if (dir === 'right') { primary = dx; cross = dy; }
      else if (dir === 'up') { primary = -dy; cross = dx; }
      else { primary = dy; cross = dx; }
      if (!(primary > 0)) continue;
      var score = primary + 2 * Math.abs(cross);
      if (score < bestScore) { bestScore = score; best = i; }
    }
    return best;
  }

  // After an arrow key the site had its chance: no class change, no focus change and no scroll
  // means its own navigation did nothing, so tvfix moves focus itself.
  function shouldFallback(seen) {
    return !seen.classMutations && !seen.activeChanged && !seen.scrolled;
  }

  var api = {
    KEYS: KEYS, HOME: HOME, isHome: isHome, keyAction: keyAction,
    seekTarget: seekTarget, applyMedia: applyMedia, exitPlan: exitPlan,
    nextFocus: nextFocus, shouldFallback: shouldFallback
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})();
