// 复核2 第 1、2、3、4、8、9 处和字段对照：取数或提交失败时怎么说、卡片队列、快捷键、慢加载
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createFrenchApi } from './french_fake.mjs';
import {
  BASE, createSession, evalJs, waitFor, openPage, clickBtn, clickSelector, typeInto, pressKey,
  injectApi, setFault, callsOf, failText, srv,
} from './french_rig.mjs';

let s, cdp;
before(async () => { s = await createSession('french-faults-'); cdp = s.cdp; await injectApi(cdp); });
after(async () => { await s?.close(); });
beforeEach(() => s.resetErrors());

const ev = x => evalJs(cdp, x);
const until = (x, label) => waitFor(cdp, x, { label, timeout: 3000 });
const click = (l, scope) => clickBtn(cdp, l, scope);
const phase = () => ev(`document.querySelector('[data-stage]')?.dataset.phase`);
const stageText = () => ev(`(document.querySelector('dialog[open]') || document.querySelector('[data-stage]'))?.textContent || ''`);
const cardFront = () => ev(`document.querySelector('[data-stage="cards"] .fr-st-bigfr')?.textContent || ''`);
const FAIL = `[...document.querySelectorAll('[role="alert"]')].some(e => e.checkVisibility() && e.textContent.includes('再试一次'))`;
// 对照区的骨架一进来就有，纠偏回来还要整块重画一次；没等到重画完就去点，按下和松开之间按钮会被换掉，点击就丢了
const compared = label => waitFor(cdp, `!(${FAIL}) && document.querySelector('[data-stage] .fr-res-grid')?.getAttribute('aria-busy') === null`, { label, timeout: 8000 });

const open = {
  chat: async () => { await openPage(cdp); await click('继续对聊'); await click('开始对聊'); },
  island: async () => { await openPage(cdp); await click('今日语岛', '[data-area="chat"]'); await click('讲今日故事'); },
  cards: async (w = 1440, h = 900) => { await openPage(cdp, '', w, h); await click('开口卡片'); },
  speak: async () => { await openPage(cdp); await click('今日一说'); },
  compare: async () => {
    await openPage(cdp); await click('开始接话'); await click('开始说'); await click('说完了 看对照');
    await compared('接话对照出来');
  },
};
async function expectFail(ctx, ...keep) {
  await until(FAIL, `${ctx}：就地失败提示和「再试一次」`);
  const t = await failText(cdp);
  assert.ok(t.length >= 6, `${ctx}：失败提示要说人话，现在是「${t}」`);
  const body = await ev(`document.querySelector('#app').textContent + [...document.querySelectorAll('textarea, input')].map(e => e.value).join('|')`);
  for (const k of keep) assert.ok(body.includes(k), `${ctx}：「${k}」应当还在`);
  s.assertNoErrors(ctx);
  return t;
}
const retry = async () => { await setFault(cdp, {}); await click('再试一次'); };

for (const kind of ['notok', 'throw']) {
  const name = kind === 'notok' ? 'AI 回 ok:false' : '接口抛错';

  test(`1/2 对聊一轮 ${name}：不编回复，打的字还在，再试一次能接上`, async () => {
    await open.chat();
    const ai = () => ev(`document.querySelectorAll('.fr-bub.ai:not(.is-typing)').length`);
    const n0 = await ai();
    await typeInto(cdp, '.fr-chat-in', 'Salut Thomas ça roule');
    await setFault(cdp, { postChatTurn: kind });
    await pressKey(cdp, 'Enter');
    await expectFail(`对聊 ${kind}`, 'Salut Thomas ça roule');
    assert.equal(await ai(), n0, '失败时不许多出对方的气泡');
    assert.ok(!(await stageText()).includes('这句表达很地道'), '失败时不许夸这句');
    assert.match(await ev(`document.querySelector('.fr-chat-head').textContent`), /0\s*\/\s*6/, '失败的这句不算一轮');
    await retry();
    await until(`document.querySelectorAll('.fr-bub.ai:not(.is-typing)').length === ${n0 + 1}`, '重试后有回复');
    assert.equal(await ev(`document.querySelectorAll('.fr-bub.user').length`), 1, '重试不许把他的话发两遍');
    s.assertNoErrors();
  });

  test(`1/2 看复盘 ${name}：对话还在，再试一次出复盘`, async () => {
    await open.chat();
    await typeInto(cdp, '.fr-chat-in', 'Je fais dos');
    await pressKey(cdp, 'Enter');
    await until(`document.querySelectorAll('.fr-bub.ai:not(.is-typing)').length === 2`, '第一轮回复');
    await setFault(cdp, { postChatRecap: kind });
    await click('结束');
    await expectFail(`复盘 ${kind}`, 'Je fais dos');
    await retry();
    await until(`document.querySelector('[data-role="chat-recap"]') && document.querySelector('[data-stage]').textContent.includes('敢开口')`, '复盘出来');
    s.assertNoErrors();
  });

  test(`1/2 新话题 ${name}：弹层里说清，话题还在，再试一次换上`, async () => {
    await open.chat();
    await click('换场景');
    await typeInto(cdp, 'dialog[open] input', '下雨天借伞');
    await setFault(cdp, { postNewScenario: kind });
    await click('新话题', 'dialog[open]');
    await expectFail(`新话题 ${kind}`, '下雨天借伞');
    await retry();
    await until(`!document.querySelector('dialog[open]') && document.querySelector('[data-stage]').textContent.includes('下雨天借伞')`, '新场景换上');
    s.assertNoErrors();
  });

  test(`1/2 语岛 ${name}：故事还在，不出空结果，再试一次有回应`, async () => {
    await open.island();
    await typeInto(cdp, '[data-stage] textarea', 'Ce matin je cours');
    await setFault(cdp, { postIsland: kind });
    await click('生成朋友回应');
    await expectFail(`语岛 ${kind}`, 'Ce matin je cours');
    assert.notEqual(await phase(), 'result', '失败不许进结果页');
    await retry();
    await until(`document.querySelector('[data-stage]').dataset.phase === 'result'`, '语岛结果');
    s.assertNoErrors();
  });

  test(`1/2 今日一说 ${name}：原话还在，再试一次有结果`, async () => {
    await open.speak();
    await typeInto(cdp, '[data-stage] textarea', 'Je fais sport le matin');
    await setFault(cdp, { postSpeak: kind });
    await click('立刻纠正');
    await expectFail(`一说 ${kind}`, 'Je fais sport le matin');
    await retry();
    await until(`document.querySelector('[data-stage]').dataset.phase === 'result'`, '一说结果');
    s.assertNoErrors();
  });
}

test('2 卡片打分没存上：停在这张，数字不动，再试一次才往下走', async () => {
  await open.cards();
  const id = await cardFront();
  const head = () => ev(`document.querySelector('.fr-st-head').textContent`);
  const h0 = await head();
  await click('翻面看答案');
  await setFault(cdp, { postCardGrade: 'throw' });
  await clickSelector(cdp, '[data-grade="good"]');
  await expectFail('打分');
  assert.equal(await cardFront(), id, '没存上就还是这张');
  assert.equal(await head(), h0, '没存上不许加已练数');
  await retry();
  await until(`document.querySelector('[data-stage="cards"] .fr-st-bigfr')?.textContent !== ${JSON.stringify(id)}`, '存上后到下一张');
});

test('2 打分存上了但列表没刷新：照样往下走，写清已记下，再试一次只重新取数', async () => {
  await open.cards();
  const id = await cardFront();
  await click('翻面看答案');
  await setFault(cdp, { getToday: 'throw' });
  await clickSelector(cdp, '[data-grade="good"]');
  const t = await expectFail('打分后刷新');
  assert.match(t, /已记下.*列表没刷新/, `要写清已记下、列表没刷新，现在是「${t}」`);
  assert.notEqual(await cardFront(), id, '已记下的卡不许停在台上');
  await retry();
  await until(`!(${FAIL})`, '提示收起');
  assert.equal((await callsOf(cdp, 'postCardGrade')).length, 1, '再试一次不许重复打分');
});

test('2 退回首页时取数失败：旧数据照样看得见，带提示', async () => {
  await open.cards();
  await click('翻面看答案');
  await setFault(cdp, { getToday: 'throw', getPacks: 'throw' });
  await clickSelector(cdp, '[data-grade="good"]');
  await until(FAIL, '台内提示');
  await click('退出');
  await until(`!!document.querySelector('.fr-hero-go')`, '首页主卡还在');
  await expectFail('回首页');
  await retry();
  await until(`!(${FAIL})`, '提示收起');
});

test('2 接话完成没存上：对照还在，再试一次进完成页', async () => {
  await open.compare();
  await setFault(cdp, { postReactionDone: 'throw' });
  await click('完成本组');
  await expectFail('接话完成');
  assert.ok(await ev(`!!document.querySelector('[data-stage] .fr-res-grid')?.checkVisibility()`), '对照还在');
  await retry();
  await until(`document.querySelector('[data-stage]').dataset.step === 'done'`, '接话完成页');
});

test('2 接话纠偏、收下失败：就地提示能重试', async () => {
  await openPage(cdp); await click('开始接话'); await click('开始说');
  await setFault(cdp, { postReactionCoach: 'throw' });
  await click('说完了 看对照');
  await expectFail('纠偏');
  await retry();
  await compared('纠偏回来');
  await setFault(cdp, { postChunk: 'throw' });
  await click('收下', '[data-stage]');
  await until(`document.querySelector('.fr-notice:not([hidden])')?.textContent.includes('没收下')`, '没收下的提示');
  assert.ok(await ev(`[...document.querySelectorAll('[data-stage] button')].some(b => /收下/.test(b.textContent) && !b.disabled)`), '收下还能再点');
});

test('2 换掉新句没存上：卡还在，再试一次才走', async () => {
  await open.cards();
  const id = await cardFront();
  await setFault(cdp, { postCardSwap: 'throw' });
  await click('不要这句了');
  await waitFor(cdp, FAIL, { timeout: 8000, label: '撤销时间过了才交，这时才知道没成' });
  await expectFail('换掉');
  assert.equal(await cardFront(), id);
  await retry();
  await until(`document.querySelector('[data-stage="cards"] .fr-st-bigfr')?.textContent !== ${JSON.stringify(id)}`, '换掉后下一张');
});

test('3 又错了：假接口不再返回它，页面自己排到队尾，这轮还会再见到', async () => {
  const api = createFrenchApi('');
  const first = (await api.getToday()).cards[0];
  const r = await api.postCardGrade({ id: first.id, grade: 'again' });
  assert.ok(r.due > api.todayIso, `又错了的到期日是明天，现在 ${r.due}`);
  assert.ok(!(await api.getToday()).cards.some(c => c.id === first.id), '打过分今天不再返回');

  await open.cards();
  const id = await cardFront();
  await click('翻面看答案');
  await clickSelector(cdp, '[data-grade="again"]');
  await until(`document.querySelector('[data-stage="cards"] .fr-st-bigfr')?.textContent !== ${JSON.stringify(id)}`, '到下一张');
  let seen = false;
  for (let i = 0; i < 12 && await phase() !== 'done'; i++) {
    const cur = await cardFront();
    if (cur === id) { seen = true; assert.match(await stageText(), /又错|再练/, '队尾这张标明是再来一次'); }
    await click('翻面看答案');
    await clickSelector(cdp, '[data-grade="good"]');
    await until(`document.querySelector('[data-stage]').dataset.phase !== 'result'`, '打分后往下走');
  }
  assert.ok(seen, '又错了的卡这轮要再出现');
  assert.equal(await phase(), 'done');
});

test('4 换一张只在页面里挪到队尾；「不要这句了」才调 swap，只在能换的卡上有', async () => {
  await open.cards();
  const n = (await createFrenchApi('').getToday()).cards.length;
  const picks = (await createFrenchApi('').getToday()).picks.filter(p => !p.done).map(p => p.zh);
  assert.ok(picks.length > 0, 'picks 里要有今天新挑的');
  const seq = [];
  for (let i = 0; i < n; i++) {
    const id = await cardFront();
    seq.push(id);
    const has = await ev(`[...document.querySelectorAll('[data-stage] button')].some(b => b.checkVisibility() && b.textContent.includes('不要这句了'))`);
    assert.equal(has, picks.includes(id), `${id}：「不要这句了」只在今天新挑的卡上`);
    await click('换一张');
    await until(`document.querySelector('[data-stage="cards"] .fr-st-bigfr')?.textContent !== ${JSON.stringify(id)}`, '换到下一张');
  }
  assert.equal(new Set(seq).size, n, '一圈每张各见一次');
  assert.equal(await cardFront(), seq[0], '一圈后回到第一张');
  assert.equal((await callsOf(cdp, 'postCardSwap')).length, 0, '换一张不许调 swap');
  for (let i = 0; i < 12 && !picks.includes(await cardFront()); i++) await click('换一张');
  const gone = await cardFront();
  await click('不要这句了');
  await until(`document.querySelector('[data-stage="cards"] .fr-st-bigfr')?.textContent !== ${JSON.stringify(gone)}`, '换掉');
  const goneId = (await createFrenchApi('').getToday()).cards.find(c => c.front === gone).id;
  assert.equal((await callsOf(cdp, 'postCardSwap')).length, 0, '撤销时间没过，不许调 swap');
  await waitFor(cdp, `window.__calls.some(c => c.k === 'postCardSwap')`, { timeout: 8000, label: '撤销时间过了调 swap' });
  assert.deepEqual(await callsOf(cdp, 'postCardSwap'), [{ id: goneId }]);
});

test('字段和后端一致，kind c 的卡带情境能练', async () => {
  const api = createFrenchApi('');
  const t = await api.getToday();
  const p = await api.getPacks();
  const c = t.cards.find(x => x.kind === 'c');
  assert.ok(c?.ctx, '要有一张 kind c 带 ctx 的卡');
  assert.ok(t.cards.every(x => !('again' in x)), '接口不给 again');
  const mask = { x: ['mots'], f: ['why', 'rule'], c: ['ctx'] };
  for (const x of t.cards) assert.deepEqual(Object.keys(x).sort(), ['id', 'kind', 'front', 'back', 'new', 'good', ...mask[x.kind]].sort(), `${x.id} 的字段`);
  assert.ok(p.packs.every(x => x.icon) && p.islands.every(x => x.icon), 'packs、islands 有 icon');
  assert.ok(p.reactions.every(x => !('target_fr' in x)), '接话题没有 target_fr');
  assert.deepEqual(Object.keys(await api.postChunk({ fr: 'Ça marche', zh: '行', ctx: 'x' })), ['id']);
  assert.ok(!('first' in await api.postSpeak({ text: 'Je cours' })), 'postSpeak 不返回 first');

  await open.cards();
  for (let i = 0; i < 12 && await cardFront() !== c.front; i++) await click('换一张');
  assert.ok((await stageText()).includes(c.ctx), '题面直接写出情境');
  await click('翻面看答案');
  assert.ok((await stageText()).includes(c.back), '翻面是法语');
  s.assertNoErrors();
});

test('8 焦点在按钮上时空格归按钮，不抢；V 照样开口', async () => {
  await open.cards();
  const id = await cardFront();
  await ev(`[...document.querySelectorAll('[data-stage] button')].find(b => b.textContent.includes('换一张')).focus()`);
  await pressKey(cdp, ' ');
  await until(`document.querySelector('[data-stage="cards"] .fr-st-bigfr')?.textContent !== ${JSON.stringify(id)}`, '空格按下「换一张」');
  assert.notEqual(await phase(), 'result', '空格不许翻面');
  await ev(`[...document.querySelectorAll('[data-stage] button')].find(b => b.textContent.includes('换一张')).focus()`);
  await pressKey(cdp, 'v');
  await until(`document.querySelector('[data-stage="cards"]').dataset.phase === 'active'`, '按钮上按 v 开始说');

  await open.chat();
  await click('真实连麦');
  await typeInto(cdp, '.fr-chat-in', 'Bonjour');
  await ev(`[...document.querySelectorAll('.fr-live-bar button')].find(b => b.textContent.includes('挂断')).focus()`);
  await pressKey(cdp, ' ');
  await until(`!document.querySelector('.fr-live-bar')`, '空格按下「挂断」');
  assert.equal(await ev(`document.querySelectorAll('.fr-bub.user').length`), 0, '挂断不许顺手发出去');
});

test('8 手机上不写快捷键', async () => {
  for (const st of ['cards-idle', 'cards-result', 'chat-active', 'speak-idle', 'practice-listen']) {
    await openPage(cdp, st, 390, 844);
    const t = await ev(`(() => { const o = []; const w = document.createTreeWalker(document.querySelector('[data-stage]'), 4); for (let n; (n = w.nextNode());) if (n.textContent.trim() && n.parentElement.checkVisibility({ visibilityProperty: true })) o.push(n.textContent); return o.join(' '); })()`);
    assert.doesNotMatch(t, /快捷键|空格|按 ?V|Esc|Enter|回车/, `${st} 手机上出现了快捷键`);
  }
});

test('9 取数慢时先有页头和「读取中」，不留白', async () => {
  const { identifier } = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__fault = { getToday: 'hold' }` });
  try {
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await cdp.send('Page.navigate', { url: BASE });
    await until(`window.__calls?.some(c => c.k === 'getToday')`, '已经开始取数');
    await until(`document.querySelector('#app').textContent.includes('读取中') && document.querySelector('#app').textContent.includes('法语')`, '页头和读取中');
    await setFault(cdp, {});
    await until(`!!document.querySelector('.fr-hero-go') && !document.querySelector('#app').textContent.includes('读取中')`, '取到后换成首页');
  } finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  }
});

test('9 没有自动重试就不说会自动再试', async () => {
  await openPage(cdp, 'error');
  assert.ok(!(await ev(`document.querySelector('#app').textContent`)).includes('自动再试'));
  assert.ok(await ev(`[...document.querySelectorAll('#app button')].some(b => b.textContent.trim() === '再试一次')`));
});

// ===== 小改 1：「不要这句了」能撤销；过了时间才真的换掉；人走了也有归宿 =====
const UNDO_MS = 5000;
const swaps = async () => (await callsOf(cdp, 'postCardSwap')).length;
const toPick = async () => {
  const picks = (await createFrenchApi('').getToday()).picks.filter(p => !p.done).map(p => p.zh);
  for (let i = 0; i < 12 && !picks.includes(await cardFront()); i++) await click('换一张');
  return cardFront();
};
const inputVal = () => ev(`document.querySelector('[data-stage="cards"] textarea')?.value`);
const dropIt = async gone => {
  await click('不要这句了');
  await until(`document.querySelector('[data-stage="cards"] .fr-st-bigfr')?.textContent !== ${JSON.stringify(gone)}`, '这张先拿走');
};

for (const [w, h] of [[1440, 900], [375, 667]]) {
  test(`小改1 ${w}×${h} 不要这句了：能撤销，卡和写的字原样回来，到点才真的换掉`, async () => {
    await openPage(cdp, 'cards-idle', w, h);
    const gone = await toPick();
    const gap = await ev(`(() => {
      const [a, b] = ['换一张', '不要这句了'].map(t => [...document.querySelectorAll('[data-stage] button')].find(x => x.textContent.trim() === t).getBoundingClientRect());
      return Math.round(Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom));
    })()`);
    assert.ok(gap >= 40, `「换一张」和「不要这句了」只隔 ${gap}px，容易误点`);
    await typeInto(cdp, '.fr-st-input', 'Il me reste');
    const count = () => ev(`[...document.querySelectorAll('.fr-st-ctr, .fr-st-mobctr')].map(e => e.textContent).join('|')`);
    const n0 = await count();
    await dropIt(gone);
    const next = await cardFront();
    assert.notEqual(await count(), n0, '拿走后数字要变');
    await typeInto(cdp, '.fr-st-input', 'autre');
    assert.equal(await swaps(), 0, '撤销时间没过，不许调 swap');
    await click('撤销');
    assert.equal(await cardFront(), gone, '撤销后还是那张');
    assert.equal(await inputVal(), 'Il me reste', '写过的字还在');
    assert.equal(await count(), n0, '数字回到原样');
    await new Promise(r => setTimeout(r, UNDO_MS + 500));
    assert.equal(await swaps(), 0, '撤销了就不许再调 swap');
    await click('换一张');
    assert.equal(await cardFront(), next, '接着还是原来的下一张');
    assert.equal(await inputVal(), 'autre', '下一张上写的字也还在');
    for (let i = 0; i < 12 && await cardFront() !== gone; i++) await click('换一张');
    await dropIt(gone);
    await waitFor(cdp, `window.__calls.filter(c => c.k === 'postCardSwap').length === 1`, { timeout: UNDO_MS + 3000, label: '到点调一次 swap' });
    await until(`![...document.querySelectorAll('[data-stage] button')].some(b => b.textContent.includes('撤销'))`, '撤销收起');
    s.assertNoErrors();
  });
}

test('小改1 没换掉：手上这张写的字不动，那张排在下一个', async () => {
  await open.cards();
  const gone = await toPick();
  await dropIt(gone);
  const cur = await cardFront();
  await typeInto(cdp, '.fr-st-input', 'je continue');
  await setFault(cdp, { postCardSwap: 'throw' });
  await waitFor(cdp, FAIL, { timeout: UNDO_MS + 3000, label: '没换掉的提示' });
  assert.ok((await failText(cdp)).includes(gone), '提示里写清是哪一句');
  assert.equal(await cardFront(), cur);
  assert.equal(await inputVal(), 'je continue');
  await click('换一张');
  assert.equal(await cardFront(), gone, '没换掉的那张还在，排下一个');
});

test('小改1 撤销时间没过就离开：退出、去别的页、切走，都当场换掉；没换成的回来会说', async () => {
  const home = `!!document.querySelector('.fr-hero-go')`;
  await open.cards();
  let gone = await toPick();
  const n = await ev(`document.querySelector('.fr-st-ctr').textContent.match(/\\d+/)[0]`);
  await dropIt(gone);
  await click('退出');
  await until(home, '首页');
  await until(`window.__calls.filter(c => c.k === 'postCardSwap').length === 1`, '退出时当场换掉');
  await until(`document.querySelector('[data-area="due"]').textContent.includes('${n - 1}张')`, '首页待练少一张');

  await open.cards();
  gone = await toPick();
  await dropIt(gone);
  await setFault(cdp, { postCardSwap: 'notok' });
  await click('退出');
  assert.ok((await expectFail('退出时没换掉')).includes(gone), '首页写清哪一句没换掉');
  await retry();
  await until(`!(${FAIL}) && window.__calls.filter(c => c.k === 'postCardSwap').length === 2`, '再试一次换掉');

  await open.cards();
  gone = await toPick();
  await dropIt(gone);
  await setFault(cdp, { postCardSwap: 'throw' });
  await ev(`void (location.hash = '#/week')`); // 路过
  await until(`window.__calls.filter(c => c.k === 'postCardSwap').length === 1`, '去别的页时当场换掉');
  await until(`!document.querySelector('#app .pg-french')`, '离开法语页');
  await ev(`void (location.hash = '#/french')`);
  await until(home, '回到法语页');
  s.resetErrors(); // 路过的是别人的页，它报不报错不归这里管
  assert.ok((await expectFail('回来')).includes(gone), '回来写清哪一句没换掉');

  await open.cards();
  await dropIt(await toPick());
  await ev(`(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); delete document.visibilityState; })()`);
  await until(`window.__calls.filter(c => c.k === 'postCardSwap').length === 1`, '切走或关页面时当场换掉');
  s.assertNoErrors();
});

// ===== 小改 2：弹层里收下，成没成都在弹层里说 =====
for (const [w, h] of [[390, 844], [375, 667]]) {
  test(`小改2 ${w}×${h} 弹层里收下失败：提示在弹层里看得见，再点能收下`, async () => {
    await openPage(cdp, 'practice-compare', w, h);
    await until(`!document.querySelector('[data-stage] [aria-busy="true"]')`, '对照出来');
    await click('改法和范例', '[data-stage]');
    await setFault(cdp, { postChunk: 'throw' });
    await click('收下', 'dialog[open]');
    // 看得见＝在屏里、点那个位置点到的就是它（没被灰幕盖住）
    const top = text => `(() => {
      const e = [...document.querySelectorAll('[role="status"], [role="alert"]')].find(x => x.checkVisibility() && x.textContent.includes('${text}'));
      if (!e) return false;
      const b = e.getBoundingClientRect(), hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      return b.top >= 0 && b.bottom <= innerHeight && !!hit && (e === hit || e.contains(hit));
    })()`;
    await until(top('没收下'), '没收下的提示露在弹层里');
    await setFault(cdp, {});
    await click('收下', 'dialog[open]'); // 提示贴在底下，别的句子照样点得到
    await until(top('已收进'), '收下了的提示露在弹层里');
    await click('没收下，重试', 'dialog[open]');
    await until(`![...document.querySelectorAll('dialog[open] button')].some(b => /没收下|收下中/.test(b.textContent))`, '没收下的那句补上了');
    assert.equal(srv.saves.filter(x => x[0] === 'postChunk').length, 2, '两句各收一次');
    s.assertNoErrors();
  });
}

// ===== 收尾：「不要这句了」的焦点、死提示、慢请求时重进 =====
const HOME = `!!document.querySelector('.fr-hero-go')`;
const exit = async () => { await click('退出'); await until(HOME, '首页'); };
const swapped = n => until(`window.__calls.filter(c => c.k === 'postCardSwap').length === ${n}`, `swap 第 ${n} 次`);
const enter = async () => { await click('开口卡片'); await until(`!!document.querySelector('[data-stage="cards"]')`, '卡片台'); };
const showCard = async front => {
  for (let i = 0; i < 12 && await cardFront() !== front; i++) await click('换一张');
  assert.equal(await cardFront(), front, '这张在台上');
};
// 台上现有的每一张
const deck = async () => {
  const seq = [];
  for (let c = await cardFront(); !seq.includes(c); c = await cardFront()) { seq.push(c); await click('换一张'); }
  return seq;
};

test('收尾1 焦点停在「撤销」上到点：焦点回到卡片台，不掉到 BODY', async () => {
  await open.cards();
  await dropIt(await toPick());
  await ev(`[...document.querySelectorAll('[data-stage] button')].find(b => b.textContent.includes('撤销')).focus()`);
  const at = () => ev(`document.activeElement.dataset.stage || document.activeElement.textContent.slice(0, 20) || document.activeElement.tagName`);
  assert.match(await at(), /撤销/);
  await waitFor(cdp, `!document.querySelector('.fr-undo')`, { timeout: UNDO_MS + 3000, label: '到点撤销条收起' });
  assert.equal(await at(), 'cards');
  await swapped(1);
  await pressKey(cdp, ' ');
  assert.equal(await phase(), 'result', '空格接着能翻面');
  s.assertNoErrors();
});

test('收尾2 首页的「没换掉」：后来记了分或又拿走的不再提，剩几句写几句', async () => {
  await open.cards();
  const a = await toPick();
  await dropIt(a);
  await setFault(cdp, { postCardSwap: 'throw' });
  await exit();
  assert.ok((await expectFail('第一句')).includes(a));
  await enter();
  await showCard(a);
  await click('换一张');
  const b = await toPick();
  assert.notEqual(b, a, '要有第二张能换的');
  await dropIt(b);
  await exit();
  await until(`${FAIL} && document.querySelector('.pg-french').textContent.includes(${JSON.stringify(`「${b}」`)})`, '第二句也没换掉');
  assert.ok((await failText(cdp)).includes(`「${a}」`), '两句都写');

  await setFault(cdp, {});
  await enter();
  await showCard(a);
  await click('翻面看答案');
  await clickSelector(cdp, '[data-grade="good"]');
  await until(`document.querySelector('[data-stage="cards"] .fr-st-bigfr')?.textContent !== ${JSON.stringify(a)}`, '记上分');
  await exit();
  const t = await expectFail('还剩一句');
  assert.ok(t.includes(`「${b}」`) && !t.includes(a), `记过分的那句不该再提，现在是「${t}」`);

  await enter();
  await showCard(b);
  await dropIt(b);
  await exit();
  await swapped(3);
  await until(`document.querySelector('[data-area="due"]').textContent.includes('5张')`, '两张都不在待练里了');
  await new Promise(r => setTimeout(r, 300));
  assert.equal(await failText(cdp), '', '都换掉、练过了就不许还挂着');

  // 那头换成了、回音丢了：再试一次换不了，也不许一直挂着
  await open.cards();
  await dropIt(await toPick());
  await setFault(cdp, { postCardSwap: 'lost' });
  await exit();
  await until(`document.querySelector('[data-area="due"]').textContent.includes('6张')`, '自己重取，认出那张已经换掉');
  await new Promise(r => setTimeout(r, 300));
  assert.equal(await failText(cdp), '', '已经换掉就不许再报换不了');
  s.assertNoErrors();
});

test('收尾3 换卡还没回音就退出又进卡片：那张不在台上，swap 只发一次；失败了放回来并说明', async () => {
  for (const away of ['退出', '去别的页']) {
    await open.cards();
    const all = await deck();
    const gone = await toPick();
    const leaveAndBack = async () => {
      await dropIt(gone);
      await setFault(cdp, { postCardSwap: 'hold' });
      if (away === '退出') await exit();
      else {
        await ev(`void (location.hash = '#/week')`); // 路过
        await until(`!document.querySelector('#app .pg-french')`, '离开法语页');
        await ev(`void (location.hash = '#/french')`);
        await until(HOME, '回到法语页');
        s.resetErrors(); // 路过的是别人的页，它报不报错不归这里管
      }
      await enter();
    };
    await leaveAndBack();
    const n = await swaps(); // 去别的页再回来，假接口是新的，从 0 数起
    assert.deepEqual((await deck()).sort(), all.filter(x => x !== gone).sort(), `${away}：正在换的那张不该还在台上`);
    assert.match(await ev(`document.querySelector('.fr-st-ctr').textContent`), new RegExp(`剩 ${all.length - 1} 张，这轮共 ${all.length - 1} 张`));

    await setFault(cdp, { postCardSwap: 'throw' });
    assert.ok((await expectFail(`${away}后没换掉`)).includes(gone), '在台上写清是哪一句');
    assert.equal(await cardFront(), gone, `${away}：没换掉就放回来`);
    assert.match(await ev(`document.querySelector('.fr-st-ctr').textContent`), new RegExp(`剩 ${all.length} 张，这轮共 ${all.length} 张`));
    assert.equal(await swaps(), n, `${away}：没点再试一次，不许多发`);
    await retry();
    await until(`window.__calls.filter(c => c.k === 'postCardSwap').length === ${n + 1} && !(${FAIL})`, '再试一次换掉');
    assert.ok(!(await deck()).includes(gone));
    s.assertNoErrors(away);
  }

  await open.cards();
  await dropIt(await toPick());
  await setFault(cdp, { postCardSwap: 'hold' });
  await exit();
  await enter();
  await setFault(cdp, {});
  await until(`document.querySelector('.fr-notice:not([hidden])')?.textContent.includes('不再出了')`, '换成了也在台上说');
  assert.equal(await swaps(), 1, 'swap 只发一次');
  await exit();
  await new Promise(r => setTimeout(r, 300));
  assert.equal(await failText(cdp), '');
  s.assertNoErrors();
});

test('收尾4 待练卡片被压扁：预览、进度条、小字互不重叠，都不出卡片；放不下就整块收掉预览', async () => {
  const box = () => ev(`(() => {
    const vis = e => !!e && e.checkVisibility();
    const card = document.querySelector('.fr-due-card'), mini = document.querySelector('.fr-due-mini');
    const at = (n, top, bottom) => ({ n, top, bottom });
    const of = (n, e) => { const r = e.getBoundingClientRect(); return at(n, r.top, r.bottom); };
    const nav = [...document.querySelectorAll('nav')].filter(vis).map(e => e.getBoundingClientRect()).find(r => r.width > r.height);
    if (!vis(card)) return { mini: vis(mini) && of('小横条', mini), floor: nav ? nav.top : innerHeight };
    const parts = [['标签', '.fr-deck-tag'], ['预览句', '.fr-deck-q'], ['进度条', '.fr-due-cells'], ['小字', '.fr-dmeta']]
      .map(([n, s]) => [n, card.querySelector(s)]).filter(([, e]) => vis(e)).map(([n, e]) => of(n, e));
    return { mini: vis(mini), card: of('卡片', card), parts: [of('张数', card.querySelector('.fr-due-top')), ...parts] };
  })()`);
  const FULL = '张数 标签 预览句 进度条 小字', FOLDED = '张数 进度条 小字';
  // want：这个尺寸该露出哪几块；不写就只要求不叠、不出卡片
  const look = async (when, w, h, want) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w <= 820 });
    await new Promise(r => setTimeout(r, 120));
    const b = await box(), where = `${when} ${w}×${h}`;
    const names = b.card ? b.parts.map(p => p.n).join(' ') : '小横条';
    if (want) assert.equal(names, want, `${where}：露出来的几块`);
    if (!b.card) { assert.ok(b.mini && b.mini.bottom <= b.floor + 1, `${where}：小横条要看得见、不进导航`); return; }
    assert.equal(b.mini, false, `${where}：卡片和小横条只露一个`);
    assert.ok(names === FULL || names === FOLDED, `${where}：预览要么全在要么全收，现在是「${names}」`);
    b.parts.forEach((p, i) => {
      const next = b.parts[i + 1];
      if (next) assert.ok(p.bottom <= next.top, `${where}：「${p.n}」到 ${p.bottom}，压住了从 ${next.top} 开始的「${next.n}」`);
      assert.ok(p.top >= b.card.top && p.bottom <= b.card.bottom, `${where}：「${p.n}」出了卡片`);
    });
  };
  const MID = [[390, 761], [390, 780], [390, 820], [360, 800], [1280, 720]];
  const sizes = async (when, tall, wide = FULL) => {
    for (const [w, h, want] of [[390, 844, tall], [390, 700, '小横条'], [375, 667, '小横条'], [1440, 900, wide], ...MID]) await look(when, w, h, want);
  };

  await openPage(cdp, '', 390, 844);
  await sizes('平常', FULL);
  await look('平常', 1280, 720, FULL);

  // 长的预览句：换一次尺寸就会重新量
  await ev(`void (document.querySelector('.fr-deck-q').textContent = '你要的话咱们可以轮着做，我还剩最后两组。'.repeat(8))`);
  await sizes('长句子', FOLDED, FOLDED);

  // 别的提示：不是「没换掉」，也长
  await openPage(cdp, '', 390, 844);
  await ev(`(() => { const f = document.querySelector('.fr-body > .fr-fault'); f.hidden = false; f.textContent = '列表没刷新，先看着上次的：连接断了。'.repeat(3); })()`);
  await sizes('别的提示', FOLDED);

  await openPage(cdp, '', 390, 844);
  await click('开口卡片');
  const a = await toPick();
  await dropIt(a);
  await setFault(cdp, { postCardSwap: 'throw' });
  await exit();
  await expectFail('一句');
  await sizes('没换掉一句', FOLDED);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await enter();
  await showCard(a);
  await click('换一张');
  const b = await toPick();
  await dropIt(b);
  await exit();
  await until(`${FAIL} && document.querySelector('.pg-french').textContent.includes(${JSON.stringify(`「${b}」`)})`, '两句');
  await sizes('没换掉两句', FOLDED);

  // 提示没了，预览要回来
  await look('没换掉两句', 390, 844, FOLDED);
  await setFault(cdp, {});
  await retry();
  await until(`!(${FAIL})`, '换掉了，提示收起');
  await look('提示收起后', 390, 844, FULL);
  s.assertNoErrors();
});

const view = async (w, h) => {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w <= 820 });
  await new Promise(r => setTimeout(r, 150));
};

test('收尾5 今日实战开口：平常、没换掉一句、两句，卡里每段字和色条都在卡片里，互不重叠', async () => {
  const look = async when => {
    for (const [w, h] of [[1280, 720], [1440, 900], [1366, 768], [1280, 800]]) {
      await view(w, h);
      const { card, boxes } = await ev(`(() => {
        const card = document.querySelector('.fr-act-card'), out = [];
        const put = (n, r) => out.push({ n, l: r.left, r: r.right, t: r.top, b: r.bottom });
        const tw = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
        for (let n; (n = tw.nextNode());) {
          if (!n.textContent.trim() || !n.parentElement.checkVisibility()) continue;
          const g = document.createRange(); g.selectNodeContents(n);
          for (const r of g.getClientRects()) put(n.textContent.trim(), r);
        }
        put('色条', card.querySelector('.fr-sbar').getBoundingClientRect());
        const k = card.getBoundingClientRect();
        return { card: { l: k.left, r: k.right, t: k.top, b: k.bottom }, boxes: out };
      })()`);
      const where = `${when} ${w}×${h}`;
      const words = boxes.map(b => b.n).join(' ');
      for (const x of ['今日实战开口', '次互动', '今日开口', '5 秒接话', '场景对聊', '今日语岛', '句', '轮', '个']) assert.ok(words.includes(x), `${where}：少了「${x}」，现在是「${words}」`);
      boxes.forEach((p, i) => {
        assert.ok(p.l >= card.l && p.r <= card.r && p.t >= card.t && p.b <= card.b, `${where}：「${p.n}」出了卡片，底边 ${p.b}，卡底 ${card.b}`);
        // 字框比字高一点，上下两行的框挨着 1px 以内不算压
        for (const q of boxes.slice(i + 1)) assert.ok(Math.min(p.r, q.r) - Math.max(p.l, q.l) <= 1 || Math.min(p.b, q.b) - Math.max(p.t, q.t) <= 1, `${where}：「${p.n}」和「${q.n}」叠了`);
      });
    }
    await view(1440, 900);
  };
  await openPage(cdp, '', 1440, 900);
  await look('平常');
  await enter();
  const a = await toPick();
  await dropIt(a);
  await setFault(cdp, { postCardSwap: 'throw' });
  await exit();
  await expectFail('一句');
  await look('没换掉一句');
  await enter();
  await showCard(a);
  await click('换一张');
  const b = await toPick();
  await dropIt(b);
  await exit();
  await until(`${FAIL} && document.querySelector('.pg-french').textContent.includes(${JSON.stringify(`「${b}」`)})`, '两句');
  await look('没换掉两句');
  s.assertNoErrors();
});

test('收尾6 改窗口大小或转屏：待练的大卡和小横条互换，焦点跟到露着的那个入口', async () => {
  const at = () => ev(`(() => { const e = document.activeElement; return !e.checkVisibility() ? '看不见的' : e.matches('.fr-due-mini') ? '小横条' : e.dataset.focusId || e.tagName; })()`);
  const fault = on => ev(`(() => { const f = document.querySelector('.fr-body > .fr-fault'); f.hidden = ${!on}; f.textContent = '列表没刷新，先看着上次的：连接断了。'.repeat(3); })()`);
  // 无头页面默认没有窗口焦点，不发 focusin / focusout；打开后才和真人用的窗口一样
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await openPage(cdp, '', 390, 844);
  await ev(`document.querySelector('[data-focus-id="due-open"]').focus()`);
  for (const [w, h, want] of [[375, 667, '小横条'], [390, 844, 'due-open'], [844, 390, 'due-open'], [390, 700, '小横条'], [1440, 900, 'due-open']]) {
    await view(w, h);
    assert.equal(await at(), want, `变成 ${w}×${h}`);
  }
  // 提示把大卡压成小横条，再改大、提示再走
  await view(390, 780);
  await fault(true);
  await view(390, 781);
  assert.equal(await at(), '小横条', '提示来了');
  await view(390, 900);
  assert.equal(await at(), 'due-open', '小横条变回大卡');
  await view(390, 780);
  assert.equal(await at(), '小横条');
  await fault(false);
  await view(390, 781);
  assert.equal(await at(), 'due-open', '提示走了');
  // 焦点在别处的不抢
  await ev(`document.querySelector('.fr-hero-go').focus()`);
  await view(375, 667);
  assert.ok(await ev(`document.activeElement.matches('.fr-hero-go')`), '焦点在主卡上，不许被抢走');
  // 人自己点空白移走的，也不许拉回来
  await view(390, 844);
  await ev(`(() => { const e = document.querySelector('[data-focus-id="due-open"]'); e.focus(); e.blur(); })()`);
  await view(375, 667);
  assert.equal(await at(), 'BODY', '人自己移走的不拉回来');
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  s.assertNoErrors();
});
