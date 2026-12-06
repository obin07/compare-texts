// Runs one diff off the page's main thread, so a slow comparison never freezes the UI.
import { computeDiff } from './diffCore.js';

self.onmessage = (e) => {
  try {
    self.postMessage({ ok: true, result: computeDiff(e.data) });
  } catch (err) {
    self.postMessage({ ok: false, status: err.status || 500, error: err.message, input: err.name === 'InputError' });
  }
};
