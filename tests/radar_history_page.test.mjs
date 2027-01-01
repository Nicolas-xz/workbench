// 前沿雷达往回翻和阅读页：日期、只看没看的、打开即已读、讲解顺序和字号。自带静态服务和编的数据。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchHeadlessBrowser, sleep } from '../tools/browser_helper.mjs';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const [D0, D1, D2] = ['2026-03-15', '2026-03-14', '2026-03-12'];

const long = '大语言模型是一个接话的程序，你给它一段字，它猜下一段字，它看不见你电脑里的文件，只看得见你递给它的那段字，没看过的地方只能靠猜。'.repeat(2);
const sec = (key, title, text = long) => ({ key, title, md: text });
const NEW = {
  tldr: '它让 AI 动手之前先列清单，你点头了才写。',
  sections: [
    sec('value', '对你有什么用'),
    sec('vs', '和别的比', '| 做法 | 代价 |\n|---|---|\n| 直接改 | 回头重改 |'),
    sec('basics', '从头讲起'),
    sec('example', '走一遍例子'),
    sec('how', '它怎么做到的', '```text\n读 login.py，然后把要改的和不改的地方都写下来，等人点头以后才动手写代码\n```'),
    sec('why_now', '为什么现在'),
  ],
  how_steps: [{ title: '读', text: '只看不改。' }, { title: '写', text: '照清单改。' }],
  terms: [{ word: '上下文', plain: '这一次递给模型看的全部文字。' }],
  links: [{ label: '设计说明', url: 'https://example.com/design' }],
};
const OLD = { tldr: '旧讲解的一句话。', sections: [sec('pain', '解决什么痛点'), sec('how', '底层怎么运转')], how_steps: null, links: [] };

const DIVES = { 'gh:o/new': NEW, 'gh:o/old': OLD };
const DAYS = { [D0]: ['gh:o/new', 'gh:o/old', 'x:1'], [D1]: ['gh:o/b', 'gh:o/c'], [D2]: ['gh:o/seen'] };
const DESC = '一个没有讲解的帖子，原文就是它的正文，要和别的正文一样好读。'.repeat(4);
let focusPage, read, posts, failWrite, failDays, dayIds, slowDay, hits, slowState;
const reset = () => {
  focusPage = null;
  read = new Set(['gh:o/seen', 'gh:o/c']);
  posts = [];
  failWrite = false;
  failDays = false;
  dayIds = { ...DAYS };
  slowDay = null;
  slowState = 0;
  hits = { domains: 0, item: 0 };
};
const item = (id, rank) => ({
  id,
  source: id.startsWith('x:') ? 'x' : 'github',
  title: id.slice(3) || id,
  url: `https://example.com/${id}`,
  one_liner: `一句话 ${id}`,
  desc: id === 'x:1' ? DESC : 'desc',
  tags: [],
  lang: null,
  metric: { kind: id.startsWith('x:') ? 'likes' : 'stars_week', value: 120, total: 900 },
  rank,
  rank_prev: null,
  streak_days: 1,
  is_new: false,
  score: 80,
  pick_reason: '做法具体、今天就能试',
  is_read: read.has(id),
  saved_to_topic: false,
  queued_for_deep_dive: false,
  has_deep_dive: id in DIVES,
  cover_url: null,
  cover_kind: 'none',
  avatar_url: null,
  author_name: id.startsWith('x:') ? 'alice' : null,
  handle: id.startsWith('x:') ? '@alice' : null,
  posted_at: null,
});
const domainsBody = (day, groups = null) => {
  const ids = dayIds[day] || [];
  const items = ids.map(id => item(id, ids.filter(o => o.startsWith('x:') === id.startsWith('x:')).indexOf(id) + 1));
  return {
    date: day,
    as_of: `${day}T08:30:00+01:00`,
    stale: false,
    top: items[0] ? { domain: 'ai_product', id: items[0].id } : null,
    domains: (groups ? groups.map(id => [id, id, items.splice(0, 1)]) :
      [['ai_product', 'AI 产品', items], ['quant', '量化交易', []]]).map(([id, name, its]) => ({
      id, name, picked: true, note: null, items: its,
    })),
  };
};
const daysBody = () => ({
  today: focusPage ? '2027-01-01' : D0,
  default_total: focusPage?.domains.flatMap(d => d.items).length,
  latest: focusPage?.date ?? D0,
  days: Object.entries(dayIds)
    .filter(([, ids]) => ids.length)
    .map(([day, ids]) => ({ day, total: ids.length, unread: ids.filter(i => !read.has(i)).length })),
});

const json = (r, v, code = 200) => r.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(v));
const server = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x'), p = decodeURIComponent(u.pathname), f = path.join(WEB, p === '/' ? 'index.html' : p);
  if (p === '/api/events') return r.writeHead(200, { 'Content-Type': 'text/event-stream' }).write('retry: 60000\n\n');
  if (p === '/api/radar/domains') {
    const day = u.searchParams.get('day');
    const body = day ? domainsBody(day, focusPage?.historyGroups) : focusPage ?? domainsBody(D0);
    hits.domains++;
    return void setTimeout(() => json(r, day ? { ...body, as_of: null } : body), day && day === slowDay ? 500 : 0);
  }
  if (p === '/api/radar/days') return failDays ? json(r, { detail: '库打不开' }, 500) : json(r, daysBody());
  const state = p.match(/^\/api\/radar\/items\/(.+)\/state$/);
  if (state) {
    let raw = '';
    q.on('data', c => { raw += c; });
    return q.on('end', () => {
      const patch = JSON.parse(raw);
      posts.push([state[1], patch]);
      if (failWrite) return json(r, { detail: '磁盘满了' }, 500);
      patch.is_read ? read.add(state[1]) : read.delete(state[1]);
      setTimeout(() => json(r, { ...item(state[1], 1), deep_dive: DIVES[state[1]] ?? null }), slowState);
    });
  }
  const one = p.match(/^\/api\/radar\/items\/(.+)$/);
  if (one) { hits.item++; return json(r, { ...item(one[1], 1), deep_dive: DIVES[one[1]] ?? null }); }
  if (p.startsWith('/api/') || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return r.writeHead(404).end();
  r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }).end(fs.readFileSync(f));
});

let br, base;
const ev = async e => {
  const r = await br.cdp.send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const until = async (e, what = e) => { for (let k = 0; k < 100; k++) { if (await ev(e).catch(() => false)) return; await sleep(50); } assert.fail(`等不到：${what}`); };
const size = (w, h) => br.cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 821 });
const go = async (hash, { w = 1440, h = 900 } = {}) => {
  await size(w, h);
  await br.cdp.send('Page.navigate', { url: 'about:blank' });
  await br.cdp.send('Page.navigate', { url: `${base}/${hash}` });
  await until("!!document.querySelector('.pg-radar .wall[data-state=ready], .pg-radar .inside[data-state=ready]')", '页面画出来');
};
const click = sel => ev(`document.querySelector(${JSON.stringify(sel)}).click()`);
const shown = () => ev("[...document.querySelectorAll('.pg-radar .main [data-id]')].filter(e=>e.checkVisibility()).map(e=>e.dataset.id)");
const reader = id => until(`document.querySelector('.pg-radar dialog.reader[open]')?.dataset.now === ${JSON.stringify(id)} && !!document.querySelector('.pg-radar dialog.reader [data-act=read]') && !document.querySelector('.pg-radar dialog.reader .deep .k-load')`, `阅读层打开 ${id}`);
const readBtn = () => ev("document.querySelector('.pg-radar dialog.reader [data-act=read]').textContent.trim()");

test.before(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  br = await launchHeadlessBrowser('radar-history-');
  await br.cdp.send('Page.enable');
});
test.after(async () => { await br?.close(); server.closeAllConnections(); server.close(); });
test.beforeEach(async () => { reset(); await ev('try { sessionStorage.clear() } catch {}'); });

const waitHere = async (ok, what) => { for (let k = 0; k < 100; k++) { if (ok()) return; await sleep(50); } assert.fail(`等不到：${what}`); };
const refresh = async () => {
  const before = { ...hits };
  await ev("dispatchEvent(new CustomEvent('live',{detail:'radar'}))");
  await waitHere(() => hits.domains > before.domains, '实时刷新重读');
  await sleep(200);
};
const tap = async sel => {
  const at = await ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
  for (const type of ['mousePressed', 'mouseReleased']) await br.cdp.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
  await sleep(60);
};
const key = async (k, code) => {
  for (const type of ['keyDown', 'keyUp']) await br.cdp.send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: code, ...(k === 'Enter' && type === 'keyDown' && { text: '\r' }) });
  await sleep(60);
};

test('每天几条按日期切：今天、昨天、更早；地址带日期，刷新和后退都停得住', async () => {
  await go('#/radar');
  assert.equal(await ev(`document.querySelector('.day[data-key="${D0}"]').getAttribute('aria-current')`), 'page');
  assert.match(await ev(`document.querySelector('.day[data-key="${D1}"] .sr').textContent`), /昨天.*没看 1 条/);
  assert.match(await ev(`document.querySelector('.day[data-key="${D2}"] .sr').textContent`), /3月12日.*没看 0 条/);
  await click(`.day[data-key="${D1}"]`);
  await until(`location.hash==='#/radar?day=${D1}' && !!document.querySelector('[data-id="gh:o/b"]') && document.querySelector('.day[data-key="${D1}"]')?.getAttribute('aria-current')==='page'`, '昨天');
  assert.deepEqual((await shown()).sort(), ['gh:o/b', 'gh:o/c']);
  assert.doesNotMatch(await ev("document.querySelector('.pg-radar').textContent"), /抓取失败|过期|从没更新|今天没有/);
  assert.match(await ev("document.querySelector('.pg-radar .k-top').textContent"), /昨天/);
  await ev('window.__before = 1');
  await br.cdp.send('Page.reload');
  await until(`!window.__before && !!document.querySelector('[data-id="gh:o/b"]')`, '刷新后还在昨天');
  await ev('history.back()');
  await until(`location.hash==='#/radar' && !!document.querySelector('[data-id="gh:o/new"]')`, '后退到今天');
});

test('进领域页、换领域页签、回总览都带着日期', async () => {
  await go(`#/radar?day=${D1}`);
  await click('.domain[data-domain=ai_product] .k-link');
  await until("!!document.querySelector('.pg-radar .inside[data-state=ready]')", '领域页');
  assert.equal(await ev('location.hash'), `#/radar?day=${D1}&d=ai_product`);
  await click('.pill[data-domain=quant]');
  assert.equal(await ev('location.hash'), `#/radar?day=${D1}&d=quant`);
  assert.match(await ev("document.querySelector('.pg-radar .inside').textContent"), /那天没有够格的/);
  await click('[aria-label="回总览"]');
  await until(`location.hash==='#/radar?day=${D1}' && !!document.querySelector('.pg-radar .wall[data-state=ready]')`, '回总览仍在昨天');
});

test('带日期和 open 的链接直接打开那天那条，上一条下一条在当天里走，关掉还在那天', async () => {
  await go(`#/radar?day=${D1}&open=gh:o/b`);
  await reader('gh:o/b');
  assert.equal(await ev("document.querySelector('.pg-radar dialog.reader .sheet-h .n').textContent"), '第 1 条，共 2 条');
  await click('.pg-radar dialog.reader .turn-b.after');
  await reader('gh:o/c');
  assert.equal(await ev("document.querySelector('.pg-radar dialog.reader .turn-b.after').disabled"), true);
  await click('.pg-radar dialog.reader [data-act=close]');
  await until(`!document.querySelector('.pg-radar dialog.reader[open]') && location.hash==='#/radar?day=${D1}'`, '关掉');
});

test('打开且正文出来就算看过；按钮能改回没看，改回后刷新数据也不会又标上', async () => {
  await go('#/radar');
  await click('[data-id="gh:o/new"]');
  await reader('gh:o/new');
  await until("document.querySelector('.pg-radar dialog.reader [data-act=read]').textContent.includes('改回没看')", '自动算看过');
  assert.deepEqual(posts, [['gh:o/new', { is_read: true }]]);
  await until("document.querySelector('.days .left .k-num').textContent==='2'", '没看条数跟着减');
  await click('.pg-radar dialog.reader [data-act=read]');
  await until("document.querySelector('.pg-radar dialog.reader [data-act=read]').textContent.includes('标成看过')", '改回没看');
  await refresh();
  assert.deepEqual(posts.map(p => p[1].is_read), [true, false]);
  assert.equal(await readBtn(), '标成看过');
});

test('没存上要说，按钮不假装成功，也不反复重试', async () => {
  failWrite = true;
  await go('#/radar');
  await click('[data-id="gh:o/new"]');
  await reader('gh:o/new');
  await until("!!document.querySelector('.pg-radar dialog.reader .say.bad')", '报错');
  assert.match(await ev("document.querySelector('.pg-radar dialog.reader .say.bad').textContent"), /没存上.*磁盘满了/);
  assert.equal(await readBtn(), '标成看过');
  await refresh();
  assert.equal(posts.length, 1);
});

test('只看没看的：看过的收起来，都看完时写一句话并能退出', async () => {
  await go(`#/radar?day=${D1}`);
  await click('.k-toggle[data-key=only]');
  assert.equal(await ev("document.querySelector('.k-toggle[data-key=only]').getAttribute('aria-checked')"), 'true');
  assert.deepEqual(await shown(), ['gh:o/b']);
  await click('[data-id="gh:o/b"]');
  await reader('gh:o/b');
  await until("!!document.querySelector('.pg-radar .lead.blank')", '都看完');
  await click('.pg-radar dialog.reader [data-act=close]');
  await until("!document.querySelector('.pg-radar dialog.reader[open]')", '关掉');
  assert.match(await ev("document.querySelector('.pg-radar .lead.blank').textContent"), /昨天的都看过了/);
  assert.equal(await ev("document.activeElement === document.querySelector('.k-toggle[data-key=only]')"), true, '焦点回到「只看没看的」开关');
  await click('.pg-radar .lead.blank button');
  assert.equal((await shown()).length, 2);
  assert.equal(await ev("document.querySelector('.k-toggle[data-key=only]').getAttribute('aria-checked')"), 'false');
});

test('只看没看的时候进一个全看完的领域页也写一句话', async () => {
  focusPage = null;
  read = new Set([...DAYS[D0]]);
  await go('#/radar?d=ai_product');
  await click('.k-toggle[data-key=only]');
  assert.match(await ev("document.querySelector('.pg-radar .inside').textContent"), /这里都看过了/);
  await click('.k-toggle[data-key=only]');
});

test('日期列表读不到要说，页面照样能看', async () => {
  failDays = true;
  await size(1440, 900);
  await br.cdp.send('Page.navigate', { url: 'about:blank' });
  await br.cdp.send('Page.navigate', { url: `${base}/#/radar` });
  await until("!!document.querySelector('.pg-radar .trouble.days-err') && !!document.querySelector('[data-id=\"gh:o/new\"]')");
  assert.match(await ev("document.querySelector('.pg-radar .trouble.days-err').textContent"), /库打不开/);
});

const order = () => ev(`[...document.querySelectorAll('.pg-radar dialog.reader .text h3')].map(e=>e.textContent.trim())`);

test('阅读页按固定顺序排，词语解释直接写在正文里', async () => {
  await go('#/radar');
  await click('[data-id="gh:o/new"]');
  await reader('gh:o/new');
  assert.deepEqual(await order(), ['和我有什么关系', '一句话', '先懂几个词', '怎么做到的', '举个例子', '为什么是现在', '和别的比', '对你有什么用', '作者怎么介绍的', '相关链接']);
  assert.equal(await ev("document.querySelector('.pg-radar dialog.reader .terms dd').checkVisibility()"), true);
  assert.deepEqual(await ev("[...document.querySelectorAll('.pg-radar dialog.reader .links a')].map(a=>a.href)"), ['https://example.com/design']);
});

test('旧讲解照样显示，没有的段不占位', async () => {
  await go('#/radar');
  await click('[data-id="gh:o/old"]');
  await reader('gh:o/old');
  assert.deepEqual(await order(), ['和我有什么关系', '一句话', '它解决什么麻烦', '怎么做到的', '作者怎么介绍的']);
});

const type = () => ev(`(()=>{const p=document.querySelector('.pg-radar dialog.reader .md p'),cs=getComputedStyle(p),fs=parseFloat(cs.fontSize);
  return {fs,lh:parseFloat(cs.lineHeight)/fs,chars:p.clientWidth/fs,
    small:[...document.querySelectorAll('.pg-radar dialog.reader .md p')].filter(e=>{const f=parseFloat(getComputedStyle(e).fontSize);return f<16||f>18}).length}})()`);

test('正文 16–18 像素、行高 1.75 左右；电脑每行 35–42 个汉字', async () => {
  for (const [w, h] of [[1440, 900], [1912, 914]]) {
    await go('#/radar?open=gh:o/new', { w, h });
    await reader('gh:o/new');
    const t = await type();
    assert.equal(t.small, 0);
    assert.ok(t.fs >= 16 && t.fs <= 18 && t.lh >= 1.65 && t.lh <= 1.85, JSON.stringify(t));
    assert.ok(t.chars >= 35 && t.chars <= 42, JSON.stringify(t));
  }
});

test('手机：正文够大、不横向滚，日期柱和开关点得准', async () => {
  await go('#/radar?open=gh:o/new', { w: 390, h: 844 });
  await reader('gh:o/new');
  const t = await type();
  assert.equal(t.small, 0);
  assert.equal(await ev("(()=>{const b=document.querySelector('.pg-radar dialog.reader .read');return b.scrollWidth-b.clientWidth})()"), 0);
  await click('.pg-radar dialog.reader [data-act=close]');
  await until("!document.querySelector('.pg-radar dialog.reader[open]')");
  const m = await ev(`({page:document.scrollingElement.scrollWidth,
    hit:[...document.querySelectorAll('.pg-radar .day, .pg-radar .turn .k-ib')].map(e=>{const r=e.getBoundingClientRect();return r.height})})`);
  assert.equal(m.page, 390);
  assert.ok(m.hit.every(n => n >= 44), JSON.stringify(m.hit));
});

test('快速连点两个日期，最后显示的是后点的那天', async () => {
  slowDay = D1;
  await go('#/radar');
  await click(`.day[data-key="${D1}"]`);
  await until(`location.hash==='#/radar?day=${D1}' && !!document.querySelector('.day[data-key="${D2}"]')`);
  await click(`.day[data-key="${D2}"]`);
  await until(`!!document.querySelector('[data-id="gh:o/seen"]')`);
  await sleep(700);
  assert.equal(await ev('location.hash'), `#/radar?day=${D2}`);
  assert.deepEqual(await shown(), ['gh:o/seen']);
});

test('今天抓了但一条没上页：日期卡照样有今天，昨天点得到', async () => {
  dayIds[D0] = [];
  await go('#/radar');
  assert.equal(await ev(`document.querySelector('.day[data-key="${D0}"]').getAttribute('aria-current')`), 'page');
  assert.match(await ev(`document.querySelector('.day[data-key="${D0}"] .sr').textContent`), /今天，没有新的/);
  await click(`.day[data-key="${D1}"]`);
  await until(`location.hash==='#/radar?day=${D1}' && !!document.querySelector('[data-id="gh:o/b"]')`, '昨天');
});

test('改回没看的那条，刷新后、翻走再翻回来都不会又被标上；手动标看过就解除', async () => {
  await go('#/radar');
  await click('[data-id="gh:o/new"]');
  await reader('gh:o/new');
  await until("document.querySelector('.pg-radar dialog.reader [data-act=read]').textContent.includes('改回没看')");
  await click('.pg-radar dialog.reader [data-act=read]');
  await until("document.querySelector('.pg-radar dialog.reader [data-act=read]').textContent.includes('标成看过')");
  const mine = () => posts.filter(p => p[0] === 'gh:o/new').map(p => p[1].is_read);
  await click('.pg-radar dialog.reader [data-act=close]');
  await ev('window.__before = 1');
  await br.cdp.send('Page.reload');
  await until(`!window.__before && !!document.querySelector('[data-id="gh:o/new"]')`, '刷新');
  await click('[data-id="gh:o/new"]');
  await reader('gh:o/new');
  await sleep(300);
  assert.deepEqual(mine(), [true, false]);
  await click('.pg-radar dialog.reader .turn-b.after');
  await reader('gh:o/old');
  await click('.pg-radar dialog.reader .turn-b.before');
  await reader('gh:o/new');
  await sleep(300);
  assert.deepEqual(mine(), [true, false]);
  assert.equal(await readBtn(), '标成看过');
  await click('.pg-radar dialog.reader [data-act=read]');
  await until("document.querySelector('.pg-radar dialog.reader [data-act=read]').textContent.includes('改回没看')");
  assert.doesNotMatch(await ev('JSON.stringify(sessionStorage)'), /gh:o\/new/);
});

for (const how of ['鼠标', '键盘']) {
  test(`只看没看的：用${how}看完最后一条关掉，焦点回到「只看没看的」开关`, async () => {
    await go(`#/radar?day=${D1}`);
    await tap('.k-toggle[data-key=only]');
    if (how === '鼠标') await tap('[data-id="gh:o/b"]');
    else { await ev(`document.querySelector('[data-id="gh:o/b"]').focus()`); await key('Enter', 13); }
    await reader('gh:o/b');
    await until("!!document.querySelector('.pg-radar .lead.blank')", '都看完');
    if (how === '鼠标') await tap('.pg-radar dialog.reader [data-act=close]');
    else await key('Escape', 27);
    await until("!document.querySelector('.pg-radar dialog.reader[open]')", '关掉');
    await sleep(200);
    assert.equal(await ev("document.activeElement === document.querySelector('.k-toggle[data-key=only]')"), true, '焦点回到「只看没看的」开关');
    await tap('.k-toggle[data-key=only]');
  });
}

test('只看没看的：标题和各处的条数一致', async () => {
  read.add('gh:o/old');
  await go('#/radar');
  assert.match(await ev("document.querySelector('.pg-radar .k-top').textContent"), /今天 3 条/);
  await click('.k-toggle[data-key=only]');
  assert.match(await ev("document.querySelector('.pg-radar .k-top').textContent"), /今天没看 2 条/);
  assert.match(await ev("document.querySelector('.pg-radar .domain .k-link').textContent"), /没看 2 条/);
  await click('.pg-radar .domain .k-link');
  await until("!!document.querySelector('.pg-radar .inside[data-state=ready]')");
  assert.match(await ev("document.querySelector('.pg-radar .pill[aria-current=page]').textContent"), /没看 2/);
  assert.match(await ev("document.querySelector('.pg-radar .group.github header').textContent"), /没看 1 条/);
  assert.match(await ev("document.querySelector('.pg-radar .group.x header').textContent"), /没看 1 条/);
  await click('.k-toggle[data-key=only]');
});

test('没有讲解的帖子，原文就是正文：16–18 像素', async () => {
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await go('#/radar?open=x:1', { w, h });
    await reader('x:1');
    const t = await ev(`(()=>{const cs=getComputedStyle(document.querySelector('.pg-radar dialog.reader .origin p'));return {fs:parseFloat(cs.fontSize),lh:parseFloat(cs.lineHeight)/parseFloat(cs.fontSize)}})()`);
    assert.ok(t.fs >= 16 && t.fs <= 18 && t.lh >= 1.65 && t.lh <= 1.85, JSON.stringify(t));
  }
});

test('改回没看还没存完就换了日期，回来打开也不会又被标上', async () => {
  await go('#/radar');
  await click('[data-id="gh:o/new"]');
  await reader('gh:o/new');
  await until("document.querySelector('.pg-radar dialog.reader [data-act=read]').textContent.includes('改回没看')");
  slowState = 500;
  await click('.pg-radar dialog.reader [data-act=read]');
  await ev(`location.hash='#/radar?day=${D1}'`);
  await until(`!!document.querySelector('[data-id="gh:o/b"]') && !!document.querySelector('.day[data-key="${D0}"]')`, '换到昨天');
  await sleep(800);
  slowState = 0;
  await click(`.day[data-key="${D0}"]`);
  await until(`!!document.querySelector('[data-id="gh:o/new"]')`, '回到今天');
  await click('[data-id="gh:o/new"]');
  await reader('gh:o/new');
  await sleep(300);
  assert.deepEqual(posts.filter(p => p[0] === 'gh:o/new').map(p => p[1].is_read), [true, false]);
});

test('只看没看的：「看过」还没存完就关掉最后一条，存完后变成都看过且焦点回到开关', async () => {
  await go(`#/radar?day=${D1}`);
  await tap('.k-toggle[data-key=only]');
  slowState = 600;
  await tap('[data-id="gh:o/b"]');
  await reader('gh:o/b');
  await key('Escape', 27);
  await until("!document.querySelector('.pg-radar dialog.reader[open]')", '关掉');
  assert.ok(!(await ev("!!document.querySelector('.pg-radar .lead.blank')")), '关的时候还没存完');
  await until("!!document.querySelector('.pg-radar .lead.blank')", '存完重画');
  assert.equal(await ev("document.activeElement === document.querySelector('.k-toggle[data-key=only]')"), true, '存完重画后焦点回到「只看没看的」开关');
  await tap('.k-toggle[data-key=only]');
});


test('聚焦切换后默认页只有三条，昨天仍能打开七条', async () => {
  const day = '2026-12-31';
  dayIds = { [day]: DAYS[D0] };
  focusPage = domainsBody(day, ['workbench', 'ui_design', 'creator', 'trending']);
  focusPage.top.domain = 'workbench';
  focusPage.historyGroups = ['ai_product', 'creator', 'learning', 'pkm', 'workbench', 'ui_design', 'quant'];
  dayIds[day] = [...DAYS[D0], 'gh:o/d', 'gh:o/e', 'gh:o/f', 'gh:o/g'];
  await go('#/radar');
  assert.equal((await shown()).length, 3);
  assert.match(await ev(`document.querySelector('.day[data-key="${day}"] .sr').textContent`), /昨天.*7 条.*没看 7 条/);
  await click(`.day[data-key="${day}"]`);
  await until(`location.hash==='#/radar?day=${day}' && !!document.querySelector('[data-id="gh:o/g"]')`, '完整历史');
  assert.deepEqual((await shown()).sort(), [...dayIds[day]].sort());
});

test('聚焦切换后旧领域日期晚于默认页，仍可访问', async () => {
  dayIds = { '2026-12-30': ['gh:o/d'], '2026-12-29': ['gh:o/e'], '2026-12-28': DAYS[D0] };
  focusPage = domainsBody('2026-12-28');
  await go('#/radar');
  for (const day of ['2026-12-30', '2026-12-29']) {
    assert.equal(await ev(`document.querySelector('.day[data-key="${day}"]')?.getAttribute('href')`), `#/radar?day=${day}`);
  }
  await click('.day[data-key="2026-12-30"]');
  await until(`!!document.querySelector('[data-id="gh:o/d"]')`, '旧领域最新一天');
});
