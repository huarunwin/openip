import { checkExperience } from './experience.mjs';
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const origin = process.argv[2] || 'http://127.0.0.1:8795';
const endpoint = origin + '/ip';
const local = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname);
const trace = 'https://huarun.win/cdn-cgi/trace';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const width of [1360, 390, 320]) {
    const page = await browser.newPage({
      viewport: { width, height: width > 700 ? 910 : 844 },
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    const unexpected = [];
    let traceRequests = 0,
      requests = 0;
    page.on('pageerror', (e) => unexpected.push(String(e)));
    page.on('request', (r) => {
      requests++;
      if (local && r.url() === trace && r.method() === 'GET') {
        traceRequests++;
        return;
      }
      if (!r.url().startsWith(endpoint + '/assets/') && r.url() !== endpoint)
        unexpected.push(new URL(r.url()).hostname);
    });
    page.on('console', (m) => {
      if (m.type() === 'error' && !m.text().includes('Failed to load resource'))
        unexpected.push(m.text().slice(0, 150));
    });
    const lookup = async (value) => {
      await page.locator('input').fill(value);
      const pending = page.waitForResponse(
        (r) => r.url() === endpoint && r.request().method() === 'POST',
      );
      await page.locator('input').press('Enter');
      return await pending;
    };
    const initial = page.waitForResponse(
      (r) => r.url() === endpoint && r.request().method() === 'POST',
    );
    const traced = local ? page.waitForResponse((r) => r.url() === trace) : null;
    const html = await page.goto(endpoint, { waitUntil: 'domcontentloaded' });
    assert.equal(html.status(), 200);
    assert.match(html.headers()['x-robots-tag'] ?? '', /noindex/);
    const first = await initial;
    assert.equal(first.status(), 200);
    const result = await first.json();
    assert.equal(result.self, !local);
    await page.locator('.hero').waitFor();
    if (traced) {
      const external = (await (await traced).text()).match(/^ip=([0-9a-f.:]+)/im)?.[1];
      const normalize = (ip) => (ip?.includes(':') ? new URL('https://[' + ip + ']/').hostname : ip);
      assert.ok(external && normalize(external) === normalize(result.ip), 'Trace and lookup disagree');
    }
    assert.ok((await page.locator('.address strong').textContent()) === result.ip, 'Wrong IP rendered');
    assert.match(await page.locator('.eyebrow').textContent(), /当前出口/);
    assert.equal(await page.evaluate(() => localStorage.getItem('openip:snapshots:v1')), null);
    assert.equal(await page.locator('.check-exits').count(), 1);
    assert.equal(await page.locator('.exit-grid').count(), 0);
    assert.equal(await page.locator('.privacy-metric').getAttribute('data-state'), 'idle');
    await page.locator('.privacy-metric .score-link').click();
    await page.waitForFunction(() => {
      const button = document.querySelector('#quick-checks .run-all .solid');
      if (!button || document.activeElement?.id !== 'quick-checks') return false;
      const { x, y, width, height } = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    });
    assert.equal(await page.locator('.time-note').count(), 0);
    assert.deepEqual(unexpected, []);
    await page.locator('#toggle-checks').click();
    const repository = page.locator('.repository-link');
    const url = 'https://github.com/huarunwin/openip';
    assert.ok(await repository.isVisible());
    assert.equal(await repository.innerText(), url);
    assert.equal(await repository.getAttribute('href'), url);
    assert.equal(await repository.getAttribute('target'), '_blank');
    assert.equal(await repository.getAttribute('rel'), 'noopener noreferrer');
    assert.match(await page.title(), /^OpenIP/);
    const license = page.locator('.source-license');
    assert.equal(await license.getAttribute('href'), url + '/blob/main/LICENSE');
    assert.equal(await license.innerText(), '完全开源 · MIT');
    assert.match(await page.locator('.privacy-summary').innerText(), /不收集任何用户行为数据/);
    await page.locator('.privacy-summary').click();
    assert.match(await page.locator('dialog[open]').innerText(), /Cloudflare/);
    const privacyText = await page.locator('dialog[open]').innerText();
    assert.match(privacyText, /多库对照只使用本站快照/);
    assert.match(privacyText, /dnsleak\.dev[^。]+10 分钟/);
    assert.doesNotMatch(privacyText, /ipwho\.is|ipapi\.is/i);
    assert.doesNotMatch(html.headers()['content-security-policy'], /ipwho\.is|ipapi\.is/i);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.cookie), '');
    assert.equal(first.headers()['set-cookie'], undefined);
    const resp = await lookup('8.8.8.8');
    assert.equal(resp.status(), 200);
    assert.match(resp.headers()['cache-control'], /no-store/);
    const eight = await resp.json();
    assert.equal(eight.network.asn, 15169);
    assert.equal(eight.category.type, 'anycast');
    assert.equal(eight.risk.version, 2);
    assert.equal(eight.risk.networkPenalty, 15);
    assert.equal(eight.geography.secondary, 'US');
    await page.getByText('AS15169', { exact: true }).waitFor();
    await page.waitForFunction(() =>
      Array.from(document.images).every((i) => i.complete && i.naturalWidth),
    );
    if (process.env.SHOTS)
      await page.screenshot({ path: process.env.SHOTS + '/' + width + '.png', fullPage: true });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    assert.equal(await page.locator('.exit-overview').count(), 0);
    assert.equal(await page.locator('.privacy-metric').count(), 0);
    assert.equal(await page.locator('.subnet').count(), 1);
    assert.match(await page.locator('.geo-sources').innerText(), /sapics/);
    assert.match(await page.locator('.chips').innerText(), /Anycast/);
    assert.ok(
      (await page.locator('.reputation .figure').innerText()).startsWith(String(eight.risk.score)),
    );
    const beforeCompare = requests;
    await page.locator('#toggle-compare').click();
    await page.locator('.comparison').waitFor();
    assert.equal(await page.locator('.comparison time').count(), 4);
    assert.equal(await page.locator('.comparison button').count(), 0);
    assert.match(await page.locator('.comparison').innerText(), /两库一致/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    await page.locator('#toggle-compare').click();
    assert.equal(requests, beforeCompare);
    await page.locator('.address button').click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '8.8.8.8');
    await page.locator('.help').click();
    await page.locator('dialog[open]').waitFor();
    assert.match(await page.locator('.bill').innerText(), /−15/);
    assert.equal(await page.locator('.breakdown .run-live').count(), 1);
    const evidenceDates = await page.locator('.bill-row time').evaluateAll((dates) =>
      dates.map((node) => ({
        date: node.dateTime,
        valid: node.dateTime === node.textContent && node.getClientRects().length === 1,
      })),
    );
    assert.ok(evidenceDates.every((item) => item.valid));
    assert.ok(evidenceDates.some((item) => item.date === eight.versions.country.date));
    assert.ok(await page.locator('dialog').evaluate((d) => d.scrollWidth <= d.clientWidth + 1));
    await page.keyboard.press('Escape');
    await page.locator('.meta button').click();
    assert.equal(await page.locator('dialog .source').count(), 5);
    await page.locator('dialog button').click();
    await page.locator('.actions button').first().click();
    await page.locator('.actions button').last().click();
    assert.equal(await license.innerText(), 'Open source · MIT');
    assert.match(await page.locator('.privacy-summary').innerText(), /No tracking/);
    assert.equal((await lookup('127.0.0.1')).status(), 400);
    await page.locator('[role=alert]').waitFor();
    const v6 = await lookup('2606:4700:4700::1111');
    assert.equal(v6.status(), 200);
    assert.equal((await v6.json()).risk, null);
    await page.getByText('No score', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    if (process.env.SHOTS && width === 390)
      await page.screenshot({ path: process.env.SHOTS + '/mobile-dark.png', fullPage: true });
    assert.equal(page.url(), endpoint);
    assert.equal(traceRequests, local ? 1 : 0);
    assert.deepEqual(unexpected, []);
    console.log(width, 'ok');
    await page.close();
  }
  if (local) await checkExperience(browser, endpoint);
} finally {
  await browser.close();
}
