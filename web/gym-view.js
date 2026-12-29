import { activityEmpty, sleepEmpty } from './empty-copy.js';
import { h, icon, num, cells, card, button, iconButton, tag, topBar, dial, sparkline, bodyMap, progressList, sheet, tip, emptyState } from './kit.js';
import { every, live, onLeave, foldButton } from './app.js';
import { getJson, postJson } from './ui.js';
import { LATER, cups, madeUp, makeUp, owed, send, tap } from './water.js';
import { muscleShort, muscleName } from './muscles.js';
import { pull, swapsById, kgOk, blank, fill, allSets, unsaved } from './gym-logic.js';
import { today, load, keep, drop, put, settled, store, setLive, claim, release, waitClaim, elsewhere, late, flush, pickedKind, started, pickDay } from './gym-store.js';
import { toast, art, md, weekday, days, hm, mmss, isBody, unit, kg, range, reps, lastText, moved, drawing, draws, short, GROUPS, hits, hit, daily, facts, plain, markHurt, dayFigure, hatchDef, bottles, nights, planLine, unweighed, weightChart, DOWN, KEYED } from './gym-art.js';
import { clean, HURTS } from './gym-clean.js';
import { mountCoach } from './pages/gym-coach.js';

// 健身页和训练页是同一张页：#/gym 看今天、#/gym/train 正在练，只差主卡和旁边那几张
const REST_AB = 30, REST_ROUND = 90; // docs/gym-rules-research.md B5：组内 ≤30 秒，一轮做完 90–120 秒
const IDLE = 72e5; // 离上一组超过两小时，又过了零点：不是同一节了
const WARM = 5; // 热身分钟，和后端 plan.WARMUP_MIN 一样
const EQUIP = { machine: '器械', cable: '龙门架', dumbbell: '哑铃', smith: '史密斯架', bodyweight: '自重' };
const ACUTE = '像是急性伤：今天别练了，先休息；没缓解或者加重就去看医生。', MEDICAL = '这不是医疗建议。哪里刺痛或关节痛就停，连续两次同一处痛，请看医生或理疗师。';
const FEEL = [['good', '状态好'], ['ok', '一般'], ['tired', '累']];
const URLS = { next: () => '/api/gym/next' + (pickedKind() ? '?kind=' + pickedKind() : ''), volume: () => '/api/gym/volume', body: () => '/api/body', week: () => '/api/week', coach: () => '/api/gym/coach' };
// 回了 200 但样子不对（{ok:false}、空的）也算没读到，不当成「没有」
const SHAPE = { next: v => Array.isArray(v?.pairs) && Array.isArray(v.week?.days), volume: v => !!v && Object.values(v).length > 0 && Object.values(v).every(n => Number.isFinite(n) && n >= 0), body: v => Array.isArray(v?.weights) && Array.isArray(v.week), week: v => Array.isArray(v?.days), coach: v => Array.isArray(v?.messages) };
const get = async k => { const v = await getJson(URLS[k]()); if (!SHAPE[k](v)) throw new Error(k + ' 样子不对'); return clean[k](v); };
const LABEL = { next: '今天的训练', body: '身体数据', volume: '近四周练到哪', week: '日程', coach: '教练' };
const EMPTY = { day: null, kind: null, pairs: [], days: [], stopped_muscles: [], week: { n: 0, done: 0, days: [] } };
const copy = v => (v === undefined ? v : structuredClone(v));

let turn = 0;
let missed = null; // 隔天按的「做完这组」：重排以后没记上的那一组 { x, w, r, day }。画出训练页才清；又过了一天就不提了
let pause = null; // 组间休息 { end, total }：放在外面，重画、重读都不断
let ac = null; // 提示音
// 点了「哪里疼」还没存上的部位 { region, zh, day：哪天点的, at：几时点的, bad：没存上, saved：存上了还没读回来 }：先停着，换页、刷新都不丢
const HURT = 'workbench-hurt', hurting = new Map();
try { for (const p of JSON.parse(localStorage.getItem(HURT)) || []) if (HURTS[p.region]) hurting.set(p.region, { ...p, bad: !p.saved }); } catch { /* 坏了就当没有 */ }
const keepHurt = () => { try { if (hurting.size) localStorage.setItem(HURT, JSON.stringify([...hurting.values()])); else localStorage.removeItem(HURT); } catch { /* 存不下就只留在内存里 */ } };

export async function gymPage(host, here, train) {
  const me = ++turn, alive = () => here() && me === turn;
  const root = h('div', { class: 'pg-gym k-app' });
  host.append(root);
  const D = { next: undefined, volume: undefined, body: undefined, week: undefined, coach: undefined }; // undefined = 还没读到，null = 没读到
  const stale = new Set(), failed = new Map(); // 这次没读到、先看着上次的；写失败还没补上的 → 失败时排到第几件
  const S = { sel: null, draft: {}, err: '', fin: null, said: '', gate: null, bad: false, lost: null };
  let s = null, names = {}, asked = false, over = null; // s = 本机的那份训练记录；names：计划里已经没有的动作叫什么；over = 正在保存「结束」
  let serial = 0, entry = 0, sig = '', spot = null, tapped = -1e3, lock = null, last = 0, busy = false, more = false;
  const nth = {}, seenAt = {}, lined = new Set(), told = []; // 每份第几次读、几点读到的；排着队在存的；存完等着一起说的
  let jobs = 0;
  let line = Promise.resolve(), reading = null, latest = null, own = null; // own：过零点还在练，零点前教练怎么说的
  const quit = new AbortController();

  // ===== 后端给的今天 =====
  const N = () => D.next || EMPTY;
  // next 里没有 coach 这一项，就是教练没动过
  const coached = () => N().coach || { mode: 'train', why: '', note: '', changes: [], edited: false, acute: false, cardio_min: null };
  const changes = () => coached().changes || [];
  const known = () => !N().odd && (['train', 'rest', 'cardio'].includes(coached().mode) || !!coached().acute); // 没见过的状态当没读到，不猜能不能练
  const theDay = kind => N().days?.find(d => d.kind === kind), dayOf = kind => theDay(kind)?.name || '';
  const title = () => (N().kind ? short(dayOf(N().kind)) : '健身');

  // ===== 今天这次：哪几个动作、各几组、做到哪。后端的计划不改，换了什么、跳了什么都记在本机那份里 =====
  function list() {
    if (!s) return [];
    const out = N().pairs.flatMap((p, i) => ['a', 'b'].filter(k => p[k]).map(k => ({ first: p[k], x: p[k].alts?.find(a => a.id === s.swap?.[p[k].id]) || p[k], i, p, k })));
    for (const o of out) o.mate = out.find(q => q.i === o.i && q.k !== o.k)?.x;
    return out;
  }
  const X = id => list().find(o => o.x.id === id);
  const got = x => s?.sets?.[x.id] || [];
  const count = () => allSets(s?.sets).length;
  function person(id) { // 这个动作叫什么：计划里、替代动作里、都没有就问全表
    for (const p of N().pairs) for (const x of [p.a, p.b]) { const y = x && (x.id === id ? x : x.alts?.find(a => a.id === id)); if (y) return y; }
    return { secondary: [], last: [], ...names[id], id, zh: names[id]?.zh || '另一个动作' };
  }
  // 记过组、现在不在名单里的（换掉了，或计划后来不排了）；of = 原来在哪个位置
  function gone() {
    const all = list();
    return Object.keys(s?.sets || {}).filter(id => s.sets[id].length && !all.some(o => o.x.id === id)).map(id => ({ x: person(id), of: (all.find(o => o.first.id === s.was?.[id]) || all.find(o => o.first.id === id || o.first.alts?.some(a => a.id === id)))?.first.id }));
  }
  const kept = (cut = s?.cut) => { const ps = N().pairs; if (!cut) return ps.length; let n = 0, t = WARM; while (n < ps.length && (t += ps[n].min) <= cut) n++; return Math.max(1, n); };
  // 伤病只问这里：今天能不能练（acute）、部位说清没有（unclear）、哪几处疼（sore）、这个动作为什么不做（why）
  function injury(x) {
    const n = N(), pains = n.pains || [], told = pains.filter(p => p.region !== 'acute'), acute = !!coached().acute || told.length < pains.length;
    const sore = [...told, ...[...hurting.values()].filter(p => !told.some(q => q.region === p.region)).map(p => ({ ...p, muscles: HURTS[p.region] }))];
    const at = x && sore.find(p => [x.primary, ...x.secondary].some(m => p.muscles?.includes(m)));
    const why = !x ? '' : at ? `${at.zh}疼，先停` : n.stopped_muscles?.includes(x.primary) ? `${muscleShort(x.primary)}连续两次痛，先停` : x.stopped ? changes().find(c => c.id === x.id)?.why || '碰到疼的地方，先停' : !x.primary && (sore.length || n.stopped_muscles?.length) ? '没读到它练哪块，有地方疼就先不做' : '';
    return { acute, sore, unclear: !!n.pain_unclear && !n.pain_placed, why }; // 点过部位以后 pain_unclear 还是真，另给 pain_placed（plan.py）
  }
  const halted = () => injury().acute || coached().mode !== 'train';
  // 今天是不是不练了：急性伤没好，或教练叫停的就是今天（叫停的可能是明天）
  // late：过零点还在练，教练叫停的是新的这一天，动作还是零点前那份
  const onDay = () => N().late?.day || N().day;
  const restToday = () => injury().acute || (coached().mode !== 'train' && onDay() === today());
  const forToday = () => onDay() === today(); // 自己选的那天，后端也记在今天
  // 同一天练了（要练）几节，拆成一节一格，先练完的在前
  const each = d => [...(d.before || []).map(b => ({ ...b, day: d.day, state: 'done' })), d];
  const weekDays = () => (N().week?.days || []).map(w => {
    const { mode } = w, now = w.day === today(); // 后面几天教练叫休息的，state 还是 planned，看 mode；练完和没排的不带 mode
    const state = w.state === 'done' ? 'done' : now && injury().acute ? 'stopped' : w.state !== 'planned' ? w.state : mode === 'rest' ? (now ? 'stopped' : 'rest') : mode === 'cardio' ? 'cardio' : mode !== 'train' ? '' : w.muscles?.length === 0 ? 'none' : 'planned';
    return { ...w, state, min: mode === 'cardio' ? w.minutes : null };
  });
  const seen = d => { const k = theDay(d.kind); return hits({ name: k?.name, muscles: d.muscles || (k?.muscles?.length ? k.muscles : null) }); };
  // 这次记过组的。停练那天本机没有（在别的设备记的）就看后端 open 里有几组
  const trained = () => [...new Set([...list(), ...gone()].filter(o => got(o.x).length).map(o => o.x.primary).filter(Boolean))];
  function dayText(d) {
    const name = short(dayOf(d.kind)), n = d.day === today() ? count() : 0;
    const [word, say, note = ''] = { done: [seen(d).word, name, '练过了'], planned: [seen(d).word, name, n ? `已记 ${n} 组` : '还没练'], cardio: ['有氧', `有氧${d.min ? ` ${d.min} 分钟` : ''}`, '还没练'], none: ['不练', '没有要练的动作'], stopped: ['停练', '停练', n ? `已记 ${n} 组` : ''], rest: ['休', '休息'] }[d.state] || ['没读到', '没读到'];
    return { word, say, note };
  }
  const when = () => { const n = onDay() && !forToday() ? days(today(), onDay()) : 0; return n > 1 ? `周${weekday(onDay())}` : n > 0 ? '明天' : '今天'; };
  // 这个动作今天不做：是疼、是自己跳过、还是时间不够
  const halt = o => { const why = injury(o.x).why; return why ? { kind: 'pain', word: '先不练', why } : s.skip[o.x.id] ? { kind: 'skip', word: '这次跳过', why: '计划不变，只是这次不做' } : o.i >= kept() ? { kind: 'cut', word: '时间不够', why: `今天只练 ${s.cut} 分钟，排不到它` } : null; };
  const off = o => !!halt(o);
  // 换过动作：原来那个已经做过的组从这个位置里扣掉，只排剩下的
  const want = o => (off(o) ? got(o.x).length : Math.max(1, (o.first.sets || 1) + (s.extra[o.first.id] || 0) - gone().reduce((n, g) => n + (g.of === o.first.id ? got(g.x).length : 0), 0), got(o.x).length));
  const done = o => got(o.x).length >= want(o);
  const left = () => list().reduce((n, o) => n + want(o) - got(o.x).length, 0);
  const draft = x => (S.draft[x.id] ||= { w: got(x).at(-1)?.weight ?? x.weight ?? '', r: got(x).at(-1)?.reps ?? x.rep_high ?? x.last[0]?.[1] ?? '' });
  // 往后找第一个还没做完的，到底了再从头找
  const following = id => { const all = list(), at = all.findIndex(o => o.x.id === id); return [...all.slice(at + 1), ...all.slice(0, Math.max(0, at))].find(o => !done(o)); };
  const settle = () => { const o = X(s.cur); if (!o || done(o)) s.cur = (following(s.cur) || o || list()[0])?.x.id; S.err = ''; };
  // 记组的先后，和现在真有的组对齐（别的设备记的排在最前）
  function order() {
    const need = Object.fromEntries(Object.entries(s?.sets || {}).map(([id, v]) => [id, v.length])), out = [];
    for (const id of [...(s?.log || [])].reverse()) if (need[id] > 0) { need[id]--; out.unshift(id); }
    return [...Object.entries(need).flatMap(([id, n]) => Array(n).fill(id)), ...out];
  }

  // ===== 本机那份 =====
  const blankLog = pick => ({ day: today(), kind: N().kind, pick: pick || null, pair: 0, turn: 'a', sets: {} });
  function ready(d) {
    if (allSets(s.sets).length || unsaved(s)) pull(s, d); // 撤到 0 组还没存上的也算：不然撤掉的又带出来
    else { s.sent = '[]'; delete s.tried; pull(s, { ...d, saved: null }); }
    s.swap = swapsById(s.swap, d.pairs);
    for (const k of ['skip', 'extra', 'straight', 'was', 'late']) s[k] ||= {};
    // 换了设备、清了缓存：原动作一组没有、替代动作有组，就是换过的
    for (const p of d.pairs) for (const x of [p.a, p.b]) if (x && !s.swap[x.id] && !s.sets[x.id]?.length) {
      const a = x.alts?.find(y => s.sets[y.id]?.length && !X(y.id) && !s.was[y.id]);
      if (a) s.swap[x.id] = a.id;
    }
    settle();
    if (!asked && Object.keys(s.sets).some(id => s.sets[id].length && !person(id).equipment)) {
      asked = true;
      getJson('/api/gym/exercises').then(all => { names = all; if (alive()) draw(); }, () => { asked = false; });
    }
  }
  function adopt() {
    const saved = load(), d = D.next;
    s = null;
    if (!d?.kind) return;
    s = saved?.kind === d.kind ? copy(saved) : blankLog(saved?.pick);
    ready(d);
  }
  // 健身页改本机那份之前问一句：训练页在别的标签页开着，就由那边改
  const free = async () => { if (train || !await elsewhere()) return true; toast('训练页在另一个标签页开着，去那边改', { bad: true }); return false; };

  // ===== 读 =====
  // 每次重读有个号：后发的在读，先发的晚回来就不要；正在存的时候读到的也不要，存完一定重读
  const reload = keys => (latest = readAll(keys));
  async function readAll(keys = Object.keys(URLS)) {
    const at = ++serial, fresh = k => alive() && at === nth[k] && !lined.size;
    for (const k of keys) nth[k] = at;
    let ok = true;
    await Promise.all(keys.map(async k => {
      let v;
      try {
        v = await get(k);
        if (k === 'next' && v.odd && D.next && known() && halted()) throw new Error('看不懂能不能练'); // 已经停下的不因为一份看不懂的就放开
      } catch { ok = false; if (fresh(k)) { D[k] ??= null; stale.add(k); if (k === 'coach') coach.set(); paint(); } return; }
      if (!fresh(k)) return;
      stale.delete(k);
      seenAt[k] = Date.now();
      if (k === 'next') gotNext(v); else D[k] = v;
      if (k === 'coach' || k === 'next') coach.set();
      paint();
    }));
    return ok;
  }
  // 等到排着的都存完、最后一次重读也回来：要拿结果说话的都先等它
  async function caughtUp() { let p; do { while (lined.size) await line; p = latest; await p; } while (alive() && (p !== latest || lined.size)); }
  function gotNext(d) {
    for (const p of [...hurting.values()]) if (p.saved || d.pains.some(q => q.region === p.region)) hurting.delete(p.region);
    keepHurt();
    if (!train) { D.next = d; adopt(); return; }
    if (S.gate) { D.next = d; return; } // 挡着的那几屏要用里面的名字
    if (!s || over) return;
    if (s.day !== today()) return overnight(d);
    own = null;
    if (!d.day || d.kind !== s.kind) { enter(); return; }
    D.next = d;
    settle();
    if ((d.open?.n || 0) !== JSON.parse(s.sent || '[]').length) push(false); // 别的设备也在记：对一次账
  }
  // 过了零点还在练：动作和记过的组还是零点前那份，「停不停、哪里疼」听新的
  function overnight(d) {
    const { late, odd, ...was } = D.next, { coach: c } = d;
    if (d.odd) { D.next = { ...D.next, odd: true }; return; }
    own ??= { coach: was.coach };
    const word = D.coach?.messages?.findLast(m => m.card?.changed && m.card.day === d.day); // 周日的旧周历里没有下周一：看教练最后一次改那天是不是零点前说的
    const before = was.week.days.find(w => w.day === d.day)?.mode || (word?.at < d.day && word.card.mode); // 零点前就说好明天休息的，不打断正在练的这一节
    const acute = !!c?.acute || d.pains.some(p => p.region === 'acute'), stop = !acute && !!c?.edited && c.mode !== 'train' && d.day === today() && c.mode !== before;
    D.next = { ...was, pains: d.pains, pain_unclear: d.pain_unclear, pain_placed: d.pain_placed, stopped_muscles: d.stopped_muscles, coach: (acute && c?.acute) || stop ? c : own.coach?.acute ? undefined : own.coach, ...(stop ? { late: { day: d.day, kind: d.kind } } : {}) };
    if (!d.pains.length) D.next.pairs = was.pairs.map(p => ({ ...p, a: { ...p.a, stopped: false }, b: p.b && { ...p.b, stopped: false } }));
    settle();
  }
  const dayAt = k => (seenAt[k] ? new Date(seenAt[k]).toLocaleDateString('sv') : null); // 这份是哪天读到的
  const clockOf = k => { const t = new Date(seenAt[k]); return `${dayAt(k) === today() ? '' : md(dayAt(k)) + ' '}${t.getHours()}:${String(t.getMinutes()).padStart(2, '0')}`; };
  const aged = () => Object.keys(LABEL).filter(k => stale.has(k) && D[k] && seenAt[k]);
  function staleText(brief) { // 哪几份是旧的、几点读到的；手机顶栏窄，只写几份、最早几点的，是哪份弹层里写
    const ks = aged(), at = [...new Set(ks.map(clockOf))];
    if (brief) return ks.length > 0 && `${ks.length === Object.keys(LABEL).length ? '' : `${ks.length} 份`}暂时读不到新的，${at.length > 1 ? '最早' : ''}是 ${clockOf(ks.reduce((a, b) => (seenAt[b] < seenAt[a] ? b : a)))} 的`;
    return ks.length > 0 && `${ks.length === Object.keys(LABEL).length ? '' : ks.map(k => LABEL[k]).join('、')}暂时读不到最新的，先看上次读到的，${at.length === 1 ? at[0] : ks.map(k => `${LABEL[k]} ${clockOf(k)}`).join('、')}`;
  }
  const seal = () => JSON.stringify([D, s, today(), [...stale], S.gate?.key, [...hurting.values()], owed()]); // 画面照这些画：变了才重画
  const paint = () => { if (seal() !== sig) draw(); };

  // ===== 写 =====
  async function call(url, body, method) {
    try {
      const r = await postJson(url, body, method), data = await r.json().catch(() => ({}));
      return r.ok ? { data } : { why: typeof data.detail === 'string' ? data.detail : '没存上，再点一次' };
    } catch (e) { return e.name === 'TimeoutError' ? { why: '没有回音', slow: true } : { why: '没存上，再点一次' }; }
  }
  // 没回音的可能其实存上了：重读一次再说。look = [看哪一份, 存上了没有（看不出来给 undefined）]
  async function seek(look) {
    const at = Date.now();
    while (lined.size) await line;
    const read = await (reading ||= reload());
    await caughtUp();
    const fresh = look ? seenAt[look[0]] >= at : read, ok = fresh ? look?.[1]() : undefined;
    return ok === undefined ? { unsure: true, why: fresh ? '没有回音。刚重新读过，页面上没变就再点一次' : '没有回音，现在也读不到新的。先别再点，读到了再看' } : { why: ok ? '' : '没存上，再点一次' };
  }
  // 上一件没存上、这一件存上了：成功的话后面带一句，不把失败盖掉
  const say = (text, o) => toast([text, failed.size && `${[...failed.keys()].join('、')}还没存上，再点一次`].filter(Boolean).join('。'), o);
  // 一件一件排着存，都存完再重读；同一件还没存完又点一次只算一次（key 认是不是同一件）。成了返回 true。text 可以按回来的数据写；quiet = 失败写在弹层里，不出提示条
  async function write(name, job, text, { undo, quiet, done, look, key = name } = {}) { // done：这一件存没存上，赶在重读前告诉一声
    if (lined.has(key)) return false;
    lined.add(key);
    const no = ++jobs;
    reading = null;
    for (const k in URLS) nth[k] = ++serial; // 正在路上的那几份是存之前的
    const mine = line = line.then(job).catch(() => ({ why: '没存上，再点一次' }));
    let r = await mine;
    lined.delete(key);
    if (r.slow && alive()) {
      if (!quiet) toast(`${name}：没有回音，正在看存上没有`);
      r = await seek(look);
    }
    done?.(!r.why, r.data);
    if (r.why) { if (!quiet && !r.unsure) failed.set(name, jobs); } else if (!(no <= failed.get(name))) failed.delete(name); // 失败以后再点的那次成了才算补上；早就排着的成了不算
    if (!alive()) return !r.why;
    if (r.why && !quiet) toast(`${name}：${r.why}`, { bad: true });
    while (lined.size) await line;
    if (!alive()) return !r.why;
    const read = await (reading ||= reload());
    if (!alive()) return !r.why;
    if (r.why) return quiet ? r.why : false;
    const t = typeof text === 'function' ? text(r.data, read) : text;
    if (!t) return true;
    told.push({ no, t: read ? t : `${t}。暂时读不到最新的，稍后会自己再读`, undo: undo?.(r.data) || undefined });
    setTimeout(() => { // 几件一起存完的合成一句，不让后一句盖掉前一句；撤销是最后那件的
      const all = told.splice(0).sort((a, b) => a.no - b.no);
      if (alive() && all.length) say(all.map(o => o.t).join('。'), { undo: all.at(-1).undo });
    });
    return true;
  }
  const post = (name, url, body, text, o) => write(name, () => call(url, body), text, { key: name + JSON.stringify(body), ...o });
  // 喝水记一次多一瓶：没回音的拿原来那个号再交，不看总数猜（别的设备也在记）。喝、撤各记一本：
  // got 这一批点了也存上了的，几瓶合成一句；old 顺带补上的旧欠，另说一句，不算进这次的数，撤销也不动它；over 有一下点得太快；last 最后点的那瓶，存上了才有
  const cupsOf = () => ({ at: -1e3, wait: 0, got: [], old: [], over: false, last: null }), taps = { 1: cupsOf(), '-1': cupsOf() }, OVER = '点得太快，多点的那下没算';
  const unsip = n => `撤销了${cups(n)}`, takeBack = ps => () => ps.forEach(p => water(-1, unsip, p.day)); // 算在点的那天
  function water(dir, text, on) {
    const p = tap(dir, on), k = taps[dir], name = dir > 0 ? '记喝水' : '撤销喝水';
    let mine;
    k.last = null;
    return write(name, async () => {
      const old = [], why = await send(p, { slow: () => alive() && toast(`${name}：没有回音，正在看存上没有`), made: q => old.push(q) });
      if (why !== true) return { why: [why || LATER, old.length && `之前欠的已${madeUp(old)}`].filter(Boolean).join('。'), unsure: !why };
      k.got.push(k.last = p);
      k.old.push(...old);
      return {};
    }, () => { // 这时排着的都存完了
      mine = k.got.splice(0);
      const t = mine.length && [text(mine.length), madeUp(k.old.splice(0)), k.over && OVER].filter(Boolean).join('。');
      if (t) k.over = false;
      return t;
    }, { key: p.id, undo: () => dir > 0 && takeBack(mine) });
  }
  // 上次没有准话的接着交，交完自己会重读。没有欠着的返回 false
  function owing() {
    let t;
    return owed().length > 0 && write('补记喝水', async () => ((t = await makeUp()) ? {} : { why: LATER }), () => t, { quiet: true });
  }
  // 喝一瓶、撤一瓶：隔开点的每下都算，前一下还在存就排着；600 毫秒内再点当手抖，不算，但说出来
  function pour(dir, text) {
    const k = taps[dir], now = performance.now(), fast = now - k.at < 600;
    k.at = now;
    if (fast) { if (k.wait) k.over = true; return toast(OVER, { undo: !k.wait && dir > 0 && k.last ? takeBack([k.last]) : undefined }); }
    if (++k.wait > 1) toast(`第 ${k.wait} 瓶也${dir > 0 ? '记' : '撤'}着，正在存`);
    water(dir, text).then(() => { if (!--k.wait) k.over = false; }); // 一瓶都没存上，也别留到下一次说
  }
  // 存组。why = 没存上的原因
  const saveSets = (c, o) => async () => ({ why: await store(c, o) });
  const skippedNow = () => list().filter(o => off(o) && !got(o.x).length).map(o => o.x.id);

  // 只记在本机的改动（换动作、跳过、加减组、时间）：撤销只放回这一步改的，后来又动过的以后来的为准；记过的组一组不动
  const KEYS = ['swap', 'skip', 'extra'], look = () => copy({ ...Object.fromEntries(KEYS.map(k => [k, s[k]])), cut: s.cut || 0, cur: s.cur, n: Object.fromEntries(Object.entries(s.sets).map(([id, v]) => [id, v.length])) });
  async function change(fn, text) {
    if (!await free() || !alive()) return;
    const was = look();
    fn();
    settle();
    keep(s);
    const now = look();
    draw();
    if (text) say(text, { undo: () => undo(was, now) });
  }
  const swap = (o, id) => {
    if (got(o.x).length) s.was[o.x.id] = o.first.id;
    if (id === o.first.id) delete s.swap[o.first.id]; else s.swap[o.first.id] = id;
    delete s.late[id];
    if (s.cur === o.x.id) s.cur = id;
    if (S.sel === o.x.id) S.sel = id;
  };
  async function undo(was, now, silent) {
    if (!alive() || !s) return;
    if (!await free() || !alive()) return;
    let moved = false, held = '';
    const cur = s.cur === now.cur ? was.cur : s.cur; // 还停在这一步带到的动作上，就回到原来那个
    for (const k of KEYS) for (const id of new Set([...Object.keys(was[k]), ...Object.keys(now[k])])) {
      if (was[k][id] === now[k][id] || s[k][id] !== now[k][id]) continue;
      if (k !== 'swap') { if (was[k][id] == null) delete s[k][id]; else s[k][id] = was[k][id]; moved = true; continue; }
      const o = list().find(q => q.first.id === id), back = was.swap[id] || id, there = o && X(back);
      if (!o) continue;
      if (there && there.first.id !== id) { held = person(back).zh; continue; } // 要放回来的动作已经用在别的位置
      const later = got(o.x).length > (now.n[o.x.id] || 0) && o.x.id;
      swap(o, back);
      if (later) s.late[later] = true; // 后来记的组留在它名下，再撤那组也不把它换回来
      moved = true;
    }
    if (was.cut !== now.cut && (s.cut || 0) === now.cut) { s.cut = was.cut || null; moved = true; }
    if (X(cur) && !done(X(cur))) s.cur = cur;
    settle();
    keep(s);
    draw();
    refocus();
    const rest = Object.keys(s.sets).filter(id => s.sets[id].length > (now.n[id] || 0) && (!X(id) || off(X(id))));
    if (held) toast(`${held}现在用在别的位置，没换回去`, { bad: true });
    else if (rest.length) toast(`撤了，${rest.map(id => person(id).zh).join('、')}后来记的 ${rest.reduce((n, id) => n + s.sets[id].length - (now.n[id] || 0), 0)} 组还留着`);
    else if (!moved && !silent) toast('后来已经改回去了，这次没再动');
  }

  // ===== 训练页：先弄清本机那几份，再开始记 =====
  const leave = () => { // 不练了，留在这张页上，网址换成健身页
    train = false;
    entry++;
    pause = null;
    S.gate = null;
    S.draft = {};
    own = null;
    if (s && s.day !== today()) D.next = undefined; // 过零点才离开的：手上那份是昨天的
    setLive(null);
    release(() => !train);
    const plain = () => { if (alive() && !train && location.hash.startsWith('#/gym/train')) history.replaceState(history.state, '', '#/gym'); };
    if (inBox()) addEventListener('popstate', plain, { once: true, signal: quit.signal }); // 弹层那一步还没退完就换网址，退回去又成了训练页
    else plain();
    document.title = '健身 · 工作台';
  };
  const gate = g => { S.gate = g; draw(); if (!D.next || D.volume === undefined) reload(); };
  const reenter = () => (S.gate ? !['taken', 'kg'].includes(S.gate.key) : !s); // 要不要从头再进一次：在等别的标签页、正在补重量的不能打断
  async function enter(skip = S.skipOld) { // skip：前几天没存上的先放着，练今天的
    const run = ++entry, ok = () => alive() && train && run === entry;
    S.skipOld = skip;
    setLive(null);
    if (!await claim()) {
      if (!ok()) return;
      gate({ key: 'taken' });
      const stop = new AbortController();
      quit.signal.addEventListener('abort', () => stop.abort());
      S.gate.stop = stop;
      waitClaim(stop.signal).then(() => (ok() ? enter() : release(() => !train)), () => { /* 没等到就离开了 */ });
      return;
    }
    await settled(); // 上次离开时还在存的那份先存完
    if (!ok()) return;
    const bad = skip ? null : await late().catch(() => null);
    if (!ok()) return;
    const zero = v => allSets(v?.sets).some(o => !(o.weight > 0)); // 有 0 才去问是不是自重动作；问不到就照旧往下走
    const moves = async v => (zero(v) ? getJson('/api/gym/exercises').catch(() => ({})) : {});
    if (bad) { // 前几天的没存上：先说清楚，可以再试、也可以先练今天的
      const all = await moves(bad.s);
      if (!ok()) return;
      return gate(blank(bad.s, all) ? { key: 'kg', s: bad.s, moves: all, old: true, kg: null } : { key: 'stuck', s: bad.s, why: bad.why, old: true });
    }
    const saved = load();
    let d;
    try { d = await get('next'); } catch { if (ok()) { D.next = s = S.gate = null; stale.add('next'); draw(); if (D.volume === undefined) reload(['volume', 'body', 'week', 'coach']); } return; }
    if (!ok()) return;
    const all = await moves(saved);
    if (!ok()) return;
    if (saved && blank(saved, all)) return gate({ key: 'kg', s: saved, moves: all, kg: null });
    // 本机还有另一天没存过的组（别的设备结束了、换了一天）：先存回它自己那天，存上了才清
    if (saved?.kind && saved.kind !== d.kind && unsaved(saved)) {
      const why = await store(saved);
      if (!ok()) return;
      if (why) return gate({ key: 'stuck', s: saved, why });
      keep({ day: today(), kind: null, pick: saved.pick || null, pair: 0, turn: 'a', sets: {} });
      return enter();
    }
    stale.delete('next');
    seenAt.next = Date.now();
    own = null;
    D.next = d;
    S.gate = null;
    if (!d.kind) s = null;
    else { s = saved?.kind === d.kind ? saved : blankLog(saved?.pick); ready(d); }
    if (missed?.day !== today()) missed = null;
    if (!d.day || !s || !known() || ((!d.pairs.length || halted()) && !count() && !unsaved(s))) { // 没有要练的，也没有要收尾的：就是健身页
      S.lost = missed;
      missed = null;
      leave();
      draw();
      return reload();
    }
    setLive(s);
    S.lost = missed;
    if (missed) {
      const o = X(missed.x.id);
      S.draft[missed.x.id] = { w: missed.w, r: missed.r };
      if (o && !done(o)) s.cur = o.x.id; // 没记上的那个动作直接翻出来
      missed = null;
    }
    last = s.at || Date.now();
    s.start ||= null;
    draw();
    retry(); // 上次没存上的（断网时记的、撤的）
    reload(['volume', 'body', 'week', 'coach']);
  }
  // loud：没存上要说（撤销）；后来存上了就收掉。记组没存上不吭声，过一会儿自己再存，主卡上写着
  function push() {
    const mine = s, n = count();
    return store(mine).then(why => {
      if (!alive() || s !== mine || over) return;
      if (S.bad !== !!why || count() !== n) { S.bad = !!why; if (count() !== n) settle(); draw(); }
    });
  }
  async function retry() {
    if (!alive() || !train || !s || S.gate || over || busy) return;
    if (s.day !== today() && Date.now() - last > IDLE) return enter(); // 开着过了夜：昨天的存回昨天，今天的重新排
    busy = true;
    do {
      more = false;
      if (unsaved(s)) await push();
      await late().catch(() => {});
    } while (more && alive() && train && s && !over);
    busy = false;
  }

  function rest(sec) { pause = { total: sec, end: Date.now() + sec * 1000 }; }
  function tick() {
    if (!pause) return;
    if (Date.now() >= pause.end) { pause = null; if (train) { beep(); draw(); } return; }
    root.querySelector('.gy-rest > div')?.replaceWith(restDial());
  }
  const arm = () => { try { ac ||= new AudioContext(); ac.resume(); } catch { /* 没有声音就算了 */ } }; // 浏览器要在点按钮的时候才肯开声音
  function beep() {
    if (!ac) return;
    try { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = 880; g.gain.setValueAtTime(.2, ac.currentTime); g.gain.exponentialRampToValueAtTime(.001, ac.currentTime + .5); o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + .5); } catch { /* 没有声音就算了 */ }
  }
  // 正在练的时候屏幕不要自己黑
  function awake() {
    const on = alive() && train && !!s && !S.gate && !halted() && document.visibilityState === 'visible';
    if (on && !lock && navigator.wakeLock) {
      const mine = lock = navigator.wakeLock.request('screen').catch(() => null);
      mine.then(l => { if (!l) { if (lock === mine) lock = null; } else l.addEventListener('release', () => { if (lock === mine) lock = null; }); });
    }
    if (!on && lock) { lock.then(l => l?.release()); lock = null; }
  }
  const restDial = () => { const t = Math.max(0, Math.ceil((pause.end - Date.now()) / 1000)); return dial({ value: t / pause.total, big: mmss(t), label: '休息' }); };

  // ===== 弹层 =====
  let box, backing = false, from, away = null; // away：填了一半要去的网址；backing：关弹层时自己退的那一步历史还没退完；from：开弹层时的网址
  const inBox = () => !!history.state?.gy;
  const mine = () => history.pushState({ ...history.state, gy: 1 }, '');
  // keepText：打的字另有地方留着（教练那句），关掉不用问
  function pop(name, body, { wide, keepText, onClose, src, ask } = {}) { // src：里面的数是哪一份的，旧了就写几点读到的
    box?.close();
    mark();
    const d = box = sheet({ title: name, body: h('div', { class: 'pg-gym gp-in' }, body, src && aged().includes(src) && h('p', { class: 'k-note' }, `这些是 ${clockOf(src)} 读到的，暂时读不到更新的`)) }), fields = keepText ? [] : [...d.querySelectorAll('input, select, textarea')];
    if (wide) d.style.width = `min(${wide}px, calc(100vw - 32px))`;
    if (!inBox()) mine(); // 手机后退键先关弹层；从一层开到另一层不多记一步
    from = location.hash;
    // 填过没存：× 、点外面、Esc、后退都先问；问的时候再按一次 Esc 是继续填
    let bar;
    fields.forEach(e => { e.dataset.was = e.value; });
    d.dirty = () => fields.some(e => e.value !== e.dataset.was);
    d.quit = () => {
      if (d.busy) return; // 正在存：等它有回音
      if (bar) { bar.remove(); bar = null; away = null; return fields.find(e => e.value !== e.dataset.was)?.focus(); }
      if (!d.dirty()) return d.close();
      const stay = button({ label: '继续填', kind: 'primary', onClick: d.quit });
      bar = h('div', { class: 'gy-quit' }, h('p', { role: 'alert' }, ask?.() || '填了还没保存，确定放弃？'), h('div', { class: 'gy-row' }, button({ label: '放弃', onClick: () => d.close() }), stay));
      (d.querySelector('.gp-foot') || d.querySelector('.gp-in')).append(bar);
      stay.focus();
    };
    d.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); d.quit(); } });
    d.addEventListener('cancel', e => { e.preventDefault(); d.quit(); });
    d.addEventListener('click', e => { if (e.target === d || e.target.closest('.k-sheet > header button')) { e.preventDefault(); e.stopImmediatePropagation(); if (!bar) d.quit(); } }, true);
    d.addEventListener('close', () => {
      onClose?.();
      if (box === d) { box = null; if (inBox() && location.hash === from) { backing = true; history.back(); } }
      if (document.activeElement === document.body) refocus(); // 打开它的按钮可能已经重画掉了
    });
    return d;
  }
  function onBack() {
    if (backing) { backing = false; const to = away; away = null; if (to) location.hash = to; else if (box) mine(); return; }
    if (!box || inBox() || location.hash !== from) return;
    if (box.busy || box.querySelector('.gy-quit')) return mine();
    const d = box;
    d.quit();
    if (d.querySelector('.gy-quit')) mine();
  }
  // 填了没存就改地址：网址还没变就拦下来问，点「放弃」再过去。hashchange 不行：换页的路由先注册，轮到这里弹层已经关了。开弹层自己 pushState 也会到这里，网址没变的不管
  // shortcut: 没有 Navigation API 的旧浏览器拦不住，公共弹层认了 kit 的 sheet 以后换成公共的那道
  function onAway(e) {
    const to = new URL(e.destination.url).hash;
    if (!box || backing || !e.cancelable || to === location.hash || !box.busy && !box.dirty()) return;
    e.preventDefault();
    if (box.busy) return; // 正在存：等它有回音
    away = to;
    if (!box.querySelector('.gy-quit')) box.quit();
  }
  const shut = () => box?.close();
  // 弹层里存：等的时候整张不能点；没成就写在弹层里，填的还在
  async function saving(job) {
    const d = box;
    if (d.busy) return false;
    d.busy = d.querySelector('.gp-in').inert = true;
    const r = await job();
    d.busy = d.querySelector('.gp-in').inert = false;
    return r;
  }
  // 几个框一张表：校验没过就把原因写在按钮上面，填的还在。onSubmit 返回要给人看的原因，成了返回 ''
  function form(fields, submit, onSubmit) {
    const note = h('p', { role: 'alert' });
    return h('form', { class: 'k-form', novalidate: true, onsubmit: async e => {
      e.preventDefault();
      const v = Object.fromEntries(fields.map(f => { const i = e.target.elements[f.name]; return [f.name, f.type === 'number' ? i.valueAsNumber : i.value]; })), empty = fields.filter(f => v[f.name] === '' || Number.isNaN(v[f.name]));
      const wild = fields.find(f => f.type === 'number' && f.min != null && (v[f.name] < f.min || v[f.name] > f.max));
      (empty[0] || wild) && e.target.elements[(empty[0] || wild).name].focus();
      note.textContent = empty.length ? `还没填：${empty.map(f => f.label).join('、')}` : wild ? `${wild.label}要在 ${wild.min} 到 ${wild.max} 之间` : await onSubmit(v) || '';
    } }, h('div', { class: 'gy-fields' }, fields.map(f => h('label', { class: f.wide ? 'wide' : null }, h('span', null, f.label), h('span', { class: 'k-input' }, f.options ? h('select', { name: f.name, 'aria-label': f.label }, f.options.map(([v, t]) => h('option', { value: v, selected: v === f.value }, t))) : h('input', { name: f.name, 'aria-label': f.label, type: f.type, value: f.value, step: 'any', min: f.min, max: f.max, inputmode: f.type === 'number' ? 'decimal' : null }), f.unit && h('small', null, f.unit))))), note, h('button', { class: 'k-btn primary', type: 'submit' }, h('span', null, submit)));
  }
  const option = ({ id, pic, title: t, note, on, onClick }) => h('button', { type: 'button', class: 'gy-opt', 'aria-current': on ? 'true' : null, onclick: onClick }, pic || (id && drawing(id)), h('span', null, h('b', null, t), note && h('small', null, note)), icon(on ? 'check' : 'go'));

  // 换了天再读：没读到就写没读到，不留着原来那天的内容，会以为已经换过去了
  async function another() {
    if (train) return enter();
    reload();
    await caughtUp();
    if (alive() && stale.has('next')) { D.next = s = null; draw(); }
  }
  // 选一天练。已经记了组（或还有没存上的）就不换：那几组对不上另一天
  async function choose(kind, name) {
    if (!await free() || !alive()) return;
    const was = copy(load());
    pickDay(kind);
    S.fin = null;
    Object.assign(S, { sel: null, draft: {}, lost: null });
    pause = null;
    await another();
    if (!alive()) return;
    if (S.gate) return; // 那一屏自己会说
    const text = !D.next ? `选了${name}，今天的训练还没读到` : !known() ? `选了${name}，今天练不练还没读到` : N().kind !== kind ? `没换成，还是${title()}` : injury().acute ? `选了${name}，今天先别练` : halted() ? stopText() : !list().length ? `${name}没有要练的动作` : `今天改练${name}`;
    say(text, { undo: async () => {
      if (!alive()) return;
      if (count() || started()) return toast(`已经记了 ${count()} 组，没换回去`, { bad: true });
      if (was) keep(was); else drop(load() || { day: today(), kind: null });
      Object.assign(S, { sel: null, draft: {} });
      await another();
    } });
  }
  // 退掉以后的「撤销」：编号原样还回去。一条没退就不给；撤的时候已经作废了也照实说
  const RESET = '/api/gym/coach/reset';
  const putBack = r => (r.n ? () => post('撤销', RESET, { undo: r.undo }, b => (b.n ? '改回去了' : '没有可撤的了，计划还是现在这样')) : null);
  const stopText = () => `${title()}排在${when()}，教练让${coached().mode === 'cardio' ? `做有氧${coached().cardio_min ? ` ${coached().cardio_min} 分钟` : ''}` : '先休息'}`;
  // 教练叫停的是今天，还想照原计划练：只退今天，后面几天不动。叫停的是后面哪天，后端不收，只能去问教练
  async function resume() {
    if (injury().acute) return askCalm();
    if (!coached().edited) return healSheet(); // 动作都碰到疼的地方：退了也练不了，好了才能练
    if (onDay() !== today()) return daySheet();
    if (!await free() || !alive()) return;
    const { late } = N(), { day, kind } = late || { day: today(), kind: N().kind }, name = short(dayOf(kind)), had = count();
    await write('回到今天的原计划', async () => {
      const r = await call(RESET, { day, kind });
      if (r.data?.n && !had && !late) pickDay(kind); // 重读要带着这一天：教练换过日子的，不带会回到日程本来那天
      return r;
    }, (r, read) => (!r.n ? '今天没有要退的改动' : !read ? '今天的改动退了' : halted() ? '今天的改动退了，还是先别练' : had || late ? '回到原计划，接着练' : `今天照原计划练${name}`), { undo: putBack });
  }
  function daySheet() {
    if (injury().acute) return pop('今天先别练', h('p', null, coached().why || ACUTE));
    if (!S.fin && !halted() && (count() || started())) return pop('换一天练', [h('p', null, '已经记了组：先保存这次，再换别的一天。'), h('div', { class: 'gy-row' }, button({ label: '去保存', kind: 'primary', onClick: endSheet }))]);
    const c = coached(), far = c.mode !== 'train' && c.edited && onDay() !== today(); // 叫停的是后面哪天：那天退不了，照实写，不给点了没用的
    pop('今天练哪一天', [far && h('div', { class: 'gy-line' }, h('p', null, `${stopText()}。`), button({ label: '问教练', small: true, onClick: coach.open })), h('p', { class: 'k-note' }, '只改今天，下次接着从你练的这天往后轮。'), h('div', { class: 'gy-opts' }, (N().days || []).filter(d => !far || d.kind !== N().kind).map(d => {
      const own = c.mode !== 'train' && d.kind === N().kind, t = hits(own ? { name: d.name } : d), at = N().week.days.flatMap(each).find(w => w.kind === d.kind && w.state === 'done'), on = !own && !S.fin && !!N().pairs.length && N().kind === d.kind && (train || forToday());
      const what = own ? [c.edited ? `教练让${when()}${c.mode === 'cardio' ? `做有氧${c.cardio_min ? ` ${c.cardio_min} 分钟` : ''}` : '休息'}，选了照原计划练` : '动作都碰到疼的地方'] : d.items === 0 ? [d.minutes === 0 ? '休息' : d.minutes && `有氧 ${d.minutes} 分钟`] : [d.items && `${d.items} 个动作`, d.minutes && `约 ${d.minutes} 分钟`];
      return option({ pic: dayFigure(t.side, t.muscles, true), title: short(d.name), note: [...what, at && `这周${weekday(at.day)}练过`].filter(Boolean).join('，') || null, on, onClick: () => { shut(); if (on) return; if (own) resume(); else choose(d.kind, short(d.name)); } });
    }))], { src: 'next' });
  }
  const video = (v, o = {}) => h('a', { class: o.class || 'k-btn primary', href: `https://www.youtube.com/watch?v=${v.yt}${v.start ? `&t=${v.start}` : ''}`, target: '_blank', rel: 'noreferrer', title: [v.title, v.channel].filter(Boolean).join('，') || null, 'aria-label': o.name }, h('span', null, '看视频'), o.go && icon('go'));
  function howSheet(o) {
    const x = o.x, near = x.approx && x.cues.find(c => c.startsWith('近似动作')), cues = x.cues.filter(c => c !== near);
    pop(x.zh, [
      h('div', { class: 'gy-shots' }, [0, 1].map(i => h('figure', null, h('img', { src: `/img/ex/${x.id}-${i}.jpg`, alt: `${x.zh}，${i ? '发力到顶' : '起始'}`, onerror: e => e.target.replaceWith(draws(x)) }), h('figcaption', null, i ? '发力到顶' : '起始')))),
      near && h('p', { class: 'k-note' }, near + '。'), h('ol', { class: 'gy-cues' }, cues.map(c => h('li', null, c))), x.note && h('p', { class: 'k-note' }, x.note),
      h('p', { class: 'k-note' }, `${x.primary ? `主练${muscleName(x.primary)}` : '练哪块没读到'}${x.secondary.length ? '，辅助' + x.secondary.map(muscleShort).join('、') : ''}。${[EQUIP[x.equipment], x.fr].filter(Boolean).join('，')}`),
      h('div', { class: 'gy-row' }, x.video && video(x.video), button({ label: '换一个动作', onClick: () => swapSheet(o) }), button({ label: '店里没有', onClick: () => banSheet(o) }))], { wide: 520 });
  }
  const alts = o => [o.first, ...(o.first.alts || [])].filter(a => a.id !== o.x.id && !X(a.id) && !injury(a).why);
  function swapSheet(o) {
    const xs = alts(o);
    pop(`把${o.x.zh}换成`, [h('p', { class: 'k-note' }, xs.length ? '同一块肌肉的动作。只改这一次，计划本身不变。' : '没有练同一块肌肉的别的动作了，可以这次先跳过。'), h('div', { class: 'gy-opts' }, xs.map(a => option({ id: a.id, title: a.zh, note: [a.id === o.first.id && '换回原来的', EQUIP[a.equipment], a.weight == null ? '没练过，先用轻一点的重量试' : a.weight ? `建议 ${kg(a, a.weight)}` : ''].filter(Boolean).join('，'), onClick: () => { shut(); change(() => { const q = X(o.x.id); if (q) swap(q, a.id); }, `这次换成${a.zh}`); } })))]);
  }
  function banSheet(o) {
    const { x } = o;
    const go = async () => {
      if (!await free() || !alive()) return;
      shut();
      let was, now;
      const back = async () => { if (await post('撤销', '/api/gym/unavailable', { exercise_id: x.id, undo: true }, `${x.zh}又排上了`) && was && alive()) undo(was, now, true); };
      const cur = s?.cur;
      if (!await post(`不再排${x.zh}`, '/api/gym/unavailable', { exercise_id: x.id }, '') || !alive()) return;
      const q = s && X(x.id), a = q && alts(q)[0]; // 后端已经换好的就不用管
      if (q) { was = look(); if (a) swap(q, a.id); else s.skip[x.id] = true; settle(); keep(s); now = look(); draw(); }
      else if (s && cur === x.id) { s.cur = null; settle(); draw(); }
      say(`不再排${x.zh}${a ? `，今天换成${a.zh}` : ''}`, { undo: back });
    };
    pop('店里没有', [h('p', null, `${x.zh}以后不再排进来，会自动换成别的动作。`), h('div', { class: 'gy-row' }, button({ label: '以后别排', kind: 'primary', onClick: go }), button({ label: '算了', onClick: shut }))]);
  }
  function adjustSheet() {
    const o = X(s.cur), x = o.x, other = following(x.id), n = got(x).length, act = (t, note, fn) => option({ title: t, note, onClick: () => { shut(); fn(); } });
    pop(`调整${x.zh}`, h('div', { class: 'gy-opts' }, [
      act('换一个动作', alts(o).length ? `同一块肌肉还有 ${alts(o).length} 个` : '没有别的了', () => swapSheet(o)),
      act('这次跳过', n ? `做过的 ${n} 组照样记` : '计划不变，只是这次不做', () => change(() => { s.skip[x.id] = true; }, `跳过${x.zh}`)),
      n > 0 && !got(x).at(-1).pain && act('撤掉这个动作的上一组', `${kg(x, got(x).at(-1).weight)} × ${got(x).at(-1).reps}`, () => undoSet(x.id)),
      act('加一组', `现在 ${want(o)} 组`, () => change(() => { s.extra[o.first.id] = (s.extra[o.first.id] || 0) + 1; }, `${x.zh}加一组`)),
      want(o) > Math.max(1, n) && act('少一组', `现在 ${want(o)} 组`, () => change(() => { s.extra[o.first.id] = (s.extra[o.first.id] || 0) - 1; }, `${x.zh}少一组`)),
      other && other.x.id !== x.id && act('器械被占', `先做${other.x.zh}，空了再回来`, () => { s.cur = other.x.id; keep(s); draw(); }),
      act('时间不够', s.cut ? `现在只练 ${s.cut} 分钟` : N().minutes ? `全部做完约 ${N().minutes} 分钟` : null, timeSheet),
      act('店里没有', '以后都不排它', () => banSheet(o)), act('哪里疼', '先不练那一块', painSheet)]));
  }
  function timeSheet() {
    const all = N().pairs.length;
    pop('今天有多少时间', h('div', { class: 'gy-opts' }, [20, 30, 45, 0].filter(m => !m || kept(m) < all || s.cut === m).map(m => option({ title: m ? `${m} 分钟` : '不限时间', note: m ? `只做前 ${kept(m)} 项，共 ${all} 项` : `${all} 项都做${N().minutes ? `，约 ${N().minutes} 分钟` : ''}`, on: (s.cut || 0) === m, onClick: () => { shut(); change(() => { s.cut = m || null; }, m ? `只做前 ${kept(m)} 项` : '不限时间了'); } }))));
  }
  function painSheet() {
    const places = D.coach?.regions, had = injury().sore.map(p => p.region);
    pop('哪里疼', [h('p', null, places ? '点一下，先不练那一块。' : '部位没读到，稍后再点。疼的动作先跳过。'), places && h('div', { class: 'gy-chips' }, places.filter(p => !had.includes(p.region)).map(r => plain(r.zh, () => { shut(); hurt(r); }))), h('p', { class: 'k-note' }, MEDICAL)]);
  }
  // 一点就停，不等存上；没存上也一直停着，主卡上写着、能再试
  async function hurt(r) {
    const p = hurting.get(r.region) || { region: r.region, zh: r.zh };
    p.day = today();
    p.at = r.at ?? Date.now(); // 再试还算头一次点的时候；新点的、「还疼」算现在
    delete p.bad;
    hurting.set(r.region, p);
    keepHurt();
    if (s) settle();
    draw();
    // 点了以后在别处标过好了的（healed）：后台没记，这边也不停了
    await write(`停${r.zh}`, () => call('/api/gym/coach/pain', { region: r.region, ago: Date.now() - p.at }), d => (d?.healed ? `${r.zh}后来标过好了，没有再停` : restToday() ? `${r.zh}先停着` : `${r.zh}先停着，今天碰到它的动作都跳过`), { undo: d => !d?.healed && (() => heal(r.region, '撤销', `${r.zh}不停了`)), look: ['next', () => N().pains.some(q => q.region === r.region)], done: (ok, d) => {
      if (!ok) p.bad = true; else if (d?.healed) { hurting.delete(r.region); keepHurt(); } else { p.saved = true; coach.placed(); }
    } });
    if (alive()) draw();
  }
  const heal = (region, name, text) => post(name, '/api/gym/coach/heal', { region }, text, { look: ['next', () => !N().pains.some(q => q.region === region)], done: ok => ok && hurting.delete(region) && keepHurt() });
  // 不是今天（或过了零点还在练的这一节）点的：可能早好了，也可能在别的设备标过好了，不自己补存，先问
  const oldHurt = p => p.day !== today() && !(train && s && p.day === s.day);
  const hurtLine = () => [...hurting.values()].filter(p => p.bad).map(p => h('p', { class: 'gp-err', role: 'status' }, ...(oldHurt(p)
    ? [`${p.day ? md(p.day) : '之前'}点的${p.zh}疼没存上，现在还疼吗？ `, plain('还疼', () => hurt({ region: p.region, zh: p.zh }), { name: `${p.zh}还疼` }), plain('好了', () => heal(p.region, `恢复${p.zh}`, `${p.zh}恢复了`), { name: `${p.zh}好了` })]
    : [`${p.zh}疼还没存上，碰到它的动作先不练 `, plain('再试一次', () => hurt(p), { name: `再存一次${p.zh}疼` })])));
  // 先停着的：练的时候连着两次痛的肌肉，和自己说过疼的部位；一处一处恢复，急性伤另算
  const stops = () => [...(N().stopped_muscles || []).map(m => ({ at: m, zh: muscleShort(m), why: '连续两次痛', url: '/api/gym/resume', body: { muscle: m } })), ...injury().sore.map(p => ({ at: p.region, zh: p.zh, why: '你说过疼', url: '/api/gym/coach/heal', body: { region: p.region } }))];
  const healed = o => (o.body.region ? heal(o.at, `恢复${o.zh}`, `${o.zh}恢复了`) : post(`恢复${o.zh}`, o.url, o.body, `${o.zh}恢复了`));
  const calm = () => post('恢复', '/api/gym/coach/heal', { region: 'acute' }, '急性伤恢复了');
  const askCalm = () => pop('急性伤真的好了？', [h('p', null, '不疼、能正常动了再恢复。恢复以后，训练会重新排上。'), h('div', { class: 'gy-row' }, button({ label: '好了，恢复', kind: 'primary', onClick: () => { shut(); calm(); } }), button({ label: '还没好', onClick: shut })), h('p', { class: 'k-note' }, MEDICAL)]);
  const healSheet = () => pop('哪处好了', [h('div', { class: 'gy-opts' }, stops().map(o => option({ title: `${o.zh}好了`, note: o.why, onClick: () => { shut(); healed(o); } }))), h('p', { class: 'k-note' }, MEDICAL)]);

  // 结束：存上了才算练完；存的时候整页不能点，不然这时记的组会赶不上
  function sum(c) {
    const did = [...list(), ...gone()].filter(o => got(o.x).length), top = v => Math.max(...v);
    return { s: copy(c), title: title(), n: count(), mins: c.start ? Math.max(1, Math.round((Date.now() - c.start) / 6e4)) : null, kg: allSets(c.sets).reduce((n, v) => n + v.weight * v.reps, 0),
      up: did.map(o => ({ zh: o.x.zh, was: o.x.last?.length ? top(o.x.last.map(v => v[0])) : null, now: top(got(o.x).map(v => v.weight)) })).filter(v => v.was != null && v.now > v.was), muscles: [...new Set(did.flatMap(o => [o.x.primary, ...o.x.secondary]).filter(Boolean))] };
  }
  async function finish(c = s) {
    if (over || !await free() || over) return '';
    over = c;
    root.inert = true;
    const old = s;
    s = c;
    const fin = sum(c), skipped = skippedNow();
    s = old;
    const ok = await write('结束训练', saveSets(c, { end: true, skipped: () => skipped }), '', { quiet: true });
    over = null;
    if (!alive()) { if (ok === true) drop(c); return ''; }
    root.inert = false;
    if (ok !== true) { draw(); return ok || '没存上，再点一次'; }
    failed.delete('结束训练');
    drop(c);
    S.fin = fin;
    S.said = '';
    fin.train = train;
    leave();
    Object.assign(S, { sel: null, draft: {} });
    adopt();
    draw();
    await reload();
    say(`练完了，${fin.title}`);
    refocus();
    return '';
  }
  const endNow = async () => { shut(); const why = await finish(); if (why) toast(`结束训练：${why}`, { bad: true }); };
  async function reopen() {
    const f = S.fin;
    if (!await post('撤销结束', '/api/gym/finish', { day: f.s.day, done: false }, '')) return;
    keep(f.s);
    S.fin = null;
    if (f.train) location.hash = '#/gym/train'; else { await reload(); say('没结束，接着练'); }
  }
  function endSheet() {
    const n = left(), held = halted(); // 停练那天不说「接着练」
    pop('结束', [h('p', null, `已记 ${count()} 组${n ? `，还剩 ${n} 组没做` : '，都做完了'}。`), h('div', { class: 'gy-opts' },
      option({ title: '结束训练', note: '今天就到这里，下次轮到下一天', onClick: () => { if (!count()) { shut(); return toast('还没有记任何一组', { bad: true }); } endNow(); } }),
      option({ title: '只保存', note: held ? '先离开，记的组都留着' : '先离开，等会儿接着练', onClick: async () => {
        shut();
        const c = s;
        if (train) { leave(); adopt(); draw(); }
        const why = c && unsaved(c) ? await store(c) : '';
        if (!alive()) return;
        await reload();
        if (alive()) say(why ? '还没存上，先记在这台设备，连上就补存' : held ? '存好了，记的组都在' : '存好了，等会儿接着练');
      } }),
      option({ title: '放弃这次', note: '今天记的都不要', onClick: () => pop('放弃这次', [h('p', null, `已记的 ${count()} 组会删掉。`), h('div', { class: 'gy-row' }, button({ label: '确定放弃', kind: 'primary', onClick: giveUp }), button({ label: held ? '先留着' : '接着练', onClick: shut }))]) }))]);
  }
  async function giveUp() {
    shut();
    if (!await free() || !alive()) return;
    const c = copy(s), was = copy(s.sets), left = {}, hurt = allSets(was).filter(v => v.pain).length;
    for (const id in c.sets) c.sets[id] = c.sets[id].filter(v => v.pain).map((v, i) => ({ ...v, set_no: i + 1 })); // 标了疼的组关系到停练，不删
    for (const id in was) left[id] = c.sets[id].length;
    if (train) { leave(); }
    keep(c);
    s = c;
    draw();
    if (!await write('放弃这次', saveSets(c), hurt ? `这次没记，标了疼的 ${hurt} 组留着` : '这次没记', { undo: () => async () => {
      const now = load();
      if (now && now.kind !== c.kind) return toast('已经换了一天，没放回来', { bad: true });
      const b = copy(now || c);
      for (const id in was) b.sets[id] = [...was[id], ...(b.sets[id] || []).slice(left[id])].map((v, i) => ({ ...v, set_no: i + 1 })); // 放弃以后又记的接在后面
      keep(b);
      await write('撤销', saveSets(b), '记的组都放回来了', { key: '撤销放弃' });
    } })) await reload();
  }
  const warmSheet = () => pop('热身', [h('ol', { class: 'gy-warm' }, (N().warmup || []).map(w => h('li', null, h('b', null, w.name), h('small', null, w.time), h('p', { class: 'k-note' }, w.cues.join('；') + '。'), w.video && video(w.video, { class: 'k-link', name: `看${w.name}的视频`, go: true })))), N().about && h('p', { class: 'k-note' }, N().about + '。')]);

  // 补记：练完才想起来，一次填完。第 1 组的重量往下抄；填了没存，关掉前先问一句
  function fillSheet() {
    const base = copy(s);
    let tried;
    // 停着的动作只列已经记过的组，不能再加
    const rows = list().filter(o => !injury(o.x).why || got(o.x).length).map(o => ({ o, x: o.x, sets: Array.from({ length: injury(o.x).why ? got(o.x).length : Math.max(want(o), got(o.x).length) }, (_, i) => ({ old: got(o.x)[i], w: got(o.x)[i]?.weight ?? '', r: got(o.x)[i]?.reps ?? '', touched: false })) }));
    const note = h('p', { role: 'alert', class: 'gy-bad' }), foot = h('div', { class: 'gy-row' });
    const hint = (x, k) => (k === 'w' ? (x.weight == null ? unit(x) : kg(x, x.weight)) : x.target || (x.rep_low && x.rep_high ? `${x.rep_low}–${x.rep_high} 次` : '次数')); // 淡字：这次计划的重量和次数，只是提示，不算填了
    const input = (row, i, k) => h('input', { type: 'number', inputmode: 'decimal', min: 0, step: 'any', value: row.sets[i][k], placeholder: hint(row.x, k), 'aria-label': `${row.o.x.zh} 第 ${i + 1} 组${k === 'w' ? '重量' : '次数'}`, oninput: e => {
      const v = e.target.value === '' ? '' : Number(e.target.value), t = row.sets[i];
      t[k] = v;
      t.touched = true;
      note.textContent = '';
      if (k === 'w' && !i) row.sets.forEach((q, j) => { if (j && !q.touched) { q.w = v; e.target.closest('li').querySelectorAll('.w')[j].value = v; } });
    }, class: k });
    const save = async end => {
      for (const row of rows) for (const [i, v] of row.sets.entries()) {
        if (v.r === '' && !(v.touched && v.w > 0 && !v.old)) continue; // 次数空着就是没做；自己填了重量的才问一句次数
        const at = `${row.x.zh}第 ${i + 1} 组`;
        note.textContent = v.w < 0 ? `${at}重量不能是负数` : !v.w && !isBody(row.x) ? `${at}还没填重量` : v.r === '' ? `${at}还没填次数` : !Number.isInteger(v.r) || v.r < 0 || v.r > 100 ? `${at}次数要在 0 到 100 之间` : '';
        if (note.textContent) return;
      }
      const n = rows.reduce((k, row) => k + row.sets.filter(v => v.r !== '').length, 0);
      if (!n) { note.textContent = '还没有填任何一组'; return; }
      if (!await free() || !alive()) return;
      const c = copy(base);
      if (tried) c.tried = tried; // 上次交出去没等到回音的：可能其实存上了，别记成两份
      for (const row of rows) {
        const sets = row.sets.filter(v => v.r !== '').map((v, i) => ({ set_no: i + 1, weight: v.w || 0, reps: v.r, pain: !!v.old?.pain }));
        if (row.x !== row.o.x) { if (row.sets.some(v => v.old)) c.sets[row.o.x.id] = []; if (row.x.id === row.o.first.id) delete c.swap[row.o.first.id]; else c.swap[row.o.first.id] = row.x.id; }
        c.sets[row.x.id] = sets;
      }
      const why = await saving(async () => {
        if (end) return finish(c);
        const ok = await write('补记', saveSets(c), '', { quiet: true });
        return ok === true ? '' : ok || '没存上，再点一次';
      });
      tried = c.tried;
      if (why === false) return;
      if (why) { note.textContent = why; return; }
      shut();
      if (end) return;
      keep(c);
      if (train) { s = c; setLive(s); settle(); draw(); } else await reload();
      say(`存了 ${n} 组`);
    };
    foot.append(button({ label: '保存，结束训练', kind: 'primary', onClick: () => save(true) }), button({ label: '只保存', onClick: () => save(false) }), button({ label: '先不记', onClick: () => box.quit() }));
    pop(`补记，${title()}`, [h('ul', { class: 'gy-fill' }, rows.map(row => {
      const img = draws(row.x), other = alts(row.o);
      return h('li', null, img, h('div', null, h('select', { 'aria-label': `${row.o.x.zh} 实际做的`, onchange: e => { row.x = e.target.value === row.o.x.id ? row.o.x : other.find(a => a.id === e.target.value); const li = e.target.closest('li'), pic = li.querySelector('img'); if (pic) pic.src = art(row.x.id); for (const k of ['w', 'r']) li.querySelectorAll('.' + k).forEach(b => { b.placeholder = hint(row.x, k); }); li.querySelector('small').textContent = lastText(row.x) || '没练过'; } }, h('option', { value: row.o.x.id }, row.o.x.zh), other.map(a => h('option', { value: a.id }, `换成${a.zh}`))), h('small', null, lastText(row.x) || '没练过'), h('div', { class: 'gy-sets' }, row.sets.map((_, i) => h('div', null, h('small', null, `第 ${i + 1} 组`), h('span', null, input(row, i, 'w'), input(row, i, 'r')))))));
    })), h('div', { class: 'gp-foot' }, note, foot)], { wide: 600, ask: () => { const n = rows.reduce((k, row) => k + row.sets.filter(v => v.touched && (v.w !== (v.old?.weight ?? '') || v.r !== (v.old?.reps ?? ''))).length, 0); return n && `有 ${n} 组填了还没保存，确定放弃？`; } });
  }

  function goalSheet() {
    const g = D.body.goal || D.body.part, f = (name, label, value, u, o = {}) => ({ name, label, value, unit: u, type: 'number', ...o }), w = { min: 30, max: 250 };
    pop(g ? '改目标' : '设目标', form([
      f('start_kg', g ? '起点体重' : '现在体重', g?.start_kg, 'kg', w), f('start_day', '从哪天算起', g?.start_day || today(), null, { type: 'date' }), f('target_lo', '目标下限', g?.target_lo, 'kg', w), f('target_hi', '目标上限', g?.target_hi, 'kg', w), f('end_day', '到哪天', g?.end_day, null, { type: 'date' }), f('bottle_ml', '一瓶水', g?.bottle_ml || 500, '毫升', { min: 100, max: 2000 }),
      f('height_cm', '身高', g?.height_cm, 'cm', { min: 120, max: 230 }), f('age', '年龄', g?.age, '岁', { min: 10, max: 100 }), f('sex', '性别', g?.sex || '', null, { type: 'text', options: [...(g ? [] : [['', '选一个']]), ['male', '男'], ['female', '女']] })], '保存目标', async v => {
      if (v.target_lo > v.target_hi) return '目标下限不能比上限大';
      if (v.end_day <= v.start_day) return '到期的日子要在起点之后';
      if (v.start_kg <= (v.target_lo + v.target_hi) / 2) return '起点体重要比目标中间值重';
      const goal = { ...v, age: Math.round(v.age), bottle_ml: Math.round(v.bottle_ml) };
      return kept2(await saving(() => write('存目标', () => call('/api/body/goal', goal, 'PUT'), '', { quiet: true, look: ['body', () => Object.keys(goal).every(k => D.body.goal?.[k] === goal[k])] })), g ? '目标改好了' : '目标设好了');
    }));
  }
  // 弹层里存完：成了关掉再说一声，没成返回原因写在弹层里
  function kept2(r, text) { if (r === true) { shut(); say(text); return ''; } return r || '没存上，再点一次'; }
  const weighSheet = () => pop('称重', form([{ name: 'kg', label: '体重', type: 'number', min: 30, max: 250, value: D.body.weights.at(-1)?.kg ?? D.body.goal?.start_kg, unit: 'kg' }, { name: 'day', label: '哪天称的', type: 'date', value: today(), max: today() }], '记下', async v => {
    if (v.day > today()) return '还没到那天';
    const w = Math.round(v.kg * 10) / 10;
    return kept2(await saving(() => write('记体重', () => call('/api/body/weight', { day: v.day, kg: w }), '', { quiet: true, look: ['body', () => D.body.weights.some(q => q.day === v.day && q.kg === w)] })), `记下了，${md(v.day)} ${w} kg`);
  }));
  const dayName = d => `周${weekday(d)}，${md(d)}`, mean = v => v.reduce((a, b) => a + b, 0) / v.length;
  const WATCH = '从 Apple Watch 读。没数据的那天不算进平均。';
  function sleepSheet() {
    const w = D.body.week, v = w.map(d => d.sleep_min).filter(x => x != null), t = D.body.rings?.sleep.target;
    pop('睡眠', [facts([v.length > 0 && ['近 7 天平均', hm(Math.round(mean(v)))], t && ['目标', hm(t)]].filter(Boolean)), daily(w.toReversed().map(d => [dayName(d.day), d.sleep_min == null ? '没数据' : hm(d.sleep_min)])), h('p', { class: 'k-note' }, WATCH)], { src: 'body' });
  }
  function stepsSheet() {
    const w = D.body.week, v = w.map(d => d.steps).filter(x => x != null), t = D.body.rings?.activity.target;
    pop('步数和活动', [facts([v.length > 0 && ['近 7 天平均', num(Math.round(mean(v))), '步'], t && ['活动目标', num(t), '千卡']].filter(Boolean)), daily(w.toReversed().map(d => [dayName(d.day), d.steps == null ? '没数据' : `${num(d.steps)} 步`, d.active_kcal != null && `${num(d.active_kcal)} 千卡`])), h('p', { class: 'k-note' }, WATCH)], { src: 'body' });
  }
  function eatSheet() {
    const t = D.body.targets;
    pop('今天吃喝多少', [facts([['热量', t.kcal && num(t.kcal), '千卡'], ['蛋白', t.protein_g && num(t.protein_g), '克'], ['喝水', t.water_ml && String(+(t.water_ml / 1000).toFixed(2)), 'L']].map(f => (f[1] ? f : [f[0], '没读到']))), h('h3', null, '为什么是这个数'), h('ul', { class: 'gy-why-list' }, [t.tdee && `一天大约消耗 ${num(t.tdee)} 千卡`, ...t.reasons.map(r => (restToday() ? r.replace(/^今天练，/, '日程里排了健身，') : r))].filter(Boolean).map(r => h('li', null, r)))], { src: 'body' });
  }
  function weekSheet() {
    pop('这周', [facts([['练过', `${N().week.done} / ${N().week.n}`, '次']]), daily(weekDays().flatMap(each).map((d, i, all) => { const t = dayText(d); return [all[i - 1]?.day === d.day ? '加练' : dayName(d.day), t.say, [t.note !== '还没练' && t.note, d.coached && '教练改过'].filter(Boolean).join('，')]; }))], { src: 'next' });
  }
  function weightSheet() {
    const { goal: g, plan: p, status: st, lost, weights } = D.body, all = g && days(g.start_day, g.end_day), plan = day => g.start_kg + (p.mid - g.start_kg) * Math.min(1, Math.max(0, days(g.start_day, day) / all)), gap = v => (Math.abs(v) < .05 ? '正好在计划上' : `比计划${v < 0 ? '轻' : '重'} ${num(Math.abs(v), 1)} kg`);
    const now = weights.at(-1)?.kg, rest = g && now != null ? Math.round((now - g.target_hi) * 10) / 10 : null, fresh = dayAt('body') === today();
    pop('体重', [g && p && facts([lost != null && [lost < 0 ? '多了' : '已减', num(Math.abs(lost), 1), 'kg'], p.rate && ['计划每周减', num(p.rate, 2), 'kg'], ['目标', range(g.target_lo, g.target_hi), 'kg']].filter(Boolean)),
      rest != null && progressList([{ label: '进度', text: rest > 0 ? `还差 ${rest} kg` : '到目标了', value: rest > 0 ? Math.max(0, g.start_kg - now) : 1, max: rest > 0 ? Math.max(.1, g.start_kg - g.target_hi) : 1 }]),
      g && p && h('p', null, `${st?.diff == null ? '称一次，就能看出是快了还是慢了。' : `${st.day ? `${md(st.day)}那次` : ''}${gap(st.diff)}${{ on: '，在计划线上', ahead: '，走得比计划快', behind: '，走得比计划慢' }[st.state] || ''}。`}${p.expected_today && fresh ? `照计划今天该是 ${num(p.expected_today, 1)} kg，` : ''}${md(g.end_day)}到目标。`),
      g && p && weights.length > 0 && weightChart(D.body, w => gap(w.kg - plan(w.day))),
      weights.length > 0 && daily(weights.toReversed().map(w => [dayName(w.day), `${w.kg} kg`, g && p && gap(w.kg - plan(w.day))]))], { src: 'body' });
  }
  // 点人体图上的一块：只看这一块
  function muscleSheet(m) {
    const v = (D.volume[m] || 0) / 4, stop = stops().find(o => o.url === '/api/gym/resume' && o.at === m);
    pop(muscleName(m), [v ? facts([['近 4 周平均每周', num(v, v % 1 ? 1 : 0), '组']]) : h('p', null, '该补了，近 4 周没练到。'), stop && h('div', { class: 'gy-line' }, h('p', null, '连续两次痛，先停着。'), button({ label: `${stop.zh}好了`, small: true, onClick: () => { shut(); healed(stop); } })), h('p', { class: 'k-note' }, '连带练到的算半组。'), h('div', { class: 'gy-row' }, button({ label: '每块肌肉', onClick: musclesSheet }))], { src: 'volume' });
  }
  function musclesSheet() {
    const all = Object.keys(D.volume).map(m => [m, D.volume[m] / 4]).sort((a, b) => b[1] - a[1]), none = all.filter(([, v]) => !v).map(([m]) => muscleShort(m));
    pop('每块肌肉练了多少', [none.length === all.length ? h('p', null, '近 4 周还没有训练记录。练一次就有了。') : none.length > 0 && h('p', null, `近 4 周没练到：${none.join('、')}`), h('ul', { class: 'gy-muscles' }, all.filter(([, v]) => v).map(([m, v]) => h('li', null, h('span', null, muscleShort(m)), h('i', { 'aria-hidden': 'true' }, Array.from({ length: Math.round(v) }, () => h('i'))), h('b', null, num(v, v % 1 ? 1 : 0))))), none.length < all.length && h('p', { class: 'k-note' }, '近 4 周平均，一格是每周一组，连带练到的算半组。')], { src: 'volume' });
  }

  // ===== 主卡 =====
  const hero = (cls, ...body) => card({ solid: true, className: 'gy-hero ' + cls, body });
  const ghost = (label, onClick, o) => plain(label, onClick, { ...o, class: 'gy-ghost' });
  const big = (label, onClick) => h('button', { type: 'button', class: 'k-btn gy-go', 'data-f': 'go', onclick: onClick }, h('span', null, label));
  // 一天的动作排成一条胶片：热身在最前。一组一格，做了的实心、没做的空心；做完的图上打勾
  function reel(cur, onPick) {
    const all = list(), warm = N().warmup || [], many = all.length > 8 || all.some(o => o.x.zh.length > 16); // 太多、名字太长：收起名字，指着看
    return h('ol', { class: 'gy-reel' + (many ? ' many' : '') }, warm.length > 0 && h('li', null, h('button', { type: 'button', class: 'warm', 'aria-label': `热身，${warm.length} 步，约 ${WARM} 分钟`, onclick: warmSheet }, icon('flame'), h('span', null, '热身'))), all.map(o => {
      const n = got(o.x).length, total = want(o), w = halt(o), full = !w && n > 0 && n >= total, any = train || count() > 0;
      const said = w ? `，${w.word}${n ? `，已做 ${n} 组` : ''}` : !any ? '' : full ? `，做完了，${n} 组` : `，${n ? `做了 ${n} 组` : '还没做'}，共 ${total} 组`;
      const b = h('button', { type: 'button', class: w ? 'off' : null, 'aria-label': `看 ${o.x.zh}${said}`, 'aria-current': o.x.id === cur ? 'true' : null, 'data-f': o.x.id, onclick: () => onPick(o.x.id) }, draws(o.x), full && h('i', { class: 'gy-tick' }, icon('check')), h('span', null, h('b', null, o.x.zh)), (w ? n > 0 : any) && cells({ done: n, total, label: o.x.zh }));
      return h('li', { class: o.mate && o.k === 'b' ? 'tied' : null }, many ? tip(b, o.x.zh) : b);
    }));
  }
  function weightOf(x) {
    if (x.weight == null) return h('p', { class: 'gy-big word' }, '先试重量');
    if (x.weight === 0) return h('p', { class: 'gy-big word' }, '自重');
    return h('p', { class: 'gy-big' }, String(x.weight), h('small', null, unit(x)));
  }
  // 几点练写在日程里：[开始, 结束, 文字, 类型]，读不到或没排就不写时间
  const startAt = () => !N().week?.days.find(d => d.day === N().day)?.before && D.week?.days?.find(d => d.date === N().day)?.rows?.find(r => r[2].startsWith('健身'))?.[0];
  const unsavedLine = () => [s && (train ? S.bad : unsaved(s)) && h('p', { class: 'gp-err', role: 'status' }, '还没存上，先记在这台设备，连上就补存'), hurtLine()];
  const lostLine = () => S.lost && h('p', { class: 'gy-lost', role: 'status' }, `已换成今天的计划。刚才这一组还没记上：${S.lost.x.zh} ${S.lost.w} × ${S.lost.r}`);
  // brief：不练那天的主卡已经写了为什么，这里只留等他回应的
  function coachLine(brief) {
    const c = coached(), n = changes().length, due = N().feedback_due, st = coach.down(), { unclear } = injury(), guess = coach.guessed(), why = c.why || changes().find(o => o.why)?.why;
    const ASK = '上次练得怎么样？说一声', asks = D.coach?.messages?.at(-1)?.card?.status === 'ask' && ![...KEYED, 'cap'].includes(st); // key 用不了、到上限：回了也没人听
    const text = coach.busy() ? '教练在想今天怎么改' : unclear ? '说一下哪里疼，先停那一块' : guess ? '这句是程序认的，可能漏了哪里疼，点一下部位更稳' : asks ? '教练在等你回一句' : brief ? (due ? ASK : '') : n ? `教练改了 ${n} 处${why ? `，${why}` : ''}` : c.note || N().tired?.reason || (D.coach === null ? '教练没读到，稍后会自己再读' : st ? calmer(DOWN[st] || DOWN.error) : due ? ASK : D.coach?.edited ? '后面几天教练改过' : '');
    return text && plain(text.split(/(?<=，)/).map(t => h('span', null, t)), !coach.busy() && (unclear || guess) ? painSheet : coach.open, { class: 'gy-coach', go: true, f: 'coach' });
  }
  // 停掉、跳过、时间不够的动作：写明为什么不做，不给记组
  const haltNow = (o, w, named) => h('div', { class: 'gy-now' }, named && h('h3', null, o.x.zh), h('p', { class: 'gy-big word' }, w.word), h('p', null, [w.why, got(o.x).length && `记过的 ${got(o.x).length} 组留着`, w.kind === 'pain' && !alts(o).length && '没有别的动作能避开它'].filter(Boolean).join('。')), unsavedLine());
  function haltActs(o, w) {
    const next = following(o.x.id), pick = id => { if (train) s.cur = id; else S.sel = id; S.err = ''; }, n = got(o.x).length;
    const fix = { pain: alts(o).length > 0 && ['换一个动作', () => swapSheet(o)], skip: ['不跳过了', () => change(() => { delete s.skip[o.x.id]; pick(o.x.id); }, `${o.x.zh}又排上了`)], cut: ['不限时间了', () => change(() => { s.cut = null; pick(o.x.id); }, '不限时间了')] }[w.kind];
    const go = [fix, next && ['下一个', () => { pick(next.x.id); draw(); }], !next && count() > 0 && ['结束训练', endSheet], n > 0 && !got(o.x)[n - 1].pain && ['撤销上一组', () => undoSet(o.x.id)]].filter(Boolean);
    return h('div', { class: 'gp-acts' }, go.map(([label, fn], i) => (i ? ghost : big)(label, fn)), !train && ghost('换一天', daySheet));
  }
  const begin = async () => { if (S.lost) S.lost = null; location.hash = '#/gym/train'; };
  function idleHero() {
    const n = N(), all = list(), o = X(S.sel) || X(s?.cur) || all.find(q => !off(q)) || all[0], x = o.x, w = halt(o), k = count(), out = gone().reduce((m, g) => m + got(g.x).length, 0), at = startAt(), now = forToday();
    if (!X(S.sel) && all.every(q => injury(q.x).why)) return restHero(true);
    return hero('idle', h('div', { class: 'gp-pic' }, draws(x, x.zh)),
      h('div', { class: 'gy-head' }, h('p', null, k ? h('span', { class: 'gy-said' }, [`已记 ${k} 组，`, out > 0 && `含换下来的 ${out} 组，`, `还剩 ${left()} 组`].map(t => t && h('span', null, t))) : `${now ? '今天' : `下一次，${md(n.day)}`}${at ? ' ' + at : ''}${n.minutes ? `，约 ${n.minutes} 分钟` : ''}`, n.deload && tag({ text: '减量周' })), h('h2', null, title()), coachLine()),
      w ? haltNow(o, w, true) : h('div', { class: 'gy-now' }, h('h3', null, x.zh), weightOf(x), moved(x) && h('p', { class: 'gp-why' }, moved(x)), h('p', null, `${o.first.sets ? `${want(o) || x.sets} 组` : '几组没读到'}，${reps(x)}`), h('p', null, [x.weight == null ? x.reason : lastText(x), o.mate && `和${o.mate.zh}交替做`].filter(Boolean).join('。')), unsavedLine(), lostLine()),
      w ? haltActs(o, w) : h('div', { class: 'gp-acts' }, big(k ? '接着练' : '开练', begin), ghost('换一天', daySheet), ghost('做法', () => howSheet(o))),
      reel(x.id, id => { S.sel = id; draw(); }));
  }
  // 重量、次数：中间能直接改，两边加减，按住连着加
  function stepper(x, k, label, step) {
    const v = draft(x), body = k === 'w' && isBody(x), input = h('input', { type: 'number', inputmode: 'decimal', min: 0, step: 'any', value: body ? v[k] || '' : v[k], placeholder: body ? '自重' : '0', 'aria-label': label, 'data-f': k, oninput: e => { v[k] = e.target.value === '' ? '' : Number(e.target.value); fit(); clear(); } });
    const fit = () => input.style.setProperty('--n', body && !input.value ? 2 : Math.max(1, input.value.replace('.', '').length + (input.value.includes('.') ? .4 : 0))), clear = () => { S.err = ''; root.querySelector('.gp-err[role=alert]')?.replaceChildren(); };
    const bump = by => { v[k] = Math.max(0, +((Number(v[k]) || 0) + by).toFixed(1)); input.value = body ? v[k] || '' : v[k]; fit(); clear(); };
    const side = (text, name, by) => {
      let t, held;
      const stop = () => { clearTimeout(t); clearInterval(t); };
      return h('button', { type: 'button', 'aria-label': name, onclick: () => { if (!held) bump(by); held = false; }, onpointerdown: () => { held = false; t = setTimeout(() => { held = true; t = setInterval(() => (input.isConnected ? bump(by) : stop()), 90); }, 400); }, onpointerup: stop, onpointerleave: stop, onpointercancel: stop }, text);
    };
    fit();
    return h('div', { class: `gy-step ${k}${body ? ' body' : ''}` }, side('−', '减' + label, -step), h('label', null, input, h('small', null, k === 'w' ? unit(x) : '次')), side('+', '加' + label, step));
  }
  function doSet() {
    const o = X(s.cur), { x } = o, d = draft(x), w = isBody(x) && d.w === '' ? 0 : d.w, { r } = d;
    if (performance.now() - tapped < 600 || halted() || off(o) || over) return; // 双击只算一次；停掉的动作不记
    S.err = w === '' ? '先填重量' : w < 0 ? '重量不能是负数' : !kgOk(x, w) ? '先填重量，不能是 0' : r === '' ? '先填做了几次' : !Number.isInteger(r) || r < 0 || r > 100 ? '次数要在 0 到 100 之间' : '';
    if (S.err) return draw();
    if (s.day !== today()) {
      if (Date.now() - last > IDLE) { missed = { x, w, r, day: today() }; return enter(); } // 开着过了夜：重排成今天的，数字带过去
      if (!count()) { // 零点前打开、还没记过组：这一节从今天算起
        if (unsaved(s)) keep(s); // 昨天记了又撤、还没撤成的：那份留着，自己去撤
        s = { ...s, day: today(), sets: {}, log: [], sent: '[]', tried: undefined };
        setLive(s);
      }
    }
    tapped = performance.now();
    arm();
    S.lost = null;
    last = s.at = Date.now();
    s.start ||= last;
    s.log = [...order(), x.id];
    (s.sets[x.id] ||= []).push({ set_no: got(x).length + 1, weight: w, reps: r, pain: false });
    S.draft[x.id] = { w, r };
    const mate = o.mate && X(o.mate.id);
    if (mate && s.ask === mate.x.id) s.straight[o.first.id] = !s.straight[o.first.id]; // 提示做另一个、他接着做这个：先做完一个；再点另一个就回到交替
    const apart = s.straight[o.first.id] || (mate && s.straight[mate.first.id]);
    if (mate && !done(mate) && (!apart || done(o))) { s.cur = mate.x.id; rest(!apart && mate.k === 'b' ? REST_AB : REST_ROUND); } // 交替做：换另一个，中间只歇半分钟
    else { settle(); if (left()) rest(REST_ROUND); }
    s.ask = mate && s.cur === mate.x.id && !apart ? mate.x.id : null;
    keep(s);
    draw();
    push(); // 只是顺手存一份，没成先记在本机，过一会儿自己再存
  }
  // 撤最近一组，或者只撤某个动作的；撤到换动作之前，就回到原来那个动作
  async function undoSet(id = order().at(-1)) {
    if (over || !got({ id }).length || got({ id }).at(-1).pain || !await free() || !alive()) return;
    const log = order(), { weight: w, reps: r } = s.sets[id].at(-1), at = log.lastIndexOf(id), g = gone().find(q => q.x.id === id), o = g && list().find(q => q.first.id === g.of);
    s.sets[id] = s.sets[id].slice(0, -1);
    s.log = log.filter((_, i) => i !== at);
    if (o && !s.late[id] && !injury(g.x).why) swap(o, id); // late：换动作已经撤过了，不再换回去
    if (!got({ id }).length) { delete s.was[id]; delete s.late[id]; }
    S.draft[id] = { w, r };
    S.err = '';
    pause = null;
    tapped = -1e3;
    s.ask = null;
    if (X(id)) { s.cur = id; if (!train) S.sel = id; }
    keep(s);
    draw();
    if (train) return push();
    write('撤销上一组', saveSets(s), '', { key: `撤销上一组${count()}` });
  }
  function trainHero() {
    const o = X(s.cur) || list()[0], x = o.x, n = got(x).length, all = !left(), mate = o.mate && X(o.mate.id), apart = s.straight[o.first.id] || (mate && s.straight[mate.first.id]), nx = mate && !done(mate) && (!apart || n + 1 >= want(o)) ? mate : apart && !done(o) && n + 1 < want(o) ? null : following(x.id), pos = list().findIndex(q => q.x.id === x.id) + 1, w = halt(o), end = order().at(-1), can = end && !s.sets[end].at(-1).pain;
    return hero('lift', pause ? h('div', { class: 'gy-rest' }, restDial(), h('p', null, ghost('−15 秒', () => { pause.end -= 15000; if (pause.end <= Date.now()) pause = null; draw(); }, { name: '减 15 秒' }), ghost('+15 秒', () => { pause.end += 15000; pause.total += 15; draw(); }, { name: '加 15 秒' }), ghost('跳过休息', () => { pause = null; draw(); }))) : h('div', { class: 'gp-pic' }, draws(x, x.zh)),
      h('div', { class: 'gy-head' }, h('p', null, h('span', null, h('span', { class: 'gy-wide' }, `正在练${title()}，`), `第 ${pos} 个动作，共 ${list().length} 个`), N().deload && tag({ text: '减量周' })), h('h2', null, x.zh), x.id !== o.first.id && h('p', null, `原计划是${o.first.zh}`)),
      h('div', { class: 'gy-top' }, ghost('换一天', daySheet), ghost('结束', endSheet)),
      w ? haltNow(o, w) : all ? h('div', { class: 'gy-now' }, h('p', { class: 'gy-big word' }, '都做完了'), h('p', null, `一共 ${count()} 组`), unsavedLine()) : h('div', { class: 'gy-now' }, h('div', { class: 'gy-setno' }, h('p', null, done(o) ? '这个做完了' : `第 ${n + 1} 组，共 ${want(o)} 组`), cells({ done: n, total: want(o), label: '做了几组' })),
        stepper(x, 'w', '重量', x.step_kg || 2.5), moved(x) && h('p', { class: 'gp-why' }, moved(x)), stepper(x, 'r', '次数', 1), h('p', { class: 'gp-err', role: 'alert' }, S.err), unsavedLine(), lostLine(),
        h('p', null, [x.last.length ? lastText(x) : x.reason, reps(x), mate && (apart ? `先做完这个，再做${mate.x.zh}` : `和${mate.x.zh}交替做`)].filter(Boolean).join('。'))),
      w ? haltActs(o, w) : h('div', { class: 'gp-acts' }, all ? big('结束训练', endSheet) : big('做完这组', doSet), !all && ghost('调整', adjustSheet), ghost('做法', () => howSheet(o)), can && ghost('撤销上一组', () => undoSet())),
      nx && nx.x.id !== x.id && !off(nx) && h('p', { class: 'gy-next' }, '下一个', draws(nx.x), h('b', null, nx.x.zh)),
      reel(x.id, id => { s.cur = id; S.err = ''; keep(s); draw(); }));
  }
  const bodies = (ms, hurt = []) => h('div', { class: 'gp-pair', 'aria-hidden': 'true' }, ['front', 'back'].map(side => markHurt(dayFigure(side, ms, true), hurt)));
  function doneHero() {
    const f = S.fin, fb = ([v, t]) => ghost(t, () => write('记感觉', () => call('/api/gym/feedback', { day: f.s.day, state: v }), '记下了，下次照这个调', { key: '记感觉' + v }).then(ok => { if (ok && alive()) { S.said = t; draw(); if (v === 'tired') coach.open(); } }));
    return hero('done', h('div', { class: 'gp-pic' }, bodies(f.muscles)), h('div', { class: 'gy-head' }, h('p', null, f.title), h('h2', null, '练完了')),
      h('div', { class: 'gy-now' }, h('p', { class: 'gy-big' }, String(f.n), h('small', null, '组')), (f.mins || f.kg > 0) && h('p', null, [f.mins && `练了 ${f.mins} 分钟`, f.kg > 0 && `一共搬了 ${num(Math.round(f.kg))} kg`].filter(Boolean).join('，')), f.up.map(o => h('p', null, `${o.zh}比上次重：${o.was} → ${o.now} kg`)), hurtLine()),
      h('div', { class: 'gy-ask' }, h('p', null, S.said ? `今天感觉：${S.said}` : '今天练得怎么样？'), !S.said && h('div', { class: 'gp-acts' }, FEEL.map(fb))),
      h('div', { class: 'gp-acts' }, !restToday() && known() && big('再练一天', daySheet), ghost('撤销结束', reopen)));
  }
  // 急性伤：先写伤情和「先别练」，不管本来在哪一步
  function acuteHero() {
    const { sore, unclear } = injury(), n = count(), better = '急性伤好了';
    return hero('off acute', h('div', { class: 'gp-pic' }, bodies([], sore.map(p => p.region))), h('div', { class: 'gy-head' }, h('p', null, unclear ? '还没说伤在哪里' : sore.length ? `伤在${sore.map(p => p.zh).join('、')}` : '像是急性伤'), h('h2', null, train ? '停下，先别练' : '今天先别练'), !unclear && coachLine(true)),
      h('div', { class: 'gy-now' }, h('p', null, (coached().why || ACUTE).replace(/。?$/, '。')), n > 0 && h('p', null, `已记的 ${n} 组都留着。`), unclear && h('p', null, '先点一下哪里疼，再说恢复。'), unsavedLine(), lostLine()),
      h('div', { class: 'gp-acts' }, train ? [n ? big('结束训练', endNow) : big('回到健身页', async () => { const c = s; leave(); adopt(); draw(); if (unsaved(c)) await store(c); reload(); }), unclear ? ghost('哪里疼', painSheet) : ghost(better, askCalm)] : [unclear ? big('哪里疼', painSheet) : big(better, askCalm), n > 0 && ghost('结束训练', endNow)], ghost('跟教练说', coach.open)));
  }
  // hurtAll：今天的动作都碰到伤处，教练还没来得及叫停
  function restHero(hurtAll) {
    const n = N(), w = n.week || EMPTY.week, c = coached(), { sore } = injury(), full = !n.day, bare = !full && !hurtAll && !halted(), none = full && !w.done, k = full ? 0 : count(), ms = [...new Set(w.days.flatMap(each).filter(d => d.state === 'done').flatMap(d => seen(d).muscles))];
    const hurt = hurtAll || (!full && sore.length > 0 && changes().some(o => o.type === 'pause')), name = full ? (none ? '这周没有排健身' : '本周练完了') : hurtAll ? '今天先不练' : bare ? `${when()}没有要练的动作` : c.mode === 'cardio' ? `${when() === '今天' ? '' : when()}轻松有氧${c.cardio_min ? ` ${c.cardio_min} 分钟` : ''}` : `${when()}休息`;
    const at = stops().map(o => o.zh).join('、'), why = hurtAll ? `${title()}的动作都碰到${at || '疼的地方'}。换一天，或者歇一歇。` : c.why && c.why.replace(/。?$/, '。');
    const top = hurt && at ? `${at}疼，先停着` : none ? '日程里没有健身' : full ? '亮着的是这周练到的' : ms.length ? `亮着的这周练过，${when()}让它们缓一缓` : '';
    const more = !full && k > 0;
    return hero('off', h('div', { class: 'gp-pic' }, bodies(hurt ? [] : ms, hurt ? stops().map(o => o.at) : [])), h('div', { class: 'gy-head' }, top && h('p', null, top), h('h2', null, name), coachLine(true)),
      h('div', { class: 'gy-now' }, full && !none && h('p', { class: 'gy-big' }, String(w.done), h('small', null, '次')), (full || why) && h('p', null, none ? '想练就选一天，今天就能练。' : full ? '排的都练完了，还想练就选一天。' : why), more && h('p', null, `已记的 ${k} 组都留着。`), unsavedLine(), lostLine()),
      h('div', { class: 'gp-acts' }, train ? [big('结束训练', endSheet), ghost('还想练', resume)] : hurtAll ? [k > 0 && big('结束训练', endSheet), (k ? ghost : big)('换一天', daySheet)] : [big(none ? '选一天练' : full ? '加练' : bare ? '换一天' : '还想练', more && !bare ? resume : daySheet), more && ghost('结束训练', endSheet)], ghost('跟教练说', coach.open)));
  }
  // 训练页还进不去的三种：别的标签页开着、别的一天没存上、有一组没填重量。先把这件事办了
  function gateHero() {
    const g = S.gate, c = g.s, at = c && c.day !== today() ? md(c.day) + '，' : '', name = c && (short(dayOf(c.kind)) || `第 ${c.kind[1]} 天`);
    const fit = D.next && known() && !restToday(), skip = g.old && ghost(fit ? '先练今天的' : '先看今天的', () => enter(true));
    const shell = (head, note, now, acts) => hero('off gate', h('div', { class: 'gp-pic' }, bodies([])), h('div', { class: 'gy-head' }, h('p', null, note), h('h2', null, head)), h('div', { class: 'gy-now' }, now, lostLine()), h('div', { class: 'gp-acts' }, acts));
    if (g.key === 'taken') return shell('训练页已在另一个标签页开着', '这里先不记，免得同一组记两遍', h('p', null, '去那边接着记。那边关掉或离开训练页，这里会自己接上。'), big('回到健身页', () => { g.stop?.abort(); leave(); draw(); reload(); }));
    if (g.key === 'stuck') return shell('没保存成功', `${at}${name}，已记 ${allSets(c.sets).length} 组`, h('p', null, /^没保存成功/.test(g.why) ? '记的组都还在这台设备上，连上就会再存。' : `${g.why}。记的组都还在这台设备上。`), [big('再试一次', e => { e.currentTarget.disabled = true; enter(); }), skip]);
    const hole = blank(c, g.moves), x = { id: hole.id, ...g.moves[hole.id] }, v = c.sets[hole.id], note = h('p', { class: 'gp-err', role: 'alert' });
    const input = h('input', { type: 'number', inputmode: 'decimal', min: 0, step: 'any', 'aria-label': '重量', 'data-f': 'w', value: v.slice(0, hole.i).findLast(o => kgOk(x, o.weight))?.weight ?? '', oninput: () => { note.textContent = ''; }, onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); add(); } } });
    const next = w => { fill(c, hole, w); keep(c); if (blank(c, g.moves)) { draw(); root.querySelector('.gy-hero input')?.focus(); } else enter(); };
    const add = () => { const w = Number(input.value); if (kgOk(x, w)) return next(w); note.textContent = '先填重量，不能是 0'; input.focus(); };
    return shell('有一组没填重量', `${at}${g.old ? name + '，' : ''}${x.zh}，第 ${hole.i + 1} 组，${v[hole.i].reps} 次`, [h('label', { class: 'gy-hole' }, h('span', { class: 'k-input' }, input, h('small', null, unit(x)))), note], [big('补上重量', add), ghost('删掉这一组', () => next(null)), skip]);
  }

  // ===== 旁边和第三层 =====
  function bodyCard() {
    const v = D.volume, stop = D.next ? stops() : [];
    const foot = D.next && h('div', { class: 'gp-stop' }, stop.length ? h('p', null, `先不练：${stop.map(o => o.zh).join('、')}`) : h('p', { class: 'k-note' }, '哪块不舒服，点一下先停'), stop.length > 2 ? button({ label: '哪处好了', small: true, onClick: healSheet }) : stop.map(o => button({ label: `${o.zh}好了`, small: true, onClick: () => healed(o) })), button({ label: '哪里疼', small: true, onClick: painSheet }));
    if (!v) return card({ title: '近四周练到哪', className: 'gp-body', ...(v === null ? { body: [h('p', { class: 'k-note', role: 'status' }, '没读到，稍后会自己再读'), foot] } : { state: 'loading' }) });
    const per = m => (v[m] || 0) / 4, items = GROUPS.map(([label, muscles]) => ({ label, value: Math.round(muscles.reduce((n, m) => n + per(m), 0)), muscles })), avg = items.reduce((n, o) => n + o.value, 0) / items.length;
    items.forEach(o => { o.low = avg > 0 && o.value < avg / 2; }); // 和主页同一条线：不到六块平均的一半
    const some = Object.values(v).some(Boolean), next = D.next && known() && !halted() && !S.fin && !train ? [...new Set(list().filter(o => !off(o)).map(o => o.x.primary).filter(Boolean))] : [];
    const map = bodyMap({ items, next, unit: '组', title: '每周几组' }), max = Math.max(1, ...Object.keys(v).map(per));
    map.querySelectorAll('.m').forEach(p => p.style.setProperty('--t', per(p.dataset.m) / max)); // 上色按单块肌肉，不按一组的合计
    map.querySelectorAll('.m').forEach(p => { p.classList.toggle('none', !per(p.dataset.m)); p.addEventListener('click', () => muscleSheet(p.dataset.m)); });
    map.querySelectorAll('.k-body-f svg').forEach(p => markHurt(p, stop.map(o => o.at)));
    return card({ title: '近四周练到哪', note: !some ? '还没有记录' : next.length ? `描边是${when()}要练的` : null, className: 'gp-body', action: plain('每块肌肉', musclesSheet, { class: 'k-link', go: true }), body: [map, foot] });
  }
  function weekCard() {
    if (!D.next) return card({ title: '这周', className: 'gy-week', state: D.next === null ? 'error' : 'loading', message: '没读到' });
    const w = N().week, all = weekDays(), slim = d => ['休', '没读到'].includes(dayText(d).word);
    return card({ title: '这周', action: h('p', { class: 'gy-count' }, String(w.done), h('small', null, ` / ${w.n} 次`)), className: 'gy-week', body: [h('ol', { class: 'gp-days', style: `grid-template-columns: ${all.map(d => (d.state === 'rest' ? '1fr' : '1.4fr')).join(' ')}` }, all.map(d => {
      const ts = each(d).map(dayText), t = ts.at(-1), now = d.day === today(), none = slim(d) && !d.before, k = d.state === 'stopped' ? hits({ muscles: trained() }) : d.state === 'done' && d.before ? hits({ muscles: each(d).flatMap(o => seen(o).muscles) }) : ['done', 'planned'].includes(d.state) ? seen(d) : hits();
      return h('li', { class: [none ? 'off' : 'on', now && 'now'].filter(Boolean).join(' '), 'aria-label': [`周${weekday(d.day)}`, ...ts.flatMap((o, i) => [(i ? '加练' : '') + o.say, o.note]), d.coached && '教练改过'].filter(Boolean).join('，') }, d.coached && h('em', { class: 'gy-mod', 'aria-hidden': 'true' }), h('span', null, now ? '今天' : weekday(d.day)), none ? h('i') : dayFigure(k.side, k.muscles, d.state === 'stopped' ? 'stop' : d.state === 'done'), h('b', null, ts.flatMap((o, i) => (i ? [h('br'), '加' + o.word] : [o.word]))));
    })), hit('看这周', weekSheet)] });
  }
  function moveCards() {
    const { x } = X(s.cur) || list()[0], f = side => { const e = dayFigure(side, [x.primary, ...x.secondary], true); e.querySelectorAll('.m:not(.zero)').forEach(p => p.classList.toggle('help', p.dataset.m !== x.primary)); return e; };
    return [card({ title: '练到这里', note: x.primary ? `主练${muscleShort(x.primary)}${x.secondary.length ? '，浅色是辅助' : ''}` : '练哪块没读到', className: 'gp-body', body: h('div', { class: 'gp-pair' }, f('front'), f('back')) }), logCard(x)];
  }
  // 换掉的动作排在接替它的那个前面，点不动；停练的时候整张只看不点
  function logCard(x) {
    const row = (o, w, n) => { const v = got(o.x); return [h('span', null, o.x.zh), w ? h('small', null, v.length ? `${w}，${v.length} 组` : w) : cells({ done: v.length, total: n, label: o.x.zh }), h('b', null, v.length ? `${kg(o.x, v.at(-1).weight)} × ${v.at(-1).reps}` : '')]; };
    const still = word => o => h('li', null, h('div', { class: 'off' }, row(o, word))), all = list(), out = gone();
    return card({ title: '做到哪了', note: `${count()} 组${x ? `，还剩 ${left()} 组` : ''}`, className: 'gy-log', body: h('ul', null, all.map(o => [out.filter(g => g.of === o.first.id).map(still('换掉了')), h('li', null, x ? h('button', { type: 'button', class: off(o) ? 'off' : null, 'aria-current': o.x.id === x.id ? 'true' : null, onclick: () => { s.cur = o.x.id; S.err = ''; keep(s); draw(); } }, row(o, halt(o)?.word, want(o))) : h('div', null, row(o, null, want(o))))]), out.filter(g => !g.of).map(still('不排了'))) });
  }
  const LIFE = [['活动', 'gy-act'], ['体重', 'gy-weight'], ['睡眠', 'gy-sleep'], ['喝水', 'gy-water']];
  function lifeCards() {
    const b = D.body;
    if (!b) return LIFE.map(([name, className], i) => card({ title: name, className, state: b === null ? 'error' : 'loading', message: i ? '没读到' : '身体数据没读到，不影响训练', onRetry: i ? null : () => reload(['body']) }));
    const r = b.rings, fresh = dayAt('body') === today(), now = (fresh && b.week.find(d => d.day === today())) || {}, slept = b.week.some(d => d.sleep_min != null), walkedAny = b.week.some(d => d.steps != null || d.active_kcal != null), at = b.weights.at(-1), g = b.goal, part = !g && b.part, bottle = b.part?.bottle_ml, W = r?.water;
    const none = fresh ? '今天还没有' : '今天的还没读到', aim = r?.activity.target; // 过了零点还没读到新的：昨天的数不当今天的
    const L = v => String(+(v / 1000).toFixed(2)), lost = owed().filter(p => p.bad && p.dir > 0).length, unsent = lost > 0 && `${cups(lost).trim()}还没存上`, drunk = r && fresh && W.value != null;
    const sip = () => pour(-1, unsip);
    const drink = () => pour(1, n => `喝了${cups(n)}${bottle ? `，${L(bottle * n)} L` : ''}`);
    const minus = iconButton({ icon: 'plus', label: '撤销一瓶', plain: true, onClick: sip });
    minus.classList.add('minus');
    let weight;
    if (!g || !b.plan) weight = card({ title: '体重', note: at ? `最近一次 ${md(at.day)}` : null, className: 'gy-weight', action: button({ label: '称重', small: true, onClick: weighSheet }), body: [h('div', { class: 'gy-line' }, at && h('p', { class: 'k-num' }, String(at.kg), h('small', null, 'kg')), h('p', null, part ? '目标有一项没读到，补上就能看出是快了还是慢了' : '设一个目标，就能看出是快了还是慢了'), button({ label: part ? '改目标' : '设目标', kind: 'primary', onClick: goalSheet })), at && hit('看体重', weightSheet)] });
    else {
      const lastDay = b.last_weight_date, due = !lastDay || (lastDay !== today() && (days(lastDay, today()) >= 7 || weekday(today()) === '日')), word = { on: '在计划线上', ahead: '比计划快', behind: '比计划慢' }[b.status?.state];
      weight = card({ title: '体重', note: due ? '该称体重了' : b.weights.length < 2 ? '数据还不够' : word, className: 'gy-weight', action: h('div', { class: 'gy-row' }, plain('目标', goalSheet, { class: 'k-link' }), button({ label: '称重', small: true, onClick: weighSheet })), body: [h('div', null, h('p', { class: 'k-num' }, String(at?.kg ?? g.start_kg), h('small', null, 'kg')), h('p', { class: 'k-note' }, at ? `${md(at.day)}称的` : `${unweighed(b)}，这是起点`)), planLine(b), hit('看体重', weightSheet)] });
    }
    const walked = b.week.filter(d => d.steps != null), kcal = !fresh ? null : r?.activity.value ?? now.active_kcal ?? null;
    return [
      card({ title: '活动', className: 'gy-act', body: !walkedAny ? emptyState({ text: activityEmpty(b) }) : [aim && kcal != null ? dial({ value: kcal / aim, big: num(kcal), label: `/ ${aim} 千卡` }) : h('p', { class: 'k-num' }, kcal == null ? none : num(kcal), kcal != null && h('small', null, '千卡')), h('div', { class: 'gy-steps' }, h('p', null, icon('steps'), now.steps == null ? h('small', null, fresh ? '今天还没有步数' : '今天的步数还没读到') : [h('b', null, num(now.steps)), h('small', null, '步')]), walked.length > 1 && [sparkline(walked.map(d => d.steps)), h('p', { class: 'gy-ends' }, h('span', null, `周${weekday(walked[0].day)} ${num(walked[0].steps)}`), h('span', null, walked.at(-1).day === today() ? '今天' : `周${weekday(walked.at(-1).day)}`))]), hit('看步数', stepsSheet)] }),
      weight,
      card({ title: '睡眠', note: r?.sleep.target ? `目标 ${+(r.sleep.target / 60).toFixed(1)} 小时` : null, className: 'gy-sleep', action: now.sleep_min != null ? h('p', { class: 'gy-count' }, hm(now.sleep_min)) : null, body: slept ? [nights(b.week, r?.sleep.target ?? 450), hit('看睡眠', sleepSheet)] : emptyState({ text: sleepEmpty(b) }) }),
      card({ title: '喝水', note: !drunk && unsent, className: 'gy-water', action: drunk && h('div', { class: 'gy-row' }, W.value > 0 && minus, iconButton({ icon: 'plus', label: '喝一瓶', onClick: drink })), body: !r ? h('p', { class: 'k-note' }, '设了目标，知道一瓶多少，就能在这里记') : !fresh || W.value == null ? h('p', { class: 'k-note' }, '今天喝了多少，还没读到') : [bottle ? bottles(Math.round(W.value / bottle), Math.round((W.target || 0) / bottle)) : h('p', { class: 'k-note' }, '一瓶多少没读到'), h('div', { class: 'gy-row' }, h('p', { class: 'gy-count' }, L(W.value), h('small', null, W.target ? ` / ${L(W.target)} L` : ' L')), unsent && h('p', { class: 'k-note' }, unsent)), b.targets && hit('看吃喝', eatSheet)] }),
    ];
  }

  // 整页重画以后焦点放回原来那个按钮；它没了就放到同一张卡的第一个按钮，主卡是「做完这组」那个大按钮
  const keyOf = e => e.dataset.f || e.getAttribute('aria-label') || e.textContent;
  const mark = () => { const e = document.activeElement, on = e !== root && root.contains(e); if (on) spot = { key: keyOf(e), card: e.closest('.k-card')?.className.match(/gy-(?!hero)\w+/)?.[0] }; return on; };
  function refocus() {
    const all = [...root.querySelectorAll('button, a, input')], at = spot?.card && root.querySelector('.' + spot.card);
    (all.find(e => keyOf(e) === spot?.key) || at?.querySelector('button') || root.querySelector('[data-f=go]') || all[0])?.focus({ preventScroll: true });
  }
  // 胶片条比屏幕宽时：当前那张滚到中间，右边还有就淡出
  function slide() {
    const e = root.querySelector('.gy-reel'), on = e?.querySelector('[aria-current]')?.closest('li');
    if (!e) return;
    const edge = () => { e.classList.toggle('more', e.scrollLeft + e.clientWidth < e.scrollWidth - 4); e.classList.toggle('back', e.scrollLeft > 4); };
    if (on) e.scrollLeft += on.getBoundingClientRect().left - e.getBoundingClientRect().left - (e.clientWidth - on.offsetWidth) / 2;
    e.addEventListener('scroll', edge, { passive: true });
    edge();
  }
  function draw() {
    if (!alive()) return;
    if (!train && !S.gate && D.next && dayAt('next') !== today()) D.next = s = undefined; // 过了零点还没读到新的：昨天的数不挂在今天名下
    sig = seal();
    const held = mark(), at = document.scrollingElement?.scrollTop || 0, d = D.next, full = d && !S.gate && known(), hurt = full && injury().acute, on = full && train && s;
    if (hurt || !train) pause = null;
    const acts = d && !S.gate ? [full && d.pairs.length > 0 && !S.fin && !halted() && list().length > 0 && button({ label: '补记', onClick: fillSheet }), button({ label: '跟教练说', onClick: coach.open })].filter(Boolean) : [];
    const old0 = staleText(), old = old0 && h('span', { class: 'gy-stale', role: 'status' }, h('span', { class: 'full' }, old0), h('span', { class: 'brief' }, staleText(true)));
    const wait = msg => card({ solid: true, className: 'gy-hero', state: 'loading', message: msg });
    let first;
    if (S.gate) first = gateHero();
    else if (d === undefined || (train && !s && d)) { first = wait(); first.querySelector('.k-load').prepend(h('p', null, '正在取今天的训练')); }
    else if (d === null) first = card({ solid: true, className: 'gy-hero', state: 'error', message: '今天的训练没读到，记过的组都还在', onRetry: () => (train ? enter() : reload()) });
    else if (!full) first = card({ solid: true, className: 'gy-hero', state: 'error', message: '今天练不练没读到，稍后会自己再读', onRetry: () => (train ? enter() : reload()) });
    else first = hurt ? acuteHero() : on ? (halted() ? restHero() : trainHero()) : S.fin ? doneHero() : !d.day || halted() || !list().length ? restHero() : idleHero();
    const main = on && halted() ? [first, bodyCard(), logCard()] : on ? [first, ...moveCards()] : [first, bodyCard(), weekCard(), ...lifeCards()];
    root.replaceChildren(topBar({ lead: foldButton(), title: '健身', note: `${md(today())} 星期${weekday(today())}`, status: old || null, actions: acts }), h('div', { class: 'gp' + (on ? ' training' : '') }, main), hatchDef());
    if (held) refocus();
    if (document.scrollingElement) document.scrollingElement.scrollTop = at;
    slide();
    awake();
  }

  // 叫停了、或今天没有动作：教练没连上的话里不带「照常能练」
  const calmer = t => (halted() || !list().length ? t.replace(/[，。](原计划照常能练|照原计划练)(?=。|$)/, '') : t);
  const coach = mountCoach({ D, N, stale, coached, halted, restToday, injury, when, dayOf, pop, box: () => box, alive, reload, call, post, write, putBack, painSheet, calmer, draw, MEDICAL, FEEL });
  const narrow = matchMedia('(max-width: 1000px)'), fit = () => { root.classList.toggle('scroll', narrow.matches); root.classList.toggle('fit', !narrow.matches); };
  narrow.addEventListener('change', fit);
  fit();
  let shownDay = today();
  const online = () => { more = true; for (const p of hurting.values()) if (p.bad && !oldHurt(p)) hurt(p); if (train) { if (reenter()) enter(); else retry(); } else flush().then(() => alive() && !train && (owing() || reload())); };
  const other = e => {
    if (e.key === HURT) { // 别的标签页里标了好了、或替这边存上了：这边那条也不要了
      const has = v => { try { return (JSON.parse(v) || []).map(p => p.region); } catch { return []; } }, now = has(e.newValue), cut = has(e.oldValue).filter(r => !now.includes(r) && hurting.delete(r));
      if (cut.length && alive()) reload(['next']);
    }
    if (e.key?.startsWith('workbench-train') && !train && alive() && !lined.size) reload(['next']); // 训练页在别的标签页里记了组
  };
  const hold = e => { if (box?.busy || box?.dirty()) e.preventDefault(); }; // 填了没存就刷新、关标签页：浏览器问一句
  addEventListener('beforeunload', hold);
  addEventListener('popstate', onBack);
  window.navigation?.addEventListener('navigate', onAway);
  addEventListener('online', online);
  addEventListener('storage', other);
  document.addEventListener('visibilitychange', awake);
  onLeave(() => {
    quit.abort();
    removeEventListener('beforeunload', hold);
    removeEventListener('popstate', onBack);
    window.navigation?.removeEventListener('navigate', onAway);
    removeEventListener('online', online);
    removeEventListener('storage', other);
    document.removeEventListener('visibilitychange', awake);
    narrow.removeEventListener('change', fit);
    coach.leave();
    const d = box;
    box = null;
    d?.close();
    d?.remove(); // close 事件晚一拍，换页时不留空弹层
    if (lock) { lock.then(l => l?.release()); lock = null; }
    if (train) { setLive(null); release(() => me === turn || !location.hash.startsWith('#/gym/train')); }
  });
  if (inBox()) history.replaceState({ ...history.state, gy: undefined }, ''); // 刷新或前进回来的，弹层已经不在了
  draw();
  const again = () => (train && reenter() ? enter() : S.gate || lined.size ? null : (!train && owing()) || reload()); // 正在存：存完自己会重读
  const listen = () => { live(['gym'], again); every(again, 60000); };
  if (train) await enter(false);
  else {
    listen(); // 不等五份都读完：有一份卡住时，后台推来的更新、每分钟那次重读都会漏
    await reload();
    owing();
    flush().then(() => alive() && !train && s && unsaved(s) && reload(['next']));
    if (alive() && /[?&]pesee\b/.test(location.hash) && D.body) { // 主页点「称重」来的：开一次，刷新不再开
      history.replaceState(history.state, '', location.hash.replace(/([?&])pesee\b[^&]*&?/, '$1').replace(/[?&]$/, ''));
      weighSheet();
    }
  }
  if (!alive()) return;
  if (train) listen();
  every(retry, 20000);
  every(tick, 500);
  every(awake, 5000);
  every(() => { // 页面开着过了零点：日期、哪天是今天都变了
    if (today() === shownDay) return;
    shownDay = today();
    if (S.fin && S.fin.s.day !== shownDay) S.fin = null;
    draw();
    if (!S.gate) reload();
  }, 15000);
}
