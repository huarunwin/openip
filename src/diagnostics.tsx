import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  ChevronRight,
  CircleHelp,
  Clock3,
  Database,
  Gauge,
  Globe,
  Languages,
  Monitor,
  Network,
  Play,
  Radio,
  RefreshCw,
  Router,
  ShieldCheck,
  Signal,
  Timer,
  Waves,
  X,
  type LucideIcon,
} from 'lucide-react';
import { getCountriesForTimezone } from 'countries-and-timezones';
import { countries } from 'countries-list';
import { queryIP, labelCountry, type T } from './client.ts';
import { privacy, candidateRoute, resolverNetworks } from './privacy.ts';
import { PrivacySummary } from './privacy-ui.tsx';
import {
  deadline,
  measurements,
  sameFamily,
  privacyTests,
  speedPlans,
  speedMB,
  type SpeedPlan,
  type ProbeError,
  type SpeedPhase,
  type Measurements,
  type TestName,
} from './measure.ts';
import type { Report } from '../worker/query.ts';

import { websites } from '../shared/targets.ts';
const standard: TestName[] = [...privacyTests, 'connectivity'];

export function useDiagnostics(own: Report | null, refresh: (report: Report | null) => void) {
  const [data, setData] = useState<Measurements>({});
  const [busy, setBusy] = useState<TestName[]>([]);
  const [failed, setFailed] = useState<TestName[]>([]);
  const [stamp, setStamp] = useState<Partial<Record<TestName, number>>>({});
  const [plan, setPlan] = useState<SpeedPlan>('light');
  const [stage, setStage] = useState<{ phase: SpeedPhase; round: number } | null>(null);
  const active = useRef<AbortController | null>(null);
  const baseline = useRef(own?.ip);
  // An in-flight self check must respect a manual query performed on another tab.
  const onExit = useRef(refresh);
  useEffect(() => {
    onExit.current = refresh;
  }, [refresh]);
  function reset(ip: string | undefined, privacyRun?: Measurements['privacyRun']) {
    baseline.current = ip;
    setData({ privacyRun });
    setFailed([]);
    setStamp({});
  }
  useEffect(() => {
    if (own?.ip !== baseline.current) {
      stop();
      reset(own?.ip);
    }
  }, [own?.ip]);
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );
  async function run(names: TestName[]) {
    if (active.current) return;
    const controller = (active.current = new AbortController());
    const { signal } = controller;
    setBusy(names);
    setStage(null);
    // Invalidate the old score even if this check is stopped during the exit lookup.
    const privacyRun = privacyTests.every((k) => names.includes(k))
      ? 'combined'
      : privacyTests.find((k) => names.includes(k));
    setFailed((prev) => prev.filter((k) => !names.includes(k)));
    setData((prev) => {
      const next = { ...prev };
      if (privacyRun) next.privacyRun = privacyRun;
      for (const k of names) delete next[k];
      return next;
    });
    setStamp((prev) => {
      const next = { ...prev };
      for (const k of names) delete next[k];
      return next;
    });
    // Recheck this page's exit after a network change. Manual targets are never baselines.
    const latest = await queryIP('', deadline(signal, 9000)).catch(() => null);
    if (signal.aborted) return;
    if (latest?.ip !== baseline.current) reset(latest?.ip, privacyRun);
    onExit.current(latest);
    await Promise.all(
      names.map(async (k) => {
        try {
          const result =
            k === 'speed'
              ? await measurements.speed(
                  signal,
                  (phase, round) => {
                    if (!signal.aborted) setStage({ phase, round });
                  },
                  plan,
                )
              : await measurements[k](signal);
          if (!signal.aborted) {
            setData((prev) => ({ ...prev, [k]: result }));
            setStamp((prev) => ({ ...prev, [k]: Date.now() }));
          }
        } catch {
          if (!signal.aborted) setFailed((prev) => [...prev, k]);
        } finally {
          if (active.current === controller) setBusy((prev) => prev.filter((v) => v !== k));
        }
      }),
    );
    if (active.current === controller) active.current = null;
  }
  function stop() {
    active.current?.abort();
    active.current = null;
    setBusy([]);
  }
  const checking = privacyTests.some((k) => busy.includes(k));
  return {
    data,
    stamp,
    busy,
    failed,
    run,
    stop,
    stage,
    plan,
    setPlan,
    checking,
    assessment: privacy(own, data),
  };
}
type Runner = ReturnType<typeof useDiagnostics>;

export function CheckRow({
  label,
  children,
  hint,
  good,
}: {
  label: ReactNode;
  children: ReactNode;
  hint?: ReactNode;
  good?: boolean | null;
}) {
  return (
    <div className="result-line">
      <div>
        <strong>{label}</strong>
        {hint && <small>{hint}</small>}
      </div>
      <div className={'result-value ' + (good == null ? '' : good ? 'positive' : 'caution')}>
        {children}
      </div>
    </div>
  );
}

function Environment({ own, t }: { own: Report | null; t: T }) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const langs = navigator.languages?.length ? navigator.languages : [navigator.language];
  const cc = own?.location?.country;
  const zoneCountries = getCountriesForTimezone(zone);
  const expected = cc ? countries[cc as keyof typeof countries]?.languages : undefined;
  const locale = langs[0]?.split('-')[0].toLowerCase();
  const matchLang = expected?.length ? expected.some((code) => code === locale) : null;
  const matchZone = cc && zoneCountries.length ? zoneCountries.some((c) => c.id === cc) : null;
  const ua = navigator.userAgent
    .match(/(?:Edg|Firefox|Chrome|Version)\/\d+/g)
    ?.at(-1)
    ?.replace('Version/', 'Safari/')
    .replace('Edg/', 'Edge/')
    .replace('/', ' ');
  const check = (good: boolean | null) =>
    good == null ? '—' : good ? t('一致', 'Match') : t('不同', 'Different');
  return (
    <section className="panel diag-card">
      <h2>
        <Monitor />
        {t('浏览器环境', 'Browser environment')}
      </h2>
      <p className="note">
        {t(
          '只在本机与出口地区对照。语言偏好和时区差异不代表泄露。',
          'Compared locally with the exit region. Language and time zone differences alone do not show a leak.',
        )}
      </p>
      <div className="results">
        <CheckRow label={t('浏览器', 'Browser')} hint={navigator.platform}>
          {ua || '—'}
        </CheckRow>
        <CheckRow
          label={
            <>
              <Clock3 />
              {zone}
            </>
          }
          hint={t('时区与出口地区', 'Time zone vs. exit')}
        >
          {check(matchZone)}
        </CheckRow>
        <CheckRow
          label={
            <>
              <Languages />
              {langs[0]}
            </>
          }
          hint={t('首选语言与当地常用语言', 'Preferred vs. regional languages')}
        >
          {check(matchLang)}
        </CheckRow>
        <CheckRow label={t('屏幕分辨率', 'Screen size')} hint="CSS px">
          {screen.width} × {screen.height}
        </CheckRow>
      </div>
    </section>
  );
}

export function Diagnostics({
  inline = false,
  runner,
  own,
  t,
  en,
}: {
  inline?: boolean;
  runner: Runner;
  own: Report | null;
  t: T;
  en: boolean;
}) {
  const { data, busy, failed, stamp, stop, run, stage, plan, setPlan, assessment, checking } = runner;
  const profileNames: Record<SpeedPlan, string> = {
    light: t('轻量', 'Light'),
    equal: t('对照', 'Equal'),
    large: t('大文件', 'Large'),
  };
  const profile = speedPlans[plan];
  const speedPicker = (
    <fieldset className="speed-plans" disabled={busy.length > 0}>
      <legend className="sr">{t('选择测速流量', 'Select test payload')}</legend>
      <div>
        {(Object.keys(speedPlans) as SpeedPlan[]).map((key) => (
          <button type="button" key={key} aria-pressed={plan === key} onClick={() => setPlan(key)}>
            {profileNames[key]} <small>{speedMB(key)} MB</small>
          </button>
        ))}
      </div>
      <p className="note">
        {t('每轮下载 ', 'Per round ↓ ')}
        {profile.download / 1e6} MB{t('，上传 ', ' · ↑ ')}
        {profile.upload / 1e6} MB
        {t('，最多 4 轮。流量另计协议开销。', ' · up to 4 rounds plus protocol overhead.')}
      </p>
    </fieldset>
  );
  const failure: Record<ProbeError, string> = {
    timeout: t('超时', 'Timed out'),
    network: t('网络错误或被拦截', 'Network error or blocked'),
    http: t('HTTP 错误', 'HTTP error'),
  };
  function retryNote(first: ProbeError, last: ProbeError | null, fallback: boolean) {
    if (!last)
      return (
        failure[first] +
        ' · ' +
        (fallback ? t('备用资源响应', 'Fallback replied') : t('重试成功', 'Retry succeeded'))
      );
    if (fallback) return failure[first] + t(' → 备用资源', ' → Fallback · ') + failure[last];
    return first === last ? failure[last] + ' × 2' : failure[first] + ' → ' + failure[last];
  }
  const phase =
    stage &&
    {
      latency: t('延迟采样', 'Latency'),
      download: t('下载', 'Download'),
      upload: t('上传', 'Upload'),
      loss: t('核验数据报回声', 'Checking datagram echo'),
    }[stage.phase];
  const progress =
    stage &&
    (stage.phase === 'latency' && stage.round === 0
      ? t('预热', 'Warming up')
      : phase +
        (stage.phase === 'loss'
          ? ''
          : ' · ' + stage.round + (stage.phase === 'latency' ? '/7' : '/4')));
  const { exits, webRTC, connectivity, resolvers, speed } = data;
  const sources = [
    ...new Set([own?.ip, ...(exits ?? []).map((e) => e.ip)].filter((ip): ip is string => !!ip)),
  ];
  const publicCount = exits?.filter((r) => r.ip).length ?? 0;
  const otherRegions = resolvers?.resolvers.filter((r) => assessment.different(r.country)).length;
  const hasDifference = sources.some((ip) => sources.some((s) => sameFamily(ip, [s]) === false));
  const summary = {
    exits: exits && publicCount + ' / ' + exits.length + t(' 个响应', ' replied'),
    resolvers: resolvers && resolvers.lookups + '/12 ' + t('次查询', 'lookups'),
    webRTC:
      webRTC &&
      (webRTC.ips.length
        ? webRTC.ips.length + t(' 个公网地址', ' public IPs')
        : t('未测得', 'Unavailable')),
    connectivity:
      connectivity &&
      connectivity.filter((item) => item.ms !== null).length +
        ' / ' +
        connectivity.length +
        t(' 个响应', ' replied'),
    speed:
      speed && (speed.download === null ? t('未测得', 'Unavailable') : '↓ ' + speed.download + ' Mbps'),
  };
  function card(id: TestName, Icon: LucideIcon, title: string, description: string, body: ReactNode) {
    const running = busy.includes(id);
    const stampTime = running ? undefined : stamp[id];
    const canStop = running && busy.length === 1;
    const control = (
      <button
        className="light-button"
        onClick={() => (canStop ? stop() : void run([id]))}
        disabled={busy.length > 0 && !canStop}
      >
        {canStop ? <X /> : running ? <RefreshCw className="rotate" /> : <Play />}
        {canStop
          ? t('停止', 'Stop')
          : running
            ? t('检测中', 'Running')
            : data[id]
              ? t('重测', 'Retest')
              : id === 'speed'
                ? t('开始测速', 'Test speed')
                : t('开始', 'Run')}
      </button>
    );
    const result = (
      <>
        {failed.includes(id) ? (
          <p role="alert" className="notice caution">
            {t('无法完成检测，请稍后重试。', 'Measurement unavailable. Try again later.')}
          </p>
        ) : running ? (
          <p className="notice" role="status">
            <Activity />
            {id === 'speed' && progress ? progress : t('正在等待检测结果…', 'Waiting for results…')}
          </p>
        ) : (
          body
        )}
        {stampTime && (
          <time className="time-note">
            {t('检测于 ', 'Tested at ')}
            {new Date(stampTime).toLocaleTimeString(en ? 'en-GB' : 'zh-CN', { hour12: false })}
          </time>
        )}
      </>
    );
    if (inline) {
      return (
        <details className={'quick-check ' + id} data-test={id} aria-busy={running}>
          <summary>
            <Icon />
            <strong>{title}</strong>
            <span>
              {running
                ? id === 'speed' && progress
                  ? progress
                  : t('检测中', 'Running')
                : failed.includes(id)
                  ? t('未完成', 'Failed')
                  : summary[id] || t('待检测', 'Not tested')}
            </span>
            <ChevronRight />
          </summary>
          <div className="check-options">
            <p className="note">{description}</p>
            {control}
          </div>
          {id === 'speed' && speedPicker}
          {result}
        </details>
      );
    }
    return (
      <section className={'panel diag-card ' + id} data-test={id} aria-busy={running}>
        <h2>
          <Icon />
          {title}
          {control}
        </h2>
        <p className="note">{description}</p>
        {id === 'speed' && speedPicker}
        {result}
      </section>
    );
  }
  const ms = (v: number | null) => (v === null ? '—' : v + ' ms');
  const mbps = (v: number | null) => (v === null ? '—' : v + ' Mbps');
  function rounds(r: NonNullable<Measurements['speed']>['up']) {
    return (
      <small>
        {r.samples}/4 · {r.bytes / 1_000_000} MB
        {r.samples > 1 && (
          <span>
            {r.min}–{r.max} Mbps
          </span>
        )}
        {r.samples === 1 && <span>{t('仅一次有效', 'One valid sample')}</span>}
      </small>
    );
  }
  return (
    <div className={inline ? 'panel inline-checks diagnostics' : 'dashboard diagnostics'}>
      <section className={inline ? 'run-all' : 'panel run-all'}>
        <div>
          <h2>
            <Radio />
            {t('当前网络', 'This network')}
          </h2>
          <strong className="egress">
            <span>{own?.ip || t('出口未知', 'Unknown IP')}</span>
            {own?.location?.country && (
              <small>
                <Globe />
                {labelCountry(own.location.country, en)}
              </small>
            )}
          </strong>
          <p className="note">
            {inline
              ? t(
                  '一键检测本机隐私和连通性。会连接 ipify、icanhazip、dnsleak.dev、Cloudflare、Google、Twilio、BlackBerry STUN 及下列网站。测速单独启动。',
                  'Checks privacy and connectivity using ipify, icanhazip, dnsleak.dev, Cloudflare, Google, Twilio and BlackBerry STUN and the listed sites. Speed runs separately.',
                )
              : t(
                  '检测当前浏览器的出口、DNS、WebRTC 和网站连通性，会连接下列服务。网速测试单独启动。',
                  'Checks this browser’s IPs, DNS, WebRTC and connectivity using the services below. Run the speed test separately.',
                )}
          </p>
        </div>
        <button className="solid" onClick={() => (busy.length ? stop() : void run(standard))}>
          {busy.length ? <X /> : <Play />}
          {busy.length ? t('停止检测', 'Stop') : t('一键检测', 'Run checks')}
        </button>
      </section>
      <PrivacySummary result={assessment} active={checking} t={t} />
      {card(
        'exits',
        Globe,
        t('双栈出口', 'IPv4 & IPv6'),
        t(
          '通过 ipify 和 icanhazip 分别检测两种协议。同一协议的结果不同时，可能存在分流。',
          'ipify and icanhazip check both protocols. Different addresses for the same protocol can indicate split routing.',
        ),
        <>
          <div className="results">
            {(exits ?? []).map((x) => (
              <CheckRow
                key={x.source + x.v}
                label={x.source}
                hint={'IPv' + x.v}
                good={x.ip ? sameFamily(x.ip, own ? [own.ip] : []) : null}
              >
                {x.ip || t('未响应', 'No response')}
              </CheckRow>
            ))}
            {!exits &&
              [4, 6].map((v) => (
                <CheckRow key={v} label={'IPv' + v}>
                  {own?.v === v ? own.ip : t('待检测', 'Not tested')}
                </CheckRow>
              ))}
          </div>
          {exits && (
            <p className={'notice ' + (hasDifference ? 'caution' : '')}>
              <Signal />
              {publicCount} / 4 {t('个探针返回结果', 'probes replied')}
              {hasDifference && t('，同协议出口不同', ' · Multiple exits for one protocol')}
            </p>
          )}
        </>,
      )}
      {card(
        'resolvers',
        Router,
        t('DNS 泄露检测', 'DNS leak test'),
        t(
          '用 dnsleak.dev 的 12 个一次性域名观测递归解析器。地区差异可能来自公共 DNS 或调度策略。',
          'Uses 12 one-time dnsleak.dev names. DNS regions can differ due to public DNS or routing.',
        ),
        !resolvers ? (
          <div className="results">
            <CheckRow label={t('已观测查询', 'Queries observed')}>{t('待检测', 'Not tested')}</CheckRow>
            <CheckRow label={t('解析器地址与地区', 'Resolver IPs and regions')}>—</CheckRow>
          </div>
        ) : (
          <>
            <p className="notice">
              <Database />
              {resolvers.lookups}/12 {t('次查询被观测到', 'names observed')} ·{' '}
              {resolvers.resolvers.length}
              {resolvers.truncated ? '+' : ''} {t('个解析地址', 'resolver IPs')}
            </p>
            {!!otherRegions && (
              <p className="note">
                {t(
                  '有 ' + otherRegions + ' 个解析地址与网页出口地区不同，建议核对所用 DNS 服务。',
                  otherRegions +
                    ' resolver addresses differ from the exit region. Check your DNS provider.',
                )}
              </p>
            )}
            {!!resolvers.resolvers.length && (
              <div className="dns-summary">
                <h3>{t('解析器所属网络', 'Resolver networks')}</h3>
                <ul>
                  {resolverNetworks(resolvers.resolvers).map((g) => (
                    <li key={g.asn ? 'as:' + g.asn : 'org:' + g.org}>
                      <div>
                        <b>{g.org || (g.asn ? 'AS' + g.asn : t('网络未知', 'Unknown network'))}</b>
                        <small>
                          {[
                            g.org && g.asn ? 'AS' + g.asn : '',
                            ...[...g.regions].map((cc) => labelCountry(cc, en)),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </small>
                      </div>
                      <span>{g.count} IP</span>
                    </li>
                  ))}
                </ul>
                <p className="note">
                  {otherRegions
                    ? t(
                        '若预期只用指定 DNS，请核对上方网络。跨区调度也可能造成差异，单凭地区不能确认泄露。',
                        'Check for unexpected networks. Cross-region routing alone cannot establish a DNS leak.',
                      )
                    : resolvers.truncated ||
                        resolvers.lookups < 12 ||
                        resolvers.resolvers.some((r) => !r.country)
                      ? t(
                          '观测不完整，无法排除其他解析器。',
                          'Partial results. Other resolvers may be present.',
                        )
                      : t(
                          '网络信息来自解析器，无法据此确定你的接入运营商。',
                          'Resolver networks may differ from your access provider.',
                        )}
                </p>
              </div>
            )}
            {!resolvers.resolvers.length ? (
              <p className="note">
                {t('未取得解析器地址，无法判断。', 'No resolver address observed. Inconclusive.')}
              </p>
            ) : (
              <div className="results scroll-rows" tabIndex={0}>
                {resolvers.resolvers.map((r) => (
                  <CheckRow
                    key={r.ip}
                    label={r.ip}
                    hint={[r.org, r.asn ? 'AS' + r.asn : ''].filter(Boolean).join(' · ')}
                    good={assessment.different(r.country) ? false : null}
                  >
                    {labelCountry(r.country, en)}
                  </CheckRow>
                ))}
              </div>
            )}
          </>
        ),
      )}
      {card(
        'webRTC',
        ShieldCheck,
        t('WebRTC 泄露检测', 'WebRTC leak test'),
        t(
          '连接 Cloudflare、Google、Twilio 和 BlackBerry STUN，对照同协议出口。另用同一连接观察 NAT 映射。无需摄像头或麦克风。',
          'Compares same-family exits via Cloudflare, Google, Twilio and BlackBerry STUN. One shared connection checks NAT mappings without camera or microphone access.',
        ),
        !webRTC ? (
          <div className="results">
            <CheckRow label={t('公网候选地址', 'Public candidates')}>
              {t('待检测', 'Not tested')}
            </CheckRow>
            <CheckRow label={t('局域网候选数', 'Local candidates')}>—</CheckRow>
            <CheckRow label="mDNS">—</CheckRow>
            <CheckRow label={t('NAT 映射', 'NAT mapping')}>—</CheckRow>
          </div>
        ) : (
          <div className="results">
            {webRTC.ips.map((ip) => {
              const route = candidateRoute(ip, own?.ip, assessment.together ? exits : undefined);
              const label = {
                page: t('与本站出口一致', 'Matches this page'),
                probe: t('匹配其他已知出口', 'Matches another known exit'),
                extra: t('额外公网地址', 'Additional public address'),
                unverified: t('与本站不同，需对照出口', 'Differs from this page, run all checks'),
                unknown: t('缺少同协议参考', 'No same-family baseline'),
              }[route];
              const sources = webRTC.sources
                .filter((s) => s.ips.includes(ip))
                .map((s) => s.name)
                .join(' · ');
              return (
                <CheckRow
                  key={ip}
                  label={ip}
                  hint={
                    sources ||
                    (webRTC.joint.includes(ip)
                      ? t('联合 STUN 探测', 'Combined STUN check')
                      : t('本机候选', 'Host candidate'))
                  }
                  good={route === 'extra' ? false : route === 'page' || route === 'probe' ? true : null}
                >
                  {label}
                </CheckRow>
              );
            })}
            {!webRTC.ips.length && (
              <p className="notice">
                <CircleHelp />
                {t(
                  '未取得公网候选地址，无法核对公网出口。',
                  'No public candidates were available to compare with web exits.',
                )}
              </p>
            )}
            <CheckRow
              label={t('NAT 映射', 'NAT mapping')}
              hint={
                webRTC.nat.behavior === 'unknown'
                  ? webRTC.nat.multiple
                    ? t(
                        '联合探测看到多个公网地址，缺少可比的本地端点。',
                        'Multiple public addresses but insufficient local endpoint data.',
                      )
                    : t(
                        '同一本地端点的映射样本不足。',
                        'Not enough mappings from the same local endpoint.',
                      )
                  : t(
                      '仅比较同一 UDP 端点。未测试入站过滤，无法判定完整 NAT 类型。',
                      'Same UDP endpoint only. Inbound filtering and full NAT type are unknown.',
                    )
              }
            >
              {webRTC.nat.behavior === 'stable'
                ? t('映射一致', 'Stable mapping')
                : webRTC.nat.behavior === 'varies'
                  ? t('映射随目标变化', 'Mapping varies')
                  : t('无法判定', 'Unknown')}
            </CheckRow>
            <CheckRow
              label={t('STUN 返回公网地址', 'STUN responses')}
              hint={
                webRTC.sources
                  .filter((s) => !s.ips.length)
                  .map((s) => s.name)
                  .join(' · ') +
                (webRTC.sources.every((s) => s.ips.length) ? '' : t(' 未测得', ' unavailable'))
              }
            >
              {webRTC.sources.filter((s) => s.ips.length).length} / {webRTC.sources.length}
            </CheckRow>
            <CheckRow
              label={t('局域网候选数', 'Local candidates')}
              good={webRTC.privateCount ? false : null}
            >
              {webRTC.privateCount}
            </CheckRow>
            <CheckRow label="mDNS">
              {webRTC.masked ? t('发现掩码地址', 'Masked address seen') : t('未观测到', 'Not observed')}
            </CheckRow>
          </div>
        ),
      )}
      {card(
        'connectivity',
        Network,
        t('网站连通性', 'Site connectivity'),
        t(
          '首次请求失败时重试一次，Google 重试使用同域备用资源。显示成功请求的耗时。收到响应不保证服务可用。',
          'Retries once on failure, using another path on Google. Shows the successful request time. A response does not confirm service access.',
        ),
        <div className="site-grid">
          {(
            connectivity ??
            websites.map(([name]) => ({
              name,
              ms: null,
              firstError: null,
              error: null,
              fallback: false,
            }))
          ).map((row) => (
            <div key={row.name}>
              <strong>{row.name}</strong>
              <span className={!connectivity ? '' : row.ms === null ? 'caution' : 'positive'}>
                {!connectivity ? '—' : row.ms === null ? t('未响应', 'No response') : ms(row.ms)}
              </span>
              {row.firstError && <small>{retryNote(row.firstError, row.error, row.fallback)}</small>}
            </div>
          ))}
        </div>,
      )}
      {card(
        'speed',
        Gauge,
        t('网络测速', 'Speed test'),
        t(
          'Cloudflare 上下行取中位数。向 echo.webtransport.day 确认回声后，以 20 个 QUIC 数据报估算往返丢包。',
          'Median Cloudflare transfer rates. Tests 20 QUIC datagrams after confirming echo.webtransport.day responds.',
        ),
        <>
          {speed && (
            <p className="speed-caption">
              {t('上次测速', 'Last test')} · {profileNames[speed.plan]} {speedMB(speed.plan)} MB
              {speed.down.samples < 2 || speed.up.samples < 2
                ? t(' · 有效样本不足', ' · Too few samples')
                : [speed.down, speed.up].some(
                      (d) => d.min !== null && d.max !== null && d.max > 2 * d.min,
                    )
                  ? t(' · 波动较大，建议复测', ' · Highly variable, try again')
                  : ''}
            </p>
          )}
          <div className="speed-grid">
            <div>
              <span>
                <ArrowDown />
                {t('下载', 'Download')}
              </span>
              <strong>{speed ? mbps(speed.download) : '—'}</strong>
              {speed && rounds(speed.down)}
            </div>
            <div>
              <span>
                <ArrowUp />
                {t('上传', 'Upload')}
              </span>
              <strong>{speed ? mbps(speed.upload) : '—'}</strong>
              {speed && rounds(speed.up)}
            </div>
          </div>
          <div className="results">
            <CheckRow
              label={
                <>
                  <Timer />
                  {t('HTTP 延迟中位数', 'Median HTTP latency')}
                </>
              }
              hint={speed ? speed.samples + '/7 ' + t('次采样成功', 'successful samples') : undefined}
            >
              {speed ? ms(speed.latency) : '—'}
            </CheckRow>
            <CheckRow
              label={
                <>
                  <Waves />
                  {t('抖动中位数', 'Median jitter')}
                </>
              }
            >
              {speed ? ms(speed.jitter) : '—'}
            </CheckRow>
            <CheckRow
              label={t('数据报往返丢包', 'Datagram loss')}
              hint={
                speed?.loss
                  ? speed.loss.received + ' / ' + speed.loss.sent + t(' 个返回', ' replies')
                  : ''
              }
            >
              {speed?.loss ? speed.loss.percent + '%' : speed ? t('未测得', 'Unavailable') : '—'}
            </CheckRow>
          </div>
          {speed && (speed.download === null || speed.upload === null || !speed.samples) && (
            <p className="note">
              {t(
                '有测速请求未完成，缺少的结果用横线表示。',
                'Some transfers failed. Missing measurements are marked with a dash.',
              )}
            </p>
          )}
          {speed && !speed.loss && (
            <p className="note">
              {speed.transport
                ? t(
                    '未取得有效的 WebTransport 回声样本，丢包率未知。',
                    'No valid WebTransport echo sample. Loss is unknown.',
                  )
                : t(
                    '浏览器不支持 WebTransport，丢包率未知。',
                    'WebTransport unsupported. Loss is unknown.',
                  )}
            </p>
          )}
        </>,
      )}
      {!inline && <Environment own={own} t={t} />}
    </div>
  );
}
