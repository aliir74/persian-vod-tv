// Shared launcher for the TV apps (ES5, no build). index.html sets window.APP = { title, gateway, path }
// and loads this file. It checks the gateway (gateway/server.js) and opens the site through it.
// The launcher stays as the first session-history entry: when Back on the site's home walks history
// back to it, it exits the app (it runs on the app's own origin, where `tizen` always exists).
'use strict';

// Only the way the page was reached decides, so a fresh app launch can never exit itself.
/** @param {{ persisted: boolean, navType: string }} nav */
function launcherAction(nav) {
  if (nav.persisted || nav.navType === 'back_forward') return 'exit';
  return 'start';
}

if (typeof module === 'object' && module.exports) module.exports = { launcherAction: launcherAction };

if (typeof window !== 'undefined') {
  (function () {
    var APP = window.APP;

    try {
      ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaRewind', 'MediaFastForward'].forEach(function (k) {
        tizen.tvinputdevice.registerKey(k);
      });
    } catch (e) {
      /* not on a TV */
    }

    function exitApp() {
      try {
        tizen.application.getCurrentApplication().exit();
      } catch (x) {
        /* not on a TV */
      }
    }

    document.addEventListener('keydown', function (e) {
      if (e.keyCode === 10009) exitApp();
      if (e.keyCode === 13) start();
    });

    function fail() {
      var msg = document.getElementById('msg');
      if (!msg) return;
      msg.innerHTML =
        '<h1>' +
        APP.title +
        '</h1><p>به سرور واسط وصل نشد.</p>' +
        '<p>سرور واسط باید روشن و روی همین شبکه باشد: <code>' +
        APP.gateway +
        '</code></p>' +
        '<p>برای تلاش دوباره، OK را بزنید.</p>';
    }

    function start() {
      var x = new XMLHttpRequest();
      x.open('GET', APP.gateway + '/__health');
      x.timeout = 5000;
      x.onload = function () {
        if (x.status === 200) location.href = APP.gateway + APP.path;
        else fail();
      };
      x.onerror = x.ontimeout = fail;
      x.send();
    }

    // pageshow fires on the first load and on a back-forward-cache restore.
    window.addEventListener('pageshow', function (event) {
      var nav =
        window.performance && performance.getEntriesByType && /** @type {PerformanceNavigationTiming[]} */ (performance.getEntriesByType('navigation'))[0];
      var action = launcherAction({ navType: nav ? nav.type : 'navigate', persisted: event.persisted });
      if (action === 'exit') exitApp();
      else start();
    });
  })();
}
