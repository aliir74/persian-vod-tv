# Sourced by scripts/tv.sh and scripts/deploy-gateway.sh: the one place that derives the Sheyda
# gateway address. Default: GATEWAY's host on port 8091 (same process, second port).
GATEWAY_SHEYDA="${GATEWAY_SHEYDA:-$(printf %s "$GATEWAY" | sed -E 's#:[0-9]+/?$##'):8091}"
