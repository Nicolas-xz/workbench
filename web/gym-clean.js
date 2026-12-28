// 健身页读回来的几份数据先在这里洗一遍：里层缺了、是 null、是负数、没见过的，只让那一小块写「没读到」，页面别处按可空来画。
// 能不能练看不懂的（教练状态、哪里疼、第几天）标 odd，页面当「今天练不练没读到」，不猜
export const KINDS = ['d1', 'd2', 'd3', 'd4', 'd5'];
// 每处疼牵涉哪几块肌肉：和后端 gym/rules.py 的 REGIONS 一样（测试里对着它查）。接口只给部位名，疼还没存上时要靠它先把动作停掉
export const HURTS = { shoulder: ['front_delts', 'side_delts', 'rear_delts'], neck: ['front_delts', 'side_delts', 'rear_delts', 'back'], elbow: ['biceps', 'brachialis', 'forearms', 'triceps'], wrist: ['biceps', 'brachialis', 'forearms', 'triceps', 'chest', 'front_delts', 'side_delts'], lower_back: ['back', 'glutes', 'hamstrings', 'abs', 'obliques'], hip: ['glutes', 'quads', 'hamstrings', 'abs'], knee: ['quads', 'hamstrings', 'calves'], ankle: ['calves', 'quads'], chest: ['chest'], back: ['back'], biceps: ['biceps', 'brachialis'], forearms: ['forearms'], triceps: ['triceps'], abs: ['abs', 'obliques'], quads: ['quads'], hamstrings: ['hamstrings'], glutes: ['glutes'], calves: ['calves'], other: [] };
const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : null), objs = v => (Array.isArray(v) ? v.filter(obj) : []);
const str = v => (typeof v === 'string' ? v : ''), strs = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'string') : []);
const num = v => (Number.isFinite(v) ? v : null), pos = v => (v >= 0 ? num(v) : null), over = v => (v > 0 ? num(v) : null);
const date = v => (typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null), kind = v => (KINDS.includes(v) ? v : null);
const pair = v => (Array.isArray(v) && v.length === 2 && v.every(x => pos(x) != null) ? v : null);
const shift = (day, n) => { const d = new Date(day + 'T12:00'); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv'); };
// 一周是连着的七天：哪格的日期没了，从旁边那格推回来
const dated = v => { const all = Array.isArray(v) ? v.map(x => obj(x) || {}) : [], at = all.findIndex(x => date(x.day)); return at < 0 ? [] : all.map((x, i) => ({ ...x, day: date(x.day) || shift(all[at].day, i - at) })); };

const video = v => (str(obj(v)?.yt) ? v : null);
function move(x, alts) {
  if (!str(obj(x)?.id)) return null;
  return { ...x, zh: str(x.zh) || str(x.fr) || '名字没读到的动作', primary: str(x.primary) || null, secondary: strs(x.secondary), cues: strs(x.cues), last: Array.isArray(x.last) ? x.last.filter(pair) : [], alts: alts ? objs(x.alts).map(a => move(a)).filter(Boolean) : [],
    sets: x.sets > 0 ? Math.round(over(x.sets)) || null : null, rep_low: over(x.rep_low), rep_high: over(x.rep_high), target: str(x.target) || null, weight: pos(x.weight), step_kg: over(x.step_kg), reason: str(x.reason), note: str(x.note), video: video(x.video) };
}
const change = o => ({ ...o, zh: str(o.zh) || '一个动作', from_zh: str(o.from_zh) || '原来的动作', why: str(o.why), sets: pair(o.sets), weight: pair(o.weight), reps: Array.isArray(o.reps) && pair(o.reps[0]) && pair(o.reps[1]) ? o.reps : null });
const totals = t => (obj(t) ? Object.fromEntries(['items', 'sets', 'minutes'].filter(k => pair(t[k])).map(k => [k, t[k]])) : null);
const plan = c => ({ ...c, why: str(c.why), note: str(c.note), acute: !!c.acute, cardio_min: over(c.cardio_min), changes: objs(c.changes).filter(o => str(o.id)).map(change), totals: totals(c.totals), done: strs(c.done) });

function next(v) {
  const w = obj(v.week) || {}, cells = dated(w.days).map(d => ({ ...d, kind: kind(d.kind), minutes: over(d.minutes), muscles: Array.isArray(d.muscles) ? strs(d.muscles) : undefined })), coach = 'coach' in v ? obj(v.coach) : undefined;
  const pains = 'pains' in v ? (Array.isArray(v.pains) ? objs(v.pains).map(p => ({ ...p, region: str(p.region) || 'unknown', zh: str(p.zh) || '有个地方', muscles: Array.isArray(p.muscles) ? strs(p.muscles) : HURTS[p.region] || [] })) : null) : [];
  const out = { ...v, day: date(v.day), kind: kind(v.kind), pains: pains || [], stopped_muscles: strs(v.stopped_muscles), minutes: over(v.minutes), about: str(v.about),
    pairs: objs(v.pairs).map(p => ({ ...p, a: move(p.a, true), b: move(p.b, true), min: pos(p.min) ?? 8 })).flatMap(p => (p.a ? [p] : p.b ? [{ ...p, a: p.b, b: null }] : [])),
    days: objs(v.days).filter(d => kind(d.kind)).map(d => ({ ...d, name: str(d.name) || `第 ${d.kind[1]} 天`, items: pos(d.items), minutes: pos(d.minutes), muscles: Array.isArray(d.muscles) ? strs(d.muscles) : undefined })),
    week: { ...w, days: cells, n: pos(w.n) ?? cells.filter(d => ['done', 'planned'].includes(d.state)).length, done: pos(w.done) ?? cells.filter(d => d.state === 'done').length },
    warmup: objs(v.warmup).map(x => ({ ...x, name: str(x.name) || '热身', time: str(x.time), cues: strs(x.cues), video: video(x.video) })),
    open: obj(v.open) && Array.isArray(v.open.logged) ? { ...v.open, n: pos(v.open.n) ?? v.open.logged.length } : null,
    tired: str(obj(v.tired)?.reason) ? v.tired : null, feedback_due: date(obj(v.feedback_due)?.day) && kind(v.feedback_due.kind) ? v.feedback_due : null };
  if (coach) out.coach = plan(coach); else delete out.coach;
  if (coach === null || !pains || out.pains.some(p => p.region === 'unknown') || !out.day !== !out.kind || (v.kind && !out.kind) || (v.day && !out.day) || (coach && !out.coach.acute && !['train', 'rest', 'cardio'].includes(coach.mode))) out.odd = true;
  return out;
}

function body(v) {
  const g = obj(v.goal), goal = g && { ...g, start_kg: over(g.start_kg), target_lo: over(g.target_lo), target_hi: over(g.target_hi), height_cm: over(g.height_cm), age: over(g.age), start_day: date(g.start_day), end_day: date(g.end_day), bottle_ml: g.bottle_ml >= 1 ? num(g.bottle_ml) : null };
  const whole = goal && goal.start_kg && goal.target_lo && goal.target_hi && goal.start_day && goal.end_day && goal.start_day < goal.end_day;
  const p = whole ? obj(v.plan) || {} : null, st = obj(v.status), t = obj(v.targets), r = obj(v.rings), ring = k => ({ value: pos(obj(r[k])?.value), target: over(obj(r[k])?.target) });
  const weights = objs(v.weights).filter(w => date(w.day) && over(w.kg)).sort((a, b) => (a.day < b.day ? -1 : 1));
  return { ...v, weights, last_weight_date: date(v.last_weight_date) || weights.at(-1)?.day || null, lost: num(v.lost),
    goal: whole ? goal : null, part: goal, // part：目标缺了一项时，表里还能带出别的几项
    plan: p && { ...p, mid: over(p.mid) || (goal.target_lo + goal.target_hi) / 2, rate: over(p.rate), expected_today: over(p.expected_today) },
    status: st && { ...st, diff: num(st.diff), state: str(st.state), day: date(st.day) },
    targets: t && { kcal: over(t.kcal), protein_g: over(t.protein_g), water_ml: over(t.water_ml), tdee: over(t.tdee), reasons: strs(t.reasons) },
    rings: r && Object.fromEntries(['activity', 'sleep', 'water'].map(k => [k, ring(k)])),
    week: dated(v.week).map(d => ({ ...d, sleep_min: pos(d.sleep_min), steps: pos(d.steps), active_kcal: pos(d.active_kcal) })) };
}

const TIME = /^\d\d?:\d\d$/;
const week = v => ({ ...v, days: objs(v.days).map(d => ({ ...d, rows: (Array.isArray(d.rows) ? d.rows : []).filter(r => Array.isArray(r) && TIME.test(r[0]) && typeof r[2] === 'string') })) });

const told = l => ({ ...plan(l), mode: ['rest', 'cardio'].includes(l.mode) ? l.mode : 'train', later: undefined });
function coach(v) {
  const known = xs => objs(xs).filter(m => str(m.text)), s = obj(v.spend);
  return { ...v, state: str(v.state) || 'error', text: str(v.text), regions: Array.isArray(v.regions) ? objs(v.regions).filter(r => str(r.region) && str(r.zh)) : null, key: obj(v.key),
    memory: known(v.memory).map(m => ({ ...m, day: date(m.day) })), spend: s && pos(s.usd) != null ? { ...s, cap: over(s.cap) } : null,
    messages: objs(v.messages).map(m => ({ ...m, text: str(m.text), at: str(m.at), card: obj(m.card) && { ...m.card, ...told(m.card), later: objs(m.card.later).filter(l => kind(l.kind)).map(l => ({ ...l, ...told(l), day: date(l.day) })), remembered: known(m.card.remembered), blocked: strs(m.card.blocked), sore: strs(m.card.sore) } })) };
}

export const clean = { next, body, week, coach, volume: v => v };
