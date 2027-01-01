import { topSheet } from './sheet-history.js';
// 各页面共用的小件：DOM、取数、圆环、计数、液态滑块、弹层（手机底部弹层能往下拖着关）

import { envTags } from './envtag.js';

export function el(tag, text, attrs) {
  // iframe 全是外站播放器：一放进页面浏览器就去连，CSP 只拦得住内容。测试模式的首页带 data-test-mode（api.py 加的）
  if (tag === 'iframe' && 'testMode' in document.documentElement.dataset) return el('p', '测试模式下不连外网', { className: 'note' });
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  Object.assign(e, attrs || {});
  return e;
}

// 健身动作示范视频：用户点了「看视频」才放进来，所以直接播（静音）、播完就停，不循环；v = 后端给的 {yt, start}
export const ytFrame = (v, title) => el('iframe', null, {
  src: `https://www.youtube-nocookie.com/embed/${v.yt}?start=${v.start}&mute=1&autoplay=1&playsinline=1&rel=0`,
  title, allow: 'autoplay; encrypted-media; picture-in-picture', referrerPolicy: 'strict-origin-when-cross-origin' });

// 只用于显示：[[目标|别名]] 显示别名，[[目标]] 显示目标；发给后端的仍是原文
export const shown = t => t.replace(/\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g, (_, target, alias) => alias || target);

// 块和列表里用的短标题；弹层里仍显示全文
export const tidy = t => t.replace(/ · 番茄.*$/, '').replace(/（.*?）/g, '').replace(/ —.*$/, '').replace(/ → .*$/, '').replace(/；.*$/, '');

// 一次提交一个请求号，后端同号只记一次。randomUUID 在局域网 http 下没有，用 getRandomValues
export const newRid = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');

export const DAY_ZH = '日一二三四五六';
export const pad2 = n => String(n).padStart(2, '0');
export const ymd = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
export const fmtHM = m => `${pad2(Math.floor(m / 60))}:${pad2(Math.round(m % 60))}`;
export const shiftDay = (day, n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
export const dayDiff = (a, b) => Math.round((Date.parse(b + 'T12:00') - Date.parse(a + 'T12:00')) / 864e5);
export const wdZh = day => DAY_ZH[new Date(day + 'T12:00').getDay()];
export const mondayOf = day => shiftDay(day, -(new Date(day + 'T12:00').getDay() + 6) % 7);
export const mdZh = day => `${+day.slice(5, 7)} 月 ${+day.slice(8)} 日`;

const SVG_NS = 'http://www.w3.org/2000/svg';
export function svgEl(tag, attrs, ...kids) {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null && v !== false) e.setAttribute(k, v);
  e.append(...kids.flat(Infinity).filter(k => k != null && k !== false));
  return e;
}

function pickStore(store) {
  if (typeof store === 'function') return store();
  if (store === 'local') return globalThis.localStorage;
  if (store === 'session') return globalThis.sessionStorage;
  return store;
}
export function lsGet(key, fallback = null, store = 'local') {
  try {
    const raw = pickStore(store).getItem(key);
    return raw == null ? fallback : JSON.parse(raw) ?? fallback;
  } catch {
    return fallback;
  }
}
export function lsSet(key, val, store = 'local') {
  try {
    const s = pickStore(store);
    if (val === undefined) s.removeItem(key);
    else s.setItem(key, JSON.stringify(val));
    return true;
  } catch {
    return false;
  }
}
export function lsRawGet(key, fallback = null, store = 'local') {
  try {
    const raw = pickStore(store).getItem(key);
    return raw == null ? fallback : raw;
  } catch {
    return fallback;
  }
}
export function lsRawSet(key, val, store = 'local') {
  try {
    const s = pickStore(store);
    if (val == null) s.removeItem(key);
    else s.setItem(key, String(val));
    return true;
  } catch {
    return false;
  }
}
export function lsDel(key, store = 'local') {
  try {
    pickStore(store).removeItem(key);
  } catch { /* 存不了就算了 */ }
}

export const minutes = hm => { const [h, m] = hm.split(':'); return h * 60 + +m; };
// 一行做到几点（分钟）：睡觉这种没写结束的算半小时；结束早于开始 = 过了午夜，算到 24 点
export const endMin = r => (r[1] ? (r[1] > r[0] ? minutes(r[1]) : 1440) : minutes(r[0]) + 30);

// 顶上的「OBSIDIAN」胶囊照实说：实时连着、断开了（带最近一次读取成功的时间），或读取失败
// 按接口记失败：别的接口读成功不算数，同一个接口下次读成功才消掉
const sync = document.getElementById('sync');
let lastOk = null, live = null; // live：null = 还没连过，true/false = 事件流连着/断了
const failing = new Set();
let running = ''; // 正在跑的提交号
const hm = d => fmtHM(d.getHours() * 60 + d.getMinutes());
function paint() {
  const off = live === false, bad = failing.size > 0;
  sync.classList.toggle('bad', off || bad);
  // 点旁边的短字电脑上看得见（11-30：只剩小点时看不出断了）；详情放悬停提示
  sync.querySelector('b').textContent = off ? '已断开' : bad ? '读取失败' : live ? '实时' : '读取中';
  sync.title = 'Obsidian：' + (off ? '已断开' : bad ? '读取失败' : live ? '实时' : '读取中') + ' · ' + (lastOk ? '上次读取成功：' + hm(lastOk) : '还没读到过') + (running ? ' · 正在跑 ' + running : '');
}
const asked = new Map(); // 每个接口问到第几次：先问的晚回来，不许盖掉后问的结果
function synced(url, ok, n) {
  if (n !== asked.get(url)) return;
  if (ok) { lastOk = new Date(); failing.delete(url); } else failing.add(url);
  paint();
}
// app.js 里的事件流连上/断开时调
export const liveState = on => { live = on; paint(); };

// 贴在屏幕顶边的小标签（/api/version）：测试模式一直在；合并了没重启时出现，重启后自己消失。平时没有，提交号看状态点的悬停提示
export function showVersion(v) {
  running = v.running || '';
  if (v.test_mode) document.documentElement.dataset.testMode = '1'; // 朗读看它（french-voice.js）
  paint();
  const tag = document.getElementById('env-tag'), texts = envTags(v), key = texts.join('|');
  if (tag.dataset.key === key) return; // 没变就不重画，读屏不会反复念
  tag.dataset.key = key;
  tag.hidden = !texts.length;
  tag.classList.toggle('stale', !!v.stale);
  tag.replaceChildren(...texts.map(t => Object.assign(document.createElement('span'), { textContent: t })));
}

// 页面登记：收到这几种数据变化就调 fn(kind)；返回取消函数（路由切页时统一取消，见 app.js 的 live）
export function onLive(kinds, fn) {
  const h = e => kinds.includes(e.detail) && fn(e.detail);
  addEventListener('live', h);
  return () => removeEventListener('live', h);
}

export function fetchTo(url, { ms = 15000, body, headers, signal, ...opt } = {}) {
  const init = { ...opt, signal: signal || AbortSignal.timeout(ms) };
  if (body !== undefined) {
    init.headers = { 'Content-Type': 'application/json', ...headers };
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
  } else if (headers) init.headers = headers;
  return fetch(url, init);
}

export async function getJson(url, opt) {
  const path = url.split('?')[0], n = (asked.get(path) || 0) + 1;
  asked.set(path, n);
  try {
    const r = await fetchTo(url, { ms: 30000, ...opt }); // 没回音按失败算，页面才走得到自己的重试；给 30 秒：课程笔记第一次从 U 盘读，正常也要十几秒。调用方传了 signal 就用它的
    if (!r.ok) throw new Error(url + ' ' + r.status);
    const j = await r.json();
    synced(path, true, n);
    return j;
  } catch (e) {
    synced(path, false, n);
    throw e;
  }
}

export async function postJson(url, body, method = 'POST', ms = 15000) {
  // 15 秒没回音就放弃等待，免得页面一直锁着走不开；教练要想很久，自己给 ms
  return fetchTo(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), ms });
}

export const KIND = { class: '课', must: '习惯', proj: '项目', flex: '可选', life: '生活' };
// 后端给了没见过的值时，不显示 undefined 或原始键名
export const kindName = k => KIND[k] || '其他';

// 数字写法：小数用点，整数不带「.0」（100 → 80）
export const fmtNum = (x, max = 1, min = 0) => Number(x).toLocaleString('zh-CN', { minimumFractionDigits: min, maximumFractionDigits: max });

// scrim 是原生 <dialog>：showModal() 让后面的页面 inert（Tab 出不去、读屏只读弹层），close() 时浏览器自己把焦点还回去
const scrim = document.getElementById('scrim'), modal = document.getElementById('modal');

// drawer：电脑上从右边滑进来的抽屉（默认）；false = 照旧居中（健身补记表单那种很宽的）。手机上都是底部弹层
export function openModal(nodes, drawer = true) {
  scrim.classList.toggle('drawer', drawer);
  guard = dirty = null;
  modal.style.transform = ''; // 上次是拖下去关的：清掉留下的位移，照常从下面滑上来
  modal.replaceChildren(...nodes);
  if (!scrim.open) scrim.showModal();
  scrim.classList.add('on');
  modal.focus();
}

export function closeModal() {
  if (!scrim.classList.contains('on')) return; // 路由每次都会调，没开着就别动焦点
  scrim.classList.remove('on');
  guard = dirty = null;
  scrim.close();
  scrim.dispatchEvent(new Event('closed'));
}

// guard 返回 true 时拦下 Esc / 点遮罩 / 切路由（例如表单填了没存，先问一句）；openModal 之后设，关掉时清掉
// guard(go)：用户在弹层里点「放弃」后调 go，接着去原本要去的页；dirty() 只回答「有没有没存的」，给刷新/关页用
let guard = null, dirty = null;
export const guardModal = (fn, isDirty) => {
  const d = topSheet();
  if (d?.open && d !== scrim) { d.holdClose = fn; d.isDirty = isDirty; }
  else { guard = fn; dirty = isDirty; }
};
const tryClose = () => { if (!(guard && guard())) closeModal(); };
// 切路由前调：返回 true 表示弹层拦下了，先别切
export const holdModal = go => {
  const d = topSheet();
  if (d?.open && d !== scrim) return !!d.holdClose?.(go, go ? 'navigate' : 'back');
  return scrim.classList.contains('on') && !!guard && guard(go);
};
// 刷新、关标签页：有没存的就让浏览器问一句（这里只能用浏览器自己的对话框）
addEventListener('beforeunload', e => { if (topSheet()?.isDirty?.() || (scrim.classList.contains('on') && dirty && dirty())) { e.preventDefault(); e.returnValue = ''; } });
scrim.addEventListener('click', e => { if (e.target === scrim) tryClose(); });
// Esc 自己接：拦下 keydown，浏览器就不发关闭请求（连按 Esc 时 cancel 会变成拦不住，没存的表单就丢了）
addEventListener('keydown', e => { if (e.key === 'Escape' && scrim.classList.contains('on')) { e.preventDefault(); tryClose(); } });
// 安卓返回手势走 cancel；万一浏览器还是硬关了，把 .on 和状态收干净
scrim.addEventListener('cancel', e => { e.preventDefault(); tryClose(); });
scrim.addEventListener('close', () => { if (!scrim.open) closeModal(); });

// 手机底部弹层往下拖着关：按住顶上那一截（抓手、标题），或内容已滚到顶时往下拉，弹层跟手走；
// 松手时拖过 1/4 高或甩得快就走 tryClose（没存的照样先拦下），否则弹回。只在手机上（和 style.css 的手机断点一致），电脑抽屉不受影响
const PHONE = matchMedia('(max-width:820px)');
let drag = null, dragged = false;
modal.addEventListener('pointerdown', e => {
  dragged = false;
  const r = modal.getBoundingClientRect();
  if (!PHONE.matches || !e.isPrimary || e.button > 0 || r.bottom < scrim.getBoundingClientRect().bottom - 1 || e.target.closest('input,textarea,select,[contenteditable]')) return;
  let top = true; // 手指底下这一串能滚的框都在最顶上
  for (let n = e.target; n !== scrim; n = n.parentNode) if (n.scrollTop > 0) top = false;
  if (!top && e.clientY - r.top > 48) return;
  drag = { id: e.pointerId, y: e.clientY, h: r.height, dy: 0, v: 0, t: e.timeStamp, on: false };
});
modal.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  const dy = e.clientY - drag.y;
  if (!drag.on) {
    if (dy < -6) { drag = null; return; } // 往上推是在滚内容
    if (dy < 6) return;
    drag.on = dragged = true;
    modal.setPointerCapture(e.pointerId);
    modal.style.transition = 'none';
  }
  const d = Math.max(0, dy);
  drag.v = (d - drag.dy) / Math.max(1, e.timeStamp - drag.t); // 最近一段的速度，px/ms
  drag.dy = d;
  drag.t = e.timeStamp;
  modal.style.transform = `translateY(${d}px)`;
});
const drop = e => {
  if (!drag || e.pointerId !== drag.id) return;
  const { on, dy, h, v } = drag;
  drag = null;
  if (!on) return;
  modal.style.transition = ''; // 交还 CSS 的过渡：关就滑出去，不关就弹回
  if (e.type === 'pointerup' && (dy > h / 4 || v > .5)) {
    tryClose();
    if (!scrim.classList.contains('on')) { modal.style.transform = 'translateY(100%)'; return; }
  }
  modal.style.transform = '';
};
modal.addEventListener('pointerup', drop);
modal.addEventListener('pointercancel', drop);
// 正在拖时别让浏览器把这一下当成滚动（不然它会发 pointercancel 把拖拽断掉）
modal.addEventListener('touchmove', e => { if (drag && drag.on) e.preventDefault(); }, { passive: false });
// 拖完松手不算点了手底下的按钮
modal.addEventListener('click', e => { if (dragged) { dragged = false; e.preventDefault(); e.stopPropagation(); } }, true);

export const failNote = what => el('p', '读不到' + what + '，稍后会自动再试', { className: 'note' });
