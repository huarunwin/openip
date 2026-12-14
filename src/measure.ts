import { dnsId, dnsZone, echoURL, probes, speedOrigin, websites } from '../shared/targets.ts';
import { webRTC } from './ice.ts';
import { parseAddress } from '../worker/query.ts';
import type { Resolver } from '../worker/dns.ts';
import { cleanRequest, post } from './client.ts';

export { webRTC };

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

export type ProbeError = 'timeout' | 'network' | 'http';
async function probe(
  url: string,
  signal: AbortSignal,
): Promise<{ ms: number | null; error: ProbeError | null }> {
  signal.throwIfAborted();
  const until = deadline(signal, 4200);
  const start = performance.now();
  try {
    const response = await fetch(url, {
      ...cleanRequest,
      mode: 'no-cors',
      redirect: 'follow',
      signal: until,
    });
    if (response.type === 'opaque' || response.ok)
      return { ms: Math.round(performance.now() - start), error: null };
    return { ms: null, error: 'http' };
  } catch {
    signal.throwIfAborted();
    return { ms: null, error: until.aborted ? 'timeout' : 'network' };
  }
}

export async function connectivity(signal: AbortSignal) {
  return Promise.all(
    websites.map(async ([name, url, fallback]) => {
      const first = await probe(url, signal);
      if (!first.error) return { name, ...first, firstError: null, fallback: false };
      await pause(200);
      const retry = await probe(fallback ?? url, signal);
      return { name, ...retry, firstError: first.error, fallback: !!fallback };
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

// Payload limits, in decimal bytes. The selected profile is held only in this tab.
export const speedPlans = {
  light: { download: 1_250_000, upload: 500_000 },
  equal: { download: 1_000_000, upload: 1_000_000 },
  large: { download: 4_000_000, upload: 2_000_000 },
} as const;
export type SpeedPlan = keyof typeof speedPlans;
export const speedMB = (plan: SpeedPlan) =>
  (4 * (speedPlans[plan].download + speedPlans[plan].upload)) / 1_000_000;
export type SpeedPhase = 'latency' | 'download' | 'upload' | 'loss';
export type Progress = (phase: SpeedPhase, round: number) => void;
async function bandwidth(bytes: number, up: boolean, signal: AbortSignal, progress?: Progress) {
  const rates: number[] = [];
  for (let i = 1; i <= 4; i++) {
    signal.throwIfAborted();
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

export async function speed(signal: AbortSignal, progress?: Progress, plan: SpeedPlan = 'light') {
  const { download, upload } = speedPlans[plan];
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
  const down = await bandwidth(download, false, signal, progress);
  const up = await bandwidth(upload, true, signal, progress);
  progress?.('loss', 1);
  const loss = await packetLoss(signal).catch(() => null);
  signal.throwIfAborted();
  return {
    ...timing(samples),
    plan,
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
