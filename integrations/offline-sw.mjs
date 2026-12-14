/**
 * Writes dist/sw.js after the static build.
 * Stylesheet names are hashed, so the precache list is collected from
 * the built HTML instead of being committed as a static file.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OFFLINE_URL = '/offline/';
const APP_PAGES = [
  '/',
  '/now/',
  '/archive/',
  '/search/',
  '/tools/',
  '/tools/digest/',
  '/tools/images/',
  '/tools/pdf/',
  '/tools/focus/',
  '/links/',
  '/moments/',
  '/tools/particle/',
  '/tools/ncre3/',
];
const STATIC_EXTRAS = [
  '/tools/ncre3/common.css',
  '/tools/ncre3/common.js',
  '/tools/ncre3/practice.js?v=2',
  '/tools/ncre3/common.css?v=2',
  '/tools/ncre3/ext-choice.json',
  '/tools/ncre3/quiz.html',
  '/tools/ncre3/ext.html',
  '/tools/ncre3/guide.html',
  '/tools/ncre3/tips.html',
  '/tools/ncre3/subnet.html',
  '/tools/ncre3/schedule.ics',
];
// Refreshed on a schedule. Fetched during install, never mixed into the hashed precache.
const DIGEST_JSON = '/tools/digest/digest.json';

export function offlineServiceWorker() {
  return {
    name: 'lw-offline-sw',
    hooks: {
      'astro:build:done': async ({ dir, logger }) => {
        const root = fileURLToPath(dir);
        const swPath = await writeServiceWorker(root);
        logger.info(`Wrote ${swPath}`);
      },
    },
  };
}

export async function writeServiceWorker(root) {
  const offlineHtmlPath = join(root, 'offline', 'index.html');
  if (!existsSync(offlineHtmlPath)) {
    throw new Error(`Pause page was not built at ${offlineHtmlPath}`);
  }

  const offlineHtml = readFileSync(offlineHtmlPath, 'utf8');
  const catalog = extractCatalog(offlineHtml);
  const postUrls = catalog.posts.slice(0, catalog.limit).map((post) => post.href);

  for (const url of [OFFLINE_URL, ...APP_PAGES, ...postUrls]) {
    const file = urlToFile(root, url);
    if (!existsSync(file)) throw new Error(`Missing built page for ${url} (${file})`);
  }

  const pagesToScan = [OFFLINE_URL, ...APP_PAGES, ...postUrls];
  const stylesheets = [];
  const scripts = [];
  const icons = [];
  for (const url of pagesToScan) {
    const html = readFileSync(urlToFile(root, url), 'utf8');
    const assets = extractAssets(html);
    stylesheets.push(...assets.stylesheets);
    scripts.push(...assets.scripts);
    icons.push(...assets.icons);
  }

  // Astro shares static imports between entry points. Include those chunks even
  // before the first visit to a tool, but keep on-demand imports (PDF.js etc.) lazy.
  const modules = new Set(scripts);
  for (const src of modules) {
    if (!src.startsWith('/_astro/')) continue;
    const code = readFileSync(urlToFile(root, src), 'utf8');
    for (const match of code.matchAll(/\b(?:from|import)\s*["'](\.\/[\w.-]+\.js)["']/g)) {
      modules.add('/_astro/' + match[1].slice(2));
    }
  }
  const shell = unique([OFFLINE_URL, '/avatar.webp', ...stylesheets, ...modules]);
  for (const url of shell) {
    const file = urlToFile(root, url);
    if (!existsSync(file)) throw new Error(`Missing shell asset ${url} (${file})`);
  }
  if (stylesheets.length === 0 && !/<style[\s>]/i.test(offlineHtml)) {
    throw new Error('Pause page has no stylesheet to precache');
  }

  const hardPages = APP_PAGES.filter((url) => !shell.includes(url));
  const staticExtras = STATIC_EXTRAS.filter((url) => existsSync(urlToFile(root, url)));
  const extra = unique([...postUrls, ...icons, ...staticExtras]).filter(
    (url) => !shell.includes(url) && !hardPages.includes(url),
  );

  // digest.json is intentionally absent here. A scheduled refresh must not mint a new worker.
  const hash = createHash('sha256');
  hash.update(readFileSync(fileURLToPath(import.meta.url)));
  for (const url of [...shell, ...hardPages, ...extra]) {
    const file = urlToFile(root, url);
    if (existsSync(file)) hash.update(readFileSync(file));
  }
  const version = hash.digest('hex').slice(0, 12);
  const cacheName = `lw-${version}`;

  const source = renderServiceWorker({
    cacheName,
    shell,
    hardPages,
    extra,
    stylesheets: unique(stylesheets),
    digestJson: DIGEST_JSON,
  });

  const swPath = join(root, 'sw.js');
  await writeFile(swPath, source);
  return swPath;
}

function renderServiceWorker({ cacheName, shell, hardPages, extra, stylesheets, digestJson }) {
  return `/* Generated at build time. Navigation failures fall back to the pause page. */
const CACHE = ${JSON.stringify(cacheName)};
const SHELL = ${JSON.stringify(shell)};
const HARD_PAGES = ${JSON.stringify(hardPages)};
const EXTRA = ${JSON.stringify(extra)};
const STYLESHEETS = ${JSON.stringify(stylesheets)};
const OFFLINE_URL = ${JSON.stringify(OFFLINE_URL)};
const DIGEST_JSON = ${JSON.stringify(digestJson)};

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll([...SHELL, ...HARD_PAGES]);
    await Promise.all(EXTRA.map(async (url) => {
      try {
        await cache.add(url);
      } catch (reason) {
        console.warn('lw sw skipped', url, reason);
      }
    }));
    /* Seed digest.json once while install still has a network. It is not a
       hashed build asset: later requests stay network-first and replace this copy. */
    try {
      const digest = await fetch(new Request(DIGEST_JSON, { cache: 'no-store' }));
      if (digest && digest.ok && digest.type === 'basic') {
        await cache.put(DIGEST_JSON, digest);
      }
    } catch (reason) {
      console.warn('lw sw skipped', DIGEST_JSON, reason);
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/sw.js') return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirstNavigation(request));
    return;
  }

  if (url.pathname === '/tools/digest/digest.json') {
    event.respondWith(networkFirstData(request));
    return;
  }

  event.respondWith(cacheFirst(request));
});

async function networkFirstNavigation(request) {
  const cached = await matchNavigation(request);
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timeoutMs = cached ? 6000 : 18000;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : 0;
  try {
    const headers = new Headers();
    const accept = request.headers.get('Accept');
    if (accept) headers.set('Accept', accept);
    const init = {
      headers,
      cache: 'no-cache',
      redirect: 'follow',
    };
    if (controller) init.signal = controller.signal;
    const response = await fetch(new Request(request.url, init));
    if (timer) clearTimeout(timer);
    if (response && response.ok && response.type === 'basic') {
      const finalPath = pagePath(new URL(response.url || request.url).pathname);
      if (finalPath !== OFFLINE_URL) {
        const cache = await caches.open(CACHE);
        try {
          await cache.put(finalPath, response.clone());
        } catch {
          /* The network response is still returned when it cannot be stored. */
        }
      }
    }
    if (response && (response.status < 500 || !cached)) return response;
  } catch {
    if (timer) clearTimeout(timer);
    /* Network unavailable or timed out: try a cached page, then the pause page. */
  }
  if (cached) return cached;
  const offline = await caches.match(OFFLINE_URL);
  if (offline) return offline;
  return fallbackDocument();
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response && response.ok && response.type === 'basic') {
      const cache = await caches.open(CACHE);
      try {
        await cache.put(request, response.clone());
      } catch {
        /* Ignore storage quota errors on large optional data files. */
      }
    }
    return response;
  } catch {
    return Response.error();
  }
}

async function networkFirstData(request) {
  try {
    const response = await fetch(new Request(request.url, { cache: 'no-cache' }));
    if (response && response.ok && response.type === 'basic') {
      const cache = await caches.open(CACHE);
      try {
        await cache.put(request, response.clone());
      } catch {
        /* Still return the fresh response if caching fails. */
      }
    }
    if (response) return response;
  } catch {
    /* Offline: fall back to the last cached digest.json if available. */
  }
  const cached = await caches.match(request);
  if (cached) return cached;
  return Response.error();
}

async function matchNavigation(request) {
  const path = pagePath(new URL(request.url).pathname);
  return (await caches.match(path)) || (await caches.match(request));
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
    + '<script>window.addEventListener("online",function(){location.reload()})<\\/script>'
    + '</body></html>';
  return new Response(html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}
`;
}

function extractCatalog(html) {
  const match = html.match(/<script\b[^>]*\bid=["']offline-catalog["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!match) throw new Error('Pause page is missing #offline-catalog');
  let data;
  try {
    data = JSON.parse(decodeEntities(match[1].trim()));
  } catch (reason) {
    throw new Error(`Pause page catalog is not valid JSON (${reason.message})`);
  }
  const posts = Array.isArray(data.posts) ? data.posts : [];
  const limit = typeof data.limit === 'number' && data.limit > 0 ? data.limit : 5;
  return {
    limit,
    posts: posts.map((post) => {
      if (!post || typeof post.href !== 'string' || !post.href.startsWith('/blog/')) {
        throw new Error('Pause page catalog has a post without a /blog/ href');
      }
      return { href: post.href };
    }),
  };
}

function extractAssets(html) {
  const stylesheets = [];
  const scripts = [];
  const icons = [];
  for (const tag of html.matchAll(/<link\b[^>]*>/gi)) {
    const text = tag[0];
    const href = /href="([^"]+)"/i.exec(text)?.[1];
    const rel = (/rel="([^"]+)"/i.exec(text)?.[1] ?? '').toLowerCase().split(/\s+/);
    const path = normalizePath(href);
    if (!path || path.endsWith('/')) continue;
    if (rel.includes('modulepreload')) scripts.push(path);
    else if (rel.includes('stylesheet')) stylesheets.push(path);
    else if (rel.includes('icon') || rel.includes('apple-touch-icon')) icons.push(path);
  }
  for (const match of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/gi)) {
    const path = normalizePath(match[1]);
    if (path && !path.endsWith('/')) scripts.push(path);
  }
  return { stylesheets, scripts, icons };
}

function normalizePath(value) {
  if (!value) return null;
  try {
    if (value.startsWith('https://lw.jalen.ccwu.cc/')) {
      return new URL(value).pathname;
    }
  } catch {
    return null;
  }
  if (!value.startsWith('/') || value.startsWith('//')) return null;
  // Versioned public scripts/styles must match the exact cache key used by the HTML.
  const asset = value.split('#')[0];
  return /\?v=\d+$/.test(asset) ? asset : asset.split('?')[0];
}

function urlToFile(root, urlPath) {
  const path = urlPath.split('#')[0].split('?')[0];
  if (path === '/') return join(root, 'index.html');
  if (path.endsWith('/')) return join(root, path.slice(1), 'index.html');
  return join(root, path.slice(1));
}

function unique(values) {
  return [...new Set(values)];
}

function decodeEntities(value) {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#34;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}
