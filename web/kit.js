import { registerDialog, temporarySheet } from './sheet-history.js';
// 代码零件：一个零件一个函数，传数据进去，拿回一个 DOM 节点。样子全在 kit.css，颜色只认 --accent。
// 背景、图表、图标都是 CSS 和 SVG 画的，不贴图。文字一律走文本节点，不拼 HTML。
import { figure } from './figure.js';

const NS = 'http://www.w3.org/2000/svg';

// h('div', { class, vars: { v: .5 }, onclick, ... }, 子节点…)；vars 写成 CSS 变量，几何尺寸只走这里
export function h(name, props, ...kids) {
  const e = document.createElement(name);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'vars') for (const [n, x] of Object.entries(v)) e.style.setProperty('--' + n, x);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(Infinity).filter(k => k != null && k !== false));
  return e;
}
const s = (name, attrs, ...kids) => {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
  e.append(...kids);
  return e;
};
const cls = (...xs) => xs.filter(Boolean).join(' ');
const clamp = v => Math.min(1, Math.max(0, v || 0));
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// ===== 数字 =====
export const NONE = '没有数';
export const num = (v, digits = 0) => (v == null || Number.isNaN(v) ? NONE : v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
export const signed = (v, digits = 0) => (v == null || Number.isNaN(v) ? NONE : (v > 0 ? '+' : v < 0 ? '−' : '') + num(Math.abs(v), digits));
// 当天第几分钟 → 8:30；做完的加起来多少分钟；130 分钟 → 2 小时 10 分
export const clock = m => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
export const spent = items => items.reduce((n, o) => n + (o.done ? o.end - o.start : 0), 0);
export const span = m => [m >= 60 && `${Math.floor(m / 60)} 小时`, (m % 60 || !m) && `${m % 60} 分`].filter(Boolean).join(' ');
const tone = v => (v > 0 ? 'up' : v < 0 ? 'down' : '');

// ===== 图标：一套，24 格画布里线宽 2，按 18px 显示就是 1.5px =====
const ICONS = {
  home: 'M4 11l8-7 8 7v8a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19zM9.5 20.5v-6h5v6',
  plan: 'M6 5h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM4 10h16M8.5 3v4M15.5 3v4',
  course: 'M2.5 9.5L12 5l9.5 4.5L12 14zM6.5 11.8v4.7c3 2.4 8 2.4 11 0v-4.7M21.5 9.5v5',
  gym: 'M7 7v10M4 9.5v5M17 7v10M20 9.5v5M7 12h10',
  learn: 'M12 4l8.5 4.3L12 12.6 3.500 8.300zM3.500 12.300l8.500 4.300 8.500-4.300M3.500 16.200l8.500 4.300 8.500-4.300',
  french: 'M5.500 5h13A1.500 1.500 0 0 1 20 6.500v9a1.500 1.500 0 0 1-1.500 1.500H11l-4.500 3.500V17h-1A1.500 1.500 0 0 1 4 15.500v-9A1.500 1.500 0 0 1 5.500 5zM8 9.500h8M8 12.800h5',
  code: 'M8 7l-5 5 5 5M16 7l5 5-5 5M13.500 5l-3 14',
  radar: 'M12 3.500a8.500 8.500 0 1 0 8.500 8.500M12 8a4 4 0 1 0 4 4M12 12l7.500-7.500',
  quant: 'M7 4v3M7 14v4M17 6v3M17 17v3M5 7h4v7H5zM15 9h4v8h-4z',
  crosshair: 'M12 5.500a6.500 6.500 0 1 0 0 13 6.500 6.500 0 1 0 0-13M12 2.500v5M12 16.500v5M2.500 12h5M16.500 12h5',
  news: 'M4 5h12.500v14.500H6a2 2 0 0 1-2-2zM16.500 9.500H20v8a2 2 0 0 1-2 2h-1.500M7.500 9h5.500M7.500 12.500h5.500M7.500 16h3',
  sync: 'M20 11a8 8 0 0 0-14.200-4.200L3.500 9M3.500 4.500V9H8M4 13a8 8 0 0 0 14.200 4.200l2.300-2.200M20.500 19.500V15H16',
  claude: 'M12 3.500l1.900 5.600 5.600 1.900-5.600 1.900L12 18.500l-1.900-5.600L4.500 11l5.600-1.900zM19 16.500v4M17 18.500h4',
  more: 'M5 7h14M5 12h14M5 17h14',
  panel: 'M5.500 5h13A1.500 1.500 0 0 1 20 6.500v11a1.500 1.500 0 0 1-1.500 1.500h-13A1.500 1.500 0 0 1 4 17.500v-11A1.500 1.500 0 0 1 5.500 5zM9.500 5v14',
  check: 'M5 12.500l4.500 4.500L19 7.500',
  plus: 'M12 5v14M5 12h14',
  shield: 'M12 3.500l7 2.500v5.500c0 4.500-3 7.500-7 9-4-1.500-7-4.500-7-9V6zM9 12l2.200 2.200L15.200 10',
  alert: 'M12 4l9 15.500H3zM12 10v4.500M12 17v.01',
  flame: 'M12 3.500c.5 3.500 5.500 5.500 5.500 10.500a5.500 5.500 0 0 1-11 0c0-2 1-3.300 2-4.300.3 1.500 1 2.200 1.800 2.500C10 9 10.500 6 12 3.500z',
  moon: 'M19.500 14.500A8 8 0 0 1 9.500 4.500a8 8 0 1 0 10 10z',
  steps: 'M8 4c1.800 0 2.800 2 2.500 4.500L10 12H6.500L5.800 9C5.300 6.300 6.300 4 8 4zM6.800 15H10c0 2-.6 3-1.700 3s-1.700-1.200-1.500-3zM16 7c1.700 0 2.700 2.300 2.200 5l-.7 3H14l-.5-3.500C13.200 9 14.200 7 16 7zM14 18h3.200c.2 1.800-.4 3-1.500 3S14 20 14 18z',
  drop: 'M12 3.500c3 3.700 6 6.700 6 10.500a6 6 0 0 1-12 0c0-3.800 3-6.800 6-10.500zM9.500 14.500a2.700 2.700 0 0 0 2.500 2.500',
  scale: 'M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM7.500 10a6.500 6.500 0 0 1 9 0l-2 2.500h-5zM12 12.500l1-3',
  github: 'M9.500 20.500v-3.200c-3 .7-3.800-1.400-3.800-1.400M14.500 20.500v-3.700c0-1-.1-1.500-.6-2 2.600-.3 4.900-1.300 4.900-5.300 0-1.200-.4-2.200-1.100-3 .1-.3.500-1.500-.1-3 0 0-1-.3-3.100 1.200a10.500 10.500 0 0 0-5.200 0C7.200 3.200 6.200 3.500 6.200 3.500c-.6 1.500-.2 2.700-.1 3-.7.800-1.100 1.800-1.100 3 0 4 2.300 5 4.900 5.300-.3.300-.5.800-.5 1.500',
  close: 'M6 6l12 12M18 6L6 18',
  x: 'M4 4h4.500L20 20h-4.500zM19.500 4l-6.800 7.200M4.500 20l6.800-7.200',
  up: 'M7 17L17 7M9 7h8v8',
  down: 'M7 7l10 10M17 9v8H9',
  go: 'M5 12h14M13 6l6 6-6 6',
  inbox: 'M4 13.500l2.500-8h11l2.500 8v5a1.500 1.500 0 0 1-1.500 1.500h-13A1.500 1.500 0 0 1 4 18.500zM4 13.500h4.500a3.500 3.500 0 0 0 7 0H20',
  unlink: 'M9.500 14.500l5-5M11 6.500l1.500-1.500a4.600 4.600 0 0 1 6.500 6.500L17.500 13M13 17.500L11.500 19A4.600 4.600 0 0 1 5 12.500L6.500 11',
  cloud: 'M17.500 19H9a7 7 0 1 1 6.710-9h1.790a4.500 4.500 0 1 1 0 9Z',
};
export const icon = name => s('svg', { viewBox: '0 0 24 24', class: 'k-icon', 'aria-hidden': 'true' }, s('path', { d: ICONS[name] || ICONS.inbox }));

// ===== 按钮、标签、开关 =====
export function button({ label, icon: ic, kind = 'secondary', href, onClick, small }) {
  return h(href ? 'a' : 'button', { class: cls('k-btn', kind, small && 'small'), type: href ? null : 'button', href, onclick: onClick }, ic && icon(ic), h('span', null, label));
}
export function iconButton({ icon: ic, label, onClick, plain }) {
  const b = h('button', { class: cls('k-ib', plain && 'plain'), type: 'button', 'aria-label': label, onclick: onClick }, icon(ic));
  return tip(b, label);
}
export const link = ({ label, href }) => h('a', { class: 'k-link', href }, h('span', null, label), icon('go'));
// tone：up / down / accent / 不写就是中性。涨跌只用 up、down
export const tag = ({ text, tone: t, icon: ic }) => h('span', { class: cls('k-tag', t) }, ic && icon(ic), h('span', null, text));
export const delta = (v, text = signed(v)) => tag({ text, tone: tone(v), icon: v > 0 ? 'up' : v < 0 ? 'down' : null });
export function toggle({ label, checked = false, onChange }) {
  const b = h('button', { class: 'k-toggle', type: 'button', role: 'switch', 'aria-checked': String(checked) }, h('i'), h('span', null, label));
  b.addEventListener('click', () => { const on = b.getAttribute('aria-checked') !== 'true'; b.setAttribute('aria-checked', String(on)); onChange?.(on); });
  return b;
}

// 一排里挑一个：选中块用位移滑过去，点快了会从半路改道
function picker(root, items, value, onPick, attr) {
  const set = id => { items.forEach(([k, b]) => b.setAttribute(attr, String(k === id))); const i = items.findIndex(([k]) => k === id); root.style.setProperty('--i', Math.max(0, i)); root.classList.toggle('none', i < 0); };
  items.forEach(([k, b]) => b.addEventListener('click', () => { set(k); onPick?.(k); }));
  set(value);
  return Object.assign(root, { set });
}
export function segmented({ label, options, value, onChange, attr }) {
  const items = options.map(o => [o.id, h('button', { type: 'button', ...(attr && { [attr]: o.id }), 'aria-label': o.icon ? o.label : null }, o.icon ? icon(o.icon) : o.label)]);
  return picker(h('div', { class: 'k-seg', role: 'group', 'aria-label': label, vars: { n: options.length } }, h('i', { class: 'k-seg-pill', 'aria-hidden': 'true' }), items.map(x => x[1])), items, value, onChange, 'aria-pressed');
}

// ===== 导航 =====
// groups：一组一个数组，组间一条细线；item：{ id, label, icon, href, count }
export function sideNav({ brand, groups, active, onPick, foot }) {
  let i = 0;
  const items = [], list = h('div', { class: 'k-nav-list' }, h('i', { class: 'k-nav-pill' }));
  groups.forEach((g, gi) => g.forEach((o, k) => {
    const a = h('a', { class: cls('k-nav-item', gi && !k && 'first'), href: o.href || '#' + o.id, vars: { row: i++, gap: gi } }, icon(o.icon), h('span', null, o.label), o.count ? h('b', null, String(o.count)) : null);
    tip(a, () => (nav.classList.contains('shut') ? o.label : null), 'right');
    items.push([o.id, a]);
    list.append(a);
  }));
  const nav = h('nav', { class: 'k-nav', 'aria-label': '主导航' }, brand && h('div', { class: 'k-brand' }, h('i', null, icon(brand.icon)), h('span', null, brand.name)), list, foot);
  const place = id => { const at = items.find(x => x[0] === id)?.[1]; list.classList.toggle('none', !at); items.forEach(([k, a]) => (k === id ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'))); if (at) { list.style.setProperty('--row', at.style.getPropertyValue('--row')); list.style.setProperty('--gap', at.style.getPropertyValue('--gap')); } };
  items.forEach(([k, a]) => a.addEventListener('click', e => { if (a.getAttribute('href').startsWith('#')) e.preventDefault(); place(k); onPick?.(k); }));
  place(active);
  return Object.assign(nav, { set: place, fold: on => nav.classList.toggle('shut', on) });
}
export function tabBar({ items, active, onPick }) {
  const xs = items.map(o => [o.id, h('button', { type: 'button' }, icon(o.icon), h('span', null, o.label))]);
  return picker(h('nav', { class: 'k-tabs', 'aria-label': '主导航', vars: { n: items.length } }, h('i', { class: 'k-tabs-pill' }), xs.map(x => x[1])), xs, active, onPick, 'aria-pressed');
}
export const topBar = ({ lead, title, note, status, actions }) => h('header', { class: 'k-top' }, lead, h('div', { class: 'k-top-t' }, h('h1', null, title), note && h('p', null, note)), h('div', { class: 'k-top-s' }, status), h('div', { class: 'k-top-a' }, actions));
// state 必须写：ok 真读到且没警报；alert 有警报（带 text）；unread 读不到或没数。不写就报错，免得没读到也报平安
export function alertBar({ state, text, action }) {
  if (state === 'ok') return tag({ text: text || '没有警报', icon: 'shield' });
  if (state === 'unread') return tag({ text: text || '状态读不到', icon: 'unlink' });
  if (state === 'alert' && text) return h('div', { class: 'k-alert', role: 'alert' }, icon('alert'), h('span', null, text), action && link(action));
  throw new Error('alertBar 要写 state：ok、alert（带 text）或 unread');
}

// ===== 卡片 =====
// state：loading / error / empty 时不画内容，换成那一句；solid 是全页唯一的实心主卡
export function card({ title, note, action, body, area, solid, state, message, onRetry, className }) {
  const inner = state === 'loading' ? loadingState() : state === 'error' ? errorState({ text: message, onRetry }) : state === 'empty' ? emptyState({ text: message }) : body;
  return h('section', { class: cls('k-card', solid && 'solid', className), 'data-area': area, 'aria-busy': state === 'loading' ? 'true' : null },
    solid && contours(),
    title && h('header', { class: 'k-card-h' }, h('h2', null, title), note && h('span', null, note), action && (action instanceof Node ? action : link(action))),
    h('div', { class: 'k-card-b' }, inner));
}
export const emptyState = ({ text = '这里还没有东西', action } = {}) => h('div', { class: 'k-state' }, h('i', null, icon('inbox')), h('p', null, text), action);
export const errorState = ({ text = '读不到，稍后会自动再试', onRetry } = {}) => h('div', { class: 'k-state error', role: 'status' }, h('i', null, icon('unlink')), h('p', null, text), onRetry && button({ label: '再试一次', icon: 'sync', small: true, onClick: onRetry }));
export const loadingState = (lines = 3) => h('div', { class: 'k-load', role: 'status', 'aria-label': '载入中' }, Array.from({ length: lines }, (_, i) => h('i', { vars: { w: [92, 70, 82, 56][i % 4] + '%' } })));

// 实心主卡上的等高线纹理：从时间带那边一圈圈漾开，越远越淡，每次算出来都一样
function contours() {
  const ring = k => Array.from({ length: 73 }, (_, i) => {
    const t = i / 72 * Math.PI * 2, r = 20 + k * 13, w = 1 + 0.13 * Math.sin(3 * t + k * 0.34) + 0.07 * Math.cos(5 * t - k * 0.22);
    return `${i ? 'L' : 'M'}${(270 + r * 1.7 * w * Math.cos(t)).toFixed(1)} ${(188 + r * w * Math.sin(t)).toFixed(1)}`;
  }).join('');
  return s('svg', { class: 'k-contours', viewBox: '0 0 400 220', preserveAspectRatio: 'xMaxYMax slice', 'aria-hidden': 'true' }, ...Array.from({ length: 16 }, (_, k) => s('path', { d: ring(k), 'stroke-opacity': (0.42 * 0.86 ** k).toFixed(3) })));
}

export function statCard({ icon: ic, label, value, empty = NONE, unit, change, note, trend, foot, action, area }) {
  const none = value == null;
  return h('section', { class: 'k-card k-stat', 'data-area': area },
    h('div', { class: 'k-stat-h' }, h('i', { class: 'k-tile' }, icon(ic)), change || action),
    h('p', { class: cls('k-num', none && 'none') }, none ? empty : value, unit && !none && h('small', null, unit)),
    h('h2', null, label), note && h('p', { class: 'k-note' }, note),
    h('div', { class: 'k-stat-f' }, foot || (trend && sparkline(trend))));
}
// 卡里的一小格：action 放右上角，foot 放最下面（涨跌、小刻度、一句说明）
export const well = ({ icon: ic, label, value, unit, empty = NONE, action, foot }) => h('div', { class: 'k-well' }, h('div', { class: 'k-well-h' }, ic && icon(ic), h('span', null, label), action), h('p', { class: cls('k-num', value == null && 'none') }, value ?? empty, unit && value != null && h('small', null, unit)), foot);
// 一格一份的小格子：喝水几杯、路线走到第几步。实心是做到的，斜纹是还没做到的
export const cells = ({ done, total, label }) => h('div', { class: 'k-cells', role: 'img', 'aria-label': `${label}：${done} / ${total}` }, Array.from({ length: total }, (_, i) => h('i', { class: i < done ? 'on' : null })));

// ===== 图 =====
export function sparkline(values) {
  const v = (values || []).filter(x => x != null);
  if (v.length < 2) return h('div', { class: 'k-spark none' });
  const lo = Math.min(...v), hi = Math.max(...v), pt = v.map((x, i) => [i / (v.length - 1) * 100, 28 - (x - lo) / (hi - lo || 1) * 24]);
  // 三次曲线，控制点只在横向挪半格：平滑，又不会冲过数据点
  const d = pt.map(([x, y], i) => { if (!i) return `M${x} ${y}`; const [px, py] = pt[i - 1], m = (px + x) / 2; return `C${m} ${py} ${m} ${y} ${x} ${y}`; }).join('');
  return h('div', { class: 'k-spark', 'aria-hidden': 'true' }, s('svg', { viewBox: '0 0 100 32', preserveAspectRatio: 'none' }, s('path', { class: 'area', d: `${d}V32H0Z` }), s('path', { class: 'line', d })));
}

// data：[{ label, title, value, parts: [{ label, value }] }]。实心是做到的，达标深、没达标浅；只有当前这根接一段斜纹到目标线。有数的柱顶都写数，目标和还差多少写在图上面一行，不和柱顶的数抢地方。
// 换数据用返回节点的 set()：同一批柱子平滑变高变矮，半路能改道
export function barChart(first) {
  const root = h('div', { class: 'k-chart', role: 'group' });
  let now, bars = [];
  const goalTag = h('b'), short = h('b', { class: 'k-short' }), key = h('div', { class: 'k-key' }, goalTag, short), goalLine = h('span', { class: 'k-goal' }), names = h('div', { class: 'k-xs' });
  const text = v => (v == null ? NONE : `${num(v, now.digits)}${now.unit && ' ' + now.unit}`);
  const make = (_, i) => {
    const f = h('i', { class: 'k-bar-f' }), gap = h('i', { class: 'k-bar-gap' });
    return tip(h('div', { class: 'k-bar', tabindex: 0, role: 'img' }, h('i', { class: 'k-bar-s', 'aria-hidden': 'true' }, gap, f, h('b'))), () => { const d = now.data[i]; return { title: d.title || d.label, big: text(d.value), rows: d.parts?.map(p => ({ label: p.label, value: num(p.value, now.digits) })) }; });
  };
  const set = o => {
    now = { goalLabel: '目标', unit: '', digits: 0, label: '柱图', active: o.data.length - 1, ...o };
    const { data, goal, active } = now, vals = data.map(d => d.value).filter(v => v != null);
    root.setAttribute('aria-label', now.label);
    if (!vals.length) { bars = []; return root.replaceChildren(emptyState({ text: '还没有记录' })); }
    if (bars.length !== data.length) {
      bars = data.map(make);
      root.replaceChildren(key, h('div', { class: 'k-plot' }, h('div', { class: 'k-bars' }, bars), goalLine), names);
    }
    const top = Math.max(...vals, goal || 0) || 1; // 写数的地方由样式留
    data.forEach((d, i) => {
      const e = bars[i], v = d.value || 0, met = goal != null && v >= goal, left = i === active && goal != null && !met;
      e.className = cls('k-bar', i === active && 'on', met && 'met', d.value == null && 'none');
      e.style.setProperty('--v', v / top);
      e.style.setProperty('--g', (goal || 0) / top);
      e.querySelector('.k-bar-gap').hidden = !left;
      e.querySelector('b').textContent = v ? num(v, now.digits) : '';
      e.setAttribute('aria-label', `${d.title || d.label} ${text(d.value)}${d.value == null || goal == null ? '' : met ? '，达标' : `，差 ${text(goal - v)}`}`);
      if (i === active) { short.hidden = !left; short.textContent = `还差 ${text(goal - v)}`; }
    });
    goalLine.hidden = key.hidden = goal == null;
    root.style.setProperty('--y', (goal || 0) / top);
    goalTag.textContent = `${now.goalLabel} ${num(goal)}${now.unit && ' ' + now.unit}`;
    names.replaceChildren(...data.map((d, i) => h('span', { class: i === active ? 'on' : null }, d.label)));
  };
  set(first);
  return Object.assign(root, { set });
}

// 放射刻度盘：240 度。粗的是做到的，细线是还没做到的
export function dial({ value, big, label, ticks = 27 }) {
  const n = Math.round(clamp(value) * ticks);
  const lines = Array.from({ length: ticks }, (_, i) => { const a = (150 + i * 240 / (ticks - 1)) * Math.PI / 180, p = r => [(100 + r * Math.cos(a)).toFixed(2), (100 + r * Math.sin(a)).toFixed(2)], [x1, y1] = p(69), [x2, y2] = p(91); return s('line', { x1, y1, x2, y2, class: i < n ? 'on' : 'off' }); });
  return h('div', { class: 'k-dial', role: 'img', 'aria-label': `${label} ${value == null ? NONE : Math.round(value * 100) + '%'}` }, s('svg', { viewBox: '3 3 194 148' }, ...lines), h('div', null, h('p', { class: cls('k-num', value == null && 'none') }, value == null ? NONE : big ?? Math.round(value * 100) + '%'), h('span', null, label)));
}

// items：[{ label, value, max, text, note }]；没走完的那截是斜纹
export const progressList = items => h('ul', { class: 'k-prog' }, items.map(o => h('li', null, h('span', null, o.label), h('b', null, o.text ?? num(o.value)), h('i', { vars: { v: clamp(o.value / o.max) } }, h('i')), o.note && h('small', null, o.note))));

// 部位：items [{ label, value, low, muscles: [肌肉 id] }]，next 是今天要练的肌肉 id。指到哪块，人体和那一行一起亮
export function bodyMap({ items, next = [], unit = '组', title, note }) {
  const per = Object.fromEntries(items.flatMap(o => o.muscles.map(m => [m, o.value || 0]))), max = Math.max(1, ...items.map(o => o.value || 0));
  const figs = ['front', 'back'].map(side => figure(side, per, new Set(next))), paths = figs.flatMap(f => [...f.querySelectorAll('[data-m]')]);
  const rows = items.map(o => h('li', { tabindex: 0 }, h('span', null, o.label), o.low && tag({ text: '偏少' }), h('b', null, num(o.value))));
  const light = o => { root.classList.toggle('hot', !!o); rows.forEach((r, i) => r.classList.toggle('on', items[i] === o)); paths.forEach(p => p.classList.toggle('on', !!o?.muscles.includes(p.dataset.m))); };
  const watch = (e, o) => { e.addEventListener('pointerenter', () => light(o)); e.addEventListener('pointerleave', () => light()); };
  figs.forEach(f => f.classList.remove('bd')); // gym.css 的 .bd 会把颜色盖成灰的
  paths.forEach(p => { p.style.removeProperty('fill'); p.style.setProperty('--t', per[p.dataset.m] / max); watch(p, items.find(o => o.muscles.includes(p.dataset.m))); });
  rows.forEach((r, i) => { watch(r, items[i]); r.addEventListener('focus', () => light(items[i])); r.addEventListener('blur', () => light()); });
  const root = h('div', { class: 'k-body' }, h('div', { class: 'k-body-f' }, h('div', null, figs), note && h('p', { class: 'k-note' }, note)), h('div', { class: 'k-body-l' }, title && h('p', { class: 'k-note' }, title), h('ul', { 'aria-label': `每个部位多少${unit}` }, rows)));
  return root;
}
// 同一份数据的刻度画法：一格 per 组
export const tickList = ({ items, per = 4, unit = '组' }) => h('div', { class: 'k-ticks' }, h('ul', null, items.map(o => h('li', { class: o.low ? 'low' : null }, h('span', null, o.label), h('i', { 'aria-hidden': 'true' }, Array.from({ length: Math.ceil((o.value || 0) / per) }, () => h('i'))), o.low && tag({ text: '偏少' }), h('b', null, num(o.value))))), h('p', { class: 'k-note' }, h('i'), `一格 ${per} ${unit}`));

// 时间带：items [{ start, end, label, done, icon }]，都是当天第几分钟，按先后排好。实心是做完的，斜纹是没做的。
// set(新数据, true) 从左到右点亮一遍；再 set 一次就立刻停下
export function timeBand(first) {
  const mark = h('b'), track = h('div', { class: 'k-band-t' }), axis = h('div', { class: 'k-band-x', 'aria-hidden': 'true' });
  let now, segs = [], waves = [];
  const set = (o, light) => {
    now = o;
    waves.forEach(a => a.cancel());
    waves = [];
    const { from, to, items } = o, x = m => (Math.min(to, Math.max(from, m)) - from) / (to - from);
    if (segs.length !== items.length || !track.firstChild) {
      segs = items.map((_, i) => tip(h('i', { role: 'img', tabindex: 0 }), () => ({ title: `${clock(now.items[i].start)} – ${clock(now.items[i].end)}`, big: now.items[i].label })));
      track.replaceChildren(mark, ...segs); // 时刻线垫在下面，不压住图标
      const hours = []; for (let m = Math.ceil(from / 180) * 180; m <= to; m += 180) hours.push(m);
      axis.replaceChildren(...hours.map(m => h('span', { vars: { x: x(m) } }, String(m / 60))));
    }
    items.forEach((p, i) => {
      const e = segs[i];
      e.className = cls(p.done && 'done', !p.done && p.start <= o.now && o.now < p.end && 'now');
      e.style.setProperty('--x', x(p.start));
      e.style.setProperty('--w', x(p.end) - x(p.start));
      e.setAttribute('aria-label', `${clock(p.start)} 到 ${clock(p.end)} ${p.label}，${p.done ? '做完了' : '没做'}`);
      e.replaceChildren(...(p.icon ? [icon(p.icon)] : []));
    });
    mark.hidden = o.now < from || o.now > to;
    mark.style.setProperty('--x', x(o.now));
    if (light) waves = still() ? [track.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 200, easing: 'ease' })]
      : segs.map((e, i) => e.animate([{ opacity: 0.25, transform: 'scaleY(.9)' }, { opacity: 1, transform: 'none' }], { duration: 240, delay: i * Math.min(40, 340 / (segs.length - 1 || 1)), easing: 'cubic-bezier(.23, 1, .32, 1)', fill: 'backwards' }));
  };
  set(first);
  return Object.assign(h('div', { class: 'k-band' }, track, axis), { set });
}

// ===== 列表 =====
// onOpen：点名字打开详情，这时勾和名字是两个按钮；没有 onChange 的（吃饭、通勤）只能点开
export function checkRow({ time, label, note, done = false, onChange, onOpen }) {
  const words = [time && h('time', null, time), h('span', null, label), note && h('small', null, note)];
  const name = onOpen && h('button', { class: 'k-row-t', type: 'button', onclick: onOpen }, words);
  if (!onChange) return h('div', { class: 'k-row' }, h('i'), name || words);
  const b = h('button', { class: 'k-check', type: 'button', role: 'checkbox', 'aria-checked': String(done), 'aria-label': name && `${label}，做完了` }, h('i', null, icon('check')), name ? null : words);
  const set = on => b.setAttribute('aria-checked', String(on));
  b.addEventListener('click', () => { const on = b.getAttribute('aria-checked') !== 'true'; set(on); onChange(on, () => { set(!on); onChange(!on); }); });
  return name ? h('div', { class: 'k-row' }, b, name) : b;
}
// 放得下几行就露几行，剩下的写成「还有 N 件」，点开看全部；不滚动，也不裁半行
// done(row, i)：这一行做完没有，i 是它在 rows 里的位置；不给就看勾选框。每次量都重新问，勾是会原地变的
export function fitList(rows, { unit = '件', onMore, foot, done } = {}) {
  const more = h('button', { class: 'k-more', type: 'button', onclick: () => onMore?.() });
  const box = h('div', { class: 'k-fit' }, rows, h('div', { class: 'k-fit-f' }, more, foot));
  // 先藏做完的，再从后往前藏
  const did = (r, i) => (done ? !!done(r, i) : r.matches('[aria-checked=true]') || !!r.querySelector('[aria-checked=true]'));
  const fit = () => {
    rows.forEach(r => { r.hidden = false; });
    more.hidden = true;
    if (!box.clientHeight || box.scrollHeight <= box.clientHeight) return;
    more.hidden = false;
    const order = rows.map((r, i) => [r, did(r, i)]).reverse().sort((a, b) => b[1] - a[1]).map(x => x[0]);
    for (let n = 0; n < rows.length && box.scrollHeight > box.clientHeight;) { order[n++].hidden = true; more.textContent = `还有 ${n} ${unit}`; }
    for (const r of [...order].reverse()) if (r.hidden) { r.hidden = false; if (box.scrollHeight > box.clientHeight) r.hidden = true; }
    more.textContent = `还有 ${rows.filter(r => r.hidden).length} ${unit}`;
  };
  new ResizeObserver(fit).observe(box);
  return box;
}
export const weekStrip = days => h('div', { class: 'k-week' }, days.map(d => tip(h('div', { class: d.today ? 'on' : null, role: 'img', tabindex: 0, 'aria-label': `周${d.name} ${d.date} 号，${d.total ? `做完 ${d.done} / ${d.total}` : '没有安排'}` }, h('span', null, d.name), h('b', null, String(d.date)), h('i', { class: d.total ? null : 'none', vars: { v: d.total ? d.done / d.total : 0 } }, h('i'))), { title: `周${d.name}`, big: d.total ? `做完 ${d.done} / ${d.total}` : '没有安排' })));
// 图只给内容：封面、物件图。没有图就留一格浅底
export const thumb = (src, contain) => h('span', { class: cls('k-thumb', contain && 'contain') }, src && h('img', { src, alt: '', loading: 'lazy', decoding: 'async' }));
// 窄了竖着排，宽了横着排
export const mediaTile = ({ img, title, value, change, foot }) => h('div', { class: 'k-mtile' }, h('div', null, thumb(img, true), h('span', null, title), h('div', { class: 'k-mtile-v' }, h('b', null, value), change != null && h('small', { class: tone(change) }, signed(change, 1) + '%'), foot && h('p', { class: 'k-mtile-f' }, foot))));
export const ledgerRow = ({ label, note, value, text = signed(value), trend }) => h('li', { class: 'k-ledger' }, h('span', null, h('b', null, label), h('small', null, note)), sparkline(trend), h('b', { class: tone(value) || 'none' }, text));

// ===== 前沿 =====
// 一条：{ field, title, why, cover, avatar, from: 'github' | 'x', heat, seen }；heat 是 { week, total, estimated, trend } 或 { likes }
const wan = v => (v < 10000 ? num(v) + ' ' : num(v / 10000, v < 1e5 ? 1 : 0) + ' 万');
// 封面自己的主色：缩成 24 格，挑颜色最浓的那一段色相取平均；黑白图就取整张的平均
function mainColor(img) {
  const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true }), bins = Array.from({ length: 13 }, () => [0, 0, 0, 0]);
  c.canvas.width = c.canvas.height = 24;
  c.drawImage(img, 0, 0, 24, 24);
  const px = c.getImageData(0, 0, 24, 24).data;
  for (let i = 0; i < px.length; i += 4) {
    const [r, g, b] = px.slice(i, i + 3), hi = Math.max(r, g, b), d = hi - Math.min(r, g, b);
    const hue = d && (hi === r ? (g - b) / d + 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4) % 6;
    for (const [bin, w] of [[bins[Math.floor(hue * 2)], d > 40 ? d : 0], [bins[12], 1]]) { bin[0] += w; bin[1] += r * w; bin[2] += g * w; bin[3] += b * w; }
  }
  const top = bins.slice(0, 12).sort((a, b) => b[0] - a[0])[0], [w, r, g, b] = top[0] > 24 * 24 * 6 ? top : bins[12];
  return `rgb(${[r, g, b].map(x => Math.round(x / w)).join(' ')})`;
}
// 封面整张放在一块衬底上，不裁；竖的、扁的、只有头像的都一样放。衬底的颜色从封面里取
function art({ cover, avatar, from }) {
  const src = cover || avatar, box = h('span', { class: cls('k-art', !cover && 'face') });
  if (!src) box.append(icon(from));
  else box.append(h('img', { src, alt: '', decoding: 'async', onerror: () => box.replaceWith(art({ avatar: cover ? avatar : null, from })), onload: e => {
    const ar = e.target.naturalWidth / e.target.naturalHeight, lead = box.closest('.k-lead');
    box.style.setProperty('--ar', ar);
    lead?.classList.toggle('tall', ar < 0.8); // 竖封面：左图右字，图才大得起来
    try { (lead || box).style.setProperty('--cover', mainColor(e.target)); } catch { /* 跨域的图读不了颜色，用默认衬底 */ }
  } }));
  return box;
}
// day：今天涨的，不是一周的
export const heatLine = ({ week, day, total, estimated, trend, likes }, full) => h('span', { class: 'k-heat' }, likes != null ? h('span', null, `${num(likes)} 赞`)
  : [h('span', null, `${day != null ? '今天' : full ? '本周' : ''}${estimated ? '约 ' : ''}${signed(day ?? week)} 星`), trend?.length > 1 && sparkline(trend), full && total && h('span', { class: 'k-heat-n' }, `共 ${wan(total)}星`)]);
// 头条是第一条，别的先各领域挑一条，不够再按顺序补
// 标题有长到要排三行的，就只列三条（英文字母算半个字宽）
const wide = t => [...(t || '')].reduce((n, c) => n + (c < '\u2e80' ? .55 : 1), 0) > 27;
export function pickFeed(items, n = 4) {
  const [lead, ...rest] = items, fields = new Set([lead?.field]), other = rest.filter(o => !fields.has(o.field) && fields.add(o.field));
  const list = [...other, ...rest.filter(o => !other.includes(o))].slice(0, n);
  return { lead, rest: list.some(o => wide(o.title)) ? list.slice(0, n - 1) : list };
}
// 杂志封面。items 是 when 那天的全部，已经排好先后；点开一条就算看过
export function feedCard({ title = '前沿', when = '今天', items, action, area, state, message, onRetry, onOpen }) {
  if (state || !items.length) return card({ title, action, area, state: state || 'empty', message, onRetry });
  const { lead, rest } = pickFeed(items), more = pickFeed(items, 7).rest.slice(rest.length, 6), note = h('span', { role: 'status' }), marks = h('div', { class: 'k-feed-n' });
  const count = () => { const seen = items.filter(o => o.seen).length; note.textContent = `${when} ${items.length} 条，没看 ${items.length - seen} 条`; marks.replaceChildren(cells({ done: seen, total: items.length, label: '看过' })); };
  const open = o => e => { o.seen = true; count(); onOpen?.(o, e.currentTarget); };
  const row = (o, i) => h('button', { class: cls('k-item', i >= rest.length && 'more'), type: 'button', 'data-id': o.id, onclick: open(o) }, art(o), h('span', null, h('b', { class: 'k-item-t' }, o.title), h('span', { class: 'k-meta' }, h('span', { class: 'k-field' }, o.field), heatLine(o.heat)))); // more：默认不露，格子高的那一档才露
  const root = card({ title, action, area, className: 'k-feed', body: [
    h('button', { class: 'k-lead', type: 'button', 'data-id': lead.id, onclick: open(lead) }, art(lead), h('span', { class: 'k-lead-t' }, h('b', { class: 'k-item-t' }, lead.title), h('span', { class: 'k-why' }, lead.why), h('span', { class: 'k-meta' }, h('span', { class: 'k-field' }, lead.field), heatLine(lead.heat, true)))),
    h('div', { class: 'k-items', vars: { rows: Math.max(3, rest.length + (items.length < 5)), all: Math.max(3, rest.length + more.length + (items.length < 5)) } }, [...rest, ...more].map(row), items.length < 5 && h('p', { class: 'k-note' }, `${when}就这 ${items.length} 条`)),
  ] });
  root.querySelector('h2').after(note, marks);
  count();
  return Object.assign(root, { count }); // 别处改了 seen，叫它重数
}
// ===== 浮层 =====
let tipBox, tipTimer;
const tipBody = c => (typeof c === 'string' ? [h('span', null, c)] : [c.title && h('span', null, c.title), c.big && h('b', null, c.big), c.rows?.length && h('ul', null, c.rows.map(r => h('li', null, h('span', null, r.label), h('b', null, r.value))))]);
export function tip(target, content, side = 'top') {
  const show = () => {
    const c = typeof content === 'function' ? content() : content;
    if (!c) return;
    clearTimeout(tipTimer);
    tipBox ||= document.body.appendChild(h('div', { class: 'k-tip', 'aria-hidden': 'true' }, h('div')));
    tipBox.firstChild.replaceChildren(...tipBody(c).filter(Boolean));
    const mark = target.querySelector('.k-bar-f') || target, r = mark.getBoundingClientRect(), w = tipBox.offsetWidth, t = tipBox.offsetHeight, fresh = !tipBox.classList.contains('open');
    const below = side === 'top' && r.top - t - 8 < 8;
    const x = side === 'right' ? r.right + 8 : r.left + r.width / 2 - w / 2, y = side === 'right' ? r.top + r.height / 2 - t / 2 : below ? r.bottom + 8 : r.top - t - 8;
    tipBox.classList.toggle('jump', fresh); // 刚出来直接就位，换到隔壁再滑过去
    tipBox.style.setProperty('--x', Math.round(Math.min(innerWidth - w - 8, Math.max(8, x))) + 'px');
    tipBox.style.setProperty('--y', Math.round(y) + 'px');
    if (fresh) tipBox.offsetWidth; // 先落位再放开过渡
    tipBox.classList.add('open');
  };
  const hide = () => { clearTimeout(tipTimer); tipTimer = setTimeout(() => tipBox?.classList.remove('open'), 60); };
  target.addEventListener('pointerenter', show);
  target.addEventListener('focus', () => target.matches(':focus-visible') && show());
  target.addEventListener('pointerleave', hide);
  target.addEventListener('blur', hide);
  return target;
}
// 换页时叫一声：格子被整个拿走，不会有 pointerleave
export const hideTip = () => { clearTimeout(tipTimer); tipBox?.classList.remove('open'); };
let toastBox, toastTimer;
export function toast(text, { undo, bad } = {}) {
  toastBox ||= document.body.appendChild(h('div', { class: 'k-toast', role: 'status' }));
  const shut = () => { toastBox.classList.remove('open'); toastBox.inert = true; };
  toastBox.replaceChildren(h('i', null, icon(bad ? 'unlink' : 'check')), h('span', null, text), ...(undo ? [button({ label: '撤销', small: true, onClick: () => { shut(); undo(); } })] : []));
  toastBox.classList.toggle('bad', !!bad);
  toastBox.inert = false;
  toastBox.offsetWidth;
  toastBox.classList.add('open');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(shut, 5000);
}
// 弹窗里只填一个数：onSubmit 返回 promise，没存进去就把原因写在下面，填的还在
export function numberForm({ label, unit, min, max, step = 1, value, submit = '记下', note, onSubmit }) {
  const input = h('input', { type: 'number', inputmode: 'decimal', required: true, min, max, step, value }), say = h('p', { class: 'k-note', role: 'alert' }), go = h('button', { class: 'k-btn primary', type: 'submit' }, h('span', null, submit));
  const form = h('form', { class: 'k-form', onsubmit: async e => {
    e.preventDefault();
    go.disabled = form.saving = true;
    say.textContent = '';
    try { await onSubmit(input.valueAsNumber); } catch (err) { say.textContent = `没记上：${err.message}`; }
    go.disabled = form.saving = false;
  } }, h('label', null, h('span', null, label), h('span', { class: 'k-input' }, input, h('small', null, unit))), note, say, go);
  return form;
}
// 填了没保存就要关：× 、点外面、Esc、后退、改地址都先问一句。正在保存时一律关不掉，保存完自己关。
// 没改过字（或改了又改回原样）直接关。fields 缺省取弹层里所有输入框；busy 返回真表示正在保存。
// dirty(改过字没有)：页面自己判断有没有「真没存」的，缺省是字和打开时不一样。
export function holdUnsaved(d, { fields, busy, ask, host, focus, dirty } = {}) {
  const list = fields || [...d.querySelectorAll('input, select, textarea')];
  list.forEach(e => { e.dataset.was = e.value; });
  const changed = () => list.find(e => e.value !== e.dataset.was);
  let bar, later;
  const unsaved = () => (dirty ? dirty(!!changed()) : !!changed());
  d.dirty = unsaved;
  // 继续编辑或提交时撤销上次离开的意图，不抢当前输入框的焦点。
  const resume = () => {
    bar?.remove();
    bar = later = null;
  };
  d.addEventListener('input', resume);
  d.addEventListener('submit', resume, true);
  d.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (bar && b && !bar.contains(b) && !b.closest('header')) resume();
  }, true);
  const stay = () => {
    resume();
    changed()?.focus();
    focus?.();
  };
  function hold(go, reason) {
    if (busy?.()) return true;
    if (bar) {
      if (go) later = go; // 问着的时候又要去别的地址：放弃就去最后要去的那个
      if (reason === 'escape') stay();
      return true;
    }
    if (!unsaved()) return false;
    later = go;
    const keep = button({ label: '继续填', kind: 'primary', onClick: stay });
    const discard = button({ label: '放弃', onClick: () => {
      if (busy?.() || !bar?.contains(discard)) return;
      const to = later;
      resume();
      d.close();
      to?.();
    } });
    bar = h('div', { class: 'gy-quit' }, h('p', { role: 'alert' }, ask?.() || '填了还没保存，确定放弃？'), h('div', { class: 'gy-row' }, discard, keep));
    (host?.() || d).append(bar);
    keep.focus();
    return true;
  }
  d.holdClose = hold;
  return hold;
}
// 弹出一张清单（全部安排、更多页面）；浏览器自带的 dialog 管焦点和 Esc
export function sheet({ title, body, linked = false, returnFocus, hold }) {
  const from = document.activeElement;
  const request = reason => { if (!d.holdClose?.(undefined, reason)) d.close(); };
  const d = h('dialog', { class: 'k-sheet', 'aria-label': title }, h('header', null, h('h2', null, title), iconButton({ icon: 'close', label: '关上', plain: true, onClick: () => request('close') })), ...[body].flat());
  d.holdClose = hold;
  d.addEventListener('click', e => { if (e.target === d) request('outside'); });
  d.addEventListener('keydown', e => {
    if (e.key === 'Escape' && d.holdClose) { e.preventDefault(); request('escape'); }
  });
  d.addEventListener('cancel', e => {
    if (d.holdClose) { e.preventDefault(); request('escape'); }
  });
  if (linked) registerDialog(d);
  const finish = linked ? null : temporarySheet(() => d.close(), d);
  // close 事件异步触发。同步登记退回，紧跟的开层、改地址才能排到它后面。
  d.addEventListener('beforetoggle', e => { if (e.newState === 'closed') finish?.(); });
  d.addEventListener('close', () => {
    finish?.();
    d.remove();
    if (!from?.isConnected && document.activeElement === document.body) returnFocus?.()?.focus({ preventScroll: true });
  });
  document.body.append(d);
  d.showModal();
  return d;
}
