export const trace = 'https://huarun.win/cdn-cgi/trace';
export const probes = [
  ['ipify', 4, 'https://api.ipify.org/'],
  ['ipify', 6, 'https://api6.ipify.org/'],
  ['icanhazip', 4, 'https://ipv4.icanhazip.com/'],
  ['icanhazip', 6, 'https://ipv6.icanhazip.com/'],
] as const;
export const websites = [
  ['Google', 'https://www.google.com/generate_204', 'https://www.google.com/robots.txt'],
  ['YouTube', 'https://www.youtube.com/generate_204'],
  ['GitHub', 'https://github.com/robots.txt'],
  ['Cloudflare', 'https://www.cloudflare.com/cdn-cgi/trace'],
  ['ChatGPT', 'https://chatgpt.com/robots.txt'],
  ['Claude', 'https://claude.ai/favicon.ico'],
] as const;
export const stunSources = [
  ['Cloudflare', 'stun:stun.cloudflare.com:3478'],
  ['Google', 'stun:stun.l.google.com:19302'],
  ['Twilio', 'stun:global.stun.twilio.com:3478'],
  ['BlackBerry', 'stun:stun.voip.blackberry.com:3478'],
] as const;
export const speedOrigin = 'https://speed.cloudflare.com';
export const echoURL = 'https://echo.webtransport.day/echo';
export const dnsZone = 't.dnsleak.dev';
export const dnsId = /^[a-z0-9]{10}$/;
export const dnsResolver = 'https://cloudflare-dns.com/dns-query';
export const connectSources = [
  dnsResolver,
  ...probes.map(([, , url]) => url),
  ...websites.flatMap(([, url, fallback]) => (fallback ? [url, fallback] : [url])),
  'https://*.' + dnsZone,
  speedOrigin,
  echoURL,
  'https://api.ipapi.is',
  'https://ipwho.is',
  'https://rdap.arin.net',
  'https://rdap.apnic.net',
  'https://rdap.afrinic.net',
  'https://rdap.lacnic.net',
  'https://rdap.db.ripe.net',
  'https://rdap.org',
  'https://rdap.verisign.com',
  'https://rdap.publicinterestregistry.org',
  'https://rdap.identitydigital.services',
  'https://rdap.nic.google',
  'https://stat.ripe.net',
];
