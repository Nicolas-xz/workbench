// 健身页几份界面测试共用的：假后台 + 一个浏览器 + 按看得见的字去点。后端是 gym_coach_fake.mjs（全是编的数据），不连真服务也不调 Claude。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { buildSettleExpr, launchHeadlessBrowser } from '../tools/browser_helper.mjs';
import { plus, start } from './gym_coach_fake.mjs';

export let s, br;
let n = 0, tag = '';
export const COACH = '/api/gym/coach', LOG = '/api/gym/log';
export const ev = async e => {
  const r = await br.cdp.send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
export const until = async (e, what = e) => {
  const ok = await ev(`(async()=>{for(const t=Date.now();Date.now()-t<12000;){if(${e})return true;await new Promise(r=>setTimeout(r,40))}return false})()`);
  assert.ok(ok, `等不到：${what}\n页面上是：${await ev(`[...document.querySelectorAll('dialog.k-sheet,.gy-hero,.k-toast')].map(e=>e.innerText.replace(/\\s+/g,' ').slice(0,400)).join(' ‖ ')||document.body.innerText.slice(0,300)`)}`);
};
export const SEEN = `(e=>!!e&&e.checkVisibility({visibilityProperty:true}))`;
const flat = t => t.replace(/\s+/g, '');
const HAS = (t, sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].some(e=>${SEEN}(e)&&e.innerText.replace(/\\s+/g,'').includes(${JSON.stringify(flat(t))}))`;
export const has = (t, sel = 'body') => until(HAS(t, sel), `「${t}」在 ${sel}`);
export const hasNot = (t, sel = 'body') => until('!' + HAS(t, sel), `「${t}」从 ${sel} 消失`);
export const text = sel => ev(`[...document.querySelectorAll(${JSON.stringify(sel)})].filter(${SEEN}).map(e=>e.innerText).join('|')`);
// 按看得见的字或读屏名点；弹层里的选项按标题点
const BTN = (name, root) => `[...(document.querySelector(${JSON.stringify(root)})?.querySelectorAll('button,a,summary')||[])].filter(${SEEN}).find(b=>[b.innerText.trim(),b.getAttribute('aria-label'),b.querySelector('b')?.innerText.trim()].includes(${JSON.stringify(name)}))`;
export const tap = async (name, root = 'body') => { await until(BTN(name, root), `按钮「${name}」在 ${root}`); await ev(`(b=>{b.focus({preventScroll:true});b.click()})(${BTN(name, root)})`); }; // 真点会先拿到焦点
// 隔 ms 毫秒连点两下。产品按 performance.now() 算「600 毫秒内」，机器忙时会拖过去，所以把页面的钟定在这两下上，点完放开
export const twice = async (ms, name, root) => {
  await ev('{const t=performance.now();performance.now=()=>t}');
  await tap(name, root);
  await wait(ms);
  await ev(`{const t=performance.now()+${ms};performance.now=()=>t}`);
  await tap(name, root);
  await ev('delete performance.now');
};
export const there = (name, root = 'body') => ev(`!!${BTN(name, root)}`);
const KEYS = { Enter: [13, '\r'], Tab: [9], Escape: [27] };
export const press = async (key, modifiers = 0) => {
  const [code, text] = KEYS[key], k = { key, code: key, windowsVirtualKeyCode: code, modifiers };
  await br.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...k, ...(text ? { text } : {}) });
  await br.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
};
export const type = t => br.cdp.send('Input.insertText', { text: t });
export const BOX = 'dialog.k-sheet[open]', TOAST = '.k-toast.open', HERO = '.gy-hero', SHUT = `!document.querySelector('dialog.k-sheet')`;
export const sent = p => s.posts.filter(x => x[0] === p).map(x => x[1]);
export const wait = ms => new Promise(r => setTimeout(r, ms));
export const settled = async (f, what) => { for (const t = Date.now(); !f(); await wait(20)) assert.ok(Date.now() - t < 12000, `等不到：${what}\n${JSON.stringify([s.log, s.past, s.posts])}`); };

// 主卡画好了、不是「正在取」那一屏；重新进页面以后要的是新的那一屏
const READY = `(e=>e&&!e.closest('[data-old]')&&!e.querySelector('.k-load'))(document.querySelector('.gy-hero'))`;
export const still = () => ev(buildSettleExpr(1000, 60));
export async function size(w, h) {
  await br.cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 500 });
  await br.cdp.send('Emulation.setTouchEmulationEnabled', { enabled: w < 500 });
}
// tweak：换完场景、开页面以前改后台的数据；shot 前后都不留上一条的本机记录
export async function page(scene, { at = 'gym', w = 1440, h = 900, tweak, ready = READY, local } = {}) {
  s.use(scene);
  await tweak?.(s);
  await size(w, h);
  await br.cdp.send('Page.navigate', { url: `${s.base}/ui.js` });
  await until(`location.pathname==='/ui.js'&&document.readyState==='complete'`);
  await ev(`localStorage.clear()`);
  if (local) await ev(`localStorage.setItem('workbench-train',${JSON.stringify(JSON.stringify(local))})`);
  s.posts.length = s.asked.length = 0;
  await br.cdp.send('Page.navigate', { url: `${s.base}/?${++n}#/${at}` }); // 换个查询串：内存里的草稿不带到下一条
  await until(ready, '页面画好');
  await still();
}
export const go = async hash => {
  if (await ev(`location.hash===${JSON.stringify(hash)}`)) return; // 没的练时训练页自己换成了健身页：已经在这张上
  await ev(`document.querySelector('.pg-gym')?.setAttribute('data-old','');location.hash=${JSON.stringify(hash)}`);
  await until(READY, `${hash} 画好`);
};
// 离开训练页、后端换个样子、再进来
export const reenter = async change => { await go('#/gym'); await change?.(); await go('#/gym/train'); };

export const local = () => ev(`JSON.parse(localStorage.getItem('workbench-train'))`);
export const late = () => ev(`JSON.parse(localStorage.getItem('workbench-train-old')||'[]')`);
export const doSet = async () => { // 600 毫秒内再点算双击，隔开点
  const k = sent(LOG).length;
  await wait(650);
  await tap('做完这组');
  await settled(() => sent(LOG).length > k, '交了这一组');
};
// 存完了、本机也记下「交过」
export const saved = () => until(`(o=>o&&!o.tried&&JSON.parse(o.sent||'[]').length===Object.values(o.sets).flat().length)(JSON.parse(localStorage.getItem('workbench-train')))`, '存上了');
export const endIt = async () => { await tap('结束', HERO); await tap('结束训练', BOX); };
export const adj = async word => { await tap('调整', HERO); await tap(word, BOX); };
export const fill = (k, v, root = HERO) => ev(`(()=>{const i=document.querySelector(${JSON.stringify(root)}).querySelector('[data-f=${k}]');i.value=${JSON.stringify(String(v))};i.dispatchEvent(new Event('input',{bubbles:true}))})()`);
export const online = () => ev(`void dispatchEvent(new Event('online'))`);
export const lat = (n, reps = 10) => Array.from({ length: n }, (_, i) => ({ set_no: i + 1, weight: 40, reps: reps - i, pain: false }));
export const mine = (day, sets, more) => ({ day, kind: 'd2', pick: null, pair: 0, turn: 'a', sent: '[]', sets, ...more });
// 把页面的钟拨到第 n 天的几点几分（0 = 今天）；只拨页面，假后台还是真日期
export const clock = async (day, h, m) => {
  const at = new Date(); at.setDate(at.getDate() + day); at.setHours(h, m, 0, 0);
  await ev(`(()=>{const D=globalThis.RealDate??=Date;globalThis.ahead=${at.getTime()}-D.now();globalThis.Date=class extends D{constructor(...a){a.length?super(...a):super(D.now()+globalThis.ahead)}static now(){return D.now()+globalThis.ahead}}})()`);
};
// 在页面里量版面：横滚、省略号、切字、贴边、叠字、手机上点不到
export const AUDIT = `(()=>{const bad=[],R=document.querySelector('.pg-gym'),W=innerWidth,name=e=>(e.getAttribute('aria-label')||e.innerText||e.className||e.tagName).toString().trim().slice(0,16);
  if(document.documentElement.scrollWidth>W+1)bad.push('横着能滚 '+document.documentElement.scrollWidth);
  if(R.innerText.includes('…'))bad.push('有省略号');
  const H=R.querySelector('.gy-hero')?.getBoundingClientRect().top;for(const b of R.querySelectorAll('.k-top button'))if(b.checkVisibility()&&b.getBoundingClientRect().bottom>H-6)bad.push('顶栏压着主卡 '+name(b));
  const see=e=>e.checkVisibility({visibilityProperty:true,opacityProperty:true});
  for(const e of R.querySelectorAll('*')){if(e.closest('svg')||!see(e)||!e.clientWidth)continue;const c=getComputedStyle(e);
    if(!e.matches('.gy-reel,.k-app')&&/hidden|clip/.test(c.overflowX+c.overflowY)&&e.innerText?.trim()&&e.clientWidth>2&&(e.scrollWidth>e.clientWidth+1||e.scrollHeight>e.clientHeight+2))bad.push('切字 '+(e.className||e.tagName)+' '+name(e));
    if(c.textOverflow==='ellipsis'&&e.scrollWidth>e.clientWidth)bad.push('省略 '+name(e));
    if(W<500&&e.matches('button,a,input,select')){const r=e.getBoundingClientRect(),a=getComputedStyle(e,'::after'),h=Math.max(r.height,a.content!=='none'?parseFloat(a.height)||0:0),w=Math.max(r.width,a.content!=='none'?parseFloat(a.width)||0:0),L=e.closest('label')?.getBoundingClientRect();if(Math.max(h,L?.height||0)<43.5||Math.max(w,L?.width||0)<43.5)bad.push('太小 '+name(e)+' '+Math.round(w)+'×'+Math.round(h))}}
  const lines=[],w=document.createTreeWalker(R,4);
  while(w.nextNode()){const n=w.currentNode,p=n.parentElement;if(!n.data.trim()||p.closest('svg,option,.gy-defs')||!see(p))continue;const clip=p.closest('.gy-reel')?.getBoundingClientRect(),roll=p.closest('.gy-log ul')?.getBoundingClientRect(),g=document.createRange();g.selectNodeContents(n);
    const card=p.closest('.k-card')?.getBoundingClientRect();
    for(const r of g.getClientRects()){if(r.width<2||r.height<2||clip&&(r.right<clip.left+2||r.left>clip.right-2)||roll&&(r.top<roll.top-1||r.bottom>roll.bottom+1))continue;lines.push([r,n.data.trim().slice(0,10),p]);
      if(card&&(r.top<card.top+5||r.bottom>card.bottom-5||!clip&&(r.left<card.left-1||r.right>card.right+1)))bad.push('贴边出框 '+n.data.trim().slice(0,12)+' 上'+Math.round(r.top-card.top)+' 下'+Math.round(card.bottom-r.bottom))}}
  for(let i=0;i<lines.length;i++)for(let j=i+1;j<lines.length;j++){const [a,s,p]=lines[i],[b,t,q]=lines[j],x=Math.min(a.right,b.right)-Math.max(a.left,b.left),y=Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top);if(x>2&&y>Math.min(a.height,b.height)*.35)bad.push('叠字 '+s+' / '+t)}
  return [...new Set(bad)].slice(0,12)})()`;
export { plus };

export function boot(name) {
  tag = name;
  test.before(async () => { s = await start(); br = await launchHeadlessBrowser(tag); }, { timeout: 60_000 });
  // 只结束这次测试自己起的浏览器（按临时目录名认）；收完尾还有东西吊着就报红退出
  const killOwn = () => {
    for (const h of process._getActiveHandles()) {
      if (!h.pid || !h.spawnargs?.some(a => a.includes(tag))) continue;
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(h.pid), '/T', '/F'], { stdio: 'ignore', timeout: 5000 });
      else h.kill('SIGKILL');
    }
  };
  test.after(async () => {
    s?.close();
    killOwn();
    if (br) br.cdp.send = async () => {};
    try { await br?.close(); } finally { setTimeout(() => process.exit(1), 10_000).unref(); }
  }, { timeout: 30_000 });
  return (label, fn) => test(label, { timeout: 60_000 }, fn);
}
