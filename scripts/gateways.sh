# Shared defaults for packaging and deployment. One host serves all three sites.
gateway_host="$(printf %s "$GATEWAY" | sed -E 's#(:[0-9]+)?/?$##')"
GATEWAY_SHEYDA="${GATEWAY_SHEYDA:-$gateway_host:8091}"
GATEWAY_NAMAVA="${GATEWAY_NAMAVA:-$gateway_host:8092}"
