import { parseAddress } from '../worker/query.ts';
import { dnsResolver } from '../shared/targets.ts';
import { cleanRequest, object } from './client.ts';

const lists = [
  { name: 'SpamCop', zone: 'bl.spamcop.net', test: '127.0.0.2', code: /^127\.0\.0\.2$/ },
  {
    name: 'DroneBL',
    zone: 'dnsbl.dronebl.org',
    test: '127.0.0.1',
    code: /^127\.0\.0\.(?:3|[5-9]|1[0-9]|255)$/,
  },
] as const;
type List = (typeof lists)[number];
export type ListStatus = 'listed' | 'clear' | 'unknown';
export type LiveCheck = { ip: string; at: number; results: { name: string; status: ListStatus }[] };
const matches = (s: unknown, expected: string) =>
  typeof s === 'string' && s.toLowerCase().replace(/\.$/, '') === expected;

async function resolve(prefix: string, list: List, signal: AbortSignal) {
  const name = prefix + '.' + list.zone;
  const response = await fetch(dnsResolver + '?name=' + name + '&type=A', {
    ...cleanRequest,
    headers: { accept: 'application/dns-json' },
    signal,
  });
  if (!response.ok) throw new Error('resolver unavailable');
  const r = object(await response.json()),
    questions = r.Question;
  if (
    r.TC !== false ||
    !Array.isArray(questions) ||
    questions.length !== 1 ||
    questions[0]?.type !== 1 ||
    !matches(questions[0]?.name, name)
  )
    return null;
  // Only an explicit NXDOMAIN with this zone's SOA counts as a negative.
  if (
    r.Status === 3 &&
    r.Answer === undefined &&
    Array.isArray(r.Authority) &&
    r.Authority.some((a) => a?.type === 6 && matches(a?.name, list.zone))
  )
    return [];
  if (r.Status !== 0 || !Array.isArray(r.Answer) || !r.Answer.length) return null;
  if (!r.Answer.every((a) => matches(a?.name, name) && a?.type === 1 && typeof a.data === 'string'))
    return null;
  return r.Answer.map((a) => a.data as string);
}
async function check(list: List, reverse: string, signal: AbortSignal): Promise<ListStatus> {
  try {
    const [positive, negative] = await Promise.all([
      resolve('2.0.0.127', list, signal),
      resolve('1.0.0.127', list, signal),
    ]);
    if (positive?.length !== 1 || positive[0] !== list.test || negative?.length !== 0) return 'unknown';
    const answers = await resolve(reverse, list, signal);
    if (!answers) return 'unknown';
    if (!answers.length) return 'clear';
    return answers.every((v) => list.code.test(v)) ? 'listed' : 'unknown';
  } catch {
    signal.throwIfAborted();
    return 'unknown';
  }
}
export async function checkBlocklists(input: string, signal: AbortSignal): Promise<LiveCheck> {
  const target = parseAddress(input);
  if (target?.v !== 4) throw new Error('IPv4 only');
  const reverse = target.ip.split('.').reverse().join('.');
  const results = await Promise.all(
    lists.map(async (list) => ({
      name: list.name,
      status: await check(list, reverse, AbortSignal.any([signal, AbortSignal.timeout(8000)])).catch(
        () => 'unknown' as const,
      ),
    })),
  );
  signal.throwIfAborted();
  return { ip: target.ip, at: Date.now(), results };
}
