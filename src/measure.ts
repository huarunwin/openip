import {
  dnsId,
  dnsZone,
  echoURL,
  probes,
  speedOrigin,
  stunSources,
  websites,
} from '../shared/targets.ts';
import ipaddr from 'ipaddr.js';
import { parseAddress } from '../worker/query.ts';
import type { Resolver } from '../worker/dns.ts';
import { cleanRequest, post } from './client.ts';

export const deadline = (signal: AbortSignal, ms: number) =>
  AbortSignal.any([signal, AbortSignal.timeout(ms)]);
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function exits(signal: AbortSignal) {
  return Promise.all(
    probes.map(async ([source, v, url]) => {
      try {
        const response = await fetch(url, { ...cleanRequest, signal: deadline(signal, 5500) });
        const addr = parseAddress((await response.text()).trim());
        if (response.ok && addr?.v === v) return { source, v, ip: addr.ip };
      } catch {
        signal.throwIfAborted();
      }
      return { source, v, ip: null };
    }),
  );
}

export function sameFamily(ip: string, addresses: string[]) {
  const found = parseAddress(ip);
  if (!found) return null;
  const matches = addresses.map(parseAddress).filter((a) => a?.v === found.v);
  return matches.length ? matches.some((a) => a?.key === found.key) : null;
}

export async function resolvers(signal: AbortSignal) {
  const { id } = await post<{ id: string }>('dns', { action: 'start' }, deadline(signal, 9000));
  if (!dnsId.test(id)) throw new Error('Invalid test');
  // The authoritative server observes DNS, even when the subsequent HTTPS request fails.
  const hosts = ['a', 'q'].flatMap((kind) =>
    Array.from({ length: 6 }, (_, i) => id + '-' + kind + '0' + (i + 1) + '.' + dnsZone),
  );
  await Promise.allSettled(
    hosts.map((host) =>
      fetch('https://' + host + '/', {
        ...cleanRequest,
        mode: 'no-cors',
        redirect: 'follow',
        signal: deadline(signal, 3500),
      }),
    ),
  );
  type Observation = { resolvers: Resolver[]; lookups: number; truncated: boolean };
  async function read() {
    await pause(950);
    return post<Observation>('dns', { action: 'result', id }, deadline(signal, 9000));
  }
  signal.throwIfAborted();
  const first = await read();
  return first.lookups < hosts.length ? read() : first;
}

async function collectIce(url: string, signal: AbortSignal, observe: (c: RTCIceCandidate) => void) {
  const peer = new RTCPeerConnection({ iceServers: [{ urls: url }] });
  const until = deadline(signal, 6500);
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

// A separate peer for each server keeps candidates attributable to their source.
export async function webRTC(signal: AbortSignal) {
  signal.throwIfAborted();
  const visible = new Set<string>(),
    local = new Set<string>();
  let masked = false;
  const sources = await Promise.all(
    stunSources.map(async ([name, url]) => {
      const reflected = new Set<string>();
      try {
        await collectIce(url, signal, (candidate) => {
          const value = candidate.address || candidate.candidate?.split(' ')[4] || '';
          const ip = parseAddress(value);
          if (ip) {
            visible.add(ip.ip);
            // Even a public host candidate does not prove the STUN server responded.
            if (candidate.type === 'srflx') reflected.add(ip.ip);
          } else if (/\.local\.?$/i.test(value)) masked = true;
          else if (candidate.type === 'host' && ipaddr.isValid(value)) {
            const a = ipaddr.process(value);
            if (['linkLocal', 'private', 'uniqueLocal', 'carrierGradeNat'].includes(a.range()))
              local.add(a.toString());
          }
        });
      } catch {
        // Disabled or unavailable peers leave the other sources intact.
      }
      return { name, ips: [...reflected] };
    }),
  );
  signal.throwIfAborted();
  return { ips: [...visible], privateCount: local.size, masked, sources };
}

export async function connectivity(signal: AbortSignal) {
  return Promise.all(
    websites.map(async ([name, url]) => {
      const start = performance.now();
      try {
        const response = await fetch(url, {
          ...cleanRequest,
          mode: 'no-cors',
          redirect: 'follow',
          signal: deadline(signal, 6000),
        });
        if (response.type === 'opaque' || response.ok)
          return { name, ms: Math.round(performance.now() - start) };
      } catch {
        signal.throwIfAborted();
      }
      return { name, ms: null };
    }),
  );
}

function median(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const n = sorted.length;
  return (sorted[Math.floor(n / 2)] + sorted[Math.floor((n - 1) / 2)]) / 2;
}

export function timing(samples: number[]) {
  const differences = samples.slice(1).map((x, i) => Math.abs(x - samples[i]));
  return {
    latency: samples.length ? Math.round(median(samples)) : null,
    jitter: differences.length ? Math.round(median(differences)) : null,
  };
}

async function transfer(bytes: number, up: boolean, signal: AbortSignal) {
  const body = up ? new Uint8Array(bytes) : undefined;
  const path = up ? '/__up' : '/__down?bytes=' + bytes;
  const start = performance.now();
  const response = await fetch(speedOrigin + path, {
    ...cleanRequest,
    method: up ? 'POST' : 'GET',
    body,
    signal: deadline(signal, bytes ? 12000 : 2200),
  });
  if (!response.ok) throw new Error('Transfer failed');
  const result = await response.arrayBuffer();
  if (!up && result.byteLength !== bytes) throw new Error('Incomplete transfer');
  return Math.max(0.1, performance.now() - start);
}

export type SpeedPhase = 'latency' | 'download' | 'upload' | 'loss';
export type Progress = (phase: SpeedPhase, round: number) => void;
async function bandwidth(bytes: number, up: boolean, signal: AbortSignal, progress?: Progress) {
  const rates: number[] = [];
  for (let i = 1; i <= 4; i++) {
    progress?.(up ? 'upload' : 'download', i);
    try {
      const ms = await transfer(bytes, up, signal);
      rates.push((bytes * 8) / (ms * 1000));
      if (ms > 4000 && rates.length >= 2) break;
    } catch {
      signal.throwIfAborted();
      if (i >= 2) break;
    }
  }
  const n = rates.length;
  const rounded = (r: number) => Math.round(r * 10) / 10;
  return {
    samples: n,
    bytes: bytes * n,
    min: n ? rounded(Math.min(...rates)) : null,
    max: n ? rounded(Math.max(...rates)) : null,
    median: n ? rounded(median(rates)) : null,
  };
}

// First establish a working echo path. Neither handshake errors nor HTTP
// failures are datagram loss. Ignore duplicates, warm-up traffic and unsent ids.
export async function packetLoss(signal: AbortSignal) {
  signal.throwIfAborted();
  if (typeof WebTransport === 'undefined') return null;
  const wt = new WebTransport(echoURL);
  void wt.closed.catch(() => {});
  const timeout = deadline(signal, 9500);
  const expired = new Promise<never>((_, reject) => {
    if (timeout.aborted) reject(timeout.reason);
    else timeout.addEventListener('abort', () => reject(timeout.reason), { once: true });
  });
  async function echo() {
    await wt.ready;
    timeout.throwIfAborted();
    const reader = wt.datagrams.readable.getReader();
    const writer = wt.datagrams.writable.getWriter();
    const received = new Set<number>();
    const total = 20;
    let sent = 0,
      ready = false,
      ended = false,
      failed = false;
    const listen = (async () => {
      try {
        while (received.size < total) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value?.length !== 2 || value[0] !== 88) continue;
          if (value[1] === 255) ready = true;
          else if (ready && value[1] < sent) received.add(value[1]);
        }
      } catch {
        failed = true;
      } finally {
        ended = true;
      }
    })();
    for (let round = 0; round < 2 && !ready && !ended; round++) {
      timeout.throwIfAborted();
      await writer.write(Uint8Array.of(88, 255));
      for (let i = 0; i < 15 && !ready && !ended; i++) await pause(50);
    }
    if (!ready || ended) return null;
    for (let i = 0; i < total; i++) {
      timeout.throwIfAborted();
      if (ended) return null;
      sent++;
      await writer.write(Uint8Array.of(88, i));
      await pause(45);
    }
    await Promise.race([pause(1800), listen]);
    timeout.throwIfAborted();
    if (failed || !received.size) return null;
    return {
      sent,
      received: received.size,
      percent: Math.round(((sent - received.size) * 100) / sent),
    };
  }
  try {
    return await Promise.race([echo(), expired]);
  } finally {
    wt.close();
  }
}

export async function speed(signal: AbortSignal, progress?: Progress) {
  const samples: number[] = [];
  for (let i = 0; i < 8; i++) {
    signal.throwIfAborted();
    progress?.('latency', i);
    try {
      const ms = await transfer(0, false, signal);
      if (i > 0) samples.push(ms);
    } catch {
      signal.throwIfAborted();
    }
  }
  const down = await bandwidth(1_250_000, false, signal, progress);
  const up = await bandwidth(500_000, true, signal, progress);
  progress?.('loss', 1);
  const loss = await packetLoss(signal).catch(() => null);
  signal.throwIfAborted();
  return {
    ...timing(samples),
    samples: samples.length,
    download: down.median,
    upload: up.median,
    down,
    up,
    loss,
    transport: typeof WebTransport !== 'undefined',
  };
}

export const measurements = { exits, resolvers, webRTC, connectivity, speed };
export type TestName = keyof typeof measurements;
export const privacyTests = ['exits', 'resolvers', 'webRTC'] as const;
export type Measurements = { [K in TestName]?: Awaited<ReturnType<(typeof measurements)[K]>> } & {
  // A single retest invalidates any previous combined score.
  privacyRun?: 'combined' | (typeof privacyTests)[number];
};
