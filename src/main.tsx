import { createRoot } from 'react-dom/client';
import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronRight,
  CircleHelp,
  Copy,
  Database,
  Info,
  Languages,
  LocateFixed,
  MapPin,
  Moon,
  Network,
  RefreshCw,
  Search,
  ShieldCheck,
  Sun,
  X,
  AlertCircle,
} from 'lucide-react';
import type { Report } from '../worker/query.ts';
import './style.css';

const kind: Record<string, [string, string]> = {
  hosting: ['数据中心', 'Hosting'],
  residential_isp: ['住宅运营商', 'Residential ISP'],
  mobile: ['移动网络', 'Mobile'],
  business: ['企业网络', 'Business'],
  education: ['教育科研', 'Education'],
  government: ['政府网络', 'Government'],
  enterprise_gateway: ['企业网关', 'Enterprise gateway'],
  vpn: ['VPN 网络', 'VPN network'],
  unknown: ['未确定', 'Unknown'],
};
const sources = [
  [
    'geo',
    'DB-IP Lite',
    'https://db-ip.com/db/download/ip-to-city-lite',
    '城市级定位，每月更新。坐标是地区参考点。',
    'Monthly city estimates. Coordinates represent areas.',
  ],
  [
    'asn',
    'OpenASN',
    'https://github.com/openasn/openasn',
    '网络类型和 ASN，机构名缺失时由 ipverse 补充。',
    'Network type and ASN. Missing names are filled from ipverse.',
  ],
  [
    'reg',
    'RIR · Delegated',
    'https://www.nro.net/about/rirs/statistics/',
    '五大互联网注册机构的分配记录。显示最早的快照日期。',
    'Allocation records from all five registries. Earliest snapshot shown.',
  ],
  [
    'risk',
    'IPsum',
    'https://github.com/stamparm/ipsum',
    '每日汇总的 IPv4 风险名单，按 /24 分组。',
    'Daily IPv4 list counts grouped by /24.',
  ],
] as const;
const fmtIp = (v: number) => 'IPv' + v;
const blanks = '—';
type DialogKind = 'sources' | 'rules' | 'privacy';
type T = (zh: string, en: string) => string;

function Row({ label, value, more }: { label: string; value: React.ReactNode; more?: boolean }) {
  return (
    <div className="line">
      <dt>{label}</dt>
      <dd className={more ? 'wide' : ''}>{value}</dd>
    </div>
  );
}
function Score({ report, t, show }: { report: Report; t: T; show: () => void }) {
  const { risk: r } = report;
  return (
    <section className="panel reputation">
      <h2>
        <ShieldCheck />
        {t('IP 信誉', 'IP reputation')}
        <button className="help" onClick={show}>
          {t('评分说明', 'Scoring')}
          <ChevronRight />
        </button>
      </h2>
      <div
        className={'summary ' + (!r ? 'muted' : r.hits >= 3 ? 'high' : r.hits || r.nearby ? 'warn' : '')}
      >
        <div className="gauge">
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <circle className="track" cx="50" cy="50" r="43" />
            <circle
              className="score"
              cx="50"
              cy="50"
              r="43"
              pathLength="100"
              strokeDasharray={String(r?.score ?? 0) + ' 100'}
            />
          </svg>
          <strong>{r?.score ?? blanks}</strong>
          <small>{t('满分 100', 'out of 100')}</small>
        </div>
        <div>
          <h3>
            {!r
              ? t('暂无评分', 'No score')
              : r.hits >= 3
                ? t('多份名单命中', 'Multiple list hits')
                : r.hits
                  ? t('有名单记录', 'Listed')
                  : r.nearby
                    ? t('同网段有风险记录', 'Elevated subnet activity')
                    : t('未见风险记录', 'No list hits')}
          </h3>
          <p>
            {r
              ? r.hits
                ? t('请核对名单记录及 IP 的使用历史。', 'Review the list hits and address history.')
                : t('当前 IP 未被 IPsum 收录。', 'No IPsum record for this address.')
              : report.unavailable === 'ipv6'
                ? t('当前风险名单只覆盖 IPv4。', 'The reputation feed covers IPv4 only.')
                : report.unavailable === 'stale'
                  ? t('风险数据过期，暂缓评分。', 'The reputation feed is out of date.')
                  : t('可用证据不足。', 'Not enough evidence.')}
          </p>
        </div>
      </div>
      <dl>
        <Row label={t('黑名单命中', 'List hits')} value={r ? t(r.hits + ' 份', String(r.hits)) : blanks} />
        <Row
          label={t('同 /24 网段其他标记地址', 'Other flagged IPs in /24')}
          value={r ? r.neighbors + ' / 255' : blanks}
        />
      </dl>
    </section>
  );
}

function App() {
  const [en, setEn] = useState(false),
    [dark, setDark] = useState(false);
  const [query, setQuery] = useState(''),
    [data, setData] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true),
    [retry, setRetry] = useState('');
  const [error, setError] = useState(''),
    [copied, setCopied] = useState(false);
  const [tab, setTab] = useState<DialogKind>('sources');
  const dialog = useRef<HTMLDialogElement>(null),
    req = useRef<AbortController | null>(null);
  const t: T = (zh, eng) => (en ? eng : zh);
  const country = (cc?: string) =>
    cc && cc !== 'ZZ'
      ? new Intl.DisplayNames([en ? 'en' : 'zh-CN'], { type: 'region' }).of(cc) || cc
      : blanks;
  const titles = {
    sources: t('数据来源', 'Data sources'),
    rules: t('评分说明', 'Scoring'),
    privacy: t('隐私说明', 'Privacy'),
  };
  const open = (id: DialogKind) => {
    setTab(id);
    dialog.current?.showModal();
  };
  async function search(raw: string) {
    const ip = raw.trim();
    setRetry(ip);
    setLoading(true);
    setError('');
    setCopied(false);
    req.current?.abort();
    const controller = (req.current = new AbortController());
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch('/ip', {
        method: 'POST',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'X-IPX': 'lookup' },
        body: JSON.stringify(ip ? { ip } : {}),
        signal: controller.signal,
      });
      const answer = (await response.json()) as Report & { error?: string };
      if (req.current !== controller) return;
      if (!response.ok || !answer.ip) {
        setError(answer.error || 'request');
        return;
      }
      setData(answer);
      setQuery('');
    } catch {
      if (req.current === controller) setError('request');
    } finally {
      clearTimeout(timer);
      if (req.current === controller) setLoading(false);
    }
  }
  useEffect(() => {
    void search('');
    return () => req.current?.abort();
  }, []);
  useEffect(() => {
    document.documentElement.lang = en ? 'en' : 'zh-CN';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.title = 'IPX · ' + (en ? 'IP quality check' : 'IP 质量检测');
  }, [en, dark]);
  const net = data?.network,
    geo = data?.location,
    reg = data?.registry;
  const geoText = geo
    ? [country(geo.country), geo.region, geo.city].filter((x, i, a) => x && a.indexOf(x) === i).join(' · ')
    : t('位置未知', 'Unknown location');
  const known = net && net.kind !== 'unknown';
  const problem =
    error === 'invalid_ip'
      ? t('请输入有效的公网 IPv4 或 IPv6 地址。', 'Enter a valid public IPv4 or IPv6 address.')
      : error === 'rate_limited'
        ? t('查询较频繁，请稍后重试。', 'Too many requests. Try again shortly.')
        : error === 'unknown_client'
          ? t('未识别到公网出口，可手动输入 IP 查询。', 'No public IP detected. Enter one above.')
          : t('查询暂时不可用，请重试。', 'Lookup unavailable. Please try again.');
  const copy = async () => {
    if (!data) return;
    try {
      await navigator.clipboard.writeText(data.ip);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt(t('复制 IP', 'Copy IP'), data.ip);
    }
  };
  return (
    <>
      <header>
        <div className="shell top">
          <button className="brand" onClick={() => void search('')} aria-label="IPX">
            <img src="/ip/assets/ipx.svg" width="35" height="35" alt="" />
            IPX
          </button>
          <nav>
            <button className="here" onClick={() => void search('')}>
              {t('IP 检测', 'IP check')}
            </button>
            <button onClick={() => open('sources')}>{titles.sources}</button>
            <button onClick={() => open('rules')}>{titles.rules}</button>
          </nav>
          <div className="actions">
            <button onClick={() => setEn(!en)} aria-label={en ? '切换中文' : 'Switch to English'}>
              <Languages />
              {t('EN', '中文')}
            </button>
            <span />
            <button
              onClick={() => setDark(!dark)}
              aria-label={dark ? t('浅色模式', 'Light mode') : t('深色模式', 'Dark mode')}
            >
              {dark ? <Sun /> : <Moon />}
            </button>
          </div>
        </div>
      </header>
      <main className="shell">
        <div className="toolbar">
          <h1>{t('IP 质量检测', 'IP quality check')}</h1>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void search(query);
            }}
          >
            <Search />
            <input
              type="text"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck="false"
              autoComplete="off"
              aria-label={t('查询 IP 地址', 'IP address')}
              maxLength={64}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('输入 IPv4 或 IPv6 地址', 'Enter an IPv4 or IPv6 address')}
            />
            <button className="primary" disabled={loading}>
              {t('查询', 'Look up')}
              <ArrowRight />
            </button>
          </form>
        </div>
        {error && (
          <div role="alert" className="error">
            <AlertCircle />
            {problem}
            {error !== 'invalid_ip' && (
              <button onClick={() => void search(retry)}>{t('重试', 'Retry')}</button>
            )}
          </div>
        )}
        <div aria-busy={loading} aria-live="polite">
          {!data && loading && (
            <div className="panel placeholder">
              <RefreshCw className="rotate" />
              {t('正在检测当前出口…', 'Checking your connection…')}
            </div>
          )}
          {data && (
            <>
              <section className="panel hero">
                <div className="info">
                  <div className="eyebrow">
                    <i />
                    {data.self ? t('当前出口 IP', 'Your public IP') : t('查询结果', 'IP lookup')}
                    <span className="version">{fmtIp(data.v)}</span>
                  </div>
                  <div className="address">
                    <strong className={data.v === 6 ? 'long' : ''}>{data.ip}</strong>
                    <button
                      title={t('复制 IP', 'Copy IP')}
                      aria-label={t('复制 IP', 'Copy IP')}
                      onClick={copy}
                    >
                      {copied ? <Check className="ok" /> : <Copy />}
                    </button>
                    <span className="sr">{copied ? t('已复制', 'Copied') : ''}</span>
                  </div>
                  <div className="geo">
                    <MapPin />
                    {geoText}
                  </div>
                  <div className="controls">
                    <button disabled={loading} onClick={() => void search(data.self ? '' : data.ip)}>
                      <RefreshCw className={loading ? 'rotate' : ''} />
                      {t('重新检测', 'Refresh')}
                    </button>
                    {!data.self && (
                      <button onClick={() => void search('')}>
                        <LocateFixed />
                        {t('查看我的 IP', 'My IP')}
                      </button>
                    )}
                  </div>
                </div>
                <div className="visual" aria-hidden="true">
                  <img src="/ip/assets/land.svg" alt="" width="720" height="332" />
                  {geo && Number.isFinite(geo.lon) && Number.isFinite(geo.lat) && (
                    <svg viewBox="0 0 720 332">
                      <g transform={'translate(' + (180 + geo.lon) * 2 + ' ' + (84 - geo.lat) * 2 + ')'}>
                        <circle r="39" fill="currentColor" opacity=".09" />
                        <circle r="24" fill="currentColor" opacity=".22" />
                        <circle r="12" fill="currentColor" stroke="white" strokeWidth="4" />
                      </g>
                    </svg>
                  )}
                </div>
              </section>
              <div className="grid">
                <section className="panel network">
                  <h2>
                    <Network />
                    {t('网络信息', 'Network')}
                  </h2>
                  <dl>
                    <Row
                      label={t('网络类型', 'Network type')}
                      value={
                        <span className="tag">
                          {(kind[net?.kind || 'unknown'] || kind.unknown)[en ? 1 : 0]}
                        </span>
                      }
                    />
                    <Row label={t('所属机构', 'Organization')} value={net?.org || blanks} more />
                    <Row label={t('自治系统号', 'ASN')} value={net?.asn ? 'AS' + net.asn : blanks} />
                    <Row
                      label={t('地址登记', 'Registration')}
                      value={reg ? country(reg.country) + ' · ' + reg.name.toUpperCase() : blanks}
                    />
                    <Row
                      label={t('登记与定位', 'Registered vs. located')}
                      value={
                        !reg || !geo || ['EU', 'AP', 'ZZ'].includes(reg.country)
                          ? blanks
                          : reg.country === geo.country
                            ? t('国家或地区一致', 'Same region')
                            : t('跨地区', 'Different regions')
                      }
                    />
                    <Row
                      label={t('VPN 网段', 'VPN range')}
                      value={
                        !known || data.v !== 4
                          ? blanks
                          : net.vpn
                            ? t('匹配到名单', 'Listed')
                            : t('未匹配', 'No match')
                      }
                    />
                  </dl>
                </section>
                <Score report={data} show={() => open('rules')} t={t} />
              </div>
              <div className="meta">
                <span>
                  <Database />
                  {t('风险名单更新', 'Risk feed updated')}
                  <b>{data.versions.risk.date}</b>
                </span>
                <button onClick={() => open('sources')}>
                  {t('查看各库详情', 'View all sources')}
                  <ChevronRight />
                </button>
              </div>
            </>
          )}
        </div>
      </main>
      <footer className="shell">
        <span>
          IPX <span>·</span>{' '}
          <a href="https://db-ip.com/" target="_blank" rel="noopener noreferrer">
            IP Geolocation by DB-IP
          </a>
        </span>
        <div>
          <button onClick={() => open('sources')}>{titles.sources}</button>
          <button onClick={() => open('rules')}>{titles.rules}</button>
          <button onClick={() => open('privacy')}>{titles.privacy}</button>
        </div>
      </footer>
      <dialog
        ref={dialog}
        aria-labelledby="detailtitle"
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current.close();
        }}
      >
        <article>
          <h2 id="detailtitle">
            {tab === 'sources' ? <Database /> : tab === 'rules' ? <Activity /> : <CircleHelp />}
            {titles[tab]}
            <button aria-label={t('关闭', 'Close')} onClick={() => dialog.current?.close()}>
              <X />
            </button>
          </h2>
          {tab === 'sources' ? (
            <>
              {sources.map(([id, name, url, zh, eng]) => (
                <div key={id} className="source">
                  <strong>
                    <a href={url} target="_blank" rel="noopener noreferrer">
                      {name}
                      <ArrowUpRight />
                    </a>
                    {id === 'asn' && (
                      <a
                        href="https://github.com/ipverse/as-metadata"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        ipverse
                        <ArrowUpRight />
                      </a>
                    )}
                    <small>{data?.versions[id].date}</small>
                  </strong>
                  <p>{t(zh, eng)}</p>
                  {data && (
                    <small>
                      {data.versions[id].records.toLocaleString(en ? 'en-US' : 'zh-CN')}{' '}
                      {id === 'risk' ? t('个 /24 网段', '/24 blocks') : t('条记录', 'records')} ·{' '}
                      {t('版本', 'Version')} {data.versions[id].version}
                    </small>
                  )}
                </div>
              ))}
              <p>
                {t(
                  'IP 地理位置由 DB-IP Lite 提供，按 CC BY 4.0 使用。运营商类型不能单独证明家庭接入，注册地与定位一致也不能证明是原生 IP。',
                  'DB-IP Lite is used under CC BY 4.0. ISP type alone cannot verify a home connection. Matching countries do not prove local origin.',
                )}
              </p>
            </>
          ) : tab === 'rules' ? (
            <>
              <h3>{t('信誉分如何计算', 'Reputation score')} · v1</h3>
              <p>
                {t(
                  '从 100 分开始，根据 IPsum 的名单命中数与同网段记录扣分。分数仅反映公开名单，不能保证访问体验或账号安全。',
                  'Start at 100 and subtract the IPsum and subnet penalties. The result describes public list history only.',
                )}
              </p>
              <dl>
                {data?.risk && (
                  <>
                    <Row label={t('当前地址扣分', 'Address penalty')} value={'−' + data.risk.evidence} />
                    <Row label={t('同网段扣分', 'Subnet penalty')} value={'−' + data.risk.nearby} />
                  </>
                )}
              </dl>
              <p>
                {t(
                  '当前地址命中 1、2、3–4、5 份及以上名单，分别扣 20、40、65、85 分。',
                  'For 1, 2, 3–4, or 5+ lists, subtract 20, 40, 65, or 85 points.',
                )}
              </p>
              <p>
                {t(
                  '同一 IPv4 /24 内其他标记地址达到 5、20、64 个，分别扣 3、8、15 分。只取最高一档。',
                  'For 5, 20, or 64 other flagged addresses in the same /24, subtract 3, 8, or 15 points. Use the highest matching tier only.',
                )}
              </p>
              <p>
                {t(
                  '机房属性不扣分。IPv6、名单过期或证据不足时暂停评分。',
                  'Hosting carries no penalty. IPv6, stale lists or insufficient evidence return no score.',
                )}
              </p>
            </>
          ) : (
            <>
              <p>
                {t(
                  '查询仅接受公网地址。浏览器向本站提交待查地址，服务使用 Cloudflare D1 中的数据快照完成查询。',
                  'Only public addresses are accepted. Queries are submitted to this site and resolved against snapshots in Cloudflare D1.',
                )}
              </p>
              <p>
                {t(
                  'IPX 不把目标 IP 发给数据供应商，不保存查询历史。Cloudflare 处理连接与限流所需的信息。复制操作仅写入本机剪贴板。',
                  'IPX does not send lookups to data providers or save a search history. Cloudflare handles connection and rate-limit data. Copy uses the local clipboard.',
                )}
              </p>
            </>
          )}
          <div className="fine">
            <Info />
            {t('检测结果仅供参考。', 'Results are estimates.')}
          </div>
        </article>
      </dialog>
    </>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
