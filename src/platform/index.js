// The extension APIs the page uses: settings, text sent from the right-click menu, open-in-tab.
const ext = globalThis.browser?.runtime?.id ? globalThis.browser : globalThis.chrome;

// Opened in Chrome's side panel / Firefox's sidebar (narrow) rather than a full tab.
export const isPanel = new URLSearchParams(location.search).get('view') === 'panel';

// ---------- Settings ----------
// Loaded once before the first render, so the UI never flashes the defaults.
// Kept in storage.sync (follows the user's browser profile). Only settings: never the texts.
const PREFIX = 'difflens.prefs.';
let cache = {};

export async function loadPrefs() {
  try {
    const all = await ext.storage.sync.get(null);
    cache = Object.fromEntries(Object.entries(all).filter(([k]) => k.startsWith(PREFIX)).map(([k, v]) => [k.slice(PREFIX.length), v]));
  } catch (e) { cache = {}; }
}

export const getPref = name => cache[name];

export function setPref(name, value) {
  if (cache[name] === value) return;
  cache[name] = value;
  // Storage full or write limit reached: the setting just isn't remembered.
  ext.storage.sync.set({ [PREFIX + name]: value }).catch(() => {});
}

// ---------- Text sent from the right-click menu ----------
// The background script stores { side, text, title } under this key; the page takes it once.
export const PENDING_KEY = 'difflens.pending';
const sessionArea = () => ext.storage.session || ext.storage.local;

// Reads are queued one after another (for every page subscriber), so the change event and the
// read on load can never both take the same item and load it twice.
let takeQueue = Promise.resolve();
export function onIncomingText(callback) {
  const area = sessionArea();
  let active = true;
  const takeOnce = async () => {
    if (!active) return;
    const got = await area.get(PENDING_KEY);
    const item = got?.[PENDING_KEY];
    // Unsubscribed while reading (e.g. the page re-rendered): leave the item for the next subscriber.
    if (!item || !active) return;
    await area.remove(PENDING_KEY);
    callback(item);
  };
  const take = () => { takeQueue = takeQueue.then(takeOnce).catch(() => {}); };
  const listener = (changes, areaName) => {
    if (changes[PENDING_KEY]?.newValue && (areaName === 'session' || areaName === 'local')) take();
  };
  ext.storage.onChanged.addListener(listener);
  take();
  return () => { active = false; ext.storage.onChanged.removeListener(listener); };
}

// ---------- Open the full-size page ----------
export function openFullTab() {
  ext.tabs.create({ url: ext.runtime.getURL('app.html') });
  if (isPanel) window.close?.();
}
