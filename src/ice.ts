import ipaddr from 'ipaddr.js';
import { stunSources } from '../shared/targets.ts';
import { parseAddress } from '../worker/query.ts';

type Candidate = RTCIceCandidate & { url?: string };

function provider(c: Candidate) {
  const server = c.url?.toLowerCase().replace(/\?transport=udp$/, '');
  return stunSources.find(([, url]) => server === url || server === url.replace(/:3478$/, ''))?.[0];
}

// Call only on candidates collected by a single ICE transport, never across peers.
// A hidden base port, another interface or duplicate STUN response cannot establish a mapping type.
export function mapping(candidates: Candidate[]): {
  behavior: 'varies' | 'stable' | 'unknown';
  multiple: boolean;
} {
  const bases = new Map<string, Map<string, Set<string>>>();
  const publicIPs = new Set<string>();
  for (const c of candidates) {
    if (c.type !== 'srflx' || c.protocol !== 'udp') continue;
    const ip = parseAddress(c.address || '');
    if (!ip) continue;
    publicIPs.add(ip.ip);
    const name = provider(c);
    if (
      !name ||
      !c.component ||
      !c.relatedAddress ||
      !c.relatedPort ||
      !c.port ||
      !ipaddr.isValid(c.relatedAddress)
    )
      continue;
    const base = ipaddr.process(c.relatedAddress);
    if (base.range() === 'unspecified' || base.toByteArray().length !== (ip.v === 4 ? 4 : 16)) continue;
    const key = [c.component, base.toString(), c.relatedPort].join('/');
    const servers = bases.get(key) ?? new Map<string, Set<string>>();
    const observed = servers.get(name) ?? new Set<string>();
    observed.add(ip.ip + '/' + c.port);
    servers.set(name, observed);
    bases.set(key, servers);
  }
  let stable = false,
    varies = false;
  for (const servers of bases.values()) {
    const endpoints = [...servers.values()].filter((s) => s.size === 1).flatMap((s) => [...s]);
    if (endpoints.length < 2) continue;
    if (new Set(endpoints).size > 1) varies = true;
    else stable = true;
  }
  return {
    behavior: varies ? 'varies' : stable ? 'stable' : 'unknown',
    multiple: publicIPs.size > 1,
  };
}

async function collect(urls: string[], signal: AbortSignal, observe: (c: Candidate) => void) {
  const peer = new RTCPeerConnection({ iceServers: urls.map((urls) => ({ urls })) });
  const until = AbortSignal.any([signal, AbortSignal.timeout(6500)]);
  try {
    peer.createDataChannel('openip');
    await new Promise<void>((resolve) => {
      const finish = () => {
        until.removeEventListener('abort', finish);
        resolve();
      };
      peer.onicecandidate = ({ candidate }) => (candidate ? observe(candidate) : finish());
      until.addEventListener('abort', finish, { once: true });
      Promise.resolve(peer.createOffer())
        .then((offer) => {
          if (!until.aborted) return peer.setLocalDescription(offer);
        })
        .catch(finish);
    });
  } finally {
    peer.onicecandidate = null;
    peer.close();
  }
}

export async function webRTC(signal: AbortSignal) {
  signal.throwIfAborted();
  const visible = new Set<string>(),
    local = new Set<string>(),
    joint = new Set<string>();
  const reflected = new Map(stunSources.map(([name]) => [name, new Set<string>()]));
  const candidates: Candidate[] = [];
  let masked = false;
  function observe(c: Candidate, source?: ReturnType<typeof provider>) {
    const value = c.address || c.candidate?.split(' ')[4] || '';
    const ip = parseAddress(value);
    if (ip) {
      visible.add(ip.ip);
      if (c.type === 'srflx') {
        if (source) reflected.get(source)?.add(ip.ip);
        else joint.add(ip.ip);
      }
    } else if (/\.local\.?$/i.test(value)) masked = true;
    else if (c.type === 'host' && ipaddr.isValid(value)) {
      const a = ipaddr.process(value);
      if (['linkLocal', 'private', 'uniqueLocal', 'carrierGradeNat'].includes(a.range()))
        local.add(a.toString());
    }
  }
  // Separate peers allow attribution even in browsers that omit candidate.url.
  // A shared peer provides the only comparable UDP base for mapping observations.
  await Promise.allSettled([
    ...stunSources.map(([name, url]) => collect([url], signal, (c) => observe(c, name))),
    collect(
      stunSources.map(([, url]) => url),
      signal,
      (c) => {
        if (c.type === 'srflx') candidates.push(c);
        observe(c, provider(c));
      },
    ),
  ]);
  signal.throwIfAborted();
  const sources = [...reflected].map(([name, set]) => ({ name, ips: [...set] }));
  return {
    ips: [...visible],
    privateCount: local.size,
    masked,
    sources,
    joint: [...joint],
    nat: mapping(candidates),
  };
}
