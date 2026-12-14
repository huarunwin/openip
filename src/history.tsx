import { useEffect, useState } from 'react';
import type { LiveCheck } from './blocklists.ts';
import { Archive, ArrowUpRight, Columns2, History, Trash2 } from 'lucide-react';
import {
  fields,
  historyKey,
  legacyHistoryKey,
  maxHistory,
  parseHistory,
  snapshot,
  type Field,
  type Snapshot,
} from './snapshot.ts';
import type { Report } from '../worker/query.ts';
import type { Measurements, TestName } from './measure.ts';
import { labelCountry, kindLabel, type T } from './client.ts';

// Older local previews used the previous project name. Only migrate on a confirmed edit.
function readSaved() {
  return parseHistory(localStorage.getItem(historyKey) ?? localStorage.getItem(legacyHistoryKey));
}
export function useHistory(t: T) {
  const [rows, setRows] = useState<Snapshot[]>([]);
  const [blocked, setBlocked] = useState(false);
  function load() {
    try {
      setRows(readSaved());
      setBlocked(false);
    } catch {
      setBlocked(true);
    }
  }
  useEffect(() => {
    load();
    const change = (e: StorageEvent) => {
      if (!e.key || e.key === historyKey || e.key === legacyHistoryKey) load();
    };
    window.addEventListener('storage', change);
    return () => window.removeEventListener('storage', change);
  }, []);
  function update(change: (items: Snapshot[]) => Snapshot[]) {
    try {
      const next = change(readSaved()).slice(0, maxHistory);
      if (next.length) localStorage.setItem(historyKey, JSON.stringify(next));
      else localStorage.removeItem(historyKey);
      localStorage.removeItem(legacyHistoryKey);
      setRows(next);
      setBlocked(false);
      return true;
    } catch {
      setBlocked(true);
      return false;
    }
  }
  function save(report: Report, data: Measurements, stamp: Snapshot['stamp'], live?: LiveCheck | null) {
    const message = report.self
      ? t(
          '将当前 IP 和已完成的网络检测结果（含解析器和 WebRTC 公网地址）保存在本机？',
          'Save your IP and completed checks, including resolver and public WebRTC addresses, on this device?',
        )
      : t('将此 IP 和查询结果保存在本机？', 'Save this IP and its lookup results on this device?');
    if (
      !window.confirm(
        message +
          '\n' +
          t(
            '仅保留最近 20 条，可随时删除。',
            'Only the last 20 are kept. You can delete them anytime.',
          ),
      )
    )
      return null;
    return update((items) => [snapshot(report, data, stamp, live), ...items]);
  }
  function remove(id?: string) {
    if (
      window.confirm(
        id
          ? t('删除这条本机记录？', 'Delete this saved result?')
          : t('清空本机的全部检测记录？', 'Delete all saved results on this device?'),
      )
    ) {
      if (id) update((items) => items.filter((r) => r.id !== id));
      else
        try {
          localStorage.removeItem(historyKey);
          localStorage.removeItem(legacyHistoryKey);
          setRows([]);
          setBlocked(false);
        } catch {
          setBlocked(true);
        }
    }
  }
  return { rows, blocked, save, remove };
}

const timing: Partial<Record<Field, TestName>> = {
  exits: 'exits',
  dns: 'resolvers',
  rtc: 'webRTC',
  sites: 'connectivity',
  speedPlan: 'speed',
  download: 'speed',
};
export function HistoryPage({
  store,
  t,
  en,
  lookup,
}: {
  store: ReturnType<typeof useHistory>;
  t: T;
  en: boolean;
  lookup: (s: string) => void;
}) {
  const { rows, blocked, remove } = store;
  const [first, setFirst] = useState(''),
    [second, setSecond] = useState('');
  const left = rows.find((r) => r.id === first) ?? rows[0];
  const right = rows.find((r) => r.id === second && r !== left) ?? rows.find((r) => r !== left);
  const labels: Record<Field, string> = {
    ip: 'IP',
    country: t('国家或地区', 'Region'),
    city: t('城市', 'City'),
    asn: 'ASN',
    org: t('所属机构', 'Organization'),
    kind: t('网络类型', 'Network'),
    model: t('评分版本', 'Score version'),
    score: t('IP 质量分', 'IP quality'),
    privacyScore: t('网络隐私分', 'Network privacy'),
    dnsbl: t('实时黑名单', 'Live blocklists'),
    hits: t('名单命中', 'List hits'),
    neighbors: t('同段标记', 'Listed neighbors'),
    date: t('名单日期', 'List date'),
    exits: t('双栈出口', 'Probes'),
    dns: 'DNS',
    rtc: 'WebRTC',
    sites: t('连通性', 'Connectivity'),
    speedPlan: t('测速档位', 'Test size'),
    download: t('下载', 'Download'),
    upload: t('上传', 'Upload'),
    latency: t('延迟', 'Latency'),
    jitter: t('抖动', 'Jitter'),
    loss: t('往返丢包', 'Loss'),
  };
  const date = (when: number) =>
    new Date(when).toLocaleString(en ? 'en-GB' : 'zh-CN', {
      hour12: false,
      month: '2-digit',
      day: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  function display(r: Snapshot, k: Field) {
    const value = r.values[k];
    const name = timing[k];
    const when =
      k === 'privacyScore' && value
        ? Math.max(r.stamp.exits ?? 0, r.stamp.resolvers ?? 0, r.stamp.webRTC ?? 0) || null
        : name
          ? r.stamp[name]
          : null;
    return (
      <div>
        {value
          ? k === 'kind'
            ? kindLabel(value, en)
            : k === 'country'
              ? labelCountry(value, en)
              : value
          : '—'}
        {when && <small>{date(when)}</small>}
      </div>
    );
  }
  const selector = (r: Snapshot, side: 'A' | 'B') => (
    <label>
      {side}
      <select
        aria-label={t('记录 ', 'Record ') + side}
        value={r.id}
        onChange={(e) => {
          const next = e.target.value;
          if (side === 'A') {
            if (next === right?.id) setSecond(left.id);
            setFirst(next);
          } else {
            if (next === left.id) setFirst(right!.id);
            setSecond(next);
          }
        }}
      >
        {rows.map((s, i) => (
          <option value={s.id} key={s.id}>
            {i + 1} · {s.values.ip} · {date(s.when)}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <div className="dashboard history">
      <section className="panel span">
        <h2>
          <History />
          {t('本机记录', 'Saved on this device')} · {rows.length}/{maxHistory}
          {(rows.length > 0 || blocked) && (
            <button className="light-button" onClick={() => remove()}>
              <Trash2 />
              {t('清空', 'Clear all')}
            </button>
          )}
        </h2>
        <p className="note">
          {t(
            '仅保留手动保存的最近 20 条，清理浏览器站点数据会一并删除。保存两条后可选择任意两次对比。',
            'The last 20 manual saves stay in this browser until site data is cleared. Save two results to compare them.',
          )}
        </p>
        {blocked && (
          <p className="notice caution" role="alert">
            {t(
              '无法读写本机记录，请检查浏览器的存储权限或剩余空间。',
              'Could not access history. Check browser storage permissions or available space.',
            )}
          </p>
        )}
        {rows.length === 0 && !blocked && (
          <div className="empty-state">
            <Archive />
            <strong>{t('还没有记录', 'No saved results')}</strong>
            <p>
              {t(
                '在仪表盘或网络检测页点击「保存到本机」。',
                'Choose “Save locally” in Dashboard or Diagnostics.',
              )}
            </p>
          </div>
        )}
        {left && (
          <div className="saved-list">
            {rows.map((r, i) => (
              <div key={r.id} className="saved">
                <span className="slot">{r === left ? 'A' : r === right ? 'B' : i + 1}</span>
                <div>
                  <strong>{r.values.ip}</strong>
                  <small>
                    {date(r.when)} · {r.self ? t('本机', 'This device') : t('查询', 'Lookup')}
                  </small>
                </div>
                <button className="light-button" onClick={() => lookup(r.values.ip)}>
                  {t('复查', 'Look up')}
                  <ArrowUpRight />
                </button>
                <button
                  className="icon"
                  aria-label={t('删除记录 ', 'Delete result ') + (i + 1)}
                  onClick={() => remove(r.id)}
                >
                  <Trash2 />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
      {left && (
        <section className="panel span history-diff">
          <h2>
            <Columns2 />
            {right ? t('记录对比', 'Compare results') : t('记录详情', 'Saved result')}
          </h2>
          {right && (
            <>
              <p className="note">
                {t(
                  '有变化的项目用蓝色标出。横线表示没有可用数据。',
                  'Changes are highlighted in blue. A dash means unavailable.',
                )}
              </p>
              <div className="selectors">
                {selector(left, 'A')}
                {selector(right, 'B')}
              </div>
            </>
          )}
          <div className={'results ' + (right ? 'pair' : 'single')}>
            {fields.map((k) => {
              if (!left.values[k] && !right?.values[k]) return null;
              const changed = right && left.values[k] !== right.values[k];
              return (
                <div key={k} className={'diff-line ' + (changed ? 'changed' : '')}>
                  <strong>{labels[k]}</strong>
                  {display(left, k)}
                  {right && display(right, k)}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
