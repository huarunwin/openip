import test from 'node:test';
import assert from 'node:assert/strict';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { expired, locate, parseAddress, visitor, lookup, reputation } from '../worker/query.ts';
import { sync } from '../worker/sync.ts';
import { handle, limitTag } from '../worker/index.ts';

test('public address normalization, invalid and non-public inputs', () => {
  for (const s of [
    '',
    '::',
    '0',
    '1.2.3',
    '011.2.3.4',
    '12345678',
    '10.1.8.8',
    '[::1]',
    '127.0.0.1',
    '192.168.1.1',
    '192.0.2.121',
    '100.64.0.1',
    '169.254.169.254',
    '::ffff:127.0.0.1',
    'fe80::1%eth0',
    'fc00::',
    'ff02::1',
    '2001:db8::1',
    '240.0.0.2',
    'http://1.1.1.1',
    '1.1.1.1:80',
    '8.8.8.8/24',
    '::1',
  ])
    assert.equal(parseAddress(s), null, s);
  assert.equal(parseAddress('::ffff:8.8.8.8').key, '408080808');
  assert.equal(parseAddress('2001:4860:4860::8888').key, '620014860486000000000000000008888');
  assert.equal(visitor(new Headers({ 'x-forwarded-for': '8.8.8.8' })), null);
  assert.equal(
    visitor(
      new Headers({ 'cf-connecting-ip': '240.0.0.1', 'cf-connecting-ipv6': '2606:4700:4700::1111' }),
    ).v,
    6,
  );
  assert.equal(
    visitor(new Headers({ 'cf-connecting-ip': '1.1.1.1', 'x-forwarded-for': '8.8.8.8' })).ip,
    '1.1.1.1',
  );
});

test('snapshot lifetimes are measured from UTC midnight and reject invalid or future dates', () => {
  const start = Date.UTC(2026, 11, 1);
  for (const [name, days] of Object.entries({ geo: 45, asn: 10, reg: 8, risk: 4, country: 7 })) {
    assert.equal(expired(name, '2026-12-01', start + days * 86400000 - 1), false);
    assert.equal(expired(name, '2026-12-01', start + days * 86400000), true);
    assert.equal(expired(name, '2026-12-03', start), true);
    assert.equal(expired(name, '2026-11-31', start), true);
    assert.equal(expired(name, 'invalid', start), true);
  }
});

test('endpoints, omitted ends and gaps', () => {
  const rows = [
    ['400000000', null, 'a'],
    ['400000100', '400000101', 'b'],
    ['400000105', '400000106', 'c'],
  ];
  for (const [key, val] of [
    ['4000000ff', 'a'],
    ['400000100', 'b'],
    ['400000101', 'b'],
    ['400000102', undefined],
    ['400000105', 'c'],
    ['400000107', undefined],
    ['600000000', undefined],
  ])
    assert.equal(locate(rows, key)?.[2], val);
  assert.equal(locate([], ''), null);
});
test('separate direct listings from nearby activity', () => {
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 20].map((n) => reputation(n, 0).score),
    [100, 80, 60, 35, 35, 15, 15],
  );
  assert.deepEqual(
    [4, 5, 19, 20, 63, 64].map((n) => reputation(0, n).nearby),
    [0, 3, 3, 8, 8, 15],
  );
  assert.equal(reputation(10, 255).score, 0);
});

test('single path, origin, content type and rate limit isolation', async () => {
  const request = (path = '/ip', init = {}) => new Request('https://huarun.win' + path, init);
  const env = {
    ASSETS: {
      fetch: async (url) => {
        assert.equal(url, 'https://huarun.win/ip/index.html');
        return new Response('home');
      },
    },
    RATE_LIMIT_KEY: 'test'.repeat(12),
    QUERIES: { limit: () => ({ success: true }) },
  };
  for (const path of ['/', '/ip/index.html', '/ip/api/v1/me', '/ip/v1', '/ipx', '/openip', '/ip/login'])
    assert.equal((await handle(request(path), env)).status, 404);
  for (const host of ['test.workers.dev', 'www.huarun.win', 'master.huarun.win'])
    assert.equal((await handle(new Request('https://' + host + '/ip'), env)).status, 404);
  const page = await handle(request(), env);
  assert.match(page.headers.get('x-robots-tag'), /noindex/);
  assert.match(page.headers.get('cache-control'), /no-store/);
  assert.match(page.headers.get('cache-control'), /no-transform/);
  assert.equal((await handle(request('/ip/', {}), env)).headers.get('location'), '/ip');
  assert.equal((await handle(request('/ip', { method: 'HEAD' }), env)).body, null);
  assert.equal((await handle(request('/ip', { method: 'OPTIONS' }), env)).status, 405);
  const post = (headers, body = '{}') => handle(request('/ip', { method: 'POST', headers, body }), env);
  const h = {
    'content-type': 'application/json',
    'x-openip': 'lookup',
    origin: 'https://huarun.win',
    'cf-connecting-ip': '8.8.8.8',
  };
  assert.equal((await post({ ...h, origin: 'https://example.com' })).status, 403);
  assert.equal((await post({ ...h, 'content-type': 'application/vnd.openip.sync+json' })).status, 404);
  assert.equal((await post({ ...h, 'content-type': 'text/plain' })).status, 415);
  for (const body of ['[]', '{"url":"https://example.com"}', '{"ip":"192.168.1.1"}', 'x'.repeat(257)])
    assert.equal((await post(h, body)).status, 400);
  env.QUERIES.limit = () => ({ success: false });
  assert.equal((await post(h)).status, 429);
});

const hash = (text) => createHash('sha256').update(text).digest('hex');
function page(rows) {
  const data = gzipSync(JSON.stringify(rows)).toString('base64');
  return [rows[0][0], hash(data), rows.length, data];
}
test('real D1 emulator: consistent reads during update, failed checks and late writes', async (t) => {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      compatibilityDate: '2026-05-15',
      modules: true,
      script: 'export default {fetch(){return new Response("")}}',
      host: '127.0.0.1',
      d1Databases: { DB: 'openip-test' },
    }),
  );
  t.after(() => mf.dispose());
  const db = await mf.getD1Database('DB');
  for (const s of readFileSync('schema.sql', 'utf8')
    .replace(/^--.*$/gm, '')
    .split(';')
    .filter((s) => s.trim()))
    await db.prepare(s).run();
  const date = new Date().toISOString().slice(0, 10);
  const f = ['408080800', '4080808ff'];
  for (const [name, v] of Object.entries({
    asn: [15169, 'Google', 'hosting', '', 1, 0, 0],
    geo: ['US', 'CA', 'Mountain View', 37, -122],
    reg: ['US', 'arin'],
    risk: [{ 8: 3, 15: 6 }],
  })) {
    const data = page([[...f, ...v]]);
    await db.prepare('INSERT INTO datasets VALUES(?,0,?,?,1,1,NULL)').bind(name, 'v0', date).run();
    await db
      .prepare('INSERT INTO pages VALUES(?,0,?,?,?,?)')
      .bind(name, ...data)
      .run();
  }
  const read = () => lookup(db, parseAddress('8.8.8.8'), false);
  assert.equal((await read()).risk.neighbors, 1);
  assert.equal((await read()).risk.listScore, 35);
  assert.equal((await read()).risk.score, 20);
  const data = page([[...f, {}]]);
  const action = {
    family: 'risk',
    version: hash(data.slice(0, 3).join(':') + '\n'),
    published: date,
    records: 1,
    blocks: 1,
  };
  const call = (mode, opts = {}) => sync(db, { ...action, mode, ...opts });
  assert.equal((await sync(db, { mode: 'status' })).datasets.length, 4);
  assert.ok((await call('begin', { version: 'x'.repeat(64) })).error);
  assert.ok((await call('begin', { published: '2020-01-01' })).error);
  assert.equal((await read()).unavailable, null);
  assert.ok((await call('begin')).previous);
  assert.ok((await call('finish')).error);
  assert.ok((await call('write', { pages: [[data[0], '0'.repeat(64), 1, data[3]]] })).error);
  assert.equal((await call('write', { pages: [data] })).accepted, 1);
  assert.equal((await read()).risk.score, 20);
  assert.equal((await call('finish')).current, true);
  assert.equal((await read()).risk.score, 85);
  assert.ok((await call('write', { pages: [data], version: 'a'.repeat(64) })).error);
  assert.equal((await call('begin')).current, true);
  assert.ok((await call('begin', { published: '2020-01-01' })).error);
  // No country record until the initial validated snapshot has been fully staged.
  const first = {
    mode: 'begin',
    version: 'c'.repeat(64),
    published: date,
    family: 'country',
    records: 603586,
    blocks: 615,
  };
  assert.ok((await sync(db, { ...first, records: 99 })).error);
  assert.deepEqual(await sync(db, first), { previous: {} });
  assert.equal((await sync(db, { mode: 'status' })).datasets.length, 4);
  assert.ok((await sync(db, { ...first, mode: 'finish' })).error);
  assert.equal((await read()).geography.secondary, null);
  const alt = page([[...f, 'AU']]);
  await db
    .prepare("INSERT INTO pages VALUES('country',1,?,?,?,?)")
    .bind(...alt)
    .run();
  assert.equal((await read()).geography.disagreement, null);
  await db
    .prepare("UPDATE datasets SET slot=1,published=?,records=1,blocks=1 WHERE family='country'")
    .bind(date)
    .run();
  const geoCheck = await read();
  assert.equal(geoCheck.geography.disagreement, true);
  assert.equal(geoCheck.risk.locationPenalty, 0);
  await db.prepare("UPDATE datasets SET published='2020-01-01' WHERE family='country'").run();
  assert.equal((await read()).geography.secondary, null);
  const partial = await read();
  assert.equal(partial.versions.country.expired, true);
  assert.equal(partial.geography.disagreement, null);
  assert.equal(partial.risk.score, 85);
  for (const [name, field] of Object.entries({
    risk: 'risk',
    reg: 'registry',
    geo: 'location',
    asn: 'network',
  })) {
    await db.prepare("UPDATE datasets SET published='2020-01-01' WHERE family=?").bind(name).run();
    const report = await read();
    assert.equal(report.versions[name].expired, true);
    assert.equal(report[field], null);
    assert.equal(report.risk, null);
    assert.equal(report.unavailable, 'stale');
    await db.prepare('UPDATE datasets SET published=? WHERE family=?').bind(date, name).run();
    assert.equal((await read()).risk.score, 85);
  }
});

test('rate keys rotate hourly, have separate secrets and never expose the raw address', async () => {
  const secret = 'testing-'.repeat(6);
  const tag = await limitTag('8.8.8.8', secret, 3600000);
  assert.match(tag, /^openip:[a-f0-9]{32}$/);
  assert.equal(tag, await limitTag('8.8.8.8', secret, 7199999));
  assert.notEqual(tag, await limitTag('8.8.8.8', secret, 7200000));
  assert.notEqual(tag, await limitTag('1.1.1.1', secret, 3600000));
  assert.notEqual(tag, await limitTag('8.8.8.8', secret + '2', 3600000));
  for (const header of ['x-openip', 'x-ipx']) {
    const req = new Request('https://huarun.win/ip', {
      method: 'POST',
      headers: {
        origin: 'https://huarun.win',
        [header]: 'lookup',
        'content-type': 'application/json',
        'cf-connecting-ip': '8.8.8.8',
      },
      body: '{}',
    });
    let observed;
    const result = await handle(req, {
      RATE_LIMIT_KEY: secret,
      QUERIES: {
        limit: async ({ key }) => {
          observed = key;
          return { success: false };
        },
      },
    });
    assert.equal(result.status, 429);
    assert.match(observed, /^openip:[a-f0-9]{32}$/);
    assert.equal(result.headers.get('set-cookie'), null);
  }
});
