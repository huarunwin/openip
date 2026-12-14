import { readFileSync, writeFileSync, cpSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { feature } from 'topojson-client';
const dir = 'dist/client';
cpSync('public', dir, { recursive: true });
const land = feature(
  JSON.parse(readFileSync('node_modules/world-atlas/land-110m.json')),
  JSON.parse(readFileSync('node_modules/world-atlas/land-110m.json')).objects.land,
);
// Convert Natural Earth land outlines into a static equirectangular dot grid.
const polygons = land.features.flatMap((f) =>
  f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [f.geometry.coordinates],
);
const dots = [];
for (let y = 2; y < 332; y += 5) {
  const lat = 84 - y / 2;
  const seen = new Set();
  for (const rings of polygons) {
    const xs = [];
    for (const ring of rings)
      for (let i = 1; i < ring.length; i++) {
        const [x0, y0] = ring[i - 1],
          [x1, y1] = ring[i];
        if (lat < y0 !== lat < y1) xs.push(2 * (180 + x0 + ((lat - y0) * (x1 - x0)) / (y1 - y0)));
      }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      for (let x = Math.ceil(xs[i] / 5) * 5; x < xs[i + 1]; x += 5) seen.add(x);
    }
  }
  for (const x of seen) dots.push('M' + x + ' ' + y + 'h.01');
}
if (dots.length < 1500) throw Error('incomplete basemap');
writeFileSync(
  dir + '/ip/assets/land.svg',
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 332"><path stroke="#77bba9" stroke-width="3.45" stroke-linecap="round" d="' +
    dots.join('') +
    '"/></svg>',
);
// The downloadable browser bundle includes these dependencies. Preserve their notices.
const notices = [
  'react',
  'react-dom',
  'scheduler',
  'ipaddr.js',
  'lucide-react',
  'countries-and-timezones',
  'countries-list',
  'world-atlas',
].map((name) => name + '\n\n' + readFileSync('node_modules/' + name + '/LICENSE', 'utf8').trim());
writeFileSync(
  dir + '/ip/assets/licenses.txt',
  [readFileSync('LICENSE', 'utf8').trim(), ...notices].join(
    '\n\n----------------------------------------\n\n',
  ) + '\n',
);
const assets = {};
for (const file of readdirSync(dir, { recursive: true, withFileTypes: true }).filter((i) => i.isFile())) {
  const path = file.parentPath + '/' + file.name;
  assets[path.slice(dir.length + 1)] = createHash('sha256').update(readFileSync(path)).digest('hex');
}
for (const file of [
  'ip/index.html',
  'ip/assets/openip.svg',
  'ip/assets/land.svg',
  'ip/assets/licenses.txt',
  '_headers',
])
  if (!assets[file]) throw Error('Missing ' + file);
writeFileSync('dist/assets.sha256.json', JSON.stringify(assets, null, 2) + '\n');
