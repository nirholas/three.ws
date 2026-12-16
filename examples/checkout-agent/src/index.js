import { CheckoutError } from './checkout.js';
import { handleRpc } from './mcp.js';
import { makeService } from './service.js';
export { Ledger } from './ledger.js';

const json = (data, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });

async function sameSecret(a, b) {
  if (!a || !b) return false;
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest('SHA-256', enc.encode(s))));
  return crypto.subtle.timingSafeEqual(x, y);
}
async function readJson(request) {
  const text = await request.text();
  if (text.length > 10_000) throw new CheckoutError('too_large', 'Request too large.', 413);
  try { return JSON.parse(text); } catch { throw new CheckoutError('bad_json', 'Invalid JSON.'); }
}

export default {
  async fetch(request, env) {
    const { pathname, origin } = new URL(request.url);
    const service = () => makeService(env, env.LEDGER.get(env.LEDGER.idFromName('demo')), fetch, origin);
    try {
      if (pathname.startsWith('/mcp/')) {
        if (!(await sameSecret(pathname.slice(5), env.INVITE_CODE))) return json({ error: 'Not found' }, 404);
        if (request.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });
        const out = await handleRpc(service(), await readJson(request), env.PUBLIC_URL || origin);
        return out ? json(out) : new Response(null, { status: 202 });
      }
      const file = /^\/(art|model)\/(job_[0-9a-f]{32})\.(jpg|glb)$/.exec(pathname);
      if (file) {
        const bytes = await service().file(file[2], file[1]);
        if (!bytes) return json({ error: 'Not found' }, 404);
        return new Response(request.method === 'HEAD' ? null : bytes, { headers: { 'content-type': file[1] === 'art' ? 'image/jpeg' : 'model/gltf-binary', 'content-length': String(bytes.length), 'cache-control': 'public, max-age=31536000, immutable', 'access-control-allow-origin': '*', 'x-content-type-options': 'nosniff' } });
      }
      if (pathname.startsWith('/api/')) {
        // A job link works for anyone who has it: the id cannot be guessed.
        if (request.method === 'GET' && pathname.startsWith('/api/jobs/')) return json(await service().job(pathname.slice(10)));
        if (request.method !== 'POST') return json({ error: 'Use POST.' }, 405);
        if (!(await sameSecret(request.headers.get('x-invite'), env.INVITE_CODE))) throw new CheckoutError('invite', 'This demo needs its invite link.', 401);
        const body = await readJson(request);
        if (pathname === '/api/quote') return json(await service().quote(body?.link));
        if (pathname === '/api/pay') return json(await service().pay(body?.link, body?.amount));
        if (pathname === '/api/jobs') return json(await service().hire(body?.brief));
        if (pathname === '/api/wallet') return json(await service().wallet());
        return json({ error: 'Not found' }, 404);
      }
      const page = await env.ASSETS.fetch(request);
      const res = new Response(page.body, page);
      res.headers.set('referrer-policy', 'no-referrer');
      res.headers.set('x-robots-tag', 'noindex');
      res.headers.set('x-content-type-options', 'nosniff');
      res.headers.set('content-security-policy', "frame-ancestors 'none'; base-uri 'self'; object-src 'none'");
      return res;
    } catch (e) {
      if (e instanceof CheckoutError) return json({ error: e.message, code: e.code }, e.status);
      console.error('request failed', pathname.split('/')[1], e?.message);
      return json({ error: 'Something went wrong on our side.' }, 500);
    }
  },
};
