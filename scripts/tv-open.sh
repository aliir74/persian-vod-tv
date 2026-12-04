#!/bin/sh
# Open an app on the TV with the web inspector attached, with nobody at the TV.
# Usage: scripts/tv-open.sh <app>        e.g. scripts/tv-open.sh sheyda
# Then: node scripts/tv-cdp.js eval|key|shot ...   (inspector at $TV_IP:7011, or the TV_DEBUG it prints)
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
# The TV keeps the inspector marking (setRWIAppID), and every later launch of the marked app from
# the home screen shows the "Fast RWI ... click OK" box (seen 2026-12-03). The marking can only be
# moved to another installed web app, so it is parked on apps/rwi-park whenever this script exits,
# success or failure; an open inspector session keeps working. Install it once: scripts/tv.sh rwi-park
PARK="$(sed -n 's/.*tizen:application id="\([^"]*\)".*/\1/p' apps/rwi-park/config.xml)"
OPENED=""
park() {
  # A failed open leaves the app held behind the box: close it.
  [ -n "$OPENED" ] || "$SDB" -s "$TV:26101" shell 0 was_kill "$APP_ID" >/dev/null 2>&1 || true
  "$SDB" -s "$TV:26101" shell 0 setRWIAppID "$PARK" >/dev/null 2>&1 || echo "warning: could not park the inspector marking; install apps/rwi-park"
}

# The inspector normally listens on 7011; a stuck debug process can hold it and push the new one to
# 7012 or 7013. Ports already answering before the launch belong to such leftovers and are skipped.
PORTS="7011 7012 7013"
up() { for p in $PORTS; do curl -s -m 1 "http://$TV:$p/json" >/dev/null 2>&1 && return 0; done; return 1; }
i=0; while up; do i=$((i+1)); [ $i -gt 10 ] && break; sleep 1; done # closed apps let go of their port
STALE=""; for p in $PORTS; do curl -s -m 1 "http://$TV:$p/json" >/dev/null 2>&1 && STALE="$STALE $p"; done
inspector() {
  for p in $PORTS; do
    case " $STALE " in *" $p "*) continue ;; esac
    curl -s -m 1 "http://$TV:$p/json" 2>/dev/null | grep -q "$1" && { echo "$p"; return 0; }
  done
  return 1
}
"$SDB" -s "$TV:26101" shell 0 setRWIAppID "$APP_ID" >/dev/null
trap park EXIT
"$SDB" -s "$TV:26101" shell 0 execute "$APP_ID" | tail -1

i=0; until PORT="$(inspector about:blank)"; do
  i=$((i+1)); [ $i -gt 20 ] && { echo "inspector did not come up on $TV (ports $PORTS, stale:${STALE:- none})"; exit 1; }; sleep 1
done
export TV_DEBUG="$TV:$PORT"
node scripts/tv-cdp.js navigate file:///index.html >/dev/null

i=0; until curl -s -m 2 "http://$TV_DEBUG/json" | grep -q '"url": "http'; do
  i=$((i+1)); [ $i -gt 30 ] && { echo "app did not reach the gateway (is it running?)"; exit 1; }; sleep 1
done
OPENED=1
[ "$PORT" = 7011 ] || echo "TV_DEBUG=$TV_DEBUG"
echo "open: $(curl -s -m 2 "http://$TV_DEBUG/json" | sed -n 's/.*"url": "\(http[^"]*\)".*/\1/p' | head -1)"
