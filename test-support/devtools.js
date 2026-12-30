// A stand-in for the DevTools server of Chrome or of the TV, on 127.0.0.1 only. It records every
// command and answers with `reply`. Run as a program it is a fake Chrome: it takes Chrome's own
// port argument and closes its window once the app page has been opened.
'use strict';
const http = require('node:http');
const { WebSocketServer } = require('ws');
const { listen, portOf } = require('./run');

/** @typedef {{ id: number, method: string, params: Record<string, unknown> }} Command */
/** @typedef {{ result?: unknown, error?: { message: string } } | null} Answer null: never answer */
/** @typedef {{ type?: string, url: string, webSocketDebuggerUrl?: string }} Tab */

/** @param {{ port?: number, tabs?: Tab[], reply?: (command: Command) => Answer }} [options] */
async function devtools({ port = 0, tabs, reply = () => ({ result: {} }) } = {}) {
  /** @type {Command[]} */
  const commands = [];
  /** @type {Set<() => void>} */
  const watchers = new Set();
  const server = http.createServer((req, res) => {
    const page = { type: 'page', url: 'about:blank', webSocketDebuggerUrl: `ws://127.0.0.1:${portOf(server)}/page` };
    res.end(JSON.stringify(req.url === '/json' ? tabs || [page] : {}));
  });
  const sockets = new WebSocketServer({ server });
  sockets.on('connection', (ws) => {
    ws.on('message', (data) => {
      /** @type {Command} */
      const command = JSON.parse(String(data));
      commands.push(command);
      const answer = reply(command);
      if (answer) ws.send(JSON.stringify({ id: command.id, ...answer }));
      for (const check of watchers) check();
    });
  });
  await listen(server, port);

  /** @param {object} message */
  const send = (message) => sockets.clients.forEach((ws) => ws.send(JSON.stringify(message)));
  // The first command that matches, now or later.
  /** @param {(command: Command) => boolean} match @returns {Promise<Command>} */
  const command = (match) =>
    new Promise((resolve) => {
      const check = () => {
        const found = commands.find(match);
        if (found) resolve(found);
      };
      watchers.add(check);
      check();
    });
  const hangUp = () => sockets.clients.forEach((ws) => ws.close());
  const close = () => {
    sockets.clients.forEach((ws) => ws.terminate());
    server.closeAllConnections();
    server.close();
  };
  return { port: portOf(server), commands, send, command, hangUp, close };
}

module.exports = { devtools };

if (require.main === module) {
  const port = Number((process.argv.join(' ').match(/--remote-debugging-port=(\d+)/) || [])[1]);
  setInterval(() => {}, 1000); // stays open like a real window
  devtools({ port }).then(async (chrome) => {
    await chrome.command((c) => c.method === 'Page.navigate');
    chrome.hangUp();
    setTimeout(() => process.exit(0), 200);
  });
}
