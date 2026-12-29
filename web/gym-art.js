import { h, icon, cells, toast as kitToast } from './kit.js';
import { figure } from './figure.js';
import { today } from './gym-store.js';
import { shown } from './ui.js';

// 健身页的图形件和写法（小人、水瓶、睡眠柱、计划线、日期和重量怎么写）。只有健身页和训练页用
// 手机上提示条在顶上；页面往下滚过、主卡按钮正好在那儿时，改放底下
export function toast(...a) {
  kitToast(...a);
  const t = document.querySelector('.k-toast');
  t.classList.remove('low');
  const r = t.getBoundingClientRect();
  t.classList.toggle('low', [...document.querySelectorAll('.pg-gym .gy-hero .gp-acts button')].some(b => { const q = b.getBoundingClientRect(); return q.top < r.bottom && q.bottom > r.top; }));
}

const NS = 'http://www.w3.org/2000/svg';
export const DAY_ZH = '日一二三四五六', art = id => `/img/ex/${id}.svg`;
export const parts = day => day.split('-').map(Number), md = day => `${parts(day)[1]} 月 ${parts(day)[2]} 日`, weekday = day => DAY_ZH[new Date(day + 'T12:00').getDay()];
export const days = (a, b) => Math.round((new Date(b + 'T12:00') - new Date(a + 'T12:00')) / 864e5);
export const hm = m => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`, mmss = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
export const isBody = x => x.equipment === 'bodyweight', unit = x => (x.equipment === 'dumbbell' ? 'kg 一只' : 'kg'), kg = (x, w) => (w === 0 && isBody(x) ? '自重' : `${w} kg`);
export const range = (a, b) => (a === b ? `${a}` : `${a} 到 ${b}`), reps = x => (x.target ? `每组${x.target}` : x.rep_low == null && x.rep_high == null ? '每组几次没读到' : `每组 ${range(x.rep_low ?? x.rep_high, x.rep_high ?? x.rep_low)} 次`);
// 上次每组一样重才合着写；不一样就一组一组写
export const lastText = x => (!x.last.length ? '' : new Set(x.last.map(v => v[0])).size > 1 ? `上次 ${x.last.map(([w, r]) => `${w || '自重'}×${r}`).join(' ')}` : `上次${isBody(x) && !x.last[0][0] ? '' : ' '}${kg(x, x.last[0][0])}，${x.last.map(v => v[1]).join(' ')} 次`);
export const moved = x => (x.weight != null && x.last.length && x.weight !== x.last[0][0] ? x.reason : ''); // 重量和上次不一样，写后端给的原因
// 图没读到：换成人形，练到的那几块上色，不留空格子
export const drawing = (id, zh = '', ms = []) => h('img', { src: art(id), alt: zh && zh + '的动作图', decoding: 'async', onerror: e => e.target.replaceWith(dayFigure(ms[0] === 'back' ? 'back' : 'front', ms, true)) });
export const draws = (x, zh) => drawing(x.id, zh, [x.primary, ...x.secondary]);
// 这一天练哪几块肌肉：接口给了 muscles（按主练排）就用；现在还没给，从名字里的字认，认不出就画一个不上色的人形
const WORDS = [['全身', ['chest', 'back', 'front_delts', 'quads', 'abs', 'biceps']], ['胸', ['chest']], ['背', ['back']], ['二头', ['biceps']], ['三头', ['triceps']], ['腿', ['quads', 'hamstrings', 'glutes', 'calves']], ['臀', ['glutes']], ['肩', ['front_delts', 'side_delts', 'rear_delts']], ['手臂', ['biceps', 'triceps', 'forearms']], ['核心', ['abs', 'obliques']]];
export const short = name => (shown(name).match(/（(.+)）/)?.[1] || shown(name)).replace(/ \+ /g, '和');
export const GROUPS = [['胸', ['chest']], ['背', ['back']], ['腿', ['quads', 'hamstrings', 'glutes', 'calves']], ['肩', ['front_delts', 'side_delts', 'rear_delts']], ['手臂', ['biceps', 'brachialis', 'triceps', 'forearms']], ['核心', ['abs', 'obliques']]];
const BEHIND = ['back', 'rear_delts', 'glutes', 'hamstrings'];
export const hits = ({ name = '', muscles: given } = {}) => { const got = WORDS.filter(([w]) => name.includes(w)).sort((a, b) => name.indexOf(a[0]) - name.indexOf(b[0])), muscles = given || got.flatMap(g => g[1]); return { word: got[0]?.[0] || GROUPS.find(g => g[1].includes(muscles[0]))?.[0] || '练', side: BEHIND.includes(muscles[0]) ? 'back' : 'front', muscles }; };
export const DOWN = { no_key: '教练还没接上，照原计划练', bad_key: 'key 用不了了，照原计划练', no_credit: '教练的额度用完了，照原计划练', cap: '这个月聊到上限了，下月 1 号恢复', offline: '教练没连上，照原计划练', error: '教练这边出错了，照原计划练' }, KEYED = ['no_key', 'bad_key', 'no_credit'];
// 盖在图上的透明按钮：点图看明细，首屏不加字
export const hit = (name, onClick) => h('button', { type: 'button', class: 'gy-hit', 'aria-label': name, onclick: onClick });
export const daily = rows => h('ul', { class: 'gy-daily' }, rows.map(([day, value, note]) => h('li', null, h('span', null, day), h('small', null, note || ''), h('b', null, value))));
export const facts = rows => h('dl', { class: 'gy-facts' }, rows.map(([k, v, unit]) => h('div', null, h('dt', null, k), h('dd', null, v, unit && h('small', null, ' ' + unit)))));
export const plain = (label, onClick, o = {}) => h('button', { type: 'button', class: 'gy-plain' + (o.class ? ' ' + o.class : ''), onclick: onClick, 'data-f': o.f, 'aria-label': o.name }, o.icon && icon(o.icon), h('span', null, label), o.go && icon('go'));

// 疼的地方在小人上的位置：[x, y]，正面 x 从 40 起，背面从 764 起
const SPOTS = { knee: [[276, 985], [452, 985]], elbow: [[178, 508], [550, 508]], wrist: [[128, 690], [600, 690]], shoulder: [[224, 352], [504, 352]], neck: [[364, 262]], hip: [[262, 650], [466, 650]], ankle: [[290, 1255], [438, 1255]], lower_back: [[1086, 590]], chest: [[308, 375], [420, 375]], back: [[1086, 450]], biceps: [[200, 450], [528, 450]], brachialis: [[200, 470], [528, 470]], forearms: [[140, 600], [590, 600]], triceps: [[925, 450], [1245, 450]], abs: [[364, 560]], obliques: [[280, 560], [448, 560]], quads: [[278, 800], [450, 800]], hamstrings: [[1010, 890], [1160, 890]], glutes: [[1030, 710], [1140, 710]], calves: [[1000, 1080], [1170, 1080]], front_delts: [[230, 356], [498, 356]], side_delts: [[224, 352], [504, 352]], rear_delts: [[952, 354], [1220, 354]] };
// 疼＝圆圈加叉，打在关节上；上色的肌肉只表示练到
export function markHurt(svg, regions) {
  const x0 = svg.viewBox.baseVal.x || +svg.getAttribute('viewBox').split(' ')[0];
  for (const at of new Set(regions)) for (const [x, y] of SPOTS[at] || []) if (x > x0 && x < x0 + 648) {
    const g = document.createElementNS(NS, 'g');
    g.setAttribute('class', 'gy-hurt');
    g.setAttribute('data-at', at);
    g.innerHTML = `<circle cx="${x}" cy="${y}" r="46"/><path d="M${x - 17} ${y - 17}l34 34m0-34l-34 34"/>`;
    svg.append(g);
  }
  return svg;
}
// 可进公共：dayFigure（一天练到哪：小人形上那几块上色，实心是练过，斜纹是还没练；'stop' 是停练，不上色，身上两道竖杠，记过组的那几块描边）
export function dayFigure(side, muscles, done) {
  const f = figure(side, Object.fromEntries(muscles.map(m => [m, 1])));
  f.setAttribute('class', 'gy-fig' + (done === 'stop' ? ' stop' : done ? ' done' : ''));
  f.querySelectorAll('.m').forEach(p => p.style.removeProperty('fill'));
  if (done === 'stop') {
    const p = document.createElementNS(NS, 'path'), x = +f.getAttribute('viewBox').split(' ')[0] + 324;
    p.setAttribute('class', 'gy-pause');
    p.setAttribute('d', `M${x - 52} 480v250m104 0v-250`);
    f.append(p);
  }
  return f;
}
// 斜纹在 svg 里要一个图案，整页共用一个
export function hatchDef() {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('class', 'gy-defs');
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = '<defs><pattern id="gy-hatch" width="46" height="46" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect class="a" width="46" height="46"/><rect class="b" width="15" height="46"/></pattern><pattern id="gy-hatch-s" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect class="a" width="4" height="4"/><rect class="b" width="1.300" height="4"/></pattern></defs>';
  return s;
}
// 可进公共：bottles（一瓶一个：实心是喝了，斜纹是还没喝；放不下 24px 高时由 CSS 切成分段条）
export function bottles(done, total) {
  const n = Math.min(12, Math.max(total, done));
  const one = on => { const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 22 56'); s.setAttribute('class', on ? 'on' : ''); s.innerHTML = '<path d="M7.500 2h7v7c0 3 6 4.500 6 11v29a5 5 0 0 1-5 5h-9a5 5 0 0 1-5-5V20c0-6.500 6-8 6-11z"/><path class="cap" d="M7 5.500h8"/>'; return s; };
  const svgs = h('div', { class: 'gy-b-svgs' }, Array.from({ length: n }, (_, i) => one(i < done)));
  const bar = cells({ done, total: Math.max(total, done), label: `喝了 ${done} 瓶${total ? `，目标 ${total} 瓶` : ''}` });
  bar.classList.add('gy-b-bar');
  bar.setAttribute('aria-hidden', 'true');
  return h('div', { class: 'gy-bottles', role: 'img', 'aria-label': `喝了 ${done} 瓶${total ? `，目标 ${total} 瓶` : ''}` }, svgs, bar);
}
// 可进公共：nights（一晚一根：实心是睡了多久，斜纹补到目标；没戴表那晚是空的）
export const nights = (week, target) => h('ol', { class: 'gy-nights' }, week.map((d, i) => h('li', { class: d.day === today() ? 'on' : null, 'aria-label': `${md(d.day)}，${d.sleep_min == null ? '没戴手表' : `睡了 ${hm(d.sleep_min)}`}` },
  d.sleep_min == null ? h('em', null, '没戴') : h('i', { vars: { v: Math.min(1, d.sleep_min / 540), g: target / 540 } }, h('i')), h('span', null, weekday(d.day)))));
// 可进公共：planLine（称过的点连成线，虚线是计划，一直画到目标那天）
export const unweighed = b => (b.last_weight_date ? '定目标后还没称' : '还没称过'); // weights 只有定目标以后的
export function planLine(b) {
  const { goal: g, plan: p, weights } = b;
  const mid = p.mid, all = days(g.start_day, g.end_day), hi = Math.max(g.start_kg, g.target_hi, mid, ...weights.map(w => w.kg)) + .6, lo = Math.min(g.start_kg, g.target_lo, mid, ...weights.map(w => w.kg)) - .4;
  const X = d => Math.max(0, Math.min(100, days(g.start_day, d) / all * 100)), Y = v => (hi - v) / (hi - lo) * 100, s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 100 100');
  s.setAttribute('preserveAspectRatio', 'none');
  const y0 = Y(g.start_kg), y1 = Y(mid), tx = X(today());
  const pts = weights.map(w => `${X(w.day)} ${Y(w.kg)}`);
  s.innerHTML = `<rect class="band" x="0" width="100" y="${Y(g.target_hi)}" height="${Y(g.target_lo) - Y(g.target_hi)}"/><path class="plan" d="M0 ${y0}L100 ${y1}"/>${pts.length ? `<path class="real" d="M${pts.join('L')}"/>` : ''}${pts.map(p => `<path class="dot" d="M${p}h0"/>`).join('')}`;
  // 「今天」挪到虚线碰不到且不出框的一侧
  const yAt = x => y0 + (y1 - y0) * (x / 100);
  const cands = [
    { cls: 'at-top at-right', x0: tx + 1.5, x1: tx + 20, y0: 0, y1: 38, ok: tx <= 78 },
    { cls: 'at-bottom at-right', x0: tx + 1.5, x1: tx + 20, y0: 62, y1: 100, ok: tx <= 78 },
    { cls: 'at-top at-left', x0: tx - 20, x1: tx - 1.5, y0: 0, y1: 38, ok: tx >= 22 },
    { cls: 'at-bottom at-left', x0: tx - 20, x1: tx - 1.5, y0: 62, y1: 100, ok: tx >= 22 },
  ];
  const dist = c => {
    const a = yAt(Math.max(0, c.x0)), e = yAt(Math.min(100, c.x1));
    const minY = Math.min(a, e), maxY = Math.max(a, e);
    return maxY < c.y0 ? c.y0 - maxY : minY > c.y1 ? minY - c.y1 : 0;
  };
  const best = cands.filter(c => c.ok).sort((a, c) => dist(c) - dist(a))[0] || cands[0];
  const at = weights.at(-1);
  return h('div', { class: 'gy-plan', role: 'img', 'aria-label': `${at ? `从 ${g.start_kg} kg 到现在 ${at.kg} kg` : `${unweighed(b)}，起点 ${g.start_kg} kg`}，目标 ${range(g.target_lo, g.target_hi)} kg` }, h('div', null, s, h('b', { vars: { x: tx + '%' } }, h('span', { class: best.cls }, '今天')), h('em', { vars: { x: '62%', y: Y(g.start_kg + (mid - g.start_kg) * .62) + '%' } }, '计划')), h('p', null, h('span', null, `${md(g.start_day)} ${g.start_kg} kg`), h('span', null, `${md(g.end_day)} `, h('b', null, `目标 ${range(g.target_lo, g.target_hi)}`))));
}
// 弹层里那张：指到哪个点、或者聚焦后按左右键，下面就写那一次是哪天、多少
export function weightChart(b, say) {
  const all = b.weights, box = planLine(b), out = h('p', { class: 'gy-read', role: 'status' });
  if (!all.length) return box;
  const { goal: g } = b, span = days(g.start_day, g.end_day), at = w => Math.max(0, Math.min(1, days(g.start_day, w.day) / span)), dots = box.querySelectorAll('.dot'), area = box.firstChild;
  let i = all.length - 1;
  const show = n => { i = Math.max(0, Math.min(all.length - 1, n)); dots.forEach((d, j) => d.classList.toggle('on', j === i)); out.textContent = `${md(all[i].day)}，${all[i].kg} kg，${say(all[i])}`; };
  area.addEventListener('pointermove', e => { const r = area.getBoundingClientRect(), x = (e.clientX - r.left) / r.width; show(all.reduce((m, w, j) => (Math.abs(at(w) - x) < Math.abs(at(all[m]) - x) ? j : m), 0)); });
  const root = h('div', { class: 'gy-chart', role: 'group', tabindex: 0, 'aria-label': '体重曲线，左右键看每一次', onkeydown: e => { const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (by) { e.preventDefault(); show(i + by); } } }, box, out);
  show(i);
  return root;
}
