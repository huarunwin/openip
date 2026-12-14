import { Layers, ShieldCheck } from 'lucide-react';
import type { Report } from '../worker/query.ts';
import { labelCountry, type T } from './client.ts';
import { LivePanel, type useLiveChecks } from './quality.tsx';
import { CheckRow } from './diagnostics.tsx';

const roles: Record<string, [string, string]> = {
  access_provider: ['接入运营商', 'Access provider'],
  content_network: ['内容网络', 'Content network'],
  major_transit: ['大型传输网络', 'Major transit'],
  midsize_transit: ['中型传输网络', 'Midsize transit'],
  stub: ['末端网络', 'Stub network'],
  tier1_transit: ['一级骨干网络', 'Tier 1 transit'],
};
export function CountryMatch({ disagreement, t }: { disagreement: boolean | null; t: T }) {
  return (
    <b className={'chip ' + (disagreement ? 'warn' : disagreement === false ? 'good' : '')}>
      {disagreement === null
        ? t('来源不足', 'Insufficient data')
        : disagreement
          ? t('地区有分歧', 'Different regions')
          : t('两库一致', 'Countries match')}
    </b>
  );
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
  const { ip, network: n, location, geography: g, registry, risk, v, versions } = report;
  const region = (code: string | null) => labelCountry(code ?? undefined, en);
  const date = (source: keyof typeof versions) => {
    const value = versions[source]?.date;
    return (
      value && (
        <>
          <time dateTime={value}>{value}</time>
          {versions[source]?.expired && <span className="caution"> · {t('已过期', 'Expired')}</span>}
        </>
      )
    );
  };
  const city = [location?.region, location?.city]
    .filter((s, i, a) => s && a.indexOf(s) === i)
    .join(' · ');
  const mark = (flag?: boolean) =>
    flag === undefined ? '—' : flag ? t('匹配', 'Listed') : t('未匹配', 'No match');
  const known = n && n.kind !== 'unknown';
  const role = n?.role ? roles[n.role] : null;
  const deduction = (count: number) => (count ? ' · −' + count : '');
  return (
    <>
      <section className="panel diag-card comparison">
        <div className="strip-title">
          <h2>
            <Layers />
            {t('多库对照', 'IP comparison')}
          </h2>
          <CountryMatch disagreement={g.disagreement} t={t} />
        </div>
        <p className="note">
          <b>{ip}</b>
          {t(
            ' · 使用本站快照，展开对照不发起新请求。',
            ' · Uses the current lookup. No additional requests.',
          )}
        </p>
        <div className="results">
          <CheckRow label="DB-IP Lite" hint={date('geo')}>
            {region(g.primary)}
            {city && <small>{city}</small>}
          </CheckRow>
          <CheckRow label="sapics" hint={date('country')}>
            {region(g.secondary)}
          </CheckRow>
        </div>
        <p className="note">
          {t(
            '仅比较两个定位库的国家或地区。城市由 DB-IP 估算。',
            'Only country estimates are compared. DB-IP provides the city estimate.',
          )}
        </p>
        <div className="results">
          <CheckRow label={t('登记地 · RIR', 'Registration · RIR')} hint={date('reg')}>
            {region(g.registry)}
            {registry?.name && <small>{registry.name.toUpperCase()}</small>}
          </CheckRow>
          <CheckRow label="OpenASN" hint={date('asn')}>
            {n?.asn ? 'AS' + n.asn : '—'}
            {n?.org && <small>{n.org}</small>}
          </CheckRow>
        </div>
        <p className="note">
          {t(
            '登记地和网络归属单独列出，无法据此确定设备位置。',
            'Registration and network ownership alone cannot establish the device location.',
          )}
        </p>
      </section>
      <section className="panel diag-card evidence">
        <h2>
          <ShieldCheck />
          {t('质量分析', 'Quality signals')}
        </h2>
        <div className="results">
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
            '评分明细见仪表盘。仅凭运营商类型无法确认家庭宽带。',
            'See the dashboard for deductions. An ISP label alone cannot confirm a home connection.',
          )}
        </p>
        {v === 4 && <LivePanel checks={checks} t={t} en={en} />}
      </section>
    </>
  );
}
