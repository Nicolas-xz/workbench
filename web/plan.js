// 主页（今天）和本周计划共用：读完成记录、打勾、改日程、弹窗里的「去做」链接和健身动作单
import { el, getJson, postJson } from './ui.js';
import { goLinks } from './golinks.js';
import { norm } from './calendar.js';

export const ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
export const load = (url, opt) => getJson(url, opt).catch(() => null);

// 写接口：失败就抛出带原因的错，弹层里显示
export async function post(url, body) {
  const r = await postJson(url, body).catch(() => null);
  if (!r) throw new Error('连不上工作台，稍后再试');
  if (r.ok) return;
  const why = (await r.json().catch(() => null))?.detail; // 填的数不合格时后端回的是一张单子，不是一句话
  throw new Error(why && typeof why === 'string' ? why : '没改成，稍后再试');
}

// 上次的内容：存本机浏览器，一个接口一份，带时间和日期（day 用发请求那一刻的）。坏了、放不下都当没有。
// 存的格式变了就把版本号加一：别的版本的存货一打开就清掉
const KEPT = 'wb_last:', KEEP = KEPT + '3:';
try { for (const k of Object.keys(localStorage)) if (k.startsWith(KEPT) && !k.startsWith(KEEP)) localStorage.removeItem(k); } catch { /* 存不了就算了 */ }
export function drop(url) { try { localStorage.removeItem(KEEP + url); } catch { /* 存不了就算了 */ } }
export function keep(url, data, day) {
  try { localStorage.setItem(KEEP + url, JSON.stringify({ at: Date.now(), day, data })); } catch { drop(url); }
}
export function last(url) {
  try { const x = JSON.parse(localStorage.getItem(KEEP + url)); return x?.day && x.data != null ? x : null; } catch { return null; }
}

export const doneSet = rows => new Set(rows.filter(r => r.kind === 'done').map(r => `${r.day}|${r.start}|${r.title}`));
// 这一周的完成记录：rows 原样（今天做了什么要用），done 是 day|start|title 的集合（日程格子打勾用）
export async function loadLog(week) {
  const rows = await load(`/api/log?start=${week.days[0].date}&end=${week.days[6].date}`);
  return rows && { rows, done: doneSet(rows) };
}

// 健身那行的动作单：和「开始训练」页同一份（/api/gym/next）；它排的不是这一天就照实说
async function gymDetail(day) {
  const g = await load('/api/gym/next');
  if (!g) return [el('p', '动作单没读到，点「开始训练」看', { className: 'dim' })];
  if (g.day === day.date && g.coach && g.coach.mode !== 'train') {
    const c = g.coach, text = c.acute ? '今天先别练' : c.mode === 'cardio' ? (c.cardio_min > 0 ? `轻松有氧 ${c.cardio_min} 分钟` : '轻松有氧') : g.day === ymd(new Date()) ? '今天休息' : '下一次休息';
    return [el('p', text, { className: 'dim' })];
  }
  if (g.day !== day.date || !g.pairs.length) return [el('p', '这天的动作单到时候再排（看前面几次练没练），点「开始训练」看当天的', { className: 'dim' })];
  const one = x => `${x.zh} ${x.sets} 组 × ${x.rep_low}–${x.rep_high} 次` + (x.rir != null ? ` · 留 ${x.rir} 次力气` : '') + (x.weight == null ? ' · 第一次先试出重量' : ` · ${x.weight} kg`);
  const ol = el('ol', null, { className: 'steps' });
  // 热身是几步（各有要领和视频，在「开始训练」页看）；五分化里有的组只有一个动作（b 为空）
  ol.append(el('li', '热身：' + g.warmup.map(w => w.name).join(' → ')),
    ...g.pairs.map((p, i) => el('li', p.b ? `超级组 ${i + 1}：${one(p.a)}；${one(p.b)}` : `第 ${i + 1} 组：${one(p.a)}`)));
  return [el('span', `动作单 · ${g.title}${g.deload ? ' · 减量周' : ''}`, { className: 'lbl' }), ol,
    el('span', '怎么算做完', { className: 'lbl' }), el('p', `${g.pairs.length} 组动作每组都在「开始训练」页记下重量和次数并保存`)];
}

// 动那张清单和它管的勾，同一时间只让一个页面来。手机用局域网地址打开时浏览器不给排队，就直接做，靠周计划写完再核对
export const alone = job => navigator.locks ? navigator.locks.request('wb_week_marks', job) : job();

// 周计划页记在本机的「挪了、勾还没跟上」（wb_week_marks）：在这里撤了勾，挪到这个位置的那条就不再补，老位置上那份一起撤。
// 原位置那件还在就是没挪成，这里撤的是另外一件，不动它。没撤成、读不到日程分不清的，留在清单里等周计划接着撤
async function unowe(day, row) {
  const KEY = 'wb_week_marks', read = () => { try { return JSON.parse(localStorage.getItem(KEY)).filter(o => Array.isArray(o?.spots)); } catch { return []; } };
  const here = k => k?.day === day.date && (k.start || '') === row[0] && norm(k.title) === norm(row[2]);
  if (!read().some(o => o.spots.some(here))) return;
  const days = (await load('/api/week?back=6'))?.days, there = k => days?.find(d => d.date === k.day)?.rows.some(r => r[0] === k.start && norm(r[2]) === norm(k.title));
  const save = list => { try { localStorage.setItem(KEY, JSON.stringify(list)); return true; } catch { return false; } };
  const mine = o => o.spots.some(here) && !there(o.from), all = read(), left = all.filter(mine);
  const rest = o => ({ ...o, spots: o.spots.filter(k => !here(k) && !there(k)), drop: true, busy: false, told: null, at: Date.now() });
  if (!save(all.map(o => mine(o) ? rest(o) : o)) || !days) return;
  for (const o of left) try {
    // 日程只读得到最近几天，再往前的说不准还在不在，那天的勾不动
    for (const k of [o.from, ...rest(o).spots]) if (days.some(d => d.date === k.day)) await post('/api/log/done', { ...k, done: false });
    save(read().filter(y => y.id !== o.id));
  } catch { /* 留在清单里 */ }
}

// after：写完之后重读（日程、完成记录）并重画。主页自己排写的先后，给 write 代替它；marking：点下去就叫一声，它回一个函数，写完再告诉它成没成
export function kit({ getWeek, weights, after, write = async job => { await job(); await after(); }, marking = () => () => {} }) {
  const setDone = (day, row, on, note) => {
    const told = marking(day, row, on);
    const job = async () => {
      try { await post('/api/log/done', { day: day.date, start: row[0], title: row[2], done: on, note }); } catch (e) { told(false); throw e; }
      told(true);
      if (!on) await unowe(day, row);
    };
    return write(() => on ? job() : alone(job)); // 撤勾要等周计划补完手上那条，不然刚撤掉又被它写回来
  };
  const onEdit = op => write(() => post('/api/schedule/edit', op));
  const onMove = (d, row, to, s, e) => onEdit({ op: 'move', day: d.date, start: row[0], title: row[2], to_day: to, to_start: s, to_end: row[1] ? e : '' });
  const links = row => goLinks(row, { weights });
  // more(day,row)：弹窗打开后再补的详解（异步），没有就 null
  const more = (day, row) => goLinks(row).some(g => g.href === '#/gym/train') ? gymDetail(day) : null;
  const actions = () => ({ onDone: setDone, onEdit, days: getWeek().days.map(d => d.date), links, more });
  return { setDone, onEdit, onMove, actions };
}
