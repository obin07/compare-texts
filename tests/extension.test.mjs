// Extension tests: load dist/chrome as an unpacked extension in real headless Chrome and Edge,
// and check the packages for both stores. Requires `npm run build` first.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { launch, findBrowser } from '../scripts/cdp.mjs';
import { startStatic, ROOT } from './helpers.mjs';

const DIST = path.join(ROOT, 'dist');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const readJson = p => JSON.parse(fs.readFileSync(p, 'utf8'));
const pkg = readJson(path.join(ROOT, 'package.json'));

// ---------- Package checks (no browser needed) ----------
describe('Packages for the stores', () => {
  const chrome = readJson(path.join(DIST, 'chrome/manifest.json'));
  const firefox = readJson(path.join(DIST, 'firefox/manifest.json'));

  it('E-01 both manifests are MV3, versioned from package.json, and list only the permissions we use', () => {
    for (const m of [chrome, firefox]) {
      assert.equal(m.manifest_version, 3);
      assert.equal(m.version, pkg.version);
      assert.equal(m.host_permissions, undefined, 'asks for access to websites');
      assert.equal(m.content_scripts, undefined, 'runs on every page');
      assert.deepEqual([...m.permissions].sort().filter(p => p !== 'sidePanel'), ['activeTab', 'contextMenus', 'scripting', 'storage']);
      for (const size of ['16', '32', '48', '128']) assert.ok(fs.existsSync(path.join(DIST, m === chrome ? 'chrome' : 'firefox', m.icons[size])), `icon ${size} missing`);
    }
  });

  it('E-02 Chrome uses a service worker and the side panel; Firefox uses background scripts, the sidebar and a gecko id', () => {
    assert.equal(chrome.background.service_worker, 'background.js');
    assert.equal(chrome.side_panel.default_path, 'app.html?view=panel');
    assert.ok(chrome.permissions.includes('sidePanel'));
    assert.equal(firefox.background.service_worker, undefined, 'Firefox does not support background.service_worker');
    assert.deepEqual(firefox.background.scripts, ['background.js']);
    assert.equal(firefox.sidebar_action.default_panel, 'app.html?view=panel');
    assert.ok(firefox.browser_specific_settings.gecko.id);
    assert.deepEqual(firefox.browser_specific_settings.gecko.data_collection_permissions, { required: ['none'] });
  });

  it('E-03 the code makes no network requests and loads nothing remote (store rule + privacy promise)', () => {
    for (const target of ['chrome', 'firefox', 'web']) {
      const dir = path.join(DIST, target);
      const files = fs.readdirSync(path.join(dir, 'assets')).filter(f => /\.(js|css)$/.test(f)).map(f => path.join(dir, 'assets', f));
      if (target !== 'web') files.push(path.join(dir, 'background.js'));
      files.push(path.join(dir, 'app.html'));
      for (const f of files) {
        const src = fs.readFileSync(f, 'utf8');
        for (const api of ['fetch(', 'XMLHttpRequest', 'WebSocket', 'sendBeacon', 'EventSource', 'importScripts', 'eval(', 'new Function']) {
          assert.ok(!src.includes(api), `${path.relative(ROOT, f)} uses ${api}`);
        }
        assert.doesNotMatch(src, /(src|href)=["']?https?:|@import\s+url\(["']?https?:|url\(["']?https?:/, `${path.relative(ROOT, f)} loads a remote resource`);
      }
    }
  });

  it('E-04 the zips have manifest.json at the root (what both stores require)', () => {
    for (const target of ['chrome', 'firefox']) {
      const zip = fs.readFileSync(path.join(DIST, `difflens-${target}-${pkg.version}.zip`));
      // First local file header name, and the central directory entries.
      const names = [];
      for (let i = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])); i >= 0 && i < zip.length; i = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), i + 4)) {
        const len = zip.readUInt16LE(i + 28);
        names.push(zip.subarray(i + 46, i + 46 + len).toString());
      }
      assert.ok(names.includes('manifest.json'), `${target} zip: ${names.slice(0, 5)}`);
      assert.ok(names.includes('app.html') && names.includes('background.js'));
      // The manifest inside the zip is the one in dist.
      const at = zip.indexOf(Buffer.from('manifest.json'));
      const hdr = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), at);
      const size = zip.readUInt32LE(hdr + 18);
      const data = zlib.inflateRawSync(zip.subarray(hdr + 30 + 13, hdr + 30 + 13 + size)).toString();
      assert.equal(JSON.parse(data).version, pkg.version);
    }
  });
});

// ---------- Live tests in each installed Chromium browser ----------
const BROWSERS = [['Chrome', findBrowser('chrome')], ['Edge', findBrowser('edge')]].filter(([, p]) => p);
let port = 9350;

for (const [name, browserPath] of BROWSERS) {
  describe(`Live in ${name}`, () => {
    let b, sw, extId, web;
    const appUrl = q => `chrome-extension://${extId}/app.html${q || ''}`;

    // Open a page and wait until it has loaded.
    async function open(url, ready = `document.readyState === 'complete'`) {
      const page = await b.newPage(url);
      for (let i = 0; i < 100; i++) { try { if (await page.eval(ready)) return page; } catch {} await sleep(100); }
      throw new Error(`page not ready: ${url}`);
    }
    async function waitFor(page, expr, ms = 5000) {
      const end = Date.now() + ms;
      while (Date.now() < end) { try { if (await page.eval(expr)) return true; } catch {} await sleep(100); }
      return false;
    }
    const setText = (page, i, text) => page.eval(`(() => {
      const ta = document.querySelectorAll('textarea')[${i}];
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, ${JSON.stringify(text)});
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    const appTabs = async () => (await b.targets()).filter(t => t.type === 'page' && t.url.startsWith(`chrome-extension://${extId}/app.html`));

    before(async () => {
      web = await startStatic(3990 + BROWSERS.findIndex(x => x[0] === name), path.join(ROOT, 'tests', 'pages'));
      b = await launch({ browserPath, port: port++, extensionPath: path.join(DIST, 'chrome') });
      extId = b.extensionId;
      let target;
      for (let i = 0; i < 50 && !target; i++) {
        target = (await b.targets()).find(t => t.type === 'service_worker' && t.url === `chrome-extension://${extId}/background.js`);
        if (!target) await sleep(100);
      }
      assert.ok(target, 'background service worker did not start');
      sw = await b.attach(target.targetId);
      // A just-started worker can briefly answer before its script has run (seen in Edge):
      // wait until the extension APIs and our background script are there.
      let ready = false;
      for (let i = 0; i < 50 && !ready; i++) {
        try { ready = await sw.eval(`typeof chrome === 'object' && !!chrome.contextMenus && !!globalThis.__difflens`); } catch {}
        if (!ready) await sleep(100);
      }
      assert.ok(ready, 'background script did not finish loading');
      await sleep(300); // let onInstalled finish creating the menus
    });
    after(() => { b?.close(); web?.proc.kill(); });

    it('E-10 installs: the background worker runs and is our extension', async () => {
      assert.equal(await sw.eval(`chrome.runtime.getManifest().short_name`), 'DiffLens');
    });

    it('E-11 right-click menu items are registered and the toolbar button opens the full-screen tab, not the side panel', async () => {
      // There is no API to list menu items: creating one with the same id fails if it exists.
      for (const id of ['difflens-original', 'difflens-modified', 'difflens-open-panel']) {
        const err = await sw.eval(`new Promise(r => chrome.contextMenus.create({ id: '${id}', title: 'x', contexts: ['selection'] }, () => r(chrome.runtime.lastError?.message || '')))`);
        assert.match(err, /duplicate/i, `menu item ${id} missing`);
      }
      const behaviour = await sw.eval(`chrome.sidePanel.getPanelBehavior()`);
      assert.equal(behaviour.openPanelOnActionClick, false);
    });

    it('E-12 the extension page compares offline, including large texts on the Web Worker', async () => {
      const page = await open(appUrl(), `document.querySelectorAll('textarea').length === 2`);
      await setText(page, 0, 'The total is $1,250.00');
      await setText(page, 1, 'The total is $1,350.00');
      await page.eval(`document.querySelector('.compare-btn').click()`);
      assert.ok(await waitFor(page, `/1 line differs/.test(document.querySelector('.result-summary')?.textContent)`), 'small compare failed');
      // > 20,000 characters goes through the worker: proves the CSP allows it in an extension.
      const big = Array.from({ length: 2000 }, (_, i) => `Clause ${i + 1}: the parties agree to the terms.`).join('\n');
      await setText(page, 0, big);
      await setText(page, 1, big.replace('Clause 1500:', 'Clause 1500 (amended):'));
      await page.eval(`document.querySelector('.compare-btn').click()`);
      assert.ok(await waitFor(page, `/1 line differs.*of 2,?000/.test(document.querySelector('.result-summary')?.textContent)`, 10000),
        'large compare failed: ' + await page.eval(`[...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | ') || document.querySelector('.result-summary')?.textContent`));
      await b.browser.send('Target.closeTarget', { targetId: page.targetId });
    });

    it('E-13 settings are saved in storage.sync; the texts are never stored anywhere', async () => {
      const page = await open(appUrl(), `document.querySelectorAll('textarea').length === 2`);
      await setText(page, 0, 'CONFIDENTIAL draft text');
      await page.eval(`[...document.querySelectorAll('.mode-tab')].find(b => b.textContent === 'Lines').click()`);
      // storage.sync writes are async and sometimes slower than 300 ms in Edge: wait for it, don't guess.
      let sync = {};
      for (let i = 0; i < 40 && sync['difflens.prefs.mode'] !== 'lines'; i++) {
        await sleep(100);
        sync = await sw.eval(`chrome.storage.sync.get(null)`);
      }
      assert.equal(sync['difflens.prefs.mode'], 'lines');
      const all = JSON.stringify([sync, await sw.eval(`chrome.storage.local.get(null)`), await sw.eval(`chrome.storage.session.get(null)`)]);
      assert.ok(!all.includes('CONFIDENTIAL'), 'text found in extension storage');
      // A new page starts with the saved setting.
      const page2 = await open(appUrl(), `document.querySelectorAll('textarea').length === 2`);
      assert.equal(await page2.eval(`document.querySelector('.mode-tab[aria-checked="true"]').textContent`), 'Lines');
      await sw.eval(`chrome.storage.sync.clear()`);
      for (const p of [page, page2]) await b.browser.send('Target.closeTarget', { targetId: p.targetId });
    });

    it('E-14 the reader keeps line breaks in page selections and reads selections inside text boxes', async () => {
      const src = await sw.eval(`globalThis.__difflens.selectionInPage.toString()`);
      const page = await open(`${web.base.replace('app.html', 'source.html')}`);
      const para = await page.eval(`(() => { const r = document.createRange(); r.selectNodeContents(document.getElementById('para'));
        getSelection().removeAllRanges(); getSelection().addRange(r); return (${src})(); })()`);
      assert.equal(para, 'Payment is due within 30 days.\nLate fees apply after 45 days.');
      const box = await page.eval(`(() => { const t = document.getElementById('box'); t.focus(); t.setSelectionRange(6, 16); return (${src})(); })()`);
      assert.equal(box, 'beta\ngamma');
      await b.browser.send('Target.closeTarget', { targetId: page.targetId });
    });

    it('E-15 "Compare selection as Original", then "as Modified", fill one DiffLens page and compare', async () => {
      for (const t of await appTabs()) await b.browser.send('Target.closeTarget', { targetId: t.targetId });
      const tab = await sw.eval(`chrome.tabs.create({ url: '${web.base.replace('app.html', 'source.html')}' })`);
      await sleep(800);
      // A real right-click passes the tab with its title (access granted by the click via activeTab).
      const menuTab = { ...tab, title: 'Contract v1 — test page' };
      // Called directly (tests cannot click a real menu). Each pick shows the full-screen DiffLens tab.
      await sw.eval(`globalThis.__difflens.handleMenuClick({ menuItemId: 'difflens-original', frameId: 0,
        selectionText: 'Payment is due within 30 days.' }, ${JSON.stringify(menuTab)})`);
      let app;
      for (let i = 0; i < 50 && !app; i++) { app = (await appTabs())[0]; if (!app) await sleep(100); }
      assert.ok(app, 'no DiffLens page opened');
      const page = await b.attach(app.targetId);
      assert.ok(await waitFor(page, `document.querySelectorAll('textarea')[0]?.value === 'Payment is due within 30 days.'`), 'Original not filled');
      assert.ok(await waitFor(page, `[...document.querySelectorAll('.toast')].some(t => /Contract v1.*loaded into Original/s.test(t.textContent))`), 'no toast naming the source page');

      await sw.eval(`globalThis.__difflens.handleMenuClick({ menuItemId: 'difflens-modified', frameId: 0,
        selectionText: 'Payment is due within 45 days.' }, ${JSON.stringify(menuTab)})`);
      assert.ok(await waitFor(page, `document.querySelectorAll('textarea')[1]?.value === 'Payment is due within 45 days.'`), 'Modified not filled');
      assert.ok(await waitFor(page, `/1 line differs/.test(document.querySelector('.result-summary')?.textContent)`), 'did not compare automatically');
      assert.equal((await appTabs()).length, 1, 'opened a second DiffLens tab instead of reusing the first');
      assert.deepEqual(await sw.eval(`chrome.storage.session.get(null)`), {}, 'selection left behind in storage');
    });

    it('E-16 the side panel layout has an "Open in a full tab" button; the full tab does not', async () => {
      const panel = await open(appUrl('?view=panel'), `document.querySelectorAll('textarea').length === 2`);
      assert.equal(await panel.eval(`!!document.querySelector('[aria-label="Open DiffLens in a full tab"]')`), true);
      assert.equal(await panel.eval(`document.documentElement.classList.contains('in-panel')`), true);
      const full = await open(appUrl(), `document.querySelectorAll('textarea').length === 2`);
      assert.equal(await full.eval(`!!document.querySelector('[aria-label="Open DiffLens in a full tab"]')`), false);
      for (const p of [panel, full]) await b.browser.send('Target.closeTarget', { targetId: p.targetId });
    });
  });
}
