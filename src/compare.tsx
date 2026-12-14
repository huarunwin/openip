import { useEffect, useRef, useState } from 'react';
import { Database, Layers, RefreshCw, ShieldCheck } from 'lucide-react';
import { getCountryCode } from 'countries-list';
import { parseAddress, type Report } from '../worker/query.ts';
import { cleanRequest, object, field as text, labelCountry, type T } from './client.ts';
import { LivePanel, type useLiveChecks } from './quality.tsx';
import { CheckRow } from './diagnostics.tsx';

type RecordView = {
  source: string;
  country?: string;
  region?: string;
  city?: string;
  asn?: number | null;
  organization?: string;
  zone?: string;
  failed?: boolean;
};

const roles: Record<string, [string, string]> = {
  access_provider: ['接入运营商', 'Access provider'],
  content_network: ['内容网络', 'Content network'],
  major_transit: ['大型传输网络', 'Major transit'],
  midsize_transit: ['中型传输网络', 'Midsize transit'],
  stub: ['末端网络', 'Stub network'],
  tier1_transit: ['一级骨干网络', 'Tier 1 transit'],
};
const providers = ['ipwho.is', 'ipapi.is'] as const;

async function read(
  source: (typeof providers)[number],
  ip: string,
  signal: AbortSignal,
): Promise<RecordView> {
  const url =
    (source === 'ipwho.is' ? 'https://ipwho.is/' : 'https://api.ipapi.is/?q=') + encodeURIComponent(ip);
  try {
    const response = await fetch(url, {
      ...cleanRequest,
      signal: AbortSignal.any([signal, AbortSignal.timeout(7500)]),
    });
    if (!response.ok) throw new Error();
    const r = object(await response.json());
    const loc = object(r.location),
      conn = object(r.connection);
    if (parseAddress(text(r.ip))?.ip !== ip || r.success === false || r.error) throw new Error();
    const country =
      text(r.country_code || loc.country_code).toUpperCase() || getCountryCode(text(r.country)) || '';
    const asn = Number(conn.asn ?? object(r.asn).asn ?? text(r.asn).match(/^AS(\d+)\b/)?.[1]);
    const city = text(r.city || loc.city);
    if (!country && !asn && !city) throw new Error();
    return {
      source,
      country,
      city,
      region: text(r.region || loc.state),
      zone: text(object(r.timezone).id || r.timezone || loc.timezone),
      asn: Number.isSafeInteger(asn) ? asn : null,
      organization: text(conn.org || object(r.company).name || r.company),
    };
  } catch {
    return { source, failed: true };
  }
}

export function Compare({
  report,
  t,
  en,
  checks,
}: {
  report: Report;
  t: T;
  en: boolean;
  checks: ReturnType<typeof useLiveChecks>;
}) {
  const [items, setItems] = useState<RecordView[]>([]);
  const [running, setRunning] = useState(false);
  const request = useRef<AbortController | null>(null);
  const { ip, network: n, location: g, registry, risk, v } = report;
  useEffect(() => () => request.current?.abort(), []);
  async function start() {
    const controller = (request.current = new AbortController());
    setRunning(true);
    setItems([]);
    await Promise.all(
      providers.map(async (source) => {
        const result = await read(source, ip, controller.signal);
        if (!controller.signal.aborted) setItems((prev) => [...prev, result]);
      }),
    );
    if (!controller.signal.aborted) setRunning(false);
  }
  const rows: RecordView[] = [
    {
      source: 'DB-IP · OpenASN',
      country: g?.country,
      region: g?.region,
      city: g?.city,
      asn: n?.asn,
      organization: n?.org,
    },
    {
      source: 'sapics · user-country',
      country: report.geography.secondary ?? undefined,
      failed: !report.geography.secondary,
    },
    ...items,
  ];
  const consistency = (field: 'country' | 'asn' | 'city') => {
    const values = rows
      .map((r) =>
        String(r[field] || '')
          .trim()
          .toLowerCase(),
      )
      .filter(Boolean);
    if (values.length < 2) return t('来源不足', 'Insufficient data');
    return new Set(values).size === 1 ? t('一致', 'Match') : t('有差异', 'Differs');
  };
  const mark = (flag?: boolean) =>
    flag === undefined ? '—' : flag ? t('匹配', 'Listed') : t('未匹配', 'No match');
  const known = n && n.kind !== 'unknown';
  const role = n?.role ? roles[n.role] : null;
  const deduction = (count: number) => (count ? ' · −' + count : '');
  return (
    <>
      <section className="panel diag-card comparison">
        <h2>
          <Layers />
          {t('多库对照', 'IP comparison')}
        </h2>
        <p className="note">
          {t(
            '下方已对照本站快照。开始联网后，浏览器会把 ',
            'Local data is shown below. Starting sends ',
          )}
          <b>{ip}</b>
          {t(
            ' 发给 ipwho.is 和 ipapi.is。城市为估计值，名称译法也可能不同。',
            ' to ipwho.is and ipapi.is. City estimates and spellings can differ.',
          )}
        </p>
        <button className="solid" disabled={running} onClick={() => void start()}>
          {running ? <RefreshCw className="rotate" /> : <Database />}
          {running
            ? t('查询中', 'Checking')
            : items.length
              ? t('重新对照', 'Retry')
              : t('开始对照', 'Compare IP')}
        </button>
        <div className="results" aria-live="polite">
          {rows.map((r) => (
            <CheckRow key={r.source} label={r.source} hint={r.zone}>
              {r.failed ? (
                t('暂不可用', 'Unavailable')
              ) : (
                <>
                  {[r.country ? labelCountry(r.country, en) : '', r.region, r.city]
                    .filter((v, i, a) => v && a.indexOf(v) === i)
                    .join(' · ') || '—'}
                  <small>
                    {[r.asn ? 'AS' + r.asn : '', r.organization].filter(Boolean).join(' · ')}
                  </small>
                </>
              )}
            </CheckRow>
          ))}
        </div>
        {!running && (
          <div className="site-grid">
            {(['country', 'city', 'asn'] as const).map((k, i) => (
              <div key={k}>
                <strong>{[t('地区', 'Region'), t('城市', 'City'), 'ASN'][i]}</strong>
                <span>{consistency(k)}</span>
              </div>
            ))}
          </div>
        )}
      </section>
      <section className="panel diag-card evidence">
        <h2>
          <ShieldCheck />
          {t('质量分析', 'Quality signals')}
        </h2>
        <div className="results">
          <CheckRow label={t('地址登记', 'Registration')} hint={registry?.name.toUpperCase()}>
            {labelCountry(registry?.country, en)}
          </CheckRow>
          <CheckRow label={t('网络角色', 'Network role')}>{role ? t(...role) : '—'}</CheckRow>
          <CheckRow label={t('数据中心标记', 'Hosting flag')}>
            {mark(known ? n.dc : undefined)}
          </CheckRow>
          <CheckRow label={t('CDN 标记', 'CDN flag')}>{mark(known ? n.cdn : undefined)}</CheckRow>
          <CheckRow label={t('VPN 网段', 'VPN range')}>
            {mark(known && v === 4 ? n.vpn : undefined)}
          </CheckRow>
          <CheckRow label={t('本 IP 命中', 'Address hits')} hint="IPsum">
            {risk ? risk.hits + t(' 份', ' lists') + deduction(risk.evidence) : t('无评分', 'Unscored')}
          </CheckRow>
          <CheckRow label={t('其他标记地址', 'Other listed IPs')} hint={v === 4 ? '/24' : ''}>
            {risk ? risk.neighbors + ' / 255' + deduction(risk.nearby) : '—'}
          </CheckRow>
        </div>
        <p className="note">
          {t(
            '评分明细见仪表盘。外部定位仅供对照，不改变分数。住宅运营商并不代表已核实家宽。',
            'See the dashboard for deductions. External geolocation does not change the score. An ISP label does not confirm a home connection.',
          )}
        </p>
        {v === 4 && <LivePanel checks={checks} t={t} en={en} />}
      </section>
    </>
  );
}
