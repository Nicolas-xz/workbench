// 新主页（kit 零件 + 真接口）。旧主页有的功能一条一个断言：少了哪条这里就红。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rig } from './home_rig.mjs';
import { local } from './home_fake.mjs';

const PC = [1440, 900], PHONE = [390, 844], OWN = { skip: local.OWNER['/api/quant'] ? false : '公开版没有这几页' };
let r;
test.before(async () => { r = await rig('home-real-'); }, { timeout: 60_000 });
test.after(() => r?.close(), { timeout: 15_000 });
const text = s => r.ev(`document.querySelector(${JSON.stringify(s)})?.innerText ?? '（没有 ${s}）'`);
const click = async s => { assert.ok(await r.ev(`(e=>e&&(e.click(),true))(document.querySelector(${JSON.stringify(s)}))`), `没有 ${s}`); };
const seen = s => r.ev(`!!document.querySelector(${JSON.stringify(s)})?.checkVisibility()`);
const posted = async n => { for (let i = 0; i < 120 && r.posts.length < n; i++) await new Promise(k => setTimeout(k, 25)); assert.ok(r.posts.length >= n, `等不到第 ${n} 个写请求`); }; // 界面先变，请求随后才到
const T = (name, fn, opt = {}) => test(name, { timeout: 30_000, ...opt }, async () => { r.reset(); await fn(); });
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
for (const [name, set] of [['读不到', () => r.broken.add('/api/quant')], ['一直不回', () => r.hung.add('/api/quant')], ['回的是空的', () => { r.api['/api/quant'] = {}; }], ['有一张没读到', () => { r.api['/api/quant'].cards[0].status = 'loading'; }]])
  T(`状态${name}：主页不出现「没有警报」`, async () => {
    await home(); // 先好好读到过一次：以前配过、这次出错，才是真会骗人的那种
    set();
    await r.open(PC, { keep: true, settle: name !== '一直不回' });
    await r.until("document.querySelector('.hm-now h2')", '主卡');
    await r.ev('new Promise(k=>setTimeout(k,500))');
    assert.doesNotMatch(await r.ev('document.body.innerText'), /没有警报/);
    assert.ok(await seen('.hm-now'), '先得是新主页，这条才算数');
  }, OWN);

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
  assert.ok(await seen('#scrim a[href="#/gym/train"]'));
});
T('过期没勾的写出来', async () => { await home(); assert.match(await text('.hm-today'), /过期没勾 1 件[\s\S]*回邮件/); });
T('周计划入口', async () => { await home(); assert.ok(await seen('.hm-today a[href="#/week"]')); });
T('AI 路线：第几周、这周做什么、能点过去', async () => {
  await home();
  assert.match(await text('.hm-study'), /AI 路线[\s\S]*第 3 周，共 6 周[\s\S]*编的第 2 课/);
  assert.ok(await seen('.hm-study a[href="#/learn"]'));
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
T('课程进度，能点过去', async () => { await home(); assert.match(await text('.hm-study'), /课程甲[\s\S]*62%/); assert.ok(await seen('.hm-study a[href="#/review"]')); });
T('法语待练张数和约多少分钟，能点过去', async () => { await home(); assert.match(await text('.hm-study'), /法语待练[\s\S]*3[\s\S]*张，约 5 分钟/); assert.ok(await seen('.hm-study a[href="#/french"]')); });
T('下一次练什么、开练', async () => { await home(); assert.match(await text('.hm-gym'), /背和二头[\s\S]*约 65 分钟/); assert.ok(await seen('.hm-gym a[href="#/gym/train"]')); });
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
T('喝水加一杯、撤销，都写进去', async () => {
  await home();
  assert.match(await text('.hm-act'), /喝水\s*3\s*\/ 5 杯/);
  await click('.hm-act [aria-label="加一杯"]');
  await r.until("/喝水\\s*4/.test(document.querySelector('.hm-act').innerText)", '变 4 杯');
  await r.until("document.querySelector('.k-toast.open button')");
  await click('.k-toast.open button');
  await r.until("/喝水\\s*3/.test(document.querySelector('.hm-act').innerText)", '撤销后 3 杯');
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
  await r.ev("location.hash='#/week'");
  await r.until("!document.querySelector('.hm')", '走了');
  await r.ev('new Promise(k=>setTimeout(k,300))');
  assert.equal(await r.ev("!!document.querySelector('.k-tip.open')"), false, '提示');
  r.slow['/pages/radar.js'] = 500;
  await home();
  await r.ev("document.querySelector('.hm-radar .k-lead').click();location.hash='#/week'");
  await r.until("!document.querySelector('.hm')", '走了');
  await r.ev('new Promise(k=>setTimeout(k,1200))');
  assert.ok(await r.ev("performance.getEntriesByName(location.origin+'/pages/radar.js').length"), '讲解层的代码真的到了');
  assert.equal(await r.ev("document.querySelectorAll('.rx-embed').length"), 0, '讲解层');
});
T('前沿：点一条开居中讲解层，看过记下来，刷新还在', async () => {
  await home();
  assert.match(await text('.hm-radar'), /今天 21 条，没看 21 条/);
  await click('.hm-radar .k-lead');
  await r.until("document.querySelector('dialog.r-reader[open]')", '讲解层');
  await r.until("/没看 20 条/.test(document.querySelector('.hm-radar').innerText)", '少了一条没看的');
  for (const end = Date.now() + 4000; Date.now() < end && !r.posts.length;) await r.ev('new Promise(k=>setTimeout(k,25))');
  assert.ok(r.posts.some(([p, b]) => /\/state$/.test(p) && b.is_read === true));
  await r.ev("document.querySelector('.r-reader .r-close-btn').click()");
  await r.until("!document.querySelector('dialog.r-reader[open]')", '关上');
  await home({ keep: true });
  assert.match(await text('.hm-radar'), /没看 20 条/);
  assert.ok(await seen('.hm-radar a[href="#/radar"]'));
});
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
  const m = await r.ev("(()=>{const w=document.querySelector('.hm-act .k-well:has(.k-cells)'),b=w.getBoundingClientRect(),at=e=>{const r=e.getBoundingClientRect();return [r.top-b.top,r.bottom-b.top]},n=w.querySelector('.k-num'),g=document.createRange();g.selectNodeContents(n);return {h:b.height,head:at(w.querySelector('.k-well-h')),num:at(g),bar:at(w.querySelector('.k-cells')),text:n.innerText.replace(/\\s+/g,' '),plus:w.querySelector('[aria-label=\"加一杯\"]').checkVisibility(),pad:parseFloat(getComputedStyle(n).fontSize)*.36,page:document.documentElement.scrollHeight<=innerHeight}})()");
  assert.ok(m.bar[1] - m.bar[0] > 0, '条的高度');
  assert.equal(Math.round(m.bar[1] - m.bar[0]), 6, '和别的尺寸一样高');
  assert.match(m.text, /3 ?\/ 5 杯/);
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
  for (const s of ['week', 'review', 'gym', 'learn', 'french', 'radar']) assert.ok(await r.ev(`[...document.querySelectorAll('.shell a[href="#/${s}"]')].some(e=>e.checkVisibility())`), s);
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
T('法语读不到，去练的入口还在', async () => { r.broken.add('/api/french/today'); await r.open(PC); assert.match(await text('.fr'), /读不到法语/); assert.ok(await seen('.fr a[href="#/french"]')); });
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
  const st=document.querySelector('.hm-study');if(vis(st)){const li=[...st.querySelectorAll('.cr li')],c=R(st);if(li.length!==3||li.some(l=>!vis(l)))out.push('三门课没列全');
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
  }, { timeout: 60_000 });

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
