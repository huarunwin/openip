import { types, decode, type Family } from './query.ts';

const enc = new TextEncoder();
async function sha(text: string) {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const integer = (n: number) => Number.isSafeInteger(n) && n > 0;
const startKey = (x: string) => typeof x === 'string' && /^(4[a-f0-9]{8}|6[a-f0-9]{32})$/.test(x);
interface Action {
  mode: 'begin' | 'write' | 'finish';
  family: Family;
  version: string;
  published: string;
  records: number;
  blocks: number;
  remove?: string[];
  pages?: [string, string, number, string][];
}
interface Dataset {
  version: string;
  published: string;
  pending: string | null;
  slot: number;
  records: number;
}

export async function authorized(header: string | null, key: string | undefined) {
  if (!header || !key || key.length < 40 || header.length > 150) return false;
  const a = await sha(header),
    b = await sha('Bearer ' + key);
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

// Only staged pages are writable. A late request cannot overwrite a newly active slot.
export async function sync(db: D1Database, action: Action | { mode: 'status' }) {
  if (action.mode === 'status') {
    const { results } = await db
      .prepare(
        'SELECT family,published,version,records,blocks FROM datasets WHERE records > 0 ORDER BY family',
      )
      .all();
    return { datasets: results };
  }
  const { family, version, mode, published, records, blocks } = action;
  const bad = { error: 'invalid_snapshot' };
  if (
    !types.includes(family) ||
    typeof version !== 'string' ||
    !/^[a-f0-9]{64}$/.test(version) ||
    !integer(records) ||
    !integer(blocks) ||
    typeof published !== 'string' ||
    !/^20\d\d-\d\d-\d\d$/.test(published) ||
    !Number.isFinite(Date.parse(published)) ||
    new Date(published).toISOString().slice(0, 10) !== published ||
    Date.parse(published) > Date.now() + 86400000 ||
    blocks > 12500
  )
    return bad;
  // A four-source installation can stage its first country snapshot without taking lookups offline.
  if (family === 'country') {
    if (records < 400000 || Date.now() - Date.parse(published) > 7 * 86400_000) return bad;
    if (mode === 'begin')
      await db
        .prepare(
          "INSERT OR IGNORE INTO datasets (family,slot,version,published,records,blocks,pending) VALUES ('country',0,'','',0,0,NULL)",
        )
        .run();
  }
  const live = await db.prepare('SELECT * FROM datasets WHERE family=?').bind(family).first<Dataset>();
  if (
    !live ||
    live.published > published ||
    records < live.records * 0.72 ||
    (live.records > 0 && records > live.records * 1.5)
  )
    return bad;
  if (live.version === version && live.published === published) return { current: true };
  const target = 1 - live.slot;
  if (mode === 'begin') {
    const update = await db
      .prepare('UPDATE datasets SET pending=? WHERE family=? AND version=? AND slot=?')
      .bind(version, family, live.version, live.slot)
      .run();
    if (update.meta.changes !== 1) return bad;
    const { results } = await db
      .prepare('SELECT start,digest FROM pages WHERE family=? AND slot=?')
      .bind(family, target)
      .all<{ start: string; digest: string }>();
    return { previous: Object.fromEntries(results.map((x) => [x.start, x.digest])) };
  }
  if (live.pending !== version) return bad;
  if (mode === 'write') {
    const pages = action.pages ?? [],
      remove = action.remove ?? [];
    if (!Array.isArray(pages) || !Array.isArray(remove) || pages.length + remove.length > 32)
      return bad;
    const guard = 'EXISTS(SELECT 1 FROM datasets WHERE family=? AND pending=? AND slot=?)';
    const batch = [];
    for (const key of remove) {
      if (!startKey(key)) return bad;
      batch.push(
        db
          .prepare('DELETE FROM pages WHERE family=? AND slot=? AND start=? AND ' + guard)
          .bind(family, target, key, family, version, live.slot),
      );
    }
    for (const [key, h, n, body] of pages) {
      if (
        !startKey(key) ||
        !integer(n) ||
        n > 1400 ||
        typeof body !== 'string' ||
        body.length > 56000 ||
        (await sha(body)) !== h
      )
        return bad;
      const rows = await decode(body);
      if (!Array.isArray(rows) || rows.length !== n || rows[0][0] !== key) return bad;
      batch.push(
        db
          .prepare('INSERT OR REPLACE INTO pages SELECT ?,?,?,?,?,? WHERE ' + guard)
          .bind(family, target, key, h, n, body, family, version, live.slot),
      );
    }
    if (!batch.length) return bad;
    const updates = await db.batch(batch);
    if (updates.some((r, i) => !r.success || (i >= remove.length && r.meta.changes !== 1)))
      throw new Error('Page write failed');
    return { accepted: batch.length };
  }
  if (mode !== 'finish') return bad;
  const { results } = await db
    .prepare('SELECT start,digest,n FROM pages WHERE family=? AND slot=? ORDER BY start')
    .bind(family, target)
    .all<{ start: string; digest: string; n: number }>();
  const actual = await sha(results.map((r) => r.start + ':' + r.digest + ':' + r.n + '\n').join(''));
  if (
    results.length !== blocks ||
    actual !== version ||
    results.reduce((a, r) => a + r.n, 0) !== records
  )
    return bad;
  const update = await db
    .prepare(
      `UPDATE datasets SET slot=?, version=?, published=?, records=?, blocks=?, pending=NULL
    WHERE family=? AND slot=? AND version=? AND pending=?`,
    )
    .bind(target, version, published, records, blocks, family, live.slot, live.version, version)
    .run();
  return update.meta.changes === 1 ? { current: true } : bad;
}
