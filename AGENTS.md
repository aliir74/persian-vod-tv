# Agent rules for persian-vod-tv

## Testing
- Test every app or `gateway/tvfix.js` change on the Mac first with `node scripts/local.js <filimo|sheyda>` (README, "Test on the computer first"). Install on the TV only after it works there.
- Drive that window through its DevTools port: `TV_DEBUG=127.0.0.1:9333 node scripts/tv-cdp.js` (Filimo; Sheyda is 9334).
- Do not set up the Tizen TV emulator. It is x86 only and needs Intel HAXM, so it cannot run on Apple Silicon Macs.
- The TV is still the final check for video playback and for TV-only behavior. Use `scripts/tv-open.sh` for it.
