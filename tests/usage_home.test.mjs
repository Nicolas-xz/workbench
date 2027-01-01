// 主页「AI 额度与 Token」方向 1 正式前端浏览器专项测试：
// 覆盖公开版隐藏、四视口一屏不滚与第 3 行可选卡让位、620px 抽屉默认 14 天柱状图 + 30 天柱图/热力图切换、
// 后退键/Esc 关抽屉与焦点回归、过线/紧张/旧数/读不到/没在计时/warnings/休息日无 NaN/500 降级。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAllowedFontOrigins, installReadOnlyFetchGuard, launchHeadlessBrowser, sleep } from '../tools/browser_helper.mjs';
import { full } from './home_rig.mjs';
import { shell } from './home_fake.mjs';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const hasQuant = fs.existsSync(path.join(WEB, 'quant-shell.js'));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };

const NOTE = 'Gemini 与 Antigravity 仅显示配额百分比，暂无精确 Token 日志';

function makeProv(total, rate, reasoning = false) {
  const inp = Math.round(total * 0.955);
  const out = total - inp;
  const read = Math.round(inp * rate);
  const hit = inp > 0 ? Math.round((read * 1000) / inp) / 10 : null;
  const o = { total_tokens: total, input_tokens: inp, output_tokens: out, cache_read_tokens: read, cache_write_tokens: 0, cache_hit_pct: hit };
  if (reasoning) o.reasoning_output_tokens = Math.round(out * 0.25);
  return o;
}

function makeUsage({ enabled = true, stale = false, missingGemini = false, warnings = [], zeroToday = false } = {}) {
  if (!enabled) return { enabled: false };
  const freshAt = '2026-12-31T22:40:00+01:00';
  const staleAt = '2026-12-31T14:20:00+01:00';
  const base = new Date('2026-12-02T12:00:00Z');
  const daily = Array.from({ length: 30 }, (_, i) => {
    const d = new Date(base.getTime() + i * 864e5).toISOString().slice(0, 10);
    const isRest = i === 4 || i === 12 || i === 23 || (zeroToday && i === 29);
    const clTot = isRest ? 0 : (i === 29 ? 82_400_000 : 35_000_000 + ((i * 17) % 11) * 9_500_000);
    const cxTot = isRest ? 0 : (i === 29 ? 24_500_000 : 10_000_000 + ((i * 13) % 9) * 3_500_000);
    const cl = makeProv(clTot, 0.928, false);
    const cx = makeProv(cxTot, 0.869, true);
    const inp = cl.input_tokens + cx.input_tokens;
    const read = cl.cache_read_tokens + cx.cache_read_tokens;
    return {
      day: d,
      total_tokens: cl.total_tokens + cx.total_tokens,
      input_tokens: inp,
      output_tokens: cl.output_tokens + cx.output_tokens,
      cache_read_tokens: read,
      cache_write_tokens: 0,
      cache_hit_pct: inp > 0 ? Math.round((read * 1000) / inp) / 10 : null,
      by_provider: { claude: cl, codex: cx },
    };
  });
  const ovCl = makeProv(31_820_000_000, 0.904, false);
  const ovCx = makeProv(8_160_000_000, 0.846, true);
  const ovInp = ovCl.input_tokens + ovCx.input_tokens;
  const ovRead = ovCl.cache_read_tokens + ovCx.cache_read_tokens;
  return {
    enabled: true,
    days: 30,
    timezone: 'Europe/Paris',
    generated_at: freshAt,
    scan_as_of: '2026-12-31T22:38:00+01:00',
    quotas: [
      {
        id: 'claude',
        label: 'Claude',
        five_hour: { used_pct: 0, remaining_pct: 100, reset_at: null, recorded_at: freshAt, stale: false },
        weekly: { used_pct: 100, remaining_pct: 0, reset_at: '2027-01-02T13:00:00+01:00', recorded_at: freshAt, stale: false },
      },
      {
        id: 'codex',
        label: 'Codex',
        five_hour: { used_pct: 34, remaining_pct: 66, reset_at: '2027-01-01T00:50:00+01:00', recorded_at: stale ? staleAt : freshAt, stale },
        weekly: { used_pct: 80, remaining_pct: 20, reset_at: '2027-01-06T03:13:00+01:00', recorded_at: stale ? staleAt : freshAt, stale },
      },
      {
        id: 'gemini',
        label: 'Gemini',
        five_hour: missingGemini ? null : { used_pct: 68, remaining_pct: 32, reset_at: '2027-01-01T02:49:00+01:00', recorded_at: freshAt, stale: false },
        weekly: missingGemini ? null : { used_pct: 17, remaining_pct: 83, reset_at: '2027-01-02T00:28:00+01:00', recorded_at: freshAt, stale: false },
      },
      {
        id: 'agy_claude',
        label: 'AGY Claude',
        five_hour: { used_pct: 0, remaining_pct: 100, reset_at: null, recorded_at: freshAt, stale: false },
        weekly: { used_pct: 0, remaining_pct: 100, reset_at: null, recorded_at: freshAt, stale: false },
      },
    ],
    today: structuredClone(daily[daily.length - 1]),
    daily,
    range_total: {
      days: 30, start_day: daily[0].day, end_day: daily[29].day,
      total_tokens: daily.reduce((s, x) => s + x.total_tokens, 0),
      input_tokens: daily.reduce((s, x) => s + x.input_tokens, 0),
      output_tokens: daily.reduce((s, x) => s + x.output_tokens, 0),
      cache_read_tokens: daily.reduce((s, x) => s + x.cache_read_tokens, 0),
      cache_write_tokens: 0,
      cache_hit_pct: 91.2,
      by_provider: { claude: daily[29].by_provider.claude, codex: daily[29].by_provider.codex },
    },
    overall_total: {
      since_day: '2026-10-18',
      active_days: 68,
      total_tokens: ovCl.total_tokens + ovCx.total_tokens,
      input_tokens: ovInp,
      output_tokens: ovCl.output_tokens + ovCx.output_tokens,
      cache_read_tokens: ovRead,
      cache_write_tokens: 0,
      cache_hit_pct: Math.round((ovRead * 1000) / ovInp) / 10,
      by_provider: { claude: ovCl, codex: ovCx },
    },
    token_providers: ['claude', 'codex'],
    note: NOTE,
    warnings,
  };
}

let api, usageResp, usageStatus, usageDelay, usageHits, base, br, injectedId;
const streams = new Set();

function reset(usageOpts = {}) {
  api = full();
  usageResp = makeUsage(usageOpts);
  usageStatus = 200;
  usageDelay = 0;
  usageHits = 0;
}

const server = http.createServer(async (q, r) => {
  const at = new URL(q.url, 'http://x'), p = decodeURIComponent(at.pathname);
  const f = path.join(WEB, p === '/' ? 'index.html' : p);
  const json = (x, code = 200) => r.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(x));
  if (p === '/api/events') {
    streams.add(r);
    r.on('close', () => streams.delete(r));
    return r.writeHead(200, { 'Content-Type': 'text/event-stream' }).write('retry: 60000\n\n');
  }
  if (p === '/api/usage/local') {
    usageHits++;
    if (usageDelay) await sleep(usageDelay);
    if (usageStatus !== 200) return json({ detail: 'error' }, usageStatus);
    return json(usageResp, 200);
  }
  if (p.startsWith('/api/')) {
    return p in api ? json(api[p]) : json({}, 404);
  }
  if (!fs.existsSync(f)) return r.writeHead(404).end();
  r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' })
    .end(p === '/' ? shell(fs.readFileSync(f, 'utf8')) : fs.readFileSync(f));
});

const ev = async expr => {
  const r = await br.cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const until = async (expr, what = expr, ms = 7000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) {
    if (await ev(expr).catch(() => false)) return;
  }
  assert.fail(`等不到：${what}`);
};

const spy = (hour = 14.5, fast = false) => `(()=>{
  if(location.protocol==='about:') return;
  const D=Date, n=new D();
  window.__at = new D(2026, 11, 31, 0, 0, 0).getTime() + ${hour}*36e5 - n.getTime();
  window.Date = class extends D { constructor(...a){ a.length ? super(...a) : super(D.now()+__at); } static now(){ return D.now()+__at; } };
  ${fast ? 'const si=window.setInterval; window.setInterval=(f,ms,...a)=>si(f, ms>=15000 ? 250 : ms, ...a);' : ''}
  window.__errs = [];
  addEventListener('error', e => e.message && __errs.push(e.message));
  addEventListener('unhandledrejection', e => __errs.push(String(e.reason)));
  const ce = console.error;
  console.error = (...a) => { __errs.push(a.map(String).join(' ')); ce(...a); };
})()`;

async function open([w, h] = [1440, 900], { hour = 14.5, fast = false, hash = '#/', fromHash = null } = {}) {
  await ev('try{localStorage.clear();sessionStorage.clear()}catch{}').catch(() => {});
  if (injectedId) await br.cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: injectedId });
  injectedId = (await br.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: spy(hour, fast) })).identifier;
  await br.cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 821 });
  await br.cdp.send('Emulation.setTouchEmulationEnabled', { enabled: w < 821 });
  await br.cdp.send('Page.navigate', { url: 'about:blank' });
  await until("location.href==='about:blank'", '空白页');
  if (fromHash) {
    await br.cdp.send('Page.navigate', { url: `${base}/${fromHash}` });
    await until("document.body.classList.contains('settled')", `前置页 ${fromHash}`);
  }
  await br.cdp.send('Page.navigate', { url: `${base}/${hash}` });
  await until("!!document.querySelector('.hm') && document.body.classList.contains('settled')", '主页画完', 9000);
  await ev('document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))');
}

async function key(k, code = { Escape: 27, Enter: 13, ' ': 32 }[k]) {
  for (const type of ['keyDown', 'keyUp']) {
    await br.cdp.send('Input.dispatchKeyEvent', {
      type, key: k, code: k === ' ' ? 'Space' : k, windowsVirtualKeyCode: code,
      ...(k === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}),
    });
  }
  await sleep(60);
}

// 一屏与不裁字检查（对齐 tools/check_one_screen.mjs）
const measureHome = w => ev(`(()=>{
  const out = [], se = document.scrollingElement, H = innerHeight, W = ${w};
  if (se.scrollHeight > H + 2) out.push('整页往下滑 ' + (se.scrollHeight - H) + 'px');
  if (se.scrollWidth > W + 2) out.push('整页横向溢出 ' + (se.scrollWidth - W) + 'px');
  const card = document.querySelector('.hm-usage');
  if (!card || !card.checkVisibility()) return ['缺少可见的 .hm-usage'];
  const cb = card.getBoundingClientRect();
  if (cb.height < 44) out.push('.hm-usage 高度小于 44px: ' + cb.height);
  if (cb.right > W + 1 || cb.bottom > H + 1) out.push('.hm-usage 超出视口');
  if (W < 821) {
    const nav = document.querySelector('.side-nav');
    if (nav && cb.bottom > nav.getBoundingClientRect().top + 1) out.push('.hm-usage 被底栏压住');
  }
  if (card.scrollHeight > card.clientHeight + 2) out.push('.hm-usage 纵向溢出 ' + (card.scrollHeight - card.clientHeight) + 'px');
  if (card.scrollWidth > card.clientWidth + 2) out.push('.hm-usage 横向溢出 ' + (card.scrollWidth - card.clientWidth) + 'px');
  for (const el of card.querySelectorAll('*')) {
    if (!el.checkVisibility() || el.closest('svg')) continue;
    const r = el.getBoundingClientRect();
    if (r.right > cb.right + 1 || r.bottom > cb.bottom + 1) out.push('元素出卡: ' + el.className + ' ' + el.textContent.trim());
    const cs = getComputedStyle(el);
    if (/(hidden|clip)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 2) out.push('横向裁字: ' + el.textContent.trim());
    if (/(hidden|clip)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 3) out.push('纵向裁字: ' + el.textContent.trim());
  }
  // 兄弟卡重叠检查
  const visCards = [...document.querySelectorAll('.hm-grid > *')].filter(e => e.checkVisibility());
  for (let i = 0; i < visCards.length; i++) for (let j = i + 1; j < visCards.length; j++) {
    const a = visCards[i].getBoundingClientRect(), b = visCards[j].getBoundingClientRect();
    const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left), oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    if (ox > 2 && oy > 2) out.push('卡片重叠: ' + visCards[i].className + ' 与 ' + visCards[j].className);
  }
  // 桌面前沿卡收窄后条目不互相重叠
  if (W >= 1150) {
    const rItems = [...document.querySelectorAll('.hm-radar .k-items > button')].filter(e => e.checkVisibility());
    for (let i = 0; i + 1 < rItems.length; i++) {
      const a = rItems[i].getBoundingClientRect(), b = rItems[i + 1].getBoundingClientRect();
      if (a.bottom > b.top + 1) out.push('前沿条目垂直重叠 ' + Math.round(a.bottom - b.top) + 'px');
    }
  }
  return out;
})()`);

test.before(async () => {
  reset();
  await new Promise(k => server.listen(0, '127.0.0.1', k));
  base = `http://127.0.0.1:${server.address().port}`;
  br = await launchHeadlessBrowser('usage-home-');
  await installReadOnlyFetchGuard(br.cdp, { expectedOrigin: base, allowedFontOrigins: getAllowedFontOrigins(), onBlocked() {} });
}, { timeout: 60_000 });

test.after(async () => {
  streams.forEach(s => s.destroy());
  streams.clear();
  server.close();
  server.closeAllConnections();
  await br?.close();
}, { timeout: 15_000 });

test('公开版 enabled:false 与 404 时完全不挂载 .hm-usage，可选行情卡照常显示，零报错', { timeout: 45_000 }, async () => {
  for (const mode of ['false', '404']) {
    reset({ enabled: false });
    if (mode === '404') usageStatus = 404;
    await open([1440, 900]);
    assert.equal(await ev("document.querySelector('.hm-usage')"), null, `${mode} 不应渲染 .hm-usage`);
    if (await ev("!!document.querySelector('.hm-cs')")) {
      assert.equal(await ev("!!document.querySelector('.hm-cs')?.checkVisibility()"), true, `${mode} 原第 3 行可选行情卡应保持显示`);
    }
    assert.equal(await ev("document.querySelector('.hm-q .hm-u-cs-link')"), null, `${mode} 不应向相邻卡注入额外跳链`);
    assert.deepEqual(await ev('__errs'), [], `${mode} 零报错`);
  }
});

test('四视口（1440、1280 叠警报、390、375）严格一屏不滚、无裁字、第 3 行可选卡自动让位', { timeout: 60_000 }, async () => {
  const cases = [
    { name: '桌面 1440×900', size: [1440, 900], alert: false },
    { name: '桌面 1280×800 叠警报', size: [1280, 800], alert: true },
    { name: '手机 390×844', size: [390, 844], alert: false },
    { name: '矮手机 375×667', size: [375, 667], alert: false },
  ];
  for (const c of cases) {
    reset();
    if (c.alert && hasQuant) {
      api['/api/quant'] = { ...api['/api/quant'], alerts: [{ id: '编户甲', kind: 'dd', level: 'bad', text: '有一条新提醒，请查看详情。' }] };
    }
    await open(c.size);
    if (c.alert && hasQuant) await until("!!document.querySelector('.q-bar')", '警报横条');
    await until("!!document.querySelector('.hm-usage')?.checkVisibility()", `${c.name} 显示白卡`);
    const bad = await measureHome(c.size[0]);
    assert.deepEqual(bad, [], `${c.name}: ${JSON.stringify(bad)}`);
    assert.equal(await ev("!!document.querySelector('.hm-cs')?.checkVisibility()"), false, `${c.name} 第 3 行可选卡应让位`);
    if (c.size[0] < 1150) {
      // 手机上在 .hm-now 与 .hm-today 之间，切 tab 后隐藏
      const ord = await ev("['.hm-now','.hm-usage','.hm-today'].map(s=>{const r=document.querySelector(s).getBoundingClientRect();return [r.top,r.bottom]})");
      assert.ok(ord[0][1] <= ord[1][0] + 1 && ord[1][1] <= ord[2][0] + 1, `${c.name} 手机顺序应在主卡和今天安排之间: ${JSON.stringify(ord)}`);
      await ev("document.querySelectorAll('.hm-views button')[1].click()");
      assert.equal(await ev("!!document.querySelector('.hm-usage')?.checkVisibility()"), false, `${c.name} 切到身体 tab 后隐藏`);
      await ev("document.querySelectorAll('.hm-views button')[0].click()");
      assert.equal(await ev("!!document.querySelector('.hm-usage')?.checkVisibility()"), true, `${c.name} 切回今天 tab 后可见`);
    }
    assert.deepEqual(await ev('__errs'), [], `${c.name} 零报错`);
  }
});

test('无量化模块时（仅开启用量）第 3 行零空洞，白卡贴齐右侧', { timeout: 30_000 }, async () => {
  reset();
  api['/api/quant'] = { configured: false };
  await open([1440, 900]);
  await until("!!document.querySelector('.hm-usage')?.checkVisibility()", '白卡可见');
  const box = await ev("(()=>{const u=document.querySelector('.hm-usage').getBoundingClientRect(), t=document.querySelector('.hm-today').getBoundingClientRect(), r=document.querySelector('.hm-radar').getBoundingClientRect(); return {uRight:Math.round(u.right), tRight:Math.round(t.right), gap:Math.round(u.left-r.right)}})()");
  assert.ok(Math.abs(box.uRight - box.tRight) <= 2, `白卡右边缘应与今天安排对齐: ${JSON.stringify(box)}`);
  assert.ok(box.gap >= 8 && box.gap <= 20, `前沿与白卡间距正常: ${JSON.stringify(box)}`);
});

test('620px 宽幅抽屉：默认展示 14 天柱状图，支持切 30 天柱图/热力图、来源筛选、点柱更新明细（休息日无 NaN）', { timeout: 45_000 }, async () => {
  reset();
  await open([1440, 900]);
  await until("!!document.querySelector('.hm-usage')?.checkVisibility()", '白卡');
  await ev("document.querySelector('.hm-usage').click()");
  await until("!!document.querySelector('dialog.hm-usg-sheet[open]')", '抽屉打开');

  const rect = await ev("(()=>{const r=document.querySelector('dialog.hm-usg-sheet[open]').getBoundingClientRect(); return {w:Math.round(r.width), over: document.querySelector('dialog.hm-usg-sheet .hm-u-dbody').scrollWidth - document.querySelector('dialog.hm-usg-sheet .hm-u-dbody').clientWidth}})()");
  assert.ok(Math.abs(rect.w - 620) <= 2, `抽屉宽度应为 620px，实际 ${rect.w}`);
  assert.ok(rect.over <= 1, `抽屉不应横向溢出: ${rect.over}`);

  // 诚实口径说明与双指标核对
  const sheetText = await ev("document.querySelector('dialog.hm-usg-sheet[open]').innerText");
  assert.ok(sheetText.includes(NOTE), '应包含诚实口径说明');
  assert.ok(sheetText.includes('106.9M') && sheetText.includes('39.98B'), '应展示今日和历史累计 Token');
  assert.doesNotMatch(sheetText, /NaN|undefined|null/i, '抽屉内不应出现 NaN/undefined/null');

  // 默认视图必须是 14 天柱状图！
  assert.equal(await ev("document.querySelector('dialog.hm-usg-sheet [data-chart-switch=\"bars14\"]')?.getAttribute('aria-pressed')"), 'true', '默认必须选中 14 天柱图');
  assert.equal(await ev("document.querySelectorAll('dialog.hm-usg-sheet .hm-u-bcol').length"), 14, '默认渲染 14 根柱体');

  // 点击休息日（2026-12-25，索引 23，在近 14 天内）验证明细更新且命中率为 —
  await ev("document.querySelector('dialog.hm-usg-sheet [data-day-cell=\"2026-12-25\"]').click()");
  const restDetail = await ev("document.querySelector('dialog.hm-usg-sheet [data-day-detail]').innerText");
  assert.match(restDetail, /12-25/);
  assert.match(restDetail, /命中率\s*—/);
  assert.doesNotMatch(restDetail, /NaN/);

  // 来源筛选：切到 Claude / Codex 验证分段变化
  await ev("document.querySelector('dialog.hm-usg-sheet [data-series-btn=\"claude\"]').click()");
  assert.equal(await ev("document.querySelectorAll('dialog.hm-usg-sheet .hm-u-seg-x').length"), 0, '仅 Claude 筛选不应渲染 Codex 段');
  assert.ok(await ev("document.querySelectorAll('dialog.hm-usg-sheet .hm-u-seg-c').length") > 0, '仅 Claude 筛选应渲染 Claude 段');
  await ev("document.querySelector('dialog.hm-usg-sheet [data-series-btn=\"codex\"]').click()");
  assert.equal(await ev("document.querySelectorAll('dialog.hm-usg-sheet .hm-u-seg-c').length"), 0, '仅 Codex 筛选不应渲染 Claude 段');
  assert.ok(await ev("document.querySelectorAll('dialog.hm-usg-sheet .hm-u-seg-x').length") > 0, '仅 Codex 筛选应渲染 Codex 段');
  await ev("document.querySelector('dialog.hm-usg-sheet [data-series-btn=\"total\"]').click()");

  // 切 30 天柱图
  await ev("document.querySelector('dialog.hm-usg-sheet [data-chart-switch=\"bars30\"]').click()");
  assert.equal(await ev("document.querySelectorAll('dialog.hm-usg-sheet .hm-u-bcol').length"), 30, '切 30 天柱图应渲染 30 根柱体');

  // 切 30 天热力图
  await ev("document.querySelector('dialog.hm-usg-sheet [data-chart-switch=\"heatmap\"]').click()");
  assert.equal(await ev("document.querySelectorAll('dialog.hm-usg-sheet .hm-u-hcell').length"), 30, '切 30 天热力图应渲染 30 个日期格');
  await ev("document.querySelector('dialog.hm-usg-sheet [data-day-cell=\"2026-12-06\"]').click()");
  assert.match(await ev("document.querySelector('dialog.hm-usg-sheet [data-day-detail]').innerText"), /12-06[\s\S]*命中率\s*—/);
});

test('抽屉开着按浏览器后退 / Esc 只关抽屉不离开主页，焦点回到触发卡片', { timeout: 45_000 }, async () => {
  reset();
  await open([1440, 900], { fromHash: '#/week', hash: '#/' });
  await until("!!document.querySelector('.hm-usage')?.checkVisibility()", '白卡');

  // 1) 键盘 Enter 打开 -> 浏览器后退只关抽屉留主页 -> 再后退才去 #/week
  await ev("document.querySelector('.hm-usage').focus()");
  await key('Enter');
  await until("!!document.querySelector('dialog.hm-usg-sheet[open]')", 'Enter 打开抽屉');
  await ev('history.back()');
  await until("!document.querySelector('dialog.hm-usg-sheet[open]')", '后退关抽屉');
  await sleep(120);
  assert.equal(await ev("location.hash || '#/'"), '#/', '后退一次不应离开主页');
  assert.equal(await ev("document.activeElement?.classList.contains('hm-usage')"), true, '后退关抽屉后焦点回触发卡片');

  // 2) 再打开 -> 按 Esc 关闭 -> 焦点回到触发卡片 -> 再后退一次直接回 #/week（不留空历史）
  await key(' ');
  await until("!!document.querySelector('dialog.hm-usg-sheet[open]')", 'Space 打开抽屉');
  await key('Escape');
  await until("!document.querySelector('dialog.hm-usg-sheet[open]')", 'Esc 关抽屉');
  await sleep(120);
  assert.equal(await ev("location.hash || '#/'"), '#/', 'Esc 关闭不应离开主页');
  assert.equal(await ev("document.activeElement?.classList.contains('hm-usage')"), true, 'Esc 关抽屉后焦点回触发卡片');

  await ev('history.back()');
  await until("location.hash === '#/week'", '关抽屉后再按一次后退直接回上一页 #/week');
});

test('过线 / 紧张 / 旧数 / 读不到 / 没在计时 / warnings / 500 降级均按真状态显示', { timeout: 45_000 }, async () => {
  // 1) stale + missingGemini + warnings + zeroToday
  reset({ stale: true, missingGemini: true, warnings: ['配额读数存在过期项，请留意更新时间'], zeroToday: true });
  await open([1440, 900], { fast: true });
  await until("!!document.querySelector('.hm-usage')?.checkVisibility()", '白卡');
  const cardText = await ev("document.querySelector('.hm-usage').innerText");
  assert.match(cardText, /66%.*旧 14:20/, 'stale 应标旧数');
  assert.match(cardText, /读不到/, 'null 配额应明确写读不到，绝不伪装 0%');
  assert.match(cardText, /缓存命中\s*—/, '0 Token 今日缓存命中应写 — 无 NaN');
  assert.doesNotMatch(cardText, /NaN|undefined|null/i);

  // 打开抽屉核对账本表状态标签与 warnings
  await ev("document.querySelector('.hm-usage').click()");
  await until("!!document.querySelector('dialog.hm-usg-sheet[open]')", '抽屉');
  const drawerText = await ev("document.querySelector('dialog.hm-usg-sheet[open]').innerText");
  assert.match(drawerText, /配额读数存在过期项，请留意更新时间/, '应展示中文 warnings');
  assert.match(drawerText, /过线/, 'Claude 0% 应标过线');
  assert.match(drawerText, /旧数\s*14:20/, 'Codex stale 应标更新时刻');
  assert.match(drawerText, /Gemini[\s\S]*读不到/, 'Gemini 缺失应标读不到');
  assert.match(drawerText, /没在计时/, 'reset_at 为 null 应写没在计时');
  await key('Escape');
  await until("!document.querySelector('dialog.hm-usg-sheet[open]')", '关抽屉');

  // 2) 刷新时遇到 500：保留旧数据并亮「没更新到」
  usageStatus = 500;
  const beforeHits = usageHits;
  await until(`document.querySelector('.hm-usage .hm-old')?.checkVisibility()`, '500 降级亮没更新到', 4000);
  assert.ok(usageHits > beforeHits, '定时刷新已触发');
  assert.match(await ev("document.querySelector('.hm-usage').innerText"), /39\.98B/, '旧数据仍保留');

  // 恢复 200 后撤掉「没更新到」
  usageStatus = 200;
  await until("!document.querySelector('.hm-usage .hm-old')?.checkVisibility()", '恢复后撤掉没更新到', 4000);

  // 3) 首次加载即 500：显示错误重试态，点击重试恢复后正常渲染
  reset();
  usageStatus = 500;
  await open([1440, 900]);
  await until("/读不到 AI 用量/.test(document.querySelector('.hm-usage')?.innerText||'')", '首次 500 显示读不到提示');
  usageStatus = 200;
  await ev("document.querySelector('.hm-usage button').click()");
  await until("/106\\.9M/.test(document.querySelector('.hm-usage')?.innerText||'')", '点击重试后恢复显示');
});

async function showUsage(size, opts) {
  await open(size, opts);
  await until("document.querySelector('.hm-usage')?.checkVisibility()");
}
async function expandUsage() {
  await ev("document.querySelector('.hm-usage').click()");
  await until("document.querySelector('.hm-usg-sheet[open] [data-day-cell]')");
}
const readText = s => ev(`document.querySelector('${s}').innerText`);

for (const [w, h, alert] of [[375, 667, false], [375, 667, true], [390, 700, true]]) {
  test(`安排入口完整可点 ${w}×${h} 警报 ${alert}`, async () => {
    reset();
    if (alert) api['/api/quant'] = { ...api['/api/quant'], alerts: [{ id: '甲', kind: 'dd', level: 'bad', text: '有一条新提醒' }] };
    await showUsage([w, h]);
    if (alert && hasQuant) await until("document.querySelector('.q-bar') != null");
    await until("document.querySelector('.hm-today .k-more')?.checkVisibility()");
    assert.deepEqual(await measureHome(w), []);
    assert.deepEqual(await ev(`(()=>{
      const fit=document.querySelector('.hm-today .k-fit'), box=fit.getBoundingClientRect();
      return [...fit.querySelectorAll('button')].filter(b=>b.checkVisibility()).filter(b=>{
        const r=b.getBoundingClientRect();
        return r.bottom>box.bottom+1 || r.top<box.top-1 || !b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      }).map(b=>b.innerText);
    })()`), []);
  });
}

test('手机仅今天显示用量', async () => {
  reset();
  await showUsage([390, 844]);
  assert.deepEqual(await ev(`[...document.querySelectorAll('.hm-views button')].map(b=>{
    b.click();return document.querySelector('.hm-usage').checkVisibility();
  })`), [true, false, false, false, false]);
});

test('扫描窗口累计明确标天数', async () => {
  reset();
  Object.assign(usageResp.overall_total, { complete: false, scope_days: 30 });
  await showUsage();
  await expandUsage();
  for (const s of ['.hm-usage', '.hm-usg-sheet']) {
    assert.match(await readText(s), /近 30 天累计/);
    assert.doesNotMatch(await readText(s), /39\.98B/);
    assert.doesNotMatch(await readText(s), /历史累计/);
  }
});

test('配额边界与缺数', async () => {
  reset();
  usageResp.quotas.forEach((q, i) => {
    q.weekly = null;
    const used = [79, 80, 81][i];
    q.five_hour = used ? { used_pct: used, remaining_pct: 100 - used } : null;
  });
  await showUsage();
  await expandUsage();
  assert.deepEqual(await ev("[...document.querySelectorAll('.hm-u-prov .k-tag')].map(e=>e.innerText)"), ['紧张','过线','过线','读不到']);
  for (const s of ['.hm-u-qrow .hm-u-qcell:first-of-type .hm-u-qbar', '.hm-u-mbar']) {
    assert.deepEqual(await ev(`[...document.querySelectorAll('${s}')].map(e=>e.classList[1])`), ['warn','over','over','missing']);
  }
});

test('桌面旧数显示时间', async () => {
  reset({ stale: true });
  usageResp.quotas[1].weekly.recorded_at = '2026-12-31T12:23:00Z';
  await showUsage([1280,800]);
  assert.match(await readText('.hm-usage'), /12:23/);
  assert.deepEqual(await measureHome(1280), []);
});

test('全零图表峰值', async () => {
  reset();
  for (const d of usageResp.daily) {
    d.total_tokens = 0;
    for (const p of Object.values(d.by_provider)) p.total_tokens = 0;
  }
  await showUsage();
  await expandUsage();
  for (const view of ['bars14','bars30','heatmap']) {
    await ev(`document.querySelector('[data-chart-switch="${view}"]').click()`);
    assert.match(await readText('.hm-usg-sheet'), /峰值 0/);
    assert.equal(await ev("document.querySelectorAll('.hm-u-stack,.hm-u-hcell:not(.lv0)').length"), 0);
  }
});

test('换日失败显示旧日期，抽屉保焦点并提示', async () => {
  reset();
  await showUsage(undefined, { hour: 23.9, fast: true });
  await expandUsage();
  assert.match(await readText('.hm-usage'), /今日 Token/);
  await ev("document.querySelector('[data-day-cell]').focus()");
  const day = await ev("document.activeElement.dataset.dayCell");
  const before = usageHits;
  await sleep(650);
  assert.ok(usageHits > before);
  const focus = await ev("document.activeElement.dataset.dayCell");
  usageStatus = 500;
  await ev("window.__at+=720000; document.dispatchEvent(new Event('visibilitychange'))");
  await until("document.querySelector('.hm-usage .hm-old')?.checkVisibility()");
  for (const s of ['.hm-usage', '.hm-usg-sheet']) {
    const t = await readText(s);
    assert.doesNotMatch(t, /今日(总)? Token/);
    assert.match(t, /12\/31/);
    assert.match(t, /没更新到/);
  }
  assert.equal(focus, day);
});

for (const size of [[390,844],[375,667]]) test(`手机柱图可点 ${size}`, async () => {
  reset();
  await showUsage(size);
  await expandUsage();
  for (const n of [14,30]) {
    if (n === 30) await ev("document.querySelector('[data-chart-switch=bars30]').click()");
    await ev("new Promise(r => requestAnimationFrame(() => r(true)))");
    const widths = await ev("[...document.querySelectorAll('[data-day-cell]')].map(e=>e.getBoundingClientRect().width)");
    assert.equal(widths.length, n);
    assert.ok(Math.min(...widths) >= 24);
    assert.ok(await ev(`['.hm-u-dbody','.hm-usg-sheet'].every(s=>{const e=document.querySelector(s);return e.scrollWidth<=e.clientWidth+1})`));
    assert.ok(await ev("document.querySelector('.hm-u-bcol:last-child').getBoundingClientRect().right<=innerWidth"));
  }
});

test('可选用量仍在加载时主页已可用', async () => {
  reset();
  usageDelay = 3000;
  await open();
  assert.ok(usageHits > 0);
  assert.equal(await ev("document.querySelector('.hm').hasAttribute('aria-busy')"), false);
  assert.equal(await ev("!!document.querySelector('.hm-usage')"), false);
  await until("document.querySelector('.hm-usage')?.checkVisibility()");
});
