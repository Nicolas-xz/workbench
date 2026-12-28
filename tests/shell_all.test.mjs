// 全站一个外壳：点来点去左栏是同一个，位置、宽度、底色、主色、标题字体都一样；编码课没有入口了，旧地址到学习页。
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { start as startGym } from './gym_coach_fake.mjs';
import { PAGES, local, pagesApi } from './home_fake.mjs';
import { rig } from './home_rig.mjs';

const HASHES = ['#/', '#/week', '#/review', '#/gym', '#/learn', '#/french', '#/radar', ...local.PAGES.map(p => p[0])]; // 后面是本机可选页，公开版没有
// 二级页：页头多一个「返回」，标题是这一层自己的；左栏亮着它所属的那一格
const SUBS = [['#/gym/train', '健身', '#/gym', '高位下拉'], ['#/lesson?id=w1', '上课', '#/learn', '编的讲给十岁的你'], ['#/project?id=pj01-1', '项目', '#/learn', '编的实验'], [`#/note?n=${encodeURIComponent('编的笔记')}`, '复习笔记', '#/review', '编的第一节']];
const OWN = { ...Object.fromEntries(PAGES.map(([h, zh]) => [h, zh])), '#/': '做完' }; // 每页自己才有的字：画出来了才量
let me, gym = {};
before(async () => {
  const s = await startGym();
  s.use('A');
  for (const p of ['/api/body', '/api/gym/next', '/api/gym/volume', '/api/gym/exercises', '/api/gym/day']) gym[p] = await (await fetch(s.base + p)).json();
  s.close();
  me = await rig('wb-shell-all-');
});
after(() => me?.close());
const SECOND = {
  '/api/lesson/w1': { id: 'w1', week: 1, title: '编的一课', kid: '编的讲给十岁的你。', flow: '甲 → 乙', ai_does: '编的一句。', drifts: ['编的一条'], judge: ['编的一条'], quiz: [{ q: '编的题', c: ['甲', '乙'], a: 0, why: '编' }], done: false },
  '/api/practice': [{ id: 'pj01-1-demo', title: '编的实验', task: '编的任务', note: '编的说明', files: [], steps: [], status: 'new', week: 1 }],
  '/api/note': { name: '编的笔记', course: '课程甲', text: '# 编的笔记\n\n## 编的第一节\n\n编的正文。\n\n## 编的第二节\n\n编的正文。' },
};
beforeEach(() => { me.reset(); me.api = { ...pagesApi(), ...SECOND, ...gym }; });

const SEEN = `(()=>{const S=document.querySelector('.shell'),r=S.getBoundingClientRect(),h=[...document.querySelectorAll('.main h1')].find(e=>e.checkVisibility()),c=getComputedStyle(document.body),on=[...S.querySelectorAll('[aria-current=page]')].filter(e=>e.checkVisibility());
  const paint=document.createElement('canvas').getContext('2d'),rgb=x=>{paint.clearRect(0,0,1,1);paint.fillStyle=x;paint.fillRect(0,0,1,1);return [...paint.getImageData(0,0,1,1).data].join()};
  const root=getComputedStyle(document.documentElement).backgroundColor,p=document.createElement('i');p.style.color='var(--primary)';document.querySelector('#app>*').append(p);const main=rgb(getComputedStyle(p).color);p.remove();
  const g=e=>getComputedStyle(e,'::before').backgroundImage+getComputedStyle(e,'::after').backgroundImage;
  // 正文：页头下面有底色或阴影的块，第一排的顶边和最靠右的边；页头：最靠右的那样东西
  const R=e=>e.getBoundingClientRect(),H=h.closest('header'),solid=e=>{const c=getComputedStyle(e);return c.boxShadow!=='none'||c.backgroundColor!=='rgba(0, 0, 0, 0)'};
  const body=[...document.querySelectorAll('.main *')].filter(e=>e instanceof HTMLElement&&e.checkVisibility()&&!S.contains(e)&&!H.contains(e)&&!e.contains(H)&&!e.closest('dialog,.chat')&&R(e).width>150&&R(e).height>20);
  const head=[...H.querySelectorAll('*')].filter(e=>e.checkVisibility()&&R(e).width&&(!e.children.length||solid(e))).map(e=>R(e).right);
  const nav=[...S.querySelectorAll('[aria-current=page]')].find(e=>e.checkVisibility());
  return {row:Math.min(...body.map(e=>R(e).top)),right:Math.max(...body.filter(solid).map(e=>R(e).right)),head:Math.max(...head),scroll:document.documentElement.scrollHeight>innerHeight+1,title:h.textContent,at:R(h).top,name:nav&&[...nav.querySelectorAll('span:not(.ic)')].map(e=>e.textContent.trim()).find(Boolean),same:S===(window.__shell||=S)&&S.querySelector('#side')===(window.__side||=S.querySelector('#side')),bar:R(H).height,box:[r.left,r.top,r.width,r.height],bg:rgb(c.backgroundColor)==='0,0,0,0'?rgb(root):rgb(c.backgroundColor),glow:g(document.body),main,font:h&&getComputedStyle(h).fontFamily,size:h&&getComputedStyle(h).fontSize,on:on.map(e=>e.getAttribute('href')),fold:[...document.querySelectorAll('[aria-label="收起或展开导航"]')].filter(e=>e.checkVisibility()).length}})()`;
const drawn = hash => { const own = OWN[hash] ?? SUBS.find(x => x[0] === hash)?.[3]; return `document.getElementById('app').innerText.includes(${JSON.stringify(own)})`; };
const arrive = hash => me.until(`location.hash===${JSON.stringify(hash)}&&${drawn(hash)}`, `${hash} 自己的内容`, 9000);
const go = async hash => {
  await me.ev(`(a=>{if(a)a.click();else location.hash=${JSON.stringify(hash)}})([...document.querySelectorAll('.shell a[href="${hash}"]')].find(e=>e.checkVisibility()))`);
  await arrive(hash);
};
const walk = async () => { const out = []; for (const h of [...HASHES.slice(1), ...SUBS.map(x => x[0]), '#/']) { await go(h); out.push([h, await me.ev(SEEN)]); } return out; };
const FOLD = `[...document.querySelectorAll('[aria-label="收起或展开导航"]')].find(e=>e.checkVisibility())`;
const wide = async (width, height) => { await me.cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await me.ev('new Promise(r=>setTimeout(()=>requestAnimationFrame(()=>requestAnimationFrame(r)),80))'); };
// 和主页比：左栏同一个、同一处，页头 64，第一排和右边线对齐
const differ = (rows, first) => rows.flatMap(([h, s]) => {
  const bad = [], sub = SUBS.find(x => x[0] === h);
  if (!s.same) bad.push(`${h} 左栏换了一个`);
  if (s.box.some((v, i) => Math.abs(v - first.box[i]) > 1)) bad.push(`${h} 左栏 ${s.box}，主页 ${first.box}`);
  for (const k of ['bg', 'glow', 'main', 'font', 'size', 'at']) if (s[k] !== first[k]) bad.push(`${h} ${k}：${s[k]}，主页 ${first[k]}`);
  if (s.bar !== 64) bad.push(`${h} 页头高 ${s.bar}`);
  if (Math.abs(s.row - first.row) > 1) bad.push(`${h} 第一排顶边 ${s.row}，主页 ${first.row}`);
  if (Math.abs(s.right - first.right) > 1) bad.push(`${h} 正文右边线 ${s.right}，主页 ${first.right}`);
  if (s.head > first.right - 200 && Math.abs(s.head - first.right) > 1) bad.push(`${h} 页头最右 ${s.head}，正文右边线 ${first.right}`); // 页头右边没放东西的不量
  if (h !== '#/' && s.title !== (sub ? sub[1] : s.name)) bad.push(`${h} 标题「${s.title}」，应为「${sub ? sub[1] : s.name}」`);
  if (s.on.join() !== (sub ? sub[2] : h)) bad.push(`${h} 亮着 ${s.on}`);
  if (s.fold !== 1) bad.push(`${h} 收起钮 ${s.fold} 个`);
  return bad;
});

test('依次点每一页和四个二级页：左栏原地不动，页头 64，底色、主色、标题字体和主页一样，高亮跟着走；收起后再切页还是收起', { timeout: 120_000 }, async () => {
  await me.open([1440, 900]);
  const home = await me.ev(SEEN), rows = await walk(), bad = differ(rows, home);
  assert.deepEqual([...new Set(rows.map(([, s]) => s.scroll))].sort(), [false, true], '能滚的和不能滚的页都要量到');
  await me.ev(`${FOLD}.click()`);
  const shut = await me.ev(SEEN);
  if (!(shut.box[2] < 80)) bad.push('没收起来');
  bad.push(...differ(await walk(), shut));
  assert.deepEqual(bad, []);
});

test('大屏：每一页和四个二级页的正文右边线都和主页对齐（1920 收起左栏、2560）', { timeout: 120_000 }, async () => {
  const bad = [];
  await me.open([1920, 1080]);
  for (const [w, h, shut] of [[1920, 1080, true], [2560, 1440, true], [2560, 1440, false]]) {
    await wide(w, h);
    if (await me.ev("document.body.classList.contains('nav-shut')") !== shut) await me.ev(`${FOLD}.click()`);
    await go('#/');
    const first = await me.ev(SEEN);
    for (const x of [...HASHES.slice(1), ...SUBS.map(x => x[0])]) { await go(x); const s = await me.ev(SEEN); if (Math.abs(s.right - first.right) > 1) bad.push(`${w}${shut ? ' 收起' : ''} ${x} 右边线 ${s.right}，主页 ${first.right}`); }
  }
  assert.deepEqual(bad, []);
});

test('跨过 1200 宽、连着快速切、浏览器后退：左栏还是那一个，停在最后那页，收放不乱', { timeout: 90_000 }, async () => {
  await me.open([1440, 900]);
  const first = await me.ev(SEEN), W = async () => (await me.ev(SEEN)).box[2];
  await go('#/week');
  await wide(1199, 900); assert.equal(await W(), 64, '窄于 1200 自己收起');
  await go('#/review'); assert.equal(await W(), 64);
  await wide(1200, 900); assert.equal(await W(), 200, '回到 1200 又展开');
  await wide(1440, 900);
  // 一帧里连点四页：前三页的内容不许画到最后那页上
  const run = ['#/week', '#/radar', '#/french', '#/learn'];
  await me.ev(`(async()=>{for(const h of ${JSON.stringify(run)}){location.hash=h;await new Promise(r=>setTimeout(r,15))}})()`);
  await arrive('#/learn');
  await me.ev('new Promise(r=>setTimeout(r,600))');
  assert.deepEqual(differ([['#/learn', await me.ev(SEEN)]], first), []);
  for (const h of run.slice(0, 3)) assert.equal(await me.ev(drawn(h)), false, `${h} 的内容留在学习页上`);
  assert.equal(await me.ev("document.querySelectorAll('#app>*').length"), await (async () => { await go('#/'); await go('#/learn'); return me.ev("document.querySelectorAll('#app>*').length"); })(), '正文没有画两份');
  await go('#/week');
  await me.ev('history.back()');
  await arrive('#/learn');
  assert.deepEqual(differ([['#/learn', await me.ev(SEEN)]], first), []);
  assert.deepEqual(await me.ev('__errs'), []);
});

test('接口全读不到：每一页的左栏、收放钮、标题都还在，能收也能走', { timeout: 120_000 }, async () => {
  const bad = [];
  await me.open([1440, 900]);
  const home = await me.ev(SEEN);
  me.api = { '/api/version': { web: 'test' } };
  for (const h of [...HASHES.slice(1), ...SUBS.map(x => x[0]), '#/']) {
    await me.ev(`location.hash=${JSON.stringify(h)}`);
    await me.until("document.body.classList.contains('settled')", h, 9000);
    await me.ev('new Promise(r=>setTimeout(r,150))');
    const s = await me.ev(SEEN.replace('(()=>{', "(()=>{if(![...document.querySelectorAll('.main h1')].some(e=>e.checkVisibility()&&e.closest('header')))return null;"));
    if (!s) { bad.push(`${h} 没有页头`); continue; }
    bad.push(...differ([[h, { ...s, row: home.row, right: home.right, head: 0 }]], home)); // 没内容可量，只看外壳和页头
    await me.ev(`${FOLD}?.click()`);
    if ((await me.ev(SEEN)).box[2] !== 64) bad.push(`${h} 收不起来`);
    await me.ev(`${FOLD}?.click()`);
  }
  assert.deepEqual(bad, []);
});

test('键盘走到收放按钮和「返回」：焦点框看得见，主页上的样子不变', { timeout: 120_000 }, async () => {
  const bad = [], tab = async () => { for (const type of ['keyDown', 'keyUp']) await me.cdp.send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }); };
  const ring = s => me.ev(`(e=>{e.focus();const c=getComputedStyle(e);return e.matches(':focus-visible')&&[c.outlineStyle,c.outlineWidth,c.outlineOffset].join(' ')})(${s})`);
  await me.open([1440, 900]);
  for (const h of ['#/', ...HASHES.slice(1), ...SUBS.map(x => x[0])]) {
    await go(h); await tab();
    const got = [['收放按钮', await ring(FOLD)]];
    if (h !== '#/gym/train' && SUBS.some(x => x[0] === h)) got.push(['返回', await ring("[...document.querySelectorAll('.top .back')].find(e=>e.checkVisibility())")]); // 训练页没有「返回」：和健身页是同一屏，从左栏走
    for (const [who, r] of got) if (r !== 'solid 2px 2px') bad.push(`${h} ${who}：${r}`);
  }
  assert.deepEqual(bad, []);
});

test('切页时悬停提示一起收掉；左栏图标悬停会放大，每一页一样', { timeout: 60_000 }, async () => {
  await me.open([1440, 900]);
  await me.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] }); // 测试浏览器默认关了动效
  const grow = async hash => {
    await go(hash);
    const [x, y] = await me.ev(`(r=>[r.left+r.width/2,r.top+r.height/2])(document.querySelector('.rl-radar').getBoundingClientRect())`);
    const w = () => me.ev("document.querySelector('.rl-radar svg').getBoundingClientRect().width");
    await me.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 900, y: 10 }); await me.ev('new Promise(r=>setTimeout(r,350))');
    const was = await w();
    await me.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await me.ev('new Promise(r=>setTimeout(r,350))');
    return +((await w()) / was).toFixed(2);
  };
  assert.deepEqual([await grow('#/'), await grow('#/week')], [1.08, 1.08]);
  await me.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  for (const [from, to] of [['#/week', '#/review'], ['#/', '#/week']]) {
    await go(from);
    await me.ev(`${FOLD}.dispatchEvent(new PointerEvent('pointerenter'))`);
    await me.until("!!document.querySelector('.k-tip.open')", '提示出来');
    await go(to);
    assert.equal(await me.ev("!!document.querySelector('.k-tip.open')"), false, `${from} 的提示留在 ${to}`);
  }
});

test('同一个接口先发的那次晚失败：不把后面读成功的改成「读取失败」；最新那次失败照样说', { timeout: 60_000 }, async () => {
  await me.open([1440, 900]);
  const say = fates => me.ev(`(async()=>{const u=await import('/ui.js'),f=window.fetch,fates=${JSON.stringify(fates)};let n=0;window.fetch=(a,o)=>{if(!String(a).startsWith('/api/zz'))return f(a,o);const [ms,ok]=fates[n++];return new Promise((y,no)=>setTimeout(()=>ok?y(new Response('{}')):no(new Error('编的')),ms))};
    await Promise.allSettled(fates.map((_,i)=>u.getJson('/api/zz?n='+i)));window.fetch=f;return document.querySelector('#sync b').textContent})()`);
  assert.equal(await say([[200, 0], [10, 1]]), '实时');
  assert.equal(await say([[200, 1], [10, 0]]), '读取失败');
  assert.equal(await say([[10, 1]]), '实时');
});

test('前沿没读到时只写真的：不承诺今天的照常能看、不说稍后会再试，给「再试一次」', { timeout: 60_000 }, async () => {
  const TOP = "document.querySelector('.pg-radar').innerText", again = "[...document.querySelectorAll('.pg-radar [data-act=retry]')].filter(e=>e.checkVisibility())";
  const LIE = /照常能看|稍后会(自动)?再试|等一会儿/;
  me.broken.add('/api/radar/days').add('/api/radar/domains');
  await me.open([1440, 900], { hash: '#/radar' });
  await me.until(`/没读到/.test(${TOP})`, '说没读到');
  assert.doesNotMatch(await me.ev(TOP), LIE);
  assert.equal(await me.ev(`${again}.length`), 1);
  me.broken.delete('/api/radar/domains'); // 内容读到了，日期还没有
  await me.ev(`${again}[0].click()`);
  await me.until(`${TOP}.includes('编的一句话说明')`, '再试一次后有内容');
  assert.doesNotMatch(await me.ev(TOP), LIE);
  me.broken.delete('/api/radar/days');
  await me.ev(`${again}[0].click()`);
  await me.until("!document.querySelector('.pg-radar .trouble')", '日期也读到');
  me.broken.add('/api/radar/domains'); // 刷新失败：旧内容留着
  for (const s of me.streams) s.write('data: {"kind":"radar"}\n\n');
  await me.until("!!document.querySelector('.pg-radar .trouble')", '说刷新失败');
  assert.match(await me.ev(TOP), /编的一句话说明/);
  assert.doesNotMatch(await me.ev(TOP), LIE);
  me.broken.clear();
  await me.ev(`${again}[0].click()`);
  await me.until("!document.querySelector('.pg-radar .trouble')", '再试一次后好了');
});

test('没有去编码课的入口；旧地址带什么参数都到学习页', { timeout: 90_000 }, async () => {
  const LINKS = `[...document.querySelectorAll('a[href*="#/code"]')].map(a=>a.getAttribute('href')+' '+a.textContent.trim())`, bad = [];
  await me.open([1440, 900]);
  for (const h of HASHES) { await me.ev(`location.hash=${JSON.stringify(h)}`); await me.until(`document.getElementById('app').innerText.length>20`, h, 9000); for (const x of await me.ev(LINKS)) bad.push(`${h}：${x}`); }
  await me.open([390, 844]);
  await me.ev("document.querySelector('#side [data-r=more]').click()");
  await me.until("!!document.querySelector('.more-list')", '更多');
  if (/编码课/.test(await me.ev("document.querySelector('.more-list').innerText"))) bad.push('手机「更多」里还有编码课');
  for (const h of ['#/code', '#/code?lv=1&id=py02']) { await me.open([1440, 900], { hash: h }); const at = await me.ev('location.hash'); if (at !== '#/learn') bad.push(`${h} 停在 ${at}`); }
  assert.deepEqual(bad, []);
});
