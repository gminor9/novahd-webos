#!/usr/bin/env node
// Guards the webOS 4.4 (Chromium 53) target:
//  1. every shipped .js file parses as ES5,
//  2. our own sources avoid browser APIs Chromium 53 lacks,
//  3. our CSS avoids properties/selectors Chromium 53 lacks.
'use strict';
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');

const root = path.join(__dirname, '..');
let failed = false;
function fail(msg) { console.error('FAIL ' + msg); failed = true; }

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}

for (const f of walk(path.join(root, 'dist'), []).filter((f) => f.endsWith('.js'))) {
  try {
    acorn.parse(fs.readFileSync(f, 'utf8'), { ecmaVersion: 5, sourceType: 'script' });
    console.log('ok   ES5 syntax  ' + path.relative(root, f));
  } catch (e) {
    fail('ES5 syntax ' + path.relative(root, f) + ': ' + e.message);
  }
}

// Not available in Chromium 53 (or only behind newer options).
const bannedJs = [
  [/\.padStart\(|\.padEnd\(/, 'String#padStart/padEnd (Chrome 57)'],
  [/Object\.(values|entries|fromEntries)\(/, 'Object.values/entries (Chrome 54+)'],
  [/\.flat\(|\.flatMap\(/, 'Array#flat (Chrome 69)'],
  [/\bglobalThis\b/, 'globalThis (Chrome 71)'],
  [/\bqueueMicrotask\b/, 'queueMicrotask (Chrome 71)'],
  [/\bAbortController\b/, 'AbortController (Chrome 66)'],
  [/\.finally\(/, 'Promise#finally (Chrome 63)'],
  [/\bResizeObserver\b/, 'ResizeObserver (Chrome 64)'],
  [/\.focus\(\s*\{/, 'focus({preventScroll}) (Chrome 64)'],
  [/scrollIntoView\(\s*\{/, 'scrollIntoView options (Chrome 61)'],
  [/\bfetch\(/, 'fetch: use XMLHttpRequest for consistent behaviour'],
  [/\bcustomElements\b/, 'Custom Elements v1 (Chrome 54)'],
  [/\.toggleAttribute\(|\.replaceWith\(|\.append\(|\.prepend\(|\.remove\(\)/, 'ChildNode/ParentNode convenience methods (Chrome 54+)']
];
const ownJs = ['src/userscript/app.js', 'src/launcher.js', 'src/config.js'];
for (const rel of ownJs) {
  const text = fs.readFileSync(path.join(root, rel), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  for (const [re, why] of bannedJs) if (re.test(text)) fail(rel + ' uses ' + why);
}

const bannedCss = [
  [/(^|[;{\s])(row-|column-)?gap\s*:/m, 'flex/grid gap (Chrome 84 for flexbox)'],
  [/aspect-ratio\s*:/, 'aspect-ratio (Chrome 88)'],
  [/display\s*:\s*(inline-)?grid/, 'CSS grid (Chrome 57)'],
  [/(^|[;{\s])inset\s*:/m, 'inset (Chrome 87)'],
  [/position\s*:\s*sticky/, 'position: sticky (Chrome 56)'],
  [/var\(--/, 'CSS custom properties (avoid for older webOS)'],
  [/:focus-visible|:is\(|:where\(|:has\(/, 'modern selectors'],
  [/backdrop-filter/, 'backdrop-filter (Chrome 76)']
];
for (const rel of ['src/userscript/app.css', 'src/launcher.css']) {
  const text = fs.readFileSync(path.join(root, rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [re, why] of bannedCss) if (re.test(text)) fail(rel + ' uses ' + why);
}

if (failed) process.exit(1);
console.log('Chromium 53 compatibility checks passed');
