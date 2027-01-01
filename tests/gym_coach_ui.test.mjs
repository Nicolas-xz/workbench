// 健身页教练的界面：主卡上那行话、弹层、改动、撤销、填 key、键盘、点部位。后端是 gym_coach_fake.mjs（全是编的数据），不连真服务也不调 Claude。
import assert from 'node:assert/strict';
import { plus, scene as makeScene } from './gym_coach_fake.mjs';
import { BOX, COACH, HERO, SHUT, TOAST, boot, ev, has, hasNot, page, press, s, sent, settled, still, tap, text, there, type, until, wait } from './gym_rig.mjs';

const it = boot('gym-coach-ui-');
const LINE = '.gy-coach', TALK = '.gy-talk', INPUT = `document.querySelector('.gy-say textarea')`;
const open = async () => { await tap('跟教练说'); await until(INPUT); };
const draft = () => ev(`${INPUT}.value`);

it('那一行在每种状态下写什么；「开练」一直能点', async () => {
  for (const [scene, want] of [['A', ''], ['sleep', '昨晚只睡了 5 小时 10 分，今天每项少做一组，重量不加'], ['B', '上次练得怎么样？说一声'], ['C', '教练在想今天怎么改'], ['D', '教练改了 5 处，背还是练，少一组'], ['ask', '教练在等你回一句'], ['later', '后面几天教练改过'],
    ['F:no_key', '教练还没接上，照原计划练'], ['F:bad_key', 'key 用不了了，照原计划练'], ['F:no_credit', '教练的额度用完了，照原计划练'], ['F:cap', '这个月聊到上限了，下月 1 号恢复'], ['F:offline', '教练没连上，照原计划练'], ['unclear', '说一下哪里疼，先停那一块']]) {
    await page(scene);
    assert.equal((await text(LINE)).replace(/\s*\n\s*/g, ''), want, scene);
    assert.ok(await there('开练', HERO), `${scene}：「开练」一直能点`);
  }
});

it('歇着或断线时教练又在等回话：主卡照样写；key 失效或到上限，回了也没人听，就不写', async () => {
  const ask = { ...makeScene('ask').talk.messages[1], id: 9 };
  for (const [scene, state, want] of [['rest', 'ok', true], ['acute', 'ok', true], ['D', 'offline', true], ...['D', 'rest'].flatMap(x => ['bad_key', 'no_credit', 'cap'].map(y => [x, y, false]))]) {
    await page(scene, { tweak: x => { x.talk.messages = [ask]; x.talk.state = state; } });
    assert.equal((await text(HERO)).includes('教练在等你回一句'), want, `${scene} ${state}`);
  }
});

it('休息和有氧日：教练没连上的话里不带「照原计划练」', async () => {
  for (const scene of ['rest', 'cardio', 'acute']) for (const state of ['offline', 'error', 'bad_key']) {
    await page(scene, { tweak: x => { x.talk.state = state; x.talk.text = '教练没连上，原计划照常能练。'; } });
    await open();
    assert.doesNotMatch(await text('body'), /照常能练|照原计划练/, `${scene} ${state}`);
    await press('Escape');
  }
});

it('快捷词只填进输入框；键盘：Shift+回车换行，回车发送，回话读得到「改好了」', async () => {
  await page('A');
  await open();
  await tap('很累', BOX);
  assert.equal(await draft(), '很累');
  assert.deepEqual(sent(COACH), [], '点快捷词不许替他发');
  await press('Enter', 8);
  await type('不想碰绳索');
  assert.equal(await draft(), '很累\n不想碰绳索');
  let answer;
  s.reply = () => new Promise(ok => { answer = ok; });
  await press('Enter');
  await has('很累', TALK + ' .me'); // 他的话立刻出来
  await has('教练在想今天怎么改', BOX);
  assert.equal(await draft(), '');
  await until(`[...document.querySelectorAll('.gy-say button')].find(b=>b.innerText.trim()==='发送').disabled`, '等的时候发送键停用');
  await press('Escape'); // 关弹层不取消；回来还在等
  await until(SHUT);
  await has('教练在想今天怎么改', LINE);
  const D = makeScene('D');
  D.talk.messages[0].text = '很累\n不想碰绳索';
  Object.assign(s, D);
  answer({ status: 'changed', text: '', card: D.talk.messages[1].card });
  await has('教练改了 5 处', LINE);
  assert.deepEqual(sent(COACH), [{ text: '很累\n不想碰绳索' }]);
  await open();
  await has('今天改了 5 处', BOX);
  assert.equal(await ev(`document.querySelector('.gy-talk').ariaLive`), 'polite');
});

it('等回话的时候连着点「发送」：只发一次', async () => {
  await page('A');
  await open();
  await type('今天很累');
  s.reply = () => new Promise(() => {});
  await ev(`(b=>{b.click();b.click();b.click()})([...document.querySelectorAll('.gy-say button')].find(b=>b.innerText.trim()==='发送'))`);
  await settled(() => sent(COACH).length, '发出去');
  await wait(200);
  assert.equal(sent(COACH).length, 1);
});

it('改动写全：总数、变了的、没变的、后面几天、记住了；周历标出教练改过', async () => {
  await page('D');
  assert.match(await ev(`document.querySelector('.gp-days .now').ariaLabel`), /教练改过/);
  await open();
  for (const t of ['7 → 5 个动作，22 → 15 组，67 → 45 分钟', '高位下拉，4 → 3 组', '换掉绳索下压', '10 → 8 kg', '不练了', '个没变', '记住了：不喜欢碰绳索', '背还是练，少一组']) await has(t, BOX);
});

it('又改了一次：旧的那次折起来，新的标「刚改」', async () => {
  await page('E');
  await open();
  await has('第 1 次改', TALK + ' summary');
  await has('哑铃弯举，3 → 2 组，10 → 8 kg，刚改', '.gy-changes');
});

it('教练没照做、计划没变：都写明白', async () => {
  await page('blocked');
  await open();
  await has('这条没照做：高位下拉一次最多加 2.5 kg，100 kg 太多', TALK);
  await page('none');
  await open();
  await has('今天的计划没变', TALK);
});

it('回到原计划：不用确认，提示条里能撤销；关了弹层焦点还回到「跟教练说」', async () => {
  await page('D');
  await open();
  await tap('回到原计划', BOX);
  await has('今天和后面几天都回到原计划了', TOAST);
  await has('13:20 回到原计划', TALK + ' .note');
  await hasNot('今天改了 5 处', BOX);
  await tap('撤销', TOAST);
  await has('今天改了 5 处', BOX);
  assert.deepEqual(sent(COACH + '/reset'), [{}, { undo: 7 }], '撤销带的是后端给的编号，不是次数');
  await press('Escape');
  await until(SHUT);
  await until(`document.activeElement?.innerText.trim()==='跟教练说'`, '焦点还回到打开它的按钮');
});

it('回到原计划：等的时候再点不重发；没有可撤的不给「撤销」', async () => {
  await page('D');
  s.gone0 = true;
  let done;
  s.hold = new Promise(ok => { done = ok; });
  await open();
  await tap('回到原计划', BOX);
  await tap('回到原计划', BOX);
  const n = s.asked.length;
  done();
  await has('没有要退的改动', TOAST);
  assert.equal(await there('撤销', TOAST), false);
  assert.doesNotMatch(await text(TOAST), /回到原计划|已撤销/);
  assert.deepEqual(sent(COACH + '/reset'), [{}]);
  await settled(() => ['/api/gym/next', COACH].every(p => s.asked.slice(n).some(u => u.split('?')[0] === p)), '没退成也重读计划和对话');
});

it('今天叫停时弹层里不给光秃秃的「回到原计划」：只想今天练，从主卡「还想练」走', async () => {
  for (const scene of ['rest', 'cardio', 'acute']) {
    await page(scene);
    await open();
    await still();
    assert.equal(await there('回到原计划', BOX), false, scene);
    if (scene === 'acute') assert.doesNotMatch(await text(BOX + ' button'), /回到原计划/, '急性伤不给退');
  }
});

it('练完问一句：好 → 记下了；存不上写明白；累 → 光标到输入框；直接说 → 带上是哪天', async () => {
  await page('B');
  await ev(`document.querySelector('.gy-coach').click()`);
  await has('昨天练胸，感觉怎么样？', BOX);
  await tap('状态好', BOX);
  await has('记下了，下次照这个调', TOAST);
  assert.deepEqual(sent('/api/gym/feedback'), [{ day: plus(-1), state: 'good' }]);
  assert.deepEqual(sent(COACH), [], '点一下就存，不等 AI');
  await hasNot('感觉怎么样？', BOX);
  await page('B');
  await open();
  s.fail = '/api/gym/feedback';
  await tap('一般', BOX);
  await has('记感觉：没存上，再点一次', TOAST);
  s.fail = null;
  await tap('累', BOX);
  await until(`document.activeElement===${INPUT}`, '说累就让他接着说哪块累');
  await page('B');
  await open();
  await tap('直接说', BOX);
  await type('最后两组没力气');
  await press('Enter');
  await has('今天改了 5 处', BOX);
  assert.deepEqual(sent(COACH), [{ text: '最后两组没力气', about: plus(-1) }]);
});

it('没连上：话留在输入框，再试一次发的是同一句；关掉再开也还在', async () => {
  await page('A');
  await open();
  await type('今天很累');
  s.reply = () => ({ status: 'offline', text: '', card: null });
  await press('Enter');
  await has('你刚才那句还在', BOX);
  assert.equal(await draft(), '今天很累');
  await press('Escape');
  await until(SHUT);
  await has('教练没连上，照原计划练', LINE);
  await open();
  await has('你刚才那句还在', BOX);
  assert.equal(await draft(), '今天很累');
  await tap('再试一次', BOX);
  await settled(() => sent(COACH).length === 2, '再发一次');
  await has('你刚才那句还在', BOX);
  s.reply = null;
  await tap('再试一次', BOX);
  await has('今天改了 5 处', BOX);
  assert.deepEqual(sent(COACH).map(x => x.text), Array(3).fill('今天很累'));
  assert.equal(await draft(), '');
});

it('断在半路、后端其实改好了：只显示改好了，那句不能再发一遍', async () => {
  for (const late of [false, true]) { // late：断的时候后端还没存完，点「再试一次」之前才存好
    await page('A');
    await open();
    await type('今天很累');
    const store = () => { const D = makeScene('D'); D.talk.messages[0].text = '今天很累'; Object.assign(s, D); };
    s.reply = () => { if (!late) store(); return 'cut'; };
    await press('Enter');
    if (late) {
      await has('你刚才那句还在', BOX);
      store();
      await tap('再试一次', BOX);
    }
    await has('今天改了 5 处', BOX);
    await hasNot('没连上', BOX);
    assert.equal(await draft(), '', '那句已经收到了，不留在输入框');
    assert.equal(sent(COACH).length, 1, '只许发一次');
  }
});

it('断线后把那句改长再发，原句其实收到了：说一声这句还没发', async () => {
  await page('A');
  await open();
  await type('今天很累');
  s.reply = () => 'cut';
  await press('Enter');
  await has('你刚才那句还在', BOX);
  s.reply = null;
  const D = makeScene('D');
  D.talk.messages[0].text = '今天很累';
  Object.assign(s, D);
  await ev(`(i=>{i.focus();i.setSelectionRange(i.value.length,i.value.length)})(${INPUT})`);
  await type('，腿也酸');
  await press('Enter');
  await has('刚才那句已经收到了，这句还没发', TOAST);
  await until(`${INPUT}.value`, '输入框放回那句');
  assert.equal(await draft(), '今天很累，腿也酸');
  assert.equal(sent(COACH).length, 1);
});

it('正在打字时后台推了新消息：打的字、光标都不动', async () => {
  await page('A');
  await open();
  await type('打到一半');
  Object.assign(s, makeScene('D'));
  await ev(`void dispatchEvent(new CustomEvent('live',{detail:'gym'}))`);
  await wait(300);
  assert.equal(await draft(), '打到一半');
  assert.ok(await ev(`document.activeElement===${INPUT}`));
});

it('手机上回车是换行，不发送；不自动弹键盘', async () => {
  await page('A', { w: 390, h: 844 });
  await open();
  assert.equal(await ev(`document.activeElement===${INPUT}`), false);
  await ev(`${INPUT}.focus()`);
  await type('很累');
  await press('Enter');
  await wait(200);
  assert.deepEqual([sent(COACH), await draft()], [[], '很累\n']);
});

it('记忆：能忘掉、能撤销；对话里「别记」也行', async () => {
  await page('A');
  await open();
  const count = await ev(`document.querySelectorAll('.gy-memory>li').length`);
  await tap('忘掉：不喜欢碰绳索', BOX);
  await has('忘掉了：不喜欢碰绳索', TOAST);
  await until(`document.querySelectorAll('.gy-memory>li').length===${count - 1}`);
  await tap('撤销', TOAST);
  await until(`document.querySelectorAll('.gy-memory>li').length===${count}`);
  await page('D');
  await open();
  await tap('别记：不喜欢碰绳索', BOX);
  await has('忘掉了：不喜欢碰绳索', TALK);
  assert.deepEqual(sent(COACH + '/forget'), [{ id: 6 }]);
});

it('花费：默认不限，只写这个月约多少；配了上限才写上限', async () => {
  for (const [scene, want] of [['A', '这个月约用了 $3.20。'], ['money', '这个月约用了 $25.10，上限 $30。']]) {
    await page(scene);
    await open();
    await has(want, BOX);
    if (scene === 'A') assert.doesNotMatch(await text(BOX), /上限|null|NaN|undefined/);
  }
});

it('填 key：失败写原因并选中；关弹层就清空；存好后页面、地址栏、本机存储里都没有它', async () => {
  const KEY = `document.querySelector('.gy-key input')`;
  await page('F:no_key');
  await open();
  assert.equal(await ev(`${KEY}.type`), 'password');
  for (const [k, why] of [['fake-short', '这个 key 不对'], ['fake-empty', 'key 是对的，但没有额度了'], ['fake-offline', '没连上，没法试']]) {
    await ev(`(i=>{i.value='';i.focus()})(${KEY})`);
    await type(k);
    await press('Enter');
    await has(why, '.gy-key [role=alert]');
    assert.equal(await ev(`(i=>i.selectionEnd-i.selectionStart)(${KEY})`), k.length, '选中了，再粘就覆盖');
  }
  await press('Escape');
  await until(SHUT);
  await open();
  assert.equal(await ev(`${KEY}.value`), '');
  await ev(`${KEY}.focus()`);
  await type('fake-good');
  await tap('存好并试一下', BOX);
  await has('已存好、能用', BOX);
  assert.equal(await ev(`!!${KEY}`), false);
  const left = await ev(`JSON.stringify([location.href,history.state,{...localStorage},{...sessionStorage},document.documentElement.outerHTML,[...document.querySelectorAll('input,textarea')].map(i=>i.value)])`);
  assert.ok(!left.includes('fake-'), 'key 留在页面里了');
  await tap('换 key', BOX); // 能用的时候也能换
  await until(KEY);
  await page('phone', { w: 390, h: 844 }); // 手机上不出现输入框
  await open();
  await has('要在电脑上填 key', BOX);
  assert.equal(await ev(`!!${KEY}`), false);
});

it('没接上、到上限：输入框写明还能报疼；手机上那一行不截断', async () => {
  for (const scene of ['F:bad_key', 'phone', 'F:cap']) {
    await page(scene, { w: 390, h: 844 });
    assert.ok(await ev(`(e=>e.scrollWidth<=e.clientWidth+1)(document.querySelector('.gy-coach'))`), `${scene}：那一行被截断`);
    await open();
    assert.equal(await ev(`${INPUT}.placeholder`), '哪里疼可以直接说，会先停掉那块');
    if (scene === 'F:cap') await has('下月 1 号恢复', BOX);
  }
});

// ---- 急性伤 ----
const TRAINY = /开练|接着练|还想练|加练|再练一天|换一天|补记|照常能练|照原计划/;
it('急性伤：没有一处能开练、没有劝练的话；点「急性伤好了」才回来', async () => {
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await page('acute', { w, h });
    await has('今天先别练', HERO);
    await has('去看医生', HERO);
    assert.doesNotMatch(await text('.pg-gym'), TRAINY);
    assert.match(await ev(`document.querySelector('.gp-days .now').innerText`), /停练/);
    for (const b of ['看这周', '每块肌肉', '跟教练说', '看吃喝']) { // 每个弹层里也没有
      await tap(b);
      await until(`document.querySelector('${BOX}')`);
      assert.doesNotMatch(await text(BOX), TRAINY, b);
      await press('Escape');
      await until(SHUT);
    }
  }
  await tap('急性伤好了', HERO);
  await tap('好了，恢复', BOX);
  await has('开练', HERO);
  assert.deepEqual(sent(COACH + '/heal'), [{ region: 'acute' }]);
  await has('急性伤恢复了', TOAST);
});

it('急性伤没恢复成：写明白，还停着，再点一次就好', async () => {
  await page('acute');
  s.fail = COACH + '/heal';
  await tap('急性伤好了', HERO);
  await tap('好了，恢复', BOX);
  await has('恢复：没存上，再点一次', TOAST);
  await has('今天先别练', HERO);
  s.fail = null;
  await tap('急性伤好了', HERO);
  await tap('好了，恢复', BOX);
  await has('开练', HERO);
});

it('急性伤没说清哪里：先点部位；点过了才给「好了」', async () => {
  for (const at of ['gym', 'gym/train']) {
    await page('acute:unclear', { at });
    await has('还没说伤在哪里', HERO);
    assert.equal(await there('急性伤好了', HERO), false);
    await tap('哪里疼', HERO);
    await tap('膝盖', BOX);
    await has('伤在膝盖', HERO);
    assert.ok(await there('急性伤好了', HERO));
  }
});

it('有句话教练没听到（拒答、断网）：主卡和弹层都写，点部位真的停', async () => {
  await page('A');
  await open();
  s.lost = 'refused';
  await type('虎口怪怪的，肩也不得劲');
  await press('Enter');
  await has('这句是程序认的，可能漏了哪里疼，点一下部位更稳', BOX);
  await press('Escape');
  await until(SHUT);
  await has('这句是程序认的，可能漏了哪里疼', LINE);
  await open();
  await tap('哪里疼', BOX);
  await tap('肩', BOX);
  await settled(() => sent(COACH + '/pain').length, '停肩');
  assert.deepEqual(sent(COACH + '/pain').map(b => b.region), ['shoulder']);
  await has('先不练：肩', '.gp-stop');
});

it('真断网、出错：认出的那处先停；退回原计划以后还停着、写明白', async () => {
  for (const lost of ['offline', 'error']) {
    await page('D');
    await open();
    s.lost = lost;
    await type('膝盖疼，肩也怪怪的');
    await press('Enter');
    await has('这句是程序认的，可能漏了哪里疼', BOX);
    await tap('回到原计划', BOX);
    await has('回到原计划', TALK + ' .note');
    await has('膝盖还停着，不疼了点「好了」', TALK);
    await press('Escape');
    await until(SHUT);
    await has('先不练：膝盖', '.gp-stop');
  }
});

// ---- 点部位就先停 ----
const PAIN = COACH + '/pain';
it('「哪里疼」：在哪种状态下都点得到，18 处、关节在前、没有「别处」；停了的不再列', async () => {
  for (const scene of ['F:no_key', 'F:cap', 'F:offline', 'A', 'rest', 'acute', 'G']) {
    await page(scene);
    await open();
    await tap('哪里疼', BOX);
    await until(`document.querySelectorAll('.gy-chips button').length>10`);
    const all = (await text(BOX + ' .gy-chips button')).split('|').map(x => x.trim());
    assert.equal(all.length, scene === 'G' ? 17 : 18, scene);
    assert.equal(all.includes('肩'), scene !== 'G', scene);
    assert.ok(all.indexOf('脚踝') < all.indexOf('胸') && !all.includes('别处'), all.join());
  }
});

it('点部位：马上停、不问 AI；提示条能撤销；卡上能恢复', async () => {
  await page('F:no_key');
  for (const zh of ['手肘', '膝盖']) { await tap('哪里疼', '.gp-stop'); await tap(zh, BOX); await has(`${zh}先停着`, TOAST); }
  await has('先不练：手肘、膝盖', '.gp-stop');
  await tap('撤销', TOAST);
  await has('膝盖不停了', TOAST);
  await hasNot('膝盖', '.gp-stop');
  await tap('手肘好了', '.gp-stop');
  await has('手肘恢复了', TOAST);
  await hasNot('先不练', '.gp-stop');
  assert.deepEqual([sent(PAIN).map(b => b.region), sent(COACH + '/heal'), sent(COACH)], [['elbow', 'knee'], [{ region: 'knee' }, { region: 'elbow' }], []]);
});

it('叫休息的那天点「手肘好了」：主卡和弹层里都不再写手肘疼', async () => {
  await page('rest', { tweak: x => { x.next.pains = [{ region: 'elbow', zh: '手肘', muscles: ['triceps'] }]; } });
  await tap('手肘好了', '.gp-stop');
  await has('手肘恢复了', TOAST);
  await has('今天休息', HERO);
  assert.doesNotMatch(await text('.pg-gym'), /手肘/);
});

it('点部位没存上：先停着，写明还没存上，再试一次就好', async () => {
  await page('unclear');
  s.fail = PAIN;
  await tap('哪里疼', '.gp-stop');
  await tap('膝盖', BOX);
  await has('停膝盖：没存上，再点一次', TOAST);
  await has('先不练：膝盖', '.gp-stop'); // 说了疼就先停，不等存上
  await has('膝盖疼还没存上，碰到它的动作先不练', HERO);
  s.fail = null;
  await tap('再存一次膝盖疼', HERO);
  await has('膝盖先停着', TOAST);
  await hasNot('还没存上', HERO);
  await has('先不练：膝盖', '.gp-stop');
  const [a, b] = sent(PAIN);
  assert.deepEqual([a.region, b.region], ['knee', 'knee']);
  assert.ok(b.ago > a.ago, '再试一次还算头一次点的时候');
});

it('停了 5 处：写全、各能恢复；没有字被切', async () => {
  const P = [['shoulder', '肩'], ['neck', '脖子'], ['elbow', '手肘'], ['wrist', '手腕'], ['knee', '膝盖']].map(([region, zh]) => ({ region, zh, muscles: [] }));
  for (const [w, h] of [[1440, 900], [1280, 720], [390, 844], [375, 667]]) for (const scene of ['acute', 'A']) {
    await page(scene, { w, h, tweak: x => { x.next.pains = [...x.next.pains, ...P]; } });
    await has('先不练：肩、脖子、手肘、手腕、膝盖', '.gp-stop');
    assert.deepEqual(await ev(`[...document.querySelectorAll('.gp-stop, .gp-stop *')].filter(e=>e.scrollWidth>e.clientWidth+1&&e.clientWidth).map(e=>e.className||e.tagName)`), [], `${w}×${h} ${scene}`);
    await tap('哪处好了', '.gp-stop');
    for (const p of P) assert.ok(await there(`${p.zh}好了`, BOX), p.zh);
    await tap('膝盖好了', BOX);
    await hasNot('膝盖', '.gp-stop'); // 前四处那句原来就在，要等的是膝盖没了
    await has('先不练：肩、脖子、手肘、手腕', '.gp-stop');
  }
});

it('弹层开着点了「哪里疼」又存着的话：打了一半的字还在', async () => {
  await page('A');
  await open();
  await type('今天有点累');
  await tap('哪里疼', BOX);
  await tap('肩', BOX);
  await has('肩先停着', TOAST);
  await open();
  assert.equal(await draft(), '今天有点累');
});

it('手机上弹层：能点的够 44 高、不横滚、输入框没被盖住', async () => {
  for (const [w, h] of [[390, 844], [375, 667]]) for (const scene of ['D', 'F:no_key', 'acute']) {
    await page(scene, { w, h });
    await open();
    await still();
    for (const step of ['教练', '哪里疼']) {
      if (step === '哪里疼') await tap('哪里疼', BOX);
      const small = await ev(`[...document.querySelectorAll('${BOX} button, ${BOX} a, ${BOX} textarea, ${BOX} input')].filter(e=>e.checkVisibility()&&Math.max((e.closest('.k-input')||e).getBoundingClientRect().height,parseFloat(getComputedStyle(e,'::after').height)||0)<43.5).map(e=>(e.innerText.trim()||e.ariaLabel)+' '+Math.round(e.getBoundingClientRect().height))`);
      assert.deepEqual(small, [], `${w} ${scene} ${step}`);
      assert.ok(await ev(`[...document.querySelectorAll('html,${BOX},${BOX} .gp-in')].every(e=>e.scrollWidth<=e.clientWidth+1)`), `${w} ${scene} ${step} 横着能滚`);
    }
  }
});

// 本周剩下的天不够（周四到周日）时补齐后面的日子，不看今天星期几（同 gym_night.test.mjs）
const afterDay = (x, n, kind, coached = false) => x.next.week.days.find(d => d.day === plus(n))
  || (x.next.week.days.push({ day: plus(n), kind, state: 'planned', coached, mode: 'train', minutes: 60 }), x.next.week.days.at(-1));

it('教练让歇的那天，后面几天也改过：只退后面几天，歇的那天留着，能撤销；只改了那一天就不给', async () => {
  for (const [scene, when, all, kept] of [['rest', '今天', '后面几天回到原计划', '今天还是休息'], ['cardio', '今天', '后面几天回到原计划', '今天还是轻松有氧 25 分钟'], ['rest:1', '明天', '明天之后的回到原计划', '明天还是休息']]) {
    const strip = () => ev(`[...document.querySelectorAll('.gp-days li')].map(e=>e.innerText).join()`);
    await page(scene, { tweak: x => {
      if (!x.next.week.days.some(d => d.coached && d.day > x.next.day)) afterDay(x, 2, 'd4', true).coached = true;
    } });
    await open();
    assert.equal(await there('回到原计划', BOX), false, `${scene}：光写「回到原计划」看不出连${when}一起退`);
    const hero = await text(HERO), week = await strip();
    await tap(all, BOX);
    await has(`后面几天回到原计划了，${kept}`, TOAST);
    assert.deepEqual(sent(COACH + '/reset'), [{ day: s.next.day, kind: 'd2', later: true }], scene);
    await until(`![...document.querySelectorAll('${BOX} button')].some(b=>b.innerText.trim()===${JSON.stringify(all)})`, '退过就不给了');
    await has('后面几天回到原计划', TALK + ' .note');
    assert.deepEqual([await text(HERO), await strip()], [hero, week], `${when}的安排一点没动`);
    assert.notEqual(s.next.coach.mode, 'train');
    await tap('撤销', TOAST);
    await until(`[...document.querySelectorAll('${BOX} button')].some(b=>b.innerText.trim()===${JSON.stringify(all)})`, '撤销以后又能退');
    await page(scene, { tweak: x => { x.next.week.days.forEach(d => { if (d.day > x.next.day) d.coached = false; }); } });
    await open();
    await still();
    assert.doesNotMatch(await text(BOX + ' button'), /回到原计划/, `${scene}：后面没改过`);
  }
});

it('只退今天以后：今天那几轮改动折成「第几次改」，后面几天的照样写着；撤销就展开', async () => {
  // 后面两天：一天照样算数，一天的休息已经挪走、不算数了
  await page('E', { tweak: x => {
    const [a, b] = [afterDay(x, 1, 'd3'), afterDay(x, 2, 'd4')];
    b.coached = false;
    x.talk.messages.at(-1).card.later = [{ kind: a.kind, mode: 'train', day: a.day, changes: [{ type: 'drop', id: 'face_pull', zh: '面拉' }] }, { kind: b.kind, mode: 'rest', day: b.day, changes: [] }];
  } });
  await open();
  await has('第 1 次改', TALK);
  assert.doesNotMatch(await text(TALK), /第 2 次改/);
  const lines = async () => (await text(TALK)).split('\n').filter(t => /^(周.|今天|下次).*：/.test(t)).slice(-1), later = await lines();
  assert.match(later[0], /^周..*：面拉不练了$/);
  s.talk.messages.push({ id: 99, at: `${plus(0)}T13:20:00`, who: 'note', text: '今天回到原计划', card: null });
  await ev(`dispatchEvent(new Event('online'))`);
  await has('第 2 次改', TALK);
  assert.deepEqual(await lines(), later, '后面几天那行不变，挪走的休息也不冒出来');
  s.talk.messages.pop();
  await ev(`dispatchEvent(new Event('online'))`);
  await hasNot('第 2 次改', TALK);
  s.talk.messages.push({ id: 99, at: `${plus(-1)}T13:20:00`, who: 'note', text: '今天回到原计划', card: null }); // 昨天退的是昨天那份
  await ev(`dispatchEvent(new Event('online'))`);
  await has('今天回到原计划', TALK);
  assert.doesNotMatch(await text(TALK), /第 2 次改/);
});

it('只退后面几天以后：教练说过的后面哪天休息，照不算数的写，不当成还管用、也不没了', async () => {
  await page('rest', { tweak: x => {
    const d = x.next.week.days.find(y => y.day > plus(0) && y.kind === 'd4') || afterDay(x, 2, 'd4');
    d.coached = false;
    x.talk.messages.at(-1).card.later = [{ kind: d.kind, mode: 'rest', day: d.day, changes: [] }];
  } });
  await open();
  const lines = async () => (await text(TALK)).split('\n').filter(t => /^(周.|今天|下次).*：休息/.test(t));
  assert.deepEqual(await lines(), [], '挪走的休息不冒出来');
  s.talk.messages.push({ id: 99, at: `${plus(0)}T13:20:00`, who: 'note', text: '后面几天回到原计划', card: null });
  await ev(`dispatchEvent(new Event('online'))`);
  await has('13:20 后面几天回到原计划', TALK + ' .note');
  assert.equal((await lines()).length, 1, '说过的那句还在');
});

it('改动合计缺一项、是 null：只写读得到的，不露出 undefined', async () => {
  for (const [bad, want] of [[{ items: null, sets: [22, 15] }, '22 → 15 组'], [{ items: [7, null], minutes: [67, 45] }, '67 → 45 分钟'], [{}, '改了 5 处']]) {
    await page('E', { tweak: x => { x.next.coach.totals = bad; x.talk.messages.forEach(m => { if (m.card) m.card.totals = bad; }); } });
    await open();
    await has('第 1 次改：' + want, TALK);
    assert.doesNotMatch(await text(BOX), /undefined|null|NaN/, JSON.stringify(bad));
  }
});
