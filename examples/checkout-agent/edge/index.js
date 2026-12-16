// Serves the demo on a custom domain that lives in a different Cloudflare account.
export default {
  fetch(request, env) {
    const url = new URL(request.url);
    const target = new URL(url.pathname + url.search, env.DEMO_URL);
    return fetch(new Request(target, request), { redirect: 'manual' });
  },
};
