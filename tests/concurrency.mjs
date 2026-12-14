// Small, bounded local integration test. Keep redirects and non-loopback hosts out.
import assert from 'node:assert/strict';

const origin = process.argv[2] ?? 'http://localhost:4000';
assert.match(origin, /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/);
const samples = [
  ['8.8.8.8', 15169],
  ['1.1.1.1', 13335],
  ['2606:4700:4700::1111', 13335],
  ['2001:4860:4860::8888', 15169],
];
const concurrency = 8;
const elapsed = [];
let completed = 0;
for (let round = 0; round < 4; round++) {
  await Promise.all(
    Array.from({ length: concurrency }, async (_, i) => {
      const [ip, asn] = samples[(round + i) % samples.length];
      const start = performance.now();
      const response = await fetch(origin + '/ip', {
        method: 'POST',
        headers: { origin, 'Content-Type': 'application/json', 'X-OpenIP': 'lookup' },
        redirect: 'error',
        body: JSON.stringify({ ip }),
        signal: AbortSignal.timeout(15000),
      });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('set-cookie'), null);
      const data = await response.json();
      elapsed.push(performance.now() - start);
      assert.equal(data.ip, ip);
      assert.equal(data.network.asn, asn);
      assert.equal(data.self, false);
      assert.equal(data.risk === null, ip.includes(':'));
      assert.deepEqual(Object.keys(data.versions).sort(), ['asn', 'country', 'geo', 'reg', 'risk']);
      completed++;
    }),
  );
}
elapsed.sort((a, b) => a - b);
const at = (quantile) => Math.round(elapsed[Math.ceil(elapsed.length * quantile) - 1]);
console.log('Local Worker and D1', { concurrency, completed, p50_ms: at(0.5), p95_ms: at(0.95) });
