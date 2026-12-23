# Copy to config.local.sh (gitignored) and fill in.
TIZEN_PROFILE=my-tv            # certificate profile in Tizen Studio that holds your TV's DUID
TV_IP=192.168.0.20             # the TV (Developer Mode on, host PC IP set to this computer)
TV_MAC=aa:bb:cc:dd:ee:ff          # the TV, for Wake-on-LAN in scripts/tv-open.sh (optional; `arp -n $TV_IP`)
GATEWAY=http://192.168.0.10:8090   # the computer running gateway/server.js; reserve its IP in the router
GATEWAY_SSH=my-mac             # ssh host for scripts/deploy-gateway.sh (optional)
GATEWAY_DIR=persian-vod-tv     # remote dir for the gateway (optional)
GATEWAY_SHEYDA=http://192.168.0.10:8091   # optional; default is GATEWAY's host on port 8091
GATEWAY_NAMAVA=http://192.168.0.10:8092   # optional; default is GATEWAY's host on port 8092
GATEWAY_LABEL=local.persian-vod-tv.gateway   # LaunchAgent label on the gateway machine (optional)
