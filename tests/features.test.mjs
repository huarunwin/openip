import test from 'node:test';
import assert from 'node:assert/strict';
import { dnsSession } from '../worker/dns.ts';
import { handle } from '../worker/index.ts';
import { batchAddresses, registrationFields, registrationTarget, subnet } from '../src/tool-model.ts';
import { sameFamily, timing, packetLoss, exits, connectivity } from '../src/measure.ts';
import { maxHistory, parseHistory, snapshot } from '../src/snapshot.ts';
import { trace, websites, dnsZone } from '../shared/targets.ts';

test('CIDR calculation handles point-to-point, private, single-host and large IPv6 blocks', () => {
  assert.deepEqual(subnet('192.168.1.51/24'), {
    network: '192.168.1.0/24',
    mask: '255.255.255.0',
    first: '192.168.1.0',
    last: '192.168.1.255',
    v: 4,
    broadcast: '192.168.1.255',
    size: '256',
    usable: '254',
    start: '192.168.1.1',
    end: '192.168.1.254',
  });
  assert.equal(subnet('192.168.0.3/31').usable, '2');
  assert.equal(subnet('192.168.0.3/31').start, '192.168.0.2');
  assert.equal(subnet('192.168.0.3/31').broadcast, null);
  assert.equal(subnet('127.0.0.1/32').usable, '1');
  assert.equal(subnet('192.168.0.3/0').mask, '0.0.0.0');
  assert.equal(subnet('::/0').size, (1n << 128n).toString());
  assert.equal(subnet('2001:db8::abcd/64').network, '2001:db8::/64');
  assert.equal(subnet('2001:db8::/64').last, '2001:db8::ffff:ffff:ffff:ffff');
  assert.equal(subnet('2606:4700::1/127').size, '2');
  assert.equal(subnet('::1/128').last, '::1');
  assert.equal(subnet('::1/128').broadcast, null);
  for (const invalid of [
    '1/8',
    '1.2.3/24',
    '010.0.0.1/8',
    '1.1.1.1',
    '1.1.1.1/-1',
    '::ffff:001.2.3.4/8',
    '::/129',
    '::/64/3',
    'fe80::1%eth0/64',
    '8.8.8.8/33',
  ])
    assert.equal(subnet(invalid), null, invalid);
});
test('batch input accepts only explicit public addresses and deduplicates before the limit', () => {
  const rows = batchAddresses(
    '8.8.8.8，::ffff:8.8.8.8 2606:4700:4700::1111;2606:4700:4700:0:0:0:0:1111\n192.168.1.1,1.1.1.1/24',
  );
  assert.deepEqual(
    rows.map((r) => r.valid),
    [true, true, false, false],
  );
  assert.equal(batchAddresses(Array.from({ length: 11 }, (_, i) => '8.8.8.' + i).join(' ')), null);
  assert.equal(batchAddresses('8.8.8.8 '.repeat(20)).length, 1);
  assert.deepEqual(batchAddresses('  '), []);
});
test('registry lookup builds fixed service URLs and extracts public organization fields only', () => {
  assert.equal(registrationTarget('AS15169').rdap, 'https://rdap.arin.net/registry/autnum/15169');
  assert.equal(registrationTarget('15169').query, 'AS15169');
  assert.equal(
    registrationTarget('Example.COM.').rdap,
    'https://rdap.verisign.com/com/v1/domain/example.com',
  );
  assert.equal(registrationTarget('例子.测试').query, 'xn--fsqu00a.xn--0zwm56d');
  assert.equal(registrationTarget('2606:4700:4700::1111').kind, 'ip');
  for (const raw of [
    '0',
    'AS4294967296',
    'localhost',
    'https://example.org',
    'example.com?x=1',
    '例子.测试/#',
    '10.0.0.1',
    'example.com:8080',
    'xxx@abc.com',
    'www..org',
    '../example.org',
    '127.1',
    'example.org%2fpath',
  ])
    assert.equal(registrationTarget(raw), null, raw);
  const result = registrationFields(
    {
      objectClassName: 'ip network',
      name: 'GOGL',
      entities: [
        { roles: ['abuse'], handle: 'ignored' },
        {
          roles: ['registrant'],
          vcardArray: [
            'vcard',
            [
              ['fn', {}, 'text', 'Google LLC'],
              ['email', {}, 'text', 'hidden'],
            ],
          ],
        },
      ],
      events: [{ eventAction: 'registration', eventDate: '2020-01-01T00:00:00Z' }],
      startAddress: '8.8.8.0',
      endAddress: '8.8.8.255',
    },
    registrationTarget('8.8.8.8'),
  );
  assert.equal(result.holder, 'Google LLC');
  assert.equal(result.registered, '2020-01-01');
  assert.equal(result.range, '8.8.8.0 – 8.8.8.255');
  assert.doesNotMatch(JSON.stringify(result), /ignored|hidden/);
  assert.throws(() =>
    registrationFields(
      { objectClassName: 'ip network', startAddress: '8.8.8.0', endAddress: '8.8.8.255' },
      registrationTarget('1.1.1.1'),
    ),
  );
  assert.throws(() =>
    registrationFields(
      { objectClassName: 'domain', ldhName: 'other.org' },
      registrationTarget('example.org'),
    ),
  );
});
test('DNS client omits worker identity, upstream verdict, non-public and duplicate resolvers', async () => {
  const id = 'ab12cd34ef';
  let requests = 0;
  const send = async (url, options) => {
    requests++;
    assert.equal(options.redirect, 'manual');
    assert.equal(
      url,
      requests === 1 ? 'https://dnsleak.dev/api/new' : 'https://dnsleak.dev/api/result/' + id,
    );
    return Response.json({
      testId: id,
      lookups: 12,
      client: { ip: '1.1.1.1' },
      verdict: 'omit',
      resolvers: [
        { ip: '1.1.1.1', role: 'observer' },
        { ip: '127.0.0.1' },
        { ip: '8.8.8.8', countryCode: 'us', org: 'Google', asn: 'AS15169' },
        { ip: '8.8.8.8' },
      ],
    });
  };
  for (const data of [
    { action: 'start', url: 'https://example.org' },
    { action: 'result', id: '../new' },
    { action: 'result', id, extra: true },
    { id },
  ])
    assert.equal(await dnsSession(data, send), null);
  assert.equal(requests, 0);
  assert.deepEqual(await dnsSession({ action: 'start' }, send), { id });
  assert.deepEqual(await dnsSession({ action: 'result', id }, send), {
    lookups: 12,
    truncated: false,
    resolvers: [{ ip: '8.8.8.8', asn: '15169', country: 'US', org: 'Google' }],
  });
  await assert.rejects(
    dnsSession({ action: 'result', id }, () => Response.json({ testId: '1111111111', resolvers: [] })),
  );
  await assert.rejects(dnsSession({ action: 'start' }, () => new Response('', { status: 302 })));
});
test('DNS shares the protected POST path and local trace is absent from the production CSP', async () => {
  const origin = 'https://huarun.win';
  const env = {
    ASSETS: { fetch: async () => new Response('ok') },
    RATE_LIMIT_KEY: 'test'.repeat(12),
    QUERIES: { limit: async () => ({ success: true }) },
  };
  const policy = async (base) =>
    (await handle(new Request(base + '/ip'), env)).headers.get('content-security-policy');
  const prod = await policy(origin);
  assert.ok(prod.includes('https://*.' + dnsZone) && !prod.includes(trace));
  assert.ok((await policy('http://localhost:4000')).includes(trace));
  assert.ok(prod.includes("script-src 'self'") && !prod.includes('connect-src *'));
  const post = (source, body) =>
    handle(
      new Request(origin + '/ip', {
        method: 'POST',
        headers: {
          origin: source,
          'x-openip': 'dns',
          'content-type': 'application/json',
          'cf-connecting-ip': '8.8.8.8',
        },
        body: JSON.stringify(body),
      }),
      env,
    );
  assert.equal((await post('https://example.com', { action: 'start' })).status, 403);
  assert.equal((await post(origin, { action: 'result', id: 'bad' })).status, 400);
  assert.equal((await post(origin, { action: 'start', url: 'https://example.org' })).status, 400);
  env.QUERIES.limit = () => ({ success: false });
  assert.equal((await post(origin, { action: 'start' })).status, 429);
});
test('dual-stack probes require family-matched responses, connectivity allows browser no-cors requests', async (t) => {
  const signal = new AbortController().signal;
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    requests.push({ url, opts });
    if (url.includes('api6.')) return new Response('2606:4700::1111');
    if (url.includes('ipv6.')) return new Response('8.8.8.8');
    if (url.includes('ipv4.')) throw new Error('blocked');
    return new Response('8.8.8.8\n');
  });
  assert.deepEqual(
    (await exits(signal)).map((r) => r.ip),
    ['8.8.8.8', '2606:4700::1111', null, null],
  );
  assert.equal((await connectivity(signal)).length, websites.length);
  assert.ok(
    requests.every((r) => r.opts.credentials === 'omit' && r.opts.referrerPolicy === 'no-referrer'),
  );
  assert.ok(requests.slice(4).every((r) => r.opts.mode === 'no-cors' && r.opts.redirect === 'follow'));
  assert.equal(sameFamily('8.8.8.8', ['1.1.1.1']), false);
  assert.equal(sameFamily('8.8.8.8', ['2606:4700::1111']), null);
  assert.equal(sameFamily('2606:4700::1111', ['2606:4700:0:0:0:0:0:1111']), true);
  assert.equal(sameFamily('192.168.1.1', ['1.1.1.1']), null);
});
test('median HTTP timing and adjacent jitter are independent from datagram loss', () => {
  assert.deepEqual(timing([]), { latency: null, jitter: null });
  assert.deepEqual(timing([121]), { latency: 121, jitter: null });
  assert.deepEqual(timing([3, 11, 5, 9]), { latency: 7, jitter: 6 });
});
test('QUIC counts distinct echoes, reports no estimate for zero, and can stop during handshake', async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'WebTransport');
  t.after(() =>
    original
      ? Object.defineProperty(globalThis, 'WebTransport', original)
      : delete globalThis.WebTransport,
  );
  const writes = [];
  let echo = true,
    closed = 0;
  class Transport {
    ready = Promise.resolve();
    closed = Promise.resolve();
    datagrams = {
      readable: new ReadableStream({
        start: (controller) => {
          this.controller = controller;
        },
      }),
      writable: new WritableStream({
        write: (value) => {
          writes.push(value[1]);
          if (echo && (value[1] === 255 || (echo === true && value[1] % 4 !== 0))) {
            this.controller.enqueue(value);
            this.controller.enqueue(value);
          }
          if (value[1] === 19) this.controller.close();
        },
      }),
    };
    close() {
      closed++;
    }
  }
  globalThis.WebTransport = Transport;
  const c = new AbortController();
  assert.deepEqual(await packetLoss(c.signal), { sent: 20, received: 15, percent: 25 });
  assert.deepEqual(writes.splice(0), [255, ...Array.from({ length: 20 }, (_, i) => i)]);
  echo = false;
  assert.equal(await packetLoss(c.signal), null);
  assert.deepEqual(writes.splice(0), [255, 255]);
  echo = 'warmup-only';
  assert.equal(await packetLoss(c.signal), null);
  assert.equal(writes.length, 21);
  globalThis.WebTransport = class extends Transport {
    ready = new Promise(() => {});
  };
  const task = packetLoss(c.signal);
  c.abort();
  await assert.rejects(task);
  assert.equal(closed, 4);
});
test('manual lookups never inherit local DNS, WebRTC, speed or timestamps', () => {
  const report = {
    ip: '8.8.8.8',
    self: false,
    location: { country: 'US', city: 'Mountain View' },
    network: { asn: 15169, org: 'Google', kind: 'hosting' },
    versions: { risk: { date: '2026-12-14' } },
    risk: { score: 100, hits: 0, neighbors: 0 },
  };
  const data = {
    webRTC: { ips: ['1.1.1.1'] },
    resolvers: { lookups: 12, resolvers: [{ ip: '1.1.1.1' }] },
    speed: { download: 8, loss: { percent: 0 } },
  };
  const stamp = { resolvers: 1750000000000 };
  const manual = snapshot(report, data, stamp),
    self = snapshot({ ...report, self: true }, data, stamp);
  assert.deepEqual(manual.stamp, {});
  assert.equal(manual.values.hits, '0');
  assert.doesNotMatch(JSON.stringify(manual), /1\.1\.1\.1|Mbps/);
  assert.equal(self.values.rtc, '1.1.1.1');
  assert.equal(self.values.loss, '0%');
  assert.equal(self.stamp.resolvers, stamp.resolvers);
  assert.equal(parseHistory(JSON.stringify(Array(30).fill(self))).length, maxHistory);
  assert.deepEqual(
    parseHistory(
      JSON.stringify([
        null,
        {},
        { ...self, values: { ip: '127.0.0.1' } },
        { ...self, values: { ip: '8.8.8.8', score: {} } },
      ]),
    ),
    [],
  );
});
