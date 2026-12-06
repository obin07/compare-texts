// Minimal Chrome DevTools Protocol helper (no dependencies): launch a headless
// Chromium browser and talk to it. Used by the icon script and the tests.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const browserCandidates = [
  process.env.BROWSER_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
].filter(Boolean);

export const findBrowser = (prefer) =>
  (prefer ? browserCandidates.filter(p => p.toLowerCase().includes(prefer)) : browserCandidates).find(p => fs.existsSync(p));

const sleep = ms => new Promise(r => setTimeout(r, ms));

// extensionPath: load an unpacked extension. Chrome 137+ and Edge ignore --load-extension, so this
// uses the DevTools command Extensions.loadUnpacked, which needs the pipe transport and a test-only flag.
export async function launch({ browserPath = findBrowser(), port = 9340, args = [], extensionPath } = {}) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'difflens-cdp-'));
  const extArgs = extensionPath ? ['--remote-debugging-pipe', '--enable-unsafe-extension-debugging'] : [];
  const proc = spawn(browserPath, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', ...extArgs, ...args, 'about:blank'],
    { stdio: extensionPath ? ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] : 'ignore' });
  let extensionId;
  if (extensionPath) {
    let buf = '';
    const reply = new Promise((resolve, reject) => {
      proc.stdio[4].on('data', d => { buf += d; const i = buf.indexOf('\0'); if (i >= 0) resolve(JSON.parse(buf.slice(0, i))); });
      setTimeout(() => reject(new Error('Extensions.loadUnpacked timed out')), 15000);
    });
    proc.stdio[3].write(JSON.stringify({ id: 1, method: 'Extensions.loadUnpacked', params: { path: path.resolve(extensionPath) } }) + '\0');
    const r = await reply;
    if (r.error) { proc.kill(); throw new Error('loadUnpacked: ' + r.error.message); }
    extensionId = r.result.id;
  }
  let version;
  for (let i = 0; i < 75 && !version; i++) {
    try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch { await sleep(200); }
  }
  if (!version) { proc.kill(); throw new Error(`browser did not start: ${browserPath}`); }
  const browser = await connect(version.webSocketDebuggerUrl);
  return {
    proc, port, browser, extensionId,
    async targets() { return (await browser.send('Target.getTargets')).targetInfos; },
    async attach(targetId) {
      const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
      return browser.session(sessionId);
    },
    async newPage(url = 'about:blank') {
      const { targetId } = await browser.send('Target.createTarget', { url });
      const page = await this.attach(targetId);
      page.targetId = targetId;
      return page;
    },
    close() { try { browser.close(); } catch {} proc.kill(); try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} },
  };
}

async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      m.error ? reject(new Error(`${m.error.message}`)) : resolve(m.result);
    } else if (m.method) listeners.forEach(fn => fn(m));
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const i = ++id;
    pending.set(i, { resolve, reject });
    ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  const makeSession = (sessionId) => ({
    sessionId,
    send: (method, params) => send(method, params, sessionId),
    on(method, fn) { const l = m => { if (m.method === method && m.sessionId === sessionId) fn(m.params); }; listeners.add(l); return () => listeners.delete(l); },
    async eval(expr) {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    },
  });
  return {
    send: (m, p) => send(m, p),
    session: makeSession,
    on(method, fn) { const l = m => { if (m.method === method) fn(m.params); }; listeners.add(l); return () => listeners.delete(l); },
    close: () => ws.close(),
  };
}
