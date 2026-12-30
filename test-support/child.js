// Loaded with `node -r` into every script the tests start. SIGTERM exits normally, so the child
// still writes its coverage. TEST_SPEED=100 makes its timers and clock run 100 times faster.
'use strict';
process.on('SIGTERM', () => process.exit(0));

// TEST_NO_SPAWN=1 prints the program a script would start, and starts nothing.
if (process.env.TEST_NO_SPAWN) {
  Object.assign(require('node:child_process'), {
    spawn: (/** @type {string} */ command) => {
      console.log('spawn', command);
      return { unref() {} };
    },
  });
}

const speed = Number(process.env.TEST_SPEED || 1);
if (speed !== 1) {
  const realNow = Date.now;
  Date.now = () => realNow() * speed;
  globalThis.setTimeout = new Proxy(globalThis.setTimeout, {
    /** @param {unknown} self @param {[fn: () => void, ms?: number, ...rest: unknown[]]} args */
    apply(target, self, args) {
      const [fn, ms = 0, ...rest] = args;
      // Node's own fetch passes extra arguments; its timers keep their real length.
      return Reflect.apply(target, self, [fn, rest.length ? ms : ms / speed, ...rest]);
    },
  });
}
