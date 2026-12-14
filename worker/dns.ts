import { dnsId } from '../shared/targets.ts';
import { parseAddress } from './query.ts';

export type Resolver = { ip: string; country: string; org: string; asn: string };
const text = (v: unknown) => (typeof v === 'string' ? v.slice(0, 100) : '');

// Only the browser resolves the one-time hostnames. The API caller is a Worker,
// so the upstream client location and the provider's verdict do not apply.
export async function dnsSession(data: Record<string, unknown>, send: typeof fetch = fetch) {
  const start = data.action === 'start' && Object.keys(data).length === 1;
  const result =
    data.action === 'result' &&
    Object.keys(data).length === 2 &&
    typeof data.id === 'string' &&
    dnsId.test(data.id);
  if (!start && !result) return null;
  const r = await send('https://dnsleak.dev/api/' + (start ? 'new' : 'result/' + data.id), {
    headers: { Accept: 'application/json' },
    redirect: 'manual',
    signal: AbortSignal.timeout(7500),
  });
  if (!r.ok) throw new Error('DNS measurement service unavailable');
  const row = (await r.json()) as Record<string, unknown>;
  if (typeof row.testId !== 'string' || !dnsId.test(row.testId)) throw new Error('Invalid DNS session');
  if (start) return { id: row.testId };
  if (row.testId !== data.id || !Array.isArray(row.resolvers)) throw new Error('Invalid DNS result');
  const resolvers: Resolver[] = [];
  for (const entry of row.resolvers) {
    if (!entry || entry.role === 'observer' || typeof entry.ip !== 'string') continue;
    const ip = parseAddress(entry.ip)?.ip;
    if (!ip || resolvers.some((x) => x.ip === ip)) continue;
    const country = text(entry.countryCode).toUpperCase();
    resolvers.push({
      ip,
      country: /^[A-Z]{2}$/.test(country) ? country : '',
      org: text(entry.org),
      asn: String(entry.asn ?? '')
        .replace(/^AS/i, '')
        .replace(/\D/g, '')
        .slice(0, 10),
    });
    if (resolvers.length === 50) break;
  }
  return {
    resolvers,
    lookups: Number.isInteger(row.lookups) ? Number(row.lookups) : 0,
    truncated: !!row.truncated || resolvers.length === 50,
  };
}
