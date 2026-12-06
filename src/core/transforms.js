// Text transforms applied to both texts from the Transform menu. Pure functions, no network.
import { normalizeEol, InputError } from './diffCore.js';

// Line transforms keep a trailing newline at the end instead of sorting it as a blank line.
function mapLines(text, fn) {
  const trailing = text.endsWith('\n');
  const lines = (trailing ? text.slice(0, -1) : text).split('\n');
  return fn(lines).join('\n') + (trailing ? '\n' : '');
}

export const TRANSFORM_FNS = {
  trim: t => t.trim(),
  trimLines: t => t.split('\n').map(l => l.trim()).join('\n'),
  removeBlankLines: t => t.split('\n').filter(l => l.trim()).join('\n'),
  linebreaksToSpaces: t => t.replace(/\n+/g, ' ').trim(),
  spacesToLinebreaks: t => t.replace(/ +/g, '\n'),
  uppercase: t => t.toUpperCase(),
  lowercase: t => t.toLowerCase(),
  titlecase: t => t.replace(/\w\S*/g, w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()),
  sortAsc: t => mapLines(t, l => l.sort((a, b) => a.localeCompare(b))),
  sortDesc: t => mapLines(t, l => l.sort((a, b) => b.localeCompare(a))),
  removeDuplicates: t => mapLines(t, l => [...new Set(l)]),
  reverseLines: t => mapLines(t, l => l.reverse()),
  reverseText: t => Array.from(t).reverse().join(''),
  removeExtraSpaces: t => t.replace(/[^\S\n]+/g, ' ').trim(),
};

export function applyTransform(text, id) {
  if (text !== undefined && text !== null && typeof text !== 'string') throw new InputError('text must be a string');
  const fn = TRANSFORM_FNS[id];
  if (!fn) throw new InputError(`Unknown transform "${id}"`);
  return fn(normalizeEol(text || ''));
}
