// 全站一个外壳：点来点去左栏是同一个，位置、宽度、底色、主色、标题字体都一样；编码课没有入口了，旧地址到学习页。
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { start as startGym } from './gym_coach_fake.mjs';
import { local, pagesApi } from './home_fake.mjs';
import { rig } from './home_rig.mjs';

const HASHES = ['#/', '#/week', '#/review', '#/gym', '#/learn', '#/french', '#/radar', ...local.PAGES.map(p => p[0])]; // 后面是本机可选页，公开版没有
let me, gym = {};
before(async () => {
  const s = await startGym();
  s.use('A');
  for (const p of ['/api/body', '/api/gym/next', '/api/gym/volume']) gym[p] = await (await fetch(s.base + p)).json();
  s.close();
  me = await rig('wb-shell-all-');
});
after(() => me?.close());
beforeEach(() => { me.reset(); me.api = { ...pagesApi(), ...gym }; });

const SEEN = `(()=>{const S=document.querySelector('.shell'),r=S.getBoundingClientRect(),h=[...document.querySelectorAll('.main h1')].find(e=>e.checkVisibility()),c=getComputedStyle(document.body),on=[...S.querySelectorAll('[aria-current=page]')].filter(e=>e.checkVisibility());
  const paint=document.createElement('canvas').getContext('2d'),rgb=x=>{paint.clearRect(0,0,1,1);paint.fillStyle=x;paint.fillRect(0,0,1,1);return [...paint.getImageData(0,0,1,1).data].join()};
  const root=getComputedStyle(document.documentElement).backgroundColor,p=document.createElement('i');p.style.color='var(--primary)';document.querySelector('#app>*').append(p);const main=rgb(getComputedStyle(p).color);p.remove();
  const g=e=>getComputedStyle(e,'::before').backgroundImage+getComputedStyle(e,'::after').backgroundImage;
  // 正文：页头下面有底色或阴影的块，第一排的顶边和最靠右的边；页头：最靠右的那样东西
  const R=e=>e.getBoundingClientRect(),H=h.closest('header'),solid=e=>{const c=getComputedStyle(e);return c.boxShadow!=='none'||c.backgroundColor!=='rgba(0, 0, 0, 0)'};
  const body=[...document.querySelectorAll('.main *')].filter(e=>e instanceof HTMLElement&&e.checkVisibility()&&!S.contains(e)&&!H.contains(e)&&!e.contains(H)&&!e.closest('dialog,.chat')&&R(e).width>150&&R(e).height>20);
  const head=[...H.querySelectorAll('*')].filter(e=>e.checkVisibility()&&R(e).width&&(!e.children.length||solid(e))).map(e=>R(e).right);
  const nav=[...S.querySelectorAll('[aria-current=page]')].find(e=>e.checkVisibility());
  return {row:Math.min(...body.map(e=>R(e).top)),right:Math.max(...body.filter(solid).map(e=>R(e).right)),head:Math.max(...head),scroll:document.documentElement.scrollHeight>innerHeight+1,title:h.textContent,at:R(h).top,name:nav&&[...nav.querySelectorAll('span:not(.ic)')].map(e=>e.textContent.trim()).find(Boolean),same:S===(window.__shell||=S),box:[r.left,r.top,r.width,r.height],bg:rgb(c.backgroundColor)==='0,0,0,0'?rgb(root):rgb(c.backgroundColor),glow:g(document.body),main,font:h&&getComputedStyle(h).fontFamily,size:h&&getComputedStyle(h).fontSize,on:on.map(e=>e.getAttribute('href')),fold:[...document.querySelectorAll('[aria-label="收起或展开导航"]')].filter(e=>e.checkVisibility()).length}})()`;
const go = async hash => {
  await me.ev(`[...document.querySelectorAll('.shell a[href="${hash}"]')].find(e=>e.checkVisibility()).click()`);
  await me.until(`location.hash===${JSON.stringify(hash)}&&document.getElementById('app').innerText.length>20`, hash, 9000);
};
const walk = async () => { const out = []; for (const h of [...HASHES.slice(1), '#/']) { await go(h); out.push([h, await me.ev(SEEN)]); } return out; };

test('依次点每一页：左栏原地不动，底色、主色、标题字体和主页一样，高亮跟着走；收起后再切页还是收起', { timeout: 120_000 }, async () => {
  await me.open([1440, 900]);
  const home = await me.ev(SEEN), bad = [];
  const check = (rows, first) => { for (const [h, s] of rows) {
    if (!s.same) bad.push(`${h} 左栏换了一个`);
    if (s.box.some((v, i) => Math.abs(v - first.box[i]) > 1)) bad.push(`${h} 左栏 ${s.box}，主页 ${first.box}`);
    for (const k of ['bg', 'glow', 'main', 'font', 'size', 'at']) if (s[k] !== first[k]) bad.push(`${h} ${k}：${s[k]}，主页 ${first[k]}`);
    if (Math.abs(s.row - first.row) > 1) bad.push(`${h} 第一排顶边 ${s.row}，主页 ${first.row}`);
    if (Math.abs(s.right - first.right) > 1) bad.push(`${h} 正文右边线 ${s.right}，主页 ${first.right}`);
    if (s.head > first.right - 200 && Math.abs(s.head - first.right) > 1) bad.push(`${h} 页头最右 ${s.head}，正文右边线 ${first.right}`); // 页头右边没放东西的不量
    if (h !== '#/' && s.title !== s.name) bad.push(`${h} 标题「${s.title}」，侧栏「${s.name}」`);
    if (s.on.join() !== h) bad.push(`${h} 亮着 ${s.on}`);
    if (s.fold !== 1) bad.push(`${h} 收起钮 ${s.fold} 个`);
  } };
  const rows = await walk();
  assert.deepEqual([...new Set(rows.map(([, s]) => s.scroll))].sort(), [false, true], '能滚的和不能滚的页都要量到');
  check(rows, home);
  await me.ev(`[...document.querySelectorAll('[aria-label="收起或展开导航"]')].find(e=>e.checkVisibility()).click()`);
  const shut = await me.ev(SEEN);
  if (!(shut.box[2] < 80)) bad.push('没收起来');
  check(await walk(), shut);
  assert.deepEqual(bad, []);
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
