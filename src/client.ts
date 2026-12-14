import { parseAddress, type Report } from '../worker/query.ts';
import { trace } from '../shared/targets.ts';

export type T = (zh: string, en: string) => string;
export const localHosts = ['127.0.0.1', 'localhost', '[::1]'];
export const cleanRequest: RequestInit = {
  cache: 'no-store',
  credentials: 'omit',
  redirect: 'error',
  referrerPolicy: 'no-referrer',
};
export async function post<T>(
  service: 'lookup' | 'dns',
  data: object,
  signal: AbortSignal,
): Promise<T> {
  const response = await fetch('/ip', {
    ...cleanRequest,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-OpenIP': service },
    body: JSON.stringify(data),
    signal,
  });
  const result = (await response.json()) as T & { error?: string };
  if (!response.ok || result.error) throw new Error(result.error || 'request');
  return result as T;
}
export async function queryIP(input: string, signal: AbortSignal) {
  const localSelf = !input && localHosts.includes(location.hostname);
  let ip = input;
  if (localSelf) {
    try {
      const response = await fetch(trace, {
        ...cleanRequest,
        signal: AbortSignal.any([signal, AbortSignal.timeout(6500)]),
      });
      const field = (await response.text()).match(/^ip=([0-9a-f:.]+)\s*$/im)?.[1];
      const external = field && parseAddress(field);
      if (!response.ok || !external) throw new Error();
      ip = external.ip;
    } catch {
      throw new Error('unknown_client');
    }
  }
  const report = await post<Report>('lookup', ip ? { ip } : {}, signal);
  if (!report.ip || (localSelf && report.ip !== ip)) throw new Error('request');
  return localSelf ? { ...report, self: true } : report;
}
export const labelCountry = (cc: string | undefined, en: boolean) => {
  if (!cc || cc === 'ZZ' || !/^[A-Z]{2}$/.test(cc)) return '—';
  return new Intl.DisplayNames([en ? 'en' : 'zh-CN'], { type: 'region' }).of(cc) || cc;
};
export const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
export const field = (value: unknown) => (typeof value === 'string' ? value.trim().slice(0, 160) : '');
const kind: Record<string, [string, string]> = {
  hosting: ['数据中心', 'Hosting'],
  residential_isp: ['宽带运营商 · 家宽未确认', 'ISP · home unverified'],
  anycast: ['公共 DNS · Anycast', 'DNS · Anycast'],
  cdn: ['CDN 网络', 'CDN'],
  mobile: ['移动网络', 'Mobile'],
  business: ['企业网络', 'Business'],
  education: ['教育科研', 'Education'],
  government: ['政府网络', 'Government'],
  enterprise_gateway: ['企业网关', 'Enterprise gateway'],
  vpn: ['VPN 网络', 'VPN network'],
  unknown: ['未确定', 'Unknown'],
};

export function kindLabel(name: string | undefined, en: boolean) {
  return (name && Object.hasOwn(kind, name) ? kind[name] : kind.unknown)[en ? 1 : 0];
}
