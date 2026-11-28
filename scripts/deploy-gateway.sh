#!/bin/sh
# Copy the gateway to the machine that runs it (over ssh) and restart its LaunchAgent.
# Settings: GATEWAY_SSH (ssh host), GATEWAY_DIR (remote dir, default gateway), GATEWAY.
set -e
cd "$(dirname "$0")/.."
[ -f config.local.sh ] && . ./config.local.sh
HOST="${GATEWAY_SSH:?set GATEWAY_SSH}"; DIR="${GATEWAY_DIR:-persian-vod-tv}"
ssh "$HOST" "mkdir -p $DIR"
scp -q gateway/server.js "$HOST:$DIR/server.js"
ssh "$HOST" 'launchctl kickstart -k gui/$(id -u)/local.persian-vod-tv.gateway'
sleep 2
curl -sf -m 10 "${GATEWAY:?set GATEWAY}/__health" && echo " gateway up"
