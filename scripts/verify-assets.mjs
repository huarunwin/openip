import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const manifest = JSON.parse(readFileSync('dist/assets.sha256.json'));
const files = readdirSync('dist/client', { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile())
  .map(
    (f) => f.parentPath.slice('dist/client/'.length) + (f.parentPath === 'dist/client' ? '' : '/') + f.name,
  );
assert.deepEqual(files.sort(), Object.keys(manifest).sort());
const config = JSON.parse(readFileSync('wrangler.jsonc'));
const rules = config.assets.run_worker_first;
assert.equal(config.assets.directory, './dist/client');
assert.ok(rules.includes('!/ip/assets/*'));
for (const ext of ['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'svg', 'ico'])
  assert.ok(rules.includes('!/*.' + ext));
for (const [key, hash] of Object.entries(manifest)) {
  const local = readFileSync('dist/client/' + key);
  const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
  assert.equal(sha(local), hash, key);
  if (key === '_headers' || !process.argv[2]) continue;
  const url = new URL(key === 'ip/index.html' ? '/ip' : '/' + key, process.argv[2]);
  for (const method of ['GET', 'HEAD']) {
    const r = await fetch(url, { method, redirect: 'error' });
    assert.equal(r.status, 200, method + ' ' + key);
    assert.match(r.headers.get('x-robots-tag') || '', /noindex/);
    if (key.endsWith('.svg')) assert.match(r.headers.get('content-type'), /^image\/svg\+xml/);
    if (method === 'GET') assert.equal(sha(new Uint8Array(await r.arrayBuffer())), hash, key);
    else assert.equal(r.body, null);
  }
}
console.log('Verified', files.length, 'manifest entries', process.argv[2] || 'locally');
