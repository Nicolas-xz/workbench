// 学习页：读、打勾、撤销、回测、弹层、走完和卡住的几种样子、长标题、各尺寸。数据全是编的，写请求由假接口接住。
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { sleep } from '../tools/browser_helper.mjs';
import { rig } from './home_rig.mjs';

const SHOTS = process.env.LEARN_SHOTS; // 给了目录就顺手拍图
const LONG40 = '编的长标题要完整写出来不能裁掉也不能盖住别的字'.padEnd(40, '甲乙丙丁戊己庚辛');
const LONG60 = '编的更长的标题写到六十个字看它折成几行以后边上还留不留得出空'.padEnd(60, '甲乙丙丁戊己庚辛');
const iso = d => new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const KIND = { a: 'ai', w: 'wf', v: 'wf', i: 'iv' }, MIN = { a: 25, w: 30, v: 20, i: 15 };

// 假后端：照 route.py 的字段。周号 1、2、4、5（跳过 3），第 5 周选学；done 是做完的课号
let S, me;
const fresh = () => ({
  done: new Set(['a1', 'i1']), plan: ['a2', 'w1', 'i2'], green: new Set(), missing: new Set(), titles: {}, goals: '编的目标：说得清一件事', later: false,
  weeks: [[1, '认字', 'a1 i1'], [2, '查资料', 'a2 w1 i2 v1 a3'], [4, '评测', 'a4 w2 i3'], [5, '选学看图', 'a5 v2']],
  due: [...Array(20)].map((_, k) => ({ id: `sr${k}`, kind: k === 1 ? 'feynman' : 'lesson', source_id: 'a1', source_title: k === 1 ? '费曼核心回测 · 编的原课 1' : `编的原课 ${k}`, href: '#/lesson?id=a1', logged: '2026-01-01', due: '2026-01-02', stage: k % 5, streak: 0, wrong_before: k === 1 ? '编的旧错答' : '', q: `编的题 ${k}，见 [[编的笔记|笔记]]`, explain: '编的解释', ...(k % 2 ? { mode: 'recall', answer: '编的答案', choices: null, correct_idx: null } : { mode: 'mcq', answer: '', choices: ['对的那个', '错的那个', '也不对'], correct_idx: 0 }) })),
  dueTotal: 27, checkFail: new Set(), gradeFail: false, hold: null, videoless: false,
});
const isDone = id => S.done.has(id) || S.green.has(id);
function route() {
  const now = new Date(), monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getDay() + 6) % 7 - 7);
  const weeks = S.weeks.map(([n, title, ids]) => {
    const steps = ids.split(' ').filter(Boolean).map(id => {
      const c = id[0], ready = !S.missing.has(id);
      return { kind: KIND[c], id, week: n, note: `编的说明 ${id}`, min: MIN[c], tag: '', ready, done: isDone(id), title: ready ? S.titles[id] || `编的课 ${id}` : id, href: c === 'a' && ready ? `#/lesson?id=${id}` : c === 'w' ? `#/project?id=${id}` : '', ...(c === 'v' && { video_url: 'https://example.com/clip', clip: '片段 12:30–18:40' }) };
    });
    const sum = f => steps.reduce((k, s) => k + f(s), 0);
    return { n, title: `编的周：${title}`, short: title.slice(0, 3), goal: S.goals, optional: n === 5, start: iso(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + (n - 1) * 7)), steps, done: sum(s => +s.done), total: steps.length, min_plan: sum(s => s.min), min_done: sum(s => (s.done ? s.min : 0)), by_kind: {} };
  });
  const steps = weeks.flatMap(w => w.steps), core = weeks.filter(w => !w.optional).flatMap(w => w.steps), next = steps.find(s => s.ready && !s.done) || null, today = S.later ? [] : steps.filter(s => S.plan.includes(s.id));
  return { weeks, steps, stray: [], done: steps.filter(s => s.done).length, total: steps.length, core_done: core.filter(s => s.done).length, core_total: core.length, next, week: next ? next.week : null, stuck: !next && steps.some(s => !s.done), missing: steps.filter(s => !s.ready).map(s => s.id), dup: [], today, today_done: today.length > 0 && today.every(s => s.done), budget: 90, error: '', feedback: { passed: 1, peeked: 2, hard: [] }, code: { passed: 1, total: 9 } };
}
const hook = async (p, body) => {
  if (p === '/api/route') return [200, S.route || route()];
  if (p === '/api/learn/due') return [200, { today: iso(new Date()), due_total: S.dueTotal, total: 40, mastered: 3, cards: S.due.slice(0, 20) }];
  if (p === '/api/lessons/catalog') return [200, [{ name: '编的栏目', line: '', lessons: [{ id: 'x1', title: '见 [[编的课|路线外的课]]', done: true }, { id: 'x2', title: '还没学的课', done: false }] }]];
  if (p.startsWith('/api/lesson/')) return [200, { id: 'a2', title: '编', video: S.videoless ? null : { title: '编的片名' }, quiz: [{}, {}, {}], done: false }];
  if (p === '/api/review/weights') return [200, [{ name: '课程乙', weight: 1 }, { name: '课程甲', weight: 3 }]];
  const id = p.match(/^\/api\/route\/check\/(.+)$/)?.[1];
  if (id && body !== undefined) {
    if (S.hold) await S.hold;
    if (S.checkFail.has(id)) return [503, { detail: '编的原因' }];
    if (body.done ?? !S.done.has(id)) S.done.add(id); else S.done.delete(id);
    return [200, { id, done: S.done.has(id) }];
  }
  if (p === '/api/learn/due/grade' && body !== undefined) {
    if (S.gradeFail) return [400, { detail: '编的原因' }];
    S.due = S.due.filter(c => c.id !== body.id);
    S.dueTotal--;
    return [200, { ok: true, id: body.id, stage: 1, streak: body.ok ? 1 : 0, days: body.ok ? 3 : 1, next_due: '2026-03-04' }];
  }
};

before(async () => { me = await rig('wb-learn-page-'); });
after(() => me?.close());
beforeEach(() => { me.reset(); S = fresh(); me.api = { '/api/version': { web: 'test' } }; me.hook = hook; });

const q = s => `document.querySelector(${JSON.stringify(s)})`;
const open = async (size, opt) => { await me.open(size, { hash: '#/learn', ...opt }); await me.until(q('.pg-learn .route'), '学习页画出来'); };
const text = s => me.ev(`${q(s)}?.innerText.replace(/\\s+/g,' ').trim()??''`);
const click = s => me.ev(`${q(s)}.click()`);
const has = (s, t, what = t) => me.until(`(${q(s)}?.innerText||'').replace(/\\s+/g,' ').includes(${JSON.stringify(t)})`, what);
const toast = t => has('.k-toast.open', t, '提示：' + t);
const box = id => `.pg-learn .today [data-id=${id}]`;
const ticked = id => me.ev(`${q(box(id))}.getAttribute('aria-checked')==='true'`);
const checks = () => me.posts.filter(x => x[0].includes('/check/')).map(x => x[0].split('/').pop());
const tap = (scope, t) => me.ev(`[...document.querySelectorAll(${JSON.stringify(scope + ' :is(a,button)')})].find(b=>b.innerText.trim().startsWith(${JSON.stringify(t)})).click()`);
const quietOver = () => sleep(550); // 刚做完的半秒里不认第二下
// 真鼠标、真手指、真键盘
const byText = (scope, t) => `[...document.querySelectorAll(${JSON.stringify(scope + ' :is(a,button)')})].find(b=>b.innerText.trim().startsWith(${JSON.stringify(t)}))`;
const spot = e => me.ev(`(()=>{const e=${e};e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
const press = async ([x, y], touch, timestamp) => {
  if (touch) { await me.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }], timestamp }); return me.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], timestamp }); }
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await me.cdp.send('Input.dispatchMouseEvent', { type, x, y, timestamp, ...(type !== 'mouseMoved' && { button: 'left', clickCount: 1 }) });
};
// 产品按收到点击那刻的钟算「半秒内」，机器忙时会拖过去。所以让页面在处理点击时把钟读成事件自己的时间，事件时间再由这里给定
const twice = async (e, gap, touch) => {
  const at = await spot(e), t = Date.now() / 1000;
  await me.ev('performance.now=()=>window.event?.timeStamp??Performance.prototype.now.call(performance)');
  await press(at, touch, t); await sleep(gap); await press(at, touch, t + gap / 1000);
};
// 页面的钟停着做完 f：里面的「马上再点」多慢都算半秒内
const frozen = async f => { await me.ev('{const t=performance.now();performance.now=()=>t}'); await f(); await me.ev('delete performance.now'); };
const key = async (k, code, text) => { for (const type of [text ? 'keyDown' : 'rawKeyDown', 'keyUp']) await me.cdp.send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, ...(type === 'keyDown' && { text }) }); };
const focused = () => me.ev("(()=>{const a=document.activeElement;return a===document.body?'body':(a.getAttribute('aria-label')||a.innerText).trim().slice(0,12)})()");
const shut = "!document.getElementById('scrim').open";

test('画出来：下一步、周数用最后一周的号、今天、球、回测、主攻课；没有方括号和编码字样', async () => {
  S.titles.a2 = '第 3 章 [[编的长名|查资料]]';
  await open();
  await has('.pg-learn .next', '编的片名');
  assert.match(await text('.pg-learn .next'), /^下一步，第 2 周，原理，约 25 分钟 开始学习 本周全部 5 步 第 3 章 查资料 看视频 编的片名 读讲解.*3 道点选题/);
  assert.equal(await me.ev(`${q('.pg-learn .next a.k-btn')}.getAttribute('href')`), '#/lesson?id=a2');
  assert.equal(await text('.pg-learn-note'), '第 2 周，共 5 周');
  assert.match(await text('.pg-learn .today'), /3 步，1.2 小时/);
  assert.match(await text('.pg-learn .globe'), /20% 2 \/ 10 步 选学 2 步/);
  await has('.pg-learn .due', '今天 6 张，后面还有 21 张');
  await has('.pg-learn-nav', '主攻：课程甲');
  assert.equal(await me.ev(`${q('.pg-learn-nav a')}.getAttribute('href')`), '#/review?c=' + encodeURIComponent('课程甲'));
  assert.equal(await me.ev(`${q('.pg-learn-nav a:last-child')}.getAttribute('href')`), '#/french');
  assert.doesNotMatch(await text('#app'), /\[\[|\]\]|…|编码|实验|错题|重写|undefined|NaN/);
  assert.deepEqual(await me.ev('__errs'), []);
});

test('三步没有记录就不标哪步做完；没视频的课只标跳过', async () => {
  S.videoless = true;
  await open();
  await has('.pg-learn .next', '这课没有视频');
  assert.deepEqual(await me.ev("[...document.querySelectorAll('.pg-learn .step')].map(x=>x.className)"), ['step skip', 'step plain', 'step plain']);
  assert.doesNotMatch(await text('.pg-learn .next'), /看完了|读完了/);
});

test('旧链接照样到学习页', async () => {
  for (const hash of ['#/map', '#/practice', '#/code?id=c1', '#/learn?x=1']) {
    await me.open([1440, 900], { hash });
    await me.until(q('.pg-learn .route'), hash);
  }
});

test('还在取、读不到分开写；读不到会自己再读，也能点再试', async () => {
  let go; const gate = new Promise(k => { go = k; }); // 拖住再放行：一直不回的话，浏览器会把同一网址锁 20 秒，拖垮后面的测试
  me.hook = async (p, b) => { if (p === '/api/route') await gate; return hook(p, b); };
  await me.open([1440, 900], { hash: '#/learn', settle: false });
  await has('#app', '正在取学习路线');
  assert.doesNotMatch(await text('#app'), /读不到|走完/);
  go();
  await me.until(q('.pg-learn .route'), '回来就画出来');
  me.hook = hook;
  me.broken.add('/api/route');
  await me.open([1440, 900], { hash: '#/learn' });
  await has('#app', '读不到学习路线');
  me.broken.clear();
  await tap('.pg-learn', '再试');
  await me.until(q('.pg-learn .route'), '点了再试');
  me.broken.add('/api/route');
  await me.open([1440, 900], { hash: '#/learn', fast: true });
  await has('#app', '读不到学习路线');
  me.broken.clear();
  await me.until(q('.pg-learn .route'), '自己读出来');
});

test('路线文件没写好：写后端那句话', async () => {
  S.route = { ...route(), weeks: [], today: [], next: null, error: '编的错：还没有学习路线' };
  await me.open([1440, 900], { hash: '#/learn' });
  await has('#app', '编的错：还没有学习路线');
  S.route = null;
  await tap('.pg-learn', '写好了');
  await me.until(q('.pg-learn .route'), '再读一次');
});

test('中途断线留着旧内容，恢复后换新的', async () => {
  await open(undefined, { fast: true });
  me.broken.add('/api/route');
  S.done.add('a2');
  await sleep(500);
  assert.match(await text('.pg-learn .next h2'), /a2/);
  me.broken.clear();
  await has('.pg-learn .next h2', 'w1');
});

for (const [p, bad, good, where] of [['/api/learn/due', '读不到回测卡', '今天 6 张', '.pg-learn .due'], ['/api/review/weights', '主攻课', '主攻：课程甲', '.pg-learn-nav'], ['/api/lesson/a2', '视频片段', '编的片名', '.pg-learn .next']])
  test(`单独断 ${p}：别的照常，恢复后自己补上`, async () => {
    me.broken.add(p);
    await open(undefined, { fast: true });
    await has(where, bad);
    assert.match(await text('.pg-learn .next h2'), /a2/);
    me.broken.clear();
    await has(where, good);
  });

test('打勾：发一次、重取路线、下一步跟着换；撤销回得来', async () => {
  S.done.add('a2');
  await open();
  await me.ev('__asks.length=0');
  await click(box('w1'));
  await toast('「编的课 w1」打上勾了');
  await has('.pg-learn .next h2', 'i2');
  assert.deepEqual(checks(), ['w1']);
  assert.ok((await me.ev('__asks')).includes('/api/route'));
  await quietOver();
  await click('.k-toast.open button');
  await toast('「编的课 w1」勾去掉了');
  await has('.pg-learn .next h2', 'w1');
  assert.equal(await ticked('w1'), false);
});

test('连点只发一次；存着的时候点别的步，排队发，都算数', async () => {
  await open();
  let go; S.hold = new Promise(k => { go = k; });
  await click(box('w1')); await click(box('w1')); await click(box('i2'));
  assert.deepEqual([await ticked('w1'), await ticked('i2')], [true, true]);
  await sleep(150);
  assert.deepEqual(checks(), ['w1']);
  S.hold = null; go();
  await toast('i2');
  assert.deepEqual(checks(), ['w1', 'i2']);
  assert.deepEqual([...S.done].sort(), ['a1', 'i1', 'i2', 'w1']);
});

test('主卡打勾连点：第二下不会落到新的一课上', async () => {
  S.done = new Set(['a1', 'i1', 'a2', 'w1']);
  S.plan = ['i2', 'v1'];
  await open();
  await frozen(async () => {
    await tap('.pg-learn .next', '做完了');
    await has('.pg-learn .next h2', 'v1');
    await tap('.pg-learn .next', '看完打勾');
  });
  await sleep(200);
  assert.deepEqual(checks(), ['i2']);
  await quietOver();
  await tap('.pg-learn .next', '看完打勾');
  await toast('v1');
  assert.deepEqual(checks(), ['i2', 'v1']);
});

test('没存上（503）：勾退回、写明是哪件、再点能存上；跟着成功的提示不把它盖掉', async () => {
  await open();
  S.checkFail.add('w1');
  await click(box('w1')); await click(box('i2'));
  await toast('「编的课 w1」没打上勾，稍后再试；「编的课 i2」打上勾了');
  assert.deepEqual([await ticked('w1'), await ticked('i2')], [false, true]);
  S.checkFail.clear();
  await quietOver();
  await click(box('w1'));
  await toast('「编的课 w1」打上勾了');
  assert.equal(await ticked('w1'), true);
});

test('慢回来的旧路线不盖掉刚打的勾', async () => {
  await open();
  let asked = 0;
  const push = () => me.streams.forEach(s => s.write('data: {"kind":"map"}\n\n'));
  me.hook = async (p, b) => { if (p !== '/api/route') return hook(p, b); asked++; const old = route(); await sleep(400); return [200, old]; };
  push();
  for (let i = 0; i < 20 && !asked; i++) await sleep(10);
  assert.equal(asked, 1, '后台一推就重取');
  await click(box('w1'));
  for (let i = 0; i < 12; i++) { assert.equal(await ticked('w1'), true); await sleep(80); }
  S.done.add('i2'); push(); // 别处打的勾，推一下就跟上
  await me.until(`${q(box('i2'))}.getAttribute('aria-checked')==='true'`, '跟上别处打的勾');
});

test('检查是绿的项目步：去掉勾后照实说还算做完', async () => {
  S.done.add('w1'); S.green.add('w1');
  await open();
  await click(box('w1'));
  await toast('检查是绿的，还算做完');
  assert.equal(await ticked('w1'), true);
});

test('打着勾切走：后台照样存，回来看得到，提示没存上也说得出', async () => {
  await open();
  let go; S.hold = new Promise(k => { go = k; });
  S.checkFail.add('w1');
  await click(box('w1'));
  await me.ev("location.hash='#/french'");
  await me.until(`!${q('.pg-learn-nav')}&&!${q('.pg-learn-note')}`, '页头收走');
  S.hold = null; go();
  await toast('「编的课 w1」没打上勾');
});

test('今天学完：下一步写成明天的事', async () => {
  S.plan.forEach(x => S.done.add(x));
  await open();
  const t = await text('.pg-learn .next');
  assert.match(t, /今天的 3 步学完了 明天从这里开始：编的课 v1，约 20 分钟/);
  assert.doesNotMatch(t, /下一步|开始学习/);
  await tap('.pg-learn .next', '提前学');
  await has('#modal', '编的周：查资料');
});

test('整条走完：当天和以后都说走完了，不说今天学完了', async () => {
  S.weeks.forEach(w => w[2].split(' ').forEach(x => S.done.add(x)));
  for (const later of [false, true]) {
    S.later = later;
    await open();
    assert.match(await text('.pg-learn .next'), /5 周路线全部走完了/);
    assert.match(await text('.pg-learn .today'), later ? /路线走完了，今天没有新课/ : /3 步.*做完 3 步/);
    assert.match(await text('.pg-learn .route'), /最后一周：编的周：选学看图/);
    assert.equal(await text('.pg-learn-note'), '');
    assert.deepEqual(await me.ev('__errs'), []);
  }
});

test('stuck：只剩没写好的课，写清是哪一周', async () => {
  S.weeks.forEach(w => w[2].split(' ').forEach(x => S.done.add(x)));
  S.done.delete('a4'); S.done.delete('a5'); S.missing = new Set(['a4', 'a5']); S.later = true;
  await open();
  assert.match(await text('.pg-learn .next'), /剩下的课还没写好 还没写好的：第 4 周 1 课，第 5 周 1 课/);
  assert.match(await text('.pg-learn .today'), /剩下的课还没写好/);
});

test('missing：没写好的课标出来、不给链接', async () => {
  S.missing.add('a3');
  await open();
  await click('.pg-learn .wk[aria-current]');
  await has('#modal', '题目还没定（a3） 还没写好');
  assert.equal(await me.ev("[...document.querySelectorAll('#modal a')].some(a=>a.innerText.includes('a3'))"), false);
});

test('空数据：没有目标短名、没有到期的卡、这周没有步', async () => {
  S.goals = ''; S.due = []; S.dueTotal = 0;
  await open();
  await has('.pg-learn .due', '没有要回头看的');
  assert.doesNotMatch(await text('.pg-learn .route'), /目标/);
  assert.deepEqual(await me.ev('__errs'), []);
});

test('过了半夜：剩几天跟着变', async () => {
  await open(undefined, { fast: true, hour: 23.9 });
  const left = async () => +(await text('.pg-learn .route')).match(/还剩 (\d+) 天/)[1], was = await left();
  await me.ev('void(__at+=36e5)');
  await me.until(`${q('.pg-learn .route')}.innerText.includes('还剩 ${was - 1} 天')`, '少一天');
});

test('回测：总数照 due_total；记失败答案还在、再记一次；答完一轮接着下一轮', async () => {
  await open();
  await has('.pg-learn .due', '后面还有 21 张');
  await tap('.pg-learn .due', '开始回测');
  assert.match(await text('#modal'), /第 1 \/ 6 张，选择题.*编的题 0，见 笔记/);
  S.gradeFail = true;
  await tap('#modal', '错的那个');
  await has('#modal', '这张没记上，答案还在');
  assert.match(await text('#modal'), /答错了。编的解释/);
  S.gradeFail = false;
  await tap('#modal', '再记一次');
  await has('#modal', '记下了，明天（3 月 4 日）再问一次 出处：编的原课 0');
  assert.deepEqual(me.posts.filter(x => x[0].endsWith('grade')).map(x => x[1]), [{ id: 'sr0', ok: false }, { id: 'sr0', ok: false }]);
  await has('.pg-learn .due', '今天 5 张，后面还有 21 张');
  await tap('#modal', '下一张');
  await quietOver();
  await tap('#modal', '先在脑中想');
  assert.match(await text('#modal'), /正确答案：编的答案.*上次你答的是「编的旧错答」/);
  await tap('#modal', '稳过');
  await has('#modal', '稳过，3 天后（3 月 4 日）再问 出处：编的原课 1');
  for (let i = 2; i < 6; i++) {
    await tap('#modal', '下一张');
    await quietOver();
    if (i % 2) { await tap('#modal', '先在脑中想'); await tap('#modal', '稳过'); } else await tap('#modal', '对的那个');
    await has('#modal', '出处：');
  }
  await tap('#modal', '完成这一轮');
  await has('#modal', '6 张里稳过 5 张');
  await has('#modal', '接着答');
  await has('.pg-learn .due', '今天 6 张，后面还有 15 张');
  await quietOver();
  await tap('#modal', '接着答');
  assert.match(await text('#modal'), /第 1 \/ 6 张/);
});

test('弹层：后退只关它；从里面点课过去，后退直接回学习页；切页不留空弹层', async () => {
  await open();
  await click('.pg-learn .wk[aria-current]');
  assert.match(await text('#modal'), /第 2 周，编的周：查资料.*已走 0 \/ 5 步.*编的课 a2/);
  await me.ev('history.back()');
  await me.until(shut, '后退关弹层');
  assert.equal(await me.ev('location.hash'), '#/learn');
  await tap('.pg-learn .route', '全部课');
  await has('#modal', '路线外的课');
  assert.doesNotMatch(await text('#modal'), /\[\[/);
  await tap('#modal', '见 路线外的课');
  await me.until("location.hash==='#/lesson?id=x1'", '到课页');
  await me.until(shut, '弹层没留下');
  await me.ev('history.back()');
  await me.until(`location.hash==='#/learn'&&!!${q('.pg-learn .route')}`, '一步就回到学习页');
  await sleep(200);
  assert.equal(await me.ev('!!history.state?.learn'), false);
});

test('弹层里打勾：清单当场变，提示看得见；Esc 关掉不多留历史', async () => {
  await open();
  await click('.pg-learn .wk[aria-current]');
  await click('#modal [data-id=i2]');
  await toast('「编的课 i2」打上勾了');
  assert.equal(await me.ev(`${q('#modal [data-id=i2]')}.getAttribute('aria-checked')`), 'true');
  assert.equal(await me.ev(`document.getElementById('scrim').contains(${q('.k-toast.open')})`), true);
  await has('#modal', '已走 1 / 5 步');
  await me.ev("dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
  await me.until(`${shut}&&!history.state?.learn`, 'Esc 关掉');
  assert.equal(await me.ev(`${q('.k-toast')}.parentNode===document.body`), true);
});

const SIZES = [[1440, 900], [1280, 720], [1024, 768], [390, 844], [375, 667]];
const TABS = ['路线', '知识球', '今天', '这周', '回头看'];
// 横滚、出框、压字、切字、省略号、手机点的地方
const LOOK = `(()=>{const bad=[],d=document.documentElement,phone=innerWidth<821,vis=e=>e.checkVisibility({visibilityProperty:true})&&e.getClientRects().length,name=e=>(e.className?.baseVal??e.className)+'「'+(e.innerText||'').slice(0,12)+'」';
  if(d.scrollWidth>innerWidth)bad.push('横滚');if(d.scrollHeight>innerHeight+1)bad.push('整页滚');
  if(/…/.test(document.getElementById('app').innerText))bad.push('省略号');
  const cards=[...document.querySelectorAll('.pg-learn .k-card')].filter(vis);
  for(const c of cards){const r=c.getBoundingClientRect();if(r.bottom>innerHeight+1)bad.push('卡出屏 '+c.className);
    for(const e of c.querySelectorAll('h2,h3,p,b,small,span,a,button,li')){if(!vis(e)||e.closest('.bubble,.k-fit')||!e.innerText?.trim())continue;const x=e.getBoundingClientRect();
      if(x.right>r.right-6||x.left<r.left+4||x.bottom>r.bottom-5)bad.push('离框太近或出框 '+name(e)+' '+[r.right-x.right,x.left-r.left,r.bottom-x.bottom].map(Math.round));
      if(e.scrollWidth>e.clientWidth+1&&getComputedStyle(e).overflowX!=='visible')bad.push('切字 '+name(e));}
    const leaves=[...c.querySelectorAll('h2,h3,p,b,small,span,a,button')].filter(e=>vis(e)&&!e.closest('.bubble,.split,.k-fit')&&!e.children.length&&e.innerText?.trim()).map(e=>[e,e.getBoundingClientRect()]);
    leaves.forEach(([a,x],i)=>leaves.slice(i+1).forEach(([b,y])=>{if(Math.min(x.right,y.right)-Math.max(x.left,y.left)>1&&Math.min(x.bottom,y.bottom)-Math.max(x.top,y.top)>2)bad.push('压字 '+name(a)+' × '+name(b))}));
    const rows=[...c.querySelectorAll('.row')].filter(vis);rows.forEach((x,i)=>i&&x.getBoundingClientRect().top<rows[i-1].getBoundingClientRect().bottom-1&&bad.push('行压行'));}
  if(phone)for(const e of document.querySelectorAll('.pg-learn :is(a,button),.pg-learn-nav a')){if(!vis(e)||e.closest('.bubble'))continue;const x=e.getBoundingClientRect();if(x.height<43.5&&!e.closest('.wks'))bad.push('点的地方矮 '+name(e)+Math.round(x.height));}
  return [...new Set(bad)].concat(__errs)})()`;
const STATES = {
  常态: () => {},
  最长: () => { ['a2', 'w1', 'i2', 'v1', 'a3'].forEach((x, i) => { S.titles[x] = i % 2 ? LONG40 : LONG60; }); S.goals = LONG60; },
  视频步: () => { S.done = new Set(['a1', 'i1', 'a2', 'w1', 'i2']); S.plan = ['v1', 'a3']; S.titles.v1 = LONG40; },
  学完: () => { S.plan.forEach(x => S.done.add(x)); },
  空: () => { S.weeks.forEach(w => w[2].split(' ').forEach(x => S.done.add(x))); S.later = true; S.due = []; S.dueTotal = 0; },
  读不到: () => { me.broken.add('/api/route'); },
};
for (const [state, set] of Object.entries(STATES))
  test(`版面：${state}，五个尺寸`, async () => {
    set();
    const bad = [];
    for (const size of SIZES) {
      await me.open(size, { hash: '#/learn' });
      await me.until(state === '读不到' ? q('.ln-board.alone') : `${q('.pg-learn .route')}&&!${q('.pg-learn .due .k-load')}`, state);
      const tabs = size[0] < 821 && state !== '读不到' ? TABS : [''];
      for (const t of tabs) {
        if (t) await tap('.pg-learn .k-seg', t);
        await sleep(250);
        (await me.ev(LOOK)).forEach(x => bad.push(`${size.join('x')} ${t} ${x}`));
        if (SHOTS) fs.writeFileSync(`${SHOTS}/${state}-${size.join('x')}${t && t !== '路线' ? '-' + t : ''}.png`, Buffer.from((await me.cdp.send('Page.captureScreenshot')).data, 'base64'));
      }
    }
    assert.deepEqual(bad, []);
  });

test('弹层版面：周清单、全部课、回测在手机和矮屏上不横滚、点得到', async () => {
  S.titles.w1 = LONG60;
  const bad = [];
  for (const size of SIZES) {
    await open(size);
    for (const [name, go] of [['周', () => click('.pg-learn .wk[aria-current]')], ['全部课', () => tap('.pg-learn .route', '全部课')], ['回测', () => tap('.pg-learn .due', '开始回测')]]) {
      await me.until(`!${q('.pg-learn .due .k-load')}`, '回测卡');
      await go();
      await sleep(600);
      (await me.ev(`(()=>{const m=document.getElementById('modal'),r=m.getBoundingClientRect(),o=[];if(m.scrollWidth>m.clientWidth+1)o.push('横滚');if(Math.abs(r.left+r.right-innerWidth)>2)o.push('左右没居中');if(innerWidth>820?Math.abs(r.top+r.bottom-innerHeight)>2:Math.abs(r.bottom-innerHeight)>1)o.push('上下位置不对 '+[r.top,r.bottom]);if(r.top<0||r.bottom>innerHeight+1||r.right>innerWidth+1)o.push('出屏');if(innerWidth<821)for(const e of m.querySelectorAll('a,button')){const h=e.getBoundingClientRect().height;if(h<43.5)o.push('矮 '+(e.getAttribute('aria-label')||e.innerText)+Math.round(h))}return o})()`)).forEach(x => bad.push(`${size.join('x')} ${name} ${x}`));
      if (SHOTS) fs.writeFileSync(`${SHOTS}/弹层${name}-${size.join('x')}.png`, Buffer.from((await me.cdp.send('Page.captureScreenshot')).data, 'base64'));
      await me.ev("dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
      await me.until(`${shut}&&!history.state?.learn`, '关掉');
    }
  }
  assert.deepEqual(bad, []);
});

// ---------- 返工 1 ----------
const evens = () => { S.due = S.due.filter((_, k) => k % 2 === 0); S.dueTotal = S.due.length; }; // 只留选择题
const graded = () => me.posts.filter(x => x[0].endsWith('/grade')).map(x => x[1].id);
const GAPS = [60, 110, 200, 350];
const drawn = () => me.until(`${q('.pg-learn .route')}&&!${q('.pg-learn .due .k-load')}`, '画完');

for (const [how, size, touch] of [['鼠标', [1440, 900], false], ['触屏', [390, 844], true]])
  for (const held of [false, true])
    test(`连点两下只算一下：勾、撤销、下一张，${how}，后端${held ? '拖住' : '立刻回'}`, async () => {
      evens();
      await open(size);
      await drawn();
      if (touch) await tap('.pg-learn .k-seg', '今天');
      await sleep(300);
      // 拖住：第一下发出去以后先不回，第二下点完再放
      const held2 = async (e, gap) => { let go; if (held) S.hold = new Promise(k => { go = k; }); await twice(e, gap, touch); if (held) { await sleep(120); S.hold = null; go(); } await sleep(700); };
      const bad = [];
      for (const gap of GAPS) {
        me.posts.length = 0;
        await held2(q(box('w1')), gap);
        if (checks().length !== 1 || !S.done.has('w1') || !await ticked('w1')) bad.push(`勾 ${gap}：发了 ${checks()}，后端 ${S.done.has('w1')}`);
        if (!S.done.has('w1')) { S.done.add('w1'); await open(size); if (touch) await tap('.pg-learn .k-seg', '今天'); await sleep(300); await click(box('w1')); await sleep(700); await click(box('w1')); await toast('「编的课 w1」打上勾了'); await sleep(600); }
        me.posts.length = 0;
        await held2(q('.k-toast.open button'), gap);
        if (checks().length !== 1 || S.done.has('w1') || await ticked('w1')) bad.push(`撤销 ${gap}：发了 ${checks()}，后端 ${S.done.has('w1')}`);
        if (S.done.has('w1')) { await click(box('w1')); await sleep(700); }
      }
      if (touch) await tap('.pg-learn .k-seg', '回头看');
      for (const gap of GAPS) {
        await sleep(300);
        await click('.pg-learn .due .k-btn');
        await sleep(600);
        me.posts.length = 0;
        await tap('#modal', '对的那个');
        await has('#modal', '出处：');
        await sleep(600);
        await twice(byText('#modal', '下一张'), gap, touch);
        await sleep(300);
        if (await me.ev(shut) || !/第 2 \//.test(await text('#modal')) || /出处：/.test(await text('#modal')) || graded().length !== 1) bad.push(`下一张 ${gap}：弹层「${(await text('#modal')).slice(0, 40)}」关了=${await me.ev(shut)}，记了 ${graded()}`);
        await me.ev("dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
        await me.until(`${shut}&&!history.state?.learn`, '关掉');
      }
      assert.deepEqual(bad, []);
    });

test('隔了半秒以上的第二下照常算：勾、撤销、下一张', async () => {
  evens();
  await open();
  await drawn();
  await twice(q(box('w1')), 700);
  await toast('「编的课 w1」勾去掉了');
  assert.deepEqual(checks(), ['w1', 'w1']);
  await sleep(600);
  await twice(q('.k-toast.open button'), 700);
  await sleep(500);
  assert.deepEqual(checks(), ['w1', 'w1', 'w1', 'w1']);
  await tap('.pg-learn .due', '开始回测');
  await sleep(600);
  await tap('#modal', '对的那个');
  await has('#modal', '出处：');
  await tap('#modal', '下一张');
  await sleep(600);
  await press(await spot(byText('#modal', '对的那个')));
  await has('#modal', '出处：');
  assert.equal(graded().length, 2);
});

test('半秒从存完算起，换个位置点也不算：慢回包后马上再点勾、下一张后马上点选项', async () => {
  evens();
  await open();
  await drawn();
  let go;
  S.hold = new Promise(k => { go = k; });
  await press(await spot(q(box('w1'))));
  await sleep(800); // 离第一下已经过了半秒
  await frozen(async () => {
    S.hold = null;
    go();
    await toast('「编的课 w1」打上勾了');
    await press(await spot(q(box('w1'))));
  });
  await sleep(700);
  assert.deepEqual(checks(), ['w1']);
  assert.ok(S.done.has('w1') && await ticked('w1'));
  await tap('.pg-learn .due', '开始回测');
  await sleep(600);
  await tap('#modal', '对的那个');
  await has('#modal', '出处：');
  await sleep(600);
  await frozen(async () => {
    await tap('#modal', '下一张');
    await has('#modal', '第 2 /');
    await tap('#modal', '对的那个'); // 脚本点和键盘一样：换题后半秒内不认
  });
  await sleep(100);
  assert.equal(graded().length, 1);
  assert.doesNotMatch(await text('#modal'), /出处：/);
});

test('连点两下不穿到下层：开回测、揭晓、稳过、选项、关弹层', async () => {
  const bad = [], up = () => me.ev("document.getElementById('scrim').open");
  for (const gap of [50, 200]) {
    S = fresh();
    await open([1280, 720]);
    await drawn();
    await twice(byText('.pg-learn .due', '开始回测'), gap);
    await sleep(600);
    if (!await up() || graded().length) bad.push(`开回测 ${gap}`);
    if (!await up()) { await tap('.pg-learn .due', '开始回测'); await sleep(600); }
    await twice(byText('#modal', '对的那个'), gap);
    await sleep(600);
    if (!await up() || !/第 1 \//.test(await text('#modal')) || graded().length !== 1) bad.push(`选项 ${gap}`);
    await tap('#modal', '下一张');
    await sleep(600);
    await twice(byText('#modal', '先在脑中想'), gap);
    await sleep(600);
    if (!await up() || graded().length !== 1) bad.push(`揭晓 ${gap}`);
    await twice(byText('#modal', '稳过'), gap);
    await sleep(600);
    if (!await up() || !/第 2 \//.test(await text('#modal')) || graded().length !== 2) bad.push(`稳过 ${gap}`);
    await twice(q('#modal header button'), gap);
    await sleep(600);
    if (await up()) bad.push(`关弹层 ${gap}`);
    me.posts.length = 0;
  }
  assert.deepEqual(bad, []);
});

for (const [name, opener, act] of [['回测答一张', () => byText('.pg-learn .due', '开始回测'), async () => { await tap('#modal', '对的那个'); await has('#modal', '出处：'); }], ['周弹层打一次勾', () => q('.pg-learn .wk[aria-current]'), async () => { await me.ev(`${q('#modal [data-id=w1]')}.focus()`); await key('Enter', 13, '\r'); await toast('打上勾了'); }]])
  test(`${name}以后，Esc、叉、后退关掉，焦点都回到打开它的钮；人走到别处不抢`, async () => {
    const got = {};
    for (const [how, close] of [['Esc', () => key('Escape', 27)], ['叉', async () => press(await spot(q('#modal header button')))], ['后退', () => me.ev('history.back()')]]) {
      S = fresh();
      await open([1280, 720]);
      await drawn();
      await me.ev(`${opener()}.focus()`);
      const was = await focused();
      await key('Enter', 13, '\r');
      await me.until("document.getElementById('scrim').open", '开了');
      await sleep(600);
      await act();
      await sleep(600);
      await close();
      await me.until(shut, '关了');
      await sleep(400);
      got[how] = [was, await focused(), await me.ev(`${opener()}===document.activeElement`)];
    }
    assert.deepEqual(Object.values(got).map(x => x[2]), [true, true, true], JSON.stringify(got));
    await me.ev(`${q('.pg-learn-nav a:last-child')}.focus()`); // 人走到页头，后台一推重画，焦点不动
    S.done.add('i2');
    me.streams.forEach(s => s.write('data: {"kind":"map"}\n\n'));
    await me.until(`${q(box('i2'))}?.getAttribute('aria-checked')==='true'`, '重画了');
    assert.match(await focused(), /法语/);
  });

// 一个字段一个字段地喂：缺、null、空串
const WAYS = [['缺', (o, k) => { delete o[k]; }], ['null', (o, k) => { o[k] = null; }], ['空串', (o, k) => { o[k] = ''; }]];
const again = async () => { await me.ev("dispatchEvent(new HashChangeEvent('hashchange'))"); await sleep(60); await me.until(`(${q('.pg-learn .route')}||${q('.pg-learn .alone')})&&!${q('.pg-learn .k-load')}`, '重新画完'); };
const seen = () => me.ev(`[document.querySelector('#app').innerText,document.querySelector('.pg-learn-note')?.innerText,document.getElementById('modal').innerText,...[...document.querySelectorAll('#app *,#modal *')].flatMap(e=>[e.getAttribute('aria-label'),e.getAttribute('title')])].join('\\n').match(/.{0,12}(undefined|null|NaN|\\[object|Invalid).{0,8}/g)`);

test('坏一张回测卡只跳过那一张：每个字段缺、null、空串都试', async () => {
  await open();
  const bad = [], make = () => fresh().due;
  // 第 0 张选择题，第 1 张问答题；这几样坏了这张就没法问，别的坏了照样问
  const need = [['id', 'q', 'choices', 'correct_idx'], ['id', 'q', 'answer']];
  for (const n of [0, 1]) for (const k of ['id', 'kind', 'source_id', 'source_title', 'href', 'mode', 'q', 'answer', 'choices', 'correct_idx', 'explain', 'stage', 'wrong_before', 'logged', 'due']) for (const [way, spoil] of WAYS) {
    S = fresh(); S.due = make(); spoil(S.due[n], k);
    const at = `${n ? '问答' : '选择'} ${k} ${way}`;
    await again();
    const t = await text('.pg-learn .due'), skip = need[n].includes(k) || (k === 'mode' && !n);
    if (skip !== /有 1 张读不出来/.test(t)) bad.push(`${at}：${t}`);
    if (!/开始回测/.test(t) || !await me.ev(`!!${q('.pg-learn .stage canvas')}&&!!${q('.pg-learn .pct')}`)) bad.push(`${at}：别的没照常`);
    if (await me.ev(`!!${byText('.pg-learn .due', '开始回测')}`)) {
      await tap('.pg-learn .due', '开始回测');
      for (let i = 0; i < 2; i++) {
        if (await me.ev(`!!${byText('#modal', '先在脑中想')}`)) { await tap('#modal', '先在脑中想'); await tap('#modal', '稳过'); } else await me.ev("document.querySelector('#modal .opt')?.click()");
        await has('#modal', '出处：').catch(() => bad.push(`${at}：第 ${i + 1} 张答不了`));
        const x = await seen(); if (x) bad.push(`${at}：${x}`);
        if (!i) { await quietOver(); await tap('#modal', '下一张').catch(() => {}); await quietOver(); }
      }
      await me.ev("dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
      await me.until(`${shut}&&!history.state?.learn`, '关掉');
    }
    const e = await me.ev('__errs.splice(0)'); if (e.length) bad.push(`${at}：${e}`);
  }
  assert.deepEqual(bad, []);
});

test('坏卡：选项里混进空的也跳过；全坏了写得出；打勾照常', async () => {
  S.due[0].choices = ['对的那个', null, '']; S.due[2].q = null;
  await open();
  await has('.pg-learn .due', '有 2 张读不出来');
  await has('.pg-learn .due', '今天 6 张，后面还有 19 张');
  await click(box('w1'));
  await toast('打上勾了');
  S.due.forEach(c => { c.q = null; }); S.dueTotal = 20;
  await again();
  assert.match(await text('.pg-learn .due'), /有 20 张读不出来/);
  assert.doesNotMatch(await text('.pg-learn .due'), /没有要回头看|开始回测/);
  assert.deepEqual(await me.ev('__errs'), []);
});

test('路线、周、步的字段缺、null、空串：不出 undefined、null，别的照常', async () => {
  const bad = [], STEP = ['kind', 'id', 'week', 'note', 'min', 'tag', 'ready', 'done', 'title', 'href', 'video_url', 'clip'];
  const cases = [
    ...['steps', 'stray', 'done', 'total', 'core_done', 'core_total', 'next', 'week', 'stuck', 'missing', 'today', 'today_done', 'budget', 'error', 'feedback', 'code', 'weeks'].map(k => ['路线', k, r => [r]]),
    ...['n', 'title', 'short', 'goal', 'optional', 'start', 'steps', 'done', 'total', 'min_plan', 'min_done', 'by_kind'].flatMap(k => [['这周', k, r => [r.weeks[1]]], ['最后一周', k, r => [r.weeks[3]]]]),
    ...STEP.map(k => ['下一步', k, r => [r.weeks[1].steps[0], r.today[0], r.next]]),
    ...STEP.map(k => ['项目步', k, r => [r.weeks[1].steps[1], r.today[1]]]),
  ];
  // Chromium 限流：10 秒内超过约 200 次 pushState/back 就悄悄丢掉（控制台 Throttling navigation），后退丢了弹层那一步就退不掉。
  // 每种喂法开关一次弹层占 2 次，分段新开一页清零
  let n = 0;
  for (const vid of [false, true]) for (const [who, k, pick] of cases) for (const [way, spoil] of WAYS) {
    if (vid && who !== '下一步') continue;
    S = fresh();
    if (n++ % 60 === 0) await open();
    if (vid) { S.done = new Set(['a1', 'i1', 'a2', 'w1', 'i2']); S.plan = ['v1', 'a3']; }
    const r = structuredClone(route());
    for (const o of vid ? [r.weeks[1].steps[3], r.today[0], r.next] : pick(r)) spoil(o, k);
    S.route = r;
    const at = `${vid ? '视频步' : who} ${k} ${way}`;
    await again();
    let x = await seen(); if (x) bad.push(`${at}：${x}`);
    if (k !== 'weeks' && !await me.ev(`!!${q('.pg-learn .due .k-btn')}&&!!${q('.pg-learn .stage canvas')}`)) bad.push(`${at}：没画全`);
    if (k === 'weeks' && !/读不到学习路线/.test(await text('#app'))) bad.push(`${at}：${await text('#app')}`);
    if (who === '路线' && ['next', 'stuck', 'today_done'].includes(k) && /走完|没写好/.test(await text('.pg-learn .next'))) bad.push(`${at}：说反了`);
    if (/^core_/.test(k) && !/17% 2 \/ 12 步/.test(await text('.pg-learn .pct'))) bad.push(`${at}：没退回全部步 ${await text('.pg-learn .pct')}`);
    if (k !== 'weeks') { await me.ev(`document.querySelectorAll('.pg-learn .wk')[${who === '最后一周' ? 3 : 1}].click()`); x = await seen(); if (x) bad.push(`${at} 弹层：${x}`); await me.ev("dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))"); await me.until(`${shut}&&!history.state?.learn`, '关掉'); }
    const e = await me.ev('__errs.splice(0)'); if (e.length) bad.push(`${at}：${e}`);
  }
  assert.deepEqual(bad, []);
});

test('回包丢了但后台其实存上了：说打上了，不说没打上', async () => {
  await open();
  me.hook = async (p, b) => { const r = await hook(p, b); return p.includes('/check/') && b !== undefined ? [500, {}] : r; };
  await click(box('w1'));
  await toast('「编的课 w1」打上勾了');
  assert.doesNotMatch(await text('.k-toast'), /没打上/);
  assert.equal(await ticked('w1'), true);
});

test('先失败、五秒内再点成功：不再说它没打上', async () => {
  await open();
  S.checkFail.add('w1');
  await click(box('w1'));
  await toast('「编的课 w1」没打上勾');
  S.checkFail.clear();
  await quietOver();
  await click(box('w1'));
  await toast('「编的课 w1」打上勾了');
  assert.doesNotMatch(await text('.k-toast'), /没打上/);
});

test('别处已经打了勾，这页还是旧的再打：勾还在；切换接口这时坏着也不把别处的勾切掉', async () => {
  for (const nth of [0, 1, 2]) { // 第几次切换时后端坏掉；0 是一直好
    S = fresh();
    await open();
    S.done.add('w1');
    let n = 0;
    me.hook = async (p, b) => (p.includes('/check/') && b !== undefined && ++n === nth ? [503, {}] : hook(p, b));
    await click(box('w1'));
    await toast('「编的课 w1」打上勾了');
    assert.equal(S.done.has('w1'), true, `第 ${nth} 次坏`);
    me.hook = hook;
  }
});

test('打勾带上 done：发出去之前别处刚好也打了勾，也不会切没', async () => {
  await open();
  const real = hook;
  let n = 0;
  me.hook = async (p, b) => { if (p.includes('/check/') && b !== undefined && !n++) S.done.add('w1'); return real(p, b); };
  await click(box('w1'));
  await toast('「编的课 w1」打上勾了');
  assert.deepEqual([S.done.has('w1'), await ticked('w1'), checks(), me.posts.find(x => x[0].includes('/check/'))[1]], [true, true, ['w1'], { done: true }]);
});

test('接口里还有编码课链接也不给入口', async () => {
  const r = structuredClone(route());
  for (const s of [...r.weeks.flatMap(w => w.steps), ...r.today, r.next]) if (s.id === 'a2') s.href = '#/code?id=c1';
  S.route = r;
  await open();
  await click('.pg-learn .wk[aria-current]');
  assert.equal(await me.ev("[...document.querySelectorAll('#app a,#modal a,.pg-learn-nav a')].filter(a=>/#\\/code/.test(a.href)).length"), 0);
});

test('过了半夜：清掉这一轮答过的回测', async () => {
  await open(undefined, { fast: true, hour: 23.9 });
  await drawn();
  await tap('.pg-learn .due', '开始回测');
  await quietOver();
  await tap('#modal', '对的那个');
  await has('.pg-learn .due', '今天 5 张');
  assert.equal(await me.ev("document.querySelectorAll('.pg-learn .bit.on').length"), 1);
  await me.ev('void(__at+=36e5)');
  await has('.pg-learn .due', '今天 6 张');
  assert.equal(await me.ev("document.querySelectorAll('.pg-learn .bit.on').length"), 0);
});

test('断线又过了半夜：写清是哪天的事，恢复后换回今天', async () => {
  S.plan.forEach(x => S.done.add(x));
  await open(undefined, { fast: true, hour: 23.9 });
  await drawn();
  const d = new Date(), day = `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
  me.broken.add('/api/route'); me.broken.add('/api/learn/due');
  await me.ev('void(__at+=36e5)');
  await has('.pg-learn .next', `${day}的 3 步学完了`);
  assert.doesNotMatch(await text('.pg-learn .next'), /今天|明天/);
  await has('.pg-learn .today', `${day}的清单`);
  await has('.pg-learn .due', `${day}`);
  assert.doesNotMatch(await text('.pg-learn .due'), /今天 \d/);
  me.broken.clear();
  await has('.pg-learn .next', '今天的 3 步学完了');
  await has('.pg-learn .due', '今天 6 张');
  assert.doesNotMatch(await text('.pg-learn .today'), /的清单/);
});

test('回测回包没到时关掉再开：在路上的那张不再问、不再记；没记上才回来', async () => {
  for (const fail of [false, true]) {
    S = fresh(); evens(); me.posts.length = 0;
    await open();
    await drawn();
    let go; const gate = new Promise(k => { go = k; });
    me.hook = async (p, b) => { if (p.endsWith('/grade') && b !== undefined && b.id === 'sr0') { await gate; if (fail) return [503, {}]; } return hook(p, b); };
    await tap('.pg-learn .due', '开始回测');
    await quietOver();
    await tap('#modal', '对的那个');
    await sleep(100);
    await key('Escape', 27);
    await me.until(`${shut}&&!history.state?.learn`, '关掉');
    await tap('.pg-learn .due', '开始回测');
    assert.match(await text('#modal'), /编的题 2/);
    go();
    await has('.pg-learn .due', fail ? '今天 6 张' : '今天 5 张');
    assert.deepEqual(graded(), ['sr0']);
    await key('Escape', 27);
    await me.until(`${shut}&&!history.state?.learn`, '关掉');
    me.hook = hook;
  }
});

test('某一类一步都没有就不列', async () => {
  S.weeks = [[1, '认字', 'a1'], [2, '查资料', 'a2 w1']]; S.plan = ['a2', 'w1'];
  await open();
  assert.match(await text('.pg-learn .lit'), /^原理 1 \/ 2 项目 0 \/ 1$/);
});

// 长标题：40 字、60 字 × 六种情形 × 五个尺寸 × 手机五个页签
const steps5 = ['a2', 'w1', 'i2', 'v1', 'a3'];
const LONGS = {
  常态: () => {},
  学完: () => { S.plan.forEach(x => S.done.add(x)); },
  视频步: () => { S.done = new Set(['a1', 'i1', 'a2', 'w1', 'i2']); S.plan = ['v1', 'a3']; },
  项目步: () => { S.done.add('a2'); },
  走完: () => { S.weeks.forEach(w => w[2].split(' ').forEach(x => S.done.add(x))); },
  卡住: () => { S.weeks.forEach(w => w[2].split(' ').forEach(x => S.done.add(x))); ['a3', 'a4', 'w2', 'a5'].forEach(x => { S.done.delete(x); S.missing.add(x); }); S.later = true; },
};
const MAIN = `(()=>{const bad=[],n=document.querySelector('.pg-learn .next'),b=n.querySelector('.k-card-b'),r=n.getBoundingClientRect(),see=e=>{const x=e.getBoundingClientRect();return e.checkVisibility()&&x.bottom<=r.bottom-5&&x.top>=r.top&&x.right<=r.right&&x.width>0};
  if(b.scrollHeight>b.clientHeight+1)bad.push('主卡装不下 '+(b.scrollHeight-b.clientHeight));
  const globe=innerWidth<821&&document.querySelector('.ln-board').dataset.tab==='知识球'; // 这个页签照原版式本来就收起三步，矮屏还收「本周全部」
  for(const e of n.querySelectorAll('.stay'))if(!globe&&!see(e))bad.push('片段时间看不见');
  for(const e of n.querySelectorAll('h2,.btns .k-btn'))if(!(globe&&innerHeight<=700&&e.matches('.ghost'))&&(!see(e)||e.scrollWidth>e.clientWidth+1))bad.push('主卡切了 '+e.innerText.slice(0,8));
  const names=[...n.querySelectorAll('.flow b')].filter(e=>e.checkVisibility());for(const e of names)if(e.getBoundingClientRect().height>41)bad.push('名字超过两行 '+e.innerText.slice(0,8));
  for(const c of document.querySelectorAll('.pg-learn :is(.route,.due)')){if(!c.checkVisibility())continue;const k=c.querySelector('.k-card-b');if(k.scrollHeight>k.clientHeight+1)bad.push('装不下 '+c.className+(k.scrollHeight-k.clientHeight));}
  const go=[...document.querySelectorAll('.pg-learn .due button')].find(e=>e.innerText.includes('开始回测'));if(go?.checkVisibility()){const x=go.getBoundingClientRect(),at=document.elementFromPoint(x.x+x.width/2,x.bottom-3);if(!go.contains(at))bad.push('开始回测点不到')}
  return bad})()`;
for (const [state, set] of Object.entries(LONGS)) for (const [len, T] of [[40, LONG40], [60, LONG60]])
  test(`长标题：${state}，${len} 字，五个尺寸`, async () => {
    set();
    steps5.concat('a4', 'w2').forEach(x => { S.titles[x] = T; }); S.goals = LONG60; S.weeks.forEach(w => { w[1] = LONG40; }); S.due.forEach(c => { c.q = LONG60 + LONG60; });
    const bad = [];
    for (const size of SIZES) {
      await me.open(size, { hash: '#/learn' });
      await drawn();
      for (const t of size[0] < 821 ? TABS : ['']) {
        if (t) await tap('.pg-learn .k-seg', t);
        await sleep(250);
        [...await me.ev(LOOK), ...await me.ev(MAIN)].forEach(x => bad.push(`${size.join('x')} ${t} ${x}`));
        if (SHOTS) fs.writeFileSync(`${SHOTS}/长${len}-${state}-${size.join('x')}${t && '-' + t}.png`, Buffer.from((await me.cdp.send('Page.captureScreenshot')).data, 'base64'));
      }
    }
    assert.deepEqual(bad, []);
  });

test('今天学完：三个名字都两行内放得下就写名字，有一个放不下三格一起改写类别和分钟', async () => {
  for (const [title, want] of [['编的课', /编的课 编的课 w1 编的课 i2|编的课.*w1.*i2/], [LONG60, /原理 25 分 项目 30 分 面试 15 分/]]) {
    S = fresh(); S.plan.forEach(x => S.done.add(x)); S.titles.a2 = title;
    for (const size of [[1280, 720], [1024, 768], [375, 667]]) {
      await open(size);
      await sleep(200);
      const t = await text('.pg-learn .flow');
      assert.match(t, want, size.join('x'));
      if (title === LONG60) assert.doesNotMatch(t, /编的/);
      else assert.doesNotMatch(t, /25 分/);
    }
  }
});

test('窄电脑上球边不贴「选学 12 步」', async () => {
  S.weeks.forEach(w => { if (w[0] === 5) w[2] = Array.from({ length: 12 }, (_, i) => 'a' + (50 + i)).join(' '); });
  for (const size of [[1024, 768], [1100, 800], [900, 768]]) {
    await open(size);
    await sleep(300);
    assert.match(await text('.pg-learn .pct'), /选学 12 步/);
    const gap = await me.ev(`(()=>{const c=${q('.pg-learn .ks-cv')},r=c.getBoundingClientRect(),g=document.createRange();g.selectNodeContents(${q('.pg-learn .pct > :last-child')});const t=g.getBoundingClientRect();return Math.hypot(r.x+r.width/2-t.right,r.y+r.height/2-t.bottom)-c.radius})()`);
    assert.ok(gap >= 6, `${size.join('x')} 离球边 ${gap.toFixed(1)}`);
  }
});

test('「还有几步」的清单里打勾再关，焦点回到「还有几步」', async () => {
  ['a2', 'w1', 'i2'].forEach(x => { S.titles[x] = LONG60; });
  await open([1280, 720]);
  await drawn();
  await sleep(300);
  await me.ev(`${q('.pg-learn .today .k-more')}.focus()`);
  await key('Enter', 13, '\r');
  await has('#modal', '编的更长');
  await sleep(600);
  await click('#modal [data-id=w1]');
  await toast('打上勾了');
  await sleep(300);
  await key('Escape', 27);
  await me.until(`${shut}&&!history.state?.learn`, '关掉');
  await sleep(300);
  assert.match(await focused(), /^还有 . 步/);
});

// ===== 上线后小修 =====

test('打分回 200 但没有 ok: true：按没记上说', async () => {
  for (const reply of [{}, { ok: false }, null]) {
    S = fresh();
    me.hook = async (p, b) => (p === '/api/learn/due/grade' && b !== undefined ? [200, reply] : hook(p, b));
    await open();
    await tap('.pg-learn .due', '开始回测');
    await sleep(600);
    await tap('#modal', '对的那个');
    await has('#modal', '这张没记上，答案还在。');
    assert.doesNotMatch(await text('#modal'), /稳过|出处/, JSON.stringify(reply));
  }
});

test('回测缺项：{}、总数负数、总数大于 0 却一张没给，都说读不到，不说没有要回头看的', async () => {
  for (const reply of [{}, { due_total: -1, cards: fresh().due.slice(0, 2) }, { due_total: 1, cards: [] }]) {
    S = fresh();
    me.hook = async (p, b) => (p === '/api/learn/due' ? [200, reply] : hook(p, b));
    await open();
    await has('.pg-learn .due', '读不到回测卡');
    assert.doesNotMatch(await text('.pg-learn .due'), /没有要回头看|开始回测/, JSON.stringify(reply));
  }
});

test('复习记录读不出来时替换旧的空状态，修好后能再读', async () => {
  S.due = []; S.dueTotal = 0;
  const card = '.pg-learn .due';
  await open();
  await has(card, '没有要回头看的');
  me.hook = (p, b) => p === '/api/learn/due' ? [200, { error: '复习记录读不出来' }] : hook(p, b);
  me.streams.forEach(s => s.write('data: {"kind":"map"}\n\n'));
  await has(card, '复习记录读不出来');
  assert.doesNotMatch(await text(card), /没有要回头看的/);
  me.hook = hook;
  await tap(card, '再试');
  await has(card, '没有要回头看的');
});

test('回测重试后焦点：有题到「开始回测」，没题到卡的标题，重画也不丢', async () => {
  for (const [due, want] of [[fresh().due, '开始回测'], [[], '要回头看']]) {
    S = fresh();
    me.broken.add('/api/learn/due');
    await open();
    await has('.pg-learn .due', '读不到回测卡');
    me.broken.clear();
    S.due = due; S.dueTotal = due.length;
    await me.ev(`(b=>{b.focus();b.click()})(${byText('.pg-learn .due', '再试')})`);
    await me.until(`document.activeElement.innerText?.trim()===${JSON.stringify(want)}`, want);
    assert.equal(await focused(), want);
  }
});

test('同一张同一天记第二次：页面按后端回的第一次结果写', async () => {
  for (const [first, pick, want] of [[{ streak: 0, days: 1 }, '对的那个', /记一次，按第一次的算：记下了，明天（3 月 4 日）再问一次/], [{ streak: 2, days: 7 }, '错的那个', /记过一次，按第一次的算：稳过，7 天后/]]) {
    S = fresh();
    me.hook = async (p, b) => (p === '/api/learn/due/grade' && b !== undefined ? [200, { ok: true, id: b.id, stage: 2, next_due: '2026-03-04', ...first }] : hook(p, b));
    await open();
    await tap('.pg-learn .due', '开始回测');
    await sleep(600);
    await tap('#modal', pick);
    await has('#modal', '按第一次的算');
    assert.match((await text('#modal')).replace('记过一次', first.streak ? '记过一次' : '记一次'), want);
  }
});

test('刚勾完马上点撤销、刚换题马上点选项：换了个钮就算数；同一处第二下照旧不算', async () => {
  evens();
  await open();
  await drawn();
  await press(await spot(q(box('w1'))));
  await toast('「编的课 w1」打上勾了');
  await sleep(50);
  await twice(q('.k-toast.open button'), 100);
  await sleep(700);
  assert.deepEqual(checks(), ['w1', 'w1']);
  assert.equal(await ticked('w1'), false);
  await tap('.pg-learn .due', '开始回测');
  await sleep(600);
  await tap('#modal', '对的那个');
  await has('#modal', '出处：');
  await press(await spot(byText('#modal', '下一张')));
  await has('#modal', '第 2 /');
  await press(await spot(byText('#modal', '对的那个')));
  await has('#modal', '出处：');
});

test('坏卡占满 20 张：说后面还有几张', async () => {
  S.due = S.due.map(c => ({ ...c, q: '' }));
  await open();
  await has('.pg-learn .due', '有 20 张读不出来，后面还有 7 张');
});

test('要回头看：不印反引号，字留着，只当文字', async () => {
  S.due[0].q = '编的题 `<b>x</b>` 和 `[[1, 2]]` 有什么不同';
  await open();
  await has('.pg-learn .due', '编的题 <b>x</b> 和 [[1, 2]] 有什么不同');
  assert.equal(await me.ev(`${q('.pg-learn .due .ask b')}`), null);
});

test('12 周路线：一格不到 72 像素名字全收起、只留周数，够宽才显示且隔开 8 像素；悬停和读屏仍给名字', async () => {
  const names = ['认字入门', '查资料法', '做小助手啊', '评测方法', '看图识字', '上线发布', '复盘改进', '长期记忆', '多步任务', '安全防线', '面试准备', '作品收尾'];
  const base = route();
  S.route = { ...base, weeks: names.map((short, i) => ({ ...base.weeks[0], n: i + 1, short, steps: base.weeks[0].steps.map(s => ({ ...s, id: `${s.id}_${i}` })) })) };
  for (const [size, shown] of [[[1280, 800], 0], [[1440, 900], 0], [[1912, 914], 12]]) {
    await open(size);
    const got = await me.ev(`[...document.querySelectorAll('.pg-learn .wk>small')].filter(s=>s.offsetWidth).map(s=>{const g=document.createRange();g.selectNodeContents(s);const r=g.getBoundingClientRect();return [r.left,r.right]})`);
    assert.equal(got.length, shown, size.join('x'));
    got.slice(1).forEach(([left], i) => assert.ok(left - got[i][1] >= 8, `${size} 第 ${i + 1}、${i + 2} 个隔 ${left - got[i][1]}`));
    assert.match(await me.ev(`${q('.pg-learn .wk')}.getAttribute('aria-label')`), /认字入门/);
  }
  await open([1440, 900]);
  await me.ev(`${q('.pg-learn .wk')}.dispatchEvent(new PointerEvent('pointerenter'))`);
  await has('.k-tip', '认字入门');
});

test('360×640 长标题的视频步：「本周全部」还在主卡里', async () => {
  S.done = new Set(['a1', 'i1', 'a2', 'w1', 'i2']);
  S.plan = ['v1', 'a3', 'a4'];
  S.titles.v1 = LONG60.slice(0, 50);
  await open([360, 640]);
  await sleep(300);
  const [card, btn, clip] = await me.ev(`[${q('.pg-learn .next')},${byText('.pg-learn .next', '本周全部')},${q('.pg-learn .next .stay')}].map(e=>e.getBoundingClientRect().bottom)`);
  assert.ok(btn <= card, `钮底 ${btn}，卡底 ${card}`);
  assert.ok(clip > 0 && clip <= card, '片段时间还在');
});
