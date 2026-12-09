#!/usr/bin/env node
// Packages dist/ into out/<id>_<version>_all.ipk with ares-package (@webos-tools/cli).
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const out = path.join(root, 'out');
const appinfo = JSON.parse(fs.readFileSync(path.join(root, 'dist/appinfo.json'), 'utf8'));

fs.mkdirSync(out, { recursive: true });
const bin = path.join(root, 'node_modules/.bin/ares-package');
// --no-minify: the user script is already minified where it matters and must stay ES5 as written.
const res = spawnSync(bin, ['--no-minify', '--outdir', out, path.join(root, 'dist')], { stdio: 'inherit' });
if (res.status !== 0) process.exit(res.status || 1);

const ipk = path.join(out, `${appinfo.id}_${appinfo.version}_all.ipk`);
if (!fs.existsSync(ipk)) {
  console.error('Expected package not found: ' + ipk);
  process.exit(1);
}
console.log('Packaged ' + path.relative(root, ipk) + ' (' + fs.statSync(ipk).size + ' bytes)');
