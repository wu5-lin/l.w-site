/* CACHE, SHELL, PACKS, STYLESHEETS, OFFLINE_URL and DIGEST_JSON come from the static build. */
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => /^lw-[a-f0-9]{12}$/.test(key) && key !== CACHE)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

const busy = new Set();
async function handlePack({ action, id }) {
  if (action !== 'status') {
    if (!Object.hasOwn(PACKS, id) || busy.has(id)) throw Error('unavailable');
    busy.add(id);
    try {
      const pack = PACKS[id];
      const previous = (await caches.keys()).filter(key => key.startsWith('lw-pack-' + id + '-'));
      if (action === 'save') {
        const cache = await caches.open(pack.key);
        try {
          // addAll commits only once every file succeeds. Keep an older working pack on failure.
          await cache.addAll(pack.urls.map(url => new Request(url, {cache: 'reload'})));
        } catch (error) {
          if (!(await cache.keys()).length) await caches.delete(pack.key);
          throw error;
        }
      } else if (action !== 'remove') throw Error('invalid action');
      await Promise.all(previous.filter(key => action === 'remove' || key !== pack.key)
        .map(key => caches.delete(key)));
    } finally {
      busy.delete(id);
    }
  }
  const keys = await caches.keys();
  const result = {};
  for (const [id, pack] of Object.entries(PACKS)) {
    const ready = keys.includes(pack.key) && (await (await caches.open(pack.key)).keys()).length === pack.urls.length;
    const older = keys.some(key => key !== pack.key && key.startsWith('lw-pack-' + id + '-'));
    result[id] = {bytes: pack.bytes, ready, older};
  }
  return result;
}

self.addEventListener('message', event => {
  if (event.data?.type !== 'offline' || !event.ports[0]) return;
  event.waitUntil(handlePack(event.data).then(
    result => event.ports[0].postMessage(result),
    error => event.ports[0].postMessage({error: error.name})
  ));
});

// Never use older unversioned data online. Keep saved copies available on failed requests.
async function matchCurrent(request) {
  const hit = await caches.match(request, {cacheName: CACHE});
  if (hit) return hit;
  const url = new URL(typeof request === 'string' ? request : request.url, self.location.origin);
  for (const pack of Object.values(PACKS)) {
    if (!pack.urls.includes(url.pathname + url.search)) continue;
    const saved = await caches.match(request, {cacheName: pack.key});
    if (saved) return saved;
  }
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname === '/sw.js') return;
  const nav = request.mode === 'navigate';
  const data = url.pathname === DIGEST_JSON;
  // Return the response immediately. Cache writes should never delay streaming to the browser.
  const writes = [];
  const reply = respond(request, nav, data, writes);
  event.respondWith(reply);
  event.waitUntil(reply.then(() => Promise.allSettled(writes)));
});

// Pages fetched on hover (commands.js) answer the click for a minute. After that, network first again.
const ahead = new Map();

async function respond(request, nav, data, writes) {
  const path = new URL(request.url).pathname;
  const hover = !nav && /(\/|\.html)$/.test(path);
  const key = nav || hover ? pagePath(path) : request;
  const cached = await matchCurrent(key);
  if (cached && nav && Date.now() - ahead.get(key) < 60000) return cached;
  if (cached && (!(nav || hover || data) || self.navigator.onLine === false)) return cached;
  const controller = new AbortController();
  const timer = nav || hover || data ? setTimeout(() => controller.abort(), cached ? 6000 : 18000) : 0;
  try {
    const response = await fetch(request, nav || hover || data ? { cache: 'no-cache', signal: controller.signal } : {});
    if (response.ok && response.type === 'basic' && !response.redirected && key !== OFFLINE_URL) {
      const copy = response.clone();
      writes.push(caches.open(CACHE).then(cache => cache.put(key, copy)).then(() => { if (hover) ahead.set(key, Date.now()); }));
    }
    if (response.status < 500) return response;
    return cached || await caches.match(key) || response;
  } catch {
    const fallback = cached || await caches.match(key);
    if (fallback) return fallback;
    if (nav) return await matchCurrent(OFFLINE_URL) || fallbackDocument();
    return Response.error();
  } finally {
    clearTimeout(timer);
  }
}

function pagePath(pathname) {
  if (pathname.endsWith('/index.html')) return pathname.slice(0, -10);
  if (pathname.endsWith('/')) return pathname;
  const last = pathname.split('/').pop() || '';
  if (last.includes('.')) return pathname;
  return pathname + '/';
}

function fallbackDocument() {
  const links = STYLESHEETS.map((href) => '<link rel="stylesheet" href="' + href + '">').join('');
  const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'
    + '<title>这一会儿连不上 · lw</title>'
    + '<meta name="robots" content="noindex">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + links
    + '</head><body><main id="main"><section class="stage hero-stage offline-stage">'
    + '<div class="stage-content"><div class="glass hero-card"><div>'
    + '<h1>这一会儿连不上</h1>'
    + '<p class="offline-lead">网络先去别处了，过一会儿再试试看。</p>'
    + '<p class="tagline">Stay hungry, stay foolish.</p>'
    + '<button class="offline-retry" type="button" onclick="location.reload()">再试一次</button>'
    + '</div></div></div></section></main>'
    + '<script>window.addEventListener("online",function(){location.reload()})<\/script>'
    + '</body></html>';
  return new Response(html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}
