import { postJson } from './ui.js';
import { allSets, sync, unsaved } from './gym-logic.js';

// 训练记在本机的那几份，和往后端存的先后（健身页、训练页共用；从 pages/train.js 搬来，逻辑没改）
// 记了一半的存在 localStorage，切页、刷新、关掉再开都还在；过了零点还没存上的挪到 OLD，存回它自己那天；保存成功才清
const KEY = 'workbench-train', OLD = KEY + '-old'; // 今天的一份；前几天没存上的几份
export const today = () => new Date().toLocaleDateString('sv');
const read = k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
export const olds = () => read(OLD) || [];
const is = (a, b) => !!a && a.day === b.day && a.kind === b.kind;
export const load = () => { const s = read(KEY); return s?.day === today() ? s : null; };
const shelve = (s, xs = olds().filter(o => !is(o, s))) => localStorage.setItem(OLD, JSON.stringify([...xs, s]));
// 过了零点：KEY 里还是前几天的，没存上的先挪进 OLD 再空出来；挪不进去会抛错，KEY 就不动
function aside(but) {
  const k = read(KEY);
  if (!k || k.day === today()) return;
  if (k.kind && !(but && is(k, but)) && unsaved(k)) shelve(k);
  localStorage.removeItem(KEY);
}
export const keep = s => {
  try {
    if (s.day !== today()) { shelve(s); aside(s); } else { aside(); localStorage.setItem(KEY, JSON.stringify(s)); }
  } catch (e) { /* 存不了就只在这一页里记 */ }
};
// 只在后端说存好了以后调
export function drop(s) {
  try {
    if (is(read(KEY), s)) localStorage.removeItem(KEY);
    const xs = olds().filter(o => !is(o, s));
    if (xs.length) localStorage.setItem(OLD, JSON.stringify(xs)); else localStorage.removeItem(OLD);
  } catch (e) { /* 没存过 */ }
}
// 交给后端；成了返回 ''，没成返回要给他看的原因；heard：后端有回音就叫一声
export async function put(url, body, heard) {
  try {
    const r = await postJson(url, body);
    heard?.();
    if (r.ok) return '';
    if (r.status === 409) return 'stale';
    const m = (await r.json().catch(() => ({}))).detail;
    if (typeof m === 'string') return m;
  } catch (e) {
    if (e.name === 'TimeoutError') return '保存没有回音，可能已经存上了。先刷新页面看看，再决定要不要重存';
  }
  return '没保存成功，请稍后再试';
}
async function one(s, opt) {
  const why = await sync(s, {
    get: async () => { const r = await fetch('/api/gym/day?day=' + s.day, { signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error(r.status); return r.json(); },
    put,
    save: () => { if ([read(KEY), ...olds()].some(o => is(o, s))) keep(s); }, // 等的时候换了一天、已经清掉了：不写回去
  }, opt);
  if (!why && s.day !== today() && !unsaved(s)) drop(s);
  return why;
}
// 存组：一次一份排着来，不然两次「先读再交」会互相盖掉
let line = Promise.resolve();
export const settled = () => line.catch(() => {}); // 上次离开时还在存的那份
const queue = fn => (line = line.catch(() => {}).then(fn));
export const store = (s, opt) => queue(() => one(s, opt));
let live = null; // 训练页开着的那份，由那一页自己存；同一份存两次会变成两倍的组
export const setLive = s => { live = s; };
// 训练页只在一个标签页里开：两边都开，同一组会各交一次变成两份。拿着 KEY 这把锁的那页管本机没存上的几份，别的页不碰。
// 锁归整个标签页，重画、离开再进来都还是自己的；关掉、崩掉浏览器会放开。手机走 http 时没有 locks，那里只开一页
let mine = null, free = null, gone = null; // 拿到没有（promise）、放开它、上一次要的锁了结了没有
const grab = opt => new Promise((ok, no) => {
  gone = navigator.locks.request(KEY, opt, k => { ok(!!k); return k && new Promise(r => { free = r; }); }).catch(no);
});
export async function claim() {
  const ok = await (mine ||= navigator.locks ? Promise.resolve(gone).then(() => grab({ ifAvailable: true })).catch(() => true) : Promise.resolve(true));
  if (!ok) mine = null;
  return ok;
}
// 离开训练页：还在存的存完、还在要的锁到手，再放；这时又进来了（left 说不）就不放
export async function release(left) {
  await line.catch(() => {});
  await mine;
  if (left() && free) { free(); mine = free = null; }
}
// 等别的标签页放开；放弃等就 abort
export const waitClaim = signal => grab({ signal }).then(() => { mine = Promise.resolve(true); });
export async function elsewhere() {
  if (!navigator.locks || mine) return false;
  await gone; // 自己刚放的那把
  return (await navigator.locks.query()).held.some(k => k.name === KEY);
}
// 几个标签页也只能有一个在补存
const alone = fn => (navigator.locks ? navigator.locks.request(OLD, fn) : fn());
// 前几天没存上的，一份一份存回它自己那天；返回第一份没存上的 { s, why }，都存上了返回 null
async function olders() {
  try { aside(); } catch (e) { /* 挪不动就留在 KEY 里 */ }
  let bad = null;
  for (const s of olds()) {
    const why = is(live, s) ? '' : await one(s);
    if (why) bad ||= { s, why };
  }
  return bad;
}
export const late = () => queue(() => alone(olders));
// 健身页打开、连上网时在后面补：前几天的，加上今天离开训练页时还没存上的（别的标签页正开着训练页就让它自己存）
export async function flush() {
  try {
    await queue(() => alone(async () => {
      if (await elsewhere()) return;
      await olders();
      const s = load();
      if (!live && s?.kind && unsaved(s)) await one(s);
    }));
  } catch (e) { /* 本机那份还在，下次再补 */ }
}
// 健身页的列表跟着训练页选的那一天走
export const pickedKind = () => load()?.pick || null;
// 没排也想练：选一天，就今天练（健身页、训练页同一个做法）
// 训练页今天已经记了组：健身页别让人换一天（pickDay 会清掉记了一半的组）
export const started = () => { const s = load(); return !!s?.kind && (allSets(s.sets).length > 0 || unsaved(s)); };
export const pickDay = kind => keep({ day: today(), kind: null, pick: kind, pair: 0, turn: 'a', sets: {} });
