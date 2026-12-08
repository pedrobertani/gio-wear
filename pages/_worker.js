const upstream = 'https://gio-wear.pedro-bertani.workers.dev';
export default {
  async fetch(request) {
    const url = new URL(request.url);
    const headers = new Headers(request.headers);
    if (!['GET','HEAD'].includes(request.method)) {
      if (headers.get('Origin') !== url.origin) return new Response('', {status:403});
      headers.set('Origin', upstream);
    }
    const target = new URL(upstream);
    target.pathname = url.pathname;
    target.search = url.search;
    return fetch(target, {method:request.method, headers, body:request.body, redirect:'manual'});
  }
};
