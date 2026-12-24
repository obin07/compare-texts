// End-to-end UI tests: load the built extension (dist/chrome) in headless Chrome/Edge and drive
// its page over the DevTools protocol (no extra npm packages). Requires `npm run build` first.
// Set BROWSER_PATH to use a specific Chrome/Edge binary.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fixture, ROOT } from './helpers.mjs';
import { launch, findBrowser } from '../scripts/cdp.mjs';
const FIX = path.join(ROOT, 'tests', 'fixtures');
const browserPath = findBrowser();

const sleep = ms => new Promise(r => setTimeout(r, ms));
let b, page, extId;
const appUrl = (q = '') => `chrome-extension://${extId}/app.html${q}`;

// { result } or { error }, so a failed DevTools command never throws inside a test.
async function send(method, params = {}) {
  try { return { result: await page.send(method, params) }; } catch (error) { return { error }; }
}
const js = expr => page.eval(expr);
async function waitFor(expr, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { if (await js(expr)) return true; } catch {} await sleep(100); }
  return false;
}

// --- page actions ---
async function reload() {
  // Each test starts from default settings (preferences are remembered in storage.sync).
  await js('chrome.storage.sync.clear()').catch(() => {});
  await send('Page.navigate', { url: appUrl() });
  await waitFor(`document.querySelectorAll('textarea').length === 2`);
}
const setText = (i, text) => js(`(() => {
  const ta = document.querySelectorAll('textarea')[${i}];
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, ${JSON.stringify(text)});
  ta.dispatchEvent(new Event('input', { bubbles: true }));
})()`);
const clickMode = label => js(`[...document.querySelectorAll('.mode-tab')].find(b => b.textContent === ${JSON.stringify(label)}).click()`);
const clickView = label => js(`[...document.querySelectorAll('.view-switch button')].find(b => b.textContent.includes(${JSON.stringify(label)})).click()`);
async function compare() {
  await sleep(50);
  await js(`document.querySelector('.compare-btn').click()`);
  await waitFor(`!document.querySelector('.compare-btn').disabled`);
  await sleep(250);
}
async function load(i, a, b, mode) {
  await reload();
  await setText(0, a); await setText(1, b);
  if (mode) await clickMode(mode);
  await sleep(50);
  await compare();
}
const rows = () => js(`[...document.querySelectorAll('.split-text')].map(c => ({
  side: c.previousElementSibling.previousElementSibling.classList.contains('split-r') ? 'R' : 'L',
  cls: c.className, text: c.textContent }))`);
const outputText = () => js(`document.querySelector('.results-body').innerText`);
const toasts = () => js(`[...document.querySelectorAll('.toast')].map(t => t.textContent)`);

before(async () => {
  if (!browserPath) return;
  b = await launch({ browserPath, port: 9334, extensionPath: path.join(ROOT, 'dist', 'chrome') });
  extId = b.extensionId;
  page = await b.newPage(appUrl());
  await send('Page.enable');
  await send('DOM.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  await waitFor(`document.querySelectorAll('textarea').length === 2`);
});
after(() => { b?.close(); });

const opts = { skip: browserPath ? false : 'no Chrome/Edge found (set BROWSER_PATH)' };

describe('Split view', opts, () => {
  it('UI-01 lines fixture: removed lines on the left, added on the right, rows aligned', async () => {
    await load(0, fixture('lines-original.txt'), fixture('lines-modified.txt'), 'Lines');
    const r = await rows();
    const left = r.filter(x => x.side === 'L'), right = r.filter(x => x.side === 'R');
    assert.equal(left.length, right.length, 'left and right columns have different row counts');
    const del = left.filter(x => /split-del/.test(x.cls)).map(x => x.text);
    const add = right.filter(x => /split-add/.test(x.cls)).map(x => x.text);
    for (const t of ['bananas', 'eggs']) assert.ok(del.some(d => d.includes(t)), `left should mark "${t}"`);
    for (const t of ['blueberries', 'dates', 'butter']) assert.ok(add.some(d => d.includes(t)), `right should mark "${t}"`);
  });

  it('UI-02 words fixture: only the changed words are highlighted inside a changed line', async () => {
    await load(0, fixture('words-original.txt'), fixture('words-modified.txt'), 'Words');
    const marks = await js(`[...document.querySelectorAll('.hl-del')].map(m => m.textContent.trim())`);
    for (const w of ['brown', 'jumps', '12', 'Europe']) assert.ok(marks.includes(w), `"${w}" should be highlighted`);
  });

  it('UI-03 identical texts show the "No differences" banner', async () => {
    const t = fixture('lines-original.txt');
    await load(0, t, t, 'Lines');
    assert.ok(await js(`!!document.querySelector('.split-identical')`));
  });

  it('UI-04 "Show unchanged" off folds identical lines', async () => {
    await load(0, fixture('lines-original.txt'), fixture('lines-modified.txt'), 'Lines');
    await js(`document.querySelector('.results-actions .toggle input').click()`);
    await sleep(200);
    assert.ok(await js(`document.querySelectorAll('.split-fold').length > 0`));
    assert.equal(await js(`document.querySelectorAll('.split-text.split-equal').length`), 0);
  });

  it('UI-05 emoji in Characters mode are highlighted whole, not as broken halves', async () => {
    await load(0, fixture('unicode-original.txt'), fixture('unicode-modified.txt'), 'Characters');
    const marks = await js(`[...document.querySelectorAll('.hl-add, .hl-del')].map(m => m.textContent)`);
    const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
    assert.ok(!marks.some(m => lone.test(m)), `broken emoji highlights: ${JSON.stringify(marks)}`);
  });
});

describe('Workflow and state', opts, () => {
  it('UI-06 switching diff mode after Compare does not show a stale/mismatched result', async () => {
    await load(0, 'one two three\nfour', 'one 2 three\nfour five', 'Characters');
    await clickView('Inline');
    await clickMode('Lines');
    await sleep(300);
    const afterSwitch = await outputText();
    await compare();
    const fresh = await outputText();
    assert.equal(afterSwitch, fresh, 'output after switching mode differs from a real Lines compare');
  });

  it('UI-07 Swap updates (or clears) the result instead of leaving the old one', async () => {
    await load(0, 'apple', 'banana', 'Words');
    await js(`document.querySelector('.swap-btn').click()`);
    await sleep(300);
    const r = await rows();
    const leftNow = r.filter(x => x.side === 'L').map(x => x.text).join('');
    assert.ok(r.length === 0 || leftNow.includes('banana'), `left column still shows "${leftNow}" after swap`);
  });

  it('UI-08 Export includes added/removed blank lines', async () => {
    await load(0, 'a\nb', 'a\n\nb', 'Lines');
    await js(`window.__blob = null; URL.createObjectURL = b => { window.__blob = b; return 'about:blank'; }; URL.revokeObjectURL = () => {}; HTMLAnchorElement.prototype.click = () => {}`);
    await js(`[...document.querySelectorAll('.results-actions .icon-btn')].find(b => b.textContent.includes('Export')).click()`);
    await sleep(200);
    const report = await js(`window.__blob.text()`);
    assert.match(report, /^\+\s*$/m, `blank added line missing from report:\n${report}`);
  });

  it('UI-09 the sort shortcut shown in the Clean up menu actually sorts lines A→Z', async () => {
    await reload();
    await setText(0, 'c\na\nb'); // the menu is disabled while both texts are empty
    // What the menu advertises must be what works.
    await js(`document.querySelector('.dropdown-wrap button').click()`);
    await sleep(150);
    const label = await js(`[...document.querySelectorAll('.dropdown-item')].find(b => b.textContent.includes('Sort A')).querySelector('kbd')?.textContent`);
    await js(`document.querySelector('.dropdown-wrap button').click()`);
    assert.equal(label, 'Ctrl+Shift+↑', `menu shows "${label}"`);
    await setText(0, 'c\na\nb');
    await js(`document.querySelectorAll('textarea')[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', code: 'ArrowUp', ctrlKey: true, shiftKey: true, bubbles: true }))`);
    await sleep(500);
    assert.equal(await js(`document.querySelectorAll('textarea')[0].value`), 'a\nb\nc');
  });

  it('UI-10 uploading a Windows (CRLF) file vs the same text in LF shows no differences', async () => {
    await reload();
    await clickMode('Lines');
    const doc = await send('DOM.getDocument');
    const inputs = await send('DOM.querySelectorAll', { nodeId: doc.result.root.nodeId, selector: 'input[type=file]' });
    await send('DOM.setFileInputFiles', { nodeId: inputs.result.nodeIds[0], files: [path.join(FIX, 'crlf-windows.txt')] });
    await send('DOM.setFileInputFiles', { nodeId: inputs.result.nodeIds[1], files: [path.join(FIX, 'lf-unix.txt')] });
    await waitFor(`document.querySelectorAll('textarea')[1].value.length > 0`);
    await compare();
    assert.ok(await js(`!!document.querySelector('.split-identical')`), 'identical text shown as different (line endings)');
  });

  it('UI-11 too-large input shows a clear size message', async () => {
    await reload();
    await setText(0, 'x'.repeat(10.5 * 1024 * 1024));
    await setText(1, 'y');
    await compare();
    const t = (await toasts()).join(' | ');
    assert.ok(t.length > 0, 'no message shown at all');
    assert.match(t, /too large.*10 MB/i, `unclear message: "${t}"`);
  });
});

describe('Regression: options', opts, () => {
  it('UI-14 Ignore case: each side keeps its own capitals and case-only changes are not flagged', async () => {
    await reload();
    await setText(0, 'Hello World\nSecond Line');
    await setText(1, 'hello world\nSecond line changed');
    await clickMode('Words');
    await js(`[...document.querySelectorAll('.header .toggle')].find(t => t.textContent.includes('Ignore case')).querySelector('input').click()`);
    await sleep(100);
    await compare();
    const r = await rows();
    const left = r.filter(x => x.side === 'L').map(x => x.text);
    const right = r.filter(x => x.side === 'R').map(x => x.text);
    assert.equal(left[0], 'Hello World');
    assert.equal(right[0], 'hello world');
    assert.match(r[0].cls, /split-equal/, 'case-only difference flagged as a change');
    const marks = await js(`[...document.querySelectorAll('.hl-add')].map(m => m.textContent.trim())`);
    assert.deepEqual(marks, ['changed']);
  });

  it('UI-15 JSON mode warns when the input is not valid JSON', async () => {
    await load(0, '{"a": 1,}', '{"a": 2}', 'JSON');
    const t = (await toasts()).join(' | ');
    assert.match(t, /not valid JSON/i, `toasts: "${t}"`);
  });

  it('UI-16 changing an option after Compare re-runs the comparison', async () => {
    await load(0, 'Apple pie', 'apple pie', 'Words');
    assert.equal(await js(`!!document.querySelector('.split-identical')`), false);
    await js(`[...document.querySelectorAll('.header .toggle')].find(t => t.textContent.includes('Ignore case')).querySelector('input').click()`);
    assert.ok(await waitFor(`!!document.querySelector('.split-identical')`), 'result not refreshed after toggling Ignore Case');
  });
});

describe('Accessibility and action bar', opts, () => {
  it('UI-17 every button, switch and text box has an accessible name', async () => {
    await load(0, 'a b', 'a c', 'Words');
    const unnamed = await js(`[...document.querySelectorAll('button, input:not([type=file]), textarea')].filter(el => {
      const lbl = el.getAttribute('aria-label') || el.textContent.trim() || el.closest('label')?.textContent.trim()
        || (el.getAttribute('aria-labelledby') && document.getElementById(el.getAttribute('aria-labelledby'))?.textContent.trim());
      return !lbl;
    }).map(el => el.outerHTML.slice(0, 80))`);
    assert.deepEqual(unnamed, []);
  });

  it('UI-18 option switches are reachable by keyboard (not display:none)', async () => {
    await reload();
    const res = await js(`[...document.querySelectorAll('.toggle input')].map(i => { i.focus(); return document.activeElement === i && getComputedStyle(i).display !== 'none'; })`);
    assert.ok(res.length >= 3 && res.every(Boolean), JSON.stringify(res));
  });

  it('UI-19 mode selector is a radio group operated with arrow keys', async () => {
    await reload();
    assert.equal(await js(`document.querySelector('.mode-tabs').getAttribute('role')`), 'radiogroup');
    await js(`document.querySelector('.mode-tab[aria-checked="true"]').focus()`);
    await js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`);
    await sleep(100);
    const now = await js(`({ checked: document.querySelector('.mode-tab[aria-checked="true"]').textContent, focused: document.activeElement.textContent })`);
    assert.deepEqual(now, { checked: 'Lines', focused: 'Lines' });
  });

  it('UI-20 Ctrl+Enter compares from inside a text box, and the result is announced', async () => {
    await reload();
    await setText(0, 'one two'); await setText(1, 'one three');
    await js(`document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }))`);
    assert.ok(await waitFor(`!!document.querySelector('.split-grid')`), 'Ctrl+Enter did not compare');
    const live = await js(`document.querySelector('.result-summary[role=status]')?.textContent`);
    assert.match(live || '', /similar/);
  });

  it('UI-21 the bar between input and output stays slim (one row, ≤ 56 px)', async () => {
    await load(0, 'a', 'b', 'Words');
    const h = await js(`document.querySelector('.results-header').getBoundingClientRect().height`);
    assert.ok(h <= 56, `action bar is ${h}px tall`);
    assert.equal(await js(`document.querySelectorAll('.stats-bar, .center-col').length`), 0);
  });
});

describe('Mismatch highlighting and output layout', opts, () => {
  const lines12 = Array.from({ length: 12 }, (_, i) => `Item ${i + 1}, done ✓`);
  const modified = lines12.map((l, i) => (i === 9 ? 'Item 10 done' : l));

  for (const mode of ['Characters', 'Words']) {
    it(`UI-22 (${mode}) only line 10 is marked, on both sides, and only its comma and check mark are highlighted`, async () => {
      await load(0, lines12.join('\n'), modified.join('\n'), mode);
      const marked = await js(`[...document.querySelectorAll('.split-num.split-del, .split-num.split-add')].map(n => n.textContent)`);
      assert.deepEqual(marked, ['10', '10'], 'line number 10 should be marked on Original and Modified, nothing else');
      const left = await js(`[...document.querySelectorAll('.hl-del')].map(m => m.textContent)`);
      assert.deepEqual(left.join('').replace(/\s/g, ''), ',✓', `highlighted on Original: ${JSON.stringify(left)}`);
      // Removed is red and added is green, so the two sides are told apart (signs and bars too).
      const colours = await js(`(() => {
        const a = document.querySelector('.split-num.split-del'), b = document.querySelector('.split-num.split-add');
        return [getComputedStyle(a).color, getComputedStyle(b).color];
      })()`);
      assert.notEqual(colours[0], colours[1], 'Original and Modified markers should use different colours');
    });
  }

  it('UI-23 a 100% match highlights nothing', async () => {
    const t = lines12.join('\n');
    await load(0, t, t, 'Words');
    const n = await js(`document.querySelectorAll('.hl-del, .hl-add, .split-del, .split-add').length`);
    assert.equal(n, 0);
    const bg = await js(`getComputedStyle(document.querySelector('.split-identical')).backgroundColor`);
    assert.match(bg, /rgba\(0, 0, 0, 0\)|transparent/, `identical banner is tinted: ${bg}`);
  });

  it('UI-24 Compare button is centred in the action bar', async () => {
    await reload();
    const off = await js(`(() => {
      const bar = document.querySelector('.results-header').getBoundingClientRect();
      const btn = document.querySelector('.compare-btn').getBoundingClientRect();
      return Math.abs((btn.left + btn.width / 2) - (bar.left + bar.width / 2));
    })()`);
    assert.ok(off <= 2, `Compare is ${off}px off centre`);
  });

  it('UI-25 full window: before Compare there is no output area; after, the output fills the window to the bottom edge', async () => {
    await reload();
    assert.equal(await js(`!!document.querySelector('.results-body')`), false);
    await load(0, 'a\nb\nc', 'a\nB\nc', 'Words');
    const fit = await js(`(() => {
      const body = document.querySelector('.results-body');
      return { bottom: Math.round(body.getBoundingClientRect().bottom), height: innerHeight,
               scrolls: body.scrollHeight > body.clientHeight, pageScrolls: document.documentElement.scrollHeight > innerHeight };
    })()`);
    assert.deepEqual(fit, { bottom: fit.height, height: fit.height, scrolls: false, pageScrolls: false });
  });
});

describe('Single point for editing both texts', opts, () => {
  const values = () => js(`[...document.querySelectorAll('textarea')].map(t => t.value)`);
  const openTransform = async () => { await js(`document.querySelector('.dropdown-wrap button').click()`); await sleep(150); };
  const pick = label => js(`[...document.querySelectorAll('.dropdown-item')].find(b => b.textContent.includes(${JSON.stringify(label)})).click()`);

  it('UI-30 panels no longer have their own Clean up or Clear; there is one of each in the action bar', async () => {
    await reload();
    assert.equal(await js(`document.querySelectorAll('.panel .dropdown-wrap, .panel .danger').length`), 0);
    assert.equal(await js(`document.querySelectorAll('.results-header .dropdown-wrap').length`), 1);
    assert.equal(await js(`document.querySelectorAll('.results-header .clear-btn').length`), 1);
    // Per-side actions stay with their panel.
    assert.equal(await js(`document.querySelectorAll('.panel [aria-label^="Load file"], .panel [aria-label^="Copy"]').length`), 4);
  });

  it('UI-31 one Clean up choice changes Original and Modified together, and Undo restores both', async () => {
    await reload();
    await setText(0, 'a\na\nb'); await setText(1, 'x\nx');
    await openTransform();
    await pick('Remove duplicate lines');
    assert.ok(await waitFor(`document.querySelectorAll('textarea')[1].value === 'x'`));
    assert.deepEqual(await values(), ['a\nb', 'x']);
    await js(`[...document.querySelectorAll('.toast-action')].find(b => b.textContent === 'Undo').click()`);
    await sleep(200);
    assert.deepEqual(await values(), ['a\na\nb', 'x\nx']);
  });

  it('UI-32 a transform updates the result too, when one is showing', async () => {
    await load(0, 'b\na', 'a\nb', 'Lines');
    assert.equal(await js(`!!document.querySelector('.split-identical')`), false);
    await openTransform();
    await pick('Sort A');
    assert.ok(await waitFor(`!!document.querySelector('.split-identical')`), 'result not refreshed after sorting both texts');
  });

  it('UI-33 Clear empties both texts and the result; Undo brings all of it back', async () => {
    await load(0, 'one', 'two', 'Words');
    await js(`document.querySelector('.clear-btn').click()`);
    await sleep(200);
    assert.deepEqual(await values(), ['', '']);
    assert.equal(await js(`!!document.querySelector('.results-body')`), false);
    await js(`[...document.querySelectorAll('.toast-action')].find(b => b.textContent === 'Undo').click()`);
    assert.ok(await waitFor(`!!document.querySelector('.results-body')`), 'result not restored');
    assert.deepEqual(await values(), ['one', 'two']);
  });

  it('UI-34 a transform shortcut typed in either panel applies to both texts', async () => {
    await reload();
    await setText(0, 'c\na\nb'); await setText(1, 'z\ny');
    await js(`document.querySelectorAll('textarea')[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', code: 'ArrowUp', ctrlKey: true, shiftKey: true, bubbles: true }))`);
    assert.ok(await waitFor(`document.querySelectorAll('textarea')[0].value === 'a\\nb\\nc'`));
    assert.deepEqual(await values(), ['a\nb\nc', 'y\nz']);
  });

  it('UI-35 Clean up and Clear are disabled while both texts are empty', async () => {
    await reload();
    assert.deepEqual(await js(`[document.querySelector('.dropdown-wrap button').disabled, document.querySelector('.clear-btn').disabled]`), [true, true]);
  });
});

describe('Sizing to content', opts, () => {
  const heights = () => js(`(() => {
    const r = s => document.querySelector(s)?.getBoundingClientRect();
    const lh = parseFloat(getComputedStyle(document.querySelector('textarea')).lineHeight);
    return { input: Math.round(r('.panel-body').height), line: lh,
             barTop: Math.round(r('.results-header').top), editorBottom: Math.round(r('.editor-area').bottom),
             outTop: r('.results-body') ? Math.round(r('.results-body').top) : null,
             barBottom: Math.round(r('.results-header').bottom),
             pageScrolls: document.documentElement.scrollHeight > innerHeight };
  })()`);

  it('UI-26 one line of text takes one line of space, and the output follows directly', async () => {
    await load(0, 'The total is $1,250.00 ✓', 'The total is $1250.00', 'Words');
    const h = await heights();
    assert.ok(h.input <= h.line + 24, `input area is ${h.input}px for one ${h.line}px line`);
    assert.ok(Math.abs(h.barTop - h.editorBottom) <= 2, 'action bar is not directly under the inputs');
    assert.ok(Math.abs(h.outTop - h.barBottom) <= 1, 'output is not directly under the action bar');
    assert.match(await js(`document.querySelector('.result-summary').textContent`), /1 line differs/);
  });

  it('UI-27 both panels grow to the longer text (5 lines vs 2)', async () => {
    await load(0, 'a\nb\nc\nd\ne', 'a\nb', 'Words');
    const h = await heights();
    const [l, r] = await js(`[...document.querySelectorAll('.panel-body')].map(p => Math.round(p.getBoundingClientRect().height))`);
    assert.equal(l, r, 'panels differ in height');
    assert.ok(h.input >= 5 * h.line && h.input <= 5 * h.line + 24, `input area ${h.input}px for 5 lines of ${h.line}px`);
  });

  it('UI-28 long text is capped so the output stays visible; nothing makes the page scroll', async () => {
    const big = Array.from({ length: 300 }, (_, i) => `Line ${i + 1} of the document`);
    await load(0, big.join('\n'), big.map((l, i) => (i === 149 ? l + ', edited' : l)).join('\n'), 'Words');
    const h = await heights();
    assert.ok(h.input <= 0.45 * 900, `inputs take ${h.input}px of a 900px window`);
    assert.equal(h.pageScrolls, false);
    assert.match(await js(`document.querySelector('.result-summary').textContent`), /1 line differs.*of 300/);
  });

  it('UI-29 identical texts are summarised as "Identical"', async () => {
    await load(0, 'same\ntext', 'same\ntext', 'Words');
    assert.match(await js(`document.querySelector('.result-summary').textContent`), /Identical/);
  });
});

describe('Security and layout', opts, () => {
  it('UI-12 HTML/script in the input is shown as text and never executed', async () => {
    const payload = fixture('xss-payload.txt');
    await load(0, payload, payload + ' changed', 'Words');
    await sleep(300);
    assert.equal(await js(`window.__xss`), undefined, 'injected script ran');
    assert.match(await outputText(), /<img src=x/);
  });

  it('UI-13 large input scrolls inside the panels; the page itself does not scroll', async () => {
    const big = Array.from({ length: 400 }, (_, i) => `Line ${i}`).join('\n');
    await load(0, big, big.replace('Line 7\n', 'Line seven\n'), 'Lines');
    assert.equal(await js(`document.documentElement.scrollHeight > innerHeight`), false);
    // The text box grows to its content; the panel around it scrolls.
    assert.ok(await js(`(() => { const p = document.querySelector('.panel-body'); return p.scrollHeight > p.clientHeight; })()`));
    assert.ok(await js(`(() => { const r = document.querySelector('.results-body'); return r.scrollHeight > r.clientHeight; })()`));
  });
});

describe('Final touch: long text, navigation, files, preferences', opts, () => {
  const inView = sel => js(`(() => {
    const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (r.height < 10 || r.bottom > innerHeight || r.top < 0) return false;
    return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  })()`);
  const key = (k, extra = '') => js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true ${extra} }))`);
  const count = () => js(`document.querySelector('.change-count')?.textContent`);

  it('UI-36 with very long text and before any compare, the action bar and Compare stay on screen', async () => {
    await reload();
    const longLines = Array.from({ length: 1500 }, (_, i) => `Row ${i} ` + 'lorem ipsum dolor sit amet '.repeat(12)).join('\n');
    await setText(0, longLines);
    await setText(1, 'x'.repeat(60000));
    await sleep(300);
    assert.ok(await inView('.compare-btn'), 'Compare button is not visible and clickable');
    assert.ok(await inView('.clear-btn'), 'Clear button is not visible and clickable');
    assert.equal(await js(`document.documentElement.scrollHeight > innerHeight`), false, 'page scrolls');
    await compare();
    assert.ok(await js(`!!document.querySelector('.results-body')`), 'no result after clicking Compare');
    assert.ok(await inView('.compare-btn'), 'Compare button is hidden after the result appears');
  });

  it('UI-37 F7 / Shift+F7 and the arrow buttons move between changes and wrap around', async () => {
    const base = Array.from({ length: 80 }, (_, i) => `line ${i + 1}`);
    const mod = base.map((l, i) => (i === 2 ? 'line three' : i === 70 ? 'line seventy-one' : l));
    await load(0, base.join('\n'), mod.join('\n'), 'Words');
    assert.equal(await count(), '2 changes');
    await key('F7');
    await sleep(100);
    assert.equal(await count(), '1 of 2');
    assert.ok(await js(`document.querySelector('.split-current') !== null`), 'current change not marked');
    await key('F7');
    await sleep(700);
    assert.equal(await count(), '2 of 2');
    // The current change is scrolled into the output's view.
    assert.ok(await js(`(() => {
      const box = document.querySelector('.results-body').getBoundingClientRect();
      const r = document.querySelector('.split-current').getBoundingClientRect();
      return r.top >= box.top && r.bottom <= box.bottom;
    })()`), 'current change is not scrolled into view');
    await key('F7');
    await sleep(100);
    assert.equal(await count(), '1 of 2', 'did not wrap to the first change');
    await key('F7', ', shiftKey: true');
    await sleep(100);
    assert.equal(await count(), '2 of 2', 'Shift+F7 did not wrap to the last change');
    await js(`document.querySelector('.nav-btn[aria-label="Previous change"]').click()`);
    await sleep(100);
    assert.equal(await count(), '1 of 2');
  });

  it('UI-38 F7 from the Inline view switches to Side by side to show the change', async () => {
    await load(0, 'a\nb\nc', 'a\nB\nc', 'Words');
    await clickView('Inline');
    await sleep(100);
    await key('F7');
    await sleep(200);
    assert.ok(await js(`!!document.querySelector('.split-grid')`), 'not switched to split view');
    assert.equal(await count(), '1 of 1');
  });

  const drop = async (panel, name, content) => {
    const p = `document.querySelectorAll('.panel')[${panel}]`;
    await js(`(() => {
      const dt = new DataTransfer();
      dt.items.add(new File([${JSON.stringify(content)}], ${JSON.stringify(name)}, { type: 'text/plain' }));
      window.__dt = dt;
      ${p}.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true }));
    })()`);
    const shown = await waitFor(`!!${p}.querySelector('.drop-overlay')`, 1000);
    await js(`${p}.dispatchEvent(new DragEvent('drop', { dataTransfer: window.__dt, bubbles: true, cancelable: true }))`);
    return shown;
  };

  it('UI-39 dropping a file on a panel loads it into that side', async () => {
    await reload();
    assert.equal(await drop(1, 'notes.txt', 'dropped text\nsecond line'), true, 'no drop overlay while dragging');
    assert.ok(await waitFor(`document.querySelectorAll('textarea')[1].value === 'dropped text\\nsecond line'`), 'file not loaded');
    assert.equal(await js(`document.querySelectorAll('textarea')[0].value`), '', 'wrong side changed');
    assert.equal(await js(`!!document.querySelector('.drop-overlay')`), false, 'overlay left behind');
    assert.ok((await toasts()).some(t => /Loaded notes\.txt into Modified/.test(t)));
  });

  it('UI-40 a binary file is refused with a clear message', async () => {
    await reload();
    await drop(0, 'image.png', 'PNG\u0000\u0001\u0002');
    await sleep(300);
    assert.equal(await js(`document.querySelectorAll('textarea')[0].value`), '');
    assert.ok((await toasts()).some(t => /binary/.test(t)), 'no binary-file message');
  });

  it('UI-41 the two input panels scroll together', async () => {
    await reload();
    const big = Array.from({ length: 400 }, (_, i) => `Line ${i}`).join('\n');
    await setText(0, big); await setText(1, big);
    await sleep(200);
    await js(`document.querySelectorAll('.panel-body')[0].scrollTop = 600`);
    await sleep(300);
    assert.equal(await js(`document.querySelectorAll('.panel-body')[1].scrollTop`), 600, 'right panel did not follow');
    await js(`document.querySelectorAll('.panel-body')[1].scrollTop = 200`);
    await sleep(300);
    assert.equal(await js(`document.querySelectorAll('.panel-body')[0].scrollTop`), 200, 'left panel did not follow');
  });

  it('UI-42 settings are remembered after a reload; the texts are not', async () => {
    await reload();
    await setText(0, 'secret text');
    await clickMode('Lines');
    await js(`[...document.querySelectorAll('.switch-input, input[type=checkbox]')].find(c => c.closest('label')?.textContent.includes('Ignore case')).click()`);
    await sleep(100);
    await send('Page.reload');
    await sleep(300);
    await waitFor(`document.querySelectorAll('textarea').length === 2`);
    assert.equal(await js(`document.querySelector('.mode-tab[aria-checked="true"]')?.textContent`), 'Lines');
    assert.equal(await js(`[...document.querySelectorAll('input[type=checkbox]')].find(c => c.closest('label')?.textContent.includes('Ignore case')).checked`), true);
    assert.equal(await js(`document.querySelectorAll('textarea')[0].value`), '', 'text was stored');
    assert.equal(await js(`Promise.all([chrome.storage.sync.get(null), chrome.storage.local.get(null), chrome.storage.session.get(null)]).then(a => JSON.stringify(a).includes('secret'))`), false, 'text was saved to extension storage');
    await reload();
    assert.equal(await js(`document.querySelector('.mode-tab[aria-checked="true"]')?.textContent`), 'Words', 'reload() did not reset settings');
  });

  it('UI-43 "?" opens the shortcuts dialog (not while typing); Close shuts it', async () => {
    await reload();
    await js(`document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true }))`);
    await sleep(100);
    assert.equal(await js(`document.querySelector('.shortcuts-dialog').open`), false, 'opened while typing');
    await js(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true }))`);
    await sleep(100);
    assert.equal(await js(`document.querySelector('.shortcuts-dialog').open`), true, 'did not open');
    assert.match(await js(`document.querySelector('.shortcuts-dialog').textContent`), /Next change.*F7|F7.*Next change/s);
    await js(`document.querySelector('.shortcuts-dialog button[aria-label="Close"]').click()`);
    await sleep(100);
    assert.equal(await js(`document.querySelector('.shortcuts-dialog').open`), false, 'did not close');
    await js(`document.querySelector('.help-btn').click()`);
    await sleep(100);
    assert.equal(await js(`document.querySelector('.shortcuts-dialog').open`), true, 'header button did not open it');
    await js(`document.querySelector('.shortcuts-dialog').close()`);
  });
});

describe('Resizable inputs and output', opts, () => {
  const box = sel => js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height), cx: Math.round(r.left + r.width / 2), cy: Math.round(r.top + r.height / 2) }; })()`);
  const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
  const big = Array.from({ length: 300 }, (_, i) => `Line ${i + 1} of the document`);
  const loadBig = () => load(0, big.join('\n'), big.map((l, i) => (i === 149 ? l + ', edited' : l)).join('\n'), 'Words');

  it('UI-44 dragging the handle makes the inputs smaller and the output bigger; the bar follows', async () => {
    await loadBig();
    const before = await box('.editor-area');
    const outBefore = await box('.results-body');
    const h = await box('.resize-handle');
    await mouse('mouseMoved', h.cx, h.cy, { buttons: 0 });
    await mouse('mousePressed', h.cx, h.cy);
    for (const dy of [-60, -120, -200]) await mouse('mouseMoved', h.cx, h.cy + dy);
    await mouse('mouseReleased', h.cx, h.cy - 200);
    await sleep(200);
    const after = await box('.editor-area');
    const outAfter = await box('.results-body');
    assert.ok(Math.abs(after.height - (before.height - 200)) <= 3, `inputs ${before.height} → ${after.height}, expected −200`);
    assert.ok(outAfter.height >= outBefore.height + 190, `output ${outBefore.height} → ${outAfter.height}`);
    assert.ok(Math.abs((await box('.results-header')).top - after.bottom) <= 2, 'action bar is not directly under the inputs');
    assert.equal(await js(`document.documentElement.scrollHeight > innerHeight`), false, 'page scrolls');
  });

  it('UI-45 the handle cannot squeeze either side away', async () => {
    await loadBig();
    const h = await box('.resize-handle');
    await mouse('mousePressed', h.cx, h.cy);
    await mouse('mouseMoved', h.cx, 2);
    await mouse('mouseReleased', h.cx, 2);
    await sleep(150);
    assert.ok((await box('.editor-area')).height >= 80, 'inputs collapsed');
    const h2 = await box('.resize-handle');
    await mouse('mousePressed', h2.cx, h2.cy);
    await mouse('mouseMoved', h2.cx, 899);
    await mouse('mouseReleased', h2.cx, 899);
    await sleep(150);
    assert.ok(await js(`document.querySelector('.compare-btn').getBoundingClientRect().bottom <= innerHeight`), 'action bar pushed off-screen');
    assert.ok((await box('.results-body')).height >= 100, 'output squeezed away');
  });

  it('UI-46 keyboard resizing, double-click resets to fit-to-content, and the size is remembered', async () => {
    await loadBig();
    const auto = (await box('.editor-area')).height;
    assert.equal(await js(`document.querySelector('.resize-handle').getAttribute('role')`), 'separator');
    await js(`document.querySelector('.resize-handle').focus()`);
    for (let i = 0; i < 3; i++) await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 });
    await sleep(150);
    const smaller = (await box('.editor-area')).height;
    assert.ok(Math.abs(smaller - (auto - 90)) <= 3, `ArrowUp ×3: ${auto} → ${smaller}`);
    assert.match(await js(`document.querySelector('.resize-handle').getAttribute('aria-valuetext')`), /Inputs use \d+% of the window$/);
    // Remembered after a reload (once there is a result again).
    await send('Page.reload'); await sleep(300);
    await waitFor(`document.querySelectorAll('textarea').length === 2`);
    await setText(0, big.join('\n')); await setText(1, big.join('\n') + '!');
    await compare();
    assert.ok(Math.abs((await box('.editor-area')).height - smaller) <= 3, 'size not remembered');
    // Double-click resets.
    const h = await box('.resize-handle');
    await mouse('mousePressed', h.cx, h.cy, { clickCount: 1 });
    await mouse('mouseReleased', h.cx, h.cy, { clickCount: 1 });
    await mouse('mousePressed', h.cx, h.cy, { clickCount: 2 });
    await mouse('mouseReleased', h.cx, h.cy, { clickCount: 2 });
    await sleep(150);
    assert.ok(Math.abs((await box('.editor-area')).height - auto) <= 3, 'double-click did not reset');
    assert.match(await js(`document.querySelector('.resize-handle').getAttribute('aria-valuetext')`), /fit to content/);
  });
});

describe('Browser-only engine and side panel layout', opts, () => {
  it('UI-47 a heavy comparison runs off the main thread: the page keeps responding', async () => {
    await reload();
    let a = '', b = '';
    for (let i = 0; i < 20000; i++) { a += String.fromCharCode(97 + (i * 7) % 26); b += String.fromCharCode(97 + (i * 11) % 26); }
    await setText(0, a); await setText(1, b);
    await clickMode('Characters');
    await sleep(50);
    await js(`document.querySelector('.compare-btn').click()`);
    await sleep(100);
    // While the worker is busy, the page must still answer quickly.
    const t0 = Date.now();
    await js(`document.title`);
    const ms = Date.now() - t0;
    assert.ok(ms < 500, `page blocked for ${ms} ms during the diff`);
    assert.ok(await waitFor(`!document.querySelector('.compare-btn').disabled`, 15000), 'compare never finished');
    const msg = await js(`(document.querySelector('.result-summary')?.textContent || '') + ' ' + [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' ')`);
    assert.match(msg, /differ|Identical|too (different|long)/i, `no result and no clear message: "${msg}"`);
  });

  for (const [width, height] of [[768, 800], [1024, 700], [1180, 720], [1280, 720], [1366, 768]]) {
    it(`UI-49 full tab at ${width}x${height}: every header and action-bar control fully on screen, none overlapping`, async () => {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      try {
        await send('Page.navigate', { url: appUrl() });
        await waitFor(`document.querySelectorAll('textarea').length === 2`);
        await setText(0, 'Payment is due within 30 days.\nLate fees apply after 45 days.');
        await setText(1, 'Payment is due within 45 days.\nLate fees apply after 60 days.');
        await compare();
        const r = await js(`(() => {
          const els = [...document.querySelectorAll('.header button, .header label, .results-header button, .results-header label, .result-summary')]
            .map(e => ({ e, b: e.getBoundingClientRect() })).filter(x => x.b.width > 0);
          const name = e => (e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 20);
          const cut = els.filter(({ b }) => b.left < 0 || b.top < 0 || b.right > innerWidth + 0.5).map(x => name(x.e));
          const clipped = els.filter(({ e }) => e.scrollWidth > e.clientWidth + 1).map(x => name(x.e));
          const overlap = [];
          for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) {
            const a = els[i], c = els[j]; if (a.e.contains(c.e) || c.e.contains(a.e)) continue;
            const ox = Math.min(a.b.right, c.b.right) - Math.max(a.b.left, c.b.left), oy = Math.min(a.b.bottom, c.b.bottom) - Math.max(a.b.top, c.b.top);
            if (ox > 1 && oy > 1) overlap.push(name(a.e) + ' / ' + name(c.e));
          }
          const out = document.querySelector('.results-body').getBoundingClientRect();
          return { cut, clipped, overlap, fills: Math.round(out.bottom) === innerHeight,
                   pageScrolls: document.documentElement.scrollHeight > innerHeight || document.documentElement.scrollWidth > innerWidth };
        })()`);
        assert.deepEqual(r, { cut: [], clipped: [], overlap: [], fills: true, pageScrolls: false });
      } finally {
        await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
      }
    });
  }

  for (const width of [330, 400]) {
    it(`UI-48 side panel at ${width} px: one column, nothing cut off, every control reachable`, async () => {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 760, deviceScaleFactor: 1, mobile: false });
      try {
        await send('Page.navigate', { url: appUrl('?view=panel') });
        await waitFor(`document.querySelectorAll('textarea').length === 2`);
        await setText(0, 'Payment is due within 30 days.\nLate fees apply after 45 days.');
        await setText(1, 'Payment is due within 45 days.\nLate fees apply after 60 days.');
        await compare();
        const r = await js(`(() => {
          const vis = sel => [...document.querySelectorAll(sel)].map(el => { const b = el.getBoundingClientRect();
            return { sel, w: Math.round(b.width), h: Math.round(b.height), left: Math.round(b.left), right: Math.round(b.right), bottom: Math.round(b.bottom) }; });
          return {
            scrollW: document.documentElement.scrollWidth, pageScrolls: document.documentElement.scrollHeight > innerHeight,
            textareas: vis('textarea'), compare: vis('.compare-btn')[0],
            controls: vis('.header button, .header label, .results-header button, .results-header label, .mode-tab'),
          };
        })()`);
        assert.equal(r.scrollW, width, 'page scrolls sideways');
        assert.equal(r.pageScrolls, false, 'page scrolls');
        for (const t of r.textareas) assert.ok(t.h >= 20 && t.w >= width - 30, `text box collapsed: ${JSON.stringify(t)}`);
        assert.ok(r.compare.bottom <= 760, 'Compare is off-screen');
        const cut = r.controls.filter(c => c.w > 0 && (c.left < 0 || c.right > width));
        assert.deepEqual(cut, [], 'controls cut off at the edge');
        assert.match(await js(`document.querySelector('.result-summary').textContent`), /2 lines differ/);
      } finally {
        await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
      }
    });
  }
});

describe('Audit fixes', opts, () => {
  it('UI-50 Copy says so when the browser blocks the clipboard', async () => {
    await reload();
    await setText(0, 'some text');
    await js(`navigator.clipboard.writeText = () => Promise.reject(new Error('denied'))`);
    await js(`document.querySelector('[aria-label="Copy Original text"]').click()`);
    assert.ok(await waitFor(`[...document.querySelectorAll('.toast-error')].some(t => t.textContent.includes('Could not copy'))`, 2000),
      `no error shown: ${JSON.stringify(await toasts())}`);
  });

  it('UI-51 the exported report is titled Kiratimma', async () => {
    await load(0, 'a\nb', 'a\nc', 'Lines');
    await js(`window.__blob = null; URL.createObjectURL = b => { window.__blob = b; return 'about:blank'; }; URL.revokeObjectURL = () => {}; HTMLAnchorElement.prototype.click = () => {}`);
    await js(`[...document.querySelectorAll('.results-actions .icon-btn')].find(b => b.textContent.includes('Export')).click()`);
    await sleep(200);
    assert.match(await js(`window.__blob.text()`), /^Kiratimma Report\n/);
  });

  it('UI-52 JSON mode: big integers that differ past 15 digits show as changed in the split view', async () => {
    await load(0, '{"id": 12345678901234567890}', '{"id": 12345678901234567891}', 'JSON');
    const r = await rows();
    assert.ok(r.some(x => x.side === 'L' && /split-del/.test(x.cls) && x.text.includes('12345678901234567890')), JSON.stringify(r));
    assert.ok(r.some(x => x.side === 'R' && /split-add/.test(x.cls) && x.text.includes('12345678901234567891')), JSON.stringify(r));
  });

  it('UI-53 Lines mode with thousands of changed lines shows a result instead of an error', async () => {
    const a = Array.from({ length: 5000 }, (_, i) => `line ${i} alpha beta ${(i * 7919) % 1000}`).join('\n');
    const b = Array.from({ length: 5000 }, (_, i) => `line ${i} alpha BETA ${(i * 104729) % 1000}`).join('\n');
    await reload();
    await setText(0, a); await setText(1, b);
    await clickMode('Lines');
    await sleep(50);
    await js(`document.querySelector('.compare-btn').click()`);
    assert.ok(await waitFor(`!!document.querySelector('.results-body')`, 20000), `no result: ${JSON.stringify(await toasts())}`);
    assert.ok(!(await toasts()).some(t => /too different|too long/.test(t)), JSON.stringify(await toasts()));
  });
});
