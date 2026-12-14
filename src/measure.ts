import { dnsId, dnsZone, echoURL, probes, speedOrigin, websites } from '../shared/targets.ts';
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

export async function webRTC(signal: AbortSignal) {
  const peer = new RTCPeerConnection({
    iceServers: [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }],
  });
  const visible = new Set<string>();
  let privateCount = 0;
  let masked = false;
  try {
    const gathering = new Promise<void>((resolve) => {
      peer.onicecandidate = ({ candidate }) => {
        if (!candidate) {
          resolve();
          return;
        }
        const value = candidate.address || candidate.candidate.split(' ')[4] || '';
        const ip = parseAddress(value);
        if (ip) visible.add(ip.ip);
        else if (value.endsWith('.local')) masked = true;
        else if (value && candidate.type === 'host') privateCount++;
      };
      signal.addEventListener('abort', () => resolve(), { once: true });
    });
    peer.createDataChannel('openip');
    await peer.setLocalDescription(await peer.createOffer());
    await Promise.race([gathering, pause(6000)]);
    signal.throwIfAborted();
    return { ips: [...visible], privateCount, masked };
  } finally {
    peer.onicecandidate = null;
    peer.close();
  }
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

export function timing(samples: number[]) {
  if (!samples.length) return { latency: null, jitter: null };
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const differences = samples.slice(1).map((x, i) => Math.abs(x - samples[i]));
  return {
    latency: Math.round((sorted[mid] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2),
    jitter: differences.length
      ? Math.round(differences.reduce((a, b) => a + b, 0) / differences.length)
      : null,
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

async function bandwidth(sizes: number[], up: boolean, signal: AbortSignal) {
  // Preserve a short sample if a longer transfer cannot finish on this connection.
  let rate: number | null = null;
  for (const bytes of sizes) {
    try {
      const ms = await transfer(bytes, up, signal);
      rate = Math.round(((bytes * 8) / (ms * 1000)) * 10) / 10;
      if (ms > 2400) break;
    } catch {
      signal.throwIfAborted();
      break;
    }
  }
  return rate;
}

// Count round trips of unique, unreliable QUIC datagrams, never HTTP failures.
export async function packetLoss(signal: AbortSignal) {
  if (typeof WebTransport === 'undefined') return null;
  const wt = new WebTransport(echoURL);
  void wt.closed.catch(() => {});
  const timeout = deadline(signal, 7500);
  const expired = new Promise<never>((_, reject) => {
    if (timeout.aborted) reject(timeout.reason);
    else timeout.addEventListener('abort', () => reject(timeout.reason), { once: true });
  });
  async function echo() {
    await wt.ready;
    const reader = wt.datagrams.readable.getReader();
    const writer = wt.datagrams.writable.getWriter();
    const received = new Set<number>();
    const total = 20;
    const listen = (async () => {
      try {
        while (received.size < total) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value?.length === 2 && value[0] === 88 && value[1] < total) received.add(value[1]);
        }
      } catch {
        /* Closing a transport interrupts an outstanding read. */
      }
    })();
    for (let i = 0; i < total; i++) {
      timeout.throwIfAborted();
      await writer.write(Uint8Array.of(88, i));
      await pause(45);
    }
    await Promise.race([pause(1600), listen]);
    timeout.throwIfAborted();
    if (!received.size) return null;
    return { sent: total, received: received.size, percent: Math.round(100 * (1 - received.size / total)) };
  }
  try {
    return await Promise.race([echo(), expired]);
  } finally {
    wt.close();
  }
}

export async function speed(signal: AbortSignal) {
  const samples: number[] = [];
  for (let i = 0; i < 8; i++) {
    try {
      const ms = await transfer(0, false, signal);
      if (i > 0) samples.push(ms);
    } catch {
      signal.throwIfAborted();
    }
  }
  const download = await bandwidth([500_000, 4_500_000], false, signal);
  const upload = await bandwidth([250_000, 1_750_000], true, signal);
  const loss = await packetLoss(signal).catch(() => null);
  signal.throwIfAborted();
  return { ...timing(samples), samples: samples.length, download, upload, loss };
}

export const measurements = { exits, resolvers, webRTC, connectivity, speed };
export type TestName = keyof typeof measurements;
export type Measurements = { [K in TestName]?: Awaited<ReturnType<(typeof measurements)[K]>> };
