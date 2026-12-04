#!/bin/sh
# Copy the gateway (server.js and tvfix.js) to the machine that runs it (over ssh), restart its
# LaunchAgent and health-check both ports.
# Settings: GATEWAY_SSH (ssh host), GATEWAY_DIR (remote dir), GATEWAY_LABEL (LaunchAgent label),
# GATEWAY (Filimo port), GATEWAY_SHEYDA (optional; default is GATEWAY's host on port 8091).
set -e
cd "$(dirname "$0")/.."
[ -f config.local.sh ] && . ./config.local.sh
HOST="${GATEWAY_SSH:?set GATEWAY_SSH}"; DIR="${GATEWAY_DIR:-persian-vod-tv}"
: "${GATEWAY:?set GATEWAY}"
. scripts/gateways.sh
ssh "$HOST" "mkdir -p $DIR"
scp -q gateway/server.js gateway/tvfix.js "$HOST:$DIR/"
ssh "$HOST" "launchctl kickstart -k gui/\$(id -u)/${GATEWAY_LABEL:-local.persian-vod-tv.gateway}"
sleep 2
# One command per line: set -e ignores a failure inside an && list, so a dead port would pass.
curl -sf -m 10 "$GATEWAY/__health"
echo " filimo gateway up"
curl -sf -m 10 "$GATEWAY_SHEYDA/__health"
echo " sheyda gateway up"
