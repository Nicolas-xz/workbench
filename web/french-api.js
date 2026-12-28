// 法语页专用：接口、法语标点、逐词比对、朗读和听写的薄包装。识别和朗读引擎在共用的 french-voice.js，这里不改它。
import { getJson, postJson, shown } from './ui.js';
import { compareFrench as compare } from './french-voice.js';

const THIN = '\u202F', MARK = '\uE000';

// 法语标点：! ? : ; 前和 « » 内侧用窄不换行空格，标点不单独折到下一行
export const formatFrench = text => String(text || '')
  .replace(/«[\s\u00A0\u202F]*/g, `«${THIN}`)
  .replace(/[\s\u00A0\u202F]*»/g, `${THIN}»`)
  .replace(/[\s\u00A0\u202F]+([!?;:])/g, `${THIN}$1`);

// 共用比对按空格切词，会把单独的「?」丢掉：先换成占位符粘在前一个词上，比完换回窄空格
export function compareFrench(said, expected) {
  const glue = t => String(t || '').replace(/\s+([?!;:]+)/g, `${MARK}$1`);
  const back = t => ({ ...t, text: t.text.replaceAll(MARK, THIN) });
  const r = compare(glue(said), glue(expected));
  return { ...r, target: r.target.map(back), said: r.said.map(back) };
}

const AI = 90000; // AI 要想一会儿；15 秒就放弃的话，后端其实答上来了也看不到
async function post(url, body, { ms = 15000, keepalive = false } = {}) {
  const path = '/api/french/' + url;
  let r;
  try {
    r = keepalive // 关页面、切走也送得到
      ? await fetch(path, { method: 'POST', keepalive, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) })
      : await postJson(path, body, 'POST', ms);
  } catch (e) {
    throw new Error(e?.name === 'TimeoutError' ? '等太久没回音' : '没连上');
  }
  const out = await r.json().catch(() => null);
  if (r.ok) return out || {};
  throw Object.assign(new Error(typeof out?.detail === 'string' ? out.detail : r.status === 422 ? '内容太长或是空的' : '服务器出错了'), { status: r.status });
}

// 笔记里抄来的字可能带 [[名字|别名]]：显示只留名字；id 要原样交回去，不动
const plain = x => typeof x === 'string' ? shown(x) : Array.isArray(x) ? x.map(plain)
  : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === 'id' ? v : plain(v)])) : x;

export const api = {
  getToday: async () => plain(await getJson('/api/french/today')),
  getPacks: async () => plain(await getJson('/api/french/packs')),
  postCardGrade: b => post('grade', b, { keepalive: true }),
  postCardSwap: b => post('swap', b, { keepalive: true }),
  postReactionDone: b => post('reaction/done', b, { keepalive: true }),
  postChunk: b => post('chunk', b),
  postReactionCoach: b => post('reaction/coach', b, { ms: AI }),
  postChatTurn: b => post('chat/turn', b, { ms: AI }),
  postChatRecap: b => post('chat/recap', b, { ms: AI }),
  postNewScenario: b => post('chat/new-scenario', b, { ms: AI }),
  postIsland: b => post('island', b, { ms: AI }),
  postSpeak: b => post('speak', b, { ms: AI }),
};

export const canDictate = () => !!(window.SpeechRecognition || window.webkitSpeechRecognition);
