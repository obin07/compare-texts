// Engine tests, run directly against src/core (the code the extension runs).
// A failing test is a defect. Run: npm run test:core
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { computeDiff } from '../src/core/diffCore.js';
import { applyTransform } from '../src/core/transforms.js';

const fixture = name => fs.readFileSync(path.join(import.meta.dirname, 'fixtures', name), 'utf8');
const changes = d => d.filter(p => p.added || p.removed);
// { ok, json }: json is the result, or { error } for input the user has to fix.
const run = fn => { try { return { ok: true, json: fn() }; } catch (e) {
  if (e.name !== 'InputError') throw e; return { ok: false, json: { error: e.message } }; } };
const diff = async body => run(() => computeDiff(body));
const transform = async (text, t) => run(() => ({ result: applyTransform(text, t) }));

describe('Diff modes — core behaviour', () => {
  it('TC-01 chars: detects a single changed character', async () => {
    const r = await diff({ textA: 'version 1.2.0', textB: 'version 1.3.0', mode: 'chars' });
    assert.ok(r.ok);
    assert.deepEqual(changes(r.json.diff).map(p => p.value), ['2', '3']);
  });

  it('TC-02 words: reports whole replaced words (words fixture)', async () => {
    const r = await diff({ textA: fixture('words-original.txt'), textB: fixture('words-modified.txt'), mode: 'words' });
    const removed = r.json.diff.filter(p => p.removed).map(p => p.value.trim());
    const added = r.json.diff.filter(p => p.added).map(p => p.value.trim());
    for (const w of ['brown', 'jumps', '12', 'Europe']) assert.ok(removed.includes(w), `removed should include "${w}"`);
    for (const w of ['red', 'leaps', '15', 'Asia']) assert.ok(added.includes(w), `added should include "${w}"`);
  });

  it('TC-03 words: a whitespace-only change is reported when "Ignore Spaces" is OFF', async () => {
    const r = await diff({ textA: 'the attached document', textB: 'the attached  document', mode: 'words', ignoreWhitespace: false });
    assert.ok(changes(r.json.diff).length > 0, 'double space was silently treated as equal');
  });

  it('TC-04 lines: insert / delete / modify counted correctly (lines fixture)', async () => {
    const r = await diff({ textA: fixture('lines-original.txt'), textB: fixture('lines-modified.txt'), mode: 'lines' });
    const lines = (p) => p.value.replace(/\n$/, '').split('\n');
    const removed = r.json.diff.filter(p => p.removed).flatMap(lines);
    const added = r.json.diff.filter(p => p.added).flatMap(lines);
    assert.deepEqual(removed.sort(), ['bananas', 'eggs'].sort());
    assert.deepEqual(added.sort(), ['blueberries', 'butter', 'dates'].sort());
  });

  it('TC-05 sentences: only the changed sentence is reported', async () => {
    const r = await diff({ textA: 'One. Two is here. Three.', textB: 'One. Two was here. Three.', mode: 'sentences' });
    const ch = changes(r.json.diff);
    assert.equal(ch.length, 2);
    assert.match(ch.find(p => p.removed).value, /Two is here/);
  });

  it('TC-06 identical input: 100% similar, no changes', async () => {
    const t = fixture('lines-original.txt');
    const r = await diff({ textA: t, textB: t, mode: 'lines' });
    assert.equal(changes(r.json.diff).length, 0);
    assert.equal(r.json.stats.similarity, 100);
  });

  it('TC-07 empty input: both empty = 100%, one empty = 0%', async () => {
    assert.equal((await diff({ textA: '', textB: '' })).json.stats.similarity, 100);
    assert.equal((await diff({ textA: 'abc', textB: '' })).json.stats.similarity, 0);
  });
});

describe('Options and real-world input', () => {
  it('TC-08 lines + Ignore Spaces keeps the line structure', async () => {
    const r = await diff({ textA: 'alpha\nbeta  gamma\ndelta', textB: 'alpha\nbeta gamma\ndelta', mode: 'lines', ignoreWhitespace: true });
    assert.equal(changes(r.json.diff).length, 0);
    const out = r.json.diff.map(p => p.value).join('');
    assert.equal(out.split('\n').length, 3, `output collapsed to: ${JSON.stringify(out)}`);
  });

  it('TC-09 Ignore Case still displays the user\'s original casing', async () => {
    const r = await diff({ textA: 'Hello World', textB: 'Hello World again', mode: 'words', ignoreCase: true });
    const shown = r.json.diff.map(p => p.value).join('');
    assert.match(shown, /Hello World/, `output was lower-cased: ${JSON.stringify(shown)}`);
  });

  it('TC-10 Windows (CRLF) vs Unix (LF) files with the same text are equal', async () => {
    const r = await diff({ textA: fixture('crlf-windows.txt'), textB: fixture('lf-unix.txt'), mode: 'lines' });
    assert.equal(changes(r.json.diff).length, 0, 'every line reported as changed because of line endings');
  });

  it('TC-11 chars: emoji are never split into broken halves', async () => {
    const r = await diff({ textA: fixture('unicode-original.txt'), textB: fixture('unicode-modified.txt'), mode: 'chars' });
    const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
    const broken = r.json.diff.filter(p => lone.test(p.value));
    assert.equal(broken.length, 0, `parts with half an emoji: ${JSON.stringify(broken.map(p => p.value))}`);
  });

  it('TC-12 chars: accented / CJK changes detected exactly', async () => {
    const r = await diff({ textA: 'naïve 日本語', textB: 'naive 日本語変更', mode: 'chars' });
    assert.deepEqual(changes(r.json.diff).map(p => p.value), ['ï', 'i', '変更']);
  });

  it('TC-13 JSON: same object with keys in a different order is equal', async () => {
    const r = await diff({ textA: fixture('json-original.json'), textB: fixture('json-modified.json'), mode: 'json' });
    assert.equal(changes(r.json.diff).length, 0, 'key order reported as differences');
  });

  it('TC-14 JSON: a real value change is reported on the right line', async () => {
    const r = await diff({ textA: '{"a":1,"b":2}', textB: '{"a":1,"b":3}', mode: 'json' });
    assert.deepEqual(changes(r.json.diff).map(p => p.value.trim()), ['"b": 2', '"b": 3']);
  });

  it('TC-15 JSON: invalid JSON is reported to the user, not silently diffed as characters', async () => {
    const r = await diff({ textA: '{"a":1,}', textB: '{"a":2}', mode: 'json' });
    assert.ok(r.json.error || r.json.warning, 'no error/warning returned; silently fell back to char diff');
  });
});

describe('Input validation and error handling', () => {
  it('TC-16 non-string input is refused with a clear message (not a crash)', async () => {
    const r = await diff({ textA: 12345, textB: 'abc', mode: 'chars' });
    assert.equal(r.ok, false);
  });

  it('TC-17 unknown mode is rejected, not silently treated as chars', async () => {
    const r = await diff({ textA: 'a', textB: 'b', mode: 'paragraphs' });
    assert.equal(r.ok, false);
  });

  it('TC-19 input over the 10 MB limit is refused with a clear message', async () => {
    const big = 'x'.repeat(10.5 * 1024 * 1024);
    const r = await diff({ textA: big, textB: 'y' });
    assert.equal(r.ok, false);
    assert.match(r.json.error, /10 MB/);
  });
});

describe('Transforms', () => {
  const cases = [
    ['trim', '  hi  ', 'hi'],
    ['trimLines', '  a  \n  b ', 'a\nb'],
    ['removeBlankLines', 'a\n\n \nb', 'a\nb'],
    ['sortAsc', 'b\na\nc', 'a\nb\nc'],
    ['removeDuplicates', 'a\nb\na', 'a\nb'],
  ];
  for (const [t, input, expected] of cases) {
    it(`TC-20 ${t}`, async () => {
      assert.equal((await transform(input, t)).json.result, expected);
    });
  }

  it('TC-21 sort keeps a trailing newline at the end (not as a blank first line)', async () => {
    assert.equal((await transform('b\na\n', 'sortAsc')).json.result, 'a\nb\n');
  });

  it('TC-22 sort / dedupe handle CRLF text from Windows files', async () => {
    assert.equal((await transform('a\r\nb\r\na', 'removeDuplicates')).json.result.replace(/\r/g, ''), 'a\nb');
  });

  it('TC-24 transform with no text returns empty result', async () => {
    const r = await transform(undefined, 'trim');
    assert.equal(r.json.result, '');
  });
});

describe('Performance', () => {
  it('TC-25 20 KB of very different text finishes (result or a clear message) in under 5 s', () => {
    let a = '', b = '';
    for (let i = 0; i < 20000; i++) { a += String.fromCharCode(97 + (i * 7) % 26); b += String.fromCharCode(97 + (i * 11) % 26); }
    const t0 = Date.now();
    const r = run(() => computeDiff({ textA: a, textB: b, mode: 'chars' }));
    const ms = Date.now() - t0;
    assert.ok(ms < 5000, `took ${ms} ms`);
    assert.ok(r.ok || r.json.error, 'neither a result nor a message');
  });
});

describe('Transforms: errors', () => {
  it('TC-40 an unknown transform is refused with a clear message', async () => {
    const r = await transform('x', 'shout');
    assert.equal(r.ok, false);
    assert.match(r.json.error, /Unknown transform/);
  });
});

describe('Similarity rounding', () => {
  it('TC-39 a tiny difference in a large text is never reported as 100% similar', async () => {
    const big = 'The quick brown fox jumps over the lazy dog. '.repeat(4000);
    const r = await diff({ textA: big, textB: big + '!', mode: 'chars' });
    assert.ok(r.ok);
    assert.ok(r.json.stats.added > 0);
    assert.equal(r.json.stats.similarity, 99);
  });
});

describe('Audit fixes', () => {
  it('TC-41 JSON: big integers that differ only past 15 digits are reported, not rounded to equal', async () => {
    const r = await diff({ textA: '{"id": 12345678901234567890}', textB: '{"id": 12345678901234567891}', mode: 'json' });
    assert.ok(r.ok);
    assert.deepEqual(changes(r.json.diff).map(p => p.value.trim()), ['"id": 12345678901234567890', '"id": 12345678901234567891']);
    assert.ok(r.json.stats.similarity < 100);
  });

  it('TC-42 JSON: long decimals and out-of-range numbers are kept as written; ordinary numbers and strings are untouched', async () => {
    const r = await diff({ textA: '{"b": 1e400, "a": 0.12345678901234567, "s": "12345678901234567890", "n": -2.5e3}',
                           textB: '{"a": 0.12345678901234568, "b": 1e400, "n": -2500, "s": "12345678901234567890"}', mode: 'json' });
    const shown = r.json.diff.map(p => p.value).join('');
    assert.match(shown, /"b": 1e400/, '1e400 was turned into null');
    assert.match(shown, /"s": "12345678901234567890"/, 'a string that looks like a number was changed');
    assert.deepEqual(changes(r.json.diff).map(p => p.value.trim()), ['"a": 0.12345678901234567,', '"a": 0.12345678901234568,']);
    // Same value, different spelling (-2.5e3 vs -2500): still equal, as before.
    assert.ok(!changes(r.json.diff).some(p => p.value.includes('"n"')));
  });

  it('TC-44 Lines mode: thousands of changed lines give a result (compared by position), not an error', () => {
    const n = 5000;
    const a = Array.from({ length: n }, (_, i) => `line ${i} alpha beta ${(i * 7919) % 1000}`).join('\n') + '\nsame end\n';
    const b = Array.from({ length: n }, (_, i) => `line ${i} alpha BETA ${(i * 104729) % 1000}`).join('\n') + '\nextra\nsame end\n';
    const t0 = Date.now();
    const r = run(() => computeDiff({ textA: a, textB: b, mode: 'lines' }));
    assert.ok(Date.now() - t0 < 5000, `took ${Date.now() - t0} ms`);
    assert.ok(r.ok, r.json.error);
    // Only an exact alignment needs no warning; the fallback must say what it did.
    if (r.json.warning) assert.match(r.json.warning, /by position/);
    // The parts still rebuild both texts exactly.
    const d = r.json.diff;
    assert.equal(d.filter(p => !p.added).map(p => p.value).join(''), a);
    assert.equal(d.filter(p => !p.removed).map(p => p.value).join(''), b);
    assert.ok(d.at(-1).value === 'same end\n' && !d.at(-1).added && !d.at(-1).removed, 'shared last line not kept as unchanged');
  });

  it('TC-45 the message for a timed-out Words/Characters compare still suggests Lines mode, which now always finishes', () => {
    let a = '', b = '';
    for (let i = 0; i < 200000; i++) { a += String.fromCharCode(97 + (i * 7) % 26); b += String.fromCharCode(97 + (i * 11) % 26); }
    const r = run(() => computeDiff({ textA: a, textB: b, mode: 'chars' }));
    if (!r.ok) assert.match(r.json.error, /Lines mode/);
    assert.ok(run(() => computeDiff({ textA: a, textB: b, mode: 'lines' })).ok);
  });
});
