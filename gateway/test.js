// node gateway/test.js
'use strict';
const assert = require('assert');
const { reorderMaster, preferHls, rewriteText, unrewrite } = require('./server');

const master = [
  '#EXTM3U', '#360p', '#EXT-X-STREAM-INF:BANDWIDTH=461101,RESOLUTION=640x360,NAME=360p', 'https://s/360.m3u8',
  '#144p', '#EXT-X-STREAM-INF:BANDWIDTH=110854,RESOLUTION=264x148,NAME=144p', 'https://s/144.m3u8',
  '#720p', '#EXT-X-STREAM-INF:BANDWIDTH=1537891,RESOLUTION=1280x720,NAME=720p', 'https://s/720.m3u8',
  '#1080p', '#EXT-X-STREAM-INF:BANDWIDTH=3758577,RESOLUTION=1920x1080,NAME=1080p', 'https://s/1080.m3u8', '',
].join('\n');
const uris = reorderMaster(master).split('\n').filter((l) => l.startsWith('https://'));
assert.deepStrictEqual(uris, ['https://s/720.m3u8'], 'only the 720p variant is served');
const no720 = master.replace(/#720p\n[^\n]+\n[^\n]+\n/, '');
assert.deepStrictEqual(reorderMaster(no720).split('\n').filter((l) => l.startsWith('https://')),
  ['https://s/1080.m3u8', 'https://s/360.m3u8', 'https://s/144.m3u8'], 'no 720p: keep all, high to low');
assert.ok(reorderMaster(master).startsWith('#EXTM3U\n'));
assert.strictEqual(reorderMaster('#EXTM3U\n#EXTINF:6,\nseg1.ts\n'), '#EXTM3U\n#EXTINF:6,\nseg1.ts\n', 'media playlists untouched');

const hls = { src: 'http://gw/__w/external/sb/v1/m3u8/x.m3u8', type: 'application/vnd.apple.mpegurl', label: 'auto' };
const mp4 = { src: 'https://stream1.asset.filimo.com/a-360p.mp4', type: 'video/mp4', label: '360p', default: true };
const pseudo = { stream: [{ src: 'https://stream11.asset.filimo.com/a-720p.mp4', type: 'video/mp4', label: '720p' }] };
for (const [name, wrap] of [['flat (TV app)', (a) => ({ data: a })], ['JSON:API', (a) => ({ data: { attributes: a } })]]) {
  const out = JSON.parse(preferHls(JSON.stringify(wrap({ movie_src: [[hls, mp4]], moviePseudo: pseudo }))));
  const a = out.data.attributes || out.data;
  assert.deepStrictEqual(a.movie_src.flat().map((s) => s.src), [hls.src], `${name}: movie_src HLS only`);
  assert.strictEqual(a.moviePseudo.stream.length, 1, `${name}: one pseudo stream`);
  assert.strictEqual(a.moviePseudo.stream[0].src, hls.src, `${name}: pseudo stream is HLS`);
  assert.strictEqual(a.moviePseudo.stream[0].label, '720p', `${name}: labelled 720p so the player picks it`);
}
assert.strictEqual(preferHls('not json'), 'not json');

const o = 'http://192.168.0.10:8090';
assert.strictEqual(rewriteText('"https://www.filimo.com/api/x"', o), `"${o}/__w/api/x"`);
assert.strictEqual(rewriteText('https://filimo.com/activate', o), 'https://filimo.com/activate', 'phone links keep the real host');
assert.strictEqual(rewriteText('https://stream1.asset.filimo.com/v.ts', o), 'https://stream1.asset.filimo.com/v.ts', 'CDN untouched');
assert.strictEqual(unrewrite(`/sso?return=${encodeURIComponent(o + '/fa/signin')}`, o), `/sso?return=${encodeURIComponent('https://tv.filimo.com/fa/signin')}`);
console.log('gateway tests: ok');
