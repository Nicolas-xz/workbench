// 课程页：读、存、撤销、弹层、空数据、长标题、各尺寸。数据全是编的；写请求在页面里接住，不出浏览器。
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { sleep } from '../tools/browser_helper.mjs';
import { rig } from './home_rig.mjs';

const SHOTS = process.env.REVIEW_SHOTS; // 给了目录就顺手拍图
const LONG = '编'.repeat(20) + '很长的章节标题要完整写出来不能裁掉也不能露出方括号'.slice(0, 20);
const item = (n, done, text = `第 ${n} 章 编的内容`, link = `2026-01-01｜从零复习｜编的笔记${n}`) => ({ line_no: n, done, text: link ? `[[${link}|${text}]]` : text, link });
const file = (name, items, more = {}) => ({ name, exam: null, days_left: null, exam_note: '', status: '', next_step: '', line: '', notes: [], next: null, path: name + '/复习进度.md', done: items.filter(x => x.done).length, total: items.length, items, ...more });
const sample = () => ({
  '/api/review': [file('课程甲', [item(1, true), item(2, false), item(3, false)], { days_left: 9, exam_note: '会考 **推导**，见 [[编的提纲|提纲]]' }), file('课程乙', [item(1, false), item(2, false)], { days_left: 20 })],
  '/api/review/weights': [{ name: '课程甲', code: 'AA1 Matière inventée', weight: 3, where: '', project: false }, { name: '课程乙', code: '', weight: 1, where: '', project: false }],
  '/api/lessons/catalog': [],
  '/api/log/questions': [{ id: 7, title: '编的疑问', note: '编的备注', day: '2026-01-02', course: '课程甲' }],
});

let me;
before(async () => { me = await rig('wb-review-page-'); });
after(() => me?.close());
beforeEach(() => { me.reset(); me.api = { '/api/version': { web: 'test' }, ...sample() }; });

// __mode：ok / fail / 409 / hold（等 __release(ok) 才回）；__sent 记发出去的
const FAKE = `window.__sent=[];window.__mode='ok';window.__held=[];{const f=window.fetch;const res=m=>new Response(m==='ok'?'{"ok":true}':'{}',{status:m==='ok'?200:m==='409'?409:503});
  window.fetch=(a,o)=>{if(o?.method!=='POST')return f(a,o);__sent.push([String(a),JSON.parse(o.body)]);return __mode==='hold'?new Promise(y=>__held.push(m=>y(res(m)))):Promise.resolve(res(__mode))}}`;
const drawn = "!!document.querySelector('.pg-review .rv-board')";
// 每条用例当新标签页用：清掉前面用例攒的历史（攒满 50 条时，Edge 会先删没经手指点过的那几条，也就是本条刚压的）
const open = async (size, opt) => { await me.open(size, { hash: '#/review', ...opt }); await me.cdp.send('Page.resetNavigationHistory'); await me.ev(FAKE); await me.until(drawn, '课程页画出来'); };
const q = s => `document.querySelector(${JSON.stringify(s)})`;
const text = s => me.ev(`${q(s)}?.innerText.replace(/\\s+/g,' ').trim()??''`);
const click = s => me.ev(`${q(s)}.click()`);
const toastText = () => text('.k-toast.open');
const tick = i => click(`.pg-review [data-key=tick${i}]`);
const pressed = () => me.ev("[...document.querySelectorAll('.pg-review .chapter [aria-pressed]')].map(b=>b.getAttribute('aria-pressed')==='true')");
const course = name => me.ev(`[...document.querySelectorAll('.pg-review .course')].find(b=>b.innerText.includes(${JSON.stringify(name)})).click()`);
const sent = () => me.ev('__sent');

test('画出来：推荐课、下一章链到笔记页、方括号不露出来、权重和倒计时', async () => {
  await open();
  assert.match(await text('.pg-review .hero'), /课程甲.*第 02 章.*第 2 章 编的内容.*9 天/);
  assert.equal(await me.ev(`${q('.pg-review .hero .start')}.getAttribute('href')`), '#/note?n=' + encodeURIComponent('2026-01-01｜从零复习｜编的笔记2'));
  const all = await text('#app');
  assert.doesNotMatch(all, /\[\[|\]\]|\*\*|…/);
  assert.match(all, /权重 75%.*权重 25%|权重 75%[\s\S]*25%/);
  assert.match(await text('.pg-review .rv-tips'), /会考 推导，见 提纲/);
  assert.equal(await text('#ptitle'), '课程');
});

test('第一次读不到写清楚，一分钟内自己重试读出来', async () => {
  me.broken.add('/api/review');
  await me.open([1440, 900], { hash: '#/review', fast: true });
  await me.until(`document.getElementById('app').innerText.includes('读不到复习进度')`, '说读不到');
  me.broken.clear();
  await me.until(drawn, '自己读出来');
});

test('中途断线留着旧内容，恢复后换成新的', async () => {
  await open(undefined, { fast: true });
  me.broken.add('/api/review');
  await sleep(600);
  assert.match(await text('.pg-review .hero'), /第 2 章/);
  me.broken.clear();
  me.api['/api/review'][0].items[1].done = true;
  await me.until(`${q('.pg-review .hero')}.innerText.includes('第 3 章')`, '恢复后换新');
});

test('开着页面过了半夜，倒计时跟着变', async () => {
  await open(undefined, { fast: true });
  me.api['/api/review'][0].days_left = 0;
  await me.until(`${q('.pg-review .countdown')}.innerText.includes('今天')`, '变成今天考试');
});

test('慢回包：正在存时实时刷新拿到旧数据，勾不弹回去', async () => {
  await open(undefined, { fast: true });
  await me.ev("__mode='hold'");
  await tick(1);
  await sleep(600); // 这期间刷新了好几次，服务器还是旧的
  assert.deepEqual(await pressed(), [true, true, false]);
  me.api['/api/review'][0].items[1].done = true;
  await me.ev("__held.shift()('ok')");
  await sleep(500);
  assert.deepEqual(await pressed(), [true, true, false]);
});

test('连着快点两章各记各的、排队发；同一章连点只算一次', async () => {
  await open(undefined, { hash: '#/review?c=' + encodeURIComponent('课程甲') }); // 停在这门：全勾完时自动挑的那门会换
  await me.ev("__mode='hold'");
  await tick(1); await tick(1); await tick(2);
  assert.equal((await sent()).length, 1, '一次只写一个');
  await me.ev("__held.shift()('ok')");
  await me.until('__held.length===1', '第二章接着发');
  await me.ev("__held.shift()('ok')");
  assert.deepEqual((await sent()).map(x => [x[1].line_no, x[1].done, x[1].path]), [[2, true, '课程甲/复习进度.md'], [3, true, '课程甲/复习进度.md']]);
  assert.match((await sent())[0][1].text, /^\[\[.*\]\]$/, '提交原文');
  assert.deepEqual(await pressed(), [true, true, true]);
});

test('主按钮连点只记下一章一次', async () => {
  await open();
  await me.ev(`(b=>{b.click();document.querySelector('.pg-review .mark')?.click()})(${q('.pg-review .mark')})`);
  await sleep(100);
  assert.equal((await sent()).length, 1);
});

test('存失败：撤回、说清哪门哪章、再点一次能存上', async () => {
  await open();
  await me.ev("__mode='fail'");
  await tick(1);
  await me.until("!!document.querySelector('.pg-review-fails li')", '说没存上');
  assert.match(await text('.pg-review-fails li'), /没保存成功.*课程甲 · 第 2 章/);
  assert.deepEqual(await pressed(), [true, false, false]);
  await me.ev("__mode='ok'");
  await tick(1);
  await me.until(`(${q('.k-toast.open')}?.innerText||'').includes('已标记完成')`, '重试成功');
});

test('文件刚被改过（409）照实说', async () => {
  await open();
  await me.ev("__mode='409'");
  await tick(1);
  await me.until(`(${q('.pg-review-fails li')}?.innerText||'').includes('文件刚被改过')`, '说冲突');
});

test('换了课再撤销：撤的还是原来那门那章，数字一起回来', async () => {
  await open();
  await click('.pg-review .mark');
  await me.until(`(${q('.k-toast.open')}?.innerText||'').includes('已标记完成')`, '提示');
  assert.match(await toastText(), /课程甲 · 第 2 章 编的内容 已标记完成/);
  await course('课程乙');
  await me.ev("__mode='hold'");
  await tick(0); // 和撤销搭着做
  await click('.k-toast button');
  await me.ev("__held.shift()('ok')");
  await me.until('__held.length===1', '撤销排在后面');
  await me.ev("__held.shift()('ok')");
  await me.until(`(${q('.k-toast.open')}?.innerText||'').includes('课程甲 · 第 2 章 编的内容 已撤销')`, '撤的是甲');
  assert.deepEqual((await sent()).map(x => [x[1].path[2], x[1].line_no, x[1].done]), [['甲', 2, true], ['乙', 1, true], ['甲', 2, false]]);
  await course('课程甲');
  assert.match(await text('.pg-review .hero .stats'), /已复习 1 \/ 3 章/);
});

test('存到一半切页再回来，勾还记着', async () => {
  await open();
  await me.ev("__mode='hold'");
  await tick(1);
  await me.ev("location.hash='#/week'");
  await sleep(200);
  await me.ev("location.hash='#/review'");
  await me.until(drawn);
  assert.deepEqual(await pressed(), [true, true, false]);
});

test('旧链接：?c= 直接打开那门，#/course 照样到课程页，认不出的课退回推荐；换课写回地址', async () => {
  await open(undefined, { hash: '#/review?c=' + encodeURIComponent('课程乙') });
  assert.match(await text('.pg-review .hero h2'), /课程乙/);
  await open(undefined, { hash: '#/course?c=' + encodeURIComponent('没这门') });
  assert.match(await text('.pg-review .hero'), /课程甲/);
  await course('课程乙');
  assert.equal(await me.ev('location.hash'), '#/review?c=' + encodeURIComponent('课程乙'));
  await click('.pg-review .hero .back');
  assert.equal(await me.ev('location.hash'), '#/review');
});

test('问题弹层：后退、Esc、切页都关干净，焦点回原处', async () => {
  await open([375, 667]);
  await me.ev(`[...document.querySelectorAll('.pg-review .k-seg button')].find(b=>b.innerText==='问题与提示').click()`);
  me.api['/api/log/questions'] = [1, 2, 3, 4, 5, 6, 7, 8].map(id => ({ id, title: `编的疑问 ${id} 写得长一点好放不下`, note: '编', day: '2026-01-02' }));
  await open([375, 667]);
  await me.ev(`[...document.querySelectorAll('.pg-review .k-seg button')].find(b=>b.innerText==='问题与提示').click()`);
  await me.until(`!!${q('.pg-review .questions .more')}`, '收起的按钮');
  const up = "document.getElementById('scrim').open", show = () => me.ev(`(b=>{b.focus();b.click()})(${q('.pg-review .questions .more')})`);
  for (const how of ['history.back()', "dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))"]) {
    await show();
    assert.ok(await me.ev(up));
    await me.ev(how);
    await me.until(`!${up}`, how + ' 关掉');
    await sleep(150);
    assert.equal(await me.ev('location.hash'), '#/review');
    assert.ok(await me.ev("document.activeElement.matches('.pg-review .more')"), how + ' 焦点');
  }
  await show();
  await me.ev("location.hash='#/week'");
  await me.until(`!${up}`, '切页关掉');
});

test('考试弹层：点里面一门课，弹层关掉、课切过去、地址留得住', async () => {
  const names = [1, 2, 3, 4, 5, 6, 7, 8].map(k => `编课${k}`);
  me.api['/api/review'] = names.map((n, i) => file(n, [item(1, false)], { days_left: i + 1 }));
  me.api['/api/review/weights'] = names.map((name, i) => ({ name, code: '', weight: 9 - i, where: '', project: false }));
  await open([375, 667]);
  await me.ev(`[...document.querySelectorAll('.pg-review .k-seg button')].find(b=>b.innerText==='总览').click()`);
  await me.until(`${q('.pg-review .more-exams')}.checkVisibility()`, '收起的按钮');
  await click('.pg-review .more-exams');
  await me.ev("[...document.querySelectorAll('.pg-review-sheet .exam')].at(-1).click()");
  await sleep(300);
  assert.equal(await me.ev("document.getElementById('scrim').open"), false);
  assert.equal(await me.ev('location.hash'), '#/review?c=' + encodeURIComponent('编课8'));
  assert.match(await text('.pg-review .hero h2'), /编课8/);
});

test('弄懂了：成功才拿掉；失败说清还能再点', async () => {
  await open();
  await me.until(`!!${q('.pg-review .resolve')}`, '问题读到');
  await me.ev("__mode='fail'");
  await click('.pg-review .resolve');
  await me.until(`(${q('.k-toast.open')}?.innerText||'').includes('没记上')`, '说失败');
  assert.match(await text('.pg-review .questions'), /编的疑问/);
  await me.ev("__mode='ok'");
  await click('.pg-review .resolve');
  await me.until(`${q('.pg-review .questions')}.innerText.includes('没有待解决的问题')`, '拿掉');
  assert.match((await sent()).at(-1)[0], /\/api\/log\/questions\/7\/resolve/);
});

test('缺什么写什么：没清单、没权重、没考试日期、0 章、全做完', async () => {
  me.api['/api/review'] = [];
  me.api['/api/review/weights'] = [];
  await me.open([1440, 900], { hash: '#/review' });
  await me.until(`document.getElementById('app').innerText.includes('还没有复习清单')`);
  me.api['/api/review'] = [file('课程空', [])];
  await open();
  const t = await text('#app');
  assert.match(t, /清单还没有章节/);
  assert.match(t, /考试日期还没填/);
  assert.match(t, /权重未提供/);
  assert.doesNotMatch(t, /0 \/ 0|0%|NaN|undefined|null/);
  assert.match(await text('#nav'), /没读到 课程权重\.md/);
  me.api['/api/review'] = [file('课程完', [item(1, true)], { days_left: -3 })];
  await open();
  assert.match(await text('.pg-review .hero'), /全部复习完.*已考完|已考完.*全部复习完/);
});

test('离开课程页，页头的小字和提示一起收掉', async () => {
  await open();
  await click('.pg-review .mark');
  await me.until(`!!${q('.k-toast.open')}`);
  await me.ev("location.hash='#/week'");
  await sleep(300);
  assert.equal(await me.ev("!!document.querySelector('.pg-review-note, .k-toast.open')"), false);
});

for (const size of [[1440, 900], [1280, 720], [1024, 768], [390, 844], [375, 667]]) test(`${size.join('×')}：40 字标题不横滚、整页不滚、不切字、手机可点的够大`, async () => {
  me.api['/api/review'][0].items[1] = item(2, false, LONG);
  me.api['/api/review'][0].name = me.api['/api/review/weights'][0].name = me.api['/api/log/questions'][0].course = '编的一门名字特别长的课程应用基础';
  await open(size);
  const tabs = size[0] < 821 ? ['章节', '课程', '总览', '问题与提示'] : [''];
  for (const tab of tabs) {
    if (tab) await me.ev(`[...document.querySelectorAll('.pg-review .k-seg button')].find(b=>b.innerText===${JSON.stringify(tab)}).click()`);
    await sleep(250);
    const bad = await me.ev(`(()=>{const out=[],d=document.documentElement;if(d.scrollWidth>innerWidth)out.push('横滚');if(d.scrollHeight>innerHeight+1)out.push('整页滚 '+d.scrollHeight);
      for(const e of document.querySelectorAll('.pg-review *')){if(!e.checkVisibility()||e instanceof SVGElement)continue;const c=getComputedStyle(e),r=e.getBoundingClientRect();
        if(c.overflowX==='hidden'&&e.scrollWidth>e.clientWidth+1)out.push('裁字 '+e.className);
        if(r.width&&r.right>innerWidth+1)out.push('出界 '+e.className);
        if(innerWidth<821&&e.matches('button,a')&&r.height<43.5)out.push('点不准 '+e.className+' '+r.height)}
      return [...new Set(out)].concat(__errs)})()`);
    assert.deepEqual(bad, [], tab);
    assert.doesNotMatch(await text('#app'), /…|\[\[/);
    if (SHOTS) fs.writeFileSync(`${SHOTS}/真页-${size[0]}x${size[1]}${tab ? '-' + tab : ''}.png`, Buffer.from((await me.cdp.send('Page.captureScreenshot')).data, 'base64'));
  }
});

// ---------- 返工 1 ----------
const L40 = '这是一个用来量版面的很长章节标题需要把每一个字都完整显示出来不许被上下边框切掉末';
const L60 = L40 + '另外再补二十个汉字看看最长的时候到底末尾';
const tabTo = name => me.ev(`[...document.querySelectorAll('.pg-review .k-seg button')].find(b=>b.innerText===${JSON.stringify(name)}).click()`);
const ROWS = `(()=>{const out=[],rows=[...document.querySelectorAll('.pg-review .chapter')];
  for(const r of rows){const a=r.getBoundingClientRect(),t=r.querySelector('.limited').getBoundingClientRect();if(t.top-a.top<5.9||a.bottom-t.bottom<5.9)out.push('贴边 '+Math.round(t.top-a.top)+'/'+Math.round(a.bottom-t.bottom));
    for(const o of rows){if(o===r)continue;const b=o.getBoundingClientRect();if(a.left<b.right-1&&b.left<a.right-1&&a.top<b.bottom-1&&b.top<a.bottom-1)out.push('两行压住')}}
  return [...new Set(out)]})()`;
const HERO = `(()=>{const out=[],body=document.querySelector('.pg-review .hero .k-card-b'),box=body.getBoundingClientRect();
  if(body.scrollHeight>body.clientHeight+1)out.push('主卡要滚 '+(body.scrollHeight-body.clientHeight));
  for(const e of body.querySelectorAll('.actions button,.actions a,.stats,.segments')){if(!e.checkVisibility())continue;const r=e.getBoundingClientRect();if(r.bottom>box.bottom+1||r.top<box.top-1)out.push('看不全 '+e.className)}
  return out})()`;
for (const [n, title] of [[40, L40], [60, L60]]) for (const size of [[1440, 900], [1280, 720], [1024, 768], [390, 844], [375, 667]])
  test(`长章名 ${n} 字 ${size.join('×')}：行跟着长高、不压不切，主卡按钮和进度看得全`, async () => {
    assert.equal(title.length, n);
    me.api['/api/review'][0].items = [item(1, true), item(2, false, title), item(3, false, title), item(4, false), item(5, false), item(6, false)];
    await open(size);
    await sleep(300);
    assert.deepEqual(await me.ev(ROWS), []);
    assert.deepEqual(await me.ev(HERO), []);
    assert.doesNotMatch(await text('#app'), /…/);
    assert.equal(await me.ev(`getComputedStyle(${q('.pg-review .chapter-list')}).maxHeight`), 'none', '长章名时列表不按整行截高');
    if (SHOTS) fs.writeFileSync(`${SHOTS}/长${n}-${size[0]}x${size[1]}.png`, Buffer.from((await me.cdp.send('Page.captureScreenshot')).data, 'base64'));
  });

test('章名 80 字 1024×768：主卡放不下时整条收起路径图，按钮和进度还看得全', async () => {
  me.api['/api/review'][0].items = [item(1, true), item(2, false, (L60 + L60).slice(0, 80)), item(3, false)];
  await open([1024, 768]);
  await sleep(300);
  assert.deepEqual(await me.ev(HERO), []);
  assert.equal(await me.ev(`${q('.pg-review .hero .segments')}.hidden`), true);
});

test('常态行高照样页：电脑 44.5、手机 48', async () => {
  for (const [size, h] of [[[1440, 900], 44.5], [[390, 844], 48]]) {
    await open(size);
    for (const got of await me.ev("[...document.querySelectorAll('.pg-review .chapter')].map(e=>e.getBoundingClientRect().height)")) assert.ok(Math.abs(got - h) < 1, `${size} 行高 ${got}`);
  }
});

test('章名里的链接：主题名不丢、和旧页 shown() 一样、哪儿都不露方括号', async () => {
  const raw = ['第 3 章 [[动态规划]]', 'Chapitre 4 [[2026-01-01｜从零复习｜图的最短路]]', '第 5 章 [[n|贪心算法]]'];
  const want = ['第 3 章 动态规划', 'Chapitre 4 2026-01-01｜从零复习｜图的最短路', '第 5 章 贪心算法'];
  me.api['/api/review'] = [file('课程甲', raw.map((t, i) => ({ line_no: i + 1, done: false, text: t, link: '编的笔记' })))];
  await open(undefined, { hash: '#/review?c=' + encodeURIComponent('课程甲') });
  assert.deepEqual(await me.ev("[...document.querySelectorAll('.pg-review .chapter .limited')].map(e=>e.textContent)"), want);
  assert.equal(await text('.pg-review .hero .next h2'), want[0]);
  assert.deepEqual(await me.ev("[...document.querySelectorAll('.pg-review .chapter .open')].map(e=>e.getAttribute('aria-label'))"), want.map(t => '打开笔记 ' + t));
  assert.equal(await me.ev(`${q('.pg-review .segments i')}.title`), want[0]);
  await tick(2);
  await me.until(`(${q('.k-toast.open')}?.innerText||'').includes('已标记完成')`, '提示');
  assert.match(await toastText(), new RegExp(want[2]));
  await click('.k-toast button');
  await me.until(`(${q('.k-toast.open')}?.innerText||'').includes('已撤销')`, '撤销提示');
  assert.match(await toastText(), new RegExp(want[2]));
  assert.doesNotMatch(await me.ev('document.body.textContent'), /\[\[|\]\]/);
});

const fails = () => me.ev("[...document.querySelectorAll('.pg-review-fails li')].map(e=>e.innerText.replace(/\\s+/g,' '))");
const two = async (a, b) => {
  await open(undefined, { hash: '#/review?c=' + encodeURIComponent('课程甲') });
  await me.ev("__mode='hold'");
  await tick(1); await tick(2);
  await me.ev(`__held.shift()(${JSON.stringify(a)})`);
  await me.until('__held.length===1', '第二章接着发');
  if (b === 'ok') me.api['/api/review'][0].items[2].done = true; // 假服务器照样记下存进去的那章
  await me.ev(`__held.shift()(${JSON.stringify(b)})`);
  await sleep(400);
};
test('一败一成：失败那条不被成功盖掉，写明哪章，点再试能存上', async () => {
  await two('fail', 'ok');
  assert.match(await toastText(), /第 3 章.*已标记完成/);
  assert.equal((await fails()).length, 1);
  assert.match((await fails())[0], /课程甲 · 第 2 章/);
  await me.ev("__mode='ok'");
  await tick(2); await sleep(200); // 失败已经列出来以后，别的章再存成功
  assert.equal((await fails()).length, 1, '后面的成功不盖掉前面的失败');
  await tick(2); await sleep(200);
  await click('.pg-review-fails .retry');
  await me.until("!document.querySelector('.pg-review-fails li')", '重试成功后收掉');
  assert.equal((await sent()).at(-1)[1].line_no, 2);
  assert.deepEqual(await pressed(), [true, true, true]);
});
test('两章都失败都看得到；切走再回来还在；点知道了收掉', async () => {
  await two('fail', 'fail');
  assert.equal((await fails()).length, 2);
  await me.ev("location.hash='#/week'");
  await sleep(300);
  assert.equal(await me.ev("!!document.querySelector('.pg-review-fails')"), false);
  await me.ev("location.hash='#/review?c=" + encodeURIComponent('课程甲') + "'");
  await me.until("document.querySelectorAll('.pg-review-fails li').length===2", '回来还在');
  await click('.pg-review-fails .ok');
  await click('.pg-review-fails .ok');
  assert.equal((await fails()).length, 0);
});

const qCard = `${q('.pg-review .questions')}.innerText`;
test('问题：正在读、读不到、真没有分开写；读不到会自己再读出来', async () => {
  me.slow['/api/log/questions'] = 2500; // 不用 hung：一直不回的请求会卡住浏览器里同一地址后面的读
  await open(undefined, { settle: false });
  await me.until(`${qCard}.includes('正在读')`, '正在读');
  assert.doesNotMatch(await me.ev(qCard), /没有待解决/);
  await me.until(`${qCard}.includes('编的疑问')`, '读到');
  me.slow = {};
  me.broken.add('/api/log/questions');
  await open(undefined, { fast: true });
  await me.until(`${qCard}.includes('读不到')`, '说读不到');
  assert.doesNotMatch(await me.ev(qCard), /没有待解决/);
  me.broken.clear();
  await me.until(`${qCard}.includes('编的疑问')`, '自己读出来');
  me.api['/api/log/questions'] = [];
  await open();
  await me.until(`${qCard}.includes('没有待解决的问题')`, '真没有');
});

test('手机课程格：写「N 天后考 / 考完了」，不挤字', async () => {
  const names = [1, 2, 3, 4, 5, 6, 7].map(k => `编的课程${k}`);
  me.api['/api/review'] = names.map((n, i) => file(n, [item(1, false)], { days_left: i === 6 ? -2 : i + 1 }));
  me.api['/api/review/weights'] = names.map((name, i) => ({ name, code: '', weight: 9 - i, where: '', project: false }));
  for (const size of [[375, 667], [390, 844]]) {
    await open(size);
    await tabTo('课程');
    await sleep(300);
    const due = await me.ev("[...document.querySelectorAll('.pg-review .due')].filter(e=>e.checkVisibility()).map(e=>e.textContent)");
    assert.deepEqual([due.length, due[0], due.at(-1)], [7, '1 天后考', '考完了']);
    assert.deepEqual(await me.ev(`[...document.querySelectorAll('.pg-review .course')].filter(e=>{const r=e.getBoundingClientRect();return [...e.querySelectorAll('.course-title,.due,.caption small')].some(x=>{const b=x.getBoundingClientRect();return b.width&&(b.bottom>r.bottom+0.5||b.top<r.top-0.5||b.right>r.right+0.5||x.scrollWidth>x.clientWidth+1&&x.clientWidth)})}).map(e=>e.innerText)`), []);
    if (SHOTS) fs.writeFileSync(`${SHOTS}/课程页签-${size[0]}x${size[1]}.png`, Buffer.from((await me.cdp.send('Page.captureScreenshot')).data, 'base64'));
  }
});

const many = () => [1, 2, 3, 4, 5, 6, 7, 8].map(id => ({ id, title: `编的疑问 ${id} 写得长一点好放不下`, note: '编', day: '2026-01-02' }));
const openRest = async () => {
  await tabTo('问题与提示');
  await me.until(`!!${q('.pg-review .questions .more')}`, '收起的按钮');
  await me.ev(`(b=>{b.focus();b.click()})(${q('.pg-review .questions .more')})`);
};
test('弹层开着时切页：返回一次就回课程页，再返回一次回到更早那页', async () => {
  me.api['/api/log/questions'] = many();
  await open([375, 667]);
  await me.ev("location.hash='#/week'");
  await sleep(300);
  await me.ev("location.hash='#/review'");
  await me.until(drawn);
  await openRest();
  await me.ev("location.hash='#/french'");
  await me.until("!document.getElementById('scrim').open", '关掉');
  await sleep(300);
  await me.ev('history.back()');
  await me.until("location.hash==='#/review'&&!history.state?.pgReview", '回课程页');
  await sleep(300);
  const dump = "JSON.stringify([navigation.currentEntry.index,navigation.entries().map(e=>e.url.split('#')[1]+JSON.stringify(e.getState()??''))])";
  const before = await me.ev(dump) + await me.ev('JSON.stringify(history.state)');
  await me.ev('history.back()');
  await me.until("location.hash==='#/week'", '一次就到更早那页', 2000).catch(async e => { throw new Error(e.message + ' 之前 ' + before + ' 之后 ' + await me.ev(dump)); });
});

// 真手指点一下（有用户手势），el 是取元素的表达式
const tap = async el => {
  const [x, y] = await me.ev(`(e=>{e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})(${el})`);
  await me.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await me.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(300);
};
test('手机真点、历史已满 50 条：弹层开着切页，返回回课程页，再返回回周计划，不退出工作台', async () => {
  me.api['/api/log/questions'] = many();
  for (let i = 0; i < 50; i++) await me.cdp.send('Page.navigate', { url: `about:blank#${i}` });
  await me.open([375, 667], { hash: '#/review' });
  await me.until(drawn);
  assert.equal(await me.ev('history.length'), 50);
  await tap(q('.side-nav a[data-r=week]'));
  await me.ev("location.hash='#/review'"); // 同一页面点过一次就算有手势，这条历史不会被当成可丢的
  await me.until(drawn);
  await tap("[...document.querySelectorAll('.pg-review .k-seg button')].find(b=>b.innerText==='问题与提示')");
  await me.until(`!!${q('.pg-review .questions .more')}`, '收起的按钮');
  await tap(q('.pg-review .questions .more'));
  assert.ok(await me.ev("document.getElementById('scrim').open"), '弹层开了');
  await me.ev("location.hash='#/french'");
  await me.until("!document.getElementById('scrim').open", '关掉');
  await sleep(300);
  await me.ev('history.back()');
  await me.until("location.hash==='#/review'&&!history.state?.pgReview", '回课程页');
  await sleep(300);
  await me.ev('history.back()');
  await me.until("location.hash==='#/week'", '一次就到周计划', 2000);
});

test('关弹层的同时按后退：留在课程页，不多退一页', async () => {
  const mouse = type => me.cdp.send('Input.dispatchMouseEvent', { type, x: 187, y: 20, button: 'left', clickCount: 1 }); // 弹层上方的遮罩
  me.api['/api/log/questions'] = many();
  for (const user of ['浏览器后退', '脚本后退抢在前面']) {
    await open([375, 667]);
    await me.ev("location.hash='#/week'");
    await sleep(300);
    await me.ev("location.hash='#/review'");
    await me.until(drawn);
    await openRest();
    await sleep(200);
    if (user === '脚本后退抢在前面') await me.ev("document.getElementById('scrim').addEventListener('click',()=>history.back(),{once:true,capture:true})");
    const { entries, currentIndex } = await me.cdp.send('Page.getNavigationHistory');
    await mouse('mousePressed');
    const up = mouse('mouseReleased');
    if (user === '浏览器后退') await me.cdp.send('Page.navigateToHistoryEntry', { entryId: entries[currentIndex - 1].id });
    await up;
    await sleep(600);
    assert.deepEqual(await me.ev("[location.hash,!!document.querySelector('.pg-review'),document.getElementById('scrim').open,!!history.state?.pgReview]"), ['#/review', true, false, false], user);
    await me.ev('history.back()');
    await me.until("location.hash==='#/week'", user + '：再退一次到周计划', 2000);
  }
});

test('弹层里点完最后一条就自己关，焦点回到问题卡', async () => {
  me.api['/api/log/questions'] = many();
  await open([375, 667]);
  await openRest();
  assert.equal(await me.ev(`getComputedStyle(${q('.pg-review-sheet')}).backgroundColor`), 'rgba(0, 0, 0, 0)', '弹层里没有灰底块');
  for (let k = 0; k < 8 && await me.ev("!!document.querySelector('.pg-review-sheet .resolve')"); k++) {
    await click('.pg-review-sheet .resolve');
    await sleep(150);
  }
  await me.until("!document.getElementById('scrim').open", '自己关');
  await sleep(200);
  assert.equal(await me.ev('location.hash'), '#/review');
  assert.ok(await me.ev("!!document.activeElement.closest('.pg-review .questions')"), await me.ev('document.activeElement.outerHTML.slice(0,80)'));
});

// ---------- 返工 2 ----------
const FR49 = 'Introduction à l’apprentissage automatique avancé', NOSPACE = 'Antidisestablishmentarianismpseudopseudo'; // 40 个字母没有空格
const COURSE_NAMES = ['课甲', '编的一门名字特别特别长的课程应用基础与实践', FR49, NOSPACE, '课戊', '课己', '课庚'];
const setCourses = (names, days = i => i + 1) => {
  me.api['/api/review'] = names.map((n, i) => file(n, [item(1, false)], { days_left: days(i) }));
  me.api['/api/review/weights'] = names.map((name, i) => ({ name, code: '', weight: 20 - i, where: '', project: false }));
};
for (const size of [[375, 667], [390, 844]]) test(`返工2 手机课程格 ${size.join('×')}：课名多长格子跟着高，字离上下边 6px、不压不切`, async () => {
  assert.deepEqual([FR49.length, NOSPACE.length, COURSE_NAMES[1].length], [49, 40, 21]);
  setCourses(COURSE_NAMES);
  for (const sel of ['课戊', ...COURSE_NAMES.slice(0, 4)]) { // 每个长名各当一回选中的
    await open(size, { hash: '#/review?c=' + encodeURIComponent(sel) });
    await tabTo('课程');
    await sleep(300);
    assert.deepEqual(await me.ev(`(()=>{const bad=[],all=[...document.querySelectorAll('.pg-review .course')];
      for(const e of all){const r=e.getBoundingClientRect(),name=e.querySelector('.course-title').firstChild.textContent.slice(0,6);
        for(const x of e.querySelectorAll('.course-title,.due,.caption small')){const g=document.createRange();g.selectNodeContents(x);for(const b of g.getClientRects()){if(!b.width)continue;
          if(b.top-r.top<5.9||r.bottom-b.bottom<5.9)bad.push(name+' 贴边 '+(b.top-r.top).toFixed(1)+'/'+(r.bottom-b.bottom).toFixed(1));if(b.right>r.right+.5||b.left<r.left-.5)bad.push(name+' 出左右')}}
        for(const o of all){if(o===e)continue;const b=o.getBoundingClientRect();if(r.left<b.right-1&&b.left<r.right-1&&r.top<b.bottom-1&&b.top<r.bottom-1)bad.push(name+' 压邻格')}}
      if(document.documentElement.scrollWidth>innerWidth)bad.push('横滚');return [...new Set(bad)]})()`), [], sel);
    assert.doesNotMatch(await text('#app'), /…/);
    // 最后一门滑得到、点得到
    assert.ok(await me.ev(`(()=>{const e=[...document.querySelectorAll('.pg-review .course')].at(-1);e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()`), '最后一门点得到');
    if (SHOTS && sel === FR49) { await me.ev("document.querySelector('.pg-review .tiles').scrollTop=0"); await shot(`长课名-${size[0]}x${size[1]}`); }
  }
});

const shot = async name => fs.writeFileSync(`${SHOTS}/${name}.png`, Buffer.from((await me.cdp.send('Page.captureScreenshot')).data, 'base64'));
const popData = () => {
  setCourses(Array.from({ length: 12 }, (_, i) => `编课${i + 1}`));
  me.api['/api/review'][0].exam_note = '很长的考试说明。'.repeat(200);
  me.api['/api/log/questions'] = many();
};
const POPUPS = [['考试', '.more-exams', '总览'], ['老师的话', '.full-note', '问题与提示'], ['问题', '.questions .more', '问题与提示']];
const X = '#modal .x[aria-label="关闭"]';
const openPopup = async (size, sel, tab) => {
  await open(size);
  if (size[0] < 821) await tabTo(tab);
  await me.until(`!!${q('.pg-review ' + sel)}?.checkVisibility()`, sel + ' 露出来');
  await me.ev(`(b=>{b.focus();b.click()})(${q('.pg-review ' + sel)})`);
  await me.until("document.getElementById('scrim').open", '弹层开');
  await sleep(350);
};
const rect = s => me.ev(`(r=>r&&[r.x,r.y,r.width,r.height])(${q(s)}?.getBoundingClientRect())`);
for (const [what, sel, tab] of POPUPS) for (const size of [[375, 667], [1440, 900]]) if (!(sel === '.full-note' && size[0] > 820)) test( // 电脑上老师的话在卡里滚，没有「看全文」按钮
  `返工2 ${what}弹层 ${size[0]}：有叉、44 见方、不压标题，点了关上焦点回原处`, async () => {
  popData();
  await openPopup(size, sel, tab);
  if (SHOTS) await shot(`弹层${what}-${size[0]}`);
  const box = await rect(X);
  assert.ok(box, '有「关闭」');
  assert.ok(box[2] >= 44 && box[3] >= 44, `点击范围 ${box[2]}×${box[3]}`);
  assert.equal(await me.ev(`(()=>{const g=document.createRange();g.selectNodeContents(${q('#modal h2')});const x=${q(X)}.getBoundingClientRect();return [...g.getClientRects()].some(t=>t.right>x.left&&t.left<x.right&&t.bottom>x.top&&t.top<x.bottom)})()`), false, '标题压叉');
  await click(X);
  await me.until("!document.getElementById('scrim').open", '关上');
  await sleep(300);
  assert.equal(await me.ev('location.hash'), '#/review');
  assert.ok(await me.ev(`document.activeElement.matches(${JSON.stringify('.pg-review ' + sel)})`), '焦点回到打开它的按钮');
});

const clickAt = async (x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await me.cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); };
for (const [what, sel, tab] of POPUPS) test(`返工2 ${what}弹层：叉单独点、和后退同时、后退抢先，各 5 遍不多退一页`, async () => {
  popData();
  await me.open([375, 667], { hash: '#/week', settle: false });
  for (const order of ['只点叉', '点叉同时后退', '后退抢先']) for (let i = 0; i < 5; i++) {
    await open([375, 667]);
    await me.ev("location.hash='#/week'");
    await sleep(150);
    await me.ev("location.hash='#/review'");
    await me.until(drawn);
    await tabTo(tab);
    await me.until(`!!${q('.pg-review ' + sel)}?.checkVisibility()`);
    await click('.pg-review ' + sel);
    await sleep(300);
    const [x, y, w, h] = await rect(X), at = [x + w / 2, y + h / 2];
    const { entries, currentIndex } = await me.cdp.send('Page.getNavigationHistory');
    const back = () => me.cdp.send('Page.navigateToHistoryEntry', { entryId: entries[currentIndex - 1].id });
    if (order === '只点叉') await clickAt(...at);
    else if (order === '点叉同时后退') { const c = clickAt(...at), b = back(); await c; await b; }
    else { const b = back(); await clickAt(...at); await b; }
    await sleep(400);
    assert.deepEqual(await me.ev("[location.hash,!!document.querySelector('.pg-review'),document.getElementById('scrim').open,!!history.state?.pgReview]"), ['#/review', true, false, false], `${order} 第 ${i + 1} 遍`);
    await me.ev('history.back()');
    await me.until("location.hash==='#/week'", `${order}：再退一次到周计划`, 2000);
  }
});

for (const size of [[1440, 900], [1024, 768]]) test(`返工2 课程少时格子不成长条 ${size.join('×')}`, async () => {
  for (const n of [1, 2, 3, 4, 7]) {
    setCourses(Array.from({ length: n }, (_, i) => `课${i + 1}`));
    await open(size);
    await sleep(300);
    const t = await me.ev("[...document.querySelectorAll('.pg-review .course')].map(e=>{const r=e.getBoundingClientRect();return [Math.round(r.top-e.parentNode.getBoundingClientRect().top),Math.round(r.height)]})");
    if (n <= 4) { assert.ok(t.every(([, h]) => h <= 96), `${n} 门高 ${t.map(x => x[1])}`); assert.equal(t[0][0], 0, '从上往下排'); }
    if (SHOTS) await shot(`课${n}门-${size[0]}x${size[1]}`);
  }
});

test('返工2 学习线清单读不到写「没读到」，不说还没有项目说明', async () => {
  setCourses(['项目戊']);
  me.api['/api/review'][0] = { ...me.api['/api/review'][0], line: 'L' };
  me.api['/api/review/weights'][0].project = true;
  me.broken.add('/api/lessons/catalog');
  await open();
  assert.match(await text('.pg-review .rv-tips'), /没读到/);
  assert.doesNotMatch(await text('.pg-review .rv-tips'), /还没有/);
});

test('返工2 409 之后不给「再试一次」，只留「请再勾一次」', async () => {
  await open();
  await me.ev("__mode='409'");
  await tick(1);
  await me.until("!!document.querySelector('.pg-review-fails li')");
  assert.match(await text('.pg-review-fails'), /请再勾一次/);
  assert.equal(await me.ev("!!document.querySelector('.pg-review-fails .retry')"), false);
  assert.equal(await me.ev("!!document.querySelector('.pg-review-fails .ok')"), true);
});

test('返工2 375 上失败框和两行长的提示条不重叠、都在屏内', async () => {
  me.api['/api/review'][0].items = [item(1, false), item(2, false), item(3, false, L60)];
  await open([375, 667], { hash: '#/review?c=' + encodeURIComponent('课程甲') });
  await me.ev("__mode='hold'");
  await tick(1); await tick(2);
  await me.ev("__held.shift()('fail')");
  await me.until('__held.length===1');
  await me.ev("__held.shift()('ok')");
  await me.until("!!document.querySelector('.k-toast.open')&&!!document.querySelector('.pg-review-fails li')");
  await sleep(400);
  const [a, t] = await Promise.all([rect('.pg-review-fails'), rect('.k-toast.open')]);
  assert.ok(t[3] > 50, '提示条折成两行以上，高 ' + t[3]);
  assert.ok(a[1] + a[3] <= t[1], `失败框底 ${a[1] + a[3]} 提示条顶 ${t[1]}`);
  assert.ok(t[0] >= 0 && t[0] + t[2] <= 375 && a[1] >= 0, '都在屏内');
  if (SHOTS) await shot('失败框与提示-375x667');
});

test('返工2 「弄懂了」回包慢，期间关掉又开别的弹层：回包不关新弹层', async () => {
  popData();
  me.api['/api/log/questions'] = many().slice(0, 3); // 弹层里只剩 1 条，点完本该自己关
  await openPopup([375, 667], '.questions .more', '问题与提示');
  await me.ev("__mode='hold'");
  await click('.pg-review-sheet .resolve');
  await me.ev("dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
  await sleep(300);
  await click('.pg-review .full-note');
  await sleep(300);
  await me.ev("__held.shift()('ok')");
  await sleep(500);
  assert.equal(await me.ev("document.getElementById('scrim').open"), true);
  assert.match(await text('#modal h2'), /老师的话/);
});

// ---------- 返工 3 ----------
const touchAt = async ([x, y], timestamp) => {
  await me.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }], timestamp });
  await me.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], timestamp });
};
const center = el => me.ev(`(e=>{const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})(${el})`);
const examData = (qn, note) => {
  popData();
  me.api['/api/review'][0].exam_note = '很长的考试说明。'.repeat(note);
  me.api['/api/log/questions'] = many().slice(0, qn);
};
// 页面上真正收到的点击（被拦下的到不了这里）
const COUNT = "window.__got=[];document.addEventListener('click',e=>__got.push(e.target.closest('button,a')?.className||e.target.tagName))";
const enter = async () => { for (const type of ['keyDown', 'keyUp']) await me.cdp.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: type === 'keyDown' ? '\r' : undefined }); };
for (const size of [[375, 667], [390, 844]]) for (const [what, sel, tab] of POPUPS) test(`返工3 ${what}弹层 ${size[0]}：叉连点两下不穿到下层、开弹层连点不点进弹层`, async () => {
  for (const [qn, note] of [[4, 40], [8, 200]]) {
    examData(qn, note);
    await open(size);
    await tabTo(tab);
    await sleep(300);
    if (!(await me.ev(`!!${q('.pg-review ' + sel)}?.checkVisibility()`))) continue; // 这种内容长度没有收起的按钮
    await me.ev(COUNT);
    for (const gap of [50, 90, 150, 300]) {
      await sleep(550);
      await me.ev('__got.length=0');
      const at1 = await center(q('.pg-review ' + sel));
      await touchAt(at1); await sleep(gap); await touchAt(at1);
      await sleep(500);
      assert.deepEqual(await me.ev("[document.getElementById('scrim').open,__got.length,__sent.length]"), [true, 1, 0], `开 ${qn}/${note} 间隔 ${gap}`);
      await me.ev('__got.length=0');
      const at = await center(q(X));
      await touchAt(at); await sleep(gap); await touchAt(at);
      await sleep(500);
      assert.deepEqual(await me.ev("[document.getElementById('scrim').open,__got.length,__sent.length,location.hash]"), [false, 1, 0, '#/review'], `关 ${qn}/${note} 间隔 ${gap}`);
    }
  }
});

const UNDER = `(()=>{const [x,y]=window.__at;return [...document.querySelectorAll('.pg-review .rv-board .resolve')].some(b=>{const r=b.getBoundingClientRect();return r.width&&x>r.left+2&&x<r.right-2&&y>r.top+2&&y<r.bottom-2})})()`;
test('返工3 叉正下方是「弄懂了」时连点三下，问题不会被记成弄懂了', async () => {
  let found = 0;
  for (const size of [[375, 667], [390, 844]]) for (let note = 1; note <= 70; note++) {
    examData(8, note);
    await open(size);
    await tabTo('问题与提示');
    await sleep(200);
    if (!(await me.ev(`!!${q('.pg-review .full-note')}?.checkVisibility()`))) continue;
    await click('.pg-review .full-note');
    await sleep(350);
    const at = await center(q(X));
    await me.ev(`window.__at=${JSON.stringify(at)}`);
    if (!(await me.ev(UNDER))) continue;
    found++;
    await touchAt(at); await sleep(250); await touchAt(at); await sleep(250); await touchAt(at);
    await sleep(500);
    assert.deepEqual(await me.ev('__sent'), [], `${size[0]} 说明 ${note} 句`);
    break;
  }
  assert.ok(found, '至少对上一组位置');
});

// 开「老师的话」，点叉，隔 gap 毫秒在偏 dx 处再点一下；回页面实际收到几次、两下实隔多少
const again = async (gap, dx = 0) => {
  await openPopup([375, 667], '.full-note', '问题与提示');
  await me.ev(COUNT + ";window.__ts=[];addEventListener('pointerup',e=>__ts.push(e.timeStamp),true)");
  const [x, y] = await center(q(X));
  const t = Date.now() / 1000; // 事件时间直接给定，门槛前后才量得准
  await touchAt([x, y], t); await sleep(gap); await touchAt([x - dx, y + (dx ? 4 : 0)], t + gap / 1000);
  await sleep(150);
  return me.ev('[__got.length,Math.round(__ts[1]-__ts[0])]');
};
test('返工3 门槛：同一处 40 像素内、500 毫秒内不算；偏 80 像素或过了 500 毫秒照常', async () => {
  examData(8, 200);
  const log = [];
  for (const [gap, dx] of [[50, 0], [200, 10], [300, 30], [450, 0], [480, 0], [499, 0], [501, 0], [520, 0], [700, 0], [50, 80]]) {
    const [got, real] = await again(gap, dx);
    log.push(`设 ${gap} 偏 ${dx}：实隔 ${real}，页面收到 ${got} 次`);
    if (dx === 80) assert.equal(got, 2, log.at(-1));
    else if (Math.abs(real - 500) >= 5) assert.equal(got, real < 500 ? 1 : 2, log.at(-1));
  }
  console.error(log.join('\n'));
});

test('返工3 关掉后马上点别处有反应（50 毫秒就行）', async () => {
  examData(8, 200);
  await openPopup([375, 667], '.full-note', '问题与提示');
  await touchAt(await center(q(X)));
  await sleep(50);
  await touchAt(await center("[...document.querySelectorAll('.pg-review .k-seg button')].find(b=>b.innerText==='章节')"));
  await me.until("document.querySelector('.pg-review.pg-page').dataset.tab==='chapters'", '切到章节', 1000);
});

test('返工3 键盘不受影响；Esc 关的和换页后，同一处马上点就有效', async () => {
  examData(8, 200);
  await openPopup([375, 667], '.full-note', '问题与提示');
  await touchAt(await center(q(X)));
  await me.until("!document.getElementById('scrim').open");
  await enter(); // 焦点回到「看全文」，马上按回车
  await me.until("document.getElementById('scrim').open", '回车立刻又开');
  await sleep(600);
  const at = await center(q(X));
  await me.ev("dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
  await me.until("!document.getElementById('scrim').open");
  await me.ev(COUNT);
  await sleep(50);
  await touchAt(at);
  await sleep(100);
  assert.equal(await me.ev('__got.length'), 1, 'Esc 关的不挡');
});

const boxes = () => me.ev("['.pg-review-fails','.k-toast.open'].map(s=>{const r=document.querySelector(s)?.getBoundingClientRect();return r&&[r.left,r.top,r.right,r.bottom]})");
const noOverlap = async (when) => {
  await sleep(350);
  const [f, t] = await boxes(), [w, h] = await me.ev('[innerWidth,innerHeight]');
  for (const b of [f, t]) if (b) assert.ok(b[0] >= -0.5 && b[1] >= -0.5 && b[2] <= w + 0.5 && b[3] <= h + 0.5, `${when}：出屏 ${b}`);
  if (f && t) assert.ok(f[3] <= t[1] + 0.5 || t[3] <= f[1] + 0.5 || f[2] <= t[0] || t[2] <= f[0], `${when}：重叠 失败框 ${f} 提示条 ${t}`);
  return [f, t];
};
for (const size of [[375, 667], [390, 844], [1440, 900]]) for (const weights of [true, false]) test(`返工3 失败框和各种提示不重叠 ${size[0]}${weights ? '' : '（权重没读到）'}`, async () => {
  me.api['/api/review'] = [file('课程甲', [item(1, false), item(2, false, L60), item(3, false), item(4, false)], { days_left: 9 })];
  if (!weights) me.api['/api/review/weights'] = [];
  me.api['/api/log/questions'] = [1, 2, 3].map(id => ({ id, title: '很长的编的疑问'.repeat(8) + id, note: '编', day: '2026-01-02' }));
  await open(size, { hash: '#/review?c=' + encodeURIComponent('课程甲') });
  const mode = m => me.ev(`__mode='${m}'`), phone = size[0] < 821;
  await mode('fail'); await tick(0);
  await me.until("document.querySelectorAll('.pg-review-fails li').length===1");
  await mode('ok'); await tick(2);
  assert.ok((await noOverlap('一条失败＋打勾成功'))[1], '有提示条');
  await click('.k-toast button'); await noOverlap('撤销成功');
  await mode('fail'); await tick(1);
  await me.until("document.querySelectorAll('.pg-review-fails li').length===2");
  await noOverlap('两条失败');
  if (phone) await tabTo('问题与提示');
  await mode('ok'); await click('.pg-review .rv-board .resolve');
  assert.ok((await noOverlap('两条失败＋弄懂了成功'))[1], '有提示条');
  await mode('fail'); await click('.pg-review .rv-board .resolve');
  const [, t] = await noOverlap('两条失败＋弄懂了失败');
  assert.ok(t, '有提示条');
  if (SHOTS) await shot(`失败框与弄懂失败${weights ? '' : '-权重没读到'}-${size[0]}`);
  await sleep(5000);
  assert.equal((await noOverlap('提示条消失后'))[1], null);
  await mode('ok'); if (phone) await tabTo('章节'); await tick(3);
  await noOverlap('提示条再出来');
  if (SHOTS) await shot(`失败框与打勾-${weights ? '' : '权重没读到-'}${size[0]}`);
  await me.ev("location.hash='#/week'");
  await sleep(300);
  assert.equal(await me.ev("[!!document.querySelector('.rv-stack'),document.querySelector('.k-toast')?.parentElement.tagName].join()"), 'false,BODY', '离开本页提示条还给 body');
});

for (const width of [821, 860, 899]) test(`返工3 ${width} 宽：没有空格的长课名不横向溢出、不切字`, async () => {
  for (const n of [3, 5]) {
    setCourses(['Modélisation-stochastique-et-apprentissage-par-renforcement', 'CS-7643-Deep-Learning-Fundamentals-Advanced-Topics', NOSPACE, '课丁', '课戊'].slice(0, n));
    await open([width, 700]);
    await sleep(300);
    assert.deepEqual(await me.ev(`(()=>{const l=document.querySelector('.pg-review .tiles'),bad=[];for(const b of [l,...document.querySelectorAll('.pg-review .exams,.pg-review .summary .k-card-b,.pg-review .overview')])if(b.scrollWidth>b.clientWidth+1)bad.push('横向溢出 '+b.className+' '+(b.scrollWidth-b.clientWidth));
      for(const e of l.querySelectorAll('.course')){const r=e.getBoundingClientRect(),g=document.createRange();g.selectNodeContents(e.querySelector('.course-title'));for(const b of g.getClientRects())if(b.width&&(b.right>r.right+.5||b.left<r.left-.5))bad.push('字出格')}return [...new Set(bad)]})()`), [], `${n} 门`);
  }
  if (SHOTS && width === 821) await shot('长课名-821');
});

// ---------- 返工 4 ----------
// 每个按钮连点三下（间隔 200 毫秒）：页面只收到一下、最多写一次。全部间隔和尺寸的表见交回
const taps3 = async (size, sel, gap = 200) => {
  const hit = size[0] < 821 ? touchAt : clickAt2;
  const at = await me.ev(`(e=>{e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})(${q(sel)})`);
  await me.ev("window.__got=[];__sent.length=0");
  const t = Date.now() / 1000; // 事件时间直接给定：机器忙时派发拖过 500 毫秒，就不是在测连点了
  for (let i = 0; i < 3; i++) { if (i) await sleep(gap); await hit(at, t + (i * gap) / 1000); }
  await sleep(350);
  return me.ev('[__sent.length,__got.length]');
};
const clickAt2 = async ([x, y], timestamp) => { for (const type of ['mousePressed', 'mouseReleased']) await me.cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, timestamp }); };
const fails2 = async () => { await me.ev("__mode='fail'"); await tick(0); await tick(1); await me.until("document.querySelectorAll('.pg-review-fails li').length===2"); await me.ev("__mode='ok'"); };
const open4 = async (size, tab, hash) => {
  me.api['/api/review'] = ['课甲', '课乙', '课丙'].map((n, i) => file(n, [1, 2, 3, 4, 5, 6].map(k => item(k, false)), { days_left: 3 + i * 2 }));
  me.api['/api/review/weights'] = ['课甲', '课乙', '课丙'].map((name, i) => ({ name, code: '', weight: 9 - i, where: '', project: false }));
  me.api['/api/log/questions'] = many();
  await open(size, hash ? { hash } : undefined);
  await me.ev(COUNT);
  if (size[0] < 821) await tabTo(tab);
  await sleep(200);
};
const BUTTONS = [ // [名字, 手机页签, 点之前要做的, 目标, 应写几次, 地址]
  ['章节勾', '章节', null, '.pg-review [data-key=tick1]', 1],
  ['标记已复习', '章节', null, '.pg-review .hero .mark', 1],
  ['撤销', '章节', async () => { await tick(1); await me.until("!!document.querySelector('.k-toast.open button')"); await sleep(300); }, '.k-toast.open button', 1],
  ['再试一次', '章节', fails2, '.pg-review-fails .retry', 1],
  ['知道了', '章节', fails2, '.pg-review-fails .ok', 0],
  ['弄懂了（卡里）', '问题与提示', null, '.pg-review .rv-board .resolve', 1],
  ['弄懂了（弹层里）', '问题与提示', async () => { await click('.pg-review .questions .more'); await sleep(600); }, '.pg-review-sheet .resolve', 1],
  ['固定这门课', '课程', async () => { await click('.pg-review .focus'); }, '.pg-review .pin', 0],
  ['回到推荐', '章节', null, '.pg-review .hero .back', 0, '#/review?c=' + encodeURIComponent('课乙')],
  ['点课', '课程', null, '.pg-review [data-key=course1]', 0],
  ['点考试', '总览', null, '.pg-review .exams .exam:nth-of-type(2)', 0],
];
for (const size of [[375, 667], [1440, 900]]) for (const [name, tab, before, sel, writes, hash] of BUTTONS) test(`返工4 ${name} ${size[0]}：连点三下只算一下`, async () => {
  await open4(size, tab, hash);
  if (before) await before();
  await me.until(`!!${q(sel)}?.checkVisibility()`, sel);
  assert.deepEqual(await taps3(size, sel), [writes, 1]);
});

test('返工4 不同按钮先后点（60 毫秒）两下都算；同一处超过 500 毫秒照常；键盘不挡', async () => {
  await open4([1440, 900], '章节');
  const at = s => me.ev(`(r=>[r.x+r.width/2,r.y+r.height/2])(${q(s)}.getBoundingClientRect())`);
  const a = await at('.pg-review [data-key=tick1]'), b = await at('.pg-review [data-key=tick2]');
  assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) >= 44, '两章隔得开');
  await me.ev('__sent.length=0');
  await clickAt(...a); await sleep(60); await clickAt(...b);
  await sleep(300);
  assert.equal(await me.ev('__sent.length'), 2, '两章都记上');
  await sleep(300);
  await clickAt(...a); await sleep(650); await clickAt(...a);
  await sleep(300);
  assert.equal(await me.ev('__sent.length'), 4, '超过 500 毫秒的第二下算');
  await me.ev(`${q('.pg-review [data-key=tick3]')}.focus()`);
  await enter(); await sleep(60); await me.ev(`${q('.pg-review [data-key=tick3]')}.focus()`); await enter();
  await sleep(400);
  assert.equal(await me.ev('__sent.length'), 6, '键盘两下都算');
});

test('返工4 弄懂了回包没到就离开再回来、再点：只发一次，回来的页面也拿掉这一条', async () => {
  await open4([1440, 900], '问题与提示');
  const sel = '.pg-review .rv-board .resolve';
  const press = async () => { await me.until(`!!${q(sel)}`, sel); await me.ev(`${q(sel)}.click()`); };
  const ids = () => me.ev("[...document.querySelectorAll('.pg-review .rv-board .resolve')].map(b=>b.dataset.key)");
  await me.ev("__mode='hold';__sent.length=0");
  await press();
  await me.ev("location.hash='#/note'"); await sleep(300);
  await me.ev("location.hash='#/review'");
  await press();
  await sleep(300);
  await me.ev('__held.forEach(go=>go("ok"))');
  await sleep(500);
  assert.deepEqual((await sent()).map(x=>x[0]), ['/api/log/questions/1/resolve']);
  assert.ok(!(await ids()).includes('resolve1'), '记上的那条不再列着');
});

// ===== 上线后小修 =====

test('同一处每 400 毫秒一直点：隔一下算一下，不会永远不算', async () => {
  await open4([1440, 900], '章节');
  const at = await center(q('.pg-review [data-key=tick1]')), t = Date.now() / 1000;
  await me.ev('__sent.length=0');
  for (let k = 0; k < 5; k++) { await clickAt2(at, t + k * .4); await sleep(150); }
  assert.equal(await me.ev('__sent.length'), 3);
});

test('老师的话两头的英文直引号去掉，只去最外面一对', async () => {
  me.api['/api/review'][0].exam_note = '"会考 "推导" 一章"';
  await open();
  assert.equal(await me.ev(`${q('.pg-review .teacher')}.textContent`), '会考 "推导" 一章');
});

test('记上弄懂以后后端又改回没弄懂：这页照样列出来，能再记一次', async () => {
  await open4([1440, 900], '问题与提示');
  me.api['/api/log/questions'] = many().slice(0, 1);
  await open([1440, 900]);
  await click('.pg-review .resolve');
  await me.until(`!${q('.pg-review .resolve')}`, '拿掉');
  await me.ev("location.hash='#/week'");
  await sleep(200);
  await me.ev("location.hash='#/review'");
  await me.until(`!!${q('.pg-review .resolve')}`, '又列出来', 3000);
  await click('.pg-review .resolve');
  await sleep(200);
  assert.equal((await sent()).filter(x => x[0].includes('/resolve')).length, 2);
});

test('1280×800 章节名折成三行：前 4 行整行露出来，高度让给章节列表', async () => {
  me.api['/api/review'][0].items = Array.from({ length: 12 }, (_, i) => item(i + 1, false, `第 ${i + 1} 章 ${'编的长章节名'.repeat(5)}`));
  await open([1280, 800]);
  await sleep(300);
  const [list, rows] = await me.ev(`(l=>[l.getBoundingClientRect().bottom,[...l.querySelectorAll('.chapter')].slice(0,4).map(r=>Math.round(r.getBoundingClientRect().bottom))])(${q('.pg-review .chapter-list')})`);
  assert.ok(rows.every(b => b <= list + 1), `列表底 ${list}，前 4 行底 ${rows}`);
});

test('821 和 860 宽：法语长词不从中间断开', async () => {
  const fr = 'Électrophysiologie anticonstitutionnellement';
  me.api['/api/review'] = [file(fr, [item(1, false, '第 1 章 Introduction à l’électroencéphalographie')], { days_left: 3 }), file('课程乙', [item(1, false)], { days_left: 20 })];
  me.api['/api/review/weights'] = [{ name: fr, code: '', weight: 3, where: '', project: false }, { name: '课程乙', code: '', weight: 1, where: '', project: false }];
  for (const size of [[821, 900], [860, 700]]) {
    await open(size);
    await sleep(300);
    assert.deepEqual(await me.ev(`(()=>{const out=[],w=document.createTreeWalker(${q('.pg-review')},NodeFilter.SHOW_TEXT);let n;while(n=w.nextNode())for(const m of n.data.matchAll(/[A-Za-zÀ-ÿ]{3,}/g)){const r=document.createRange();r.setStart(n,m.index);r.setEnd(n,m.index+m[0].length);if(r.getClientRects().length>1)out.push(m[0])}return out})()`), [], size.join('x'));
  }
});

test('电脑版三行高度：全部章节放得下时只占内容高度、剩下的给老师的话；放不下才按 47:18', async () => {
  const note1 = '只有一行简短说明。';
  const note2 = '第一行：考试重点是前面讲过的三个推导。第二行：带一页手写公式纸和计算器。';
  const noteLong = '考前要把所有章节的推导重新走一遍。'.repeat(18);
  const bad = [];
  for (const chN of [3, 12, 40]) for (const [nName, note] of [['1行', note1], ['2行', note2], ['很长', noteLong]]) {
    me.api['/api/review'] = [file('课程甲', Array.from({ length: chN }, (_, i) => item(i + 1, i < 1)), { days_left: 9, exam_note: note }), file('课程乙', [item(1, false)], { days_left: 20 })];
    me.api['/api/review/weights'] = [{ name: '课程甲', code: '', weight: 3, where: '', project: false }, { name: '课程乙', code: '', weight: 1, where: '', project: false }];
    await open([1912, 914]);
    await sleep(150);
    const m = await me.ev(`(()=>{const R=e=>e.getBoundingClientRect(),b=document.querySelector('.pg-review .rv-board'),ch=document.querySelector('.pg-review .chapters'),cl=document.querySelector('.pg-review .chapter-list'),ex=document.querySelector('.pg-review .extra'),tips=document.querySelector('.pg-review .rv-tips'),tb=tips.querySelector('.k-card-b');
      const gap=parseFloat(getComputedStyle(b).rowGap),avail=R(b).height-2*gap;
      return {chH:R(ch).height,exH:R(ex).height,cap47:avail*.47,cap18:avail*.18,clOver:cl.scrollHeight-cl.clientHeight,tbOver:tb.scrollHeight-tb.clientHeight,tbClip:R(tb).bottom-R(tips).bottom};})()`);
    const tag = `${chN}章+${nName}`;
    if (m.clOver <= 1) {
      // 全部章节放得下：不应被撑到 47%（多余留白应该让给老师的话），2 行以内老师的话不许有滚动条
      if (m.chH > m.cap47 + 2) bad.push(`${tag} 章节超 47%: ${m.chH.toFixed(1)} > ${m.cap47.toFixed(1)}`);
      if (chN === 3 && m.chH > m.cap47 * 0.7) bad.push(`${tag} 3章没缩到内容高度: ${m.chH.toFixed(1)} (47%=${m.cap47.toFixed(1)})`);
      if (nName !== '很长' && m.tbOver > 1) bad.push(`${tag} 老师的话有滚动条: +${m.tbOver.toFixed(1)}px`);
      if (Math.abs((m.cap47 - m.chH) - (m.exH - m.cap18)) > 2) bad.push(`${tag} 省下的高度没全给老师的话: 省 ${(m.cap47 - m.chH).toFixed(1)} 多 ${(m.exH - m.cap18).toFixed(1)}`);
      if (m.exH <= m.cap18 + 1) bad.push(`${tag} 没让出高度给老师的话: exH=${m.exH.toFixed(1)} cap18=${m.cap18.toFixed(1)}`);
    } else {
      // 放不下：维持约 47 : 18
      if (Math.abs(m.chH / m.exH - 47 / 18) > 0.15) bad.push(`${tag} 放不下时比例偏离 47:18: ${(m.chH / m.exH).toFixed(2)}`);
    }
    if (m.tbClip > 1) bad.push(`${tag} 老师的话正文溢出卡片底 ${m.tbClip.toFixed(1)}px`);
  }
  assert.deepEqual(bad, []);
});

test('1280×720 老师的话：无问题时并成一行让高度、至少完整两行无滚动条；更长露整行加看全文、不留半行', async () => {
  const waitStable = () => me.ev(`new Promise(res=>{let last='',since=performance.now();const sig=()=>{const t=document.querySelector('.pg-review .rv-tips');const q=document.querySelector('.pg-review .questions');const b=document.querySelector('.pg-review .rv-board');return [t?.getBoundingClientRect().height,q?.getBoundingClientRect().height,b?.getBoundingClientRect().height,t?.querySelector('.k-card-b')?.scrollHeight,t?.querySelector('.full-note')?.hidden].join('|');};last=sig();const step=()=>{const n=sig();if(n!==last){last=n;since=performance.now();}if(performance.now()-since>=500)return res();requestAnimationFrame(step);};requestAnimationFrame(step);})`);
  const note2 = '第一行：考试重点是前面讲过的三个推导。第二行：带一页手写公式纸和计算器。这里再加几个字让它稳稳占满两行。';
  const noteLong = '考前要把所有章节的推导重新走一遍，尤其是带英文术语的 Stochastic Calculus 和时间序列部分。'.repeat(6);
  const bad = [];
  for (const [size, hasQ, chN, nName, note] of [
    [[1280, 720], false, 12, '2行', note2],
    [[1280, 720], false, 40, '2行', note2],
    [[1280, 720], false, 12, '很长', noteLong],
    [[1280, 720], true, 12, '2行', note2],
    [[1280, 720], true, 12, '很长', noteLong],
    [[1912, 948], false, 12, '2行', note2],
    [[1912, 948], false, 12, '很长', noteLong],
    [[1440, 900], false, 12, '2行', note2],
  ]) {
    me.api['/api/review'] = [file('课程甲', Array.from({ length: chN }, (_, i) => item(i + 1, i < 1)), { days_left: 9, exam_note: note }), file('课程乙', [item(1, false)], { days_left: 20 })];
    me.api['/api/review/weights'] = [{ name: '课程甲', code: '', weight: 3, where: '', project: false }, { name: '课程乙', code: '', weight: 1, where: '', project: false }];
    me.api['/api/log/questions'] = hasQ ? [{ id: 1, title: '编的问题', note: '编', day: '2026-01-02', course: '课程甲' }] : [];
    await open(size);
    await waitStable();
    const m = await me.ev(`(()=>{
      const R=e=>e.getBoundingClientRect();
      const q=document.querySelector('.pg-review .questions');
      const tips=document.querySelector('.pg-review .rv-tips');
      const tb=tips.querySelector('.k-card-b');
      const p=tb.querySelector('.teacher');
      const full=tips.querySelector('.full-note');
      const lh=parseFloat(getComputedStyle(p).lineHeight);
      const tbr=R(tb);
      const pr=p?R(p):{top:0,bottom:0,height:0};
      const pClip=p&&getComputedStyle(p).overflowY==='hidden';
      const clipTop=pClip?Math.max(tbr.top,pr.top):tbr.top;
      const clipBot=pClip?Math.min(tbr.bottom,pr.bottom):tbr.bottom;
      const fullLines=(()=>{
        if(!p)return 0;
        const r=document.createRange();r.selectNodeContents(p);
        const ys=[...r.getClientRects()].filter(x=>x.width>1).map(x=>({t:x.top,b:x.bottom}));
        const rows=[];for(const y of ys){const g=rows.find(a=>Math.abs(a.t-y.t)<lh*.4);if(g){g.b=Math.max(g.b,y.b);}else rows.push({t:y.t,b:y.b});}
        return rows.length;
      })();
      const visLines=(()=>{
        if(!p||p.hidden)return {whole:0,half:0,tops:0};
        const r=document.createRange();r.selectNodeContents(p);
        const ys=[...r.getClientRects()].filter(x=>x.width>1).map(x=>({t:x.top,b:x.bottom}));
        const rows=[];for(const y of ys){const g=rows.find(a=>Math.abs(a.t-y.t)<lh*.4);if(g){g.b=Math.max(g.b,y.b);}else rows.push({t:y.t,b:y.b});}
        let whole=0,half=0;
        for(const row of rows){
          if(row.t>=clipTop-1 && row.b<=clipBot+1) whole++;
          else if(row.t<clipBot-1 && row.b>clipTop+1) half++;
        }
        return {whole,half,total:rows.length};
      })();
      const tipsClip=R(p).height>0 && R(p).bottom>R(tips).bottom+1;
      return {
        qH:R(q).height, tipsH:R(tips).height, tbH:R(tb).height,
        pH:pr.height, clamped:!!p?.classList.contains('clamped'),
        tbOver:tb.scrollHeight-tb.clientHeight,
        lh, fullLines, visLines, tipsClip,
        hasFull:!!full && !full.hidden && full.checkVisibility(),
        pHidden:p?.hidden,
      };
    })()`);
    const tag = `${size.join('×')} q=${hasQ?1:0} ch=${chN} ${nName}`;
    if (!hasQ && size[0] === 1280 && m.qH > 32) bad.push(`${tag} 无问题时没压成一行小字: qH=${m.qH.toFixed(1)}`);
    if (nName === '2行' && m.fullLines <= 2) {
      if (m.tbOver > 1) bad.push(`${tag} 2行有滚动条: +${m.tbOver.toFixed(1)}px (tbH=${m.tbH.toFixed(1)})`);
      if (m.visLines.whole < Math.min(2, m.fullLines)) bad.push(`${tag} 完整行不足2行: whole=${m.visLines.whole} total=${m.fullLines} tbH=${m.tbH.toFixed(1)} lh=${m.lh}`);
      if (m.visLines.half > 0) bad.push(`${tag} 有半行: half=${m.visLines.half} whole=${m.visLines.whole} tbH=${m.tbH.toFixed(1)}`);
    } else {
      // 放不下（含窄栏折成多行）：露整行 + 「看全文」，不许有滚动条也不许留半行
      if (m.tbOver > 1) bad.push(`${tag} 放不下有滚动条: +${m.tbOver.toFixed(1)}px`);
      if (m.visLines.half > 0) bad.push(`${tag} 放不下有半行: half=${m.visLines.half} whole=${m.visLines.whole} tbH=${m.tbH.toFixed(1)}`);
      if (!m.hasFull) bad.push(`${tag} 放不下没露「看全文」`);
      if (m.visLines.whole < 2) bad.push(`${tag} 放不下至少应露 2 个整行: whole=${m.visLines.whole}`);
    }
    if (m.tipsClip) bad.push(`${tag} 正文溢出卡片底`);
    if (size[0] === 1280 && !hasQ && chN === 12 && nName === '很长' && m.hasFull) {
      await click('.pg-review .full-note');
      await me.until("document.getElementById('scrim').open", '看全文打开弹层');
      const modalText = await text('#modal');
      assert.ok(modalText.includes('Stochastic Calculus'), '看全文弹层要有全部内容');
      await me.ev("dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
      await me.until("!document.getElementById('scrim').open", 'Esc 关掉');
    }
  }
  assert.deepEqual(bad, []);
});

test('1280×720 项目进度可滚到底、四个笔记链接都点得到；同时有老师的话时看全文和链接都保留', async () => {
  const step = '先检查小组实验报告中的数据和公式，再把修改意见整理成表，发给组员确认有没有遗漏。最后检查参考文献。';
  const notes = ['2026-01-01｜笔记｜资料一', '2026-01-02｜笔记｜资料二', '2026-01-03｜笔记｜资料三', '2026-01-04｜笔记｜资料四'];
  const waitStable = () => me.ev(`new Promise(res=>{let last='',since=performance.now();const sig=()=>{const tb=document.querySelector('.pg-review .rv-tips .k-card-b');return [tb?.clientHeight,tb?.scrollHeight,tb?.className].join('|');};last=sig();const step=()=>{const n=sig();if(n!==last){last=n;since=performance.now();}if(performance.now()-since>=500)return res();requestAnimationFrame(step);};requestAnimationFrame(step);})`);
  const bad = [];
  for (const [label, examNote] of [['只有项目进度', ''], ['老师的话+项目进度', '第一行：项目答辩重点讲实验设计。第二行：带好备份数据与图表。第三行：每人五分钟讲解加两分钟提问。']]) {
    me.api['/api/review'] = [file('项目甲', Array.from({ length: 12 }, (_, i) => item(i + 1, i < 1)), { days_left: 9, exam_note: examNote, status: '在做', next_step: step, notes })];
    me.api['/api/review/weights'] = [{ name: '项目甲', code: '', weight: 3, where: '', project: true }];
    me.api['/api/log/questions'] = [];
    await open([1280, 720]);
    await waitStable();
    const box = await me.ev(`(r=>[r.left+r.width/2,r.top+r.height/2])(document.querySelector('.pg-review .rv-tips .k-card-b').getBoundingClientRect())`);
    await me.cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: box[0], y: box[1], deltaX: 0, deltaY: 400 });
    await sleep(100);
    const res = await me.ev(`(()=>{
      const R=e=>e.getBoundingClientRect(),tb=document.querySelector('.pg-review .rv-tips .k-card-b'),full=document.querySelector('.pg-review .full-note');
      const clipped=tb.classList.contains('clipped');
      const ov=getComputedStyle(tb).overflowY;
      const after=tb.scrollTop;
      const links=[...tb.querySelectorAll('.project-note')];
      const reachable=links.map(a=>{a.scrollIntoView({block:'nearest'});const r=R(a),tr=R(tb),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return {txt:a.textContent,inBox:r.top>=tr.top-1&&r.bottom<=tr.bottom+1,hit:hit===a||a.contains(hit)};});
      return {clipped,ov,scrollH:tb.scrollHeight,clientH:tb.clientHeight,before:0,after,hasFull:!!full&&!full.hidden&&full.checkVisibility(),reachable};
    })()`);
    if (res.clipped) bad.push(`${label} 不应加 clipped`);
    if (res.ov === 'hidden') bad.push(`${label} overflowY 不应为 hidden`);
    if (res.scrollH > res.clientH + 1 && res.after <= res.before) bad.push(`${label} 滚不动: before=${res.before} after=${res.after} (${res.scrollH}/${res.clientH})`);
    if (res.reachable.length !== 4) bad.push(`${label} 链接数量不对: ${res.reachable.length}`);
    for (const lk of res.reachable) if (!lk.inBox || !lk.hit) bad.push(`${label} 链接「${lk.txt}」点不到: ${JSON.stringify(lk)}`);
    if (!examNote && res.hasFull) bad.push(`${label} 没有老师的话不该露「看全文」`);
    if (examNote) {
      if (!res.hasFull) bad.push(`${label} 有老师的话且放不下应露「看全文」`);
      else {
        await click('.pg-review .full-note');
        await me.until("document.getElementById('scrim').open", '看全文打开');
        const mt = await text('#modal');
        if (!mt.includes('项目答辩重点讲实验设计')) bad.push(`${label} 看全文弹层缺老师的话`);
        await me.ev("dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
        await me.until("!document.getElementById('scrim').open", 'Esc 关掉');
      }
    }
  }
  assert.deepEqual(bad, []);
});
