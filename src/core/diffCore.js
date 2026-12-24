// Pure diff logic. Runs on the page for small inputs and in a Web Worker for large ones.
// Nothing here touches the network: texts never leave the browser.
import * as Diff from 'diff';

export const MODES = ['chars', 'words', 'lines', 'sentences', 'json'];

// Give up on a single diff after this long (jsdiff returns undefined).
const DIFF_TIMEOUT_MS = 3000;

// 10 MB for both texts together.
export const MAX_INPUT_CHARS = 10 * 1024 * 1024;

// Character diff over grapheme clusters, so emoji / accents are never split in half.
const segmenter = new Intl.Segmenter();
export const graphemeDiff = new Diff.Diff();
graphemeDiff.tokenize = s => Array.from(segmenter.segment(s), x => x.segment);
graphemeDiff.join = chars => chars.join('');
graphemeDiff.removeEmpty = tokens => tokens;

export const normalizeEol = t => t.replace(/\r\n?/g, '\n');

// Collapse runs of spaces/tabs and spaces around line breaks, but keep the lines.
const collapseSpaces = t => t.replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').trim();

// Numbers that a JavaScript number cannot hold exactly (big IDs, long decimals). JSON.parse would
// round them, so two different values could compare as equal; these are kept exactly as written.
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const RAW = '\u0000num:';                      // marks a kept number while it is parsed as a string
const RAW_OUT = /"\\u0000num:([^"]*)"/g;       // the same marker as JSON.stringify writes it
function isLossy(raw) {
  const digits = raw.replace(/^-/, '').replace(/[eE].*$/, '').replace('.', '').replace(/^0+/, '').replace(/0+$/, '');
  const n = Number(raw);
  // Too many digits, too big (Infinity, written as null) or too small (rounded to 0).
  return digits.length > 15 || !Number.isFinite(n) || (n === 0 && digits.length > 0);
}
// JSON.parse, except that lossy numbers become marker strings. Throws JSON.parse's own error for bad input.
function parseExact(text) {
  const value = JSON.parse(text);   // validates, with the usual error message
  let out = '', last = 0, changed = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {                // skip a string, honouring escapes
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++;
    } else if (c === '-' || (c >= '0' && c <= '9')) {
      NUMBER.lastIndex = i;
      const raw = NUMBER.exec(text)[0];
      if (isLossy(raw)) { out += text.slice(last, i) + JSON.stringify(RAW + raw); last = i + raw.length; changed = true; }
      i += raw.length - 1;
    }
  }
  return changed ? JSON.parse(out + text.slice(last)) : value;
}

// Pretty-printed JSON with object keys sorted, so key order never counts as a change.
// Shared with the split view, so both views show the same text.
export function canonicalJson(text) {
  const sort = v => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === 'object') {
      return Object.keys(v).sort().reduce((o, k) => { o[k] = sort(v[k]); return o; }, {});
    }
    return v;
  };
  return JSON.stringify(sort(parseExact(text)), null, 2).replace(RAW_OUT, '$1');
}

// Fallback when the line diff runs out of time: keep the shared first and last lines, then
// compare the rest line by line by position. Never minimal, but always fast and never wrong.
function positionalLineDiff(a, b, ignoreCase) {
  const split = t => t.match(/[^\n]*\n|[^\n]+$/g) || [];
  const A = split(a), B = split(b);
  const same = (x, y) => (ignoreCase ? x.toLowerCase() === y.toLowerCase() : x === y);
  const parts = [];
  const push = (lines, added, removed) => {
    if (!lines.length) return;
    const last = parts[parts.length - 1];
    if (last && last.added === added && last.removed === removed) { last.value += lines.join(''); last.count += lines.length; }
    else parts.push({ value: lines.join(''), count: lines.length, added, removed });
  };
  let end = 0;
  while (end < A.length && end < B.length && same(A[A.length - 1 - end], B[B.length - 1 - end])) end++;
  const nA = A.length - end, nB = B.length - end;
  for (let i = 0; i < Math.max(nA, nB);) {
    if (i < nA && i < nB && same(A[i], B[i])) { push([B[i]], false, false); i++; continue; }
    let j = i;
    while (j < nA && j < nB && !same(A[j], B[j])) j++;
    if (j === i) j = Math.max(nA, nB);   // one side has run out: the rest is all one kind
    push(A.slice(i, Math.min(j, nA)), false, true);
    push(B.slice(i, Math.min(j, nB)), true, false);
    i = j;
  }
  push(B.slice(nB), false, false);
  return parts;
}

// A problem with the input that the user can act on (shown to them as-is).
export class InputError extends Error {
  constructor(message) { super(message); this.name = 'InputError'; }
}

function validate({ textA, textB, mode = 'chars' }) {
  for (const [name, v] of [['textA', textA], ['textB', textB]]) {
    if (v !== undefined && v !== null && typeof v !== 'string') throw new InputError(`${name} must be a string`);
  }
  if (!MODES.includes(mode)) throw new InputError(`Unknown mode "${mode}". Use one of: ${MODES.join(', ')}`);
  if ((textA || '').length + (textB || '').length > MAX_INPUT_CHARS) {
    throw new InputError('Input is too large. The limit is 10 MB for both texts together.');
  }
}

export function computeDiff(body) {
  validate(body);
  const { mode = 'chars', ignoreCase = false, ignoreWhitespace = false } = body;
  let a = normalizeEol(body.textA || '');
  let b = normalizeEol(body.textB || '');
  let warning;

  if (ignoreWhitespace) { a = collapseSpaces(a); b = collapseSpaces(b); }

  const opts = { ignoreCase: !!ignoreCase, timeout: DIFF_TIMEOUT_MS };
  let diff;

  switch (mode) {
    case 'words':
      // diffWords ignores whitespace by itself; only use it when the user asked to.
      diff = ignoreWhitespace ? Diff.diffWords(a, b, opts) : Diff.diffWordsWithSpace(a, b, opts);
      break;
    case 'lines':
      diff = Diff.diffLines(a, b, opts);
      break;
    case 'sentences':
      diff = Diff.diffSentences(a, b, opts);
      break;
    case 'json': {
      const bad = [];
      const parse = (t, label) => {
        try { return canonicalJson(t); } catch (e) { bad.push(`${label}: ${e.message}`); return t; }
      };
      a = parse(a, 'Original');
      b = parse(b, 'Modified');
      if (bad.length) warning = `Not valid JSON, compared as plain text. ${bad.join('; ')}`;
      diff = Diff.diffLines(a, b, opts);
      break;
    }
    default:
      diff = graphemeDiff.diff(a, b, opts);
  }

  if (diff === undefined && (mode === 'lines' || mode === 'json')) {
    diff = positionalLineDiff(a, b, !!ignoreCase);
    warning = [warning, 'Too many changes to line up exactly in time, so lines were compared by position.'].filter(Boolean).join(' ');
  }
  if (diff === undefined) {
    throw new InputError(
      'These texts are too different to compare in this mode within the time limit. Try Lines mode, or compare smaller sections.',
    );
  }

  let added = 0, removed = 0, unchanged = 0;
  for (const part of diff) {
    const len = part.value.length;
    if (part.added) added += len;
    else if (part.removed) removed += len;
    else unchanged += len;
  }
  const totalA = a.length;
  const totalB = b.length;
  let similarity = totalA + totalB === 0 ? 100 : Math.round((2 * unchanged) / (totalA + totalB) * 100);
  // Rounding must not contradict the result: any difference is < 100%, any shared text is > 0%.
  if (similarity === 100 && (added || removed)) similarity = 99;
  if (similarity === 0 && unchanged) similarity = 1;

  const result = { diff, stats: { added, removed, unchanged, similarity, totalA, totalB } };
  if (warning) result.warning = warning;
  return result;
}

