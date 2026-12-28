// 健身页：记的东西一件不丢、说的都是真结果、几点读到的写清楚、填了一半不白填。假后台在 gym_coach_fake.mjs，全是编的数据。
import assert from 'node:assert/strict';
import { scene as makeScene } from './gym_coach_fake.mjs';
import { AUDIT, BOX, COACH, HERO, LOG, SHUT, TOAST, boot, clock, doSet, ev, fill, has, hasNot, mine, lat, page, plus, press, s, saved, sent, settled, still, tap, text, there, type, until, wait } from './gym_rig.mjs';

const it = boot('gym-rework-ui-');
const PAIN = COACH + '/pain', HEAL = COACH + '/heal', RESET = COACH + '/reset', WATER = '/api/body/water', STOP = '.gp-stop';
const push = async () => { const n = s.asked.length; await ev(`void dispatchEvent(new CustomEvent('live',{detail:'gym'}))`); await settled(() => s.asked.length > n, '重读'); await wait(150); await still(); };
const gate = () => { let go; s.hold = new Promise(ok => { go = ok; }); return () => { s.hold = null; go(); }; };
const ouch = async (zh, root = STOP) => { await tap('哪里疼', root); await tap(zh, BOX); };
const NONSENSE = /null|undefined|NaN|Infinity|\[object|−\d+ (组|次|分钟)/;

// ---- 一件都不丢 ----
it('正在存别的时点「哪里疼」：排着存，存上才说；碰到它的动作马上就停', async () => {
  await page('A');
  const go = gate();
  await tap('喝一瓶', '.gy-water');
  await settled(() => sent(WATER).length === 1, '喝水在存');
  await ouch('脖子');
  await has('先不练：脖子', STOP);
  assert.equal(await there('开练', HERO), false, '背今天全碰到脖子：还没存上也不给练');
  assert.doesNotMatch(await text('body'), /先停着，今天碰到/, '还没存上，不说记上了');
  go();
  await has('脖子先停着', TOAST);
  assert.deepEqual(sent(PAIN).map(b => b.region), ['neck']);
  assert.deepEqual(s.next.pains.map(p => p.region), ['neck'], '后台真有');
  assert.equal(sent(WATER).length, 1);
});

it('疼没存上：说出来，刷新以后还停着，再试一次就好；连上网自己再存', async () => {
  for (const how of ['点再试', '连上网']) {
    await page('A');
    s.fail = PAIN;
    await ouch('脖子');
    await has('脖子疼还没存上，碰到它的动作先不练', HERO);
    assert.equal(await there('开练', HERO), false);
    await ev('location.reload()');
    await wait(300);
    await has('脖子疼还没存上', HERO);
    assert.equal(await there('开练', HERO), false, '刷新以后不放开');
    s.fail = null;
    if (how === '点再试') await tap('再存一次脖子疼', HERO); else await ev(`void dispatchEvent(new Event('online'))`);
    await hasNot('还没存上', HERO);
    await settled(() => s.next.pains.length === 1, '后台真有');
    assert.equal(await there('开练', HERO), false);
  }
});

// 本机留着一条没存上的疼（day = 哪天点的），再打开页面
const kept = async (day, o) => { await page('A', o); await ev(`localStorage.setItem('workbench-hurt',${JSON.stringify(JSON.stringify([{ region: 'neck', zh: '脖子', ...(day ? { day } : {}) }]))})`); await ev('location.reload()'); await wait(300); };
it('疼没存上、隔了几天才连上：不自己补存，先问还疼不疼；还疼才存，好了就放开', async () => {
  for (const [day, when] of [[plus(-9), `${+plus(-9).slice(5, 7)} 月 ${+plus(-9).slice(8)} 日`], [null, '之前']]) for (const [w, h] of [[1440, 900], [390, 844]]) { // 没有日期的是改版前留下的
    await kept(day, { w, h });
    await has(`${when}点的脖子疼没存上`, HERO);
    await ev(`void dispatchEvent(new Event('online'))`);
    await wait(400);
    assert.deepEqual(sent(PAIN), [], '没问过就不补存');
    assert.equal(await there('开练', HERO), false, '没说好之前还停着');
    assert.deepEqual(await ev(AUDIT), [], `${w}`);
    await tap('脖子好了', HERO);
    await has('开练', HERO);
    assert.deepEqual([sent(PAIN), s.next.pains], [[], []]);
    await ev('location.reload()');
    await wait(300);
    await has('开练', HERO);
    assert.equal(await ev(`localStorage.getItem('workbench-hurt')`), null, '刷新以后不再提');
  }
  await kept(plus(-9));
  await tap('脖子还疼', HERO);
  await has('脖子先停着', TOAST);
  assert.deepEqual([sent(PAIN).map(b => b.region), s.next.pains.map(p => p.region)], [['neck'], ['neck']]);
  await hasNot('没存上', HERO);
});

it('疼没存上：同一台设备的另一个标签页里标了好了，这边连上网不再补存', async () => {
  await page('A');
  s.fail = PAIN;
  await ouch('脖子');
  await has('脖子疼还没存上', HERO);
  s.fail = null;
  // 另一个标签页清掉了那条：浏览器只给别的标签页发 storage
  await ev(`(()=>{const k='workbench-hurt',oldValue=localStorage.getItem(k);localStorage.removeItem(k);dispatchEvent(new StorageEvent('storage',{key:k,oldValue,newValue:null}))})()`);
  await has('开练', HERO);
  const n = sent(PAIN).length;
  await ev(`void dispatchEvent(new Event('online'))`);
  await wait(400);
  assert.equal(sent(PAIN).length, n);
});

it('疼没存上，点了以后在另一台设备标过好了：再试、连上网都不再停，说清楚；后来又疼照样能记', async () => {
  const heal = () => fetch(s.base + HEAL, { method: 'POST', body: '{"region":"neck"}' });
  for (const how of ['点再试', '刷新再连上']) {
    await page('A');
    await heal(); // 点之前标的好了不算数
    await wait(50);
    s.fail = PAIN;
    await ouch('脖子');
    await has('脖子疼还没存上', HERO);
    await heal();
    if (how === '刷新再连上') { await ev('location.reload()'); await wait(300); await has('脖子疼还没存上', HERO); }
    s.fail = null;
    if (how === '点再试') await tap('再存一次脖子疼', HERO); else await ev(`void dispatchEvent(new Event('online'))`);
    await has('脖子后来标过好了，没有再停', TOAST);
    assert.equal(await there('撤销', TOAST), false, '没记，没有可撤的');
    await has('开练', HERO);
    await hasNot('脖子', '.pg-gym');
    assert.deepEqual([s.next.pains, await ev(`localStorage.getItem('workbench-hurt')`)], [[], null]);
  }
  await ouch('脖子');
  await has('脖子先停着', TOAST);
  assert.deepEqual(s.next.pains.map(p => p.region), ['neck']);
});

it('疼还在存、没个结果就刷新：回来还停着，说没存上，能再试', async () => {
  await page('A');
  const go = gate();
  await ouch('脖子');
  await settled(() => sent(PAIN).length === 1, '在存');
  s.fail = PAIN;
  await ev('location.reload()');
  await wait(300);
  await has('脖子疼还没存上', HERO);
  assert.equal(await there('开练', HERO), false, '刷新以后不放开');
  s.fail = null;
  go();
});

it('正在存别的时点「好了」：也排着存，不丢；同一个按钮连点两下只算一次', async () => {
  await page('A', { tweak: x => { x.next.pains = [{ region: 'knee', zh: '膝盖', muscles: ['quads'] }]; } });
  let go = gate();
  await tap('喝一瓶', '.gy-water');
  await settled(() => sent(WATER).length === 1, '喝水在存');
  await tap('膝盖好了', STOP);
  await wait(50);
  await tap('膝盖好了', STOP);
  go();
  await has('膝盖恢复了', TOAST);
  assert.deepEqual(sent(HEAL), [{ region: 'knee' }]);
  assert.deepEqual(s.next.pains, []);
  await wait(650); // 离上一瓶隔开，不然这一瓶也算手抖
  go = gate();
  await tap('喝一瓶', '.gy-water');
  await wait(50);
  await tap('喝一瓶', '.gy-water');
  go();
  await settled(() => sent(WATER).length === 2, '又喝一瓶');
  await wait(300);
  assert.equal(sent(WATER).length, 2, '连点的那下不算');
});

it('训练页正在存别的时报疼：正在做的那个动作马上停，记过的组还在', async () => {
  await page('A', { at: 'gym/train' });
  await doSet();
  await saved();
  const go = gate();
  await tap('调整', HERO);
  await tap('哪里疼', BOX);
  await tap('脖子', BOX);
  await wait(100);
  assert.equal(await there('做完这组'), false);
  go();
  await has('脖子先停着', TOAST);
  assert.equal(await there('做完这组'), false);
  assert.equal(s.log.d2.sets.lat_pulldown.length, 1);
});

it('放弃这次：标了疼的组留着，别的删掉；撤销都回来', async () => {
  await page('A', { tweak: x => { x.log.d2 = { sets: { lat_pulldown: [...lat(1), { set_no: 2, weight: 40, reps: 8, pain: true }], db_curl: [{ set_no: 1, weight: 10, reps: 10 }] } }; } });
  await tap('接着练', HERO);
  await tap('结束', HERO);
  await tap('放弃这次', BOX);
  await tap('确定放弃', BOX);
  await has('标了疼的 1 组留着', TOAST);
  assert.deepEqual(s.log.d2.sets, { lat_pulldown: [{ set_no: 1, weight: 40, reps: 8, pain: true }] });
  await tap('撤销', TOAST);
  await has('记的组都放回来了', TOAST);
  assert.deepEqual([s.log.d2.sets.lat_pulldown.length, s.log.d2.sets.db_curl.length], [2, 1]);
});

// ---- 说的都是真结果 ----
it('选一天：读到结果才说；教练把那天也停了就照实说，没换成就说没换成', async () => {
  await page('A');
  await tap('换一天', HERO);
  s.slow = { '/api/gym/next': 900 };
  await tap('胸', BOX);
  await wait(300);
  assert.doesNotMatch(await text('body'), /今天练胸|选了胸/, '还没读到先不说');
  await has('胸', TOAST);
  s.slow = {};
  await page('A');
  await tap('换一天', HERO);
  s.odd = { '/api/gym/next': makeScene('A').next }; // 后台没理会：还是背
  await tap('胸', BOX);
  await has('没换成，还是背', TOAST);
});

// ---- 说漏了的疼 ----
it('程序认的那句：点了直接开部位表；点过不再提，刷新也不提；胸闷头晕（急性）不叫点', async () => {
  const LINE = '这句是程序认的，可能漏了哪里疼，点一下部位更稳';
  const heard = x => { const m = { id: 2, at: `${plus(0)}T13:02:00`, who: 'coach', text: '没连上网。', card: { ...makeScene('none').talk.messages[1].card, status: 'offline', unheard: true, sore: [] } }; x.talk.messages = [{ id: 1, at: `${plus(0)}T13:01:00`, who: 'me', text: '膝盖和肩都怪怪的', card: null }, m]; };
  await page('A', { tweak: heard });
  await has(LINE, HERO);
  await tap(LINE, HERO).catch(() => ev(`document.querySelector('.gy-hero .gy-coach').click()`));
  await has('点一下，先不练那一块', BOX);
  await tap('膝盖', BOX);
  await has('膝盖先停着', TOAST);
  await hasNot(LINE, HERO);
  await ev('location.reload()');
  await wait(300);
  await has('开练', HERO);
  await still();
  assert.ok(!(await text(HERO)).includes('这句是程序认的'));
  await page('acute', { tweak: x => { const m = x.talk.messages.at(-1); m.card = { ...m.card, unheard: true, acute: true }; } });
  await has('今天先别练', HERO);
  assert.ok(!(await text('.pg-gym')).includes('点一下部位更稳'));
});

// ---- 几点读到的 ----
it('读不到新的：写哪几份、几点读到的，弹层里也写；过了零点昨天的数不挂今天名下', async () => {
  await page('A');
  await clock(0, 23, 50);
  await push();
  for (const p of ['/api/body', '/api/gym/volume', '/api/week']) s.broken.add(p);
  await push();
  await has('身体数据', '.gy-stale');
  await has('23:50', '.gy-stale');
  await has('近四周练到哪', '.gy-stale');
  await has('日程', '.gy-stale');
  await tap('看睡眠');
  await has('23:50 读到的', BOX);
  await press('Escape');
  await until(SHUT);
  await clock(1, 0, 5);
  await push();
  await has('今天的还没读到', '.gy-act');
  await has('今天的步数还没读到', '.gy-act');
  assert.doesNotMatch(await text('.gy-act'), /还没(读到|有)\s*步/, '没有数就不带单位');
  await has('今天喝了多少，还没读到', '.gy-water');
  const [, m, d] = plus(0).split('-').map(Number);
  await has(`${m} 月 ${d} 日 23:50`, '.gy-stale');
});

// ---- 缺一块只坏一块 ----
it('里层字段缺了、是 null、负数：只那一小块写没读到，别处照画；没见过的天不给「开练」', async () => {
  const BAD = {
    动作没名没次数: x => Object.assign(x.next.pairs[0].a, { zh: null, primary: null, secondary: null, last: null, rep_low: null, rep_high: null, sets: null, weight: null }),
    一周里有格没日期: x => { x.next.week.days[1].day = null; x.next.week.n = null; x.next.week.done = null; },
    分钟是负的: x => { x.next.minutes = -5; x.next.tired = { reason: null }; x.next.feedback_due = { day: null, kind: null }; },
    天的名字没了: x => { x.next.days.forEach(d => { d.name = null; }); },
    教练那份是空壳: x => { x.odd = { [COACH]: { state: 'ok', messages: null, memory: null, spend: null, regions: null, key: null } }; },
  };
  for (const [what, tweak] of Object.entries(BAD)) for (const at of ['gym', 'gym/train']) {
    await page('A', { at, tweak });
    assert.ok(await there(at === 'gym' ? '开练' : '做完这组', HERO), `${what}：别的照常能练`);
    assert.doesNotMatch(await text('.pg-gym'), NONSENSE, what);
  }
  for (const o of [{ kind: 'd9' }, { coach: null }, { pains: {} }]) {
    await page('A', { tweak: x => { x.odd = { '/api/gym/next': { ...makeScene('A').next, ...o } }; } });
    await has('今天练不练没读到', HERO);
    assert.equal(await there('开练'), false, JSON.stringify(o));
  }
});

it('身体数据缺一项：只那一格写没读到，不出 NaN 和负数；目标表焦点落到缺的那项', async () => {
  const base = await fetch(`${s.base}/api/body`).then(r => r.json());
  for (const more of [{ rings: { ...base.rings, sleep: undefined, water: undefined } }, { rings: { ...base.rings, activity: { value: 100, target: 0 } } }, { goal: { ...base.goal, bottle_ml: 0 } }, { targets: { ...base.targets, reasons: null, kcal: null } }, { week: base.week.map(({ day, ...d }) => d) }, { weights: [{ kg: 80 }, { day: plus(-1), kg: 79 }] }]) {
    await page('A', { tweak: x => { x.odd = { '/api/body': { ...base, ...more } }; } });
    assert.ok(await there('开练', HERO));
    assert.doesNotMatch(await text('.pg-gym'), NONSENSE, JSON.stringify(Object.keys(more)));
    assert.ok(!(await text('.gy-weight')).includes('没读到') || !more.goal, Object.keys(more)[0]);
  }
  await page('A', { tweak: x => { x.odd = { '/api/body': { ...base, week: base.week.map((d, i) => (i === 6 ? { ...d, steps: null } : d)) } }; } });
  await has('今天还没有步数', '.gy-act');
  assert.doesNotMatch(await text('.gy-act'), /还没(读到|有)\s*步(?!数)/, '没有数就不带单位');
  await page('A', { tweak: x => { x.odd = { '/api/body': { ...base, goal: { ...base.goal, end_day: null }, plan: null } }; } });
  await has('目标有一项没读到', '.gy-weight');
  await tap('改目标', '.gy-weight');
  await tap('保存目标', BOX);
  await has('还没填：到哪天', BOX);
  assert.equal(await ev('document.activeElement.name'), 'end_day');
});

// ---- 第三层补的四样 ----
it('体重写还差多少、曲线左右键看每一次；点一块肌肉只看那块；7 天平均写明是平均', async () => {
  const w = (kg, more) => x => { x.mine.weights = [{ day: plus(-20), kg: 79 }, { day: plus(-10), kg: 77.5 }, { day: plus(0), kg }]; Object.assign(x.mine, more); };
  await page('A', { tweak: w(76) });
  await tap('看体重');
  await has('还差 6 kg', BOX);
  await has('76 kg', BOX + ' .gy-read');
  await ev(`document.querySelector('.gy-chart').focus()`);
  await ev(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}))`);
  await has('77.5 kg', BOX + ' .gy-read');
  for (let i = 0; i < 4; i++) await ev(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}))`);
  await has('79 kg', BOX + ' .gy-read');
  await page('A', { tweak: w(69.5) });
  await tap('看体重');
  await has('到目标了', BOX);
  assert.doesNotMatch(await text(BOX), /还差|-\d/);
  await press('Escape');
  await until(SHUT);
  await ev(`document.querySelector('.gp-body .m[data-m=back]').dispatchEvent(new MouseEvent('click',{bubbles:true}))`);
  await has('近 4 周平均每周', BOX);
  await has('10 组', BOX);
  await press('Escape');
  await until(SHUT);
  await tap('看睡眠');
  await has('近 7 天平均', BOX);
});

// ---- 填了一半 ----
it('补记填了一半改地址：先问，写明几组；继续填还在，放弃才走；称重也一样', async () => {
  await page('A');
  await ev(`(window.__bad=[],addEventListener('error',e=>__bad.push(e.message)))`);
  await tap('补记');
  await ev(`(()=>{const i=document.querySelector('${BOX} .gy-fill input.r');i.value='8';i.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await ev(`location.hash='#/today'`);
  await has('有 1 组填了还没保存，确定放弃？', BOX);
  assert.equal(await ev('location.hash'), '#/gym');
  await tap('继续填', BOX);
  assert.equal(await ev(`document.querySelector('${BOX} .gy-fill input.r').value`), '8');
  assert.deepEqual(await ev('__bad'), [], '开弹层、拦的时候页面不报错');
  await wait(200);
  await ev(`location.hash='#/today'`);
  await tap('放弃', BOX);
  await until(`location.hash==='#/today'`, '放弃以后才走');
  await page('A');
  await tap('称重', '.gy-weight');
  await ev(`(()=>{const i=document.querySelector('${BOX} input[name=kg]');i.value='77';i.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await ev(`location.hash='#/today'`);
  await has('填了还没保存，确定放弃？', BOX);
  assert.equal(await ev('location.hash'), '#/gym');
});

// ---- 停练那天 ----
it('急性伤那天前几天还有没存上的：不说「先练今天的」', async () => {
  for (const [scene, word] of [['acute', '先看今天的'], ['rest', '先看今天的'], ['A', '先练今天的']]) {
    await page(scene, { at: 'gym/train', local: mine(plus(-1), { lat_pulldown: lat(1) }), tweak: x => { x.fail = LOG; }, ready: `document.querySelector('.gy-hero.gate')` });
    await has(word, HERO);
  }
});

it('改过的样子：1440 和 390 不切字、不叠字、不横滚', async () => {
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await page('A', { w, h, tweak: x => { x.fail = PAIN; } });
    await ouch('脖子');
    await has('还没存上', HERO);
    assert.deepEqual(await ev(AUDIT), [], `没存上 ${w}`);
    await page('A', { w, h, tweak: x => { x.mine.weights = [{ day: plus(-20), kg: 79 }, { day: plus(0), kg: 76 }]; } });
    for (const p of ['/api/body', '/api/gym/volume', '/api/week']) s.broken.add(p);
    await push();
    await has('暂时读不到', '.gy-stale');
    assert.deepEqual(await ev(AUDIT), [], `旧数据 ${w}`);
    const [top, tall] = await ev(`(r=>[r.top,r.height])(document.querySelector('.gy-stale').getBoundingClientRect())`);
    assert.ok(top >= 0 && tall <= 56, `旧数据那句 ${w} 顶上被切：${top}，高 ${tall}`);
    await tap('看体重');
    const label = await ev(`document.querySelector('${BOX} .k-prog li').getBoundingClientRect().height`);
    assert.ok(label < 40, `进度那行折了 ${w}：${label}`);
  }
});

it('两个状态同时成立：该报的都还在页面上，谁也不盖掉谁，也不放开', async () => {
  for (const [scene, title] of [['acute', '急性伤'], ['rest', '休息'], ['A', '今天先不练']]) { // 背今天全碰到脖子，所以 A 也停
    await page(scene, { tweak: x => { x.fail = PAIN; } });
    await ouch('脖子');
    await has('脖子疼还没存上', HERO);
    await has('先不练：脖子', STOP);
    for (const p of ['/api/gym/next', '/api/body']) s.broken.add(p);
    await push();
    await has('暂时读不到最新的', '.gy-stale');
    await has('身体数据', '.gy-stale');
    await has('脖子疼还没存上', HERO);
    await has(title, HERO);
    assert.equal(await there('开练', HERO), false, scene);
  }
});
