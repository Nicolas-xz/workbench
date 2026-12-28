// 标签页开着过夜：顶栏标题下面的日期自己换天，不用切页。
// 电脑上主页、周计划把顶栏藏了（各自的换天见 home_real、week_live），所以在复习页上验。
// 自带静态服务和假钟（时间和 setInterval 都由测试拨），不用开测试服，也不真等。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAllowedFontOrigins, installReadOnlyFetchGuard, launchHeadlessBrowser, sleep } from '../tools/browser_helper.mjs';
import { pagesApi } from './home_fake.mjs';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const data = pagesApi();
const server = http.createServer((q, r) => {
  const p = new URL(q.url, 'http://x').pathname, f = path.join(WEB, p === '/' ? 'index.html' : p);
  if (p in data) return r.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(data[p]));
  if (p.startsWith('/api/') || !fs.existsSync(f)) return r.writeHead(404).end();
  r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }).end(fs.readFileSync(f));
});

// 页面里的假钟：从 12-31 23:59 起。__jump 只拨钟（藏着的标签页定时器可能一次都没跑），__tick 拨钟并跑到期的定时器
const CLOCK = `{
  const Real = Date, timers = new Map();
  let now = new Real('2026-12-31T23:59:00').getTime(), id = 0;
  globalThis.Date = class extends Real { constructor(...a) { a.length ? super(...a) : super(now); } static now() { return now; } };
  globalThis.setInterval = (fn, ms) => (timers.set(++id, { fn, ms, due: now + ms }), id);
  globalThis.clearInterval = i => timers.delete(i);
  globalThis.__jump = ms => { now += ms; };
  globalThis.__tick = ms => { now += ms; for (const t of timers.values()) if (t.due <= now) { t.due = now + t.ms; t.fn(); } };
  let hidden = false;
  Object.defineProperty(document, 'hidden', { get: () => hidden });
  globalThis.__hide = v => { hidden = v; document.dispatchEvent(new Event('visibilitychange')); };
  globalThis.__routes = 0;
  addEventListener('hashchange', () => globalThis.__routes++);
}`;
const READ = `['.dt-l', '.dt-s'].map(s => document.querySelector('#today-date ' + s).textContent)`;
const OLD = ['12月31日 · 周四', '31/12'], NEW = ['1月1日 · 周五', '1/1'];

test('开着过夜：顶栏日期自己换成当天', { timeout: 120_000 }, async t => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  server.unref();
  t.after(() => { server.close(); server.closeAllConnections(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const { cdp, close } = await launchHeadlessBrowser('side-date-');
  t.after(close);
  const ev = async expression => {
    const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  await installReadOnlyFetchGuard(cdp, { expectedOrigin: base, allowedFontOrigins: getAllowedFontOrigins(), onBlocked() {} });
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: CLOCK });
  // 页面切换那一瞬间旧的执行上下文会没掉：接着等，不算失败
  const until = async (expression, end, what) => {
    while (!await ev(expression).catch(err => { if (/context was destroyed|Cannot find (default execution )?context/i.test(err.message)) return false; throw err; })) {
      assert.ok(Date.now() < end, what);
      await sleep(50);
    }
  };
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const open = async () => {
    const end = Date.now() + 20_000;
    // 空白页真落地了才去真页面，免得读到上一个子测试留下的旧页面
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await until(`location.href === 'about:blank'`, end, '空白页没切过去');
    await cdp.send('Page.navigate', { url: `${base}/#/review` });
    await until(`!!document.querySelector('#today-date .dt-l') && document.body.classList.contains('settled')`, end, '复习页没画出来');
    assert.ok(await ev(`document.querySelector('#today-date .dt-l').checkVisibility()`), '顶栏日期看不见，这条会空转');
    assert.deepEqual(await ev(READ), OLD);
  };

  await t.test('藏起来，过了零点再回来', async () => {
    await open();
    await ev(`__hide(true); __jump(120000); __hide(false)`);
    assert.deepEqual(await ev(READ), NEW);
    assert.equal(await ev('__routes'), 0, '不该靠切页');
  });
  await t.test('一直显示着，过了零点', async () => {
    await open();
    // 日期没变时节点原样留着，选中和读屏不被打断
    await ev(`globalThis.__first = document.querySelector('#today-date .dt-l'); __tick(30000); __hide(false)`);
    assert.ok(await ev(`__first === document.querySelector('#today-date .dt-l')`), '日期没变却重画了');
    await ev('__tick(90000)');
    assert.deepEqual(await ev(READ), NEW);
    assert.equal(await ev('__routes'), 0, '不该靠切页');
  });
});
