// 手机主页顶栏：把「今天」固定成全年最长的那天，日期只占一行，不出屏，也不压到下面那排分格。
// 自带静态服务和现编的日程，不用开测试服，也不看跑测试那天是星期几。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSettleExpr, getAllowedFontOrigins, installReadOnlyFetchGuard, launchHeadlessBrowser, sleep } from '../tools/browser_helper.mjs';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
// 逐天量过 2026–2032 年的字宽：最宽的是这一天
const DAY = '2026-12-29';
const rows = [['08:00', '09:00', '法语', 'class'], ['13:00', '14:00', '健身', 'must'], ['15:00', '16:00', '项目', 'proj'], ['18:00', '19:00', '阅读', 'flex']];
const data = { '/api/today': { rows }, '/api/week': { days: Array(7).fill({ date: DAY, rows }) }, '/api/log': [], '/api/version': { web: 'test' } };
const server = http.createServer((q, r) => {
  const p = new URL(q.url, 'http://x').pathname, f = path.join(WEB, p === '/' ? 'index.html' : p);
  if (p in data) return r.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(data[p]));
  if (p.startsWith('/api/') || !fs.existsSync(f)) return r.writeHead(404).end();
  r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }).end(fs.readFileSync(f));
});

const measure = () => {
  const date = document.querySelector('.hm .k-top h1'), rg = document.createRange();
  rg.selectNodeContents(date);
  const ink = [...rg.getClientRects()].filter(r => r.width && r.height);
  return {
    text: date.innerText.trim(), size: parseFloat(getComputedStyle(date).fontSize),
    lines: new Set(ink.map(r => Math.round(r.bottom))).size, right: Math.max(...ink.map(r => r.right)), bottom: Math.max(...ink.map(r => r.bottom)), views: document.querySelector('.hm-views').getBoundingClientRect().top,
  };
};

test('手机主页：全年最长的日期也只占一行，不出屏、不压到下面', { timeout: 180_000 }, async t => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  // 开一样登记一样：浏览器没起来、中途崩溃、超时，都会收掉，不吊着进程
  server.unref();
  t.after(() => { server.close(); server.closeAllConnections(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const { cdp, close } = await launchHeadlessBrowser('home-date-');
  t.after(close);
  const ev = async expression => {
    const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  await installReadOnlyFetchGuard(cdp, { expectedOrigin: base, allowedFontOrigins: getAllowedFontOrigins(), onBlocked() {} });
  const bad = [], seen = [];
  // 时间照走，只是从那天中午开始
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `{
      const Real = Date, off = new Real('${DAY}T12:00:00').getTime() - Real.now();
      globalThis.Date = class extends Real { constructor(...a) { a.length ? super(...a) : super(Real.now() + off); } static now() { return Real.now() + off; } };
  }` });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 667, deviceScaleFactor: 1, mobile: true });
  await cdp.send('Page.navigate', { url: `${base}/#/` });
  for (const end = Date.now() + 20_000; !await ev(`!!document.querySelector('.hm .k-top h1')?.textContent && !!document.querySelector('.hm-today .k-row')`); await sleep(50)) assert.ok(Date.now() < end, '主页没画出来');
  for (const [w, h] of [[375, 667], [390, 844]]) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: true });
    await ev(buildSettleExpr(1500, 60));
    const m = await ev(`(${measure})()`), at = `${w}×${h}「${m.text}」：`;
    seen.push(m.text);
    if (m.lines !== 1) bad.push(`${at}日期占了 ${m.lines} 行`);
    if (m.size < 14.5) bad.push(`${at}字号只有 ${m.size}px`);
    if (m.right > w - 16) bad.push(`${at}日期出屏 ${(m.right - w + 16).toFixed(1)}px`);
    if (m.bottom > m.views) bad.push(`${at}日期压到分格 ${(m.bottom - m.views).toFixed(1)}px`);
  }
  assert.deepEqual(bad, []);
  assert.deepEqual([...new Set(seen)], ['12 月 29 日 星期二']);
});
