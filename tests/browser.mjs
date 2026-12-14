import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const origin = process.argv[2] || 'http://127.0.0.1:8795';
const endpoint = origin + '/ip';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const width of [1360, 390, 320]) {
    const page = await browser.newPage({
      viewport: { width, height: width > 700 ? 910 : 844 },
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    const unexpected = [];
    page.on('pageerror', (e) => unexpected.push(String(e)));
    page.on('request', (r) => {
      if (!r.url().startsWith(endpoint + '/assets/') && r.url() !== endpoint)
        unexpected.push(new URL(r.url()).hostname);
    });
    page.on('console', (m) => {
      if (m.type() === 'error' && !m.text().includes('Failed to load resource'))
        unexpected.push(m.text().slice(0, 150));
    });
    const lookup = async (value) => {
      await page.locator('input').fill(value);
      const pending = page.waitForResponse((r) => r.url() === endpoint && r.request().method() === 'POST');
      await page.locator('input').press('Enter');
      return await pending;
    };
    const initial = page.waitForResponse((r) => r.url() === endpoint && r.request().method() === 'POST');
    const html = await page.goto(endpoint, { waitUntil: 'domcontentloaded' });
    assert.equal(html.status(), 200);
    assert.match(html.headers()['x-robots-tag'] ?? '', /noindex/);
    const first = await initial;
    if (origin.startsWith('https')) {
      assert.equal(first.status(), 200);
      assert.equal((await first.json()).self, true);
      await page.locator('.hero').waitFor();
    }
    const resp = await lookup('8.8.8.8');
    assert.equal(resp.status(), 200);
    assert.match(resp.headers()['cache-control'], /no-store/);
    assert.equal((await resp.json()).network.asn, 15169);
    await page.getByText('AS15169', { exact: true }).waitFor();
    await page.waitForFunction(() =>
      Array.from(document.images).every((i) => i.complete && i.naturalWidth),
    );
    if (process.env.SHOTS)
      await page.screenshot({ path: process.env.SHOTS + '/' + width + '.png', fullPage: true });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    await page.locator('.address button').click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '8.8.8.8');
    await page.locator('.help').click();
    await page.locator('dialog[open]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.meta button').click();
    assert.equal(await page.locator('dialog .source').count(), 4);
    await page.locator('dialog button').click();
    await page.locator('.actions button').first().click();
    await page.locator('.actions button').last().click();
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
    assert.deepEqual(unexpected, []);
    console.log(width, 'ok');
    await page.close();
  }
} finally {
  await browser.close();
}
