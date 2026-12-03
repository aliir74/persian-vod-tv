#!/bin/sh
# Open an app on the TV with the web inspector attached, with nobody at the TV.
# Usage: scripts/tv-open.sh <app>        e.g. scripts/tv-open.sh sheyda
# Then: node scripts/tv-cdp.js eval|key|shot ...   (inspector at $TV_IP:7011)
#
# Why this works: `setRWIAppID` + a plain launch starts the app with the remote web inspector on
# port 7011, but the TV shows a native "Fast RWI ... click OK" box and holds the page on
# about:blank. Navigating that page to file:///index.html from the inspector starts the real load
# and removes the box (checked on the TV, 2026-12-02). `sdb shell 0 debug` shows the same box and
# blocks, so it is not used.
# Settings (env or config.local.sh): TV_IP, TV_MAC (for Wake-on-LAN, optional).
set -e
cd "$(dirname "$0")/.."
[ -f config.local.sh ] && . ./config.local.sh
APP="${1:?usage: scripts/tv-open.sh <app>}"
[ -d "apps/$APP" ] || { echo "no such app: apps/$APP"; exit 1; }
TV="${TV_IP:?set TV_IP}"
SDB="${SDB:-$HOME/tizen-studio/tools/sdb}"
APP_ID="$(sed -n 's/.*tizen:application id="\([^"]*\)".*/\1/p' "apps/$APP/config.xml")"

# Wake the TV if sdb does not answer (Wake-on-LAN needs TV_MAC, e.g. from `arp -n $TV_IP`).
if ! nc -z -G 2 "$TV" 26101 2>/dev/null; then
  [ -n "$TV_MAC" ] || { echo "TV is off and TV_MAC is not set"; exit 1; }
  node -e '
    const d = require("dgram").createSocket("udp4"); const mac = Buffer.from(process.argv[1].replace(/:/g, ""), "hex");
    const p = Buffer.concat([Buffer.alloc(6, 0xff), ...Array(16).fill(mac)]); let n = 0;
    d.bind(() => { d.setBroadcast(true); const s = () => d.send(p, 9, process.argv[2], () => { if (++n < 5) setTimeout(s, 200); else d.close(); }); s(); });
  ' "$TV_MAC" "$(echo "$TV" | sed 's/\.[0-9]*$/.255/')"
  i=0; until nc -z -G 2 "$TV" 26101 2>/dev/null; do i=$((i+1)); [ $i -gt 30 ] && { echo "TV did not wake"; exit 1; }; sleep 2; done
  sleep 5
fi

"$SDB" connect "$TV:26101" >/dev/null
# Close every app of this repo: one still running keeps the inspector port for itself.
for c in apps/*/config.xml; do
  id="$(sed -n 's/.*tizen:application id="\([^"]*\)".*/\1/p' "$c")"
  "$SDB" -s "$TV:26101" shell 0 was_kill "$id" >/dev/null 2>&1 || true
done
i=0; while curl -s -m 1 "http://$TV:7011/json" >/dev/null 2>&1; do i=$((i+1)); [ $i -gt 10 ] && break; sleep 1; done
"$SDB" -s "$TV:26101" shell 0 setRWIAppID "$APP_ID" >/dev/null
"$SDB" -s "$TV:26101" shell 0 execute "$APP_ID" | tail -1

i=0; until curl -s -m 2 "http://$TV:7011/json" | grep -q about:blank; do
  i=$((i+1)); [ $i -gt 20 ] && { echo "inspector did not come up on $TV:7011"; exit 1; }; sleep 1
done
node scripts/tv-cdp.js navigate file:///index.html >/dev/null

i=0; until curl -s -m 2 "http://$TV:7011/json" | grep -q '"url": "http'; do
  i=$((i+1)); [ $i -gt 30 ] && { echo "app did not reach the gateway (is it running?)"; exit 1; }; sleep 1
done
echo "open: $(curl -s -m 2 "http://$TV:7011/json" | sed -n 's/.*"url": "\(http[^"]*\)".*/\1/p' | head -1)"
