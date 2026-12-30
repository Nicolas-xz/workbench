// 健身页：读不到、慢、空、最长的字、五种尺寸、过零点、存失败、连点、撤销搭着别的操作、旧链接。假后台在 gym_coach_fake.mjs，全是编的数据。
import assert from 'node:assert/strict';
import { scene as makeScene } from './gym_coach_fake.mjs';
import { AUDIT, BOX, COACH, HERO, LOG, SHUT, TOAST, adj, boot, br, clock, doSet, endIt, ev, has, hasNot, lat, local, mine, page, plus, press, s, saved, sent, settled, size, still, tap, text, there, twice, until, wait } from './gym_rig.mjs';

const it = boot('gym-page-ui-');
const API = { next: '/api/gym/next', volume: '/api/gym/volume', body: '/api/body', week: '/api/week', coach: '/api/gym/coach' };
const SIZES = [[1440, 900], [1280, 720], [1024, 768], [390, 844], [375, 667]];
const push = () => ev(`void dispatchEvent(new CustomEvent('live',{detail:'gym'}))`); // 后台推来一次「健身变了」，页面就重读
const again = async () => { const n = s.asked.length; await push(); await settled(() => s.asked.length > n, '重读'); await still(); };
const card = c => text('.' + c), CARD = `document.querySelector('.gy-hero')&&!document.querySelector('.gy-hero .k-load')`;
const reset = COACH + '/reset', GONE = '/api/gym/unavailable';
const alts = () => [{ ...makeScene('A').next.pairs[0].a, id: 'straight_arm_pulldown', zh: '直臂下压', weight: 10, alts: [] }];
const withAlts = x => { x.next.pairs[0].a.alts = alts(); };
const title = () => text(HERO + ' h2');
const reps = () => s.log.d2?.sets.lat_pulldown?.length || 0;

// ---- 读 ----
it('第一次就读不到：每张卡各写各的，不写成「没有」；自己再读就回来', async () => {
  await page('A', { tweak: x => { x.broken = new Set(Object.values(API)); }, ready: `document.querySelector('.gy-hero.k-card')&&!document.querySelector('.k-load')` });
  await has('今天的训练没读到，记过的组都还在', HERO);
  await has('没读到，稍后会自己再读', '.gp-body');
  await has('没读到', '.gy-week');
  await has('身体数据没读到，不影响训练', '.gy-act');
  assert.doesNotMatch(await text('.pg-gym'), /休息|没有记录|没有排|手表没有|练完了|还没设/);
  assert.equal(await there('开练'), false);
  s.broken.clear();
  await again();
  await has('开练', HERO);
  await has('千卡', '.gy-act');
  assert.doesNotMatch(await text('.pg-gym'), /没读到/);
});

it('每个接口单独断一次：别的卡照常；断的那张写没读到，好了自己回来', async () => {
  const WHERE = { next: [HERO, '今天的训练没读到'], volume: ['.gp-body', '没读到，稍后会自己再读'], body: ['.gy-act', '身体数据没读到'], coach: ['.gy-coach', '教练没读到，稍后会自己再读'] };
  for (const k of Object.keys(API)) {
    await page('A', { tweak: x => { x.broken.add(API[k]); } });
    if (WHERE[k]) await has(WHERE[k][1], WHERE[k][0]);
    if (k !== 'next') { assert.ok(await there('开练', HERO), k); assert.match(await card('gy-week'), /\d \/ 5 次/); }
    else { await has('千卡', '.gy-act'); }
    if (k === 'week') assert.doesNotMatch(await text(HERO), /14:00/); // 路过
    s.broken.clear();
    await again();
    await until(`!document.querySelector('.pg-gym').innerText.includes('没读到')`, `${k} 自己回来`);
    if (k === 'week') await has('14:00', HERO); // 路过
  }
});

it('回了 200 但样子不对（{ok:false}、空的、null）：和没读到一样写，不当成「没有」', async () => {
  for (const odd of [{ ok: false }, {}, null]) {
    await page('A', { tweak: x => { x.odd = Object.fromEntries(Object.values(API).map(u => [u, odd])); }, ready: `document.querySelector('.gy-hero.k-card')&&!document.querySelector('.k-load')` });
    await has('今天的训练没读到，记过的组都还在', HERO);
    await has('没读到，稍后会自己再读', '.gp-body');
    await has('身体数据没读到，不影响训练', '.gy-act');
    assert.doesNotMatch(await text('.pg-gym'), /休息|没有记录|没有排|手表没有|练完了|还没设/);
    s.odd = null;
    await again();
    await has('开练', HERO);
  }
});

it('看着的时候断线：先留着上次的并说一声，连上就收掉', async () => {
  await page('A');
  s.broken = new Set(Object.values(API));
  await again();
  await has('暂时读不到最新的，先看上次读到的', '.gy-stale');
  assert.equal(await title(), '背');
  assert.ok(await there('开练', HERO));
  s.broken.clear();
  await again();
  await until(`!document.querySelector('.gy-stale')`);
});

it('还没读到：写「正在取」，不写没读到；读完之前不登记定时刷新', async () => {
  const { identifier } = await br.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.IV=[];{const f=setInterval;window.setInterval=(g,ms,...a)=>{IV.push(ms);return f(g,ms,...a)}}` });
  try {
    await page('A', { tweak: x => { x.slow[API.next] = 1200; }, ready: `document.querySelector('.gy-hero .k-load')` });
    await has('正在取今天的训练', HERO);
    assert.doesNotMatch(await text('.pg-gym'), /没读到|休息/);
    const mineOnly = `IV.filter(ms=>[500,20000].includes(ms)).length`; // 这两个间隔只有本页用
    assert.equal(await ev(mineOnly), 0);
    await until(CARD);
    await until(`${mineOnly}===2`, '读完才登记');
  } finally { await br.cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier }); }
});

it('慢回来的旧数据不盖新的；重读还没回来时点的那一下不丢', async () => {
  await page('A');
  s.slow['/api/body'] = 900; // 这一次读到的是「喝了 0 瓶」，晚回来
  await push();
  await wait(150);
  s.slow = {};
  await tap('喝一瓶', '.gy-water');
  await has('0.5 / 2 L', '.gy-water');
  await wait(1000); // 晚回来的那份已经到了
  assert.match(await text('.gy-water'), /0\.5 \/ 2 L/, '晚回来的旧数据盖掉了新的');
  s.slow['/api/body'] = 1600;
  await tap('喝一瓶', '.gy-water');
  await settled(() => sent('/api/body/water').length === 2, '存第二瓶');
  await wait(650); // 存好了、正在重读；隔得够开，不算手抖
  await tap('喝一瓶', '.gy-water');
  await settled(() => sent('/api/body/water').length === 3, '第三瓶没丢');
  s.slow = {};
  await has('1.5 / 2 L', '.gy-water');
  await wait(1700);
  await has('1.5 / 2 L', '.gy-water');
});

it('正在重读时换一天：晚回来的原来那天不盖掉刚选的', async () => {
  // 要用网址不同的两次读：同一个网址浏览器会让后一次等前一次，乱不了序
  await page('A');
  const was = await title(), n = s.asked.length;
  s.slow['/api/gym/next'] = 2500;
  await push();
  await settled(() => s.asked.slice(n).includes('/api/gym/next'), '原来那天在读');
  s.slow = {};
  await tap('换一天', HERO);
  await tap('胸', BOX);
  await until(`document.querySelector('${HERO} h2')?.innerText.startsWith('胸')`);
  const now = await title();
  assert.notEqual(now, was);
  await wait(2700); // 原来那天的已经到了
  assert.equal(await title(), now, '晚回来的原来那天盖掉了刚选的');
});

it('后台来了新数据就重画：键盘焦点还在原来那个按钮上', async () => {
  for (const [name, at] of [['换一天', HERO], ['喝一瓶', '.gy-water'], ['哪里疼', '.gp-stop']]) {
    await page('A');
    const on = `[document.activeElement?.innerText?.trim(), document.activeElement?.getAttribute?.('aria-label')].includes(${JSON.stringify(name)})`;
    await ev(`[...document.querySelector(${JSON.stringify(at)}).querySelectorAll('button')].find(b=>[b.innerText.trim(),b.getAttribute('aria-label')].includes(${JSON.stringify(name)})).focus()`);
    assert.ok(await ev(on), `${name} 拿得到焦点`);
    s.next.minutes += 7;
    s.mine.water += 500;
    await again();
    await has(`约 ${s.next.minutes} 分钟`, HERO);
    assert.ok(await ev(on), `${name}：重画以后焦点掉了`);
  }
});

const cup = '.gy-water', WATER = '/api/body/water';
it('喝水存得慢：隔开点两下记两瓶，手抖连点只记一瓶，被挡的那下说出来；减一瓶也一样', async () => {
  let open;
  const hold = () => { s.hold = new Promise(ok => { open = () => { s.hold = null; ok(); }; }); };
  await page('A');
  hold();
  await tap('喝一瓶', cup);
  await wait(1200);
  await tap('喝一瓶', cup);
  await has('第 2 瓶也记着，正在存', TOAST);
  open();
  await has('1 / 2 L', cup);
  await has('喝了两瓶，1 L', TOAST);
  assert.equal(s.mine.water, 1000);
  await tap('撤销', TOAST);
  await has('撤销了两瓶', TOAST);
  assert.equal(s.mine.water, 0);
  await wait(650);
  await tap('喝一瓶', cup);
  await wait(700);
  await tap('喝一瓶', cup);
  await has('1 / 2 L', cup);
  // 减：隔开两下减两瓶
  await wait(650);
  hold();
  await tap('撤销一瓶', cup);
  await wait(700);
  await tap('撤销一瓶', cup);
  open();
  await has('0 / 2 L', cup);
  assert.deepEqual([s.mine.water, sent(WATER + '/undo').length], [0, 4]);
  // 已经存完了才手抖：也只记一瓶，照说，撤销还在
  await wait(650);
  await twice(250, '喝一瓶', cup);
  await has('点得太快，多点的那下没算', TOAST);
  await wait(500);
  assert.equal(s.mine.water, 500);
  await tap('撤销', TOAST);
  await has('0 / 2 L', cup);
});

it('两瓶里前一瓶没存上：不能只说「喝了一瓶」，要说还有没存上的；再点一次就不提了', async () => {
  await page('A');
  let open;
  s.hold = new Promise(ok => { open = ok; });
  s.mute = [WATER, false, 1, 400]; // 只有第一瓶后台不收
  await tap('喝一瓶', cup);
  await wait(700);
  await tap('喝一瓶', cup);
  s.hold = null;
  open();
  await has('喝了一瓶，0.5 L。记喝水还没存上，再点一次', TOAST);
  assert.equal(s.mine.water, 500);
  await wait(650);
  await tap('喝一瓶', cup);
  await has('1 / 2 L', cup);
  await hasNot('没存上', TOAST);
});

// 存东西等 15 秒没回音就放弃：测试里等不了那么久，改成半秒
const hasty = () => ev(`(()=>{const f=AbortSignal.timeout.bind(AbortSignal);AbortSignal.timeout=ms=>f(ms===15000?500:ms)})()`);
// 一共交了几下、几个号
const rids = (p = WATER) => { const v = sent(p).map(b => b.request_id); return [v.length, new Set(v).size]; };
it('喝水没回音：拿原来那个号再交一次来确认，存没存上都只多一瓶，不叫再点', async () => {
  await page('A', { tweak: x => { x.mine.water = 500; } });
  await hasty();
  for (const [stored, litre] of [[true, '1'], [false, '1.5']]) {
    s.posts.length = 0;
    s.mute = [WATER, stored, 1];
    s.slow['/api/body'] = 300; // 重读太快的话下面第一句只显示 40 毫秒左右，隔 40 毫秒看一次会漏掉
    await tap('喝一瓶', cup);
    await has('没有回音，正在看存上没有', TOAST);
    await has('喝了一瓶，0.5 L', TOAST);
    s.slow = {};
    assert.doesNotMatch(await text(TOAST), /再点|没存上/);
    await has(`${litre} / 2 L`, cup);
    assert.deepEqual(rids(), [2, 1]);
    assert.equal(sent(WATER)[0].day, plus(0));
    await wait(650);
  }
  s.posts.length = 0;
  s.mute = [WATER + '/undo', true, 1];
  await tap('撤销一瓶', cup);
  await has('撤销了一瓶', TOAST);
  await has('1 / 2 L', cup);
  assert.deepEqual(rids(WATER + '/undo'), [2, 1]);
  // 新点的一下是新的号
  await wait(650);
  await tap('喝一瓶', cup);
  await has('1.5 / 2 L', cup);
  await wait(650);
  await tap('喝一瓶', cup);
  await has('2 / 2 L', cup);
  assert.deepEqual(rids(), [2, 2]);
});

it('喝水连着两次没回音，另一台设备刚好记过一瓶：不认成自己的；留在本机，连上拿原号补存', async () => {
  await page('A');
  await hasty();
  s.mute = [WATER, false];
  await tap('喝一瓶', cup);
  s.mine.water += 500; // 另一台设备
  await has('没有回音，正在看存上没有', TOAST);
  await has('记喝水：没有回音，先留在这台设备上，连上会自己补存，不用再点', TOAST);
  await has('0.5 / 2 L', cup);
  await has('一瓶还没存上', cup);
  assert.doesNotMatch(await text(TOAST), /喝了/);
  // 别的事存上了，不带「再点一次」
  await tap('哪里疼', '.gp-stop');
  await tap('膝盖', BOX);
  await has('膝盖先停着', TOAST);
  assert.doesNotMatch(await text(TOAST), /再点/);
  s.mute = null;
  await push();
  await has('补记了一瓶水', TOAST);
  await has('1 / 2 L', cup);
  await hasNot('还没存上', cup);
  assert.equal(rids()[1], 1);
  assert.equal(await ev(`localStorage.getItem('workbench-water')`), null);
  await again();
  assert.equal(s.mine.water, 1000);
});

it('喝水没回音就刷新、过零点、断网再连上：还是原来那个号，算在点的那天', async () => {
  await page('A');
  await hasty();
  s.mute = [WATER, true]; // 其实存上了
  await tap('喝一瓶', cup);
  await settled(() => sent(WATER).length === 1, '交了一次');
  await ev('location.reload()'); // 连确认都没来得及
  await settled(() => sent(WATER).length >= 2, '进页就拿原号再交');
  await until(`document.querySelector('.gy-water .gy-count')`);
  assert.equal(s.mine.water, 500);
  s.mute = null;
  await ev('location.reload()');
  await has('补记了一瓶水', TOAST);
  await has('0.5 / 2 L', cup);
  assert.deepEqual([rids()[1], s.mine.water], [1, 500]);
  // 断网：请求发不出去
  await hasty();
  s.posts.length = 0;
  await ev(`(()=>{const f=window.fetch;window.fetch=(u,o)=>String(u).includes('/body/water')&&!window.__net?Promise.reject(new TypeError('编的')):f(u,o)})()`);
  await tap('喝一瓶', cup);
  await has('先留在这台设备上', TOAST);
  await clock(1, 0, 5);
  await ev(`void (window.__net=true,dispatchEvent(new Event('online')))`);
  await has('补记了一瓶水，算在点的那天', TOAST);
  assert.deepEqual(sent(WATER).map(b => b.day), [plus(0)]);
});

it('隔开点两瓶，前一瓶没回音：按先后交，说两瓶；都没回音就写两瓶还没存上，再撤一瓶也排在后面', async () => {
  await page('A');
  await hasty();
  s.mute = [WATER, false, 1];
  await tap('喝一瓶', cup);
  await wait(700);
  await tap('喝一瓶', cup);
  await has('1 / 2 L', cup);
  assert.equal(rids()[1], 2);
  await wait(650);
  s.mute = [WATER, false];
  await tap('喝一瓶', cup);
  await wait(700);
  await tap('喝一瓶', cup);
  await has('两瓶还没存上', cup);
  for (const [w, h] of [[1912, 914], [1440, 900], [1280, 800], [1001, 800], [390, 844]]) { // 卡窄的时候，标题不能被挤成竖排
    await size(w, h);
    await still();
    assert.ok(await ev(`document.querySelector('.gy-water h2').offsetHeight`) <= 20, `${w}：「喝水」被挤成两行`);
    assert.deepEqual(await ev(AUDIT), [], `${w}`);
  }
  await wait(650);
  await tap('撤销一瓶', cup);
  await wait(700);
  assert.equal(sent(WATER + '/undo').length, 0); // 前面的还没存上，先撤会撤错
  s.mute = null;
  await push();
  await has('1.5 / 2 L', cup);
  await hasNot('还没存上', cup);
  assert.equal(s.mine.water, 1500);
});

// 本机欠着的：上次点了没有准话，留到现在
const owe = list => ev(`localStorage.setItem('workbench-water',${JSON.stringify(JSON.stringify(list))})`);
const daysOf = p => sent(p).map(b => b.day);
it('补交昨天欠的那瓶不算进这次：说喝了一瓶，另说补记了；撤销只撤这次的一瓶', async () => {
  await page('A', { tweak: x => { x.mine.water = 500; } });
  await owe([{ id: 'old-a', dir: 1, day: plus(-1), bad: true }]);
  await tap('喝一瓶', cup);
  await has('喝了一瓶，0.5 L。补记了一瓶水，算在点的那天', TOAST);
  await has('1 / 2 L', cup);
  assert.deepEqual(daysOf(WATER), [plus(-1), plus(0)]);
  await tap('撤销', TOAST);
  await has('撤销了一瓶', TOAST);
  await has('0.5 / 2 L', cup);
  await wait(300);
  assert.deepEqual([daysOf(WATER + '/undo'), s.mine.water], [[plus(0)], 500]);
});

it('欠着的补上了、这一瓶没回音：补上的当时就说，下一次的数不接着加', async () => {
  await page('A', { tweak: x => { x.mine.water = 500; } });
  await hasty();
  await owe([{ id: 'old-a', dir: 1, day: plus(0), bad: true }]);
  s.mute = (p, b) => (p === WATER && b.request_id !== 'old-a' ? [false] : null);
  await tap('喝一瓶', cup);
  await has('记喝水：没有回音，先留在这台设备上，连上会自己补存，不用再点。之前欠的已补记了一瓶水', TOAST);
  await has('1 / 2 L', cup);
  await has('一瓶还没存上', cup);
  s.mute = null;
  await wait(650);
  await tap('喝一瓶', cup);
  await has('喝了一瓶，0.5 L。补记了一瓶水', TOAST);
  await has('2 / 2 L', cup);
  await tap('撤销', TOAST);
  await has('1.5 / 2 L', cup);
  await wait(300);
  assert.deepEqual([sent(WATER + '/undo').length, s.mine.water], [1, 1500]);
});

it('头一次交就回 502：不管其实存上没有，拿原来那个号再问一次，都只多一瓶；一直 502 就留着，好了自己补', async () => {
  await page('A', { tweak: x => { x.mine.water = 500; } });
  for (const [stored, litre] of [[true, '1'], [false, '1.5']]) {
    s.posts.length = 0;
    s.mute = [WATER, stored, 1, 502];
    await tap('喝一瓶', cup);
    await has('喝了一瓶，0.5 L', TOAST);
    await has(`${litre} / 2 L`, cup);
    assert.deepEqual(rids(), [2, 1]);
    assert.equal(await ev(`localStorage.getItem('workbench-water')`), null);
    await wait(650);
  }
  for (const [stored, litre] of [[true, '2'], [false, '2.5']]) { // 再问也是 502：说不准，留着号，不叫再点
    s.posts.length = 0;
    s.mute = [WATER, stored, 0, 502];
    await tap('喝一瓶', cup);
    await has('先留在这台设备上，连上会自己补存，不用再点', TOAST);
    await has('一瓶还没存上', cup);
    s.mute = null;
    await push();
    await has('补记了一瓶水', TOAST);
    await has(`${litre} / 2 L`, cup);
    await hasNot('还没存上', cup);
    assert.equal(rids()[1], 1);
    await wait(650);
  }
  s.posts.length = 0;
  s.mute = [WATER + '/undo', true, 1, 502];
  await tap('撤销一瓶', cup);
  await has('撤销了一瓶', TOAST);
  await has('2 / 2 L', cup);
  assert.deepEqual(rids(WATER + '/undo'), [2, 1]);
  // 后台说清楚了不收（4xx）：没存上就是没存上，不留号
  await wait(650);
  s.mute = [WATER, false, 1, 400];
  await tap('喝一瓶', cup);
  await has('记喝水：没存上，再点一次', TOAST);
  await hasNot('还没存上', cup);
  assert.equal(await ev(`localStorage.getItem('workbench-water')`), null);
});

it('隔开点三下，中间那下断网：说喝了两瓶、补记一瓶，撤销撤两瓶；三下都断，连上后再点只算那一下', async () => {
  await page('A');
  let open;
  const three = async () => { for (let i = 0; i < 3; i++) { await tap('喝一瓶', cup); await wait(700); } };
  s.hold = new Promise(ok => { open = ok; });
  s.mute = (p, b) => (p === WATER && b.request_id !== sent(WATER)[0].request_id && sent(WATER).filter(x => x.request_id === b.request_id).length < 3 && rids()[1] === 2 ? [false] : null); // 第二个号头两次都断
  await three();
  await hasty(); // 第一下还压着，压着的那次不受影响
  s.hold = null;
  open();
  await has('喝了两瓶，1 L。补记了一瓶水', TOAST);
  await has('1.5 / 2 L', cup);
  await tap('撤销', TOAST);
  await has('撤销了两瓶', TOAST);
  await has('0.5 / 2 L', cup);
  assert.equal(sent(WATER + '/undo').length, 2);
  s.posts.length = 0;
  s.mute = [WATER, false];
  await wait(650);
  await three();
  await has('3 瓶还没存上', cup);
  s.mute = null;
  await tap('喝一瓶', cup);
  await has('喝了一瓶，0.5 L。补记了 3 瓶水', TOAST);
  await has('2.5 / 2 L', cup);
  assert.equal(rids()[1], 4);
  await tap('撤销', TOAST);
  await has('2 / 2 L', cup);
});

it('正在存的时候连上网去补交旧欠：排在后面的那瓶还归自己说，不算进补记里', async () => {
  await page('A');
  let open;
  s.hold = new Promise(ok => { open = ok; });
  await tap('喝一瓶', cup);
  await settled(() => sent(WATER).length === 1, '第一瓶在路上');
  await ev(`localStorage.setItem('workbench-water',JSON.stringify([{id:'old-a',dir:1,day:${JSON.stringify(plus(-1))},bad:true},...JSON.parse(localStorage.getItem('workbench-water'))]))`);
  await ev(`void dispatchEvent(new Event('online'))`);
  await wait(700);
  await tap('喝一瓶', cup);
  s.hold = null;
  open();
  await has('补记了一瓶水，算在点的那天。喝了两瓶，1 L', TOAST); // 补记排在第二瓶前面，先说
  assert.deepEqual([rids(), s.mine.water], [[3, 3], 1000]);
});

it('零点前点的，过了零点再按撤销：撤的是点的那天那瓶，不动今天', async () => {
  await page('A');
  await clock(0, 23, 59);
  await tap('喝一瓶', cup);
  await has('喝了一瓶，0.5 L', TOAST);
  await clock(1, 0, 1);
  await tap('撤销', TOAST);
  await has('撤销了一瓶', TOAST);
  assert.deepEqual([daysOf(WATER), daysOf(WATER + '/undo')], [[plus(0)], [plus(0)]]);
});

it('疼、体重存了没回音：重读对得上就算存上，不叫再点', async () => {
  const PAIN = COACH + '/pain', KG = '/api/body/weight';
  await page('A');
  await hasty();
  s.mute = [PAIN, true];
  await tap('哪里疼', '.gp-stop');
  await tap('膝盖', BOX);
  await has('膝盖先停着', TOAST);
  assert.doesNotMatch(await text('body'), /再点|没存上|再试/);
  s.mute = [KG, true];
  await tap('称重', '.gy-weight');
  await ev(`(i=>{i.value='77.4';i.dispatchEvent(new Event('input',{bubbles:true}))})(document.querySelector('${BOX} input[name=kg]'))`);
  await tap('记下', BOX);
  await has('77.4 kg', TOAST);
  await until(SHUT);
});

it('连点「喝一瓶」：正在存的时候再点不算第二次', async () => {
  await page('A');
  let open;
  s.hold = new Promise(ok => { open = ok; });
  await ev(`for(let i=0;i<3;i++)document.querySelector('.gy-water [aria-label=喝一瓶]').click()`);
  await settled(() => sent('/api/body/water').length, '发出去了');
  open();
  await has('0.5 / 2 L', '.gy-water');
  await has('喝了一瓶，0.5 L。点得太快，多点的那下没算', TOAST);
  assert.equal(sent('/api/body/water').length, 1);
});

// ---- 空 ----
it('空的：没设目标、手表没数据、没练过、没排健身，都说清下一步', async () => {
  await page('A', { tweak: x => { x.body = 'new'; Object.assign(x.next, { day: null, kind: null, pairs: [], week: { n: 0, done: 0, days: [] } }); } });
  await has('这周没有排健身', HERO);
  await has('选一天练', HERO);
  await has('设目标', '.gy-weight');
  await has('手表没有数据', '.gy-sleep');
  await has('设了目标，知道一瓶多少，就能在这里记', '.gy-water');
  await tap('选一天练', HERO);
  await tap('腿', BOX);
  await has('今天改练腿', TOAST);
  assert.ok(s.asked.some(u => u === '/api/gym/next?kind=d3'));
});

it('体重：目标读不到叫没读到，不叫没设目标；称重、改目标、撤销一瓶都生效', async () => {
  await page('A', { tweak: x => { x.body = 'gone'; } });
  await has('没读到', '.gy-weight');
  assert.equal(await there('设目标'), false);
  await page('A');
  await tap('称重', '.gy-weight');
  await ev(`(i=>{i.value='78.46'})(document.querySelector('${BOX} [name=kg]'))`);
  await tap('记下', BOX);
  await has('78.5 kg', TOAST);
  assert.deepEqual(sent('/api/body/weight'), [{ day: plus(0), kg: 78.5 }]);
  await has('78.5', '.gy-weight');
  await tap('喝一瓶', '.gy-water');
  await has('喝了一瓶，0.5 L', TOAST);
  await tap('撤销一瓶', '.gy-water');
  await has('0 / 2 L', '.gy-water');
});

// ---- 弹层：填了没存、失败、历史 ----
it('称重没存上：弹层不关、写明能重试、填的还在；再点一次就成', async () => {
  await page('A');
  s.fail = '/api/body/weight';
  await tap('称重', '.gy-weight');
  await ev(`(i=>{i.value='77'})(document.querySelector('${BOX} [name=kg]'))`);
  await tap('记下', BOX);
  await has('没存上，再点一次', BOX);
  assert.equal(await ev(`document.querySelector('${BOX} [name=kg]').value`), '77');
  s.fail = null;
  await tap('记下', BOX);
  await until(SHUT);
  await has('77', '.gy-weight');
});

it('填了没存：Esc、点外面、×、后退都先问；「继续填」字还在，「放弃」才关；历史不多留', async () => {
  await page('A');
  const back = () => ev('history.back()'), i0 = await ev('history.length');
  for (const [how, close] of [['Esc', () => press('Escape')], ['点外面', () => ev(`document.querySelector('${BOX}').click()`)], ['×', () => tap('关上', BOX)], ['后退', back]]) {
    await tap('补记');
    await ev(`(i=>{i.value='41';i.dispatchEvent(new Event('input',{bubbles:true}))})(document.querySelector('.gy-fill input.w'))`);
    await close();
    await has('填了还没保存，确定放弃？', '.gy-quit');
    await tap('继续填', BOX);
    assert.equal(await ev(`document.querySelector('.gy-fill input.w').value`), '41', how);
    await close();
    await tap('放弃', BOX);
    await until(SHUT, how);
    await until('!history.state?.sheet', how + '：历史退回来');
    assert.equal(await ev('location.hash'), '#/gym', how);
  }
  assert.ok(await ev('history.length') <= i0 + 1, '开关几次不越积越多');
});

it('弹层开着点后退只关弹层；弹层开着切页，历史不多留、不留空弹层', async () => {
  await page('A');
  await tap('换一天', HERO);
  await until(`document.querySelector('${BOX}')`);
  await ev('history.back()');
  await until(SHUT);
  assert.equal(await ev('location.hash'), '#/gym');
  await tap('做法', HERO);
  await tap('换一个动作', BOX); // 一层换到另一层不多记一步
  await until(`document.querySelector('${BOX}')?.innerText.includes('换成')`);
  await ev(`location.hash='#/gym/train'`);
  await until(`document.querySelector('.gy-hero.lift')`);
  assert.equal(await ev(`document.querySelectorAll('dialog').length&&!!document.querySelector('dialog.k-sheet')`), false);
  await ev('history.back()');
  await until(`location.hash==='#/gym'&&!history.state?.sheet&&${CARD}`);
  assert.equal(await ev(`!!document.querySelector('dialog.k-sheet')`), false);
});

it('点掉最后一条：恢复完部位弹层自己关，不留空弹层', async () => {
  const P = [['shoulder', '肩'], ['elbow', '手肘'], ['knee', '膝盖']].map(([region, zh]) => ({ region, zh, muscles: [] }));
  await page('A', { tweak: x => { x.next.pains = P; } });
  await tap('哪处好了', '.gp-stop');
  await tap('肩好了', BOX);
  await until(SHUT);
  await tap('手肘好了', '.gp-stop');
  await tap('膝盖好了', '.gp-stop');
  await hasNot('先不练', '.gp-stop');
  assert.equal(await ev(SHUT), true);
});

it('一败一成：失败那句不被成功盖掉，写明是哪件；补上就不再提', async () => {
  await page('A');
  s.fail = COACH + '/pain';
  await tap('哪里疼', '.gp-stop');
  await tap('膝盖', BOX);
  await has('停膝盖：没存上，再点一次', TOAST);
  await tap('喝一瓶', '.gy-water');
  await has('喝了一瓶，0.5 L。停膝盖还没存上，再点一次', TOAST);
  s.fail = null;
  await tap('再存一次膝盖疼', HERO); // 已经先停着，表里不再列它，从主卡那句再试
  await has('膝盖先停着', TOAST);
  assert.doesNotMatch(await text(TOAST), /还没存上/);
});

// ---- 休息、有氧、急性伤、不认识的状态 ----
it('教练叫休息：主卡只有「还想练」一个入口，里面能选回今天原计划；只退今天，能撤销', async () => {
  await page('rest', { tweak: x => { const d = x.next.week.days.find(w => w.day > plus(0)); if (d) d.coached = true; } });
  const acts = (await text(HERO + ' .gp-acts button')).split('|').map(x => x.trim());
  assert.deepEqual(acts, ['还想练', '跟教练说']);
  await tap('还想练', HERO);
  await has('教练让今天休息，选了照原计划练', BOX);
  const later = () => s.next.week.days.filter(w => w.day > plus(0) && w.coached).map(w => w.day), kept = later(), n = s.asked.length;
  await tap('背', BOX);
  await has('今天照原计划练背', TOAST);
  assert.deepEqual(sent(reset), [{ day: plus(0), kind: 'd2' }], '只退今天：字段名和值一字不差，多一个也不行');
  assert.deepEqual(later(), kept, '后面几天教练改的还在');
  assert.ok(s.asked.slice(n).includes('/api/gym/next?kind=d2'), '退完带着这一天重读');
  assert.ok(s.asked.slice(n).includes(COACH), '对话也重读');
  assert.ok(await there('开练', HERO));
  await tap('撤销', TOAST);
  await has('今天休息', HERO);
  assert.deepEqual(sent(reset).at(-1), { undo: 7 }, '撤销编号原样传回');
});

it('今天已经没有要退的（n 是 0）：不说退好了，不给撤销，重读计划和对话', async () => {
  await page('rest');
  s.gone0 = true;
  await tap('还想练', HERO);
  const n = s.asked.length;
  await tap('背', BOX);
  await has('今天没有要退的改动', TOAST);
  assert.equal(await there('撤销', TOAST), false);
  assert.doesNotMatch(await text(TOAST), /照原计划练|已撤销/);
  assert.deepEqual(sent(reset), [{ day: plus(0), kind: 'd2' }]);
  await settled(() => ['/api/gym/next', COACH].every(p => s.asked.slice(n).some(u => u.split('?')[0] === p)), '重读');
  await has('今天休息', HERO);
});

it('点了撤销才发现那份已经不在（n 是 0）：照实说，不写成改回去了', async () => {
  await page('rest');
  await tap('还想练', HERO);
  await tap('背', BOX);
  await has('今天照原计划练背', TOAST);
  s.undos = {};
  await tap('撤销', TOAST);
  await has('没有可撤的了，计划还是现在这样', TOAST);
  assert.equal(await there('撤销', TOAST), false);
  assert.ok(await there('开练', HERO));
});

it('教练叫停的是明天，今天已经练完或没排：那天退不了，照实写、能问教练，不给点了没用的；选别的一天也说真结果', async () => {
  await page('rest:1');
  await tap('还想练', HERO);
  await has('背排在明天，教练让先休息', BOX);
  assert.equal(await there('背', BOX), false, '那天退不了，不列');
  assert.doesNotMatch(await text(BOX), /照原计划/);
  await tap('问教练', BOX);
  await until(`document.querySelector('${BOX} textarea')`);
  assert.deepEqual(sent(reset), []);
  await press('Escape');
  await until(SHUT);
  await tap('还想练', HERO);
  await tap('胸', BOX); // 选别的一天：后端排到明天，页面不说「明天照原计划」，也不去退
  await has('今天改练胸撤销', TOAST);
  await until(`${CARD}&&[...document.querySelectorAll('.gy-hero button')].some(b=>b.innerText.trim()==='开练')`, '能开练');
  assert.deepEqual(sent(reset), []);
});

it('急性伤：哪里都没有能开练的入口、没有劝练的话；旧链接也进不去', async () => {
  for (const at of ['gym', 'gym/train']) for (const [w, h] of [[1440, 900], [390, 844]]) {
    await page('acute', { at, w, h });
    await has('今天先别练', HERO);
    assert.doesNotMatch(await text('.pg-gym'), /开练|接着练|还想练|加练|照常能练|照原计划|换一天|再练一天|要练的/);
    assert.equal(await there('补记'), false);
    await has('去看医生', HERO);
    await has('停练', '.gy-week');
    assert.equal(await ev('location.hash'), '#/gym');
    assert.equal(await there('回到原计划'), false);
    assert.deepEqual(sent(reset), [], '教练改动也是真，但退不了：不发');
  }
  await tap('急性伤好了', HERO);
  await tap('好了，恢复', BOX);
  await has('急性伤恢复了', TOAST);
  assert.ok(await there('开练', HERO));
});

it('急性伤没说清哪里：先点哪里疼，点了才给「急性伤好了」', async () => {
  await page('acute:unclear');
  await has('先点一下哪里疼，再说恢复', HERO);
  assert.equal(await there('急性伤好了', HERO), false);
  await tap('哪里疼', HERO);
  await tap('膝盖', BOX);
  await has('急性伤好了', HERO);
});

it('没给要练几分钟：那半句不写，别的照常', async () => {
  await page('A', { tweak: x => { delete x.next.minutes; } });
  assert.ok(await there('开练', HERO));
  assert.doesNotMatch(await text(HERO), /undefined|约/);
});

it('不认识的状态：当没读到，不给开练，也不写成休息', async () => {
  await page('A', { tweak: x => { x.next.coach = { mode: 'taper', why: '', changes: [], edited: true, note: '', acute: false, cardio_min: null }; } });
  await has('今天练不练没读到，稍后会自己再读', HERO);
  assert.doesNotMatch(await text('.pg-gym'), /开练|休息/);
});

it('周历：停练、休息、有氧几分钟、没有动作、缺字段各是各的；停练不算次数', async () => {
  const days = [['done'], ['stopped', { muscles: [], mode: 'rest', minutes: 0 }], ['planned', { mode: 'rest', minutes: 0, muscles: [] }], ['planned', { mode: 'cardio', minutes: 25, muscles: [] }], ['planned', { mode: 'train', minutes: 0, muscles: [] }], ['planned', { mode: 'train', minutes: 60, muscles: ['back'] }], ['moonlight'], ['planned', { muscles: [] }]];
  await page('rest', { tweak: x => { x.next.week = { n: 5, done: 1, days: days.map(([state, more], i) => ({ day: plus(i - 1), kind: `d${i % 5 + 1}`, state, coached: false, ...more })) }; } });
  const said = await ev(`[...document.querySelectorAll('.gp-days li')].map(e=>e.getAttribute('aria-label').replace(/^周.，/,'')+' '+e.querySelector('b').innerText)`);
  assert.match(said[0], /练过了/);
  assert.equal(said[1], '停练 停练');
  assert.equal(said[2], '休息 休');
  assert.equal(said[3], '有氧 25 分钟，还没练 有氧');
  assert.match(said[4], /不练$/);
  assert.match(said[5], /还没练/);
  assert.equal(said[6], '没读到 没读到');
  assert.equal(said[7], '没读到 没读到', '不知道练还是歇，不猜');
  assert.match(await card('gy-week'), /1 \/ 5 次/);
  assert.equal(await ev(`document.querySelectorAll('.gp-days .gy-pause').length`), 1, '停练不只靠颜色');
  await tap('看这周', '.gy-week');
  await has('有氧 25 分钟', BOX);
});

it('下一次不在今天：写清是哪天，不写成今天；这周练完了能加练', async () => {
  await page('A', { tweak: x => { x.next.day = plus(2); } });
  const [, m, d] = plus(2).split('-').map(Number);
  await has(`下一次，${m} 月 ${d} 日`, HERO);
  assert.doesNotMatch(await text(HERO), /今天/);
  await page('A', { tweak: x => { Object.assign(x.next, { day: null, kind: null, pairs: [] }); x.next.week.done = 5; } });
  await has('本周练完了', HERO);
  assert.ok(await there('加练', HERO));
});

it('练完再加练：今天两节都看得见，写成今天；后面几格一格不动', async () => {
  const cells = () => ev(`[...document.querySelectorAll('.gp-days li')].map(e=>[e.className.includes('now'),e.innerText.replace(/\\s+/g,' ').trim(),e.getAttribute('aria-label')])`), rest = xs => xs.filter(x => !x[0]), now = xs => xs.find(x => x[0]);
  const rows = () => ev(`[...document.querySelectorAll('.gy-daily li')].map(e=>[...e.children].map(c=>c.innerText.trim()))`);
  const after = plus(1);
  await page('A', { tweak: x => { x.log = { d2: { sets: { lat_pulldown: [{ set_no: 1, weight: 40, reps: 10, pain: false }] }, finished: true } }; x.next.day = after; x.next.kind = 'd3'; } });
  const was = await cells();
  assert.match(now(was)[2], /背，练过了$/);
  await tap('换一天', HERO);
  await tap('肩', BOX);
  await has('今天改练肩', TOAST);
  await has('今天，约', HERO);
  assert.doesNotMatch(await text(HERO), /下一次|14:00/, '日程里那个钟点已经练过了');
  let xs = await cells();
  assert.deepEqual(rest(xs), rest(was));
  assert.match(now(xs)[1], /背 ?加肩/);
  assert.match(now(xs)[2], /背，练过了，加练肩，还没练$/);
  await tap('看这周', '.gy-week');
  assert.deepEqual((await rows()).filter((r, i, all) => r[0] === '加练' || all[i + 1]?.[0] === '加练').map(r => [r[1], r[2]]), [['练过了', '背'], ['', '肩']]);
  // 加练也练完：两节都写练过了
  const one = id => ({ sets: { [id]: [{ set_no: 1, weight: 15, reps: 10, pain: false }] }, finished: true });
  await page('A', { tweak: x => { x.log = { d2: one('lat_pulldown'), d4: one('face_pull') }; x.next.day = after; x.next.kind = 'd3'; } });
  xs = await cells();
  assert.match(now(xs)[2], /背，练过了，加练肩，练过了$/);
});

it('有氧：写几分钟；不劝练', async () => {
  await page('cardio');
  await has('轻松有氧 25 分钟', HERO);
  assert.doesNotMatch(await text(HERO), /开练|接着练/);
});

// ---- 改计划、记组、撤销搭着做：已记的组不丢、不重复扣 ----
it('记一组 → 换动作 → 再记一组 → 撤销换动作：两组都在；再撤一组只少一组', async () => {
  await page('A', { at: 'gym/train', tweak: withAlts });
  await doSet();
  await adj('换一个动作');
  await tap('直臂下压', BOX);
  await has('第 1 组，共 3 组', HERO); // 原来 4 组，做过的 1 组扣掉一次
  await doSet();
  await tap('撤销', TOAST);
  await has('后来记的 1 组还留着', TOAST);
  await until(`!JSON.parse(localStorage.getItem('workbench-train')).swap.lat_pulldown`);
  await saved();
  assert.deepEqual([reps(), s.log.d2.sets.straight_arm_pulldown.length], [1, 1]);
  await tap('撤销上一组', HERO);
  await settled(() => !s.log.d2.sets.straight_arm_pulldown, '后来那组撤了');
  assert.equal(reps(), 1);
});

it('记组 → 换动作 → 再换回来：组数不重复扣', async () => {
  await page('A', { at: 'gym/train', tweak: withAlts });
  await doSet();
  await adj('换一个动作');
  await tap('直臂下压', BOX);
  await adj('换一个动作');
  await tap('高位下拉', BOX);
  await has('第 2 组，共 4 组', HERO);
});

it('跳过、加一组、少一组、时间不够：各能撤销，记过的组不动', async () => {
  await page('A', { at: 'gym/train' });
  await doSet();
  for (const [word, sees] of [['加一组', '共 5 组'], ['少一组', '共 3 组']]) {
    await adj(word);
    await has(sees, HERO);
    await tap('撤销', TOAST);
    await has('共 4 组', HERO);
  }
  await adj('这次跳过');
  await has('坐姿划船', HERO + ' h2');
  await tap('撤销', TOAST);
  await has('高位下拉', HERO + ' h2');
  await adj('时间不够');
  await tap('20 分钟', BOX);
  await has('只做前 1 项', TOAST);
  await tap('撤销', TOAST);
  await saved();
  assert.equal(reps(), 1);
  assert.deepEqual((await local()).skip, {});
});

it('店里没有：写进以后不排，能撤销放回来；记过的组还在', async () => {
  await page('A', { at: 'gym/train', tweak: withAlts });
  await doSet();
  await adj('店里没有');
  await tap('以后别排', BOX);
  await has('不再排高位下拉', TOAST);
  await has('直臂下压', '.gy-log');
  await tap('撤销', TOAST);
  await has('高位下拉又排上了', TOAST);
  assert.deepEqual(sent(GONE), [{ exercise_id: 'lat_pulldown' }, { exercise_id: 'lat_pulldown', undo: true }]);
  await saved();
  assert.equal(reps(), 1);
  // 没存上：不变样
  s.fail = GONE;
  await adj('店里没有');
  await tap('以后别排', BOX);
  await has('没存上，再点一次', TOAST);
});

it('交替做：做完一个换另一个，歇 30 秒；一轮做完歇 90 秒；能加减、能跳过', async () => {
  await page('A', { at: 'gym/train', tweak: x => { x.next.pairs[0].b = x.next.pairs[1].a; x.next.pairs.splice(1, 1); } });
  await doSet();
  await has('坐姿划船', HERO + ' h2');
  const left = async () => { const [m, n] = (await text('.gy-rest')).match(/(\d):(\d\d)/).slice(1).map(Number); return m * 60 + n; };
  assert.ok(Math.abs(await left() - 30) <= 2);
  await tap('加 15 秒', HERO);
  assert.ok(Math.abs(await left() - 45) <= 2);
  await doSet();
  await has('高位下拉', HERO + ' h2');
  assert.ok(Math.abs(await left() - 90) <= 2);
  await tap('跳过休息', HERO);
  await until(`!document.querySelector('.gy-rest')`);
});

it('结束存得比弹层退历史还快：留在小结，不会被退回训练页', async () => {
  await page('A', { at: 'gym/train' });
  await doSet();
  await ev(`(()=>{const b=history.back.bind(history);history.back=()=>setTimeout(b,1200)})()`);
  await endIt();
  await has('练完了', HERO);
  await until(`location.hash==='#/gym'`, '网址换成健身页');
  await wait(1500); // 等那一步历史真的退完
  await still();
  await has('练完了', HERO);
  assert.equal(await ev('location.hash'), '#/gym');
});

it('放弃这次再撤销：组原样回来；放弃后又记的接在后面', async () => {
  await page('A', { at: 'gym/train' });
  await doSet();
  await saved();
  await tap('结束', HERO);
  await tap('放弃这次', BOX);
  await has('已记的 1 组会删掉', BOX);
  await tap('确定放弃', BOX);
  await settled(() => !s.log.d2, '后端也没了');
  await tap('撤销', TOAST);
  await has('记的组都放回来了', TOAST);
  assert.equal(reps(), 1);
  assert.ok(await there('接着练', HERO));
});

it('结束 → 小结 → 撤销结束：接着练，组都在；再结束只算一次', async () => {
  await page('A', { at: 'gym/train' });
  await doSet();
  await endIt();
  await has('练完了', HERO);
  await has('一共搬了 480 kg', HERO);
  await tap('一般', HERO);
  await has('今天感觉：一般', HERO);
  assert.deepEqual(sent('/api/gym/feedback'), [{ day: plus(0), state: 'ok' }]);
  await tap('撤销结束', HERO);
  await has('第 2 组，共 4 组', HERO);
  assert.deepEqual([s.log.d2.finished, reps()], [false, 1]);
  await endIt();
  await has('练完了', HERO);
  assert.deepEqual([s.log.d2.finished, reps()], [true, 1]);
});

it('补记：第 1 组重量往下抄，次数空着就是没做；没存上填的还在，存上才算', async () => {
  await page('A');
  await tap('补记');
  const cell = (n, k) => `document.querySelectorAll('.gy-fill li:first-child input.${k}')[${n}]`, put = (n, k, v) => ev(`(i=>{i.value='${v}';i.dispatchEvent(new Event('input',{bubbles:true}))})(${cell(n, k)})`);
  await tap('只保存', BOX);
  await has('还没有填任何一组', BOX);
  await put(0, 'w', 42);
  assert.equal(await ev(`${cell(2, 'w')}.value`), '42');
  await put(0, 'r', 10);
  await put(1, 'r', 9);
  s.fail = LOG;
  await tap('只保存', BOX);
  await has('没保存成功', BOX);
  s.fail = null;
  await tap('只保存', BOX);
  await until(SHUT);
  await has('存了 2 组', TOAST);
  assert.deepEqual(s.log.d2.sets.lat_pulldown.map(x => [x.weight, x.reps]), [[42, 10], [42, 9]]);
  await has('已记 2 组', HERO);
});

it('健身页记着没存上的组：主卡写明，连上自己补存', async () => {
  await page('A', { tweak: x => { x.fail = LOG; }, local: mine(plus(0), { lat_pulldown: lat(1) }) });
  await has('还没存上，先记在这台设备，连上就补存', HERO);
  s.fail = null;
  await ev(`void dispatchEvent(new Event('online'))`);
  await settled(() => reps() === 1, '补存');
  await hasNot('还没存上', HERO);
});

// ---- 时间 ----
it('页面开着跨过零点：日期、哪天是今天都换；跨过开练时间不出错', async () => {
  await page('A');
  await clock(0, 14, 1);
  await again();
  assert.ok(await there('开练', HERO));
  await clock(1, 0, 1);
  const [, m, d] = plus(1).split('-').map(Number);
  await wait(5000); // 15 秒看一次日期，下面最多再等 12 秒
  await has(`${m} 月 ${d} 日 星期`, '.pg-gym');
  assert.doesNotMatch(await text(HERO), /今天 14:00/);
});

// ---- 旧链接 ----
it('旧链接都还能用：称重那条开一次，刷新不再开；训练页直接进；没组可练就回健身页', async () => {
  await page('A', { at: 'gym?pesee' });
  await has('哪天称的', BOX);
  await until(`location.hash==='#/gym'`);
  await press('Escape');
  await until(SHUT);
  await br.cdp.send('Page.reload');
  await wait(300);
  await until(CARD);
  assert.equal(await ev(SHUT), true);
  await page('A', { at: 'gym/train' });
  await has('做完这组', HERO);
  await page('rest', { at: 'gym/train' });
  await has('今天休息', HERO);
  assert.equal(await ev('location.hash'), '#/gym');
  await page('A', { at: 'gym/train?x=1' });
  await has('做完这组', HERO);
});

// ---- 版面：五种尺寸、最长的字 ----

const STATES = [['A'], ['D'], ['rest'], ['cardio'], ['acute'], ['F:no_key'], ['A', { at: 'gym/train' }], ['D', { at: 'gym/train' }], ['A', { tweak: x => { x.body = 'new'; Object.assign(x.next, { day: null, kind: null, pairs: [] }); } }], ['A', { tweak: x => { x.broken = new Set(Object.values(API)); } }]];
for (const [w, h] of SIZES) {
  it(`${w}×${h}：各种状态不横滚、不叠字、不切字、点得到、没有报错`, async () => {
    const { identifier } = await br.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.ERR=[];addEventListener('error',e=>ERR.push(e.message));addEventListener('unhandledrejection',e=>ERR.push(String(e.reason)))` });
    try {
      const all = [];
      for (const [scene, o] of STATES) {
        await page(scene, { ...o, w, h });
        const bad = [...await ev(AUDIT), ...await ev('ERR')];
        if (bad.length) all.push([scene, o?.at || (o ? '空/断' : ''), ...bad]);
      }
      assert.deepEqual(all, []);
    } finally { await br.cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier }); }
  });

  it(`${w}×${h}：40、60 字的名字和教练的话看得全，离框上下够远；方括号不露、名字不丢`, async () => {
    const all = [];
    for (const n of [40, 60]) for (const at of ['gym', 'gym/train']) {
      const long = '单臂俯身哑铃划船配合龙门架直臂下压超级组慢放三秒顶峰停顿加弹力带'.repeat(2).slice(0, n), day = `[[健身/背|${'背加二头加后肩加核心加小腿'.repeat(5).slice(0, n)}]]`;
      await page('A', { at, w, h, tweak: x => { x.next.pairs[0].a.zh = long; x.next.pairs[1].a.zh = long.split('').reverse().join(''); x.next.days[1].name = day; x.next.coach = { mode: 'train', why: long, note: '', changes: [{ type: 'tweak', id: 'lat_pulldown', zh: long, sets: [4, 3], why: long }], edited: true, acute: false, done: [], cardio_min: null }; } });
      const t = await text('.pg-gym');
      if (t.includes('[[') || t.includes(']]')) all.push([n, at, '露出方括号']);
      if (!t.replace(/\s/g, '').includes(long)) all.push([n, at, '动作名没写全']);
      if (at === 'gym' && !t.replace(/\s/g, '').includes(day.slice(8, -2))) all.push([n, at, '哪天的名字丢了']);
      const bad = await ev(AUDIT);
      if (bad.length) all.push([n, at, ...bad]);
    }
    assert.deepEqual(all, []);
  });
}

it('手机和 1000 以内的窄窗口往下滑得到全部内容，电脑一屏放得下', async () => {
  for (const [w, h] of [...SIZES, [901, 800], [950, 800], [1000, 800], [1001, 800]]) {
    await page('A', { w, h });
    for (const c of ['gp-body', 'gy-week', 'gy-act', 'gy-weight', 'gy-sleep', 'gy-water']) assert.ok(await ev(`(e=>e&&e.getBoundingClientRect().height>40)(document.querySelector('.${c}'))`), `${w} 少了 ${c}`);
    if (w > 1000) assert.ok(await ev(`[...document.querySelectorAll('.gp>*')].every(e=>e.getBoundingClientRect().bottom<=innerHeight+1)&&document.documentElement.scrollHeight<=innerHeight+1`), `${w}×${h} 一屏放不下`);
    else {
      await br.cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: w / 2, y: h / 2, deltaX: 0, deltaY: 9999 }); // 真滚一下：藏住溢出的页用代码也滚得动，人滚不动
      await until(`scrollY>0&&scrollY+innerHeight>=document.documentElement.scrollHeight-2`, `${w} 滚得动`);
      assert.ok(await ev(`(r=>r.bottom<=innerHeight+1&&r.top>=0)(document.querySelector('.gy-water').getBoundingClientRect())`), `${w} 滑不到底`); }
  }
});

it('体重卡：定目标前称过的不说「还没称过」，读屏那句一起对上；三种宽度不裁字', async () => {
  const before = x => { x.mine.weights = []; x.mine.last = plus(-60); };
  for (const [tweak, line] of [[before, '定目标后还没称，这是起点'], [undefined, '还没称过，这是起点']]) for (const [w, h] of [[390, 844], [1024, 768], [1440, 900]]) {
    await page('A', { w, h, tweak });
    await has(line, '.gy-weight');
    assert.equal(await ev(`document.querySelector('.gy-weight .gy-plan').getAttribute('aria-label')`), `${line.split('，')[0]}，起点 80 kg，目标 70 kg`, `${w}`);
    const cut = await ev(`(()=>{const c=document.querySelector('.gy-weight').getBoundingClientRect(),p=document.querySelector('.gy-weight .k-num + .k-note'),r=document.createRange();r.selectNodeContents(p);const t=r.getBoundingClientRect(),g=document.querySelector('.gy-weight .gy-plan').getBoundingClientRect();return{out:t.left<c.left-1||t.right>c.right+1||t.bottom>c.bottom+1||t.top<c.top,over:t.right>g.left+1,plan:Math.round(g.width),wide:document.documentElement.scrollWidth-innerWidth}})()`);
    assert.deepEqual([cut.out, cut.over, cut.wide <= 0, cut.plan >= 100], [false, false, true, true], `${w} ${line} ${JSON.stringify(cut)}`);
  }
});

it('体重图：目标写在右下角、挨着到期那天，不贴着起点；最长的数也不叠、不裁，弹层里一样', async () => {
  const long = x => { x.mine.goal = { start_kg: 102.5, target_lo: 95.5, target_hi: 96.5 }; x.mine.weights = [[-28, 102.4], [-9, 101.9], [-1, 101.6]].map(([n, kg]) => ({ day: plus(n), kg })); };
  for (const tweak of [undefined, long]) for (const [w, h] of [[375, 667], [390, 844], [950, 800], [1024, 768], [1280, 800], [1440, 900], [1912, 914]]) {
    await page('A', { w, h, tweak });
    for (const root of ['.gy-weight', BOX]) {
      if (root === BOX) { if (!tweak) continue; await ev(`document.querySelector('.gy-weight .gy-hit, .gy-weight [aria-label="看体重"]').click()`); await until(`!!document.querySelector('${BOX} .gy-plan')`, '弹层里的图'); await wait(250); }
      const r = await ev(`(()=>{const p=document.querySelector('${root} .gy-plan'),b=p.getBoundingClientRect(),w=document.createTreeWalker(p,4),o=[];while(w.nextNode()){const g=document.createRange();g.selectNodeContents(w.currentNode);for(const q of g.getClientRects())o.push([w.currentNode.data,q])}
        const t=o.find(x=>x[0].includes('目标'))[1],s=o.find(x=>/kg/.test(x[0])&&!x[0].includes('目标'))[1],hit=o.flatMap(([a,x],i)=>o.slice(i+1).filter(([,y])=>Math.min(x.right,y.right)-Math.max(x.left,y.left)>1&&Math.min(x.bottom,y.bottom)-Math.max(x.top,y.top)>3).map(y=>a+'/'+y[0]));
        return{right:Math.round(b.right-t.right),far:t.left>=s.right+4||t.top>=s.bottom-1,out:o.some(([,x])=>x.left<b.left-1||x.right>b.right+1),hit}})()`);
      assert.deepEqual([Math.abs(r.right) <= 2, r.far, r.out, r.hit], [true, true, false, []], `${w} ${root} ${tweak ? '长' : '短'} ${JSON.stringify(r)}`);
    }
    if (!tweak) assert.deepEqual(await ev(AUDIT), [], `${w}`);
  }
});

const part = x => { // 做完一个、做了一半一个；还有 2 组记在计划后来不排的动作上
  const set = (exercise_id, n) => Array.from({ length: n }, (_, i) => ({ exercise_id, set_no: i + 1, weight: 20, reps: 10, pain: false }));
  const logged = [...set('lat_pulldown', 4), ...set('seated_cable_row', 2), ...set('leg_press', 2)];
  x.next.open = { n: logged.length, logged };
};
it('动作条：做完、做了一半、没做，形状不一样，读屏念得出几组；对不上的组写明在哪', async () => {
  for (const at of ['gym', 'gym/train']) for (const [w, h] of [[390, 844], [950, 800], [1280, 720], [1440, 900]]) {
    await page('A', { at, w, h, tweak: part });
    const row = await ev(`[...document.querySelectorAll('.gy-reel [data-f]')].slice(0,3).map(b=>{const see=e=>!!e&&e.checkVisibility(),i=[...b.querySelectorAll('.k-cells i')].filter(see),solid=e=>getComputedStyle(e).backgroundColor!=='rgba(0, 0, 0, 0)'&&getComputedStyle(e).backgroundImage==='none';return[b.getAttribute('aria-label'),see(b.querySelector('.gy-tick')),i.filter(solid).length+'/'+i.length]})`);
    const bare = at === 'gym/train' && w > 1000; // 右边「做到哪了」已经一格一格画了
    assert.deepEqual(row, [['看 高位下拉，做完了，4 组', true, bare ? '0/0' : '4/4'], ['看 坐姿划船，做了 2 组，共 4 组', false, bare ? '0/0' : '2/4'], ['看 绳索下压，还没做，共 3 组', false, bare ? '0/0' : '0/3']], `${at} ${w}`);
    if (at === 'gym') await has('已记 8 组，含换下来的 2 组，还剩 16 组', HERO);
    else assert.match(await text('.gy-log'), /8 组，还剩 16 组[^]*不排了，2 组/);
    assert.deepEqual(await ev(AUDIT), [], `${at} ${w}`);
  }
  await page('A'); // 一组没记：不画格子，也不念「还没做」
  assert.equal(await ev(`document.querySelector('.gy-reel [data-f]').getAttribute('aria-label')`), '看 高位下拉');
});

it('动作条：做了几组才说疼的，做过的组还看得见，不算做完', async () => {
  await page('A', { at: 'gym/train', w: 390, h: 844, tweak: x => { part(x); x.next.stopped_muscles = ['back']; } });
  assert.deepEqual(await ev(`(b=>[b.getAttribute('aria-label'),!!b.querySelector('.gy-tick'),b.querySelectorAll('.k-cells i.on').length])(document.querySelectorAll('.gy-reel [data-f]')[1])`), ['看 坐姿划船，先不练，已做 2 组', false, 2]);
});

it('今天日程里没有健身、选了别的一天练：主卡不拿明天那行的时间当今天的', async () => {
  const rows = d => ({ date: d, rows: [['18:00', '19:00', '健身', '习惯']] });
  await page('rest:1', { tweak: x => { x.odd = { '/api/week': { days: [{ date: plus(0), rows: [] }, rows(plus(1))] } }; } });
  await tap('还想练', HERO);
  await tap('胸', BOX);
  await has('今天胸', HERO);
  assert.doesNotMatch(await text(HERO), /18:00/);
  await page('A', { tweak: x => { x.odd = { '/api/week': { days: [rows(plus(0))] } }; } });
  await has('今天 18:00，约', HERO);
});

it('哪里疼：人体图在那几处打叉，前后都标；好了就没了', async () => {
  const marks = () => ev(`[...document.querySelectorAll('.gp-body .gy-hurt')].filter(e=>e.getBoundingClientRect().width>4).map(e=>e.dataset.at).sort().join()`);
  await page('A');
  assert.equal(await marks(), '');
  await page('A', { tweak: x => { x.next.pains = [{ region: 'knee', zh: '膝盖', muscles: ['quads'] }, { region: 'lower_back', zh: '下背', muscles: ['back'] }]; } });
  assert.equal(await marks(), 'knee,knee,lower_back');
  await tap('膝盖好了', '.gp-body');
  await until(`!document.querySelector('.gp-body .gy-hurt[data-at=knee]')`, '膝盖的叉没了');
  assert.equal(await marks(), 'lower_back');
});

it('主卡停在第一个没做完的动作上：和训练页一致，点别的听用户的，全做完照旧', async () => {
  const show = () => ev(`(h=>({name:h.querySelector('.gy-now h3')?.textContent,big:h.querySelector('.gy-now .gy-big')?.textContent,pic:h.querySelector('.gp-pic img')?.getAttribute('src'),cur:h.querySelector('.gy-reel [aria-current="true"]')?.dataset.f}))(document.querySelector('.gy-hero'))`);
  // 前面的动作做完了，停在第一个没做完的动作上
  await page('A', { tweak: part });
  assert.deepEqual(await show(), { name: '坐姿划船', big: '35kg', pic: '/img/ex/seated_cable_row.svg', cur: 'seated_cable_row' });
  await has('接着练', HERO);
  // 和训练页打开的动作一样
  await tap('接着练', HERO);
  await until(`document.querySelector('.gy-hero.lift')`, '进训练页');
  assert.equal(await ev(`document.querySelector('.gy-reel [aria-current="true"]')?.dataset.f`), 'seated_cable_row');
  // 回到健身页，自己点第一个动作就听用户的
  await page('A', { tweak: part });
  await ev(`document.querySelector('.gy-reel [data-f="lat_pulldown"]').click()`);
  await until(`document.querySelector('.gy-now h3')?.textContent==='高位下拉'`, '听用户点的');
  assert.deepEqual(await show(), { name: '高位下拉', big: '40kg', pic: '/img/ex/lat_pulldown.svg', cur: 'lat_pulldown' });
  // 全做完：照现有的做完状态（停在第一个没停练的动作上，按钮还是接着练）
  await page('A', { tweak: x => {
    const logged = x.next.pairs.flatMap(p => [p.a, p.b].filter(Boolean)).flatMap(m => Array.from({ length: m.sets }, (_, i) => ({ exercise_id: m.id, set_no: i + 1, weight: m.weight || 0, reps: m.rep_high || 10, pain: false })));
    x.next.open = { n: logged.length, logged };
  } });
  assert.equal((await show()).cur, 'lat_pulldown');
  await has('还剩 0 组', HERO);
});

it('喝水卡：瓶子放不下 24px 高时（1280×720）换成主页分段条，数字和加一瓶照常；够高时照旧画瓶子', async () => {
  await page('A', { w: 1280, h: 720, tweak: x => { x.mine.water = 500; } });
  await wait(550);
  const low = await ev(`(()=>{
    const b=document.querySelector('.gy-water .gy-bottles');
    const svgs=[...b.querySelectorAll('svg')].filter(e=>e.checkVisibility());
    const bar=b.querySelector('.gy-b-bar');
    const cells=bar?[...bar.querySelectorAll('i')]:[];
    return {h:b.getBoundingClientRect().height,svgCount:svgs.length,barVis:!!bar?.checkVisibility(),done:cells.filter(c=>c.classList.contains('on')).length,total:cells.length,txt:document.querySelector('.gy-water .gy-count')?.innerText.replace(/\\s+/g,' ').trim()};
  })()`);
  assert.ok(low.h < 24, `1280×720 下喝水图区域应低于 24px，实际 ${low.h}`);
  assert.equal(low.svgCount, 0, `低于 24px 不该再画小瓶子: ${JSON.stringify(low)}`);
  assert.equal(low.barVis, true, `低于 24px 应换成主页分段条: ${JSON.stringify(low)}`);
  assert.deepEqual([low.done, low.total], [1, 4], '分段条格数要对');
  assert.equal(low.txt, '0.5 / 2 L', '数字照留');
  // 点「+」照常加一瓶
  await tap('喝一瓶', '.gy-water');
  await has('1 / 2 L', '.gy-water');
  assert.equal(await ev(`document.querySelectorAll('.gy-water .gy-b-bar i.on').length`), 2, '分段条跟着亮两格');
  // 够高（1912×948）：照旧画瓶子
  await page('A', { w: 1912, h: 948, tweak: x => { x.mine.water = 500; } });
  await wait(550);
  const tall = await ev(`(()=>{const b=document.querySelector('.gy-water .gy-bottles');return {h:b.getBoundingClientRect().height,svgCount:[...b.querySelectorAll('svg')].filter(e=>e.checkVisibility()).length,barVis:!!b.querySelector('.gy-b-bar')?.checkVisibility()};})()`);
  assert.ok(tall.h >= 24 && tall.svgCount === 4 && !tall.barVis, `够高时照旧画瓶子: ${JSON.stringify(tall)}`);
});

it('体重图「今天」不被虚线穿过：最左、中间、最右 × 往下、往上，共 6 种都不碰也不出框', async () => {
  const cases = [
    ['最左+往下', { start_day: plus(0), end_day: plus(60), start_kg: 80, target_lo: 70, target_hi: 72 }],
    ['中间+往下', { start_day: plus(-30), end_day: plus(30), start_kg: 80, target_lo: 70, target_hi: 72 }],
    ['最右+往下', { start_day: plus(-60), end_day: plus(0), start_kg: 80, target_lo: 70, target_hi: 72 }],
    ['最左+往上', { start_day: plus(0), end_day: plus(60), start_kg: 60, target_lo: 68, target_hi: 70 }],
    ['中间+往上', { start_day: plus(-30), end_day: plus(30), start_kg: 60, target_lo: 68, target_hi: 70 }],
    ['最右+往上', { start_day: plus(-60), end_day: plus(0), start_kg: 60, target_lo: 68, target_hi: 70 }],
  ];
  const bad = [];
  for (const [w, h] of [[1280, 720], [1440, 900], [1912, 948]]) {
    for (const [name, goal] of cases) {
      await page('A', { w, h, tweak: x => { x.mine.goal = goal; x.mine.weights = []; } });
      await wait(550);
      const r = await ev(`(()=>{
        const box=document.querySelector('.gy-weight .gy-plan > div');
        const svg=box.querySelector('svg');
        const path=svg.querySelector('.plan');
        const br=box.getBoundingClientRect();
        const span=box.querySelector('b span');
        const rg=document.createRange();rg.selectNodeContents(span);
        const sr=rg.getBoundingClientRect();
        // 解析 M0 y0 L100 y1（viewBox 0 0 100 100）
        const nums=path.getAttribute('d').match(/-?\\d+(\\.\\d+)?/g).map(Number);
        const yAt=px=>{const t=(px-br.left)/br.width;return br.top+(nums[1]+(nums[3]-nums[1])*t)/100*br.height;};
        const yL=yAt(sr.left),yR=yAt(sr.right);
        const minY=Math.min(yL,yR),maxY=Math.max(yL,yR);
        // 线段在 [sr.left, sr.right] 区间是否穿过或紧贴文字盒
        const hits=!(maxY<sr.top-1||minY>sr.bottom+1);
        const out=sr.left<br.left-1||sr.right>br.right+1||sr.top<br.top-4||sr.bottom>br.bottom+2;
        return {hits,out,sr:{l:sr.left-br.left,r:sr.right-br.left,t:sr.top-br.top,b:sr.bottom-br.top},lineY:[yL-br.top,yR-br.top],bw:br.width,bh:br.height};
      })()`);
      if (r.hits) bad.push(`${w}×${h} ${name} 虚线穿过「今天」: textY=[${r.sr.t.toFixed(1)},${r.sr.b.toFixed(1)}] lineY=[${r.lineY[0].toFixed(1)},${r.lineY[1].toFixed(1)}]`);
      if (r.out) bad.push(`${w}×${h} ${name} 「今天」出框: ${JSON.stringify(r.sr)} box=${r.bw.toFixed(1)}×${r.bh.toFixed(1)}`);
    }
  }
  assert.deepEqual(bad, []);
});
