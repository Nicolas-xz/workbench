// 主页每个接口用得到哪些字段（只有这些会存进本机浏览器），和上次的内容隔了天、跨了周还作不作数。不碰 DOM
import { ymd } from './plan.js';

// 六个部位各算哪几块肌肉
export const PARTS = [['胸', ['chest']], ['背', ['back']], ['腿', ['quads', 'hamstrings', 'glutes', 'calves']], ['肩', ['front_delts', 'side_delts', 'rear_delts']],
  ['手臂', ['biceps', 'brachialis', 'forearms', 'triceps']], ['核心', ['abs', 'obliques']]];

const pick = (x, keys) => x && Object.fromEntries(keys.split(' ').filter(k => x[k] !== undefined).map(k => [k, x[k]]));
const bad = why => { throw new Error(why); };
const list = x => (Array.isArray(x) ? x : bad('不是一张单子'));
const SLIM = {
  '/api/today': d => ({ rows: list(d.rows), error: d.error }),
  '/api/log': xs => list(xs).filter(x => x.kind === 'done').map(x => pick(x, 'kind day start title')),
  '/api/week': d => ({ days: d.days.map(x => pick(x, 'date head note rows')) }),
  '/api/route': d => (d.error ? { error: d.error } : {
    ...pick(d, 'week stuck'), next: pick(d.next, 'title min href'), weeks: d.weeks.map(x => pick(x, 'n goal optional done total')),
  }),
  '/api/progress': d => ({ gym: list(d.gym).map(x => pick(x, 'week n min')) }),
  '/api/gym/next': d => (d.day === undefined ? bad('没有 day') : { ...pick(d, 'day open kind title minutes'), pairs: d.pairs?.map(p => ({ a: pick(p.a, 'primary'), b: pick(p.b, 'primary') })), days: d.days?.map(x => pick(x, 'kind name')), week: pick(d.week, 'done n'), coach: d.coach && { mode: d.coach.mode, acute: !!d.coach.acute, cardio_min: d.coach.cardio_min } }),
  '/api/gym/volume': d => pick(d, PARTS.flatMap(p => p[1]).join(' ')),
  '/api/body': d => ({ goal: d.goal && { lo: d.goal.start_kg - d.goal.target_hi, hi: d.goal.start_kg - d.goal.target_lo, bottle_ml: d.goal.bottle_ml }, lost: d.lost, progress: d.progress,
    rings: d.rings && Object.fromEntries(['water', 'sleep', 'activity'].map(k => [k, pick(d.rings[k], 'value target')])),
    week: list(d.week).map(x => pick(x, 'day sleep_min steps active_kcal')), weights: list(d.weights).slice(-1).map(x => pick(x, 'day kg')), last_weight_date: d.last_weight_date }),
  '/api/french/stats': d => ({ stats: pick(d.stats, 'rate7 rate7_prev'), daily: d.daily.map(x => pick(x, 'date fautes')) }),
  '/api/french/today': d => ({ cards: { length: d.cards.length }, ...pick(d, 'done minutes spoke') }),
  '/api/review': xs => list(xs).map(x => pick(x, 'name done total days_left')),
  '/api/review/weights': xs => list(xs).map(x => pick(x, 'name code weight')),
  // 点开的讲解层先用这份画出标题和封面，正文另取
  '/api/radar/domains': d => ({ ...pick(d, 'date as_of top stale'), domains: list(d.domains).map(x => ({ ...pick(x, 'id name'),
    items: list(x.items).map(i => pick(i, 'id domain rank source title one_liner desc pick_reason score metric spark handle author_name cover_kind cover_url cover_w cover_h avatar_url is_read has_deep_dive url saved_to_topic queued_for_deep_dive tags lang rank_prev is_new streak_days posted_at')) })) }),
};
// 内容不对的回答：画的时候会抛错，那张卡写「读不到」
export const BAD = Object.freeze({});
export const slim = (url, data) => { if (data == null) return null; try { return SLIM[url](data); } catch (err) { console.error(url, err); return BAD; } };

// 存进本机的那份：备注只在弹窗里用、现读现用，不留；体重、睡眠这些身体数据整份不留
export const bare = (url, data) => (url === '/api/body' ? null : url === '/api/week' ? { ...data, days: data.days.map(({ note, ...x }) => x) } : data);

// day 那天的内容，今天（now）还能不能显示；不能就是 null
const DAILY = ['/api/today', '/api/log', '/api/week', '/api/gym/next', '/api/french/today', '/api/radar/domains', '/api/body'];
const monday = s => { const d = new Date(s + 'T12:00'); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return ymd(d); };
export function valid(url, data, day, now) {
  if (data == null || day === now) return data;
  if (DAILY.includes(url) || url === '/api/route' && monday(day) !== monday(now)) return null;
  if (url === '/api/review') return data.map(({ days_left, ...x }) => x); // 「还有 N 天」会过期
  return data;
}
