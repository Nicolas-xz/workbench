import { shown, getJson, postJson, openModal, closeModal } from '../ui.js';
import { every, live, onLeave, retryLater } from '../app.js';
import { h, icon, card, button, iconButton, segmented, toast, fitList, emptyState, errorState, loadingState, tip, hideTip } from '../kit.js';
import { mountSphere, spiral } from '../knowsphere.js';

// 学习页 #/learn（定稿样页 12-27）：主卡「下一步」、路线、知识球、今天、这周学了哪几类、要回头看。手机上主卡常驻，下面五个页签。
// 今天的清单、学完没有、下一步、总进度都用后端 /api/route 给的，这里不算；打勾以后重取一遍。

const KINDS = { ai: { name: '原理', icon: 'book' }, wf: { name: '项目', icon: 'cube' }, iv: { name: '面试', icon: 'mic' } };
const kindOf = s => KINDS[s.kind] || { name: '课', icon: 'book' };
const INTERVALS = [1, 3, 7, 14, 30]; // 答对几次后隔几天再问，和后端 spaced_review.py 一样
const ROUND = 6; // 一轮回测几张
const div = (cls, ...kids) => h('div', { class: cls }, ...kids);
const txt = v => (typeof v === 'string' && v.trim() ? v : typeof v === 'number' ? String(v) : ''); // 接口给的字：缺了、null、空白都当没有
const num = (v, or = 0) => (Number.isFinite(v) ? v : or);
const nameOf = s => (!s.id && !s.title ? '题目还没定' : s.title === s.id ? `题目还没定（${s.id}）` : s.title); // 还没写好的课，接口给的标题就是课号
const FENCE = /```\w*\n?/; // 题干里的代码块：按它切开，单数段是代码
// 题目里的双链写成字；反引号里的和 [[1, 2]] 这种列表是代码，不动
const prose = t => (t || '').replace(/`[^`]*`|\[\[[^\]]+\]\]/g, m => (/^`|^\[\[[\d\s,.'"-]/.test(m) ? m : shown(m)));
const hours = m => String(Math.round(m / 6) / 10);
const sum = (xs, f) => xs.reduce((n, x) => n + f(x), 0);
const dayKey = () => new Date().toDateString();
const dayName = k => { const d = new Date(k); return `${d.getMonth() + 1} 月 ${d.getDate()} 日`; };
const mins = s => (s.min ? `约 ${s.min} 分钟` : '');

const GLYPHS = {
  play: 'M8 5.500l10.500 6.500L8 18.500z',
  book: 'M12 7c-2-1.600-4.800-2-8-2v13c3.200 0 6 .4 8 2 2-1.600 4.800-2 8-2V5c-3.200 0-6 .4-8 2zM12 7v13',
  quiz: 'M4 7l1.500 1.500L8.500 5.500M12 7h8M4 16.500l1.500 1.500L8.500 15M12 17h8',
  cube: 'M12 3.500l7.500 4.200v8.600L12 20.500l-7.500-4.200V7.700zM4.500 7.700L12 12l7.500-4.300M12 12v8.500',
  mic: 'M12 3.500a3 3 0 0 1 3 3V11a3 3 0 0 1-6 0V6.500a3 3 0 0 1 3-3zM5.500 11a6.500 6.500 0 0 0 13 0M12 17.500v3',
};
function glyph(name) {
  if (!GLYPHS[name]) return icon(name);
  const e = icon('check');
  e.firstChild.setAttribute('d', GLYPHS[name]);
  return e;
}

// 分段刻度盘：一类一段，一格 per 分钟，粗的是做完的，细的是没做的；段中间放这一类的图标
function splitDial({ groups, per, big, unit, label }) {
  const NS = 'http://www.w3.org/2000/svg', make = (n, a) => { const e = document.createElementNS(NS, n); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); return e; };
  const segs = groups.filter(g => g.plan).map(g => ({ ...g, n: Math.max(1, Math.round(g.plan / per)) }));
  const slots = sum(segs, g => g.n) + segs.length * 1.4, svg = make('svg', { viewBox: '0 0 200 200', 'aria-hidden': 'true' }), marks = [];
  let at = .7;
  for (const g of segs) {
    const did = Math.round(g.done / g.plan * g.n), angle = k => (k + .5) / slots * 2 * Math.PI - Math.PI / 2;
    for (let i = 0; i < g.n; i++) {
      const a = angle(at + i), p = r => [100 + r * Math.cos(a), 100 + r * Math.sin(a)].map(v => v.toFixed(1)), [x1, y1] = p(76), [x2, y2] = p(96);
      svg.append(make('line', { x1, y1, x2, y2, class: i < did ? 'on' : 'off' }));
    }
    const a = angle(at + (g.n - 1) / 2);
    marks.push(h('i', { vars: { x: 50 + 31 * Math.cos(a) + '%', y: 50 + 31 * Math.sin(a) + '%' } }, glyph(g.icon)));
    at += g.n + 1.4;
  }
  return h('div', { class: 'split', role: 'img', 'aria-label': label }, svg, marks, div('split-n', h('b', null, big), h('span', null, unit)));
}

// ---------- 打勾：放在模块里，切走再回来也记得。排成一队，同一步没存完不发第二次 ----------
const saving = new Map(); // 课号 → 正在存成什么
let writes = 0, line = Promise.resolve(), pulled = null, view = null; // view：现在画着的页面
const failed = { at: -Infinity, names: new Map() }; // 刚说过的「没打上」（课号 → 名字）：成功的提示别把它盖掉

// 手快连点的第二下不算。两道：一样东西刚做完半秒内不认（calm 里按名字记，键盘也管）；同一个位置半秒内的第二下不认，不管底下换成了什么
const REST = 500, calm = new Map();
const rest = k => calm.set(k, performance.now() + REST), resting = k => performance.now() < (calm.get(k) ?? 0);

// 后台现在记的是不是 to；读不到返回 null
async function already(id, to) {
  try { return (await getJson('/api/route', { signal: AbortSignal.timeout(5000) })).weeks.flatMap(w => w.steps).find(x => x.id === id)?.done === to; } catch { return null; }
}
async function send(s, to) {
  const res = await postJson('/api/route/check/' + encodeURIComponent(s.id), { done: to }); // 说清要打上还是去掉：别处动过也不会切反
  if (!res.ok || (await res.json()).done !== to) throw new Error('check ' + res.status);
}
// 返回存上没有；没轮到（同一步还在存、刚存完）返回 null
function flip(s, undo) { // 撤销是另一个钮，刚存完也算
  if (saving.has(s.id) || (!undo && resting(s.id))) return Promise.resolve(null);
  const to = !s.done;
  saving.set(s.id, to);
  writes++;
  view?.draw();
  return line = line.then(async () => {
    let ok = true;
    try { await send(s, to); } catch { ok = await already(s.id, to); } // 没等到回包，后台可能其实记上了：看一眼再说
    writes++;
    if (ok) view?.commit(s.id, to);
    saving.delete(s.id);
    rest(s.id);
    if (performance.now() - failed.at > 5000) failed.names.clear();
    if (ok) failed.names.delete(s.id);
    else { failed.at = performance.now(); failed.names.set(s.id, nameOf(s)); }
    view?.draw();
    pulled = view?.pull();
    if (!ok) (view?.say || toast)(missed(), { bad: true });
    return ok;
  });
}
const missed = () => `${[...failed.names.values()].map(n => `「${n}」`).join('')}没打上勾，稍后再试`;

const rerun = () => dispatchEvent(new HashChangeEvent('hashchange'));
// 标题、目标里的双链只在显示时写成字
// 少一个字段、坏一条记录，只影响它自己：缺的数从步里数出来，缺的字写「没写」
const readable = r => {
  if (!Array.isArray(r.weeks)) throw new Error('weeks');
  const step = s => { const id = txt(s.id), href = txt(s.href); return { ...s, id, title: shown(txt(s.title) || id), note: shown(txt(s.note)), clip: txt(s.clip), video_url: txt(s.video_url), min: num(s.min), done: s.done === true, ready: s.ready !== false, href: /^#\/code\b/.test(href) ? '' : href }; }; // 编码课不要了：接口里还有也不给入口
  const list = xs => (Array.isArray(xs) ? xs : []).filter(Boolean).map(step);
  let n = 0;
  const weeks = r.weeks.filter(Boolean).map(w => {
    const steps = list(w.steps), did = steps.filter(s => s.done);
    n = num(w.n, n + 1);
    return { ...w, n, title: shown(txt(w.title)) || '还没写标题', goal: shown(txt(w.goal)), short: shown(txt(w.short)), start: txt(w.start), steps, done: num(w.done, did.length), total: num(w.total, steps.length), min_plan: num(w.min_plan, sum(steps, s => s.min)), min_done: num(w.min_done, sum(did, s => s.min)) };
  });
  const flat = weeks.flatMap(w => w.steps.map(s => ({ ...s, week: w.n }))), today = list(r.today), done = num(r.done, flat.filter(s => s.done).length), total = num(r.total, flat.length), core = Number.isFinite(r.core_done) && Number.isFinite(r.core_total);
  const next = r.next ? step(r.next) : [...today, ...flat].find(s => s.ready && !s.done) || null;
  return { ...r, weeks, today, next, done, total, core_done: core ? r.core_done : done, core_total: core ? r.core_total : total,
    week: next ? num(r.week, flat.find(s => s.id === next.id)?.week ?? null) : null, stuck: typeof r.stuck === 'boolean' ? r.stuck && !next : !next && flat.some(s => !s.done), today_done: typeof r.today_done === 'boolean' ? r.today_done : today.length > 0 && today.every(s => s.done) };
};
// 一张回测卡问不问得成：题干、选项、答案缺一样就跳过
const askable = c => !!c && !!txt(c.id) && !!txt(c.q) && (c.mode === 'mcq' ? Array.isArray(c.choices) && c.choices.length > 1 && c.choices.every(txt) && !!c.choices[c.correct_idx] : !!txt(c.answer));

export async function render(root, alive) {
  if (history.state?.learn) history.back(); // 开着弹层刷新，弹层没了，它占的那一步还在：退掉，不然第一次按后退没反应
  const page = div('pg-learn k-app fit'), body = div('ln-board');
  page.append(body);
  root.append(page);
  const note = h('small', { class: 'pg-learn-note' });
  const wip = h('a', { class: 'k-link', href: '#/review' }, h('span', null, '主攻课'), icon('go'));
  const nav = h('div', { class: 'pg-learn-nav k-app' }, wip, h('a', { class: 'k-link', href: '#/french' }, h('span', null, '法语'), icon('go')));
  document.getElementById('ptitle').after(note);
  document.getElementById('nav').append(nav);
  onLeave(() => { note.remove(); nav.remove(); });

  const tabs = segmented({ label: '看哪一块', options: ['路线', '知识球', '今天', '这周', '回头看'].map(x => ({ id: x, label: x })), value: '路线', onChange: x => { body.dataset.tab = x; squeezeAll(); } });
  body.dataset.tab = '路线';
  body.append(card({ className: 'next', solid: true, body: [h('p', null, '正在取学习路线'), loadingState()] }), tabs,
    ...Object.entries({ route: '路线', globe: '知识球', today: '今天', kinds: '这周学了哪几类', due: '要回头看' }).map(([className, title]) => card({ className, title, state: 'loading' })));

  // 读的时候有勾在存，读到的可能是旧的：重读
  const read = async () => {
    for (;;) {
      const before = writes, got = await getJson('/api/route');
      if (before === writes) return got.error ? got : readable(got);
    }
  };
  const alone = c => { body.className = 'ln-board alone'; body.replaceChildren(card({ body: c })); retryLater(); };
  let r;
  try { r = await read(); } catch { if (alive()) alone(errorState({ text: '读不到学习路线，稍后会自动再试', onRetry: rerun })); return; }
  if (!alive()) return;
  if (r.error) return alone(emptyState({ text: r.error, action: button({ label: '写好了，再读一次', icon: 'sync', onClick: rerun }) }));
  if (!r.weeks.length) return alone(emptyState({ text: '学习路线里还没有课', action: button({ label: '再读一次', icon: 'sync', onClick: rerun }) }));

  const lessons = {}; // 一课的详情：没取到前是 undefined，读不到是 null
  let now, flat, total, day = dayKey(), readDay = day, open = null, from = null, drawnNext = null;

  const doneOf = s => saving.get(s.id) ?? s.done;
  // 弹层里的链接顶掉弹层占的那一步历史，后退直接回学习页
  const visit = href => ({ href, onclick: e => {
    if (!open || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    location.replace(e.currentTarget.href);
  } });

  // ===== 弹层：站里共用的 openModal；压一条历史，手机后退先关它 =====
  const scrim = document.getElementById('scrim');
  let backing = false; // 正在退那一步，还没退完
  const hold = () => { if (!backing && !history.state?.learn) history.pushState({ ...history.state, learn: true }, ''); };
  const onpop = () => { if (backing) { backing = false; if (open) hold(); } else if (open && !history.state?.learn) closeModal(); };
  addEventListener('popstate', onpop);
  function popup(title, box, redraw) {
    const fresh = !open;
    if (fresh) from = spotOf(document.activeElement);
    open = { redraw };
    openModal([h('div', { class: 'pg-learn k-app pg-learn-sheet' }, h('header', null, h('h2', null, title), iconButton({ icon: 'close', label: '关上', plain: true, onClick: closeModal })), box)], false);
    scrim.ariaLabel = title;
    hold();
    if (fresh) scrim.addEventListener('closed', () => {
      open = null;
      scrim.ariaLabel = '详情';
      placeToast();
      if (history.state?.learn) { backing = true; history.back(); }
      if (scrim.contains(document.activeElement)) document.activeElement.blur(); // 打开它的钮重画过，浏览器还不回去，焦点就留在关掉的弹层里：那不算人走到别处
      if (alive()) focusOn(from);
    }, { once: true });
  }

  // 焦点：重画会换掉按钮，记下是哪张卡的哪一个，画完找回来（先认课，再认名字，再认第几个）
  const label = e => (e.getAttribute('aria-label') || e.textContent).trim(), stops = c => [...c.querySelectorAll('button, a[href], h2[tabindex]')];
  const spotOf = e => { if (!e || !body.contains(e)) return null; const c = e.closest('.k-card'); return c ? { e, card: '.' + c.className.match(/next|route|globe|today|kinds|due/)[0], id: e.dataset.id, name: label(e), i: stops(c).indexOf(e) } : { e }; };
  function focusOn(at) {
    if (!at || open || (document.activeElement !== document.body && document.activeElement?.isConnected)) return; // 人已经走到别处，不抢
    let xs = at.e.isConnected ? [at.e] : stops(body.querySelector(at.card));
    if (!xs.length && body.querySelector(at.card + ' .k-load')) return; // 还在取，取到了再说
    if (!xs.length) xs = stops(body);
    (xs.find(x => at.id && x.dataset.id === at.id) || xs.find(x => label(x) === at.name) || xs[at.i] || xs[0])?.focus({ preventScroll: true });
  }

  // 提示：公共的 toast 换个地方放，搁在页头空处不压卡片。弹层在最上层，提示要跟进去才看得见
  let bubbleBox = null;
  function placeToast() { const to = open ? scrim : document.body; if (bubbleBox && bubbleBox.parentNode !== to) to.append(bubbleBox); }
  function say(text, opts) {
    toast(text, opts);
    const e = bubbleBox = document.querySelector('.k-toast') || bubbleBox, a = (note.offsetWidth ? note : document.getElementById('ptitle')).getBoundingClientRect(), b = nav.getBoundingClientRect(), wide = innerWidth > 820;
    e.classList.add('pg-learn');
    e.style.setProperty('--mid', wide ? (a.right + b.left) / 2 + 'px' : '50%');
    e.style.setProperty('--wide', wide ? b.left - a.right - 24 + 'px' : 'calc(100vw - 16px)');
    placeToast();
  }

  // ===== 一步一行：今天、那一周共用 =====
  // back：撤销以后把焦点放回打勾的地方
  async function flipAndSay(s, back = () => {}, undo) {
    const to = !s.done, ok = await flip(s, undo);
    if (!ok || !alive()) return;
    if (!to) { // 检查是绿的项目步，勾去掉了后台也还算它做完
      await pulled;
      if (!alive()) return;
      if (flat.find(x => x.id === s.id)?.done) { back(); return say(`「${nameOf(s)}」的检查是绿的，还算做完`); }
    }
    back();
    const old = performance.now() - failed.at < 5000 && failed.names.size;
    say((old ? missed() + '；' : '') + `「${nameOf(s)}」${to ? '打上勾了' : '勾去掉了'}`, { bad: !!old, undo: () => {
      const s2 = flat.find(x => x.id === s.id);
      if (s2 && s2.done === to) { document.activeElement?.blur(); flipAndSay(s2, back, true); }
    } });
  }
  const brief = s => kindOf(s).name + (s.min ? ` ${s.min} 分` : '');
  function row(s, inSheet) {
    const manual = s.id && (s.kind === 'wf' || s.kind === 'iv'), link = s.ready && s.href, done = doneOf(s);
    const mark = manual
      ? h('button', { class: 'k-check', type: 'button', role: 'checkbox', 'aria-checked': String(done), 'aria-busy': saving.has(s.id) ? 'true' : null, 'aria-label': `${nameOf(s)}，做完了`, 'data-id': s.id, onclick: e => {
        const at = spotOf(e.currentTarget);
        flipAndSay(s, () => { if (open) scrim.querySelector(`[data-id="${CSS.escape(s.id)}"]`)?.focus(); else focusOn(at || from); });
      } }, h('i', null, icon('check')))
      : tip(h('span', { class: 'auto', role: 'img', 'aria-label': done ? '过关了' : '过关后自动打勾' }, done && icon('check')), done ? '过关了' : '过关后自动打勾');
    return h('div', { class: 'row' + (done ? ' done' : '') }, mark,
      h(link ? 'a' : 'span', { class: 'row-t', title: s.note || null, ...(link && visit(s.href)) }, nameOf(s)),
      !s.ready && h('small', { class: 'mark' }, '还没写好'),
      h('small', inSheet ? null : { 'data-spare': 0 }, brief(s)));
  }
  // 弹层里的清单：数据变了整份重画，焦点留在原来那一个上
  function listSheet(title, build) {
    const box = div('list'), redraw = () => {
      const i = stops(box).indexOf(document.activeElement);
      box.replaceChildren(...build().filter(Boolean));
      if (i >= 0) stops(box)[i]?.focus({ preventScroll: true });
    };
    redraw();
    popup(title, box, redraw);
  }
  const weekSheet = n => {
    const w = r.weeks.find(x => x.n === n);
    listSheet(`第 ${n} 周，${w.title}`, () => {
      const w = r.weeks.find(x => x.n === n);
      if (!w) return [emptyState({ text: '这一周从路线里拿掉了' })];
      return [w.goal && h('p', { class: 'k-note' }, `目标：${w.goal}`),
        h('p', { class: 'k-note' }, `已走 ${w.done} / ${w.total} 步，${hours(w.min_done)} / ${hours(w.min_plan)} 小时${w.optional ? '，选学，不算进总进度' : ''}`),
        w.steps.length ? div('rows', w.steps.map(s => row(s, true))) : emptyState({ text: '这周没有要学的' })];
    });
  };
  const todaySheet = () => listSheet('今天', () => [div('rows', r.today.map(s => row(s, true)))]);
  function catalog() {
    const box = div('all');
    popup('全部课', box);
    const load = async again => {
      box.replaceChildren(loadingState());
      try {
        const groups = await getJson('/api/lessons/catalog');
        box.replaceChildren(h('p', { class: 'k-note' }, `不在 ${total} 周路线里的课也从这里进`), ...groups.map(g => div('group', h('h3', null, shown(txt(g.name) || '没写栏目'), h('small', null, `学过 ${g.lessons.filter(l => l.done).length} / ${g.lessons.length}`)),
          div('rows', g.lessons.map(l => h('div', { class: 'row' + (l.done ? ' done' : '') }, h('span', { class: 'auto', role: 'img', 'aria-label': l.done ? '学过了' : '还没学' }, l.done && icon('check')), h('a', { class: 'row-t', ...visit('#/lesson?id=' + encodeURIComponent(l.id)) }, shown(txt(l.title) || txt(l.id) || '没写课名'))))))));
      } catch { box.replaceChildren(errorState({ text: '读不到课程目录，等一下再试', onRetry: () => load(true) })); }
      if (again && box.isConnected) box.querySelector('button, a')?.focus();
    };
    load();
  }

  // 放不下就少写一行：带 data-spare 的说明按号从大到小收起，直到卡里放得下；字不缩、不截
  const squeeze = b => {
    const notes = [...b.querySelectorAll('[data-spare]')], list = b.querySelector('.k-fit'), over = () => b.scrollHeight > b.clientHeight + 1 || (list && list.scrollHeight > list.clientHeight && list.firstElementChild.offsetHeight + 44 > list.clientHeight); // 清单至少露出一行，44 是「还有几步」那一行
    notes.forEach(x => { x.hidden = false; });
    // 学完的三格：名字都两行内放得下才写名字，有一个放不下就一起写类别和分钟，全名在「今天」卡里看
    const flow = b.querySelector('.flow.names'), names = flow ? [...flow.querySelectorAll('b')] : [];
    flow?.classList.remove('brief');
    b.classList.remove('tight', 'bare');
    if (names.some(x => x.offsetHeight > 41)) flow.classList.add('brief');
    for (const k of [...new Set(notes.map(x => x.dataset.spare))].sort().reverse()) if (over()) notes.forEach(x => { if (x.dataset.spare === k) x.hidden = true; });
    if (names.length && over()) flow.classList.add('brief');
    b.classList.toggle('tight', over()); // 小字都收了还差一点：手机主卡标题小一档、行距收紧
    b.classList.toggle('bare', b.classList.contains('tight') && over()); // 还差：三步只留片段时间那一行，按钮要紧
  };
  const fit = new ResizeObserver(es => es.forEach(e => squeeze(e.target)));
  const squeezeAll = () => body.querySelectorAll('.k-card-b').forEach(squeeze); // 手机上主卡和页签卡分一屏高：画完、切页签、改窗口时先排好
  addEventListener('resize', squeezeAll);
  onLeave(() => removeEventListener('resize', squeezeAll));

  // ===== 主卡：下一步 =====
  // 三步：[名字, 一句说明, 图标, 说明不能收]。做到第几步没有记录，所以都不标，不猜
  function steps(n) {
    if (n.kind === 'wf' && !n.video_url) return { list: [['读任务', '给谁用、要防住什么', 'book'], ['动手做', '卡住了问 AI 老师', 'cube'], ['检查变绿', '绿了自动打勾', 'check']] };
    if (n.video_url) return { list: [['看片段', n.clip || '核心那几分钟', 'play', !!n.clip], ['复述三句', '合上视频，用自己的话讲', 'mic'], ['打勾', '讲得出来就算过', 'check']] };
    if (n.kind === 'iv') return { list: [['先开口自答', '不看稿，讲一遍', 'mic'], ['对照要点', '漏了哪条补哪条', 'book'], ['打勾', '讲顺了就算过', 'check']] };
    const l = lessons[n.id], none = l && !l.video, quiz = l?.quiz?.length;
    return { skip: none, list: [['看视频', none ? '这课没有视频' : shown(l?.video?.title || '视频片段'), 'play'], ['读讲解', '大白话加流程图', 'book'], ['过关题', quiz ? `${quiz} 道点选题` : '点选题', 'quiz']] };
  }
  const flow = ({ skip, done, list }) => h('ol', { class: 'flow' + (done ? ' names' : ''), vars: { n: list.length } }, list.map(([name, text, ic, stay, short], i) => {
    const st = done ? 'done' : i === 0 && skip ? 'skip' : 'plain';
    return h('li', { class: `step ${st}` }, h('i', { 'data-spare': 0, ...(st !== 'plain' && { role: 'img', 'aria-label': done ? '做完了' : '跳过' }) }, glyph(done ? 'check' : ic)), h('b', null, name), short && h('b', { class: 'short' }, short), h('small', stay ? { class: 'stay' } : { 'data-spare': 1 }, text));
  }));
  const stale = (d = readDay) => d !== dayKey(); // 断线又过了半夜：手上还是那天的
  function nextCard() {
    const n = now.next, cur = now.cur, all = button({ label: '全部课', onClick: catalog });
    const shell = (meta, title, inner, ...acts) => card({ solid: true, className: 'next', body: [div('next-h', h('p', null, meta), div('btns', acts)), h('h2', null, title), inner] });
    const week = h('button', { class: 'k-btn ghost', type: 'button', onclick: () => weekSheet(cur.n) }, n?.video_url && !n.href && !r.today_done ? '本周全部' : `本周全部 ${cur.total} 步`); // 视频步有三个按钮，字短一点才排得下一行
    if (!n && r.stuck) return shell('路线', '剩下的课还没写好', h('p', { class: 'lead' }, `还没写好的：${r.weeks.map(w => [w.n, w.steps.filter(s => !s.ready && !s.done).length]).filter(x => x[1]).map(([k, c]) => `第 ${k} 周 ${c} 课`).join('，')}`), all, week);
    if (!n) return shell('路线', `${total} 周路线全部走完了`, h('p', { class: 'lead' }, '每一周的课、项目和面试都做完了。'), all);
    const go = text => h('a', { class: 'k-btn', ...visit(n.href) }, h('span', null, text), icon('go'));
    if (r.today_done) return shell(`第 ${cur.n} 周`, `${stale() ? dayName(readDay) : '今天'}的 ${r.today.length} 步学完了`, [h('p', { class: 'lead' }, [`${stale() ? '接着' : '明天'}从这里开始：${nameOf(n)}`, mins(n)].filter(Boolean).join('，')), flow({ done: true, list: r.today.slice(0, 3).map(s => [nameOf(s), kindOf(s).name, 'check', false, brief(s)]) })], n.href ? go('提前学') : button({ label: '提前学', onClick: () => weekSheet(cur.n) }), week);
    const did = text => {
      const b = button({ label: doneOf(n) ? '正在记' : text, icon: 'check', onClick: e => { const at = spotOf(e.currentTarget); flipAndSay(n, () => focusOn(at)); } });
      b.disabled = doneOf(n); // 存着、或存好了还没读到下一步：再点就成了取消
      return b;
    };
    const acts = n.href ? [go('开始学习')] : n.video_url ? [h('a', { class: 'k-btn', href: n.video_url, target: '_blank', rel: 'noopener' }, glyph('play'), h('span', null, '去看片段')), did('看完打勾')] : n.id && n.kind in KINDS ? [did('做完了')] : [];
    return shell([acts.length < 2 && '下一步', `第 ${cur.n} 周`, kindOf(n).name, mins(n)].filter(Boolean).join('，'), nameOf(n), flow(steps(n)), ...acts, week);
  }

  // ===== 路线：一周一摞，做完几步就从下往上堆几格（不管是哪几步） =====
  function routeCard() {
    const last = new Date(r.weeks.at(-1).start + 'T00:00'), t = new Date();
    last.setDate(last.getDate() + 6);
    const left = Math.max(0, Math.round((last - new Date(t.getFullYear(), t.getMonth(), t.getDate())) / 864e5)), most = Math.max(1, ...r.weeks.map(w => w.total)), named = r.weeks.some(w => w.short);
    return card({ className: 'route', title: `${total} 周路线`, note: isNaN(last) ? null : `还剩 ${left} 天，${last.getMonth() + 1} 月 ${last.getDate()} 日收官`, action: h('button', { class: 'k-link', type: 'button', onclick: catalog }, h('span', null, '全部课'), icon('go')), body: [
      h('div', { class: 'wks', vars: { most } }, r.weeks.map(w => {
        const here = w.n === r.week;
        return tip(h('button', { class: 'wk', type: 'button', 'aria-current': here ? 'step' : null, 'aria-label': `${w.n}${named && w.short ? ` ${w.short}` : ''}，第 ${w.n} 周，${w.title}，已走 ${w.done} / ${w.total} 步${here ? '，这一周' : ''}`, onclick: () => weekSheet(w.n) },
          h('span', { class: 'stack' }, w.steps.map((_, i) => h('i', { class: 'c' + (i < w.done ? ' on' : i === w.done && now.next?.week === w.n ? ' at' : '') }))), h('b', null, String(w.n)), named && h('small', null, w.short)), { title: `第 ${w.n} 周${w.short ? `，${w.short}` : ''}`, big: w.title, rows: [{ label: '已走', value: `${w.done} / ${w.total} 步` }] });
      })),
      h('p', { class: 'aim' }, h('b', null, `${r.week == null ? '最后一周' : '这周'}：${now.cur.title}`), now.cur.goal && h('span', { 'data-spare': 0 }, `目标：${now.cur.goal}`)),
    ] });
  }

  // ===== 知识球：课没增减就只装一次，打勾时改点的状态，不重画整颗 =====
  const pct = div('pct');
  let stage, nodes = [], edges, sphere = null, order = '';
  function globe() {
    const same = flat.map(s => s.id).join() === order;
    if (!same) {
      order = flat.map(s => s.id).join();
      sphere?.stop();
      sphere = null;
      const bubble = div('bubble'), web = spiral(flat.length);
      let on = null;
      bubble.hidden = true;
      stage = div('stage', bubble);
      edges = web.edges;
      nodes = flat.map((s, i) => ({ p: web.pts[i], color: '#B83A2D', group: s.week, fresh: s.done, step: s }));
      stage.onTip = (n, p) => {
        bubble.hidden = !n;
        if (!n) { on = null; return; }
        if (on !== n) {
          on = n;
          const s = n.step;
          bubble.replaceChildren(h('b', null, nameOf(s)), h('span', null, `${kindOf(s).name}，第 ${s.week} 周，${s.done ? '学过了' : s.ready ? '还没学' : '还没写好'}`), s.ready && s.href ? h('a', { class: 'k-link', ...visit(s.href) }, h('span', null, '去学'), icon('go')) : '');
        }
        bubble.style.setProperty('--x', Math.min(Math.max(p[0], 108), stage.clientWidth - 108) + 'px');
        bubble.style.setProperty('--y', p[1] + 'px');
        bubble.classList.toggle('below', p[1] < 100);
      };
    }
    nodes.forEach((n, i) => { const s = n.step = flat[i], me = s === now.next; Object.assign(n, { done: s.done, cur: me, group: s.week, label: me || (s.week !== now.next?.week && (!i || flat[i - 1].week !== s.week)) ? `第 ${s.week} 周` : '' }); });
  }
  function spin() {
    if (sphere || !stage.isConnected || !nodes.length) return;
    const here = nodes.find(n => n.cur)?.p, lat = here ? Math.asin(here[1]) : 0; // 一打开就把「下一步」转到正面；靠两头的课要多点头或抬头才看得见
    sphere = mountSphere(stage, { yaw0: here ? Math.atan2(-here[0], here[2]) - .3 : .4, nodes, edges, onTip: stage.onTip, tilt: here ? Math.max(lat - .5, Math.min(.5, lat + .3)) : .5, speed: .1, keep: () => { const s = stage.getBoundingClientRect(), all = pct.getBoundingClientRect(); return [[all.x - s.x, all.y - s.y, all.width, all.height], ...[...pct.children].map(e => { const p = e.getBoundingClientRect(); return [p.x - s.x - 8, p.y - s.y - 8, p.width + 24, p.height + 16]; })]; } });
  }
  const more = () => r.total - r.core_total; // 选学几步
  function globeCard() {
    pct.replaceChildren(h('p', { class: 'k-num' }, `${r.core_total ? Math.round(r.core_done / r.core_total * 100) : 0}%`), h('span', null, `${r.core_done} / ${r.core_total} 步`), ...(more() ? [h('span', null, `选学 ${more()} 步`)] : []));
    const core = r.weeks.filter(w => !w.optional).flatMap(w => w.steps);
    return card({ className: 'globe', title: '知识球', note: '点一个点，看是哪一课', body: [
      pct, stage,
      h('ul', { class: 'lit' }, Object.entries(KINDS).map(([k, v]) => { const xs = core.filter(s => s.kind === k); return xs.length > 0 && h('li', null, glyph(v.icon), h('span', null, v.name), h('b', null, `${xs.filter(s => s.done).length} / ${xs.length}`)); })),
    ] });
  }

  // ===== 今天 =====
  function todayCard() {
    if (!r.today.length) return card({ className: 'today', title: '今天', body: emptyState({ text: r.stuck ? '剩下的课还没写好' : '路线走完了，今天没有新课' }) });
    const did = r.today.filter(s => s.done).length;
    return card({ className: 'today', title: '今天', note: `${stale() ? `${dayName(readDay)}的清单，` : ''}${r.today.length} 步，${hours(sum(r.today, s => s.min))} 小时${did ? `，做完 ${did} 步` : ''}`, body: [
      h('div', { class: 'band', 'data-spare': 1, 'aria-hidden': 'true' }, r.today.map(s => h('i', { class: s.done ? 'on' : null, vars: { m: s.min } }, h('span', null, glyph(kindOf(s).icon))))),
      fitList(r.today.map(s => row(s)), { unit: '步', onMore: todaySheet }),
    ] });
  }

  // ===== 这周三类 =====
  function kindsCard() {
    const cur = now.cur, groups = Object.entries(KINDS).map(([k, v]) => { const xs = cur.steps.filter(s => s.kind === k); return { ...v, xs, plan: sum(xs, s => s.min), done: sum(xs, s => (s.done ? s.min : 0)), up: xs.find(s => !s.done) }; });
    return card({ className: 'kinds', title: '这周学了哪几类', note: `第 ${cur.n} 周`, body: div('split-row',
      splitDial({ groups, per: 10, big: hours(cur.min_done), unit: `/ ${hours(cur.min_plan)} 小时`, label: `这周学了 ${hours(cur.min_done)} 小时，共 ${hours(cur.min_plan)} 小时` }),
      h('ul', null, groups.map((g, i) => h('li', null, glyph(g.icon), h('span', null, g.name), h('b', null, g.xs.length ? `${g.xs.filter(s => s.done).length} / ${g.xs.length}` : '没有'), g.xs.length > 0 && h('small', { 'data-spare': i }, g.up ? `下一个：${nameOf(g.up)}` : '这周的做完了'))))) });
  }

  // ===== 要回头看：按隔几天问一次分格，一张卡一小片，这一轮答过的变实心 =====
  let due, dueDay = day, dueBad = false, round = [], grades = 0; // due：接口给的；round：这一轮答过的
  const sent = new Map(); // 答了、回包还没到的：不再问，免得记两次
  const todo = () => (due?.cards || []).filter(c => !sent.has(c.id)).slice(0, Math.max(0, ROUND - round.length - sent.size));
  const later = () => (due ? Math.max(0, due.due_total - due.broken - sent.size - todo().length) : 0); // 接口一次最多给 20 张，总数以 due_total 为准
  const dueCard = () => { const c = dueBody(); if (due || dueBad) c.querySelector('h2').tabIndex = -1; return c; }; // 没有题时焦点落在标题上；还在读时不让它接走焦点
  function dueBody() {
    if (!due) return card({ className: 'due', title: '要回头看', state: dueBad ? 'error' : 'loading', message: dueBad || '读不到回测卡，稍后会自动再试', onRetry: async () => {
      dueBad = false; draw(); await loadDue();
      if (!alive() || document.activeElement !== document.body) return; // 人已经走到别处，不抢
      const c = body.querySelector('.due'); (c.querySelector('button') || c.querySelector('h2'))?.focus({ preventScroll: true });
    } });
    const left = todo(), cards = [...[...round, ...sent.values()].map(c => ({ ...c, answered: true })), ...left], lost = due.broken > 0 && `有 ${due.broken} 张读不出来`, old = stale(dueDay) ? dayName(dueDay) : '';
    if (!cards.length) return card({ className: 'due', title: '要回头看', body: emptyState({ text: (lost && lost + (later() ? `，后面还有 ${later()} 张，要等这些修好才取得到` : '')) || (old ? `${old}没有要回头看的，今天的还没读到` : '没有要回头看的') }) });
    return card({ className: 'due', title: '要回头看', note: left.length ? `${old ? `${old}读到` : '今天'} ${left.length} 张${later() ? `，后面还有 ${later()} 张` : ''}` : sent.size ? '正在记' : lost && later() ? `后面还有 ${later()} 张` : `${old || '今天'}的答完了`, body: [
      h('div', { class: 'box', role: 'img', 'aria-label': INTERVALS.map((d, k) => `隔 ${d} 天的 ${cards.filter(c => c.stage === k).length} 张`).join('，') }, INTERVALS.map((d, k) => h('div', null, h('span', null, cards.filter(c => c.stage === k).map(c => h('i', { class: 'bit' + (c.answered ? ' on' : '') }))), h('small', null, `隔 ${d} 天`)))),
      lost && h('p', { class: 'lost' }, lost),
      left.length ? h('p', { class: 'ask', 'data-spare': 0 }, prose(left[0].q.split(FENCE).filter((_, k) => k % 2 === 0).join(' ')).replace(/`/g, '')) : h('p', { class: 'ask' }, '答对的隔更久再问，答错的明天再来。'),
      left.length > 0 && button({ label: '开始回测', icon: 'sync', onClick: () => quiz(todo()) }),
    ] });
  }
  async function loadDue() {
    let got;
    try {
      for (;;) { // 读的时候又记了一张，读到的可能还带着它：重读
        const before = grades;
        got = await getJson('/api/learn/due?limit=20');
        if (before === grades) break;
      }
    } catch { got = null; }
    if (!alive()) return;
    if (got?.error === '复习记录读不出来') {
      due = null; dueBad = '复习记录读不出来，稍后会自动再试'; draw(); return;
    }
    // 样子不对也算没读到：没有清单、总数不是数或是负的、总数大于 0 却一张没给
    if (!Array.isArray(got?.cards) || !(got.due_total >= 0) || (!got.cards.length && got.due_total > 0)) { if (!due) { dueBad = '读不到回测卡，稍后会自动再试'; draw(); } return; } // 旧的留着，下次再读
    const all = got.cards, good = all.filter(askable);
    got = { ...got, cards: good.map(c => ({ ...c, stage: num(c.stage) })), broken: all.length - good.length };
    const again = round.length >= ROUND && good.length > 0, fresh = stale(dueDay); // 这一轮满了还有到期的：开下一轮
    dueDay = dayKey();
    if (again) round = [];
    if (!again && !fresh && JSON.stringify(got) === JSON.stringify(due)) return;
    due = got; dueBad = false;
    draw();
  }
  function quiz(list) {
    let i = 0, right = 0, refill = null;
    const box = div('quiz'), end = () => {
      const rest = todo();
      box.replaceChildren(h('p', { class: 'q' }, `这一轮做完了，${list.length} 张里稳过 ${right} 张`), h('p', { class: 'k-note' }, `稳过的隔更久再问，卡壳的明天再来。${rest.length ? '后面还有到期的。' : ''}`),
        div('btns', ...(rest.length ? [button({ label: '接着答', icon: 'sync', kind: 'primary', onClick: () => { list = rest; i = right = 0; ask(); } })] : []), button({ label: '回到学习页', kind: rest.length ? 'secondary' : 'primary', onClick: closeModal })));
      box.querySelector('button').focus();
    }, ask = () => {
      if (i >= list.length) {
        end();
        refill?.then(() => box.isConnected && i >= list.length && end());
        return;
      }
      const c = list[i], after = div('after'), src = shown(txt(c.source_title)).split(' · ').pop() || '没写是哪一课'; // 费曼卡的标题带前缀
      const settle = async ok => {
        after.querySelector('.miss')?.remove();
        let g;
        sent.set(c.id, c);
        if (alive()) draw();
        try {
          const res = await postJson('/api/learn/due/grade', { id: c.id, ok });
          if (!res.ok) throw new Error('grade ' + res.status);
          g = await res.json();
          if (g?.ok !== true) throw new Error('grade not ok');
        } catch {
          sent.delete(c.id);
          if (alive()) draw();
          if (!box.isConnected) return (alive() ? say : toast)(`「${src}」那张回测没记上，下次还会问`, { bad: true });
          after.append(h('div', { class: 'miss', role: 'alert' }, h('p', null, '这张没记上，答案还在。'), button({ label: '再记一次', icon: 'sync', onClick: () => settle(ok) })));
          return;
        }
        sent.delete(c.id);
        grades++;
        const passed = Number.isFinite(g.streak) ? g.streak > 0 : ok; // 同一张同一天记第二次，后端回的是第一次的结果
        if (passed) right++;
        round.push(c);
        if (due) due = { ...due, due_total: due.due_total - 1, cards: due.cards.filter(x => x.id !== c.id) };
        const [, mm, dd] = txt(g.next_due).split('-').map(Number), when = dd ? `（${mm} 月 ${dd} 日）` : '';
        after.append(h('p', { class: 'verdict' }, (passed === ok ? '' : '这张今天记过一次，按第一次的算：') + (!passed ? `记下了，明天${when}再问一次` : g.days ? `稳过，${g.days} 天后${when}再问` : '稳过，隔更久再问')),
          h('p', { class: 'k-note' }, `出处：${src} `, c.href && h('a', { class: 'k-link', ...visit(c.href) }, h('span', null, '回原课'), icon('go'))),
          button({ label: i + 1 < list.length ? '下一张' : '完成这一轮', kind: 'primary', onClick: () => { rest('sheet'); i++; ask(); } }));
        if (alive()) { draw(); refill = loadDue(); }
        if (box.isConnected) after.querySelector('.primary').focus();
      };
      const mcq = c.mode === 'mcq';
      const answer = mcq
        ? div('opts', c.choices.map((t, k) => h('button', { class: 'opt', type: 'button', onclick: e => {
          const ok = k === c.correct_idx;
          [...e.currentTarget.parentNode.children].forEach((b, j) => { b.disabled = true; if (j === c.correct_idx) { b.classList.add('right'); b.prepend(icon('check')); } });
          if (!ok) { e.currentTarget.classList.add('wrong'); e.currentTarget.prepend(icon('close')); }
          after.append(h('p', null, `${ok ? '答对了。' : '答错了。'}${prose(c.explain)}`));
          settle(ok);
        } }, h('span', null, prose(t)))))
        : button({ label: '先在脑中想 10 秒，再揭晓答案', onClick: e => {
          e.currentTarget.remove();
          const acts = div('btns', button({ label: '稳过，拉长间隔', icon: 'check', kind: 'primary', onClick: () => { acts.remove(); settle(true); } }), button({ label: '卡壳了，明天再问', onClick: () => { acts.remove(); settle(false); } }));
          after.append(...[h('p', null, `正确答案：${prose(c.answer)}`), c.explain && h('p', { class: 'k-note' }, prose(c.explain)), c.wrong_before && h('p', { class: 'k-note' }, `上次你答的是「${prose(c.wrong_before)}」`), acts].filter(Boolean));
          acts.querySelector('button').focus();
        } });
      box.replaceChildren(h('p', { class: 'k-note' }, `第 ${i + 1} / ${list.length} 张，${mcq ? '选择题' : c.kind === 'feynman' ? '讲给别人听' : '问答题'}，答完再告诉你是哪一课`), div('q', c.q.split(FENCE).map((x, k) => (k % 2 ? h('pre', null, x.trimEnd()) : x.trim() && h('p', null, prose(x.trim()))))), answer, after);
      if (box.isConnected) box.querySelector('button')?.focus();
    };
    ask();
    popup('今天的回测', box);
    box.querySelector('button')?.focus();
  }

  // ===== 拼起来 =====
  // 主卡打完勾就换成下一课、弹层换到下一题：连点的第二下会落在新的按钮上，或落到遮罩上把弹层关掉
  let tapped = { x: -99, y: -99, until: 0 };
  const guard = e => {
    // 换题后半秒只挡键盘连按（焦点自动落在新选项上）；鼠标手指由「同一处」挡
    const t = performance.now(), ours = e.target.closest('.pg-learn, #scrim'), same = e.detail > 0 && t < tapped.until && Math.hypot(e.clientX - tapped.x, e.clientY - tapped.y) < 20;
    if (same || (resting('next') && e.target.closest('.next')) || (e.detail === 0 && resting('sheet') && scrim.contains(e.target))) { e.preventDefault(); e.stopPropagation(); return; }
    if (ours && e.detail > 0) tapped = { x: e.clientX, y: e.clientY, until: t + REST };
  };
  document.addEventListener('click', guard, true);
  onLeave(() => document.removeEventListener('click', guard, true));
  function draw() {
    flat = r.weeks.flatMap(w => w.steps.map(s => Object.assign(s, { week: w.n })));
    total = r.weeks.at(-1).n; // 周号可能跳号，不数个数
    now = { next: r.next && (flat.find(s => s.id === r.next.id) || r.next), cur: r.weeks.find(w => w.n === r.week) || r.weeks.at(-1) };
    const n = now.next, id = n?.id ?? '';
    if (drawnNext != null && drawnNext !== id) rest('next');
    drawnNext = id;
    if (n?.kind === 'ai' && n.ready && !r.today_done && n.id && !(n.id in lessons)) {
      lessons[n.id] = undefined;
      getJson('/api/lesson/' + encodeURIComponent(n.id)).then(l => { lessons[n.id] = l; }, () => { lessons[n.id] = null; }).then(() => alive() && draw());
    }
    note.textContent = r.week == null ? '' : `第 ${r.week} 周，共 ${total} 周`;
    const at = spotOf(document.activeElement);
    hideTip();
    globe();
    body.replaceChildren(nextCard(), tabs, routeCard(), globeCard(), todayCard(), kindsCard(), dueCard());
    spin();
    const cv = stage.querySelector('canvas'); // 读屏名写在画布上，气泡里的「去学」才念得到
    cv?.setAttribute('role', 'img');
    cv?.setAttribute('aria-label', `知识球：全部 ${r.total} 步，已点亮 ${r.done} 步${more() ? `，其中选学 ${more()} 步` : ''}。拖动能转，点一个点看是哪一课`);
    open?.redraw?.();
    focusOn(at);
    fit.disconnect();
    squeezeAll();
    body.querySelectorAll('.k-card-b').forEach(b => fit.observe(b));
  }
  async function pull() {
    let got;
    try { got = await read(); } catch { return; } // 断线：旧内容留着，下次再读
    if (!alive()) return;
    if (got.error) { if (!open) rerun(); return; }
    if (!got.weeks.length) return;
    const fresh = stale();
    readDay = dayKey();
    if (!fresh && JSON.stringify(got) === JSON.stringify(last)) return;
    last = structuredClone(got);
    r = got;
    draw();
  }
  let last = structuredClone(r); // 接口上次给的原样；r 会被本地打的勾改动
  const commit = (id, done) => {
    for (const s of [...flat, ...r.today]) if (s.id === id) s.done = done;
    last = null; // 重取回来的不管一不一样都重画
  };
  view = { draw, commit, pull, say };

  let wipKnown = false;
  const paintWip = async () => {
    let name = localStorage.getItem('wb-wip-course');
    try { name ||= [...await getJson('/api/review/weights')].sort((a, b) => b.weight - a.weight)[0]?.name; } catch { return; } // 读不到就先只留去课程页的链接
    wipKnown = true;
    if (name) { wip.firstChild.textContent = `主攻：${name}`; wip.href = '#/review?c=' + encodeURIComponent(name); }
  };

  draw();
  paintWip();
  loadDue();
  live(['map'], () => { pull(); loadDue(); });
  every(() => { // 事件流断了时的后备；没读到的几样也在这里再读
    if (day !== dayKey()) { day = dayKey(); round = []; draw(); } // 先照实写成那天的，下面读到今天的再换
    for (const id in lessons) if (lessons[id] === null) { delete lessons[id]; draw(); }
    if (!wipKnown) paintWip();
    pull();
    loadDue();
  }, 60000);
  onLeave(() => {
    view = null;
    sphere?.stop();
    fit.disconnect();
    removeEventListener('popstate', onpop);
    if (bubbleBox) {
      if (!bubbleBox.classList.contains('bad')) { bubbleBox.classList.remove('open'); bubbleBox.inert = true; }
      bubbleBox.classList.remove('pg-learn');
      document.body.append(bubbleBox);
    }
  });
}
