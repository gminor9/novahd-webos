/*
 * NOVA TV - injected by webOS WebAppManager into every page the app loads
 * (<app>/webOSUserScripts/userScript.js). Must stay ES5: webOS 4.4 runs Chromium 53.
 *
 * On novahd.cc pages it blocks the site's own bundle (ES modules, which Chromium 53
 * cannot run) and renders a remote-friendly UI that talks to the site's same-origin
 * /api/* endpoints. On Cloudflare challenge pages it only adds a hint.
 *
 * Build wraps this file in an IIFE and provides NTV_CSS, NTV_HOSTS, NTV_VERSION and
 * NTV_LOAD_HLS().
 */

var KEY = {
  LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, BACK: 461, ESC: 27, BACKSPACE: 8,
  PLAY: 415, PAUSE: 19, PLAYPAUSE: 179, STOP: 413, FF: 417, RW: 412,
  RED: 403, GREEN: 404, YELLOW: 405, BLUE: 406, CH_UP: 33, CH_DOWN: 34
};
var IMG = 'https://image.tmdb.org/t/p/';
var ROOT_ID = 'ntv-root';

// Low memory mode (default on): smaller TMDB image sizes, images released when off
// screen, paged grids instead of endless ones, hidden screens drop their DOM, small
// video buffers and no decorative effects. webOS 4.x TVs have very little RAM.
var LOWMEM = (function () {
  try { var v = localStorage.getItem('ntv_lowmem'); return v == null ? true : JSON.parse(v) !== false; } catch (e) { return true; }
})();
var SIZE = LOWMEM
  ? { poster: 'w185', wide: 'w300', still: 'w185', hero: 'w780', detailPoster: 'w342', backdrop: null }
  : { poster: 'w342', wide: 'w780', still: 'w300', hero: 'w1280', detailPoster: 'w342', backdrop: 'w1280' };
var ROW_MAX = LOWMEM ? 12 : 18;

/* ------------------------------------------------------------------ utils */

function $(sel, root) { return (root || document).querySelector(sel); }
function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

function el(tag, cls, text) {
  var e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function closest(node, cls) {
  while (node && node.nodeType === 1) {
    if (node.classList && node.classList.contains(cls)) return node;
    node = node.parentNode;
  }
  return null;
}

function clearNode(n) { while (n && n.firstChild) n.removeChild(n.firstChild); }

function describe(node) {
  if (!node || node.nodeType !== 1) return String(node);
  var s = node.tagName.toLowerCase();
  if (node.id) s += '#' + node.id;
  if (typeof node.className === 'string' && node.className) s += '.' + node.className.split(/\s+/).slice(0, 3).join('.');
  var txt = (node.textContent || '').replace(/\s+/g, ' ').slice(0, 30);
  return txt ? s + ' "' + txt + '"' : s;
}

/* ------------------------------------------------------------ diagnostics */

// Ring buffer shown by the YELLOW-button overlay, so problems on a TV without a
// remote inspector can be read off the screen.
var dbg = {
  entries: [],
  lastKey: '',
  panel: null,
  log: function (kind, msg) {
    var d = new Date();
    var t = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) + ':' + ('0' + d.getSeconds()).slice(-2);
    this.entries.push({ t: t, kind: kind, msg: String(msg).slice(0, 400) });
    if (this.entries.length > (LOWMEM ? 50 : 80)) this.entries.shift();
    if (this.panel) this.render();
  },
  toggle: function () {
    if (this.panel) {
      if (this.panel.parentNode) this.panel.parentNode.removeChild(this.panel);
      this.panel = null;
      return;
    }
    this.panel = el('div', 'ntv-debug');
    this.panel.id = 'ntv-debug';
    document.body.appendChild(this.panel);
    this.render();
  },
  render: function () {
    var p = this.panel;
    clearNode(p);
    p.appendChild(el('div', 'ntv-debug-title', 'NOVA diagnostics \u00b7 v' + NTV_VERSION + ' \u00b7 YELLOW or BACK closes'));
    p.appendChild(el('div', 'ntv-debug-line', navigator.userAgent));
    p.appendChild(el('div', 'ntv-debug-line', 'Page: ' + location.href));
    p.appendChild(el('div', 'ntv-debug-line', 'Focus: ' + describe(nav.current) + ' \u00b7 DOM focus: ' + describe(document.activeElement)));
    p.appendChild(el('div', 'ntv-debug-line', 'Last key: ' + (this.lastKey || 'none') + ' \u00b7 input mode: ' + lastInput));
    for (var i = this.entries.length - 1; i >= 0; i--) {
      var e = this.entries[i];
      p.appendChild(el('div', 'ntv-debug-entry ntv-debug-' + e.kind, e.t + '  ' + e.kind.toUpperCase() + '  ' + e.msg));
    }
  }
};

function reportError(where, err) {
  var msg = (err && (err.message || err.description)) || String(err);
  dbg.log('error', where + ': ' + msg + (err && err.stack ? ' | ' + String(err.stack).split('\n').slice(1, 3).join(' ') : ''));
  toast('Error in ' + where + ': ' + msg + '. Press YELLOW for details.', 6000);
}

function safely(where, fn) {
  try { return fn(); } catch (err) { reportError(where, err); return undefined; }
}

function lsGet(k, d) {
  try { var v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; }
}
function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* quota/private */ } }

function fmtTime(s) {
  if (!isFinite(s) || s < 0) s = 0;
  s = Math.floor(s);
  var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  var mm = (h && m < 10 ? '0' : '') + m, ss = (sec < 10 ? '0' : '') + sec;
  return (h ? h + ':' : '') + mm + ':' + ss;
}

function yearOf(item) {
  var d = item && (item.releaseDate || item.firstAirDate || item.airDate);
  return d ? String(d).slice(0, 4) : '';
}
function titleOf(item) { return (item && (item.title || item.name)) || 'Untitled'; }
function typeOf(item) {
  if (!item) return 'movie';
  if (item.type === 'show' || item.type === 'tv' || item.mediaType === 'tv') return 'show';
  if (item.type === 'movie') return 'movie';
  return item.firstAirDate || item.seasons ? 'show' : 'movie';
}
function img(path, size) { return path && size ? IMG + size + path : ''; }

/* ---------------------------------------------------------- image budget */

// Images are created without src and loaded by a sweep once they are near the screen.
// In low memory mode the sweep also drops the src of images that are far away or in a
// hidden screen, so the decoder can release their bitmaps.
var lazy = {
  timer: null,
  loaded: 0,
  make: function (src, cls) {
    var im = el('img', 'ntv-lazy' + (cls ? ' ' + cls : ''));
    im.alt = '';
    im.setAttribute('data-src', src);
    lazy.schedule();
    return im;
  },
  schedule: function () {
    if (lazy.timer) return;
    lazy.timer = setTimeout(function () { lazy.timer = null; safely('image sweep', lazy.sweep); }, 120);
  },
  sweep: function () {
    var list = document.getElementsByClassName('ntv-lazy');
    var vw = window.innerWidth, vh = window.innerHeight, n = 0;
    for (var i = 0; i < list.length; i++) {
      var im = list[i], r = im.getBoundingClientRect(), shown = r.width > 0 || r.height > 0;
      var near = shown && r.right > -vw * 0.5 && r.left < vw * 1.5 && r.bottom > -vh * 0.5 && r.top < vh * 1.6;
      var has = im.hasAttribute('src');
      if (near && !has) { im.style.visibility = ''; im.src = im.getAttribute('data-src'); has = true; }
      else if (LOWMEM && has && !near) {
        var far = !shown || r.right < -vw * 1.5 || r.left > vw * 2.5 || r.bottom < -vh * 1.5 || r.top > vh * 2.5;
        if (far) { im.removeAttribute('src'); has = false; }
      }
      if (has) n++;
    }
    lazy.loaded = n;
  }
};

function uuid() {
  var s = '', i, r;
  for (i = 0; i < 32; i++) {
    r = Math.floor(Math.random() * 16);
    if (i === 12) r = 4; else if (i === 16) r = (r & 3) | 8;
    s += r.toString(16);
    if (i === 7 || i === 11 || i === 15 || i === 19) s += '-';
  }
  return s;
}

function visitorId() {
  var v;
  try { v = localStorage.getItem('nova_vid'); } catch (e) { v = null; }
  if (!v) {
    v = uuid();
    try { localStorage.setItem('nova_vid', v); } catch (e2) { /* ignore */ }
  }
  return v;
}

function isOurHost() {
  var h = location.hostname.toLowerCase();
  for (var i = 0; i < NTV_HOSTS.length; i++) {
    var d = NTV_HOSTS[i];
    if (h === d || h.slice(-(d.length + 1)) === '.' + d) return true;
  }
  return false;
}

function isChallengePage() {
  if (/just a moment|attention required|security verification/i.test(document.title || '')) return true;
  if (document.getElementById('challenge-form') || document.getElementById('cf-challenge-running')) return true;
  var scripts = document.getElementsByTagName('script');
  for (var i = 0; i < scripts.length; i++) {
    if ((scripts[i].src || '').indexOf('/cdn-cgi/challenge-platform') >= 0) return true;
  }
  return !!(window._cf_chl_opt);
}

/* -------------------------------------------------------------------- api */

var api = {
  vid: null,
  sitekey: '',
  attesting: null,

  request: function (method, url, body, headers, cb, retried) {
    var xhr = new XMLHttpRequest();
    var self = this;
    xhr.open(method, url, true);
    xhr.setRequestHeader('x-nova-visitor', this.vid);
    xhr.setRequestHeader('Accept', 'application/json');
    if (body != null) xhr.setRequestHeader('content-type', 'application/json');
    if (headers) for (var k in headers) if (headers.hasOwnProperty(k)) xhr.setRequestHeader(k, headers[k]);
    xhr.timeout = 30000;
    var started = Date.now(), finished = false;
    function done(err, data) {
      if (finished) return;
      finished = true;
      var line = method + ' ' + url + ' \u2192 ' + (err ? (err.kind + ' ' + err.status) : xhr.status) + ' (' + (Date.now() - started) + ' ms)';
      if (err) {
        line += ' ' + (xhr.getResponseHeader && xhr.getResponseHeader('content-type') || '') + ' ' +
          String(xhr.responseText || '').replace(/\s+/g, ' ').slice(0, 160);
      }
      dbg.log(err ? 'api-error' : 'api', line);
      safely('API callback', function () { cb(err, data); });
    }
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      var status = xhr.status, data = null, text = xhr.responseText || '';
      var ctype = xhr.getResponseHeader('content-type') || '';
      if (status === 0) return; // network/CORS failure or timeout: reported by onerror/ontimeout
      if (status === 403 && (xhr.getResponseHeader('cf-mitigated') === 'challenge' || /text\/html/i.test(ctype))) {
        return done({ kind: 'challenge', status: status });
      }
      var parsed = true;
      try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; parsed = false; }
      if (status === 401 && !retried && self.sitekey) {
        dbg.log('api', method + ' ' + url + ' \u2192 401, attesting');
        return self.attest(function (ok) {
          if (!ok) return done({ kind: 'attest', status: status, data: data });
          finished = true;
          self.request(method, url, body, headers, cb, true);
        });
      }
      if (status < 200 || status >= 300) return done({ kind: 'http', status: status, data: data });
      // A 200 HTML page here means the request hit the SPA shell or a challenge, not the API.
      if (!parsed) return done({ kind: 'format', status: status });
      done(null, data);
    };
    xhr.onerror = function () { done({ kind: 'network', status: 0 }); };
    xhr.ontimeout = function () { done({ kind: 'timeout', status: 0 }); };
    try {
      xhr.send(body != null ? JSON.stringify(body) : null);
    } catch (err) {
      done({ kind: 'network', status: 0, message: err && err.message });
    }
  },

  get: function (url, cb) { this.request('GET', url, null, null, cb); },

  // Mirrors the site's source gate: get a Turnstile token, POST it to /api/attest.
  attest: function (cb) {
    var self = this;
    if (this.attesting) { this.attesting.push(cb); return; }
    this.attesting = [cb];
    function done(ok) {
      var list = self.attesting || [];
      self.attesting = null;
      for (var i = 0; i < list.length; i++) list[i](ok);
    }
    turnstileToken(this.sitekey, function (token) {
      if (!token) return done(false);
      self.request('POST', '/api/attest', { token: token }, null, function (err) { done(!err); }, true);
    });
  }
};

function loadScript(src, cb) {
  var s = document.createElement('script');
  s.src = src;
  s.async = true;
  s.setAttribute('data-ntv', '1');
  s.onload = function () { cb(true); };
  s.onerror = function () { cb(false); };
  (document.head || document.documentElement).appendChild(s);
}

var turnstileWidget = null;
function turnstileToken(sitekey, cb) {
  var finished = false, box;
  function finish(tok) {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    if (box) box.classList.remove('is-visible');
    cb(tok || null);
  }
  var timer = setTimeout(function () { finish(null); }, 45000);
  function render() {
    var ts = window.turnstile;
    if (!ts) return finish(null);
    box = $('#ntv-turnstile');
    if (!box) {
      box = el('div', 'ntv-turnstile');
      box.id = 'ntv-turnstile';
      box.appendChild(el('p', '', 'Quick check from NOVA. If a box appears, tick it with the Magic Remote pointer.'));
      box.appendChild(el('div', 'ntv-turnstile-slot'));
      document.body.appendChild(box);
    }
    box.classList.add('is-visible');
    try {
      if (turnstileWidget != null) ts.remove(turnstileWidget);
      turnstileWidget = ts.render($('.ntv-turnstile-slot', box), {
        sitekey: sitekey,
        appearance: 'interaction-only',
        callback: function (t) { finish(t); },
        'error-callback': function () { finish(null); },
        'timeout-callback': function () { finish(null); },
        'unsupported-callback': function () { finish(null); }
      });
    } catch (e) { finish(null); }
  }
  if (window.turnstile) render();
  else loadScript('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', function (ok) {
    if (ok) render(); else finish(null);
  });
}

/* ------------------------------------------------------- spatial navigation */

var nav = {
  current: null,
  rowMemory: {},

  scope: function () {
    var layers = $all('.ntv-layer.is-open');
    if (layers.length) return layers[layers.length - 1];
    var views = $all('.ntv-view');
    return views.length ? views[views.length - 1] : document.body;
  },

  candidates: function (scope) {
    var list = $all('.ntv-f', scope || this.scope()), out = [];
    var vw = window.innerWidth, vh = window.innerHeight;
    for (var i = 0; i < list.length; i++) {
      var r = list[i].getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      if (list[i].getAttribute('aria-hidden') === 'true' || list[i].disabled) continue;
      // Rows scroll horizontally, so off-screen cards are valid targets; skip only
      // elements far outside the scroll area.
      if (r.bottom < -vh * 3 || r.top > vh * 4 || r.right < -vw * 6 || r.left > vw * 8) continue;
      out.push({ el: list[i], r: r });
    }
    return out;
  },

  focus: function (target, opts) {
    if (!target) return;
    var prev = this.current;
    if (prev && prev !== target) {
      prev.classList.remove('is-focused');
      if (prev.tagName === 'INPUT' && document.activeElement === prev) prev.blur();
    }
    this.current = target;
    target.classList.add('is-focused');
    if (target.tagName === 'INPUT' && !(opts && opts.noKeyboard)) {
      try { target.focus(); } catch (e) { /* ignore */ }
    }
    var row = closest(target, 'ntv-row');
    if (row && row.id) this.rowMemory[row.id] = target;
    this.reveal(target);
    lazy.schedule();
    var fn = target.ntvOnFocus;
    if (fn) fn(target);
  },

  reveal: function (target) {
    var scroller = closest(target.parentNode, 'ntv-hscroll');
    if (scroller) {
      var sr = scroller.getBoundingClientRect(), tr = target.getBoundingClientRect();
      var pad = sr.width * 0.06;
      if (tr.left < sr.left + pad) scroller.scrollLeft -= (sr.left + pad - tr.left);
      else if (tr.right > sr.right - pad) scroller.scrollLeft += (tr.right - (sr.right - pad));
    }
    var v = closest(target, 'ntv-vscroll');
    if (v) {
      var vr = v.getBoundingClientRect(), r = target.getBoundingClientRect();
      var top = vr.top + vr.height * 0.18, bottom = vr.bottom - vr.height * 0.12;
      if (target.getAttribute('data-ntv-top') === '1') v.scrollTop = 0;
      else if (r.top < top) v.scrollTop -= (top - r.top);
      else if (r.bottom > bottom) v.scrollTop += Math.min(r.bottom - bottom, r.top - top);
    }
  },

  ensure: function () {
    var scope = this.scope();
    if (this.current && document.documentElement.contains(this.current) && scope.contains(this.current)) return true;
    var pref = $('.ntv-autofocus', scope);
    var c = pref ? null : this.candidates(scope);
    var t = pref || (c && c.length ? this.pickFirst(c) : null);
    if (t) { this.focus(t, { noKeyboard: true }); return true; }
    return false;
  },

  pickFirst: function (c) {
    var best = null, bs = Infinity;
    for (var i = 0; i < c.length; i++) {
      var s = c[i].r.top * 3 + c[i].r.left;
      if (c[i].r.top >= -2 && s < bs) { bs = s; best = c[i].el; }
    }
    return best || c[0].el;
  },

  move: function (dir) {
    if (!this.ensure()) return false;
    var cur = this.current, cr = cur.getBoundingClientRect();
    var c = this.candidates(), best = null, bestScore = Infinity;
    var cx = (cr.left + cr.right) / 2, cy = (cr.top + cr.bottom) / 2;
    for (var i = 0; i < c.length; i++) {
      var o = c[i];
      if (o.el === cur) continue;
      var r = o.r, primary, overlap, secondary;
      var ox = (r.left + r.right) / 2, oy = (r.top + r.bottom) / 2;
      if (dir === 'left' || dir === 'right') {
        primary = dir === 'right' ? r.left - cr.right : cr.left - r.right;
        if ((dir === 'right' ? ox <= cx + 1 : ox >= cx - 1)) continue;
        overlap = Math.min(r.bottom, cr.bottom) - Math.max(r.top, cr.top);
        // Sideways moves stay in the same horizontal band (a row); never jump rows.
        if (overlap <= 0 && Math.abs(oy - cy) > Math.max(cr.height, r.height)) continue;
        secondary = overlap > 0 ? 0 : Math.abs(oy - cy);
      } else {
        primary = dir === 'down' ? r.top - cr.bottom : cr.top - r.bottom;
        if ((dir === 'down' ? oy <= cy + 1 : oy >= cy - 1)) continue;
        overlap = Math.min(r.right, cr.right) - Math.max(r.left, cr.left);
        secondary = overlap > 0 ? 0 : Math.abs(ox - cx);
      }
      if (primary < -cr.height * 0.5 && primary < -cr.width * 0.5) continue;
      var score = Math.max(primary, 0) + secondary * 2.5 - (overlap > 0 ? Math.min(overlap, 40) : 0);
      if (score < bestScore) { bestScore = score; best = o.el; }
    }
    // Leaving the top bar enters content at its top-left; returning lands on the active tab.
    if (best && dir === 'down' && cur.getAttribute('data-ntv-top') === '1') {
      var below = [];
      for (var b = 0; b < c.length; b++) {
        if (c[b].el.getAttribute('data-ntv-top') !== '1' && c[b].r.top >= cr.bottom - 1) below.push(c[b]);
      }
      if (below.length) best = this.pickFirst(below);
    } else if (best && dir === 'up' && best.getAttribute('data-ntv-top') === '1') {
      var activeTab = $('.ntv-tab.is-active', this.scope());
      if (activeTab) best = activeTab;
    }
    if (best && (dir === 'up' || dir === 'down')) {
      var row = closest(best, 'ntv-row');
      if (row && row !== closest(cur, 'ntv-row')) {
        var mem = row.id && this.rowMemory[row.id];
        var activeInRow = $('.ntv-f.is-active', row);
        if (mem && row.contains(mem)) best = mem;
        else if (activeInRow) best = activeInRow;
      }
    }
    if (best) { this.focus(best); return true; }
    return false;
  },

  release: function () {
    var t = this.current;
    if (t) {
      t.classList.remove('is-focused');
      if (t.tagName === 'INPUT' && document.activeElement === t) t.blur();
    }
    this.current = null;
    return t;
  },

  lastActivate: 0,

  // via: what triggered it (keydown, keyup, click). One OK press can arrive as both a
  // key event and a click on webOS, so near-simultaneous activations collapse into one.
  activate: function (via) {
    if (!this.ensure()) { dbg.log('ok', (via || '?') + ': nothing focused'); toast('Nothing is selected. Use the arrows first.'); return; }
    var t = this.current, now = Date.now();
    if (now - this.lastActivate < 400) { dbg.log('ok', (via || '?') + ': ignored duplicate'); return; }
    this.lastActivate = now;
    dbg.log('ok', (via || '?') + ' \u2192 ' + describe(t));
    if (t.ntvAction) safely('opening ' + describe(t), function () { t.ntvAction(t); });
    else if (t.tagName === 'INPUT') { try { t.focus(); } catch (e) { /* ignore */ } }
    else dbg.log('ok', 'focused element has no action');
  }
};

function focusable(node, action) {
  node.classList.add('ntv-f');
  if (action) node.ntvAction = action;
  return node;
}

/* ------------------------------------------------------------ toast/OSD */

var toastTimer = null;
function toast(msg, ms) {
  var t = $('#ntv-toast');
  if (!t) { t = el('div', 'ntv-toast'); t.id = 'ntv-toast'; document.body.appendChild(t); }
  t.textContent = msg;
  t.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { t.classList.remove('is-visible'); }, ms || 2600);
}

/* ------------------------------------------------------------------ views */

var app = {
  root: null,
  stack: [],
  exitArmed: 0,

  push: function (view) {
    var top = this.stack[this.stack.length - 1];
    var prevFocus = nav.release();
    if (top) {
      top.lastFocus = prevFocus;
      top.node.classList.add('is-hidden');
      if (top.onHide) top.onHide();
    }
    view.node.classList.add('ntv-view');
    this.root.appendChild(view.node);
    this.stack.push(view);
    if (view.onShow) view.onShow();
    nav.ensure();
    lazy.schedule();
  },

  replaceTop: function (view) {
    var top = this.stack.pop();
    nav.release();
    if (top) { if (top.onDestroy) top.onDestroy(); top.node.parentNode.removeChild(top.node); }
    this.push(view);
  },

  pop: function () {
    if (this.stack.length <= 1) return false;
    var top = this.stack.pop();
    nav.release();
    if (top.onDestroy) top.onDestroy();
    if (top.node.parentNode) top.node.parentNode.removeChild(top.node);
    var v = this.stack[this.stack.length - 1];
    v.node.classList.remove('is-hidden');
    if (v.onShow) v.onShow();
    if (v.lastFocus && v.node.contains(v.lastFocus)) nav.focus(v.lastFocus, { noKeyboard: true });
    else nav.ensure();
    lazy.schedule();
    return true;
  },

  goTab: function (name) {
    while (this.stack.length > 1) {
      var top = this.stack.pop();
      if (top.onDestroy) top.onDestroy();
      if (top.node.parentNode) top.node.parentNode.removeChild(top.node);
    }
    var main = this.stack[0];
    main.node.classList.remove('is-hidden');
    main.show(name);
  },

  back: function () {
    var layer = $all('.ntv-layer.is-open').pop();
    if (layer) { closeLayer(layer); return; }
    var top = this.stack[this.stack.length - 1];
    if (top && top.onBack && top.onBack()) return;
    if (this.pop()) return;
    var now = Date.now();
    if (now - this.exitArmed < 2500) { exitApp(); return; }
    this.exitArmed = now;
    toast('Press BACK again to exit NOVA');
  }
};

function exitApp() {
  try { if (window.webOS && window.webOS.platformBack) { window.webOS.platformBack(); return; } } catch (e) { /* ignore */ }
  window.close();
}

function openLayer(layer) {
  layer.ntvReturn = nav.release();
  layer.classList.add('is-open');
  nav.ensure();
}
function closeLayer(layer) {
  layer.classList.remove('is-open');
  if (layer.ntvOnClose) layer.ntvOnClose();
  nav.release();
  if (layer.ntvReturn && document.documentElement.contains(layer.ntvReturn)) nav.focus(layer.ntvReturn, { noKeyboard: true });
  else nav.ensure();
  if (layer.getAttribute('data-ntv-temp') === '1' && layer.parentNode) layer.parentNode.removeChild(layer);
}

function card(item, opts) {
  opts = opts || {};
  var c = el('div', 'ntv-card' + (opts.wide ? ' ntv-card-wide' : ''));
  var art = el('div', 'ntv-card-art');
  var src = opts.wide ? img(item.backdropPath, SIZE.wide) || img(item.posterPath, SIZE.poster) : img(item.posterPath, SIZE.poster);
  if (src) {
    art.appendChild(lazy.make(src));
  } else {
    art.appendChild(el('span', 'ntv-card-noart', titleOf(item)));
  }
  if (opts.rank) art.appendChild(el('span', 'ntv-rank', String(opts.rank)));
  c.appendChild(art);
  var meta = el('div', 'ntv-card-meta');
  meta.appendChild(el('div', 'ntv-card-title', titleOf(item)));
  var sub = [];
  if (yearOf(item)) sub.push(yearOf(item));
  if (item.voteAverage) sub.push('\u2605 ' + Number(item.voteAverage).toFixed(1));
  sub.push(typeOf(item) === 'show' ? 'Series' : 'Movie');
  meta.appendChild(el('div', 'ntv-card-sub', sub.join(' \u00b7 ')));
  c.appendChild(meta);
  c.setAttribute('data-ntv-key', 'card-' + typeOf(item) + '-' + item.tmdbId);
  return focusable(c, function () { openDetail(item); });
}

var rowSeq = 0;
function row(title, items, opts) {
  var r = el('section', 'ntv-row');
  r.id = 'ntv-row-' + (++rowSeq);
  r.appendChild(el('h2', 'ntv-row-title', title));
  var scroller = el('div', 'ntv-hscroll');
  var track = el('div', 'ntv-track');
  for (var i = 0; i < items.length && i < ROW_MAX; i++) {
    track.appendChild(card(items[i], { wide: opts && opts.wide, rank: opts && opts.ranked ? i + 1 : 0 }));
  }
  scroller.appendChild(track);
  r.appendChild(scroller);
  return r;
}

function spinner() { return el('div', 'ntv-spinner'); }

function errorBox(err, retry) {
  var box = el('div', 'ntv-error');
  var msg = 'Something went wrong talking to NOVA.';
  if (err && err.kind === 'challenge') msg = 'NOVA needs to confirm you are human (Cloudflare check).';
  else if (err && err.kind === 'attest') msg = 'NOVA\u2019s bot check did not complete on this TV.';
  else if (err && err.kind === 'timeout') msg = 'NOVA took too long to respond.';
  else if (err && err.kind === 'network') msg = 'Could not reach NOVA (network error).';
  else if (err && err.kind === 'format') msg = 'NOVA answered with a web page instead of data. The site may have changed.';
  else if (!err) msg = 'NOVA returned no data for this title.';
  else if (err && err.status === 429) msg = (err.data && err.data.message) || 'NOVA is limiting requests right now. Try again later.';
  else if (err && err.status === 402) msg = 'This title is only available to NOVA members.';
  else if (err && err.status) msg += ' (HTTP ' + err.status + ')';
  box.appendChild(el('p', '', msg));
  box.appendChild(el('p', 'ntv-error-hint', 'Press YELLOW for diagnostics.'));
  var actions = el('div', 'ntv-actions');
  if (err && err.kind === 'challenge') {
    actions.appendChild(button('Verify now', function () { location.href = '/?ntv=verify'; }, 'primary'));
  }
  if (retry) actions.appendChild(button('Try again', retry, err && err.kind === 'challenge' ? '' : 'primary'));
  box.appendChild(actions);
  return box;
}

function button(label, action, variant) {
  var b = el('div', 'ntv-btn' + (variant ? ' ntv-btn-' + variant : ''), label);
  return focusable(b, action);
}

/* Main view: top nav + tab content (home, movies, shows, search). */
function MainView() {
  var self = this;
  this.node = el('div', 'ntv-main');
  var bar = el('header', 'ntv-topbar');
  var brand = el('div', 'ntv-brand');
  brand.appendChild(el('span', 'ntv-brand-star', '\u2726'));
  brand.appendChild(el('span', '', 'NOVA'));
  bar.appendChild(brand);
  var tabs = el('nav', 'ntv-tabs');
  this.tabs = {};
  var names = [['home', 'Home'], ['movies', 'Movies'], ['shows', 'Series'], ['search', 'Search'], ['settings', 'Settings']];
  for (var i = 0; i < names.length; i++) {
    (function (n) {
      var t = focusable(el('div', 'ntv-tab', n[1]), function () { self.show(n[0]); });
      t.setAttribute('data-ntv-top', '1');
      self.tabs[n[0]] = t;
      tabs.appendChild(t);
    })(names[i]);
  }
  bar.appendChild(tabs);
  this.node.appendChild(bar);
  this.body = el('div', 'ntv-body ntv-vscroll');
  this.node.appendChild(this.body);
  this.cache = {};
  this.active = null;
}

MainView.prototype.show = function (name) {
  if (this.active === name && this.cache[name]) {
    nav.focus(this.tabs[name], { noKeyboard: true });
    return;
  }
  for (var k in this.tabs) if (this.tabs.hasOwnProperty(k)) this.tabs[k].classList.toggle('is-active', k === name);
  var prev = this.active && this.cache[this.active];
  if (prev) {
    if (LOWMEM && this.active !== 'home') {
      if (prev.destroy) prev.destroy();
      if (prev.node.parentNode) prev.node.parentNode.removeChild(prev.node);
      delete this.cache[this.active];
    } else {
      prev.node.classList.add('is-hidden');
    }
  }
  this.active = name;
  var pane = this.cache[name];
  if (!pane) {
    pane = name === 'home' ? new HomePane() : name === 'search' ? new SearchPane()
      : name === 'settings' ? new SettingsPane() : new BrowsePane(name);
    this.cache[name] = pane;
    this.body.appendChild(pane.node);
  }
  pane.node.classList.remove('is-hidden');
  this.body.scrollTop = 0;
  nav.focus(this.tabs[name], { noKeyboard: true });
  lazy.schedule();
};

MainView.prototype.onBack = function () {
  if (this.active !== 'home') { this.show('home'); return true; }
  var homeTab = this.tabs.home;
  if (nav.current !== homeTab && this.body.scrollTop > 0) { this.body.scrollTop = 0; nav.focus(homeTab, { noKeyboard: true }); return true; }
  return false;
};

function HomePane() {
  this.node = el('div', 'ntv-pane ntv-home');
  this.load();
}
HomePane.prototype.load = function () {
  var self = this, node = this.node;
  clearNode(node);
  node.appendChild(spinner());
  var parts = {}, pending = 4, firstErr = null;
  function got(key) {
    return function (err, data) {
      if (err && !firstErr) firstErr = err;
      parts[key] = (data && data.results) || [];
      if (--pending === 0) self.render(parts, firstErr);
    };
  }
  api.get('/api/trending?type=all', got('trending'));
  api.get('/api/movies?sort=popularity&limit=18&count=0', got('popular'));
  api.get('/api/shows?sort=voteAverage&limit=18&count=0', got('shows'));
  api.get('/api/movies?sort=releaseDate&limit=18&count=0', got('newest'));
};
HomePane.prototype.render = function (p, err) {
  var self = this, node = this.node;
  clearNode(node);
  if (!p.trending.length && !p.popular.length && !p.shows.length) {
    node.appendChild(errorBox(err, function () { self.load(); }));
    if (app.stack.length === 1) { nav.release(); nav.ensure(); }
    return;
  }
  var featured = null;
  for (var i = 0; i < p.trending.length; i++) if (p.trending[i].backdropPath) { featured = p.trending[i]; break; }
  if (featured) node.appendChild(hero(featured));
  if (p.trending.length) node.appendChild(row('Trending today', p.trending.slice(0, 10), { ranked: true }));
  if (p.popular.length) node.appendChild(row('Popular movies', p.popular));
  if (p.shows.length) node.appendChild(row('Top rated series', p.shows));
  if (p.newest.length) node.appendChild(row('New releases', p.newest));
  var hist = lsGet('ntv_history', []);
  if (hist.length) node.insertBefore(row('Continue watching', hist.slice(0, 18)), node.children[1] || null);
};

function hero(item) {
  var h = el('section', 'ntv-hero');
  var bg = el('div', 'ntv-hero-bg');
  bg.appendChild(lazy.make(img(item.backdropPath, SIZE.hero)));
  h.appendChild(bg);
  var info = el('div', 'ntv-hero-info');
  info.appendChild(el('div', 'ntv-hero-kicker', (typeOf(item) === 'show' ? 'Series' : 'Movie') + (yearOf(item) ? ' \u00b7 ' + yearOf(item) : '')));
  info.appendChild(el('h1', 'ntv-hero-title', titleOf(item)));
  if (item.overview) info.appendChild(el('p', 'ntv-hero-overview', item.overview));
  var actions = el('div', 'ntv-actions');
  actions.appendChild(button('\u25B6  Play', function () {
    if (typeOf(item) === 'show') openDetail(item); else openPlayer({ type: 'movie', tmdbId: item.tmdbId, item: item });
  }, 'primary'));
  actions.appendChild(button('More info', function () { openDetail(item); }));
  info.appendChild(actions);
  h.appendChild(info);
  return h;
}

function BrowsePane(kind) {
  this.kind = kind;
  this.sort = 'popularity';
  this.page = 0;
  this.totalPages = 1;
  this.node = el('div', 'ntv-pane ntv-browse');
  var self = this;
  var filters = el('div', 'ntv-filters ntv-row');
  filters.id = 'ntv-filters-' + kind;
  var sorts = [['popularity', 'Popular'], ['voteAverage', 'Top rated'], ['releaseDate', 'Newest']];
  this.sortBtns = [];
  for (var i = 0; i < sorts.length; i++) {
    (function (s) {
      var b = focusable(el('div', 'ntv-chip', s[1]), function () { self.setSort(s[0]); });
      b.setAttribute('data-sort', s[0]);
      self.sortBtns.push(b);
      filters.appendChild(b);
    })(sorts[i]);
  }
  this.node.appendChild(el('h1', 'ntv-pane-title', kind === 'shows' ? 'Series' : 'Movies'));
  this.node.appendChild(filters);
  this.grid = el('div', 'ntv-grid');
  this.node.appendChild(this.grid);
  this.more = el('div', 'ntv-more');
  this.node.appendChild(this.more);
  this.setSort('popularity');
}
BrowsePane.prototype.setSort = function (s) {
  this.sort = s;
  for (var i = 0; i < this.sortBtns.length; i++) this.sortBtns[i].classList.toggle('is-active', this.sortBtns[i].getAttribute('data-sort') === s);
  clearNode(this.grid);
  this.page = 0;
  this.loadMore();
};
BrowsePane.prototype.loadMore = function (target) {
  var self = this, page = target || this.page + 1, sort = this.sort;
  clearNode(this.more);
  this.more.appendChild(spinner());
  api.get('/api/' + this.kind + '?page=' + page + '&sort=' + sort, function (err, data) {
    if (self.destroyed || sort !== self.sort) return;
    clearNode(self.more);
    if (err) { self.more.appendChild(errorBox(err, function () { self.loadMore(page); })); return; }
    self.page = page;
    self.totalPages = (data && data.totalPages) || 1;
    fillGrid(self, (data && data.results) || [], page, self.totalPages, function (n) { self.loadMore(n); }, 'Load more');
  });
};
BrowsePane.prototype.destroy = function () { this.destroyed = true; };

// Appends a page of cards, or in low memory mode replaces the grid with that page and
// offers previous/next buttons, so a long browse never piles up hundreds of cards.
function fillGrid(pane, items, page, total, go, moreLabel) {
  var grid = pane.grid, more = pane.more, firstNew = null;
  var fromControls = !!(nav.current && more.contains(nav.current));
  if (LOWMEM) clearNode(grid);
  for (var i = 0; i < items.length; i++) {
    var c = card(items[i]);
    if (!firstNew) firstNew = c;
    grid.appendChild(c);
  }
  clearNode(more);
  if (LOWMEM) {
    if (page > 1) more.appendChild(button('\u25C0  Previous page', function () { go(page - 1); }));
    if (total > 1) more.appendChild(el('span', 'ntv-page-label', 'Page ' + page + ' of ' + total));
    if (page < total && items.length) more.appendChild(button('Next page  \u25B6', function () { go(page + 1); }));
    if (page > 1 || fromControls) {
      var scroller = closest(grid, 'ntv-vscroll');
      if (scroller) scroller.scrollTop = 0;
      if (firstNew) nav.focus(firstNew);
    }
  } else {
    if (page < total && items.length) more.appendChild(button(moreLabel, function () { go(page + 1); }));
    if (page > 1 && firstNew) nav.focus(firstNew);
  }
  lazy.schedule();
}

function SearchPane() {
  var self = this;
  this.node = el('div', 'ntv-pane ntv-search');
  var bar = el('div', 'ntv-searchbar');
  var input = el('input', 'ntv-input');
  input.type = 'search';
  input.placeholder = 'Search movies and series';
  input.setAttribute('autocomplete', 'off');
  focusable(input);
  this.input = input;
  bar.appendChild(input);
  bar.appendChild(button('Search', function () { self.run(); }, 'primary'));
  this.node.appendChild(bar);
  this.status = el('p', 'ntv-search-status', 'Press OK on the search box to open the keyboard.');
  this.node.appendChild(this.status);
  this.grid = el('div', 'ntv-grid');
  this.node.appendChild(this.grid);
  this.more = el('div', 'ntv-more');
  this.node.appendChild(this.more);
  this.timer = null;
  input.addEventListener('input', function () {
    clearTimeout(self.timer);
    self.timer = setTimeout(function () { self.run(); }, 700);
  });
  input.addEventListener('keydown', function (e) {
    if (e.keyCode === KEY.ENTER) { clearTimeout(self.timer); self.run(); input.blur(); }
  });
  this.query = '';
}
SearchPane.prototype.run = function (page) {
  var self = this, q = (this.input.value || '').replace(/^\s+|\s+$/g, '');
  page = page || 1;
  if (!q) return;
  if (page === 1) { clearNode(this.grid); this.query = q; }
  clearNode(this.more);
  this.more.appendChild(spinner());
  this.status.textContent = 'Searching for \u201c' + q + '\u201d\u2026';
  api.get('/api/search?search=' + encodeURIComponent(q) + '&page=' + page, function (err, data) {
    if (self.destroyed || q !== self.query) return;
    clearNode(self.more);
    if (err) { self.more.appendChild(errorBox(err, function () { self.run(page); })); return; }
    var items = (data && data.results) || [];
    var total = (data && (data.totalCount || data.totalResults)) || items.length;
    self.status.textContent = total ? total + ' results for \u201c' + q + '\u201d' : 'No results for \u201c' + q + '\u201d';
    fillGrid(self, items, page, (data && data.totalPages) || 1, function (n) { self.run(n); }, 'More results');
  });
};
SearchPane.prototype.destroy = function () { this.destroyed = true; clearTimeout(this.timer); };

function SettingsPane() {
  this.node = el('div', 'ntv-pane ntv-settings');
  this.node.appendChild(el('h1', 'ntv-pane-title', 'Settings'));
  var list = el('div', 'ntv-settings-list');
  var sizes = [['1', 'Normal'], ['1.15', 'Large'], ['1.3', 'Extra large']];
  var sizeRow = el('div', 'ntv-setting ntv-row');
  sizeRow.id = 'ntv-setting-size';
  sizeRow.appendChild(el('span', 'ntv-setting-label', 'Text size'));
  var current = String(lsGet('ntv_scale', 1));
  var chips = [];
  for (var i = 0; i < sizes.length; i++) {
    (function (s) {
      var chip = focusable(el('div', 'ntv-chip' + (s[0] === current ? ' is-active' : ''), s[1]), function () {
        lsSet('ntv_scale', Number(s[0]));
        applyScale();
        for (var j = 0; j < chips.length; j++) chips[j].classList.toggle('is-active', chips[j] === chip);
      });
      chips.push(chip);
      sizeRow.appendChild(chip);
    })(sizes[i]);
  }
  list.appendChild(sizeRow);
  var autoRow = el('div', 'ntv-setting ntv-row');
  autoRow.id = 'ntv-setting-autonext';
  autoRow.appendChild(el('span', 'ntv-setting-label', 'Auto-play next episode'));
  var auto = focusable(el('div', 'ntv-chip'), function () {
    lsSet('ntv_autonext', !lsGet('ntv_autonext', true));
    auto.textContent = lsGet('ntv_autonext', true) ? 'On' : 'Off';
  });
  auto.textContent = lsGet('ntv_autonext', true) ? 'On' : 'Off';
  autoRow.appendChild(auto);
  list.appendChild(autoRow);
  var audioRow = el('div', 'ntv-setting ntv-row');
  audioRow.id = 'ntv-setting-audio';
  audioRow.appendChild(el('span', 'ntv-setting-label', 'Preferred audio'));
  var audios = [['english', 'English'], ['original', 'Original'], ['spanish', 'Spanish'], ['french', 'French'], ['hindi', 'Hindi']];
  var curAudio = audioPref(), audioChips = [];
  for (var a = 0; a < audios.length; a++) {
    (function (opt) {
      var chip = focusable(el('div', 'ntv-chip' + (opt[0] === curAudio ? ' is-active' : ''), opt[1]), function () {
        lsSet('ntv_audio', opt[0]);
        for (var j = 0; j < audioChips.length; j++) audioChips[j].classList.toggle('is-active', audioChips[j] === chip);
        toast('Preferred audio: ' + opt[1]);
      });
      chip.setAttribute('data-audio', opt[0]);
      audioChips.push(chip);
      audioRow.appendChild(chip);
    })(audios[a]);
  }
  list.appendChild(audioRow);
  var clearRow = el('div', 'ntv-setting ntv-row');
  clearRow.id = 'ntv-setting-clear';
  clearRow.appendChild(el('span', 'ntv-setting-label', 'Watch history'));
  clearRow.appendChild(button('Clear', function () {
    lsSet('ntv_history', []);
    lsSet('ntv_progress', {});
    toast('Watch history cleared');
  }));
  list.appendChild(clearRow);
  var memRow = el('div', 'ntv-setting ntv-row');
  memRow.id = 'ntv-setting-lowmem';
  memRow.appendChild(el('span', 'ntv-setting-label', 'Low memory mode'));
  memRow.appendChild(button(LOWMEM ? 'On' : 'Off', function () {
    lsSet('ntv_lowmem', !LOWMEM);
    toast('Low memory mode ' + (LOWMEM ? 'off' : 'on') + '. Reloading\u2026');
    setTimeout(function () { location.reload(); }, 600);
  }));
  memRow.appendChild(el('span', 'ntv-setting-note', 'Smaller images, paged lists, small video buffer. Recommended on webOS 4.x.'));
  list.appendChild(memRow);
  var diagRow = el('div', 'ntv-setting ntv-row');
  diagRow.id = 'ntv-setting-diag';
  diagRow.appendChild(el('span', 'ntv-setting-label', 'Troubleshooting'));
  diagRow.appendChild(button('Diagnostics', function () { dbg.toggle(); }));
  diagRow.appendChild(button('Reload', function () { location.reload(); }));
  list.appendChild(diagRow);
  this.node.appendChild(list);
  var help = el('div', 'ntv-help');
  help.appendChild(el('h2', '', 'Remote controls'));
  var lines = [
    'Arrows move, OK selects, BACK goes back (press twice on Home to exit).',
    'In the player: OK play/pause, \u25C0 \u25B6 seek 10 s, \u25B2 \u25BC show controls, \u23E9 \u23EA seek 30 s.',
    'RED: Home \u00b7 GREEN: Search \u00b7 BLUE: Settings \u00b7 YELLOW: diagnostics (last errors, API calls and key presses).',
    'The Magic Remote pointer works everywhere too.'
  ];
  for (var k = 0; k < lines.length; k++) help.appendChild(el('p', '', lines[k]));
  help.appendChild(el('p', 'ntv-version', 'NOVA for webOS v' + NTV_VERSION + ' \u00b7 ' + navigator.userAgent));
  this.node.appendChild(help);
}

/* ----------------------------------------------------------------- detail */

function openDetail(item) {
  if (!item || item.tmdbId == null) {
    dbg.log('error', 'card has no tmdbId: ' + JSON.stringify(item).slice(0, 200));
    toast('This title cannot be opened (missing id). Press YELLOW for details.', 5000);
    return;
  }
  dbg.log('nav', 'open ' + typeOf(item) + ' ' + item.tmdbId + ' ' + titleOf(item));
  var view;
  try {
    view = new DetailView(item);
  } catch (err) {
    reportError('title page', err);
    return;
  }
  app.push(view);
}

function namesOf(list) {
  if (!list) return '';
  if (typeof list === 'string') return list;
  if (!list.length || typeof list.slice !== 'function') return '';
  var out = [];
  for (var i = 0; i < list.length && out.length < 5; i++) {
    var n = list[i] && typeof list[i] === 'object' ? list[i].name : list[i];
    if (n != null && n !== '') out.push(String(n));
  }
  return out.join(', ');
}

function DetailView(item) {
  this.item = item;
  this.type = typeOf(item);
  this.node = el('div', 'ntv-detail ntv-vscroll');
  this.destroyed = false;
  this.render(item, true);
  var self = this;
  safely('loading title', function () { self.load(); });
}
DetailView.prototype.load = function () {
  var self = this;
  api.get('/api/' + (this.type === 'show' ? 'shows' : 'movies') + '/' + this.item.tmdbId, function (err, data) {
    if (self.destroyed) return;
    if (err || !data || typeof data !== 'object') {
      if (!self.data) {
        self.renderError(err);
        toast('Could not load details' + (err && err.status ? ' (HTTP ' + err.status + ')' : err ? ' (' + err.kind + ')' : '') + '. Press YELLOW for details.', 5000);
      }
      return;
    }
    if (data.result && typeof data.result === 'object' && !data.tmdbId) data = data.result;
    if (data.tmdbId == null) data.tmdbId = self.item.tmdbId;
    if (!data.type) data.type = self.item.type;
    self.data = data;
    if (app.stack[app.stack.length - 1] !== self) { if (!self.released) self.render(data, false); return; }
    var keep = nav.current && nav.current.getAttribute('data-ntv-key');
    self.render(data, false);
    var again = keep && $('[data-ntv-key="' + keep + '"]', self.node);
    nav.release();
    if (again) nav.focus(again, { noKeyboard: true }); else nav.ensure();
  });
  api.get('/api/recommendations?type=' + this.type + '&tmdbId=' + this.item.tmdbId, function (err, data) {
    if (self.destroyed) return;
    var items = (!err && data && (data.results || (Array.isArray(data) ? data : null))) || [];
    self.recs = items.slice(0, ROW_MAX);
    if (self.recs.length && self.recsSlot && !self.released) {
      clearNode(self.recsSlot);
      self.recsSlot.appendChild(row('More like this', self.recs));
    }
  });
};
DetailView.prototype.renderError = function (err) {
  var self = this;
  var slot = $('.ntv-detail-extra', this.node);
  if (slot) { clearNode(slot); slot.appendChild(errorBox(err, function () { self.load(); })); }
};
DetailView.prototype.render = function (d, partial) {
  var self = this, node = this.node;
  clearNode(node);
  var bg = el('div', 'ntv-detail-bg');
  if (d.backdropPath && SIZE.backdrop) bg.appendChild(lazy.make(img(d.backdropPath, SIZE.backdrop)));
  node.appendChild(bg);
  var top = el('div', 'ntv-detail-top');
  if (d.posterPath) top.appendChild(lazy.make(img(d.posterPath, SIZE.detailPoster), 'ntv-detail-poster'));
  var info = el('div', 'ntv-detail-info');
  info.appendChild(el('h1', 'ntv-detail-title', titleOf(d)));
  var meta = [];
  if (yearOf(d)) meta.push(yearOf(d));
  if (d.runtime && isFinite(d.runtime)) meta.push(Math.floor(d.runtime / 60) ? Math.floor(d.runtime / 60) + 'h ' + (d.runtime % 60) + 'm' : d.runtime + 'm');
  if (d.voteAverage) meta.push('\u2605 ' + Number(d.voteAverage).toFixed(1));
  if (d.seasons && d.seasons.length) meta.push(seasonList(d).length + ' season' + (seasonList(d).length === 1 ? '' : 's'));
  info.appendChild(el('div', 'ntv-detail-meta', meta.join('  \u00b7  ')));
  var genres = namesOf(d.genres);
  if (genres) info.appendChild(el('div', 'ntv-detail-genres', genres));
  if (d.overview) info.appendChild(el('p', 'ntv-detail-overview', d.overview));
  var director = namesOf(d.director);
  if (director) info.appendChild(el('div', 'ntv-detail-credit', 'Director: ' + director));
  var cast = namesOf(d.cast);
  if (cast) info.appendChild(el('div', 'ntv-detail-credit', 'Starring: ' + cast));
  var actions = el('div', 'ntv-actions');
  var resume = this.type === 'movie' ? progressFor('movie:' + d.tmdbId) : null;
  var play = button(resume ? '\u25B6  Resume ' + fmtTime(resume.t) : '\u25B6  Play', function () {
    if (self.type === 'show') {
      var first = self.firstEpisode();
      openPlayer({ type: 'show', tmdbId: d.tmdbId, item: d, season: first.season, episode: first.episode, show: self.data });
    } else {
      openPlayer({ type: 'movie', tmdbId: d.tmdbId, item: d });
    }
  }, 'primary');
  play.classList.add('ntv-autofocus');
  play.setAttribute('data-ntv-key', 'play');
  actions.appendChild(play);
  if (resume) {
    var restart = button('Start over', function () {
      openPlayer({ type: 'movie', tmdbId: d.tmdbId, item: d, startOver: true });
    });
    restart.setAttribute('data-ntv-key', 'restart');
    actions.appendChild(restart);
  }
  info.appendChild(actions);
  top.appendChild(info);
  node.appendChild(top);
  var extra = el('div', 'ntv-detail-extra');
  node.appendChild(extra);
  if (partial) extra.appendChild(spinner());
  if (this.type === 'show' && d.seasons && d.seasons.length) this.renderSeasons(extra, d);
  this.recsSlot = el('div', 'ntv-recs');
  node.appendChild(this.recsSlot);
  if (this.recs && this.recs.length) this.recsSlot.appendChild(row('More like this', this.recs));
};
function seasonList(d) {
  var out = [];
  for (var i = 0; i < (d.seasons || []).length; i++) {
    var s = d.seasons[i];
    if (s && s.episodes && s.episodes.length && typeof s.episodes.slice === 'function') out.push(s);
  }
  out.sort(function (a, b) {
    // Specials (season 0) go last.
    var an = a.seasonNumber || 999, bn = b.seasonNumber || 999;
    return an - bn;
  });
  return out;
}
DetailView.prototype.firstEpisode = function () {
  var d = this.data || this.item;
  var last = lsGet('ntv_lastep', {})[d.tmdbId];
  if (last) return last;
  var seasons = seasonList(d);
  if (!seasons.length) return { season: 1, episode: 1 };
  var eps = seasons[0].episodes.slice().sort(function (a, b) { return a.episodeNumber - b.episodeNumber; });
  return { season: seasons[0].seasonNumber, episode: eps[0].episodeNumber };
};
DetailView.prototype.renderSeasons = function (wrap, d) {
  var self = this;
  var seasons = seasonList(d);
  clearNode(wrap);
  if (!seasons.length) return;
  var chosen = this.season;
  if (chosen == null) chosen = this.firstEpisode().season;
  var tabs = el('div', 'ntv-season-tabs ntv-row ntv-hscroll');
  tabs.id = 'ntv-seasons-' + d.tmdbId;
  var track = el('div', 'ntv-track');
  for (var i = 0; i < seasons.length; i++) {
    (function (s) {
      var t = focusable(el('div', 'ntv-chip' + (s.seasonNumber === chosen ? ' is-active' : ''),
        s.seasonNumber ? 'Season ' + s.seasonNumber : 'Specials'), function () {
        self.season = s.seasonNumber;
        self.renderSeasons(wrap, d);
        var again = $('[data-ntv-key="season-' + s.seasonNumber + '"]', wrap);
        if (again) nav.focus(again);
      });
      t.setAttribute('data-ntv-key', 'season-' + s.seasonNumber);
      track.appendChild(t);
    })(seasons[i]);
  }
  tabs.appendChild(track);
  wrap.appendChild(tabs);
  var season = seasons[0];
  for (var j = 0; j < seasons.length; j++) if (seasons[j].seasonNumber === chosen) season = seasons[j];
  var list = el('div', 'ntv-episodes');
  var eps = season.episodes.slice().sort(function (a, b) { return a.episodeNumber - b.episodeNumber; });
  var now = Date.now();
  for (var k = 0; k < eps.length; k++) {
    (function (ep) {
      var aired = !ep.airDate || new Date(ep.airDate).getTime() <= now;
      var e = el('div', 'ntv-episode' + (aired ? '' : ' is-upcoming'));
      var art = el('div', 'ntv-episode-art');
      if (ep.stillPath) art.appendChild(lazy.make(img(ep.stillPath, SIZE.still)));
      var p = progressFor('show:' + d.tmdbId + ':' + season.seasonNumber + ':' + ep.episodeNumber);
      if (p && p.d) {
        var bar = el('div', 'ntv-episode-progress');
        var fill = el('div');
        fill.style.width = Math.min(100, Math.round(p.t / p.d * 100)) + '%';
        bar.appendChild(fill);
        art.appendChild(bar);
      }
      e.appendChild(art);
      var txt = el('div', 'ntv-episode-text');
      txt.appendChild(el('div', 'ntv-episode-title', ep.episodeNumber + '. ' + (ep.title || ep.name || 'Episode ' + ep.episodeNumber)));
      var sub = aired ? (ep.airDate || '') : 'Coming ' + (ep.airDate || 'soon');
      if (ep.runtime) sub += (sub ? ' \u00b7 ' : '') + ep.runtime + 'm';
      txt.appendChild(el('div', 'ntv-episode-sub', sub));
      if (ep.overview) txt.appendChild(el('p', 'ntv-episode-overview', ep.overview));
      e.appendChild(txt);
      e.setAttribute('data-ntv-key', 'ep-' + season.seasonNumber + '-' + ep.episodeNumber);
      focusable(e, function () {
        if (!aired) { toast('This episode has not aired yet'); return; }
        openPlayer({ type: 'show', tmdbId: d.tmdbId, item: d, season: season.seasonNumber, episode: ep.episodeNumber, show: d });
      });
      list.appendChild(e);
    })(eps[k]);
  }
  wrap.appendChild(list);
};
DetailView.prototype.onShow = function () {
  // Re-render to refresh resume labels after the player (and to rebuild a released page).
  var keep = this.focusKey || (this.lastFocus && this.lastFocus.getAttribute && this.lastFocus.getAttribute('data-ntv-key'));
  this.released = false;
  this.focusKey = null;
  if (this.data) this.render(this.data, false);
  else if (!this.node.firstChild) this.render(this.item, true);
  var again = keep && $('[data-ntv-key="' + keep + '"]', this.node);
  if (again) this.lastFocus = again;
};
// A title page under the player or another title page keeps only its data.
DetailView.prototype.onHide = function () {
  if (!LOWMEM) return;
  this.focusKey = this.lastFocus && this.lastFocus.getAttribute && this.lastFocus.getAttribute('data-ntv-key');
  this.lastFocus = null;
  this.recsSlot = null;
  this.released = true;
  clearNode(this.node);
};
DetailView.prototype.onDestroy = function () { this.destroyed = true; };

/* ---------------------------------------------------------------- progress */

function progressFor(key) {
  var p = lsGet('ntv_progress', {})[key];
  if (!p || !p.d || p.t < 30 || p.t > p.d - 90) return null;
  return p;
}
function saveProgress(key, t, d) {
  var all = lsGet('ntv_progress', {});
  all[key] = { t: Math.floor(t), d: Math.floor(d), at: Date.now() };
  var keys = Object.keys(all);
  if (keys.length > 300) {
    keys.sort(function (a, b) { return all[a].at - all[b].at; });
    for (var i = 0; i < keys.length - 300; i++) delete all[keys[i]];
  }
  lsSet('ntv_progress', all);
}
function rememberHistory(item, type) {
  var hist = lsGet('ntv_history', []);
  var slim = {
    tmdbId: item.tmdbId, type: type, title: titleOf(item), posterPath: item.posterPath,
    backdropPath: item.backdropPath, releaseDate: item.releaseDate || item.firstAirDate, voteAverage: item.voteAverage
  };
  var out = [slim];
  for (var i = 0; i < hist.length && out.length < ROW_MAX; i++) {
    if (!(hist[i].tmdbId === slim.tmdbId && hist[i].type === type)) out.push(hist[i]);
  }
  lsSet('ntv_history', out);
}

/* ------------------------------------------------------------------ player */

function openPlayer(opts) {
  app.push(new PlayerView(opts));
}

// Some NOVA HLS segments are MPEG-TS wrapped in a PNG header (and padded); the
// site's own player strips that before demuxing, and so must we.
var PNG_SIG = [137, 80, 78, 71];
function tsSyncOffset(u8) {
  var max = Math.min(u8.length - 752, 65536);
  for (var n = 0; n <= max; n++) {
    if (u8[n] === 71 && u8[n + 188] === 71 && u8[n + 376] === 71 && u8[n + 564] === 71) return n;
  }
  return -1;
}
function unwrapPngSegment(buf) {
  var u8 = new Uint8Array(buf);
  if (u8.length < 8) return null;
  for (var i = 0; i < 4; i++) if (u8[i] !== PNG_SIG[i]) return null;
  var start = tsSyncOffset(u8);
  if (start <= 0) return null;
  var chunks = [], from = start, pos = start;
  while (pos + 188 <= u8.length) {
    if (u8[pos] === 71) { pos += 188; continue; }
    if (pos > from) chunks.push(u8.subarray(from, pos));
    var next = tsSyncOffset(u8.subarray(pos));
    if (next < 0) break;
    pos += next;
    from = pos;
  }
  if (pos > from) chunks.push(u8.subarray(from, pos));
  if (!chunks.length) return null;
  var total = 0, j;
  for (j = 0; j < chunks.length; j++) total += chunks[j].byteLength;
  var out = new Uint8Array(total), off = 0;
  for (j = 0; j < chunks.length; j++) { out.set(chunks[j], off); off += chunks[j].byteLength; }
  return out.buffer;
}

function makeFragLoader(Base) {
  function NovaFragLoader(config) {
    this.inner = new Base(config);
  }
  NovaFragLoader.prototype.load = function (context, config, callbacks) {
    var onSuccess = callbacks.onSuccess;
    var wrapped = {};
    for (var k in callbacks) if (callbacks.hasOwnProperty(k)) wrapped[k] = callbacks[k];
    wrapped.onSuccess = function (response, stats, ctx, details) {
      try {
        if (response && response.data instanceof ArrayBuffer) {
          var fixed = unwrapPngSegment(response.data);
          if (fixed) response.data = fixed;
        }
      } catch (e) { /* pass through untouched */ }
      onSuccess(response, stats, ctx, details);
    };
    this.inner.load(context, config, wrapped);
  };
  NovaFragLoader.prototype.abort = function () { this.inner.abort(); };
  NovaFragLoader.prototype.destroy = function () { this.inner.destroy(); };
  var props = ['stats', 'context'];
  for (var i = 0; i < props.length; i++) {
    (function (p) {
      Object.defineProperty(NovaFragLoader.prototype, p, {
        get: function () { return this.inner[p]; },
        set: function (v) { this.inner[p] = v; }
      });
    })(props[i]);
  }
  NovaFragLoader.prototype.getCacheAge = function () { return this.inner.getCacheAge ? this.inner.getCacheAge() : null; };
  NovaFragLoader.prototype.getResponseHeader = function (n) { return this.inner.getResponseHeader ? this.inner.getResponseHeader(n) : null; };
  return NovaFragLoader;
}

var HlsCtor;
function getHls() {
  if (HlsCtor === undefined) {
    try { HlsCtor = NTV_LOAD_HLS() || null; } catch (e) { HlsCtor = null; }
  }
  return HlsCtor;
}

function isHlsSource(s) { return s.type === 'hls' || /\.m3u8(\?|$)/i.test(s.url || ''); }

// Audio languages. /api/sources returns every dub of a title at once, each tagged with
// `language` (and `origAudio` for the original track); the site picks among them on the client.
var LANG_ALIASES = {
  english: ['english', 'en', 'eng', 'english dub', 'english sub'],
  hindi: ['hindi', 'hin', 'hi'],
  tamil: ['tamil', 'tam', 'ta'],
  telugu: ['telugu', 'tel', 'te'],
  malayalam: ['malayalam', 'mal', 'ml'],
  kannada: ['kannada', 'kan', 'kn'],
  bengali: ['bengali', 'bangla', 'ben', 'bn'],
  marathi: ['marathi', 'mar', 'mr'],
  punjabi: ['punjabi', 'pan', 'pa'],
  gujarati: ['gujarati', 'guj', 'gu'],
  urdu: ['urdu', 'urd', 'ur'],
  latino: ['latino', 'latin', 'es-419', 'lat', 'spanish (latino)', 'latin american spanish'],
  spanish: ['spanish', 'espanol', 'espa\u00f1ol', 'castellano', 'spa', 'es'],
  ptbr: ['ptbr', 'pt-br', 'brazilian', 'portuguese (brazil)'],
  portuguese: ['portuguese', 'por', 'pt'],
  french: ['french', 'fran\u00e7ais', 'francais', 'fre', 'fra', 'fr'],
  german: ['german', 'deutsch', 'ger', 'deu', 'de'],
  italian: ['italian', 'italiano', 'ita', 'it'],
  russian: ['russian', 'rus', 'ru'],
  japanese: ['japanese', 'jpn', 'ja'],
  korean: ['korean', 'kor', 'ko'],
  chinese: ['chinese', 'mandarin', 'cantonese', 'chi', 'zho', 'zh'],
  arabic: ['arabic', 'ara', 'ar'],
  turkish: ['turkish', 'tur', 'tr']
};
var LANG_LABELS = { original: 'Original', ptbr: 'Portuguese (BR)', latino: 'Spanish (Latino)' };
var LANG_INDEX = (function () {
  var idx = {};
  for (var k in LANG_ALIASES) if (LANG_ALIASES.hasOwnProperty(k)) {
    for (var i = 0; i < LANG_ALIASES[k].length; i++) idx[LANG_ALIASES[k][i]] = k;
  }
  return idx;
})();

function langKey(raw) {
  var t = String(raw == null ? '' : raw).replace(/^\s+|\s+$/g, '').toLowerCase();
  if (!t || /original|^und$|^mul$/.test(t)) return 'original';
  if (LANG_INDEX[t]) return LANG_INDEX[t];
  var head = t.split(/[\s_(\-.,\/]+/)[0];
  if (t.indexOf('pt-br') === 0 || t.indexOf('pt_br') === 0) return 'ptbr';
  if (t.indexOf('es-419') === 0) return 'latino';
  for (var k in LANG_ALIASES) if (LANG_ALIASES.hasOwnProperty(k) && new RegExp('\\b' + k + '\\b').test(t)) return k;
  if (LANG_INDEX[head]) return LANG_INDEX[head];
  return head || 'original';
}
function langLabel(key) {
  if (LANG_LABELS[key]) return LANG_LABELS[key];
  return key.charAt(0).toUpperCase() + key.slice(1);
}
function sourceLang(s) { return s.origAudio === true ? 'original' : langKey(s.language || s.lang || s.audio); }
// Same rule as the site: untagged, "original" and English tracks are not dubs.
function isDub(s) { var k = sourceLang(s); return k !== 'original' && k !== 'english'; }
// "english" also accepts untagged/original sources, which are English for most titles.
function langMatches(key, pref) { return !!pref && (key === pref || (pref === 'english' && key === 'original')); }
function audioPref() { return lsGet('ntv_audio', 'english'); }

var PROVIDER_ORDER = 'falcon,viper,wolf,hydra,raven,onyx,storm,comet,titan,reef,lynx,cuevana,pelisplus,inkapelis,puma'.split(',');
function providerRank(s) {
  var p = String(s.provider || s.name || '').toLowerCase();
  for (var i = 0; i < PROVIDER_ORDER.length; i++) if (p.indexOf(PROVIDER_ORDER[i]) === 0) return i;
  return 500;
}
var codecCache = {};
function codecUnsupported(s) {
  var c = String(s.codecs || s.codec || '').toLowerCase();
  if (!c) return 0;
  var probe = /hevc|h\.?265|hvc1|hev1/.test(c) ? 'video/mp4; codecs="hvc1.1.6.L93.B0"' :
    /av1|av01/.test(c) ? 'video/mp4; codecs="av01.0.05M.08"' :
    /vp9|vp09/.test(c) ? 'video/webm; codecs="vp9"' : null;
  if (!probe) return 0;
  if (codecCache[probe] === undefined) {
    var ok = false;
    try { ok = !!(window.MediaSource && MediaSource.isTypeSupported && MediaSource.isTypeSupported(probe)); } catch (e) { /* ignore */ }
    try { ok = ok || !!document.createElement('video').canPlayType(probe); } catch (e2) { /* ignore */ }
    codecCache[probe] = ok;
  }
  return codecCache[probe] ? 0 : 1;
}
function qualityNum(q) { var m = /(\d{3,4})/.exec(String(q || '')); return m ? Number(m[1]) : 0; }
function isProxied(s) { return s.edge === 'vps' || /[?&]url=/.test(s.url || ''); }
function isDirect(s) { return s.direct === true || s.cdnDirect === true || /\/\/[^\/]+\/mpd\//.test(s.url || ''); }

// Mirrors the site's ordering: playable codec, preferred language, original/English before
// dubs, then server quality. One deliberate difference: MP4 outranks the provider order,
// because native progressive playback needs far less memory than hls.js/MSE on webOS 4.x.
function sortSources(list, pref) {
  var seen = {}, out = [];
  if (pref === undefined) pref = audioPref();
  for (var i = 0; i < list.length; i++) {
    var s = list[i];
    if (!s || !s.url || seen[s.url] || /^torrent$/i.test(s.provider || '')) continue;
    seen[s.url] = 1;
    s.__i = i;
    out.push(s);
  }
  function prefRank(s) { return pref && pref !== 'original' && !langMatches(sourceLang(s), pref) ? 1 : 0; }
  out.sort(function (a, b) {
    return codecUnsupported(a) - codecUnsupported(b) ||
      prefRank(a) - prefRank(b) ||
      (isDub(a) ? 1 : 0) - (isDub(b) ? 1 : 0) ||
      (isProxied(a) ? 1 : 0) - (isProxied(b) ? 1 : 0) ||
      (isDirect(a) ? 0 : 1) - (isDirect(b) ? 0 : 1) ||
      (isHlsSource(a) ? 1 : 0) - (isHlsSource(b) ? 1 : 0) ||
      providerRank(a) - providerRank(b) ||
      qualityNum(b.quality || b.height) - qualityNum(a.quality || a.height) ||
      a.__i - b.__i;
  });
  return out;
}

// Groups sources by audio language in list order (so the preferred group comes first).
function langGroups(sources) {
  var map = {}, out = [];
  for (var i = 0; i < sources.length; i++) {
    var k = sourceLang(sources[i]);
    if (!map[k]) { map[k] = { key: k, label: langLabel(k), dub: isDub(sources[i]), idxs: [] }; out.push(map[k]); }
    map[k].idxs.push(i);
  }
  return out;
}

function sourceLabel(s, i) {
  var parts = [s.name || s.provider || s.server || ('Server ' + (i + 1))];
  if (s.quality) parts.push(s.quality);
  else if (s.height) parts.push(s.height + 'p');
  parts.push(isHlsSource(s) ? 'HLS' : 'MP4');
  var k = sourceLang(s);
  if (isDub(s)) parts.push(langLabel(k) + ' dub');
  else if (k === 'english') parts.push('English');
  else if (s.origAudio === true || s.language) parts.push('Original audio');
  return parts.join(' \u00b7 ');
}

// Index of the audio track (hls.js or HTML5) that matches the first wanted language key.
function pickTrack(tracks, keys) {
  if (!tracks || tracks.length < 2 || !keys.length) return -1;
  for (var k = 0; k < keys.length; k++) {
    for (var i = 0; i < tracks.length; i++) {
      var t = tracks[i];
      var a = t.lang || t.language, b = t.name || t.label;
      if ((a && langKey(a) === keys[k]) || (b && langKey(b) === keys[k])) return i;
    }
  }
  return -1;
}
function trackLabel(t, i) {
  var a = t.name || t.label, b = t.lang || t.language;
  if (a && b && langLabel(langKey(b)).toLowerCase() !== String(a).toLowerCase()) return a + ' (' + b + ')';
  return a || (b ? langLabel(langKey(b)) : 'Track ' + (i + 1));
}

function PlayerView(opts) {
  var self = this;
  this.opts = opts;
  this.item = opts.item;
  this.sources = [];
  this.subtitles = [];
  this.deferredAudio = [];
  this.failed = {};
  this.langKey = null;
  this.index = -1;
  this.hls = null;
  this.osdTimer = null;
  this.stallTimer = null;
  this.saveTimer = null;
  this.destroyed = false;
  this.key = opts.type === 'show' ? 'show:' + opts.tmdbId + ':' + opts.season + ':' + opts.episode : 'movie:' + opts.tmdbId;

  this.node = el('div', 'ntv-player');
  var video = el('video', 'ntv-video');
  video.setAttribute('playsinline', '');
  video.preload = 'auto';
  this.video = video;
  this.node.appendChild(video);
  this.subsLayer = el('div', 'ntv-subs');
  this.node.appendChild(this.subsLayer);

  this.status = el('div', 'ntv-player-status');
  this.status.appendChild(spinner());
  this.statusText = el('p', '', 'Finding a source\u2026');
  this.status.appendChild(this.statusText);
  this.node.appendChild(this.status);

  var osd = el('div', 'ntv-osd');
  this.osd = osd;
  var head = el('div', 'ntv-osd-head');
  var title = titleOf(this.item);
  if (opts.type === 'show') title += '  \u00b7  S' + opts.season + ' E' + opts.episode;
  head.appendChild(el('div', 'ntv-osd-title', title));
  this.srcName = el('div', 'ntv-osd-src', '');
  head.appendChild(this.srcName);
  osd.appendChild(head);
  var foot = el('div', 'ntv-osd-foot');
  var bar = el('div', 'ntv-osd-bar');
  this.barFill = el('div', 'ntv-osd-fill');
  this.barBuf = el('div', 'ntv-osd-buf');
  bar.appendChild(this.barBuf);
  bar.appendChild(this.barFill);
  this.bar = focusable(bar, function () { self.toggle(); });
  bar.classList.add('ntv-autofocus');
  this.times = el('div', 'ntv-osd-times', '0:00 / 0:00');
  foot.appendChild(bar);
  foot.appendChild(this.times);
  var ctr = el('div', 'ntv-osd-controls ntv-row');
  ctr.id = 'ntv-osd-controls';
  this.playBtn = button('\u275A\u275A', function () { self.toggle(); }, 'icon');
  ctr.appendChild(button('\u21BA 10', function () { self.seekBy(-10); }, 'icon'));
  ctr.appendChild(this.playBtn);
  ctr.appendChild(button('10 \u21BB', function () { self.seekBy(10); }, 'icon'));
  this.audioBtn = button('Audio', function () { self.openAudio(); });
  ctr.appendChild(this.audioBtn);
  ctr.appendChild(button('Servers', function () { self.openSources(); }));
  this.subsBtn = button('Subtitles', function () { self.openSubtitles(); });
  ctr.appendChild(this.subsBtn);
  if (opts.type === 'show') {
    this.nextBtn = button('Next episode \u25B6', function () { self.next(); });
    ctr.appendChild(this.nextBtn);
  }
  foot.appendChild(ctr);
  osd.appendChild(foot);
  this.node.appendChild(osd);

  this.bindVideo();
  this.fetchSources();
  rememberHistory(this.item, opts.type);
  if (opts.type === 'show') {
    var last = lsGet('ntv_lastep', {});
    last[opts.tmdbId] = { season: opts.season, episode: opts.episode, at: Date.now() };
    var ids = Object.keys(last);
    if (ids.length > 100) {
      ids.sort(function (a, b) { return (last[a].at || 0) - (last[b].at || 0); });
      for (var i = 0; i < ids.length - 100; i++) delete last[ids[i]];
    }
    lsSet('ntv_lastep', last);
  }
}

PlayerView.prototype.bindVideo = function () {
  var self = this, v = this.video;
  function on(ev, fn) { v.addEventListener(ev, fn); }
  on('playing', function () {
    clearTimeout(self.stallTimer);
    self.status.classList.add('is-hidden');
    self.playBtn.textContent = '\u275A\u275A';
    self.bumpOsd();
  });
  on('pause', function () { self.playBtn.textContent = '\u25B6'; self.showOsd(true); self.persist(); });
  on('waiting', function () { self.armStall(25000); });
  // The bar is only drawn while the OSD is visible; showOsd() refreshes it.
  on('timeupdate', function () { if (self.osdVisible()) self.updateBar(); self.renderCue(); });
  on('progress', function () { if (self.osdVisible()) self.updateBar(); });
  on('loadedmetadata', function () {
    var p = self.opts.startOver ? null : progressFor(self.key);
    if (p && !self.resumed) {
      self.resumed = true;
      try { v.currentTime = p.t; } catch (e) { /* ignore */ }
      toast('Resuming from ' + fmtTime(p.t));
    }
    if (!self.hls) self.applyAudioTrack();
  });
  on('error', function () { self.fail('decode'); });
  on('ended', function () {
    self.persist(true);
    if (self.opts.type === 'show' && lsGet('ntv_autonext', true) && self.nextEpisode()) self.next();
    else app.pop();
  });
  this.saveTimer = setInterval(function () { self.persist(); }, 15000);
};

PlayerView.prototype.persist = function (finished) {
  var v = this.video;
  if (!v.duration || !isFinite(v.duration)) return;
  saveProgress(this.key, finished ? v.duration : v.currentTime, v.duration);
};

PlayerView.prototype.fetchSources = function (attempt) {
  var self = this, o = this.opts;
  attempt = attempt || 0;
  var url = '/api/sources?type=' + o.type + '&tmdbId=' + o.tmdbId;
  if (o.type === 'show') url += '&season=' + o.season + '&episode=' + o.episode;
  api.get(url, function (err, data) {
    if (self.destroyed) return;
    if (err) return self.showError(err, function () { self.fetchSources(); });
    var pref = audioPref();
    var list = sortSources((data && data.sources) || [], pref);
    self.subtitles = (data && data.subtitles) || [];
    self.subsBtn.classList.toggle('is-disabled', !self.subtitles.length);
    self.deferredAudio = [];
    var deferred = (data && data.deferredAudio) || [];
    for (var d = 0; d < deferred.length; d++) {
      if (deferred[d] && deferred[d].ref && deferred[d].language) self.deferredAudio.push(deferred[d]);
    }
    self.failed = {};
    var groups = langGroups(list), langs = [];
    for (var g = 0; g < groups.length; g++) langs.push(groups[g].key + ':' + groups[g].idxs.length);
    dbg.log('sources', list.length + ' sources, audio ' + (langs.join(' ') || 'none') + ', pref ' + pref +
      (self.deferredAudio.length ? ', on request ' + self.deferredAudio.length : ''));
    if (!list.length && !self.deferredAudio.length) {
      if ((data && (data.warming || data.resolving || data.deferred)) && attempt < 8) {
        self.statusText.textContent = 'Preparing the stream\u2026';
        return setTimeout(function () { if (!self.destroyed) self.fetchSources(attempt + 1); }, 3000);
      }
      return self.showError({ kind: 'nosource' }, function () { self.fetchSources(); });
    }
    self.sources = list;
    var hasPref = pref === 'original';
    for (var i = 0; i < list.length && !hasPref; i++) hasPref = langMatches(sourceLang(list[i]), pref);
    var dub = hasPref ? null : self.deferredFor(pref);
    if (!dub && !list.length) dub = self.deferredAudio[0];
    if (dub) {
      self.statusText.textContent = 'Requesting ' + langLabel(langKey(dub.language)) + ' audio\u2026';
      return self.fetchDub(dub, function (ok) { if (!ok) self.startPlayback(); });
    }
    self.startPlayback();
  });
};

PlayerView.prototype.startPlayback = function () {
  var self = this;
  if (!this.sources.length) return this.showError({ kind: 'nosource' }, function () { self.fetchSources(); });
  this.langKey = sourceLang(this.sources[0]);
  this.play(0);
};

PlayerView.prototype.deferredFor = function (key) {
  for (var i = 0; i < this.deferredAudio.length; i++) {
    if (langMatches(langKey(this.deferredAudio[i].language), key)) return this.deferredAudio[i];
  }
  return null;
};

// On-request dubs: the site lists them as `deferredAudio` and resolves each through /api/sources/dub.
PlayerView.prototype.fetchDub = function (entry, done) {
  var self = this, o = this.opts;
  var url = '/api/sources/dub?ref=' + encodeURIComponent(entry.ref) + '&type=' + o.type + '&tmdbId=' + o.tmdbId;
  if (o.type === 'show') url += '&season=' + o.season + '&episode=' + o.episode;
  var label = langLabel(langKey(entry.language));
  var keepTime = this.index >= 0 && this.video.currentTime > 5;
  api.get(url, function (err, data) {
    if (self.destroyed) return;
    for (var d = 0; d < self.deferredAudio.length; d++) if (self.deferredAudio[d] === entry) { self.deferredAudio.splice(d, 1); break; }
    var got = [], raw = (data && data.sources) || [];
    for (var i = 0; i < raw.length; i++) {
      var s = raw[i];
      if (!s || !s.url) continue;
      if (!s.language) s.language = entry.language;
      got.push(s);
    }
    var known = {};
    for (var k = 0; k < self.sources.length; k++) known[self.sources[k].url] = 1;
    got = sortSources(got, langKey(entry.language));
    var first = -1;
    for (var j = 0; j < got.length; j++) {
      if (known[got[j].url]) continue;
      if (first < 0) first = self.sources.length;
      self.sources.push(got[j]);
    }
    if (err || first < 0) {
      dbg.log('dub', label + ' unavailable' + (err ? ' (' + (err.kind || 'error') + ')' : ''));
      toast(label + ' audio is not available right now');
      return done && done(false);
    }
    self.langKey = langKey(entry.language);
    self.play(first, keepTime);
    if (done) done(true);
  });
};

PlayerView.prototype.showError = function (err, retry) {
  clearNode(this.status);
  this.status.classList.remove('is-hidden');
  var box = err && err.kind === 'nosource' ? (function () {
    var b = el('div', 'ntv-error');
    b.appendChild(el('p', '', 'No playable source was found for this title right now.'));
    var a = el('div', 'ntv-actions');
    a.appendChild(button('Try again', retry, 'primary'));
    b.appendChild(a);
    return b;
  })() : errorBox(err, retry);
  this.status.appendChild(box);
  if (app.stack[app.stack.length - 1] === this) { nav.release(); nav.ensure(); }
};

PlayerView.prototype.armStall = function (ms) {
  var self = this;
  clearTimeout(this.stallTimer);
  this.stallTimer = setTimeout(function () { self.fail('stall'); }, ms);
};

// Fully releases the decoder, MediaSource and buffered segments.
PlayerView.prototype.teardownMedia = function () {
  var v = this.video;
  try { v.pause(); } catch (e0) { /* ignore */ }
  if (this.hls) {
    try { this.hls.stopLoad(); this.hls.detachMedia(); } catch (e1) { /* ignore */ }
    try { this.hls.destroy(); } catch (e) { /* ignore */ }
    this.hls = null;
  }
  try { v.removeAttribute('src'); v.load(); } catch (e2) { /* ignore */ }
};

PlayerView.prototype.play = function (i, keepTime) {
  var self = this, s = this.sources[i], v = this.video;
  if (!s) return this.showError({ kind: 'nosource' }, function () { self.fetchSources(); });
  var resumeAt = keepTime ? v.currentTime : 0;
  this.index = i;
  this.teardownMedia();
  this.status.classList.remove('is-hidden');
  clearNode(this.status);
  this.status.appendChild(spinner());
  this.statusText = el('p', '', 'Loading ' + sourceLabel(s, i) + '\u2026');
  this.status.appendChild(this.statusText);
  this.srcName.textContent = sourceLabel(s, i);
  this.armStall(30000);
  if (resumeAt) {
    var seekOnce = function () { v.removeEventListener('loadedmetadata', seekOnce); try { v.currentTime = resumeAt; } catch (e) { /* ignore */ } };
    v.addEventListener('loadedmetadata', seekOnce);
    this.resumed = true;
  }
  var Hls = isHlsSource(s) ? getHls() : null;
  if (Hls && Hls.isSupported()) {
    var hls = new Hls(LOWMEM ? {
      maxBufferLength: 12,
      maxMaxBufferLength: 20,
      maxBufferSize: 20 * 1000 * 1000,
      backBufferLength: 10,
      capLevelToPlayerSize: true,
      enableWorker: true,
      fLoader: makeFragLoader(Hls.DefaultConfig.loader)
    } : {
      maxBufferLength: 30,
      maxMaxBufferLength: 60,
      backBufferLength: 30,
      enableWorker: true,
      fLoader: makeFragLoader(Hls.DefaultConfig.loader)
    });
    this.hls = hls;
    hls.on(Hls.Events.ERROR, function (ev, data) {
      if (!data || !data.fatal) return;
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !self.recovered) {
        self.recovered = true;
        try { hls.recoverMediaError(); return; } catch (e) { /* fall through */ }
      }
      self.fail('hls ' + data.details);
    });
    hls.on(Hls.Events.MANIFEST_PARSED, function () {
      self.applyAudioTrack();
      var p = v.play();
      if (p && p['catch']) p['catch'](function () { /* autoplay blocked: OSD shows play */ });
    });
    hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, function () { self.applyAudioTrack(); });
    hls.loadSource(s.url);
    hls.attachMedia(v);
  } else {
    v.src = s.url;
    v.load();
    var pr = v.play();
    if (pr && pr['catch']) pr['catch'](function () { /* surfaced through error/stall */ });
  }
  this.loadSubtitle(lsGet('ntv_sublang', null));
};

PlayerView.prototype.fail = function (why) {
  if (this.destroyed) return;
  clearTimeout(this.stallTimer);
  if (this.video.currentTime > 5 && why === 'stall') {
    // Mid-playback stall: retry the same source once before moving on.
    if (!this.retriedSame) { this.retriedSame = true; this.play(this.index, true); return; }
  }
  this.retriedSame = false;
  this.recovered = false;
  this.failed[this.index] = 1;
  dbg.log('player', 'server ' + (this.index + 1) + ' failed: ' + why);
  // Like the site, fail over within the current audio language before switching language.
  var want = this.langKey, next = -1, i;
  for (i = 0; i < this.sources.length && next < 0; i++) {
    if (!this.failed[i] && langMatches(sourceLang(this.sources[i]), want)) next = i;
  }
  if (next < 0) {
    var dub = want && want !== 'original' ? this.deferredFor(want) : null;
    if (dub) { toast('Server failed, requesting ' + langLabel(want) + ' audio'); this.fetchDub(dub, null); return; }
    for (i = 0; i < this.sources.length && next < 0; i++) if (!this.failed[i]) next = i;
    if (next >= 0) {
      var now = sourceLang(this.sources[next]);
      if (want && now !== want) toast('No more ' + langLabel(want) + ' servers, switching to ' + langLabel(now));
      this.langKey = now;
    }
  } else {
    toast('Server failed, trying the next one');
  }
  if (next >= 0) {
    this.play(next, this.video.currentTime > 5);
  } else {
    var self = this;
    this.teardownMedia();
    this.showError({ kind: 'nosource' }, function () { self.fetchSources(); });
  }
};

// Multi-audio streams: select the preferred language instead of the stream's default track
// (some servers mark a Hindi/Tamil dub as DEFAULT). Dub-master URLs carry the chosen dub itself.
PlayerView.prototype.audioKeys = function () {
  var s = this.sources[this.index], keys = [], pref = audioPref();
  function add(k) { if (k && k !== 'original' && keys.indexOf(k) < 0) keys.push(k); }
  var dubUrl = s && /[?&]dub=|\/api\/dub-master/.test(s.url || '');
  if (!dubUrl) add(this.trackLang || pref);
  if (s) add(sourceLang(s));
  if (!dubUrl && pref !== 'original') add('english');
  return keys;
};
PlayerView.prototype.audioTracks = function () {
  if (this.hls) return this.hls.audioTracks || [];
  return this.video.audioTracks || [];
};
PlayerView.prototype.currentTrack = function () {
  if (this.hls) return this.hls.audioTrack;
  var t = this.video.audioTracks;
  if (t) for (var i = 0; i < t.length; i++) if (t[i].enabled) return i;
  return -1;
};
PlayerView.prototype.setTrack = function (idx) {
  if (this.hls) { if (this.hls.audioTrack !== idx) this.hls.audioTrack = idx; return; }
  var t = this.video.audioTracks;
  if (t) for (var i = 0; i < t.length; i++) t[i].enabled = i === idx;
};
PlayerView.prototype.applyAudioTrack = function () {
  var tracks = this.audioTracks();
  if (!tracks || tracks.length < 2) return;
  var idx = pickTrack(tracks, this.audioKeys());
  var names = [];
  for (var i = 0; i < tracks.length; i++) names.push(tracks[i].lang || tracks[i].language || tracks[i].name || tracks[i].label || '?');
  dbg.log('player', 'audio tracks ' + names.join(',') + ' \u2192 ' + (idx >= 0 ? names[idx] : 'default'));
  if (idx >= 0 && idx !== this.currentTrack()) this.setTrack(idx);
};

PlayerView.prototype.updateBar = function () {
  var v = this.video, d = v.duration;
  if (!d || !isFinite(d)) return;
  this.barFill.style.width = (v.currentTime / d * 100) + '%';
  try {
    if (v.buffered.length) this.barBuf.style.width = (v.buffered.end(v.buffered.length - 1) / d * 100) + '%';
  } catch (e) { /* ignore */ }
  this.times.textContent = fmtTime(v.currentTime) + ' / ' + fmtTime(d);
};

PlayerView.prototype.showOsd = function (sticky) {
  if (!this.osdVisible() && app.stack[app.stack.length - 1] === this && !$('.ntv-layer.is-open')) nav.focus(this.bar);
  this.osd.classList.add('is-visible');
  this.node.classList.add('osd-on');
  this.updateBar();
  clearTimeout(this.osdTimer);
  if (!sticky) this.bumpOsd();
};
PlayerView.prototype.bumpOsd = function () {
  var self = this;
  clearTimeout(this.osdTimer);
  this.osdTimer = setTimeout(function () {
    if (!self.video.paused && !$('.ntv-layer.is-open')) self.hideOsd();
  }, 4500);
};
PlayerView.prototype.hideOsd = function () {
  this.osd.classList.remove('is-visible');
  this.node.classList.remove('osd-on');
};
PlayerView.prototype.osdVisible = function () { return this.osd.classList.contains('is-visible'); };

PlayerView.prototype.toggle = function () {
  var v = this.video;
  if (v.paused) { var p = v.play(); if (p && p['catch']) p['catch'](function () {}); } else v.pause();
  this.showOsd(v.paused);
};
PlayerView.prototype.seekBy = function (sec) {
  var v = this.video;
  if (!v.duration || !isFinite(v.duration)) return;
  v.currentTime = Math.max(0, Math.min(v.duration - 1, v.currentTime + sec));
  this.updateBar();
  this.showOsd();
};

PlayerView.prototype.nextEpisode = function () {
  var d = this.opts.show || this.item, seasons = seasonList(d), o = this.opts;
  for (var i = 0; i < seasons.length; i++) {
    if (seasons[i].seasonNumber !== o.season) continue;
    var eps = seasons[i].episodes.slice().sort(function (a, b) { return a.episodeNumber - b.episodeNumber; });
    for (var j = 0; j < eps.length; j++) {
      if (eps[j].episodeNumber === o.episode) {
        var nx = eps[j + 1];
        if (!nx && seasons[i + 1]) nx = seasons[i + 1].episodes.slice().sort(function (a, b) { return a.episodeNumber - b.episodeNumber; })[0];
        if (nx && (!nx.airDate || new Date(nx.airDate).getTime() <= Date.now())) {
          return { season: nx === eps[j + 1] ? o.season : seasons[i + 1].seasonNumber, episode: nx.episodeNumber };
        }
        return null;
      }
    }
  }
  return null;
};
PlayerView.prototype.next = function () {
  var n = this.nextEpisode();
  if (!n) { toast('That was the last episode'); return; }
  var o = this.opts;
  app.replaceTop(new PlayerView({ type: 'show', tmdbId: o.tmdbId, item: o.item, show: o.show, season: n.season, episode: n.episode }));
};

PlayerView.prototype.menu = function (title, entries, activeIndex, onPick) {
  var layer = el('div', 'ntv-layer ntv-menu');
  layer.setAttribute('data-ntv-temp', '1');
  var panel = el('div', 'ntv-menu-panel ntv-vscroll');
  panel.appendChild(el('h2', '', title));
  for (var i = 0; i < entries.length; i++) {
    (function (idx) {
      var b = focusable(el('div', 'ntv-menu-item' + (idx === activeIndex ? ' is-active ntv-autofocus' : ''), entries[idx]), function () {
        closeLayer(layer);
        onPick(idx);
      });
      panel.appendChild(b);
    })(i);
  }
  layer.appendChild(panel);
  this.node.appendChild(layer);
  this.showOsd(true);
  var self = this;
  layer.ntvOnClose = function () { self.bumpOsd(); };
  openLayer(layer);
};

PlayerView.prototype.openSources = function () {
  var self = this;
  if (!this.sources.length) return;
  var labels = [];
  for (var i = 0; i < this.sources.length; i++) labels.push(sourceLabel(this.sources[i], i) + (this.failed[i] ? ' \u00b7 failed' : ''));
  this.menu('Servers', labels, this.index, function (i) {
    self.langKey = sourceLang(self.sources[i]);
    self.play(i, true);
  });
};

PlayerView.prototype.openAudio = function () {
  var self = this, entries = [], actions = [], active = -1;
  var tracks = this.audioTracks(), cur = this.currentTrack();
  if (tracks && tracks.length > 1) {
    for (var t = 0; t < tracks.length; t++) {
      (function (idx) {
        if (idx === cur) active = entries.length;
        entries.push(trackLabel(tracks[idx], idx) + ' \u00b7 this server');
        actions.push(function () {
          var tr = tracks[idx];
          self.trackLang = langKey(tr.lang || tr.language || tr.name || tr.label);
          self.setTrack(idx);
          toast('Audio: ' + trackLabel(tr, idx));
        });
      })(t);
    }
  }
  var groups = langGroups(this.sources), have = {};
  var curKey = this.sources[this.index] ? sourceLang(this.sources[this.index]) : null;
  for (var g = 0; g < groups.length; g++) {
    (function (grp) {
      have[grp.key] = 1;
      if (active < 0 && grp.key === curKey) active = entries.length;
      var n = grp.idxs.length;
      entries.push(grp.label + (grp.dub ? ' (dub)' : '') + ' \u00b7 ' + n + (n === 1 ? ' server' : ' servers'));
      actions.push(function () { self.pickLanguage(grp); });
    })(groups[g]);
  }
  for (var d = 0; d < this.deferredAudio.length; d++) {
    (function (entry) {
      var k = langKey(entry.language);
      if (have[k]) return;
      have[k] = 1;
      entries.push(langLabel(k) + ' (dub) \u00b7 on request');
      actions.push(function () {
        toast('Requesting ' + langLabel(k) + ' audio\u2026');
        self.fetchDub(entry, null);
      });
    })(this.deferredAudio[d]);
  }
  if (!entries.length) { toast('No other audio languages for this title'); return; }
  this.menu('Audio language', entries, active, function (i) { actions[i](); });
};

PlayerView.prototype.pickLanguage = function (grp) {
  var pick = -1;
  for (var i = 0; i < grp.idxs.length; i++) if (!this.failed[grp.idxs[i]]) { pick = grp.idxs[i]; break; }
  if (pick < 0) pick = grp.idxs[0];
  this.langKey = grp.key;
  this.trackLang = grp.key === 'original' ? null : grp.key;
  if (pick === this.index) return;
  toast('Audio: ' + grp.label);
  this.play(pick, true);
};

PlayerView.prototype.openSubtitles = function () {
  var self = this;
  if (!this.subtitles.length) { toast('No subtitles for this source'); return; }
  var labels = ['Off'], active = 0, cur = this.subLang;
  for (var i = 0; i < this.subtitles.length; i++) {
    var s = this.subtitles[i];
    labels.push(s.label || s.lang || s.language || ('Track ' + (i + 1)));
    if (cur && cur === subKey(s)) active = i + 1;
  }
  this.menu('Subtitles', labels, active, function (i) {
    var key = i === 0 ? null : subKey(self.subtitles[i - 1]);
    lsSet('ntv_sublang', key);
    self.loadSubtitle(key);
  });
};

function subKey(s) { return s.lang || s.language || s.label || s.url; }

// Subtitles are fetched and rendered by hand: Chromium 53 needs CORS for cross-origin
// <track> elements, and SRT is not supported natively.
PlayerView.prototype.loadSubtitle = function (key) {
  var self = this;
  this.cues = [];
  this.subLang = key;
  clearNode(this.subsLayer);
  if (!key) return;
  var track = null;
  for (var i = 0; i < this.subtitles.length; i++) if (subKey(this.subtitles[i]) === key) { track = this.subtitles[i]; break; }
  if (!track) return;
  var xhr = new XMLHttpRequest();
  xhr.open('GET', track.url, true);
  xhr.onload = function () {
    if (self.destroyed || self.subLang !== key) return;
    if (xhr.status >= 200 && xhr.status < 300) self.cues = parseCues(xhr.responseText || '');
    if (!self.cues.length) toast('Subtitles could not be loaded');
  };
  xhr.onerror = function () { toast('Subtitles could not be loaded'); };
  xhr.send();
};
PlayerView.prototype.renderCue = function () {
  if (!this.cues || !this.cues.length) return;
  var t = this.video.currentTime, text = '';
  for (var i = 0; i < this.cues.length; i++) {
    var c = this.cues[i];
    if (c.s <= t && c.e >= t) { text += (text ? '\n' : '') + c.t; }
    if (c.s > t) break;
  }
  if (text !== this.cueText) {
    this.cueText = text;
    clearNode(this.subsLayer);
    if (text) {
      var lines = text.split('\n');
      for (var j = 0; j < lines.length; j++) this.subsLayer.appendChild(el('span', '', lines[j]));
    }
  }
};

function parseTs(s) {
  var m = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/.exec(s);
  if (!m) return NaN;
  return (Number(m[1] || 0) * 3600) + Number(m[2]) * 60 + Number(m[3]) + Number((m[4] + '00').slice(0, 3)) / 1000;
}
function parseCues(text) {
  var blocks = text.replace(/\r/g, '').split(/\n{2,}/), out = [];
  for (var i = 0; i < blocks.length; i++) {
    var lines = blocks[i].split('\n');
    for (var j = 0; j < lines.length; j++) {
      if (lines[j].indexOf('-->') > 0) {
        var p = lines[j].split('-->');
        var s = parseTs(p[0]), e = parseTs(p[1]);
        var body = lines.slice(j + 1).join('\n').replace(/<[^>]+>/g, '').replace(/\{[^}]+\}/g, '');
        if (isFinite(s) && isFinite(e) && body) out.push({ s: s, e: e, t: body });
        break;
      }
    }
  }
  out.sort(function (a, b) { return a.s - b.s; });
  return out;
}

PlayerView.prototype.onKey = function (code) {
  var osdOn = this.osdVisible(), inLayer = !!$('.ntv-layer.is-open');
  if (inLayer) return false;
  switch (code) {
    case KEY.PLAY: if (this.video.paused) this.toggle(); else this.showOsd(); return true;
    case KEY.PAUSE: if (!this.video.paused) this.toggle(); return true;
    case KEY.PLAYPAUSE: this.toggle(); return true;
    case KEY.FF: this.seekBy(30); return true;
    case KEY.RW: this.seekBy(-30); return true;
    case KEY.STOP: this.persist(); app.pop(); return true;
    case KEY.CH_UP: if (this.opts.type === 'show') this.next(); return true;
  }
  if (!this.status.classList.contains('is-hidden') && $('.ntv-error', this.status)) return false;
  if (!osdOn) {
    if (code === KEY.LEFT) { this.seekBy(-10); return true; }
    if (code === KEY.RIGHT) { this.seekBy(10); return true; }
    if (code === KEY.ENTER) { this.toggle(); return true; }
    if (code === KEY.UP || code === KEY.DOWN) { this.showOsd(); nav.focus(this.bar); return true; }
    return false;
  }
  this.bumpOsd();
  if (nav.current === this.bar && (code === KEY.LEFT || code === KEY.RIGHT)) {
    this.seekBy(code === KEY.LEFT ? -10 : 10);
    return true;
  }
  if (code === KEY.UP && nav.current === this.bar) { this.hideOsd(); return true; }
  return false;
};
PlayerView.prototype.onBack = function () {
  if (this.osdVisible() && !this.video.paused) { this.hideOsd(); return true; }
  this.persist();
  return false;
};
PlayerView.prototype.onShow = function () { this.showOsd(true); };
PlayerView.prototype.onDestroy = function () {
  this.destroyed = true;
  this.persist();
  clearTimeout(this.osdTimer);
  clearTimeout(this.stallTimer);
  clearInterval(this.saveTimer);
  this.teardownMedia();
  this.cues = null;
  clearNode(this.subsLayer);
  this.sources = [];
  this.subtitles = [];
};

/* -------------------------------------------------------------- input wiring */

function applyScale() {
  var base = window.innerWidth / 1920 * 16;
  var scale = Number(lsGet('ntv_scale', 1)) || 1;
  document.documentElement.style.fontSize = (base * scale).toFixed(2) + 'px';
}

var POINTER_EVENTS = ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend', 'auxclick', 'dblclick', 'contextmenu'];

// 'key' or 'pointer'. With the Magic Remote, webOS delivers OK as a mouse click at the
// pointer position while pointer mode is active, even after the cursor has faded out.
var lastInput = 'key';
var enterDownAt = 0;

function keyCodeOf(e) {
  var code = e.keyCode || e.which || 0;
  if (!code || code === 229) {
    var k = e.key || e.keyIdentifier || '';
    if (k === 'Enter' || k === 'Accept' || k === 'Select') code = KEY.ENTER;
    else if (k === 'ArrowLeft' || k === 'Left') code = KEY.LEFT;
    else if (k === 'ArrowRight' || k === 'Right') code = KEY.RIGHT;
    else if (k === 'ArrowUp' || k === 'Up') code = KEY.UP;
    else if (k === 'ArrowDown' || k === 'Down') code = KEY.DOWN;
  }
  return code;
}

function isTyping(t) {
  return !!(t && t.tagName === 'INPUT' && document.activeElement === t && nav.current === t);
}

function dispatchKey(code, e, via) {
  var t = e.target, typing = isTyping(t);
  // An input that kept DOM focus after its pane was hidden must not swallow OK/arrows.
  var ae = document.activeElement;
  if (!typing && ae && ae.tagName === 'INPUT' && ae !== nav.current) { try { ae.blur(); } catch (x) { /* ignore */ } }
  if (code === KEY.YELLOW) { dbg.toggle(); return true; }
  if (dbg.panel && code === KEY.BACK) { dbg.toggle(); return true; }
  if (code === KEY.BACK || code === KEY.ESC || (code === KEY.BACKSPACE && !typing)) {
    if (typing) t.blur(); else app.back();
    return true;
  }
  if (typing && code !== KEY.UP && code !== KEY.DOWN && code < 400) return false; // text entry, caret, Enter
  var top = app.stack[app.stack.length - 1];
  if (top && top.onKey && top.onKey(code)) return true;
  if (code === KEY.LEFT) nav.move('left');
  else if (code === KEY.RIGHT) nav.move('right');
  else if (code === KEY.UP) { if (typing) t.blur(); nav.move('up'); }
  else if (code === KEY.DOWN) { if (typing) t.blur(); nav.move('down'); }
  else if (code === KEY.ENTER) nav.activate(via);
  else if (code === KEY.RED) app.goTab('home');
  else if (code === KEY.GREEN) { app.goTab('search'); var inp = $('.ntv-search .ntv-input'); if (inp) nav.focus(inp); }
  else if (code === KEY.BLUE) app.goTab('settings');
  else return false;
  return true;
}

function onKeyDown(e) {
  if (e.isTrusted === false) return;
  var code = keyCodeOf(e);
  dbg.lastKey = 'down ' + code + (e.key ? ' ' + e.key : '') + ' on ' + describe(e.target);
  lastInput = 'key';
  document.documentElement.classList.remove('ntv-pointer');
  if (code === KEY.ENTER) {
    // Holding OK auto-repeats; one press opens one thing. Time-based so a firmware that
    // never sends keyup for OK cannot lock it.
    var now = Date.now();
    if (e.repeat || (enterDownAt && now - enterDownAt < 650)) {
      enterDownAt = now;
      e.preventDefault(); e.stopImmediatePropagation(); return;
    }
    enterDownAt = now;
  }
  var handled = safely('key ' + code, function () { return dispatchKey(code, e, 'keydown'); });
  if (handled) e.preventDefault();
  e.stopImmediatePropagation();
  if (dbg.panel) dbg.render();
}

// Some remotes/firmware deliver OK only as keyup; act on it when no keydown came first.
function onKeyUp(e) {
  if (e.isTrusted === false) return;
  var code = keyCodeOf(e);
  e.stopImmediatePropagation();
  if (code !== KEY.ENTER) return;
  var hadDown = enterDownAt && Date.now() - enterDownAt < 3000;
  enterDownAt = 0;
  if (hadDown) return;
  dbg.lastKey = 'up ' + code + ' (no keydown) on ' + describe(e.target);
  if (isTyping(e.target)) return;
  if (safely('key up ' + code, function () { return dispatchKey(code, e, 'keyup'); })) e.preventDefault();
}

function onPointer(e) {
  if (e.isTrusted === false) return;
  var target = closest(e.target, 'ntv-f');
  var isInput = e.target && e.target.tagName === 'INPUT';
  var inTurnstile = closest(e.target, 'ntv-turnstile');
  if (inTurnstile) return;
  e.stopImmediatePropagation();
  // Cancelling touch events would suppress the click that follows them.
  if (!isInput && e.type.indexOf('touch') !== 0) e.preventDefault();
  if (e.type !== 'click') return;
  dbg.log('click', 'on ' + describe(e.target) + ' (mode ' + lastInput + ', focus ' + describe(nav.current) + ')');
  if (isInput) { if (target) nav.focus(target); return; }
  if (target && (lastInput === 'pointer' || !nav.current)) {
    nav.focus(target);
    nav.activate('click');
  } else if (nav.current) {
    // OK pressed in pointer mode: the click lands wherever the hidden cursor was, but
    // the user means the item with the focus ring.
    nav.activate('click (OK)');
  }
}

function onMouseMove(e) {
  lastInput = 'pointer';
  document.documentElement.classList.add('ntv-pointer');
  var target = closest(e.target, 'ntv-f');
  if (target && target !== nav.current) nav.focus(target, { noKeyboard: true });
}

/* ---------------------------------------------------- takeover of the page */

function blockSiteScripts() {
  // NOVA's CSP forbids inline scripts, so inline ones (and /cdn-cgi/, Turnstile) are
  // Cloudflare's challenge machinery and must keep running.
  function allowedScript(node) {
    var src = node.src || '';
    return !!node.getAttribute('data-ntv') || !src || src.indexOf('/cdn-cgi/') >= 0 || src.indexOf('challenges.cloudflare.com') >= 0;
  }
  function kill(node) {
    if (!node || node.nodeType !== 1) return;
    var tag = node.tagName;
    if (tag === 'SCRIPT' && !allowedScript(node)) {
      node.type = 'javascript/blocked';
      if (node.parentNode) node.parentNode.removeChild(node);
    } else if (tag === 'LINK' && /modulepreload|preload|prefetch/i.test(node.rel || '') && !node.getAttribute('data-ntv')) {
      if (node.parentNode) node.parentNode.removeChild(node);
    } else if (tag === 'IFRAME' && !closest(node, 'ntv-turnstile') && (node.src || '').indexOf('challenges.cloudflare.com') < 0) {
      if (node.parentNode) node.parentNode.removeChild(node);
    }
  }
  var existing = $all('script, link[rel="modulepreload"], iframe');
  for (var i = 0; i < existing.length; i++) kill(existing[i]);
  var mo = new MutationObserver(function (records) {
    for (var r = 0; r < records.length; r++) {
      var added = records[r].addedNodes;
      for (var j = 0; j < added.length; j++) {
        kill(added[j]);
        if (added[j].querySelectorAll) {
          var inner = added[j].querySelectorAll('script, iframe');
          for (var k = 0; k < inner.length; k++) kill(inner[k]);
        }
      }
    }
  });
  mo.observe(document.documentElement || document, { childList: true, subtree: true });
  // Ad networks open pop-unders from click handlers; nothing in this UI needs window.open.
  try { window.open = function () { return null; }; } catch (e) { /* ignore */ }
  return mo;
}

// Everything the site left in the document: preloads, icons, manifest, noscript/template
// blocks, meta refreshes and stray iframes. Also drops a service worker or caches a
// previous visit may have installed, which would otherwise keep the site's assets around.
function purgeSiteLeftovers() {
  var junk = $all('link:not([data-ntv]), noscript, template, iframe:not([data-ntv]), object, embed, meta[http-equiv]');
  for (var i = 0; i < junk.length; i++) {
    if (closest(junk[i], 'ntv-turnstile')) continue;
    if (junk[i].parentNode) junk[i].parentNode.removeChild(junk[i]);
  }
  var kids = document.documentElement.childNodes;
  for (var j = kids.length - 1; j >= 0; j--) {
    var k = kids[j];
    if (k.nodeType === 1 && k.tagName !== 'HEAD' && k.tagName !== 'BODY') document.documentElement.removeChild(k);
    else if (k.nodeType === 8 || k.nodeType === 3) document.documentElement.removeChild(k);
  }
  try {
    if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
      navigator.serviceWorker.getRegistrations().then(function (regs) {
        for (var r = 0; r < regs.length; r++) regs[r].unregister();
        if (regs.length) dbg.log('nav', 'removed ' + regs.length + ' service worker(s)');
      })['catch'](function () { /* ignore */ });
    }
    if (window.caches && caches.keys) {
      caches.keys().then(function (names) {
        for (var c = 0; c < names.length; c++) caches['delete'](names[c]);
        if (names.length) dbg.log('nav', 'cleared ' + names.length + ' site cache(s)');
      })['catch'](function () { /* ignore */ });
    }
  } catch (e) { /* ignore */ }
}

function mountUi() {
  var freshBody = document.createElement('body');
  freshBody.id = 'ntv-body';
  if (document.body) document.documentElement.replaceChild(freshBody, document.body);
  else document.documentElement.appendChild(freshBody);
  var oldStyles = $all('link[rel="stylesheet"], style');
  for (var i = 0; i < oldStyles.length; i++) if (!oldStyles[i].getAttribute('data-ntv')) oldStyles[i].parentNode.removeChild(oldStyles[i]);
  purgeSiteLeftovers();
  var style = document.createElement('style');
  style.setAttribute('data-ntv', '1');
  style.textContent = NTV_CSS;
  (document.head || document.documentElement).appendChild(style);
  document.title = 'NOVA';
  document.documentElement.className = 'ntv' + (LOWMEM ? ' ntv-lite' : '');
  applyScale();
  window.addEventListener('resize', applyScale);

  var root = el('div');
  root.id = ROOT_ID;
  freshBody.appendChild(root);
  app.root = root;
  var main = new MainView();
  app.push(main);
  main.show('home');
}

function boot() {
  api.vid = visitorId();
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  // One capture listener instead of an onerror per image (error events do not bubble).
  window.addEventListener('error', function (e) {
    var t = e.target;
    if (t && t !== window) {
      if (t.tagName === 'IMG' && t.classList.contains('ntv-lazy')) t.style.visibility = 'hidden';
      return;
    }
    reportError('script', e.error || e.message);
  }, true);
  document.addEventListener('cursorStateChange', function (e) {
    var visible = e.detail && e.detail.visibility;
    dbg.log('nav', 'Magic Remote cursor ' + (visible ? 'shown' : 'hidden'));
    if (!visible) { lastInput = 'key'; document.documentElement.classList.remove('ntv-pointer'); }
  }, true);
  dbg.log('nav', 'NOVA TV v' + NTV_VERSION + ' started on ' + location.href);
  for (var i = 0; i < POINTER_EVENTS.length; i++) window.addEventListener(POINTER_EVENTS[i], onPointer, true);
  window.addEventListener('mousemove', onMouseMove, true);
  document.addEventListener('scroll', lazy.schedule, true);
  window.addEventListener('resize', lazy.schedule);
  document.addEventListener('webOSRelaunch', function () { /* keep current state on relaunch */ }, true);
  document.addEventListener('visibilitychange', function () {
    var top = app.stack[app.stack.length - 1];
    if (document.hidden && top && top.video && !top.video.paused) top.video.pause();
  });
  api.get('/api/config', function (err, cfg) {
    if (cfg && cfg.security && cfg.security.turnstileSitekey) api.sitekey = cfg.security.turnstileSitekey;
  });
  mountUi();
}

function challengeHint() {
  function show() {
    if (!document.body || $('#ntv-cf-hint')) return;
    var s = document.createElement('style');
    s.setAttribute('data-ntv', '1');
    s.textContent = NTV_CSS;
    document.head.appendChild(s);
    var hint = el('div', 'ntv-cf-hint');
    hint.id = 'ntv-cf-hint';
    hint.appendChild(el('strong', '', 'One-time check'));
    hint.appendChild(el('span', '', 'Cloudflare is verifying this TV. If a \u201cVerify you are human\u201d box appears, point the Magic Remote at it and click. NOVA opens automatically afterwards.'));
    document.body.appendChild(hint);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show);
  else show();
  window.addEventListener('keydown', function (e) {
    if (e.keyCode === KEY.BACK) { e.preventDefault(); exitApp(); }
  }, true);
}

function start() {
  if (!/^https?:$/.test(location.protocol)) return;
  // Small surface for diagnostics/tests (e.g. from the webOS remote inspector).
  window.NovaTV = { version: NTV_VERSION, unwrapPngSegment: unwrapPngSegment, makeFragLoader: makeFragLoader, getHls: getHls,
    app: app, langKey: langKey, sortSources: sortSources };
  if (window.top !== window) return;
  if (!isOurHost()) {
    window.addEventListener('keydown', function (e) {
      if (e.keyCode === KEY.BACK) { e.preventDefault(); if (history.length > 1) history.back(); else location.href = 'https://' + NTV_HOSTS[0] + '/'; }
    }, true);
    return;
  }
  // The challenge page may not be parsed yet at document-start; decide once we know.
  var decided = false;
  function decide() {
    if (decided) return;
    if (isChallengePage()) { decided = true; challengeHint(); return; }
    if (document.readyState === 'loading' && !document.body) return;
    decided = true;
    boot();
  }
  // Block immediately: the site's bundle must never start. Challenge scripts are exempt.
  var blocker = blockSiteScripts();
  // Once the page has loaded nothing of the site's can run any more, and watching every
  // DOM change of the TV UI costs CPU on a weak TV.
  window.addEventListener('load', function () {
    setTimeout(function () {
      if (decided && !isChallengePage()) { blocker.disconnect(); purgeSiteLeftovers(); dbg.log('nav', 'script blocker idle'); }
    }, 3000);
  });
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      if (isChallengePage()) { decided = true; challengeHint(); return; }
      decide();
    });
  } else {
    decide();
  }
}

start();
