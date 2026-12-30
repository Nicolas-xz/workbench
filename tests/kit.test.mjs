// 代码零件（web/kit.css、web/kit.js）和用它拼的样页。样页在 docs/mockups/，不进 git：换台机器没有，那几条就跳过。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installReadOnlyFetchGuard, launchHeadlessBrowser, sleep } from '../tools/browser_helper.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MOCK = 'docs/mockups/2026-12-25-kit/';
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const noMock = !fs.existsSync(path.join(ROOT, MOCK)) && '样页不在这台机器上';
const PARTS = ['sideNav', 'topBar', 'button', 'iconButton', 'segmented', 'card', 'statCard', 'barChart', 'dial', 'progressList', 'timeBand',
  'checkRow', 'bodyMap', 'tickList', 'tag', 'tip', 'toggle', 'emptyState', 'errorState', 'loadingState', 'toast', 'sparkline', 'icon'];

test('零件都在，一个零件一个函数', async () => {
  assert.ok(fs.existsSync(path.join(ROOT, 'web/kit.css')), '缺 web/kit.css');
  const kit = await import('../web/kit.js');
  assert.deepEqual(PARTS.filter(n => typeof kit[n] !== 'function'), []);
});

test('样页不贴装饰图：只有物件图和前沿封面是图片', { skip: noMock }, () => {
  const src = read(MOCK + '主页.html') + read(MOCK + '主页.js') + read(MOCK + '数据.js') + read('web/kit.css') + read('web/kit.js');
  assert.deepEqual([...src.matchAll(/[^\s'"`(]+\.(?:png|jpe?g|webp|avif|gif|svg)\b/gi)].map(m => m[0]).filter(f => !/^图\/(物件|封面)-/.test(f)), []);
  assert.doesNotMatch(src, /url\(|data:image/i);
});

test('样页没有写死的颜色和内联样式', { skip: noMock }, () => {
  for (const f of ['主页.html', '主页.js', '主页.css']) {
    const s = read(MOCK + f);
    assert.doesNotMatch(s, /#[0-9a-f]{3,8}\b(?!-)|\b(?:rgba?|hsla?|oklch|oklab)\(/i, f + ' 里有写死的颜色');
    assert.doesNotMatch(s, /\sstyle\s*=|\.style\b|cssText/i, f + ' 里有内联样式');
  }
});

test('字重不过 600，动的只有位移和透明度', () => {
  const css = read('web/kit.css');
  assert.deepEqual([...css.matchAll(/font-weight:\s*(\w+)/g)].map(m => m[1]).filter(w => !(+w <= 600)), []);
  assert.doesNotMatch(css, /transition:\s*all|font-weight:\s*bold/);
  assert.match(css, /prefers-reduced-motion/);
});

test('字重 500 只给标题，字体只用能公开的两款', () => {
  const css = read('web/kit.css'), bold = [...css.matchAll(/^\s*([^{}]+)\{[^}]*font-weight:\s*(?:500|600)/gm)].map(m => m[1].trim());
  assert.deepEqual(bold.filter(s => !/h2$/.test(s)), []);
  assert.match(css, /--font: "Kit Num", "Kit Hei", "PingFang SC", "Microsoft YaHei", sans-serif;/);
});

test('投入时长按当天安排里做完的算', async () => {
  const { spent, span } = await import('../web/kit.js');
  const plan = [{ start: 480, end: 510, done: true }, { start: 540, end: 640, done: true }, { start: 700, end: 760, done: false }];
  assert.equal(spent(plan), 130);
  assert.equal(span(130), '2 小时 10 分');
  assert.equal(span(120), '2 小时');
  assert.equal(span(45), '45 分');
});

test('改 --accent 一个值，按钮、选中项、图表一起变', async () => {
  const srv = http.createServer((q, r) => {
    const f = decodeURIComponent(new URL(q.url, 'http://x').pathname);
    if (f === '/') return r.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><link rel="stylesheet" href="/web/kit.css"><body class="k-app"></body>');
    if (!['/web/kit.css', '/web/kit.js', '/web/sheet-history.js', '/web/figure.js', '/web/body-paths.js'].includes(f)) return r.writeHead(404).end();
    r.writeHead(200, { 'content-type': f.endsWith('css') ? 'text/css' : 'text/javascript' }).end(read(f.slice(1)));
  });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const { cdp, close } = await launchHeadlessBrowser('wb-kit-');
  try {
    const blocked = [];
    await installReadOnlyFetchGuard(cdp, { expectedOrigin: base, allowedFontOrigins: new Set(), onBlocked: m => blocked.push(m) });
    const run = async expression => {
      const x = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      assert.ok(!x.exceptionDetails, x.exceptionDetails?.exception?.description);
      return x.result.value;
    };
    await cdp.send('Page.navigate', { url: base + '/' });
    for (let i = 0; i < 50 && !await run('document.styleSheets.length > 0 && !!document.body'); i++) await sleep(100);
    const got = await run(`(async () => {
      const k = await import('/web/kit.js');
      const nav = k.sideNav({ groups: [[{ id: 'a', label: '甲', icon: 'home' }, { id: 'b', label: '乙', icon: 'plan' }]], active: 'a' });
      document.body.append(k.button({ label: '好', kind: 'primary' }), nav,
        k.barChart({ data: [{ label: '1', value: 2 }, { label: '2', value: 4.3 }, { label: '3', value: 2.9 }], goal: 4, unit: '小时', digits: 1 }), k.dial({ value: 0.5, label: '半' }));
      const css = (s, p) => getComputedStyle(document.querySelector(s))[p];
      const all = () => ({ 按钮: css('.k-btn.primary', 'backgroundColor'), 选中项: css('.k-nav-pill', 'backgroundColor'), 柱子: css('.k-bar.on .k-bar-f', 'backgroundImage'), 刻度: css('.k-dial .on', 'stroke') });
      const a = all(), q = s => document.querySelector(s), bars = [...document.querySelectorAll('.k-bar')];
      const chart = { 没达标: getComputedStyle(bars[0].querySelector('.k-bar-f')).backgroundImage, 达标: getComputedStyle(bars[1].querySelector('.k-bar-f')).backgroundImage, 过去有斜纹: !!bars[0].querySelector('.k-bar-gap:not([hidden])'), 本周剩余: q('.k-bar.on .k-bar-gap:not([hidden])') && q('.k-short').textContent, 名: bars[1].getAttribute('aria-label') };
      document.body.style.setProperty('--accent', 'rgb(1, 2, 200)');
      await new Promise(r => setTimeout(r, 500));
      const alerts = [k.alertBar({ state: 'ok' }).textContent, k.alertBar({ state: 'unread' }).textContent, k.alertBar({ state: 'ok', text: '自定义平安' }).textContent, k.alertBar({ state: 'unread', text: '自定义未读' }).textContent];
      return [a, all(), chart, alerts];
    })()`);
    const [a, b, chart, alerts] = got;
    for (const k of Object.keys(a)) assert.notEqual(a[k], b[k], k + ' 没跟着变');
    assert.notEqual(chart.达标, chart.没达标, '达标和没达标的柱子分不开');
    assert.equal(chart.过去有斜纹, false);
    assert.equal(chart.本周剩余, '还差 1.1 小时');
    assert.match(chart.名, /达标/);
    assert.equal(b.按钮, 'rgb(1, 2, 200)');
    assert.deepEqual(alerts, ['没有警报', '状态读不到', '自定义平安', '自定义未读']);
    assert.deepEqual(blocked, []);
  } finally {
    await close();
    srv.close();
  }
});

// 起一个只读的本机静态服务，打开样页，把页面里的一句表达式算出来
async function withMock(fn) {
  const srv = http.createServer((q, r) => {
    const f = path.join(ROOT, decodeURIComponent(new URL(q.url, 'http://x').pathname)), type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(f)];
    if (!f.startsWith(path.resolve(ROOT)) || !fs.existsSync(f)) return r.writeHead(404).end();
    r.writeHead(200, { 'content-type': type || 'application/octet-stream' }).end(fs.readFileSync(f));
  });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const { cdp, close } = await launchHeadlessBrowser('wb-kit-');
  try {
    await installReadOnlyFetchGuard(cdp, { expectedOrigin: base, allowedFontOrigins: new Set(), onBlocked: () => {} });
    await fn(async (query, expression) => {
      await cdp.send('Page.navigate', { url: `${base}/${MOCK}${encodeURIComponent('主页')}.html?${query}` });
      await sleep(1000);
      const x = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      assert.ok(!x.exceptionDetails, x.exceptionDetails?.exception?.description);
      return x.result.value;
    });
  } finally {
    await close();
    srv.close();
  }
}

test('都做完时主卡写明天第一件，没排就说没排', { skip: noMock }, () => withMock(async see => {
  const hero = kase => see('case=' + kase, `document.querySelector('[data-area="now"]').innerText`);
  const done = await hero('done');
  assert.match(done, /明天第一件/);
  assert.match(done, /9 \/ 9/);
  assert.match(done, /今天投入 8 小时 35 分/);
  // 过期没勾那几行曾经被塞成一串字：几层数组里的节点都要展开
  assert.equal(await see('', `import('/web/kit.js').then(k => k.h('p', null, [['甲', [k.h('b', null, '乙')]]]).outerHTML)`), '<p>甲<b>乙</b></p>');
  assert.match(await hero('notomorrow'), /明天还没排[\s\S]*去排一件/);
  assert.match(await hero('zero'), /今天没有安排[\s\S]*明天第一件/);
}));

test('本周大事拿掉了，导航和手机「更多」里没有新闻', { skip: noMock }, () => withMock(async see => {
  const text = await see('', `(async () => {
    const page = document.body.innerText, nav = document.querySelector('.k-nav').textContent;
    [...document.querySelectorAll('.k-tabs button')].at(-1).click();
    await new Promise(r => setTimeout(r, 300));
    return { page, nav, more: document.querySelector('dialog').innerText };
  })()`);
  assert.doesNotMatch(text.page, /本周大事/);
  assert.doesNotMatch(text.nav, /新闻/);
  assert.match(text.more, /前沿/);
  assert.doesNotMatch(text.more, /新闻/);
}));

test('状态读不到或没数，不许说「没有警报」', { skip: noMock }, () => withMock(async see => {
  const page = 'document.body.innerText';
  for (const kase of ['broken', 'empty']) {
    const text = await see('case=' + kase, page);
    assert.doesNotMatch(text, /没有警报/, kase);
    assert.match(text, /状态读不到/, kase);
  }
  assert.match(await see('', page), /没有警报/);
}));

test('警报条必须说清是哪一种，漏写就报错', async () => {
  const { alertBar } = await import('../web/kit.js');
  assert.throws(() => alertBar({}), /state/);
});

test('前沿有 1 条头条和至少 4 条别的，每条都有图、中文一句话、热度', { skip: noMock }, () => withMock(async see => {
  {
    const got = await see('', `(() => {
      const one = e => ({ 图: !!e.querySelector('.k-art img')?.naturalWidth, 话: e.querySelector('.k-item-t')?.textContent || '', 热度: e.querySelector('.k-heat')?.textContent || '', 领域: e.querySelector('.k-field')?.textContent || '' });
      return { lead: [...document.querySelectorAll('[data-area="radar"] .k-lead')].map(one), rest: [...document.querySelectorAll('[data-area="radar"] .k-item')].map(one) };
    })()`);
    assert.equal(got.lead.length, 1, '头条不是 1 条');
    assert.ok(got.rest.length >= 4, '别的不够 4 条');
    for (const o of [...got.lead, ...got.rest]) {
      assert.ok(o.图, '没有图：' + o.话);
      assert.match(o.话, /[\u4e00-\u9fff]{4}/);
      assert.match(o.热度, /\d.*[星赞]/);
    }
    assert.equal(new Set([...got.lead, ...got.rest].map(o => o.领域)).size, 5, '有领域重复');
  }
}));

// 一张只有零件样式的空页，量真浏览器里排出来的结果。size 给了就换窗口大小再开
async function withKit(fn) {
  const srv = http.createServer((q, r) => {
    const f = decodeURIComponent(new URL(q.url, 'http://x').pathname);
    if (f === '/') return r.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/web/kit.css"><body class="k-app" style="margin:0"></body>');
    if (!['/web/kit.css', '/web/kit.js', '/web/sheet-history.js', '/web/figure.js', '/web/body-paths.js'].includes(f)) return r.writeHead(404).end();
    r.writeHead(200, { 'content-type': f.endsWith('css') ? 'text/css' : 'text/javascript' }).end(read(f.slice(1)));
  });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const { cdp, close } = await launchHeadlessBrowser('wb-kit-');
  try {
    await installReadOnlyFetchGuard(cdp, { expectedOrigin: base, allowedFontOrigins: new Set(), onBlocked: () => {} });
    const run = async expression => {
      const x = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      assert.ok(!x.exceptionDetails, x.exceptionDetails?.exception?.description);
      return x.result.value;
    };
    const open = async (w, h = 800) => {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 821 });
      await cdp.send('Page.navigate', { url: 'about:blank' });
      for (let i = 0; i < 50 && !await run("location.href==='about:blank'"); i++) await sleep(100);
      await cdp.send('Page.navigate', { url: base + '/' });
      for (let i = 0; i < 50 && !await run(`location.href!=='about:blank' && document.styleSheets.length > 0 && !!document.body && innerWidth === ${w}`); i++) await sleep(100);
    };
    await fn(run, open);
  } finally {
    await close();
    srv.close();
  }
}

test('fitList 放不下时先藏做完的：给了 done 就听它的，每次量都重新问；不给照旧看勾选框', () => withKit(async (run, open) => {
  await open(1440, 900);
  const got = await run(`(async () => {
    const k = await import('/web/kit.js');
    const wait = () => new Promise(r => setTimeout(r, 150));
    // boxes：前几行带打了勾的勾选框（null 是没有勾选框的行）；返回 show() 读现在露着哪几行
    const make = (boxes, opt, height) => {
      const rows = Array.from({ length: 6 }, (_, i) => k.checkRow({ label: '第 ' + (i + 1) + ' 件', done: boxes != null && i < boxes, onChange: boxes == null ? undefined : () => {} }));
      const wrap = document.createElement('div'), box = k.fitList(rows, opt), more = box.querySelector('.k-more');
      // 正好放 3 行加「还有 N 件」要多高（带勾选框的行高一些，各量各的）
      const need = () => { const was = more.hidden; more.hidden = false; const f = more.parentElement.offsetHeight; more.hidden = was; return Math.max(...rows.map(r => r.offsetHeight)) * 3 + f; }; // 藏着的行量出来是 0
      wrap.style.cssText = 'display:flex;flex-direction:column;width:320px;height:' + (height === 'fit' ? 'auto' : height);
      wrap.append(box);
      document.body.append(wrap);
      if (height === 'fit') wrap.style.height = need() + 'px';
      return { rows, wrap, more, need, show: () => ({ 露: rows.flatMap((r, i) => (r.hidden ? [] : [i])), 藏: rows.filter(r => r.hidden).length, 字: more.hidden ? null : more.textContent }) };
    };
    const out = {};
    const flags = [true, true, true, false, false, false], asked = [];
    const a = make(null, { done: (r, i) => { asked.push(a.rows[i] === r); return flags[i]; } }, 'fit');
    await wait(); out.给done没勾选框 = a.show();
    out.i是rows里的位置 = asked.length > 0 && asked.every(Boolean);
    flags.reverse(); a.wrap.style.height = a.need() + 1 + 'px';
    await wait(); out.done变了再量 = a.show();
    const b = make(3, {}, 'fit'); await wait(); out.不给done前三勾了 = b.show();
    const c = make(0, {}, 'fit'); await wait(); out.不给done都没勾 = c.show();
    c.rows[0].click();
    await wait(); out.打勾后不重量 = c.show();
    c.wrap.style.height = c.need() + 1 + 'px';
    await wait(); out.打勾后再量 = c.show();
    const d = make(3, { done: (r, i) => i >= 3 }, 'fit'); await wait(); out.done盖过勾选框 = d.show();
    const z = make(null, { done: (r, i) => i < 3 }, '0px'); await wait(); out.高度0 = z.show();
    z.wrap.style.height = z.need() + 'px'; await wait(); out.高度0变够 = z.show();
    return out;
  })()`);
  const 后三 = { 露: [3, 4, 5], 藏: 3, 字: '还有 3 件' }, 前三 = { 露: [0, 1, 2], 藏: 3, 字: '还有 3 件' };
  assert.deepEqual(got.给done没勾选框, 后三, '做完的（done 为真、没有勾选框）该先藏，露出没做的');
  assert.equal(got.i是rows里的位置, true);
  assert.deepEqual(got.done变了再量, 前三, '每次量都要重新问 done');
  assert.deepEqual(got.不给done前三勾了, 后三, '不传 done：照旧看勾选框');
  assert.deepEqual(got.不给done都没勾, 前三, '不传 done：都没做就从后往前藏');
  assert.deepEqual(got.打勾后不重量, 前三, '打勾那一下行不许跳走');
  assert.deepEqual(got.打勾后再量, { 露: [1, 2, 3], 藏: 3, 字: '还有 3 件' }, '下次重新量时，原地打的勾算数');
  assert.deepEqual(got.done盖过勾选框, 前三, '给了 done 就以它为准');
  assert.deepEqual(got.高度0, { 露: [0, 1, 2, 3, 4, 5], 藏: 0, 字: null }, '高度是 0 先不判');
  assert.deepEqual(got.高度0变够, 后三);
}));

test('提示条再长也不出屏：放得下一行照旧，放不下折行，图标和「撤销」不挤不裁', () => withKit(async (run, open) => {
  const texts = { 短句: '记上了', 六十个汉字: '提'.repeat(60), 八十个字符不带空格: 'https://example.test/' + 'a'.repeat(59) };
  for (const w of [375, 390, 1440]) {
    await open(w);
    for (const [name, text] of Object.entries(texts)) for (const undo of [false, true]) {
      const at = `${w} 宽 ${name}${undo ? ' 带撤销' : ''}：`;
      const g = await run(`(async () => {
        const k = await import('/web/kit.js');
        let undone = 0;
        k.toast(${JSON.stringify(text)}, ${undo} ? { undo: () => undone++ } : {});
        await new Promise(r => setTimeout(r, 60));
        const t = document.querySelector('.k-toast'), box = e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(v => Math.round(v * 100) / 100); };
        // 对照：同一条提示按改之前的写法排（不折行、不限宽）
        const old = t.cloneNode(true);
        old.style.cssText = 'white-space:nowrap;width:auto;max-width:none';
        document.body.append(old);
        const ref = { 条: box(old), 图标: box(old.querySelector('i')).slice(2), 按钮: old.querySelector('button') && box(old.querySelector('button')).slice(2) };
        old.remove();
        const r = t.getBoundingClientRect(), cs = getComputedStyle(t), rad = Math.min(parseFloat(cs.borderTopLeftRadius), r.width / 2, r.height / 2);
        // 字的每一行四个角都得在圆角里面
        const inside = (x, y) => { const cx = Math.max(r.left + rad, Math.min(r.right - rad, x)), cy = Math.max(r.top + rad, Math.min(r.bottom - rad, y)); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom && Math.hypot(x - cx, y - cy) <= rad + .5; };
        const range = document.createRange(); range.selectNodeContents(t.querySelector('span'));
        const lines = [...range.getClientRects()], tops = new Set(lines.map(l => Math.round(l.top)));
        const btn = t.querySelector('button'), b = btn?.getBoundingClientRect();
        const hit = btn && btn.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2));
        const 条 = box(t);
        btn?.click(); // 点了就收起来，位置要先量
        return { 条, 右: r.right, 屏宽: innerWidth, 条内: [t.scrollWidth, t.clientWidth], 页宽: document.documentElement.scrollWidth, 行数: tops.size, 圆角: rad, 高: r.height,
          字在圆角里: lines.every(l => inside(l.left, l.top) && inside(l.right, l.top) && inside(l.left, l.bottom) && inside(l.right, l.bottom)),
          图标: box(t.querySelector('i')).slice(2), 按钮: btn && box(btn).slice(2), 按钮右: b?.right, 按钮左: b?.left, 点得到: hit, undone, ref };
      })()`);
      assert.ok(g.条[0] >= 16 - .5 && g.右 <= g.屏宽 - 16 + .5, `${at}左右各留 16：左 ${g.条[0]} 右 ${g.右} 屏宽 ${g.屏宽}`);
      assert.ok(g.条内[0] <= g.条内[1], `${at}条里的内容撑出去了 ${g.条内}`);
      assert.ok(g.页宽 <= g.屏宽, `${at}页面被撑宽 ${g.页宽}`);
      assert.equal(g.字在圆角里, true, `${at}圆角把字切了`);
      assert.deepEqual(g.图标, g.ref.图标, `${at}图标被挤扁`);
      if (g.ref.条[2] <= g.屏宽 - 32) {
        assert.deepEqual(g.条, g.ref.条, `${at}放得下时位置大小要和改之前一样`);
        assert.equal(g.行数, 1, at);
        assert.ok(g.圆角 >= g.高 / 2 - .01, `${at}一行时还得是胶囊 ${g.圆角} ${g.高}`);
      } else assert.ok(g.行数 > 1, `${at}放不下该折行`);
      if (name === '短句') assert.ok(g.ref.条[2] <= g.屏宽 - 32, `${at}短句应当放得下`);
      else if (w < 400) assert.ok(g.行数 > 1, `${at}这么长在手机上该折行`);
      if (undo) {
        assert.deepEqual(g.按钮, g.ref.按钮, `${at}撤销按钮被挤扁`);
        assert.ok(g.按钮左 >= 0 && g.按钮右 <= g.屏宽, `${at}撤销按钮出屏 ${g.按钮左} ${g.按钮右}`);
        assert.equal(g.点得到, true, `${at}撤销按钮点不到`);
        assert.equal(g.undone, 1, `${at}点了撤销没反应`);
      }
    }
  }
}));
