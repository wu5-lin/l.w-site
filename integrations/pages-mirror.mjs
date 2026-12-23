// Advanced-mode Pages entry for lw-jalen.pages.dev. All content is public and read-only.
// Keep the browser on one origin, including .html routes and service-worker requests.
const origin = 'https://lw.jalen.ccwu.cc';

export default {
  async fetch(request) {
    const { method } = request;
    if (method !== 'GET' && method !== 'HEAD') {
      return new Response(null, {status:405, headers:{Allow:'GET, HEAD'}});
    }
    const incoming = new URL(request.url);
    const target = new URL(origin);
    target.pathname = incoming.pathname;
    // Task options, search terms and progress are processed by the frontend.
    const version = incoming.searchParams.get('v');
    if (version && /^[a-zA-Z0-9._-]{1,40}$/.test(version)) target.searchParams.set('v',version);
    const headers = new Headers();
    for (const name of ['range','if-none-match','if-modified-since','if-range']) {
      const value = request.headers.get(name);
      if (value) headers.set(name,value);
    }
    try {
      const upstream = await fetch(target.toString(),{method,headers,redirect:'manual'});
      const outgoing = new Headers(upstream.headers);
      if (outgoing.has('location')) {
        const redirect = new URL(outgoing.get('location'),target);
        if (redirect.hostname !== target.hostname) return new Response(null,{status:502});
        redirect.protocol = 'https:';
        redirect.host = incoming.host;
        redirect.search = incoming.search;
        outgoing.set('location',redirect.toString());
      }
      for (const h of ['set-cookie','report-to','nel','alt-svc']) outgoing.delete(h);
      outgoing.set('X-Content-Type-Options','nosniff');
      outgoing.set('Referrer-Policy','strict-origin-when-cross-origin');
      outgoing.set('X-Robots-Tag','noindex');
      if (target.pathname === '/sw.js') outgoing.set('Cache-Control','no-store');
      return new Response(upstream.body,{status:upstream.status,headers:outgoing});
    } catch {
      return new Response('暂时无法读取站点，请稍后刷新。',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8','Retry-After':'30'}});
    }
  }
};
