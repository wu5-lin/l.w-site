import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const origin = 'https://site.test';
const source = readFileSync(new URL('../integrations/worker.js', import.meta.url), 'utf8');

function start() {
  const store = new Map();
  const listeners = {};
  const absolute = (key) => new URL(typeof key === 'string' ? key : key.url, origin).href;
  const cache = { put: async (key, value) => void store.set(absolute(key), value) };
  const state = { now: 1000, hits: 0 };
  const context = vm.createContext({
    CACHE: 'lw-0', PACKS: {}, SHELL: [], STYLESHEETS: [], OFFLINE_URL: '/offline/', DIGEST_JSON: '/digest.json',
    self: { addEventListener: (name, fn) => { listeners[name] = fn; }, location: { origin }, navigator: { onLine: true } },
    caches: { open: async () => cache, match: async (key) => store.get(absolute(key)) },
    fetch: async () => {
      const body = 'v' + ++state.hits;
      const response = { ok: true, type: 'basic', status: 200, redirected: false, body };
      response.clone = () => response;
      return response;
    },
    Date: { now: () => state.now }, URL, AbortController, setTimeout, clearTimeout, Promise,
  });
  vm.runInContext(source, context);
  state.request = async (path, mode) => {
    let reply;
    const waits = [];
    listeners.fetch({
      request: { url: origin + path, method: 'GET', mode, headers: new Headers() },
      respondWith: (value) => { reply = value; },
      waitUntil: (value) => waits.push(value),
    });
    const { body } = await reply;
    await Promise.all(waits);
    return body;
  };
  return state;
}

test('A hovered page answers the click, then navigation goes back to the network', async () => {
  const worker = start();
  assert.equal(await worker.request('/tools/', 'cors'), 'v1');
  assert.equal(await worker.request('/tools/', 'navigate'), 'v1');
  worker.now += 61000;
  assert.equal(await worker.request('/tools/', 'navigate'), 'v2');
});

test('A plain visit never reuses an older saved page while online', async () => {
  const worker = start();
  assert.equal(await worker.request('/now/', 'navigate'), 'v1');
  assert.equal(await worker.request('/now/', 'navigate'), 'v2');
  assert.equal(await worker.request('/now/', 'cors'), 'v3');
});
