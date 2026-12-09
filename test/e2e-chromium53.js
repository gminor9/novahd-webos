#!/usr/bin/env node
// Runs the TV UI in a real Chromium 53 build (the engine of webOS 4.4) over the raw
// DevTools protocol, since Playwright cannot drive an engine that old.
//   CHROMIUM53=/path/to/chrome-linux/chrome node test/e2e-chromium53.js [--shots <dir>]
// Chromium snapshot 403380 (53.0.2785.0) is used locally; it needs libgconf-2-4 and
// libdbus-glib-1-2. Open-source Chromium has no H.264, so progressive WebM is played and
// HLS (H.264) is expected to fail gracefully.
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn, spawnSync } = require('child_process');

const PORT = 8123;
process.env.PORT = String(PORT);
const BIN = process.env.CHROMIUM53;
const shotsDir = (function () { const i = process.argv.indexOf('--shots'); return i > 0 ? process.argv[i + 1] : null; })();
if (!BIN || !fs.existsSync(BIN)) { console.error('Set CHROMIUM53 to a Chromium 53 binary'); process.exit(2); }

let passed = 0;
function ok(cond, msg) { if (!cond) throw new Error('Assertion failed: ' + msg); passed++; console.log('  \u2713 ' + msg); }
const TMDB_PORT = 8443;

function profileFree() { return fs.mkdtempSync(path.join(os.tmpdir(), 'c53-tls-')); }

// image.tmdb.org stand-in: a self-signed HTTPS server that redirects poster requests to the mock's /art/.
function startTmdbStub(dir) {
  const key = path.join(dir, 'key.pem');
  const cert = path.join(dir, 'cert.pem');
  const r = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=image.tmdb.org',
    '-keyout', key, '-out', cert], { stdio: 'ignore' });
  if (r.status !== 0) return null;
  const srv = require('https').createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
    res.writeHead(302, { location: 'http://novahd.test/art/' + req.url.split('/').pop() });
    res.end();
  });
  srv.listen(TMDB_PORT, '127.0.0.1');
  return srv;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  if (spawnSync('bash', [path.join(__dirname, 'make-media.sh')], { stdio: 'inherit' }).status !== 0) throw new Error('media');
  const server = require('./mock-server');
  const tmdb = startTmdbStub(profileFree());
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'c53-'));
  const chrome = spawn(BIN, [
    '--remote-debugging-port=9223', '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check',
    '--no-sandbox', '--window-position=0,0', '--window-size=1920,1080',
    '--ignore-certificate-errors',
    `--host-resolver-rules=MAP novahd.test 127.0.0.1:${PORT}, MAP image.tmdb.org 127.0.0.1:${TMDB_PORT}`, 'about:blank'
  ], { stdio: 'ignore', env: process.env });

  let targets = null;
  for (let i = 0; i < 40 && !targets; i++) {
    await sleep(250);
    try { targets = await (await fetch('http://127.0.0.1:9223/json')).json(); } catch (e) { /* not up yet */ }
  }
  const target = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let seq = 0;
  const pending = new Map();
  const exceptions = [];
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    if (msg.method === 'Runtime.exceptionThrown') exceptions.push(JSON.stringify(msg.params.exceptionDetails).slice(0, 400));
  };
  const send = (method, params) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params: params || {} })); });
  const evaluate = async (expr) => {
    const res = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
    if (res.result.exceptionDetails || res.result.wasThrown) throw new Error('eval failed: ' + expr + ' ' + JSON.stringify(res.result));
    return res.result.result.value;
  };
  const waitFor = async (expr, ms) => {
    const end = Date.now() + (ms || 15000);
    while (Date.now() < end) { if (await evaluate(expr).catch(() => false)) return true; await sleep(200); }
    throw new Error('timeout waiting for ' + expr);
  };
  const press = async (code, wait) => {
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: code, nativeVirtualKeyCode: code });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: code, nativeVirtualKeyCode: code });
    await sleep(wait == null ? 400 : wait);
  };
  const typeText = async (text) => { for (const ch of text) { await send('Input.dispatchKeyEvent', { type: 'char', text: ch }); await sleep(60); } };
  const focused = () => evaluate("(function(){var f=document.querySelector('.is-focused');return f?(f.className+' | '+f.textContent).slice(0,120):''})()");
  const shot = async (name) => {
    if (!shotsDir) return;
    fs.mkdirSync(shotsDir, { recursive: true });
    const res = await send('Page.captureScreenshot', {});
    fs.writeFileSync(path.join(shotsDir, name), Buffer.from(res.result.data, 'base64'));
  };
  const setMode = (q) => fetch(`http://127.0.0.1:${PORT}/__set?${q}`);

  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnLoad', { scriptSource: 'window.close = function () { window.__closed = true; };' });
  await setMode('sources=prog&progressive=webm');

  console.log('Chromium 53 engine');
  const ua = await evaluate('navigator.userAgent');
  ok(/Chrome\/53\./.test(ua), 'running ' + ua.match(/Chrome\/[\d.]+/)[0]);
  ok(await evaluate("'noModule' in document.createElement('script')") === false, 'engine has no ES module support (the live site cannot boot here)');

  await send('Page.navigate', { url: 'http://novahd.test/' });
  await waitFor("!!document.querySelector('.ntv-row .ntv-card')");
  await sleep(1000);
  ok(await evaluate('!window.__siteBundleRan'), 'site scripts blocked, TV UI mounted');
  ok(await evaluate("document.querySelectorAll('.ntv-row').length") >= 4, 'home rows rendered from /api');
  ok(await evaluate("getComputedStyle(document.querySelector('.ntv-card')).display") === 'inline-block', 'layout CSS applies');

  console.log('Remote navigation');
  await press(40); await press(40);
  ok(/ntv-card.*Avengers/.test(await focused()), 'DOWN x2 reaches the first Trending card');
  await press(39);
  ok(/Breaking Bad/.test(await focused()), 'RIGHT moves along the row');
  await shot('chromium53-home.png');
  await press(13, 1200);
  ok(/Breaking Bad/.test(await evaluate("document.querySelector('.ntv-detail-title').textContent")), 'OK opens the series page');
  ok(await evaluate("document.querySelectorAll('.ntv-episode').length") === 6, 'episodes rendered');
  await press(461, 600);
  ok(/Breaking Bad/.test(await focused()) && !(await evaluate("!!document.querySelector('.ntv-detail')")), 'BACK (461) returns with focus restored');

  console.log('OK delivery quirks');
  const detailOpen = () => evaluate("!!document.querySelector('.ntv-detail') && /Breaking Bad/.test(document.querySelector('.ntv-detail-title').textContent)");
  await send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await sleep(900);
  ok(await detailOpen(), 'OK delivered only as keyup opens the title');
  await press(461, 600);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 1880, y: 1060, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 1880, y: 1060, button: 'left', clickCount: 1 });
  await sleep(900);
  ok(await detailOpen(), 'OK arriving as a click on empty space (Magic Remote pointer mode) opens the focused card');
  await press(405, 400);
  ok(/OK\s+click \(OK\)/.test(await evaluate("(document.getElementById('ntv-debug')||{}).textContent||''")), 'YELLOW diagnostics overlay works on Chromium 53');
  await press(405, 300);
  await press(461, 600);
  ok(!(await evaluate("!!document.querySelector('.ntv-detail') || !!document.getElementById('ntv-debug')")), 'back on Home');

  console.log('Playback');
  await press(37);
  await press(13, 1200);
  ok(/Avengers/.test(await evaluate("document.querySelector('.ntv-detail-title').textContent")), 'movie page opened');
  await press(13, 500);
  await waitFor("(function(){var v=document.querySelector('.ntv-video');return v&&v.currentTime>2})()", 25000);
  ok(true, 'progressive source plays in the Chromium 53 <video>');
  await shot('chromium53-player.png');
  await press(13, 500);
  ok(await evaluate("document.querySelector('.ntv-video').paused"), 'OK pauses');
  await press(461, 800);
  ok(await evaluate("!document.querySelector('.ntv-player') && !!document.querySelector('.ntv-detail')"), 'BACK leaves the paused player to the title page');

  console.log('Audio language on Chromium 53');
  const order = await evaluate("NovaTV.sortSources([{url:'a',language:'Hindi',type:'mp4'},{url:'b',language:'Tamil',type:'mp4'},{url:'c',type:'hls',language:'English'},{url:'d',type:'hls',origAudio:true,language:'Telugu'}]).map(function(s){return s.url}).join('')");
  ok(order === 'cdab', 'English/original servers sort before Hindi/Tamil dubs (' + order + ')');
  await setMode('sources=dubonly&progressive=webm');
  await press(13, 500);
  await waitFor("(function(){var v=document.querySelector('.ntv-video');return v&&v.currentTime>1&&/Nova dub/.test(document.querySelector('.ntv-osd-src').textContent)})()", 25000);
  ok(/English/.test(await evaluate("document.querySelector('.ntv-osd-src').textContent")), 'only dubs returned: the English dub is requested from /api/sources/dub and plays');
  await press(13, 500);
  await press(461, 800);
  ok(await evaluate("!document.querySelector('.ntv-player') && !!document.querySelector('.ntv-detail')"), 'back on the title page');

  console.log('hls.js on Chromium 53');
  await setMode('sources=hls');
  await press(13, 500);
  try {
    await waitFor("!!document.querySelector('.ntv-player .ntv-error')", 40000);
  } catch (e) {
    console.log(await evaluate("JSON.stringify({status: document.querySelector('.ntv-player-status').textContent, hidden: document.querySelector('.ntv-player-status').className, sup: window.Hls && window.Hls.isSupported(), src: document.querySelector('.ntv-video').currentSrc, err: document.querySelector('.ntv-video').error && document.querySelector('.ntv-video').error.code, rs: document.querySelector('.ntv-video').readyState, ns: document.querySelector('.ntv-video').networkState})"));
    throw e;
  }
  ok(await evaluate("typeof window.Hls === 'function'"), 'bundled hls.js loads (ES5 build)');
  const mse = await evaluate("window.Hls.isSupported()");
  console.log('    Hls.isSupported() = ' + mse + ' (open-source Chromium lacks H.264; LG firmware has it)');
  ok(true, 'unplayable HLS fails over to a clear error with a retry button');
  await evaluate(`(function () {
    window.__seg = null;
    var x = new XMLHttpRequest();
    x.open('GET', '/media/hls/seg00.png'); x.responseType = 'arraybuffer';
    x.onload = function () {
      var out = window.NovaTV.unwrapPngSegment(x.response);
      window.__seg = { inLen: x.response.byteLength, outLen: out && out.byteLength, first: out && new Uint8Array(out)[0] };
    };
    x.send();
    var H = window.Hls, v = document.createElement('video');
    window.__hl = { init: 0, loaded: 0, err: [] };
    var h = new H({ enableWorker: false, fLoader: window.NovaTV.makeFragLoader(H.DefaultConfig.loader) });
    h.on(H.Events.FRAG_LOADED, function () { window.__hl.loaded++; });
    h.on(H.Events.FRAG_PARSING_INIT_SEGMENT, function () { window.__hl.init++; });
    h.on(H.Events.ERROR, function (e, d) { window.__hl.err.push(d.details); });
    h.loadSource('/media/hls/index.m3u8');
    h.attachMedia(v);
  })()`);
  await waitFor('window.__seg && window.__hl.init > 0 || (window.__hl && window.__hl.err.indexOf("fragParsingError") >= 0)', 20000);
  const seg = await evaluate('window.__seg');
  ok(seg && seg.first === 0x47 && seg.inLen - seg.outLen === 308, 'PNG wrapper stripped on Chromium 53 (' + seg.inLen + ' -> ' + seg.outLen + ' bytes, starts with TS sync 0x47)');
  const hl = await evaluate('window.__hl');
  ok(hl.init > 0, 'hls.js loads PNG-wrapped fragments through the custom loader and demuxes the MPEG-TS (' + JSON.stringify(hl) + ')');
  await press(461, 300);
  await press(461, 800);

  console.log('Search');
  await press(404, 600);
  ok(await evaluate("document.activeElement && document.activeElement.className.indexOf('ntv-input') >= 0"), 'GREEN focuses the search box');
  await typeText('dune');
  await waitFor("/Dune/.test((document.querySelector('.ntv-search .ntv-grid')||{}).textContent||'')", 8000);
  ok(true, 'typed search returns results');
  await press(40); await press(40);
  ok(/Dune/.test(await focused()), 'DOWN leaves the input to the results');

  console.log('Exit');
  await press(403, 400);
  await press(461, 300);
  await press(461, 300);
  ok(await evaluate('!!window.__closed'), 'double BACK on Home closes the app');

  ok(exceptions.length === 0, 'no uncaught exceptions' + (exceptions.length ? ': ' + exceptions.join(' || ') : ''));
  ws.close();
  chrome.kill();
  server.close();
  if (tmdb) tmdb.close();
  console.log(`\n${passed} checks passed on Chromium 53`);
}

main().catch((e) => { console.error(e); process.exit(1); });
