import assert from 'node:assert/strict';
import test from 'node:test';
import mirror from '../integrations/pages-mirror.mjs';

const base = 'https://lw-jalen.pages.dev';

test('the alternate entry forwards public paths without credentials or search text', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () =>
    new Response('ok', { headers: { 'set-cookie': 'test=1' } }));
  const request = new Request(base + '/tools/ncre3/quiz.html?run=topic&q=VLAN&v=4', {
    headers: { Cookie: 'test=1', Authorization: 'test', Range: 'bytes=0-1' },
  });
  const result = await mirror.fetch(request);
  const [url, options] = upstream.mock.calls[0].arguments;
  assert.equal(url, 'https://lw.jalen.ccwu.cc/tools/ncre3/quiz.html?v=4');
  assert.equal(options.redirect, 'manual');
  assert.deepEqual([...options.headers], [['range', 'bytes=0-1']]);
  assert.equal(result.headers.get('set-cookie'), null);
  assert.equal(result.headers.get('x-robots-tag'), 'noindex');
  assert.equal(await result.text(), 'ok');
});

test('directory redirects preserve the entry and browser-side options', async t => {
  t.mock.method(globalThis, 'fetch', async () =>
    Response.redirect('https://lw.jalen.ccwu.cc/tools/ncre3/', 301));
  const response = await mirror.fetch(new Request(base + '/tools/ncre3?run=smart'));
  assert.equal(response.headers.get('location'), base + '/tools/ncre3/?run=smart');
});

test('no writes or external redirects through the alternate entry', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () =>
    Response.redirect('https://example.com/'));
  assert.equal((await mirror.fetch(new Request(base, { method: 'POST' }))).status, 405);
  assert.equal(upstream.mock.callCount(), 0);
  assert.equal((await mirror.fetch(new Request(base))).status, 502);
});
