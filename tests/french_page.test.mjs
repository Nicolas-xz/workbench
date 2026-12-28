// 法语页接真接口以后的事：断线、慢回包、跨半夜、存失败、连点、撤销，和练习台里分没存上、只剩一张、麦克风和 AI 出错时怎么说
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { sleep } from '../tools/browser_helper.mjs';
import { createSession, evalJs, waitFor, openPage, clickBtn, clickSelector, typeInto, pressKey, setFault, callsOf, failText, size, srv } from './french_rig.mjs';

let s, cdp;
before(async () => { s = await createSession('french-page-'); cdp = s.cdp; });
after(async () => { await s?.close(); });
beforeEach(() => s.resetErrors());

const ev = x => evalJs(cdp, x);
const until = (x, label, timeout = 6000) => waitFor(cdp, x, { label, timeout });
const click = (l, scope) => clickBtn(cdp, l, scope);
const text = (q = '.pg-french') => ev(`document.querySelector(${JSON.stringify(q)})?.innerText || ''`);
const front = () => ev(`document.querySelector('[data-stage="cards"] .fr-st-bigfr')?.textContent || ''`);
const calls = async k => (await callsOf(cdp, k)).length;
const HOME = `!!document.querySelector('.fr-hero-go') && !document.querySelector('[data-stage]')`;
const FAIL = `[...document.querySelectorAll('.pg-french [role="alert"]')].some(e => e.checkVisibility() && e.textContent.includes('再试一次'))`;
const NOTE = `(document.querySelector('.fr-notice:not([hidden])')?.textContent || '')`;
const other = c => `document.querySelector('[data-stage="cards"] .fr-st-bigfr')?.textContent !== ${JSON.stringify(c)}`;
const count = () => ev(`document.querySelector('.fr-st-ctr')?.textContent || ''`);
const toPick = async () => {
  const picks = (await srv.fr.getToday()).picks.filter(p => !p.done).map(p => p.zh);
  for (let i = 0; i < 12 && !picks.includes(await front()); i++) await click('换一张');
  return front();
};
const drop = async c => { await click('不要这句了'); await until(other(c), '先拿走'); };
const exit = async () => { await click('退出'); await until(HOME, '回到首页'); };
const enter = async () => { await click('开口卡片'); await until(`!!document.querySelector('[data-stage="cards"]')`, '卡片台'); };
const oneCard = () => { srv.patch.getToday = t => ({ ...t, cards: t.cards.filter(c => t.picks.some(p => p.id === c.id && !p.done)).slice(0, 1) }); };

// ===== 取数 =====
test('第一次就读不到：写清没连上、能点再试；不点也会自己再试上', async () => {
  await openPage(cdp, '', 1440, 900, { inject: `window.__fault = { getToday: '500', getPacks: '500' }; window.__fast = true;` });
  await until(`document.querySelector('.pg-french').textContent.includes('再试一次')`, '读不到的整页提示');
  assert.ok(!(await text()).includes('0 张'), '读不到不许写成 0');
  await setFault(cdp, {});
  await until(HOME, '服务回来后自己读上');
});

for (const [k, name] of [['getToday', '卡片和进度'], ['getPacks', '句子和场景']]) {
  test(`只断${name}那一个接口：第一次写读不到、不当成空的，自己再读上；中途断了旧数据还在`, async () => {
    await openPage(cdp, '', 1440, 900, { inject: `window.__fault = { ${k}: 'hold' }; window.__fast = true;` });
    await until(`document.querySelector('#app').textContent.includes('读取中')`, '还在读就写读取中');
    assert.doesNotMatch(await text(), /读不到|0 张|再试一次/);
    await setFault(cdp, { [k]: '500' });
    await until(`document.querySelector('.pg-french').innerText.includes('读不到法语练习')`, '写读不到');
    assert.doesNotMatch(await text(), /读取中|0 张|没有卡片/);
    await setFault(cdp, {});
    await until(HOME, '自己读上');
    const due = await text('.fr-due-top');
    await setFault(cdp, { [k]: '500' });
    await ev('void (window.__shift = 6 * 60000)');
    const n = await calls(k); await until(`window.__calls.filter(c => c.k === '${k}').length > ${n}`, '过后重取'); await sleep(200);
    assert.equal(await text('.fr-due-top'), due);
    s.assertNoErrors();
  });
}

test('第一次读得比定时重取还慢：不插队、不互相作废，读完就出来', async () => {
  await openPage(cdp, '', 1440, 900, { inject: `window.__fault = { getToday: 'hold' }; window.__fast = true;` });
  await ev(`document.dispatchEvent(new Event('visibilitychange'))`);
  await sleep(900);
  assert.equal(await calls('getToday'), 1, '第一次还没回来，不许再发');
  await setFault(cdp, {});
  await until(HOME, '读完就画出来');
  s.assertNoErrors();
});

test('弹层开着时切页：弹层收走，历史只多一条，后退一次就回来', async () => {
  await openPage(cdp);
  await clickSelector(cdp, '[data-role="switch-scene"]');
  await until(`!!document.querySelector('dialog.k-sheet[open]')`, '弹层');
  const n = await ev('history.length');
  await ev(`void (location.hash = '#/week')`);
  await until(`!document.querySelector('#app .pg-french')`, '离开');
  assert.equal(await ev(`document.querySelectorAll('dialog.k-sheet').length`), 0, '弹层不留在别的页上');
  assert.equal(await ev('history.length'), n + 1);
  await ev('history.back()');
  await until(HOME, '后退一次回法语页');
  assert.equal(await ev(`document.querySelectorAll('dialog.k-sheet').length`), 0);
  s.resetErrors(); // 路过的是别人的页
});

test('中途断线：旧数据还在；恢复后换成新的', async () => {
  await openPage(cdp, '', 1440, 900, { inject: 'window.__fast = true' });
  await until(HOME, '首页');
  await setFault(cdp, { getToday: 'throw', getPacks: 'throw' });
  await ev('void (window.__shift = 6 * 60000)');
  const n = await calls('getToday');
  await until(`window.__calls.filter(c => c.k === 'getToday').length > ${n}`, '过了 5 分钟去重取');
  await sleep(200);
  assert.ok(await ev(HOME), '断线时首页还在');
  srv.patch.getToday = t => ({ ...t, spoke: 999 });
  await setFault(cdp, {});
  await until(`document.querySelector('[data-area="today-act"]').textContent.includes('999')`, '恢复后是新数字');
  s.assertNoErrors();
});

test('旧回包晚到：不盖掉后来的', async () => {
  await openPage(cdp);
  await enter();
  let k = 0;
  srv.patch.getToday = t => ++k === 1 ? { ...t, spoke: 111, cards: [] } : { ...t, spoke: 222 };
  // 在页面里扣住第一份：同一地址同时要两次，浏览器会让后一次排队，服务端拖慢就不会有「晚到」
  await ev(`(() => { const f = window.fetch; let n = 0; window.fetch = async (u, o) => { const r = await f(u, o); if (/french\\/today/.test(u) && ++n === 1) { await new Promise(d => setTimeout(d, 4000)); window.__late = true; } return r; }; })()`);
  await exit(); // 第一次取，慢
  await enter(); await exit(); // 慢的还在路上，又取一次
  await until(`document.querySelector('[data-area="today-act"]').textContent.includes('222')`, '后发的先到', 3500);
  assert.equal(k, 2);
  assert.ok(!await ev('window.__late'), '慢的那份还没到');
  await until('window.__late', '慢的那份到了'); await sleep(300);
  await clickSelector(cdp, '[data-focus-id="hero-swap"]'); // 不取数只重画：旧数要是盖进来了，这一下就露出来
  assert.match(await text('[data-area="today-act"]'), /222/);
  s.assertNoErrors();
});

test('页面开着过半夜：自己重取，今天换到第二天那一格', async () => {
  // 从 23:59 开着，只过两分钟：不靠「放久了」那条也得重取
  await openPage(cdp, '', 1440, 900, { inject: 'window.__fast = true; window.__shift = new Date().setHours(23, 59, 0, 0) - Date.now()' });
  await until(HOME, '首页');
  const today = () => ev(`[...document.querySelectorAll('.fr-wk-row > *')].findIndex(e => e.classList.contains('is-today'))`);
  const at = await today(), n = await calls('getToday');
  const next = new Date(Date.now() + 864e5), iso = d => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(x => String(x).padStart(2, '0')).join('-');
  const mon = new Date(next); mon.setDate(next.getDate() - (next.getDay() + 6) % 7);
  const week = [...Array(7)].map((_, i) => { const d = new Date(mon); d.setDate(mon.getDate() + i); return { date: iso(d), done: false }; });
  srv.patch.getToday = t => ({ ...t, week, spoke: 0, done: 0 });
  srv.patch.getPacks = p => ({ ...p, week });
  await ev('void (window.__shift += 120000)');
  await until(`window.__calls.filter(c => c.k === 'getToday').length > ${n}`, '过了半夜去重取');
  await until(`[...document.querySelectorAll('.fr-wk-row > *')].findIndex(e => e.classList.contains('is-today')) === ${(at + 1) % 7}`, '今天挪到下一格');
  s.assertNoErrors();
});

test('练着的时候过半夜、过时间点：台不被重画，写的字还在', async () => {
  await openPage(cdp, '', 1440, 900, { inject: 'window.__fast = true' });
  await until(HOME, '首页');
  await enter();
  await typeInto(cdp, '.fr-st-input', 'je garde');
  await ev('void (window.__shift = 864e5)');
  await sleep(700);
  assert.equal(await ev(`document.querySelector('.fr-st-input')?.value`), 'je garde');
  s.assertNoErrors();
});

test('旧链接带参数还能打开', async () => {
  for (const hash of ['#/french?pack=gym', '#/french?from=today&x=1']) {
    await openPage(cdp, '', 1440, 900, { hash });
    assert.ok(await ev(HOME), hash);
  }
  s.assertNoErrors();
});

test('空的一天：数写 0，卡片台说没有卡片，不编', async () => {
  await openPage(cdp, 'empty');
  assert.match(await text('.fr-due-top'), /0/);
  assert.doesNotMatch(await text(), /NaN|undefined|null/);
  s.assertNoErrors();
});

test('字里带 [[名字]]、别名、「第 3 章 [[名字]]」：只留名字，不露方括号，交回去的 id 原样', async () => {
  await openPage(cdp);
  srv.patch.getPacks = p => ({ ...p, scenarios: p.scenarios.map(x => ({ ...x, title_zh: '第 3 章 [[浇花]]' })), reactions: p.reactions.map(x => ({ ...x, ctx: '在[[阳台.md|小阳台]]上' })) });
  srv.patch.getToday = t => ({ ...t, cards: t.cards.map((c, i) => (i ? c : { ...c, id: 'x:[[花盆]]', kind: 'x', front: '换一个[[花盆]]' })) });
  srv.patch.postCardGrade = o => o;
  await ev(`void (location.hash = '#/week')`); await until(`!document.querySelector('.pg-french')`, '离开'); await ev(`void (location.hash = '#/french')`); await until(HOME, '回来');
  s.resetErrors(); // 路过的是别人的页
  const t = await text();
  assert.ok(t.includes('第 3 章 浇花') && t.includes('小阳台'), t.slice(0, 200)); assert.doesNotMatch(t, /\[\[|\]\]|阳台\.md/);
  await enter();
  for (let i = 0; i < 9 && await front() !== '换一个花盆'; i++) await click('换一张');
  assert.equal(await front(), '换一个花盆');
  await click('翻面看答案'); await clickSelector(cdp, '[data-grade="good"]'); await until(`window.__calls.some(c => c.k === 'postCardGrade')`, '交分');
  assert.equal((await callsOf(cdp, 'postCardGrade'))[0].id, 'x:[[花盆]]');
});

// ===== 版面 =====
const WORDS = '把阳台上的花草挨个浇一遍再顺手记下每一盆这周长了几片新叶子和要不要换个大花盆然后把浇水壶洗干净放回架子上明天早上再看一眼土干没干透了没有';
const LONGS = [40, 60].map(n => WORDS.slice(0, n));
// 长标题：露着的那几段离自己的框上下至少 6px，和旁边的字不压
const tight = () => ev(`(() => { const box = [], bad = [], head = ${JSON.stringify(WORDS.slice(0, 12))}, scope = document.querySelector('dialog[open]') || document.querySelector('.pg-french');
  const w = document.createTreeWalker(scope, 4);
  for (let n; (n = w.nextNode());) { const p = n.parentElement; if (!n.textContent.trim() || p.closest('svg,select') || !p.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const g = document.createRange(); g.selectNodeContents(n);
    let top = -1e9, bottom = 1e9; for (let a = p; a && a !== document.body; a = a.parentElement) if (/auto|scroll|hidden|clip/.test(getComputedStyle(a).overflowY)) { const q = a.getBoundingClientRect(); top = Math.max(top, q.top); bottom = Math.min(bottom, q.bottom); }
    for (const r of g.getClientRects()) if (r.width > 1 && r.bottom > top + 1 && r.top < bottom - 1) box.push({ n, t: n.textContent.trim().slice(0, 14), l: r.left, r: r.right, a: Math.max(r.top, top), b: Math.min(r.bottom, bottom) });
    if (!n.textContent.includes(head)) continue;
    let c = p; for (; c !== scope; c = c.parentElement) { const s = getComputedStyle(c); if (s.display !== 'inline' && (parseFloat(s.borderBottomWidth) || !/, 0\\)$|transparent/.test(s.backgroundColor) || s.backgroundImage !== 'none')) break; }
    const r = g.getBoundingClientRect(), q = c.getBoundingClientRect();
    if (r.top - q.top < 6 || q.bottom - r.bottom < 6) bad.push('贴边 ' + c.className + ' 上' + Math.round(r.top - q.top) + ' 下' + Math.round(q.bottom - r.bottom)); }
  for (let i = 0; i < box.length; i++) for (let j = i + 1; j < box.length; j++) { const x = box[i], y = box[j]; if (x.n === y.n) continue;
    if (Math.min(x.r, y.r) - Math.max(x.l, y.l) > 2 && Math.min(x.b, y.b) - Math.max(x.a, y.a) > 4) bad.push('叠字「' + x.t + '」「' + y.t + '」'); }
  return { seen: box.filter(x => x.n.textContent.includes(head)).length, bad }; })()`);
const layout = () => ev(`(() => {
  const vis = e => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }), bad = [], de = document.documentElement, root = document.querySelector('.pg-french');
  if (de.scrollWidth > innerWidth) bad.push('横着能滚 ' + de.scrollWidth);
  if (de.scrollHeight > innerHeight + 1) bad.push('整页能竖着滚 ' + de.scrollHeight);
  const w = document.createTreeWalker(root, 4);
  for (let n; (n = w.nextNode());) { const p = n.parentElement; if (!n.textContent.trim() || !vis(p)) continue;
    if (n.textContent.includes('…')) bad.push('有「…」：' + n.textContent.trim().slice(0, 30));
    if (getComputedStyle(p).textOverflow === 'ellipsis' && p.scrollWidth > p.clientWidth + 1) bad.push('字被截短：' + n.textContent.trim().slice(0, 30));
    const g = document.createRange(); g.selectNodeContents(n); const r = g.getBoundingClientRect();
    if (r.width && (r.right > innerWidth + 1 || r.left < -1)) bad.push('字出屏：' + n.textContent.trim().slice(0, 30)); }
  if (innerWidth <= 820) for (const b of root.querySelectorAll('button,a,[role=tab]')) { if (!vis(b) || b.disabled) continue; const r = b.getBoundingClientRect(), a = getComputedStyle(b, '::after');
    const ht = Math.max(r.height, a.content !== 'none' && a.position === 'absolute' ? parseFloat(a.height) || 0 : 0); if (ht < 43.5) bad.push('点着小：' + (b.textContent.trim() || b.getAttribute('aria-label')) + ' ' + Math.round(ht)); }
  return bad; })()`);
for (const [w, h] of [[1440, 900], [1280, 720], [1024, 768], [390, 844], [375, 667]]) {
  test(`${w}×${h} 三个页签和 40、60 字标题：不横滚、不切字、不贴边、不叠、没有「…」、手机点得着`, async () => {
    await openPage(cdp, '', w, h);
    const tabs = w <= 820 ? ['接话', '对聊', '进展'] : [''];
    for (const LONG of ['', ...LONGS]) {
      const data = LONG ? `${LONG.length} 字` : '平常';
      if (LONG) {
        srv.patch.getPacks = p => ({ ...p, scenarios: p.scenarios.map(x => ({ ...x, title_zh: LONG })), islands: p.islands.map(x => ({ ...x, zh: LONG })), reactions: p.reactions.map(x => ({ ...x, ctx: LONG })) });
        srv.patch.getToday = t => ({ ...t, cards: t.cards.map(c => ({ ...c, front: c.kind === 'f' ? c.front : LONG })), focus: t.focus.map(f => ({ ...f, zh: LONG })) });
        await ev(`void (location.hash = '#/week')`); await until(`!document.querySelector('.pg-french')`, '离开'); await ev(`void (location.hash = '#/french')`); await until(HOME, '回来');
        s.resetErrors(); // 路过的是别人的页
      }
      for (const t of tabs) {
        if (t) await click(t, '.fr-sw-mobile'); await ev('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
        assert.deepEqual(await layout(), [], `${data} ${t}`);
        const { seen, bad } = await tight(); assert.deepEqual(bad, [], `${data} ${t}`); if (LONG && t !== '进展') assert.ok(seen, `${data} ${t} 量到了长标题`);
      }
      if (!LONG) continue;
      if (w <= 820) await click('对聊', '.fr-sw-mobile');
      await clickSelector(cdp, '[data-role="switch-scene"]'); await until(`!!document.querySelector('dialog[open] .fr-pick-row')`, '换场景弹层'); await sleep(350);
      const { seen, bad } = await tight(); assert.ok(seen, '弹层里有长标题'); assert.deepEqual(bad, [], `${data} 弹层`);
      const off = await ev(`(() => { const r = document.querySelector('dialog[open]').getBoundingClientRect(); return [r.left - (innerWidth - r.right), r.top - (innerHeight - r.bottom)].map(Math.abs); })()`);
      assert.ok(off.every(x => x <= 2), `弹层要居中，左右差、上下差 ${off}`);
      await pressKey(cdp, 'Escape'); await until(`!document.querySelector('dialog[open]')`, '弹层关上');
      if (w <= 820) await click('接话', '.fr-sw-mobile');
    }
    s.assertNoErrors();
  });
}

// ===== 卡片 =====
test('连点打分、连点发送：各只算一次', async () => {
  await openPage(cdp, 'cards-result');
  await setFault(cdp, { postCardGrade: 'hold' });
  await ev(`(() => { const b = document.querySelector('[data-grade="good"]'); b.click(); b.click(); b.click(); })()`);
  await setFault(cdp, {});
  await sleep(500);
  assert.equal(await calls('postCardGrade'), 1);
  await openPage(cdp, 'chat-active');
  const n = await calls('postChatTurn');
  await typeInto(cdp, '.fr-chat-in', 'Je viens le soir');
  await setFault(cdp, { postChatTurn: 'hold' });
  await ev(`(() => { const b = [...document.querySelectorAll('[data-stage] button')].find(x => /发送/.test(x.textContent + x.getAttribute('aria-label'))); b.click(); b.click(); })()`);
  await pressKey(cdp, 'Enter');
  await setFault(cdp, {});
  await sleep(600);
  assert.equal(await calls('postChatTurn') - n, 1);
  assert.equal(await ev(`[...document.querySelectorAll('.fr-bub.user')].filter(e => e.textContent.includes('Je viens le soir')).length`), 1);
  s.assertNoErrors();
});

const good = async () => { const c = await front(); await click('翻面看答案'); await clickSelector(cdp, '[data-grade="good"]'); return c; };
test('一张没记上、下一张记上了：没记上的还写着是哪张，再试一次补上，手上写的字不丢', async () => {
  await openPage(cdp, 'cards-idle');
  await setFault(cdp, { postCardGrade: 'throw' });
  const a = await good();
  await until(FAIL, '没记上'); await click('换一张');
  const b = await good();
  await until(`${FAIL} && [...document.querySelectorAll('[role="alert"]')].some(e => e.textContent.includes(${JSON.stringify(`「${b}」`)}))`, '第二张也没记上');
  assert.ok((await failText(cdp)).includes(`「${a}」`), '两张都写');
  await setFault(cdp, {});
  await click('换一张');
  const c = await good(); await until(other(c), '第三张记上');
  await until(`${NOTE}.includes('已记为')`, '说记上了'); await sleep(200);
  const t = await failText(cdp);
  assert.ok(t.includes(`「${a}」`) && t.includes(`「${b}」`) && !t.includes(`「${c}」`), `成功不许盖掉失败，现在是「${t}」`);
  const hand = await front(); await typeInto(cdp, '.fr-st-input', 'je garde');
  await click('再试一次');
  await until(`window.__calls.filter(x => x.k === 'postCardGrade').length === 5 && !(${FAIL})`, '两张都补上');
  await until(`document.querySelector('.fr-st-bigfr')?.textContent === ${JSON.stringify(hand)}`, '回到手上那张');
  assert.equal(await ev(`document.querySelector('.fr-st-input').value`), 'je garde');
  assert.equal(srv.saves.filter(x => x[0] === 'postCardGrade').length, 3, '三张各记一次');
  s.assertNoErrors();
});

test('一句没换掉、下一张记上了：没换掉的还写着；退回首页也还写着', async () => {
  await openPage(cdp, 'cards-idle');
  const a = await toPick();
  await setFault(cdp, { postCardSwap: 'throw' });
  await drop(a);
  await waitFor(cdp, FAIL, { label: '没换掉', timeout: 9000 });
  if (await front() === a) await click('换一张'); // 没换掉的放回手上，先轮到别的
  const b = await good(); assert.notEqual(b, a); await until(other(b), '记上'); await sleep(200);
  assert.ok((await failText(cdp)).includes(`「${a}」没换掉`));
  await exit(); await until(FAIL, '首页也写');
  assert.ok((await failText(cdp)).includes(`「${a}」没换掉`));
  s.assertNoErrors();
});

test('一句没收下、下一句收下了：没收下的那颗一直写着，点它能补上', async () => {
  await openPage(cdp, 'practice-compare');
  await until(`!document.querySelector('[data-stage] [aria-busy="true"]')`, '对照出来');
  const keep = `[...document.querySelectorAll('[data-stage] button')].filter(b => b.checkVisibility() && /收下/.test(b.textContent))`;
  assert.ok(await ev(`${keep}.length`) >= 2, '要有两句能收');
  await setFault(cdp, { postChunk: 'throw' });
  await ev(`${keep}[0].click()`);
  await until(`${keep}[0].textContent === '没收下，重试' && /没收下/.test(${NOTE})`, '写清哪句没收下');
  await setFault(cdp, {});
  await ev(`${keep}[1].click()`);
  await until(`${keep}[1].textContent === '已收下'`, '第二句收下');
  assert.equal(await ev(`${keep}[0].textContent`), '没收下，重试');
  await ev(`${keep}[0].click()`);
  await until(`${keep}[0].textContent === '已收下'`, '补上');
  s.assertNoErrors();
});

test('刚记完、正在重读时接着记下一张：两张都记上，慢回来的旧数据不盖掉新的', async () => {
  await openPage(cdp, 'cards-idle');
  const n = (await srv.fr.getToday()).cards.length;
  srv.patch.getToday = async t => { await sleep(900); return t; };
  const a = await good(); await until(other(a), '第二张');
  const b = await good(); await until(other(b), '第三张');
  assert.equal(await calls('postCardGrade'), 2);
  await exit(); await sleep(2200);
  assert.equal((await srv.fr.getToday()).cards.length, n - 2);
  assert.ok((await text('[data-area="due"]')).replace(/\s/g, '').includes(`${n - 2}张`), '首页少两张');
  assert.equal(srv.saves.filter(x => x[0] === 'postCardGrade').length, 2);
  s.assertNoErrors();
});

test('撤销和打分搭着做：拿走一张、给下一张打分、再撤销，数字和卡都对', async () => {
  await openPage(cdp, 'cards-idle');
  const gone = await toPick(), n0 = await count();
  await drop(gone);
  const b = await front();
  await click('翻面看答案'); await clickSelector(cdp, '[data-grade="good"]'); await until(other(b), '下一张');
  await until(`!!document.querySelector('.fr-undo')`, '还能撤销');
  await click('撤销');
  const seq = []; for (let i = 0; i < 8; i++) { seq.push(await front()); await click('换一张'); }
  assert.ok(seq.includes(gone), '撤销的那张回来了');
  assert.ok(!seq.includes(b), '打过分的不回来');
  const [k] = n0.match(/\d+/);
  assert.match(await count(), new RegExp(`剩 ${k - 1} 张，这轮共 ${k} 张`));
  await sleep(5500);
  assert.equal(await calls('postCardSwap'), 0, '撤销过就不许再换');
  assert.equal(await calls('postCardGrade'), 1);
  s.assertNoErrors();
});

test('换卡其实成了、回音丢了：重取一次照新卡显示，不报错，只交一次，带 keepalive', async () => {
  await openPage(cdp, 'cards-idle');
  const gone = await toPick();
  await setFault(cdp, { postCardSwap: 'lost' });
  await drop(gone);
  await until(`window.__calls.some(c => c.k === 'postCardSwap')`, '到点交', 9000);
  await until(`${NOTE}.includes('已经换掉')`, '说已经换掉');
  assert.equal(await failText(cdp), '');
  assert.equal(await calls('postCardSwap'), 1);
  assert.ok(await ev(`window.__calls.filter(c => c.k === 'postCardSwap').every(c => c.keepalive)`));
  for (let i = 0; i < 7; i++) { assert.notEqual(await front(), gone); await click('换一张'); }
  s.assertNoErrors();
});

test('换掉以后后端补来的新卡：排到这轮最后', async () => {
  await openPage(cdp, 'cards-idle');
  const gone = await toPick();
  const fresh = { id: 'x:new', kind: 'x', front: '编的补来的一句', back: 'Une phrase de plus', new: true, good: 1, mots: [] };
  let swapped = false;
  srv.patch.postCardSwap = o => { swapped = true; return o; };
  srv.patch.getToday = t => (swapped ? { ...t, cards: [...t.cards, fresh], picks: [...t.picks, { id: fresh.id, zh: fresh.front, done: false }] } : t);
  await drop(gone);
  await until(`${NOTE}.includes('不再出了')`, '换掉了', 9000);
  let seen = false; for (let i = 0; i < 9 && !seen; i++) { seen = await front() === fresh.front; await click('换一张'); }
  assert.ok(seen);
  s.assertNoErrors();
});

test('记分还没回来就退出又进：那张不在台上，不多留提示，分只记一次', async () => {
  await openPage(cdp, 'cards-result');
  const c = await front();
  await setFault(cdp, { postCardGrade: 'hold' });
  await clickSelector(cdp, '[data-grade="good"]');
  await exit(); await enter();
  const seq = []; for (let x = await front(); !seq.includes(x); x = await front()) { seq.push(x); await click('换一张'); }
  assert.ok(!seq.includes(c), '正在记分的那张不该再出现');
  await setFault(cdp, {});
  await sleep(700);
  assert.equal(await failText(cdp), '');
  assert.equal(await calls('postCardGrade'), 1);
  assert.equal(srv.saves.filter(x => x[0] === 'postCardGrade').length, 1);
  await exit(); await sleep(400);
  assert.equal(await failText(cdp), '');
  s.assertNoErrors();
});

test('只剩一张、正在换时退出再进：不说练完了；补来新卡就接着练', async () => {
  await openPage(cdp);
  oneCard();
  await ev(`void (location.hash = '#/week')`); await until(`!document.querySelector('.pg-french')`, '离开'); await ev(`void (location.hash = '#/french')`); await until(HOME, '回来');
  s.resetErrors(); // 路过的是别人的页
  await enter();
  await click('不要这句了');
  await setFault(cdp, { postCardSwap: 'hold' });
  await exit(); await enter();
  assert.doesNotMatch(await text(), /练完了|没有卡片了/);
  assert.match(await text('[data-stage]'), /正在换这句/);
  await setFault(cdp, {});
  await until(`!!document.querySelector('[data-stage="cards"] .fr-st-bigfr')`, '下一句接上');
  assert.equal(await calls('postCardSwap'), 1);
  s.assertNoErrors();
});

// ===== 挂着提示时放不放得下 =====
test('手机上超长句又挂提示：小横条和提示都不被底栏盖住', async () => {
  for (const [w, h] of [[390, 844], [375, 667], [390, 700]]) {
    await openPage(cdp, 'long', w, h);
    await ev(`(() => { const f = document.querySelector('.fr-body > .fr-fault'); f.hidden = false; f.textContent = '列表没刷新，先看着上次的：连接断了。'.repeat(4); })()`);
    await size(cdp, w, h - 1); await sleep(200);
    const r = await ev(`(() => { const nav = document.querySelector('.side-nav').getBoundingClientRect().top, body = document.querySelector('.fr-body');
      const e = [document.querySelector('.fr-due-mini'), document.querySelector('.fr-due-card')].find(x => x?.checkVisibility()); e.scrollIntoView({ block: 'nearest' });
      const b = e.getBoundingClientRect(), hit = document.elementFromPoint(b.left + b.width / 2, b.bottom - 3);
      return { nav, bottom: b.bottom, hit: e === hit || e.contains(hit), frame: body.getBoundingClientRect().bottom }; })()`);
    assert.ok(r.bottom <= r.nav + 1 && r.hit && r.frame <= r.nav + 1, `${w}×${h} ${JSON.stringify(r)}`);
  }
  s.assertNoErrors();
});

test('桌面矮窗口挂提示：不出框，下面的卡滚得到', async () => {
  for (const [w, h] of [[1280, 600], [1280, 672], [1440, 620]]) {
    await openPage(cdp, '', w, h);
    await ev(`(() => { const f = document.querySelector('.fr-body > .fr-fault'); f.hidden = false; f.textContent = '「编的一句」没换掉：没连上'; })()`);
    await sleep(150);
    const r = await ev(`(() => { const out = [], body = document.querySelector('.fr-body');
      if (document.documentElement.scrollHeight > innerHeight + 1) out.push('整页被撑高');
      if (body.getBoundingClientRect().bottom > innerHeight) out.push('正文出屏');
      if (body.scrollHeight > body.clientHeight + 1 && !/auto|scroll/.test(getComputedStyle(body).overflowY)) out.push('正文放不下，人又滚不动');
      for (const c of document.querySelectorAll('.fr-grid > .k-card')) { if (!c.checkVisibility()) continue; c.scrollIntoView({ block: 'end' });
        const k = c.getBoundingClientRect(); if (k.bottom > innerHeight + 1) out.push(c.dataset.area + ' 滚不到');
        const w = document.createTreeWalker(c, 4); for (let n; (n = w.nextNode());) { if (!n.textContent.trim() || !n.parentElement.checkVisibility() || n.parentElement.closest('svg')) continue; const g = document.createRange(); g.selectNodeContents(n); const q = g.getBoundingClientRect(); if (q.height && q.bottom > k.bottom + 1) out.push(c.dataset.area + '「' + n.textContent.trim().slice(0, 14) + '」出框 ' + Math.round(q.bottom - k.bottom)); } }
      return out; })()`);
    assert.deepEqual(r, [], `${w}×${h}`);
  }
  s.assertNoErrors();
});

// 台里的字和按钮：被裁掉又滚不到的列出来
const cut = () => ev(`(() => {
  const out = [], st = document.querySelector('[data-stage]'), rects = [];
  for (const b of st.querySelectorAll('button,textarea,input')) if (b.checkVisibility()) rects.push([b.textContent.trim() || b.getAttribute('aria-label') || b.tagName, b]);
  const w = document.createTreeWalker(st, 4); for (let n; (n = w.nextNode());) if (n.textContent.trim() && n.parentElement.checkVisibility() && !n.parentElement.closest('svg,.sr-only')) { const g = document.createRange(); g.selectNodeContents(n); rects.push([n.textContent.trim().slice(0, 16), g, n.parentElement]); }
  for (const [name, x, from] of rects) { const r = x.getBoundingClientRect(); if (!r.height) continue; let ok = false;
    for (let a = from || x.parentElement; a && a !== document.body; a = a.parentElement) { const o = getComputedStyle(a).overflowY, q = a.getBoundingClientRect();
      if (/auto|scroll/.test(o) && a.scrollHeight > a.clientHeight) { ok = true; break; }
      if (/hidden|clip/.test(o) && (r.bottom > q.bottom + 1.5 || r.top < q.top - 1.5)) { out.push('「' + name + '」被裁'); break; } }
    if (!ok && r.bottom > innerHeight + 1) out.push('「' + name + '」出屏 ' + Math.round(r.bottom - innerHeight)); }
  return [...new Set(out)]; })()`);
test('练习台里没存上、AI 没答时挂提示：矮窗口和手机上字和按钮都够得着', async () => {
  const jobs = [['cards-result', 'postCardGrade', () => clickSelector(cdp, '[data-grade="good"]')], ['practice-listen', 'postReactionCoach', async () => { await typeInto(cdp, '[data-stage] textarea', 'Il m’en reste une'); await click('直接看对照'); }],
    ['speak-idle', 'postSpeak', async () => { await typeInto(cdp, '[data-stage] textarea', 'Je viens le soir et je fais une série de plus'); await click('立刻纠正'); }],
    ['island-idle', 'postIsland', async () => { await typeInto(cdp, '[data-stage] textarea', 'Je viens le soir et je fais une série de plus'); await ev(`[...document.querySelectorAll('[data-stage] button')].find(b => /朋友回应/.test(b.textContent) && !b.disabled).click()`); }],
    ['chat-active', 'postChatTurn', async () => { await typeInto(cdp, '.fr-chat-in', 'Je viens le soir'); await pressKey(cdp, 'Enter'); }]];
  const bad = [];
  for (const [w, h] of [[1280, 600], [1280, 672], [390, 844], [375, 667]]) for (const [st, api, act] of jobs) {
    await openPage(cdp, st, w, h);
    await setFault(cdp, { [api]: '500' });
    await act();
    await until(FAIL, `${st} 挂上提示`);
    const c = await cut(); if (c.length) bad.push(`${st} ${w}×${h}：${c.join('、')}`);
  }
  assert.deepEqual(bad, []);
  s.assertNoErrors();
});

// ===== AI、麦克风、朗读出错 =====
test('AI 超时、没填 key：写清是什么、内容还在、不编评语', async () => {
  for (const [kind, want] of [['timeout', /等太久没回音/], ['nokey', /还没填 AI 密钥/], ['500', /服务器出错/]]) {
    await openPage(cdp, 'practice-listen');
    if (kind === 'nokey') srv.patch.postReactionCoach = () => ({ ok: false, why: '还没填 AI 密钥' }); else await setFault(cdp, { postReactionCoach: kind });
    await typeInto(cdp, '[data-stage] textarea', 'Il m’en reste une');
    await click('直接看对照');
    await until(FAIL, '纠偏失败提示');
    assert.match(await failText(cdp), want);
    const t = await text('[data-stage]');
    assert.ok(t.includes('Il m’en reste une'), '刚写的还在');
    assert.doesNotMatch(t, /意思完全接住|\d+ ?分|已记入纠错本/, '不编评语和分');
    s.assertNoErrors(kind);
  }
});

const MICS = [['deny', /不让用麦克风|允许麦克风/], ['capture', /占用|中断/], ['network', /网络/]];
test('麦克风没权限、被占、断网：每个台都写清，能接着打字，写好的字不丢', async () => {
  for (const [st, start] of [['cards-idle', '开口说'], ['speak-idle', '开始说'], ['island-idle', '开始讲']]) for (const [mic, want] of MICS) {
    await openPage(cdp, st);
    await ev(`void (window.__mic = '${mic}')`);
    await typeInto(cdp, '[data-stage] textarea', 'Je garde ça');
    await click(start);
    await until(`${want}.test(document.querySelector('.pg-french').innerText)`, `${st} ${mic} 写清原因`, 8000);
    assert.equal(await ev(`document.querySelector('[data-stage] textarea').value`), 'Je garde ça', `${st} ${mic}`);
    s.assertNoErrors(`${st} ${mic}`);
  }
});

test('开了麦却什么都没听到：不翻面、不编，说能再说或打字', async () => {
  await openPage(cdp, 'cards-idle');
  await ev(`void (window.__mic = 'silent')`);
  await click('开口说'); await click('说完了');
  assert.notEqual(await ev(`document.querySelector('[data-stage]').dataset.phase`), 'result');
  assert.match(await text('[data-stage]'), /没听到你说的/);
  s.assertNoErrors();
});

test('放不出声音、没有法语语音：都写出来', async () => {
  await openPage(cdp, 'cards-result');
  await ev('void (window.__speakMs = 0, window.__mute = true)');
  await ev(`[...document.querySelectorAll('[data-stage] button')].find(b => /听|原速/.test(b.textContent + b.getAttribute('aria-label')) && !/自己/.test(b.textContent)).click()`);
  await until(`${NOTE}.includes('没放出声音')`, '没放出声音');
  await openPage(cdp, '', 1440, 900, { inject: 'addEventListener("DOMContentLoaded", () => window.__noVoice?.())' });
  await until(`document.querySelector('.pg-french').textContent.includes('没有法语语音')`, '缺语音写在页头', 8000);
  s.assertNoErrors();
});

test('离开法语页：朗读、听写、计时都停', async () => {
  await openPage(cdp, 'speak-active');
  assert.ok(await ev('window.__rec?.on'));
  await ev(`void (location.hash = '#/week')`);
  await until(`!document.querySelector('.pg-french')`, '离开');
  await until('!window.__rec.on', '麦克风关了');
  assert.equal(await ev('speechSynthesis.speaking'), false);
});

// ===== 焦点：第一次画不抢，原来在本页的丢了才兜底 =====
const QUIET = `[document.querySelector('.k-tip.open')?.textContent || '', document.activeElement?.getAttribute('aria-label') || '', document.activeElement?.tagName]`;
const atNav = `(document.activeElement?.getAttribute('aria-label') === '收起或展开导航')`;
const inPage = `!!document.activeElement?.closest('.pg-french, dialog[open]')`;
const focusEmu = on => cdp.send('Emulation.setFocusEmulationEnabled', { enabled: on }); // 无头页面默认没有窗口焦点，不发 focusin
for (const [w, h] of [[1440, 900], [390, 844]]) {
  test(`进法语页不抢焦点、不弹提示（${w}）：直接打开、F5、从导航点进来`, async () => {
    await focusEmu(true);
    try {
      const quiet = async how => {
        await until(HOME, `${how} 画好`); await sleep(1000);
        const [tip, label, tag] = await ev(QUIET);
        assert.deepEqual([tip, tag], ['', 'BODY'], `${how}：焦点在 ${tag} ${label}，提示「${tip}」`);
      };
      await openPage(cdp, '', w, h); await quiet('直接打开');
      await cdp.send('Page.reload'); await until(`!document.querySelector('.fr-hero-go')`, '重新加载'); await quiet('F5');
      await openPage(cdp, '', w, h, { hash: '#/french' }); await ev(`void (location.hash = '#/week')`); await until(`!document.querySelector('.pg-french')`, '离开法语页');
      await clickSelector(cdp, w < 500 ? '#side a[data-r="french"]' : '#rail a.rl-fr');
      await until(HOME, '进来'); await sleep(1000);
      const [tip, label] = await ev(QUIET);
      assert.ok(!tip && label !== '收起或展开导航', `从导航进来：焦点 ${label}，提示「${tip}」`);
    } finally { await focusEmu(false); }
  });
}

test('只用键盘：换一张、开卡片、关弹层、做完一张、读失败再试一次，焦点都不掉到 BODY', async () => {
  await focusEmu(true);
  try {
    const kept = async what => { await sleep(300); assert.deepEqual(await ev(`[${inPage}, ${atNav}]`), [true, false], `${what}：焦点在 ${await ev(`document.activeElement?.outerHTML.slice(0, 80)`)}`); };
    const enterOn = async (q, what) => { await until(`!!document.querySelector(${JSON.stringify(q)})`, what); await ev(`void document.querySelector(${JSON.stringify(q)}).focus()`); await pressKey(cdp, 'Enter'); };
    await openPage(cdp, '', 1440, 900);
    await enterOn('[data-focus-id="hero-swap"]', '换一张'); await kept('换一张');
    await enterOn('[data-area="chat"] [data-role="switch-scene"]', '换场景'); await until(`!!document.querySelector('dialog[open]')`, '弹层');
    await pressKey(cdp, 'Escape'); await until(`!document.querySelector('dialog[open]')`, '弹层关掉'); await kept('关弹层');
    await enterOn('[data-focus-id="due-open"]', '开口卡片'); await until(`!!document.querySelector('[data-stage="cards"]')`, '卡片台'); await kept('进卡片台');
    const c = await front();
    await pressKey(cdp, ' '); await until(`!!document.querySelector('[data-stage="cards"] .fr-st-flipped, [data-stage="cards"] .fr-grade, [data-stage="cards"] [data-focus-id="card-shadow"]')`, '翻面'); await kept('翻面');
    await pressKey(cdp, '3'); await until(other(c), '下一张'); await kept('做完一张');
    await openPage(cdp, '', 1440, 900, { inject: `window.__fault = { getToday: '500' };` });
    await until(`!!document.querySelector('.k-state button')`, '读失败');
    await enterOn('.k-state button', '再试一次'); await kept('再试一次还是读不到'); // 这一步没指定落点，走兜底
    await setFault(cdp, {});
    await enterOn('.k-state button', '再试一次'); await until(HOME, '读上'); await kept('再试一次');
    s.assertNoErrors();
  } finally { await focusEmu(false); }
});
