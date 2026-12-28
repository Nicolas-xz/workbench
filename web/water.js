// 喝水：每点一下一个号，先记在这台设备上再交，后端同一个号只记一次。没有准话就一直留着原来那个号，下次接着交，不会多记也不会丢。主页和健身页共用
import { newRid, postJson } from './ui.js';

const KEY = 'workbench-water', day = () => new Date().toLocaleDateString('sv');
let mem = null; // 本机存不下时只留在内存里
// 还没有准话的，按点的先后：{ id, dir：1 喝 / -1 撤, day：点的那天, bad：交过没回音 }
export function owed() {
  if (mem) return mem;
  try { return JSON.parse(localStorage.getItem(KEY)).filter(p => p?.id && p.day && p.dir); } catch { return []; }
}
function save(list) {
  mem = null;
  try { if (list.length) localStorage.setItem(KEY, JSON.stringify(list)); else localStorage.removeItem(KEY); } catch { mem = list; }
}
export const cups = n => (n > 2 ? ` ${n} 瓶` : `${n > 1 ? '两' : '一'}瓶`);
export const LATER = '没有回音，先留在这台设备上，连上会自己补存，不用再点';

const going = new Set(); // 点了、排着队还没交的：归点的那次自己交，补交旧欠的时候不碰，不然同一瓶说两遍
export function tap(dir, on = day()) { // on：撤前面某一瓶时，给那瓶点的那天
  const p = { id: newRid(), dir, day: on };
  going.add(p.id);
  save([...owed(), p]);
  return p;
}
// 交到 p 为止（没给就全交），前面欠着的先交，撤销才不会撤错。true = 记上了，字 = 没记上的原因，null = 没有准话，还留着
export async function send(p, { slow, made } = {}) { // slow：没回音、正要再问一次；made：顺带补上一下旧欠叫一声，p 自己不算
  const all = owed().filter(q => p || !going.has(q.id)), at = p ? all.findIndex(q => q.id === p.id) : all.length;
  going.delete(p?.id);
  for (const q of at < 0 ? [p] : all.slice(0, p ? at + 1 : at)) { // 清单里没有了：别的标签页替它交了，原号再问一次
    const ask = () => postJson(`/api/body/water${q.dir > 0 ? '' : '/undo'}`, { request_id: q.id, day: q.day }).catch(() => null);
    let r = null;
    const fresh = !q.bad && q.id === p?.id; // fresh：头一次交。没回音、5xx 都说不准存上没有（可能是中间断了），原号再问一次，还说不准就留着
    if (fresh && (r = await ask(), !r || r.status >= 500)) { r = null; slow?.(); }
    if (!r && (r = await ask())?.status >= 500) r = null;
    if (!r) { save(owed().map(x => (x.id === q.id || x.id === p?.id ? { ...x, bad: true } : x))); return null; }
    save(owed().filter(x => x.id !== q.id));
    if (q.id === p?.id) return r.ok || '没存上，再点一次';
    if (r.ok) made?.(q);
  }
  return true;
}
// 补上了哪几下，说成一句；没有就是空的
export function madeUp(got) {
  const n = dir => got.filter(q => q.dir === dir).length;
  return [n(1) && `补记了${cups(n(1))}水`, n(-1) && `补撤了${cups(n(-1))}水`, got.some(q => q.day !== day()) && '算在点的那天'].filter(Boolean).join('，');
}
// 把欠着的都交了，回补上几瓶那句话
export async function makeUp() {
  const got = [];
  await send(null, { made: q => got.push(q) });
  return madeUp(got);
}
