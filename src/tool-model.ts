import ipaddr from 'ipaddr.js';
import { parseAddress } from '../worker/query.ts';
import { cleanRequest, field, object } from './client.ts';

export function subnet(raw: string) {
  const parts = /^([\da-f:.]{2,45})\/(0|[1-9]\d{0,2})$/i.exec(raw.trim());
  if (!parts) return null;
  const [, host, mask] = parts;
  if (!host.includes(':') && !host.includes('.')) return null;
  if (host.includes('.') && !ipaddr.IPv4.isValidFourPartDecimal(host.split(':').at(-1)!)) return null;
  if (!ipaddr.isValid(host)) return null;
  const bytes = ipaddr.parse(host).toByteArray();
  const bits = 8 * bytes.length,
    prefix = Number(mask);
  if (prefix > bits) return null;
  const n = bytes.reduce((a, b) => (a << 8n) | BigInt(b), 0n);
  const size = 1n << BigInt(bits - prefix);
  const first = n - (n % size),
    last = first + size - 1n;
  const format = (value: bigint) =>
    ipaddr
      .fromByteArray(bytes.map((_, i) => Number((value >> BigInt(bits - 8 * (i + 1))) & 255n)))
      .toString();
  const ipv4 = bits === 32;
  const skip = ipv4 && prefix < 31 ? 1n : 0n;
  return {
    network: format(first) + '/' + prefix,
    mask: format((1n << BigInt(bits)) - size),
    size: size.toString(),
    first: format(first),
    last: format(last),
    v: ipv4 ? 4 : 6,
    broadcast: skip ? format(last) : null,
    usable: ipv4 ? (size - skip * 2n).toString() : null,
    start: format(first + skip),
    end: format(last - skip),
  };
}

export const batchLimit = 10;
export function batchAddresses(raw: string) {
  const items = new Map<string, boolean>();
  for (const token of raw.trim().split(/[\s,，;；]+/)) {
    if (!token) continue;
    const result = parseAddress(token);
    items.set(result?.ip ?? token, !!result);
    if (items.size > batchLimit) return null;
  }
  return [...items].map(([ip, valid]) => ({ ip, valid }));
}

export function registrationTarget(raw: string) {
  const input = raw.trim();
  const ip = parseAddress(input);
  if (ip)
    return {
      kind: 'ip',
      query: ip.ip,
      rdap: 'https://rdap.arin.net/registry/ip/' + encodeURIComponent(ip.ip),
    } as const;
  const numeric = /^(?:AS)?([1-9]\d{0,9})$/i.exec(input)?.[1];
  if (numeric && Number(numeric) <= 4294967295)
    return {
      kind: 'asn',
      query: 'AS' + numeric,
      rdap: 'https://rdap.arin.net/registry/autnum/' + numeric,
    } as const;
  if (input.length > 253 || !input.includes('.') || !/^[\p{L}\p{N}\p{M}.-]+$/u.test(input)) return null;
  try {
    const name = new URL('https://' + input).hostname.toLowerCase().replace(/\.$/, '');
    const parts = name.split('.'),
      tld = parts.at(-1)!;
    if (
      name.length > 253 ||
      parts.length < 2 ||
      !/^(?:[a-z]{2,63}|xn--[a-z0-9-]+)$/.test(tld) ||
      parts.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
    )
      return null;
    const base =
      tld === 'com' || tld === 'net' ? 'https://rdap.verisign.com/' + tld + '/v1/' : 'https://rdap.org/';
    return { kind: 'domain', query: name, rdap: base + 'domain/' + name } as const;
  } catch {
    return null;
  }
}
export type Target = NonNullable<ReturnType<typeof registrationTarget>>;
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export function registrationFields(raw: unknown, target: Target) {
  const record = object(raw);
  if (record.objectClassName !== { ip: 'ip network', asn: 'autnum', domain: 'domain' }[target.kind])
    throw new Error('Wrong record');
  const domain = target.kind === 'domain';
  if (target.kind === 'ip') {
    const start = field(record.startAddress),
      end = field(record.endAddress);
    const key = (ip: string) =>
      ipaddr
        .parse(ip)
        .toByteArray()
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('');
    const low = key(start),
      high = key(end),
      query = key(target.query);
    if (low.length !== query.length || high.length !== query.length || query < low || query > high)
      throw new Error('Unexpected address range');
  }
  if (domain && field(record.ldhName).toLowerCase() !== target.query) throw new Error('Unexpected domain');
  if (
    target.kind === 'asn' &&
    record.startAutnum !== undefined &&
    !(
      Number(record.startAutnum) <= Number(target.query.slice(2)) &&
      Number(record.endAutnum ?? record.startAutnum) >= Number(target.query.slice(2))
    )
  )
    throw new Error('Unexpected ASN');
  const entity = asArray(record.entities)
    .map(object)
    .find((r) => asArray(r.roles).includes(domain ? 'registrar' : 'registrant'));
  const name = asArray(asArray(entity?.vcardArray)[1])
    .map(asArray)
    .find((row) => row[0] === 'fn');
  const when = (key: string) =>
    field(
      asArray(record.events)
        .map(object)
        .find((r) => r.eventAction === key)?.eventDate,
    ).slice(0, 10);
  return {
    name: field(record.name || record.ldhName),
    handle: field(record.handle),
    holder: field(name?.[3]) || field(entity?.handle),
    country: field(record.country).toUpperCase(),
    range: [field(record.startAddress), field(record.endAddress)].filter(Boolean).join(' – '),
    status: asArray(record.status).map(field).filter(Boolean).slice(0, 8).join(' · '),
    registered: when('registration'),
    updated: when('last changed'),
    expires: when('expiration'),
    servers: asArray(record.nameservers)
      .map((v) => field(object(v).ldhName))
      .filter(Boolean)
      .slice(0, 12)
      .join(' · '),
  };
}

async function get(url: string, signal: AbortSignal) {
  const r = await fetch(url, {
    ...cleanRequest,
    redirect: 'follow',
    signal: AbortSignal.any([signal, AbortSignal.timeout(9500)]),
  });
  if (!r.ok) throw new Error('Lookup unavailable');
  return { json: await r.json(), host: new URL(r.url).hostname };
}

export async function registryLookup(target: Target, signal: AbortSignal) {
  const [rdap, overview] = await Promise.allSettled([
    get(target.rdap, signal).then(({ json, host }) => ({ ...registrationFields(json, target), host })),
    target.kind === 'asn'
      ? get('https://stat.ripe.net/data/as-overview/data.json?resource=' + target.query, signal).then(
          ({ json }) => {
            const data = object(object(json).data);
            if (String(data.resource) !== target.query.slice(2)) throw new Error('Wrong AS');
            return {
              holder: field(data.holder),
              announced: typeof data.announced === 'boolean' ? data.announced : null,
              block: field(object(data.block).resource),
              description: field(object(data.block).desc),
            };
          },
        )
      : null,
  ]);
  signal.throwIfAborted();
  return {
    rdap: rdap.status === 'fulfilled' ? rdap.value : null,
    overview: overview.status === 'fulfilled' ? overview.value : null,
  };
}
