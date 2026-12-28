import { rig } from './home_rig.mjs';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const data = JSON.parse(fs.readFileSync(0, 'utf8')), r = await rig('old-pages-');
const { ev, until } = r, errors = [];
const check = (name, value, expected) => {
  console.log(name, JSON.stringify(value));
  if (value !== expected) errors.push(name + ' 期望 ' + expected + '，实际 ' + value);
};
const open = async hash => r.open([1440, 900], { hash });
const text = s => ev(`document.querySelector('${s}')?.textContent`);
const click = s => ev(`document.querySelector('${s}').click()`);
const shot = async key => {
  if (!process.env.OLD_PAGE_SHOTS) return;
  const { data } = await r.cdp.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(process.env.OLD_PAGE_SHOTS + '/' + key + '.png', Buffer.from(data, 'base64'));
};
try {
  await r.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `{
    const D = Date, t = new D('2026-11-30T12:00').getTime() - D.now();
    window.Date = class extends D { constructor(...a){ super(...(a.length ? a : [D.now()+t])) } static now(){return D.now()+t} };
  }` });
  r.api['/api/route'] = data.full;
  // 新健身页：主卡画好了才算开好；按看得见的字找按钮
  const READY = "(e=>e&&!e.querySelector('.k-load'))(document.querySelector('.gy-hero'))", SEEN = '(e=>e.checkVisibility({visibilityProperty:true}))', BOX = 'dialog.k-sheet[open]';
  const gym = async (hash = '#/gym') => { await open(hash); await until(READY); };
  const flat = s => ev(`[...document.querySelectorAll('${s}')].filter(${SEEN}).map(e=>e.innerText.replace(/\\s+/g,' ').trim()).join('|')`);
  const tap = (name, root = 'body') => ev(`(b=>{b.focus();b.click()})([...document.querySelectorAll('${root} button')].filter(${SEEN}).find(b=>b.innerText.trim()==='${name}'))`);
  const cell = n => ev(`document.querySelector('.gp-days li:nth-child(${n})')?.getAttribute('aria-label')`);
  const nexts = () => ev("document.querySelectorAll('.gp-body .m.next').length"); // 人体图上描了边的「接下来要练的」
  const plan = date => ev(`import('/plan.js').then(async m => (await m.kit({getWeek:()=>({days:[]})}).actions().more({date:'${date}'},['','','健身'])).map(e=>e.textContent).join(''))`);
  const coachBtns = async () => (await flat(BOX + ' button')).split('|').filter(t => /就这样|回到原计划/.test(t)).join('|');
  // 上一页的锁还没放开时，训练页先写「在另一个标签页开着」，拿到锁自己接上：最多等 3 秒
  const locked = async key => {
    const TAKEN = `document.querySelector('.gy-hero')?.textContent.includes('训练页已在另一个标签页开着')`;
    if (!await ev(TAKEN)) return;
    const t0 = Date.now();
    await until(`!${TAKEN} && ${READY}`, `${key} 训练页等了 3000ms 还写在另一个标签页开着`, 3000);
    console.log(key, '训练页等锁放开', Date.now() - t0, 'ms');
  };
  const openCoach = async () => { await tap('跟教练说'); await until(`document.querySelector('${BOX} textarea')`); };
  const shut = async () => { await ev(`document.querySelector('${BOX}').close()`); await until(`!document.querySelector('${BOX}') && !history.state?.gy`); }; // 关上后页面自己后退一步，没退完就跳走会被它顶掉
  // 今天那格在新健身页上怎么念（周几，练什么或停练，记了几组，教练改没改过）
  const STRIP = {
    planned: '周一，背和二头，还没练', cardio: '周一，有氧 25 分钟，还没练，教练改过', rest: '周一，停练，教练改过', reset: '周一，背和二头，还没练', away: '周一，背和二头，还没练', back: '周一，背和二头，还没练',
    open: '周一，背和二头，已记 2 组', pain: '周一，背和二头，已记 2 组', stopped: '周一，停练，已记 2 组，教练改过', acute: '周一，停练，已记 2 组，教练改过', done: '周一，背和二头，练过了',
    noKey: '周一，停练，教练改过', free: '周一，背和二头，练过了', acuteBefore: '周一，停练',
    bothEdited: '周一，背和二头，还没练，教练改过', laterOnly: '周一，背和二头，还没练', allBack: '周一，背和二头，还没练', laterRest: '周一，背和二头，练过了', laterAcute: '周一，背和二头，练过了',
  };
  // 不练的那几种：主卡标题、主卡上的按钮、从主页点进训练页后落在哪、标题和按钮
  const OFF = {
    rest: ['今天休息', '还想练|跟教练说', '#/gym', '今天休息', '还想练|跟教练说'],
    cardio: ['轻松有氧 25 分钟', '还想练|跟教练说', '#/gym', '轻松有氧 25 分钟', '还想练|跟教练说'],
    stopped: ['今天休息', '还想练|结束训练|跟教练说', '#/gym/train', '今天休息', '结束训练|还想练|跟教练说'],
    acute: ['今天先别练', '急性伤好了|结束训练|跟教练说', '#/gym/train', '停下，先别练', '结束训练|急性伤好了|跟教练说'],
    acuteBefore: ['今天先别练', '急性伤好了|跟教练说', '#/gym', '今天先别练', '急性伤好了|跟教练说'],
  };
  for (const [key, title] of Object.entries({
    planned: '还没练', cardio: '轻松有氧 25 分钟', rest: '今天休息', reset: '还没练', away: '还没练', back: '还没练',
    open: '今天在练，已记 2 组', pain: '今天在练，已记 2 组', stopped: '已记 2 组，今天先休息', acute: '今天先别练', done: '练完了',
    noKey: '今天休息', free: '练完了', acuteBefore: '今天先别练',
    bothEdited: '还没练', laterOnly: '还没练', allBack: '还没练', laterRest: '练完了', laterAcute: '练完了',
  })) {
    Object.assign(r.api, data[key]);
    await gym();
    const nx = r.api['/api/gym/next'];
    check(key, await cell(1), STRIP[key]);
    console.log(key, await flat('.gy-hero'));
    if (key === 'free') {
      check('无日程有记录', (await flat('.pg-gym')).includes('排的 0 次都练完了'), false);
      check('无日程有记录 次数', await flat('.gy-week .gy-count'), '1 / 1 次');
    }
    if (['acute', 'acuteBefore', 'laterRest', 'laterAcute'].includes(key)) check(key + ' 周条停练的格数', await ev("[...document.querySelectorAll('.gp-days li')].filter(x => x.getAttribute('aria-label').includes('停练')).length"), key.startsWith('acute') ? 1 : 0);
    if (key === 'laterRest' || key === 'laterAcute') {
      const n = nx.week.days.findIndex(x => x.day === nx.day) + 1;
      check(key + ' 下一次不是今天', n > 1, true);
      check(key + ' 周条那格', await cell(n), '周二，休息，教练改过');
      check(key + ' 主卡', await text('.gy-hero h2'), key === 'laterRest' ? '明天休息' : '今天先别练');
      check(key + ' 不标下一次练的肌肉', await nexts(), 0);
      check(key + ' 日程那天', await plan(nx.day), key === 'laterRest' ? '下一次休息' : '今天先别练');
    }
    if (key === 'noKey') {
      await openCoach();
      console.log(await flat(BOX + ' [role=status]'));
      await shut();
    }
    if (['stopped', 'planned', 'rest'].includes(key)) await shot(key);
    if (['bothEdited', 'laterOnly', 'allBack', 'reset'].includes(key)) {
      await openCoach();
      check(key + ' 抽屉按钮', await coachBtns(), key === 'bothEdited' || key === 'laterOnly' ? '回到原计划' : '');
      if (key === 'reset') {
        console.log(await flat(BOX));
        check('只退今天后不再写今天休息', (await flat(BOX + ' h3')).includes('休息'), false);
      }
      if (key === 'laterOnly' && await coachBtns()) {
        console.log(await flat(BOX));
        await shot('coach-later');
        // 点它：发的是整份退回；退完按钮没了，焦点还在抽屉里
        Object.assign(r.api, data.allBack);
        await ev(`{ const f = window.fetch; window.fetch = (u, o) => String(u).includes('/api/gym/coach/reset') ? (window.__reset = o.body, Promise.resolve(Response.json({ n: 0 }))) : f(u, o); }`);
        await tap('回到原计划', BOX);
        await until(`window.__reset && ![...document.querySelectorAll('${BOX} button')].some(b => b.innerText.trim() === '回到原计划')`);
        check('整份退回', await ev('__reset'), '{}');
        check('退完焦点还在抽屉', await ev(`!!document.activeElement.closest('${BOX}')`), true);
      }
      await shut();
    }
    if (key in OFF) {
      const [head, acts] = OFF[key];
      check(key + ' 主卡', await text('.gy-hero h2'), head);
      check(key + ' 入口', await flat('.gy-hero .gp-acts button'), acts);
      const detail = await plan('2026-11-30');
      check(key + ' 日程', detail, key === 'stopped' ? '今天休息' : title);
      check(key + ' 别的日子不写这句', (await plan('2026-12-01')).startsWith('这天的动作单到时候再排'), true);
    }
    if (key === 'stopped') {
      check('停练那格的画法', await ev("[...document.querySelectorAll('.gp-days li')].map(x => +!!x.querySelector('.gy-fig.stop .gy-pause')).join('')"), '1000000');
      check('停练不提示下次练', await nexts(), 0);
    }
    if (key === 'planned') check('要练的日子标出下一次练的肌肉', await nexts() > 0, true);
    if (key in OFF) {
      await open('#/');
      const home = await text('.hm-gym'), heading = key === 'stopped' ? '今天休息' : title.replace(' 25 分钟', ''), [, , at, head, acts] = OFF[key];
      console.log(home, await text('.hm-study .ai'));
      check(key + ' 主页标题', await text('.hm-gym h2'), heading);
      check(key + ' 主页入口', await text('.hm-gym a[href="#/gym/train"] span'), nx.open ? '结束训练' : '看看');
      check(key + ' 主页说明', /今天在练|开练/.test(home), false);
      if (key === 'stopped') console.log(await ev("import('/pages/lesson.js').then(m=>m.routeNext('p1'))"));
      await shot('home-' + key);
      await click('.hm-gym a[href="#/gym/train"]');
      await until(`${READY} && location.hash === '${at}'`);
      await locked(key);
      console.log(await flat('.gy-hero'));
      check(key + ' 训练页', await text('.gy-hero h2'), head);
      if (key === 'stopped') await shot('train');
      check(key + ' 训练页按钮', await flat('.gy-hero .gp-acts button'), acts);
      check('停练没有记组的入口', await ev("document.querySelectorAll('.gy-hero input').length") + (/做完这组|调整|开练|接着练/.test(acts) ? 1 : 0), 0);
    }
    if (key === 'pain') {
      await gym('#/gym/train');
      await locked(key);
      const x = nx.pairs.flatMap(p => [p.a, p.b]).find(x => x?.stopped);
      await ev(`document.querySelector('.gy-reel button[data-f="${x.id}"]').click()`);
      await until("document.querySelector('.gy-hero .gy-big.word')");
      console.log(await flat('.gy-hero'));
      check('停掉的动作写先不练', await text('.gy-hero .gy-big.word'), '先不练');
      check('完成禁用', await flat('.gy-hero .gp-acts button'), '下一个|撤销上一组');
      check('加组禁用', await ev("document.querySelectorAll('.gy-hero input').length"), 0);
    }
    if (key === 'planned' || key === 'open' || key === 'pain') {
      await open('#/');
      check(key + ' 主页入口', await text('.hm-gym a[href="#/gym/train"] span'), key === 'planned' ? '开练' : '接着练');
    }
  }
  Object.assign(r.api, structuredClone(data.planned));
  r.api['/api/gym/next'].pairs.forEach((p, i) => { p.a.rir = i ? undefined : 2; }); // 只有第一个动作带 rir
  await open('#/gym');
  const steps = await plan('2026-11-30');
  console.log(steps);
  check('只有带 rir 的写力气', (steps.match(/留 \S+ 次力气/g) || []).join(), '留 2 次力气');
  Object.assign(r.api, structuredClone(data.planned));
  const days = r.api['/api/gym/next'].week.days;
  days[0].state = 'unknown';
  days[1] = null;
  days[2].mode = 'cardio';
  days[2].minutes = -1;
  days[3].mode = 'rest';
  await r.open([1440, 900], { hash: '#/gym', settle: false });
  await until("document.querySelector('.gp-days') || __errs.length");
  check('陌生状态', await cell(1), '周一，没读到');
  check('坏记录不挡后续', await cell(7), '周日，腿，还没练');
  check('坏记录那格', await cell(2), '周二，没读到');
  check('坏分钟', await cell(3), '周三，有氧，还没练');
  check('后续休息', await cell(4), '周四，休息');
  check('坏数据不报错', await ev('__errs.length'), 0);
  // 新学习页：回测卡不在「正在取」了才算开好
  const due = '/api/learn/due', CARD = '#app .k-card.', SHEET = 'dialog[open]';
  const learn = async () => { await r.open([1440, 900], { hash: '#/learn', settle: false }); await until(`document.querySelector('${CARD}due') && !document.querySelector('#app .k-load') || __errs.length`); };
  const asked = () => ev(`__asks.filter(p => p === '${due}').length`);
  const btns = async root => (await flat(root + ' button')).split('|').filter(Boolean).join('|');
  r.api[due] = data.empty;
  for (const key of ['only', 'first', 'part', 'full', 'end', 'insert']) {
    r.api['/api/route'] = data[key];
    if (key === 'only') {
      await r.open([1440, 900], { hash: '#/learn', settle: false });
      await until("document.querySelector('#app .k-state') || __errs.length");
      console.log(key, await flat('#app'));
      check('只有编码课', (await flat('#app')).includes('学习路线里只有编码课，没有别的步'), true);
      continue;
    }
    await learn();
    const next = await flat(CARD + 'next');
    console.log(key, next, '‖', await flat(CARD + 'today'));
    if (key === 'part' || key === 'full') await shot(key);
    check(key + ' 周数', (await flat(CARD + 'route')).startsWith('2 周路线'), true);
    if (key === 'part') check('下一项', /^下一步.*本周全部 3 步 复述 /.test(next), true);
    if (key === 'part') {
      r.api['/api/lessons/catalog'] = data.catalog;
      await tap('全部课', CARD + 'route');
      await until(`document.querySelector('${SHEET} .k-note')`);
      check('目录', await flat(SHEET + ' .k-note'), '不在 2 周路线里的课也从这里进');
    }
    if (key === 'end') check('全完成', next.includes('2 周路线全部走完了'), true);
    if (key === 'full') {
      check('今天完成', next.includes('今天的 2 步学完了'), true);
      check('不高亮已完成', next.includes('明天从这里开始：练习') && !next.startsWith('下一步'), true);
      const card = await flat(CARD + 'due');
      check('回测提示', card.includes('实验'), false);
      check('空队列', card, '要回头看 没有要回头看的');
      check('空队列没有开始回测', await btns(CARD + 'due'), '');
    }
  }
  r.api['/api/route'] = data.part;
  // 答一张费曼卡：揭晓 → 稳过，或者 卡壳了
  const answer = async (say = '稳过，拉长间隔') => {
    await tap('开始回测', CARD + 'due');
    await until(`document.querySelector('${SHEET} .quiz')`);
    check('费曼卡', (await flat(SHEET + ' .quiz')).includes('讲给别人听'), true);
    await tap('先在脑中想 10 秒，再揭晓答案', SHEET);
    await until(`[...document.querySelectorAll('${SHEET} button')].some(b => b.innerText.trim() === '${say}')`);
    await tap(say, SHEET);
  };
  r.api[due] = data.due;
  await learn();
  await answer();
  await until(`document.querySelector('${SHEET} .miss')`);
  check('提交失败', await flat(SHEET + ' .miss p'), '这张没记上，答案还在。');
  check('失败小结', await btns(SHEET), '再记一次'); // 没记上：只能再记，没有「下一张」「完成这一轮」
  check('有没记上的不说完成', /做完了|稳过，/.test(await flat(SHEET + ' .after')), false);
  check('没记上的还在回测卡上', (await flat(CARD + 'due')).includes('今天 1 张'), true);
  // 再记一次记上了（后端记上后，这张就不在到期的里面了）
  await ev(`{ const f = window.fetch; window.fetch = (url, opt) => String(url).startsWith('${due}/grade') ? Promise.resolve(Response.json(${JSON.stringify(data.grade)})) : f(url,opt); }`);
  r.api[due] = data.empty;
  await tap('再记一次', SHEET);
  await until(`document.querySelector('${SHEET} .verdict')`);
  check('提交成功', await flat(SHEET + ' .verdict'), '稳过，1 天后（12 月 1 日）再问');
  await tap('完成这一轮', SHEET);
  await until(`document.querySelector('${SHEET} .quiz > .q')?.innerText.includes('做完了')`);
  check('全记上才说完成', await flat(SHEET + ' .quiz > .q'), '这一轮做完了，1 张里稳过 1 张');
  check('全记上小结', await flat(SHEET + ' .quiz > .k-note'), '稳过的隔更久再问，卡壳的明天再来。');
  check('做完后的按钮', await btns(SHEET + ' .quiz'), '回到学习页');
  // 卡壳了：发的是没答上，回话说明天再问，小结不算稳过
  r.api[due] = data.due;
  await learn();
  await ev(`{ const f = window.fetch; window.fetch = (url, opt) => String(url).startsWith('${due}/grade') ? (window.__grade = JSON.parse(opt.body), Promise.resolve(Response.json(${JSON.stringify(data.stuck)}))) : f(url,opt); }`);
  await answer('卡壳了，明天再问');
  r.api[due] = data.empty;
  await until(`document.querySelector('${SHEET} .verdict')`);
  check('卡壳发出去的', await ev('__grade.ok'), false);
  check('卡壳的回话', await flat(SHEET + ' .verdict'), '记下了，明天（12 月 1 日）再问一次');
  await tap('完成这一轮', SHEET);
  await until(`document.querySelector('${SHEET} .quiz > .q')?.innerText.includes('做完了')`);
  check('卡壳不算稳过', await flat(SHEET + ' .quiz > .q'), '这一轮做完了，1 张里稳过 0 张');
  // 同一天记第二次：这回点了卡壳，回来的还是第一次的「稳过」，页面照后端的写
  r.api[due] = data.due;
  await learn();
  await ev(`{ const f = window.fetch; window.fetch = (url, opt) => String(url).startsWith('${due}/grade') ? Promise.resolve(Response.json(${JSON.stringify(data.again)})) : f(url,opt); }`);
  await answer('卡壳了，明天再问');
  r.api[due] = data.empty;
  await until(`document.querySelector('${SHEET} .verdict')`);
  check('记第二次的回话', await flat(SHEET + ' .verdict'), '这张今天记过一次，按第一次的算：稳过，1 天后（12 月 1 日）再问');
  r.api[due] = data.many;
  await learn();
  check('超过六题', (await flat(CARD + 'due')).startsWith('要回头看 今天 6 张，后面还有 2 张'), true);
  await tap('开始回测', CARD + 'due');
  await until(`document.querySelector('${SHEET} .quiz')`);
  console.log(await flat(SHEET + ' .quiz'));
  check('一轮六张', (await flat(SHEET + ' .quiz')).startsWith('第 1 / 6 张'), true);
  for (const [bad, says] of [[null, '要回头看 读不到回测卡，稍后会自动再试 再试一次'], [{ ...data.due, cards: [null] }, '要回头看 有 1 张读不出来']]) {
    r.api[due] = bad;
    await learn();
    check('回测缺项', await flat(CARD + 'due'), says);
  }
  r.broken.add(due);
  await learn();
  check('读取失败', await flat(CARD + 'due'), '要回头看 读不到回测卡，稍后会自动再试 再试一次');
  let n = await asked();
  await tap('再试一次', CARD + 'due');
  await until(`__asks.filter(p => p === '${due}').length > ${n} && document.querySelector('${CARD}due .k-btn, ${CARD}due button')?.innerText.includes('再试一次')`);
  check('重试失败', await flat(CARD + 'due'), '要回头看 读不到回测卡，稍后会自动再试 再试一次');
  // 第一次没读到、重试读到了：不再写读不到，卡上照实写有几张
  for (const [name, queue, says] of [['有题', data.due, '要回头看 今天 1 张'], ['没有到期题', data.empty, '要回头看 没有要回头看的']]) {
    r.broken.add(due);
    r.api[due] = queue;
    await learn();
    check(name + ' 先没读到', await flat(CARD + 'due'), '要回头看 读不到回测卡，稍后会自动再试 再试一次');
    r.broken.delete(due);
    await tap('再试一次', CARD + 'due');
    await until(`!document.querySelector('${CARD}due').innerText.includes('读不到') && !document.querySelector('${CARD}due .k-load')`);
    const card = await flat(CARD + 'due');
    console.log(name, card);
    check(name + ' 重试成功提示清掉', card.includes('读不到'), false);
    check(name + ' 重试成功按钮', card.startsWith(says), true);
    check(name + ' 重试成功能不能开始', await btns(CARD + 'due'), name === '有题' ? '开始回测' : '');
  }
} finally { await r.close(); }
assert.deepEqual(errors, []);
