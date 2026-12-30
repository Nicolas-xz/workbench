// 前沿页全套浏览器检查：覆盖样页 6 份检查（check / check-data / check-ink / check-layer / check-look / check-nav）
// 以及 done_when #3（走过 next_at、明年日期）、#4（失败/空/退化）、#6（6 尺寸布局/字体/触控/对比度）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { launchHeadlessBrowser, sleep } from '../tools/browser_helper.mjs';
import { HOLD, NOW_ISO, TODAY, dayBefore, makeState, startRadarServer } from './radar_rig.mjs';

const PC = [[1920, 1080], [1440, 900], [1280, 720], [1024, 768]];
const PHONE = [[390, 844], [375, 667]];
const SIX = [...PC, ...PHONE];
const ALL = [[1912, 914], ...PC, [1366, 768], [1180, 800], [900, 800], ...PHONE, [390, 750], [390, 700]];

const LIB = `
  Object.defineProperty(window, 'R', { configurable: true, get: () => document.querySelector('#app .pg-radar') });
  window.wait = ms => new Promise(r => setTimeout(r, ms));
  window.see = e => !!e && e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  window.$ = s => [...(R || document).querySelectorAll(s)].find(see);
  window.$$ = s => [...(R || document).querySelectorAll(s)].filter(see);
  window.text = (s = null) => (s ? $(s) : R)?.innerText || '';
  window.by = (t, s = 'button, a[href]') => $$(s).find(b => (b.getAttribute('aria-label') || b.innerText || '').includes(t));
  window.tap = async (t, s) => { const b = by(t, s); if (!b) throw new Error('找不到按钮：' + t); b.focus(); b.click(); await wait(120); return b; };
  window.press = async key => { (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); await wait(120); };
  window.reader = () => $('dialog.reader[open]');
  window.lines = scope => {
    const out = [], w = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) {
      const e = n.parentElement;
      if (!n.textContent.trim() || !see(e) || e.closest('.sr')) continue;
      const r = document.createRange(); r.selectNodeContents(n);
      const box = e.closest('.read')?.getBoundingClientRect(), tall = parseFloat(getComputedStyle(e).lineHeight) || 0;
      for (const b of r.getClientRects()) {
        const mid = (b.top + b.bottom) / 2, half = Math.max(b.height, tall) / 2;
        if (b.width > 1 && b.height > 1 && !(box && (b.bottom > box.bottom || b.top < box.top)))
          out.push({ e, t: n.textContent.trim(), x: b.left, y: b.top, r: b.right, b: b.bottom, y0: mid - half, b0: mid + half });
      }
    }
    return out;
  };
  window.crossed = scope => {
    const L = lines(scope), bad = [];
    L.forEach((a, i) => L.slice(i + 1).forEach(b => {
      if (a.e === b.e) return;
      const w = Math.min(a.r, b.r) - Math.max(a.x, b.x), h = Math.min(a.b0, b.b0) - Math.max(a.y0, b.y0);
      if (w > 1 && h > 2) bad.push(a.t.slice(0, 14) + ' × ' + b.t.slice(0, 14));
    }));
    return [...new Set(bad)];
  };
  window.until = async (f, ms = 6000) => { for (let end = Date.now() + ms; Date.now() < end;) { if (f()) return true; await wait(50); } return !!f(); };
  window.openLead = async () => { const b = $('.lead[data-id]'); if (!b) throw new Error('没有 .lead[data-id]'); b.focus(); b.click(); await until(reader); };
  window.need = (s, n = 1) => { const xs = $$(s); if (xs.length < n) throw new Error('选不到：' + s + '（要 ' + n + ' 个，只有 ' + xs.length + ' 个）'); return xs; };
  window.unread = () => +text('.days .left').match(/(\\d+)\\s*条没看/)[1];
  window.nowId = () => reader()?.dataset.now || '';
  window.inView = e => { const b = e.getBoundingClientRect(), low = innerWidth <= 820 ? 64 : 0; return b.bottom > 8 && b.top < innerHeight - low - 8; };
  window.here = () => location.hash.split('?')[0].startsWith('#/radar') && !!document.querySelector('#app .pg-radar');
  window.ctl = body => fetch('/__ctl', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
  window.stat = () => fetch('/__stat').then(r => r.json());
  ${HOLD}
`;

const LANES = 5;
test('前沿页新版全套检查', { concurrency: LANES, timeout: 240_000 }, async t => {
  // 每个标签页独占端口，长连的事件流不会挤占其他页的连接。
  const servers = [];
  const { cdp: main, close } = await launchHeadlessBrowser('radar-page-');
  let cleaned = false;
  const cleanup = async () => { if (cleaned) return; cleaned = true; await close().catch(() => {}); for (const srv of servers) srv.close(); };
  t.after(cleanup);
  let seq = 0;

  // 公式库在外网：测试里一律截住，平时当断网，cdnUp 时给一份照抄 KaTeX 结构的假货；要过哪些地址记在 cdn 里
  const KATEX = `export default { render(tex, e) { const s = (c, ...kids) => { const x = document.createElement('span'); x.className = c; x.append(...kids); return x; };
    e.replaceChildren(s('katex', s('katex-html', s('base', s('mord text', s('mord', 'Sharpe')), s('mrel', '=画好了'))))); } }`;
  const answerCdn = (cur, { requestId, request }) => {
    cur.cdn.push(request.url);
    const css = request.url.endsWith('.css');
    cur.send(...(cur.cdnUp ? ['Fetch.fulfillRequest', {
      requestId, responseCode: 200, body: Buffer.from(css ? '.katex{font:normal 1.21em serif}' : KATEX).toString('base64'),
      responseHeaders: [{ name: 'Content-Type', value: css ? 'text/css' : 'text/javascript' }, { name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Access-Control-Allow-Headers', value: '*' }],
    }] : ['Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' }])).catch(() => {});
  };
  const newTab = async () => {
    const srv = await startRadarServer();
    servers.push(srv);
    const sid = `tab-${++seq}`;
    const { targetId } = await main.send('Target.createTarget', { url: 'about:blank', newWindow: true });
    const { sessionId } = await main.send('Target.attachToTarget', { targetId, flatten: false });
    const pending = new Map(), errs = [], tab = { sid, errs, arrived: null, clock: NOW_ISO, fast: false, cdn: [], cdnUp: false };
    let n = 0;
    main.on('Target.receivedMessageFromTarget', m => {
      if (m.sessionId !== sessionId) return;
      const r = JSON.parse(m.message), w = pending.get(r.id);
      if (r.method === 'Runtime.exceptionThrown') errs.push(r.params.exceptionDetails.exception?.description?.split('\n')[0] || r.params.exceptionDetails.text);
      if (r.method === 'Fetch.requestPaused') answerCdn(tab, r.params);
      if (r.method === 'Page.frameNavigated' && !r.params.frame.parentId) tab.arrived?.(r.params.frame.url);
      if (w) { pending.delete(r.id); r.error ? w[1](new Error(r.error.message)) : w[0](r.result); }
    });
    const send = (method, params = {}) => new Promise((ok, no) => {
      const id = ++n;
      pending.set(id, [ok, no]);
      main.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method, params }) }).catch(no);
    });
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Fetch.enable', { patterns: [{ urlPattern: 'https://cdn.jsdelivr.net/*' }] });
    await send('Network.setExtraHTTPHeaders', { headers: { 'x-rsid': sid } });
    await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await send('Emulation.setTimezoneOverride', { timezoneId: 'Europe/Paris' });
    const clockInit = await send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => {
        if (location.protocol === 'about:') return;
        try { sessionStorage.clear(); localStorage.clear(); } catch {}
        const RealDate = Date, anchor = Date.parse(${JSON.stringify(NOW_ISO)});
        window.__shift = anchor - RealDate.now();
        window.Date = class extends RealDate {
          constructor(...a) { a.length ? super(...a) : super(RealDate.now() + window.__shift); }
          static now() { return RealDate.now() + window.__shift; }
        };
      })()`,
    });
    return Object.assign(tab, { srv, send, clockInit: clockInit.identifier });
  };

  const store = new AsyncLocalStorage(), free = [], queue = [], jobs = [], notes = [];
  const tab = () => store.getStore();
  const cdp = { send: (...a) => tab().send(...a) };
  const size = (width, height) => cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width <= 820 });
  const run = async code => {
    const r = await cdp.send('Runtime.evaluate', { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n')[0] || r.exceptionDetails.text);
    return r.result.value;
  };
  const key = async (k, code) => {
    for (const type of ['rawKeyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: code });
  };
  const openUrl = async url => {
    await cdp.send('Page.navigate', { url: 'about:blank' });
    let late;
    const cur = tab(), came = new Promise((yes, no) => {
      cur.arrived = u => u.startsWith(cur.srv.base) && yes();
      late = setTimeout(() => no(new Error('页面 10 秒没打开')), 10000);
    });
    came.catch(() => {});
    try { await cdp.send('Page.navigate', { url }); await came; } finally { clearTimeout(late); cur.arrived = null; }
  };
  const ready = async (waitBody = true) => {
    await run(`for (let i = 0; i < 120 && !document.querySelector('#app .pg-radar'); i++) await new Promise(r => setTimeout(r, 50)); ${waitBody ? "for (let i = 0; i < 120 && !document.querySelector('#app .pg-radar :is(.lead, .pill, .k-state, .k-load)'); i++) await new Promise(r => setTimeout(r, 50));" : ''} await new Promise(r => setTimeout(r, 150)); ${LIB}`);
  };
  const at = async (spec = '', hash = '#/radar', { waitBody = true } = {}) => {
    const { srv, sid } = tab();
    srv.reset(sid, spec);
    await openUrl(`${srv.base}/${hash}`);
    await ready(waitBody);
    if (waitBody && !spec.split('.').includes('slow')) {
      await run(`await until(() => !document.querySelector('#app .pg-radar .k-load') && !!document.querySelector('#app .pg-radar :is(.lead, .pill, .k-state)'))`);
      await sleep(80);
    }
  };
  const fromWeek = async (spec = '', hash = '#/radar') => {
    const { srv, sid } = tab();
    srv.reset(sid, spec);
    await openUrl(`${srv.base}/#/week`);
    await run(`for (let i = 0; i < 100 && !document.querySelector('#app > *'); i++) await new Promise(r => setTimeout(r, 50)); location.hash = ${JSON.stringify(hash)};`);
    await ready(true);
    if (!spec.split('.').includes('slow')) await run(`await until(() => !document.querySelector('#app .pg-radar .k-load'))`);
  };
  const mouse = async (expr, times = 1, gap = 60, left = null) => {
    const p = await run(`const e = ${expr}; if (!e) throw new Error('选不到要点的'); e.scrollIntoView({ block: 'center' }); await wait(60); const b = e.getBoundingClientRect(); return window.spot = { x: b.left + (${left} ?? b.width / 2), y: b.top + b.height / 2 }`);
    const sent = [];
    for (let n = 1; n <= times; n++) {
      for (const type of ['mousePressed', 'mouseReleased']) {
        sent.push(cdp.send('Input.dispatchMouseEvent', { type, ...p, button: 'left', clickCount: n }));
        if (gap) await sent.at(-1);
      }
      if (gap && n < times) await sleep(gap);
    }
    await Promise.all(sent);
  };
  const walk = async scope => {
    const want = await run(`window.all = [...(${scope}).querySelectorAll('button, a[href], [role=switch]')].filter(e => see(e) && !e.disabled); window.got = new Set(); window.bad = []; return all.length`);
    for (let i = 0; i < want + 32; i++) {
      await key('Tab', 9);
      await run(`const e = document.activeElement; if (all.includes(e)) { got.add(e); const c = getComputedStyle(e); if (c.outlineStyle === 'none' || !parseFloat(c.outlineWidth)) bad.push('没框：' + (e.getAttribute('aria-label') || e.innerText)); if (!(e.getAttribute('aria-label') || e.innerText || '').trim()) bad.push('没名字：' + e.className); }`);
    }
    return run(`return { want: all.length, got: got.size, bad, missed: all.filter(e => !got.has(e)).map(e => e.getAttribute('aria-label') || e.innerText.slice(0, 20)) }`);
  };
  const contrast = async () => {
    await run(`const s = document.createElement('style'); s.id = 'hide'; s.textContent = '*, *::before, *::after { -webkit-text-fill-color: transparent !important; transition: none !important; } .side-nav { visibility: hidden; }'; document.head.append(s); for (let y = 0; y < document.documentElement.scrollHeight; y += 500) { scrollTo(0, y); await wait(40); } scrollTo(0, 0); await wait(120)`);
    const full = await run(`return { w: innerWidth, h: reader() ? innerHeight : document.documentElement.scrollHeight }`);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: full.w, height: full.h, scale: 1 } });
    return run(`const img = new Image(); img.src = 'data:image/png;base64,${data}'; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
      const one = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const rgba = v => { one.clearRect(0, 0, 1, 1); one.fillStyle = v; one.fillRect(0, 0, 1, 1); return [...one.getImageData(0, 0, 1, 1).data]; };
      const lin = v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4, lum = p => .2126 * lin(p[0]) + .7152 * lin(p[1]) + .0722 * lin(p[2]);
      const box = reader()?.querySelector('.read')?.getBoundingClientRect(), out = [];
      for (const l of lines(reader() || R)) {
        if (l.e.closest(':disabled')) continue;
        if (box && l.e.closest('.read') && (l.b > box.bottom || l.y < box.top)) continue;
        const [r0, g0, b0, a0] = rgba(getComputedStyle(l.e).color), x = Math.max(0, Math.floor(l.x)), y = Math.max(0, Math.floor(l.y + (reader() ? 0 : scrollY) + 2)), w = Math.min(c.width - x, Math.ceil(l.r - l.x)), h = Math.min(c.height - y, Math.ceil(l.b - l.y - 4));
        if (w < 1 || h < 1) continue;
        const d = g.getImageData(x, y, w, h).data; let low = 99;
        for (let i = 0; i < d.length; i += 4) { const bg = [d[i], d[i + 1], d[i + 2]], k = a0 / 255, fg = [r0, g0, b0].map((v, n) => v * k + bg[n] * (1 - k)), A = lum(fg), B = lum(bg), v = (Math.max(A, B) + .05) / (Math.min(A, B) + .05); if (v < low) low = v; }
        out.push({ t: l.t.slice(0, 18), v: +low.toFixed(2), lead: !!l.e.closest('.lead') });
      }
      return out.sort((a, b) => a.v - b.v);`);
  };
  const sub = (name, fn) => jobs.push(t.test(name, async () => {
    const cur = free.pop() || await new Promise(r => queue.push(r));
    cur.errs.length = 0;
    cur.cdn.length = 0;
    cur.cdnUp = false;
    try {
      await store.run(cur, async () => {
        await size(1440, 900);
        await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'Europe/Paris' });
        await fn();
        assert.deepEqual(cur.errs, [], '页面里有没接住的报错');
      });
    } finally {
      if (queue.length) queue.shift()(cur);
      else free.push(cur);
    }
  }));
  const ok = (name, spec, code, hash = '#/radar') => sub(name, async () => { await at(spec, hash); assert.equal(await run(code), true); });

  try {
    free.push(...await Promise.all(Array.from({ length: LANES }, newTab)));

    // ===== 1. check.test.mjs：旧功能清单与新版面 =====
    ok('顶上写更新钟点、今天几条没看几条、只看没看的', '', `
      const h = text('.head'), d = text('.days');
      const a = /更新于 8:10/.test(h) && /\\d+\\s*条没看/.test(d) && /今天 20 条/.test(h);
      const n = $$('[data-id]').length;
      await openLead(); await tap('关上'); await tap('只看没看的');
      return a && $$('[data-id]').length < n && !$('.lead')?.matches('.seen');
    `);
    ok('太久没更新会说；都看过了能显示全部', 'stale', `return text().includes('没更新')`);
    ok('全看过时只看没看的会说，点显示全部回来', 'read', `await tap('只看没看的'); const said = text().includes('都看过了'); await tap('显示全部'); return said && !!$('.lead[data-id]')`);
    ok('近七天柱图、翻到昨天、再翻一周还能回来', '', `
      const d = need('.day', 7);
      const dayLbl = b => b.querySelector('.sr')?.textContent || b.getAttribute('aria-label') || '';
      const labelsOk = d.every(b => /\\d+ 条，没看 \\d+ 条|没有新的/.test(dayLbl(b)));
      const a = $('.lead').innerText;
      d[5].click();
      await until(() => need('.day', 7)[5].getAttribute('aria-current') === 'page' && $('.lead')?.innerText !== a);
      const yest = text().includes('昨天') && location.hash === '#/radar?day=${dayBefore(TODAY, 1)}';
      const first = dayLbl($('.day'));
      await tap('更早'); const b = dayLbl($('.day'));
      await tap('更近');
      return labelsOk && yest && first !== b && dayLbl($('.day')) === first;
    `);
    ok('头条、七个领域卡、GitHub/X 区分、小折线、约字、点赞', '', `
      const x = text('.lead');
      const leadOk = !!$('.lead img') && x.includes('和我有什么关系') && x.includes('AI') && /本周\\s*\\+[\\d,]+ 星/.test(x) && /共 21,000 星/.test(x);
      const domsOk = ['AI', '自媒体', '学习', '知识', '工程', 'UI', '量化'].every(n => $$('.domain h2').some(e => e.innerText === n));
      return leadOk && domsOk && $$('.domain .from.github').length > 1 && $$('.domain .from.x').length > 1 && $$('.domain .k-spark svg').length > 2 && /[\\d,]+ 赞/.test(text('.wall')) && /约 \\+/.test(text('.wall'));
    `);
    ok('没有的领域会说；领域名写错回总览', 'zero', `
      const said = text().includes('今天没有够格的');
      location.hash = '#/radar?d=nope';
      await until(() => location.hash === '#/radar' && !!$('.lead'));
      return said && location.hash === '#/radar';
    `);
    ok('点领域进列表：GitHub/X 分开、换领域、回总览、后退、元信息和状态签', '', `
      await tap('看全部', '.domain a.k-link');
      await until(() => $$('.pill').length === 7);
      const split = $$('.group h2').map(e => e.innerText).join() === 'GitHub,X';
      const uiPill = $$('.pill').find(p => p.innerText.includes('UI'));
      uiPill.click();
      await until(() => $('.pill[aria-current=page]')?.innerText.includes('UI'));
      const t = text();
      const meta = t.includes('热度') && /还在涨，第 \\d+ 天/.test(t) && /升 \\d+ 名|降 \\d+ 名/.test(t) && t.includes('新来的') && t.includes('看过') && t.includes('已收进选题库') && t.includes('排队深拆') && /今天 3 条/.test(text('.k-top'));
      history.back();
      const backOk = await until(() => !!$('.lead') && !$('.pill'));
      return split && meta && backOk;
    `);
    ok('列表点回总览按钮回到总览', '', `await tap('回总览'); return until(() => !!$('.lead') && !$('.pill'))`, '#/radar?d=ui_design');
    ok('讲解层：居中、上一条/下一条、方向键、叉号/点旁边/后退键关、焦点回原卡', '', `
      await openLead();
      const r = $('dialog.reader[open] .sheet').getBoundingClientRect();
      const centered = Math.abs((r.left + r.right) / 2 - innerWidth / 2) < 8 && Math.abs((r.top + r.bottom) / 2 - innerHeight / 2) < 8;
      const a = text('dialog h2'), pos = /第 1 条，共 \\d+ 条/.test(text('dialog'));
      await tap('下一条', 'dialog button'); const b = text('dialog h2');
      await tap('上一条', 'dialog button'); const back1 = text('dialog h2') === a;
      await press('ArrowRight'); const k2 = text('dialog h2') === b;
      await press('ArrowLeft'); const k1 = text('dialog h2') === a;
      await tap('关上', 'dialog button'); const closed1 = await until(() => !reader() && document.activeElement.matches('.lead'));
      await openLead(); reader().click(); const closed2 = await until(() => !reader());
      await openLead(); history.back(); const closed3 = await until(() => !reader() && !!$('.lead'));
      return centered && pos && a !== b && back1 && k2 && k1 && closed1 && closed2 && closed3;
    `);
    sub('Esc 关上且焦点回到原来那张卡', async () => {
      await at('');
      const id = await run(`const b = $$('.domain .item')[2]; b.focus(); b.click(); await until(reader); return b.dataset.id`);
      await key('Escape', 27);
      await sleep(250);
      assert.equal(await run(`return reader() ? '还开着' : document.activeElement.dataset.id`), id);
    });
    ok('讲解层操作：自动看过/改回没看、收藏、排队深拆、原仓库/原帖、深拆七段顺序/步骤/名词/链接、长帖展开收起', '', `
      const n0 = unread();
      await openLead();
      await until(() => by('改回没看', 'dialog button'));
      const n1 = unread();
      await tap('改回没看', 'dialog button');
      await until(() => by('标成看过', 'dialog button'));
      const n2 = unread();
      await tap('收进选题库', 'dialog button');
      const saved = await until(() => !!by('已收进选题库', 'dialog button'));
      const hs = $$('dialog h3').map(e => e.innerText);
      const want = ['先懂几个词', '它解决什么麻烦', '怎么做到的', '举个例子', '为什么是现在', '和别的比', '对你有什么用'];
      const orderOk = want.map(w => hs.indexOf(w)).every((v, i, arr) => v >= 0 && (!i || v > arr[i - 1]));
      const extrasOk = $$('dialog .steps li').length > 2 && $$('dialog .terms dt').length > 2 && $$('dialog .links a').length > 0 && by('原仓库', 'dialog a')?.href.startsWith('https://');
      await tap('关上', 'dialog button');
      const nodive = $$('.domain [data-id]').find(e => e.dataset.deep === 'no');
      nodive.click(); await until(reader);
      await tap('排队深拆', 'dialog button');
      const queued = await until(() => !!by('已排队', 'dialog button'));
      await tap('关上', 'dialog button');
      $('[data-id="x:loop_note/1"]').click(); await until(reader);
      const xOk = !!by('原帖', 'dialog a');
      const len0 = text('dialog').length;
      await tap('展开全文', 'dialog button'); const len1 = text('dialog').length;
      await tap('收起', 'dialog button'); const len2 = text('dialog').length;
      return n1 === n0 - 1 && n2 === n0 && saved && orderOk && extrasOk && queued && xOk && len1 > len0 && len2 <= len0 + 2;
    `);
    ok('状态：读不到能再试（done_when #4）', 'error', `
      const said = text().includes('读不到');
      await tap('再试一次');
      return said && await until(() => !!$('.lead[data-id]'));
    `);
    ok('状态：今天 0 条能看昨天；头条没图画涨势；直链点名一条能开能关', 'empty', `
      const said = text().includes('今天没有新的');
      await tap('看昨天');
      return said && await until(() => !!$('.lead[data-id]'));
    `);
    ok('头条没有封面画涨势曲线', 'nocover', `return !$('.lead img') && !!$('.lead .plot svg')`);
    ok('直链 ?open= 打开并能关上', '', `const was = !!reader() && text('dialog').includes('@loop_note'); await tap('关上', 'dialog button'); return was && await until(() => !reader() && document.activeElement.matches('[data-id]'))`, '#/radar?open=x:loop_note/1');
    sub('各状态正文宽度一致', async () => {
      const ws = [];
      for (const [spec, hash] of [['', '#/radar'], ['empty', '#/radar'], ['error', '#/radar'], ['long', '#/radar'], ['read', '#/radar'], ['', '#/radar?d=ui_design'], ['nocover', '#/radar']]) {
        await at(spec, hash);
        ws.push(await run(`return Math.round(R.querySelector('.main').getBoundingClientRect().width)`));
      }
      assert.equal(new Set(ws).size, 1, JSON.stringify(ws));
    });

    // ===== 2. check-data.test.mjs + done_when #3 #4：真数据形状、失败、next_at =====
    ok('B1 旧日期不写更新时间；B2 0条七根柱子与断档日占位；never 写还没抓过/从没更新过', 'empty', `
      const d = need('.day', 7);
      const lbl = d[6].querySelector('.sr')?.textContent || d[6].getAttribute('aria-label') || '';
      return d[6].getAttribute('aria-current') === 'page' && /今天，没有新的/.test(lbl) && unread() === 0 && text().includes('今天没有新的');
    `);
    ok('B2 一次都没抓过', 'never', `need('.k-top h1'); return text().includes('还没抓过') && text('.k-top').includes('从没更新过') && !/NaN|undefined|null/.test(text())`);
    ok('B3 看过的点开也有深拆；B5 账号只有一个 @', '', `
      const all = text();
      need('[data-id="gh:codemap/graph"].seen')[0].click();
      await until(() => $$('dialog h3').some(e => e.innerText === '怎么做到的'));
      const hasDeep = $$('dialog h3').some(e => e.innerText === '对你有什么用') && !by('排队深拆', 'dialog button');
      await tap('关上', 'dialog button');
      $('[data-id="x:loop_note/1"]').click(); await until(reader);
      return hasDeep && !/@@/.test(all + text('dialog')) && all.includes('@soft_press') && text('dialog').includes('@loop_note');
    `);
    ok('B4 one_liner 为空（甲 5）：每条都写「中文待补」、仓库名不写两遍用简介顶上、讲解层写中文待补和还没有中文说明', 'nocopy', `
      const t = id => need('[data-id="' + id + '"] .t')[0].innerText.replace(/\\n/g, '');
      const post = t('x:loop_note/1');
      const noWhy = !text('.lead').includes('和我有什么关系');
      const allMarked = $$('[data-id]').every(e => e.innerText.includes('中文待补'));
      const leadNoDup = (text('.lead').match(/tidepool\\/harness/g) || []).length === 1 && t('gh:tidepool/harness').includes('只负责传话的外壳');
      await openLead(); await until(() => $('dialog .steps'));
      const dlgText = text('dialog');
      await tap('关上', 'dialog button');
      need('.domain .k-link')[0].click(); await until(() => $$('.pill').length === 7);
      const domainMarked = $$('.group [data-id]').every(e => e.innerText.includes('中文待补'));
      return allMarked && leadNoDup && domainMarked && post.length > 20 && post.length < 80 && !/[，。、]$/.test(post) && noWhy && !dlgText.includes('和我有什么关系') && dlgText.includes('中文待补') && dlgText.includes('还没有中文说明') && !$$('.why').some(e => !e.innerText.trim());
    `);
    ok('B6 存已读失败 & 收藏失败 & 改回没看失败（done_when #4 / 丁 7）：条目保持没看、没看数不变、失败不写 radarKeptUnread', 'nosave', `
      const a = unread();
      await openLead();
      const said = await until(() => /没存上/.test(text('dialog [role=status]')));
      const stillUnread = !$('.lead').classList.contains('seen') && unread() === a && !!by('标成看过', 'dialog button');
      await ctl({ failSave: false });
      await tap('再存一次', 'dialog button');
      const ok1 = await until(() => unread() === a - 1 && !/没存上/.test(text('dialog')));
      // 改回没看失败时不能把 id 写进 radarKeptUnread
      await ctl({ failSave: true });
      await tap('改回没看', 'dialog button');
      const saidUnread = await until(() => /没存上/.test(text('dialog [role=status]')));
      const keptClean = !(sessionStorage.getItem('radarKeptUnread') || '').includes('gh:tidepool/harness');
      await ctl({ failSave: false });
      await tap('收进选题库', 'dialog button');
      const savedOk = await until(() => !!by('已收进选题库', 'dialog button'));
      await ctl({ failSave: true });
      await tap('已收进选题库', 'dialog button');
      const said2 = await until(() => /没存上/.test(text('dialog [role=status]'))) && !!by('已收进选题库', 'dialog button');
      await ctl({ failSave: false });
      await tap('再存一次', 'dialog button');
      return said && stillUnread && ok1 && saidUnread && keptClean && savedOk && said2 && await until(() => !!by('收进选题库', 'dialog button'));
    `);
    ok('B7 单条深拆读不到（done_when #4 / 丁 2）：写深拆没读到且不标看过，重试读出后才标看过；无深拆打开即看过', 'noitem', `
      const s0 = (await stat()).saves;
      await openLead();
      const said = await until(() => /深拆没读到/.test(text('dialog')));
      await wait(200);
      const notMarked = (await stat()).saves === s0 && !$('.lead').classList.contains('seen') && !!by('标成看过', 'dialog button');
      await ctl({ failItem: false });
      await tap('再试一次', 'dialog button');
      const okAfterRetry = await until(() => $$('dialog .steps li').length > 2 && !!by('改回没看', 'dialog button'));
      await tap('关上', 'dialog button');
      // 没有深拆的条目：即使 failItem，打开直接标看过
      await ctl({ failItem: true });
      const nodive = $('[data-id="gh:pocketrun/agents"]');
      nodive.click(); await until(reader);
      const plainMarked = await until(() => !!by('改回没看', 'dialog button'));
      return said && notMarked && okAfterRetry && plainMarked;
    `);
    ok('B7 找不到直链单条（done_when #4）：写没有这一条', '', `
      return await until(() => /没有这一条/.test(text('dialog')));
    `, '#/radar/gh:no/such');
    ok('B7 单条接口失败（直链不在列表里，done_when #4）：写这一条没读到并可重试', 'noitem', `
      const said = await until(() => /这一条没读到/.test(text('dialog')));
      await ctl({ failItem: false });
      await tap('再试一次', 'dialog button');
      return said && await until(() => text('dialog').includes('hillside/plain'));
    `, '#/radar/gh:hillside/plain');
    ok('B8 正文 Markdown 渲染与防 XSS（不执行 script/onerror、拦截 javascript:）', 'nasty', `
      await openLead(); await until(() => text('dialog').includes('先看')); await wait(150);
      const r = reader();
      return window.hacked === undefined && !r.querySelector('script, img[onerror], b[onclick]') && ![...R.querySelectorAll('a')].some(a => /^javascript/i.test(a.getAttribute('href') || '')) && text('dialog').includes('<script>') && need('dialog .links a').length === 1 && !by('打开原仓库', 'a');
    `);
    for (const [spec, label] of [['spark1', '只有1天'], ['spark0', '全是0'], ['sparkneg', '有负数']]) {
      ok(`B9 涨星${label}曲线不坏`, spec, `
        const l = need('.lead')[0], d = [...R.querySelectorAll('path')].map(p => p.getAttribute('d'));
        return d.length > 5 && !d.some(x => /NaN|Infinity/.test(x)) && !/NaN|Infinity|0 天前|\\+-/.test(l.innerText) && !!l.querySelector('.art').innerText.trim();
      `);
    }
    ok('B10 封面与头像加载失败（done_when #4）：退到涨势或首字，不留坏图', 'badimg', `
      for (let y = 0; y < document.documentElement.scrollHeight; y += 400) { scrollTo(0, y); await wait(50); }
      const broken = () => [...R.querySelectorAll('img')].filter(i => i.complete && !i.naturalWidth).length;
      const a = await until(() => !broken() && $$('.letter').length >= 8), n = need('.letter', 8).every(e => e.innerText.trim().length === 1);
      const hasPlot = !!$('.lead .plot svg');
      need('[data-id="x:loop_note/1"]')[0].click(); await until(reader); await wait(200);
      return a && n && hasPlot && !broken();
    `);
    ok('B10 无头像无封面；C7 正文为空不坏', 'noavatar.nodesc', `
      need('.letter', 5);
      $('[data-id="x:loop_note/1"]').click(); await until(reader);
      return !/null|undefined/.test(text() + text('dialog')) && !$$('dialog h3').some(h => h.innerText === '原帖');
    `);
    ok('B11 首页与领域页写出领域说明，抓取失败不说成没有够格的，旧日期说那天', 'notes', `
      const t = text('.main');
      const homeNotes = ['抓取失败，显示的是上次的', '今天够格的只有 1 条', '抓取失败，还没有能显示的', '今天没有够格的'].every(n => t.includes(n));
      need('.domain .k-link')[0].click(); await until(() => $$('.pill').length === 7);
      const go = async n => { need('.pill', 7).find(p => p.innerText.includes(n)).click(); await wait(80); return text('.main'); };
      const a = await go('自媒体'), b = await go('学习'), c = await go('知识'), d = await go('量化');
      return homeNotes && a.includes('抓取失败，还没有能显示的') && !a.includes('没有够格的') && b.includes('抓取失败，显示的是上次的') && c.includes('今天够格的只有 1 条') && d.includes('没有够格的');
    `);
    ok('C3 只看没看的：所有条数与讲解层序号一致', '', `
      await tap('只看没看的');
      const home = need('.domain .k-link').every(e => e.innerText.includes('没看')) && /今天没看 14 条/.test(text('.k-top')) && unread() === 14;
      need('.domain .k-link')[0].click(); await until(() => $$('.pill').length === 7);
      const inside = need('.pill', 7).every(e => /没看\\s*\\d+/.test(e.innerText)) && need('.group header', 2).every(e => /没看 \\d+ 条/.test(e.innerText));
      need('.group [data-id]')[0].click(); await until(reader);
      return home && inside && /没看的第 1 条，共 \\d+ 条/.test(text('dialog'));
    `);
    ok('下次抓：明年的日期带年份，坏值和已过的不写', 'never.next', `
      const line = () => text('.lead').match(/下次.*/)?.[0] || '';
      const put = async (at, want) => {
        await ctl({ next_at: at });
        dispatchEvent(new CustomEvent('live', { detail: 'radar' }));
        if (!await until(() => line() === want)) throw new Error(at + ' 写成「' + line() + '」，该是「' + want + '」');
      };
      // 1. 明年日期带年份
      await put('2027-01-05T08:30:00+01:00', '下次抓：2027年1月5日 8:30');
      // 2. 坏值与已过的不显示
      for (const bad of [null, '', 'soon', '2027-02-30T08:10:00+01:00', '2026-12-26T09:00:00+01:00', '2026-12-26T08:59:00+01:00']) {
        await put('2026-12-27T08:10:00+01:00', '下次抓：明天 8:10');
        await put(bad, '');
      }
      return true;
    `);
    // 拨页面自己的钟；「没重画」看封面还是不是原来那个元素，「没重读」看服务端记的次数
    const nextLine = `
      const line = () => text('.lead').match(/下次.*/)?.[0] || '';
      const clock = iso => { window.__shift += Date.parse(iso) - Date.now(); };
      const put = async (at, want) => {
        await ctl({ next_at: at });
        dispatchEvent(new CustomEvent('live', { detail: 'radar' }));
        if (!await until(() => line() === want)) throw new Error(at + ' 写成「' + line() + '」，该是「' + want + '」');
        await wait(200);
      };
    `;
    ok('下次抓：页面开着过了点，那行自己撤掉，不重读也不重画', 'never.next', `${nextLine}
      await put('2026-12-26T09:01:00+01:00', '下次抓：今天 9:01');
      const lead = $('.lead'), { reads } = await stat();
      clock('2026-12-26T09:00:50+01:00'); await wait(1300);
      if (line() !== '下次抓：今天 9:01') return '没到点就撤了';
      clock('2026-12-26T09:01:00+01:00');
      if (!await until(() => line() === '', 2500)) return '过了点还写着：' + line();
      await wait(300);
      return $('.lead') === lead && !lead.querySelector('.why') && (await stat()).reads === reads || '重画或重读了';
    `);
    ok('下次抓：过了点刷新拿到同样的数据，那行也马上撤', 'never.next', `${nextLine}
      await put('2026-12-26T09:01:00+01:00', '下次抓：今天 9:01');
      const n = (await stat()).reads;
      clock('2026-12-26T09:05:00+01:00');
      dispatchEvent(new CustomEvent('live', { detail: 'radar' }));
      for (let i = 0; i < 40 && line(); i++) await wait(10);
      return (await stat()).reads > n && line() === '' || '还写着：' + line();
    `);
    ok('下次抓：过了半夜，「明天」自己改成「今天」，不重读也不重画', 'never.next', `${nextLine}
      if (line() !== '下次抓：明天 8:10') return line();
      const lead = $('.lead'), { reads } = await stat();
      clock('2026-12-27T00:00:00+01:00');
      if (!await until(() => line() === '下次抓：今天 8:10', 2500)) return line();
      return $('.lead') === lead && (await stat()).reads === reads || '重画或重读了';
    `);
    for (const [w, hh] of [[1440, 900], [1280, 720], [1024, 768], [900, 800]]) sub(`右边线离屏边 20，和别的页一样，不横着滚：${w}`, async () => {
      await size(w, hh);
      for (const spec of ['', 'empty', 'never']) {
        await at(spec);
        const r = await run(`const b = need('.k-card, .lead').map(e => e.getBoundingClientRect()), d = document.documentElement; d.scrollLeft = 50;
          return { right: Math.max(...b.map(x => x.right)), bar: innerWidth - d.clientWidth, wide: d.scrollWidth - d.clientWidth, went: d.scrollLeft }`);
        notes.push(`右边线 ${w}×${hh} ${spec || '有内容'}：${r.right}，滚动条 ${r.bar}`);
        assert.ok(Math.abs(w - r.right - 20) <= .5 && r.wide <= 0 && r.went === 0, spec + JSON.stringify(r));
      }
    });

    // ===== 3. check-layer.test.mjs：讲解层细节 =====
    ok('A1/A3/A4/C1：提示不被层盖住、改回没看翻走再回仍没看、无底色盒子仅一条细线、按钮不连存两次', '', `
      await openLead(); await until(() => by('改回没看', 'dialog button'));
      const t = text('dialog');
      const c1 = t.includes('TypeScript') && t.includes('Agent') && t.includes('Harness') && /第 1 名/.test(t);
      // A4 关系最先看到且只有一根横线
      const h3s = need('dialog h3', 2);
      const sepN = [...need('dialog .text')[0].querySelectorAll('*')].filter(e => { const c = getComputedStyle(e); return e.getBoundingClientRect().width > 400 && (parseFloat(c.borderTopWidth) > 0 || parseFloat(c.borderBottomWidth) > 0); }).length;
      // A1 提示可见
      await tap('改回没看', 'dialog button');
      const s = () => $$('[role=status]').find(e => e.innerText.includes('改回没看了'));
      const a1 = await until(s);
      // A3 翻走再翻回来还是没看
      const id = nowId();
      need('.turn-b.after')[0].click(); await until(() => nowId() !== id);
      need('.turn-b.before')[0].click(); await until(() => nowId() === id);
      await wait(250);
      const a3 = !!by('标成看过', 'dialog button') && !by('改回没看', 'dialog button');
      // 存完焦点留按钮且滚动不跳 + 连点收藏只存一次
      const r = need('dialog .read')[0]; r.scrollTop = 260;
      await ctl({ delay: 250 });
      const s0 = (await stat()).saves;
      const sb = by('收进选题库', 'dialog button'); sb.focus(); sb.click(); sb.click();
      await until(() => !!by('已收进选题库', 'dialog button'));
      await wait(350);
      const s1 = (await stat()).saves;
      const stay = document.activeElement === by('已收进选题库', 'dialog button') && $('dialog .read').scrollTop === 260 && s1 - s0 === 1;
      return c1 && h3s[0].innerText === '和我有什么关系' && sepN === 1 && a1 && a3 && stay;
    `);

    // 逐帧记「关上」在哪、那一帧是不是还在读。入场上滑 12px 是有意留的，这里按减少动效量；平常动效在 home_real.test.mjs 里用真鼠标查
    const FRAMES = `(() => { const log = window.__frames = []; (function f() {
      const d = document.querySelector('#app .pg-radar dialog.reader[open]'), b = d?.querySelector('[data-act=close]')?.getBoundingClientRect();
      if (b) log.push([b.left, b.top, !!d.querySelector('.k-load')]);
      requestAnimationFrame(f);
    })(); })()`;
    const frames = async (spec, id, code) => {
      const { identifier } = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: FRAMES });
      try {
        await at(spec, `#/radar/${id}`);
        const all = await run(`${code}; return window.__frames`);
        const wait = all.filter(f => f[2]).length;
        assert.ok(wait > 2 && all.length - wait > 2, `在读 ${wait} 帧，共 ${all.length} 帧，没量到`);
        return all;
      } finally { await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier }); }
    };
    const DEEP_READ = `if (!await until(() => $('dialog .steps'))) throw new Error('深拆没出来'); await wait(500)`;
    for (const [w, h] of [[1440, 900], [390, 844]]) for (const [slow, spec] of [['列表慢', 'slowlist'], ['单条慢', 'slowitem']]) for (const [what, old] of [['在列表里', false], ['不在列表里', true]]) {
      sub(`从第一帧到读完「关上」不挪：${w}×${h}，${slow}，${what}`, async () => {
        await size(w, h);
        const past = makeState().days.get(dayBefore(TODAY, 1)).domains.flatMap(d => d.items).find(o => o.has_deep_dive);
        const all = await frames(spec, old ? past.id : 'gh:tidepool/harness', DEEP_READ);
        const far = Math.max(...all.map(f => Math.max(Math.abs(f[0] - all[0][0]), Math.abs(f[1] - all[0][1]))));
        assert.ok(far <= 1, `「关上」挪了 ${far}px：第一帧 ${all[0].slice(0, 2)}，最后 ${all.at(-1).slice(0, 2)}`);
      });
    }
    sub('内容很短的条目：读完卡变小一次，后台刷新也不再来回跳', async () => {
      const all = await frames('slowitem', 'gh:hillside/plain', `await until(() => text('dialog').includes('hillside/plain')); await wait(200); dispatchEvent(new CustomEvent('live', { detail: 'radar' })); await wait(1200)`);
      const tops = all.map(f => f[1]).filter((y, i, a) => !i || Math.abs(y - a[i - 1]) > 1);
      assert.equal(tops.length, 2, `「关上」的高度依次是 ${tops}`);
    });

    // ===== 4. check-nav.test.mjs：进退、连点两下、后台刷新、深链 =====
    sub('连点两下 打开/关闭/进领域/回总览/换天 都不退错页', async () => {
      // 打开
      await fromWeek('');
      await mouse(`$('.lead[data-id]')`, 2, 60, 16);
      await sleep(400);
      assert.equal(await run(`if (!here() || !reader()) return '没开着'; history.back(); return until(() => !reader() && here())`), true);
      // 关闭
      await fromWeek('');
      await run(`scrollTo(0, 48); await openLead(); await wait(150)`);
      await mouse(`$('.sheet-h [data-act=close]')`, 2, 60);
      assert.equal(await run(`return until(() => here() && !reader() && !!$('.lead'))`), true);
      // 进领域 & 回总览
      await fromWeek('');
      await mouse(`$$('.domain .k-link')[0]`, 2, 60);
      await sleep(400);
      assert.equal(await run(`return here() && $$('.pill').length === 7 && !reader()`), true);
      await mouse(`by('回总览')`, 2, 60);
      assert.equal(await run(`return until(() => here() && !!$('.lead') && !$('.pill'))`), true);
      // 换天（丁 1：until 里不调用会抛异常的 need）
      await fromWeek('');
      await mouse(`$$('.day')[4]`, 2, 60);
      await sleep(400);
      assert.equal(await run(`if (!await until(() => here() && $$('.day')[4]?.getAttribute('aria-current') === 'page')) return '没换天'; history.back(); return until(() => here() && $$('.day')[6]?.getAttribute('aria-current') === 'page')`), true);
    });
    ok('C1 后台刷新不打断正在读、别的页刷新不理、刷新失败旧内容还在', '', `
      await openLead(); await until(() => $('dialog .steps'));
      const r = need('dialog .read')[0]; r.scrollTop = 300;
      const d0 = reader(), f0 = document.activeElement;
      await ctl({ patchItem: { id: 'gh:pocketrun/agents', patch: { one_liner: '后台刚换上的一句' } } });
      const n0 = (await stat()).reads;
      dispatchEvent(new CustomEvent('live', { detail: 'gym' })); await wait(250);
      const ignored = (await stat()).reads === n0;
      dispatchEvent(new CustomEvent('live', { detail: 'radar' }));
      const got = await until(() => [...R.querySelectorAll('.main .t')].some(e => e.textContent.includes('后台刚换上')));
      const still = reader() === d0 && $('dialog .read').scrollTop === 300 && document.activeElement === f0;
      await tap('关上', 'dialog button');
      const leadId = $('.lead').dataset.id;
      await ctl({ badDomains: true });
      dispatchEvent(new CustomEvent('live', { detail: 'radar' })); await wait(300);
      return ignored && got && still && $('.lead')?.dataset.id === leadId && !$('.k-state.error');
    `);
    ok('C1 #/radar/<id> 直链（含非列表条目与带空格标题）能开能关', '', `
      const ok1 = await until(() => text('dialog').includes('hillside/plain') && !/null|undefined|NaN/.test(text('dialog')) && !!by('打开原仓库', 'dialog a'));
      await tap('关上', 'dialog button');
      return ok1 && await until(() => !reader() && here());
    `, '#/radar/gh:hillside/plain');

    // ===== 返工专项断言：甲 2/3/7、乙 2/3/4、丙、丁 4/6/7、戊 =====
    sub('甲 2：四处断网一律写中文且说明是什么没读到，不出现英文 Failed to fetch / TypeError', async () => {
      // 1. domains 断网
      await at('');
      await run(`
        const real = window.fetch.bind(window);
        window.fetch = (u, o) => {
          if (String(u).startsWith('/api/radar/')) return Promise.reject(new TypeError('Failed to fetch'));
          return real(u, o);
        };
      `);
      // 刷新 domains 断网
      await run(`dispatchEvent(new CustomEvent('live', { detail: 'radar' }))`);
      assert.equal(await run(`return until(() => !!$('.trouble.refresh-err'))`), true);
      const tRefresh = await run(`return text('.trouble.refresh-err')`);
      assert.match(tRefresh, /刷新没读到|前沿没读到/);
      assert.doesNotMatch(tRefresh, /Failed to fetch|TypeError/i);
      // 切天触发全页 domains 断网 + days 断网
      await run(`$$('.day')[5].click()`);
      assert.equal(await run(`return until(() => !!$('.k-state.error'))`), true);
      const tErr = await run(`return text('.k-state.error')`);
      assert.match(tErr, /前沿没读到/);
      assert.doesNotMatch(tErr, /Failed to fetch|TypeError/i);
      // 恢复后测试 item 断网和 patch 断网
      await at('');
      await run(`
        const real = window.fetch.bind(window);
        window.fetch = (u, o) => {
          if (String(u).includes('/api/radar/items/')) return Promise.reject(new TypeError('Failed to fetch'));
          return real(u, o);
        };
        await openLead();
      `);
      assert.equal(await run(`return until(() => /深拆没读到/.test(text('dialog')))`), true);
      assert.doesNotMatch(await run(`return text('dialog')`), /Failed to fetch|TypeError/i);
      await run(`await tap('标成看过', 'dialog button')`);
      assert.equal(await run(`return until(() => /没存上/.test(text('dialog [role=status]')))`), true);
      assert.doesNotMatch(await run(`return text('dialog [role=status]')`), /Failed to fetch|TypeError/i);
      // days 断网单独查
      await at('');
      await run(`
        const real = window.fetch.bind(window);
        window.fetch = (u, o) => String(u).includes('/api/radar/days') ? Promise.reject(new TypeError('Failed to fetch')) : real(u, o);
        dispatchEvent(new CustomEvent('live', { detail: 'radar' }));
      `);
      assert.equal(await run(`return until(() => !!$('.trouble.days-err'))`), true);
      const tDays = await run(`return text('.trouble.days-err')`);
      assert.match(tDays, /日期没读到/);
      assert.doesNotMatch(tDays, /Failed to fetch|TypeError/i);
    });

    ok('甲 3：首抓全失败写「这次没抓到」，不写「还没抓过」并列明原因', 'allfail', `
      const t = text('.main');
      return t.includes('这次没抓到') && !t.includes('还没抓过') && t.includes('抓取失败，还没有能显示的');
    `);
    ok('甲 3 & 丁 6：没配来源（无日期和有日期）都写出每个领域原因，单领域页不写「没有够格的」', 'nosrc', `
      const t = text('.main');
      const ok1 = t.includes('来源还没配好') && !t.includes('还没抓过') && t.includes('配置 radar_domains 写得不对') && t.includes('这个领域还没配来源');
      location.hash = '#/radar?d=ai_product';
      await until(() => !!$('.inside'));
      const d1 = text('.inside');
      return ok1 && d1.includes('配置 radar_domains 写得不对') && !d1.includes('没有够格的');
    `);
    ok('甲 3：有日期但都没配来源，也要把原因写出来', 'nosrcday', `
      const t = text('.main');
      return !t.includes('今天没有新的') && t.includes('来源还没配好') && t.includes('X 账号文件没有或读不了') && t.includes('这个领域还没配来源');
    `);

    ok('甲 7：第一天整区没有前一天名次时不挂「新来的」', 'firstday', `
      location.hash = '#/radar?d=ai_product';
      await until(() => !!$('.inside'));
      const noInDomain = !text('.inside').includes('新来的');
      need('.group [data-id]')[0].click();
      await until(reader);
      const noInReader = !text('dialog').includes('新来的');
      return noInDomain && noInReader;
    `);
    ok('甲 7：热度缺失/null/0/负数渲染干净，无 NaN/null/+-', 'metrics', `
      const t = text('.main');
      return !/NaN|undefined|null|\\+-/.test(t) && t.includes('0 星') && t.includes('−5 星');
    `);
    ok('甲 7：所有字段 XSS 标签只当纯文字，不执行不生成元素', '', `
      const evil = '<img src=x onerror="window.__xssAll=1"><script>window.__xssAll=1<\\/script>';
      await ctl({ patchItem: { id: 'x:robo_daily/1', patch: { one_liner: evil, title: evil, desc: evil, pick_reason: evil, author_name: evil, handle: evil } } });
      dispatchEvent(new CustomEvent('live', { detail: 'radar' }));
      await until(() => text('.main').includes('<img src=x'));
      $('[data-id="x:robo_daily/1"]').click();
      await until(reader);
      const dlg = text('dialog');
      return window.__xssAll === undefined && !R.querySelector('img[onerror], script') && dlg.includes('<img src=x');
    `);
    ok('甲 7：总览讲解层上一条/下一条按页面视觉顺序走完 20 条，不重不漏', '', `
      const want = [
        $('.lead').dataset.id,
        ...$$('.domain').flatMap(d => [...d.querySelectorAll('[data-id]')].map(e => e.dataset.id)),
      ];
      await openLead();
      const seen = [nowId()];
      while (!$('dialog .turn-b.after').disabled) {
        const prev = nowId();
        $('dialog .turn-b.after').click();
        await until(() => nowId() !== prev);
        seen.push(nowId());
        if (seen.length > 30) throw new Error('翻页死循环');
      }
      return seen.length === 20 && new Set(seen).size === 20 && seen.join() === want.join();
    `);

    ok('乙 2：英文简介且有中文 pick_reason 时，X 卡写 pick_reason、GitHub 不摆英文第二段，英文原话只在讲解层原帖', '', `
      // 进入知识管理领域页看 x:quiet_shelf/1（英文 desc + 中文 pick_reason）
      location.hash = '#/radar?d=pkm';
      await until(() => !!$('.inside'));
      const xCard = $('[data-id="x:quiet_shelf/1"]');
      const xCardOk = xCard.innerText.includes('你的稍后再看也在变长') && !xCard.innerText.includes('I cleared 3,100');
      xCard.click(); await until(reader);
      const xReaderOk = text('dialog .origin').includes('I cleared 3,100');
      await tap('关上', 'dialog button');
      // 进入工程领域页看 gh:deskmate/remote（英文 desc + 中文 pick_reason）：不摆英文 .mine
      location.hash = '#/radar?d=workbench';
      await until(() => !!$('[data-id="gh:deskmate/remote"]'));
      const gCard = $('[data-id="gh:deskmate/remote"]');
      const gCardOk = gCard.innerText.includes('长活开着的时候') && !gCard.innerText.includes('Pair desktop coding') && !gCard.querySelector('.mine');
      return xCardOk && xReaderOk && gCardOk;
    `);

    sub('乙 3：讲解层方图封面在桌面与手机都限高（约 <= 1/3 屏高）并居中，横图不动', async () => {
      for (const [w, h] of [[1440, 900], [390, 844]]) {
        await size(w, h);
        await at('', '#/radar?open=gh:stickplay/motion');
        await sleep(200);
        const sq = await run(`
          const band = $('dialog .band'), art = $('dialog .band .art'), read = $('dialog .read');
          const br = art.getBoundingClientRect(), rr = read.getBoundingClientRect();
          const cxDiff = Math.abs((br.left + br.right) / 2 - (rr.left + rr.right) / 2);
          return { h: Math.round(br.height), max: Math.round(innerHeight * 0.36), cxDiff: Math.round(cxDiff), compact: band.classList.contains('compact') };
        `);
        assert.ok(sq.compact && sq.h <= sq.max && sq.cxDiff <= 8, `${w}×${h} 方图：${JSON.stringify(sq)}`);
      }
      // 横图保持不动（无 compact）
      await size(1440, 900);
      await at('', '#/radar?open=gh:tidepool/harness');
      await sleep(200);
      assert.equal(await run(`return !$('dialog .band').classList.contains('compact')`), true);
    });

    ok('乙 4：封面领域标签字号与样页一致（12px）', '', `
      return parseFloat(getComputedStyle($('.lead .field')).fontSize) === 12;
    `);

    ok('丁 4：讲解层块公式类名 .nt-math.blk 对上且居中显示成公式样式', 'math', `
      await openLead();
      await until(() => !!$('dialog .nt-math.blk'));
      const blk = $('dialog .nt-math.blk');
      const cs = getComputedStyle(blk);
      return blk.textContent.includes('Sharpe') && !blk.textContent.includes('$$') && cs.display === 'block' && cs.textAlign === 'center';
    `);

    sub('丁 7：离开 #/radar 后 popstate 监听已移除，不再响应雷达历史状态', async () => {
      await at('');
      await run(`location.hash = '#/week'`);
      await run(`await until(() => !document.querySelector('#app .pg-radar'))`);
      await run(`dispatchEvent(new PopStateEvent('popstate', { state: { radar: { day: null, domain: null, open: 'gh:tidepool/harness' } } }))`);
      await sleep(200);
      assert.equal(await run(`return !document.querySelector('dialog.reader') && location.hash === '#/week'`), true);
    });

    ok('戊 1：「全部」、页签、日期都是真 <a> 链接，带正确 href 且修饰键点击不拦截', '', `
      const allLink = need('.domain a.k-link[href^="#/radar?d="]')[0];
      const dayLink = need('a.day[href^="#/radar"]')[5];
      const modEvt = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
      const origPrevent = modEvt.preventDefault.bind(modEvt);
      let prevented = false;
      modEvt.preventDefault = () => { prevented = true; origPrevent(); };
      allLink.dispatchEvent(modEvt);
      allLink.click();
      await until(() => $$('a.pill[href^="#/radar?d="]').length === 7);
      const pillOk = $('a.pill[aria-current=page]')?.getAttribute('href') === location.hash;
      return !prevented && dayLink.getAttribute('href').includes('day=') && pillOk;
    `);

    ok('戊 2：实时刷新重读正开着的那条，内容变了才更新且滚动与焦点不动', '', `
      await openLead();
      await until(() => $('dialog .steps') && by('改回没看', 'dialog button')); // 等「看过」存完，存完那排按钮会重画一次
      const rd = $('dialog .read');
      rd.scrollTop = 220;
      const btn = by('收进选题库', 'dialog button');
      btn.focus();
      // 1. 内容没变时刷新：滚动和焦点不动
      dispatchEvent(new CustomEvent('live', { detail: 'radar' }));
      await wait(250);
      const kept1 = rd.scrollTop === 220 && document.activeElement === btn;
      // 2. 深拆内容变了再刷新：界面更新为新内容，同时滚动和焦点不动
      await ctl({
        patchLead: {
          deep_dive: {
            tldr: '刷新后的新总结内容',
            sections: [
              { key: 'pain', title: '它解决什么麻烦', md: '刷新后更新了一段足够长的说明文字，确保阅读层滚动条位置依然保持在 220 像素不被截断。'.repeat(12) },
              { key: 'value', title: '对你有什么用', md: '继续保持足够的正文高度以便核验滚动位置不变。'.repeat(12) },
            ],
            how_steps: [],
            terms: [],
            links: [],
          },
        },
      });
      dispatchEvent(new CustomEvent('live', { detail: 'radar' }));
      const updated = await until(() => text('dialog').includes('刷新后的新总结内容'));
      const kept2 = Math.abs($('dialog .read').scrollTop - 220) <= 2 && document.activeElement?.dataset?.act === 'save';
      return kept1 && updated && kept2;
    `);

    // ===== 第 2 轮返工 =====
    const LIVE = `dispatchEvent(new CustomEvent('live', { detail: 'radar' }))`;
    ok('读失败后后台刷新又没读到：仍写没读到，「再试一次」还在，也还能用', 'noitem', `
      await openLead();
      await until(() => /深拆没读到/.test(text('dialog')));
      for (let n = 0; n < 2; n++) { ${LIVE}; await wait(500); }
      const t = text('dialog .deep');
      const still = /深拆没读到/.test(t) && !/正在读/.test(t) && !!by('再试一次', 'dialog button') && !!by('标成看过', 'dialog button');
      await ctl({ failItem: false });
      await tap('再试一次', 'dialog button');
      return still && await until(() => !!$('dialog .steps') && !!by('改回没看', 'dialog button'));
    `);
    ok('读失败后靠后台刷新读出来的：正文出来，也标看过，没看条数少一条', 'noitem', `
      const n0 = unread();
      await openLead();
      await until(() => /深拆没读到/.test(text('dialog')));
      const kept = unread() === n0;
      await ctl({ failItem: false });
      ${LIVE};
      const shown = await until(() => !!$('dialog .steps') && !!by('改回没看', 'dialog button'));
      await until(() => +document.querySelector('.days .left').textContent.match(/(\\d+)/)[1] === n0 - 1);
      return kept && shown && +document.querySelector('.days .left').textContent.match(/(\\d+)/)[1] === n0 - 1;
    `);
    ok('已经显示正文时后台刷新没读到：正文、滚动、选中的字都不动', '', `
      await openLead();
      await until(() => $('dialog .steps') && by('改回没看', 'dialog button'));
      const el = $('dialog .steps'), rd = $('dialog .read');
      rd.scrollTop = 200; getSelection().selectAllChildren($('dialog .deep p'));
      const picked = String(getSelection());
      await ctl({ failItem: true });
      ${LIVE}; await wait(500);
      return el.isConnected && rd.isConnected && rd.scrollTop === 200 && picked.length > 5 && String(getSelection()) === picked && !/没读到|正在读/.test(text('dialog'));
    `);
    for (const [name, open, pick, focus] of [
      ['有深拆的', 'await openLead(); await until(() => $("dialog .steps") && by("改回没看", "dialog button"));', 'dialog .deep p', 'dialog .deep pre'],
      ['没深拆的', '$(\'[data-id="gh:pocketrun/agents"]\').click(); await until(() => reader() && by("改回没看", "dialog button"));', 'dialog .deep p', ''],
      ['没深拆的（原文）', '$(\'[data-id="gh:pocketrun/agents"]\').click(); await until(() => reader() && by("改回没看", "dialog button"));', 'dialog .origin p', ''],
    ]) ok(`内容没变时后台刷新不重画正文，选中的字和焦点第 1 次就不丢：${name}`, '', `
      ${open}
      const at = ${focus ? `need('${focus}')[0]` : 'document.activeElement'};
      at.focus();
      getSelection().selectAllChildren($('${pick}'));
      const picked = String(getSelection());
      for (let n = 0; n < 3; n++) {
        const r0 = (await stat()).reads;
        ${LIVE};
        for (let i = 0; i < 40 && (await stat()).reads === r0; i++) await wait(25);
        await wait(300);
        if (String(getSelection()) !== picked) throw new Error('第 ' + (n + 1) + ' 次刷新丢了选中的字');
        if (document.activeElement !== at) throw new Error('第 ' + (n + 1) + ' 次刷新丢了焦点');
      }
      return picked.length > 5;
    `);

    // ===== 第 3 轮小修：讲解层每种状态都有出口 =====
    ok('列表里写着有深拆、单条接口回 404：写没有这一条，不停在「正在读」', '', `
      await ctl({ goneItem: true });
      await openLead();
      const said = await until(() => /没有这一条，可能已经清掉了/.test(text('dialog .deep')));
      return said && !/正在读/.test(text('dialog')) || text('dialog .deep');
    `);
    const NEW_DEEP = `{ tldr: '刚做好的深拆', sections: [], how_steps: [], terms: [], links: [] }`;
    for (const [name, before] of [['点开后还没重读过', ''], ['点开后已经重读过一次', `${LIVE}; await wait(400);`]]) {
      ok(`开着时深拆做好了、但没读到：写没读到，「再试一次」能读出来（${name}）`, '', `
        $('[data-id="gh:pocketrun/agents"]').click();
        await until(() => reader() && by('改回没看', 'dialog button'));
        ${before}
        await ctl({ failItem: true, patchItem: { id: 'gh:pocketrun/agents', patch: { has_deep_dive: true, deep_dive: ${NEW_DEEP} } } });
        ${LIVE};
        if (!await until(() => /深拆没读到/.test(text('dialog .deep')) && !!by('再试一次', 'dialog button'), 2500)) return '没露出来：' + text('dialog .deep');
        await ctl({ failItem: false });
        await tap('再试一次', 'dialog button');
        return await until(() => text('dialog .deep').includes('刚做好的深拆')) || text('dialog .deep');
      `);
    }
    ok('开着时深拆做好了、单条却回 404：写没有这一条', '', `
      $('[data-id="gh:pocketrun/agents"]').click();
      await until(() => reader() && by('改回没看', 'dialog button'));
      await ctl({ goneItem: true, patchItem: { id: 'gh:pocketrun/agents', patch: { has_deep_dive: true, deep_dive: ${NEW_DEEP} } } });
      ${LIVE};
      return await until(() => /没有这一条/.test(text('dialog .deep')), 2500) || text('dialog .deep');
    `);
    ok('正在读深拆时这条从列表里撤了、又没读到：写没读到，「再试一次」能读出来', '', `
      const item = await (await fetch('/api/radar/items/' + $('.lead[data-id]').dataset.id)).json(), g = hold(READS);
      await openLead();
      if (!await until(() => g.open === 1 && /正在读深拆/.test(text('dialog .deep')))) return '没扣住：' + text('dialog');
      await ctl({ allNote: '今天没有够格的', drop: true });
      ${LIVE};
      if (!await until(() => text('.lead').includes('今天没有新的') && !$('dialog .sheet-h').firstElementChild.textContent)) return '列表没撤：' + text('.lead');
      g.free('fail');
      if (!await until(() => /这一条没读到/.test(text('dialog')) && !!by('再试一次', 'dialog button'))) return '没写没读到：' + text('dialog');
      if (/正在读/.test(text('dialog')) || $('dialog [data-act=save], dialog [data-act=read]')) return '还在读或者留着失效的按钮：' + text('dialog');
      await tap('再试一次', 'dialog button');
      if (!await until(() => g.open === 1 && /正在读这一条/.test(text('dialog')))) return '点了没去读：' + text('dialog');
      g.free(item);
      return await until(() => !!$('dialog .steps') && !!$('dialog [data-act=save]')) && !/没读到|正在读/.test(text('dialog')) || text('dialog');
    `);
    ok('一边没抓全、一条都没有：那边写没抓全，另一边照写没有够格的；有条目时照常显示', '', `
      const note = 'GitHub 这次没抓全，用上次的补了';
      await ctl({ allNote: note });
      ${LIVE};
      const usual = await until(() => text('.domain .note').includes(note)) && !!$('.lead[data-id]') && !text('.main').includes('没抓到');
      await ctl({ allNote: note + '；今天没有够格的', drop: true });
      ${LIVE};
      const top = await until(() => text('.lead').includes('今天没有新的') && text('.zero').includes(note));
      location.hash = '#/radar?d=ai_product';
      await until(() => !!$('.inside'));
      const g = text('.group.github'), x = text('.group.x');
      return usual && top && g.includes('GitHub 这次没抓全') && !g.includes('没有够格的') && x.includes('X 今天没有够格的') || JSON.stringify([usual, top, g, x]);
    `);
    ok('标「看过」后接连多推几次：不再写库，刚点的状态不跳回，焦点不动，页面不重画', '', `
      $('[data-id="gh:pocketrun/agents"]').click();
      await until(() => reader() && by('改回没看', 'dialog button'));
      await tap('改回没看', 'dialog button');
      if (!await until(() => !!by('标成看过', 'dialog button'))) return '没改回';
      await wait(200);
      const { saves } = await stat(), btn = document.activeElement, n = unread(), lead = R.querySelector('.lead');
      for (let i = 0; i < 4; i++) {
        ${LIVE};
        for (let k = 0; k < 12; k++) { await wait(25); if (!by('标成看过', 'dialog button') || unread() !== n) return '跳回去了'; }
      }
      return (await stat()).saves === saves && document.activeElement === btn && R.querySelector('.lead') === lead || '多写了库、丢了焦点或重画了';
    `);

    // 后端原句见 src/workbench/radar.py 的 load_domain_sources、get_domains
    const X_LOST = 'X 账号文件没有或读不了，这个领域没有 X 来源';
    ok('X 坏了、GitHub 正常但今天没有够格的：不写「来源还没配好」，领域页各边写各边的原因', '', `
      await ctl({ allNote: '${X_LOST}；今天没有够格的', drop: true });
      ${LIVE};
      await until(() => text('.lead').includes('今天没有新的') || text('.lead').includes('来源还没配好'));
      const t = text('.main'), top = text('.lead');
      location.hash = '#/radar?d=ai_product';
      await until(() => !!$('.inside'));
      const g = text('.group.github'), x = text('.group.x');
      return top.includes('今天没有新的') && !t.includes('来源还没配好') && t.includes('${X_LOST}')
        && g.includes('GitHub 今天没有够格的') && !g.includes('X 账号') && x.includes('${X_LOST}') && !x.includes('没有够格的');
    `);
    ok('「X 账号文件里没有「…」的账号列表」认得出：没抓过时把原因列出来，全是它又没别的来源时才写没配好', 'never', `
      const note = 'X 账号文件里没有「编的一组」的账号列表';
      await ctl({ allNote: note + '；还没抓过' });
      ${LIVE};
      const never = await until(() => text('.lead').includes('还没抓过') && text('.zero').includes(note));
      await ctl({ allNote: note });
      ${LIVE};
      return never && await until(() => text('.lead').includes('来源还没配好') && text('.zero').includes(note));
    `);

    sub('公式：正文里有才去取公式库，块公式和行内公式都画出来，不套输入框的样子', async () => {
      tab().cdnUp = true;
      await at('');
      assert.equal(await run(`await openLead(); return until(() => !!$('dialog .steps'))`), true);
      await sleep(200);
      assert.deepEqual(tab().cdn, [], '没有公式就不去取');
      await at('math');
      assert.equal(await run(`await openLead(); return until(() => $$('dialog .nt-math.done .katex').length === 2)`), true);
      assert.deepEqual(await run(`const m = need('dialog .nt-math', 2), t = getComputedStyle(m[1].querySelector('.text'));
        return [m.map(e => /画好了/.test(e.textContent) && !/\\\\/.test(e.textContent)), m[1].matches('.blk'), getComputedStyle(m[1]).textAlign, t.borderTopWidth, t.paddingTop, t.minHeight, t.maxWidth, getComputedStyle(m[0]).fontStyle]`),
      [[true, true], true, 'center', '0px', '0px', '0px', 'none', 'normal']);
    });
    sub('公式：没网时留原文，不报错、不空白', async () => {
      await at('math');
      assert.equal(await run(`await openLead(); return until(() => !!$('dialog .nt-math.blk'))`), true);
      for (let i = 0; i < 80 && !tab().cdn.some(u => u.endsWith('katex.mjs')); i++) await sleep(25);
      assert.ok(tab().cdn.some(u => u.endsWith('katex.mjs')), '真的去取过');
      await sleep(200);
      assert.deepEqual(await run(`return need('dialog .nt-math', 2).map(e => e.textContent)`), ['\\alpha + \\beta', '\\text{Sharpe} = \\frac{R_p - R_f}{\\sigma_p}']);
    });

    // 头条没有封面：量真截图。沿四边一圈，底色处处一样；画着涨势时避开曲线：电脑上量顶边和左边，手机上曲线在上半、横贯左右，量顶边和底边
    const leadInk = async (whole, phone) => {
      await run(`const s = document.createElement('style'); s.textContent = '.pg-radar .lead * { color: transparent !important; } .pg-radar .lead :is(.field, .zh-miss, .from i) { background: none !important; }'; document.head.append(s); await wait(100)`);
      const box = await run(`const b = $('.lead').getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), width: Math.floor(b.width), height: Math.floor(b.height) }`);
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 1 } });
      return run(`const img = new Image(); img.src = 'data:image/png;base64,${data}'; await img.decode();
        const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
        const W = c.width, H = c.height, at = (x, y) => [...g.getImageData(x, y, 1, 1).data].slice(0, 3), ring = [];
        for (let x = 30; x < W - 30; x += 3) { ring.push(at(x, 5)); if (${whole || phone}) ring.push(at(x, H - 6)); }
        if (${whole || !phone}) for (let y = 30; y < H - 30; y += 3) { ring.push(at(5, y)); if (${whole}) ring.push(at(W - 6, y)); }
        const spread = Math.max(...[0, 1, 2].map(k => Math.max(...ring.map(p => p[k])) - Math.min(...ring.map(p => p[k]))));
        const most = (x0, x1) => { const n = new Map(); for (let y = 0; y < H; y += 4) for (let x = x0; x < x1; x += 4) { const k = at(x, y).join(); n.set(k, (n.get(k) || 0) + 1); } return [...n].sort((a, b) => b[1] - a[1])[0][0]; };
        return { spread, left: most(0, W >> 1), right: most(W >> 1, W) }`);
    };
    for (const [w, h] of [[1440, 900], [390, 844]]) for (const [name, spec, whole] of [['只有头像', 'face', true], ['什么图都没有，画涨势', 'nocover', false], ['什么图都没有，也画不成曲线', 'nocover.spark1', true]])
      sub(`头条没有封面时整张卡一块底色，左右没有接缝：${name} ${w}×${h}`, async () => {
        await size(w, h);
        await at(spec);
        await sleep(200);
        if (spec === 'face') {
          const [side, up] = await run(`const l = $('.lead').getBoundingClientRect(), i = need('.lead .art.face img')[0].getBoundingClientRect(), t = $('.lead .t').getBoundingClientRect(); return [i.left > t.right && i.right < l.right, i.bottom <= t.top && i.top > l.top]`);
          assert.equal(w > 1000 ? side : up, true, '头像放右边，手机放上面');
        }
        const ink = await leadInk(whole, w <= 1000);
        assert.ok(ink.spread <= 2, `底色差了 ${ink.spread}`);
        if (whole) assert.equal(ink.right, ink.left, '右半和左半底色相同');
      });

    for (const [name, spec] of [['首抓全失败', 'allfail'], ['没配来源', 'nosrc']]) for (const [w, h] of [[390, 844], [375, 667]])
      sub(`手机上${name}：每个领域各占一行 ${w}`, async () => {
        await size(w, h);
        await at(spec);
        assert.deepEqual(await run(`const r = need('.zero > span', 7).map(e => e.getBoundingClientRect()); return r.slice(1).filter((b, i) => b.top < r[i].bottom - 1).length`), 0, '两个挤在一行');
      });

    // ===== 5. check-look.test.mjs & done_when #6：6 尺寸版面、首屏无半张卡、触控>=44、字>=11 =====
    for (const [w, h] of SIX) sub(`版面与首屏（done_when #6）：${w}×${h}`, async () => {
      await size(w, h);
      const bad = [];
      for (const [spec, hash] of [['', '#/radar'], ['long', '#/radar'], ['empty', '#/radar'], ['never.next', '#/radar'], ['', '#/radar?d=ui_design'], ['', '#/radar?open=gh:tidepool/harness'],
        ['face', '#/radar'], ['nocover', '#/radar'], ['nocover.spark1', '#/radar'], ['allfail', '#/radar'], ['nosrc', '#/radar'], ['math', '#/radar?open=gh:tidepool/harness']]) {
        await at(spec, hash);
        await sleep(180);
        const errs = await run(`return (() => {
          const out = [];
          if (document.documentElement.scrollWidth > innerWidth + 1) out.push('横向溢出 ' + (document.documentElement.scrollWidth - innerWidth) + 'px');
          const scope = reader() || R;
          for (const x of crossed(scope)) out.push('叠字 ' + x);
          // 切字：字伸到藏住溢出的框外面。能滚的框和写了省略号的（单行、限行数）不算
          for (const l of lines(scope)) for (let e = l.e; e && e !== scope.parentElement; e = e.parentElement) {
            const s = getComputedStyle(e), b = e.getBoundingClientRect();
            if (/auto|scroll/.test(s.overflowX + s.overflowY) || s.textOverflow === 'ellipsis' || s.webkitLineClamp !== 'none') break;
            if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
            if (l.r > b.right + 1 || l.x < b.left - 1 || l.b > b.bottom + 1 || l.y < b.top - 1) { out.push('切字 ' + l.t.slice(0, 14) + ' 在 ' + e.className); break; }
          }
          // 字体不小于 11px
          for (const l of lines(scope)) {
            const fs = parseFloat(getComputedStyle(l.e).fontSize);
            if (fs < 10.9) out.push('字小于11px(' + fs + '):' + l.t.slice(0, 10));
          }
          // 手机可点不小于 44px
          if (innerWidth <= 820) {
            for (const b of [...scope.querySelectorAll('button, a[href], [role=switch]')].filter(see)) {
              const r = b.getBoundingClientRect();
              if (r.width < 43.5 || r.height < 43.5) out.push('触控过小 ' + Math.round(r.width) + 'x' + Math.round(r.height) + ' ' + (b.getAttribute('aria-label') || b.innerText).slice(0, 12));
            }
          }
          // 第一屏没有被切成半张的卡（仅查总览平常和长文态）
          if (!reader() && $('.wall') && !$('.blank')) {
            const low = innerWidth <= 820 ? innerHeight - 64 : innerHeight;
            for (const card of [...R.querySelectorAll('.wall > :is(.lead, .k-card)')].filter(see)) {
              const r = card.getBoundingClientRect();
              if (r.top < low - 4 && r.bottom > low + 4) out.push('首屏半张卡 ' + card.className + ' top=' + Math.round(r.top) + ' bot=' + Math.round(r.bottom) + ' fold=' + low);
            }
          }
          return out;
        })()`);
        for (const e of errs) bad.push(`${spec || hash}：${e}`);
      }
      assert.deepEqual(bad, []);
    });

    sub('封面渐变不盖图里的字、图整张在框内、柱子贴底、阅读层图按原比例', async () => {
      for (const [w, h] of [[1440, 900], [1280, 720], [390, 844]]) {
        await size(w, h);
        await at('', '#/radar');
        await sleep(200);
        const errs = await run(`return (() => {
          const out = [];
          const L = $('.lead'), l = L.getBoundingClientRect(), i = $('.lead .art img'), b = i.getBoundingClientRect();
          if (b.bottom > l.bottom + 1 || b.top < l.top - 1 || b.right > l.right + 1 || b.left < l.left - 1) out.push('封面图超出封面');
          if (innerWidth > 1000) {
            const m = getComputedStyle(i).maskImage, fade = Math.max(0, ...[...m.matchAll(/90deg.*?([\\d.]+)px/g)].map(x => +x[1]));
            if (fade > b.width * 0.05 + 1) out.push('渐变盖住5%起内容 fade=' + fade);
          }
          const p = $('.lead .pulse').getBoundingClientRect();
          if (p.bottom > l.bottom - 14) out.push('封面字贴底');
          for (const bar of need('.day .bar', 7)) {
            const br = bar.getBoundingClientRect(), ch = bar.lastElementChild.getBoundingClientRect();
            if (br.height < 24) out.push('柱子太矮');
            if (br.bottom - ch.bottom > 1) out.push('柱子悬空');
          }
          return out;
        })()`);
        assert.deepEqual(errs, [], `${w}×${h}`);
      }
      // 阅读层图框就是图的比例
      await size(1440, 900);
      await at('', '#/radar?open=gh:tidepool/harness');
      const [w, h, iw, ih] = await run(`const img = () => $('dialog .art img'); await until(() => img()?.complete && img().naturalWidth); await wait(100); const i = img(), b = $('dialog .art')?.getBoundingClientRect(); return [b?.width, b?.height, i?.naturalWidth, i?.naturalHeight]`);
      assert.ok(Math.abs(w / h / (iw / ih) - 1) <= 0.02, `框 ${w}×${h}，图 ${iw}×${ih}`);
    });

    // ===== 6. check-ink.test.mjs：键盘 Tab 走完 & 像素级对比度 >= 4.5 =====
    for (const [name, spec, hash, scope] of [
      ['总览', '', '#/radar', 'R'],
      ['领域页', '', '#/radar?d=ui_design', 'R'],
      ['阅读层', '', '#/radar?open=gh:tidepool/harness', 'reader()'],
      ['空的', 'empty', '#/radar', 'R'],
      ['读不到', 'error', '#/radar', 'R'],
    ]) sub(`键盘 Tab 走到每个按钮：${name}`, async () => {
      await at(spec, hash);
      await sleep(150);
      const r = await walk(scope);
      assert.deepEqual([r.missed, r.bad], [[], []]);
      notes.push(`键盘 ${name}：${r.got}/${r.want}`);
    });

    for (const [w, h] of [[1440, 900], [390, 844]]) {
      for (const [label, spec, hash] of [
        ['平常', '', '#/radar'],
        ['无封面', 'nocover', '#/radar'],
        ['浅图', 'light', '#/radar'],
        ['头像', 'face', '#/radar'],
        ['空', 'empty', '#/radar'],
        ['出错', 'error', '#/radar'],
        ['领域页', '', '#/radar?d=ui_design'],
        ['阅读层', '', '#/radar?open=gh:tidepool/harness'],
      ]) sub(`对比度 >= 4.5：${w} ${label}`, async () => {
        await size(w, h);
        await at(spec, hash);
        await sleep(200);
        const all = await contrast();
        notes.push(`对比度 ${w} ${label}：${all.length} 行，最低 ${all[0]?.v}（${all[0]?.t}）`);
        assert.deepEqual(all.filter(x => x.v < 4.5).map(x => `${x.v} ${x.t}`), []);
      });
    }

    await Promise.all(jobs);
  } finally {
    notes.sort().forEach(n => t.diagnostic(n));
    await cleanup();
  }
});
