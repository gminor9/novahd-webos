#!/usr/bin/env node
// Renders assets/icon.svg into the PNG icons and splash screen webOS needs.
// Dev-only (outputs are committed): CHROME_PATH=/path/to/chrome node scripts/render-assets.js
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const root = path.join(__dirname, '..');
const svg = fs.readFileSync(path.join(root, 'assets/icon.svg'), 'utf8');
const dataUri = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');

const icons = [
  ['icon.png', 80],
  ['largeIcon.png', 130],
  ['repoIcon.png', 256]
];

const splashHtml = `<!doctype html><html><body style="margin:0;width:1920px;height:1080px;
  background:radial-gradient(ellipse at center,#16203a 0%,#07090f 70%);display:flex;flex-direction:column;
  align-items:center;justify-content:center;font-family:Arial,sans-serif;color:#e9edf5">
  <img src="${dataUri}" style="width:220px;height:220px">
  <div style="font-size:84px;font-weight:700;letter-spacing:18px;margin-top:36px">NOVA</div>
</body></html>`;

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/local/bin/google-chrome' });
  const page = await browser.newPage();
  for (const [name, size] of icons) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<html><body style="margin:0;background:transparent"><img src="${dataUri}" style="width:${size}px;height:${size}px;display:block"></body></html>`);
    await page.screenshot({ path: path.join(root, 'assets', name), omitBackground: true });
  }
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.setContent(splashHtml);
  await page.screenshot({ path: path.join(root, 'assets/splash.png') });
  await browser.close();
  console.log('assets rendered');
})();
