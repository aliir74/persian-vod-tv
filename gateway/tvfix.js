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

  var api = { KEYS: KEYS, HOME: HOME, isHome: isHome, keyAction: keyAction };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})();
