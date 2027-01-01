// 前沿雷达纯函数模块（无 DOM 依赖、无外部 import，首页与前沿页等共用）

export function escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const DOMAIN_SHORT = {
  ai_product: 'AI',
  creator: '自媒体',
  learning: '学习',
  pkm: '知识',
  workbench: '工程',
  ui_design: 'UI',
  quant: '量化',
  trending: '热门',
};

const DOMAIN_DEFAULT_NAME = {
  ai_product: 'AI 产品',
  creator: '自媒体短视频',
  learning: '学习方法',
  pkm: '知识管理',
  workbench: '个人工作台与工程',
  ui_design: 'UI 设计',
  quant: '量化交易',
  trending: '全网热门风向',
};

export const domainShort = d => {
  const name = typeof d?.name === 'string' ? d.name.trim() : '';
  if (Object.hasOwn(DOMAIN_SHORT, d?.id)) {
    if (name && name !== DOMAIN_DEFAULT_NAME[d.id]) return name;
    return DOMAIN_SHORT[d.id];
  }
  return name;
};

export const domainsOk = data => Array.isArray(data?.domains) && data.domains.every(d => Array.isArray(d?.items));

// 领域说明是后端拼好的一句话（src/workbench/radar.py 的 load_domain_sources 和 get_domains，用「；」连着），接口没有单独的字段，只能认字。
// 后端给配过来源的领域一定会补一句这次的状况，所以「没条目、只有配置那几句」才是真没配
export function sourceState(d) {
  const parts = String(d?.note || '').split('；').filter(Boolean);
  const github = parts.filter(t => t.startsWith('配置 radar_domains')), x = parts.filter(t => t.startsWith('X 账号文件')), none = parts.filter(t => t === '这个领域还没配来源');
  const now = parts.filter(t => ![...github, ...x, ...none].includes(t));
  const unset = !d?.items?.length && parts.length > 0 && !now.length;
  const short = ['GitHub', 'X'].map(n => (now.includes(`${n} 这次没抓全，用上次的补了`) ? [`${n} 这次没抓全`] : [])); // 只在那边一条都没有时才写出来
  const xLost = x.filter(t => !t.includes('非法账号名')); // 只跳过几个写错的名字，X 这边照样在抓
  return {
    unset,
    trouble: parts.length > now.length || (!d?.items?.length && short.flat().length > 0),
    failed: now.some(t => t.startsWith('抓取失败')),
    never: now.includes('还没抓过'),
    why: { github: [...github, ...short[0]].join('；') || (unset ? none[0] || 'GitHub 还没配来源' : ''), x: [...(unset ? x : xLost), ...short[1]].join('；') || (unset ? none[0] || 'X 还没配来源' : '') },
  };
}

export const daysOk = data => Array.isArray(data?.days) && typeof data?.today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.today);

export const safeUrl = u => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : '');

// 后端路由是 /api/radar/items/{item_id:path}，id 里的 / 原样拼，不做 encodeURIComponent
export const itemUrl = id => `/api/radar/items/${String(id)}`;
export const itemStateUrl = id => `${itemUrl(id)}/state`;

export function radarHash({ day = null, d = null } = {}) {
  const q = [day && `day=${encodeURIComponent(day)}`, d && `d=${encodeURIComponent(d)}`].filter(Boolean).join('&');
  return q ? `#/radar?${q}` : '#/radar';
}

export const byScore = (a, b) => (b?.score ?? -1) - (a?.score ?? -1);

// 接口的 top 只有 {domain, id}，到领域里把那一条找出来；对不上就用热度最高的一条（同分取靠前的）
export function findTop(data) {
  const all = (data?.domains || []).flatMap(domain => domain.items.map(item => ({ domain, item })));
  const heat = x => x.item.score ?? -1;
  return all.find(x => x.domain.id === data.top?.domain && x.item.id === data.top.id)
    || all.reduce((best, x) => (best && heat(best) >= heat(x) ? best : x), null);
}

const flat = s => s.replace(/\s+/g, ' ').trim();

// 卡片主文案和副标题（首页前沿卡用）：中文一句话当主文案、desc 当副标题；
// 还没有中文时主文案用原标题，X 帖标题就是正文开头时不重复写两遍。
export function itemCopy(item) {
  const text = v => (typeof v === 'string' ? v.trim() : '');
  const zh = text(item?.one_liner);
  const desc = text(item?.desc);
  if (zh) return { primary: zh, subtitle: desc === zh ? '' : desc, missingZh: false };
  const title = text(item?.title);
  if (!title) return { primary: desc, subtitle: '', missingZh: true };
  const bare = title.replace(/(…|\.{3})$/, '');
  const repeated = item?.source === 'x' && flat(desc).startsWith(flat(bare));
  const cut = repeated && bare === title && flat(desc).length > flat(title).length;
  return { primary: cut ? `${title}…` : title, subtitle: repeated ? '' : desc, missingZh: true };
}

// 太长就断在最后一个标点上，不截半句
export function brief(t, n) {
  const s = (t || '').replace(/\s+/g, ' ').trim();
  if (s.length < n) return s;
  const cut = s.slice(0, n);
  const at = Math.max(...'。！？，、；： '.split('').map(c => cut.lastIndexOf(c)));
  return cut.slice(0, at > n * 0.4 ? at : n).replace(/[，。、；：,.;:\s]+$/, '');
}

export function nameOf(o) {
  if (!o) return '';
  if (o.source === 'x') return o.handle ? `@${String(o.handle).replace(/^@+/, '')}` : o.author_name || 'X';
  return (typeof o.title === 'string' && o.title.trim()) || String(o.id || '').replace(/^gh:|@\d+$/g, '');
}

export const hasZh = s => /[\u4e00-\u9fff]/.test(String(s || ''));

// 真接口的 title 是仓库名或帖子开头 80 字，中文短句在 one_liner；没中文且标题和来源名相同时用简介顶上
export function titleOf(o) {
  const zh = typeof o?.one_liner === 'string' ? o.one_liner.trim() : '';
  if (zh) return zh;
  const t = typeof o?.title === 'string' ? o.title.trim() : '';
  const d = brief(o?.desc, 80);
  if (t && t === nameOf(o) && d) return d;
  if (t) return t.length >= 80 ? brief(t, 80) : t;
  return d || nameOf(o);
}

export function initial(o) {
  const raw = o?.source === 'x' ? o.author_name || o.handle : String(o?.id || o?.title || '').split('/').at(-1);
  const ch = [...String(raw || '·').replace(/^@+/, '').trim()][0] || '·';
  return ch.toUpperCase();
}

const BIG_COVER_KINDS = new Set(['readme', 'social', 'tweet_media']);

function isLocalMediaUrl(u) {
  if (typeof u !== 'string' || !u.startsWith('/api/radar/media/')) return false;
  const rest = u.slice('/api/radar/media/'.length);
  return !!rest && !rest.includes('..') && !/[\s\\<>'"]/.test(rest);
}

// 只认真正的大图封面（readme / social / tweet_media），不把 cover_kind === 'avatar' 当大横图
export function coverOf(item) {
  return BIG_COVER_KINDS.has(item?.cover_kind) && isLocalMediaUrl(item?.cover_url) ? item.cover_url : '';
}

// 头像只认同源 /api/radar/media/ 缓存地址（禁止外链与 javascript:），无可用头像时前端退回首字母块
export function usableAvatar(item) {
  if (!item) return '';
  if (isLocalMediaUrl(item.avatar_url)) return item.avatar_url;
  if (item.cover_kind === 'avatar' && isLocalMediaUrl(item.cover_url)) return item.cover_url;
  return '';
}

const fillsBox = (ratio, { vw, w, h }) => vw < 1181 && Math.min((ratio * h) / w, w / (ratio * h)) >= 0.85;

// 首页前沿卡用：判断封面怎么放
export function coverLayout(item, { thumb = false, box = null } = {}) {
  const url = coverOf(item);
  const av = usableAvatar(item);
  if (thumb) {
    if (av) return { fit: 'side', url: av, avatar: true, w: null, h: null };
    if (url) return { fit: 'fill', url, avatar: false, w: item.cover_w ?? null, h: item.cover_h ?? null };
    return { fit: 'none', url: '', avatar: false, w: null, h: null };
  }
  if (!url) return av ? { fit: 'side', url: av, avatar: true, w: null, h: null } : { fit: 'none', url: '', avatar: false, w: null, h: null };
  const w = Number(item.cover_w) || null;
  const h = Number(item.cover_h) || null;
  if (!w || !h) return { fit: 'wide', url, avatar: false, w: null, h: null };
  const ratio = w / h;
  if (ratio > 3.2) return { fit: 'wide', url, avatar: false, w, h };
  if (ratio < 1.3) return { fit: 'side', url, avatar: false, w, h };
  if (box && !fillsBox(ratio, box)) return { fit: 'side', url, avatar: false, w, h };
  return { fit: 'fill', url, avatar: false, w, h };
}

const pad2 = n => String(n).padStart(2, '0');

export function dayBefore(day, n) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

export const weekday = day => '日一二三四五六'[new Date(`${day}T00:00:00Z`).getUTCDay()];

export const daysApart = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 864e5);

// 跨年的日期带年份（如 2027年1月5日），同年写 M月D日
export function monthDay(day, today = '') {
  if (!day) return '';
  const y = day.slice(0, 4);
  const m = Number(day.slice(5, 7));
  const d = Number(day.slice(8, 10));
  return `${today && y !== today.slice(0, 4) ? `${Number(y)}年` : ''}${m}月${d}日`;
}

export function dayText(day, today) {
  if (!day || day === today) return '今天';
  if (today && day === dayBefore(today, 1)) return '昨天';
  return monthDay(day, today);
}

export const clockOf = at => String(at || '').slice(11, 16).replace(/^0/, '');

export function localWall(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

// 时间字符串换成毫秒；2 月 30 日这类无效日期换回去对不上，直接返回 NaN
function timeOf(at) {
  const [, wall, zone] = (typeof at === 'string' && at.match(/^(\d{4}-\d\d-\d\dT\d\d:\d\d)(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)?$/)) || [];
  if (!wall || !new Date(`${wall}Z`).toJSON()?.startsWith(wall)) return NaN;
  return zone ? Date.parse(at) : new Date(wall).getTime();
}

// 下次几点抓：还没到才有字，比到分钟；按本机时区显示，跨年带年份
export function nextText(at, now = Date.now()) {
  const ms = timeOf(at);
  if (!(Math.floor(ms / 6e4) > Math.floor(now / 6e4))) return '';
  const then = localWall(ms);
  const day = then.slice(0, 10);
  const today = localWall(now).slice(0, 10);
  return `下次抓：${daysApart(day, today) === 1 ? '明天' : dayText(day, today)} ${clockOf(then)}`;
}

export const postedAt = o => (typeof o?.posted_at === 'string' ? o.posted_at.replace(/^\d{4}-(\d\d-\d\d)T(\d\d:\d\d).*$/, '$1 $2') : '');

export function rankText(o) {
  if (!(o?.rank > 0)) return '';
  return [
    `第 ${o.rank} 名`,
    !o.is_new && o.rank_prev && o.rank_prev !== o.rank
      && (o.rank_prev > o.rank ? `升 ${o.rank_prev - o.rank} 名` : `降 ${o.rank - o.rank_prev} 名`),
  ].filter(Boolean).join('，');
}

export const extras = o => [o?.lang, ...(o?.tags || [])].filter(Boolean);

export const cleanStepTitle = t => String(t || '').replace(/^\d+\.\s*/, '');
