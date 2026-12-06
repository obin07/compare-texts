// The compare entry point used by the UI. Small inputs are diffed right away;
// large ones go to a Web Worker that is stopped if it runs too long or is cancelled.
import { computeDiff, InputError } from './diffCore.js';

export const WORKER_THRESHOLD = 20000;   // characters, both texts together
export const WORKER_KILL_MS = 8000;      // hard stop, in case the diff's own timeout is not enough

const abortError = () => { const e = new Error('Aborted'); e.name = 'AbortError'; return e; };

export function compare(body, { signal } = {}) {
  if (signal?.aborted) return Promise.reject(abortError());
  const size = (typeof body.textA === 'string' ? body.textA.length : 0) +
               (typeof body.textB === 'string' ? body.textB.length : 0);

  if (size < WORKER_THRESHOLD || typeof Worker === 'undefined') {
    try { return Promise.resolve(computeDiff(body)); } catch (e) { return Promise.reject(e); }
  }

  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./diffWorker.js', import.meta.url), { type: 'module' });
    let done = false;
    const finish = (fn, value) => {
      if (done) return;
      done = true;
      clearTimeout(kill);
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
      fn(value);
    };
    const onAbort = () => finish(reject, abortError());
    const kill = setTimeout(() => finish(reject,
      new InputError('Comparison took too long. Try Lines mode, or compare smaller sections.', 422)), WORKER_KILL_MS);
    signal?.addEventListener('abort', onAbort);
    worker.onmessage = ({ data }) => {
      if (data.ok) finish(resolve, data.result);
      else finish(reject, data.input ? new InputError(data.error, data.status) : new Error(data.error));
    };
    worker.onerror = (e) => finish(reject, new Error(e.message || 'The comparison worker failed.'));
    worker.postMessage(body);
  });
}
