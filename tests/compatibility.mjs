import assert from 'node:assert/strict';
import { chromium, firefox, webkit } from 'playwright-core';

// Local integration only. The browser receives a fixture for the public exit,
// while all lookups use the running Worker and its real local D1 snapshots.
const origin = process.argv[2] ?? 'http://localhost:4000';
assert.match(origin, /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/);
const url = origin + '/ip';

async function check(browser, width, mobile) {
  const page = await browser.newPage({
    viewport: { width, height: 844 },
    hasTouch: mobile,
    ...(mobile && { isMobile: true }),
  });
  page.setDefaultTimeout(10_000);
  const errors = [];
  let queries = 0,
    failOnce = false;
  page.on('pageerror', (e) => errors.push(e.name));
  await page.route('**/*', async (route) => {
    const r = route.request();
    if (r.url() === 'https://huarun.win/cdn-cgi/trace') {
      return route.fulfill({ body: 'ip=1.1.1.1\n', headers: { 'access-control-allow-origin': '*' } });
    }
    if (new URL(r.url()).origin !== origin) {
      errors.push('unexpected external request');
      return route.abort();
    }
    if (r.method() === 'POST') {
      queries++;
      if (failOnce) {
        failOnce = false;
        return route.fulfill({ status: 503, json: { error: 'unavailable' } });
      }
    }
    return route.continue();
  });
  const click = (s) => page.locator(s).click();
  const visibleIP = (ip) =>
    page.waitForFunction((ip) => document.querySelector('.address strong')?.textContent === ip, ip);
  const expectLookup = async (action, status = 200) => {
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url() === url && r.request().method() === 'POST'),
      action(),
    ]);
    assert.equal(response.status(), status, 'Unexpected lookup HTTP ' + response.status());
  };
  const search = async (ip) => {
    const field = page.locator('[role=search] input');
    await field.fill(ip);
    await field.press('Enter');
  };
  async function fits() {
    assert.equal(page.url(), url);
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'horizontal overflow at ' + width,
    );
  }
  try {
    await expectLookup(() => page.goto(url));
    await visibleIP('1.1.1.1');
    await fits();
    failOnce = true;
    await expectLookup(() => search('8.8.8.8'), 503);
    await page.locator('[role=alert]').waitFor();
    await visibleIP('1.1.1.1');
    await expectLookup(() => click('[role=alert] button'));
    await visibleIP('8.8.8.8');
    assert.equal(await page.locator('[role=alert]').count(), 0);
    assert.equal(queries, 3);
    await click('#toggle-compare');
    await page.locator('.comparison').waitFor();
    assert.equal(await page.locator('.comparison time').count(), 4);
    assert.match(await page.locator('.comparison').innerText(), /两库一致[\s\S]*AS15169/);
    assert.equal(await page.locator('.comparison button').count(), 0);
    await fits();
    await click('.privacy-summary');
    await page.locator('dialog[open]').waitFor();
    assert.ok(await page.locator('dialog').evaluate((d) => d.scrollWidth <= d.clientWidth + 1));
    await click('dialog button');
    await click('.actions button:first-child');
    await click('.actions button:last-child');
    assert.match(await page.locator('.comparison').innerText(), /Countries match/);
    await fits();
    assert.equal(queries, 3);
    await expectLookup(() => search('2606:4700:4700::1111'));
    await visibleIP('2606:4700:4700::1111');
    await click('#toggle-compare');
    await page.locator('.comparison').waitFor();
    assert.equal(await page.locator('.evidence .run-live').count(), 0);
    await fits();
    assert.equal(queries, 4);
    assert.equal(
      await page.evaluate(() => localStorage.length + sessionStorage.length + document.cookie.length),
      0,
    );
    assert.deepEqual(errors, []);
    console.log(browser.browserType().name(), width, mobile ? 'touch emulation' : 'desktop', 'ok');
  } finally {
    await page.close();
  }
}
for (const engine of [chromium, firefox, webkit]) {
  const browser = await engine.launch(engine === chromium ? { channel: 'chrome' } : {});
  try {
    await check(browser, 1360, false);
    await check(browser, 390, engine !== firefox);
    await check(browser, 320, engine !== firefox);
  } finally {
    await browser.close();
  }
}
