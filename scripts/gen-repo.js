#!/usr/bin/env node
// Writes the Homebrew Channel repository files for the packaged .ipk:
//   out/repo/apps.json                     - repository index (the URL users add)
//   out/repo/<id>.manifest.json            - webosbrew package manifest
//   out/repo/<id>.png                      - icon
// Usage: node scripts/gen-repo.js [--release-base <url>] [--pages-base <url>]
// Without --pages-base the description is linked from raw.githubusercontent.com, so the
// index works from the release mirror whether or not GitHub Pages is enabled.
// release-base: where the .ipk/manifest are downloadable, e.g.
//   https://github.com/<owner>/<repo>/releases/download/v1.0.0
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.join(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const appinfo = JSON.parse(fs.readFileSync(path.join(root, 'dist/appinfo.json'), 'utf8'));

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : fallback;
}

const repoSlug = process.env.GITHUB_REPOSITORY || 'gminor9/novahd-webos';
const tag = 'v' + appinfo.version;
const releaseBase = arg('--release-base', `https://github.com/${repoSlug}/releases/download/${tag}`);
const pagesBase = arg('--pages-base', null);

const ipkName = `${appinfo.id}_${appinfo.version}_all.ipk`;
const ipkPath = path.join(root, 'out', ipkName);
const ipk = fs.readFileSync(ipkPath);
const sha256 = crypto.createHash('sha256').update(ipk).digest('hex');

const iconUri = `https://raw.githubusercontent.com/${repoSlug}/main/assets/repoIcon.png`;
const manifest = {
  id: appinfo.id,
  version: appinfo.version,
  type: appinfo.type,
  title: appinfo.title,
  appDescription: appinfo.appDescription,
  iconUri,
  sourceUrl: `https://github.com/${repoSlug}`,
  rootRequired: false,
  ipkUrl: `${releaseBase}/${ipkName}`,
  ipkHash: { sha256 },
  ipkSize: ipk.length
};

const index = {
  paging: { page: 1, count: 1, maxPage: 1, itemsTotal: 1, prevUrl: null, nextUrl: null },
  packages: [
    {
      id: appinfo.id,
      title: appinfo.title,
      iconUri,
      manifestUrl: `${releaseBase}/${appinfo.id}.manifest.json`,
      manifest,
      pool: 'main',
      category: 'multimedia',
      requirements: { webosRelease: '>=4.0' },
      shortDescription: pkg.description,
      fullDescriptionUrl: pagesBase ? `${pagesBase}/description.html` : `https://raw.githubusercontent.com/${repoSlug}/main/repo-site/description.html`
    }
  ]
};

const outDir = path.join(root, 'out/repo');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'apps.json'), JSON.stringify(index, null, 2) + '\n');
fs.writeFileSync(path.join(outDir, `${appinfo.id}.manifest.json`), JSON.stringify(manifest, null, 2) + '\n');
fs.copyFileSync(path.join(root, 'assets/repoIcon.png'), path.join(outDir, 'icon.png'));
fs.copyFileSync(path.join(root, 'repo-site/index.html'), path.join(outDir, 'index.html'));
fs.copyFileSync(path.join(root, 'repo-site/description.html'), path.join(outDir, 'description.html'));
console.log('Repository index written to out/repo (ipk sha256 ' + sha256 + ')');
