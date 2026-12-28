// 健身页：练着练着过了零点，教练（或别的设备）叫停要马上停；断线、回包缺字段不许把已经停的放开。假后台在 gym_coach_fake.mjs，全是编的数据。
import assert from 'node:assert/strict';
import { scene as makeScene } from './gym_coach_fake.mjs';
import { BOX, HERO, LOG, SHUT, TOAST, boot, clock, doSet, ev, has, hasNot, page, plus, press, s, sent, settled, still, tap, text, there, type, until, wait } from './gym_rig.mjs';

const it = boot('gym-night-ui-');
const NEXT = '/api/gym/next', RESET = '/api/gym/coach/reset';
const push = async () => { const n = s.asked.length; await ev(`void dispatchEvent(new CustomEvent('live',{detail:'gym'}))`); await settled(() => s.asked.slice(n).some(p => p.startsWith(NEXT)), '重读'); await wait(150); await still(); };
// 后台换成 name 那样。night：已经是第二天，轮到 d3，叫停的也是第二天
function turn(name, night) {
  const { next, talk } = makeScene(name);
  if (night) {
    const mode = next.coach?.mode || 'train';
    Object.assign(next, { day: plus(1), kind: 'd3', title: 'Jambes' });
    next.week.days = makeScene('A').next.week.days.map(d => (d.day === plus(0) ? { ...d, state: 'done' } : d.day === plus(1) ? { ...d, kind: 'd3', mode, coached: mode !== 'train' } : d));
  }
  Object.assign(s, { next, talk, skew: night ? 1 : 0 });
}
const lifted = () => s.log.d2?.sets.lat_pulldown?.length || 0;
// 练着的先记两组；night 就再过零点
async function start(train, night) {
  await page('A', train ? { at: 'gym/train' } : {});
  if (night) await clock(0, 23, 50);
  if (train) { await doSet(); await doSet(); }
  if (night) { turn('A', true); await clock(1, 0, 5); await push(); }
}
const STATES = { 急性伤: ['acute', '先别练'], 休息: ['rest', '休息'], 有氧: ['cardio', '轻松有氧'], 正常: ['A', ''] };

for (const train of [true, false]) for (const night of [false, true]) for (const [name, [scene, word]] of Object.entries(STATES)) it(`${train ? '正在练' : '没在练'}，${night ? '过了零点' : '没过零点'}，${name}：在线、断线、回包缺字段，一格一格看`, async () => {
  const go = train ? '做完这组' : '开练', bad = [];
  await start(train, night);
  assert.ok(await there(go, HERO), `${name}：开始时能练`);
  turn(scene, night);
  const stop = scene !== 'A';
  const look = async (net, on) => {
    const t = await text(HERO), can = await there(go, HERO);
    if (can !== on) bad.push(`${name}×${net}：${can ? '还能练' : '不能练了'}`);
    if (stop && !t.includes(word)) bad.push(`${name}×${net}：没写「${word}」：${t.replace(/\s+/g, ' ').slice(0, 60)}`);
    if (train && stop && !(t.includes('已记的 2 组都留着') && await there('结束训练', HERO))) bad.push(`${name}×${net}：记的组或结束没了`);
    if (train && lifted() !== 2) bad.push(`${name}×${net}：后台剩 ${lifted()} 组`);
  };
  await push();
  await look('在线', !stop);
  s.broken.add(NEXT);
  await push();
  await look('断线', !stop);
  s.broken.clear();
  const { coach, pains, ...rest } = s.next, day = { ...rest, pairs: makeScene('A').next.pairs };
  for (const [what, o] of Object.entries({ 教练那块是空的: { ...day, pains: [], coach: null }, 哪里疼是空的: { ...day, pains: null }, 没见过的状态: { ...day, pains: [], coach: { mode: 'x' } } })) {
    s.odd = { [NEXT]: o };
    await push();
    await look(what, false); // 看不懂能不能练：已经停的不放开，没停的也先不给练
  }
  s.odd = null;
  await push();
  await look('又连上', !stop);
  assert.deepEqual(bad, []);
});

it('没在练，过了零点还没读到新的：昨天那节不给练，也不留在主卡上；读到了就好', async () => {
  await page('A');
  const was = (await text(HERO + ' h2')).trim();
  assert.ok(was && await there('开练', HERO));
  s.broken.add(NEXT);
  await clock(1, 0, 5);
  await push();
  assert.equal(await there('开练'), false, '昨天的不给练');
  assert.ok(!(await text(HERO)).includes(was), '昨天那节不留着');
  s.broken.clear();
  turn('A', true);
  await push();
  assert.ok(await there('开练', HERO));
});

it('过了零点停下以后：能结束，组算开练那天；急性伤要先答「好了」才接着练', async () => {
  for (const scene of ['acute', 'rest', 'cardio']) {
    await start(true, true);
    turn(scene, true);
    await push();
    if (scene === 'acute') await tap('结束训练', HERO); else { await tap('结束训练', HERO); await tap('结束训练', BOX); }
    await settled(() => s.log.d2?.finished, `${scene}：结束了`);
    assert.deepEqual([...new Set(sent(LOG).map(b => b.day))], [plus(0)], `${scene}：都算开练那天`);
    assert.equal(lifted(), 2);
    await until(`!document.querySelector('.gp.training')`, '离开训练');
    assert.equal(await there('开练', HERO), false, `${scene}：结束以后也不叫他练`);
  }
  await start(true, true);
  turn('acute', true);
  await push();
  await tap('急性伤好了', HERO);
  await has('真的好了', BOX);
  assert.doesNotMatch(await text(BOX), /今天的训练/, '过了零点「今天」就不是练的那天');
  assert.equal(sent('/api/gym/coach/heal').length, 0, '还没答就不恢复');
  await tap('还没好', BOX);
  await until(SHUT);
  await has('停下，先别练', HERO);
  await tap('急性伤好了', HERO);
  await tap('好了，恢复', BOX);
  await settled(() => sent('/api/gym/coach/heal').length === 1, '恢复');
  turn('A', true);
  await push();
  await has('第 3 组', HERO);
  await doSet();
  assert.deepEqual([...new Set(sent(LOG).map(b => b.day))], [plus(0)]);
});

it('过了零点自己跟教练说受伤了：回来就停，记过的组都在', async () => {
  await start(true, true);
  s.reply = () => { turn('acute', true); const m = s.talk.messages.at(-1); return { status: m.card?.status || 'changed', text: '', card: m.card }; };
  await tap('跟教练说');
  await until(`document.querySelector('${BOX} textarea')`);
  await ev(`document.querySelector('${BOX} textarea').focus()`);
  await type('刚才肩膀咔的一声，抬不起来');
  await press('Enter');
  await has('停下，先别练', HERO);
  assert.equal(await there('做完这组'), false);
  await has('已记的 2 组都留着', HERO);
  assert.equal(lifted(), 2);
});

it('过了零点教练叫休息，还想练：只退新的这一天，退掉了才说，接着原来那一节', async () => {
  await start(true, true);
  turn('rest', true);
  await push();
  s.hold = new Promise(ok => { s.letGo = ok; });
  await tap('还想练', HERO);
  await settled(() => sent(RESET).length === 1, '去退');
  await wait(200);
  assert.doesNotMatch(await text(TOAST), /回到原计划|接着练/, '结果没回来先不说');
  s.letGo();
  s.hold = null;
  await has('回到原计划，接着练', TOAST);
  assert.deepEqual(sent(RESET), [{ day: plus(1), kind: 'd3' }]);
  await has('第 3 组', HERO);
  await doSet();
  assert.deepEqual([...new Set(sent(LOG).map(b => b.day))], [plus(0)]);
});

it('零点前就说好明天休息：过了零点不打断正在练的这一节', async () => {
  await page('A', { at: 'gym/train', tweak: x => { const d = x.next.week.days.find(w => w.day === plus(1)); if (d) Object.assign(d, { mode: 'rest', coached: true }); else x.next.week.days.push({ day: plus(1), kind: 'd3', state: 'planned', coached: true, mode: 'rest', minutes: null }); } });
  await clock(0, 23, 50);
  await doSet();
  turn('rest', true);
  await clock(1, 0, 5);
  await push();
  assert.ok(await there('做完这组', HERO));
  turn('acute', true); // 急性伤不管哪天说的都停
  await push();
  assert.equal(await there('做完这组'), false);
  await hasNot('做完这组', HERO);
});

// 周日：周历只到今天，下周一不在里面。周日练完跟教练说「明天歇一天」，后来又加练一节，练过了零点
const lateTalk = (when, mode = 'rest') => { const { talk } = makeScene('rest'), said = talk.messages.at(-1); Object.assign(said, { at: when }); Object.assign(said.card, { day: plus(1), mode }); return talk; };
for (const [name, said, go] of [['零点前就说好周一休息：不打断正在练的这一节', () => lateTalk(`${plus(0)}T20:10:00`), true], ['零点前说的是有氧、零点后改成休息：要停', () => lateTalk(`${plus(0)}T20:10:00`, 'cardio'), false], ['零点后才说周一休息：要停', () => lateTalk(`${plus(1)}T00:03:00`), false], ['教练的话没读到：说不准，先停', () => null, false]]) it(`周日练过零点，${name}`, async () => {
  const talk = said();
  await page('A', { at: 'gym/train', tweak: x => { x.next.week.days = x.next.week.days.filter(d => d.day <= plus(0)); if (talk?.messages.at(-1).at < plus(1)) x.talk = talk; if (!talk) x.broken.add('/api/gym/coach'); } });
  await clock(0, 23, 50);
  await doSet();
  turn('rest', true);
  if (talk) s.talk = talk;
  await clock(1, 0, 5);
  for (const k of ['第一次读到', '教练的话也到了再读一次']) {
    await push();
    assert.equal(await there('做完这组', HERO), go, k);
  }
  if (!go) await has('休息', HERO);
});
