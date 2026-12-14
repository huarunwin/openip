import { createRoot } from 'react-dom/client';
import { Fragment, memo, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  Check,
  CodeXml,
  ChevronRight,
  CircleHelp,
  ChartNoAxesColumn,
  Copy,
  Database,
  Earth,
  GlobeLock,
  Grid3X3,
  Info,
  History,
  Save,
  Landmark,
  Languages,
  Layers,
  LayoutGrid,
  LocateFixed,
  LockKeyhole,
  MapPin,
  MapPinCheck,
  Moon,
  Network,
  PanelLeft,
  RefreshCw,
  Search,
  ShieldCheck,
  SquareActivity,
  Sun,
  Wrench,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { Report } from '../worker/query.ts';
import { queryIP, kindLabel, labelCountry, type T } from './client.ts';
import { Diagnostics, useDiagnostics } from './diagnostics.tsx';
import { PrivacyMetric } from './privacy-ui.tsx';
import { Registry, Tools } from './tools.tsx';
import { HistoryPage, useHistory } from './history.tsx';
import { Breakdown, ExitOverview, useLiveChecks } from './quality.tsx';
import { Compare, CountryMatch } from './compare.tsx';
import './style.css';
import './dashboard.css';

const repositoryUrl = 'https://github.com/huarunwin/openip';
const sources = [
  [
    'geo',
    'DB-IP Lite',
    'https://db-ip.com/db/download/ip-to-city-lite',
    '城市级定位，每月更新。坐标是地区参考点。',
    'Monthly city estimates. Coordinates represent areas.',
  ],
  [
    'country',
    'sapics',
    'https://github.com/sapics/ip-location-db/tree/main/user-country',
    '每日更新的国家或地区数据，来自 user-country，按 PDDL 提供。',
    'Daily country estimates from user-country, licensed under PDDL.',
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
    'RIR',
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
type Page = 'dashboard' | 'diagnostics' | 'history' | 'tools';
type QuickAction = 'checks' | 'compare' | 'registry';
type DialogKind = 'sources' | 'rules' | 'privacy';

const sourceIcons = {
  geo: Earth,
  country: MapPinCheck,
  asn: Network,
  reg: Landmark,
  risk: ShieldCheck,
};

function Row({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: React.ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <div className="line">
      <dt>
        {Icon && <Icon />}
        {label}
      </dt>
      <dd>{value}</dd>
    </div>
  );
}

const Scallop = memo(function Scallop({ lobes, depth }: { lobes: number; depth: number }) {
  // An even radial wave gives the button and its backdrop the same continuous outline.
  const points = Array.from({ length: lobes * 24 }, (_, i) => {
    const angle = (i * 2 * Math.PI) / (lobes * 24);
    const r = 50 - depth * (1 - Math.cos(angle * lobes));
    return [(50 + Math.sin(angle) * r).toFixed(2), (50 - Math.cos(angle) * r).toFixed(2)].join(',');
  });
  return (
    <svg aria-hidden="true" viewBox="0 0 100 100" className="scallop">
      <polygon points={points.join(' ')} fill="currentColor" />
    </svg>
  );
});

function Score({
  report,
  t,
  show,
  checks,
  privacyCard,
}: {
  report: Report;
  privacyCard?: React.ReactNode;
  t: T;
  show: () => void;
  checks: ReturnType<typeof useLiveChecks>;
}) {
  const { risk: r } = report;
  const unavailable =
    report.unavailable === 'ipv6'
      ? t('名单仅覆盖 IPv4', 'IPv4 lists only')
      : report.unavailable === 'stale'
        ? t('评分数据已过期', 'Scoring data expired')
        : t('证据不足', 'Insufficient data');
  return (
    <div className="metrics">
      <section className="panel reputation">
        <h2>
          <ShieldCheck />
          {t('IP 质量分', 'IP quality')}
          <button
            className="help icon"
            aria-label={t('评分说明', 'Scoring')}
            title={t('评分说明', 'Scoring')}
            onClick={show}
          >
            <ChevronRight />
          </button>
        </h2>
        <div className="figure">
          {r ? (
            <>
              {checks.score}
              <small>/ 100</small>
            </>
          ) : (
            blanks
          )}
        </div>
        <p>
          {r ? (
            <button className="score-link" onClick={show}>
              {checks.extra ? t('联网核验', 'Live score') : t('基础评分', 'Base score')} ·{' '}
              {t('查看明细', 'Details')}
              <ChevronRight />
            </button>
          ) : (
            unavailable
          )}
        </p>
        <svg className="rating" viewBox="0 0 208 28" preserveAspectRatio="none" aria-hidden="true">
          <path className="track" d="M4 14H204" />
          {r && (
            <path
              className="wave"
              d={'M4 14' + 'q 5 -14 10 0 t 10 0'.repeat(10)}
              pathLength="100"
              strokeDasharray={checks.score + ' 100'}
            />
          )}
        </svg>
      </section>
      {privacyCard ?? (
        <section className="panel subnet">
          <h2>
            <Grid3X3 />
            {t('网段风险', 'Subnet risk')}
            {report.v === 4 && <span className="scope">/24</span>}
          </h2>
          <div className="figure">
            {r ? (
              <>
                {r.neighbors}
                <small>/ 255</small>
              </>
            ) : (
              blanks
            )}
          </div>
          <p>
            {r ? t('同网段其他标记地址', 'Other flagged IPs') : t('暂无网段数据', 'No subnet data')}
          </p>
          <svg
            className={r ? 'subnet-chart' : 'subnet-chart empty'}
            viewBox="0 0 255 25"
            aria-hidden="true"
          >
            <defs>
              <pattern id="dots" width="5" height="5" patternUnits="userSpaceOnUse">
                <circle fill="white" cx="2.5" cy="2.5" r="1.75" />
              </pattern>
              <mask id="subnet-dots">
                <rect width="255" height="25" fill="url(#dots)" />
              </mask>
            </defs>
            <g mask="url(#subnet-dots)">
              <rect width="255" height="25" fill="currentColor" />
              {r && r.neighbors > 0 && (
                <g className="marked" fill="currentColor">
                  <rect width={5 * Math.floor(r.neighbors / 5)} height="25" />
                  <rect x={5 * Math.floor(r.neighbors / 5)} width="5" height={5 * (r.neighbors % 5)} />
                </g>
              )}
            </g>
          </svg>
        </section>
      )}
    </div>
  );
}

function LocationCard({ report, place, t, en }: { report: Report; place: string; t: T; en: boolean }) {
  const { location: geo, geography: g, category } = report;
  const shared = ['cdn', 'anycast'].includes(category.type);
  return (
    <section className="panel location">
      <h2>
        <MapPin />
        {t('IP 定位', 'IP location')}
      </h2>
      <p>{place}</p>
      <div className="geo-sources">
        <span>DB-IP · {labelCountry(g.primary ?? undefined, en)}</span>
        <span>sapics · {labelCountry(g.secondary ?? undefined, en)}</span>
        <CountryMatch disagreement={g.disagreement} t={t} />
      </div>
      {(shared || g.disagreement) && (
        <small className="geo-warning">
          {shared
            ? t('多节点网络，城市仅供参考。', 'Distributed service. Cities are estimates.')
            : t(
                '不同来源定位不同，地图仅显示 DB-IP 参考点。',
                'Sources disagree. Map shows the DB-IP estimate.',
              )}
        </small>
      )}
      <div className="visual" aria-hidden="true">
        <img src="/ip/assets/land.svg" alt="" width="720" height="332" />
        {geo && Number.isFinite(geo.lon) && Number.isFinite(geo.lat) && (
          <svg viewBox="0 0 720 332">
            <g transform={'translate(' + (180 + geo.lon) * 2 + ' ' + (84 - geo.lat) * 2 + ')'}>
              <circle r="38" fill="currentColor" opacity=".1" />
              <circle r="25" fill="currentColor" opacity=".24" />
              <circle r="13" fill="currentColor" stroke="white" strokeWidth="4" />
            </g>
          </svg>
        )}
      </div>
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
  const [page, setPage] = useState<Page>('dashboard');
  const [own, setOwn] = useState<Report | null>(null);
  const [expanded, setExpanded] = useState<QuickAction | null>(null);
  const [saveResult, setSaveResult] = useState<boolean | null>(null);
  useEffect(() => {
    if (saveResult === null) return;
    const timer = setTimeout(() => setSaveResult(null), saveResult ? 2700 : 5500);
    return () => clearTimeout(timer);
  }, [saveResult]);
  const runner = useDiagnostics(own, (latest) => {
    setOwn(latest);
    if (!data || data.self) {
      if (latest) {
        setData(latest);
        if (!retry) setError('');
      } else {
        // Keep the open dashboard section available even if the baseline request failed.
        setRetry('');
        setError('unknown_client');
      }
    }
  });
  const [compact, setCompact] = useState(false);
  const [tab, setTab] = useState<DialogKind>('sources');
  const dialog = useRef<HTMLDialogElement>(null),
    req = useRef<AbortController | null>(null);
  const t: T = (zh, eng) => (en ? eng : zh);
  const history = useHistory(t);
  const checks = useLiveChecks(data);
  const country = (cc?: string) => labelCountry(cc, en);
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
      const answer = await queryIP(ip, controller.signal);
      if (req.current !== controller) return;
      setData(answer);
      if (answer.self) setOwn(answer);
      setExpanded(null);
      setQuery('');
    } catch (err) {
      if (req.current === controller) {
        if (!ip) {
          setOwn(null);
        }
        setError(err instanceof Error ? err.message : 'request');
      }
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
    document.title = 'OpenIP Beta · ' + (en ? 'IP quality check' : 'IP 质量检测');
  }, [en, dark]);
  const net = data?.network,
    geo = data?.location,
    reg = data?.registry;
  const geoText = geo
    ? [country(geo.country), geo.region, geo.city]
        .filter((x, i, a) => x && a.indexOf(x) === i)
        .join(' · ')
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
  const status = data?.risk;
  const defaultReport = data?.self;
  const showPrivacy = () => {
    setExpanded('checks');
    requestAnimationFrame(() => {
      const panel = document.getElementById('quick-checks');
      panel?.focus({ preventScroll: true });
      panel?.querySelector('.run-all .solid')?.scrollIntoView({ block: 'center' });
    });
  };
  const showPrivacyCard = data?.self && own?.ip === data.ip;
  const refresh = t('重新检测', 'Refresh');
  const go = (next: Page) => {
    setSaveResult(null);
    setPage(next);
    window.scrollTo({ top: 0 });
  };
  const home = () => {
    if (page !== 'dashboard') go('dashboard');
    if (!defaultReport || error) void search('');
  };
  const lookup = (ip: string) => {
    go('dashboard');
    setQuery(ip);
    void search(ip);
  };
  const saveButton = (report: Report) => (
    <button
      className="save-local"
      aria-label={t('保存到本机', 'Save locally')}
      title={t('保存到本机', 'Save locally')}
      disabled={
        loading ||
        (data === report && checks.active) ||
        (report.self && (report.ip !== own?.ip || runner.busy.length > 0))
      }
      onClick={() =>
        setSaveResult(
          history.save(report, runner.data, runner.stamp, data === report ? checks.live : null),
        )
      }
    >
      <Save />
      {t('保存到本机', 'Save locally')}
    </button>
  );
  const quickActions = [
    ['checks', Activity, t('检测本机网络', 'Diagnostics')],
    ['compare', Layers, t('多库对照', 'Compare')],
    ['registry', Landmark, t('查注册信息', 'WHOIS')],
  ] as const;
  const links = [
    ['dashboard', LayoutGrid, t('仪表盘', 'Dashboard')],
    ['diagnostics', Activity, t('网络检测', 'Diagnostics')],
    ['history', History, t('历史记录', 'History')],
    ['tools', Wrench, t('工具箱', 'Tools')],
  ] as const;
  const info = [
    ['sources', Database, titles.sources],
    ['rules', ChartNoAxesColumn, titles.rules],
    ['privacy', LockKeyhole, titles.privacy],
  ] as const;
  return (
    <div className={'app' + (compact ? ' compact' : '')}>
      <aside>
        <div className="identity">
          <button className="brand" onClick={home} aria-label="OpenIP">
            <img src="/ip/assets/openip.svg" width="34" height="34" alt="" />
            OpenIP
          </button>
          <button
            className="icon collapse"
            aria-expanded={!compact}
            aria-label={compact ? t('展开侧栏', 'Expand sidebar') : t('收起侧栏', 'Collapse sidebar')}
            onClick={() => setCompact(!compact)}
          >
            <PanelLeft />
          </button>
        </div>
        <nav aria-label={t('导航', 'Navigation')}>
          {links.map(([id, Icon, label]) => (
            <button
              key={id}
              aria-label={label}
              title={label}
              aria-current={id === page ? 'page' : undefined}
              data-page={id}
              onClick={() => go(id)}
            >
              <Icon />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="about">
          {info.map(([id, Icon, label]) => (
            <button key={id} aria-label={label} title={label} onClick={() => open(id)}>
              <Icon />
              <span>{label}</span>
            </button>
          ))}
        </div>
        <div className="actions">
          <button onClick={() => setEn(!en)} aria-label={en ? '切换中文' : 'Switch to English'}>
            <Languages />
            <span>{t('界面语言', 'Language')}</span>
            <b>{t('EN', '中文')}</b>
          </button>
          <button
            onClick={() => setDark(!dark)}
            role="switch"
            aria-checked={dark}
            aria-label={dark ? t('浅色模式', 'Light mode') : t('深色模式', 'Dark mode')}
          >
            {dark ? <Sun /> : <Moon />}
            <span>{t('深色模式', 'Dark mode')}</span>
            <i className="switch" />
          </button>
        </div>
      </aside>
      <main>
        <header className={'toolbar ' + (page === 'dashboard' ? '' : 'subpage')}>
          {page === 'dashboard' ? (
            <div className="dashboard-heading">
              <h1>
                <span className="mobile-brand">OpenIP · </span>
                {t('IP 质量检测', 'IP quality check')}
              </h1>
              <div className="project-source">
                <a
                  href={repositoryUrl}
                  className="repository-link"
                  target="_blank"
                  rel="noopener noreferrer"
                  title={t('在 GitHub 上查看 OpenIP 源码', 'View OpenIP on GitHub')}
                >
                  <CodeXml aria-hidden="true" />
                  {repositoryUrl}
                  <ArrowUpRight aria-hidden="true" />
                </a>
                <a
                  className="source-license"
                  href={repositoryUrl + '/blob/main/LICENSE'}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t('完全开源', 'Open source')} · MIT
                </a>
              </div>
              <button
                className="privacy-summary"
                onClick={() => open('privacy')}
                aria-haspopup="dialog"
              >
                <ShieldCheck aria-hidden="true" />
                {t(
                  '不收集任何用户行为数据 · 服务端不保存查询记录',
                  'No tracking · No server-side query history',
                )}
                <ChevronRight aria-hidden="true" />
              </button>
            </div>
          ) : (
            <h1>{links.find(([id]) => id === page)?.[2]}</h1>
          )}
          {page === 'dashboard' && (
            <form
              role="search"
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
                placeholder={t('输入 IPv4 或 IPv6 地址', 'IPv4 or IPv6 address')}
              />
              {query && (
                <button
                  type="button"
                  className="clear icon"
                  aria-label={t('清空', 'Clear')}
                  onClick={() => setQuery('')}
                >
                  <X />
                </button>
              )}
              <button className="primary" disabled={loading}>
                {t('查询', 'Look up')}
                <ArrowRight />
              </button>
            </form>
          )}
          {page === 'diagnostics' && own && saveButton(own)}
        </header>
        {page === 'tools' && <Tools t={t} en={en} report={data} lookup={lookup} />}
        {page === 'history' && <HistoryPage store={history} t={t} en={en} lookup={lookup} />}
        {page === 'diagnostics' && <Diagnostics runner={runner} own={own} t={t} en={en} />}
        {page === 'dashboard' && (
          <>
            {error && (
              <div role="alert" className="error">
                <AlertCircle />
                {problem}
                {error !== 'invalid_ip' && (
                  <button onClick={() => void search(retry)}>{t('重试', 'Retry')}</button>
                )}
              </div>
            )}
            {data && sources.some(([id]) => data.versions[id]?.expired) && (
              <p role="status" className="notice caution">
                <AlertCircle />
                {t('已暂停使用过期数据', 'Expired data excluded')} ·{' '}
                {sources
                  .filter(([id]) => data.versions[id]?.expired)
                  .map(([, name]) => name)
                  .join(' / ')}
              </p>
            )}
            <div aria-busy={loading} aria-live="polite" className="dashboard">
              {!data && loading && (
                <div className="panel placeholder">
                  <RefreshCw className="rotate" />
                  {t('正在检测当前出口…', 'Checking your connection…')}
                </div>
              )}
              {data && (
                <>
                  <section className="panel hero">
                    <div className="aura">
                      <Scallop lobes={12} depth={1.9} />
                    </div>
                    <div className="eyebrow">
                      <h2>
                        <SquareActivity />
                        {!data.self
                          ? t('查询结果', 'IP lookup')
                          : own
                            ? t('当前出口 IP', 'Your public IP')
                            : t('上次出口 IP', 'Last known IP')}
                      </h2>
                      <span className="chip online">{fmtIp(data.v)}</span>
                      {!defaultReport && (
                        <button className="mine" onClick={home}>
                          <LocateFixed />
                          {t('查看我的 IP', 'My IP')}
                        </button>
                      )}
                    </div>
                    <div
                      className={
                        'address-wrap' + (data.v === 6 ? ' ipv6' : data.ip.length >= 13 ? ' wide' : '')
                      }
                    >
                      <span className="country">
                        <Scallop lobes={4} depth={8} />
                        <b>{geo?.country || blanks}</b>
                      </span>
                      <div className="address">
                        <strong>
                          {data.v === 6
                            ? data.ip.split(/(?<=:)(?!:)/).map((part, index) => (
                                <Fragment key={index}>
                                  {index > 0 && <wbr />}
                                  {part}
                                </Fragment>
                              ))
                            : data.ip}
                        </strong>
                        <button
                          className="icon"
                          aria-label={t('复制 IP', 'Copy IP')}
                          title={t('复制 IP', 'Copy IP')}
                          onClick={copy}
                        >
                          {copied ? <Check className="ok" /> : <Copy />}
                        </button>
                        <span className="sr">{copied ? t('已复制', 'Copied') : ''}</span>
                      </div>
                      <div className="chips">
                        <span className="chip">{kindLabel(data.category.type, en)}</span>
                        <span
                          className={
                            'summary chip ' +
                            (!status
                              ? 'muted'
                              : status.hits >= 3 || checks.hits > 0
                                ? 'high'
                                : status.hits || status.nearby
                                  ? 'warn'
                                  : 'good')
                          }
                        >
                          {!status
                            ? t('暂无评分', 'No score')
                            : checks.hits
                              ? t('实时名单命中', 'Live listing')
                              : status.hits >= 3
                                ? t('多份名单命中', 'Multiple hits')
                                : status.hits
                                  ? t('有名单记录', 'Listed')
                                  : status.nearby
                                    ? t('同网段有风险记录', 'Subnet activity')
                                    : t('IPsum 未命中', 'No IPsum hits')}
                        </span>
                      </div>
                      <button
                        className="refresh"
                        title={refresh}
                        disabled={loading}
                        aria-label={refresh}
                        onClick={() => void search(data.self ? '' : data.ip)}
                      >
                        <Scallop lobes={10} depth={2.35} />
                        <RefreshCw className={loading ? 'rotate' : ''} />
                      </button>
                    </div>
                    <dl className="provider">
                      <Row label={t('自治系统号', 'ASN')} value={net?.asn ? 'AS' + net.asn : blanks} />
                      <Row label={t('所属机构', 'Organization')} value={net?.org || blanks} />
                    </dl>
                  </section>
                  <Score
                    report={data}
                    checks={checks}
                    show={() => open('rules')}
                    t={t}
                    privacyCard={
                      showPrivacyCard ? (
                        <PrivacyMetric
                          result={runner.assessment}
                          active={runner.checking}
                          t={t}
                          show={showPrivacy}
                        />
                      ) : null
                    }
                  />
                  {showPrivacyCard && <ExitOverview report={data} runner={runner} t={t} />}
                  <div className="panel quick-actions">
                    {quickActions.map(([id, Icon, label]) => (
                      <button
                        key={id}
                        id={'toggle-' + id}
                        aria-expanded={expanded === id}
                        aria-controls={expanded === id ? 'quick-' + id : undefined}
                        onClick={() => setExpanded(expanded === id ? null : id)}
                      >
                        <Icon />
                        {label}
                      </button>
                    ))}
                    {saveButton(data)}
                  </div>
                  {expanded && (
                    <div
                      className={'span quick-panel quick-' + expanded}
                      role="region"
                      tabIndex={-1}
                      aria-labelledby={'toggle-' + expanded}
                      id={'quick-' + expanded}
                    >
                      {expanded === 'checks' && (
                        <Diagnostics inline runner={runner} own={own} t={t} en={en} />
                      )}
                      {expanded === 'compare' && (
                        <div className="dashboard">
                          <Compare checks={checks} report={data} t={t} en={en} />
                        </div>
                      )}
                      {expanded === 'registry' && (
                        <Registry key={data.ip} report={data} t={t} en={en} />
                      )}
                    </div>
                  )}
                  <section className="panel network">
                    <h2>
                      <Network />
                      {t('网络信息', 'Network')}
                    </h2>
                    <dl>
                      <Row
                        icon={Earth}
                        label={t('登记地区', 'Registered region')}
                        value={reg ? country(reg.country) : blanks}
                      />
                      <Row
                        icon={Landmark}
                        label={t('注册管理机构', 'Internet registry')}
                        value={reg?.name.toUpperCase() || blanks}
                      />
                      <Row
                        icon={MapPinCheck}
                        label={t('登记与定位', 'Registered vs. located')}
                        value={
                          !reg || !geo || ['EU', 'AP', 'ZZ'].includes(reg.country)
                            ? blanks
                            : reg.country === geo.country
                              ? t('国家或地区一致', 'Same region')
                              : t('跨地区', 'Different regions')
                        }
                      />
                      {showPrivacyCard && data.v === 4 && (
                        <Row
                          icon={Grid3X3}
                          label={t('网段风险 /24', 'Subnet risk /24')}
                          value={status ? status.neighbors + ' / 255' : blanks}
                        />
                      )}
                      <Row
                        icon={GlobeLock}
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
                  <LocationCard report={data} place={geoText} t={t} en={en} />
                  <section className="panel meta">
                    <h2>
                      <Database />
                      {titles.sources}
                      <button onClick={() => open('sources')}>
                        {t('查看详情', 'Details')}
                        <ChevronRight />
                      </button>
                    </h2>
                    <div className="databases">
                      {sources.map(([id, name]) => {
                        const Icon = sourceIcons[id];
                        const version = data.versions[id];
                        return (
                          <div key={id} className="dataset">
                            <span>
                              <Icon />
                            </span>
                            <div>
                              <strong>
                                {name}{' '}
                                {version?.expired && (
                                  <small className="caution">{t('已过期', 'Expired')}</small>
                                )}
                              </strong>
                              <time dateTime={version?.date}>
                                {version?.date ?? t('等待更新', 'Pending')}
                              </time>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                </>
              )}
            </div>
          </>
        )}
        {saveResult !== null && (
          <div className="save-message" role={saveResult ? 'status' : 'alert'}>
            {saveResult ? <Check /> : <AlertCircle />}
            {saveResult
              ? t('已保存到本机', 'Saved locally')
              : t(
                  '保存失败，请检查浏览器存储权限或剩余空间。',
                  'Save failed. Check browser storage permissions and available space.',
                )}
          </div>
        )}
        <footer>
          <div className="mobile-links">
            {info.map(([id, , label]) => (
              <button key={id} onClick={() => open(id)}>
                {label}
              </button>
            ))}
          </div>
          <a href="https://db-ip.com/" target="_blank" rel="noopener noreferrer">
            IP Geolocation by DB-IP <ArrowUpRight />
          </a>
        </footer>
      </main>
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
                    <small>{data?.versions[id]?.date}</small>
                  </strong>
                  <p>{t(zh, eng)}</p>
                  {data?.versions[id]?.expired && (
                    <span className="chip warn">{t('快照已过期', 'Snapshot expired')}</span>
                  )}
                  {data?.versions[id] && (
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
              {data && <Breakdown report={data} checks={checks} t={t} en={en} />}
              <details className="rules-list">
                <summary>{t('完整规则与来源', 'Rules and sources')}</summary>
                <p>
                  {t(
                    'IPsum 命中 1、2、3–4、至少 5 份分别扣 20、40、65、85 分。同一 /24 的其他标记地址达到 5、20、64 个分别扣 3、8、15 分，各取最高档。',
                    'IPsum 1, 2, 3–4 or 5+ hits cost 20, 40, 65 or 85. For 5, 20 or 64 listed neighbors deduct 3, 8 or 15, highest tier only.',
                  )}
                </p>
                <p>
                  {t(
                    '网络类型只计一次。VPN 扣 20，机房、CDN 或已知 Anycast 解析服务扣 15，企业网关扣 4。网络类型不代表违规记录。',
                    'One network adjustment only. VPN −20, hosting, CDN or known anycast DNS −15, enterprise gateway −4. Classification alone is not an abuse report.',
                  )}
                </p>
                <p>
                  {t(
                    'DB-IP 和登记地区不同扣 5，与 sapics 不同扣 4。CDN、已知 Anycast 或相应来源缺失时不作该项扣分。',
                    'Deduct 5 for a DB-IP vs registry difference, 4 for DB-IP vs sapics. Skip missing comparisons, CDN and known anycast.',
                  )}
                </p>
                <p>
                  {t(
                    '每项有效 DNSBL 命中再扣 12，一项命中最高 65 分，两项及以上最高 40 分。最低 0 分。未启动、超时或失效的来源不计。',
                    'Each verified DNSBL listing costs 12. Cap at 65 for one or 40 for two or more. Minimum 0. Missing or failed results have no effect.',
                  )}
                </p>
                <p className="project-links">
                  <a href="https://www.spamcop.net/bl.shtml" target="_blank" rel="noopener noreferrer">
                    SpamCop
                  </a>
                  <a href="https://dronebl.org/docs/howtouse" target="_blank" rel="noopener noreferrer">
                    DroneBL
                  </a>
                  <a
                    href="https://www.blocklist.de/en/rbldns.html"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Blocklist.de
                  </a>
                  <a
                    href={repositoryUrl + '/blob/main/shared/quality.ts'}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t('评分源码', 'Scoring code')}
                  </a>
                </p>
              </details>
            </>
          ) : (
            <>
              <p>
                {t(
                  'OpenIP Beta 的项目代码完全开源，采用 MIT 许可证。本站不收集任何用于统计、跟踪或广告的个人信息，不设置跟踪 Cookie，服务端不记录访客 IP、查询历史或检测结果。',
                  'OpenIP Beta is fully open source under the MIT license. We collect no personal information for analytics, tracking or advertising, set no tracking cookies and keep no server-side visitor IP logs, query history or test results.',
                )}
              </p>
              <p>
                {t(
                  '检测出口和查询归属地时，服务会即时处理连接 IP 或你输入的地址，在 Cloudflare D1 中只读查询。限流使用每小时更换的临时标识。Cloudflare 作为托管服务商会处理网络请求。',
                  'To detect your public IP or look up an address, we process the connecting or submitted IP and read from Cloudflare D1. Rate limits use an hourly rotating identifier. Cloudflare processes network requests as the host.',
                )}
              </p>
              <p>
                {t(
                  '多库对照只使用本站快照，待查地址不会发送给外部定位服务。手动核验实时黑名单时，Cloudflare DNS、SpamCop、DroneBL 和 Blocklist.de 可看到反向查询地址。本地开发预览通过 huarun.win 获取出口 IP。',
                  'IP comparison uses only our snapshots and sends nothing to external geolocation services. Live list checks send the reversed address via Cloudflare DNS to SpamCop, DroneBL and Blocklist.de. Local development previews use huarun.win to detect the public IP.',
                )}
              </p>
              <p>
                {t(
                  '网络检测只在手动启动后连接所列服务。Cloudflare、Google、Twilio 和 BlackBerry 的 STUN 服务可能看到网页出口以外的公网地址。DNS 检测由 dnsleak.dev 观测递归解析器，该服务声明结果保留 10 分钟。隐私分在浏览器计算，不上传 WebRTC 候选地址。',
                  'Tests contact listed services on demand. Cloudflare, Google, Twilio and BlackBerry STUN can see public IPs other than your web exit. dnsleak.dev observes resolvers and says it retains results for 10 minutes. Privacy scoring runs locally. WebRTC candidates are not sent to OpenIP.',
                )}
              </p>
              <p>
                {t(
                  '工具箱的注册查询会发送输入给 RDAP 查询服务和相应注册机构，ASN 档案还会查询 RIPEstat。批量 IP 查询只发给本站，子网计算只在浏览器运行。',
                  'Registry queries contact RDAP services and registries. ASN profiles also use RIPEstat. Batch lookups use this site only and subnet calculations run locally.',
                )}
              </p>
              <p>
                {t(
                  '只有点击「保存到本机」并确认后，浏览器才会保存当前地址、查询结果和已完成的本机测试摘要。历史记录最多保留 20 条，可在历史页删除。',
                  'Only confirmed saves store the address, lookup and any completed local test summaries in this browser. History keeps up to 20 items and can be cleared.',
                )}
              </p>
            </>
          )}
          {tab === 'privacy' && (
            <p className="project-links">
              <a target="_blank" rel="noopener noreferrer" href={repositoryUrl}>
                {t('GitHub 源码', 'GitHub source')} <ArrowUpRight />
              </a>
              <a target="_blank" rel="noopener noreferrer" href="/ip/assets/licenses.txt">
                {t('许可和第三方声明', 'Licenses and notices')} <ArrowUpRight />
              </a>
            </p>
          )}
          <div className="fine">
            <Info />
            {t('检测结果仅供参考。', 'Results are estimates.')}
          </div>
        </article>
      </dialog>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
