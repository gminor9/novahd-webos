#!/usr/bin/env node
// Memory profile of a long TV session in Chromium 53 (the webOS 4.4 engine).
//   CHROMIUM53=/path/to/chrome node test/measure-memory-c53.js [--json out.json] [--label name]
// Session: Home, scroll a row, Movies with 5x "Load more", Series, Search, 5 title pages,
// 3 playback sessions, back to Home. Posters are real JPEGs at the requested TMDB size.
// Reports JS heap (after forced GC), DOM nodes/listeners, <img>/<video> counts and the
// renderer's resident memory at three points.
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn, spawnSync, execSync } = require('child_process');

const PORT = 8123;
const TMDB_PORT = 8443;
process.env.PORT = String(PORT);
const BIN = process.env.CHROMIUM53;
const argOf = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
if (!BIN || !fs.existsSync(BIN)) { console.error('Set CHROMIUM53 to a Chromium 53 binary'); process.exit(2); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startTmdbStub() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c53-tls-'));
  const key = path.join(dir, 'key.pem');
  const cert = path.join(dir, 'cert.pem');
  spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=image.tmdb.org',
    '-keyout', key, '-out', cert], { stdio: 'ignore' });
  const srv = require('https').createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
    const m = /^\/t\/p\/([^/]+)\/(.+)$/.exec(req.url);
    res.writeHead(302, { location: 'http://novahd.test/jpg/' + (m ? m[1] + '/' + m[2] : 'w500/x.jpg') });
    res.end();
  });
  srv.listen(TMDB_PORT, '127.0.0.1');
  return srv;
}

function rendererRssKb(profile) {
  try {
    const out = execSync('ps -eo rss,args', { encoding: 'utf8' });
    let total = 0;
    for (const line of out.split('\n')) {
      if (line.indexOf(profile) >= 0 || line.indexOf('--type=renderer') >= 0) {
        if (line.indexOf('--type=renderer') >= 0) total += parseInt(line.trim().split(/\s+/)[0], 10) || 0;
      }
    }
    return total;
  } catch (e) { return 0; }
}

async function main() {
  if (spawnSync('bash', [path.join(__dirname, 'make-media.sh')], { stdio: 'inherit' }).status !== 0) throw new Error('media');
  const server = require('./mock-server');
  const tmdb = startTmdbStub();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'c53-mem-'));
  const chrome = spawn(BIN, [
    '--remote-debugging-port=9223', '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check',
    '--no-sandbox', '--window-position=0,0', '--window-size=1920,1080', '--ignore-certificate-errors',
    '--enable-precise-memory-info', '--js-flags=--expose-gc', '--autoplay-policy=no-user-gesture-required',
    `--host-resolver-rules=MAP novahd.test 127.0.0.1:${PORT}, MAP image.tmdb.org 127.0.0.1:${TMDB_PORT}`, 'about:blank'
  ], { stdio: 'ignore', env: process.env });

  let targets = null;
  for (let i = 0; i < 40 && !targets; i++) {
    await sleep(250);
    try { targets = await (await fetch('http://127.0.0.1:9223/json')).json(); } catch (e) { /* not up yet */ }
  }
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let seq = 0;
  const pending = new Map();
  const exceptions = [];
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    if (msg.method === 'Runtime.exceptionThrown') exceptions.push(JSON.stringify(msg.params.exceptionDetails).slice(0, 300));
  };
  const send = (method, params) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params: params || {} })); });
  const evaluate = async (expr) => {
    const res = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
    if (res.result.exceptionDetails || res.result.wasThrown) throw new Error('eval failed: ' + expr + ' ' + JSON.stringify(res.result).slice(0, 300));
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
    await sleep(wait == null ? 250 : wait);
  };
  const act = (sel, i) => evaluate(`(function(){var e=document.querySelectorAll(${JSON.stringify(sel)})[${i || 0}];if(!e)return false;e.ntvAction(e);return true;})()`);

  const samples = {};
  async function sample(name) {
    await sleep(1500);
    for (let i = 0; i < 3; i++) { await send('HeapProfiler.collectGarbage'); await evaluate('window.gc && gc(), 1'); await sleep(300); }
    const counters = (await send('Memory.getDOMCounters')).result || {};
    const page = await evaluate(`(function(){
      var imgs = document.getElementsByTagName('img'), loaded = 0, px = 0;
      for (var i = 0; i < imgs.length; i++) if (imgs[i].getAttribute('src') && imgs[i].complete && imgs[i].naturalWidth) { loaded++; px += imgs[i].naturalWidth * imgs[i].naturalHeight; }
      var bg = 0, all = document.getElementsByTagName('*');
      for (var j = 0; j < all.length; j++) if (all[j].style && all[j].style.backgroundImage) bg++;
      return { heapMB: performance.memory.usedJSHeapSize / 1048576, elements: all.length, imgs: imgs.length, imgsLoaded: loaded,
        decodedMPx: px / 1e6, bgImages: bg, videos: document.getElementsByTagName('video').length };
    })()`);
    const s = Object.assign({ domNodes: counters.nodes, listeners: counters.jsEventListeners, documents: counters.documents,
      rendererRssMB: rendererRssKb(profile) / 1024 }, page);
    samples[name] = s;
    console.log(name.padEnd(16), JSON.stringify(s, (k, v) => typeof v === 'number' ? Math.round(v * 10) / 10 : v));
  }

  await send('Runtime.enable');
  await send('Page.enable');
  await fetch(`http://127.0.0.1:${PORT}/__set?sources=prog&progressive=webm&detail=ok`);
  await send('Page.navigate', { url: 'http://novahd.test/' });
  await waitFor("!!document.querySelector('.ntv-row .ntv-card')");
  await sample('1-home');

  // Scroll the first rows with the D-pad.
  await press(40); await press(40);
  for (let i = 0; i < 12; i++) await press(39, 120);
  await press(40);
  for (let i = 0; i < 18; i++) await press(39, 120);

  // Movies: 5 pages.
  await act('.ntv-tab', 1);
  await waitFor("!!document.querySelector('.ntv-browse .ntv-card')");
  for (let p = 0; p < 5; p++) {
    const n = await evaluate("document.querySelectorAll('.ntv-browse .ntv-card').length");
    if (!(await act('.ntv-browse .ntv-more .ntv-btn'))) break;
    await waitFor(`document.querySelectorAll('.ntv-browse .ntv-card').length > ${n} || !!document.querySelector('.ntv-browse .ntv-card.is-focused')`, 8000).catch(() => {});
    await sleep(500);
  }
  for (let i = 0; i < 30; i++) await press(40, 80);
  await sample('2-browse-peak');

  await act('.ntv-tab', 2);
  await sleep(1200);
  await act('.ntv-tab', 3);
  await evaluate("(function(){var i=document.querySelector('.ntv-search .ntv-input');i.value='the';})()");
  await act('.ntv-search .ntv-btn');
  await sleep(1500);
  await act('.ntv-tab', 0);
  await sleep(800);

  // Five title pages.
  for (let i = 0; i < 5; i++) {
    await act('.ntv-home .ntv-card', i * 3);
    await waitFor("!!document.querySelector('.ntv-detail-title')");
    await sleep(900);
    await press(461, 500);
  }
  // Three playback sessions (progressive WebM; hls.js needs H.264, absent from open-source Chromium).
  for (let i = 0; i < 3; i++) {
    await act('.ntv-home .ntv-row:not(.ntv-continue) .ntv-card', 2 + i);
    await waitFor("!!document.querySelector('.ntv-detail .ntv-btn-primary')");
    await act('.ntv-detail .ntv-btn-primary');
    await waitFor("(function(){var v=document.querySelector('.ntv-video');return v&&v.currentTime>2;})()", 20000).catch(() => console.log('  (playback did not start in session ' + (i + 1) + ')'));
    await sleep(1500);
    await press(413, 800);
    await press(461, 600);
  }
  await act('.ntv-tab', 0);
  await sample('3-after-session');

  const out = { label: argOf('--label') || 'run', ua: await evaluate('navigator.userAgent'), samples, exceptions };
  if (argOf('--json')) fs.writeFileSync(argOf('--json'), JSON.stringify(out, null, 2));
  if (exceptions.length) console.log('exceptions:', exceptions);
  ws.close();
  chrome.kill('SIGKILL');
  server.close();
  tmdb.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
