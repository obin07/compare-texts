// Kiratimma background script (Chrome service worker / Firefox event page).
// Plain script with no imports, so the same file works in both browsers unbundled.
//
// It does three things:
//   1. The toolbar button (and Alt+Shift+D) opens Kiratimma full screen in its own tab,
//      reusing the Kiratimma tab that is already open instead of piling up new ones.
//   2. Right-click on selected text: "Compare selection as Original / Modified".
//   3. Right-click on the toolbar button: "Open Kiratimma in the side panel" for those
//      who prefer it docked next to the page.
// No page is read unless the user picks one of these menu items on it.

const api = globalThis.browser ?? globalThis.chrome;
const IS_FIREFOX = !!api.sidebarAction;
const PENDING_KEY = 'difflens.pending';
const APP_URL = 'app.html';

const MENU = {
  original: 'difflens-original',
  modified: 'difflens-modified',
  openPanel: 'difflens-open-panel',
};

function createMenus() {
  api.contextMenus.removeAll(() => {
    api.contextMenus.create({ id: MENU.original, title: 'Compare selection as Original', contexts: ['selection'] });
    api.contextMenus.create({ id: MENU.modified, title: 'Compare selection as Modified', contexts: ['selection'] });
    api.contextMenus.create({
      id: MENU.openPanel,
      title: IS_FIREFOX ? 'Open Kiratimma in the sidebar' : 'Open Kiratimma in the side panel',
      contexts: ['action'],
    });
  });
}

function setupActionBehaviour() {
  // Chrome: the toolbar button must NOT open the side panel; it opens the full-screen tab (below).
  if (api.sidePanel?.setPanelBehavior) {
    api.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
  }
}

api.runtime.onInstalled.addListener(() => { createMenus(); setupActionBehaviour(); });
api.runtime.onStartup?.addListener(() => { createMenus(); setupActionBehaviour(); });

// Toolbar button and keyboard shortcut (both browsers): full-screen Kiratimma tab.
api.action.onClicked.addListener(() => { showAppTab(); });

// Open the side panel / sidebar. Must be called straight from the click handler, before any
// `await`, because both browsers only allow it in response to a user action.
function openPanel(tab) {
  try {
    if (IS_FIREFOX) return api.sidebarAction.open();
    if (api.sidePanel?.open && tab) return api.sidePanel.open({ windowId: tab.windowId });
  } catch (e) { /* fall through */ }
  return Promise.reject(new Error('no side panel'));
}

// Runs inside the web page (injected by readSelection). Must be self-contained.
function selectionInPage() {
  const el = document.activeElement;
  // Selections inside text boxes are not part of window.getSelection().
  if (el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && /^(text|search|url|email|tel)?$/i.test(el.type)))) {
    const { selectionStart: s, selectionEnd: e, value } = el;
    if (typeof s === 'number' && e > s) return value.slice(s, e);
  }
  return String(window.getSelection?.() ?? '');
}

// The selection with its line breaks. The menu's own `selectionText` can flatten them,
// so read it from the page (only possible because the user just right-clicked there,
// which grants temporary access to that one tab through `activeTab`).
async function readSelection(tab, info) {
  try {
    const [res] = await api.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [info.frameId ?? 0] },
      func: selectionInPage,
    });
    if (res?.result && res.result.trim()) return res.result;
  } catch (e) {
    // Pages the extension may not script (browser pages, the web store, PDFs): use the menu's text.
  }
  return info.selectionText || '';
}

function handleMenuClick(info, tab) {
  if (info.menuItemId === MENU.openPanel) {
    openPanel(tab).catch(() => showAppTab());
    return;
  }
  if (info.menuItemId !== MENU.original && info.menuItemId !== MENU.modified) return;

  const side = info.menuItemId === MENU.original ? 'A' : 'B';
  // Read the selection, hand it to the page through session storage, then show the
  // full-screen Kiratimma tab. An open Kiratimma tab picks it up live; a new one on load.
  (async () => {
    const text = tab ? await readSelection(tab, info) : (info.selectionText || '');
    const area = api.storage.session || api.storage.local;
    await area.set({ [PENDING_KEY]: { side, text, title: tab?.title || '', at: Date.now() } });
    await showAppTab();
  })();
}

api.contextMenus.onClicked.addListener(handleMenuClick);

// Bring an open Kiratimma tab to the front, or open one.
async function showAppTab() {
  const url = api.runtime.getURL(APP_URL);
  try {
    let existing;
    if (api.runtime.getContexts) {
      // Chrome 116+: finds our own tabs without the "tabs" permission. The side panel is not a TAB context.
      const [ctx] = await api.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [url] });
      if (ctx && ctx.tabId >= 0) existing = { id: ctx.tabId, windowId: ctx.windowId };
    } else {
      // Firefox exposes the URLs of the extension's own pages to it without extra permissions.
      const tabs = await api.tabs.query({ url: url + '*' });
      existing = tabs.find(t => !/[?&]view=panel/.test(t.url || ''));
    }
    if (existing) {
      await api.tabs.update(existing.id, { active: true });
      if (existing.windowId >= 0) await api.windows?.update(existing.windowId, { focused: true });
      return;
    }
  } catch (e) { /* fall through */ }
  await api.tabs.create({ url });
}

// Exposed for the automated tests, which cannot click a real menu or toolbar button.
globalThis.__difflens = { MENU, selectionInPage, readSelection, createMenus, handleMenuClick, showAppTab };
