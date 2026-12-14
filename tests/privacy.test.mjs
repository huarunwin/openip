import test from 'node:test';
import assert from 'node:assert/strict';
import { candidateRoute, privacy, resolverNetworks } from '../src/privacy.ts';
import { speed, timing, webRTC, connectivity, speedMB } from '../src/measure.ts';
import { mapping } from '../src/ice.ts';
import { snapshot } from '../src/snapshot.ts';
import { stunSources } from '../shared/targets.ts';

const page = '8.8.8.8',
  other = '1.1.1.1',
  extra = '9.9.9.9',
  six = '2606:4700:4700::1111';
const own = { self: true, ip: page, geography: { primary: 'US', secondary: 'CA' } };
const exits = (...addresses) => addresses.map((ip) => ({ ip }));
const dns = (...regions) => ({
  resolvers: regions.map((country) => ({ country })),
  lookups: 12,
  truncated: false,
});
const rtc = (...ips) => ({ ips, sources: [{ name: 'test', ips }], privateCount: 0, masked: true });
const full = { privacyRun: 'combined', exits: exits(page), resolvers: dns('US'), webRTC: rtc(page) };
const check = (changes = {}) => privacy(own, { ...full, ...changes });

test('WebRTC compares only normalized public IPs in the same address family', () => {
  const probes = exits(null, other, six);
  assert.equal(candidateRoute(page, page, probes), 'page');
  assert.equal(candidateRoute(other, page, probes), 'probe');
  assert.equal(candidateRoute('2606:4700:4700:0:0:0:0:1111', page, probes), 'probe');
  assert.equal(candidateRoute('::ffff:1.1.1.1', page, probes), 'probe');
  assert.equal(candidateRoute(extra, page, probes), 'extra');
  assert.equal(candidateRoute(other, page, exits(null, six)), 'unverified');
  assert.equal(candidateRoute(six, page, exits(other)), 'unknown');
  assert.equal(candidateRoute('192.168.0.1', page, probes), 'unknown');
});

test('known split routes, masked hosts and either known country do not trigger a WebRTC alert', () => {
  const normal = check({ resolvers: dns('CA', 'US') });
  assert.equal(normal.score, 100);
  assert.equal(normal.status, 'clear');
  assert.equal(normal.ipv6, false);
  const known = check({ exits: exits(page, other, six), webRTC: rtc(other, six) });
  assert.equal(known.score, 85);
  assert.equal(known.status, 'split');
  assert.equal(known.extra, false);
  assert.equal(known.ipv6, true);
  const v6 = check({ exits: exits(page, six), webRTC: rtc('2001:4860:4860::8888') });
  assert.equal(v6.score, 50);
  assert.equal(v6.status, 'exposed');
  const remote = check({ resolvers: dns('GB', 'DE') });
  assert.equal(remote.status, 'dns');
  assert.equal(remote.score, 85);
});

test('each privacy deduction applies once and leaves the address score alone', () => {
  const data = {
    ...full,
    exits: exits(other, '1.0.0.1'),
    resolvers: { ...dns('DE', 'FR', 'US'), truncated: true },
    webRTC: rtc(extra, '8.8.4.4'),
  };
  const exposed = privacy(own, data);
  assert.equal(exposed.status, 'exposed');
  assert.equal(exposed.offRegion, 2);
  assert.equal(exposed.score, 20);
  const all = { ...data, webRTC: { ...data.webRTC, privateCount: 3 } };
  assert.equal(privacy(own, all).score, 0);
  const report = {
    ...own,
    risk: { score: 85, hits: 0, neighbors: 0 },
    versions: { risk: { date: '2026-12-14' } },
  };
  const saved = snapshot(report, all, {});
  assert.equal(saved.values.score, '85');
  assert.equal(saved.values.privacyScore, '0');
  const manual = { ...report, self: false };
  assert.equal(privacy(manual, all).status, 'idle');
  assert.equal(snapshot(manual, all, {}).values.privacyScore, undefined);
});

test('missing measurements and single retests never reuse a previous combined score', () => {
  assert.equal(privacy(own, {}).status, 'idle');
  assert.equal(privacy(null, full).score, null);
  assert.equal(privacy({ ...own, geography: {} }, full).score, null);
  for (const partial of [
    { exits: undefined },
    { exits: exits(null, six) },
    { resolvers: undefined },
    { resolvers: dns() },
    { resolvers: dns('US', 'ZZ') },
    { resolvers: dns('') },
    { resolvers: { ...dns('US'), lookups: 11 } },
    { resolvers: { ...dns('US'), truncated: true } },
    { webRTC: undefined },
    { webRTC: rtc() },
    { webRTC: { ...rtc(page), sources: [] } },
    { webRTC: rtc(page, six) },
    { privacyRun: 'exits' },
    { privacyRun: 'resolvers' },
    { privacyRun: 'webRTC', webRTC: rtc(other) },
  ]) {
    const assessment = check(partial);
    assert.equal(assessment.score, null);
    assert.equal(assessment.status, 'unknown');
  }
  const privateOnly = check({ webRTC: { ...rtc(), privateCount: 1 } });
  assert.equal(privateOnly.status, 'exposed');
  assert.equal(privateOnly.score, null);
});

function replace(t, name, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() =>
    original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name],
  );
}

test('each STUN peer is independent, only reflected IPs prove a reply, and private IPs are dropped', async (t) => {
  const opened = [],
    closed = [];
  replace(
    t,
    'RTCPeerConnection',
    class {
      constructor({ iceServers }) {
        this.index = opened.push(iceServers) - 1;
      }
      createDataChannel() {}
      async createOffer() {
        return {};
      }
      setLocalDescription() {
        if (this.index === 1) throw new Error('unavailable');
        const candidate = (address, type = 'host') =>
          this.onicecandidate({ candidate: { address, type } });
        candidate('device.local');
        candidate('192.168.1.2');
        candidate('fd00::1');
        candidate('127.0.0.1');
        candidate(page);
        if (this.index === 2) {
          candidate(other, 'srflx');
          candidate(other, 'srflx');
        }
        this.onicecandidate({ candidate: null });
      }
      close() {
        closed.push(this.onicecandidate);
      }
    },
  );
  const pending = webRTC(new AbortController().signal);
  assert.equal(opened.length, 5);
  assert.deepEqual(opened, [
    ...stunSources.map(([, urls]) => [{ urls }]),
    stunSources.map(([, urls]) => ({ urls })),
  ]);
  const result = await pending;
  assert.deepEqual(closed, Array(5).fill(null));
  assert.deepEqual(result.ips, [page, other]);
  assert.deepEqual(
    result.sources.map((s) => s.ips),
    [[], [], [other], []],
  );
  assert.equal(result.privateCount, 2);
  assert.equal(result.masked, true);
  assert.doesNotMatch(JSON.stringify(result), /device\.local|192\.168|fd00/);
});

test('aborting WebRTC also closes peers stuck creating an offer', async (t) => {
  let closed = 0;
  replace(
    t,
    'RTCPeerConnection',
    class {
      createDataChannel() {}
      createOffer() {
        return new Promise(() => {});
      }
      close() {
        closed++;
      }
    },
  );
  const controller = new AbortController();
  const pending = webRTC(controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(closed, 5);
});

function mockSpeed(t, durations) {
  const requests = [];
  let now = 0;
  replace(t, 'WebTransport', undefined);
  t.mock.method(performance, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const bytes = opts.body?.byteLength ?? Number(new URL(url).searchParams.get('bytes'));
    const ms = durations[requests.length];
    requests.push(bytes);
    if (ms === null) throw new Error('failed transfer');
    now += ms;
    return { ok: true, arrayBuffer: async () => ({ byteLength: bytes }) };
  });
  return requests;
}

test('speed excludes warm-up, uses medians, reports ranges and caps the payload at 7 MB', async (t) => {
  const requests = mockSpeed(
    t,
    [900, 10, 11, 10, 11, 10, 11, 210, 100, 200, 400, 1000, 100, 200, 400, 1000],
  );
  const progress = [];
  const result = await speed(new AbortController().signal, (phase, round) =>
    progress.push([phase, round]),
  );
  assert.equal(result.samples, 7);
  assert.equal(result.latency, 11);
  assert.equal(result.jitter, 1);
  assert.deepEqual(timing([1, 2, 3, 90]), { latency: 3, jitter: 1 });
  assert.deepEqual(result.down, { samples: 4, bytes: 5000000, min: 10, max: 100, median: 37.5 });
  assert.deepEqual(result.up, { samples: 4, bytes: 2000000, min: 4, max: 40, median: 15 });
  assert.equal(result.download, 37.5);
  assert.equal(result.upload, 15);
  assert.equal(result.loss, null);
  assert.equal(
    requests.reduce((a, b) => a + b, 0),
    7000000,
  );
  assert.deepEqual(progress.at(-1), ['loss', 1]);
});

test('slow rounds stop early and failed transfers never become zero speeds or packet loss', async (t) => {
  const requests = mockSpeed(t, [...Array(8).fill(null), 5000, 5000, null, null]);
  const result = await speed(new AbortController().signal);
  assert.equal(requests.length, 12);
  assert.equal(result.latency, null);
  assert.equal(result.down.samples, 2);
  assert.equal(result.download, 2);
  assert.equal(result.up.samples, 0);
  assert.equal(result.upload, null);
  assert.equal(result.loss, null);
});

test('NAT needs two named STUN servers on the same visible UDP base', () => {
  const origin = {
    type: 'srflx',
    protocol: 'udp',
    component: 'rtp',
    url: stunSources[0][1],
    relatedAddress: '192.168.1.3',
    relatedPort: 41724,
    address: page,
    port: 65200,
  };
  const peer = { ...origin, url: stunSources[3][1] };
  assert.equal(mapping([origin, peer]).behavior, 'stable');
  assert.equal(mapping([origin, { ...peer, port: 65201 }]).behavior, 'varies');
  assert.equal(mapping([origin, { ...peer, address: other }]).behavior, 'varies');
  for (const changes of [
    { relatedPort: 0 },
    { relatedPort: 41725 },
    { relatedAddress: '0.0.0.0' },
    { relatedAddress: '192.168.1.4' },
    { component: 'rtcp' },
    { protocol: 'tcp' },
    { url: undefined },
    { url: origin.url },
    { url: 'stun:untrusted.invalid:3478' },
    { port: 0 },
    { type: 'host' },
    { type: 'relay' },
  ]) {
    assert.equal(mapping([origin, { ...peer, address: other, ...changes }]).behavior, 'unknown');
  }
  assert.equal(mapping([origin, peer].map((c) => ({ ...c, component: null }))).behavior, 'unknown');
  const masked = mapping([
    { ...origin, relatedAddress: '0.0.0.0', relatedPort: 0 },
    { ...peer, relatedAddress: '0.0.0.0', relatedPort: 0, address: other },
  ]);
  assert.deepEqual(masked, { behavior: 'unknown', multiple: true });
});

test('resolver summaries retain counts and region differences without grouping unknowns into named ASNs', () => {
  const providers = resolverNetworks([
    { asn: '15169', org: '', country: 'US' },
    { asn: '15169', org: 'Google', country: 'CA' },
    { org: 'Local', country: 'ZZ' },
    { org: 'local', country: 'US' },
    { org: '', country: '' },
  ]);
  assert.deepEqual(
    providers.map((p) => [p.org, p.count, [...p.regions]]),
    [
      ['Google', 2, ['US', 'CA']],
      ['Local', 2, ['US']],
      ['', 1, []],
    ],
  );
});

test('only failed sites are retried once, Google uses its alternate resource and opaque replies count', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push(url);
    assert.equal(init.credentials, 'omit');
    if (url === 'https://www.google.com/generate_204') throw new Error('blocked');
    if (url.includes('github.com')) return { ok: false, status: 503 };
    return { ok: false, type: 'opaque' };
  });
  const results = await connectivity(new AbortController().signal);
  const google = results.find((r) => r.name === 'Google'),
    github = results.find((r) => r.name === 'GitHub');
  assert.equal(calls.length, 8);
  assert.deepEqual(
    calls.filter((url) => url.startsWith('https://www.google.com/')),
    ['https://www.google.com/generate_204', 'https://www.google.com/robots.txt'],
  );
  assert.equal(calls.filter((url) => url.includes('youtube.com')).length, 1);
  assert.equal(google.firstError, 'network');
  assert.equal(google.fallback, true);
  assert.equal(google.error, null);
  assert.ok(google.ms !== null);
  assert.equal(github.error, 'http');
  assert.equal(github.ms, null);
  assert.equal(calls.filter((url) => url.includes('github.com')).length, 2);
});

test('cancelling between requests prevents further connectivity probes', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    throw new Error('failed');
  });
  const controller = new AbortController();
  const pending = connectivity(controller.signal);
  await new Promise((resolve) => setTimeout(resolve, 10));
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(calls, 6);
});
for (const [plan, size, down, up] of [
  ['equal', 8, 1, 1],
  ['large', 24, 4, 2],
]) {
  test('speed payload budget and local history for ' + plan, async (t) => {
    const requests = mockSpeed(t, Array(16).fill(200));
    const result = await speed(new AbortController().signal, undefined, plan);
    assert.deepEqual(requests, [
      ...Array(8).fill(0),
      ...Array(4).fill(down * 1e6),
      ...Array(4).fill(up * 1e6),
    ]);
    assert.equal(speedMB(plan), size);
    assert.equal(result.plan, plan);
    assert.equal(snapshot(own, { speed: result }, {}).values.speedPlan, size + ' MB');
    assert.equal(snapshot({ ...own, self: false }, { speed: result }, {}).values.speedPlan, undefined);
  });
}
