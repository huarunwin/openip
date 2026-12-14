import ipaddr from 'ipaddr.js';
import maxAgeDays from '../shared/max-age-days.json' with { type: 'json' };

import { classify, quality, compareCountries } from '../shared/quality.ts';

const required = ['geo', 'asn', 'reg', 'risk'] as const;
export const types = [...required, 'country'] as const;
export type Family = (typeof types)[number];
// Publication dates refer to midnight UTC. Accept a one-day clock skew upstream.
export function expired(family: Family, date: string, now = Date.now()) {
  const start = Date.parse(date);
  if (!Number.isFinite(start) || new Date(start).toISOString().slice(0, 10) !== date) return true;
  const age = now - start;
  return age < -86_400_000 || age >= maxAgeDays[family] * 86_400_000;
}

type Bounds = [string, string | null];
type Row = [...Bounds, ...unknown[]];
type Geo = [...Bounds, string, string, string, number, number];
type Network = [...Bounds, number | null, string, string, string | null, number, number, number];
type Registry = [...Bounds, string, string];
type Risk = [...Bounds, Record<string, number>];

export function parseAddress(input: string) {
  if (!input || input.length > 45 || !/^[\da-f:.]+$/i.test(input)) return null;
  if (input.includes('.') && !ipaddr.IPv4.isValidFourPartDecimal(input.split(':').at(-1)!)) return null;
  if (!input.includes(':') && !input.includes('.')) return null;
  try {
    const addr = ipaddr.process(input);
    if (addr.range() !== 'unicast') return null;
    const bytes = addr.toByteArray();
    const v = bytes.length === 4 ? 4 : 6;
    if (v === 6 && (bytes[0] & 224) !== 32) return null;
    const key = String(v) + bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
    return { ip: addr.toString(), key, v, last: bytes.at(-1)! };
  } catch {
    return null;
  }
}

export function visitor(headers: Headers) {
  const ip = headers.get('CF-Connecting-IP') || '';
  if (/^(24\d|25[0-5])\./.test(ip) && ipaddr.IPv4.isValidFourPartDecimal(ip)) {
    const v6 = parseAddress(headers.get('CF-Connecting-IPv6') || '');
    return v6?.v === 6 ? v6 : null;
  }
  return parseAddress(ip);
}

// Each candidate is the last page starting at or before the key. Missing space stays unknown.
export function locate(rows: Row[], key: string) {
  let l = 0,
    r = rows.length;
  while (l < r) {
    const mid = (l + r) >>> 1;
    if (rows[mid][0] <= key) l = mid + 1;
    else r = mid;
  }
  const row = rows[l - 1];
  return row && (row[1] === null || row[1] >= key) && row[0][0] === key[0] ? row : null;
}

export async function decode(payload: string): Promise<Row[]> {
  const s = atob(payload);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  const stream = new Response(bytes).body!.pipeThrough(new DecompressionStream('gzip'));
  return (await new Response(stream).json()) as Row[];
}

export const lookupSql = `SELECT d.family,d.published,d.records,d.version,
 (SELECT p.payload FROM pages p WHERE p.family=d.family AND p.slot=d.slot
    AND p.start >= ?1 AND p.start <= ?2 ORDER BY p.start DESC LIMIT 1) AS payload
 FROM datasets d WHERE d.records > 0 ORDER BY d.family`;

type Dataset = {
  family: Family;
  published: string;
  records: number;
  version: string;
  payload: string | null;
};
export function reputation(hits: number, neighbors: number) {
  const evidence = hits >= 5 ? 85 : hits >= 3 ? 65 : hits === 2 ? 40 : hits === 1 ? 20 : 0;
  const nearby = neighbors >= 64 ? 15 : neighbors >= 20 ? 8 : neighbors >= 5 ? 3 : 0;
  return { hits, neighbors, evidence, nearby, score: 100 - evidence - nearby };
}

export async function lookup(
  db: D1Database,
  address: NonNullable<ReturnType<typeof parseAddress>>,
  self: boolean,
) {
  const { ip, key, v, last } = address;
  const { results } = await db.prepare(lookupSql).bind(String(v), key).all<Dataset>();
  if (required.some((k) => !results.some((r) => r.family === k))) throw new Error('Missing datasets');
  const now = Date.now();
  type Version = { date: string; records: number; version: string; expired: boolean };
  const versions = {} as Record<(typeof required)[number], Version> & { country?: Version };
  const matches: Partial<Record<Family, Row | null>> = {};
  await Promise.all(
    results.map(async (item) => {
      const outdated = expired(item.family, item.published, now);
      versions[item.family] = {
        expired: outdated,
        date: item.published,
        records: item.records,
        version: item.version.slice(0, 10),
      };
      matches[item.family] = !outdated && item.payload ? locate(await decode(item.payload), key) : null;
    }),
  );
  const geo = matches.geo as Geo | null,
    net = matches.asn as Network | null;
  const reg = matches.reg as Registry | null,
    list = (matches.risk as Risk | null)?.[2] || {};
  const hits = list[String(last)] ?? 0;
  const neighbors = Object.keys(list).length - (hits > 0 ? 1 : 0);
  const stale = required.some((name) => versions[name].expired);
  const country = matches.country?.[2] as string | undefined;
  const geography = compareCountries(geo?.[2], country, reg?.[2]);
  const category = classify(ip, net?.[4], !!net?.[6], v === 4 && !!net?.[7], !!net?.[8]);
  const risk =
    v === 4 && !stale && (net?.[2] || hits > 0)
      ? quality(reputation(hits, neighbors), category, geography)
      : null;
  return {
    ip,
    v,
    self,
    versions,
    category,
    geography,
    location:
      geo && geo[2] !== 'ZZ'
        ? { country: geo[2], region: geo[3], city: geo[4], lat: geo[5], lon: geo[6] }
        : null,
    network: net
      ? {
          asn: net[2],
          org: net[3],
          kind: net[4],
          role: net[5],
          dc: !!net[6],
          vpn: !!net[7],
          cdn: !!net[8],
        }
      : null,
    registry: reg ? { country: reg[2], name: reg[3] } : null,
    risk,
    unavailable: risk ? null : v === 6 ? 'ipv6' : stale ? 'stale' : 'insufficient',
  };
}
export type Report = Awaited<ReturnType<typeof lookup>>;
