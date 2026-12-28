// 法语页返工 1：接话台认不认得回音是哪一句、麦和朗读停了界面跟不跟、没数据的周、缺一半的改法。标题里的 P 号是独立复审的探针
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { sleep } from '../tools/browser_helper.mjs';
import { createSession, evalJs, waitFor, openPage, clickBtn, clickSelector, typeInto, pressKey, setFault, callsOf, failText, size, srv } from './french_rig.mjs';

let s, cdp;
before(async () => { s = await createSession('french-rework1-'); cdp = s.cdp; });
after(async () => { await s?.close(); });
beforeEach(() => s.resetErrors());

const ev = x => evalJs(cdp, x);
const until = (x, label, timeout = 6000) => waitFor(cdp, x, { label, timeout });
const click = (l, scope) => clickBtn(cdp, l, scope);
const set = (k, v) => ev(`void (window.${k} = ${JSON.stringify(v)})`);
const HOME = `!!document.querySelector('.fr-hero-go') && !document.querySelector('[data-stage]')`;
const REACT = `document.querySelector('[data-stage="react"]')`;
const step = () => ev(`${REACT}?.dataset.step`);
const isStep = x => until(`${REACT}?.dataset.step === '${x}'`, `到 ${x}`);
const ctr = () => ev(`document.querySelector('.fr-st-ctr')?.textContent || ''`);
const box = () => ev(`document.querySelector('[data-stage] textarea')?.value`);
const TA = '[data-stage="react"] textarea';
const start = async () => { await click('开始接话'); await until(`!!${REACT}`, '接话台'); };
const write = async t => { await typeInto(cdp, TA, t); await click('直接看对照'); await isStep('compare'); };
const done = async () => (await callsOf(cdp, 'postReactionDone')).map(a => [a.id, a.said]);
const exit = async () => { await click('退出'); await until(HOME, '回首页'); };
const blurToStage = () => ev(`void (document.activeElement?.blur(), document.querySelector('[data-stage]').focus())`);
const buttons = () => ev(`[...document.querySelectorAll('[data-stage] button')].filter(b => b.checkVisibility()).map(b => b.textContent.trim())`);

// ===== 接话：回音只动交的那一句（1、2、3、4） =====
test('P1 交着上一句又换到下一句、打了字：回音来了不推着走，也不清字', async () => {
  await openPage(cdp, 'empty'); await start();
  await write('reponse une');
  await setFault(cdp, { postReactionDone: 'hold' });
  await click('下一句'); await click('换一张');
  assert.match(await ctr(), /第 2 句/);
  await typeInto(cdp, TA, 'je tape');
  await setFault(cdp, {});
  await until(`window.__calls.filter(c => c.k === 'getPacks').length >= 2`, '记上后重取'); await sleep(300);
  assert.match(await ctr(), /第 2 句/, '还在自己换到的那句');
  assert.equal(await box(), 'je tape', '正在打的字还在');
  assert.deepEqual(await done(), [['gym-r1', 'reponse une']]);
  s.assertNoErrors();
});

test('P1c 换到另一句、说了一样的话也在看对照：上一句的回音不推走这一句', async () => {
  await openPage(cdp, 'empty'); await start();
  await write('oui'); await setFault(cdp, { postReactionDone: 'hold' });
  await click('下一句'); await click('换一张'); await write('oui');
  await setFault(cdp, {});
  await until(`window.__calls.filter(c => c.k === 'getPacks').length >= 2`, '记上后重取'); await sleep(300);
  assert.match(await ctr(), /第 2 句/); assert.equal(await step(), 'compare');
  s.assertNoErrors();
});

test('P1d 同一句交出去后改了话又看对照：旧话的回音不推走', async () => {
  await openPage(cdp, 'empty'); await start();
  await write('oui'); await setFault(cdp, { postReactionDone: 'hold' });
  await click('下一句'); await click('听', '.fr-stepper'); await write('oui, encore deux');
  await setFault(cdp, {});
  await until(`window.__calls.filter(c => c.k === 'getPacks').length >= 2`, '记上后重取'); await sleep(300);
  assert.match(await ctr(), /第 1 句/); assert.equal(await step(), 'compare');
  s.assertNoErrors();
});

test('P1b 光标在打字：回音来了焦点和光标都不动', async () => {
  await openPage(cdp, 'empty'); await start();
  await write('une'); await setFault(cdp, { postReactionDone: 'hold' });
  await click('下一句'); await click('换一张'); await typeInto(cdp, TA, 'abcdef');
  await ev(`document.querySelector('[data-stage] textarea').setSelectionRange(3, 3)`);
  await setFault(cdp, {});
  await until(`window.__calls.filter(c => c.k === 'getPacks').length >= 2`, '重取'); await sleep(300);
  assert.deepEqual(await ev(`(() => { const e = document.activeElement; return [e.tagName, e.selectionStart]; })()`), ['TEXTAREA', 3]);
});

test('P2 交的那句没成：提示写着那一句，再试一次交的还是那句和那句话', async () => {
  await openPage(cdp, 'empty'); await start();
  const first = await ev(`document.querySelector('.fr-st-bigfr').textContent.replace(/[«»]/g, '').trim()`);
  await write('reponse une');
  await setFault(cdp, { postReactionDone: 'hold' });
  await click('下一句'); await click('换一张');
  await setFault(cdp, { postReactionDone: '500' });
  await until(`[...document.querySelectorAll('[data-stage] [role="alert"]')].some(e => e.checkVisibility() && e.textContent.includes('再试一次'))`, '写没记上');
  assert.ok((await failText(cdp)).replace(/\s/g, '').includes(first.replace(/\s/g, '').slice(0, 12)), `要说是哪句：${await failText(cdp)}`);
  await setFault(cdp, {});
  await click('再试一次');
  await until(`window.__calls.filter(c => c.k === 'postReactionDone').length === 2`, '重交'); await sleep(300);
  assert.deepEqual(await done(), [['gym-r1', 'reponse une'], ['gym-r1', 'reponse une']]);
  assert.equal(await failText(cdp), '', '补上了提示收起');
  assert.match(await ctr(), /第 2 句/, '补交成了也不把人推走');
});

test('P2b 就在那句上没成：再试一次成了照常往下走', async () => {
  await openPage(cdp, 'empty'); await start(); await write('une');
  await setFault(cdp, { postReactionDone: '500' });
  await click('下一句');
  await until(`document.querySelector('[data-stage]').textContent.includes('这句没记上')`, '没记上');
  assert.equal(await step(), 'compare');
  await setFault(cdp, {});
  await click('再试一次'); await isStep('listen');
  assert.match(await ctr(), /第 2 句/);
});

test('P13 没回音就退出再进：不给同一句再交的机会，回音来了只记一次', async () => {
  await openPage(cdp, 'empty'); await start(); await write('une');
  await setFault(cdp, { postReactionDone: 'hold' });
  await click('下一句'); await click('正在记'); // 连点也不多交
  await exit();
  await start();
  assert.match(await ctr(), /第 2 句/, '重进从还没交的那句开始');
  await click('换一张'); await click('换一张'); // 转回交着的那句
  assert.match(await ctr(), /第 1 句/);
  await write('encore'); await click('正在记'); await sleep(200);
  assert.deepEqual(await done(), [['gym-r1', 'une']]);
  await setFault(cdp, {});
  await until(`${REACT}.textContent.includes('下一句')`, '回音来了能接着走');
  assert.equal(await step(), 'compare', '人在看自己新写的，不推走');
  assert.deepEqual(await done(), [['gym-r1', 'une']]);
  s.assertNoErrors();
});

test('正按着「下一句」时纠偏结果到了：这一下不白点', async () => {
  await openPage(cdp, 'empty'); await start();
  await setFault(cdp, { postReactionCoach: 'hold' }); await write('une');
  const [x, y] = await ev(`(() => { const r = document.querySelector('[data-focus-id="react-next"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  const mouse = type => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  await mouse('mousePressed'); await setFault(cdp, {}); await sleep(400); await mouse('mouseReleased');
  await until(`window.__calls.some(c => c.k === 'postReactionDone')`, '交了');
  await until(`document.querySelector('.fr-st-ctr').textContent.includes('第 2 句')`, '往下走');
  s.assertNoErrors();
});

test('P5 完成页照实写：跳过、没存上、接上各写各的，圈里只数真接过的', async () => {
  await openPage(cdp, 'empty'); await start();
  await click('换一张');
  await write('deux'); await setFault(cdp, { postReactionDone: 'hold' }); await click('下一句');
  await setFault(cdp, {}); await isStep('listen');
  await write('trois'); await click('完成本组'); await isStep('done');
  await sleep(200);
  const fin = () => ev(`({ rows: [...document.querySelectorAll('.fr-fin-rows li > b')].map(b => b.textContent), num: document.querySelector('.fr-fin-side').textContent, title: document.querySelector('.fr-fin-main h3').textContent })`);
  const f = await fin();
  assert.equal(f.rows[0], '跳过了');
  assert.ok(f.rows.slice(1).every(t => ['接上了', '用上了', '没用上'].includes(t)), f.rows.join());
  assert.match(f.num, /2\s*句接上/);
  assert.match(f.num, /跳过 1 句/);
  assert.notEqual(f.title, '本组接话已完成');
  assert.deepEqual((await done()).map(x => x[0]), ['gym-r2', 'gym-r3']);
});

test('P5b 没存上的写没存上，补交成了当场改成接上', async () => {
  await openPage(cdp, 'empty'); await start();
  await write('une'); await setFault(cdp, { postReactionDone: '500' }); await click('下一句');
  await until(`document.querySelector('[data-stage]').textContent.includes('这句没记上')`, '没记上');
  await click('换一张'); await click('换一张');
  await setFault(cdp, {});
  await write('trois'); await click('完成本组'); await isStep('done');
  const rows = () => ev(`[...document.querySelectorAll('.fr-fin-rows li > b')].map(b => b.textContent)`);
  assert.deepEqual((await rows()).slice(0, 2), ['没存上', '跳过了']);
  await click('再试一次');
  await until(`!document.querySelector('.fr-fin-rows').textContent.includes('没存上')`, '补上');
  assert.match(await ev(`document.querySelector('.fr-fin-side').textContent`), /2\s*句接上/);
});

test('P6 同一句、同样的话只问一次纠偏；改了话才重问；没成的能再问', async () => {
  await openPage(cdp, 'empty'); await start(); await write('une');
  const n = async () => (await callsOf(cdp, 'postReactionCoach')).length;
  await until(`!document.querySelector('.fr-res-grid').getAttribute('aria-busy')`, '纠偏出来');
  for (let i = 0; i < 2; i++) { await click('听', '.fr-stepper'); await isStep('listen'); await click('对照', '.fr-stepper'); await isStep('compare'); }
  assert.equal(await n(), 1);
  await click('听', '.fr-stepper');
  await setFault(cdp, { postReactionCoach: 'hold' });
  await write('deux');
  for (let i = 0; i < 2; i++) { await click('听', '.fr-stepper'); await click('对照', '.fr-stepper'); }
  assert.equal(await n(), 2, '还没回来时来回点也不多问');
  await setFault(cdp, { postReactionCoach: '500' });
  await until(`${REACT}.textContent.includes('纠偏没出来')`, '写没出来');
  await setFault(cdp, {});
  await click('再试一次');
  await until(`${REACT}.querySelector('[data-role="native-example"]')`, '补出来');
  assert.equal(await n(), 3);
});

// ===== 只看范例（9） =====
for (const [w, h] of [[1440, 900], [390, 844]]) {
  test(`P3 没说没写直接看对照 ${w}：只给范例，不评不交不算接过`, async () => {
    await openPage(cdp, 'empty', w, h); await start();
    await click('直接看对照'); await isStep('compare');
    const t = await ev(`${REACT}.innerText`);
    assert.match(t, /地道接法/);
    assert.match(t, /不算接过/);
    assert.doesNotMatch(t, /你说的|匹配度|正在看你的发音/);
    await click('下一句'); await isStep('listen');
    assert.match(await ev(`${REACT}.textContent`), /第 2 句/);
    assert.deepEqual(await done(), []);
    assert.equal((await callsOf(cdp, 'postReactionCoach')).length, 0);
    s.assertNoErrors();
  });
}

// ===== 麦、朗读、录音（5、6、7、8、13） =====
for (const label of ['慢速读', '听原句']) {
  test(`P4 正在听他说时点「${label}」：麦停了，界面当场退回，不再写收音中`, async () => {
    await openPage(cdp); await start(); await set('__mic', 'manual');
    await click('开始说'); await isStep('speak'); await until('window.__rec?.on', '麦开着');
    await ev(`window.__hear('je suis')`);
    await click(label); await sleep(150);
    assert.equal(await ev('window.__rec.on'), false);
    assert.equal(await step(), 'listen');
    assert.ok(!(await buttons()).includes('说完了 看对照'));
    assert.doesNotMatch(await ev(`${REACT}.innerText`), /收音中/);
    assert.equal(await box(), 'je suis', '说过的字留着');
  });
}

test('念到一半换步骤：朗读停，「正在读原句」也收起', async () => {
  await openPage(cdp); await start(); await set('__speakMs', 5000);
  await click('听原句');
  const badge = `document.querySelector('[data-role="audio-badge"]').textContent`;
  await until(`${badge} === '正在读原句'`, '在读');
  await click('直接看对照'); await isStep('compare');
  assert.equal(await ev('speechSynthesis.speaking'), false);
  assert.notEqual(await ev(badge), '正在读原句');
});

test('P7 跟读按 V 是开始和停止：念过的字不丢，核对出结果', async () => {
  await openPage(cdp, 'cards-idle'); await blurToStage();
  await pressKey(cdp, ' '); await set('__mic', 'manual');
  await pressKey(cdp, 'v');
  await until(`!!document.querySelector('[data-role="shadow-said"]')`, '跟读');
  await click('开始念'); await until('window.__rec?.on', '麦开着');
  await ev(`window.__hear('bonjour a tous')`);
  await blurToStage(); await pressKey(cdp, 'v'); await sleep(150);
  assert.equal(await ev('window.__rec.on'), false, 'V 停');
  assert.equal(await ev(`document.querySelector('[data-role="shadow-said"]').value`), 'bonjour a tous');
  await blurToStage(); await pressKey(cdp, 'v'); await until('window.__rec.on', 'V 又开始');
  assert.ok((await buttons()).includes('念完了'));
  await ev(`window.__hear('bonjour')`);
  await click('核对跟读');
  await until(`document.querySelector('[data-stage]').textContent.includes('你跟读的')`, '核对出来');
  assert.equal(await ev('window.__rec.on'), false);
});

test('P9 连麦倒计时里又开口：重新数，半句不发出去', async () => {
  await openPage(cdp, 'chat-active'); await set('__mic', 'manual'); await set('__speakMs', 100);
  await click('真实连麦');
  await until('window.__rec?.on', '麦开着', 9000);
  const n = (await callsOf(cdp, 'postChatTurn')).length;
  await ev(`window.__hear('je voudrais')`);
  await sleep(2500);
  await ev(`void window.__rec.onspeechstart()`); await sleep(1500);
  assert.equal((await callsOf(cdp, 'postChatTurn')).length, n, '还在说，不许发');
  await ev(`window.__hear('je voudrais un café')`);
  await until(`window.__calls.filter(c => c.k === 'postChatTurn').length === ${n + 1}`, '停够了才发', 9000);
  assert.match((await callsOf(cdp, 'postChatTurn')).at(-1).user_text, /un café/);
});

test('P11 手机弹层里点了听，关弹层朗读就停', async () => {
  await openPage(cdp, 'practice-compare', 390, 844); await set('__speakMs', 5000);
  await click('改法和范例'); await until(`!!document.querySelector('dialog[open]')`, '弹层');
  await click('听', 'dialog[open]');
  assert.equal(await ev('speechSynthesis.speaking'), true);
  await pressKey(cdp, 'Escape'); await until(`!document.querySelector('dialog[open]')`, '关了');
  await sleep(100);
  assert.equal(await ev('speechSynthesis.speaking'), false);
});

test('P12 手机从「更多」录原声：页面上看得见「录好了」，点了就停', async () => {
  await openPage(cdp, 'practice-compare', 390, 844); await set('__memoOk', true);
  await click('更多'); await click('录原声', 'dialog[open]');
  await until(`[...document.querySelectorAll('[data-stage] button')].some(b => b.checkVisibility() && b.textContent.trim() === '录好了')`, '有停的钮');
  await click('录好了');
  await until(`![...document.querySelectorAll('[data-stage] button')].some(b => b.checkVisibility() && b.textContent.trim() === '录好了')`, '停了');
  s.assertNoErrors();
});

test('录原声时换句、换卡、离页：录音都停，不留在看不见的地方', async () => {
  const watch = `window.__recs = []; const M = window.MediaRecorder; window.MediaRecorder = class extends M { constructor(...a) { super(...a); __recs.push(this); } };`;
  const live = () => ev(`__recs.filter(r => r.state === 'recording').length`);
  const rec = async () => { await click('录原声'); await until(`__recs.some(r => r.state === 'recording')`, '在录'); };
  await openPage(cdp, 'practice-compare'); await set('__memoOk', true); await ev(`(() => { ${watch} })()`);
  await rec(); await click('听', '.fr-stepper'); assert.equal(await live(), 0, '换步骤');
  await openPage(cdp, 'cards-idle'); await set('__memoOk', true); await ev(`(() => { ${watch} })()`);
  await rec(); await click('换一张'); assert.equal(await live(), 0, '换卡');
  await rec(); await ev(`void (location.hash = '#/week')`); await until(`!document.querySelector('.pg-french')`, '离页');
  assert.equal(await live(), 0, '离页');
  s.assertNoErrors();
});

// ===== 键盘（14） =====
test('P8 回车也翻面；焦点在按钮、输入框上不抢；Ctrl+1/2/3 不打分', async () => {
  const flipped = () => ev(`document.querySelector('[data-stage="cards"]').dataset.phase === 'result'`);
  await openPage(cdp, 'cards-idle');
  await ev(`document.querySelector('[data-focus-id="card-later"]').focus()`);
  const front = `document.querySelector('.fr-st-bigfr').textContent`, was = await ev(front);
  await pressKey(cdp, 'Enter');
  assert.equal(await flipped(), false, '在按钮上按回车是按那个按钮');
  assert.notEqual(await ev(front), was);
  await clickSelector(cdp, '[data-stage="cards"] textarea'); await pressKey(cdp, 'Enter');
  assert.equal(await flipped(), false, '输入框里回车是换行');
  await blurToStage(); await pressKey(cdp, 'Enter');
  assert.equal(await flipped(), true);
  for (const k of ['1', '2', '3']) await pressKey(cdp, k, { ctrl: true });
  assert.equal((await callsOf(cdp, 'postCardGrade')).length, 0);
  await pressKey(cdp, '1'); await until(`window.__calls.some(c => c.k === 'postCardGrade')`, '光按数字照旧打分');
});

// ===== 只有一半的改法（15） =====
const HALF = [{ faux: 'vraiment', correct: '', pourquoi: 'a' }, { faux: 'je', correct: null, pourquoi: 'b' }, { faux: null, correct: 'tu', pourquoi: 'c' }, { pourquoi: 'd' }, null, { faux: 'fais', correct: 'pratique', pourquoi: '好的那条' }];
const half = (key, name) => { srv.patch[name] = r => ({ ...r, [key]: HALF }); };
const SAY = 'je fais vraiment du sport';
const okHalf = async where => {
  const t = await ev(`document.querySelector('[data-stage]').innerText`);
  assert.match(t, /好的那条/, `${where}：完整的那条照出`);
  assert.equal(await ev(`[...document.querySelectorAll('[data-stage] .fr-line-n')].filter(e => /^[abcd]$/.test(e.textContent)).length`), 0, `${where}：缺一半的跳过`);
  s.assertNoErrors(where);
};
test('P16 改法缺一半（空串、null、缺字段）：接话、语岛、今日一说都不崩，只跳过那条', async () => {
  await openPage(cdp, 'empty'); half('fautes', 'postReactionCoach'); await start(); await write(SAY);
  await until(`${REACT}.textContent.includes('好的那条')`, '接话出结果'); await okHalf('接话');
  await openPage(cdp, 'speak-idle'); half('fautes', 'postSpeak');
  await typeInto(cdp, '[data-stage] textarea', SAY); await click('立刻纠正');
  await until(`document.querySelector('[data-stage]').dataset.phase === 'result'`, '今日一说出结果'); await okHalf('今日一说');
  await openPage(cdp, 'island-idle'); half('fautes', 'postIsland');
  await typeInto(cdp, '[data-stage] textarea', SAY); await click('生成朋友回应');
  await until(`document.querySelector('[data-stage]').dataset.phase === 'result'`, '语岛出结果'); await okHalf('语岛');
});

// ===== 首页的数（10、11、12） =====
const reopen = async patch => { Object.assign(srv.patch, patch); await ev(`void (location.hash = '#/week')`); await until(`!document.querySelector('.pg-french')`, '离开'); await ev(`void (location.hash = '#/french')`); await until(HOME, '回来'); };
const tauxOf = list => t => ({ ...t, progress: { ...t.progress, rate: t.progress.rate.slice(-list.length).map((r, i) => ({ ...r, taux: list[i] })) } });
const focusOf = pairs => t => ({ ...t, focus: t.focus.map((f, i) => (pairs[i] ? { ...f, week: pairs[i][0], prev: pairs[i][1] } : f)) });

test('S2 错误率有缺周：线断开、画斜纹、写几周没数据；末周没数据不标本周', async () => {
  await openPage(cdp); await reopen({ getToday: tauxOf([9, null, null, 5, 4, null]) });
  const r = await ev(`(() => { const c = document.querySelector('.fr-rate-card'); return { t: c.innerText, gaps: c.querySelectorAll('[data-gap-week]').length, d: [...c.querySelectorAll('path.line')].map(p => p.getAttribute('d')), dots: c.querySelectorAll('path.dot').length, aria: c.querySelector('[role="img"]').getAttribute('aria-label') }; })()`);
  assert.equal(r.gaps, 3);
  assert.equal(r.d.length, 1, '只有相邻的两周连线');
  assert.match(r.d[0], /^M60 /); assert.match(r.d[0], / 80 [\d.]+$/);
  assert.equal(r.dots, 1, '孤零零那周画一个点');
  assert.match(r.t, /3 周没数据/);
  assert.doesNotMatch(r.t, /本周|比上周|比上次/);
  assert.match(r.t, /\d+\/\d+ 那周/);
  // 日期正对着那一周：第 4 个日期对第 4 周的点
  const off = await ev(`(() => { const a = document.querySelector('.fr-sp-area').getBoundingClientRect(); return [...document.querySelectorAll('.fr-rate-axis span')].map((e, k) => { const b = e.getBoundingClientRect(); return Math.abs((b.left + b.right) / 2 - (a.left + a.width * [0, .6, 1][k])); }); })()`);
  assert.equal(off.length, 3); assert.ok(off.every(x => x < 1.5), `日期偏了 ${off}`);
  assert.equal(r.aria, '最近 6 周每 100 词错几个：9、没数据、没数据、5、4、没数据');
  await reopen({ getToday: tauxOf([9, 8, 7, 6, 5, 4]) });
  const full = await ev(`(() => { const c = document.querySelector('.fr-rate-card'); return { t: c.innerText, gaps: c.querySelectorAll('[data-gap-week]').length }; })()`);
  assert.equal(full.gaps, 0); assert.match(full.t, /本周/); assert.match(full.t, /比上周少 1/); assert.doesNotMatch(full.t, /没数据/);
  await reopen({ getToday: tauxOf([null, null, 6, null, null, null]) });
  assert.match(await ev(`document.querySelector('.fr-rate-card').innerText`), /5 周没数据/);
  s.assertNoErrors();
});

for (const [w, h] of [[1440, 900], [1280, 720], [1024, 768], [390, 844], [375, 667]]) {
  test(`S2 常错 ${w}×${h}：0 次不画点，上周几次看得见，31 次不切字不掉行`, async () => {
    await openPage(cdp, '', w, h); await reopen({ getToday: focusOf([[0, 7], [31, 2]]) });
    if (!(await ev(`document.querySelector('.fr-fitem').checkVisibility()`))) { await click(w <= 820 ? '进展' : '本周进展'); await until(`document.querySelector('.fr-fitem').checkVisibility()`, '进展页签'); }
    const r = await ev(`[...document.querySelectorAll('.fr-fitem')].slice(0, 2).map(li => { const s = li.querySelector('small'), b = s.getBoundingClientRect(), c = li.closest('.k-card').getBoundingClientRect(); return { dots: li.querySelectorAll('[data-focus-dot]').length, t: s.textContent, lines: s.getClientRects().length, tall: b.height, inside: b.left >= c.left && b.right <= c.right && b.bottom <= c.bottom && b.width > 0, cut: s.scrollWidth > s.clientWidth + 1 && getComputedStyle(s).display !== 'inline' }; })`);
    assert.deepEqual(r.map(x => x.dots), [0, 31]);
    assert.deepEqual(r.map(x => x.t), ['0 次，上周 7 次', '31 次，上周 2 次']);
    for (const x of r) { assert.ok(x.inside && !x.cut && x.tall < 24, JSON.stringify(x)); }
    s.assertNoErrors();
  });
}

test('新旧对数：有卡没练时周环左半不亮；接过一句才亮', async () => {
  const left = () => ev(`document.querySelector('[data-day-split="today"]').dataset.left`);
  await openPage(cdp);
  const quiet = p => ({ ...p, today: { ...p.today, reactions_done: 0, chat_turns: 0, islands_done: 0 } });
  await reopen({ getToday: t => ({ ...t, done: 1 }), getPacks: quiet }); assert.equal(await left(), '0', '还剩着卡，不算');
  await reopen({ getToday: t => ({ ...t, done: 1, cards: [] }), getPacks: quiet }); assert.equal(await left(), '1', '卡都练完了算');
  await reopen({ getToday: t => ({ ...t, done: 0 }), getPacks: p => ({ ...quiet(p), today: { ...quiet(p).today, reactions_done: 1 } }) }); assert.equal(await left(), '1', '接过一句算');
});

// ===== 小处 =====
test('S3b 断着网过了半夜：首页写清是哪天的数，连上就收起', async () => {
  await openPage(cdp, '', 1440, 900, { inject: 'window.__fast = true;' }); await until(HOME, '首页');
  const d = await ev(`(() => { const d = new Date(); return (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日'; })()`);
  await setFault(cdp, { getToday: 'throw', getPacks: 'throw' }); await set('__shift', 24 * 3600e3);
  await until(`document.querySelector('.pg-french').innerText.includes('${d}的数')`, '写哪天的数');
  assert.match(await failText(cdp), /今天的还没读到/);
  await setFault(cdp, {});
  await until(`!document.querySelector('.pg-french').innerText.includes('${d}的数')`, '读上就收起');
  s.assertNoErrors();
});

test('没装法语声音：用系统默认声音念，语言是 fr-FR', async () => {
  await openPage(cdp, '', 1440, 900, { inject: 'addEventListener("DOMContentLoaded", () => window.__noVoice?.())' });
  await until(`document.querySelector('.pg-french').textContent.includes('没有法语语音')`, '页头写着', 8000);
  await ev(`void delete document.documentElement.dataset.testMode`);
  await click('听原句');
  await until('window.__spoken.length > 0', '念了');
  assert.equal(await ev('window.__spoken.at(-1).lang'), 'fr-FR');
});

// ===== 上线后小修 =====
const settled = async () => { await setFault(cdp, {}); await until(`window.__calls.filter(c => c.k === 'getPacks').length >= 2`, '记上后重取'); await sleep(300); };
test('单3-1 交出去后回「听」又回对照再点「下一句」：同一句同样的话只交一次', async () => {
  await openPage(cdp, 'empty'); await start(); await write('une');
  await setFault(cdp, { postReactionDone: 'hold' });
  await click('下一句'); await click('听', '.fr-stepper'); await settled();
  await click('对照', '.fr-stepper'); await isStep('compare'); await click('下一句'); await isStep('listen');
  assert.match(await ctr(), /第 2 句/);
  assert.deepEqual(await done(), [['gym-r1', 'une']]);
  s.assertNoErrors();
});

test('单3-2 语岛等回应时：主题点不动、字改不了，看得出来', async () => {
  await openPage(cdp, ''); await click('=今日语岛').catch(async () => click('今日语岛')); await click('讲今日故事');
  const ISL = '[data-stage="island"]', T = `${ISL} textarea`;
  await until(`!!document.querySelector('${T}')`, '语岛台');
  await typeInto(cdp, T, 'mon histoire');
  await setFault(cdp, { postIsland: 'hold' }); await click('生成朋友回应');
  await until(`document.querySelector('${ISL}').getAttribute('aria-busy') === 'true'`, '等回应');
  const look = () => ev(`(() => { const st = document.querySelector('${ISL}'), pills = [...st.querySelectorAll('.fr-st-packs button')]; return { pills: pills.length, off: pills.filter(b => b.disabled).length, more: st.querySelector('[data-focus-id="isl-more"]').disabled, readOnly: st.querySelector('textarea').readOnly, dim: Number(getComputedStyle(pills.at(-1)).opacity) < 1 }; })()`);
  const b = await look();
  assert.ok(b.pills > 1);
  assert.deepEqual(b, { pills: b.pills, off: b.pills, more: true, readOnly: true, dim: true });
  await setFault(cdp, {});
  await until(`document.querySelector('${ISL}').dataset.phase === 'result'`, '回应到了');
  assert.equal(await ev(`[...document.querySelectorAll('${ISL} .fr-st-packs button')].filter(b => b.disabled).length`), 0, '回应到了能换主题');
  s.assertNoErrors();
});

test('单3-3 「再刷一遍」里没存上的那句：圈和圆点不算接过', async () => {
  await openPage(cdp, 'empty'); await start();
  const total = Number((await ctr()).match(/共 (\d+) 句/)[1]);
  const finish = async write1 => {
    for (let i = 1; i <= total; i++) {
      await write1(i);
      const n = (await done()).length;
      await click(i < total ? '下一句' : '完成本组');
      if (i < total) await isStep('listen'); else await isStep('done');
      await until(`window.__calls.filter(c => c.k === 'postReactionDone').length >= ${n}`, '交了'); await sleep(200);
    }
  };
  await finish(i => write(`premier ${i}`));
  await click('再刷一遍'); await isStep('listen');
  await write('encore'); await setFault(cdp, { postReactionDone: '500' }); await click('下一句');
  await until(`${REACT}.textContent.includes('这句没记上')`, '没记上');
  await setFault(cdp, {});
  await click('换一张');
  for (let i = 2; i <= total; i++) { await click('直接看对照'); await isStep('compare'); await click(i < total ? '下一句' : '完成本组'); await isStep(i < total ? 'listen' : 'done'); }
  const fin = () => ev(`({ num: document.querySelector('.fr-fin-side').textContent.match(/\\d+/)[0] * 1, title: document.querySelector('.fr-fin-main h3').textContent, head: document.querySelector('.fr-st-head h2').textContent, text: document.querySelector('[data-stage]').textContent })`);
  const a = await fin();
  assert.equal(a.num, total - 1, '没存上的不进圈');
  assert.equal(a.title, '这一组过完了'); assert.equal(a.head, '5 秒接话');
  assert.ok(a.text.includes('没存上 1 句'), a.text);
  await click('再试一次');
  await until(`document.querySelector('.fr-fin-main h3').textContent === '本组接话已完成'`, '补上后算数');
  assert.equal((await fin()).num, total);
});

test('单3-4a 接话记上了但回音丢了：重取发现记上了，不报失败、照常往下走', async () => {
  await openPage(cdp, 'empty'); await start(); await write('une');
  await setFault(cdp, { postReactionDone: 'lost' });
  await click('下一句'); await isStep('listen');
  assert.match(await ctr(), /第 2 句/);
  assert.equal(await failText(cdp), '');
  assert.deepEqual(await done(), [['gym-r1', 'une']]);
});

test('单3-4b 打分记上了但回音丢了：重取发现记上了，不报失败、不重交', async () => {
  await openPage(cdp, ''); await click('开口卡片');
  await until(`!!document.querySelector('[data-stage="cards"] .fr-st-bigfr')`, '卡片台');
  await click('翻面看答案');
  await setFault(cdp, { postCardGrade: 'lost' });
  const seen = (await callsOf(cdp, 'getPacks')).length;
  await pressKey(cdp, '3');
  await until(`window.__calls.filter(c => c.k === 'getPacks').length > ${seen}`, '重取'); await sleep(500);
  assert.equal(await failText(cdp), '');
  assert.equal((await callsOf(cdp, 'postCardGrade')).length, 1);
});

test('单3-5 鼠标点过空白后后台刷新：焦点不跳到「开始接话」', async () => {
  await openPage(cdp, ''); await click('健身房');
  await until(`document.activeElement?.dataset.focusId?.startsWith('pack-')`, '焦点在场景包上');
  const [x, y] = await ev(`(() => { const r = document.querySelector('.pg-french h1, #app h1').getBoundingClientRect(); return [r.right + 4, r.top + r.height / 2]; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  assert.equal(await ev(`document.activeElement === document.body`), true, '点空白后焦点在 body');
  const seen = (await callsOf(cdp, 'getPacks')).length;
  await ev(`void (window.__shift = 400000, document.dispatchEvent(new Event('visibilitychange')))`);
  await until(`window.__calls.filter(c => c.k === 'getPacks').length > ${seen}`, '后台重取'); await sleep(500);
  assert.equal(await ev(`document.activeElement === document.body`), true, await ev(`document.activeElement.outerHTML.slice(0, 120)`));
});

test('单3-6 点过「听」以后按 V 还是开口说', async () => {
  await openPage(cdp, ''); await click('开口卡片');
  await until(`!!document.querySelector('[data-stage="cards"] .fr-st-bigfr')`, '卡片台');
  await set('__mic', 'manual');
  await click('翻面看答案');
  await click('=听', '[data-stage="cards"]').catch(() => click('听', '[data-stage="cards"]'));
  assert.equal(await ev(`document.activeElement.tagName`), 'BUTTON');
  await pressKey(cdp, 'v');
  await until(`!!document.querySelector('[data-focus-id="shadow-mic"]')`, '跟读打开');
});

// openPage 会清掉改过的回包：先开页，再改，再重新载入
const reloadPatched = async (w, h) => {
  const patch = { ...srv.patch };
  await openPage(cdp, '', w, h); Object.assign(srv.patch, patch);
  await ev(`void (window.__stale = 1)`); await cdp.send('Page.reload'); await until(`!window.__stale && ${HOME}`, '重新载入');
};
test('单3-7 主卡第一行：出题规则和场景各占一行', async () => {
  srv.patch.getPacks = p => ({ ...p, packs: p.packs.map(k => (k.id === p.start_pack ? { ...k, desc: '按 1/3/7/14/30 天回来' } : k)), reactions: p.reactions.map(r => ({ ...r, ctx: '实验室里同学走过来' })) });
  await reloadPatched(1440, 900);
  assert.deepEqual(await ev(`[...document.querySelectorAll('.fr-hero .fr-hero-ctx')].map(e => e.textContent.replace(/\\d+ 句/, 'N 句'))`), ['按 1/3/7/14/30 天回来（N 句）', '实验室里同学走过来']);
});

test('单3-8 1280 宽：「每百词错几个」标题一行，让位的是右边的说明', async () => {
  srv.patch.getToday = t => ({ ...t, progress: { ...t.progress, rate: t.progress.rate.map((r, i) => ({ ...r, taux: [null, 14.2, null, 13.8, null, 12.6][i] })) } });
  await reloadPatched(1280, 800);
  const m = await ev(`(() => { const t = document.querySelector('.fr-rate-card h2'), n = t.nextElementSibling; return { h: t.getBoundingClientRect().height, cut: t.scrollWidth - t.clientWidth, noteCut: n.scrollWidth - n.clientWidth, note: n.textContent }; })()`);
  assert.match(m.note, /3 周没数据/);
  assert.deepEqual([m.h, m.cut, m.noteCut], [20, 0, 0], JSON.stringify(m));
});

// ===== 请求号：没记上再交同一件事，沿用原号 =====
const ids = async name => (await callsOf(cdp, name)).map(a => a.request_id);
const sameId = async name => {
  const [a, b, ...more] = await ids(name);
  assert.equal(more.length, 0); assert.ok(typeof a === 'string' && a.length >= 8 && a.length <= 64, `请求号：${a}`); assert.equal(b, a);
};
const failed = () => until(`[...document.querySelectorAll('[role="alert"]')].some(e => e.checkVisibility() && e.textContent.includes('再试一次'))`, '写没记上');
const sent = (name, n) => until(`window.__calls.filter(c => c.k === '${name}').length === ${n}`, `发出第 ${n} 次`);
const reactLost = async () => {
  await openPage(cdp, 'empty'); await start(); await write('une');
  await setFault(cdp, { postReactionDone: 'lost', getPacks: '500' });
  await click('下一句'); await failed(); await setFault(cdp, {});
};
const gradeLost = async () => {
  await openPage(cdp, ''); await click('开口卡片');
  await until(`!!document.querySelector('[data-stage="cards"] .fr-st-bigfr')`, '卡片台');
  await click('翻面看答案');
  await setFault(cdp, { postCardGrade: 'lost', getPacks: '500' });
  await pressKey(cdp, '3'); await failed(); await setFault(cdp, {});
};

test('单5-1 接话没记上，直接再点「下一句」：同一个号', async () => {
  await reactLost(); await click('下一句'); await sent('postReactionDone', 2); await sameId('postReactionDone');
});
test('单5-2 接话没记上，台上点「再试一次」：同一个号', async () => {
  await reactLost(); await click('再试一次'); await sent('postReactionDone', 2); await sameId('postReactionDone');
});
test('单5-3 打分没记上，再打一次分：同一个号', async () => {
  await gradeLost(); await pressKey(cdp, '3'); await sent('postCardGrade', 2); await sameId('postCardGrade');
});
test('单5-4 打分没记上，台上点「再试一次」：同一个号', async () => {
  await gradeLost(); await click('再试一次'); await sent('postCardGrade', 2); await sameId('postCardGrade');
});
test('单5-5 退回首页点「再试一次」：接话和打分都沿用原号', async () => {
  await reactLost(); await exit(); await click('再试一次'); await sent('postReactionDone', 2); await sameId('postReactionDone');
  await gradeLost(); await exit(); await click('再试一次'); await sent('postCardGrade', 2); await sameId('postCardGrade');
});
test('单5-6 内容改了就是新号', async () => {
  await reactLost(); await click('听', '.fr-stepper'); await write('deux'); await click('下一句'); await sent('postReactionDone', 2);
  const [a, b] = await ids('postReactionDone'); assert.ok(a && b); assert.notEqual(b, a);
  await gradeLost(); await pressKey(cdp, '2'); await sent('postCardGrade', 2);
  const [c, d] = await ids('postCardGrade'); assert.ok(c && d); assert.notEqual(d, c);
});

const overnight = () => set('__shift', 86400000);
const newId = async name => {
  const [a, b, ...more] = await ids(name);
  assert.equal(more.length, 0); assert.ok(typeof a === 'string' && typeof b === 'string', `请求号：${a} ${b}`); assert.notEqual(b, a);
};
test('单5-7 过了夜再练同一句、说同样的话：新号', async () => {
  await reactLost(); await overnight(); await click('下一句'); await sent('postReactionDone', 2); await newId('postReactionDone');
});
test('单5-8 过了夜同一张打同样的分：新号', async () => {
  await gradeLost(); await overnight(); await pressKey(cdp, '3'); await sent('postCardGrade', 2); await newId('postCardGrade');
});
test('单5-9 过了夜点「再试一次」：还是原号（两个台上和首页）', async () => {
  await reactLost(); await overnight(); await click('再试一次'); await sent('postReactionDone', 2); await sameId('postReactionDone');
  await gradeLost(); await overnight(); await click('再试一次'); await sent('postCardGrade', 2); await sameId('postCardGrade');
  await reactLost(); await overnight(); await exit(); await click('再试一次'); await sent('postReactionDone', 2); await sameId('postReactionDone');
  await gradeLost(); await overnight(); await exit(); await click('再试一次'); await sent('postCardGrade', 2); await sameId('postCardGrade');
});

// ===== 打分还在路上就退出再进：这条没记上走的是台上接手的那个 back =====
const reenterLost = async () => {
  await openPage(cdp, ''); await click('开口卡片');
  await until(`!!document.querySelector('[data-stage="cards"] .fr-st-bigfr')`, '卡片台');
  await click('翻面看答案');
  await setFault(cdp, { postCardGrade: 'hold' });
  await pressKey(cdp, '3'); await sent('postCardGrade', 1);
  await exit(); await click('开口卡片');
  await until(`!!document.querySelector('[data-stage="cards"]')`, '再进卡片台');
  await setFault(cdp, { postCardGrade: 'lost', getPacks: '500' });
  await failed(); await sleep(400); await setFault(cdp, {});
};
const retryOnce = async () => { await click('再试一次'); await sent('postCardGrade', 2); await sameId('postCardGrade'); };
test('单6-1 退出再进后在卡片里点「再试一次」：原号', async () => { await reenterLost(); await retryOnce(); });
test('单6-2 退出再进后回首页点「再试一次」：原号', async () => { await reenterLost(); await exit(); await retryOnce(); });
test('单6-3 退出再进后过了夜：卡片里、首页点「再试一次」都是原号', async () => {
  await reenterLost(); await overnight(); await retryOnce();
  await reenterLost(); await overnight(); await exit(); await retryOnce();
});
test('单6-4 退出再进后直接再打同样的分：原号', async () => {
  await reenterLost(); await click('翻面看答案'); await pressKey(cdp, '3'); await sent('postCardGrade', 2); await sameId('postCardGrade');
});
test('单6-5 首页带进来的「列表没刷新」不盖住卡片里的「没记上」', async () => {
  await reenterLost();
  const text = await failText(cdp);
  assert.match(text, /没记上/, text); assert.doesNotMatch(text, /列表没刷新/);
});
