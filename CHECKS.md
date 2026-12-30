# Repository checks

Use Node 26. Run `bash .github/check.sh` from the repository root. The same command runs on pull requests and pushes to main. `npm test` runs only the tests.

- **Format and lint:** Prettier and oxlint. An oxlint warning fails the check.
- **Types:** strict TypeScript over every JavaScript file, tests included, through JSDoc. `type-coverage --strict` must be 100%: no named value may have the type `any`. It cannot see an `any` that is never named, and it does not count JSDoc casts. Casts remain where the DOM types are too wide, for JSON from the sites, the TV, Chrome and the gateway (its fields are typed but not validated), and for the partial fakes in tests.
- **Lint exceptions:** `gateway/tvfix.js` and `apps/launcher.js` are ES5, so unused `catch` names and regex prefix tests are allowed there. The debug channel's `eval` has the only inline exception.
- **Tests:** 100% of lines, branches and functions in `apps`, `gateway` and `scripts`. Files that no test loads count as 0%. The tests and `test-support` are not measured. Node's coverage has no separate statement figure. Each test file runs once.
- **Shell scripts:** `sh -n` checks the syntax of all of them. `scripts/tv.test.js` runs `tv.sh`, and the start of `tv-open.sh`, with fake Tizen tools.

The tests are offline. Vendors, the Iranian exit, the TV and Chrome are local servers in `test-support`, the home folder is temporary, and `config.local.sh` is never read. The TLS certificate is made with `openssl` on each run.

Not checked: a real TV or browser, screen layout (jsdom has none, so tests set each element's box), the live sites, `deploy-gateway.sh`, waking the TV and the inspector steps of `tv-open.sh`, and signing the Tizen packages.
