import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
const site = 'https://huarun.win';
const lookupHeaders = { 'content-type': 'application/json', origin: site, 'x-openip': 'lookup' };
let count = 0;
async function check(path, status, init = {}) {
  const r = await fetch(new URL(path, site), { redirect: 'manual', ...init });
  assert.equal(r.status, status, (init.method || 'GET') + ' ' + path);
  if (path === '/ip') {
    assert.match(r.headers.get('cache-control'), /no-store/);
    assert.match(r.headers.get('x-robots-tag'), /noindex/);
    assert.ok(!r.headers.has('access-control-allow-origin'));
  }
  count++;
  return r;
}
async function post(data, status, headers = lookupHeaders) {
  const r = await check('/ip', status, { method: 'POST', body: JSON.stringify(data), headers });
  assert.equal(r.headers.get('set-cookie'), null);
  return r.json();
}
const home = await check('/ip', 200);
assert.doesNotMatch(home.headers.get('content-security-policy'), /ipwho\.is|ipapi\.is/i);
const html = await home.text();
assert.match(html, /<title>OpenIP/);
assert.match(html, /\/ip\/assets\/openip\.svg/);
assert.doesNotMatch(html, /private repository|IPX ·|beacon\.min\.js|googletagmanager|posthog/i);
assert.match(await (await check('/ip/assets/licenses.txt', 200)).text(), /^MIT License/);
assert.equal((await check('/ip/', 308)).headers.get('location'), '/ip');
for (const path of [
  '/ipx',
  '/openip',
  '/ip/index.html',
  '/ip/api',
  '/ip/api/me',
  '/ip/assets/',
  '/ip/private',
  '/ip?test=1',
])
  await check(path, 404);
for (const path of ['/', '/vps', '/sitemap.xml']) {
  const text = await (await check(path, 200)).text();
  assert.doesNotMatch(text, /(?:href=["']|<loc>)(?:https?:\/\/huarun\.win)?\/ip(?:[/"'?#<]|$)/iu);
}
assert.match((await check('/favicon.svg', 200)).headers.get('content-type'), /image\/svg/);
await check('/ip', 405, { method: 'OPTIONS' });
await post({}, 403, {});
await post({}, 403, { ...lookupHeaders, origin: 'https://example.org' });
await post({ mode: 'status' }, 404, {
  'Content-Type': 'application/vnd.openip.sync+json',
  Authorization: 'Bearer invalid',
});
await post({ ip: '8.8.8.8' }, 415, { ...lookupHeaders, 'content-type': 'text/plain' });
for (const data of [
  { ip: '192.168.1.1' },
  { ip: '::1' },
  { url: 'https://example.org' },
  { ip: 'a'.repeat(300) },
])
  await post(data, 400);
const self = await post({}, 200, { ...lookupHeaders, 'x-forwarded-for': '192.0.2.30' });
assert.ok(self.self && self.ip && self.ip !== '192.0.2.30');
for (const [ip, asn] of [
  ['8.8.8.8', 15169],
  ['1.1.1.1', 13335],
  ['2606:4700:4700::1111', 13335],
  ['2001:4860:4860::8888', 15169],
]) {
  const r = await post({ ip }, 200);
  assert.ok(!r.self);
  assert.equal(r.network.asn, asn);
  assert.equal(r.ip, ip);
  assert.equal(r.category.type, 'anycast');
  assert.ok(r.geography.secondary);
  if (r.risk) {
    assert.equal(r.risk.version, 2);
    assert.equal(r.risk.networkPenalty, 15);
    assert.equal(r.risk.score, Math.max(0, r.risk.listScore - 15));
  }
  assert.ok(Object.values(r.versions).every((v) => v.expired === false));
  assert.equal(r.risk === null, ip.includes(':'));
  assert.deepEqual(Object.keys(r.versions).sort(), ['asn', 'country', 'geo', 'reg', 'risk']);
}
if (
  existsSync('data/ipsum.txt') &&
  existsSync('data/risk.json') &&
  self.versions.risk.version === JSON.parse(readFileSync('data/risk.json')).version.slice(0, 10)
) {
  const lines = readFileSync('data/ipsum.txt', 'utf8')
    .split('\n')
    .filter((x) => /^\d/.test(x));
  const [ip, hits] = lines[0].split(/\s+/);
  const prefix = ip.slice(0, ip.lastIndexOf('.') + 1);
  const r = await post({ ip }, 200);
  assert.equal(r.risk.hits, Number(hits));
  assert.equal(r.risk.neighbors, lines.filter((x) => x.startsWith(prefix)).length - 1);
  assert.ok(r.risk.score < 100);
  console.log('Verified list counts and /24 against the matching source');
}
console.log('Passed', count, 'production checks. No IPs logged.');
