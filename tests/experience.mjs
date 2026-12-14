import assert from 'node:assert/strict';

// Local browser integration. D1 is real. Simulated external responses make failures,
// a changing exit and two working protocol families reproducible without a live STUN session.
export async function checkExperience(browser, endpoint) {
  const page = await browser.newPage({ viewport: { width: 320, height: 800 } });
  page.setDefaultTimeout(10000);
  const errors = [],
    calls = [];
  let exit = '1.1.1.1',
    split = false;
  const trace = 'https://huarun.win/cdn-cgi/trace';
  const key = 'openip:snapshots:v1';
  const saved = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '[]'), key);
  const nav = (id) => page.locator('[data-page="' + id + '"]').click();
  const click = (selector) => page.locator(selector).click();
  const onDashboard = async (ip) => {
    assert.equal(
      await page.locator('nav [aria-current="page"]').getAttribute('data-page'),
      'dashboard',
    );
    assert.equal(await page.locator('.address strong').textContent(), ip);
    assert.equal(page.url(), endpoint);
    await fits();
  };
  const fits = async () =>
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      page.viewportSize().width,
    );
  const hero = async (ip) =>
    page.waitForFunction((ip) => document.querySelector('.address strong')?.textContent === ip, ip);
  const prompt = async (ok, selector) => {
    page.once('dialog', (d) => (ok ? d.accept() : d.dismiss()));
    await click(selector);
  };
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    // Playwright excludes favicon.ico from page.route. Model one blocked site explicitly.
    const send = window.fetch.bind(window);
    window.fetch = (url, options) =>
      url === 'https://claude.ai/favicon.ico'
        ? Promise.reject(new TypeError('Blocked resource'))
        : send(url, options);
    window.RTCPeerConnection = class {
      createDataChannel() {}
      createOffer() {
        return {};
      }
      setLocalDescription() {
        for (const address of ['8.8.4.4', '192.168.0.1', 'device.local'])
          this.onicecandidate({
            candidate: { address, type: address === '8.8.4.4' ? 'srflx' : 'host' },
          });
        this.onicecandidate({ candidate: null });
      }
      close() {}
    };
  });
  const cors = { 'access-control-allow-origin': '*' };
  await page.route('**/*', async (route) => {
    const req = route.request(),
      u = new URL(req.url());
    if (req.url() === endpoint && req.headers()['x-openip'] === 'dns') {
      const data = req.postDataJSON();
      return route.fulfill({
        json:
          data.action === 'start'
            ? { id: 'abcd123456' }
            : {
                lookups: 12,
                resolvers: [{ ip: '8.8.8.8', country: 'US', org: 'Google', asn: '15169' }],
              },
      });
    }
    if (u.origin === new URL(endpoint).origin) return route.continue();
    if (req.url() === trace)
      return exit ? route.fulfill({ headers: cors, body: 'ip=' + exit + '\n' }) : route.abort();
    calls.push(u.hostname);
    if (u.hostname === 'cloudflare-dns.com') {
      const name = u.searchParams.get('name'),
        zone = name.split('.').slice(4).join('.');
      const spam = zone === 'bl.spamcop.net';
      const block = zone === 'bl.blocklist.de';
      const txt = u.searchParams.get('type') === 'TXT';
      const listed = name.startsWith('2.0.0.127.') || (name.startsWith('8.8.8.8.') && spam);
      return route.fulfill({
        headers: cors,
        json: {
          Question: [{ name, type: txt ? 16 : 1 }],
          TC: false,
          ...(listed
            ? {
                Status: 0,
                Answer: [
                  {
                    name,
                    type: txt ? 16 : 1,
                    data: txt
                      ? 'http://www.blocklist.de/en/view.html?ip=127.0.0.2'
                      : block
                        ? '127.0.0.15'
                        : spam
                          ? '127.0.0.2'
                          : '127.0.0.1',
                  },
                ],
              }
            : { Status: 3, Authority: [{ name: zone, type: 6 }] }),
        },
      });
    }
    if (u.hostname === 'ipwho.is')
      return route.fulfill({
        headers: cors,
        json: {
          success: true,
          ip: '8.8.8.8',
          country_code: 'US',
          city: 'Test',
          connection: { asn: 15169 },
        },
      });
    if (u.hostname === 'api.ipapi.is')
      return route.fulfill({ headers: cors, status: 429, json: { error: 'quota' } });
    if (u.hostname === 'rdap.arin.net')
      return route.fulfill({
        headers: cors,
        json: {
          objectClassName: 'autnum',
          startAutnum: 15169,
          endAutnum: 15169,
          handle: 'AS15169',
          name: 'GOOGLE',
        },
      });
    if (u.hostname === 'stat.ripe.net')
      return route.fulfill({
        headers: cors,
        json: { data: { resource: '15169', announced: true, holder: 'Google LLC' } },
      });
    if (/ipify\.org$|icanhazip\.com$/.test(u.hostname))
      return route.fulfill({
        headers: cors,
        body: u.hostname.includes('6.')
          ? '2606:4700:4700::1111'
          : split && u.hostname.includes('icanhazip')
            ? '8.8.4.4'
            : exit,
      });
    if (u.hostname.endsWith('.t.dnsleak.dev')) return route.abort();
    if (req.url() === 'https://www.google.com/generate_204') return route.abort();
    if (
      ['www.google.com', 'www.youtube.com', 'www.cloudflare.com', 'github.com', 'chatgpt.com'].includes(
        u.hostname,
      )
    )
      return route.fulfill({ status: 204 });
    errors.push(u.hostname);
    return route.abort();
  });
  await page.goto(endpoint);
  await hero(exit);
  assert.deepEqual(calls, []);
  assert.equal(await page.locator('.privacy-metric').getAttribute('data-state'), 'idle');
  await click('.privacy-metric .score-link');
  await page.locator('.run-all').waitFor();
  assert.deepEqual(calls, []);
  await click('#toggle-checks');
  await click('.check-exits');
  await page.locator('.exit-grid').waitFor();
  assert.equal(await page.locator('.exit-grid > div').count(), 5);
  assert.match(await page.locator('.exit-overview').innerText(), /同协议一致/);
  assert.equal(calls.length, 4);
  calls.length = 0;
  await click('#toggle-checks');
  await onDashboard(exit);
  assert.equal(await page.locator('.quick-check').count(), 5);
  assert.deepEqual(calls, []);
  split = true;
  await click('.run-all .solid');
  await page.waitForFunction(() => document.querySelectorAll('.time-note').length === 4);
  await onDashboard(exit);
  assert.match(await page.locator('.exit-overview').innerText(), /检测到分流/);
  split = false;
  assert.match(await page.locator('.exits summary').innerText(), /4 \/ 4/);
  for (const id of ['exits', 'resolvers', 'webRTC', 'connectivity']) {
    await click('.quick-check.' + id + ' summary');
    await onDashboard(exit);
  }
  assert.match(await page.locator('.exits .notice').innerText(), /4 \/ 4/);
  assert.match(await page.locator('.webRTC').innerText(), /匹配其他已知出口/);
  assert.doesNotMatch(await page.locator('.webRTC').innerText(), /额外公网地址/);
  assert.match(await page.locator('.privacy-report').innerText(), /局域网地址可见/);
  assert.match(await page.locator('.privacy-metric .figure').innerText(), /^50/);
  assert.doesNotMatch(await page.locator('.webRTC').innerText(), /192\.168/);
  assert.equal(calls.filter((h) => h.endsWith('.t.dnsleak.dev')).length, 12);
  assert.match(await page.locator('.resolvers .notice').innerText(), /12\/12/);
  assert.equal(await page.locator('.connectivity .positive').count(), 5);
  assert.equal(calls.filter((h) => h === 'www.google.com').length, 2);
  assert.match(
    await page.locator('.connectivity .site-grid > div').filter({ hasText: 'Google' }).innerText(),
    /备用资源响应/,
  );
  assert.match(await page.locator('.connectivity .site-grid').innerText(), /Claude\s+未响应/);
  assert.equal(await page.locator('.speed .time-note').count(), 0);
  assert.match(await page.locator('.dns-summary').innerText(), /Google[\s\S]*AS15169/);
  assert.match(await page.locator('.webRTC').innerText(), /BlackBerry/);
  assert.match(await page.locator('.webRTC').innerText(), /NAT 映射[\s\S]*无法判定/);
  assert.match(await page.locator('.connectivity').innerText(), /拦截 × 2/);
  const beforeSpeed = calls.length;
  await click('.speed summary');
  for (const size of [7, 8, 24]) {
    await page
      .locator('.speed-plans button')
      .filter({ hasText: size + ' MB' })
      .click();
    assert.match(
      await page.locator('.speed-plans [aria-pressed=true]').innerText(),
      new RegExp(size + ' MB'),
    );
    await onDashboard(exit);
  }
  assert.equal(calls.length, beforeSpeed);
  assert.equal(await page.locator('.speed .time-note').count(), 0);
  assert.deepEqual(await saved(), []);
  await nav('diagnostics');
  assert.equal(await page.locator('.time-note').count(), 4);
  await prompt(false, '.save-local');
  assert.deepEqual(await saved(), []);
  assert.equal(await page.locator('.save-message').count(), 0);
  await prompt(true, '.save-local');
  await page.locator('.save-message[role=status]').waitFor();
  assert.equal(
    await page.locator('nav [aria-current="page"]').getAttribute('data-page'),
    'diagnostics',
  );
  await nav('history');
  await page.locator('.saved').waitFor();
  assert.ok((await saved())[0].values.dns.includes('8.8.8.8'));
  assert.equal((await saved())[0].values.privacyScore, '50');
  await nav('dashboard');
  await page.locator('input').fill('8.8.8.8');
  await page.locator('input').press('Enter');
  await hero('8.8.8.8');
  assert.equal(await page.locator('.privacy-metric').count(), 0);
  const search = page.locator('[role=search] input');
  await search.fill('1.0.0.1');
  const countBefore = calls.length;
  await click('#toggle-registry');
  await onDashboard('8.8.8.8');
  assert.equal(await page.locator('.registry-tool input').inputValue(), '8.8.8.8');
  assert.equal(await page.locator('.batch-tool,.calc-tool').count(), 0);
  assert.equal(calls.length, countBefore);
  await page.locator('.registry-tool .presets').getByRole('button', { name: 'AS15169' }).click();
  await click('.registry-tool .primary');
  await page.locator('.registry-tool .results').waitFor();
  assert.match(await page.locator('.registry-tool').innerText(), /已观测到/);
  await onDashboard('8.8.8.8');
  await click('#toggle-checks');
  assert.ok((await page.locator('.egress').innerText()).includes(exit));
  assert.equal(await page.locator('.time-note').count(), 4);
  await onDashboard('8.8.8.8');
  await click('#toggle-checks');
  assert.equal(await page.locator('.quick-panel').count(), 0);
  await click('#toggle-compare');
  assert.equal(await search.inputValue(), '1.0.0.1');
  assert.ok(!calls.includes('ipwho.is'));
  assert.ok(!calls.includes('cloudflare-dns.com'));
  await click('.evidence .run-live');
  await page.locator('.evidence .live-results').waitFor();
  assert.match(await page.locator('.reputation .figure').innerText(), /^65/);
  assert.match(await page.locator('.live-results').innerText(), /DroneBL · 未命中/);
  assert.match(await page.locator('.live-results').innerText(), /Blocklist.de · 未命中/);
  assert.equal(calls.filter((v) => v === 'cloudflare-dns.com').length, 10);
  await fits();
  await onDashboard('8.8.8.8');
  await click('.comparison .solid');
  await page.locator('.comparison .site-grid').waitFor();
  assert.match(await page.locator('.comparison').innerText(), /暂不可用/);
  await fits();
  await page.locator('.save-local').scrollIntoViewIfNeeded();
  const scroll = await page.evaluate(() => window.scrollY);
  await prompt(true, '.save-local');
  await page.locator('.save-message[role=status]').waitFor();
  await onDashboard('8.8.8.8');
  assert.equal(await page.evaluate(() => window.scrollY), scroll);
  assert.equal(await search.inputValue(), '1.0.0.1');
  assert.equal(await page.locator('.comparison .site-grid').count(), 1);
  await nav('history');
  await page.locator('.pair').waitFor();
  assert.ok(!(await saved())[0].values.dns);
  assert.equal((await saved())[0].values.privacyScore, undefined);
  assert.equal((await saved())[0].values.score, '65');
  assert.match((await saved())[0].values.dnsbl, /SpamCop · listed/);
  await fits();
  await nav('diagnostics');
  assert.ok((await page.locator('.egress').innerText()).includes(exit));
  assert.match(await page.locator('.privacy-report').innerText(), /50 \/ 100/);
  // Cancel during the initial exit check. An old combined score must not reappear.
  let resume;
  const blocked = new Promise((resolve) => {
    resume = resolve;
  });
  await page.route(
    trace,
    async (route) => {
      await blocked;
      await route.abort();
    },
    { times: 1 },
  );
  const retest = page.waitForRequest(trace);
  await click('.webRTC .light-button');
  await retest;
  await click('.run-all .solid');
  resume();
  assert.equal(await page.locator('.privacy-report .strip-title strong').count(), 0);
  assert.equal(await page.locator('.webRTC .time-note').count(), 0);
  exit = '9.9.9.9';
  await click('.exits .light-button');
  await page.locator('.exits[aria-busy=false] .time-note').waitFor();
  assert.equal(await page.locator('.time-note').count(), 1);
  assert.equal(await page.locator('.privacy-report').getAttribute('data-state'), 'unknown');
  assert.ok((await page.locator('.egress').innerText()).includes(exit));
  await click('.resolvers .light-button');
  await page.getByRole('button', { name: '停止检测' }).click();
  assert.equal(await page.locator('.resolvers .time-note').count(), 0);
  await nav('dashboard');
  await hero('8.8.8.8');
  await nav('tools');
  await page.locator('.registry-tool input').fill('AS15169');
  await click('.registry-tool .primary');
  await page.locator('.registry-tool .results').waitFor();
  assert.match(await page.locator('.registry-tool').innerText(), /已观测到/);
  const before = calls.length;
  await page.locator('.calc-tool input').fill('2606:4700::1/64');
  await click('.calc-tool .primary');
  assert.match(await page.locator('.calc-tool .results').innerText(), /18446744073709551616/);
  await page.locator('textarea').fill('2606:4700:4700::1111,8.8.8.8,8.8.8.8 192.168.0.1');
  await click('.batch-tool .solid');
  await page.getByText('2/3 条成功').waitFor();
  assert.equal(await page.locator('.batch-tool .result-line').count(), 3);
  assert.equal(calls.length, before);
  await fits();
  await page.locator('.batch-tool .results button').first().click();
  await hero('2606:4700:4700::1111');
  await page.evaluate(() => {
    window.originalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new DOMException('Full', 'QuotaExceededError');
    };
  });
  await prompt(true, '.save-local');
  await page.locator('.save-message[role=alert]').waitFor();
  await onDashboard('2606:4700:4700::1111');
  assert.equal((await saved()).length, 2);
  await page.evaluate(() => {
    Storage.prototype.setItem = window.originalSetItem;
  });
  await prompt(true, '.save-local');
  await onDashboard('2606:4700:4700::1111');
  // Simulate a profile that saved its entries on the old dashboard.
  await page.evaluate((k) => {
    localStorage.setItem('ipx:snapshots:v1', localStorage.getItem(k));
    localStorage.removeItem(k);
  }, key);
  await page.reload();
  await hero(exit);
  await nav('history');
  assert.equal((await saved()).length, 0);
  assert.equal(await page.locator('.saved').count(), 3);
  await fits();
  await page.locator('.selectors select').nth(1).selectOption({ index: 2 });
  assert.ok((await page.locator('.history-diff').innerText()).includes('1.1.1.1'));
  await prompt(true, '.saved:first-child .icon');
  assert.equal(await page.evaluate(() => localStorage.getItem('ipx:snapshots:v1')), null);
  assert.equal((await saved()).length, 2);
  await prompt(true, '.history h2 .light-button');
  assert.deepEqual(await saved(), []);
  await nav('dashboard');
  await click('#toggle-checks');
  const previousExit = exit;
  exit = '';
  await click('.quick-check.connectivity summary');
  await click('.quick-check.connectivity .light-button');
  await page.locator('.quick-check.connectivity .time-note').waitFor();
  await onDashboard(previousExit);
  assert.match(await page.locator('.eyebrow').innerText(), /上次出口/);
  assert.ok(await page.locator('.save-local').isDisabled());
  await page.reload();
  await page.locator('[role=alert]').waitFor();
  assert.equal(await page.locator('.hero').count(), 0);
  assert.equal(page.url(), endpoint);
  assert.deepEqual(errors, []);
  await page.close();
  console.log('Diagnostics, comparison, tools, history and failed self-lookup ok');
}
