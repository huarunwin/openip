import { visitor, parseAddress, lookup } from './query.ts';
import { authorized, sync } from './sync.ts';

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  SYNC_KEY?: string;
  QUERIES: { limit(opts: { key: string }): Promise<{ success: boolean }> };
}
const route = '/ip';
const headers = {
  'Cache-Control': 'private, no-store, no-transform',
  'X-Robots-Tag': 'noindex, nofollow, noarchive, nosnippet',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};
const json = (value: unknown, status = 200) => Response.json(value, { headers, status });
const error = (code: string, status = 400) => json({ error: code }, status);

async function body(request: Request, max: number) {
  if (!request.body || Number(request.headers.get('content-length')) > max) return null;
  const reader = request.body.getReader(),
    decoder = new TextDecoder('utf-8', { fatal: true });
  let length = 0,
    raw = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if ((length += value.length) > max) {
        await reader.cancel();
        return null;
      }
      raw += decoder.decode(value, { stream: true });
    }
    const obj = JSON.parse(raw + decoder.decode());
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : null;
  } catch {
    return null;
  }
}

export async function handle(request: Request, env: Env) {
  const url = new URL(request.url);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (!local && url.origin !== 'https://huarun.win') return error('not_found', 404);
  const get = request.method === 'GET' || request.method === 'HEAD';
  if (url.pathname === route + '/' && get)
    return new Response(null, { status: 308, headers: { ...headers, Location: route } });
  if (url.pathname !== route) return error('not_found', 404);
  if (get) {
    const asset = await env.ASSETS.fetch(new URL('/ip/index.html', url).href);
    if (!asset.ok) return error('unavailable', 503);
    return new Response(request.method === 'HEAD' ? null : asset.body, {
      headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
    });
  }
  if (request.method !== 'POST')
    return new Response(null, { status: 405, headers: { ...headers, Allow: 'GET, HEAD, POST' } });
  const type = request.headers.get('content-type')?.split(';')[0]?.toLowerCase();
  if (type === 'application/vnd.ipx.sync+json') {
    if (!(await authorized(request.headers.get('authorization'), env.SYNC_KEY)))
      return error('not_found', 404);
    const action = await body(request, 1_900_000);
    if (!action) return error('bad_request');
    const answer = await sync(env.DB, action);
    return json(answer, 'error' in answer ? 409 : 200);
  }
  if (request.headers.get('origin') !== url.origin || request.headers.get('x-ipx') !== 'lookup')
    return error('forbidden', 403);
  if (type !== 'application/json') return error('invalid_format', 415);
  const client = visitor(request.headers);
  if (!local && !client) return error('unknown_client', 503);
  const { success } = await env.QUERIES.limit({ key: 'ipx:' + (client?.ip ?? 'local') });
  if (!success) return error('rate_limited', 429);
  const data = await body(request, 256);
  if (!data || Object.keys(data).some((k) => k !== 'ip') || ('ip' in data && typeof data.ip !== 'string'))
    return error('bad_request');
  const self = !('ip' in data);
  const target = self ? client : parseAddress(data.ip.trim());
  if (!target) return error(self ? 'unknown_client' : 'invalid_ip', self ? 503 : 400);
  return json(await lookup(env.DB, target, self));
}
export default {
  async fetch(req: Request, env: Env) {
    try {
      return await handle(req, env);
    } catch {
      return error('unavailable', 503);
    }
  },
};
