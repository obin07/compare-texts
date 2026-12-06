# DiffLens — Text Compare (browser extension)

Compare two texts side by side, privately. DiffLens runs entirely in the browser: **no server, no network requests, texts are never stored**.

It ships as:

| Build | Folder | For |
|---|---|---|
| Chrome / Edge extension | `dist/chrome` + `dist/difflens-chrome-<version>.zip` | Chrome Web Store, Edge Add-ons, company-wide install |
| Firefox extension | `dist/firefox` + `dist/difflens-firefox-<version>.zip` | addons.mozilla.org |
| Web page | `dist/web` | Any static web host (no backend) |

All three use the same UI and the same diff engine.

## What users get

- **Toolbar button** (or **Alt+Shift+D**) opens DiffLens **full screen in its own tab**, or switches to it if it's already open.
- **Prefer it docked?** Right-click the toolbar button → *Open DiffLens in the side panel* (Chrome/Edge) or *sidebar* (Firefox), next to the page being read. The ↗ button in the panel opens the full tab.
- **Right-click any selected text** → *Compare selection as Original*, then select the other version → *Compare selection as Modified*. DiffLens fills both sides and compares straight away. Line breaks are kept, and selections inside text boxes work too.
- Everything from the web app:
  - 5 modes (characters, words, lines, sentences, JSON)
  - ignore case and ignore spaces
  - split or unified view, with only the differences marked
  - F7 / Shift+F7 to jump between changes
  - resizable split, drag-and-drop files, one-click transforms for both texts with Undo
  - export
  - keyboard shortcuts (press **?** to see them)
  - fully accessible
- **Settings follow the user** across their devices (`storage.sync`). Texts don't.

## Privacy and permissions

- The diff runs in the page, and large texts run on a Web Worker. The build is checked by test E-03 for `fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon`, `EventSource`, `eval` and remote `src`/`href`/`url()`. **None are present.** Fonts are bundled.
- No content scripts and no host permissions: DiffLens can't see any website until the user right-clicks a selection on it.

| Permission | Why (use this text for store review) |
|---|---|
| `contextMenus` | The "Compare selection as Original / Modified" items |
| `activeTab` + `scripting` | Read the selected text, with its line breaks, from the tab the user right-clicked, only at that moment |
| `storage` | Remember settings (mode, toggles, view). Never the texts |
| `sidePanel` (Chrome only) | Show DiffLens beside the page |

## Try it locally

Requires **Node.js 22 or newer** (see `.nvmrc`).

```bash
npm install
npm run build          # builds dist/chrome, dist/firefox, dist/web and the two zips
```

- **Chrome:** `chrome://extensions` → turn on *Developer mode* → *Load unpacked* → choose `dist/chrome`
- **Edge:** `edge://extensions` → *Developer mode* → *Load unpacked* → `dist/chrome`
- **Firefox:** `about:debugging#/runtime/this-firefox` → *Load Temporary Add-on…* → choose `dist/firefox/manifest.json`
- **Web page only:** `npm run dev`, then open the URL it prints and add `/app.html`

## Tests

```bash
npm run build
npm test               # all suites (about 1 minute)
npm run test:core      # diff engine (Node only)
npm run test:ui        # 50 UI tests in headless Chrome/Edge against dist/web
npm run test:ext       # loads dist/chrome as a real extension in Chrome AND Edge
```

Set `BROWSER_PATH` to choose a specific browser binary.

Recent Chrome and Edge ignore `--load-extension`, so the extension tests load the build through the DevTools command `Extensions.loadUnpacked` instead (see `scripts/cdp.mjs`).

**Not covered by automated tests** (check by hand before a release):
1. A real right-click on a selection: the menu items appear and the DiffLens tab opens with the text filled in.
2. The toolbar button and Alt+Shift+D open the full-screen tab (reusing an open one); right-click on the toolbar button opens the side panel.
3. **Firefox**: the same two checks in the sidebar. The automated tests drive Chrome and Edge only; the Firefox package is checked against its manifest rules (E-01 to E-04). Mozilla's linter (the one addons.mozilla.org runs) can be run with:
   `npx web-ext lint --source-dir dist/firefox`

## Publishing

1. Bump `version` in `package.json`, then run `npm run build` and `npm test`.
2. **Chrome Web Store:** upload `dist/difflens-chrome-<version>.zip` in the developer dashboard. The same zip works for **Edge Add-ons**.
3. **Firefox (addons.mozilla.org):** first change `browser_specific_settings.gecko.id` in `manifests/firefox.json` from the placeholder `difflens@difflens.local` to an ID you own (for example `difflens@yourdomain.com`). It can't be changed after the first upload. Then upload `dist/difflens-firefox-<version>.zip`.
4. **Company-wide (Google Workspace / Chrome Enterprise):** publish the item as **Private** (visible only to your organisation) or Unlisted. An admin then adds it by extension ID under *Devices → Chrome → Apps & extensions* and sets it to **Force install**. Everyone gets it, with no installs to ask people for.

## Known limitations

- **Google Docs** draws its text on a canvas and replaces the right-click menu, so *Compare selection* isn't offered there. Copy and paste into DiffLens instead.
- On pages extensions may not read (browser settings pages, the Web Store, the built-in PDF viewer), the browser provides the selection text itself and **line breaks may be lost**.

## Project layout

```
app.html                 the one page: full tab, side panel (?view=panel) and web
src/core/                diff engine: diffCore.js, transforms.js, engine.js (+ Web Worker)
src/ui/                  React UI (App.jsx, App.css, index.css, main.jsx)
src/platform/            settings storage, selections from the menu, open-in-tab
src/background/          background script (menus, toolbar button, panel), no imports
manifests/               chrome.json, firefox.json (version filled in at build)
public/icons/            16/32/48/128 px icons (regenerate: npm run icons)
scripts/                 build.mjs (build + zip), make-icons.mjs, cdp.mjs (browser driver)
tests/                   core, ui and extension tests, fixtures, a sample source page
```

