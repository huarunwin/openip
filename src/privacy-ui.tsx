import { ChevronRight, ShieldCheck } from 'lucide-react';
import type { T } from './client.ts';
import type { Privacy } from './privacy.ts';

type Props = { result: Privacy; active: boolean; t: T };
const label = (r: Privacy, t: T) =>
  ({
    idle: t('待检测', 'Not tested'),
    unknown: r.together ? t('证据不足', 'Inconclusive') : t('待一键检测', 'Run full check'),
    exposed: t('疑似泄露', 'Possible leak'),
    dns: t('核对 DNS', 'Review DNS'),
    split: t('存在分流', 'Split routing'),
    clear: t('未见异常', 'No issue seen'),
  })[r.status];
export function PrivacyMetric({ result: r, active, t, show }: Props & { show: () => void }) {
  const title = t('网络隐私分', 'Privacy score');
  return (
    <section className="panel privacy-metric" data-state={active ? 'idle' : r.status}>
      <h2>
        <ShieldCheck />
        {title}
        <button
          className="icon inspect"
          aria-label={t('查看网络隐私检测', 'View network privacy checks')}
          onClick={show}
        >
          <ChevronRight />
        </button>
      </h2>
      <div className="figure">
        {active || r.score === null ? (
          '—'
        ) : (
          <>
            {r.score}
            <small>/ 100</small>
          </>
        )}
      </div>
      <p>
        <button className="score-link" onClick={show}>
          {active
            ? t('检测中', 'Checking')
            : r.status === 'idle'
              ? t('查看检测项', 'View tests')
              : label(r, t)}
          <ChevronRight />
        </button>
      </p>
      <div className="privacy-meter" aria-hidden="true">
        {Array.from({ length: 20 }, (_, i) => (
          <i key={i} className={!active && r.score !== null && r.score > i * 5 ? 'filled' : ''} />
        ))}
      </div>
    </section>
  );
}

export function PrivacySummary({ result: r, active, t }: Props) {
  if (!active && r.status === 'idle') return null;
  const { deductions: d, missing: m } = r;
  const needs = [
    m.exits ? t('同协议出口', 'same-family exit') : '',
    m.dns ? t('完整 DNS 观测', 'DNS evidence') : '',
    m.rtc ? t('WebRTC 对照', 'comparable WebRTC results') : '',
  ]
    .filter(Boolean)
    .join(t('、', ', '));
  const flag = (text: string, warn: boolean, cost: number) => (
    <span className={warn ? 'evidence-flag caution' : 'evidence-flag'}>
      {text}
      {r.score !== null && cost > 0 ? ' −' + cost : ''}
    </span>
  );
  return (
    <section className="privacy-report span" data-state={active ? 'idle' : r.status} aria-live="polite">
      <div className="strip-title">
        <h2>
          <ShieldCheck />
          {t('网络隐私分', 'Privacy score')}
          {!active && r.score !== null && <strong>{r.score} / 100</strong>}
        </h2>
        <b>{active ? t('正在核对', 'Checking') : label(r, t)}</b>
      </div>
      {active ? (
        <p className="note">
          {t(
            '等待本轮出口、DNS 和 WebRTC 结果。',
            'Waiting for this round of exit, DNS and WebRTC results.',
          )}
        </p>
      ) : (
        <>
          {r.together && (
            <div className="privacy-flags">
              {flag(
                r.extra
                  ? t('WebRTC 额外公网地址', 'Extra WebRTC address')
                  : m.rtc
                    ? t('WebRTC 待确认', 'WebRTC unknown')
                    : t('WebRTC 匹配已知出口', 'WebRTC matches a known exit'),
                r.extra,
                d.extra,
              )}
              {r.local && flag(t('局域网地址可见', 'Local IP visible'), true, d.local)}
              {flag(
                r.offRegion
                  ? t('DNS 地区不同', 'DNS region differs')
                  : m.dns
                    ? t('DNS 待确认', 'DNS unknown')
                    : t('DNS 地区一致', 'DNS region matches'),
                !!r.offRegion,
                d.dns,
              )}
              {flag(
                r.split
                  ? t('多出口分流', 'Multiple exits')
                  : m.exits
                    ? t('出口待确认', 'Exits unknown')
                    : t('同协议出口一致', 'Exits match'),
                r.split,
                d.split,
              )}
              {!r.ipv6 && flag(t('IPv6 出口未测得', 'IPv6 exit not observed'), false, 0)}
            </div>
          )}
          {r.extra && (
            <p className="note">
              {t(
                '网页可通过 WebRTC 看到已知出口以外的公网地址，无法仅凭这点确认它是家庭宽带地址。',
                'WebRTC exposed a public address outside the observed exits. It may not be a residential address.',
              )}
            </p>
          )}
          {r.local && (
            <p className="note">
              {t(
                '浏览器返回了明文局域网候选地址，仅在本机计数。',
                'The browser returned private addresses. Only counts are shown.',
              )}
            </p>
          )}
          {!!r.offRegion && (
            <p className="note">
              {t(
                '部分解析器与本站出口定位地区不同。若只应使用指定 DNS，请核对解析服务商。',
                'Some resolvers are outside the page exit regions. Check whether you expect these providers.',
              )}
            </p>
          )}
          {r.score === null && (
            <p className="note">
              {r.together
                ? t('缺少', 'Missing ') + needs + t('，本轮暂不评分。', '. No score for this round.')
                : t(
                    '单项测试不合并计分。点击「一键检测」获取同一轮结果。',
                    'Run all checks for a score. Separate tests are never combined.',
                  )}
            </p>
          )}
          <details className="privacy-rules">
            <summary>{t('隐私分如何计算', 'How privacy is scored')}</summary>
            <p className="note">
              {t(
                '按单一出口的预期从 100 分起算。WebRTC 出现额外公网地址扣 50 分，明文局域网地址扣 20 分，同协议出口不同扣 15 分，DNS 解析器地区与本站出口所有已知定位均不符扣 15 分。每项最多扣一次。',
                'Start at 100 for a single expected exit. Deduct 50 for an extra public WebRTC address, 20 for a visible private address, 15 for different exits on the same protocol and 15 for DNS outside the known page regions. Each deduction applies once.',
              )}
            </p>
            <p className="note">
              {t(
                '仅评估本轮可对照的协议，分流和跨区 DNS 可能符合你的设置。高分不能保证匿名，未测得的 IPv6 仍未知。IP 质量分独立计算。',
                'Only observed protocols are assessed. Split routes and remote DNS can be intentional. A high score cannot guarantee anonymity. Untested IPv6 remains unknown. IP quality is separate.',
              )}
            </p>
          </details>
        </>
      )}
    </section>
  );
}
