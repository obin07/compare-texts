import React, { useState, useCallback, useRef, useEffect, useLayoutEffect, useMemo } from 'react';
import {
  ArrowLeftRight, Copy, WrapText, CaseSensitive,
  SortAsc, SortDesc, AlignLeft, Scissors, RotateCcw,
  ChevronDown, Download, Upload,
  CheckCircle2, AlertCircle, Minus, Plus, Equal,
  ArrowDownUp, Space, FileText, Zap,
  CaseUpper, CaseLower, List, RefreshCw, Hash, Columns, Rows, Wand2, Eraser,
  ChevronUp, Keyboard, X, ExternalLink
} from 'lucide-react';
import * as Diff from 'diff';
import './App.css';
import { compare } from '../core/engine.js';
import { applyTransform } from '../core/transforms.js';
import { getPref, setPref, isExtension, isPanel, onIncomingText, openFullTab } from '../platform/index.js';

const DIFF_MODES = [
  { value: 'chars', label: 'Characters' },
  { value: 'words', label: 'Words' },
  { value: 'lines', label: 'Lines' },
  { value: 'sentences', label: 'Sentences' },
  { value: 'json', label: 'JSON' },
];

// Shortcuts use Ctrl/⌘ + Shift so they don't clash with browser shortcuts
// (Ctrl+T new tab, Ctrl+L address bar). `code` is KeyboardEvent.code.
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const SHORTCUTS = {
  trim: { code: 'Space', key: 'Space' },
  uppercase: { code: 'KeyU', key: 'U' },
  lowercase: { code: 'KeyL', key: 'L' },
  sortAsc: { code: 'ArrowUp', key: '↑' },
  sortDesc: { code: 'ArrowDown', key: '↓' },
};
const shortcutLabel = id => SHORTCUTS[id] && (IS_MAC ? `⇧⌘${SHORTCUTS[id].key}` : `Ctrl+Shift+${SHORTCUTS[id].key}`);

const COMPARE_KEY = IS_MAC ? '⌘↵' : 'Ctrl+Enter';

const VIEW_MODES = [
  { value: 'split', label: 'Split', icon: Columns },
  { value: 'unified', label: 'Unified', icon: Rows },
];

const TRANSFORMS = [
  { group: 'Whitespace', items: [
    { id: 'trim', label: 'Trim', icon: Scissors, shortcut: shortcutLabel('trim') },
    { id: 'trimLines', label: 'Trim Lines', icon: AlignLeft },
    { id: 'removeExtraSpaces', label: 'Remove Extra Spaces', icon: Space },
    { id: 'removeBlankLines', label: 'Remove Blank Lines', icon: Minus },
    { id: 'linebreaksToSpaces', label: 'Linebreaks → Spaces', icon: WrapText },
    { id: 'spacesToLinebreaks', label: 'Spaces → Linebreaks', icon: List },
  ]},
  { group: 'Case', items: [
    { id: 'uppercase', label: 'UPPERCASE', icon: CaseUpper, shortcut: shortcutLabel('uppercase') },
    { id: 'lowercase', label: 'lowercase', icon: CaseLower, shortcut: shortcutLabel('lowercase') },
    { id: 'titlecase', label: 'Title Case', icon: CaseSensitive },
  ]},
  { group: 'Lines', items: [
    { id: 'sortAsc', label: 'Sort A → Z', icon: SortAsc, shortcut: shortcutLabel('sortAsc') },
    { id: 'sortDesc', label: 'Sort Z → A', icon: SortDesc, shortcut: shortcutLabel('sortDesc') },
    { id: 'removeDuplicates', label: 'Remove Duplicates', icon: RefreshCw },
    { id: 'reverseLines', label: 'Reverse Lines', icon: ArrowDownUp },
    { id: 'reverseText', label: 'Reverse Text', icon: RotateCcw },
  ]},
];

const TRANSFORMS_LABEL = Object.fromEntries(TRANSFORMS.flatMap(g => g.items).map(i => [i.id, i.label]));

let toastSeq = 0;

// Settings are remembered between visits (storage.sync in the extension, localStorage on the web).
// The texts themselves are never stored.
function usePersistentState(name, initial, valid = () => true) {
  const [value, setValue] = useState(() => {
    const v = getPref(name);
    return v !== undefined && typeof v === typeof initial && valid(v) ? v : initial;
  });
  // Write only real changes, never the value the page opened with: a write on mount would
  // re-save defaults on every page open (storage.sync allows ~120 writes/minute) and could
  // race with, and overwrite, the user's first change.
  const loaded = useRef(value);
  useEffect(() => {
    if (loaded.current !== undefined && Object.is(loaded.current, value)) return;
    loaded.current = undefined;
    setPref(name, value);
  }, [name, value]);
  return [value, setValue];
}

const MAX_FILE_BYTES = 10 * 1024 * 1024;

const HELP_SHORTCUTS = [
  { keys: COMPARE_KEY, what: 'Compare' },
  { keys: 'F7', what: 'Next change' },
  { keys: 'Shift+F7', what: 'Previous change' },
  ...Object.keys(SHORTCUTS).map(id => ({
    keys: shortcutLabel(id),
    what: `${TRANSFORMS_LABEL[id]} (both texts, from a text box)`,
  })),
  { keys: 'Esc', what: 'Close a menu or this dialog' },
  { keys: '?', what: 'Show this list' },
];

// Drag handle between the inputs and the output. `frac` is the input height as a share of
// the window; 0 means "fit to content" (the default). Also works with the keyboard.
const EDITOR_MIN_PX = 84;      // panel header + about one line of text
const OUTPUT_MIN_PX = 220;     // header + action bar + a few lines of output stay visible
function ResizeHandle({ targetRef, frac, setFrac }) {
  const [pct, setPct] = useState(0);
  useEffect(() => {
    const el = targetRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setPct(Math.round(el.getBoundingClientRect().height / window.innerHeight * 100)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [targetRef]);

  const clampPx = h => Math.max(EDITOR_MIN_PX, Math.min(h, window.innerHeight - OUTPUT_MIN_PX));
  const setPx = h => setFrac(clampPx(h) / window.innerHeight);
  const currentPx = () => targetRef.current.getBoundingClientRect().height;

  const onPointerDown = e => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startY = e.clientY;
    const startH = currentPx();
    document.body.classList.add('is-resizing');
    const move = ev => setPx(startH + ev.clientY - startY);
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      document.body.classList.remove('is-resizing');
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  };

  const onKeyDown = e => {
    const step = e.shiftKey ? 120 : 30;
    const keys = {
      ArrowUp: () => setPx(currentPx() - step),
      ArrowDown: () => setPx(currentPx() + step),
      Home: () => setPx(EDITOR_MIN_PX),
      End: () => setPx(window.innerHeight),
      Enter: () => setFrac(0),
    };
    if (keys[e.key]) { e.preventDefault(); keys[e.key](); }
  };

  return (
    <div
      className={`resize-handle ${frac ? 'is-set' : ''}`}
      role="separator"
      aria-orientation="horizontal"
      aria-controls="editor-area"
      aria-label="Resize inputs and output"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      aria-valuetext={`Inputs use ${pct}% of the window${frac ? '' : ' (fit to content)'}`}
      tabIndex={0}
      title="Drag to resize · Double-click to fit to content"
      onPointerDown={onPointerDown}
      onDoubleClick={() => setFrac(0)}
      onKeyDown={onKeyDown}
    >
      <span className="resize-grip" aria-hidden="true" />
    </div>
  );
}

function ShortcutsDialog({ open, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal?.();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="shortcuts-dialog"
      aria-labelledby="shortcuts-title"
      onClose={onClose}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="shortcuts-inner">
        <div className="shortcuts-head">
          <h2 id="shortcuts-title">Keyboard shortcuts</h2>
          <button type="button" className="icon-only" onClick={onClose} aria-label="Close">
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        <table className="shortcuts-table">
          <tbody>
            {HELP_SHORTCUTS.map(s => (
              <tr key={s.keys}>
                <td><kbd>{s.keys}</kbd></td>
                <td>{s.what}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="shortcuts-note">
          Your texts never leave this browser and are never saved. Only your settings are remembered.
        </p>
      </div>
    </dialog>
  );
}

function useDebounce(value, delay) {
  const [debouncedValue, setDebouncedValue] = useState(value);
  useEffect(() => {
    const handler = setTimeout(() => setDebouncedValue(value), delay);
    return () => clearTimeout(handler);
  }, [value, delay]);
  return debouncedValue;
}

function Toast({ id, message, type, action, onClose }) {
  // Errors and messages with an action (Undo) stay longer; any toast can be dismissed.
  useEffect(() => {
    const t = setTimeout(() => onClose(id), type === 'error' ? 7000 : action ? 8000 : 3000);
    return () => clearTimeout(t);
  }, [id, onClose, type, action]);
  return (
    <div className={`toast toast-${type}`}>
      {type === 'success' ? <CheckCircle2 size={14} aria-hidden="true" /> : <AlertCircle size={14} aria-hidden="true" />}
      <span>{message}</span>
      {action && (
        <button type="button" className="toast-action" onClick={() => { action.onClick(); onClose(id); }}>
          {action.label}
        </button>
      )}
      <button type="button" className="toast-close" onClick={() => onClose(id)} aria-label="Dismiss message">×</button>
    </div>
  );
}

// One Transform menu that applies the chosen transform to BOTH texts.
function TransformDropdown({ onTransform, disabled }) {
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const ref = useRef();
  const buttonRef = useRef();
  const menuId = 'transform-menu';

  // Open upwards when there is more room above the button than below it.
  useLayoutEffect(() => {
    if (!open) return;
    const b = buttonRef.current.getBoundingClientRect();
    setUp(window.innerHeight - b.bottom < 320 && b.top > window.innerHeight - b.bottom);
  }, [open]);

  useEffect(() => {
    const handler = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // Move focus into the menu when it opens.
  useEffect(() => {
    if (open) ref.current?.querySelector('.dropdown-item')?.focus();
  }, [open]);

  const close = () => { setOpen(false); buttonRef.current?.focus(); };
  const onKeyDown = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    const items = [...ref.current.querySelectorAll('.dropdown-item')];
    const i = items.indexOf(document.activeElement);
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step !== undefined && i >= 0) { e.preventDefault(); items[(i + step + items.length) % items.length].focus(); }
  };

  return (
    <div
      className="dropdown-wrap"
      ref={ref}
      onKeyDown={onKeyDown}
      onBlur={e => { if (open && !ref.current.contains(e.relatedTarget)) setOpen(false); }}
    >
      <button
        ref={buttonRef}
        type="button"
        className="bar-btn"
        onClick={() => setOpen(!open)}
        disabled={disabled}
        aria-expanded={open}
        aria-controls={menuId}
        aria-label="Transform both texts"
        title="Apply a transform to Original and Modified"
      >
        <Wand2 size={14} aria-hidden="true" />
        <span aria-hidden="true">Transform</span>
        <ChevronDown size={11} className={`chevron ${open ? 'open' : ''}`} aria-hidden="true" />
      </button>
      {open && (
        <div id={menuId} className={`dropdown ${up ? 'dropdown-up' : ''}`}>
          <div className="dropdown-note">Applies to both texts</div>
          {TRANSFORMS.map(group => (
            <div key={group.group} className="dropdown-group" role="group" aria-label={group.group}>
              <div className="dropdown-group-label" aria-hidden="true">{group.group}</div>
              {group.items.map(item => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="dropdown-item"
                    onClick={() => { onTransform(item.id); close(); }}
                    aria-keyshortcuts={SHORTCUTS[item.id] ? `${IS_MAC ? 'Meta' : 'Control'}+Shift+${SHORTCUTS[item.id].code.replace('Key', '')}` : undefined}
                  >
                    <Icon size={13} aria-hidden="true" />
                    <span>{item.label}</span>
                    {item.shortcut && <kbd>{item.shortcut}</kbd>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// onTransform here comes from the shortcuts and applies to both texts, like the bar's Transform menu.
function TextPanel({ label, value, onChange, onTransform, onCopy, onFileDrop, registerBody, onBodyScroll, side, charCount, lineCount }) {
  const fileRef = useRef();
  const taRef = useRef();

  // Grow the text box to fit its content (one line of text = one line of space).
  // The panel scrolls if the content is taller than the space allowed.
  const fit = useCallback(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${ta.scrollHeight}px`;
  }, []);
  useLayoutEffect(fit, [value, fit]);
  useEffect(() => {
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [fit]);

  const handleKeyDown = useCallback((e) => {
    if (!(IS_MAC ? e.metaKey : e.ctrlKey) || !e.shiftKey || e.altKey) return;
    const id = Object.keys(SHORTCUTS).find(k => SHORTCUTS[k].code === e.code);
    if (id) { e.preventDefault(); onTransform(id); }
  }, [onTransform]);

  // Drag a file onto the panel to load it. Dragged plain text is left to the text box itself.
  const [dragging, setDragging] = useState(false);
  const hasFiles = e => Array.from(e.dataTransfer?.types || []).includes('Files');
  const dragProps = {
    onDragEnter: e => { if (hasFiles(e)) { e.preventDefault(); setDragging(true); } },
    onDragOver: e => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } },
    onDragLeave: e => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); },
    onDrop: e => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDragging(false);
      const file = e.dataTransfer.files[0];
      if (file) onFileDrop(file);
    },
  };

  return (
    <div className={`panel ${dragging ? 'is-dragging' : ''}`} {...dragProps}>
      <div className="panel-header">
        <h2 className="panel-title" id={`${side}-title`}>
          <FileText size={14} aria-hidden="true" />
          <span>{label}</span>
        </h2>
        <div className="panel-meta" id={`${side}-meta`}>
          <span className="meta-stat"><Hash size={10} aria-hidden="true" />{charCount} chars</span>
          <span className="meta-stat"><List size={10} aria-hidden="true" />{lineCount} lines</span>
        </div>
        {/* Side-specific actions only; Transform and Clear act on both texts from the action bar. */}
        <div className="panel-actions">
          <button type="button" className="icon-btn" onClick={() => fileRef.current.click()} title="Load file" aria-label={`Load file into ${label}`}>
            <Upload size={14} aria-hidden="true" />
          </button>
          <button type="button" className="icon-btn" onClick={onCopy} title="Copy text" aria-label={`Copy ${label} text`}>
            <Copy size={14} aria-hidden="true" />
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          hidden
          tabIndex={-1}
          aria-hidden="true"
          onChange={e => { const f = e.target.files[0]; e.target.value = ''; if (f) onFileDrop(f); }}
        />
      </div>
      {dragging && (
        <div className="drop-overlay" aria-hidden="true">
          <Upload size={18} /> Drop to load into {label}
        </div>
      )}
      <div
        className="panel-body"
        ref={el => registerBody(side, el)}
        onScroll={() => onBodyScroll(side)}
        // The panel is taller than the text when the window is large: a click in the empty
        // space below the text puts the caret at the end, as in any editor.
        onMouseDown={e => {
          if (e.target !== e.currentTarget || e.button !== 0) return;
          e.preventDefault();
          const ta = taRef.current;
          ta.focus();
          ta.setSelectionRange(ta.value.length, ta.value.length);
        }}
      >
        <textarea
          ref={taRef}
          rows={1}
          value={value}
          onChange={e => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          aria-labelledby={`${side}-title`}
          aria-describedby={`${side}-meta`}
          placeholder={`Paste or type ${label.toLowerCase()} text here…`}
          spellCheck={false}
        />
      </div>
    </div>
  );
}

function DiffView({ diff, mode, showEqual, stats }) {
  if (!diff || diff.length === 0) {
    return (
      <div className="diff-empty">
        <ArrowLeftRight size={18} className="diff-empty-icon" aria-hidden="true" />
        <p>Enter text in both panels and click <strong>Compare</strong></p>
      </div>
    );
  }

  const isLineMode = mode === 'lines' || mode === 'sentences' || mode === 'json';

  if (isLineMode) {
    return (
      <div className="diff-output diff-lines">
        {diff.map((part, i) => {
          if (!showEqual && !part.added && !part.removed) return null;
          const actualLines = part.value.endsWith('\n') ? part.value.slice(0, -1).split('\n') : part.value.split('\n');
          return actualLines.map((line, j) => (
            <div key={`${i}-${j}`} className={`diff-line ${part.added ? 'line-added' : part.removed ? 'line-removed' : 'line-equal'}`}>
              <span className="diff-gutter">
                {part.added ? <Plus size={10} /> : part.removed ? <Minus size={10} /> : <Equal size={10} />}
              </span>
              <span className="diff-line-content mono">{line || '\u00a0'}</span>
            </div>
          ));
        })}
      </div>
    );
  }

  return (
    <div className="diff-output diff-inline">
      <div className="diff-paragraph mono">
        {diff.map((part, i) => {
          if (!showEqual && !part.added && !part.removed) return null;
          if (part.added) return <mark key={i} className="mark-added">{part.value}</mark>;
          if (part.removed) return <mark key={i} className="mark-removed">{part.value}</mark>;
          return <span key={i} className="mark-equal">{part.value}</span>;
        })}
      </div>
    </div>
  );
}

// ---------- Split (side-by-side) view ----------

const toLines = (v) => (v.endsWith('\n') ? v.slice(0, -1) : v).split('\n');

// Character diff over grapheme clusters, so emoji / accents are never split in half.
const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter() : null;
const graphemeDiff = new Diff.Diff();
graphemeDiff.tokenize = s => (segmenter ? Array.from(segmenter.segment(s), x => x.segment) : Array.from(s));
graphemeDiff.join = chars => chars.join('');
graphemeDiff.removeEmpty = tokens => tokens;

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

// Same normalisation the server applies, so split and unified views agree.
// Case is NOT changed here: ignoreCase is handled by the diff, so the user's text is shown as typed.
function normalize(text, { mode, ignoreWhitespace }) {
  let t = (text || '').replace(/\r\n?/g, '\n');
  if (ignoreWhitespace) t = t.replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').trim();
  if (mode === 'json') {
    try { t = sortedJson(JSON.parse(t)); } catch (e) { /* not JSON: compare as text */ }
  }
  return t;
}

// Cut a side's own text into the diff's segments, so each side keeps its own casing.
function sideSegments(text, parts) {
  let pos = 0;
  return parts.map(p => {
    const value = text.slice(pos, pos + p.value.length);
    pos += p.value.length;
    return { ...p, value };
  });
}

// Highlight what changed inside a pair of lines.
// Limits that keep the browser responsive on huge or very long-lined input.
const INTRA_MAX_CHARS = 20000;   // longer line pairs are marked as a whole
const INTRA_TIMEOUT_MS = 150;    // per line pair
const LINES_TIMEOUT_MS = 2500;   // whole-text line alignment

function intraLine(left, right, mode, ignoreCase) {
  if (left.length + right.length > INTRA_MAX_CHARS) return null;
  const opts = { ignoreCase, timeout: INTRA_TIMEOUT_MS };
  const parts = mode === 'chars' ? graphemeDiff.diff(left, right, opts) : Diff.diffWordsWithSpace(left, right, opts);
  if (!parts) return null; // took too long: mark the whole line instead of freezing
  // Lines that share little are clearer shown as wholly replaced than speckled with marks.
  const same = parts.filter(p => !p.added && !p.removed).reduce((n, p) => n + p.value.trim().length, 0);
  if (same < 0.4 * Math.max(left.trim().length, right.trim().length)) return null;
  return {
    left: sideSegments(left, parts.filter(p => !p.added)),
    right: sideSegments(right, parts.filter(p => !p.removed)),
  };
}

function buildRows(a, b, mode, ignoreCase = false) {
  // A missing trailing newline would make the last line look changed.
  const eol = t => (t && !t.endsWith('\n') ? t + '\n' : t);
  const aLines = a ? toLines(eol(a)) : [];
  const bLines = b ? toLines(eol(b)) : [];
  const rows = [];
  const parts = Diff.diffLines(eol(a), eol(b), { ignoreCase, timeout: LINES_TIMEOUT_MS });
  if (!parts) {
    // Too different to align in time: compare line by line by position instead.
    const same = (x, y) => (ignoreCase ? x.toLowerCase() === y.toLowerCase() : x === y);
    for (let i = 0; i < Math.max(aLines.length, bLines.length); i++) {
      const l = aLines[i], r = bLines[i];
      if (l !== undefined && r !== undefined) {
        rows.push(same(l, r)
          ? { type: 'equal', ln: i + 1, rn: i + 1, left: l, right: r }
          : { type: 'changed', ln: i + 1, rn: i + 1, left: l, right: r, hl: intraLine(l, r, mode, ignoreCase) });
      } else if (l !== undefined) rows.push({ type: 'removed', ln: i + 1, left: l });
      else rows.push({ type: 'added', rn: i + 1, right: r });
    }
    return rows;
  }
  // Text is always taken from each side's own lines (the diff returns one side's copy for equal parts).
  let ln = 1, rn = 1;
  const count = v => toLines(v).length;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part.added && !part.removed) {
      for (let k = count(part.value); k > 0; k--) {
        rows.push({ type: 'equal', ln, rn, left: aLines[ln - 1], right: bLines[rn - 1] });
        ln++; rn++;
      }
    } else if (part.removed) {
      const nRemoved = count(part.value);
      const next = parts[i + 1];
      const nAdded = next && next.added ? count(next.value) : 0;
      if (nAdded) i++;
      for (let j = 0; j < Math.max(nRemoved, nAdded); j++) {
        if (j < nRemoved && j < nAdded) {
          const l = aLines[ln - 1], r = bLines[rn - 1];
          rows.push({ type: 'changed', ln, rn, left: l, right: r, hl: intraLine(l, r, mode, ignoreCase) });
          ln++; rn++;
        } else if (j < nRemoved) {
          rows.push({ type: 'removed', ln, left: aLines[ln - 1] });
          ln++;
        } else {
          rows.push({ type: 'added', rn, right: bLines[rn - 1] });
          rn++;
        }
      }
    } else {
      for (let k = count(part.value); k > 0; k--) {
        rows.push({ type: 'added', rn, right: bLines[rn - 1] });
        rn++;
      }
    }
  }
  return rows;
}

const rowsFor = c => buildRows(normalize(c.a, c), normalize(c.b, c), c.mode, c.ignoreCase);

// A "change" is a run of consecutive differing rows; navigation jumps change by change.
function changesOf(rows) {
  const out = [];
  (rows || []).forEach((r, i) => {
    if (r.type === 'equal') return;
    const last = out[out.length - 1];
    if (last && last.end === i - 1) last.end = i;
    else out.push({ start: i, end: i });
  });
  return out;
}

function Cell({ side, row, index, current }) {
  const present = side === 'left' ? row.ln !== undefined : row.rn !== undefined;
  const num = side === 'left' ? row.ln : row.rn;
  const text = side === 'left' ? row.left : row.right;
  let cls = 'split-cell';
  if (!present) cls += ' split-filler';
  else if (row.type === 'equal') cls += ' split-equal';
  else cls += side === 'left' ? ' split-del' : ' split-add';
  if (current) cls += ' split-current';

  let content;
  if (!present) content = null;
  else if (row.type === 'changed' && row.hl) {
    content = row.hl[side].map((p, i) =>
      p.added ? <mark key={i} className="hl-add">{p.value}</mark>
      : p.removed ? <mark key={i} className="hl-del">{p.value}</mark>
      : <span key={i}>{p.value}</span>
    );
  } else if (row.type !== 'equal') {
    // Whole line differs (only on one side, or too different to compare word by word).
    content = <mark className={side === 'left' ? 'hl-del' : 'hl-add'}>{text}</mark>;
  } else content = text;

  return (
    <>
      <span
        className={`split-num ${cls}${side === 'right' ? ' split-r' : ''}`}
        aria-hidden="true"
        data-row={side === 'left' ? index : undefined}
      >{present ? num : ''}</span>
      <span className={`split-sign ${cls}`} aria-hidden="true">
        {present && row.type !== 'equal' ? (side === 'left' ? '−' : '+') : ''}
      </span>
      <span className={`split-text mono ${cls}`} aria-hidden={present ? undefined : 'true'}>
        {present && row.type !== 'equal' && (
          <span className="sr-only">{side === 'left' ? `Removed, line ${num}: ` : `Added, line ${num}: `}</span>
        )}
        {present && text ? content : ' '}
      </span>
    </>
  );
}

function SplitDiffView({ rows, showEqual, current }) {
  if (!rows) {
    return (
      <div className="diff-empty">
        <ArrowLeftRight size={18} className="diff-empty-icon" aria-hidden="true" />
        <p>Enter text in both panels and click <strong>Compare</strong></p>
      </div>
    );
  }

  // Collapse unchanged runs when "Show unchanged" is off.
  const items = [];
  let hidden = 0;
  rows.forEach((row, i) => {
    if (!showEqual && row.type === 'equal') { hidden++; return; }
    if (hidden) { items.push({ fold: hidden, key: `f${i}` }); hidden = 0; }
    items.push({ row, key: i });
  });
  if (hidden) items.push({ fold: hidden, key: 'fend' });

  const changes = rows.filter(r => r.type !== 'equal').length;

  return (
    <div className="split-view">
      {changes === 0 && <div className="split-identical"><CheckCircle2 size={14} /> No differences — the texts are identical.</div>}
      <div className="split-grid">
        <div className="split-head-cell"><Minus size={12} /> Original</div>
        <div className="split-head-cell"><Plus size={12} /> Modified</div>
        {items.map(item => item.fold ? (
          <div key={item.key} className="split-fold">⋯ {item.fold} unchanged line{item.fold > 1 ? 's' : ''} hidden</div>
        ) : (
          <React.Fragment key={item.key}>
            {['left', 'right'].map(side => (
              <Cell
                key={side}
                side={side}
                row={item.row}
                index={item.key}
                current={!!current && item.key >= current.start && item.key <= current.end}
              />
            ))}
          </React.Fragment>
        ))}
      </div>
    </div>
  );
}

// Single-choice button group with radio semantics: Tab enters the group,
// arrow keys move and select (WAI-ARIA radio group pattern).
function Segmented({ label, options, value, onChange, className, itemClass = '' }) {
  const refs = useRef([]);
  const index = options.findIndex(o => o.value === value);
  const onKeyDown = (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    let next = step !== undefined ? (index + step + options.length) % options.length
      : e.key === 'Home' ? 0 : e.key === 'End' ? options.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    onChange(options[next].value);
    refs.current[next]?.focus();
  };
  return (
    <div className={className} role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
      {options.map((o, i) => {
        const Icon = o.icon;
        const checked = o.value === value;
        return (
          <button
            key={o.value}
            ref={el => (refs.current[i] = el)}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            className={`${itemClass} ${checked ? 'active' : ''}`.trim()}
            onClick={() => onChange(o.value)}
          >
            {Icon && <Icon size={13} aria-hidden="true" />}{o.label}
          </button>
        );
      })}
    </div>
  );
}

// On/off switch built on a real checkbox, so it is focusable and announced.
function Switch({ label, checked, onChange, title, className = '' }) {
  return (
    <label className={`toggle ${className}`} title={title}>
      <input type="checkbox" role="switch" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span className="toggle-track" aria-hidden="true" />
      <span className="toggle-label">{label}</span>
    </label>
  );
}

// One-line result summary. Announced to screen readers when it changes.
// In plain words: how many lines differ, or that the texts are identical.
function ResultSummary({ stats, rows, loading, compareKey }) {
  let content;
  if (loading) content = <span className="summary-hint">Comparing…</span>;
  else if (!stats || !rows) content = <span className="summary-hint">Press <kbd>{compareKey}</kbd> to compare</span>;
  else {
    const differing = rows.filter(r => r.type !== 'equal').length;
    const { added, removed, similarity } = stats;
    content = differing === 0 ? (
      <span className="summary">
        <CheckCircle2 size={14} aria-hidden="true" className="summary-ok" />
        <strong>Identical</strong>
        <span className="summary-muted">no differences · {similarity}% similar</span>
      </span>
    ) : (
      <span className="summary" title={`${added} characters added, ${removed} removed`}>
        <strong className="summary-diff">{differing} {differing === 1 ? 'line differs' : 'lines differ'}</strong>
        <span className="summary-muted">of {rows.length} · {similarity}% similar</span>
      </span>
    );
  }
  return <div className="result-summary" role="status" aria-live="polite">{content}</div>;
}

export default function App() {
  const [textA, setTextA] = useState('');
  const [textB, setTextB] = useState('');
  const [diff, setDiff] = useState(null);
  const [stats, setStats] = useState(null);
  const [mode, setMode] = usePersistentState('mode', 'words', v => DIFF_MODES.some(m => m.value === v));
  const [ignoreCase, setIgnoreCase] = usePersistentState('ignoreCase', false);
  const [ignoreWhitespace, setIgnoreWhitespace] = usePersistentState('ignoreWhitespace', false);
  const [showEqual, setShowEqual] = usePersistentState('showEqual', true);
  const [loading, setLoading] = useState(false);
  const [toasts, setToasts] = useState([]);
  const [autoCompare, setAutoCompare] = usePersistentState('autoCompare', false);
  const [viewMode, setViewMode] = usePersistentState('viewMode', 'split', v => VIEW_MODES.some(m => m.value === v));
  const [compared, setCompared] = useState(null);
  const [helpOpen, setHelpOpen] = useState(false);
  // Input height chosen with the drag handle (share of the window); 0 = fit to content.
  const [editorFrac, setEditorFrac] = usePersistentState('editorFrac', 0, v => v >= 0 && v < 1);
  const editorRef = useRef(null);
  // Side-by-side rows for the last comparison; shared by the split view, the summary and Export.
  const rows = useMemo(() => (compared ? rowsFor(compared) : null), [compared]);

  // Change navigation: each run of differing rows is one change. -1 = none selected yet.
  const changes = useMemo(() => (rows ? changesOf(rows) : []), [rows]);
  const [hunkIdx, setHunkIdx] = useState(-1);
  useEffect(() => { setHunkIdx(-1); }, [rows]);
  const nav = useRef({});
  nav.current = { count: changes.length, viewMode };
  const goToChange = useCallback((dir) => {
    const { count, viewMode: vm } = nav.current;
    if (!count) return;
    if (vm !== 'split') setViewMode('split');
    setHunkIdx(i => (i < 0 ? (dir > 0 ? 0 : count - 1) : (i + dir + count) % count));
  }, [setViewMode]);
  useEffect(() => {
    const c = changes[hunkIdx];
    if (!c) return;
    const el = document.querySelector(`.results-body [data-row="${c.start}"]`);
    el?.scrollIntoView({ block: 'center' });
  }, [hunkIdx, changes, viewMode, showEqual]);

  // Keep the two input panels scrolled together, so line N sits beside line N.
  const bodies = useRef({});
  const syncing = useRef(null);
  const registerBody = useCallback((side, el) => { bodies.current[side] = el; }, []);
  const onBodyScroll = useCallback((side) => {
    if (syncing.current === side) { syncing.current = null; return; }
    const from = bodies.current[side];
    const other = side === 'left' ? 'right' : 'left';
    const to = bodies.current[other];
    if (!from || !to) return;
    const before = to.scrollTop;
    to.scrollTop = from.scrollTop;
    // Only expect (and skip) an echo event if the other panel actually moved.
    if (to.scrollTop !== before) syncing.current = other;
  }, []);

  const debouncedA = useDebounce(textA, 600);
  const debouncedB = useDebounce(textB, 600);

  const addToast = useCallback((message, type = 'success', action) => {
    const id = ++toastSeq;
    setToasts(t => [...t, { id, message, type, action }]);
  }, []);

  const removeToast = useCallback((id) => {
    setToasts(t => t.filter(x => x.id !== id));
  }, []);

  // Only the newest compare may update the screen; older requests are cancelled.
  const compareCtl = useRef(null);

  const clearResult = useCallback(() => {
    compareCtl.current?.abort();
    setDiff(null); setStats(null); setCompared(null);
  }, []);

  const runCompare = useCallback(async (a, b) => {
    if (!a && !b) return;
    compareCtl.current?.abort();
    const ctl = new AbortController();
    compareCtl.current = ctl;
    setLoading(true);
    try {
      // Compared right here in the browser (large texts on a Web Worker). Nothing is sent anywhere.
      const data = await compare({ textA: a, textB: b, mode, ignoreCase, ignoreWhitespace }, { signal: ctl.signal });
      if (ctl.signal.aborted) return;
      setDiff(data.diff);
      setStats(data.stats);
      setCompared({ a, b, mode, ignoreCase, ignoreWhitespace });
      if (data.warning) addToast(data.warning, 'error');
    } catch (e) {
      if (e.name === 'AbortError') return;
      addToast(e.name === 'InputError' ? e.message : `Compare failed: ${e.message}`, 'error');
    } finally {
      if (compareCtl.current === ctl) setLoading(false);
    }
  }, [mode, ignoreCase, ignoreWhitespace, addToast]);

  useEffect(() => {
    if (autoCompare && (debouncedA || debouncedB)) {
      runCompare(debouncedA, debouncedB);
    }
  }, [debouncedA, debouncedB, autoCompare, runCompare]);

  // When mode or an option changes while a result is shown, compare again so the
  // result always matches the settings on screen.
  const latest = useRef({});
  latest.current = { textA, textB, hasResult: !!diff };
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) { firstRun.current = false; return; }
    const { textA: a, textB: b, hasResult } = latest.current;
    if (hasResult) runCompare(a, b);
  }, [runCompare]);

  // Restore both texts (and the result, if there was one) to how they were before an edit.
  const restore = useCallback((snap) => {
    setTextA(snap.a);
    setTextB(snap.b);
    if (snap.hadResult) runCompare(snap.a, snap.b);
    else clearResult();
  }, [runCompare, clearResult]);

  // One action, both texts: apply the transform to Original and Modified together.
  const handleTransformBoth = useCallback(async (transformId) => {
    const { textA: a, textB: b, hasResult } = latest.current;
    if (!a && !b) { addToast('Nothing to transform. Both texts are empty.', 'error'); return; }
    const name = TRANSFORMS.flatMap(g => g.items).find(i => i.id === transformId)?.label || transformId;
    let next;
    try {
      next = [a ? applyTransform(a, transformId) : a, b ? applyTransform(b, transformId) : b];
    } catch (e) {
      addToast(e.message, 'error');
      return;
    }
    if (next[0] === a && next[1] === b) { addToast(`${name}: no change`); return; }
    setTextA(next[0]);
    setTextB(next[1]);
    if (hasResult) runCompare(next[0], next[1]);
    addToast(`${name} applied to both texts`, 'success', { label: 'Undo', onClick: () => restore({ a, b, hadResult: hasResult }) });
  }, [runCompare, restore, addToast]);

  // One action, both texts: clear Original and Modified (with Undo instead of a confirm dialog).
  const handleClearBoth = useCallback(() => {
    const { textA: a, textB: b, hasResult } = latest.current;
    if (!a && !b) return;
    setTextA('');
    setTextB('');
    clearResult();
    addToast('Cleared both texts', 'success', { label: 'Undo', onClick: () => restore({ a, b, hadResult: hasResult }) });
  }, [clearResult, restore, addToast]);

  const handleCopy = useCallback((side) => {
    const text = side === 'A' ? textA : textB;
    navigator.clipboard.writeText(text).then(() => addToast('Copied to clipboard!'));
  }, [textA, textB, addToast]);

  // Load a file (picked or dropped) into one side. Big or binary files are refused.
  const loadFile = useCallback((side, file) => {
    if (file.size > MAX_FILE_BYTES) {
      addToast(`${file.name} is too large (limit 10 MB).`, 'error');
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => addToast(`Could not read ${file.name}.`, 'error');
    reader.onload = (ev) => {
      const text = ev.target.result;
      if (text.includes('\u0000')) {
        addToast(`${file.name} looks like a binary file. Only text can be compared.`, 'error');
        return;
      }
      if (side === 'A') setTextA(text);
      else setTextB(text);
      addToast(`Loaded ${file.name} into ${side === 'A' ? 'Original' : 'Modified'}`);
    };
    reader.readAsText(file);
  }, [addToast]);

  // Text sent from a web page with the right-click menu ("Compare selection as Original / Modified").
  // When both sides then have text, compare straight away.
  useEffect(() => onIncomingText(({ side, text, title }) => {
    if (typeof text !== 'string') return;
    const isA = side === 'A';
    const { textA: a, textB: b } = latest.current;
    const nextA = isA ? text : a;
    const nextB = isA ? b : text;
    setTextA(nextA);
    setTextB(nextB);
    const where = isA ? 'Original' : 'Modified';
    const other = isA ? 'Modified' : 'Original';
    const from = title ? ` from “${title.length > 40 ? title.slice(0, 39) + '…' : title}”` : '';
    if (nextA && nextB) {
      addToast(`Selection${from} loaded into ${where}. Comparing…`);
      runCompare(nextA, nextB);
    } else {
      addToast(`Selection${from} loaded into ${where}. Now select the other text and choose “Compare selection as ${other}”.`);
    }
  }), [addToast, runCompare]);

  const handleSwap = useCallback(() => {
    setTextA(textB);
    setTextB(textA);
    addToast('Texts swapped!');
    // Keep the result in step with the swapped panels.
    if (diff) runCompare(textB, textA);
  }, [textA, textB, diff, runCompare, addToast]);

  const handleDownload = useCallback(() => {
    if (!diff || !compared) return;
    // Built from the same rows as the split view, so the file matches the screen.
    const label = DIFF_MODES.find(m => m.value === compared.mode)?.label || compared.mode;
    let output = `TextDiff Report\nGenerated: ${new Date().toLocaleString()}\nMode: ${label}\nSimilarity: ${stats?.similarity}%\n\n`;
    output += '='.repeat(60) + '\n';
    for (const row of rows || []) {
      if (row.type === 'equal') output += `  ${row.left}\n`;
      if (row.ln !== undefined && row.type !== 'equal') output += `- ${row.left}\n`;
      if (row.rn !== undefined && row.type !== 'equal') output += `+ ${row.right}\n`;
    }
    const blob = new Blob([output], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'diff-report.txt'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    addToast('Downloaded diff report!');
  }, [diff, stats, compared, rows, addToast]);

  // Ctrl/⌘+Enter compares from anywhere on the page, including inside the text boxes.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Enter' && (IS_MAC ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        runCompare(latest.current.textA, latest.current.textB);
        return;
      }
      if (e.key === 'F7' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        goToChange(e.shiftKey ? -1 : 1);
        return;
      }
      // "?" opens the shortcut list, but not while typing in a text box.
      const t = e.target;
      const typing = t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.isContentEditable);
      if (e.key === '?' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setHelpOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [runCompare, goToChange]);

  const countInfo = (text) => ({
    chars: text.length,
    lines: text ? text.split('\n').length : 0,
  });

  const infoA = countInfo(textA);
  const infoB = countInfo(textB);

  return (
    <div className={`app ${diff ? 'has-result' : ''}`}>
      {/* Header */}
      <header className="header">
        <div className="header-brand">
          <div className="brand-icon"><ArrowLeftRight size={18} /></div>
          <span className="brand-name">DiffLens</span>
          <span className="brand-tag">Text Compare</span>
        </div>
        <div className="header-controls">
          <Segmented
            label="Compare by"
            options={DIFF_MODES}
            value={mode}
            onChange={setMode}
            className="mode-tabs"
            itemClass="mode-tab"
          />
          <div className="toggle-group" role="group" aria-label="Comparison options">
            <Switch label="Ignore Case" title="Ignore case differences" checked={ignoreCase} onChange={setIgnoreCase} />
            <Switch label="Ignore Spaces" title="Ignore whitespace differences" checked={ignoreWhitespace} onChange={setIgnoreWhitespace} />
            <Switch label="Auto" title="Compare automatically as you type" checked={autoCompare} onChange={setAutoCompare} />
          </div>
        </div>
        {/* Icon buttons: last on one row; when the controls wrap they stay on the brand row. */}
        <div className="header-utils">
          <button
            type="button"
            className="help-btn"
            onClick={() => setHelpOpen(true)}
            aria-label="Keyboard shortcuts"
            aria-keyshortcuts="Shift+?"
            title="Keyboard shortcuts (?)"
          >
            <Keyboard size={16} aria-hidden="true" />
          </button>
          {isExtension && isPanel && (
            <button type="button" className="help-btn" onClick={openFullTab}
              aria-label="Open DiffLens in a full tab" title="Open in a full tab">
              <ExternalLink size={16} aria-hidden="true" />
            </button>
          )}
        </div>
      </header>

      {/* Editor Area */}
      <main
        id="editor-area"
        ref={editorRef}
        className={`editor-area ${diff && editorFrac ? 'is-sized' : ''}`}
        style={diff && editorFrac ? { height: `${(editorFrac * 100).toFixed(2)}vh` } : undefined}
        aria-label="Texts to compare"
      >
        <TextPanel
          label="Original"
          value={textA}
          onChange={setTextA}
          onTransform={handleTransformBoth}
          onCopy={() => handleCopy('A')}
          onFileDrop={(f) => loadFile('A', f)}
          registerBody={registerBody}
          onBodyScroll={onBodyScroll}
          side="left"
          charCount={infoA.chars}
          lineCount={infoA.lines}
        />

        <TextPanel
          label="Modified"
          value={textB}
          onChange={setTextB}
          onTransform={handleTransformBoth}
          onCopy={() => handleCopy('B')}
          onFileDrop={(f) => loadFile('B', f)}
          registerBody={registerBody}
          onBodyScroll={onBodyScroll}
          side="right"
          charCount={infoB.chars}
          lineCount={infoB.lines}
        />
      </main>

      {diff && <ResizeHandle targetRef={editorRef} frac={editorFrac} setFrac={setEditorFrac} />}

      {/* Action bar: primary actions on the left, result summary, then view settings */}
      <section className="results-area" aria-label="Comparison result">
        {/* Three columns, in visual and Tab order:
            [Swap][Transform][Clear] (both texts) + summary | Compare (centred) | view settings */}
        <div className="results-header">
          <div className="bar-left">
            <div className="input-tools" role="group" aria-label="Edit both texts">
              <button type="button" className="swap-btn bar-btn" onClick={handleSwap} title="Swap Original and Modified">
                <ArrowLeftRight size={14} aria-hidden="true" />
                <span>Swap</span>
              </button>
              <TransformDropdown onTransform={handleTransformBoth} disabled={!textA && !textB} />
              <button
                type="button"
                className="bar-btn clear-btn"
                onClick={handleClearBoth}
                disabled={!textA && !textB}
                title="Clear Original and Modified"
                aria-label="Clear both texts"
              >
                <Eraser size={14} aria-hidden="true" />
                <span aria-hidden="true">Clear</span>
              </button>
            </div>
            <ResultSummary stats={stats} rows={rows} loading={loading} compareKey={COMPARE_KEY} />
          </div>

          <div className="primary-actions">
            <button
              type="button"
              className={`compare-btn ${loading ? 'loading' : ''}`}
              onClick={() => runCompare(textA, textB)}
              disabled={loading}
              aria-keyshortcuts={IS_MAC ? 'Meta+Enter' : 'Control+Enter'}
              title={`Compare (${COMPARE_KEY})`}
            >
              {loading ? <RefreshCw size={15} className="spin" aria-hidden="true" /> : <Zap size={15} aria-hidden="true" />}
              <span>Compare</span>
            </button>
          </div>

          <div className="bar-right">
            <div className="results-actions">
              {diff && (
                <>
                  {changes.length > 0 && (
                    <div className="change-nav" role="group" aria-label="Go to change">
                      <button type="button" className="nav-btn" onClick={() => goToChange(-1)}
                        aria-label="Previous change" aria-keyshortcuts="Shift+F7" title="Previous change (Shift+F7)">
                        <ChevronUp size={14} aria-hidden="true" />
                      </button>
                      <span className="change-count" aria-live="polite">
                        {hunkIdx < 0
                          ? `${changes.length} change${changes.length === 1 ? '' : 's'}`
                          : `${hunkIdx + 1} of ${changes.length}`}
                      </span>
                      <button type="button" className="nav-btn" onClick={() => goToChange(1)}
                        aria-label="Next change" aria-keyshortcuts="F7" title="Next change (F7)">
                        <ChevronDown size={14} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                  <Segmented
                    label="Result view"
                    options={VIEW_MODES}
                    value={viewMode}
                    onChange={setViewMode}
                    className="view-switch"
                  />
                  <Switch className="small" label="Unchanged lines" title="Show unchanged lines" checked={showEqual} onChange={setShowEqual} />
                  <button type="button" className="icon-btn" onClick={handleDownload} title="Download diff report as a text file">
                    <Download size={14} aria-hidden="true" />
                    <span>Export</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>

        {/* No output area until there is a result: the bar's hint says what to do. */}
        {diff && (
          <div className="results-body" aria-busy={loading}>
            {viewMode === 'split'
              ? <SplitDiffView rows={rows} showEqual={showEqual} current={changes[hunkIdx]} />
              : <DiffView diff={diff} mode={compared?.mode || mode} showEqual={showEqual} stats={stats} />}
          </div>
        )}
      </section>

      {/* Toasts: errors interrupt (alert), other messages wait politely (status) */}
      <div className="toast-container" role="status" aria-live="polite">
        {toasts.filter(t => t.type !== 'error').map(t => (
          <Toast key={t.id} id={t.id} message={t.message} type={t.type} action={t.action} onClose={removeToast} />
        ))}
      </div>
      <div className="toast-container toast-container-errors" role="alert">
        {toasts.filter(t => t.type === 'error').map(t => (
          <Toast key={t.id} id={t.id} message={t.message} type={t.type} action={t.action} onClose={removeToast} />
        ))}
      </div>

      <ShortcutsDialog open={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
  );
}
