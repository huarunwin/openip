import type { Report } from '../worker/query.ts';
import { sameFamily, type Measurements } from './measure.ts';

// Prefer ASN. Labels may vary for resolvers in the same network.
export function resolverNetworks(rows: NonNullable<Measurements['resolvers']>['resolvers']) {
  type Network = { asn: string; org: string; count: number; regions: Set<string> };
  const groups = new Map<string, Network>();
  for (const row of rows) {
    const org = row.org?.trim() ?? '';
    const asn = row.asn || '';
    const key = asn ? 'as:' + asn : 'org:' + org.toLowerCase();
    const group = groups.get(key) ?? { asn, org, count: 0, regions: new Set<string>() };
    group.org ||= org;
    group.count++;
    if (knownCountry(row.country)) group.regions.add(row.country);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}
function knownCountry(code: string) {
  return !!code && /^[A-Z]{2}$/.test(code) && !['ZZ', 'XX', 'EU', 'AP'].includes(code);
}

type Baseline = Pick<Report, 'ip' | 'self' | 'geography'>;
export function candidateRoute(ip: string, own: string | undefined, exits: Measurements['exits']) {
  const page = sameFamily(ip, own ? [own] : []);
  if (page) return 'page';
  const probes = sameFamily(
    ip,
    (exits ?? []).flatMap((x) => (x.ip ? [x.ip] : [])),
  );
  if (probes) return 'probe';
  if (probes === false) return 'extra';
  return page === false ? 'unverified' : 'unknown';
}

// This is a single-exit consistency heuristic, never a probability of being anonymous.
// Do not associate measurements with a requested address, even if the IP strings match.
export function privacy(own: Baseline | null, data: Measurements) {
  const round = own?.self === false ? undefined : data.privacyRun;
  const together = round === 'combined';
  const use = (key: 'exits' | 'resolvers' | 'webRTC') => together || round === key;
  const baseline = own?.self ? own : null;
  const exits = use('exits') ? data.exits : undefined;
  const dns = use('resolvers') ? data.resolvers : undefined;
  const rtc = use('webRTC') ? data.webRTC : undefined;
  const page = baseline?.ip;
  const probes = (exits ?? []).flatMap((r) => (r.ip ? [r.ip] : []));
  const ips = page ? [page, ...probes] : probes;
  const split = ips.some((a) => ips.some((b) => sameFamily(a, [b]) === false));
  const independent = !!page && sameFamily(page, probes) !== null;
  const ipv6 = ips.some((ip) => ip.includes(':'));
  const regions = [baseline?.geography?.primary, baseline?.geography?.secondary].filter(Boolean);
  const located = dns?.resolvers.filter((r) => knownCountry(r.country)) ?? [];
  const different = (country: string) =>
    !!regions.length && knownCountry(country) && !regions.includes(country);
  const offRegion = located.filter((r) => different(r.country)).length;
  const publicRoutes = rtc?.ips.map((ip) => candidateRoute(ip, page, exits)) ?? [];
  const extra = publicRoutes.includes('extra');
  const local = (rtc?.privateCount ?? 0) > 0;
  const unknownRTC =
    !publicRoutes.length || publicRoutes.some((r) => r === 'unknown' || r === 'unverified');
  const missing = {
    exits: !independent,
    dns:
      !dns ||
      dns.lookups < 12 ||
      !regions.length ||
      !located.length ||
      (!offRegion && (dns.truncated || located.length !== dns.resolvers.length)),
    rtc: unknownRTC || !rtc?.sources?.some((r) => r.ips.length > 0),
  };
  const ready = !!baseline && together && !Object.values(missing).some(Boolean);
  const deductions = {
    extra: extra ? 50 : 0,
    local: local ? 20 : 0,
    split: split ? 15 : 0,
    dns: offRegion ? 15 : 0,
  };
  const score = ready ? 100 - Object.values(deductions).reduce((a, b) => a + b, 0) : null;
  const status = !round
    ? 'idle'
    : extra || local
      ? 'exposed'
      : !ready
        ? 'unknown'
        : offRegion
          ? 'dns'
          : split
            ? 'split'
            : 'clear';
  return {
    score,
    status,
    missing,
    deductions,
    independent,
    split,
    ipv6,
    extra,
    local,
    offRegion,
    different,
    publicRoutes,
    together,
  };
}
export type Privacy = ReturnType<typeof privacy>;
