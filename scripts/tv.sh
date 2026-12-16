#!/bin/sh
# Package an app, sign it with your Samsung certificate profile and install it on the TV.
# Usage: scripts/tv.sh <app> [<tv-ip>|--package-only]     e.g. scripts/tv.sh filimo 192.168.0.20
# Settings come from env or config.local.sh (see config.example.sh): TIZEN_PROFILE, GATEWAY, TV_IP,
# GATEWAY_SHEYDA (optional; default is GATEWAY's host on port 8091). Both apps open their site
# through the gateway: filimo uses GATEWAY, sheyda uses GATEWAY_SHEYDA.
set -e
cd "$(dirname "$0")/.."
[ -f config.local.sh ] && . ./config.local.sh
APP="${1:?usage: scripts/tv.sh <app> [<tv-ip>|--package-only]}"
[ -d "apps/$APP" ] || { echo "no such app: apps/$APP"; exit 1; }
TIZEN="${TIZEN:-$HOME/tizen-studio/tools/ide/bin/tizen}"
SDB="${SDB:-$HOME/tizen-studio/tools/sdb}"
PROFILE="${TIZEN_PROFILE:?set TIZEN_PROFILE (your certificate profile name in Tizen Studio)}"
OUT="$(mktemp -d)"
cp -R "apps/$APP" "$OUT/app"
cp apps/launcher.js "$OUT/app/"
if grep -q __GATEWAY__ "$OUT/app/index.html"; then
  : "${GATEWAY:?set GATEWAY, e.g. http://192.168.0.10:8090 (the computer running gateway/server.js)}"
  . scripts/gateways.sh
  GW="$GATEWAY"
  [ "$APP" = sheyda ] && GW="$GATEWAY_SHEYDA"
  sed -i.bak "s#__GATEWAY__#$GW#g" "$OUT/app/index.html" && rm "$OUT/app/index.html.bak"
fi
"$TIZEN" package -t wgt -s "$PROFILE" -- "$OUT/app" -o "$OUT" >/dev/null
mv "$OUT"/*.wgt "$OUT/$APP.wgt"
echo "wgt: $OUT/$APP.wgt"
[ "$2" = "--package-only" ] && exit 0
TV="${2:-${TV_IP:?pass the TV IP or set TV_IP}}"
APP_ID="$(sed -n 's/.*tizen:application id="\([^"]*\)".*/\1/p' "apps/$APP/config.xml")"
"$SDB" connect "$TV:26101" >/dev/null
. scripts/tv-commands.sh
tv_check_output '^[[:space:]]*(Tizen application is successfully installed|Installed the package: Id\(.+\)|install completed)[.[:space:]]*$' \
  "$TIZEN" install -n "$OUT/$APP.wgt" -s "$TV:26101"
tv_launch
