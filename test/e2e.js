#!/usr/bin/env node
// End-to-end test in desktop Chrome against the local NOVA stand-in (test/mock-server.js).
// Remote keys are sent as trusted key events with webOS key codes (BACK = 461, etc.).
//   CHROME_PATH=/usr/bin/google-chrome node test/e2e.js [--video <dir>] [--shots <dir>]
'use strict';
const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');
const { chromium } = require('playwright-core');

const root = path.join(__dirname, '..');
const PORT = 8123;
process.env.PORT = String(PORT);

function arg(name) { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; }
const videoDir = arg('--video');
const shotsDir = arg('--shots');

const CHROME = process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/usr/local/bin/google-chrome', '/usr/bin/chromium'].find((p) => fs.existsSync(p));
const KEYS = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, BACK: 461, GREEN: 404, RED: 403, BLUE: 406, PLAY: 415, PAUSE: 19 };
const LABEL = { 37: '\u25C0', 38: '\u25B2', 39: '\u25B6', 40: '\u25BC', 13: 'OK', 461: 'BACK', 404: 'GREEN', 403: 'RED', 406: 'BLUE', 415: 'PLAY', 19: 'PAUSE' };

let passed = 0;
function ok(cond, msg) {
  if (!cond) throw new Error('Assertion failed: ' + msg);
  passed++;
  console.log('  \u2713 ' + msg);
}

async function main() {
  const media = spawnSync('bash', [path.join(__dirname, 'make-media.sh')], { stdio: 'inherit' });
  if (media.status !== 0) throw new Error('could not generate test media');
  if (!fs.existsSync(path.join(root, 'dist/webOSUserScripts/userScript.js'))) throw new Error('run npm run build first');
  const server = require('./mock-server');

  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: !process.env.HEADED,
    args: [`--host-resolver-rules=MAP novahd.test 127.0.0.1:${PORT}`, '--autoplay-policy=no-user-gesture-required', '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights,HttpsUpgrades'] 
  });
  const ctxOpts = { viewport: { width: 1920, height: 1080 } };
  if (videoDir) ctxOpts.recordVideo = { dir: videoDir, size: { width: 1920, height: 1080 } };
  const context = await browser.newContext(ctxOpts);
  await context.route('https://image.tmdb.org/**', (route) => {
    const name = route.request().url().split('/').pop();
    route.fulfill({ status: 302, headers: { location: `http://novahd.test/art/${name}` } });
  });
  // Key/cursor HUD for recordings; lives on <html> because the app replaces <body>.
  await context.addInitScript(() => {
    window.__closed = false;
    window.close = function () { window.__closed = true; };
    function hud() {
      let h = document.getElementById('__hud');
      if (!h) {
        h = document.createElement('div');
        h.id = '__hud';
        h.style.cssText = 'position:fixed;right:40px;top:40px;z-index:2147483647;font:700 28px Arial;color:#07090f;background:#ffd43b;padding:10px 22px;border-radius:12px;opacity:0;transition:opacity .2s;pointer-events:none';
        document.documentElement.appendChild(h);
      }
      return h;
    }
    window.__showKey = function (label) {
      const h = hud();
      h.textContent = 'Remote: ' + label;
      h.style.opacity = '1';
      clearTimeout(window.__hudT);
      window.__hudT = setTimeout(() => { h.style.opacity = '0'; }, 700);
    };
    window.addEventListener('mousemove', (e) => {
      let c = document.getElementById('__cursor');
      if (!c) {
        c = document.createElement('div');
        c.id = '__cursor';
        c.style.cssText = 'position:fixed;z-index:2147483647;width:26px;height:26px;margin:-4px 0 0 -4px;border-radius:50% 50% 50% 0;background:#ff4d6d;border:3px solid #fff;transform:rotate(-45deg);pointer-events:none';
        document.documentElement.appendChild(c);
      }
      c.style.left = e.clientX + 'px';
      c.style.top = e.clientY + 'px';
    }, true);
  });

  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const cdp = await context.newCDPSession(page);

  async function press(code, wait) {
    await page.evaluate((l) => window.__showKey && window.__showKey(l), LABEL[code] || String(code)).catch(() => {});
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: code, nativeVirtualKeyCode: code });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: code, nativeVirtualKeyCode: code });
    await page.waitForTimeout(wait == null ? 350 : wait);
  }
  const focused = () => page.evaluate(() => {
    const f = document.querySelector('.is-focused');
    return f ? { cls: f.className, text: (f.textContent || '').trim().slice(0, 80) } : null;
  });
  const setMode = (q) => page.evaluate((qs) => fetch('/__set?' + qs).then((r) => r.json()), q);
  const shot = async (name) => { if (shotsDir) { fs.mkdirSync(shotsDir, { recursive: true }); await page.screenshot({ path: path.join(shotsDir, name) }); } };

  console.log('Takeover');
  await page.goto('http://novahd.test/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.ntv-row .ntv-card', { timeout: 15000 });
  await page.waitForTimeout(1200);
  ok(await page.evaluate(() => !window.__siteBundleRan), 'site bundle and pop-under scripts never execute');
  ok(await page.title() === 'NOVA', 'document is replaced by the TV UI');
  ok(await page.evaluate(() => getComputedStyle(document.body).backgroundColor !== 'rgb(255, 0, 0)'), 'site stylesheet removed');
  ok((await page.$$('.ntv-row')).length >= 4, 'home shows trending + catalogue rows');
  ok(await page.evaluate(() => window.open('https://ads.example') === null), 'window.open pop-ups are blocked');
  const vid = await page.evaluate(() => localStorage.getItem('nova_vid'));
  const stats = await (await fetch(`http://127.0.0.1:${PORT}/__stats`)).json();
  ok(vid && stats.visitorHeaders.indexOf(vid) >= 0, 'API calls carry the x-nova-visitor id');

  console.log('D-pad navigation');
  ok(/ntv-tab/.test((await focused()).cls), 'initial focus on the Home tab');
  await press(KEYS.DOWN);
  ok(/Play/.test((await focused()).text), 'DOWN moves to the hero Play button');
  await press(KEYS.DOWN);
  let f = await focused();
  ok(/ntv-card/.test(f.cls) && /Avengers/.test(f.text), 'DOWN reaches the first Trending card');
  await press(KEYS.RIGHT);
  await press(KEYS.RIGHT);
  f = await focused();
  ok(/Project Hail Mary/.test(f.text), 'RIGHT x2 moves along the row');
  await press(KEYS.DOWN);
  f = await focused();
  ok(/ntv-card/.test(f.cls) && !/Project Hail Mary/.test(f.text), 'DOWN moves to the next row');
  await press(KEYS.UP);
  ok(/Project Hail Mary/.test((await focused()).text), 'UP returns to the remembered card in the row above');
  await shot('01-home.png');

  console.log('Detail + BACK');
  await press(KEYS.ENTER, 900);
  ok(await page.$eval('.ntv-detail-title', (e) => e.textContent) === 'Project Hail Mary', 'OK opens the title page');
  ok(/Play/.test((await focused()).text), 'Play button is focused on the title page');
  await press(KEYS.BACK, 600);
  ok(!(await page.$('.ntv-detail')), 'BACK closes the title page');
  ok(/Project Hail Mary/.test((await focused()).text), 'focus restored to the card after BACK');

  console.log('OK delivery quirks on webOS');
  const detailTitle = () => page.evaluate(() => { const t = document.querySelector('.ntv-detail-title'); return t ? t.textContent : null; });
  const closeDetail = async () => { await press(KEYS.BACK, 600); return !(await page.$('.ntv-detail')); };
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await page.waitForTimeout(900);
  ok(await detailTitle() === 'Project Hail Mary', 'OK delivered only as keyup (no keydown) opens the title');
  ok(await closeDetail(), 'BACK closes it again');

  // OK in Magic Remote pointer mode: a click at the (hidden) cursor position, here empty space.
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 1880, y: 1060, button: 'left', clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 1880, y: 1060, button: 'left', clickCount: 1 });
  await page.waitForTimeout(900);
  ok(await detailTitle() === 'Project Hail Mary', 'OK arriving as a click on empty space opens the focused card');
  ok(await closeDetail(), 'BACK closes it again');

  await page.evaluate(() => { document.querySelector('.ntv-main').appendChild(Object.assign(document.createElement('input'), { className: 'stray' })).focus(); });
  await press(KEYS.ENTER, 900);
  ok(await detailTitle() === 'Project Hail Mary', 'OK still opens the card when a stray input holds DOM focus');
  ok(await closeDetail(), 'BACK closes it again');
  await page.evaluate(() => { const s = document.querySelector('input.stray'); s.parentNode.removeChild(s); });

  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(90);
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, autoRepeat: true });
  }
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await page.waitForTimeout(900);
  ok(await page.evaluate(() => document.querySelectorAll('.ntv-detail').length) === 1, 'holding OK opens one title page, not several');
  ok(await closeDetail(), 'one BACK returns home');
  await press(KEYS.ENTER, 900);
  ok(await detailTitle() === 'Project Hail Mary', 'next OK press after a hold still works');
  ok(await closeDetail(), 'BACK closes it again');

  console.log('Failures are visible');
  await setMode('detail=html');
  await press(KEYS.ENTER, 1200);
  ok(await detailTitle() === 'Project Hail Mary', 'title page opens from card data even if the detail API fails');
  ok(await page.evaluate(() => /web page instead of data/.test(document.querySelector('.ntv-detail .ntv-error').textContent)), 'HTML-instead-of-JSON shows an error panel');
  ok(await page.evaluate(() => /Could not load details/.test(document.getElementById('ntv-toast').textContent)), '...and a toast');
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: 405, nativeVirtualKeyCode: 405 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: 405, nativeVirtualKeyCode: 405 });
  await page.waitForTimeout(400);
  const dbgText = await page.evaluate(() => { const d = document.getElementById('ntv-debug'); return d ? d.textContent : ''; });
  ok(/API-ERROR\s+GET \/api\/movies\/\d+ \u2192 format 200/.test(dbgText) && /OK\s+keydown/.test(dbgText), 'YELLOW shows diagnostics with the failed API call and the OK press');
  await shot('04-diagnostics.png');
  await press(KEYS.BACK, 400);
  ok(!(await page.$('#ntv-debug')) && !!(await page.$('.ntv-detail')), 'BACK closes diagnostics first');
  ok(await closeDetail(), 'BACK closes the title page');
  await setMode('detail=fail500');
  await press(KEYS.ENTER, 1200);
  ok(await page.evaluate(() => /HTTP 500/.test(document.querySelector('.ntv-detail .ntv-error').textContent)), 'HTTP 500 shows an error panel with the status');
  ok(await closeDetail(), 'BACK closes it');
  await setMode('detail=odd');
  await press(KEYS.ENTER, 1200);
  ok(await page.evaluate(() => /Drama, Thriller/.test(document.querySelector('.ntv-detail-genres').textContent) && !document.querySelector('.ntv-detail .ntv-error')),
    'unexpected field shapes (wrapped result, string genres/cast) still render');
  ok(await closeDetail(), 'BACK closes it');
  await setMode('detail=ok');
  const xy = await page.evaluate(() => {
    const c = document.querySelector('.ntv-card');
    c.__orig = c.ntvAction;
    c.ntvAction = function () { throw new TypeError('boom from test'); };
    const r = c.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  });
  await page.mouse.click(xy[0], xy[1]);
  await page.waitForTimeout(500);
  ok(await page.evaluate(() => /boom from test/.test(document.getElementById('ntv-toast').textContent)), 'an exception while opening shows a toast instead of failing silently');
  ok(await page.evaluate(() => document.querySelectorAll('.ntv-detail').length === 0), 'and leaves the UI usable');
  await page.evaluate(() => { const c = document.querySelector('.ntv-card'); c.ntvAction = c.__orig; });
  await press(KEYS.UP, 300);

  console.log('Search (GREEN key + on-screen typing)');
  await press(KEYS.GREEN, 500);
  ok(await page.evaluate(() => document.activeElement && document.activeElement.classList.contains('ntv-input')), 'GREEN opens Search with the input focused');
  await page.keyboard.type('dune', { delay: 60 });
  await page.waitForSelector('.ntv-search .ntv-card', { timeout: 5000 });
  ok(/Dune: Part Two/.test(await page.$eval('.ntv-search .ntv-grid', (e) => e.textContent)), 'search results come from /api/search');
  await press(KEYS.DOWN);
  await press(KEYS.DOWN);
  ok(/Dune/.test((await focused()).text), 'DOWN leaves the input and reaches the result');
  await press(KEYS.BACK, 400);
  ok(await page.$eval('.ntv-tab.is-active', (e) => e.textContent) === 'Home', 'BACK from a tab returns to Home');

  console.log('Magic Remote pointer');
  const cardBox = await (await page.$$('.ntv-row .ntv-card'))[1].boundingBox();
  await page.mouse.move(cardBox.x + 40, cardBox.y + 60, { steps: 12 });
  await page.waitForTimeout(300);
  ok(/ntv-card/.test((await focused()).cls), 'pointer hover focuses the card');
  await page.mouse.click(cardBox.x + 40, cardBox.y + 60);
  await page.waitForSelector('.ntv-detail', { timeout: 5000 });
  ok(true, 'pointer click opens the title page');
  await press(KEYS.BACK, 500);

  console.log('Series: seasons, episodes, HLS playback (PNG-wrapped segments)');
  await setMode('sources=hls');
  await press(KEYS.RED, 400);
  await page.evaluate(() => { document.querySelector('.ntv-body').scrollTop = 0; });
  // Navigate to "Top rated series" row with the remote.
  let guard = 0;
  while (!/Breaking Bad/.test((await focused()).text) && guard++ < 12) await press(KEYS.DOWN, 250);
  ok(/Breaking Bad/.test((await focused()).text), 'reached a series card with DOWN');
  await press(KEYS.ENTER, 1000);
  ok((await page.$$('.ntv-season-tabs .ntv-chip')).length === 3, 'season tabs rendered');
  ok((await page.$$('.ntv-episode')).length === 6, 'episodes rendered');
  await press(KEYS.DOWN);
  await press(KEYS.RIGHT);
  await press(KEYS.ENTER, 500);
  ok(/Season 2/.test(await page.$eval('.ntv-season-tabs .is-active', (e) => e.textContent)), 'season 2 selected');
  ok(/2\.1/.test(await page.$eval('.ntv-episode', (e) => e.textContent)), 'episode list switched to season 2');
  await press(KEYS.DOWN);
  await press(KEYS.DOWN);
  ok(/2\.2/.test((await focused()).text), 'focused episode 2.2');
  await shot('02-series-detail.png');
  await press(KEYS.ENTER, 500);
  await page.waitForFunction(() => { const v = document.querySelector('.ntv-video'); return v && v.currentTime > 2; }, null, { timeout: 25000 });
  ok(true, 'HLS episode plays through hls.js with PNG segment unwrapping');
  ok(await page.evaluate(() => document.querySelector('.ntv-detail').childElementCount === 0 && document.querySelectorAll('.ntv-main img[src]').length === 0),
    'low memory: the title page and home images under the player are released');
  await page.waitForTimeout(3000);
  const buf = await page.$eval('.ntv-video', (v) => ({ t: v.currentTime, end: v.buffered.length ? v.buffered.end(v.buffered.length - 1) : 0, d: v.duration }));
  ok(buf.end - buf.t <= 18 && buf.end < buf.d - 2, 'low memory: hls.js buffers only a short window ahead (' + buf.t.toFixed(1) + 's played, buffered to ' + buf.end.toFixed(1) + 's of ' + buf.d.toFixed(1) + 's)');
  ok(/Falcon/.test(await page.$eval('.ntv-osd-src', (e) => e.textContent)), 'OSD shows the source name');
  await page.waitForFunction(() => !document.querySelector('.ntv-osd').classList.contains('is-visible'), null, { timeout: 8000 });
  ok(true, 'OSD auto-hides during playback');
  await press(KEYS.DOWN);
  ok((await focused()).cls.indexOf('ntv-osd-bar') >= 0, 'DOWN in playback shows the OSD on the progress bar');
  await press(KEYS.DOWN);
  guard = 0;
  while (!/Subtitles/.test((await focused()).text) && guard++ < 8) await press(KEYS.RIGHT, 200);
  ok(/Subtitles/.test((await focused()).text), 'reached the Subtitles control');
  await press(KEYS.ENTER, 400);
  ok(/Off/.test((await focused()).text), 'subtitle menu opens with "Off" selected');
  await press(KEYS.DOWN);
  await press(KEYS.ENTER, 1200);
  ok(/Subtitles render/.test(await page.$eval('.ntv-subs', (e) => e.textContent)), 'English subtitles (WebVTT via XHR) are rendered');
  await press(KEYS.BACK, 400);
  ok(!(await page.$eval('.ntv-osd', (e) => e.classList.contains('is-visible'))) && !!(await page.$('.ntv-player')), 'BACK while playing hides the OSD (stays in the player)');
  await press(KEYS.ENTER, 500);
  ok(await page.$eval('.ntv-video', (v) => v.paused), 'OK pauses');
  ok(await page.$eval('.ntv-osd', (e) => e.classList.contains('is-visible')), 'OSD visible while paused');
  await shot('03-player.png');
  const t0 = await page.$eval('.ntv-video', (v) => v.currentTime);
  await press(KEYS.LEFT, 400);
  const t1 = await page.$eval('.ntv-video', (v) => v.currentTime);
  ok(t0 - t1 > 8 || (t0 < 10 && t1 < 0.5), 'LEFT on the progress bar seeks back 10 s (' + t0.toFixed(1) + ' -> ' + t1.toFixed(1) + ')');
  await press(KEYS.PLAY, 800);
  ok(!(await page.$eval('.ntv-video', (v) => v.paused)), 'PLAY media key resumes');
  await press(KEYS.BACK, 300);
  await press(KEYS.BACK, 800);
  ok(!!(await page.$('.ntv-detail')) && !(await page.$('.ntv-player')), 'BACK leaves the player to the series page');
  ok(await page.evaluate(() => document.getElementsByTagName('video').length === 0), 'video element and hls.js are gone after leaving the player');
  ok(/2\.2/.test((await focused()).text), 'the rebuilt series page restores focus to the episode');
  const prog = await page.evaluate(() => JSON.parse(localStorage.getItem('ntv_progress') || '{}')['show:2000:2:2']);
  ok(prog && prog.t >= 0 && prog.d > 20, 'watch progress saved for S2E2 (' + (prog && prog.t) + 's)');
  ok(await page.evaluate(() => JSON.parse(localStorage.getItem('ntv_lastep'))['2000'].episode === 2), 'last watched episode remembered for the series');

  console.log('Source failover');
  await setMode('sources=failover');
  await press(KEYS.BACK, 500);
  await page.evaluate(() => { document.querySelector('.ntv-body').scrollTop = 0; });
  await press(KEYS.RED, 300);
  await press(KEYS.DOWN, 300);
  await press(KEYS.ENTER, 400);
  await page.waitForFunction(() => { const v = document.querySelector('.ntv-video'); return v && v.currentTime > 1.5; }, null, { timeout: 30000 });
  ok(/Wolf/.test(await page.$eval('.ntv-osd-src', (e) => e.textContent)), 'broken source skipped, progressive MP4 source plays');
  await press(KEYS.BACK, 300);
  await press(KEYS.BACK, 600);

  console.log('Audio language');
  const lk = await page.evaluate(() => ['English', 'eng', 'en-US', 'Hindi (Dubbed)', 'hin', 'Tamil', 'ta', '', 'Original', 'pt-BR', 'Latino', 'English 5.1'].map(window.NovaTV.langKey).join(','));
  ok(lk === 'english,english,english,hindi,hindi,tamil,tamil,original,original,ptbr,latino,english', 'language labels map to audio keys (' + lk + ')');
  const srcText = () => page.$eval('.ntv-osd-src', (e) => e.textContent);
  const playing = (t) => page.waitForFunction((min) => { const v = document.querySelector('.ntv-video'); return v && !v.paused && v.currentTime > min; }, t || 1.5, { timeout: 30000 });
  const playHero = async () => { await press(KEYS.RED, 300); await press(KEYS.DOWN, 300); await press(KEYS.ENTER, 400); };
  const leavePlayer = async () => { await press(KEYS.BACK, 300); await press(KEYS.BACK, 600); };
  const openControl = async (label) => {
    await press(KEYS.DOWN, 300);
    if (/ntv-osd-bar/.test((await focused()).cls)) await press(KEYS.DOWN, 300);
    let g = 0;
    while ((await focused()).text !== label && g++ < 8) await press(KEYS.RIGHT, 200);
    while ((await focused()).text !== label && g++ < 16) await press(KEYS.LEFT, 200);
    await press(KEYS.ENTER, 500);
  };
  const menuItems = () => page.$$eval('.ntv-layer.is-open .ntv-menu-item', (l) => l.map((e) => (e.classList.contains('is-active') ? '*' : '') + e.textContent));
  const choose = async (re) => {
    let g = 0;
    while (!re.test((await focused()).text) && g++ < 8) await press(KEYS.DOWN, 150);
    while (!re.test((await focused()).text) && g++ < 16) await press(KEYS.UP, 150);
    await press(KEYS.ENTER, 500);
  };
  const waitSrc = (re) => page.waitForFunction((s) => new RegExp(s).test(document.querySelector('.ntv-osd-src').textContent), re.source, { timeout: 30000 });
  const player = (fn) => page.evaluate('(' + fn + ')(NovaTV.app.stack[NovaTV.app.stack.length - 1])');
  await setMode('sources=dubs');
  await playHero();
  await playing();
  let src = await srcText();
  ok(/Hydra/.test(src) && /English/.test(src), 'regional dubs listed first by the API are skipped: English plays (' + src + ')');
  const servers0 = await player((p) => p.sources.map((s) => s.name + ':' + (s.language || '')).join(' '));
  ok(servers0 === 'Broken:English Hydra:English Viper:Tamil Wolf:Hindi', 'servers sorted English first, dubs last (' + servers0 + ')');
  ok(await player((p) => p.failed[0] === 1 && p.index === 1), 'the failed English server falls over to the next English one, not to a dub');
  await openControl('Audio');
  let items = await menuItems();
  ok(items.length === 4 && /^\*English · 2 servers/.test(items[0]) && /^Tamil \(dub\) · 1 server/.test(items[1]) && /^Hindi \(dub\)/.test(items[2]) && /^Spanish \(dub\) · on request/.test(items[3]),
    'Audio menu lists English (active), then dubs and on-request dubs (' + items.join(' | ') + ')');
  await shot('05-audio-menu.png');
  await choose(/^Hindi/);
  await waitSrc(/Wolf.*Hindi dub/);
  await playing();
  ok(true, 'picking Hindi switches to the Hindi server, labelled as a dub (' + (await srcText()) + ')');
  await openControl('Servers');
  items = await menuItems();
  ok(items.length === 4 && /^Broken.*English.*failed/.test(items[0]) && /^Hydra.*English/.test(items[1]) && /^Viper.*Tamil dub/.test(items[2]) && /^\*Wolf.*Hindi dub/.test(items[3]),
    'Servers menu: English servers first, dubs last and labelled, failed server marked (' + items.join(' | ') + ')');
  await shot('06-servers-menu.png');
  await press(KEYS.BACK, 400);
  await openControl('Audio');
  await choose(/^Spanish/);
  await waitSrc(/Nova dub/);
  await playing();
  src = await srcText();
  let st = await (await fetch(`http://127.0.0.1:${PORT}/__stats`)).json();
  ok(st.dubRequests.indexOf('es1') >= 0 && /Nova dub/.test(src) && /Spanish dub/.test(src), 'on-request Spanish dub fetched from /api/sources/dub and played (' + src + ')');
  await leavePlayer();

  await setMode('sources=dubonly');
  await playHero();
  await waitSrc(/Nova dub/);
  await playing();
  src = await srcText();
  st = await (await fetch(`http://127.0.0.1:${PORT}/__stats`)).json();
  ok(st.dubRequests.indexOf('en1') >= 0 && /Nova dub/.test(src) && /English/.test(src), 'only dubs returned: the English on-request dub is requested automatically (' + src + ')');
  await leavePlayer();

  await setMode('sources=multiaudio');
  await playHero();
  await playing();
  const at = await player((p) => { const h = p.hls; return h && { n: h.audioTracks.length, cur: h.audioTracks[h.audioTrack] && h.audioTracks[h.audioTrack].lang, def: h.audioTracks.filter((t) => t.default).map((t) => t.lang).join() }; });
  ok(at && at.n === 2 && at.def === 'hin' && at.cur === 'eng', 'multi-audio HLS with a Hindi DEFAULT track switches to English (' + JSON.stringify(at) + ')');
  await openControl('Audio');
  items = await menuItems();
  ok(/^Hindi/.test(items[0]) && /^\*English/.test(items[1]) && /this server/.test(items[1]), 'Audio menu lists the stream\'s tracks with English active (' + items.join(' | ') + ')');
  await choose(/^Hindi/);
  await page.waitForTimeout(1000);
  ok(await player((p) => p.hls.audioTracks[p.hls.audioTrack].lang === 'hin'), 'picking the Hindi track switches hls.js audio');
  await leavePlayer();

  await press(KEYS.BLUE, 500);
  ok(/Preferred audio/.test(await page.$eval('#ntv-setting-audio', (e) => e.textContent)) &&
    (await page.$eval('#ntv-setting-audio .is-active', (e) => e.getAttribute('data-audio'))) === 'english', 'Settings > Preferred audio defaults to English');
  await shot('07-settings-audio.png');
  await page.evaluate(() => { const c = document.querySelector('#ntv-setting-audio [data-audio="hindi"]'); c.ntvAction(c); });
  ok(await page.evaluate(() => localStorage.getItem('ntv_audio')) === '"hindi"', 'choosing Hindi is saved');
  await setMode('sources=dubs');
  await playHero();
  await playing();
  ok(/Wolf.*Hindi dub/.test(await srcText()), 'with Preferred audio = Hindi, the Hindi server plays first (' + (await srcText()) + ')');
  await leavePlayer();
  await page.evaluate(() => localStorage.removeItem('ntv_audio'));

  console.log('Low memory mode');
  await press(KEYS.RED, 800);
  const lm = await page.evaluate(() => {
    const imgs = Array.prototype.slice.call(document.querySelectorAll('.ntv-home img'));
    return { total: imgs.length, loaded: imgs.filter((i) => i.getAttribute('src')).length,
      small: imgs.filter((i) => /\/w185\//.test(i.getAttribute('data-src') || '')).length,
      big: imgs.filter((i) => /\/w(342|500|780|1280)\//.test(i.getAttribute('data-src') || '') && !i.closest('.ntv-hero')).length,
      heroBig: !!document.querySelector('.ntv-hero img[data-src*="/w1280/"]'), lite: document.documentElement.classList.contains('ntv-lite'),
      rowMax: Math.max.apply(null, Array.prototype.map.call(document.querySelectorAll('.ntv-home .ntv-track'), (t) => t.children.length)) };
  });
  ok(lm.lite && lm.small > 20 && lm.big === 0 && !lm.heroBig, 'posters use w185, hero w780 (' + lm.small + ' small posters)');
  ok(lm.loaded < lm.total, 'off-screen posters are not loaded (' + lm.loaded + ' of ' + lm.total + ')');
  ok(lm.rowMax <= 12, 'rows are capped at 12 cards');
  await page.evaluate(() => document.querySelectorAll('.ntv-tab')[1].ntvAction());
  await page.waitForSelector('.ntv-browse .ntv-card');
  const n1 = await page.$$eval('.ntv-browse .ntv-card', (l) => l.length);
  await page.evaluate(() => { const b = Array.prototype.filter.call(document.querySelectorAll('.ntv-browse .ntv-more .ntv-btn'), (x) => /Next/.test(x.textContent))[0]; b.ntvAction(b); });
  await page.waitForFunction(() => /Page 2 of/.test(document.querySelector('.ntv-browse .ntv-more').textContent));
  const n2 = await page.$$eval('.ntv-browse .ntv-card', (l) => l.length);
  ok(n2 === n1 && /ntv-card/.test((await focused()).cls), 'Movies pages are replaced, not appended (' + n1 + ' cards on page 1 and 2), focus on the first card');
  await page.evaluate(() => document.querySelectorAll('.ntv-tab')[2].ntvAction());
  await page.waitForTimeout(500);
  ok((await page.$$('.ntv-browse')).length === 1 && /Series/.test(await page.$eval('.ntv-browse .ntv-pane-title', (e) => e.textContent)), 'switching tabs discards the previous browse pane');
  await press(KEYS.BLUE, 400);
  ok(/On/.test(await page.$eval('#ntv-setting-lowmem', (e) => e.textContent)), 'Settings shows Low memory mode: On');

  console.log('Exit');
  await press(KEYS.RED, 300);
  await press(KEYS.BACK, 300);
  ok(await page.$eval('#ntv-toast', (e) => /again to exit/.test(e.textContent)), 'first BACK on Home asks to confirm exit');
  await press(KEYS.BACK, 300);
  ok(await page.evaluate(() => window.__closed), 'second BACK closes the app');

  ok(errors.length === 0, 'no uncaught page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await context.close();
  await browser.close();
  server.close();
  console.log(`\n${passed} checks passed`);
}

main().catch((e) => { console.error(e); process.exit(1); });
