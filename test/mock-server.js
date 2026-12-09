#!/usr/bin/env node
// Local stand-in for novahd.cc used by the end-to-end tests. It serves:
//  - the site's real SPA shell markup (module bundle + ad/preload tags), with the
//    built user script injected first, the way webOS WebAppManager injects it,
//  - /api/* responses shaped like the live API (field names taken from the site bundle),
//  - test streams from test/.media (PNG-wrapped HLS like NOVA's, plus progressive files).
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const media = path.join(__dirname, '.media');
const PORT = Number(process.env.PORT || 8123);
const TEST_HOST = 'novahd.test';
const mode = { detail: 'ok', progressive: process.env.PROGRESSIVE || 'mp4', sources: process.env.SOURCES || 'hls' };

// Titles, years and ratings as listed on novahd.cc (Dec 2026); art is generated locally.
const MOVIES = [
  ['Avengers: Doomsday', 2026, 8.2, 'Beloved heroes from three distinct universes are set on a deadly collision course and face an existential threat unlike anything they\u2019ve ever encountered.'],
  ['Project Hail Mary', 2026, 8.6, 'A lone astronaut wakes up on a spacecraft with no memory and must save Earth from an extinction-level threat.'],
  ['The Odyssey', 2026, 8.0, 'After the Trojan War, Odysseus faces gods, monsters and the sea on his long journey home.'],
  ['Spider-Man: Brand New Day', 2026, 8.4, 'Peter Parker tries to rebuild a life nobody remembers.'],
  ['Clayface', 2026, 7.7, 'A disfigured actor seeks revenge on the city that discarded him.'],
  ['The Hunger Games: Sunrise on the Reaping', 2026, 7.6, 'The Second Quarter Quell, told through the eyes of Haymitch Abernathy.'],
  ['Dune: Part Two', 2024, 8.1, 'Paul Atreides unites with the Fremen on a path of revenge.'],
  ['The Shawshank Redemption', 1994, 8.7, 'Two imprisoned men bond over a number of years.'],
  ['The Godfather', 1972, 8.7, 'The aging patriarch of an organized crime dynasty transfers control to his reluctant son.'],
  ['The Dark Knight', 2008, 8.5, 'Batman faces the Joker, a criminal mastermind who wants to plunge Gotham into anarchy.'],
  ['Home Alone', 1990, 7.5, 'An eight-year-old defends his home from burglars after being left behind at Christmas.'],
  ['Street Fighter', 2026, 6.5, 'Fighters from around the world converge on a tournament with a secret.'],
  ['Whalefall', 2026, 7.2, 'A diver is swallowed by a sperm whale and has one hour of oxygen left.'],
  ['Hope', 2026, 7.0, 'A small town is upended by a mysterious arrival.']
].map(function (m, i) {
  return { tmdbId: 1000 + i, type: 'movie', title: m[0], releaseDate: m[1] + '-05-01', voteAverage: m[2], overview: m[3],
    posterPath: '/poster-m' + i + '.svg', backdropPath: '/backdrop-m' + i + '.svg', runtime: 95 + i * 7,
    genres: ['Action', 'Adventure', 'Science Fiction'].slice(0, 1 + (i % 3)), director: 'Jane Director', cast: ['Actor One', 'Actor Two', 'Actor Three'] };
});
const SHOWS = [
  ['Breaking Bad', 2008, 9.0], ['The Pitt', 2025, 8.7], ['Arcane', 2021, 8.7], ['Chernobyl', 2019, 8.7],
  ['Better Call Saul', 2015, 8.7], ['Stranger Things', 2016, 8.5], ['The Office', 2005, 8.6], ['Slow Horses', 2022, 8.1]
].map(function (s, i) {
  return { tmdbId: 2000 + i, type: 'show', title: s[0], firstAirDate: s[1] + '-01-20', voteAverage: s[2],
    overview: 'Series overview for ' + s[0] + '.', posterPath: '/poster-s' + i + '.svg', backdropPath: '/backdrop-s' + i + '.svg' };
});
function showDetail(show) {
  const seasons = [];
  for (let s = 1; s <= 3; s++) {
    const episodes = [];
    for (let e = 1; e <= 6; e++) {
      episodes.push({ episodeNumber: e, title: 'Episode title ' + s + '.' + e, airDate: '2019-0' + s + '-0' + e,
        overview: 'What happens in season ' + s + ', episode ' + e + '.', runtime: 47, stillPath: '/still-' + s + '-' + e + '.svg' });
    }
    seasons.push({ seasonNumber: s, name: 'Season ' + s, episodes: episodes });
  }
  return Object.assign({}, show, { seasons: seasons, genres: ['Drama', 'Crime'] });
}

const PALETTE = ['#3b5bdb', '#c2255c', '#2f9e44', '#e8590c', '#7048e8', '#0c8599', '#d6336c', '#5c940d'];
function svgArt(name, w, h) {
  const all = MOVIES.concat(SHOWS);
  const m = /(m|s)(\d+)/.exec(name);
  const item = m ? (m[1] === 'm' ? MOVIES[+m[2]] : SHOWS[+m[2]]) : null;
  const label = item ? item.title : name.replace(/\W+/g, ' ');
  const c = PALETTE[(m ? +m[2] : name.length) % PALETTE.length];
  const words = label.split(' ');
  const lines = [];
  let cur = '';
  for (const w2 of words) { if ((cur + ' ' + w2).trim().length > 14) { lines.push(cur.trim()); cur = w2; } else cur += ' ' + w2; }
  lines.push(cur.trim());
  const text = lines.map((l, i) => `<text x="50%" y="${62 + i * 9}%" text-anchor="middle" font-family="Arial" font-weight="700" font-size="${w / 11}" fill="#fff">${l.replace(/&/g, '&amp;')}</text>`).join('');
  void all;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c}"/><stop offset="1" stop-color="#0b0f1a"/></linearGradient></defs>
<rect width="100%" height="100%" fill="url(#g)"/><circle cx="${w * 0.75}" cy="${h * 0.25}" r="${w * 0.35}" fill="#fff" opacity="0.08"/>
<polygon points="${w / 2},${h * 0.12} ${w * 0.55},${h * 0.3} ${w * 0.72},${h * 0.35} ${w * 0.55},${h * 0.4} ${w / 2},${h * 0.58} ${w * 0.45},${h * 0.4} ${w * 0.28},${h * 0.35} ${w * 0.45},${h * 0.3}" fill="#fff" opacity="0.2"/>${text}</svg>`;
}

function shell() {
  // Trimmed copy of the live index.html: same CSP-era tags and module bundle.
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <script data-ntv="1" src="/__ntv/userScript.js"></script>
    <meta name="monetag" content="3efea1009e1ddd94d47a0a1c7a5b3379" />
    <title>NOVA - Watch Movies &amp; TV Series Free in HD</title>
    <script src="/prefetch.js"></script>
    <script type="module" crossorigin src="/assets/index-test.js"></script>
    <link rel="modulepreload" crossorigin href="/assets/hls-test.js">
    <link rel="stylesheet" crossorigin href="/assets/index-test.css">
  </head>
  <body>
    <div id="root"></div>
    <script src="/assets/popunder-test.js"></script>
  </body>
</html>`;
}

function json(res, code, body) {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function sendFile(res, file, type, req) {
  if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  const stat = fs.statSync(file);
  const range = req.headers.range;
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    const start = m[1] ? +m[1] : 0, end = m[2] ? +m[2] : stat.size - 1;
    res.writeHead(206, { 'content-type': type, 'content-length': end - start + 1, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${stat.size}` });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { 'content-type': type, 'content-length': stat.size, 'accept-ranges': 'bytes' });
  fs.createReadStream(file).pipe(res);
}

const stats = { siteBundleRequests: 0, popunderRequests: 0, sourcesRequests: 0, visitorHeaders: [], dubRequests: [] };

const server = http.createServer(function (req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const q = url.searchParams;
  if (p === '/__stats') return json(res, 200, stats);
  if (p === '/__set') {
    if (q.get('sources')) mode.sources = q.get('sources');
    if (q.get('progressive')) mode.progressive = q.get('progressive');
    if (q.get('detail')) mode.detail = q.get('detail');
    return json(res, 200, mode);
  }
  if (p === '/__ntv/userScript.js') {
    // Same build as dist/, plus the test hostname (novahd.cc itself cannot be mapped to localhost here).
    const build = require('../scripts/build');
    const config = Object.assign({}, build.loadConfig(), { extraHosts: [TEST_HOST] });
    res.writeHead(200, { 'content-type': 'application/javascript' });
    return res.end(build.buildUserScript(config));
  }
  // Real JPEGs at the requested TMDB size (/jpg/w342/<name>), so memory measurements
  // include realistic image decode costs.
  if (p.startsWith('/jpg/')) {
    const parts = p.split('/');
    const size = /^w\d+$/.test(parts[2]) ? parts[2] : 'w500';
    const wide = /backdrop|still/.test(parts[3] || '');
    const w = Number(size.slice(1));
    const h = Math.round(wide ? w * 9 / 16 : w * 1.5);
    const dir = path.join(media, 'jpg');
    const file = path.join(dir, size + (wide ? '-wide' : '') + '.jpg');
    if (!fs.existsSync(file)) {
      fs.mkdirSync(dir, { recursive: true });
      require('child_process').spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i',
        `testsrc2=size=${w}x${h}:rate=1`, '-frames:v', '1', '-q:v', '4', file], { env: Object.assign({}, process.env, { LD_LIBRARY_PATH: '' }) });
    }
    return sendFile(res, file, 'image/jpeg', req);
  }
  if (p.startsWith('/art/')) {
    const name = p.slice(5);
    const wide = /backdrop|still/.test(name);
    res.writeHead(200, { 'content-type': 'image/svg+xml' });
    return res.end(svgArt(name, wide ? 1280 : 342, wide ? 720 : 513));
  }
  if (p === '/assets/index-test.js' || p === '/assets/popunder-test.js' || p === '/prefetch.js') {
    if (p.indexOf('popunder') >= 0) stats.popunderRequests++; else stats.siteBundleRequests++;
    res.writeHead(200, { 'content-type': 'application/javascript' });
    return res.end('window.__siteBundleRan = (window.__siteBundleRan || 0) + 1; document.title = "SITE BUNDLE RAN";');
  }
  if (p.startsWith('/assets/')) { res.writeHead(200, { 'content-type': 'text/css' }); return res.end('body{background:red !important}'); }
  if (p.startsWith('/media/')) {
    const f = path.join(media, p.slice(7));
    const type = f.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : f.endsWith('.png') ? 'image/png' : f.endsWith('.webm') ? 'video/webm' : f.endsWith('.vtt') ? 'text/vtt' : 'video/mp4';
    return sendFile(res, f, type, req);
  }
  if (p.startsWith('/api/')) {
    if (req.headers['x-nova-visitor']) stats.visitorHeaders.push(req.headers['x-nova-visitor']);
    const sort = q.get('sort');
    const sorted = function (list) {
      const l = list.slice();
      if (sort === 'voteAverage') l.sort((a, b) => b.voteAverage - a.voteAverage);
      if (sort === 'releaseDate') l.sort((a, b) => String(b.releaseDate || b.firstAirDate).localeCompare(String(a.releaseDate || a.firstAirDate)));
      return l;
    };
    if (p === '/api/config') return json(res, 200, { security: { turnstileSitekey: '', anonTurnstile: 'off' }, defaultLanguage: 'en-US' });
    if (p === '/api/trending') return json(res, 200, { results: [MOVIES[0], SHOWS[0], MOVIES[1], MOVIES[2], SHOWS[1], MOVIES[3], SHOWS[2], MOVIES[4], MOVIES[5], SHOWS[3]] });
    if (p === '/api/movies') return json(res, 200, { results: sorted(MOVIES).slice(0, Number(q.get('limit')) || 20), totalPages: q.get('page') ? 8 : 1 });
    if (p === '/api/shows') return json(res, 200, { results: sorted(SHOWS), totalPages: 1 });
    let m = /^\/api\/(movies|shows)\/(\d+)$/.exec(p);
    // Failure shapes seen on live sites: SPA shell instead of JSON, server errors, odd field types.
    if (m && mode.detail === 'html') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><html><body><div id="app"></div></body></html>'); }
    if (m && mode.detail === 'fail500') return json(res, 500, { error: 'upstream' });
    if (m && mode.detail === 'odd') {
      const base = (m[1] === 'movies' ? MOVIES : SHOWS).find((x) => x.tmdbId === +m[2]);
      return json(res, 200, { result: Object.assign({}, base, { genres: 'Drama, Thriller', cast: 'Someone Famous', director: { name: 'A Director' }, runtime: null, seasons: m[1] === 'shows' ? {} : undefined }) });
    }
    m = /^\/api\/movies\/(\d+)$/.exec(p);
    if (m) { const it = MOVIES.find((x) => x.tmdbId === +m[1]); return it ? json(res, 200, it) : json(res, 404, {}); }
    m = /^\/api\/shows\/(\d+)$/.exec(p);
    if (m) { const it = SHOWS.find((x) => x.tmdbId === +m[1]); return it ? json(res, 200, showDetail(it)) : json(res, 404, {}); }
    if (p === '/api/recommendations') return json(res, 200, { results: MOVIES.slice(6, 14) });
    if (p === '/api/search') {
      const term = (q.get('search') || '').toLowerCase();
      const hits = MOVIES.concat(SHOWS).filter((x) => x.title.toLowerCase().indexOf(term) >= 0);
      return json(res, 200, { results: hits, totalPages: 1, totalCount: hits.length });
    }
    if (p === '/api/sources') {
      stats.sourcesRequests++;
      const hls = { url: '/media/hls/index.m3u8', type: 'hls', name: 'Falcon', provider: 'falcon' };
      const prog = mode.progressive === 'webm'
        ? { url: '/media/clip.webm', type: 'mp4', name: 'Wolf', provider: 'wolf' }
        : { url: '/media/clip.mp4', type: 'mp4', name: 'Wolf', provider: 'wolf' };
      const broken = { url: '/media/missing.mp4', type: 'mp4', name: 'Broken', provider: 'falcon' };
      const subtitles = [{ url: '/media/subs.vtt', label: 'English', lang: 'en' }];
      const order = mode.sources;
      const progAs = (name, provider, language, tag) => Object.assign({}, prog, { url: prog.url + '?' + tag, name, provider, language });
      // Language-tagged servers in the order the live API tends to return them: regional dubs first.
      if (order === 'dubs') {
        return json(res, 200, {
          sources: [
            progAs('Wolf', 'wolf', 'Hindi', 'hi'),
            progAs('Viper', 'viper', 'Tamil', 'ta'),
            Object.assign({}, broken, { language: 'English' }),
            { url: '/media/hls/index.m3u8?en', type: 'hls', name: 'Hydra', provider: 'hydra', language: 'English' }
          ],
          deferredAudio: [{ ref: 'es1', language: 'Spanish', provider: 'nova', name: 'Spanish' }],
          subtitles
        });
      }
      if (order === 'dubonly') {
        return json(res, 200, { sources: [progAs('Wolf', 'wolf', 'Hindi', 'hi')], deferredAudio: [{ ref: 'en1', language: 'English', provider: 'nova' }], subtitles });
      }
      if (order === 'multiaudio') return json(res, 200, { sources: [{ url: '/media/multi/master.m3u8', type: 'hls', name: 'Falcon', provider: 'falcon' }], subtitles });
      const list = order === 'hls' ? [hls] : order === 'failover' ? [broken, prog] : order === 'hlsfirst' ? [hls, prog] : [prog, hls];
      return json(res, 200, { sources: list, subtitles });
    }
    if (p === '/api/sources/dub') {
      stats.dubRequests.push(q.get('ref'));
      const lang = { es1: 'Spanish', en1: 'English' }[q.get('ref')];
      if (!lang) return json(res, 404, { error: 'none' });
      const file = mode.progressive === 'webm' ? '/media/clip.webm' : '/media/clip.mp4';
      return json(res, 200, { sources: [{ url: file + '?dub=' + q.get('ref'), type: 'mp4', name: 'Nova dub', provider: 'nova', language: lang }] });
    }
    return json(res, 404, { error: 'not found' });
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(shell());
});

if (!fs.existsSync(path.join(media, 'subs.vtt')) && fs.existsSync(media)) {
  fs.writeFileSync(path.join(media, 'subs.vtt'), 'WEBVTT\n\n00:00:00.500 --> 00:00:20.000\nSubtitles render on Chromium 53 too\n');
}

server.listen(PORT, function () { console.log('mock novahd on :' + PORT); });
module.exports = server;
module.exports.TEST_HOST = TEST_HOST;
