# persian-vod-tv

[![GitHub Sponsors](https://img.shields.io/badge/sponsor-30363D?style=for-the-badge&logo=GitHub-Sponsors&logoColor=#EA4AAA)](https://github.com/sponsors/aliir74)
[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-ffdd00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=black)](https://www.buymeacoffee.com/aliir74)

[فارسی](README.fa.md)

Unofficial Samsung TV (Tizen) apps for Persian streaming services, for subscribers who live outside Iran.

> **Disclaimer.** This project is not affiliated with, endorsed by or connected to Filimo, Sheyda, Namava or any
> other service. All names belong to their owners. It gives no free access: you sign in with your own
> account and paid subscription, inside each service's own TV website. It contains no content, no
> credentials and no VPN service. Use it at your own risk and within each service's terms.
>
> **توضیح.** این پروژه غیررسمی است و هیچ ارتباطی با فیلیمو، شیدا، نماوا یا سرویس‌های دیگر ندارد. دسترسی رایگان
> نمی‌دهد: با حساب و اشتراک خودتان در سایت تلویزیونی خود سرویس وارد می‌شوید.

Each app is a thin wrapper: it opens the service's own TV web client (the one their Android TV and
browser apps use) full screen and maps the remote's media keys.

| App | Service | Needs the gateway? | Status |
|---|---|---|---|
| `apps/filimo` | Filimo (tv.filimo.com) | Yes: the playback playlist is served only to Iranian IPs | Works, 720p |
| `apps/sheyda` | Sheyda (tv.sheyda.ir) | Yes: its API accepts browser calls only from its own origin, and the remote fixes are injected by the gateway | Works, up to 1080p (gear icon in the player) |
| `apps/namava` | Namava (tv.namava.ir) | Yes, for API routing and Samsung remote keys | Search and trailer controls tested. Subscription playback unverified. |
| `apps/rwi-park` | none (developer helper) | No | Only for `scripts/tv-open.sh`: it holds the TV's inspector marking so the other apps never start with the "Fast RWI" box. Opened by hand, it closes. |

## The gateway

`gateway/server.js` runs on a computer on your home network. One process serves each service's TV
site on its own port: Filimo on 8090, Sheyda on 8091 and Namava on 8092.

Filimo's API hands out a title's playlist only to Iranian IP addresses. The video itself streams from
anywhere. So the gateway sends **only Filimo's API calls** through an HTTP proxy whose exit is in Iran
(`IRAN_PROXY`). Sheyda goes direct: its API hosts accept browser calls only from Sheyda's own site, so
the page calls them through the gateway's Sheyda port. The TV's other apps, and the video streams, do
not go through it.

```
TV app ──> gateway :8090 ──> tv.filimo.com                 (direct)
                       └──> www/api.filimo.com             (through IRAN_PROXY)
TV app ──> gateway :8091 ──> tv.sheyda.ir and *.sheyda.ir API hosts (direct)
TV app ──> gateway :8092 ──> tv.namava.ir and www.namava.ir/api (direct)
TV video player ──────────> stream*.asset.filimo.com       (direct)
                     video ──> Sheyda CDN (direct)
```

Namava picks its API from the page hostname. The gateway keeps the TV site’s settings on the LAN
and routes API requests to www.namava.ir. Namava handles the arrows and OK. Back or Stop closes
a trailer and keeps the current page open.

The gateway also injects `gateway/tvfix.js` into every page of all three sites. It fixes the Samsung
remote: Back goes up one level and exits the app on the home screen, the media keys (play, pause,
stop, rewind, fast-forward) drive the player, and the arrows can reach every player and menu
control, with a visible focus ring. In Sheyda's player, Left/Right with the control bar hidden jump
10 seconds back or ahead (hold to go faster); Up, Down or OK hand the arrows back to the buttons.

The gateway is plain Node.js with no dependencies. It rewrites Filimo's API addresses to itself,
switches the TV player from MP4 links (Iran-only) to the HLS stream, and serves the 720p variant
(`PREFERRED_HEIGHT` to change). It accepts only 192.168.x.x and localhost clients (`ALLOW` to change).
You bring the Iranian exit yourself (any HTTP proxy, set `IRAN_PROXY`).

```sh
IRAN_PROXY=http://127.0.0.1:10809 node gateway/server.js   # run it
node gateway/test.js                                        # tests
```

`launchd/` has a macOS LaunchAgent template that keeps it running.

## Install on the TV

1. Install [Tizen Studio](https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/installing-tv-sdk.html)
   with the Samsung TV extension, and create a Samsung certificate profile that includes your TV's DUID.
2. On the TV, turn on Developer Mode (Apps, then type `12345`; on newer firmware, Apps > App Settings,
   then `12345`) and set the host PC IP to your computer.
3. `cp config.example.sh config.local.sh` and fill it in.
4. Start the updated gateway, then run `scripts/tv.sh namava`, `scripts/tv.sh sheyda` or `scripts/tv.sh filimo`.
   All three use the host in `GATEWAY`. Override the other ports with `GATEWAY_SHEYDA` or `GATEWAY_NAMAVA`.
   To build a signed widget without installing it, run `scripts/tv.sh namava --package-only`.

The installer waits for Tizen to confirm installation before it starts the app. If installation
or launch fails, it prints the tool's output and exits with an error.

For Namava, scan the QR code on the sign-in screen or open the address shown there.
For Filimo and Sheyda, enter the TV code at filimo.com/activate or www.sheyda.ir/atv respectively.
For an existing Sheyda installation, update the gateway first, then reinstall Sheyda 0.3.1 or later.
This avoids a permanent redirect the TV may have cached. If the old app opened Sheyda directly,
sign in once more through the gateway.

## Test on the computer first

`node scripts/local.js filimo` (or `sheyda` or `namava`) opens the app in desktop Chrome the way the TV runs it:
the launcher page first, then the site through the gateway at 1920x1080 with a TV user agent and this
checkout's `gateway/tvfix.js`. So remote-control changes can be tried before a gateway deploy or a TV
install. Keys: Esc or Backspace = Back, Space = Play/Pause, `[` = Play, `]` = Pause, `s` = Stop,
`,` = Rewind, `.` = Fast forward; arrows and Enter as on the remote. Back on the site's home shows
"App exited", where the TV would close the app.

Each app keeps its own Chrome profile in `~/.persian-vod-tv-local/`, so you sign in once. A new
Filimo profile copies the TV's login backup from `~/.persian-vod-tv-backup` if there is one; Sheyda's
only with `--seed-login`, since its tokens can rotate and sign the TV out. `--fresh` starts a new
profile; `--gateway-tvfix` uses the gateway's tvfix instead. Chrome's DevTools port (Filimo 9333,
Sheyda 9334, Namava 9335) works with `TV_DEBUG=127.0.0.1:9333 node scripts/tv-cdp.js shot x.png`.

The Tizen TV emulator in Tizen Studio is not an option on Apple Silicon Macs: it is an x86 virtual
machine that needs Intel HAXM.

## Adding a service

Add `apps/<name>/` with a `config.xml` (a new `tizen:application` id) and an `index.html` that opens
the service's TV site. If the service blocks foreign IPs for its API, it needs a gateway route like Filimo's.

## Support This Project

If you find this project useful, consider supporting its development:

- Star this repo
- Report bugs and submit PRs
- [Sponsor on GitHub](https://github.com/sponsors/aliir74) or [Buy me a coffee](https://www.buymeacoffee.com/aliir74)

## License

MIT
