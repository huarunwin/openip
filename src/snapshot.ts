import { parseAddress, type Report } from '../worker/query.ts';
import { speedMB, type Measurements, type TestName } from './measure.ts';
import type { LiveCheck } from './blocklists.ts';
import { privacy } from './privacy.ts';
import { withLiveEvidence } from '../shared/quality.ts';
import { object } from './client.ts';

export const historyKey = 'openip:snapshots:v1';
export const legacyHistoryKey = 'ipx:snapshots:v1';
export const maxHistory = 20;
export const fields = [
  'ip',
  'country',
  'city',
  'asn',
  'org',
  'kind',
  'model',
  'score',
  'privacyScore',
  'dnsbl',
  'hits',
  'neighbors',
  'date',
  'exits',
  'dns',
  'rtc',
  'sites',
  'speedPlan',
  'download',
  'upload',
  'latency',
  'jitter',
  'loss',
] as const;
export type Field = (typeof fields)[number];
export type Snapshot = {
  id: string;
  when: number;
  self: boolean;
  values: Partial<Record<Field, string>> & { ip: string };
  stamp: Partial<Record<TestName, number>>;
};

export function snapshot(
  report: Report,
  data: Measurements,
  stamp: Snapshot['stamp'],
  live?: LiveCheck | null,
): Snapshot {
  const { ip, self, location, network, risk } = report;
  const values: Snapshot['values'] = {
    ip,
    country: location?.country,
    city: location?.city,
    asn: network?.asn ? 'AS' + network.asn : undefined,
    org: network?.org,
    kind: report.category?.type ?? network?.kind,
    model: risk?.version ? 'v' + risk.version : undefined,
    score: risk?.score.toString(),
    hits: risk?.hits.toString(),
    neighbors: risk?.neighbors.toString(),
    date: risk ? report.versions.risk.date : undefined,
  };
  if (live && live.ip === ip) {
    const hits = live.results.filter((r) => r.status === 'listed').length;
    if (risk) values.score = String(withLiveEvidence(risk.score, hits).score);
    values.dnsbl =
      live.results.map((r) => r.name + ' · ' + r.status).join('\n') +
      '\n' +
      new Date(live.at).toISOString();
  }
  if (self) {
    const assessment = privacy(report, data);
    if (assessment.score !== null) values.privacyScore = String(assessment.score);
    const { exits, resolvers, webRTC, connectivity, speed } = data;
    if (exits)
      values.exits = exits.map((r) => r.source + ' v' + r.v + ' · ' + (r.ip || '—')).join('\n');
    if (resolvers)
      values.dns =
        resolvers.lookups +
        '/12' +
        (resolvers.truncated ? ' · …' : '') +
        '\n' +
        resolvers.resolvers
          .map((r) => r.ip)
          .sort()
          .join('\n');
    if (webRTC) values.rtc = webRTC.ips.slice(0, 32).sort().join('\n') || '—';
    if (connectivity)
      values.sites = connectivity
        .map((r) => r.name + ' · ' + (r.ms === null ? '—' : r.ms + ' ms'))
        .join('\n');
    if (speed) {
      if (speed.plan) values.speedPlan = speedMB(speed.plan) + ' MB';
      for (const k of ['download', 'upload', 'latency', 'jitter'] as const) {
        if (speed[k] != null)
          values[k] = speed[k] + (k === 'download' || k === 'upload' ? ' Mbps' : ' ms');
      }
      if (speed.loss) values.loss = speed.loss.percent + '%';
    }
  }
  return { id: crypto.randomUUID(), when: Date.now(), self, values, stamp: self ? { ...stamp } : {} };
}

export function parseHistory(raw: string | null): Snapshot[] {
  if (!raw) return [];
  const rows = JSON.parse(raw);
  if (!Array.isArray(rows)) throw new Error('Invalid history');
  return rows.slice(0, maxHistory).filter((r): r is Snapshot => {
    const values = object(r?.values);
    return (
      typeof r?.id === 'string' &&
      Number.isSafeInteger(r.when) &&
      r.when > 0 &&
      r.when <= 8.64e15 &&
      typeof r.self === 'boolean' &&
      typeof values.ip === 'string' &&
      !!parseAddress(values.ip) &&
      Object.values(values).every((v) => typeof v === 'string' && v.length < 4096) &&
      !!r.stamp &&
      typeof r.stamp === 'object' &&
      Object.values(r.stamp).every((v) => typeof v === 'number' && v > 0 && v <= 8.64e15)
    );
  });
}
