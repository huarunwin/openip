import { readFileSync, writeFileSync } from 'node:fs';
const config = JSON.parse(readFileSync('wrangler.jsonc'));
delete config.routes;
writeFileSync('.wrangler.local.json', JSON.stringify(config));
