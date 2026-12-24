# Kiratimma — Text Compare (browser extension)

Compare two texts side by side, privately. Kiratimma runs entirely inside the extension: **no network requests, texts are never stored**.

It ships as:

| Build | Folder | For |
|---|---|---|
| Chrome / Edge extension | `dist/chrome` + `dist/kiratimma-chrome-<version>.zip` | Chrome Web Store, Edge Add-ons, company-wide install |
| Firefox extension | `dist/firefox` + `dist/kiratimma-firefox-<version>.zip` | addons.mozilla.org |

Both use the same UI and the same diff engine.

## What users get

- **Toolbar button** (or **Alt+Shift+D**) opens Kiratimma **full screen in its own tab**, or switches to it if it's already open.
- **Prefer it docked?** Right-click the toolbar button → *Open Kiratimma in the side panel* (Chrome/Edge) or *sidebar* (Firefox), next to the page being read. The ↗ button in the panel opens the full tab.
- **Right-click any selected text** → *Compare selection as Original*, then select the other version → *Compare selection as Modified*. Kiratimma fills both sides and compares straight away. Line breaks are kept, and selections inside text boxes work too.
- In the Kiratimma page:
  - **5 modes:** characters, words, lines, sentences, JSON. JSON mode compares the data, not the formatting, and keeps very large or very precise numbers exactly as written.
  - **Ignore case** and **Ignore spaces**
  - **Live:** compares by itself as you type, about half a second after you stop. Off by default; **Compare** (Ctrl+Enter, ⌘+Enter on Mac) does it on demand.
  - **Side by side** or **Inline** view. Removed text is red with −, added text is green with +, and the summary shows counts such as *+2 −3 · 3 lines differ*.
  - **F7 / Shift+F7** to jump between changes. The current one is outlined in blue.
  - **Clean up** both texts at once: trim spaces (at the start and end, or on each line), remove blank lines, sort A → Z, remove duplicate lines. Each has Undo.
  - Resizable split, drag-and-drop files, copy, and **Export** as a text report
  - Keyboard shortcuts (press **?** to see them)
- **Settings follow the user** across their devices (`storage.sync`). Texts don't.

## Look and accessibility

- Soft grey background, dark bars, one blue for the main action. Every text and control colour meets **WCAG 2.2 AA** contrast (4.5:1 for text, 3:1 for icons, borders and focus rings).
- **Dark mode** follows the system setting.
- Changes never rely on colour alone: they also carry + / − signs, bars and underlines.
- Fully usable by keyboard, with visible focus rings, and announced to screen readers.
- Uses the system's own fonts, so it looks native on every platform and nothing is downloaded.
- All colours are tokens at the top of `src/ui/index.css` (light set, then the dark set). Change them there, not in `App.css`.

## Privacy and permissions

- The diff runs in the page, and large texts run on a Web Worker. The build is checked by test E-03 for `fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon`, `EventSource`, `eval` and remote `src`/`href`/`url()`. **None are present.** It uses the system's own fonts, so nothing is downloaded.
- No content scripts and no host permissions: Kiratimma can't see any website until the user right-clicks a selection on it.

| Permission | Why (use this text for store review) |
|---|---|
| `contextMenus` | The "Compare selection as Original / Modified" items |
| `activeTab` + `scripting` | Read the selected text, with its line breaks, from the tab the user right-clicked, only at that moment |
| `storage` | Remember settings (mode, toggles, view). Never the texts |
| `sidePanel` (Chrome only) | Show Kiratimma beside the page |

## Try it locally

Requires **Node.js 22 or newer** (see `.nvmrc`).

```bash
npm install
npm run build          # builds dist/chrome, dist/firefox and the two zips
```

- **Chrome:** `chrome://extensions` → turn on *Developer mode* → *Load unpacked* → choose `dist/chrome`
- **Edge:** `edge://extensions` → *Developer mode* → *Load unpacked* → `dist/chrome`
- **Firefox:** `about:debugging#/runtime/this-firefox` → *Load Temporary Add-on…* → choose `dist/firefox/manifest.json`

## Tests

```bash
npm run build
npm test               # all suites (about 1 minute)
npm run test:core      # diff engine (Node only)
npm run test:ui        # UI tests on the extension page (dist/chrome) in headless Chrome/Edge
npm run test:ext       # loads dist/chrome as a real extension in Chrome AND Edge
```

Set `BROWSER_PATH` to choose a specific browser binary.

Recent Chrome and Edge ignore `--load-extension`, so the extension tests load the build through the DevTools command `Extensions.loadUnpacked` instead (see `scripts/cdp.mjs`).

**Not covered by automated tests** (check by hand before a release):
1. A real right-click on a selection: the menu items appear and the Kiratimma tab opens with the text filled in.
2. The toolbar button and Alt+Shift+D open the full-screen tab (reusing an open one); right-click on the toolbar button opens the side panel.
3. **Firefox**: the same two checks in the sidebar. The automated tests drive Chrome and Edge only; the Firefox package is checked against its manifest rules (E-01 to E-04). Mozilla's linter (the one addons.mozilla.org runs) can be run with:
   `npx web-ext lint --source-dir dist/firefox`

## Publishing

1. Bump `version` in `package.json`, then run `npm run build` and `npm test`.
2. **Chrome Web Store:** upload `dist/kiratimma-chrome-<version>.zip` in the developer dashboard. The same zip works for **Edge Add-ons**.
3. **Firefox (addons.mozilla.org):** first change `browser_specific_settings.gecko.id` in `manifests/firefox.json` from the placeholder `difflens@difflens.local` to an ID you own (for example `kiratimma@yourdomain.com`). It can't be changed after the first upload. Then upload `dist/kiratimma-firefox-<version>.zip`.
4. **Company-wide (Google Workspace / Chrome Enterprise):** publish the item as **Private** (visible only to your organisation) or Unlisted. An admin then adds it by extension ID under *Devices → Chrome → Apps & extensions* and sets it to **Force install**. Everyone gets it, with no installs to ask people for.

## Known limitations

- **Google Docs** draws its text on a canvas and replaces the right-click menu, so *Compare selection* isn't offered there. Copy and paste into Kiratimma instead.
- On pages extensions may not read (browser settings pages, the Web Store, the built-in PDF viewer), the browser provides the selection text itself and **line breaks may be lost**.

## Project layout

```
app.html                 the one page: full tab and side panel (?view=panel)
src/core/                diff engine: diffCore.js, transforms.js, engine.js (+ Web Worker)
src/ui/                  React UI (App.jsx, App.css, index.css, main.jsx)
src/platform/            settings storage, selections from the menu, open-in-tab
src/background/          background script (menus, toolbar button, panel), no imports
manifests/               chrome.json, firefox.json (version filled in at build)
public/icons/            16/32/48/128 px icons: two bars on a blue tile (regenerate: npm run icons)
scripts/                 build.mjs (build + zip), make-icons.mjs, cdp.mjs (browser driver)
tests/                   core, ui and extension tests, fixtures, a sample source page
```

