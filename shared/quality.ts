// Only documented resolver endpoints, never an entire ASN. See README for the sources.
const resolvers = new Map<string, string>();
for (const [name, ...addresses] of [
  ['Google Public DNS', '8.8.8.8', '8.8.4.4', '2001:4860:4860::8888', '2001:4860:4860::8844'],
  ['Cloudflare', '1.1.1.1', '1.0.0.1', '2606:4700:4700::1111', '2606:4700:4700::1001'],
  ['Quad9', '9.9.9.9', '149.112.112.112', '2620:fe::fe', '2620:fe::9'],
])
  for (const address of addresses) resolvers.set(address, name);

export function classify(
  ip: string,
  kind: string | undefined,
  dc: boolean,
  vpn: boolean,
  cdn: boolean,
) {
  const resolver = resolvers.get(ip);
  if (resolver) return { type: 'anycast', resolver };
  if (vpn || kind === 'vpn') return { type: 'vpn' };
  if (cdn) return { type: 'cdn' };
  if (dc) return { type: 'hosting' };
  return { type: kind || 'unknown' };
}

const usable = (s?: string) =>
  s && /^[A-Z]{2}$/.test(s) && !['EU', 'AP', 'ZZ', 'XX'].includes(s) ? s : null;
export function compareCountries(dbip?: string, sapics?: string, registered?: string) {
  const primary = usable(dbip),
    secondary = usable(sapics),
    registry = usable(registered);
  return {
    primary,
    secondary,
    registry,
    disagreement: primary && secondary ? primary !== secondary : null,
    crossRegion: primary && registry ? primary !== registry : null,
  };
}

export function quality(
  lists: { hits: number; neighbors: number; evidence: number; nearby: number; score: number },
  category: ReturnType<typeof classify>,
  geo: ReturnType<typeof compareCountries>,
) {
  const shared = ['cdn', 'anycast'].includes(category.type);
  // The network category is mutually exclusive. A CDN edge has no unique physical location.
  const networkPenalty =
    category.type === 'vpn'
      ? 20
      : shared || category.type === 'hosting'
        ? 15
        : category.type === 'enterprise_gateway'
          ? 4
          : 0;
  const registrationPenalty = !shared && geo.crossRegion ? 5 : 0;
  const locationPenalty = !shared && geo.disagreement ? 4 : 0;
  return {
    ...lists,
    version: 2,
    listScore: lists.score,
    networkPenalty,
    registrationPenalty,
    locationPenalty,
    score: Math.max(0, lists.score - networkPenalty - registrationPenalty - locationPenalty),
  };
}

export function withLiveEvidence(base: number, positive: number) {
  const deduction = positive * 12;
  const ceiling = positive >= 2 ? 40 : positive === 1 ? 65 : 100;
  return { deduction, ceiling, score: Math.max(0, Math.min(ceiling, base - deduction)) };
}
