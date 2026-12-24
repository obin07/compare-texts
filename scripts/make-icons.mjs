// Renders the Kiratimma icon (orange tile with ⇆ arrows) to PNG at the sizes the stores need.
// Run once with `npm run icons`; the PNGs are committed in public/icons.
import fs from 'node:fs';
import { launch } from './cdp.mjs';

const SIZES = [16, 32, 48, 128];
const svg = size => {
  const sw = size <= 16 ? 2.6 : size <= 32 ? 2.4 : 2.2;   // thicker strokes stay readable when small
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#f05a1f"/><stop offset="1" stop-color="#c23408"/></linearGradient></defs>
  <rect x="0.5" y="0.5" width="23" height="23" rx="5.5" fill="url(#g)"/>
  <g fill="none" stroke="#fff" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" transform="translate(2.4 2.4) scale(0.8)">
    <path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/>
  </g></svg>`;
};

const b = await launch({ port: 9341 });
try {
  const page = await b.newPage();
  await page.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
  fs.mkdirSync('public/icons', { recursive: true });
  for (const size of SIZES) {
    await page.send('Emulation.setDeviceMetricsOverride', { width: size, height: size, deviceScaleFactor: 1, mobile: false });
    const html = `<html><body style="margin:0;background:transparent">${svg(size)}</body></html>`;
    await page.send('Page.navigate', { url: 'data:text/html;base64,' + Buffer.from(html).toString('base64') });
    await new Promise(r => setTimeout(r, 300));
    const { data } = await page.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: size, height: size, scale: 1 } });
    fs.writeFileSync(`public/icons/icon-${size}.png`, Buffer.from(data, 'base64'));
    console.log(`icon-${size}.png`);
  }
  fs.writeFileSync('public/icons/icon.svg', svg(128));
} finally { b.close(); }
