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
import { deadline, measurements, sameFamily, type Measurements, type TestName } from './measure.ts';
import type { Report } from '../worker/query.ts';

import { websites } from '../shared/targets.ts';
const standard: TestName[] = ['exits', 'resolvers', 'webRTC', 'connectivity'];

export function useDiagnostics(own: Report | null, refresh: (report: Report | null) => void) {
  const [data, setData] = useState<Measurements>({});
  const [busy, setBusy] = useState<TestName[]>([]);
  const [failed, setFailed] = useState<TestName[]>([]);
  const [stamp, setStamp] = useState<Partial<Record<TestName, number>>>({});
  const active = useRef<AbortController | null>(null);
  const baseline = useRef(own?.ip);
  // An in-flight self check must respect a manual query performed on another tab.
  const onExit = useRef(refresh);
  useEffect(() => {
    onExit.current = refresh;
  }, [refresh]);
  function reset(ip: string | undefined) {
    baseline.current = ip;
    setData({});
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
    // Recheck this page's exit after a network change. Manual targets are never baselines.
    const latest = await queryIP('', deadline(signal, 9000)).catch(() => null);
    if (signal.aborted) return;
    if (latest?.ip !== baseline.current) reset(latest?.ip);
    onExit.current(latest);
    setFailed((prev) => prev.filter((k) => !names.includes(k)));
    setData((prev) => {
      const next = { ...prev };
      for (const k of names) delete next[k];
      return next;
    });
    setStamp((prev) => {
      const next = { ...prev };
      for (const k of names) delete next[k];
      return next;
    });
    await Promise.all(
      names.map(async (k) => {
        try {
          const result = await measurements[k](signal);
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
  return { data, stamp, busy, failed, run, stop };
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
  const { data, busy, failed, stamp, stop, run } = runner;
  const { exits, webRTC, connectivity, resolvers, speed } = data;
  const sources = [
    ...new Set([own?.ip, ...(exits ?? []).map((e) => e.ip)].filter((ip): ip is string => !!ip)),
  ];
  const publicCount = exits?.filter((r) => r.ip).length ?? 0;
  const otherRegions = own?.location?.country
    ? resolvers?.resolvers.filter((r) => r.country && r.country !== own.location?.country).length
    : undefined;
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
            {t('正在等待检测结果…', 'Waiting for results…')}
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
                ? t('检测中', 'Running')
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
        {result}
      </section>
    );
  }
  const ms = (v: number | null) => (v === null ? '—' : v + ' ms');
  const mbps = (v: number | null) => (v === null ? '—' : v + ' Mbps');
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
                  '仅检测本机。启动后会连接 ipify、icanhazip、dnsleak.dev、Cloudflare 和 Google STUN 及下列网站。测速需单独启动。',
                  'Checks this device via ipify, icanhazip, dnsleak.dev, Cloudflare and Google STUN and the listed sites. Run speed separately.',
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
              {resolvers.lookups}/12 {t('次查询被观测到', 'names observed')} · {resolvers.resolvers.length}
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
                    good={r.country && own?.location ? r.country === own.location.country : null}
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
          '连接 Cloudflare 和 Google STUN，对照同协议出口。仅收集 ICE 地址，不申请摄像头或麦克风。',
          'Uses Cloudflare and Google STUN. Compares same-family ICE addresses without camera or microphone access.',
        ),
        !webRTC ? (
          <div className="results">
            <CheckRow label={t('公网候选地址', 'Public candidates')}>{t('待检测', 'Not tested')}</CheckRow>
            <CheckRow label={t('局域网候选数', 'Local candidates')}>—</CheckRow>
            <CheckRow label="mDNS">—</CheckRow>
          </div>
        ) : (
          <div className="results">
            {webRTC.ips.map((ip) => {
              const reference = own ? [own.ip] : sources;
              const same = sameFamily(ip, reference) ?? sameFamily(ip, sources);
              return (
                <CheckRow key={ip} label={ip} good={same}>
                  {same === null
                    ? t('缺少同协议参考', 'No baseline')
                    : same
                      ? t('与出口一致', 'Same exit')
                      : t('与出口不同', 'Different exit')}
                </CheckRow>
              );
            })}
            {!webRTC.ips.length && (
              <p className="notice">
                <CircleHelp />
                {t(
                  '未获取公网候选地址，无法判断是否泄露。',
                  'No public candidates. The result is inconclusive.',
                )}
              </p>
            )}
            <CheckRow label={t('局域网候选数', 'Local candidates')}>{webRTC.privateCount}</CheckRow>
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
          '请求下列站点的轻量资源。耗时包含连接建立，跨域响应不代表登录或服务可用。',
          'Light requests include connection setup. Cross-origin responses do not verify sign-in or service access.',
        ),
        <div className="site-grid">
          {(connectivity ?? websites.map(([name]) => ({ name, ms: null }))).map((row) => (
            <div key={row.name}>
              <strong>{row.name}</strong>
              <span className={!connectivity ? '' : row.ms === null ? 'caution' : 'positive'}>
                {!connectivity ? '—' : row.ms === null ? t('未响应', 'No response') : ms(row.ms)}
              </span>
            </div>
          ))}
        </div>,
      )}
      {card(
        'speed',
        Gauge,
        t('网络测速', 'Speed test'),
        t(
          '访问 Cloudflare 传输最多 7 MB，测量小文件吞吐。另向 echo.webtransport.day 发送 20 个 QUIC 数据报，估算往返丢包。',
          'Transfers up to 7 MB with Cloudflare. Estimates round-trip loss with 20 QUIC datagrams to echo.webtransport.day.',
        ),
        <>
          <div className="speed-grid">
            <div>
              <span>
                <ArrowDown />
                {t('下载', 'Download')}
              </span>
              <strong>{speed ? mbps(speed.download) : '—'}</strong>
            </div>
            <div>
              <span>
                <ArrowUp />
                {t('上传', 'Upload')}
              </span>
              <strong>{speed ? mbps(speed.upload) : '—'}</strong>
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
                  {t('抖动', 'Jitter')}
                </>
              }
            >
              {speed ? ms(speed.jitter) : '—'}
            </CheckRow>
            <CheckRow
              label={t('数据报往返丢包', 'Datagram loss')}
              hint={
                speed?.loss ? speed.loss.received + ' / ' + speed.loss.sent + t(' 个返回', ' replies') : ''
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
              {t(
                '未确认 WebTransport 回声，丢包率未知。',
                'No confirmed WebTransport echo. Loss is unknown.',
              )}
            </p>
          )}
        </>,
      )}
      {!inline && <Environment own={own} t={t} />}
    </div>
  );
}
