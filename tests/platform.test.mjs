// Platform layer: text handed over from the right-click menu must reach the page exactly once.
// Runs against src/platform with a fake extension storage. Run: node --test tests/platform.test.mjs
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';

const KEY = 'difflens.pending';
const listeners = new Set();
const store = {};
const tick = () => new Promise(r => setTimeout(r, 5));
const session = {
  async get(k) { await tick(); return k in store ? { [k]: store[k] } : {}; },
  async remove(k) { await tick(); delete store[k]; },
};
// What the background script does: write the item, which fires onChanged.
const send = item => { store[KEY] = item; for (const l of listeners) l({ [KEY]: { newValue: item } }, 'session'); };

let onIncomingText;
before(async () => {
  globalThis.location = new URL('http://localhost/app.html');
  globalThis.chrome = { runtime: { id: 'test' }, storage: { session, onChanged: {
    addListener: l => listeners.add(l), removeListener: l => listeners.delete(l) } } };
  ({ onIncomingText } = await import('../src/platform/index.js'));
});
const settle = () => new Promise(r => setTimeout(r, 100));

describe('Text from the right-click menu', () => {
  it('P-01 an item that arrives while the page is opening is loaded once, not twice', async () => {
    const got = [];
    store[KEY] = { side: 'A', text: 'one' };
    const stop = onIncomingText(item => got.push(item.text));
    for (const l of listeners) l({ [KEY]: { newValue: store[KEY] } }, 'session'); // the change event lands too
    await settle();
    stop();
    assert.deepEqual(got, ['one']);
    assert.equal(store[KEY], undefined, 'item left in storage');
  });

  it('P-02 later items each arrive once, in order', async () => {
    const got = [];
    const stop = onIncomingText(item => got.push(item.text));
    send({ side: 'A', text: 'first' }); await settle();
    send({ side: 'B', text: 'second' }); await settle();
    stop();
    assert.deepEqual(got, ['first', 'second']);
  });

  it('P-03 a page that unsubscribes mid-read leaves the item for the next one (React re-mount)', async () => {
    const first = [], second = [];
    store[KEY] = { side: 'B', text: 'kept' };
    onIncomingText(item => first.push(item.text))();   // subscribe and immediately unsubscribe
    const stop = onIncomingText(item => second.push(item.text));
    await settle();
    stop();
    assert.deepEqual(first, []);
    assert.deepEqual(second, ['kept']);
  });
});
