// Pure diff logic. Runs on the page for small inputs and in a Web Worker for large ones.
// Nothing here touches the network: texts never leave the browser.
import * as Diff from 'diff';

export const MODES = ['chars', 'words', 'lines', 'sentences', 'json'];

// Give up on a single diff after this long (jsdiff returns undefined).
const DIFF_TIMEOUT_MS = 3000;

// Same limit the web server had: 10 MB for both texts together.
export const MAX_INPUT_CHARS = 10 * 1024 * 1024;

// Character diff over grapheme clusters, so emoji / accents are never split in half.
const segmenter = new Intl.Segmenter();
const graphemeDiff = new Diff.Diff();
graphemeDiff.tokenize = s => Array.from(segmenter.segment(s), x => x.segment);
graphemeDiff.join = chars => chars.join('');
graphemeDiff.removeEmpty = tokens => tokens;

export const normalizeEol = t => t.replace(/\r\n?/g, '\n');

// Collapse runs of spaces/tabs and spaces around line breaks, but keep the lines.
const collapseSpaces = t => t.replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').trim();

// JSON.stringify with object keys sorted, so key order never counts as a change.
function sortedJson(value) {
  const sort = v => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === 'object') {
      return Object.keys(v).sort().reduce((o, k) => { o[k] = sort(v[k]); return o; }, {});
    }
    return v;
  };
  return JSON.stringify(sort(value), null, 2);
}

// A problem with the input that the user can act on (shown to them as-is).
export class InputError extends Error {
  constructor(message, status = 400) { super(message); this.name = 'InputError'; this.status = status; }
}

function validate({ textA, textB, mode = 'chars' }) {
  for (const [name, v] of [['textA', textA], ['textB', textB]]) {
    if (v !== undefined && v !== null && typeof v !== 'string') throw new InputError(`${name} must be a string`);
  }
  if (!MODES.includes(mode)) throw new InputError(`Unknown mode "${mode}". Use one of: ${MODES.join(', ')}`);
  if ((textA || '').length + (textB || '').length > MAX_INPUT_CHARS) {
    throw new InputError('Input is too large. The limit is 10 MB for both texts together.', 413);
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
        try { return sortedJson(JSON.parse(t)); } catch (e) { bad.push(`${label}: ${e.message}`); return t; }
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

  if (diff === undefined) {
    throw new InputError(
      'These texts are too different to compare in this mode within the time limit. Try Lines mode, or compare smaller sections.',
      422,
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

