// Everything that differs between "extension page" and "plain web page" lives here,
// so the UI code never has to check which one it is running in.

const ext = globalThis.browser?.runtime?.id ? globalThis.browser
          : globalThis.chrome?.runtime?.id ? globalThis.chrome
          : null;

export const isExtension = !!ext;

// Opened in Chrome's side panel / Firefox's sidebar (narrow) rather than a full tab.
export const isPanel = new URLSearchParams(location.search).get('view') === 'panel';

// ---------- Settings ----------
// Loaded once before the first render, so the UI never flashes the defaults.
// Extension: storage.sync (follows the user's browser profile). Web page: localStorage.
// Only settings are stored: never the texts.
const PREFIX = 'difflens.prefs.';
let cache = {};

export async function loadPrefs() {
  try {
    if (ext?.storage?.sync) {
      const all = await ext.storage.sync.get(null);
      cache = Object.fromEntries(Object.entries(all).filter(([k]) => k.startsWith(PREFIX)).map(([k, v]) => [k.slice(PREFIX.length), v]));
    } else {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k.startsWith(PREFIX)) cache[k.slice(PREFIX.length)] = JSON.parse(localStorage.getItem(k));
      }
    }
  } catch (e) { cache = {}; }
}

export const getPref = name => cache[name];

export function setPref(name, value) {
  if (cache[name] === value) return;
  cache[name] = value;
  try {
    if (ext?.storage?.sync) ext.storage.sync.set({ [PREFIX + name]: value }).catch(() => {});
    else localStorage.setItem(PREFIX + name, JSON.stringify(value));
  } catch (e) { /* storage full or blocked: the setting just isn't remembered */ }
}

// ---------- Text sent from the right-click menu ----------
// The background script stores { side, text, title } under this key; the page takes it once.
export const PENDING_KEY = 'difflens.pending';
const sessionArea = () => ext?.storage?.session || ext?.storage?.local;

export function onIncomingText(callback) {
  const area = sessionArea();
  if (!area) return () => {};
  const take = async () => {
    const got = await area.get(PENDING_KEY);
    const item = got?.[PENDING_KEY];
    if (!item) return;
    await area.remove(PENDING_KEY);
    callback(item);
  };
  const listener = (changes, areaName) => {
    if (changes[PENDING_KEY]?.newValue && (areaName === 'session' || areaName === 'local')) take();
  };
  ext.storage.onChanged.addListener(listener);
  take();
  return () => ext.storage.onChanged.removeListener(listener);
}

// ---------- Open the full-size page ----------
export function openFullTab() {
  if (!ext) return;
  ext.tabs.create({ url: ext.runtime.getURL('app.html') });
  if (isPanel) window.close?.();
}
