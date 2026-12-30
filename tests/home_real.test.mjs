// 新主页（kit 零件 + 真接口）。旧主页有的功能一条一个断言：少了哪条这里就红。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rig } from './home_rig.mjs';
import { local } from './home_fake.mjs';
import { HOLD } from './radar_rig.mjs';

const PC = [1440, 900], PHONE = [390, 844], OWN = { skip: local.OWNER['/api/quant'] ? false : '公开版没有这几页' };
let r;
test.before(async () => { r = await rig('home-real-'); }, { timeout: 60_000 });
test.after(() => r?.close(), { timeout: 15_000 });
const text = s => r.ev(`document.querySelector(${JSON.stringify(s)})?.innerText ?? '（没有 ${s}）'`);
const click = async s => { assert.ok(await r.ev(`(e=>e&&(e.click(),true))(document.querySelector(${JSON.stringify(s)}))`), `没有 ${s}`); };
const seen = s => r.ev(`!!document.querySelector(${JSON.stringify(s)})?.checkVisibility()`);
const posted = async n => { for (let i = 0; i < 120 && r.posts.length < n; i++) await new Promise(k => setTimeout(k, 25)); assert.ok(r.posts.length >= n, `等不到第 ${n} 个写请求`); }; // 界面先变，请求随后才到
const T = (name, fn, opt = {}) => test(name, { timeout: 30_000, ...opt }, async t => { r.reset(); await fn(t); });
const home = async (opt, size = PC) => { await r.open(size, opt); assert.deepEqual(await r.ev('__errs'), []); };

T('本周大事和新闻入口没了，也不再请求 /api/weekly', async () => {
  await home();
  assert.doesNotMatch(await r.ev('document.body.innerText'), /本周大事|新闻/);
  assert.equal(await r.ev("__asks.includes('/api/weekly')"), false);
});
T('主页用 kit 的零件，不是旧的 .dash', async () => {
  await home();
  assert.deepEqual(await r.ev("['.dash','.k-feed','.k-lead','.k-card.solid'].map(s=>document.querySelectorAll('#app '+s).length)"), [0, 1, 1, 1]);
});

// ===== 旧主页的功能 =====
const doneOf = title => r.ev(`[...document.querySelectorAll('.hm-today .k-row')].find(b=>b.textContent.includes('${title}'))?.querySelector('.k-check')?.getAttribute('aria-checked')`);
T('现在这件事：名字、起止、还剩多久、接下来是什么', async () => {
  await home();
  assert.match(await text('.hm-now'), /现在，14:00 到 15:30[\s\S]*补完评测表[\s\S]*(59:|1:00:)\d\d[\s\S]*还剩[\s\S]*16:00/);
});
T('主卡上勾完成：真的写进去，能撤销', async () => {
  await home();
  await click('.hm-now .k-btn');
  await r.until("/编码课|健身/.test(document.querySelector('.hm-now h2').textContent)", '换成下一件');
  assert.equal(await doneOf('补完评测表'), 'true');
  await posted(1);
  assert.deepEqual(r.posts[0], ['/api/log/done', { ...r.posts[0][1], start: '14:00', title: '补完评测表', done: true }]);
  await r.until("document.querySelector('.k-toast.open button')");
  await click('.k-toast.open button');
  await r.until("/补完评测表/.test(document.querySelector('.hm-now h2').textContent)", '撤销后回来');
  await posted(2);
  assert.equal(r.posts[1][1].done, false);
});
T('清单里直接勾；没写进去就退回去并且说出来', async () => {
  await home();
  await click('.hm-today .k-check[aria-checked=false]');
  await r.until("document.querySelector('.k-toast.open')", '提示');
  r.broken.add('/api/log/done');
  const n = await r.ev("document.querySelectorAll('.hm-today .k-check[aria-checked=true]').length");
  await click('.hm-today .k-check[aria-checked=false]');
  await r.until("/没(记上|改成)/.test(document.querySelector('.k-toast.open')?.textContent)", '说没记上');
  assert.equal(await r.ev("document.querySelectorAll('.hm-today .k-check[aria-checked=true]').length"), n);
});
const openGym = () => r.ev("[...document.querySelectorAll('.hm-today .k-row-t')].find(b=>/健身/.test(b.textContent)).click()");
T('周日点清单里的名字：详情照样打开，没有「挪到明天」（明天在下一周）', async () => {
  r.weekday(7);
  await home();
  assert.match(await r.ev("[...document.querySelectorAll('.k-top')].filter(e=>e.checkVisibility()).map(e=>e.innerText).join('｜')"), /星期日/); // 第一个 .k-top 是藏起来的旧页头
  await openGym();
  await r.until("/改时间、改文字、删掉/.test(document.querySelector('#scrim.on')?.innerText)", '详情弹窗');
  assert.doesNotMatch(await text('#scrim'), /挪到明天/);
});
T('点清单里的名字打开详情：改时间、挪天、健身动作单都在', async () => {
  r.weekday(3); // 周日没有「挪到明天」
  await home();
  await openGym();
  await r.until("/挪到明天/.test(document.querySelector('#scrim.on')?.innerText)", '详情弹窗');
  assert.match(await text('#scrim'), /改时间、改文字、删掉/);
  assert.ok(await seen('#scrim a[href="#/gym/train"]')); // 路过
});
T('过期没勾的写出来', async () => { await home(); assert.match(await text('.hm-today'), /过期没勾 1 件[\s\S]*回邮件/); });
T('周计划入口', async () => { await home(); assert.ok(await seen('.hm-today a[href="#/week"]')); }); // 路过
T('AI 路线：第几周、这周做什么、能点过去', async () => {
  await home();
  assert.match(await text('.hm-study'), /AI 路线[\s\S]*第 3 周，共 6 周[\s\S]*编的第 2 课/);
  assert.ok(await seen('.hm-study a[href="#/learn"]')); // 路过
});
T('AI 路线：第 1、3 周只有编码课，后端不给，总周数照最后一周的号写', async () => {
  const rt = r.api['/api/route'];
  r.api['/api/route'] = { ...rt, week: 2, weeks: rt.weeks.filter(w => w.n === 2) };
  await home();
  assert.match(await text('.hm-study'), /第 2 周，共 2 周/);
  r.api['/api/route'] = { ...rt, week: null, next: null, weeks: rt.weeks.filter(w => w.n === 2) };
  await home();
  assert.match(await text('.hm-study'), /AI 路线\s*共 2 周/);
});
// 侧栏最下面那格的同步状态：字的框、侧栏、下一个按钮、压到的正文，还有字和底的对比
const syncBox = () => r.ev(`(()=>{const q=s=>document.querySelector(s),b=q('#sync b'),R=e=>{const x=e.getBoundingClientRect();return [x.left,x.top,x.right,x.bottom]},g=document.createRange();g.selectNodeContents(b);const t=R(g),s=R(q('.shell')),c=document.createElement('canvas').getContext('2d',{willReadFrequently:true}),L=v=>{c.fillStyle=v;c.fillRect(0,0,1,1);const d=[...c.getImageData(0,0,1,1).data].slice(0,3).map(x=>(x/=255)<=.04045?x/12.92:((x+.055)/1.055)**2.4);return .2126*d[0]+.7152*d[1]+.0722*d[2]},st=getComputedStyle(b),[lo,hi]=[L(st.color),L(getComputedStyle(q('.shell')).backgroundColor)].sort((x,y)=>x-y);
  return {word:b.textContent,mark:getComputedStyle(b,'::before').content,text:t,box:R(b),shell:s,dot:R(q('#sync i')),next:R(q('.rail>.chat-fab')),hit:[...document.querySelectorAll('.hm .k-card,.hm .k-top>*')].filter(e=>{const x=R(e),y=R(b);return e.checkVisibility()&&x[0]<y[2]&&y[0]<x[2]&&x[1]<y[3]&&y[1]<x[3]}).map(e=>e.className),lines:new Set([...g.getClientRects()].map(x=>Math.round(x.top))).size,size:st.fontSize,bg:st.backgroundColor,opacity:st.opacity,contrast:(hi+.05)/(lo+.05)}})()`);
for (const size of [[1024, 768], [1180, 800]]) for (const [word, path] of [['已断开', '/api/events'], ['读取失败', '/api/route']]) T(`侧栏收起时「${word}」写在红点下面，不伸出侧栏、不盖正文（${size.join('×')}）`, async () => {
  r.broken.add(path);
  await r.open(size);
  await r.until(`document.querySelector('#sync b').textContent==='${word}'`, word);
  await r.ev('new Promise(k=>setTimeout(k,400))');
  const x = await syncBox(), say = JSON.stringify(x);
  assert.equal(x.opacity, '1', say);
  assert.deepEqual(x.hit, [], `盖住正文：${say}`);
  for (const b of [x.box, x.text]) assert.ok(b[0] >= x.shell[0] && b[2] <= x.shell[2], `伸出侧栏：${say}`);
  assert.ok(x.text[1] >= x.dot[3] && x.text[3] <= x.next[1], `在红点下面、「问 Claude」上面：${say}`);
  assert.ok(Math.abs((x.text[0] + x.text[2]) / 2 - (x.dot[0] + x.dot[2]) / 2) <= 1, `和红点对齐：${say}`);
  assert.deepEqual([x.mark, x.size, x.bg, x.lines], ['none', '11px', 'rgba(0, 0, 0, 0)', 1], say);
  assert.ok(x.contrast >= 4.5, `对比 ${x.contrast}`);
});
T('侧栏收起、连着时只有点，字悬停才出；展开时断开照旧写「同步：已断开」', async () => {
  await home({}, [1024, 768]);
  await r.until("document.querySelector('#sync b').textContent==='实时'", '实时');
  const on = await syncBox();
  assert.equal(on.opacity, '0');
  r.broken.add('/api/events');
  await home({}, [1366, 768]);
  await r.until("document.querySelector('#sync b').textContent==='已断开'", '已断开');
  const x = await syncBox(), mid = b => (b[1] + b[3]) / 2;
  assert.equal(x.mark, '"同步："');
  assert.ok(x.text[0] > x.dot[2] && x.text[2] < x.shell[2] && Math.abs(mid(x.text) - mid(x.dot)) <= 2, JSON.stringify(x));
});
T('课程进度，能点过去', async () => { await home(); assert.match(await text('.hm-study'), /课程甲[\s\S]*62%/); assert.ok(await seen('.hm-study a[href="#/review"]')); }); // 路过
T('法语待练张数和约多少分钟，能点过去', async () => { await home(); assert.match(await text('.hm-study'), /法语待练[\s\S]*3[\s\S]*张，约 5 分钟/); assert.ok(await seen('.hm-study a[href="#/french"]')); }); // 路过
T('下一次练什么、开练', async () => { await home(); assert.match(await text('.hm-gym'), /背和二头[\s\S]*约 65 分钟/); assert.ok(await seen('.hm-gym a[href="#/gym/train"]')); }); // 路过
T('每块肌肉练了几组', async () => { await home(); assert.match((await text('.hm-gym')).replace(/\s+/g, ' '), /背 13.*腿 (偏少 )?10/); });
T('人体图按组数上色，练得多的更红（别的页的样式盖不住它）', async () => {
  await home();
  const red = m => r.ev(`(s=>{const c=document.createElement('canvas').getContext('2d');c.fillStyle=s;c.fillRect(0,0,1,1);const d=c.getImageData(0,0,1,1).data;return d[0]-d[2]})(getComputedStyle(document.querySelector('.k-body [data-m=${m}]')).fill)`);
  const [chest, calves] = [await red('chest'), await red('calves')];
  assert.ok(chest > calves && calves > 8, `胸 ${chest}，小腿 ${calves}`);
});
T('每周练了几次、多久', async () => {
  await home();
  assert.equal(await r.ev("document.querySelectorAll('.hm-load .k-bar').length"), 8);
  await r.ev("[...document.querySelectorAll('.hm-load .k-seg button')].find(b=>b.textContent==='次数').click()");
  assert.match(await text('.hm-load'), /4 次/);
});
for (const size of [PC, PHONE, [1024, 768]]) T(`主卡「接下来」：窄的时候两条各占一半、钟点齐头，事名最后一行不剩孤字（${size.join('×')}）`, async () => {
  for (const names of [['健身：背和二头', '编码课'], ['编的八个字的事情', '编的一件九个字的事'], ['编的一件事正好十个字', '编码课']]) {
    r.api['/api/today'].rows = [['14:00', '15:30', '补完评测表', 'ai'], ['16:00', '17:10', names[0], 'must'], ['19:30', '20:40', names[1], 'code'], ['21:00', '21:30', '编的第三件', 'flex']];
    await home({}, size);
    const m = await r.ev("(()=>{const u=document.querySelector('.hm .now-n'),R=e=>e.getBoundingClientRect(),xs=[...u.children].filter(e=>e.checkVisibility());return {all:R(u).width,xs:xs.map(e=>{const n=e.querySelector('span').firstChild,rows={};[...n.data].forEach((c,i)=>{const g=document.createRange();g.setStart(n,i);g.setEnd(n,i+1);const y=Math.round(g.getBoundingClientRect().top);rows[y]=(rows[y]||'')+c});return {w:R(e).width,at:R(e.querySelector('time')).top,rows:Object.values(rows)}})}})()");
    assert.equal(m.xs.length, 2, `列了 ${m.xs.length} 条`);
    assert.ok(m.xs.every(x => Math.abs(x.w - m.all / 2) <= 12), `各占一半：${JSON.stringify(m)}`);
    assert.ok(Math.abs(m.xs[0].at - m.xs[1].at) < 1, `钟点一高一低：${m.xs.map(x => x.at)}`);
    assert.ok(m.xs.every(x => x.rows.at(-1).length > 1), `孤字：${JSON.stringify(m.xs.map(x => x.rows))}`);
  }
});
for (const size of [PC, PHONE, [1366, 768]]) for (const unit of ['时长', '次数']) T(`每周健身（${unit}）：有数的柱子都在柱顶写着数，0 和没数据的不写，最高的不顶到头（${size.join('×')}）`, async () => {
  Object.assign(r.api['/api/progress'].gym[1], { n: 0, min: 0 });
  Object.assign(r.api['/api/progress'].gym[3], { n: null, min: null });
  await home({}, size);
  if (size === PHONE) await click('.hm-views button:nth-of-type(3)');
  await r.ev(`[...document.querySelectorAll('.hm-load .k-seg button')].find(b=>b.textContent==='${unit}').click()`);
  await r.until(`/每周健身${unit}/.test(document.querySelector('.hm-load .k-chart').getAttribute('aria-label'))`, unit);
  await r.settled();
  const m = await r.ev("(()=>{const R=e=>{const r=e.getBoundingClientRect();return [r.left,r.top,r.right,r.bottom]},ink=e=>{const g=document.createRange();g.selectNodeContents(e);return R(g)},plot=R(document.querySelector('.hm-load .k-plot'));return {plot,tags:[...document.querySelectorAll('.hm-load .k-key b')].filter(e=>e.checkVisibility()).map(ink),zero:!!document.querySelector('.hm-load .k-zero'),bars:[...document.querySelectorAll('.hm-load .k-bar')].map(e=>{const b=e.querySelector('b');return {say:e.getAttribute('aria-label'),text:b.textContent,size:parseFloat(getComputedStyle(b).fontSize),num:ink(b),fill:R(e.querySelector('.k-bar-f'))}})}})()");
  const want = r.api['/api/progress'].gym.map(w => (unit === '时长' ? w.min && (w.min / 60).toFixed(1) : w.n && String(w.n)) || '');
  assert.deepEqual(m.bars.map(b => b.text), want);
  const xs = m.bars.filter(b => b.text);
  assert.ok(xs.every(b => b.size >= 11 && b.num[3] <= b.fill[1] + 2 && b.num[1] >= m.plot[1] - 1), `数在柱顶上面、不出图：${JSON.stringify(xs.map(b => [b.text, b.num, b.fill[1]]))}`);
  assert.ok(Math.min(...xs.map(b => b.fill[1])) - m.plot[1] >= 14, '最高的一根顶到头了');
  for (const b of xs) for (const t of m.tags) assert.ok(b.num[2] <= t[0] || b.num[0] >= t[2] || b.num[3] <= t[1] + 1 || b.num[1] >= t[3] - 1, `${b.text} 和目标的字压在一起：${JSON.stringify([b.num, t])}`);
  assert.equal(m.zero, false);
});
const owe = (...list) => r.ev(`localStorage.setItem('workbench-water',${JSON.stringify(JSON.stringify(list))})`), said = t => r.until(`document.querySelector('.k-toast.open')?.innerText.includes(${JSON.stringify(t)})`, t);
const CUPS = '/api/body/water', litres = n => r.until(`/喝水\\s*${n}\\s*\\//.test(document.querySelector('.hm-act').innerText)`, `${n} L`), iso = n => new Date(Date.now() + n * 864e5).toLocaleDateString('sv');
T('喝一瓶时顺带补上昨天欠的：另说一句；撤销只撤刚点的那瓶，算在点的那天', async () => {
  await r.open(PC);
  await owe({ id: 'old-a', dir: 1, day: iso(-1), bad: true });
  await click('.hm-act [aria-label="喝一瓶"]');
  await said('记了一瓶水。补记了一瓶水，算在点的那天');
  await r.ev("[...document.querySelectorAll('.k-toast.open button')].find(b=>b.innerText.includes('撤销')).click()");
  await said('撤销了');
  assert.deepEqual(r.posts.map(([p, b]) => [p, b.day]), [[CUPS, iso(-1)], [CUPS, iso(0)], [CUPS + '/undo', iso(0)]]);
});
for (const stored of [true, false]) T(`喝水头一次就回 502（其实${stored ? '存上了' : '没存上'}）：原来那个号再问一次，只多一瓶；一直 502 就留着，不叫再点`, async () => {
  const got = new Set();
  let bad = 1; // 还要坏几次
  r.hook = (p, b) => { // 和后端一样：同一个号只记一次
    if (p !== CUPS || b === undefined) return null;
    const down = bad-- > 0;
    if ((!down || stored) && !got.has(b.request_id)) { got.add(b.request_id); (r.api['/api/body'] = structuredClone(r.api['/api/body'])).rings.water.value += 500; }
    return down ? [502, {}] : [200, { ok: true }];
  };
  const ids = () => r.posts.map(([, b]) => b.request_id), kept = () => r.ev("JSON.parse(localStorage.getItem('workbench-water')||'[]').length");
  await r.open(PC);
  await click('.hm-act [aria-label="喝一瓶"]');
  await said('记了一瓶水');
  await litres(2);
  assert.deepEqual([ids().length, new Set(ids()).size, await kept()], [2, 1, 0]);
  bad = 1e9;
  await click('.hm-act [aria-label="喝一瓶"]');
  await said('先留在这台设备上，连上会自己补存，不用再点');
  assert.deepEqual([ids().length, new Set(ids()).size, await kept()], [4, 2, 1]);
  bad = 0;
  await r.open(PC, { keep: true });
  await said('补记了一瓶水');
  await litres('2\\.5');
  assert.deepEqual([new Set(ids()).size, await kept()], [2, 0]);
});
T('喝水加一杯、撤销，都写进去', async () => {
  await home();
  assert.match(await text('.hm-act'), /喝水\s*1\.5\s*\/ 2\.5 L/);
  await click('.hm-act [aria-label="喝一瓶"]');
  await r.until("/喝水\\s*2\\s*\\//.test(document.querySelector('.hm-act').innerText)", '变 2 L');
  await r.until("document.querySelector('.k-toast.open button')");
  await click('.k-toast.open button');
  await r.until("/喝水\\s*1\\.5/.test(document.querySelector('.hm-act').innerText)", '撤销后 1.5 L');
  await posted(2);
  assert.deepEqual(r.posts.map(x => x[0]), ['/api/body/water', '/api/body/water/undo']);
});
T('记体重：写进去，日期跟着变', async () => {
  await home();
  assert.match(await text('.hm-act'), /近期没记[\s\S]*上次/);
  await click('.hm-act [aria-label="记一次体重"]');
  await r.ev("(i=>{i.value='230.5'})(document.querySelector('.k-sheet input'))");
  await click('.k-sheet button[type=submit]');
  await r.until("!document.querySelector('.k-sheet')&&!/近期没记/.test(document.querySelector('.hm-act').innerText)", '记上了');
  await posted(1);
  assert.equal(r.posts[0][1].kg, 230.5);
});
T('记体重：上限和后端一样是 250；后端说不收，写一句人话', async () => {
  await home();
  r.why['/api/body/weight'] = [{ type: 'less_than_equal', loc: ['body', 'kg'], msg: '编的' }];
  await click('.hm-act [aria-label="记一次体重"]');
  assert.equal(await r.ev("document.querySelector('.k-sheet input').max"), '250');
  await r.ev("(i=>{i.value='222'})(document.querySelector('.k-sheet input'))");
  await click('.k-sheet button[type=submit]');
  await r.until("document.querySelector('.k-sheet [role=alert]').textContent", '说了原因');
  assert.equal(await text('.k-sheet [role=alert]'), '没记上：没改成，稍后再试');
});
const aim = () => r.ev("(e=>e&&{see:e.checkVisibility(),text:e.innerText.replace(/\\s+/g,' ').trim(),bar:e.querySelector('i>i').getBoundingClientRect().width/e.querySelector('i').getBoundingClientRect().width,w:e.querySelector('i').getBoundingClientRect().width})([...document.querySelectorAll('.hm-act .k-well')].at(-1).querySelector('.k-prog'))");
for (const [name, size] of [['电脑', PC], ['矮笔记本', [1366, 768]], ['手机', PHONE]]) T(`体重格一眼看到离目标还有多远（${name}）；日期照旧`, async () => {
  const body = size === PHONE ? () => click('.hm-views button:nth-of-type(2)') : () => {};
  await home({}, size);
  await body();
  const a = await aim();
  assert.ok(a?.see, '不点「记一次体重」就看得到');
  assert.match(a.text, /差 6.5 kg/); // 编的：起点 333，目标 323 到 325，已经减了 1.5
  assert.ok(Math.abs(a.bar - .2) < .02 && a.w >= 20, JSON.stringify(a));
  assert.match(await text('.hm-act'), /近期没记[\s\S]*上次 \d+\/\d+/);
  Object.assign(r.api['/api/body'], { lost: 8.4, progress: .93 });
  await home({}, size);
  await body();
  assert.match((await aim()).text, /到目标了/);
});
T('没有目标、没有进度、没称过：体重格不画进度，也不写 0', async () => {
  for (const x of [{ goal: null, lost: null, progress: null }, { progress: undefined }, { lost: undefined }, { weights: [], last_weight_date: null, lost: 0, progress: 0 }]) {
    r.reset();
    Object.assign(r.api['/api/body'], x);
    await home();
    assert.equal(await aim(), null, JSON.stringify(x));
    assert.doesNotMatch(await r.ev("[...document.querySelectorAll('.hm-act .k-well')].at(-1).innerText"), /(^|[^\d.])0 ?kg|差|NaN/);
  }
});
T('连点打勾再取消：先发的那次回来，不翻回已勾、不弹「做完了」', async () => {
  await home();
  await r.ev("{const f=window.fetch;let n=0;window.fetch=async(a,o)=>{const x=await f(a,o);if(o?.method==='POST'&&!n++)await new Promise(k=>setTimeout(k,500));return x}}");
  const box = "[...document.querySelectorAll('.hm-today .k-row')].find(b=>b.textContent.includes('补完评测表')).querySelector('.k-check')";
  await r.ev(`${box}.click();${box}.click();window.__seen=[];(function f(){__seen.push(${box}.getAttribute('aria-checked')+(document.querySelector('.k-toast.open')?.textContent??''));requestAnimationFrame(f)})()`);
  await posted(2);
  await r.ev('new Promise(k=>setTimeout(k,500))');
  assert.deepEqual(await r.ev('[...new Set(__seen)]'), ['false']);
  assert.deepEqual(r.posts.map(x => x[1].done), [true, false]);
});
// 连点、写失败：fate 是每一下写的下场（1 记上、0 没记上），每下隔开 200 毫秒回来；bad 是写完那次重读里读不到的接口。
// 记下勾的样子变过几次、提示条一共弹了几次、写的什么
const BOX = "[...document.querySelectorAll('.hm-today .k-row')].find(b=>b.textContent.includes('补完评测表')).querySelector('.k-check')";
// 页面不许有报错；写入和重读返回 500 是上面故意造的，只放过写着这几个接口的那几句
function noErrs(errs, made, bad = []) { assert.deepEqual(errs.filter(x => ![...made, ...bad.map(p => `${p} 500`)].some(m => x.includes(m))), []); }
async function clicks(fate, bad = []) {
  await home();
  await r.ev(`{const f=window.fetch,fate=${JSON.stringify(fate)};let n=0,wrote=0;window.__read=0;window.fetch=async(a,o)=>{
    if(o?.method==='POST'){const ok=fate[n++];await new Promise(k=>setTimeout(k,200));wrote++;return ok===0?new Response('{}',{status:500}):f(a,o)}
    if(wrote&&/api\\/log/.test(a))__read++;
    if(wrote&&${JSON.stringify(bad)}.some(u=>String(a).startsWith(u)))return new Response('{}',{status:500});
    return f(a,o)}}`);
  await r.ev(`{window.__box=[];window.__say=[];const t=k=>k.textContent.replace('撤销','').trim();
    new MutationObserver(l=>{for(const m of l)for(const e of m.addedNodes){const k=(e.closest?e:e.parentElement)?.closest('.k-toast');if(k&&e.tagName==='SPAN')__say.push(t(e))}}).observe(document.body,{childList:true,subtree:true});
    ${fate.map(() => `${BOX}.click();`).join('')}
    (function f(){const v=${BOX}.getAttribute('aria-checked');if(__box.at(-1)!==v)__box.push(v);requestAnimationFrame(f)})()}`);
  await r.until('__read>0', '写完重读');
  await r.ev('new Promise(k=>setTimeout(k,400))');
  noErrs(await r.ev('__errs'), fate.includes(0) ? ['/api/log/done 500'] : [], bad);
  return r.ev('({box:__box,say:__say})');
}
const DID = '做完了：补完评测表', NOT = '没记上，稍后再点一次', KEPT = '没改成，稍后再点一次';
for (const [name, fate, box, say, on] of [
  ['点一下、记上了', [1], ['true'], [DID], true], ['点一下、没记上', [0], ['true', 'false'], [NOT], false],
  ['勾了又取消、都记上了', [1, 1], ['false'], [], false], ['勾了又取消、两下都没记上', [0, 0], ['false'], [KEPT], false], ['勾了又取消、只有第二下没记上', [1, 0], ['false', 'true'], [KEPT], true],
  ['点三下、第一下没记上', [0, 1, 1], ['true'], [DID], true], ['点三下、第二下没记上', [1, 0, 1], ['true'], [DID], true], ['点三下、第三下没记上', [1, 1, 0], ['true', 'false'], [NOT], false],
]) for (const [how, bad] of [['好的', []], ['也失败', ['/api/today', '/api/log', '/api/week']], ['时只有打勾记录没读到', ['/api/log']]]) T(`打勾：${name}，重读${how}：画面和服务器一样，提示只说最后一下`, async () => {
  assert.deepEqual(await clicks(fate, bad), { box, say });
  assert.equal(r.api['/api/log'].some(x => x.title === '补完评测表'), on, '服务器上的');
});
T('打勾没记上，再点一次记上了，还能撤销', async () => {
  await home();
  r.broken.add('/api/log/done');
  await r.ev(`${BOX}.click()`);
  await r.until("/没记上/.test(document.querySelector('.k-toast.open')?.textContent)", '说一声');
  assert.equal(await r.ev(`${BOX}.getAttribute('aria-checked')`), 'false');
  r.broken.clear();
  await r.ev(`${BOX}.click()`);
  await r.until("/做完了/.test(document.querySelector('.k-toast.open')?.textContent)", '再点记上了');
  await click('.k-toast.open button');
  await posted(2);
  await r.until(`${BOX}.getAttribute('aria-checked')==='false'`, '撤销');
  assert.deepEqual(r.posts.map(x => x[1].done), [true, false]);
});
T('详情弹窗里打的勾也算最后一下：主页先点的那下晚回来，不再说话', async () => {
  await home();
  await r.ev("{const f=window.fetch;let n=0;window.fetch=async(a,o)=>{const x=await f(a,o);if(o?.method==='POST'&&!n++)await new Promise(k=>setTimeout(k,600));return x}}");
  await r.ev(`window.__say=[];new MutationObserver(l=>{for(const m of l)for(const e of m.addedNodes)if(e.tagName==='SPAN'&&e.parentElement?.closest('.k-toast'))__say.push(e.textContent)}).observe(document.body,{childList:true,subtree:true});${BOX}.click();${BOX}.closest('.k-row').querySelector('.k-row-t').click()`);
  await r.until("document.querySelector('#scrim.on')", '详情弹窗');
  await r.ev("[...document.querySelectorAll('#scrim button')].find(b=>/取消|没做完|撤/.test(b.textContent)).click()");
  await posted(2);
  await r.ev('new Promise(k=>setTimeout(k,500))');
  assert.equal(await r.ev(`${BOX}.getAttribute('aria-checked')`), 'false');
  assert.deepEqual(await r.ev('__say'), []);
});
T('离开主页：悬停提示收掉；点了前沿马上切走，讲解层不挂到新页面', async () => {
  await home();
  await r.ev("document.querySelector('.hm-today .k-week>div').dispatchEvent(new PointerEvent('pointerenter'))");
  await r.until("document.querySelector('.k-tip.open')", '提示出来');
  await r.ev("location.hash='#/week'"); // 路过
  await r.until("!document.querySelector('.hm')", '走了');
  await r.ev('new Promise(k=>setTimeout(k,300))');
  assert.equal(await r.ev("!!document.querySelector('.k-tip.open')"), false, '提示');
  r.slow['/pages/radar.js'] = 500;
  await home();
  await r.ev("document.querySelector('.hm-radar .k-lead').click();location.hash='#/week'"); // 路过
  await r.until("!document.querySelector('.hm')", '走了');
  await r.ev('new Promise(k=>setTimeout(k,1200))');
  assert.ok(await r.ev("performance.getEntriesByName(location.origin+'/pages/radar.js').length"), '讲解层的代码真的到了');
  assert.equal(await r.ev("document.querySelectorAll('.pg-radar:not(.page)').length"), 0, '讲解层');
});
T('前沿：点一条开居中讲解层，翻条、标已读、后退键关掉、刷新后还开着', async () => {
  await home();
  assert.match(await text('.hm-radar'), /今天 21 条，没看 21 条/);
  await click('.hm-radar .k-lead');
  await r.until("document.querySelector('.pg-radar dialog.reader[open]')", '讲解层');
  const firstId = await r.ev("document.querySelector('.pg-radar dialog.reader')?.dataset.now");
  await r.until("/没看 20 条/.test(document.querySelector('.hm-radar').innerText)", '少了一条没看的');
  for (const end = Date.now() + 4000; Date.now() < end && !r.posts.length;) await r.ev('new Promise(k=>setTimeout(k,25))');
  assert.ok(r.posts.some(([p, b]) => /\/state$/.test(p) && b.is_read === true));
  // 下一条 -> 上一条
  await click('.pg-radar dialog.reader .turn-b.after');
  await r.until(`document.querySelector('.pg-radar dialog.reader')?.dataset.now !== ${JSON.stringify(firstId)}`, '翻到下一条');
  await r.until("/没看 19 条/.test(document.querySelector('.hm-radar').innerText)", '下一条也记看过');
  await click('.pg-radar dialog.reader .turn-b.before');
  await r.until(`document.querySelector('.pg-radar dialog.reader')?.dataset.now === ${JSON.stringify(firstId)}`, '翻回上一条');
  // 改回没看 -> 首页没看条数跟着加 1，再标回看过 -> 跟着减 1
  await click('.pg-radar dialog.reader [data-act=read]');
  await r.until("/没看 20 条/.test(document.querySelector('.hm-radar').innerText)", '改回没看后首页跟着变');
  await click('.pg-radar dialog.reader [data-act=read]');
  await r.until("/没看 19 条/.test(document.querySelector('.hm-radar').innerText)", '标回看过后首页跟着变');
  // 刷新后讲解层还开着
  await r.ev('window.__before = 1');
  await r.cdp.send('Page.reload');
  await r.until("!window.__before && !!document.querySelector('.pg-radar dialog.reader[open]')", '刷新后接着开');
  assert.equal(await r.ev("document.querySelector('.pg-radar dialog.reader')?.dataset.now"), firstId);
  // 后退键关掉讲解层并留在首页
  await r.ev('history.back()');
  await r.until("!document.querySelector('.pg-radar dialog.reader[open]')", '后退键关掉');
  assert.equal(await r.ev("location.hash || '#/'"), '#/');
  assert.match(await text('.hm-radar'), /没看 19 条/);
  assert.ok(await seen('.hm-radar a[href="#/radar"]'));
});
T('前沿：有深拆又收藏过的一条，从首页点开就有正文、原仓库按钮和「已收进选题库」，读出来才算看过', async () => {
  const id = 'creator-1', ITEM = `/api/radar/items/${id}`, first = r.api['/api/radar/domains'].domains[0].items[0];
  first.saved_to_topic = true;
  assert.equal(first.has_deep_dive, true, '样例里这条有深拆');
  for (const d of r.api['/api/radar/domains'].domains.slice(1)) for (const o of d.items) o.has_deep_dive = false; // 翻到的下一条在别的领域，让它没有深拆
  r.broken.add(ITEM);
  await home();
  await click('.hm-radar .k-lead');
  const LAYER = '.pg-radar dialog.reader';
  await r.until(`/深拆没读到/.test(document.querySelector('${LAYER} .deep')?.innerText)`, '没读到就写没读到');
  assert.doesNotMatch(await text(`${LAYER} .deep`), /这条还没有深拆/);
  await r.ev('new Promise(k=>setTimeout(k,300))');
  assert.match(await text('.hm-radar'), /没看 21 条/, '没读到不算看过');
  assert.deepEqual(r.posts, [], '没读到不写「看过」');
  r.broken.delete(ITEM);
  await r.ev(`[...document.querySelectorAll('${LAYER} .deep button')].find(b=>/再试一次/.test(b.textContent)).click()`);
  await r.until(`/讲它解决什么麻烦/.test(document.querySelector('${LAYER} .deep')?.innerText)`, '正文');
  await r.until("/没看 20 条/.test(document.querySelector('.hm-radar').innerText)", '读出来才算看过');
  await posted(1);
  assert.deepEqual(r.posts, [[`${ITEM}/state`, { is_read: true }]]);
  assert.match(await text(`${LAYER} .acts`), /已收进选题库/);
  assert.equal(await r.ev(`[...document.querySelectorAll('${LAYER} .acts a')].find(a=>/打开原仓库/.test(a.textContent))?.href`), first.url);
  assert.doesNotMatch(await text(`${LAYER} .acts`), /排队深拆/);
  // 没有深拆的一条：写还没有深拆，点开就算看过
  await click(`${LAYER} .turn-b.after`);
  await r.until(`/这条还没有深拆/.test(document.querySelector('${LAYER} .deep')?.innerText)`, '没有深拆的那条');
  await r.until("/没看 19 条/.test(document.querySelector('.hm-radar').innerText)", '点开就算看过');
});
T('前沿：存失败和重开「改回没看」的条目时，首页没看条数回到正确值；后台刷新后关层焦点回原卡', async () => {
  await home();
  assert.match(await text('.hm-radar'), /今天 21 条，没看 21 条/);
  // 1. 存 is_read 失败：首页没看条数回退到 21
  await r.ev(`{const f=window.fetch;window.__failState=true;window.fetch=(u,o)=>window.__failState&&/\\/api\\/radar\\/items\\/.+\\/state$/.test(String(u))?Promise.resolve(new Response('{"detail":"磁盘满"}',{status:500,headers:{'content-type':'application/json'}})):f(u,o)}`);
  await click('.hm-radar .k-lead');
  await r.until("!!document.querySelector('.pg-radar dialog.reader .say.bad')", '存失败提示');
  await r.until("/没看 21 条/.test(document.querySelector('.hm-radar').innerText)", '存失败后首页没看条数回退');
  await click('.pg-radar dialog.reader [data-act=close]');
  await r.until("!document.querySelector('.pg-radar dialog.reader[open]')", '关层');

  // 2. 正常打开再改回没看，关掉后再点开同一条：首页没看条数保持 21 不错减
  await r.ev('window.__failState=false');
  await click('.hm-radar .k-lead');
  await r.until("document.querySelector('.pg-radar dialog.reader [data-act=read]')?.textContent.includes('改回没看')", '自动看过');
  await click('.pg-radar dialog.reader [data-act=read]');
  await r.until("document.querySelector('.pg-radar dialog.reader [data-act=read]')?.textContent.includes('标成看过')", '改回没看');
  await r.until("/没看 21 条/.test(document.querySelector('.hm-radar').innerText)", '改回没看后 21 条');
  await click('.pg-radar dialog.reader [data-act=close]');
  await r.until("!document.querySelector('.pg-radar dialog.reader[open]')", '关层');
  await click('.hm-radar .k-lead');
  await r.until("!!document.querySelector('.pg-radar dialog.reader[open]')", '再次打开');
  await r.ev('new Promise(k=>setTimeout(k,200))');
  assert.match(await text('.hm-radar'), /没看 21 条/, '重开留着没看的条目不应把首页没看数减掉');

  // 3. 讲解层开着时后台 SSE 刷新替换了 .hm-radar，关层后焦点仍回到首页前沿卡条目按钮
  for (const s of r.streams) s.write('data: {"kind":"radar"}\n\n');
  await r.ev('new Promise(k=>setTimeout(k,350))');
  await click('.pg-radar dialog.reader [data-act=close]');
  await r.until("!document.querySelector('.pg-radar dialog.reader[open]')", '关层');
  assert.equal(await r.ev("!!document.activeElement?.closest('.hm-radar') && document.activeElement.matches('.k-lead, .k-item')"), true, '后台刷新后关层焦点回到首页前沿卡条目');
});
// 抓榜时几秒推一次、每次有一条变了：整张卡换掉，人正看着、正停着的地方不能动
T('前沿：后台换了别的条目，焦点还在原来那条，换了位置也跟着；封面没变的头条不重新排', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-push-')), url = '/api/radar/media/push.svg', all = () => r.api['/api/radar/domains'].domains.flatMap(d => d.items);
  try {
    r.files[url] = path.join(dir, 'push.svg');
    fs.writeFileSync(r.files[url], '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="400"><rect width="1200" height="400" fill="#336699"/></svg>');
    for (const o of all()) Object.assign(o, { one_liner: `编的 ${o.id}`, cover_url: url, cover_kind: 'readme', cover_w: 1200, cover_h: 400 });
    await home();
    await r.until("document.querySelector('.hm-radar .k-lead .k-art')?.style.getPropertyValue('--ar')", '头条封面排好');
    const lead = "(e=>[e.className,e.style.getPropertyValue('--cover'),e.querySelector('.k-art').style.getPropertyValue('--ar'),e.querySelector('.k-art').offsetHeight])(document.querySelector('.hm-radar .k-lead'))";
    const was = await r.ev(lead), name = await r.ev("(e=>{e.focus();return e.querySelector('.k-item-t').textContent})(document.querySelectorAll('.hm-radar .k-item')[1])");
    assert.equal(was[2], '3');
    // 换上去的那一刻就要排好，等图再读一遍就是闪一下
    await r.ev(`window.__seen=[];new MutationObserver(ms=>{if(ms.some(m=>[...m.addedNodes].some(n=>n.matches?.('.hm-radar'))))__seen.push(${lead})}).observe(document.querySelector('.hm-radar').parentNode,{childList:true})`);
    const push = async n => { for (const s of r.streams) s.write('data: {"kind":"radar"}\n\n'); await r.until(`__seen.length===${n}`, `第 ${n} 次换卡`); };
    const at = () => r.ev("document.activeElement?.querySelector?.('.k-item-t')?.textContent ?? '（焦点不在条目上）'");
    r.api['/api/radar/domains'].date = '2026-03-06';
    await push(1);
    assert.equal(await at(), name);
    assert.deepEqual((await r.ev('__seen'))[0], was);
    // 停着的那条升成头条
    r.api['/api/radar/domains'].top = (({ domain, id }) => ({ domain, id }))(all().find(o => name.includes(o.id)));
    await push(2);
    assert.equal(await r.ev("document.querySelector('.hm-radar .k-lead .k-item-t').textContent"), name, '升成头条了');
    assert.equal(await at(), name);
    // 停在「全部」上也一样
    await r.ev("document.querySelector('.hm-radar .k-card-h a').focus()");
    r.api['/api/radar/domains'].date = '2026-03-07';
    await push(3);
    assert.equal(await r.ev("document.activeElement.matches('.hm-radar .k-card-h a')"), true, '焦点还在「全部」');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
// ===== 首页前沿卡：推一次之后，和同样数据新开一页看到的一样 =====
const CARDS = "[...document.querySelectorAll('.hm-radar .k-lead, .hm-radar .k-item')]";
const push = async () => { // 等整张卡换好
  await r.ev("window.__card=document.querySelector('.hm-radar')");
  for (const s of r.streams) s.write('data: {"kind":"radar"}\n\n');
  await r.until("__card!==document.querySelector('.hm-radar')", '换卡');
};
const looks = async () => { // 每条的图、底色、比例、版式；等图都有了结果再看
  await r.until(`${CARDS}.every(b=>{const a=b.querySelector('.k-art'),i=a.querySelector('img');return !i||i.complete&&i.naturalWidth&&a.style.getPropertyValue('--ar')})`, '图都排好');
  return r.ev(`${CARDS}.map(b=>{const a=b.querySelector('.k-art'),i=a.querySelector('img');return [b.dataset.id,b.className,b.style.cssText,a.className,a.style.cssText,i&&i.getAttribute('src')]})`);
};
const freshly = async what => { const now = await looks(); await home(); assert.deepEqual(now, await looks(), what); return now; };
const pictures = async fn => { // 画几张不同颜色、不同比例的图
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-pic-'));
  try {
    for (const [name, w, h, fill] of [['tall', 200, 600, '#cc3322'], ['wide', 1200, 400, '#336699'], ['both', 600, 400, '#228855'], ['one', 800, 400, '#884499'], ['two', 500, 500, '#aa7711']]) {
      const f = r.files[`/api/radar/media/${name}.svg`] = path.join(dir, `${name}.svg`);
      fs.writeFileSync(f, `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${fill}"/></svg>`);
    }
    await fn();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};
const radarList = () => r.api['/api/radar/domains'];
const item = id => radarList().domains.flatMap(d => d.items).find(o => o.id === id);
const cover = (id, name, avatar = null) => Object.assign(item(id), { cover_kind: 'readme', cover_url: name && `/api/radar/media/${name}.svg`, avatar_url: avatar && `/api/radar/media/${avatar}.svg` });
T('前沿：头条和小条互换、两条共用一张图，推完每条的图、底色、版式都和新开一页一样', () => pictures(async () => {
  cover('creator-1', 'tall'); cover('ai_product-1', 'wide'); cover('ui_design-1', 'both'); cover('learning-1', 'both'); cover('quant-1', 'one'); cover('pkm-1', 'two');
  await home();
  const first = await looks();
  assert.match(first[0][1], /tall/, '头条是竖图');
  assert.equal(new Set(first.map(x => x[5]).filter(Boolean)).size, 5, '五张图都露出来了');
  radarList().date = '2026-03-06'; // 图一张没换
  await push();
  assert.deepEqual(await looks(), first, '图没换');
  await freshly('图没换');
  for (const id of ['ai_product-1', 'creator-1', 'ui_design-1', 'learning-1']) { // 竖换横、横换竖、换成共用的那张、共用的两条互换
    radarList().top = { domain: id.slice(0, -2), id };
    await push();
    assert.equal((await freshly(`${id} 当头条`))[0][0], id);
  }
  cover('learning-1', 'wide'); cover('ai_product-1', 'tall'); // 位置不动，头条换图，换成的那张本来就在小条里
  await push();
  await freshly('位置不动，图换了');
}));
T('前沿：图还在路上或裂了的时候又推一次，退回的头像、底色、比例是现在这条的', () => pictures(async () => {
  for (const id of ['creator-1', 'ai_product-1']) { // 头条、小条
    cover('creator-1', null); cover('ai_product-1', null);
    r.slow['/api/radar/media/bad.svg'] = 900;
    await home();
    cover(id, 'bad', 'wide');
    await push();
    assert.equal(await r.ev(`${CARDS}.find(b=>b.dataset.id==='${id}').querySelector('img').complete`), false, '图还在路上');
    cover(id, 'bad', 'tall');
    await push();
    await r.until(`${CARDS}.find(b=>b.dataset.id==='${id}').querySelector('img')?.getAttribute('src')==='/api/radar/media/tall.svg'`, `${id} 退回现在的头像`);
    await freshly(`${id} 路上又推一次`);
    // 同一张裂图，换到另一条上
    const other = id === 'creator-1' ? 'ui_design-1' : 'creator-1';
    cover(id, null); cover(other, 'bad', 'one');
    await push();
    await r.until(`${CARDS}.find(b=>b.dataset.id==='${other}').querySelector('img')?.getAttribute('src')==='/api/radar/media/one.svg'`, `${other} 退回自己的头像`);
    await freshly(`${other} 用同一张裂图`);
    cover(other, null);
  }
}));
const focused = () => r.ev("(b=>b?.dataset.id?[b.dataset.id,b.querySelector('.k-field').textContent]:null)(document.activeElement)");
T('前沿：标题一样的几条，焦点跟着条目走；改了名、升成头条也跟着；那条没了才落到同一个位置', async () => {
  const same = await (async () => { await home(); return r.ev(`${CARDS}.slice(0,4).map(b=>b.querySelector('.k-item-t').textContent)`); })();
  assert.equal(new Set(same).size, 1, '样例里这几条标题一样');
  const was = await r.ev(`(b=>(b.focus(),[b.dataset.id,b.querySelector('.k-field').textContent]))(${CARDS}[2])`);
  item('workbench-3').score--;
  await push();
  assert.deepEqual(await focused(), was, '标题一样');
  item(was[0]).one_liner = '编的新名字';
  await push();
  assert.deepEqual(await focused(), was, '改了名');
  radarList().top = { domain: was[0].slice(0, -2), id: was[0] };
  await push();
  assert.deepEqual(await focused(), was, '升成头条');
  assert.equal(await r.ev("document.activeElement.matches('.k-lead')"), true);
  radarList().top = { domain: 'creator', id: 'creator-1' };
  await push();
  assert.deepEqual(await focused(), was, '又回到小条');
  const at = await r.ev(`${CARDS}.indexOf(document.activeElement)`);
  for (const d of radarList().domains) d.items = d.items.filter(o => o.id !== was[0]);
  await push();
  assert.notEqual((await focused())?.[0], was[0]);
  assert.equal(await r.ev(`${CARDS}.indexOf(document.activeElement)`), at, '没了就落到同一个位置');
});
T('前沿：同一条在两个领域都有，焦点留在原来那个领域；关掉讲解层也回到点开的那一张', async () => {
  const [a, b] = radarList().domains;
  b.items[0] = { ...a.items[0], domain: b.id };
  await home();
  const twice = await r.ev(`${CARDS}.filter(b=>b.dataset.id==='creator-1').map(b=>b.querySelector('.k-field').textContent)`);
  assert.equal(new Set(twice).size, 2, '两个领域各露一张');
  const pick = `${CARDS}.filter(b=>b.dataset.id==='creator-1')`;
  for (const [n, field] of twice.entries()) {
    await r.ev(`${pick}[${n}].focus()`);
    item('workbench-3').score--;
    await push();
    assert.deepEqual(await focused(), ['creator-1', field]);
    await r.ev(`${pick}[${n}].click()`);
    await r.until("!!document.querySelector('.pg-radar dialog.reader[open]')", '讲解层');
    item('workbench-3').score--;
    await push();
    await click('.pg-radar dialog.reader [data-act=close]');
    await r.until("!document.querySelector('.pg-radar dialog.reader[open]')", '关层');
    assert.deepEqual(await focused(), ['creator-1', field], '关掉后');
  }
  // 标题一样的另一条：关掉后也回到自己那张
  await r.ev(`${CARDS}.find(b=>b.dataset.id==='ui_design-1').click()`);
  await r.until("!!document.querySelector('.pg-radar dialog.reader[open]')", '讲解层');
  item('workbench-3').score--;
  await push();
  await click('.pg-radar dialog.reader [data-act=close]');
  await r.until("!document.querySelector('.pg-radar dialog.reader[open]')", '关层');
  assert.equal((await focused())?.[0], 'ui_design-1');
});

// ===== 讲解层：写什么只由列表、手里、在不在读推出来。首页和前沿页用同一层，两页都过一遍 =====
const LAYER = '.pg-radar dialog.reader', DEEP = { tldr: '编的刚做好的深拆', sections: [], terms: [], how_steps: [], links: [] };
for (const [where, hash] of [['首页', ''], ['前沿页', '#/radar']]) {
  const says = (re, what = String(re)) => r.until(`${re}.test(document.querySelector('${LAYER} .read')?.innerText)`, what);
  const asked = n => r.until(`g.n===${n}`, `第 ${n} 次读`);
  const nudge = () => { item('workbench-3').score--; for (const s of r.streams) s.write('data: {"kind":"radar"}\n\n'); };
  const again = () => r.ev(`[...document.querySelectorAll('${LAYER} .read button')].find(b=>/再试一次/.test(b.textContent)).click()`);
  const acts = () => r.ev(`[...document.querySelectorAll('${LAYER} :is([data-act=read],.acts button)')].map(b=>b.textContent)`);
  // 点开头条，单条的读全扣住；deep：列表说有没有深拆
  const opened = async (deep, size) => {
    const a = item('creator-1');
    Object.assign(a, { has_deep_dive: deep, is_read: true });
    await home({ hash }, size);
    await r.ev(`${HOLD};window.g=hold(READS);window.__first=new Promise(ok=>(function f(){document.querySelector('${LAYER}[open] [data-act=close]')?ok(mid('close')):requestAnimationFrame(f)})());
      window.mid=act=>{const b=document.querySelector('${LAYER} [data-act='+act+']').getBoundingClientRect();return [b.left+b.width/2,b.top+b.height/2].map(v=>Math.round(v*10)/10)};void 0`);
    await click(hash ? '.pg-radar .lead[data-id]' : '.hm-radar .k-lead');
    await r.until(`document.querySelector('${LAYER}[open]')?.dataset.now==='creator-1'`, '讲解层');
    return a;
  };
  const withdraw = async () => { // 从列表里撤掉，等讲解层知道
    radarList().domains[0].items.shift();
    radarList().top = null;
    nudge();
    await r.until(`document.querySelector('${LAYER} .sheet-h span').textContent===''`, '列表里没有了');
  };
  const motion = value => r.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] }); // 测试台默认减少动效
  const L = (name, fn, after) => T(`讲解层（${where}）：${name}`, async t => {
    if (after) t.after(after);
    radarList().date = '2026-03-06';
    r.api['/api/radar/days'] = { today: '2026-03-06', latest: '2026-03-06', days: [{ day: '2026-03-06', total: 21, unread: 21 }] };
    await fn();
    assert.equal(await r.ev(`g.open===0&&/正在读/.test(document.querySelector('${LAYER}')?.innerText)`), false, '没有在途请求还写着正在读');
    assert.deepEqual(await r.ev('__errs'), []);
  });
  const mouse = (type, [x, y]) => r.cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  const shutGone = what => r.until(`!document.querySelector('${LAYER}')`, what, 1500);
  // 按下和松开之间换新：标题栏（标看过那一下）、整张重画（后台刷新换了说明）
  const SWAP = {
    标题栏换新: async () => {
      await click(`${LAYER} [data-act=read]`);
      await r.until(`/标成看过/.test(document.querySelector('${LAYER} [data-act=read]').innerText)`, '标题栏换了');
    },
    整张重画: async () => {
      item('creator-1').one_liner = '后台刚换上的一句';
      nudge();
      await says(/后台刚换上的一句/);
    },
  };
  for (const [how, swap] of Object.entries(SWAP)) for (const [act, name] of [['close', '关上'], ['save', '收进选题库']]) {
    L(`按住「${name}」时${how}，松开照样算数，焦点还在它上面`, async () => {
      item('creator-1').saved_to_topic = false;
      await opened(true);
      await r.ev("g.free('real')");
      await says(/讲它解决什么麻烦/);
      await r.ev(`Promise.all(document.querySelector('${LAYER}').getAnimations().map(a=>a.finished)).then(()=>{window.b=document.querySelector('${LAYER} [data-act=${act}]')})`);
      const at = await r.ev(`mid('${act}')`);
      await mouse('mousePressed', at);
      assert.equal(await r.ev('document.activeElement===b'), true, '先得真按在它上面');
      await swap();
      assert.deepEqual(await r.ev(`[b.isConnected,document.querySelector('${LAYER} [data-act=${act}]')===b,document.activeElement===b]`), [true, true, true], '还在页面里、还是同一个、焦点还在');
      assert.deepEqual(await r.ev(`mid('${act}')`), at, '没挪地方');
      await mouse('mouseReleased', at);
      if (act === 'close') return shutGone('松开就关上');
      await r.until(`/已收进选题库/.test(document.querySelector('${LAYER} .acts').innerText)`, '收进去了', 1500);
      assert.deepEqual(r.posts.filter(([, b]) => 'saved_to_topic' in b), [['/api/radar/items/creator-1/state', { saved_to_topic: true }]]);
    });
  }
  L('按住「收进选题库」时翻到下一条，松开不会存到下一条上', async () => {
    await opened(false);
    const at = await r.ev("mid('save')");
    await mouse('mousePressed', at);
    await r.ev(`document.querySelector('${LAYER}').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}))`);
    await r.until(`document.querySelector('${LAYER}').dataset.now!=='creator-1'`, '翻过去了');
    await mouse('mouseReleased', at);
    await r.ev('new Promise(k=>setTimeout(k,300))');
    assert.deepEqual(r.posts.filter(([, b]) => 'saved_to_topic' in b), []);
    await r.ev("while(g.open)g.free('real')");
  });
  // 入场上滑 12px 是有意留的：第一帧就按下、滑完再松开，也要关得掉
  for (const size of [PC, PHONE]) L(`平常动效下，层一出现就按「关上」、滑完再松开，关得掉（${size.join('×')}）`, async () => {
    await motion('no-preference');
    await opened(true, size);
    const at = await r.ev('__first');
    await mouse('mousePressed', at);
    await r.ev(`Promise.all(document.querySelector('${LAYER}').getAnimations().map(a=>a.finished)).then(()=>0)`);
    const slid = at[1] - (await r.ev("mid('close')"))[1];
    assert.ok(slid > 1 && slid <= 12.5, `第一帧到滑完差 ${slid}px，应当正在上滑`);
    await mouse('mouseReleased', at);
    await shutGone('松开就关上');
    await r.ev("g.free('real')");
  }, () => motion('reduce'));
  L('一直不回：到点写没读到，「再试一次」能读出来；写也一样有时限', async () => {
    const a = item('creator-1');
    a.saved_to_topic = false;
    await opened(true);
    await says(/正在读深拆/);
    await click(`${LAYER} [data-act=close]`);
    await r.until(`!document.querySelector('${LAYER}')`, '关层');
    await r.ev("g.free('off')");
    // 时限照记，只是走快些
    await r.ev('window.__limit=[];{const t=AbortSignal.timeout.bind(AbortSignal);window.__slow=()=>{AbortSignal.timeout=t};AbortSignal.timeout=n=>(__limit.push(n),t(500))}window.w=hold(WRITES)');
    await r.ev("document.querySelector('.pg-radar .lead[data-id], .hm-radar .k-lead').click()");
    await says(/深拆没读到：等太久没回话[\s\S]*再试一次/);
    await click(`${LAYER} [data-act=save]`);
    await r.until(`/没存上：等太久没回话/.test(document.querySelector('${LAYER} .say').innerText)`, '写到点也说一声');
    const limit = await r.ev('__limit');
    assert.ok(limit.length >= 2 && limit.every(n => n >= 5000 && n <= 30000), `时限 ${limit}`);
    await r.ev('__slow()');
    await again();
    await says(/正在读深拆/);
    await r.ev("g.free('real')");
    await says(/讲它解决什么麻烦/);
  });
  L('点开就没读到（断网、500、回空的、回的不是 JSON）：都写没读到，连点两下重试只问一次', async () => {
    await opened(true);
    let n = 1;
    for (const how of ["'off'", "'fail'", '{}', 'null', "'junk'"]) {
      await says(/正在读深拆/);
      await r.ev(`g.free(${how})`);
      await says(/深拆没读到[\s\S]*再试一次/, `${how} 写没读到`);
      assert.doesNotMatch(await text(`${LAYER} .read`), /正在读|还没做好|Failed|undefined|null/, how);
      await r.ev(`{const b=[...document.querySelectorAll('${LAYER} .read button')].find(b=>/再试一次/.test(b.textContent));b.click();b.click()}`);
      assert.equal(await r.ev('g.n'), ++n, `${how} 之后重试`);
    }
    await r.ev("g.free('real')");
    await says(/讲它解决什么麻烦/);
  });
  for (const [name, second, want] of [['补读一次读出来', { deep_dive: DEEP }, /编的刚做好的深拆/], ['补读回来还没有就写还没做好，不再问', {}, /深拆还没做好/]])
    L(`读到一半列表说深拆做好了、旧回答没有正文：${name}`, async () => {
      const a = await opened(false), old = JSON.stringify(a);
      await says(/这条还没有深拆/);
      nudge();
      await asked(1);
      a.has_deep_dive = true;
      nudge();
      await says(/正在读深拆/);
      assert.equal(await r.ev('g.n'), 1, '同时只有一份在读');
      await r.ev(`g.free(${old})`);
      await asked(2);
      await says(/正在读深拆/);
      await r.ev(`g.free(${JSON.stringify({ ...a, ...second })})`);
      await says(want);
      await r.ev('new Promise(k=>setTimeout(k,300))');
      assert.equal(await r.ev('g.n'), 2, '只补一次');
    });
  L('重读过一次、那时还没有深拆，后来列表说做好了：先写正在读，不说还没做好', async () => {
    const a = await opened(false);
    nudge();
    await asked(1);
    await r.ev(`g.free(${JSON.stringify(a)})`);
    a.has_deep_dive = true;
    nudge();
    await asked(2);
    await says(/正在读深拆/);
    await r.ev(`g.free(${JSON.stringify({ ...a, deep_dive: DEEP })})`);
    await says(/编的刚做好的深拆/);
  });
  L('后台重读时这条撤了、没读到：写没读到，失效的按钮撤下来，「再试一次」能读出来', async () => {
    const a = await opened(false);
    nudge();
    await asked(1);
    await withdraw();
    assert.match(await text(`${LAYER} .read`), /编的一句话说明第 1 条/, '读完之前先留着');
    await r.ev("g.free('off')");
    await says(/这一条没读到：网络连接失败[\s\S]*再试一次/);
    assert.deepEqual(await acts(), []);
    assert.ok(await r.ev(`document.querySelector('${LAYER} .read .k-note').getBoundingClientRect().top>=document.querySelector('${LAYER} .read').getBoundingClientRect().top`), '那句话没被标题栏裁掉');
    await again();
    await says(/正在读这一条/);
    await r.ev("g.free('fail')");
    await says(/这一条没读到：读不到[\s\S]*再试一次/);
    await again();
    await r.ev(`g.free(${JSON.stringify(a)})`);
    await says(/编的一句话说明第 1 条/);
    assert.match(String(await acts()), /收进选题库/);
  });
  L('后台重读时这条撤了、回 404：写没有这一条，按钮撤下来', async () => {
    await opened(false);
    nudge();
    await asked(1);
    await withdraw();
    await r.ev("g.free('gone')");
    await says(/没有这一条，可能已经清掉了/);
    assert.deepEqual(await acts(), []);
  });
  L('存到一半这条撤了也没读到：存上、没存上都说一声，不报错', async () => {
    await opened(false);
    await r.ev('window.w=hold(WRITES)');
    nudge();
    await asked(1);
    await withdraw();
    await click(`${LAYER} [data-act=save]`);
    await r.ev("g.free('off')");
    await says(/这一条没读到/);
    await r.ev("w.free('off')");
    await r.until(`/没存上：网络连接失败[\\s\\S]*再存一次/.test(document.querySelector('${LAYER} .say').innerText)`, '说没存上');
    await click(`${LAYER} .say button`);
    await r.until('w.n===2', '又存一次');
    await r.ev('w.free({saved_to_topic:true})');
    await r.until(`/收进选题库了/.test(document.querySelector('${LAYER} .say').innerText)`, '说存上了');
    await says(/这一条没读到/);
  });
  L('读的时候存过：晚到的旧回答不把刚收进选题库的改回去', async () => {
    const a = await opened(false), old = JSON.stringify(a);
    await r.ev('window.w=hold(WRITES)');
    nudge();
    await asked(1);
    await withdraw();
    await click(`${LAYER} [data-act=save]`);
    await r.ev('w.free({saved_to_topic:true})');
    await r.until(`/已收进选题库/.test(document.querySelector('${LAYER} .acts').innerText)`, '存上了');
    await r.ev(`g.free(${old})`);
    await r.ev('new Promise(k=>setTimeout(k,200))');
    assert.match(await text(`${LAYER} .acts`), /已收进选题库/);
  });
  for (const how of ['off', 'gone'])
    L(`已经有正文，后台没读到（${how === 'off' ? '断网' : '404'}）：当没发生，撤了也不动`, async () => {
      await opened(true);
      await r.ev("g.free('real')");
      await says(/讲它解决什么麻烦/);
      nudge();
      await asked(2);
      await r.ev(`g.free('${how}')`);
      await r.ev('new Promise(k=>setTimeout(k,200))');
      await says(/讲它解决什么麻烦/);
      await withdraw();
      await asked(3);
      await r.ev(`g.free('${how}')`);
      await r.ev('new Promise(k=>setTimeout(k,200))');
      const t = await text(LAYER);
      assert.match(t, /讲它解决什么麻烦/);
      assert.doesNotMatch(t, /没读到|没有这一条|正在读/);
    });
}
local.real?.({ T, assert, home, text, seen, PHONE, page: () => r, api: () => r.api, ev: (...a) => r.ev(...a), until: (...a) => r.until(...a) });
// 看得见的字、线、条各占多高：[上, 下]，按上边排
const INK = "const ink=(s,o=[])=>{const el=typeof s==='string'?document.querySelector(s):s,w=document.createTreeWalker(el,4),b=[];while(w.nextNode()){const n=w.currentNode;if(!n.data.trim()||!n.parentElement.checkVisibility())continue;const g=document.createRange();g.selectNodeContents(n);for(const r of g.getClientRects())b.push([r.top,r.bottom])}for(const e of el.querySelectorAll('.k-dial line,.k-spark,.k-cells,.k-prog i,.k-ib,'+(o.join()||'x-x')))if(e.checkVisibility()){const r=e.getBoundingClientRect();b.push([r.top,r.bottom])}return b.sort((x,y)=>x[0]-y[0])};const blank=(s,o)=>{const el=typeof s==='string'?document.querySelector(s):s,q=el.getBoundingClientRect();let at=q.top,max=0;for(const [a,z] of ink(el,o)){max=Math.max(max,a-at);at=Math.max(at,z)}return Math.round(Math.max(max,q.bottom-at))};";
const look = s => r.ev(`(()=>{${INK}return ${s}})()`);
const ALERT = { alerts: [{ id: 'h0', kind: 'dd', text: '编的一条警报，够长，要占一整行。' }] };
for (const [name, size, more] of [['平常', PC, {}], ['矮笔记本', [1366, 768], {}], ['有警报', PC, ALERT], ['大屏有警报', [1912, 914], ALERT]]) T(`前沿小条之间有空，不上下贴着（${name} ${size.join('×')}）`, async () => {
  Object.assign(r.api['/api/quant'] || {}, more);
  const copy = ['给写代码的助手配齐技能和记忆的 ECC', '在画布上直接改 React 页面的 Onlook', '打字闯关背单词，每个词都有发音', '把网页操作交给助手的 browser-use'];
  r.api['/api/radar/domains'].domains.forEach((d, i) => d.items.forEach((it, j) => { it.one_liner = copy[(i + j) % 4]; }));
  await home({}, size);
  await r.until("document.querySelectorAll('.hm-radar .k-items>.k-item').length>2", '前沿');
  if (more.alerts) await r.until("document.querySelector('.q-bar')", '警报条');
  const gaps = await look("(xs=>xs.slice(1).map((e,i)=>Math.round(ink(e)[0][0]-Math.max(...ink(xs[i]).map(x=>x[1])))))([...document.querySelectorAll('.hm-radar .k-items>.k-item')].filter(e=>e.checkVisibility()))");
  assert.ok(gaps.length >= 2 && Math.min(...gaps) >= 9, `间距 ${gaps}`);
}, more.alerts ? OWN : {});
for (const [name, size, more] of [['平常', [1366, 768], {}], ['有警报', [1366, 768], ALERT], ['平常', PC, {}], ['平常', PHONE, {}]]) T(`喝水的分段条看得见，数字、单位、加号都在格子里、互不压（${name} ${size.join('×')}）`, async () => {
  Object.assign(r.api['/api/quant'] || {}, more);
  await home({}, size);
  if (size === PHONE) await click('.hm-views button:nth-of-type(2)');
  if (more.alerts) await r.until("document.querySelector('.q-bar')", '警报条');
  const m = await r.ev("(()=>{const w=document.querySelector('.hm-act .k-well:has(.k-cells)'),b=w.getBoundingClientRect(),at=e=>{const r=e.getBoundingClientRect();return [r.top-b.top,r.bottom-b.top]},n=w.querySelector('.k-num'),g=document.createRange();g.selectNodeContents(n);return {h:b.height,head:at(w.querySelector('.k-well-h')),num:at(g),bar:at(w.querySelector('.k-cells')),text:n.innerText.replace(/\\s+/g,' '),plus:w.querySelector('[aria-label=\"喝一瓶\"]').checkVisibility(),pad:parseFloat(getComputedStyle(n).fontSize)*.36,page:document.documentElement.scrollHeight<=innerHeight}})()");
  assert.ok(m.bar[1] - m.bar[0] > 0, '条的高度');
  assert.equal(Math.round(m.bar[1] - m.bar[0]), 6, '和别的尺寸一样高');
  assert.match(m.text, /1\.5 ?\/ 2\.5 L/);
  const mid = (m.num[0] + m.num[1]) / 2; // 数字的上下边：字身约 0.72 个字号
  assert.ok(m.plus && m.page && m.head[0] >= 0 && m.bar[1] <= m.h && m.head[1] <= mid - m.pad && mid + m.pad + 2 <= m.bar[0], JSON.stringify(m));
}, more.alerts ? OWN : {});
for (const [size, n] of [[[1366, 768], 3], [PC, 4], [[1912, 914], 4], [[1180, 800], 4]]) T(`平常状态前沿列 ${n} 条（${size.join('×')}）`, async () => {
  await home({}, size);
  assert.equal(await r.ev("[...document.querySelectorAll('.hm-radar .k-items>.k-item')].filter(e=>e.checkVisibility()).length"), n);
});
for (const [size, more] of [[[1024, 768], {}], [[900, 800], {}], [[1024, 768], ALERT]]) T(`一次看一格的「资讯」：前沿列 6 条、行距匀，封面贴顶、没有大块空色（${size.join('×')}${more.alerts ? ' 有警报' : ''}）`, async () => {
  Object.assign(r.api['/api/quant'] || {}, more);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-cover-')), url = '/api/radar/media/cover.webp';
  try {
    r.files[url] = path.join(dir, 'cover.svg');
    fs.writeFileSync(r.files[url], '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="#336699"/></svg>');
    r.api['/api/radar/domains'].domains.forEach(d => d.items.forEach(i => Object.assign(i, { cover_url: url, cover_kind: 'social', cover_w: 1200, cover_h: 630 })));
    await home({}, size);
    await click('.hm-views button:nth-of-type(4)');
    await r.until("document.querySelector('.k-lead .k-art img')?.naturalWidth", '头条图');
    if (more.alerts) await r.until("document.querySelector('.q-bar')", '警报条');
    const m = await look("(()=>{const R=e=>e.getBoundingClientRect(),l=document.querySelector('.k-lead'),t=getComputedStyle(l.querySelector('.k-item-t')),w=l.querySelector('.k-why'),b=[[R(l).top,R(l).top],...ink(l),(r=>[r.top,r.bottom])(R(l.querySelector('.k-art img'))),[R(l).bottom,R(l).bottom]].sort((x,y)=>x[0]-y[0]);let y=b[0][1],gap=0;for(const [p,q] of b){gap=Math.max(gap,p-y);y=Math.max(y,q)}const xs=[...document.querySelectorAll('.k-items>.k-item')].filter(e=>e.checkVisibility());return {n:xs.length,step:xs.slice(1).map((e,i)=>R(e).top-R(xs[i]).top),over:xs.filter(e=>e.scrollHeight>e.clientHeight+1).length,top:R(l.querySelector('.k-art img')).top-R(l).top,font:[t.fontSize,t.lineHeight],why:R(w).height/parseFloat(getComputedStyle(w).lineHeight),gap}})()");
    assert.equal(m.n, 6);
    assert.ok(Math.max(...m.step) - Math.min(...m.step) <= 1 && Math.max(...m.step) <= 90 && !m.over, `行距：${JSON.stringify(m)}`);
    assert.ok(m.top <= 1, `封面离顶 ${m.top}`);
    assert.deepEqual(m.font, ['24px', '32px']);
    assert.ok(m.why <= 3.01 && m.gap <= 60, `理由 ${m.why} 行，空色最高一块 ${m.gap}`);
  } finally { fs.rmSync(dir, { recursive: true }); }
}, more.alerts ? OWN : {});
for (const size of [[1024, 768], [900, 800]]) for (const kind of ['图标', '头像']) T(`一次看一格的「资讯」：头条没有封面时，${kind}离边有空、和下面的字左边对齐（${size.join('×')}）`, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-face-')), url = '/api/radar/media/face.webp';
  try {
    r.files[url] = path.join(dir, 'face.svg');
    fs.writeFileSync(r.files[url], '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#336699"/></svg>');
    r.api['/api/radar/domains'].domains.forEach(d => d.items.forEach(i => Object.assign(i, { cover_url: null, cover_kind: null, avatar_url: kind === '头像' ? url : null })));
    await home({}, size);
    await click('.hm-views button:nth-of-type(4)');
    await r.until(kind === '头像' ? "document.querySelector('.k-lead .face img')?.naturalWidth" : "document.querySelector('.k-lead .face .k-icon')", kind);
    const m = await look("(()=>{const R=e=>e.getBoundingClientRect(),l=document.querySelector('.k-lead'),p=R(l.querySelector('.face>*')),t=R(l.querySelector('.k-item-t'));return {left:p.left-R(l).left,top:p.top-R(l).top,right:R(l).right-p.right,text:t.left-R(l).left,under:t.top-p.bottom}})()");
    assert.ok(m.left >= 16 && m.top >= 16 && m.right >= 16 && m.under >= 8 && Math.abs(m.left - m.text) <= 1, JSON.stringify(m));
  } finally { fs.rmSync(dir, { recursive: true }); }
});
for (const [name, size, more] of [['平常', PHONE, {}], ['有警报', PHONE, ALERT], ['矮手机', [390, 700], {}]]) T(`手机「进展」：法语曲线不又高又陡，学习卡没有大块空白，三门课行距均匀（${name} ${size.join('×')}）`, async () => {
  Object.assign(r.api['/api/quant'] || {}, more);
  await home({}, size);
  await click('.hm-views button:nth-of-type(5)');
  await r.until("document.querySelector('.hm .cr .k-prog')&&document.querySelector('.hm .fr .k-link')", '学习卡');
  const o = await look("({fr:blank('.hm .fr'),ro:blank('.hm .ro'),card:blank('.hm-study .k-card-b'),spark:(e=>e?.checkVisibility()?[e.offsetWidth,e.offsetHeight]:null)(document.querySelector('.hm .fr .k-spark')),rows:[...document.querySelectorAll('.hm .cr li')].map(e=>e.getBoundingClientRect().top)})");
  assert.ok(Math.max(o.fr, o.ro, o.card) <= 40, JSON.stringify(o));
  if (o.spark) assert.ok(o.spark[1] <= 80 && o.spark[1] / o.spark[0] <= .56, `曲线 ${o.spark}`);
  const step = o.rows.slice(1).map((y, i) => y - o.rows[i]);
  assert.ok(Math.max(...step) - Math.min(...step) <= 1 && Math.max(...step) <= 60, `行距 ${step}`);
}, more.alerts ? OWN : {});
for (const [name, size, more] of [['平常', PHONE, {}], ['有警报', PHONE, ALERT], ['矮手机', [375, 667], {}]]) T(`手机「身体」：圆环上下和四个小格都不留大块空白（${name} ${size.join('×')}）`, async () => {
  Object.assign(r.api['/api/quant'] || {}, more);
  await home({}, size);
  await click('.hm-views button:nth-of-type(2)');
  await r.until("document.querySelectorAll('.hm-act .k-well').length===4", '四格');
  const o = await look("({act:blank('.hm .act',['.k-well']),wells:[...document.querySelectorAll('.hm-act .k-well')].map(e=>blank(e))})");
  assert.ok(o.act <= 24 && Math.max(...o.wells) <= 44, JSON.stringify(o));
}, more.alerts ? OWN : {});
T('电脑导航：每个页面、同步、问 Claude 都在', async () => {
  await home();
  for (const s of ['week', 'review', 'gym', 'learn', 'french', 'radar']) assert.ok(await r.ev(`[...document.querySelectorAll('.shell a[href="#/${s}"]')].some(e=>e.checkVisibility())`), s); // 路过
  assert.ok(await seen('#sync'), '同步');
  assert.ok(await seen('.chat-fab'), '问 Claude');
});
T('手机底栏五格，更多里有问 Claude；每一块都切得到', async () => {
  await home({}, PHONE);
  assert.deepEqual(await r.ev("[...document.querySelectorAll('#side [data-r]')].filter(e=>e.checkVisibility()).map(e=>e.dataset.r)"), ['today', 'week', 'gym', 'french', 'more']);
  const got = [];
  for (let i = 0; i < 5; i++) { await r.ev(`document.querySelectorAll('.hm-views button')[${i}].click()`); got.push(...await r.ev("[...document.querySelectorAll('.hm-grid>*')].filter(e=>e.checkVisibility()).map(e=>e.dataset.area)")); }
  assert.deepEqual(got.filter(x => !local.AREAS?.includes(x)).sort(), ['active', 'gym', 'load', 'now', 'radar', 'study', 'today'].sort());
  await click('#side [data-r=more]');
  assert.match(await text('#scrim'), /问 Claude/);
});
T('跨过零点自己换到新的一天', async () => {
  await home({ hour: 23.999 });
  const was = await text('.hm h1');
  r.api['/api/today'] = { rows: [['09:00', '10:00', '新的一天第一件', 'flex']] };
  await r.until(`document.querySelector('.hm h1').innerText!==${JSON.stringify(was)}`, '日期换了', 9000);
  await r.until("/新的一天第一件/.test(document.querySelector('.hm-today').innerText)", '安排换了', 12000);
});

// ===== 只坏那一张 =====
const OWNER = { '/api/today': '.hm-today', '/api/route': '.hm-study', '/api/body': '.hm-act', '/api/gym/next': '.hm-gym', '/api/progress': '.hm-load', '/api/radar/domains': '.hm-radar', '/api/review': '.hm-study', '/api/french/today': '.hm-study', ...local.HOME_OWNER };
test('每个接口单独读不到：只坏那一张卡，写「稍后会自动再试」', { timeout: 90_000 }, async () => {
  const bad = [];
  for (const [p, card] of Object.entries(OWNER)) {
    r.reset();
    if (local.HOME_OWNER?.[p]) await r.open(PC); // 这两张从来没配过就不出现：先读到过一次
    r.broken.add(p);
    await r.open(PC, { keep: !!local.HOME_OWNER?.[p] });
    const says = await r.ev("[...document.querySelectorAll('.hm-grid>*')].filter(c=>/稍后会自动再试/.test(c.innerText)).map(c=>'.'+[...c.classList].find(x=>x.startsWith('hm-')))");
    const want = p === '/api/today' ? ['.hm-now', '.hm-today'] : [card];
    if (JSON.stringify([...says].sort()) !== JSON.stringify([...want].sort())) bad.push(`${p}：说读不到的是 ${says.join(' ') || '没有'}`);
  }
  assert.deepEqual(bad, []);
});
T('很长的标题：去掉开头的分类，在断句处收住；点开是全文', async () => {
  const long = '【编的分类】先把上周编的三段稿子各读一遍并且标出不顺口的地方，再挑一段对着镜头录两遍，最后把好的那遍剪出来存进素材夹';
  r.api['/api/today'].rows[3][2] = long;
  await home();
  assert.equal(await text('.hm-now h2'), '先把上周编的三段稿子各读一遍并且标出不顺口的地方，再挑一段对着镜头录两遍');
  await r.ev("[...document.querySelectorAll('.hm-today .k-row-t')].find(b=>/三段稿子/.test(b.textContent)).click()");
  await r.until("/存进素材夹/.test(document.querySelector('#scrim.on')?.innerText)", '详情里是全文');
});
T('下一次练什么：明天的写「明天」和几点；回空算没读到，不说「还没排」', async () => {
  const nx = r.api['/api/gym/next'], d = new Date(Date.now() + 864e5), at = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(x => String(x).padStart(2, '0'));
  nx.day = at.join('-');
  await home();
  assert.match(await text('.hm-gym header'), /明天/);
  r.api['/api/gym/next'] = {};
  await r.open(PC);
  assert.match(await text('.hm-gym'), /读不到下一次练什么，稍后会自动再试/);
  assert.doesNotMatch(await text('.hm-gym'), /还没排/);
});
T('法语读不到，去练的入口还在', async () => { r.broken.add('/api/french/today'); await r.open(PC); assert.match(await text('.fr'), /读不到法语/); assert.ok(await seen('.fr a[href="#/french"]')); }); // 路过
// 一张卡读好几个接口，只有次要的那个坏了：缺的那块要说读不到，别的照画，不拿 0 顶
for (const [p, card, says, not] of [
  ['/api/log', '.hm-today', /读不到打勾记录，稍后会自动再试/, /过期没勾|做完 \d/],
  ['/api/week', '.hm-today', /读不到这一周，稍后会自动再试/],
  ['/api/french/stats', '.hm-study', /读不到错误率，稍后会自动再试/, /每百词错/],
  ['/api/gym/volume', '.hm-gym', /读不到近四周组数，稍后会自动再试/, /\d 组/],
]) for (const how of ['读不到', '回的是空的']) T(`${p} ${how}：缺的那块说读不到，不编数`, async () => {
  if (how === '读不到') r.broken.add(p); else r.api[p] = {};
  await r.open(PC);
  const t = await text(card);
  assert.match(t, says);
  if (not) assert.doesNotMatch(t, not);
});

// ===== 高度不够时谁先让：主卡先收「接下来」，学习卡的课名不折行，训练卡六个部位都在；哪张卡都不许把字切掉。事项和课名是编的，长短照真的来 =====
const DAY = [['08:00', '09:25', '园艺与盆景入门 PL 合讲 01 选盆与配土法'], ['09:35', '10:55', '园艺与盆景入门 PL 合讲 02 图解与修剪表'], ['11:05', '11:55', '园艺与盆景入门 自测：闭卷把一张草图画成施工图，并做一次修剪'], ['14:00', '16:00', '手工：第 5 天 · 锯 + 打磨 + 上清漆，可以和老同学语音聊聊天'], ['16:05', '18:00', '给老同学回个信、浇花'], ['19:00', '20:30', '录口播'], ['20:35', '21:00', '收拾'], ['21:05', '21:30', '园艺与盆景入门 复盘：把今天画错的三处写进本子'], ['21:35', '22:00', '看书']];
const packed = bar => {
  r.api['/api/today'] = { rows: DAY.map(x => [...x, 'must']) };
  r.api['/api/gym/next'] = { ...r.api['/api/gym/next'], title: '背 + 二头 + 肩强化', minutes: 69, pairs: Array(10).fill(r.api['/api/gym/next'].pairs[0]) };
  const text = '编的第一户：读取出错，还没读到过数据，编的程序在测试里不启动，要等下一次才知道';
  r.api['/api/quant'] = { ...(r.api['/api/quant'] || { cards: [] }), alerts: bar ? [1, 2, 3, 4].map(n => ({ id: `h${n}`, kind: 'dd', text })) : [] };
};
for (const size of [PC, [1366, 768], PHONE]) T(`主卡放得下时「接下来」照列、字号不收（${size.join('×')}）`, async () => {
  await home({}, size);
  assert.deepEqual(await r.ev("(b=>[b.className.trim(),b.querySelectorAll('.now-n li').length,b.querySelectorAll('[hidden]').length])(document.querySelector('.now-top'))"), ['now-top', 2, 0]);
});
// 主卡：最低的字到时间带、标题到倒计时那行隔多远；别的卡：伸出卡边的字
const TIGHT = `(()=>{const R=e=>e.getBoundingClientRect(),vis=e=>e.checkVisibility(),out=[],top=document.querySelector('.now-top'),band=document.querySelector('.hm-now .k-band');
  if(top.checkVisibility()){const low=Math.max(...[...top.querySelectorAll('*')].filter(vis).map(e=>R(e).bottom)),gap=R(band).top-low,sep=R(top.querySelector('.now-m')).top-R(top.querySelector('.now-t')).bottom;
    if(gap<4)out.push('主卡内容离时间带 '+gap.toFixed(1));if(sep<2)out.push('倒计时那行离标题 '+sep.toFixed(1));
    for(const s of ['.now-t','.now-left b','.now-left small','.now-h .k-btn'])if(!vis(top.querySelector(s)))out.push('主卡少了 '+s);
    if(R(band.querySelector('.k-band-t')).height<40)out.push('时间带太矮');
    for(const e of top.querySelectorAll('*'))if(vis(e)&&parseFloat(getComputedStyle(e).fontSize)<11)out.push('字太小 '+e.className)}
  for(const card of document.querySelectorAll('.hm-grid>*')){if(!vis(card))continue;const c=R(card),w=document.createTreeWalker(card,4);
    while(w.nextNode()){const n=w.currentNode;if(!n.data.trim()||!vis(n.parentElement)||n.parentElement.closest('.sr'))continue;const g=document.createRange();g.selectNodeContents(n);
      for(const b of g.getClientRects())if(b.width>1&&(b.bottom>c.bottom+.5||b.right>c.right+.5)){out.push([...card.classList].find(x=>x.startsWith('hm-'))+' 切字「'+n.data.trim().slice(0,12)+'」出底 '+(b.bottom-c.bottom).toFixed(1)+' 出右 '+(b.right-c.right).toFixed(1));break}}}
  const st=document.querySelector('.hm-study');if(vis(st)){const li=[...st.querySelectorAll('.cr li')],c=R(st),want=document.querySelector('body > .q-bar')&&innerWidth>=1150?2:3;if(li.length<want||li.length>3||li.some(l=>!vis(l)))out.push('课程没列全 '+li.length);
    for(const l of li){const a=R(l.querySelector('span')),b=R(l.querySelector('b')),g=document.createRange();g.selectNodeContents(l.querySelector('span'));if(R(g).right>b.left)out.push('课名压到百分比 '+l.innerText)}
    for(const l of li)if(R(l.querySelector('span')).height>24)out.push('课名折行 '+l.innerText);
    for(let i=1;i<li.length;i++)if(R(li[i]).top<R(li[i-1]).bottom-.5)out.push('两门课叠在一起')}
  const gym=document.querySelector('.hm-gym');if(vis(gym)){const li=[...gym.querySelectorAll('.k-body-l li')],note=gym.querySelector('.k-body-f p'),g=document.createRange();g.selectNodeContents(note);const n=g.getBoundingClientRect(),in_=R(gym).bottom-parseFloat(getComputedStyle(gym).paddingBottom)/2;
    if(li.length!==6)out.push('部位没列全');for(const l of li){const b=R(l.querySelector('span')),v=R(l.querySelector('b'));if(v.bottom>in_)out.push('部位贴到卡底 '+l.innerText);if(b.left<n.right&&b.top<n.bottom&&b.bottom>n.top)out.push('部位压到左边的字 '+l.innerText)}}
  return out})()`;
for (const [when, hour] of [['标题两行、「接下来」有折行', 12], ['「接下来」只剩一条很长的', 11.05]]) for (const bar of [false, true])
  T(`高度不够时不压字、不切字（${when}，${bar ? '有' : '没有'}警报横条）`, async () => {
    const bad = [];
    for (const sizes of [[PC, [1912, 914], [1366, 768], [1280, 720], [1180, 800], [1024, 768], [900, 800]], [PHONE, [390, 750], [390, 700], [375, 667]]]) {
      packed(bar);
      await home({ hour }, sizes[0]);
      if (bar) await r.until("document.querySelector('.q-bar')", '警报横条');
      for (const [width, height] of sizes) {
        await r.cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 821 });
        for (let i = 0; i < (width < 1150 ? 5 : 1); i++) {
          if (width < 1150) { if (!await r.ev(`(b=>b.checkVisibility()&&(b.click(),true))(document.querySelectorAll('.hm-views button')[${i}])`)) continue; }
          await r.ev('new Promise(k=>setTimeout(()=>requestAnimationFrame(()=>requestAnimationFrame(k)),80))');
          for (const x of await r.ev(TIGHT)) bad.push(`${width}×${height}${width < 1150 ? ` 第 ${i + 1} 格` : ''}：${x}`);
        }
      }
    }
    assert.deepEqual(bad, []);
  }, bar ? { ...OWN, timeout: 60_000 } : { timeout: 60_000 });

// 学习卡最后一行（课程进度）离卡底至少 12：矮窗口、有没有警报条都算
for (const bar of [false, true]) T(`电脑学习卡最后一行不贴下沿（1150 起，720～960 高，${bar ? '有' : '没有'}警报横条）`, async () => {
  if (bar) r.api['/api/quant'] = { ...r.api['/api/quant'], alerts: [{ id: 'h', kind: 'dd', text: '编：状态超线' }] };
  await home({}, PC);
  if (bar) await r.until("document.querySelector('.q-bar')", '警报横条');
  const bad = [];
  for (const width of [1150, 1280, 1440, 1912]) for (const height of [720, 760, 800, 821, 830, 850, 880, 881, 914, 920, 921, 960]) {
    await r.cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await r.ev('new Promise(k=>setTimeout(()=>requestAnimationFrame(()=>requestAnimationFrame(k)),60))');
    const gap = await r.ev("(()=>{const c=document.querySelector('.hm-study'),w=document.createTreeWalker(c,4);let low=0;while(w.nextNode()){const n=w.currentNode;if(!n.data.trim()||!n.parentElement.checkVisibility()||n.parentElement.closest('.sr'))continue;const g=document.createRange();g.selectNodeContents(n);for(const x of g.getClientRects())low=Math.max(low,x.bottom)}for(const e of c.querySelectorAll('.k-prog i,.k-cells,.k-spark,.k-prog li'))if(e.checkVisibility())low=Math.max(low,e.getBoundingClientRect().bottom);return c.getBoundingClientRect().bottom-low})()");
    if (gap < 11.9) bad.push(`${width}×${height} 只留 ${gap.toFixed(1)}`);
  }
  assert.deepEqual(bad, []);
}, bar ? OWN : {});

// 矮窗口、标题长：标题先让位，倒计时整个露在时间带上面
for (const bar of [false, true]) T(`矮窗口长标题，主卡的时间看得见（${bar ? '有' : '没有'}警报横条）`, async () => {
  const t = '园艺与盆景入门 自测：闭卷把一张草图画成施工图，并做一次修剪，再把今天画错的三处写进本子里';
  r.api['/api/today'] = { rows: [['14:00', '15:30', t, 'must'], ['16:00', '17:10', t, 'must']] };
  if (bar) r.api['/api/quant'] = { ...r.api['/api/quant'], alerts: [{ id: 'h', kind: 'dd', text: '编：状态超线' }] };
  const bad = [];
  for (const size of [[1280, 720], [1280, 640], [1150, 620]]) {
    await home({}, size);
    if (bar) await r.until("document.querySelector('.q-bar')", '警报横条');
    const over = await r.ev(`(async () => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      const measure = () => Math.max(rect('.now-left b').bottom, rect('.now-h').bottom) -
        Math.min(rect('.now-top').bottom, rect('.hm-now .k-band').top);
      const deadline = performance.now() + 2000;
      let excess = measure();
      while (excess > .5 && performance.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, Math.min(25, deadline - performance.now())));
        excess = measure();
      }
      return excess;
    })()`);
    if (over > .5) bad.push(`${size.join('×')} 出去 ${over.toFixed(1)}`);
  }
  assert.deepEqual(bad, []);
}, bar ? OWN : {});

// ===== 长数字不压字、不切字：量每个字的墨迹（左右取字框，上下按字形的升部降部），对每根刻度线和柱子的边 =====
const GLYPHS = `const glyphs=el=>{const out=[],w=document.createTreeWalker(el,4),c=document.createElement('canvas').getContext('2d');while(w.nextNode()){const n=w.currentNode,s=getComputedStyle(n.parentElement);if(!n.parentElement.checkVisibility())continue;c.font=s.fontWeight+' '+s.fontSize+' '+s.fontFamily;[...n.data].forEach((ch,i)=>{if(!ch.trim())return;const g=document.createRange();g.setStart(n,i);g.setEnd(n,i+1);const r=g.getBoundingClientRect(),m=c.measureText(ch),base=r.top+(r.height-m.fontBoundingBoxAscent-m.fontBoundingBoxDescent)/2+m.fontBoundingBoxAscent;out.push({l:r.left,r:r.right,t:base-m.actualBoundingBoxAscent,b:base+m.actualBoundingBoxDescent,size:parseFloat(s.fontSize)})})}return out};`;
// 圆环：字到每根刻度线（圆头，算上线宽）最近还有几像素
const DIAL = `(()=>{${GLYPHS}const d=document.querySelector('.hm-act .k-dial');if(!d?.checkVisibility())return null;const gs=glyphs(d.querySelector(':scope>div'));let gap=1e9;
  const toSeg=(x,y,[ax,ay],[bx,by])=>{const k=Math.max(0,Math.min(1,((x-ax)*(bx-ax)+(y-ay)*(by-ay))/((bx-ax)**2+(by-ay)**2)));return Math.hypot(x-ax-k*(bx-ax),y-ay-k*(by-ay))};
  for(const e of d.querySelectorAll('line')){const M=e.getScreenCTM(),p=i=>{const q=new DOMPoint(e['x'+i].baseVal.value,e['y'+i].baseVal.value).matrixTransform(M);return [q.x,q.y]},a=p(1),b=p(2),half=parseFloat(getComputedStyle(e).strokeWidth)*M.a/2;
    for(const g of gs){const box=(x,y)=>Math.hypot(Math.max(g.l-x,0,x-g.r),Math.max(g.t-y,0,y-g.b));let min=Math.min(box(...a),box(...b),...[[g.l,g.t],[g.r,g.t],[g.l,g.b],[g.r,g.b]].map(([x,y])=>toSeg(x,y,a,b)));
      for(let k=0;k<=40;k++)min=Math.min(min,box(a[0]+(b[0]-a[0])*k/40,a[1]+(b[1]-a[1])*k/40));gap=Math.min(gap,min-half)}}
  const n=d.querySelector('.k-num');return {gap:+gap.toFixed(2),lines:d.querySelectorAll('line').length,parts:[...d.querySelectorAll(':scope>div>*')].map(e=>glyphs(e).length>0),size:Math.min(...gs.map(g=>g.size)),glyphs:gs.length,font:getComputedStyle(n).fontSize,text:[n.textContent,d.querySelector(':scope>div>span').textContent]}})()`;
// 柱子：数的墨迹离自己那根柱子的可见范围（横向没裁就算到卡边）还有几像素；相邻两个数之间隔多远；数和柱子中心差多少；图的左右边和标题、切换钮差多少
const BARS = `(()=>{${GLYPHS}const card=document.querySelector('.hm-load');if(!card?.checkVisibility())return null;const R=e=>e.getBoundingClientRect(),c=R(card);let cut=1e9,apart=1e9,size=1e9,off=0,last=null;const texts=[],clip=new Set();
  for(const bar of card.querySelectorAll('.k-bar-s')){const b=bar.querySelector('b'),gs=glyphs(b),s=getComputedStyle(bar),r=R(bar);texts.push(gs.length?b.textContent:'');clip.add(s.overflowY);if(!gs.length){last=null;continue}
    const more=s.overflowX==='visible'?1e3:0,l=Math.min(...gs.map(g=>g.l)),to=Math.max(...gs.map(g=>g.r));
    cut=Math.min(cut,l-Math.max(r.left-more,c.left),Math.min(r.right+more,c.right)-to);off=Math.max(off,Math.abs((l+to)/2-(r.left+r.right)/2));if(last!=null)apart=Math.min(apart,l-last);last=to;size=Math.min(size,...gs.map(g=>g.size))}
  const de=document.documentElement,plot=R(card.querySelector('.k-plot')),xs=R(card.querySelector('.k-xs')),hd=R(card.querySelector('h2')).left,sg=R(card.querySelector('.k-seg')).right;
  return {cut:+cut.toFixed(2),apart:+apart.toFixed(2),size,off:+off.toFixed(2),texts,clip:[...clip].join(),wide:card.querySelector('.k-chart').classList.contains('wide-num'),
    left:[plot,xs].map(e=>+(e.left-hd).toFixed(2)),right:[plot,xs].map(e=>+(e.right-sg).toFixed(2)),spill:Math.max(de.scrollHeight-innerHeight,innerWidth-de.clientWidth)}})()`;
const LINES = 27; // 圆环一圈的刻度线
const DIAL_SIZES = [[1920, 1080], [1536, 864], PC, [1280, 800], [1280, 720], [1150, 800], [1200, 800], [1366, 800], [1420, 800], [1150, 900], [1200, 900], [1280, 900], [1366, 900], [1420, 900], [1024, 768], [821, 900], PHONE, [375, 667], [360, 640], [320, 568]];
const fmt = (v, d = 0) => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const tabTo = async (size, i) => { if (size[0] < 1150) { await click(`.hm-views button:nth-of-type(${i})`); await r.ev('new Promise(k=>setTimeout(()=>requestAnimationFrame(()=>requestAnimationFrame(k)),250))'); } };
for (const size of DIAL_SIZES)
  T(`活动圆环两位数到 999%、9,999 千卡：字不压刻度线（${size.join('×')}）`, async () => {
    const bad = [];
    for (const [value, target] of [[1002, 550], [9999, 1001], [9999, 9999], [8888, 8888], [1002, 2000], [480, 600], [484, 550], [880, 999], [500, 500], [null, 1001]]) {
      r.api['/api/body'].rings.activity = { value, target };
      await home({}, size);
      await tabTo(size, size[0] < 821 ? 2 : 1);
      const d = await r.ev(DIAL), at = `${size.join('×')} ${value}/${target}`;
      const want = value == null ? ['没有数', '活动'] : [`${Math.round(value / target * 100)}%`, `${fmt(value)} / ${fmt(target)} 千卡`];
      if (!d) bad.push(`${at}：没有圆环`);
      else if (d.lines !== LINES || d.parts.join() !== 'true,true') bad.push(`${at} 刻度线 ${d.lines} 条，大数字和千卡在不在：${d.parts}`);
      else if (d.gap < 2 || d.size < 11 || JSON.stringify(d.text) !== JSON.stringify(want) || (value == null && d.font !== '16px')) bad.push(`${at} 圆环 ${JSON.stringify(d)}`);
      else if (size.join() === '1200,800' && value === 484 && parseFloat(d.font) < 25) bad.push(`${at} 大数字只有 ${d.font}`);
    }
    assert.deepEqual(bad, []);
  }, { timeout: 60_000 });

// 看得见的字（量字身，不算行距；藏起来的、被卡片里面的块裁掉的不算；被卡片自己裁掉的照样算伸出）：不伸出自己那张卡，两处字不相压
const PRESS = `(()=>{const R=e=>e.getBoundingClientRect(),name=t=>'「'+t.slice(0,14)+'」',out=[],all=[];
  for(const card of document.querySelectorAll('.hm-grid>*')){if(!card.checkVisibility())continue;const c=R(card),w=document.createTreeWalker(card,4);
    while(w.nextNode()){const n=w.currentNode,p=n.parentElement,s=getComputedStyle(p),t=n.data.trim();if(!t||!p.checkVisibility({opacityProperty:true,visibilityProperty:true}))continue;
      const z=parseFloat(s.fontSize)*.45,g=document.createRange();g.selectNodeContents(n);
      for(const q of g.getClientRects()){const b={l:q.left,r:q.right,t:(q.top+q.bottom)/2-z,b:(q.top+q.bottom)/2+z};
        for(let e=p;e!==card;e=e.parentElement){const k=getComputedStyle(e),x=R(e);if(k.clipPath!=='none'){b.r=b.l;break}if(k.overflowX!=='visible'){b.l=Math.max(b.l,x.left);b.r=Math.min(b.r,x.right)}if(k.overflowY!=='visible'){b.t=Math.max(b.t,x.top);b.b=Math.min(b.b,x.bottom)}}
        if(b.r-b.l<=1||b.b-b.t<=1)continue;all.push([n,t,b]);
        const far=Math.max(c.left-b.l,b.r-c.right,c.top-b.t,b.b-c.bottom);if(far>.5)out.push(name(t)+' 伸出卡片 '+far.toFixed(1))}}}
  all.forEach(([n,t,a],i)=>{for(const [m,u,b] of all.slice(i+1)){const w=Math.min(a.r,b.r)-Math.max(a.l,b.l),h=Math.min(a.b,b.b)-Math.max(a.t,b.t);if(m!==n&&w>1&&h>1)out.push(name(t)+' 和 '+name(u)+' 相压 '+w.toFixed(1)+'×'+h.toFixed(1))}});
  return {n:all.length,out:[...new Set(out)]}})()`;
for (const size of [[1200, 800], [1200, 900], [1280, 720], [1280, 800], [1280, 900], [1366, 768], [1366, 900], [1420, 900], PC, [1920, 1080], [1024, 768], [821, 900], PHONE, [360, 640]])
  T(`没有字伸出卡片、没有字相压（${size.join('×')}）`, async () => {
    const bad = [];
    await home({}, size);
    for (let i = 1; i <= (size[0] < 1150 ? 5 : 1); i++) {
      if (size[0] < 1150 && !await seen(`.hm-views button:nth-of-type(${i})`)) continue;
      await tabTo(size, i);
      const x = await r.ev(PRESS);
      if (!x.n) bad.push(`第 ${i} 格一个字都没量到`);
      bad.push(...x.out.map(o => `${size[0] < 1150 ? `第 ${i} 格 ` : ''}${o}`));
    }
    assert.deepEqual(bad, []);
  });

T('量字的尺子：主卡自己裁掉的字也算伸出', async () => {
  await home();
  assert.deepEqual((await r.ev(PRESS)).out, []);
  await r.ev("document.querySelector('.hm-now .now-left b').style.marginLeft='900px'");
  assert.match((await r.ev(PRESS)).out.join(), /伸出卡片/);
});

// 图、名字、价格、涨跌的小卡：字不越过小格右边，也不相压。长价格直接改字，不用动数据
const TILES = `(()=>[...document.querySelectorAll('.k-mtile')].filter(e=>e.checkVisibility()).map(m=>{const w=document.createTreeWalker(m,4);let x=-1e9;while(w.nextNode()){const g=document.createRange();g.selectNodeContents(w.currentNode);const b=g.getBoundingClientRect();if(b.width>1)x=Math.max(x,b.right)}return {over:+(x-m.getBoundingClientRect().right).toFixed(1),text:m.querySelector('b').textContent+' '+m.querySelector('small').textContent,font:Math.min(...[...m.querySelectorAll('b,small')].map(e=>parseFloat(getComputedStyle(e).fontSize)))}}))()`;
for (const size of [[1150, 800], [1200, 800], [1200, 900], [1280, 720], [1280, 800], [1280, 900], [1366, 768], [1366, 900], PC, [1920, 1080], [560, 900], [700, 900], [768, 1024], [820, 1180]])
  T(`小卡的价格和涨跌不越过小格、不相压，长价格也一样（${size.join('×')}）`, async () => {
    const bad = [];
    await home({}, size);
    if (size[0] < 1150) { await r.ev("[...document.querySelectorAll('.hm-views button')].find(b=>/资讯/.test(b.textContent)).click()"); await r.ev('new Promise(k=>setTimeout(k,250))'); }
    for (const price of ['', '¥4,347.35', '¥12,345.60']) {
      if (price) await r.ev(`document.querySelectorAll('.k-mtile').forEach(m=>{m.querySelector('b').textContent='${price}';m.querySelector('small').textContent='−12.3%'})`);
      const tiles = await r.ev(TILES);
      assert.equal(tiles.length, 3);
      for (const t of tiles) if (t.over > 0 || t.font < 11) bad.push(`${t.text} 越过小格 ${t.over}，字 ${t.font}`);
      bad.push(...(await r.ev(PRESS)).out);
    }
    assert.deepEqual([...new Set(bad)], []);
  }, OWN);

// 前沿卡：旧的内容不说「今天」
T('前沿是旧的：写明是哪天的，不说「今天」；当天的照旧', async () => {
  await home();
  assert.match(await text('.hm-radar .k-card-h'), /今天 21 条，没看 21 条/);
  Object.assign(r.api['/api/radar/domains'], { stale: true, date: '2026-03-05' });
  await home();
  const t = await text('.hm-radar .k-card-h');
  assert.match(t, /3 月 5 日的 21 条，没看 21 条/);
  assert.doesNotMatch(t, /今天/);
  r.api['/api/radar/domains'].domains = r.api['/api/radar/domains'].domains.slice(0, 1);
  await home();
  assert.doesNotMatch(await text('.hm-radar'), /今天/, '只有几条时下面那句也不说今天');
});

// 柱图：平时左边对标题、右边对切换钮；只有相邻两周都到 10.0 才向两边借地方
const hours = min => ({ gym: min.map(m => ({ n: 3, min: m })) });
const WEEKS = [
  ['全是 3.5', Array(8).fill(210), false],
  ['只有两头到 10', [624, 210, 210, 210, 210, 210, 210, 624], false],
  ['相邻两周到 10', [210, 210, 210, 597, 600, 210, 210, 210], true],
  ['全是 88.8', Array(8).fill(5328), true],
  ['单独一周 88.8、旁边 9.9', [210, 210, 594, 5328, 594, 210, 210, 210], false],
];
for (const size of [...DIAL_SIZES, [1150, 720], [1366, 768], [1400, 900]])
  T(`每周健身的数不叠不裁、居中，平时图和标题、切换钮对齐（${size.join('×')}）`, async () => {
    const bad = [];
    for (const [name, min, wide] of WEEKS) {
      r.api['/api/progress'] = hours(min);
      await home({}, size);
      await tabTo(size, 3);
      const b = await r.ev(BARS), at = `${size.join('×')} ${name}`, out = wide && size[0] >= 1150 && size[0] <= 1400 ? 8 : 0; // 只有这一档才借，左右各 8px
      if (!b) { bad.push(`${at}：没有每周健身`); continue; }
      if (b.cut < 0 || b.apart < 1 || b.size < 11 || b.spill > 0 || b.off > .25 || b.clip !== 'clip' || b.wide !== wide
        || JSON.stringify(b.texts) !== JSON.stringify(min.map(m => fmt(m / 60, 1)))
        || b.left.some(x => Math.abs(x + out) > 1) || b.right.some(x => Math.abs(x - out) > 1)) bad.push(`${at} ${JSON.stringify(b)}`);
    }
    assert.deepEqual(bad, []);
  });
T('每周健身借地方的开关：切「次数」、切回「时长」、数据刷新都跟着变', async () => {
  // 下面故意给两次坏数据，页面会各记这两句；没接住的错开头是 Uncaught，照样算数
  const made = ['/api/progress Error: 不是一张单子', "TypeError: Cannot read properties of undefined (reading 'map')"];
  const size = [1280, 720], wide = () => r.ev("document.querySelector('.hm-load .k-chart').classList.contains('wide-num')");
  const see = name => r.ev(`[...document.querySelectorAll('.hm-load .k-seg button')].find(b=>b.textContent==='${name}').click()`);
  r.api['/api/progress'] = { gym: Array(8).fill({ n: 12, min: 5328 }) }; // 次数也到两位，照样不借
  await home({}, size);
  assert.equal(await wide(), true);
  await see('次数');
  assert.equal(await wide(), false, '次数');
  await see('时长');
  assert.equal(await wide(), true, '切回时长');
  r.api['/api/progress'] = hours(Array(8).fill(210));
  for (const s of r.streams) s.write('data: {"kind":"gym"}\n\n');
  await r.until("document.querySelector('.hm-load .k-bar b').textContent==='3.5'", '刷新成一位数');
  assert.equal(await wide(), false, '刷新后');
  await r.ev("addEventListener('error',e=>__errs.push(e.message))");
  r.api['/api/progress'] = {};
  for (let i = 1; i < 3; i++) { for (const s of r.streams) s.write('data: {"kind":"gym"}\n\n'); await r.ev('new Promise(k=>setTimeout(k,500))'); } // 坏数据连来两次
  await r.ev("document.querySelectorAll('.hm-load .k-seg button').forEach(b=>b.click())");
  assert.deepEqual((await r.ev('__errs')).filter(e => !made.includes(e)), []);
});

T('学习卡有报警横条时：课名底到细条顶 ≥4、下一步底到第一门课顶 ≥8，放不下留考试最近的两门且不压行距；没横条照旧', async () => {
  const courses = [
    { name: '课程甲', done: 3, total: 8, days_left: 30 },
    { name: '课程乙', done: 2, total: 6, days_left: 5 },
    { name: '课程丙', done: 1, total: 5, days_left: 12 },
  ];
  const weights = [{ name: '课程甲', weight: 5 }, { name: '课程乙', weight: 3 }, { name: '课程丙', weight: 2 }];
  const measure = () => r.ev(`(()=>{const R=e=>e.getBoundingClientRect(),ai=document.querySelector('.hm .ro-n'),li=[...document.querySelectorAll('.hm .cr li')].filter(e=>e.checkVisibility());
    const topGap=li.length?R(li[0]).top-R(ai).bottom:null;
    const rows=li.map(e=>{const sp=e.querySelector('span'),bar=e.querySelector('i'),lh=parseFloat(getComputedStyle(e).lineHeight),fs=parseFloat(getComputedStyle(e).fontSize);return {name:sp.textContent,gap:bar&&bar.checkVisibility()?R(bar).top-R(sp).bottom:null,lh,fs};});
    const cr=document.querySelector('.hm .cr'),st=document.querySelector('.hm-study'),over=li.length?R(li.at(-1)).bottom-R(st).bottom:0;
    return {count:li.length,names:li.map(e=>e.querySelector('span').textContent),topGap,rows,crH:R(cr).height,over};})()`);
  // 有横条
  r.api['/api/review'] = courses;
  r.api['/api/review/weights'] = weights;
  r.api['/api/quant'] = { ...r.api['/api/quant'], alerts: [{ id: 'h', kind: 'dd', text: '编：状态超线' }] };
  await home({}, PC);
  await r.until("document.querySelector('.q-bar')", '警报横条');
  const bad = [];
  for (const size of [[1912, 914], [1440, 900], [1280, 800], [1280, 720]]) {
    await r.cdp.send('Emulation.setDeviceMetricsOverride', { width: size[0], height: size[1], deviceScaleFactor: 1, mobile: false });
    await r.ev('new Promise(k=>setTimeout(()=>requestAnimationFrame(()=>requestAnimationFrame(k)),80))');
    const m = await measure();
    const at = size.join('×');
    if (m.topGap < 7.9) bad.push(`${at} 下一步到第一门课 ${m.topGap.toFixed(1)}`);
    for (const row of m.rows) {
      if (row.gap == null || row.gap < 3.9) bad.push(`${at} ${row.name} 课名到细条 ${row.gap?.toFixed(1)}`);
      if (row.lh < (row.fs >= 14 ? 17.9 : 15.9)) bad.push(`${at} ${row.name} 行距被压 ${row.lh}/${row.fs}`);
    }
    if (m.over > -11.9) bad.push(`${at} 离卡底太近 ${(-m.over).toFixed(1)}`);
    if (m.count === 2 && JSON.stringify(m.names) !== JSON.stringify(['课程乙', '课程丙'])) bad.push(`${at} 留的不是考试最近的两门 ${m.names}`);
    if (m.count < 2 || m.count > 3) bad.push(`${at} 门数不对 ${m.count}`);
  }
  // 没横条照旧：3 门都在
  r.api['/api/quant'] = { ...r.api['/api/quant'], alerts: [] };
  await home({}, PC);
  const plain = await measure();
  if (plain.count !== 3) bad.push(`没横条门数不是 3：${plain.count}`);
  assert.deepEqual(bad, []);
}, OWN);

T('学习卡无报警横条时：下一步收一行留全文，3 门课都留着且课名底到细条顶 ≥4、离卡底 ≥12', async () => {
  const waitStable = () => r.ev(`new Promise(res=>{let last='',since=performance.now();const sig=()=>{const s=document.querySelector('.hm-study'),cr=document.querySelector('.hm .cr');return [s?.getBoundingClientRect().height,cr?.getBoundingClientRect().height,document.querySelector('.hm .ro-n')?.getBoundingClientRect().height].join('|');};last=sig();const step=()=>{const n=sig();if(n!==last){last=n;since=performance.now();}if(performance.now()-since>=500)return res();requestAnimationFrame(step);};requestAnimationFrame(step);})`);
  const longNext = '一个很长的下一步标题用来验证单行省略并保留悬停和读屏全文 English Title';
  const courses = [
    { name: '课程甲', done: 3, total: 8, days_left: 30 },
    { name: '课程乙', done: 2, total: 6, days_left: 5 },
    { name: '课程丙', done: 1, total: 5, days_left: 12 },
  ];
  const weights = [{ name: '课程甲', weight: 5 }, { name: '课程乙', weight: 3 }, { name: '课程丙', weight: 2 }];
  r.api['/api/review'] = courses;
  r.api['/api/review/weights'] = weights;
  r.api['/api/route'] = { ...r.api['/api/route'], next: { title: longNext, href: '#/lesson?id=1' } };
  if (!OWN.skip) r.api['/api/quant'] = { ...r.api['/api/quant'], alerts: [] };
  const bad = [];
  for (const [withBar, sizes] of [
    [false, [[1912, 948], [1440, 900], [1280, 720]]],
    ...(OWN.skip ? [] : [[true, [[1912, 948], [1440, 900], [1280, 720]]]]),
  ]) {
    if (!OWN.skip) r.api['/api/quant'] = { ...r.api['/api/quant'], alerts: withBar ? [{ id: 'h', kind: 'dd', text: '编：状态超线' }] : [] };
    await home({}, sizes[0]);
    if (withBar) await r.until("document.querySelector('.q-bar')", '警报横条');
    for (const size of sizes) {
      await r.cdp.send('Emulation.setDeviceMetricsOverride', { width: size[0], height: size[1], deviceScaleFactor: 1, mobile: false });
      await waitStable();
      const m = await r.ev(`(()=>{
        const R=e=>e.getBoundingClientRect(),ai=document.querySelector('.hm .ro-n'),a=ai?.querySelector('a'),li=[...document.querySelectorAll('.hm .cr li')].filter(e=>e.checkVisibility());
        const st=document.querySelector('.hm-study'),cr=document.querySelector('.hm .cr');
        const stacked=R(cr).width<300;
        const rows=li.map(e=>{const sp=e.querySelector('span'),bar=e.querySelector('i');return {name:sp.textContent,hasBar:!!(bar&&bar.checkVisibility()),gap:bar&&bar.checkVisibility()?R(bar).top-R(sp).bottom:null,lh:parseFloat(getComputedStyle(e).lineHeight)};});
        const aiH=ai?R(ai).height:0,aiLh=ai?parseFloat(getComputedStyle(ai).lineHeight):0;
        const topGap=li.length&&ai?R(li[0]).top-R(ai).bottom:null;
        return {count:li.length,stacked,crW:R(cr).width,crH:R(cr).height,aiH,aiLh,aiTitle:a?.title||'',aiText:a?.textContent||'',aiOv:a?getComputedStyle(a).textOverflow:'',topGap,rows,over:li.length?R(li.at(-1)).bottom-R(st).bottom:0};
      })()`);
      const tag = `${withBar ? '有横条' : '无横条'} ${size.join('×')}`;
      if (!withBar && m.count !== 3) bad.push(`${tag} 无横条应留 3 门课，实际 ${m.count}`);
      if (m.aiH > m.aiLh + 2) bad.push(`${tag} 下一步没收成一行: h=${m.aiH.toFixed(1)} lh=${m.aiLh}`);
      if (!m.aiTitle.includes(longNext)) bad.push(`${tag} 下一步缺悬停全文: title=${m.aiTitle}`);
      if (!m.aiText.includes(longNext)) bad.push(`${tag} 下一步缺读屏全文`);
      if (m.stacked) {
        for (const row of m.rows) {
          if (row.hasBar && row.gap < 3.9) bad.push(`${tag} ${row.name} 课名底到细条顶不足4px: ${row.gap.toFixed(1)}`);
        }
      }
      if (m.topGap != null && m.topGap < 7.9) bad.push(`${tag} 下一步底到第一门课顶不足8px: ${m.topGap.toFixed(1)}`);
      if (m.over > -11.9) bad.push(`${tag} 课程离卡底太近: ${(-m.over).toFixed(1)}`);
    }
  }
  assert.deepEqual(bad, []);
});

T('今天安排晚上空一大块时：空的地方先给过期没勾的，放不下再写「还有 N 件」，不滚动不裁半行', async () => {
  const rows = [
    ...Array.from({ length: 8 }, (_, i) => [`0${8 + Math.floor(i / 2)}:${i % 2 ? '30' : '00'}`, `0${8 + Math.floor(i / 2)}:${i % 2 ? '55' : '25'}`, `过期任务 ${i + 1}`, 'proj']),
    ['21:00', '22:00', '晚上任务', 'flex'],
  ];
  r.api['/api/today'] = { rows };
  r.api['/api/week'] = { days: [0, 1, 2, 3, 4, 5, 6].map(k => ({ date: r.api['/api/week'].days[k].date, rows: k === 0 ? rows : [] })) };
  r.api['/api/log'] = [];
  for (const size of [[1912, 914], [1440, 900]]) {
    await home({ hour: 21.1 }, size);
    const m = await r.ev(`(()=>{const R=e=>e.getBoundingClientRect(),card=document.querySelector('.hm-today'),late=card.querySelector('.hm-late'),rows=[...late.querySelectorAll('.k-row')].filter(e=>e.checkVisibility()),more=late.querySelector('.k-more'),fit=late.querySelector('.k-fit'),box=fit||late;
      const hidden=8-rows.length,clip=rows.some(e=>R(e).bottom>R(card).bottom+.5),scroll=card.scrollHeight>card.clientHeight+1||(fit&&fit.scrollHeight>fit.clientHeight+1);
      return {shown:rows.length,hidden,more:more?.checkVisibility()?more.textContent.trim():'',clip,scroll,gapBottom:R(card).bottom-R(rows.at(-1)).bottom};})()`);
    assert.ok(m.shown > 2, `${size} 过期 8 件只露了 ${m.shown} 件`);
    assert.equal(m.clip, false, `${size} 裁了行`);
    assert.equal(m.scroll, false, `${size} 有滚动`);
    assert.equal(m.more, m.hidden > 0 ? `还有 ${m.hidden} 件` : '', `${size} 按钮文字不对: ${JSON.stringify(m)}`);
  }
});
