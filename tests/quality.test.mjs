import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, compareCountries, quality, withLiveEvidence } from '../shared/quality.ts';
import { reputation } from '../worker/query.ts';
import { checkBlocklists } from '../src/blocklists.ts';
import { snapshot } from '../src/snapshot.ts';

test('resolver identities are exact, and each category has one penalty', () => {
  const mixed = compareCountries('SG', 'CN', 'CN');
  const base = reputation(0, 0);
  for (const [ip, kind, dc, vpn, cdn, expected, score] of [
    ['8.8.8.8', 'hosting', true, false, false, 'anycast', 85],
    ['8.8.8.9', 'hosting', true, false, false, 'hosting', 76],
    ['9.9.9.9', 'business', false, false, false, 'anycast', 85],
    ['185.199.108.153', 'hosting', true, false, true, 'cdn', 85],
    ['119.29.29.29', 'hosting', true, true, true, 'vpn', 71],
    ['119.29.29.29', 'residential_isp', false, false, false, 'residential_isp', 91],
    ['119.29.29.29', 'enterprise_gateway', false, false, false, 'enterprise_gateway', 87],
  ]) {
    const c = classify(ip, kind, dc, vpn, cdn);
    assert.equal(c.type, expected);
    const result = quality(base, c, mixed);
    assert.equal(result.listScore, 100);
    assert.equal(result.score, score);
    assert.equal(result.version, 2);
  }
  assert.equal(classify('2606:4700:4700::1111', 'hosting', false, false, true).type, 'anycast');
  assert.equal(classify('2606:4700:4700::abcd', 'hosting', false, false, true).type, 'cdn');
  assert.equal(quality(reputation(5, 255), { type: 'vpn' }, mixed).score, 0);
  assert.equal(quality(base, { type: 'business' }, compareCountries('US', 'US', 'US')).score, 100);
});
test('missing country evidence cannot match, disagree or incur a geographic penalty', () => {
  for (const unknown of ['EU', 'ZZ', 'AP', 'XX', '', undefined]) {
    const g = compareCountries('AU', unknown, unknown);
    assert.equal(g.crossRegion, null);
    assert.equal(g.disagreement, null);
    assert.equal(quality(reputation(0, 0), { type: 'hosting' }, g).score, 85);
  }
  assert.equal(compareCountries('CN', 'CN', 'CN').disagreement, false);
  assert.equal(compareCountries(undefined, 'CN', 'DE').crossRegion, null);
});
test('live penalties and ceilings respect floor and do not upgrade a low score', () => {
  assert.deepEqual(
    [0, 1, 2, 3].map((n) => withLiveEvidence(100, n).score),
    [100, 65, 40, 40],
  );
  assert.equal(withLiveEvidence(50, 1).score, 38);
  assert.deepEqual(withLiveEvidence(50, 3), { deduction: 36, ceiling: 40, score: 14 });
  assert.equal(withLiveEvidence(8, 2).score, 0);
});
function resolver(t, mode) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const u = new URL(url);
    assert.equal(u.origin, 'https://cloudflare-dns.com');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.referrerPolicy, 'no-referrer');
    const name = u.searchParams.get('name');
    calls.push(name);
    const zone = name.split('.').slice(4).join('.');
    const spam = zone === 'bl.spamcop.net';
    const block = zone === 'bl.blocklist.de';
    const txt = u.searchParams.get('type') === 'TXT';
    const negative = name.startsWith('1.0.0.127.');
    const test = name.startsWith('2.0.0.127.');
    if (mode === 'offline') throw new Error('unavailable');
    const result = {
      TC: false,
      Question: [{ name, type: txt ? 16 : 1 }],
      RD: true,
      RA: true,
      Status: 3,
      Authority: [{ name: zone, type: 6 }],
    };
    if (test || mode === 'wildcard' || (!negative && spam)) {
      result.Status = 0;
      result.Answer = [
        {
          name,
          type: txt ? 16 : 1,
          data: txt
            ? '"Infected System, see http://www.blocklist.de/en/view.html?ip=127.0.0.2"'
            : spam || block
              ? '127.0.0.2'
              : '127.0.0.1',
        },
      ];
    }
    if (block) {
      if (mode === 'bad-txt' && txt) result.Answer[0].data = 'other provider';
      if (mode === 'missing-ra') result.RA = false;
      if (!test && !negative && mode === 'listed-block') {
        result.Status = 0;
        result.Answer = [
          { name, type: 1, data: '127.0.0.14' },
          { name, type: 1, data: '127.0.0.9' },
        ];
      }
      if (!test && !negative && mode === 'bad-code') {
        result.Status = 0;
        result.Answer = [{ name, type: 1, data: '127.255.255.254' }];
      }
      delete result.Authority;
    }
    if (mode === 'disabled' && test) result.Status = 2;
    if (!test && !negative) {
      if (mode === 'bad-zone') result.Question[0].name = 'example.org';
      if (mode === 'blocked' && spam) result.Answer[0].data = '127.255.255.254';
      if (mode === 'truncated') result.TC = true;
      if (mode === 'no-authority') delete result.Authority;
    }
    return Response.json(result);
  });
  return calls;
}
test('live DNSBL runs positive/negative controls, uses the reversed public IP and keeps history isolated', async (t) => {
  const calls = resolver(t, 'ok'),
    signal = new AbortController().signal;
  for (const ip of ['::1', '2001:4860:4860::8888', '10.0.0.1', '8.8.8.8.example.com'])
    await assert.rejects(checkBlocklists(ip, signal));
  assert.equal(calls.length, 0);
  const live = await checkBlocklists('8.8.4.4', signal);
  assert.deepEqual(
    live.results.map((r) => r.status),
    ['listed', 'clear', 'clear'],
  );
  assert.equal(calls.length, 10);
  assert.equal(calls.filter((q) => q.startsWith('4.4.8.8.')).length, 3);
  const r = {
    ip: '8.8.4.4',
    self: false,
    category: { type: 'anycast' },
    versions: { risk: { date: '2026-12-14' } },
    risk: { score: 85, hits: 0, neighbors: 0, version: 2 },
  };
  assert.equal(snapshot(r, {}, {}, live).values.score, '65');
  assert.equal(snapshot(r, {}, {}, live).values.model, 'v2');
  assert.equal(snapshot({ ...r, ip: '8.8.8.8' }, {}, {}, live).values.score, '85');
  assert.equal(snapshot({ ...r, ip: '8.8.8.8' }, {}, {}, live).values.dnsbl, undefined);
});
for (const mode of [
  'offline',
  'wildcard',
  'disabled',
  'bad-zone',
  'blocked',
  'truncated',
  'no-authority',
]) {
  test('DNSBL rejects invalid results: ' + mode, async (t) => {
    const calls = resolver(t, mode);
    const live = await checkBlocklists('8.8.8.8', new AbortController().signal);
    assert.deepEqual(
      live.results.map((r) => r.status),
      mode === 'blocked'
        ? ['unknown', 'clear', 'clear']
        : mode === 'no-authority'
          ? ['listed', 'unknown', 'clear']
          : ['unknown', 'unknown', 'unknown'],
    );
    if (['offline', 'wildcard', 'disabled'].includes(mode)) assert.equal(calls.length, 7);
  });
}

for (const mode of ['bad-txt', 'missing-ra', 'bad-code', 'listed-block']) {
  test('Blocklist.de validates provider, response and code: ' + mode, async (t) => {
    const calls = resolver(t, mode);
    const live = await checkBlocklists('8.8.4.4', new AbortController().signal);
    const hit = mode === 'listed-block';
    assert.deepEqual(live.results[2], { name: 'Blocklist.de', status: hit ? 'listed' : 'unknown' });
    assert.equal(calls.includes('4.4.8.8.bl.blocklist.de'), !['bad-txt', 'missing-ra'].includes(mode));
    assert.equal(
      withLiveEvidence(100, live.results.filter((r) => r.status === 'listed').length).score,
      hit ? 40 : 65,
    );
  });
}
