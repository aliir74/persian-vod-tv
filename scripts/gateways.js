'use strict';

// Keep these defaults in sync with scripts/gateways.sh.
function gatewayFor(app, gateway, gatewaySheyda, gatewayNamava) {
  const host = gateway.replace(/(?::[0-9]+)?\/?$/, '');
  if (app === 'sheyda') return gatewaySheyda || host + ':8091';
  if (app === 'namava') return gatewayNamava || host + ':8092';
  if (app === 'filimo') return gateway;
  throw new Error('unknown site: ' + app);
}

module.exports = { gatewayFor };
