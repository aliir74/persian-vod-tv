// Remote-control fixes for the vendors' TV sites, injected by gateway/server.js into every HTML page
// (right after <head>, ahead of the site's scripts). ES5, no build. In Node it only exports the pure
// functions for gateway/tvfix.test.js; in the browser it installs itself for the site named in its
// data-site attribute.
'use strict';
(function () {
  var KEYS = {
    Back: 10009,
    Enter: 13,
    Left: 37,
    Up: 38,
    Right: 39,
    Down: 40,
    MediaPlayPause: 10252,
    MediaPlay: 415,
    MediaPause: 19,
    MediaStop: 413,
    MediaRewind: 412,
    MediaFastForward: 417,
  };
  /** @type {Record<number, Tvfix.Dir | undefined>} */
  var DIRS = { 37: 'left', 38: 'up', 39: 'right', 40: 'down' };
  var MEDIA = [KEYS.MediaPlayPause, KEYS.MediaPlay, KEYS.MediaPause, KEYS.MediaStop, KEYS.MediaRewind, KEYS.MediaFastForward];

  // The site's home screen: Back there exits the app.
  /** @type {Record<string, RegExp | undefined>} */
  var HOME = { filimo: /^\/[a-z]{2}\/?$/, sheyda: /^\/?$/, namava: /^\/?$/ };

  /** @param {string} site @param {string} pathname @param {string} search */
  function isHome(site, pathname, search) {
    return !!HOME[site] && HOME[site].test(pathname) && !search;
  }

  // state: { site, pathname, search, overlayOpen, hasVideo, paused, fixFocus, scrub, seekable,
  // scrubbing, controlsShown }
  /** @param {number} keyCode @param {Tvfix.State} state @returns {Tvfix.Action | null} */
  function keyAction(keyCode, state) {
    // Scrubbing (Sheyda): with only arrows and OK, the timeline was out of reach (Left/Right walk
    // the buttons; found on the TV, 2026-12-09). With the player's bar hidden, Left/Right seek and
    // keep seeking until Up, Down or OK hands the keys back to the player's buttons.
    if (state.scrub && state.hasVideo && state.seekable && !state.overlayOpen) {
      if (keyCode === KEYS.Left || keyCode === KEYS.Right) {
        if (state.scrubbing || !state.controlsShown) return { do: 'scrub', delta: keyCode === KEYS.Left ? -1 : 1 };
      } else if (state.scrubbing && (DIRS[keyCode] || keyCode === KEYS.Enter)) {
        return { do: 'end-scrub' };
      }
    }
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
    var dir = DIRS[keyCode];
    if (dir || keyCode === KEYS.Enter) {
      // The fallback only works in the player or an open menu/dialog; browse pages keep the site's
      // own navigation, and a fallback focus left over from the player is dropped.
      if (state.noFallback || (!state.hasVideo && !state.overlayOpen)) return state.fixFocus ? { do: 'release' } : null;
      if (!dir) return state.fixFocus ? { do: 'click' } : null;
      return { do: state.fixFocus ? 'move' : 'defer', dir: dir };
    }
    return null;
  }

  // Clamps to [0, duration]; a live stream (duration NaN or Infinity) has no upper bound.
  /** @param {number} current @param {number} duration @param {number} delta */
  function seekTarget(current, duration, delta) {
    var t = current + delta;
    if (isFinite(duration) && t > duration) t = duration;
    return t < 0 ? 0 : t;
  }

  // Seconds per scrub press; streak counts the presses before it that came in quick succession
  // (holding the key repeats it), so a held key speeds up.
  /** @param {number} streak */
  function scrubStep(streak) {
    if (streak < 3) return 10;
    if (streak < 8) return 30;
    return 60;
  }

  // action: a media action from keyAction. goBack leaves the player (Stop).
  /** @param {Tvfix.Player} video @param {Tvfix.Media} action @param {() => void} goBack */
  function applyMedia(video, action, goBack) {
    if (action.do === 'play') video.play();
    else if (action.do === 'pause') video.pause();
    else if (action.do === 'seek') video.currentTime = seekTarget(video.currentTime, video.duration, action.delta);
    else if (action.do === 'stop') {
      video.pause();
      goBack();
    }
  }

  // Ordered exit attempts. The launcher sits one history entry before the first gateway page and
  // exits the app when it is shown again. navigation.currentEntry.index is expected to count only
  // same-origin entries (first gateway page = 0), so the delta is -(navIndex + 1); without that API,
  // walk back to the first entry.
  /** @param {{ hasTizen: boolean, navIndex?: number, historyLength: number }} o */
  function exitPlan(o) {
    /** @type {Tvfix.ExitStep[]} */
    var plan = [];
    if (o.hasTizen) plan.push({ how: 'tizen' });
    var delta = typeof o.navIndex === 'number' ? -(o.navIndex + 1) : -(o.historyLength - 1);
    if (delta < 0) plan.push({ how: 'history', delta: delta });
    plan.push({ how: 'close' });
    return plan;
  }

  /** @param {Tvfix.Box} r */
  function centre(r) {
    return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 };
  }

  // Index of the nearest rectangle whose centre lies strictly in direction dir from the centre of
  // from, scored primaryDistance + 2 * crossAxisDistance; -1 when none. Geometric, so RTL needs
  // no special case.
  /** @param {Tvfix.Box} from @param {Tvfix.Box[]} rects @param {Tvfix.Dir} dir */
  function nextFocus(from, rects, dir) {
    var c = centre(from);
    var best = -1;
    var bestScore = Infinity;
    for (var i = 0; i < rects.length; i++) {
      var p = centre(rects[i]);
      var dx = p.x - c.x;
      var dy = p.y - c.y;
      /** @type {number} */
      var primary;
      /** @type {number} */
      var cross;
      if (dir === 'left') {
        primary = -dx;
        cross = dy;
      } else if (dir === 'right') {
        primary = dx;
        cross = dy;
      } else if (dir === 'up') {
        primary = -dy;
        cross = dx;
      } else {
        primary = dy;
        cross = dx;
      }
      if (!(primary > 0)) continue;
      var score = primary + 2 * Math.abs(cross);
      if (score < bestScore) {
        bestScore = score;
        best = i;
      }
    }
    return best;
  }

  // After an arrow key the site had its chance: no class change, no focus change and no scroll
  // means its own navigation did nothing, so tvfix moves focus itself.
  // Elements the fallback may focus: not read-only labels, the progress bar (media keys seek)
  // or the text span inside a button (its button is the target).
  var NOT_TARGET = /(^|\s)(vjs-time-control|vjs-progress-control|vjs-control-text)(\s|$)/;
  /** @param {Pick<Element, 'className'> & Partial<Pick<Element, 'parentElement' | 'closest'>>} el */
  function isTarget(el) {
    if (NOT_TARGET.test(String(el.className || ''))) return false;
    // Cursor styles are inherited. A button's icon and label are not extra controls.
    if (el.parentElement && el.parentElement.closest && el.parentElement.closest('button,a[href],[role=button]')) return false;
    return !(el.closest && el.closest('.vjs-progress-control'));
  }

  /** @param {{ classMutations?: number, activeChanged?: boolean, scrolled?: boolean }} seen */
  function shouldFallback(seen) {
    return !seen.classMutations && !seen.activeChanged && !seen.scrolled;
  }

  var KEYBOARD = '.tvfix-search .keyControlWrapper ul.selectableRow';
  var KEYBOARD_CSS =
    [
      KEYBOARD + ' { display: grid; gap: 10px; width: 900px; margin: 14px auto 0; padding: 0; list-style: none; }',
      KEYBOARD + ':nth-of-type(1) { grid-template-columns: repeat(11, 1fr); grid-auto-rows: 64px; direction: rtl; font-size: 32px; }',
      KEYBOARD +
        ':nth-of-type(2), ' +
        KEYBOARD +
        ':nth-of-type(3) { grid-template-columns: repeat(10, 1fr); grid-auto-rows: 56px; direction: ltr; font-size: 26px; }',
      KEYBOARD + ' li { display: block; margin: 0; padding: 0; }',
      KEYBOARD +
        ' button { width: 100%; height: 100%; margin: 0; padding: 0; border-radius: 10px; background-color: #2c2c2c; color: #eee; display: flex; align-items: center; justify-content: center; }',
      KEYBOARD + ' button span { font-size: inherit; color: inherit; }',
      KEYBOARD + ' button.activeItem { background-color: #fdb913 !important; color: #111 !important; transform: scale(1.08); }',
      KEYBOARD +
        ' .backSpaceButton, ' +
        KEYBOARD +
        ' .spaceButton { background-size: 40% !important; background-repeat: no-repeat !important; background-position: center !important; }',
    ].join('\n') + '\n';

  // Arrow inside the search keyboard. keys: the key elements; rowOf(key): its row element.
  // 'moved' (ours), 'edge' (nothing that way, swallow), 'out' (Up above the top row or Down below
  // the last: Filimo moves to the search box or results), null (active item is not a key).
  /** @type {Tvfix.KeyboardNav} */
  function keyboardNav(doc, dir, keys, rowOf) {
    var active = doc.querySelector('.activeItem');
    var cur = keys.filter(function (k) {
      return k === active;
    })[0];
    if (!cur) return null;
    var box = cur.getBoundingClientRect();
    var mid = (box.top + box.bottom) / 2;
    var others = keys.filter(function (k) {
      if (k === cur) return false;
      if (dir === 'up' || dir === 'down') return true;
      var r = k.getBoundingClientRect(); // Left/Right never leave the line (T must not jump to غ)
      return r.top < mid && r.bottom > mid;
    });
    var i = nextFocus(
      box,
      others.map(function (k) {
        return k.getBoundingClientRect();
      }),
      dir
    );
    if (i < 0) return dir === 'up' || dir === 'down' ? 'out' : 'edge';
    moveActive(cur, others[i], rowOf, keys);
    return 'moved';
  }

  // Move Filimo's focus classes from cur to next as its own navigation does: one activeRow, one
  // activeItem, and one lastActive per row (the row's remembered position for Up and Down).
  /**
   * @template {Tvfix.Classes} K
   * @param {K} cur @param {K} next @param {(key: K) => Tvfix.Classes | null} rowOf @param {K[]} keys
   */
  function moveActive(cur, next, rowOf, keys) {
    var from = rowOf(cur);
    var to = rowOf(next);
    if (from === to) {
      cur.classList.remove('activeItem', 'lastActive');
    } else {
      cur.classList.remove('activeItem');
      if (from) from.classList.remove('activeRow');
      if (to) to.classList.add('activeRow');
      keys.forEach(function (k) {
        if (rowOf(k) === to) k.classList.remove('lastActive');
      });
    }
    next.classList.add('activeItem', 'lastActive');
  }

  // Filimo series page (Ali, 2026-12-03, 2026-12-06). The top button plays the episode in the page
  // URL (/m/<uid>), and Back from the player returns to that same URL, so after watching another
  // episode the button and title still name the old one. tvfix keeps one source of truth: Back from
  // the player swaps the page to the episode just played, and the row focuses the page's episode.
  /** @param {string | null} path */
  function filimoRoute(path) {
    var m = /^\/[a-z]{2}\/([mw])\/([^/?#]+)/.exec(String(path || ''));
    return m ? { kind: m[1], uid: m[2] } : null;
  }
  // Arrived on series page path from player page fromPath: the uid the page should show, or null.
  /** @param {string | null} fromPath @param {string} path @param {(string | null)[]} tileUids */
  function switchAfterPlayer(fromPath, path, tileUids) {
    var from = filimoRoute(fromPath);
    var to = filimoRoute(path);
    if (!from || !to || from.kind !== 'w' || to.kind !== 'm' || from.uid === to.uid) return null;
    return tileUids.indexOf(from.uid) >= 0 ? from.uid : null; // another series: leave it
  }
  // "s:e" from a title like "فصل ۱ قسمت ۲۳" (season optional), or null.
  /** @param {string | null | undefined} text */
  function episodeNumbers(text) {
    var t = String(text || '').replace(/[۰-۹]/g, function (d) {
      return String(d.charCodeAt(0) - 0x6f0);
    });
    var e = /قسمت\s*(\d+)/.exec(t);
    if (!e) return null;
    var s = /فصل\s*(\d+)/.exec(t);
    return (s ? Number(s[1]) : 1) + ':' + Number(e[1]);
  }
  // Index of the tile for the page's own episode: by uid, else by the numbers in the title (a
  // series uid, not an episode uid, loads the episode Filimo picks). -1 when none.
  /** @param {string | null} pageUid @param {(string | null)[]} tileUids @param {string | null | undefined} title @param {(string | null)[]} tileTitles */
  function pageEpisode(pageUid, tileUids, title, tileTitles) {
    var i = tileUids.indexOf(pageUid);
    if (i >= 0) return i;
    var want = episodeNumbers(title);
    if (!want) return -1;
    var titles = tileTitles.map(episodeNumbers);
    return titles.indexOf(want);
  }
  // Back in Filimo's player: NextEpisode pushes one history entry per episode, so one step back
  // would replay the previous episode. Steps to the entry before the run of player pages.
  /** @param {(string | null)[]} urls @param {number} index */
  function playerBackSteps(urls, index) {
    var n = 0;
    for (var i = index; i > 0; i--) {
      var r = filimoRoute(String(urls[i] || '').replace(/^[a-z]+:\/\/[^/]+/i, ''));
      if (!r || r.kind !== 'w') break;
      n += 1;
    }
    return n || 1;
  }
  // Align the last full set of tiles to the right. A partial tile on the right would put
  // the last episode underneath Filimo's on-screen remote on the left.
  /** @param {number} stride @param {number | undefined} count @param {number | undefined} width */
  function rowLimit(stride, count, width) {
    if (!width || !count || !(width > 0 && stride > 0 && count > 0)) return Infinity;
    var slots = Math.max(1, Math.floor(width / stride));
    return Math.round(Math.max(0, count - slots) * stride);
  }
  /** @param {number} i @param {number} stride @param {number} [count] @param {number} [width] */
  function rowOffset(i, stride, count, width) {
    var preceding = width && width > 0 && width < 2 * stride ? 0 : 1;
    var shift = Math.round(Math.max(0, (i - preceding) * stride));
    return -Math.min(shift, rowLimit(stride, count, width)) + 'px';
  }

  // Filimo watch progress. The player (chunk 6) posts its position to watch_action.visit_url only
  // after each 60 s of playback: never on pause, exit, TV off or in the credits. Each reply names the
  // next post address (visitpost.formAction). What the server keeps decides where the episode
  // resumes and which episode the series page offers.

  // The fields of a watch reply that the progress posts need, or null.
  /** @param {unknown} json @returns {Tvfix.WatchInfo | null} */
  function watchInfo(json) {
    var seen = 0;
    /** @param {unknown} o @param {number} depth @returns {Tvfix.WatchReply | null} */
    function find(o, depth) {
      if (!o || typeof o !== 'object' || depth > 4 || ++seen > 500) return null;
      var fields = /** @type {Record<string, unknown>} */ (o);
      if (fields.watch_action && typeof fields.watch_action === 'object') return /** @type {Tvfix.WatchReply} */ (/** @type {unknown} */ (o));
      for (var k in fields) {
        if ({}.hasOwnProperty.call(fields, k)) {
          var r = find(fields[k], depth + 1);
          if (r) return r;
        }
      }
      return null;
    }
    var w = find(json, 0);
    if (!w) return null;
    var visit = w.watch_action.visit_url;
    if (!visit || !visit.formAction) return null;
    var cast = w.watch_action.cast_skip_arr || {};
    var next = w.next_part || {};
    return {
      statUrl: visit.formAction,
      frmId: visit.frm_id,
      movieId: w.uid,
      movieType: w.serial && w.serial.enable ? 'serial' : 'film',
      castS: Number(cast.cast_s) || 0,
      nextUid: next.enable && next.uid ? next.uid : null,
      saved: w.watch_action.last_watch_position || null,
    };
  }

  /** @param {unknown} body */
  function isStatBody(body) {
    return typeof body === 'string' && /(^|&)data(%5B|\[)user_stat(%5D|\])=/.test(body);
  }

  // The post body, in the player's own format.
  /** @param {Pick<Tvfix.WatchInfo, 'movieId' | 'movieType' | 'frmId'>} info @param {{ time: number, buffered: number, paused: boolean }} stat */
  function statBody(info, stat) {
    var one = {
      current_buffer_length: stat.buffered || stat.time,
      current_player_time: stat.time,
      playing_buffer_time: 0,
      current_state: stat.paused ? 'pause' : 'play',
      playertype: 'vjs',
    };
    return [
      'data%5Buser_stat%5D=' + encodeURIComponent(JSON.stringify([one])),
      'movie_id=' + encodeURIComponent(info.movieId || ''),
      'movie_type=' + encodeURIComponent(info.movieType),
      'frm-id=' + encodeURIComponent(info.frmId == null ? '' : info.frmId),
    ].join('&');
  }

  // Episodes that reached their credits on this TV, as { uid: { next, at } } in localStorage.
  // Filimo keeps offering a finished episode, so the series page moves on to the next one.
  // From uid, the first episode along the chain of finished ones that is not finished itself; null
  // when uid is not finished.
  /** @param {Tvfix.Finished | null} finished @param {string} uid @returns {string | null} */
  function nextUnwatched(finished, uid) {
    /** @type {Record<string, boolean>} */
    var seen = {};
    var cur = uid;
    while (finished && finished[cur] && finished[cur].next && !seen[cur]) {
      seen[cur] = true;
      cur = finished[cur].next;
    }
    return cur === uid || seen[cur] ? null : cur;
  }
  // Keeps the newest max entries.
  /** @param {Tvfix.Finished} finished @param {number} max */
  function pruneFinished(finished, max) {
    var uids = Object.keys(finished).sort(function (x, y) {
      return finished[y].at - finished[x].at;
    });
    /** @type {Tvfix.Finished} */
    var out = {};
    uids.slice(0, max).forEach(function (u) {
      out[u] = finished[u];
    });
    return out;
  }

  // True once playback is in the credits: from Filimo's credits mark (where its "next episode"
  // button shows), else the last 5% of the episode.
  /** @param {number} t @param {number} duration @param {number} castS */
  function inCredits(t, duration, castS) {
    if (!(t > 0)) return false;
    if (castS > 0 && (!(duration > 0) || castS < duration)) return t >= castS;
    return duration > 0 && isFinite(duration) && t >= duration * 0.95;
  }

  // Per-site selectors. Start values; Task 3.3 tunes them on the TV.
  var FOCUSABLE =
    '[role=button],[role=menuitem],[role=menuitemradio],[role=option],[role=tab],' + '.vjs-control,.vjs-menu-item,button,a[href],input,select,textarea';
  /** @type {Record<Tvfix.Site, Tvfix.Adapter>} */
  var ADAPTERS = {
    filimo: {
      // Filimo's own Back leaves the player even with its subtitle menu open (chunk 6, keyCode
      // 10009 calls its goBack). A click on the menu's backdrop is how Filimo closes it.
      overlay: ['#subtitle-menu', '.vjs-menu.vjs-lock-showing', '[role=dialog]', '[aria-modal=true]'],
      closeOverlay: function (el, win) {
        if (el && el.id === 'subtitle-menu') return el.click();
        return closeOverlayDefault(el, win);
      },
      siteFocus: '.activeItem, .active-item',
      // Filimo moves its own .active-item through every page and player zone; a second focus would
      // fight it (seen on the TV, 2026-12-02).
      fallback: false,
      // The focused search box opens the TV's system keyboard over half the screen, though Filimo
      // draws its own letter keys (seen on the TV, 2026-12-02). Read-only keeps it shut; Filimo's
      // keys set the value through React and still type.
      fixInputs: function (doc) {
        var box = /** @type {HTMLInputElement | null} */ (doc.getElementById('searchInput'));
        // Scopes the keyboard CSS below to the search page.
        var root = doc.documentElement;
        if (root && root.classList) root.classList[box ? 'add' : 'remove']('tvfix-search');
        if (!box || box.readOnly) return;
        box.readOnly = true;
        if (doc.activeElement === box) box.blur();
      },
      // Search keyboard, option A (Ali, 2026-12-02): Filimo lays its keys out as three long rows
      // and, on this right-to-left page, shows A-Z and 0-9 backwards. KEYBOARD_CSS makes a centred
      // grid; keyboardNav moves Filimo's own classes by position on screen.
      keyboardNav: keyboardNav,
      keyboardKeys: KEYBOARD + ' button.selectableItem',
      // Episode tiles say "قسمت <n>"; a film page's recommendation tiles never do.
      episodes: { page: /^\/[a-z]{2}\/m\//, tiles: '.horizontal-list .videoItem', episode: /قسمت\s*[0-9۰-۹]/, title: '.interviewTitle' },
      css: KEYBOARD_CSS,
      focusable: FOCUSABLE,
      playButton: null,
      progress: true,
    },
    namava: {
      // Namava handles arrows and OK with its own spatial navigation.
      // Trailers open over the current page and have a focusable close button.
      overlay: ['.focusable[class*="e-close-"]'],
      closeOverlay: function (el) {
        if (el) el.click();
      },
      dialogPlayer: true,
      fallback: false,
      focusable: '.focusable',
    },
    sheyda: {
      overlay: ['[role=dialog]', '[aria-modal=true]'],
      // Sheyda's player dialogs (quality) carry build-hashed classes and no dialog role; they close
      // with their own "بستن" button, and Sheyda's Back leaves the player with one open (seen on
      // the TV, 2026-12-04). A visible Close button marks the dialog; Back clicks it.
      closeText: 'بستن',
      scrub: true,
      closeOverlay: function (el, win) {
        if (el && el.tagName === 'BUTTON' && el.textContent.trim() === 'بستن') return el.click();
        return closeOverlayDefault(el, win);
      },
      siteFocus: null,
      focusable: FOCUSABLE,
      playButton: null,
      // Ali's pick (2026-12-02, option B): Sheyda sizes text in rem from a 16px root, which reads
      // too small on a 1920x1080 TV. 20px scales all text and spacing by 125%; the side-menu labels
      // then wrap, so keep them on one line.
      // While scrubbing, the player's purple button ring (a border) would be a second focus.
      css:
        'html { font-size: 20px !important; }\nnav a, nav a * { white-space: nowrap !important; }\n' +
        'html.tvfix-scrubbing button { border-color: transparent !important; }\n',
    },
  };
  var MEDIA_NAMES = ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaRewind', 'MediaFastForward'];
  var VERSION = '0.2.1';
  var DEFER_MS = 80;
  var SCRUB_CHAIN_MS = 600;
  var EXIT_STEP_MS = 500;
  var MARK_DEBOUNCE_MS = 200;
  var HIDDEN_RELOAD_MS = 10 * 60 * 1000;
  var DEBUG_POLL_MS = 1000;
  var DEBUG_VALUE_MAX = 200 * 1024;
  var SNAPSHOT_MAX = 5 * 1024 * 1024;
  var RING = 'outline: 4px solid #fff !important; outline-offset: 3px !important; ' + 'box-shadow: 0 0 0 8px rgba(0,0,0,.55) !important;';

  // A video.js menu closes when its lock class goes; anything else gets an Escape key.
  /** @param {HTMLElement | null} el @param {Tvfix.Win} win */
  function closeOverlayDefault(el, win) {
    if (!el) return;
    if (el.classList && el.classList.contains('vjs-lock-showing')) {
      el.classList.remove('vjs-lock-showing');
      return;
    }
    try {
      var target = win.document.activeElement || el;
      target.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    } catch (e) {
      /* old engine */
    }
  }

  /** @template T @param {ArrayLike<T>} list @returns {T[]} */
  function toArray(list) {
    return [].slice.call(list);
  }

  /** @param {Tvfix.Win} win @param {string} site @returns {Tvfix.Installed} */
  function install(win, site) {
    if (win.__tvfix) return win.__tvfix;
    var doc = win.document;
    var adapter = ADAPTERS[/** @type {Tvfix.Site} */ (site)] || ADAPTERS.sheyda;
    var fixFocus = false;
    /** @type {HTMLElement | null} */
    var focused = null;
    /** @type {Record<number, boolean>} */
    var handled = {};
    var scrolls = 0;
    /** @type {number | null} */
    var markTimer = null;
    var dbgOn = false;
    /** @type {object[]} */
    var dbgEarly = [];
    /** @type {HTMLVideoElement | null} */
    var scrubVideo = null;
    var scrubStreak = 0;
    var lastScrub = 0;
    var scrubDirection = 0;
    var arrowSequence = 0;

    /** @param {Element} el */
    function rectOf(el) {
      return el.getBoundingClientRect();
    }

    /** @param {Element | null} el */
    function connected(el) {
      return !!el && doc.documentElement.contains(el);
    }

    /** @param {Element} el */
    function displayed(el) {
      // Sheyda fades the controls' container without removing its buttons from the layout.
      /** @type {Element | null} */
      var p = /** @type {Element | null} */ (el);
      for (; p; p = p.parentElement) {
        var cs = win.getComputedStyle(p);
        if (cs.opacity === '0' || cs.visibility === 'hidden' || cs.display === 'none') return false;
      }
      return true;
    }

    /** @param {Element} el */
    function visible(el) {
      var r = rectOf(el);
      if (!(r.width > 0 && r.height > 0)) return false;
      if (r.right <= 0 || r.bottom <= 0 || r.left >= win.innerWidth || r.top >= win.innerHeight) return false;
      return displayed(el);
    }

    /** @returns {HTMLElement | null} */
    function findOverlay() {
      for (var i = 0; i < adapter.overlay.length; i++) {
        /** @type {HTMLElement[]} */
        var els = toArray(doc.querySelectorAll(adapter.overlay[i]));
        for (var j = 0; j < els.length; j++) if (visible(els[j])) return els[j];
      }
      if (adapter.closeText) {
        var btns = toArray(doc.querySelectorAll('button'));
        for (var k = 0; k < btns.length; k++) {
          if (btns[k].textContent.trim() === adapter.closeText && visible(btns[k])) return btns[k];
        }
      }
      return null;
    }

    // Ignore small background videos. A Namava trailer fills only 40% of the screen.
    /** @param {boolean} [standby] @returns {HTMLVideoElement | null} */
    function findVideo(standby) {
      var vids = toArray(doc.querySelectorAll('video'));
      // Tizen can remove layout before visibilitychange. Never guess between two videos.
      if (standby && vids.length === 1) return vids[0];
      var minimum = win.innerWidth * win.innerHeight * (adapter.dialogPlayer && findOverlay() ? 0.25 : 0.5);
      for (var i = 0; i < vids.length; i++) {
        var r = rectOf(vids[i]);
        var w = Math.min(r.right, win.innerWidth) - Math.max(r.left, 0);
        var h = Math.min(r.bottom, win.innerHeight) - Math.max(r.top, 0);
        if (w > 0 && h > 0 && w * h >= minimum && displayed(vids[i])) return vids[i];
      }
      return null;
    }

    // The player's own controls (bar, skip prompt, error screen) are on screen.
    /** @param {HTMLVideoElement | null} v */
    function controlsShown(v) {
      var root = v && v.parentElement;
      return !!root && toArray(root.querySelectorAll('button')).some(visible);
    }

    // The timeline: the bar whose first child is the played part, sized as a percentage.
    /** @param {HTMLVideoElement} v */
    function findTimeline(v) {
      var root = v && v.parentElement;
      if (!root) return null;
      var bars = toArray(root.querySelectorAll('div')).filter(function (d) {
        var c = /** @type {HTMLElement | null} */ (d.firstElementChild);
        return !!c && /%$/.test(c.style.width || '') && rectOf(d).width > 400;
      });
      return bars[0] || null;
    }

    function endScrub() {
      var marked = toArray(doc.querySelectorAll('[data-tvfix-scrub]'));
      marked.forEach(function (el) {
        el.removeAttribute('data-tvfix-scrub');
      });
      if (doc.documentElement.classList) doc.documentElement.classList.remove('tvfix-scrubbing');
      scrubVideo = null;
      scrubStreak = 0;
    }

    /** @param {HTMLVideoElement} v @param {number} direction */
    function scrub(v, direction) {
      var now = Date.now();
      scrubStreak = scrubVideo === v && scrubDirection === direction && now - lastScrub < SCRUB_CHAIN_MS ? scrubStreak + 1 : 0;
      lastScrub = now;
      scrubVideo = v;
      scrubDirection = direction;
      if (fixFocus) leaveFixFocus();
      if (doc.documentElement.classList) doc.documentElement.classList.add('tvfix-scrubbing');
      v.currentTime = seekTarget(v.currentTime, v.duration, direction * scrubStep(scrubStreak));
      // The player shows its bar on mouse movement and hides it again after a few seconds.
      try {
        if (v.parentElement)
          v.parentElement.dispatchEvent(new win.MouseEvent('mousemove', { bubbles: true, clientX: win.innerWidth / 2, clientY: win.innerHeight / 2 }));
      } catch (e) {
        /* old engine */
      }
      var bar = findTimeline(v);
      if (bar) bar.setAttribute('data-tvfix-scrub', '');
    }

    /** @returns {Tvfix.State} */
    function readState() {
      var v = findVideo();
      return {
        site: site,
        pathname: win.location.pathname,
        search: win.location.search,
        overlayOpen: !!findOverlay(),
        hasVideo: !!v,
        paused: v ? !!v.paused : false,
        fixFocus: fixFocus,
        noFallback: adapter.fallback === false,
        scrub: !!adapter.scrub,
        seekable: !!v && isFinite(v.duration) && v.duration > 0,
        scrubbing: !!scrubVideo && scrubVideo === v,
        controlsShown: adapter.scrub ? controlsShown(v) : true,
      };
    }

    function goBack() {
      // Stop, like Back, should dismiss a trailer without leaving its parent page.
      var dialog = adapter.dialogPlayer && findOverlay();
      if (dialog) return adapter.closeOverlay(dialog, win);
      var nav = win.navigation;
      if (adapter.episodes && nav && nav.currentEntry && nav.entries) {
        var urls = nav.entries().map(function (en) {
          return en.url;
        });
        return win.history.go(-playerBackSteps(urls, nav.currentEntry.index));
      }
      win.history.back();
    }

    function exitApp() {
      var nav = win.navigation;
      var plan = exitPlan({
        hasTizen: !!(win.tizen && win.tizen.application),
        navIndex: nav && nav.currentEntry ? nav.currentEntry.index : undefined,
        historyLength: win.history.length,
      });
      var i = 0;
      // Each later attempt runs only if the page is still alive EXIT_STEP_MS after the one before.
      function next() {
        if (i >= plan.length) return;
        var step = plan[i++];
        try {
          if (step.how === 'tizen') win.tizen.application.getCurrentApplication().exit();
          else if (step.how === 'history') win.history.go(step.delta);
          else win.close();
        } catch (e) {
          /* try the next way */
        }
        win.setTimeout(next, EXIT_STEP_MS);
      }
      next();
    }

    /** @param {HTMLElement} el */
    function setFocus(el) {
      if (focused && focused !== el && focused.removeAttribute) focused.removeAttribute('data-tvfix-focus');
      el.setAttribute('data-tvfix-focus', '');
      try {
        el.focus();
      } catch (e) {
        /* not focusable */
      }
      if (el.scrollIntoView) {
        try {
          el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        } catch (e2) {
          /* old engine */
        }
      }
      focused = el;
      fixFocus = true;
    }

    function leaveFixFocus() {
      if (focused && focused.removeAttribute) {
        focused.removeAttribute('data-tvfix-focus');
        try {
          focused.blur();
        } catch (e) {
          /* gone */
        }
      }
      focused = null;
      fixFocus = false;
    }

    function viewportCentre() {
      var x = win.innerWidth / 2;
      var y = win.innerHeight / 2;
      return { left: x, top: y, right: x, bottom: y };
    }

    // Where the site's own focus is: its highlight class, else the centre.
    function startRect() {
      var el = adapter.siteFocus ? doc.querySelector(adapter.siteFocus) : null;
      if (el && visible(el)) return rectOf(el);
      return viewportCentre();
    }

    function focusScope() {
      var overlay = findOverlay();
      // Sheyda's unlabelled quality and subtitle dialogs put the choices next to Close.
      if (overlay) return overlay.tagName === 'BUTTON' ? overlay.parentElement : overlay;
      var v = findVideo();
      return v && v.parentElement;
    }

    /** @param {Tvfix.Box} from @param {Tvfix.Dir} dir @param {Element} scope */
    function pick(from, dir, scope) {
      /** @type {ArrayLike<HTMLElement & { disabled?: boolean }>} */
      var found = scope.querySelectorAll(adapter.focusable + ',[tabindex="0"]');
      var els = toArray(found).filter(function (el) {
        return !el.disabled && isTarget(el) && visible(el);
      });
      var i = nextFocus(from, els.map(rectOf), dir);
      return i < 0 ? null : els[i];
    }

    // Arrow in site-focus mode: let the site act, then take over only if nothing changed.
    /** @param {Tvfix.Dir} dir */
    function deferArrow(dir) {
      var scope = focusScope();
      if (!scope) return;
      var seq = arrowSequence;
      var before = doc.activeElement;
      var sx = win.scrollX;
      var sy = win.scrollY;
      var scrollsBefore = scrolls;
      var classMutations = 0;
      var mo = new win.MutationObserver(function (records) {
        classMutations += records.length;
      });
      try {
        mo.observe(doc.documentElement, { attributes: true, attributeFilter: ['class'], subtree: true });
      } catch (e) {
        /* no root */
      }
      win.setTimeout(function () {
        if (mo.takeRecords) classMutations += mo.takeRecords().length;
        mo.disconnect();
        var seen = {
          classMutations: classMutations,
          activeChanged: doc.activeElement !== before,
          scrolled: scrolls !== scrollsBefore || win.scrollX !== sx || win.scrollY !== sy,
        };
        if (!shouldFallback(seen) || seq !== arrowSequence || scope !== focusScope()) return;
        var el = scope && pick(startRect(), dir, scope);
        if (el) setFocus(el);
      }, DEFER_MS);
    }

    /** @param {Tvfix.Action} action */
    function perform(action) {
      var what = action.do;
      if (what === 'close-overlay') return adapter.closeOverlay(findOverlay(), win);
      if (what === 'exit') return exitApp();
      if (what === 'back') return goBack();
      if (what === 'click') {
        if (focused) focused.click();
        return;
      }
      if (action.do === 'play' || action.do === 'pause' || action.do === 'seek' || action.do === 'stop') {
        /** @type {HTMLElement | null} */
        var btn = adapter.playButton && (what === 'play' || what === 'pause') ? doc.querySelector(adapter.playButton) : null;
        if (btn) return btn.click();
        var v = findVideo();
        if (v) applyMedia(v, action, goBack);
      }
      // swallow: nothing to do
    }

    /** @param {KeyboardEvent} e */
    function onKeyDown(e) {
      var code = e.keyCode;
      arrowSequence += 1;
      // Counted on the page it was pressed on: Back from the player lands before the reset.
      if (win.location.pathname === visitPath) keysThisVisit += 1;
      var scope = fixFocus ? focusScope() : null;
      if (fixFocus) {
        var held = /** @type {(HTMLElement & { disabled?: boolean }) | null} */ (focused);
        if (code === KEYS.Back || !scope || !held || !scope.contains(held) || !visible(held) || held.disabled) leaveFixFocus();
      }
      if (
        scrubVideo &&
        (code === KEYS.Back ||
          code === KEYS.MediaStop ||
          scrubVideo !== findVideo() ||
          !isFinite(scrubVideo.duration) ||
          !(scrubVideo.duration > 0) ||
          findOverlay())
      )
        endScrub();
      // Leaving the player removes the video without a pause event: save the position first.
      if (adapter.progress && (code === KEYS.Back || code === KEYS.MediaStop)) {
        var pv = findVideo();
        if (pv && !findOverlay()) saveProgress(pv, code === KEYS.Back ? 'back' : 'stop', false);
      }
      var arrow = DIRS[code];
      if (adapter.keyboardNav && adapter.keyboardKeys && arrow) {
        var keys = toArray(doc.querySelectorAll(adapter.keyboardKeys));
        var res = adapter.keyboardNav(doc, arrow, keys, function (k) {
          return k.closest('ul');
        });
        if (res === 'moved' || res === 'edge') {
          e.preventDefault();
          e.stopImmediatePropagation();
          handled[code] = true;
          return;
        }
      }
      var action = keyAction(code, readState());
      if (dbgOn) {
        // After dispatch, so defaultPrevented shows what the site did with the key.
        win.setTimeout(function () {
          dbgSend({ type: 'key', code: code, action: action ? action.do : null, defaultPrevented: !!e.defaultPrevented });
        }, 0);
      }
      if (!action) return;
      if (action.do === 'release') return leaveFixFocus(); // the site gets this key
      if (action.do === 'end-scrub') return endScrub(); // the player gets this key
      if (action.do === 'scrub') {
        e.preventDefault();
        e.stopImmediatePropagation();
        handled[code] = true;
        var sv = findVideo();
        if (sv) scrub(sv, action.delta);
        return;
      }
      if (action.do === 'defer') return deferArrow(action.dir);
      if (action.do === 'move') {
        var from = focused && connected(focused) ? rectOf(focused) : startRect();
        var el = scope && pick(from, action.dir, scope);
        // Nothing further that way: hand focus back to the site and let it have this key.
        if (!el) return leaveFixFocus();
        e.preventDefault();
        e.stopImmediatePropagation();
        handled[code] = true;
        return setFocus(el);
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      handled[code] = true;
      perform(action);
    }

    /** @param {KeyboardEvent} e */
    function onKeyUp(e) {
      if (!handled[e.keyCode]) return;
      delete handled[e.keyCode];
      e.preventDefault();
      e.stopImmediatePropagation();
    }

    // Make controls reachable: tabindex="0" on focusable matches, and on pointer-cursor elements
    // inside the player or an open overlay. Elements that already carry a tabindex keep it
    // (Filimo's on-screen pad uses -1 on purpose).
    function markFocusables() {
      markTimer = null;
      var els = toArray(doc.querySelectorAll(adapter.focusable));
      var v = findVideo();
      var roots = [v && (v.closest ? v.closest('.video-js') || v.parentElement : v.parentElement), findOverlay()];
      roots.forEach(function (root) {
        if (!root) return;
        toArray(root.querySelectorAll('*')).forEach(function (el) {
          if (win.getComputedStyle(el).cursor === 'pointer') els.push(el);
        });
      });
      els.forEach(function (el) {
        if (isTarget(el) && !el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
      });
    }

    // Filimo series page: Back from the player shows the episode just played (switchAfterPlayer),
    // and the row focuses the page's own episode once Filimo has set its own first focus.
    var LAST_PATH_KEY = 'tvfix.lastPath'; // sessionStorage: the player reloads the page per episode
    var RESTORE_DELAY_MS = 600; // Filimo sets its first focus about 500 ms after the data lands
    var RETRY_MS = 200;
    var RETRY_MAX = 25; // Filimo's first focus is a class change, which the observer below never sees
    /** @type {string | null} */
    var visitPath = null;
    /** @type {string | null} */
    var arrivedFrom = null; // the page before this visit
    var restoreState = 'idle'; // idle | waiting | done, per visit to a series page
    var retries = 0;
    /** @type {number | null} */
    var retryTimer = null;
    var keysThisVisit = 0; // any key on the page means the viewer took over: no restore
    try {
      win.localStorage.removeItem('tvfix.episodes');
    } catch (e) {
      /* storage off */
    } // old memory
    /** @param {Tvfix.Episodes} episodes */
    function episodeTiles(episodes) {
      return toArray(doc.querySelectorAll(episodes.tiles)).filter(function (t) {
        return episodes.episode.test(t.textContent);
      });
    }
    /** @param {Element} t */
    function tileUid(t) {
      var r = filimoRoute(t.getAttribute('route'));
      return r ? r.uid : null;
    }
    /** @param {Element} el @returns {HTMLElement | null} */
    function tileRow(el) {
      return el.closest('.selectableRow');
    }
    // Filimo writes a new inline margin on Left/Right. Only clamp overscroll, leaving the
    // site's own focus, transitions and middle-of-row scrolling alone.
    /** @type {HTMLElement | null} */
    var watchedRow = null;
    /** @type {MutationObserver | null} */
    var scrollObserver = null;
    /** @param {HTMLElement | null} row */
    function watchRow(row) {
      if (row === watchedRow) return;
      if (scrollObserver) scrollObserver.disconnect();
      watchedRow = row;
      if (!row) return;
      scrollObserver = new win.MutationObserver(function () {
        if (!row.parentElement || !(parseFloat(row.style.marginRight) < 0)) return;
        var items = row.querySelectorAll('.videoItem');
        if (items.length < 2) return;
        var stride = Math.abs(rectOf(items[0]).left - rectOf(items[1]).left);
        var limit = rowLimit(stride, items.length, row.parentElement.clientWidth);
        if (parseFloat(row.style.marginRight) < -limit) row.style.marginRight = -limit + 'px';
      });
      scrollObserver.observe(row, { attributes: true, attributeFilter: ['style'] });
    }
    /** @param {string} path */
    function notePath(path) {
      try {
        arrivedFrom = win.sessionStorage.getItem(LAST_PATH_KEY);
        win.sessionStorage.setItem(LAST_PATH_KEY, path);
      } catch (e) {
        arrivedFrom = null;
      }
    }
    // Swap the page to another episode without a new history entry; Filimo's router reads the URL
    // on popstate and loads that episode (checked in Chrome, 2026-12-06).
    /** @param {string} uid */
    function showEpisode(uid) {
      var path = win.location.pathname.replace(/\/m\/[^/?#]+/, '/m/' + uid);
      var state = /** @type {{ state: unknown }} */ (win.history).state;
      win.history.replaceState(state, '', path + win.location.search);
      /** @type {Event} */
      var ev;
      try {
        ev = new win.PopStateEvent('popstate', { state: state });
      } catch (e) {
        ev = doc.createEvent('Event');
        ev.initEvent('popstate', false, false);
      }
      win.dispatchEvent(ev);
    }
    /** @param {Tvfix.Episodes} episodes */
    function restoreEpisode(episodes) {
      var tiles = episodeTiles(episodes);
      var cur = doc.querySelector('.activeItem');
      var page = filimoRoute(win.location.pathname);
      var title = doc.querySelector(episodes.title);
      var i = pageEpisode(
        page && page.uid,
        tiles.map(tileUid),
        title && title.textContent,
        tiles.map(function (t) {
          var h = t.querySelector('.faTitle');
          return h ? h.textContent : t.textContent;
        })
      );
      if (!cur || keysThisVisit > 0 || i < 0) return;
      // A series link can name the show while its title and Play button name an episode.
      // Wait until the new page has settled before relying on the title.
      if (page && tileUid(tiles[i]) !== page.uid && adapter.progress) {
        var next = nextUnwatched(readFinished(), tileUid(tiles[i]) || '');
        if (next && next !== page.uid) return showEpisode(next);
      }
      if (tiles.indexOf(cur) >= 0) return;
      var row = tileRow(tiles[i]);
      if (!row || !row.parentElement) return;
      var items = toArray(row.querySelectorAll('.videoItem'));
      moveActive(cur, tiles[i], tileRow, items);
      var stride = items.length > 1 ? Math.abs(rectOf(items[0]).left - rectOf(items[1]).left) : 0;
      watchRow(row);
      row.style.marginRight = rowOffset(items.indexOf(tiles[i]), stride, items.length, row.parentElement.clientWidth);
    }
    /** @param {Tvfix.Episodes} episodes */
    function checkRestore(episodes) {
      var path = win.location.pathname;
      if (path !== visitPath) {
        watchRow(null);
        visitPath = path;
        notePath(path);
        restoreState = 'idle';
        retries = 0;
        keysThisVisit = 0;
      }
      if (restoreState !== 'idle' || !episodes.page.test(path)) return;
      var tiles = episodeTiles(episodes);
      if (tiles.length < 1) return; // page still loading; new elements call this again
      watchRow(tileRow(tiles[0]));
      var played = keysThisVisit > 0 ? null : switchAfterPlayer(arrivedFrom, path, tiles.map(tileUid));
      // An episode that reached its credits on this TV: show the next one it leads to.
      if (!played && keysThisVisit === 0 && adapter.progress) {
        var here = filimoRoute(path);
        played = here && nextUnwatched(readFinished(), here.uid);
        if (here && played) noteProgress('series page ' + here.uid + ' finished, showing ' + played);
      }
      if (played) {
        restoreState = 'done';
        showEpisode(played); // a new path: the next check starts a fresh visit
        return;
      }
      if (!doc.querySelector('.activeItem')) {
        if (retryTimer === null && retries < RETRY_MAX) {
          retries += 1;
          retryTimer = win.setTimeout(function () {
            retryTimer = null;
            checkRestore(episodes);
          }, RETRY_MS);
        }
        return;
      }
      restoreState = 'waiting';
      win.setTimeout(function () {
        if (win.location.pathname !== path) return;
        restoreState = 'done';
        restoreEpisode(episodes);
      }, RESTORE_DELAY_MS);
    }

    function scheduleMark() {
      if (scrubVideo && !connected(scrubVideo)) endScrub();
      if (fixFocus && !connected(focused)) leaveFixFocus();
      if (adapter.fixInputs) adapter.fixInputs(doc); // at once, before the keyboard can open
      if (adapter.episodes) checkRestore(adapter.episodes);
      if (markTimer === null) markTimer = win.setTimeout(markFocusables, MARK_DEBOUNCE_MS);
    }

    // Debug channel, only when the gateway runs with TVFIX_DEBUG=1 (it answers 404 otherwise).
    // Errors seen before the probe answers wait in dbgEarly.
    /** @param {object} obj */
    function dbgSend(obj) {
      if (!dbgOn) {
        if (dbgEarly.length < 50) dbgEarly.push(obj);
        return;
      }
      try {
        var x = new win.XMLHttpRequest();
        x.open('POST', '/__dbg/report');
        x.setRequestHeader('content-type', 'application/json');
        x.send(JSON.stringify(obj));
      } catch (e) {
        /* gateway gone */
      }
    }

    /** @param {unknown} v @param {number} max */
    function stringify(v, max) {
      /** @type {string | undefined} */
      var out;
      try {
        out = JSON.stringify(v);
      } catch (e) {
        out = String(v);
      }
      if (out === undefined) out = 'undefined';
      return out.length > max ? out.slice(0, max) : out;
    }

    // Page HTML for re-rendering on a desktop: scripts removed, CSSOM rules (styles added with
    // insertRule are not in the markup) written into one <style>.
    function snapshot() {
      var html = '';
      try {
        /** @type {string[]} */
        var css = [];
        toArray(doc.styleSheets).forEach(function (sheet) {
          if (sheet.href) return;
          try {
            css.push(
              toArray(sheet.cssRules)
                .map(function (r) {
                  return r.cssText;
                })
                .join('\n')
            );
          } catch (e) {
            /* cross-origin */
          }
        });
        var root = /** @type {HTMLElement} */ (doc.documentElement.cloneNode(true));
        toArray(root.querySelectorAll('script,style')).forEach(function (el) {
          if (el.parentNode) el.parentNode.removeChild(el);
        });
        var st = doc.createElement('style');
        st.textContent = css.join('\n');
        var head = root.querySelector('head') || root;
        head.appendChild(st);
        html = root.outerHTML;
      } catch (e2) {
        html = '';
      }
      return {
        url: win.location.href,
        innerWidth: win.innerWidth,
        innerHeight: win.innerHeight,
        devicePixelRatio: win.devicePixelRatio || 1,
        html: html,
      };
    }

    /** @param {Tvfix.Command} cmd */
    function runCommand(cmd) {
      /** @param {boolean} ok @param {unknown} v */
      var reply = function (ok, v) {
        /** @type {{ type: 'eval', id: string, ok: boolean, value?: string, error?: string }} */
        var r = { type: 'eval', id: cmd.id, ok: ok };
        if (ok) r.value = stringify(v, cmd.js === 'snapshot' ? SNAPSHOT_MAX : DEBUG_VALUE_MAX);
        else {
          var thrown = /** @type {{ stack?: string } | null | undefined} */ (v);
          r.error = String((thrown && thrown.stack) || v);
        }
        dbgSend(r);
      };
      if (cmd.js === 'snapshot') return reply(true, snapshot());
      try {
        // Running code sent by the developer is what the debug channel is for; the gateway only
        // offers it with TVFIX_DEBUG=1.
        // oxlint-disable-next-line no-eval
        var v = /** @type {unknown} */ ((0, eval)(cmd.js));
        var later = /** @type {PromiseLike<unknown> | null | undefined} */ (v);
        if (later && typeof later.then === 'function')
          later.then(
            function (x) {
              reply(true, x);
            },
            /** @param {unknown} err */
            function (err) {
              reply(false, err);
            }
          );
        else reply(true, v);
      } catch (err) {
        reply(false, err);
      }
    }

    function pollDebug() {
      var x = new win.XMLHttpRequest();
      x.open('GET', '/__dbg/cmd');
      x.onload = function () {
        if (x.status !== 200) {
          dbgOn = false;
          dbgEarly = [];
          return;
        }
        if (!dbgOn) {
          dbgOn = true;
          var early = dbgEarly;
          dbgEarly = [];
          early.forEach(dbgSend);
        }
        /** @type {Tvfix.Command[]} */
        var cmds = [];
        try {
          cmds = JSON.parse(x.responseText);
        } catch (e) {
          /* ignore */
        }
        cmds.forEach(runCommand);
        win.setTimeout(pollDebug, DEBUG_POLL_MS);
      };
      x.onerror = function () {
        if (dbgOn) win.setTimeout(pollDebug, DEBUG_POLL_MS);
      };
      x.send();
    }

    // Filimo progress saves (see watchInfo). tvfix sits after the gateway shim, so the URLs seen
    // here are the site's own; every post address is kept as a gateway path (/__w/..., /__a/...).
    var LOG_KEY = 'tvfix.progressLog'; // localStorage: survives a reload or an app restart
    /** @type {Tvfix.Progress} */
    var progress = { info: null, watchUid: null, statUrl: null, used: {}, credits: false, hiddenAt: 0, last: null, log: [] };
    try {
      progress.log = JSON.parse(win.localStorage.getItem(LOG_KEY) || 'null') || [];
    } catch (e) {
      progress.log = [];
    }
    /** @param {string | URL | undefined} url */
    function gatewayPath(url) {
      var u = String(url || '');
      if (u.indexOf(win.location.origin) === 0) u = u.slice(win.location.origin.length);
      else if (/^https?:\/\/(www\.)?filimo\.com/i.test(u)) u = '/__w' + u.replace(/^https?:\/\/[^/]+/, '');
      else if (/^https?:\/\/api\.filimo\.com/i.test(u)) u = '/__a' + u.replace(/^https?:\/\/[^/]+/, '');
      else if (/^https?:/i.test(u)) return null;
      if (u.charAt(0) !== '/') u = '/' + u;
      return /^\/__[wa]\//.test(u) ? u : '/__w' + u;
    }
    /** @param {XMLHttpRequest} x @returns {unknown} */
    function replyJson(x) {
      var response = /** @type {{ response: unknown }} */ (x).response;
      if (response && typeof response === 'object') return response;
      try {
        return JSON.parse(x.responseText);
      } catch (e) {
        return null;
      }
    }
    /** @param {string} what */
    function noteProgress(what) {
      progress.log.push(new Date().toISOString().slice(11, 19) + ' ' + what);
      if (progress.log.length > 60) progress.log.shift();
      try {
        win.localStorage.setItem(LOG_KEY, JSON.stringify(progress.log));
      } catch (e) {
        /* storage off */
      }
      if (dbgOn) dbgSend({ type: 'progress', what: what });
    }
    // Filimo ignores a post that runs ahead of the last one faster than real time (posting the
    // full length from the credits mark was dropped, 2026-12-09), so every post sends the real time.
    var FINISHED_KEY = 'tvfix.finished';
    var FINISHED_MAX = 100;
    /** @returns {Tvfix.Finished} */
    function readFinished() {
      try {
        return JSON.parse(win.localStorage.getItem(FINISHED_KEY) || 'null') || {};
      } catch (e) {
        return {};
      }
    }
    /** @param {Tvfix.Finished} map */
    function writeFinished(map) {
      try {
        win.localStorage.setItem(FINISHED_KEY, JSON.stringify(pruneFinished(map, FINISHED_MAX)));
      } catch (e) {
        /* storage off */
      }
    }
    /** @param {string | null} uid */
    function onPlayer(uid) {
      var route = filimoRoute(win.location.pathname);
      return !!route && route.kind === 'w' && route.uid === uid;
    }
    /** @param {HTMLVideoElement | null} v @param {boolean} [standby] @returns {v is HTMLVideoElement} */
    function currentVideo(v, standby) {
      return !!v && onPlayer(progress.watchUid) && v === findVideo(standby);
    }
    /** @param {HTMLVideoElement | null} v @param {string} why @param {boolean} beacon */
    function saveProgress(v, why, beacon) {
      var p = progress;
      if (!p.info || !p.statUrl || !currentVideo(v, why === 'hidden' || why === 'pagehide') || !(v.currentTime > 0)) return;
      var t = Math.floor(v.currentTime);
      var now = Date.now();
      if (p.last && p.last.t === t && now - p.last.at < 3000) return; // pause and hide together
      p.last = { t: t, at: now };
      var buffered = 0;
      try {
        if (v.buffered.length) buffered = v.buffered.end(v.buffered.length - 1);
      } catch (e) {
        /* none */
      }
      var body = statBody(p.info, { time: t, buffered: buffered, paused: v.paused });
      var url = win.location.origin + p.statUrl;
      p.used[p.statUrl] = true;
      noteProgress(why + ' t=' + t);
      if (beacon && win.navigator.sendBeacon) {
        try {
          if (win.navigator.sendBeacon(url, new win.Blob([body], { type: 'application/x-www-form-urlencoded; charset=UTF-8' }))) return;
        } catch (e) {
          /* fall through to XHR */
        }
      }
      var x = new win.XMLHttpRequest();
      x.open('POST', url);
      x.setRequestHeader('content-type', 'application/x-www-form-urlencoded; charset=UTF-8');
      x.send(body);
    }
    /** @param {XMLHttpRequest} x */
    function onStatReply(x) {
      var j = /** @type {Tvfix.StatReply | null} */ (replyJson(x));
      var post = j && j.visitpost;
      if (post && post.type === 'success' && post.formAction) progress.statUrl = gatewayPath(post.formAction) || progress.statUrl;
      noteProgress('reply ' + x.status + (post ? ' ' + post.type : ''));
    }
    /** @param {XMLHttpRequest} x @param {string} uid */
    function onWatchReply(x, uid) {
      var info = watchInfo(replyJson(x));
      if (!info) return;
      progress.info = info;
      progress.watchUid = uid;
      progress.used = {};
      progress.statUrl = gatewayPath(info.statUrl);
      var map = readFinished();
      if (info.movieId && map[info.movieId]) {
        delete map[info.movieId];
        writeFinished(map);
      }
      progress.credits = false;
      progress.last = null;
      var saved = info.saved || /** @type {Tvfix.Position} */ ({});
      noteProgress('watch ' + info.movieId + ' saved=' + saved.last_second + 's/' + saved.percent + '% cast_s=' + info.castS + ' next=' + info.nextUid);
    }
    function installProgress() {
      var XHR = win.XMLHttpRequest;
      if (!XHR || !XHR.prototype) return;
      var proto = XHR.prototype;
      var open = proto.open;
      var send = proto.send;
      /** @type {Tvfix.Request | null} */
      var latestWatch = null;
      /** @type {(this: XMLHttpRequest, method: string, url: string | URL) => void} */
      proto.open = function (method, url) {
        var path = gatewayPath(url);
        // The player posts to the address it was given first; after a tvfix post the server
        // expects the newer one.
        if (
          String(method).toUpperCase() === 'POST' &&
          onPlayer(progress.watchUid) &&
          path &&
          progress.used[path] &&
          progress.statUrl &&
          !progress.used[progress.statUrl]
        ) {
          arguments[1] = win.location.origin + progress.statUrl;
          path = progress.statUrl;
        }
        this.__tvfixReq = { method: String(method).toUpperCase(), url: String(url), path: path };
        return open.apply(this, /** @type {Parameters<typeof open>} */ (/** @type {unknown} */ (arguments)));
      };
      proto.send = function (body) {
        var req = this.__tvfixReq;
        var x = this;
        var watch = req && /partner\/TV\/watch\/uid\/([^/?#]+)/i.exec(req.url);
        var uid = watch && watch[1];
        if (!req) return send.call(this, body);
        if (req.method === 'POST' && isStatBody(body) && req.path && req.path === progress.statUrl) {
          var info = progress.info;
          var statUrl = req.path;
          progress.used[statUrl] = true;
          x.addEventListener(
            'load',
            function () {
              // An earlier episode can finish its post after the next player has started.
              if (x.__tvfixReq === req && progress.info === info && progress.statUrl === statUrl) onStatReply(x);
            },
            { once: true }
          );
        } else if (uid && onPlayer(uid)) {
          latestWatch = req;
          x.addEventListener(
            'load',
            function () {
              if (x.__tvfixReq === req && latestWatch === req && uid && onPlayer(uid)) onWatchReply(x, uid);
            },
            { once: true }
          );
        }
        return send.call(this, body);
      };
      doc.addEventListener(
        'timeupdate',
        function (e) {
          var v = /** @type {HTMLVideoElement | null} */ (e.target);
          if (!progress.info || !v || v.tagName !== 'VIDEO') return;
          var now = inCredits(v.currentTime, v.duration, progress.info.castS);
          if (now === progress.credits || !currentVideo(v)) return;
          progress.credits = now;
          if (now) saveProgress(v, 'credits', false);
          if (progress.info.nextUid && progress.info.movieId) {
            var map = readFinished();
            if (now) map[progress.info.movieId] = { next: progress.info.nextUid, at: Date.now() };
            else delete map[progress.info.movieId];
            writeFinished(map);
          }
        },
        true
      );
      doc.addEventListener(
        'pause',
        function (e) {
          var v = /** @type {HTMLVideoElement | null} */ (e.target);
          if (v && v.tagName === 'VIDEO' && !v.ended) saveProgress(v, 'pause', false);
        },
        true
      );
      doc.addEventListener(
        'visibilitychange',
        function () {
          var v = findVideo(true);
          if (doc.hidden) {
            progress.hiddenAt = Date.now();
            saveProgress(v, 'hidden', false);
            return;
          }
          var away = progress.hiddenAt ? Date.now() - progress.hiddenAt : 0;
          progress.hiddenAt = 0;
          noteProgress('visible after ' + Math.round(away / 1000) + 's');
          // After TV standby the paused player's stream links have expired and it hangs; a reload
          // starts the same episode from the position saved above.
          if (v && away > HIDDEN_RELOAD_MS && /^\/[a-z]{2}\/w\//.test(win.location.pathname)) win.location.reload();
        },
        false
      );
      win.addEventListener(
        'pagehide',
        function () {
          saveProgress(findVideo(true), 'pagehide', true);
        },
        false
      );
    }
    if (adapter.progress) installProgress();

    win.__tvfix = { site: site, version: VERSION, readState: readState, adapter: adapter, progress: progress };

    if (win.tizen && win.tizen.tvinputdevice) {
      MEDIA_NAMES.forEach(function (k) {
        try {
          win.tizen.tvinputdevice.registerKey(k);
        } catch (e) {
          /* already registered */
        }
      });
    }

    // Capture phase on window, added from <head>: ahead of every site listener.
    win.addEventListener('keydown', onKeyDown, true);
    win.addEventListener('keyup', onKeyUp, true);
    win.addEventListener(
      'scroll',
      function () {
        scrolls += 1;
      },
      true
    );
    var fixInputs = adapter.fixInputs;
    if (fixInputs) {
      win.addEventListener(
        'focusin',
        function () {
          if (fixInputs) fixInputs(doc);
        },
        true
      );
    }

    // Two rules: Chromium below 86 drops a combined rule whole, as it does not know :focus-visible.
    var style = doc.createElement('style');
    style.id = 'tvfix-style';
    style.textContent = '[data-tvfix-focus] {' + RING + '}\n[data-tvfix-scrub] {' + RING + '}\n:focus-visible {' + RING + '}\n' + (adapter.css || '');
    (doc.head || doc.documentElement).appendChild(style);

    // document.body is null while this runs in <head>, so watch the root element.
    try {
      new win.MutationObserver(scheduleMark).observe(doc.documentElement, { childList: true, subtree: true });
    } catch (e) {
      /* no root */
    }
    scheduleMark();

    win.addEventListener(
      'error',
      function (ev) {
        var error = /** @type {{ error?: Error | null }} */ (ev).error;
        dbgSend({ type: 'error', message: ev.message, source: ev.filename, line: ev.lineno, col: ev.colno, stack: error && error.stack });
      },
      false
    );
    if (win.XMLHttpRequest) pollDebug();

    return win.__tvfix;
  }

  var api = {
    KEYS: KEYS,
    HOME: HOME,
    isHome: isHome,
    keyAction: keyAction,
    seekTarget: seekTarget,
    scrubStep: scrubStep,
    applyMedia: applyMedia,
    exitPlan: exitPlan,
    nextFocus: nextFocus,
    shouldFallback: shouldFallback,
    isTarget: isTarget,
    watchInfo: watchInfo,
    isStatBody: isStatBody,
    statBody: statBody,
    inCredits: inCredits,
    nextUnwatched: nextUnwatched,
    pruneFinished: pruneFinished,
    moveActive: moveActive,
    filimoRoute: filimoRoute,
    switchAfterPlayer: switchAfterPlayer,
    episodeNumbers: episodeNumbers,
    pageEpisode: pageEpisode,
    playerBackSteps: playerBackSteps,
    rowOffset: rowOffset,
    ADAPTERS: ADAPTERS,
    install: install,
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else if (typeof window !== 'undefined') {
    var me = document.currentScript;
    var site = me && me.getAttribute('data-site');
    if (site) install(window, site);
  }
})();
