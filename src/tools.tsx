import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Calculator, Database, Landmark, RefreshCw, Search, X } from 'lucide-react';
import { type Report } from '../worker/query.ts';
import { labelCountry, queryIP, type T } from './client.ts';
import { CheckRow } from './diagnostics.tsx';
import {
  batchAddresses,
  batchLimit,
  registrationTarget,
  registryLookup,
  subnet,
  type Target,
} from './tool-model.ts';

type Props = { t: T; en: boolean; report: Report | null; lookup: (value: string) => void };
const attrs = {
  autoComplete: 'off',
  autoCapitalize: 'off',
  autoCorrect: 'off',
  spellCheck: false,
} as const;

export function Registry({ t, en, report }: Omit<Props, 'lookup'>) {
  const [value, setValue] = useState(report?.ip || '');
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [result, setResult] = useState<
    (Awaited<ReturnType<typeof registryLookup>> & { target: Target }) | null
  >(null);
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  function fill(s: string) {
    setValue(s);
    setInvalid(false);
    setResult(null);
  }
  async function submit() {
    const target = registrationTarget(value);
    setInvalid(!target);
    setResult(null);
    if (!target) return;
    const ctrl = (current.current = new AbortController());
    setBusy(true);
    try {
      const data = await registryLookup(target, ctrl.signal);
      if (!ctrl.signal.aborted) setResult({ ...data, target });
    } catch {
      if (!ctrl.signal.aborted) setResult({ target, rdap: null, overview: null });
    } finally {
      if (!ctrl.signal.aborted) setBusy(false);
    }
  }
  const r = result?.rdap,
    a = result?.overview;
  const asn = report?.network?.asn;
  const domain = result?.target.kind === 'domain';
  return (
    <section className="panel registry-tool">
      <h2>
        <Landmark />
        {t('WHOIS 与 ASN 档案', 'WHOIS & ASN profile')}
      </h2>
      <p className="note">
        {t(
          '用 RDAP 查询注册资料。提交后会把输入发给对应注册服务，ASN 还会查询 RIPEstat 的路由公告状态。',
          'Queries are sent to RDAP registration services. ASN queries also check announcements via RIPEstat.',
        )}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <input
          {...attrs}
          required
          maxLength={253}
          disabled={busy}
          value={value}
          aria-label={t('IP、ASN 或域名', 'IP, ASN or domain')}
          onChange={(e) => fill(e.target.value)}
          placeholder={t('公网 IP、ASN 或域名', 'Public IP, ASN or domain')}
        />
        <button className="primary" disabled={busy}>
          {busy ? <RefreshCw className="rotate" /> : <Search />}
          {busy ? t('查询中', 'Looking up') : t('查询', 'Look up')}
        </button>
      </form>
      {report && (
        <div className="presets">
          <button disabled={busy} onClick={() => fill(report.ip)}>
            {t('仪表盘 IP', 'Dashboard IP')}
          </button>
          {asn && (
            <button disabled={busy} onClick={() => fill('AS' + asn)}>
              AS{asn}
            </button>
          )}
          {value && (
            <button disabled={busy} onClick={() => fill('')}>
              {t('清空', 'Clear')}
            </button>
          )}
        </div>
      )}
      {invalid && (
        <p role="alert" className="notice caution">
          {t(
            '请输入公网 IP、ASN 或不含路径的完整域名。',
            'Enter a public IP, ASN or domain without a path.',
          )}
        </p>
      )}
      {result && (
        <div aria-live="polite">
          <div className="results">
            <CheckRow label={result.target.query} hint={r?.host || 'RDAP'}>
              {r?.name || r?.handle || t('注册资料不可用', 'Registration unavailable')}
            </CheckRow>
            {r?.holder && (
              <CheckRow label={domain ? t('注册商', 'Registrar') : t('登记机构', 'Registrant')}>
                {r.holder}
              </CheckRow>
            )}
            {r?.handle && r.handle !== r.name && (
              <CheckRow label={t('注册标识', 'Handle')}>{r.handle}</CheckRow>
            )}
            {r?.country && (
              <CheckRow label={t('登记地区', 'Registered region')}>{labelCountry(r.country, en)}</CheckRow>
            )}
            {r?.range && <CheckRow label={t('地址范围', 'Address range')}>{r.range}</CheckRow>}
            {r?.status && <CheckRow label={t('状态', 'Status')}>{r.status}</CheckRow>}
            {r?.registered && <CheckRow label={t('登记日期', 'Registered')}>{r.registered}</CheckRow>}
            {r?.updated && <CheckRow label={t('最后修改', 'Last changed')}>{r.updated}</CheckRow>}
            {r?.expires && <CheckRow label={t('到期日期', 'Expires')}>{r.expires}</CheckRow>}
            {r?.servers && <CheckRow label={t('权威 DNS', 'Name servers')}>{r.servers}</CheckRow>}
            {a?.holder && <CheckRow label="RIPEstat">{a.holder}</CheckRow>}
            {a?.block && (
              <CheckRow label={t('ASN 分配范围', 'ASN block')} hint={a.description}>
                {a.block}
              </CheckRow>
            )}
            {result.target.kind === 'asn' && (
              <CheckRow label={t('BGP 公告', 'BGP announcement')} hint="RIPEstat">
                {a?.announced == null
                  ? t('未取得数据', 'Unavailable')
                  : a.announced
                    ? t('已观测到', 'Observed')
                    : t('未观测到', 'Not observed')}
              </CheckRow>
            )}
          </div>
          {!r && (
            <p className="note">
              {t(
                '可能没有记录，或注册服务不支持浏览器直查。',
                'There may be no record or the registry may not support browser queries.',
              )}{' '}
              {domain && (
                <a
                  href={
                    'https://lookup.icann.org/en/lookup?name=' + encodeURIComponent(result.target.query)
                  }
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  ICANN Lookup ↗
                </a>
              )}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

type BatchRow = { ip: string; valid: boolean; report?: Report; error?: 'limit' | 'cancel' | 'request' };
function Batch({ lookup, t, en }: Props) {
  const [value, setValue] = useState('');
  const [rows, setRows] = useState<BatchRow[]>([]);
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  async function submit() {
    const items = batchAddresses(value);
    if (!items?.length) {
      setInvalid(true);
      setRows([]);
      return;
    }
    setInvalid(false);
    setRows(items);
    setBusy(true);
    const ctrl = (current.current = new AbortController());
    let next = 0;
    const run = async () => {
      while (next < items.length && !ctrl.signal.aborted) {
        const row = items[next++];
        if (!row.valid) continue;
        let result: Partial<BatchRow>;
        try {
          const report = await queryIP(row.ip, AbortSignal.any([ctrl.signal, AbortSignal.timeout(12000)]));
          result = { report };
        } catch (e) {
          result = { error: e instanceof Error && e.message === 'rate_limited' ? 'limit' : 'request' };
        }
        if (!ctrl.signal.aborted)
          setRows((prev) => prev.map((item) => (item.ip === row.ip ? { ...item, ...result } : item)));
      }
    };
    await Promise.all([run(), run()]);
    if (!ctrl.signal.aborted) setBusy(false);
  }
  function cancel() {
    current.current?.abort();
    setBusy(false);
    setRows((prev) => prev.map((r) => (r.report || r.error || !r.valid ? r : { ...r, error: 'cancel' })));
  }
  return (
    <section className="panel batch-tool">
      <h2>
        <Database />
        {t('批量查询', 'Batch lookup')}
      </h2>
      <p className="note">
        {t(
          '用空格、换行或逗号分隔。去重后最多 ' + batchLimit + ' 个公网 IP，仅查询本站数据库。',
          'Separate up to ' +
            batchLimit +
            ' distinct public IPs with spaces, newlines or commas. Uses this site’s database only.',
        )}
      </p>
      <textarea
        {...attrs}
        disabled={busy}
        value={value}
        maxLength={1024}
        rows={3}
        onChange={(e) => {
          setValue(e.target.value);
          setInvalid(false);
          setRows([]);
        }}
        aria-label={t('批量 IP 地址', 'Batch IP addresses')}
        placeholder={t('粘贴 IPv4 或 IPv6 地址', 'Paste IPv4 or IPv6 addresses')}
      />
      <div className="batch-submit">
        {busy ? (
          <button className="light-button" onClick={cancel}>
            <X />
            {t('停止', 'Stop')}
          </button>
        ) : (
          <button className="solid" disabled={!value.trim()} onClick={() => void submit()}>
            <Search />
            {t('批量查询', 'Look up all')}
          </button>
        )}
        {rows.length > 0 && (
          <small>
            {rows.filter((r) => r.report).length}/{rows.length} {t('条成功', 'successful')}
          </small>
        )}
      </div>
      {invalid && (
        <p className="notice caution" role="alert">
          {t('请输入 1 至 10 个不同地址。', 'Enter 1 to 10 distinct addresses.')}
        </p>
      )}
      {rows.length > 0 && (
        <div className="results" aria-live="polite">
          {rows.map(({ ip, report: r, error, valid }) => (
            <CheckRow
              key={ip}
              label={ip}
              hint={
                r
                  ? [
                      r.network?.asn ? 'AS' + r.network.asn : null,
                      r.risk ? t('基础分 ', 'Base score ') + r.risk.score : t('暂无评分', 'No score'),
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : null
              }
            >
              {r ? (
                <button onClick={() => lookup(ip)}>
                  {[labelCountry(r.location?.country, en), r.location?.city].filter(Boolean).join(' · ')}
                  <ArrowRight />
                </button>
              ) : !valid ? (
                t('非公网或无效', 'Not public or invalid')
              ) : error === 'limit' ? (
                t('请求过多', 'Rate limited')
              ) : error === 'cancel' ? (
                t('已停止', 'Stopped')
              ) : error ? (
                t('查询失败', 'Failed')
              ) : (
                t('等待中', 'Pending')
              )}
            </CheckRow>
          ))}
        </div>
      )}
    </section>
  );
}

function CalculatorTool({ report, t }: Props) {
  const [value, setValue] = useState('');
  const [result, setResult] = useState<ReturnType<typeof subnet> | undefined>();
  const preset = report ? report.ip + (report.v === 4 ? '/24' : '/64') : '';
  return (
    <section className="panel span calc-tool">
      <h2>
        <Calculator />
        {t('IP 子网计算器', 'IP subnet calculator')}
      </h2>
      <p className="note">
        {t(
          '支持 IPv4、IPv6 和内网地址。仅在浏览器里计算，不发起网络请求。',
          'IPv4, IPv6 and private addresses are supported. Calculated entirely in your browser.',
        )}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setResult(subnet(value));
        }}
      >
        <input
          {...attrs}
          required
          maxLength={64}
          aria-label="CIDR"
          value={value}
          placeholder={t(
            '输入地址和前缀长度，如 192.168.1.1/24',
            'Address and prefix, e.g. 192.168.1.1/24',
          )}
          onChange={(e) => {
            setValue(e.target.value);
            setResult(undefined);
          }}
        />
        <button className="primary">
          {t('计算', 'Calculate')}
          <ArrowRight />
        </button>
      </form>
      {preset && (
        <div className="presets">
          <button
            onClick={() => {
              setValue(preset);
              setResult(subnet(preset));
            }}
          >
            {t('使用仪表盘 IP', 'Use dashboard IP')} {report?.v === 4 ? '/24' : '/64'}
          </button>
        </div>
      )}
      {result === null && (
        <p className="notice caution" role="alert">
          {t(
            '请输入合法的 IPv4 /0–32 或 IPv6 /0–128 地址和前缀。',
            'Use IPv4 with /0–32 or IPv6 with /0–128.',
          )}
        </p>
      )}
      {result && (
        <>
          <div className="results" aria-live="polite">
            <CheckRow label={t('网络地址', 'Network')}>{result.network}</CheckRow>
            <CheckRow label={t('子网掩码', 'Subnet mask')}>{result.mask}</CheckRow>
            <CheckRow label={t('首地址', 'First address')}>{result.first}</CheckRow>
            <CheckRow label={t('末地址', 'Last address')}>{result.last}</CheckRow>
            <CheckRow label={t('地址总数', 'Total addresses')}>{result.size}</CheckRow>
            <CheckRow label={t('广播地址', 'Broadcast')}>{result.broadcast || t('不适用', 'N/A')}</CheckRow>
            {result.usable && (
              <>
                <CheckRow label={t('可用地址数', 'Usable addresses')}>{result.usable}</CheckRow>
                <CheckRow label={t('可用范围', 'Usable range')}>
                  {result.start} – {result.end}
                </CheckRow>
              </>
            )}
          </div>
          {result.v === 4 && !result.broadcast && (
            <p className="note">
              {t(
                '/31 按点对点链路计算，/32 按单地址计算。',
                'A /31 is treated as point-to-point and a /32 as one address.',
              )}
            </p>
          )}
        </>
      )}
    </section>
  );
}

export function Tools(props: Props) {
  return (
    <div className="dashboard tools">
      <Registry {...props} />
      <Batch {...props} />
      <CalculatorTool {...props} />
    </div>
  );
}
