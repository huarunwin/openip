import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, Radio, RefreshCw, ShieldCheck } from 'lucide-react';
import type { Report } from '../worker/query.ts';
import { withLiveEvidence } from '../shared/quality.ts';
import { checkBlocklists, type LiveCheck } from './blocklists.ts';
import { kindLabel, labelCountry, type T } from './client.ts';
import { sameFamily } from './measure.ts';
import type { useDiagnostics } from './diagnostics.tsx';

export function useLiveChecks(report: Report | null) {
  const pending = useRef<AbortController | null>(null);
  const [active, setActive] = useState(false);
  const [result, setResult] = useState<{ report: Report; value: LiveCheck } | null>(null);
  useEffect(() => {
    setActive(false);
    setResult(null);
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [report]);
  const live = result?.report === report ? result.value : null;
  async function start() {
    if (!report || report.v !== 4 || pending.current) return;
    const ctrl = (pending.current = new AbortController());
    setActive(true);
    setResult(null);
    try {
      const value = await checkBlocklists(report.ip, ctrl.signal);
      if (!ctrl.signal.aborted) setResult({ report, value });
    } catch {
      /* A new lookup cancels the old one. */
    } finally {
      if (pending.current === ctrl) {
        pending.current = null;
        setActive(false);
      }
    }
  }
  const hits = live?.results.filter((r) => r.status === 'listed').length ?? 0;
  const valid = live?.results.filter((r) => r.status !== 'unknown').length ?? 0;
  const extra = report?.risk && valid ? withLiveEvidence(report.risk.score, hits) : null;
  return { start, active, live, hits, valid, extra, score: extra?.score ?? report?.risk?.score };
}
type Checks = ReturnType<typeof useLiveChecks>;

export function LivePanel({ checks, t, en }: { checks: Checks; t: T; en: boolean }) {
  const { live, active, start, extra } = checks;
  return (
    <section className="live-check">
      <div className="strip-title">
        <h3>{t('实时黑名单', 'Live blocklists')}</h3>
        <button className="light-button run-live" disabled={active} onClick={() => void start()}>
          {active ? <RefreshCw className="rotate" /> : <ShieldCheck />}
          {active
            ? t('核验中', 'Checking')
            : live
              ? t('重新核验', 'Recheck')
              : t('核验黑名单', 'Check lists')}
        </button>
      </div>
      <p>
        {t(
          '点击后，Cloudflare DNS 会将反向 IPv4 地址发往 SpamCop（垃圾邮件）、DroneBL（滥用来源）和 Blocklist.de（近期攻击报告）。',
          'On click, Cloudflare DNS sends the reversed IPv4 address to SpamCop (spam), DroneBL (abuse) and Blocklist.de (recent attack reports).',
        )}
      </p>
      {live && (
        <div aria-live="polite" className="live-results">
          {live.results.map((r) => (
            <span
              key={r.name}
              className={
                'chip ' + (r.status === 'listed' ? 'warn' : r.status === 'clear' ? 'good' : '')
              }
            >
              {r.name} ·{' '}
              {r.status === 'listed'
                ? t('命中', 'Listed')
                : r.status === 'clear'
                  ? t('未命中', 'No hit')
                  : t('无法核验', 'Unavailable')}
            </span>
          ))}
          <small>
            {new Date(live.at).toLocaleTimeString(en ? 'en-GB' : 'zh-CN')} · {checks.valid}/
            {live.results.length} {t('来源可用', 'available')}
          </small>
          {checks.valid < live.results.length && (
            <small>
              {t(
                '未能核验的名单不参与扣分，也不算未命中。',
                'Unavailable sources are excluded from both scoring and negative results.',
              )}
            </small>
          )}
          {extra && checks.hits > 0 && (
            <small>
              {t('实时命中扣 ', 'Live listings −')}
              {extra.deduction}
              {t(' 分，最高 ', ' points, cap ')}
              {extra.ceiling}
              {t('，核验后 ', ' · adjusted ')}
              {extra.score} / 100
            </small>
          )}
        </div>
      )}
    </section>
  );
}

export function Breakdown({
  report,
  t,
  en,
  checks,
}: {
  report: Report;
  t: T;
  en: boolean;
  checks: Checks;
}) {
  const { risk: r, geography: g, category, versions: v } = report;
  const { live, hits, extra, score, valid } = checks;
  const shared = ['anycast', 'cdn'].includes(category.type);
  const known = (code: string | null) => labelCountry(code ?? undefined, en);
  const na = t('资料不足', 'Insufficient evidence');
  const dated = (source: string, date: string) => (
    <>
      {source} · <time dateTime={date}>{date}</time>
    </>
  );
  const primary = dated('DB-IP ' + known(g.primary), v.geo.date);
  const row = (label: string, source: ReactNode, n?: number) => (
    <div className="bill-row">
      <div>
        <b>{label}</b>
        <small>{source}</small>
      </div>
      <strong>{n == null ? '—' : n ? '−' + n : '0'}</strong>
    </div>
  );
  return (
    <div className="breakdown">
      <header className="strip-title">
        <h3>{t('质量分明细', 'Quality breakdown')} · v2</h3>
        <b>{score ?? '—'} / 100</b>
      </header>
      <p>
        {t(
          '从 100 分起算。IP 质量分不包含 DNS 或 WebRTC 泄露检测，网络隐私分需另行检测。',
          'Starts at 100. IP quality excludes DNS and WebRTC leak checks. Run diagnostics for the privacy score.',
        )}
      </p>
      {!r && (
        <p>
          {report.v === 6
            ? t('IPsum 仅覆盖 IPv4，IPv6 暂不评分。', 'IPsum only covers IPv4. IPv6 is unscored.')
            : t('评分数据过期或证据不足，暂停评分。', 'Scoring paused for stale or missing data.')}
        </p>
      )}
      <div className="bill">
        {row(
          t('地址名单', 'Address lists') + (r ? ' · ' + r.hits + t(' 份', ' hits') : ''),
          dated('IPsum', v.risk.date),
          r?.evidence,
        )}
        {row(
          t('同段其他地址', 'Other listed addresses') + (r ? ' · ' + r.neighbors + '/255' : ''),
          dated('IPsum /24', v.risk.date),
          r?.nearby,
        )}
        {row(
          kindLabel(category.type, en),
          category.resolver
            ? t('公开解析服务地址 · ', 'Published resolver · ') + category.resolver
            : dated('OpenASN', v.asn.date),
          r?.networkPenalty,
        )}
        {row(
          t('登记与定位', 'Registration vs. location'),
          <>
            {dated('RIR ' + known(g.registry), v.reg.date)} / {primary}
          </>,
          g.crossRegion === null ? undefined : r?.registrationPenalty,
        )}
        {row(
          t('两库地区差异', 'Country discrepancy'),
          <>
            {primary} /{' '}
            {g.secondary && v.country
              ? dated('sapics ' + known(g.secondary), v.country.date)
              : 'sapics ' + na}
          </>,
          g.disagreement === null ? undefined : r?.locationPenalty,
        )}
        {report.v === 4 &&
          row(
            t('实时黑名单', 'Live blocklists'),
            live
              ? hits +
                  t(' 项命中 · ', ' hits · ') +
                  valid +
                  '/' +
                  live.results.length +
                  ' ' +
                  t('可用', 'available')
              : t('未启动', 'Not run'),
            extra?.deduction,
          )}
        {extra && extra.ceiling < 100 && (
          <div className="bill-row">
            <b>{t('实时命中上限', 'Live listing cap')}</b>
            <strong>≤ {extra.ceiling}</strong>
          </div>
        )}
      </div>
      {(hits > 0 || (r && r.hits > 0)) && (
        <p className="note">
          {t(
            'IPsum 提供汇总次数，可能与实时名单重合。命中记录不代表独立事件，也不能确认当前用户有违规行为。',
            'IPsum counts can overlap with live sources. A listing does not establish who was responsible.',
          )}
        </p>
      )}
      {shared && (
        <p>
          {t(
            'Anycast 和 CDN 可在多地提供服务，登记与定位差异不扣分。',
            'Anycast and CDN locations may vary. No geographic deductions apply.',
          )}
        </p>
      )}
      {r && (
        <p>
          {t('仅按名单与网段', 'Lists and subnet only')} {r.listScore} ·{' '}
          {t('基础质量分', 'Base quality')} {r.score}
          {extra ? ' · ' + t('联网核验后', 'With live checks') + ' ' + extra.score : ''}
        </p>
      )}
      {report.v === 4 && <LivePanel checks={checks} t={t} en={en} />}
    </div>
  );
}

export function ExitOverview({
  report,
  runner,
  t,
}: {
  report: Report;
  runner: ReturnType<typeof useDiagnostics>;
  t: T;
}) {
  const rows = runner.data.exits;
  const active = runner.busy.includes('exits');
  const addresses = [report.ip, ...(rows ?? []).flatMap((x) => (x.ip ? [x.ip] : []))];
  const split = addresses.some((ip) => addresses.some((other) => sameFamily(ip, [other]) === false));
  const compared = addresses.some(
    (ip) => addresses.filter((a) => a.includes(':') === ip.includes(':')).length > 1,
  );
  return (
    <section className="panel span exit-overview">
      <div className="strip-title">
        <h2>
          <Radio />
          {t('多出口对照', 'Exit comparison')}
          {!active && rows && (
            <span className={'chip ' + (split ? 'warn' : compared ? 'good' : '')}>
              {split
                ? t('检测到分流', 'Multiple exits')
                : compared
                  ? t('同协议一致', 'Per-protocol match')
                  : t('证据不足', 'Inconclusive')}
            </span>
          )}
        </h2>
        <button
          className="light-button check-exits"
          disabled={!!runner.busy.length}
          onClick={() => void runner.run(['exits'])}
        >
          {active ? <RefreshCw className="rotate" /> : <ChevronRight />}
          {active
            ? t('检测中', 'Checking')
            : rows
              ? t('重测出口', 'Retest')
              : t('对照出口', 'Check exits')}
        </button>
      </div>
      {!rows || active ? (
        <p className="note">
          {t(
            '点击后连接 ipify 和 icanhazip，与本站看到的出口按 IPv4、IPv6 分别比较。',
            'On demand, compare this page with ipify and icanhazip by IP version.',
          )}
        </p>
      ) : (
        <div className="exit-grid">
          <div>
            <small>
              {t('本站连接', 'This page')} · IPv{report.v}
            </small>
            <b>{report.ip}</b>
          </div>
          {rows.map((x) => (
            <div key={x.source + x.v}>
              <small>
                {x.source} · IPv{x.v}
              </small>
              <b className={x.ip && sameFamily(x.ip, [report.ip]) === false ? 'caution' : ''}>
                {x.ip || t('未响应', 'No response')}
              </b>
            </div>
          ))}
        </div>
      )}
      {runner.failed.includes('exits') && (
        <p role="alert" className="note">
          {t('出口核验未完成，请稍后重测。', 'Exit checks failed. Try again later.')}
        </p>
      )}
    </section>
  );
}
