import { afterSheet, closeSheet, pushSheet, registerDialog, replaceSheet, watchSheet } from '../sheet-history.js';
// 前沿：扫一眼就有一条想点的，点开在正中间读完整。
// 总览 = 封面 + 每天几条 + 七个领域各一张卡；点领域进列表；讲解层开在正中。
// 主页也借讲解层用：reader(root, alive, { data, changed })，用法见 web/pages/today.js
import { radarUnset, radarNever } from '../empty-copy.js';
import { every, foldButton, live, onLeave } from '../app.js';
import { fetchTo, lsGet, lsSet, svgEl } from '../ui.js';
import {
  h, num, signed, icon, button, iconButton, tag, topBar, toggle,
  cells, sparkline, emptyState, errorState, loadingState, toast, hideTip,
} from '../kit.js';
import { paint as drawMath, render as renderMd } from '../notemd.js';
import {
  brief, byScore, cleanStepTitle, clockOf, coverOf, dayBefore, daysApart, daysOk,
  dayText, domainsOk, domainShort, extras, hasZh, initial, itemStateUrl, itemUrl,
  localWall, monthDay, nameOf, nextText, postedAt, radarHash, rankText,
  safeUrl, sourceState, titleOf, usableAvatar, weekday,
} from '../radar.js';

const SECTIONS = {
  basics: '先懂几个词',
  pain: '它解决什么麻烦',
  how: '怎么做到的',
  example: '举个例子',
  why_now: '为什么是现在',
  vs: '和别的比',
  value: '对你有什么用',
};
const cls = (...a) => a.filter(Boolean).join(' ');
const div = (c, ...kids) => h('div', { class: c }, ...kids);
const sp = (c, ...kids) => h('span', { class: c }, ...kids);
const noZh = o => !(typeof o?.one_liner === 'string' && o.one_liner.trim());
const zhBadge = () => sp('zh-miss', '中文待补');
const plainClick = e => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
const domainOfList = (domains, o) => domains?.find(d => d.items.includes(o));
const hasPrevIn = (domains, o) => {
  const d = domainOfList(domains, o);
  return !d || d.items.filter(x => x.source === o.source).some(x => x.rank_prev != null);
};
const dupDesc = (desc, headline) => !!(desc && (desc === headline || desc.startsWith(headline) || headline.startsWith(desc)));

// 复用真站唯一一份 web/notemd.js：抓来的字一律按纯文本，禁用 wikilink，只放行 http(s) 链接。
// 适配讲解层排版：正文内 h1–h3 降级为 h4，保留 .nt-math / .nt-math.blk 公式样式，代码块和块公式支持键盘滚。
function adaptMdNode(node) {
  if (!node || node.nodeType !== 1) return node;
  if (/^H[1-3]$/.test(node.tagName)) {
    const h4 = document.createElement('h4');
    h4.append(...node.childNodes);
    node = h4;
  }
  if (node.tagName === 'PRE' || node.matches?.('.nt-math.blk')) node.setAttribute('tabindex', '0');
  for (const pre of node.querySelectorAll('pre, .nt-math.blk')) pre.setAttribute('tabindex', '0');
  for (const a of node.querySelectorAll('a')) {
    if (!safeUrl(a.getAttribute('href'))) a.replaceWith(document.createTextNode(a.textContent || ''));
    else { a.target = '_blank'; a.rel = 'noreferrer'; }
  }
  return node;
}
const mdBlocks = text => renderMd(String(text || ''), { wiki: false }).map(adaptMdNode);
function mdInline(text) {
  const nodes = mdBlocks(text);
  return nodes.length === 1 && nodes[0].tagName === 'P' ? [...nodes[0].childNodes] : nodes;
}

// 中文标题只在词和词之间换行，不把双字词拆成两行
const seg = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('zh', { granularity: 'word' }) : null;
const phrase = t => {
  const s = String(t || '');
  if (!seg || !s) return [s];
  const out = [];
  for (const { segment: w, isWordLike } of seg.segment(s)) {
    if (isWordLike && out.length && !/[「（《]$/.test(out.at(-1))) out.push(w);
    else out.push((out.pop() || '') + w);
  }
  return out.flatMap((w, i) => (i ? [h('wbr'), w] : [w]));
};

// 真接口请求：断网和英文错误一律转成中文，不把浏览器/程序英文原话露给页面
async function readJson(url, opts, fallback) {
  let res, body = null;
  const broke = e => new Error(`${fallback}：${e?.name === 'TimeoutError' ? '等太久没回话' : '网络连接失败'}`);
  try { res = await fetchTo(url, { cache: 'no-store', ms: 30000, ...opts }); } catch (e) { throw broke(e); }
  try { body = await res.json(); } catch (e) { if (e?.name === 'TimeoutError') throw broke(e); }
  if (!res.ok) {
    const detail = typeof body?.detail === 'string' && hasZh(body.detail) ? body.detail.trim() : '';
    throw Object.assign(new Error(detail || `${fallback}（HTTP ${res.status}）`), { status: res.status });
  }
  return body;
}

const WAIT = 15000; // 单条的读和写最多等这么久，不然讲解层会一直停在「正在读」
const realApi = {
  async domains(day, fallback = '前沿没读到') {
    const d = await readJson(day ? `/api/radar/domains?day=${encodeURIComponent(day)}` : '/api/radar/domains', {}, fallback);
    if (!domainsOk(d)) throw new Error(fallback);
    return d;
  },
  async days() {
    const d = await readJson('/api/radar/days', {}, '日期没读到');
    if (!daysOk(d)) throw new Error('日期没读到');
    return d;
  },
  async item(id) {
    try {
      const x = await readJson(itemUrl(id), { ms: WAIT }, '这条没读到');
      if (!x?.id) throw new Error('这条没读到');
      return x;
    } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
  },
  patch: (id, change) => readJson(itemStateUrl(id), { method: 'POST', body: change, ms: WAIT }, '没存上'),
};

// 图四边的颜色、左边沿的颜色、左边和底下空着多少：封面拿左边沿当底色，渐变只盖空着的那一段
const edges = new Map();
function edgeOf(img) {
  if (!img.naturalWidth || !img.naturalHeight) return null;
  if (edges.has(img.src)) return edges.get(img.src);
  const W = 640, H = Math.max(1, Math.round((W * img.naturalHeight) / img.naturalWidth));
  const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  c.canvas.width = W;
  c.canvas.height = H;
  c.drawImage(img, 0, 0, W, H);
  const px = c.getImageData(0, 0, W, H).data, at = (x, y) => (y * W + x) * 4;
  const all = [], left = [];
  for (let y = 0; y < H; y += 8) { left.push(at(0, y)); all.push(at(0, y), at(W - 1, y)); }
  for (let x = 0; x < W; x += 8) all.push(at(x, 0), at(x, H - 1));
  const mean = ps => [0, 1, 2, 3].map(k => ps.reduce((n, p) => n + px[p + k], 0) / ps.length);
  const m = mean(all), l = mean(left), css = p => `rgb(${p.slice(0, 3).map(Math.round).join(' ')})`;
  const busy = (n, spot) => {
    let k = 0;
    for (let i = 0; i < n; i++) {
      const p = spot(i), q = p + 8;
      if (Math.max(Math.abs(px[p] - px[q]), Math.abs(px[p + 1] - px[q + 1]), Math.abs(px[p + 2] - px[q + 2])) > 20) k++;
    }
    return k > 2;
  };
  let quiet = 0, still = 0;
  while (quiet < W / 3 && !busy(H, y => at(quiet, y))) quiet++;
  while (still < H / 3 && !busy(W - 2, x => at(x, H - 1 - still))) still++;
  const out = {
    ar: img.naturalWidth / img.naturalHeight,
    clear: m[3] < 200,
    color: css(m),
    left: css(l),
    light: (l[0] * 0.3 + l[1] * 0.59 + l[2] * 0.11) > 120,
    quiet: quiet / W,
    still: still / H,
  };
  edges.set(img.src, out);
  return out;
}

function dress(box) {
  const pic = box.querySelector('img'), m = pic && edges.get(pic.src), lead = box.closest('.lead');
  if (!m) return;
  for (const el of [box, lead]) el?.style.setProperty('--ar', m.ar);
  if (!m.clear) (lead || box).style.setProperty('--edge', lead ? m.left : m.color);
  box.closest('.item')?.classList.toggle('tall', m.ar < 1.7);
  box.closest('.band')?.classList.toggle('compact', m.ar < 1.3);
  lead?.style.setProperty('--quiet', m.quiet);
  lead?.style.setProperty('--still', m.still);
  lead?.classList.toggle('framed', !m.clear && !box.matches('.face') && (m.light || m.quiet < 0.02));
}

// 一周涨势画成大图：没有封面时它就是封面
function growth(values, today) {
  const most = Math.max(...values), hi = Math.max(1, most), lo = Math.min(0, ...values);
  const pt = values.map((v, i) => [(i / (values.length - 1)) * 100, 96 - ((v - lo) / (hi - lo)) * 88]);
  const d = pt.map(([x, y], i) => {
    if (!i) return `M${x} ${y}`;
    const [px, py] = pt[i - 1], m = (px + x) / 2;
    return `C${m} ${py} ${m} ${y} ${x} ${y}`;
  }).join('');
  const svg = svgEl('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
    pt.slice(1, -1).map(([x, y]) => svgEl('path', { class: 'rule', d: `M${x} ${y}V100` })),
    svgEl('path', { class: 'area', d: `${d}V100H0Z` }),
    svgEl('path', { class: 'line', d }));
  return sp('plot', svg,
    h('small', null, most > 0 ? `每天涨的星，最多一天 +${num(most)}` : '这几天没有涨星'),
    h('small', null, values.length === 7 ? '6 天前' : '最早'),
    h('small', null, today ? '今天' : '当天'));
}

const letter = o => h('span', { class: 'letter', 'aria-hidden': 'true' }, initial(o));
const face = o => {
  const av = usableAvatar(o);
  return av ? h('img', { src: av, alt: '', onerror: e => e.target.replaceWith(letter(o)) }) : letter(o);
};
const from = o => sp(`from ${o.source}`, h('i', { 'aria-hidden': 'true' }, icon(o.source)), o.source === 'x' && face(o), h('span', null, nameOf(o)));
// 图坏了退一格：大图封面 → 头像 → 都没有
const withoutMedia = o => (coverOf(o) ? { ...o, cover_url: null, cover_kind: 'none' } : { ...o, cover_url: null, cover_kind: 'none', avatar_url: null });

const mini = o => {
  const cov = coverOf(o), av = usableAvatar(o), src = cov || av;
  const box = sp(cls('mini', !cov && 'face', o.source),
    src ? h('img', { src, alt: '', loading: 'lazy', decoding: 'async', onerror: () => box.replaceWith(mini(withoutMedia(o))) }) : letter(o),
    sp(`from ${o.source}`, h('i', null, icon(o.source))));
  return box;
};

const heat = (o, full, today = true) => {
  const m = o.metric;
  if (m?.value == null) return null;
  if (m.kind === 'likes') return sp('heat', h('span', null, `${num(m.value)} 赞`));
  return sp('heat',
    h('span', null, `${full ? (m.kind === 'stars_today' ? (today ? '今天 ' : '当天 ') : '本周 ') : ''}${m.estimated ? '约 ' : ''}${signed(m.value)} 星`),
    o.spark?.length > 1 && sparkline(o.spark),
    full && m.total != null && h('span', null, `共 ${num(m.total)} 星`));
};

const marks = o => [
  o.is_read && tag({ text: '看过', icon: 'check' }),
  o.saved_to_topic && tag({ text: '已收进选题库', icon: 'inbox', tone: 'accent' }),
  o.queued_for_deep_dive && tag({ text: '排队深拆', icon: 'learn', tone: 'accent' }),
].filter(Boolean);

function art(o, today = true, fail) {
  const cov = coverOf(o), av = usableAvatar(o), src = cov || av;
  if (!src) {
    return sp('art none', o.spark?.length > 1 ? growth(o.spark, today) : [
      icon(o.source),
      o.source === 'github' && h('small', null, o.spark?.length ? '涨势才记了一天，还画不成曲线' : '还没有涨势记录'),
    ]);
  }
  const box = sp(cls('art', !cov && 'face'));
  box.append(h('img', {
    src, alt: '', decoding: 'async',
    onload: e => { edgeOf(e.target); dress(box); },
    onerror: fail || (() => {
      if (cov) box.closest('.lead')?.classList.add('bare');
      box.replaceWith(art(withoutMedia(o), today));
    }),
  }));
  return box;
}

// 手动改回没看的：这次浏览里自动标看过时跳过它们，手动再标看过就清掉
const KEPT = 'radarKeptUnread';
const kept = () => {
  const v = lsGet(KEPT, [], 'session');
  return new Set(Array.isArray(v) ? v : []);
};
const keep = (id, on) => {
  const ids = kept();
  ids[on ? 'add' : 'delete'](id);
  lsSet(KEPT, [...ids], 'session');
};

// 保留 app.js 在 history.state 里记的序号 i，避免被 route() 当成新记录覆盖掉 radar 字段
const keepState = (extra = {}) => ({ ...(history.state || {}), i: history.state?.i ?? 1, ...extra });

// 后退是异步的：没退完之前又点了，先记着，退完再做，不然历史会错一格
function backing() {
  let going = false, next = null;
  return {
    back() { going = true; history.back(); },
    get going() { return going; },
    soon(fn) { if (going) next = fn; else fn(); },
    done() { going = false; const f = next; next = null; return f; },
  };
}

// 跨同页 hashchange（如进领域 / 切日期）保留只看没看开关与后退队列；离开 #/radar 时清掉
const pageNav = backing();
let savedOnly = false, savedWeekBack = 0;

// ===== 讲解层：屏幕正中。前沿页和主页共用 =====
function readerLayer(host, { api, alive, find, list, where, hasPrev = () => true, only = () => false, today = () => true, under = () => '', turn, leave, changed }) {
  // 写什么只看三样：列表里那条、手里读到的（full：ok / gone / bad）、这会儿在不在读（asking）
  const full = new Map(), busy = new Set(), asking = new Set();
  let dialog = null, now = null, say, shut, timer, deepBox, linkBox, deepKey, barKey, bodyKey, seen = null, saves = 0, was = null;
  const item = id => find(id) || full.get(id)?.item || (asking.has(id) && seen?.id === id ? seen : undefined);
  const state = id => {
    const got = full.get(id);
    return asking.has(id) && (!got?.state || (got.none && item(id))) ? 'wait' : got?.state || 'bad';
  };
  const q = s => dialog.querySelector(s);
  const refocus = act => ((act && q(`[data-act="${act}"]:not(:disabled)`)) || q('.read')).focus({ preventScroll: true });
  const named = (b, act) => { b.dataset.act = act; return b; };

  const here = () => (dialog ? 'open' : under());
  const onClick = e => {
    if (!alive()) return document.removeEventListener('click', onClick, true);
    if (e.detail > 1 && was !== null && was !== here()) { e.preventDefault(); e.stopPropagation(); } else was = here();
  };
  const onKey = e => {
    if (!alive()) return document.removeEventListener('keydown', onKey, true);
    if (e.repeat && (e.key === 'Enter' || e.key === ' ') && host.contains(e.target) && e.target.closest('button, a')) e.preventDefault();
  };
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKey, true);

  function tell(text, retry) {
    clearTimeout(timer);
    if (!dialog) return retry && toast(text, { bad: true });
    const had = say.contains(document.activeElement);
    say.classList.toggle('bad', !!retry);
    say.replaceChildren(...[text && h('span', null, text), retry && button({ label: '再存一次', small: true, onClick: retry })].filter(Boolean));
    if (had) (say.querySelector('button') || q('.read')).focus({ preventScroll: true });
    if (text && !retry) timer = setTimeout(() => say.replaceChildren(), 4000);
  }

  async function save(o, change, said) {
    const [key] = Object.keys(change), lock = o.id + key, wasKept = kept().has(o.id);
    if (busy.has(lock)) return;
    busy.add(lock); saves++;
    if (key === 'is_read') keep(o.id, !change.is_read);
    try {
      const r = await api.patch(o.id, change);
      for (const x of new Set([o, item(o.id), full.get(o.id)?.item])) if (x) x[key] = r?.[key] ?? change[key];
    } catch (e) {
      if (key === 'is_read') keep(o.id, wasKept);
      busy.delete(lock); saves++;
      if (alive()) {
        changed();
        const reason = hasZh(e?.message) ? e.message.replace(/^没存上[：:]?/, '').trim() : '网络连接失败';
        tell(`${now && now !== o.id ? '刚才那条没存上' : '没存上'}${reason ? `：${brief(reason, 40)}` : ''}`, () => save(o, change, said));
      }
      return;
    }
    busy.delete(lock); saves++;
    if (!alive()) return;
    changed();
    if (!dialog) return;
    if (now === o.id) { redraw(); tell(said); } else if (say.matches('.bad')) tell('');
  }

  async function load(id) {
    try { const x = await api.item(id); return x ? { state: 'ok', item: x } : { state: 'gone' }; }
    catch (e) { return { state: 'bad', msg: hasZh(e?.message) ? e.message : '这条没读到：网络连接失败' }; }
  }

  // 打开、点「再试一次」、后台刷新都走这里，同一条同时只有一份在读。fresh：人等着看，上次的结论先收掉
  async function ask(id, fresh) {
    if (fresh) full.set(id, { item: full.get(id)?.item });
    if (asking.has(id)) return;
    asking.add(id);
    const before = saves;
    let got, had;
    for (let left = 2; left--;) {
      had = !!item(id)?.has_deep_dive;
      got = await load(id);
      if (had || got.state !== 'ok' || got.item.deep_dive || !find(id)?.has_deep_dive) break;
    }
    const mine = item(id), old = full.get(id);
    asking.delete(id);
    if (got.item && mine && saves !== before) for (const k of ['is_read', 'saved_to_topic', 'queued_for_deep_dive']) got.item[k] = mine[k];
    got.none = !had && !got.item?.has_deep_dive;
    if (got.state === 'ok' || !old?.item || (item(id).has_deep_dive && !old.item.deep_dive)) full.set(id, { item: old?.item, ...got });
    if (!dialog || now !== id || !alive()) return;
    redraw();
    if (!old || old.state === 'ok') return;
    if (got.state === 'ok') read(item(id));
    else if (!old.state) changed();
  }
  const read = o => {
    if (!o.is_read) {
      if (kept().has(o.id)) changed();
      else save(o, { is_read: true });
    }
  };

  const missed = what => {
    const why = (full.get(now)?.msg || '').replace(/^这条没读到[：:]?/, '').trim();
    return [h('p', { class: 'k-note' }, `${what}没读到${why && `：${why}`}`),
      button({ label: '再试一次', icon: 'sync', small: true, onClick: () => { ask(now, true); redraw(); refocus(); } })];
  };
  const prose = t => (t || '').split(/\n\n+/).filter(p => p.trim()).map(p => (p.startsWith('- ')
    ? h('ul', null, p.split('\n').map(l => h('li', null, l.replace(/^- /, ''))))
    : h('p', null, p)));

  function original(o) {
    const ps = prose(o.desc);
    if (!ps.length) return null;
    const more = ps.length > 3 && o.desc.length > 260, rest = ps.slice(2);
    const b = more && h('button', {
      class: 'k-link', type: 'button', 'aria-expanded': 'false',
      onclick: () => {
        const on = b.getAttribute('aria-expanded') !== 'true';
        b.setAttribute('aria-expanded', String(on));
        rest.forEach(p => { p.hidden = !on; });
        b.firstChild.textContent = on ? '收起' : '展开全文';
      },
    }, h('span', null, '展开全文'));
    if (more) rest.forEach(p => { p.hidden = true; });
    return h('section', { class: cls('origin', o.source, !o.has_deep_dive && 'main-body') }, h('h3', null, o.source === 'x' ? '原帖' : '作者怎么介绍的'), ps, b);
  }

  function deep() {
    const o = item(now), got = full.get(now), dd = got?.item?.deep_dive;
    const key = [now, dd ? JSON.stringify(dd) : o.has_deep_dive ? `${state(now)}${got?.msg}` : !!o.queued_for_deep_dive].join();
    if (key === deepKey) return;
    deepKey = key;
    const note = t => h('p', { class: 'k-note' }, t);
    const extra = {
      basics: dd?.terms?.length && h('dl', { class: 'terms' }, dd.terms.map(t => h('div', null, h('dt', null, t.word), h('dd', null, mdInline(t.plain))))),
      how: dd?.how_steps?.length && h('ol', { class: 'steps' },
        dd.how_steps.map(x => h('li', null, h('b', null, mdInline(cleanStepTitle(x.title))), h('span', null, mdInline(x.text))))),
    };
    const restSecs = dd?.sections?.filter(x => !Object.hasOwn(SECTIONS, x.key) && x.md?.trim()) || [];
    const parts = dd ? [
      dd.tldr && h('section', null, h('h3', null, '一句话'), mdBlocks(dd.tldr)),
      ...Object.keys(SECTIONS).map(k => {
        const s = dd.sections?.find(x => x.key === k && x.md?.trim());
        return (s || extra[k]) && h('section', null, h('h3', null, SECTIONS[k]), s && div('md', mdBlocks(s.md)), extra[k]);
      }),
      ...restSecs.map(s => h('section', null, h('h3', null, s.title || s.key), div('md', mdBlocks(s.md)))),
    ] : o.has_deep_dive
      ? { wait: () => [note('正在读深拆'), loadingState(4)], ok: () => [note('深拆还没做好')], gone: () => [note('没有这一条，可能已经清掉了')], bad: () => missed('深拆') }[state(now)]()
      : [note(o.queued_for_deep_dive ? '已经排进深拆，做好了会出现在这里' : '这条还没有深拆，想细看就排个队')];
    const links = (dd?.links || []).filter(l => safeUrl(l.url));
    const held = deepBox.contains(document.activeElement);
    deepBox.replaceChildren(...parts.filter(Boolean));
    if (held) q('.read').focus({ preventScroll: true });
    if (deepBox.querySelector('.nt-math')) drawMath(deepBox);
    linkBox.replaceChildren(...(links.length ? [h('section', { class: 'links' }, h('h3', null, '相关链接'),
      links.map(l => h('a', { class: 'k-link', href: safeUrl(l.url), target: '_blank', rel: 'noreferrer' }, h('span', null, l.label || l.url), icon('up'))))] : []));
  }

  // 一排里没变的不离开页面：按下和松开之间换掉，浏览器就不算点在它上面（先摘下再放回也不算）
  function fill(box, ...next) {
    const old = [...box.children], stay = next.filter(Boolean).map(e => old.find(x => x === e || x.isEqualNode(e)) || e);
    for (const x of old) if (!stay.includes(x)) x.remove();
    stay.forEach((e, i) => { if (box.children[i] !== e) box.insertBefore(e, box.children[i] || null); });
  }

  function bar() {
    const o = seen = item(now), url = safeUrl(o.url), xs = list(), at = xs.indexOf(now), loc = where(o) || '';
    const key = [now, loc, at, xs.length, only(), !!o.is_read, !!o.saved_to_topic, !!o.queued_for_deep_dive, !!o.has_deep_dive, url].join();
    if (key === barKey) return;
    barKey = key;
    const act = dialog.contains(document.activeElement) && document.activeElement.dataset.act;
    const b = (name, label, ic, kind, change, said) => {
      const e = named(button({ label, icon: ic, kind, onClick: () => save(o, change, said) }), name);
      e.dataset.of = now;
      return e;
    };
    const outLabel = o.source === 'x' ? '看原帖' : '打开原仓库';
    const out = url && named(button({ label: outLabel, icon: 'up', href: url }), 'out');
    if (out) { out.target = '_blank'; out.rel = 'noreferrer'; out.setAttribute('aria-label', outLabel); }
    fill(q('.sheet-h'), h('span', null, loc), sp('n', at < 0 ? '' : `${only() ? '没看的' : ''}第 ${at + 1} 条，共 ${xs.length} 条`),
      o.is_read ? b('read', '改回没看', 'sync', 'secondary quiet', { is_read: false }, '改回没看了') : b('read', '标成看过', 'check', 'secondary quiet', { is_read: true }, '标成看过了'),
      shut);
    fill(q('.acts'),
      o.saved_to_topic
        ? b('save', '已收进选题库', 'check', 'secondary', { saved_to_topic: false }, '从选题库拿出来了')
        : b('save', '收进选题库', 'inbox', 'primary', { saved_to_topic: true }, '收进选题库了'),
      !o.has_deep_dive && (o.queued_for_deep_dive
        ? b('queue', '已排队', 'check', 'secondary', { queued_for_deep_dive: false }, '不排队了')
        : b('queue', '排队深拆', 'learn', 'secondary', { queued_for_deep_dive: true }, '排进深拆了')),
      out);
    if (act && !dialog.contains(document.activeElement)) refocus(act);
  }

  function body(o) {
    const meta = [o.source === 'x' && o.author_name, postedAt(o), ...extras(o)].filter(Boolean);
    const facts = [
      o.score != null && ['热度', String(o.score)],
      rankText(o) && ['名次', rankText(o)],
      o.is_new && hasPrev(o) ? ['上榜', '新来的'] : o.streak_days > 1 && ['还在涨', `第 ${o.streak_days} 天`],
    ].filter(Boolean);
    const hot = heat(o, true, today()), cov = coverOf(o), knownAr = o.cover_w && o.cover_h ? o.cover_w / o.cover_h : null;
    const covArt = cov && art(o, today(), () => band.remove());
    if (covArt && knownAr) covArt.style.setProperty('--ar', knownAr);
    const band = cov && div(cls('band', knownAr && knownAr < 1.3 && 'compact'), covArt), missingZh = noZh(o);
    return [
      band,
      div('line1', from(o), missingZh && zhBadge(), meta.map(t => h('span', null, t))),
      h('h2', { class: 't' }, phrase(titleOf(o))),
      missingZh && h('p', { class: 'k-note' }, '还没有中文说明'),
      o.pick_reason && div('why', h('h3', null, '和我有什么关系'), h('p', null, o.pick_reason)),
      (hot || facts.length > 0) && div('meter', div('big', hot), h('dl', null, facts.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v))))),
      deepBox,
      original(o),
      linkBox,
    ];
  }

  const written = o => (o
    ? JSON.stringify([{ ...o, is_read: 0, saved_to_topic: 0, queued_for_deep_dive: 0, deep_dive: 0 }, hasPrev(o), today()])
    : `${state(now)}${full.get(now)?.msg}`);

  function redraw() {
    const o = item(now);
    if (written(o) === bodyKey) { if (o) { bar(); deep(); } return; }
    const top = q('.read').scrollTop, held = dialog.contains(document.activeElement), act = document.activeElement?.dataset.act;
    paint();
    q('.read').scrollTop = top;
    if (held) refocus(act);
  }

  function paint() {
    const o = item(now), xs = list(), at = xs.indexOf(now);
    deepBox = div('deep'); linkBox = h('div');
    deepKey = barKey = null;
    bodyKey = written(o);
    seen = o;
    const lost = () => ({
      wait: () => [h('p', { class: 'k-note' }, '正在读这一条'), loadingState(4)],
      gone: () => [emptyState({ text: '没有这一条，可能已经清掉了' })],
      bad: () => missed('这一条'),
    })[state(now)]();
    dialog.dataset.now = now;
    dialog.setAttribute('aria-label', o ? titleOf(o) : '前沿的一条');
    q('.turn-b.before').disabled = at <= 0;
    q('.turn-b.after').disabled = at < 0 || at >= xs.length - 1;
    q('.read').replaceWith(h('div', { class: 'read', tabindex: '-1' }, div('text', o ? body(o) : div('deep', lost()))));
    if (o) {
      bar();
      deep();
      dialog.querySelectorAll('.art').forEach(dress);
    } else {
      fill(q('.sheet-h'), sp('n'), shut);
      fill(q('.acts'));
    }
  }

  const step = n => {
    const xs = list(), at = xs.indexOf(now), to = at >= 0 && xs[at + n];
    if (to) turn(to);
  };

  function show(id) {
    if (dialog && now === id) return;
    const act = dialog && document.activeElement?.dataset.act;
    now = id;
    if (!dialog) {
      say = h('p', { class: 'say', role: 'status' });
      shut = named(iconButton({ icon: 'close', label: '关上', plain: true, onClick: () => { hideTip(); leave(); } }), 'close');
      const flip = (label, name, n) => named(h('button', { class: `turn-b ${name}`, type: 'button', 'aria-label': label, onclick: () => step(n) }, icon('go')), name);
      dialog = h('dialog', {
        class: 'reader',
        onclick: e => { if (e.target === dialog) leave(); },
        onclose: e => { if (e.target === dialog) leave(); },
        oncancel: e => { e.preventDefault(); leave(); },
        onkeydown: e => { if (e.key === 'ArrowLeft') step(-1); if (e.key === 'ArrowRight') step(1); },
      }, flip('上一条', 'before', -1),
      h('article', { class: 'sheet' }, h('header', { class: 'sheet-h' }), div('read'), say, h('footer', { class: 'acts' })),
      flip('下一条', 'after', 1));
      registerDialog(dialog);
      host.append(dialog);
    } else tell('');
    const o = item(id);
    if ((!o || o.has_deep_dive) && !full.get(id)?.item?.deep_dive) ask(id, true);
    paint();
    if (!dialog.open) dialog.showModal();
    refocus(act);
    if (o) {
      if (!o.has_deep_dive || full.get(id)?.item?.deep_dive) read(o);
      else changed();
    }
  }

  const hide = () => {
    clearTimeout(timer);
    dialog?.remove();
    dialog = null;
    now = null;
  };
  return {
    show, hide,
    refresh() { if (dialog && now) { ask(now); redraw(); } },
    destroy() { hide(); document.removeEventListener('click', onClick, true); document.removeEventListener('keydown', onKey, true); },
    get id() { return now; }, get saves() { return saves; },
  };
}

// 给主页用：点开居中讲解层、翻条、标已读、后退键关掉、刷新后接着开
export async function reader(root, alive, { data, changed = () => {}, api = realApi }) {
  const host = div('pg-radar k-app'), all = () => data?.domains?.flatMap(d => d.items) || [];
  let last = null, lastId = null, lastField = '';
  const mark = (id, replace) => {
    const url = `#/?open=${encodeURIComponent(id)}`;
    if (replace) replaceSheet(url);
    else pushSheet('homeReader', url);
  };
  const fieldOf = b => b?.querySelector('.k-field')?.textContent;
  const restoreFocus = () => {
    if (last?.isConnected) return last.focus({ preventScroll: true });
    const card = root.querySelector('.hm-radar');
    if (!card) return;
    const same = [...card.querySelectorAll('[data-id]')].filter(b => b.dataset.id === lastId && b.checkVisibility());
    (same.find(b => fieldOf(b) === lastField) || same[0] || card.querySelector('.k-lead, .k-item, a[href="#/radar"]'))?.focus({ preventScroll: true });
  };
  const layer = readerLayer(host, {
    api, alive, changed,
    find: id => all().find(o => o.id === id),
    where: o => { const d = domainOfList(data?.domains, o); return d ? domainShort(d) : ''; },
    hasPrev: o => hasPrevIn(data?.domains, o),
    today: () => !!data?.as_of,
    list: () => {
      const top = data?.top?.id, xs = all().sort(byScore).map(o => o.id);
      return xs.includes(top) ? [top, ...xs.filter(x => x !== top)] : xs;
    },
    turn: id => { mark(id, true); layer.show(id); },
    leave: () => {
      layer.hide();
      if (!closeSheet('homeReader')) { replaceSheet('#/', { radarModal: false }); restoreFocus(); }
    },
  });
  root.append(host);
  const restore = () => {
    const id = new URLSearchParams(location.hash.split('?')[1]).get('open') || (history.state?.radarModal && history.state.radarOpen);
    if (id) { lastId = id; layer.show(id); }
    else { layer.hide(); restoreFocus(); }
  };
  const stop = watchSheet('homeReader', restore);
  onLeave(() => {
    stop();
    layer.destroy();
    host.remove();
  });
  restore();
  return {
    open(id, from) {
      afterSheet(() => {
        if (layer.id === id) return;
        last = from;
        lastId = id;
        lastField = fieldOf(from);
        mark(id, !!layer.id);
        layer.show(id);
      });
    },
    set(d) { data = d; layer.refresh(); },
  };
}

export async function render(root, alive) {
  const host = div('pg-radar page scroll k-app'), body = div('main broken'), head = div('head');
  host.append(head, body);
  root.replaceChildren(host);

  const asked = () => {
    const [path, query] = location.hash.split('?'), at = new URLSearchParams(query);
    let id = path.split('/').slice(2).join('/');
    try { id = decodeURIComponent(id); } catch { /* 不是编码过的，照原样用 */ }
    return { day: at.get('day') || null, domain: at.get('d') || null, open: id || at.get('open') || null };
  };
  const urlView = asked(), stateView = history.state?.radar;
  let view = {
    day: urlView.day,
    domain: urlView.domain,
    open: urlView.open || (stateView?.day === urlView.day && stateView?.domain === urlView.domain ? stateView.open : null),
  };
  const restoreY = history.state?.radarY ?? null, restoreDomain = history.state?.radarFromDomain ?? null;
  history.replaceState(keepState({ radar: view, radarY: null, radarFromDomain: null }), '');

  let data = null, days = null, failed = null, daysErr = null, refreshErr = null;
  let before = null, loading = false, only = savedOnly, weekBack = savedWeekBack;
  let list = [], seq = 0, nextLine = null;

  const items = () => data?.domains.flatMap(d => d.items) || [];
  const find = id => items().find(o => o.id === id);
  const domainOf = o => domainOfList(data?.domains, o);
  const shown = xs => xs.filter(o => !only || !o.is_read);
  const todayStr = () => days?.today || localWall(Date.now()).slice(0, 10);
  const calendarEnd = () => {
    const newest = days?.days[0]?.day;
    return newest && (!days.latest || newest > days.latest) ? newest : days?.latest || data?.date || todayStr();
  };
  const isToday = () => !data?.date || data.date === todayStr(), when = () => (isToday() ? '今天' : '那天');
  const same = (a, b) => ['day', 'domain', 'open'].every(k => a[k] === b[k]);
  const urlFor = v => {
    const base = radarHash({ day: v.day, d: v.domain });
    return v.open ? base.replace('#/radar', `#/radar/${encodeURIComponent(v.open)}`) : base;
  };
  const errsList = () => [troubleBar(refreshErr, 'refresh-err'), troubleBar(daysErr, 'days-err')].filter(Boolean);

  const go = (level, change) => afterSheet(() => pageNav.soon(() => {
    const was = view, to = { ...view, ...change };
    if (same(to, was)) return;
    if (level === 'domain') history.replaceState(keepState({ radar: was, radarY: Math.round(scrollY), radarFromDomain: to.domain }), '');
    view = to;
    if (level === 'open') pushSheet('radar', urlFor(view), { radar: view, pushed: 'open' });
    else history.pushState(keepState({ radar: view, pushed: level }), '', urlFor(view));
    enter(was);
  }));

  const swap = change => afterSheet(() => {
    const was = view;
    view = { ...view, ...change };
    const hashChanged = was.day !== view.day || was.domain !== view.domain;
    if (view.open) replaceSheet(urlFor(view), { radar: view });
    else replaceSheet(hashChanged ? urlFor(view) : undefined, keepState({ radar: view }));
    enter(was);
  });

  const leave = level => afterSheet(() => {
    const was = view, to = { ...view, [level]: null };
    if (pageNav.going || same(to, was)) return;
    if (level === 'open') { layer.hide(); if (closeSheet('radar')) return; }
    else if (history.state?.pushed === level) return pageNav.back();
    view = to;
    history.replaceState(keepState({ radar: view, pushed: null }), '', urlFor(view));
    enter(was);
  });

  async function enter(was) {
    if (view.open && view.day === was.day && view.domain === was.domain) return layer.show(view.open);
    if (!view.open) layer.hide();
    if (view.day !== was.day && !(await turnDay())) return;
    const old = list;
    draw();
    if (view.open) layer.show(view.open);
    else if (was.open) land(was.open, old);
    else if (view.domain !== was.domain) {
      if (view.domain) scrollTo(0, 0);
      bring(body.querySelector(view.domain ? '.pill[aria-current=page]' : `.domain[data-domain="${was.domain}"] .k-link`) || body.querySelector('[data-id]'));
    } else if (document.activeElement === document.body) bring(body.querySelector('.day[aria-current=page]'));
  }

  const bring = e => {
    if (!e) return;
    const see = () => { if (document.activeElement === e) e.scrollIntoView({ block: 'nearest' }); };
    e.focus({ preventScroll: true });
    see();
    requestAnimationFrame(() => requestAnimationFrame(see));
  };

  const land = (id, old) => {
    const cards = [...body.querySelectorAll('[data-id]')].filter(e => e.checkVisibility()), at = old.indexOf(id);
    const far = e => { const i = old.indexOf(e.dataset.id); return i < 0 ? 1e6 : Math.abs(i - at); };
    const own = [...body.querySelectorAll('[data-id]')].find(e => e.dataset.id === id);
    bring(cards.find(e => e.dataset.id === id)
      || own?.closest('.domain')?.querySelector('[data-id]')
      || cards.sort((a, b) => far(a) - far(b))[0]
      || head.querySelector('.k-toggle[data-key=only]')
      || body.querySelector('button, a')
      || head.querySelector('button'));
  };

  const layer = readerLayer(host, {
    api: realApi, alive, find,
    where: o => { const d = domainOf(o); return d ? domainShort(d) : ''; },
    hasPrev: o => hasPrevIn(data?.domains, o),
    only: () => only,
    today: isToday,
    list: () => list,
    under: () => [view.day, view.domain, !!body.querySelector('.blank')].join(),
    turn: id => swap({ open: id }),
    leave: () => leave('open'),
    changed: () => draw(),
  });

  async function load(quiet = false) {
    const mine = ++seq, saves = layer.saves, day = view.day;
    if (!quiet) loading = true;
    const [domRes, daysRes] = await Promise.allSettled([
      realApi.domains(day || undefined, quiet ? '刷新没读到' : '前沿没读到'),
      realApi.days(),
    ]);
    let last = null;
    if (domRes.status === 'fulfilled' && daysRes.status === 'fulfilled') {
      const d = domRes.value, ds = daysRes.value;
      const prev = !d.domains.some(x => x.items.length) && ds.days.find(x => x.total && x.day < (d.date || ds.today));
      if (prev) {
        const p = await realApi.domains(prev.day).catch(() => null);
        last = { ...prev, top: p?.domains.flatMap(x => x.items).find(o => o.id === p.top?.id) };
      }
    }
    if (mine !== seq || !alive()) return false;
    if (domRes.status === 'fulfilled' && layer.saves !== saves) return load(quiet);
    loading = false;
    if (domRes.status === 'rejected') {
      const raw = domRes.reason?.message, msg = hasZh(raw) ? raw : (quiet ? '刷新没读到：网络连接失败' : '前沿没读到：网络连接失败');
      if (quiet && data) {
        refreshErr = msg.startsWith('刷新没读到') ? msg : `刷新没读到：${msg}`;
        draw();
        return false;
      }
      failed = msg; data = days = daysErr = refreshErr = before = null;
      return true;
    }
    const first = !days;
    failed = refreshErr = null; data = domRes.value; before = last;
    if (daysRes.status === 'fulfilled') { days = daysRes.value; daysErr = null; }
    else daysErr = hasZh(daysRes.reason?.message) ? daysRes.reason.message : '日期没读到：网络连接失败';
    if (view.domain && !data.domains.some(x => x.id === view.domain)) {
      view = { ...view, domain: null };
      history.replaceState(keepState({ radar: view }), '', urlFor(view));
    }
    if (first) savedWeekBack = weekBack = weekOf();
    return true;
  }

  const weekOf = () => (view.day && days ? Math.max(0, Math.floor(daysApart(calendarEnd(), view.day) / 7)) : 0);
  async function turnDay() {
    if (days) {
      savedWeekBack = weekBack = weekOf();
      const old = body.querySelector('.days'), had = old?.contains(document.activeElement);
      old?.replaceWith(daysCard());
      if (had) body.querySelector('.day[aria-current=page]')?.focus({ preventScroll: true });
    }
    body.classList.add('busy');
    return load();
  }
  function tellNext() {
    if (!nextLine) return;
    const text = nextText(data?.next_at);
    if (!text) { nextLine.remove(); nextLine = null; } else if (nextLine.textContent !== text) nextLine.textContent = text;
  }
  async function refresh() {
    if (loading) return;
    if (failed) { if (await load()) { draw(); layer.refresh(); } return; }
    const was = JSON.stringify([data, days, daysErr, refreshErr]);
    if (!(await load(true))) return;
    if (JSON.stringify([data, days, daysErr, refreshErr]) !== was) draw();
    else tellNext();
    layer.refresh();
  }

  function drawHead() {
    const d = view.domain && data?.domains.find(x => x.id === view.domain), xs = shown(d ? d.items : items());
    const today = todayStr(), day = data?.as_of?.slice(0, 10), old = day && daysApart(today, day);
    const clock = day && `${day === today ? '' : `${monthDay(day, today)} `}${clockOf(data.as_of)}`;
    const count = data && `${dayText(data.date, today)}${only ? '没看' : ''} ${xs.length} 条`;
    const fold = foldButton();
    fold.dataset.key = 'fold';
    const back = d && sp('flip', iconButton({ icon: 'go', label: '回总览', onClick: () => { hideTip(); leave('domain'); } }));
    const seen = data && (items().length > 0 || only) && toggle({ label: '只看没看的', checked: only, onChange: on => { only = savedOnly = on; draw(); } });
    if (seen) seen.dataset.key = 'only';
    head.replaceChildren(topBar({
      lead: [fold, back].filter(Boolean),
      title: d ? domainShort(d) : '前沿',
      note: data && (clock ? h('span', null, sp('wide', `${count}，`), `更新于 ${clock}`) : h('span', null, data.date ? count : '从没更新过')),
      status: data?.stale && day && tag({ text: `${old > 0 ? `${old} 天没更新` : '这次没更新上'}，下面是旧的`, icon: 'alert', tone: 'accent' }),
      actions: seen,
    }));
  }

  function troubleBar(msg, kind) {
    if (!msg) return null;
    const retry = button({ label: '再试一次', icon: 'sync', small: true, onClick: async () => { if (await load()) draw(); } });
    retry.dataset.act = 'retry';
    return h('div', { class: `trouble ${kind}`, role: 'status' }, h('span', null, msg), retry);
  }

  function daysCard() {
    if (!days?.days?.length) return null;
    const today = todayStr(), chosen = view.day || data.date, visible = items();
    const defaultDay = days.latest || (!view.day && data.date), defaultTotal = view.day ? days.default_total : visible.length;
    const listed = new Map(days.days.map(d => [d.day, d])), end = calendarEnd();
    const span = Math.ceil(Math.max(7, daysApart(end, days.days.at(-1).day) + 1) / 7) * 7;
    const count = day => (day === data.date && !(listed.get(day)?.total > visible.length)
      ? { day, total: visible.length, unread: visible.filter(o => !o.is_read).length }
      : listed.get(day) || { day, total: 0, unread: 0 });
    const all = Array.from({ length: span }, (_, n) => count(dayBefore(end, n))), size = d => (only ? d.unread : d.total);
    const top = Math.max(1, ...all.map(size)), now = count(chosen), week = all.slice(weekBack * 7, weekBack * 7 + 7).reverse();
    const flip = (label, name, step, off) => {
      const b = iconButton({
        icon: 'go', label, plain: true,
        onClick: () => {
        savedWeekBack = weekBack += step; hideTip(); draw();
        if (document.activeElement === document.body) body.querySelector('.days button:not(:disabled)')?.focus();
      } });
      b.disabled = off;
      b.dataset.key = label;
      return sp(name, b);
    };
    return h('section', { class: 'k-card days' },
      h('header', { class: 'k-card-h' },
        h('h2', null, only ? '每天没看几条' : '每天几条'),
        sp('turn', flip('更早', 'flip', 1, (weekBack + 1) * 7 >= span), flip('更近', 'near', -1, !weekBack))),
      h('p', { class: 'left' },
        h('b', { class: 'k-num' }, String(now.unread)),
        h('span', null, '条没看'),
        !only && sp('all', `${dayText(chosen, today)} ${now.total} 条`)),
      div('cols', week.map(d => {
        const label = `${dayText(d.day, today)}，${!d.total ? '没有新的' : only ? `没看 ${d.unread} 条` : `${d.total} 条，没看 ${d.unread} 条`}`;
        const toDay = d.day === defaultDay && !(d.total > defaultTotal) ? null : d.day;
        return h('a', {
          class: 'day', href: radarHash({ day: toDay }), 'data-key': d.day,
          'aria-current': d.day === chosen ? 'page' : null,
          onclick: e => { if (!plainClick(e)) return; e.preventDefault(); hideTip(); go('day', { day: toDay }); },
        }, sp('sr', label), h('b', { 'aria-hidden': 'true' }, String(size(d))),
        h('span', { class: 'bar', 'aria-hidden': 'true', vars: { v: size(d) / top } },
          h('i', { class: 'todo', vars: { n: d.unread / top } }),
          !only && h('i', { class: 'seen', vars: { n: (d.total - d.unread) / top } })),
        h('span', { 'aria-hidden': 'true' }, d.day === today ? '今' : weekday(d.day)),
        h('small', { 'aria-hidden': 'true' }, String(Number(d.day.slice(8)))));
      })),
      h('p', { class: 'key' },
        !only && h('span', null, h('i', { class: 'seen' }), '看过'),
        h('span', null, h('i', { class: 'todo' }), '没看')));
  }

  const open = o => go('open', { open: o.id });
  const deepFlag = o => (o.has_deep_dive || o.queued_for_deep_dive ? 'yes' : 'no');

  function leadCard(o) {
    const cov = coverOf(o), av = usableAvatar(o), headline = titleOf(o), desc = brief(o.desc, 90);
    const quote = !cov && !av && o.source === 'x' && (hasZh(o.desc) || !o.pick_reason) && brief(o.desc, 140);
    const why = o.pick_reason || (!dupDesc(desc, headline) ? desc : '');
    return h('button', { class: cls('lead', !cov && 'bare', o.is_read && 'seen'), type: 'button', 'data-id': o.id, onclick: () => open(o) },
      quote ? sp('art quote', h('span', null, quote)) : art(o, isToday()),
      sp('lead-t', sp('line1', sp('field', domainShort(domainOf(o))), from(o), noZh(o) && zhBadge()),
        h('b', { class: 't' }, phrase(headline)),
        why && sp('why', o.pick_reason && h('small', null, '和我有什么关系'), h('span', null, why)),
        sp('pulse', heat(o, true, isToday()))));
  }

  function itemCard(o, full) {
    const cov = coverOf(o), said = o.source === 'x' && !cov, desc = brief(o.desc, 90), headline = titleOf(o);
    const missingZh = noZh(o), descZh = hasZh(o.desc), dup = dupDesc(desc, headline);
    const quote = said && !missingZh && (descZh || !o.pick_reason)
      && (o.desc?.length < 140 ? o.desc : brief(o.desc?.split('\n')[0], 140));
    const line = quote || o.pick_reason || ((o.source === 'github' || !missingZh) && !dup ? desc : '');
    const mine = !said && desc && descZh && desc !== line && !dup ? desc : '';
    return h('button', { class: cls('item', said && 'said', o.is_read && 'seen'), type: 'button', 'data-id': o.id, 'data-deep': deepFlag(o), onclick: () => open(o) },
      said ? sp('who', face(o), h('span', null, h('b', null, o.author_name || nameOf(o)), h('small', null, nameOf(o))), h('i', { class: 'badge' }, icon('x'))) : art(o, isToday()),
      sp('item-t', h('b', { class: 't' }, phrase(headline)), missingZh && zhBadge(),
        line && sp('line', line), mine && sp('mine', mine),
        full && sp('facts', [o.score != null && `热度 ${o.score}`, rankText(o),
          o.is_new && hasPrevIn(data?.domains, o) ? '新来的' : o.streak_days > 1 && `还在涨，第 ${o.streak_days} 天`,
          postedAt(o), ...extras(o)].filter(Boolean).map(t => h('span', null, t))),
        full && marks(o).length > 0 && sp('marks', marks(o)),
        sp('foot', !said && from(o), heat(o))));
  }

  const rowOf = o => h('button', { class: cls('row', o.is_read && 'seen'), type: 'button', 'data-id': o.id, 'data-deep': deepFlag(o), onclick: () => open(o) },
    mini(o), h('b', { class: 't' }, phrase(titleOf(o))), noZh(o) && zhBadge(), heat(o));

  function domainCard(d, lead) {
    const mine = shown(d.items), [first, ...rest] = mine.filter(o => o !== lead).sort(byScore);
    if (!first) return null;
    const short = domainShort(d), text = `${only ? '没看' : '全部'} ${mine.length} 条`;
    return h('section', { class: 'k-card domain', 'data-domain': d.id },
      h('header', { class: 'k-card-h' },
        h('h2', null, short),
        !only && cells({ done: d.items.filter(o => o.is_read).length, total: d.items.length, label: `${short}看过` }),
        h('a', {
          class: 'k-link', href: radarHash({ day: view.day, d: d.id }), 'data-key': `in-${d.id}`,
          'aria-label': `${short}，看${text}`,
          onclick: e => { if (!plainClick(e)) return; e.preventDefault(); go('domain', { domain: d.id }); } }, h('span', null, text), icon('go'))),
      d.note && h('p', { class: 'note' }, d.note),
      itemCard(first), rest.length > 0 && div('rows', rest.map(rowOf)));
  }

  const order = xs => { if (!view.open || list.day !== data.date) { list = xs.map(o => o.id); list.day = data.date; } };

  function home() {
    const all = shown(items()), top = data.top && find(data.top.id), today = todayStr(), errs = errsList();
    const nothing = (text, day, o, action) => {
      const cov = coverOf(o);
      return h('section', { class: cls('lead blank', !cov && 'bare') },
        cov && art(o),
        div('lead-t', h('h2', { class: 't' }, text), o && div('why', h('small', null, `${dayText(day, today)}最值得看的`), h('span', null, titleOf(o))), action));
    };
    const zero = ds => ds.length > 0 && h('p', { class: 'zero' }, ds.map(d => h('span', null, h('b', null, domainShort(d)), d.note || `${when()}没有够格的`)));
    const state = new Map(data.domains.map(d => [d, sourceState(d)])), everyD = f => state.size > 0 && [...state.values()].every(f);
    const trouble = data.domains.filter(d => state.get(d).failed || state.get(d).trouble);
    const next = nextText(data.next_at), soon = nextLine = next && div('why', next);
    if (!items().length) {
      const n = before && (only ? before.unread : before.total), name = before && dayText(before.day, today);
      const headline = everyD(s => s.unset) ? radarUnset(data)
        : everyD(s => s.unset || s.failed) ? '这次没抓到'
          : !data.date ? radarNever(data, next)
            : `${when()}没有新的`;
      return [
        nothing(headline,
          before?.day, before?.top,
        !data.date ? soon : before && button({ label: n ? `看${name}${only ? '没看的' : '的'} ${n} 条` : `看${name}`, icon: 'go', onClick: () => go('day', { day: before.day }) })),
      daysCard(), ...errs, zero(trouble)];
    }
    if (!all.length) {
      return [nothing(`${dayText(data.date, today)}的都看过了`, data.date, top, button({ label: '显示全部', onClick: () => { only = savedOnly = false; draw(); } })),
        daysCard(), ...errs, zero(trouble)];
    }
    const lead = all.includes(top) ? top : [...all].sort(byScore)[0];
    const cards = data.domains.map(d => domainCard(d, lead));
    order([lead, ...data.domains.flatMap(d => shown(d.items).filter(o => o !== lead).sort(byScore))]);
    return [leadCard(lead), daysCard(), ...cards, ...errs, zero(data.domains.filter((d, i) => !d.items.length || (d.note && !cards[i])))];
  }

  function domainView() {
    const d = data.domains.find(x => x.id === view.domain) || data.domains[0], src = sourceState(d), mine = shown(d.items);
    const of = s => mine.filter(o => o.source === s).sort(byScore);
    const group = (source, name) => {
      const xs = of(source), read = only && d.items.some(o => o.source === source);
      return h('section', { class: `group ${source}` },
        h('header', null, h('h2', null, name), h('span', null, `${only ? '没看 ' : ''}${xs.length} 条`)),
        xs.length ? xs.map(o => div('k-card', itemCard(o, true)))
          : div('k-card', emptyState({ text: read ? '这里都看过了' : src.why[source] || (src.never ? '还没抓过' : src.failed ? '这次没抓到' : `${name} ${when()}没有够格的`) })));
    };
    order([...of('github'), ...of('x')]);
    return [...errsList(),
      h('div', { class: 'pills', role: 'group', 'aria-label': '换领域' }, data.domains.map(o => h('a', {
        class: 'pill', href: radarHash({ day: view.day, d: o.id }), 'data-key': `pill-${o.id}`, 'data-domain': o.id,
        'aria-current': o === d ? 'page' : null,
        onclick: e => { if (!plainClick(e)) return; e.preventDefault(); if (o !== d) swap({ domain: o.id }); },
      }, h('span', null, domainShort(o)), h('small', null, `${only ? '没看 ' : ''}${shown(o.items).length}`)))),
      d.note && h('p', { class: 'note' }, d.note), group('github', 'GitHub'), group('x', 'X')];
  }

  function draw() {
    const at = document.activeElement;
    const sel = host.contains(at) && !at.closest('dialog') && (at.dataset.id ? `[data-id=${JSON.stringify(at.dataset.id)}]` : at.dataset.key && `[data-key="${at.dataset.key}"]`);
    drawHead();
    body.className = cls('main', failed ? 'broken' : view.domain ? 'inside' : 'wall');
    if (failed) {
      delete body.dataset.state;
      const box = errorState({
        text: failed,
        onRetry: async () => {
        wait();
        if (await load()) {
          draw();
          if (!failed) {
            bring(body.querySelector('[data-id], button, a'));
            if (view.open) layer.show(view.open);
          }
        }
      } });
      box.querySelector('button')?.setAttribute('data-act', 'retry');
      return body.replaceChildren(h('section', { class: 'k-card' }, box));
    }
    body.dataset.state = 'ready';
    body.replaceChildren(...(view.domain ? domainView() : home()).filter(Boolean));
    body.querySelectorAll('.art').forEach(dress);
    fit();
    if (sel) {
      const target = [...host.querySelectorAll(sel)].find(e => e.checkVisibility() && !e.disabled);
      if (target) target.focus({ preventScroll: true });
      else if (sel.startsWith('[data-id=')) head.querySelector('.k-toggle[data-key=only]')?.focus({ preventScroll: true });
    }
  }

  const wait = () => {
    delete body.dataset.state;
    body.className = 'main broken';
    body.replaceChildren(h('section', { class: 'k-card' }, loadingState()));
  };

  function fit() {
    const lead = body.querySelector('.lead'), pulse = lead?.querySelector('.pulse');
    lead?.classList.remove('tight');
    if (pulse) lead.classList.toggle('tight', pulse.getBoundingClientRect().bottom > lead.getBoundingClientRect().bottom - 15);
    for (const card of body.querySelectorAll('.domain')) {
      const rows = [...card.querySelectorAll('.row')], box = card.querySelector('.rows'), pic = card.querySelector('.item .art:not(.face)');
      if (pic) pic.style.width = '';
      if (!box) continue;
      for (const r of [box, ...rows]) r.hidden = false;
      while (rows.length && box.getBoundingClientRect().bottom > card.getBoundingClientRect().bottom - 7) {
        rows.pop().hidden = true;
        box.hidden = !rows.length;
      }
      const ar = pic && +pic.style.getPropertyValue('--ar');
      if (ar && pic.offsetWidth > pic.offsetHeight * ar + 2) pic.style.width = `${pic.offsetHeight * ar}px`;
    }
    for (const it of body.querySelectorAll('.domain .item:not(.said)')) {
      const foot = it.querySelector('.foot'), y = () => foot.getBoundingClientRect().top;
      it.classList.remove('roomy');
      const was = y();
      it.classList.add('roomy');
      if (y() > was + 1) it.classList.remove('roomy');
    }
  }

  const ro = new ResizeObserver(fit);
  ro.observe(body);
  body.addEventListener('load', fit, true);

  const onPop = async e => {
    if (!alive()) return;
    const then = pageNav.done(), was = view;
    if (!e.state?.radar) return;
    view = e.state.radar;
    await enter(was);
    then?.();
  };
  const unwatch = watchSheet('radar', state => {
    const was = view;
    view = state?.radar || asked();
    enter(was);
  });
  addEventListener('popstate', onPop);
  live(['radar'], refresh);
  every(tellNext, 1000);
  onLeave(() => {
    ro.disconnect();
    body.removeEventListener('load', fit, true);
    removeEventListener('popstate', onPop);
    unwatch();
    layer.destroy();
    if (!location.hash.startsWith('#/radar')) {
      savedOnly = false;
      savedWeekBack = 0;
    }
  });

  drawHead(); wait();
  if (!(await load()) || !alive()) return;
  draw();
  if (!view.domain && restoreY != null) {
    scrollTo(0, restoreY);
    requestAnimationFrame(() => scrollTo(0, restoreY));
    if (restoreDomain) bring(body.querySelector(`.domain[data-domain="${restoreDomain}"] .k-link`));
  }
  const queued = pageNav.done();
  if (queued) queued();
  else if (view.open && !failed && host.isConnected) layer.show(view.open);
}
