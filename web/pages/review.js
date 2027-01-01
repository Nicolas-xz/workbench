import { afterSheet, temporarySheet } from '../sheet-history.js';
import { shown, tidy, getJson, postJson, openModal, closeModal, pad2, svgEl, lsRawGet, lsRawSet, lsDel } from '../ui.js';
import { every, live, onLeave, retryLater } from '../app.js';
import { h, icon, card, dial, segmented, toast } from '../kit.js';

// 课程页 #/review（定稿样页 12-27）：主卡「下一章」+ 章节路径；复习总览、全部章节、全部课程、没弄懂的问题、老师的话。
// 手机上四个页签。一门课只有一份章节清单（复习进度.md），勾写回笔记。中文写，关键词后面标法语。

const label = t => tidy(shown(t || '')).replace(/`/g, '').trim();
const short = n => n.replace(/^\d{4}-\d{2}-\d{2}｜[^｜]+｜/, '');
const div = (cls, ...kids) => h('div', { class: cls }, ...kids);
const btn = (cls, onclick, ...kids) => h('button', { type: 'button', class: cls, onclick }, ...kids);
const link = (cls, href, ...kids) => h('a', { class: cls, href }, ...kids);
const fr = text => h('small', { lang: 'fr' }, text);
const noteHref = n => '#/note?n=' + encodeURIComponent(n);
const unquote = t => (t || '').replace(/^\s*"([\s\S]*)"\s*$/, '$1');
const date = d => (d == null ? '考试日期还没填' : d < 0 ? '已考完' : d === 0 ? '今天' : d + ' 天后');
const ratio = c => c.items.filter(x => x.it.done).length / (c.items.length || 1);
const percent = c => Math.round(ratio(c) * 100) + '%';
const next = c => c.items.find(x => !x.it.done);
const wide = () => !matchMedia('(max-width:820px)').matches;

// ---------- 写入：放在模块里，切走再回来也记得。整份清单是读改写的，所以全页排成一队 ----------
const pending = new Map(), failed = new Map(), resolving = new Map(), resolved = new Map();
let seq = 0, chain = Promise.resolve(), writes = 0, view = null;
const keyOf = x => [x.path, x.it.line_no, x.it.text].join('\n');

function sendResolve(id) {
  if (resolved.has(id)) return Promise.resolve({ ok: true });
  if (!resolving.has(id)) resolving.set(id, postJson(`/api/log/questions/${id}/resolve`, {}).catch(() => null).then(res => { resolving.delete(id); if (res?.ok) resolved.set(id, ++seq); return res; }));
  return resolving.get(id);
}

function save(x, want, undo) {
  const key = keyOf(x), name = `${x.course} · ${label(x.it.text)}`;
  if (pending.has(key)) return;
  pending.set(key, want);
  failed.delete(key);
  writes++;
  view?.draw();
  chain = chain.then(async () => {
    const res = await postJson('/api/review/toggle', { path: x.path, line_no: x.it.line_no, text: x.it.text, done: want }).catch(() => null);
    if (res?.ok) view?.commit(key, want);
    pending.delete(key);
    writes++;
    view?.draw();
    if (!res?.ok) {
      const why = res?.status === 409 ? `文件刚被改过，已按最新内容刷新，请再勾一次：${name}` : `没保存成功，已撤回这一勾：${name}`;
      failed.set(key, { x, want, undo, why, stale: res?.status === 409 });
      if (view) { view.draw(); view.refresh(); } else toast(why, { bad: true });
    } else if (view) toast(`${name} ${want ? (undo ? '已撤销，仍是完成' : '已标记完成') : '已撤销标记'}`, undo ? {} : { undo: () => save(x, !want, true) });
  }).catch(e => console.error(e));
}

// ---------- 版面量测 ----------
function fitExams(area) {
  if (!area.clientHeight) return;
  const rows = [...area.querySelectorAll('.exam')], more = area.querySelector('.more-exams'), list = area.querySelector('.exams');
  if (!more) return;
  rows.forEach(e => { e.hidden = false; });
  list.style.paddingBottom = '';
  if (wide()) {
    more.hidden = false;
    more.textContent = '共 ' + rows.length + ' 场';
    const seen = rows.filter(e => e.offsetHeight);
    while (seen.length > 1 && list.scrollHeight > list.clientHeight + 1) seen.pop().hidden = true;
    if (list.scrollHeight > list.clientHeight) list.style.paddingBottom = '6px';
    more.hidden = rows.every(e => e.offsetHeight);
    return;
  }
  more.hidden = true;
  if (area.scrollHeight <= area.clientHeight + 1) return;
  more.hidden = false;
  let visible = rows.length;
  while (visible && area.scrollHeight > area.clientHeight + 1) {
    const y = rows[visible - 1].offsetTop;
    let first = visible - 1;
    while (first && rows[first - 1].offsetTop === y) first--;
    rows.slice(first, visible).forEach(e => { e.hidden = true; });
    visible = first;
  }
  more.textContent = '还有 ' + (rows.length - visible) + ' 场';
}
function fitTips(tips) {
  const body = tips.querySelector('.k-card-b'), note = body.querySelector('.teacher'), full = tips.querySelector('.full-note'), area = tips.closest('.extra');
  if (!area || !body.clientHeight) return;
  area.style.removeProperty('--tips-over');
  body.classList.remove('clipped');
  if (note) { note.hidden = false; note.classList.remove('clamped'); note.style.removeProperty('--lines'); }
  if (full) full.hidden = true;
  if (wide()) {
    if (body.scrollHeight <= body.clientHeight + 1 || !full) return;
    const hasExtra = !!body.querySelector('.lessons, .project-note, .step');
    full.hidden = false;
    if (note) {
      const lh = parseFloat(getComputedStyle(note).lineHeight) || 18, top = Math.max(0, note.getBoundingClientRect().top - body.getBoundingClientRect().top);
      let lines = Math.floor((body.clientHeight - top + 1) / lh);
      if (lines >= 1) {
        note.classList.add('clamped');
        note.style.setProperty('--lines', lines);
        while (lines > 1 && body.scrollHeight > body.clientHeight + 1) note.style.setProperty('--lines', --lines);
      } else note.hidden = true;
    }
    if (!hasExtra && body.scrollHeight > body.clientHeight + 1) body.classList.add('clipped');
    return;
  }
  const over = () => body.scrollHeight - body.clientHeight;
  if (note && full && over() > 1) { note.hidden = true; full.hidden = false; }
  if (over() > 1) area.style.setProperty('--tips-over', over() + 'px');
}
function fitQuestions(qa) {
  const body = qa.querySelector('.k-card-b'), area = qa.closest('.extra');
  if (!area || !qa.offsetHeight) return;
  const rows = [...body.querySelectorAll('.question')], fits = () => body.scrollHeight <= body.clientHeight + 1, focused = qa.querySelector('.more') === document.activeElement;
  qa.querySelector('.more')?.remove();
  rows.forEach(row => { row.hidden = false; row.classList.remove('short'); });
  if (!rows.length || fits()) return;
  let count = rows.length;
  const more = btn('more', () => qa.openRest(short ? 0 : count));
  qa.querySelector('header').append(more);
  while (count > 1 && !fits()) rows[--count].hidden = true;
  const short = !fits();
  if (short) {
    rows[0].classList.add('short');
    for (let n = 3; n && !fits(); n--) rows[0].style.setProperty('--lines', n);
  }
  if (count === 1 && body.scrollHeight > body.clientHeight && !wide()) {
    const lack = body.getBoundingClientRect().top + body.scrollHeight + parseFloat(getComputedStyle(qa).paddingBottom) - qa.getBoundingClientRect().bottom;
    area.style.gridTemplateRows = 'minmax(0,1fr) ' + (area.querySelector('.rv-tips').offsetHeight - Math.ceil(lack) - 1) + 'px';
  }
  more.textContent = count < rows.length ? '还有 ' + (rows.length - count) + ' 条' : '看全文';
  if (focused) more.focus({ preventScroll: true });
}
function fitExtra(area) {
  area.style.removeProperty('grid-template-rows');
  fitTips(area.querySelector('.rv-tips'));
  fitQuestions(area.querySelector('.questions'));
}
function revealCurrent(list) {
  const cur = list.querySelector('.current'); if (!cur) return;
  const row = cur.getBoundingClientRect(), box = list.getBoundingClientRect();
  if (row.top < box.top || row.bottom > box.bottom) list.scrollTop += (cur.previousElementSibling || cur).getBoundingClientRect().top - box.top;
}
function fitHero(body) {
  const path = body.querySelector('.segments');
  if (path) {
    path.hidden = false;
    if (body.scrollHeight > body.clientHeight + 1) path.hidden = true;
  }
}

// 章节路径：30 章以内全画，再多只开 9 章的窗，两头写还有几章
function chapterPath(course, current) {
  const total = course.items.length;
  if (!total) return null;
  const center = current ? course.items.indexOf(current) : total - 1;
  const offset = total > 30 ? Math.max(0, Math.min(center - 4, total - 9)) : 0;
  const items = total > 30 ? course.items.slice(offset, offset + 9) : course.items;
  const path = h('div', { class: 'segments' + (items.length > 12 ? ' dense' : '') + (total > 30 ? ' window' : ''), role: 'img',
    'aria-label': items.map((x, i) => (offset + i + 1) + (x.it.done ? ' 已完成' : x === current ? ' 当前' : ' 待完成')).join('，') });
  if (total > 30) path.append(h('small', { class: 'rv-rest before' }, '前 ' + offset + ' 章'), h('small', { class: 'rv-rest after' }, '后 ' + (total - offset - items.length) + ' 章'));
  const svg = svgEl('svg', { viewBox: '0 0 1000 100', preserveAspectRatio: 'none' });
  path.append(svg);
  const height = t => 50 + 18 * Math.cos(Math.PI * 3 * t);
  for (let i = 0; i <= items.length; i++) {
    const t = i / items.length, x = t * 1000, y = height(t), item = items[i];
    if (i) {
      const prev = (i - 1) / items.length, mid = (prev + t) * 500;
      svg.append(svgEl('path', { d: `M${prev * 1000} ${height(prev)} C${mid} ${height(prev)} ${mid} ${y} ${x} ${y}`, 'stroke-dasharray': !items[i - 1].it.done && '3 4' }));
    }
    const cls = !item ? 'rv-goal' : item.it.done ? 'finished' : item === current ? 'now' : 'future';
    path.append(h(item ? 'i' : 'span', { class: cls, vars: { x: t * 100 + '%', y: y + '%' }, title: item ? label(item.it.text) : course.project ? '项目完成' : '考试' },
      !item ? icon(course.project ? 'check' : 'plan') : item.it.done ? icon('check') : item === current ? pad2(offset + i + 1) : null));
  }
  return path;
}

const teacherText = text => h('p', { class: 'teacher' }, shown(text).split(/\*\*([^*]+)\*\*/g).map((part, i) => (i % 2 ? h('strong', null, part) : part)));

let guard = null, last = 0;
const sameTap = e => e.detail && guard && e.timeStamp - guard.timeStamp < 500 && Math.hypot(e.clientX - guard.clientX, e.clientY - guard.clientY) < 40;
addEventListener('mousedown', e => { if (sameTap(e)) e.preventDefault(); }, true);
addEventListener('click', e => {
  const burst = e.timeStamp - last < 300;
  if (e.detail) last = e.timeStamp;
  if (sameTap(e)) {
    if (burst) guard = e;
    e.preventDefault();
    e.stopImmediatePropagation();
    return;
  }
  if (!e.detail) return;
  guard = e.target.closest?.('.pg-review button,.rv-stack button') ? e : null;
}, true);

function openSheet(title, body, back) {
  const scrim = document.getElementById('scrim');
  let done;
  openModal([h('button', { type: 'button', class: 'x pg-review-x', 'aria-label': '关闭', onclick: () => closeModal() }, '×'), h('h2', { class: 'pg-review-t' }, title), div('pg-review pg-review-sheet k-app', body)]);
  scrim.ariaLabel = title;
  const finish = temporarySheet(closeModal);
  scrim.addEventListener('closed', () => {
    scrim.ariaLabel = '详情';
    finish();
    afterSheet(() => { done?.(); if (document.activeElement === document.body) back(); });
  }, { once: true });
  return then => { done = then; closeModal(); };
}

export async function render(root, alive, q) {
  const state = div('pg-review pg-page k-app fit');
  state.append(card({ body: h('p', { role: 'status' }, '正在读取复习进度') }));
  root.append(state);

  const readReview = async () => {
    for (;;) {
      const before = writes, got = await getJson('/api/review');
      if (before === writes) return got;
    }
  };
  const readWeights = () => getJson('/api/review/weights').catch(() => null);
  const readLines = () => getJson('/api/lessons/catalog').catch(() => null);
  let data, weights, lines;
  try {
    [data, weights, lines] = await Promise.all([readReview(), readWeights(), readLines()]);
  } catch {
    if (alive()) {
      state.replaceChildren(card({ state: 'error', message: '读不到复习进度，稍后会自动再试', onRetry: () => dispatchEvent(new HashChangeEvent('hashchange')) }));
      retryLater();
    }
    return;
  }
  if (!alive()) return;

  let sel = q?.get('c') || null, tab = 'chapters', focus = lsRawGet('wb-wip-on') === '1', drawnCourse = null, asks = 0, marked = -Infinity;
  const questions = new Map(), asked = new Set(), unread = new Set(), asking = new Set(), q$ = s => state.querySelector(s);
  const note = h('small', { class: 'pg-review-note' });
  document.getElementById('ptitle').after(note);

  function courses() {
    const files = new Map();
    for (const f of data) files.set(f.name, [...(files.get(f.name) || []), f]);
    const ws = weights || [], named = new Set(ws.map(w => w.name)), total = ws.reduce((a, w) => a + w.weight, 0);
    const all = [...ws, ...[...files.keys()].filter(n => !named.has(n)).map(name => ({ name, weight: 0, code: '', where: '', project: false }))];
    const list = all.map(w => {
      const fs = files.get(w.name) || [], ds = fs.map(f => f.days_left).filter(d => d != null), up = ds.filter(d => d >= 0);
      const code = (w.code || '').replace(/^[A-Z0-9]+(\s+|$)/, '');
      const items = fs.flatMap(f => f.items.map(it => {
        const x = { it, path: f.path, course: w.name }, want = pending.get(keyOf(x));
        if (want != null) x.it = { ...it, done: want };
        return x;
      }));
      return {
        name: w.name, weight: w.weight, listed: named.has(w.name), share: total ? Math.round(100 * w.weight / total) : 0, project: w.project, where: w.where,
        fr: /[A-Za-zÀ-ÿ]/.test(code) && code !== w.name ? code : '', has: fs.length > 0, items,
        days: up.length ? Math.min(...up) : ds.length ? Math.max(...ds) : null,
        exam_note: fs.map(f => unquote(f.exam_note)).filter(Boolean).join(' '),
        status: fs.map(f => f.status).find(Boolean) || '', next_step: fs.map(f => f.next_step).find(Boolean) || '',
        line: (lines || []).find(l => fs.some(f => f.line === l.line)), lineUnread: !lines && fs.some(f => f.line), notes: fs.flatMap(f => f.notes || []),
      };
    });
    const days = c => (c.days != null && c.days >= 0 ? c.days : 1e6);
    return list.sort((a, b) => b.weight - a.weight || days(a) - days(b));
  }
  const queueOf = all => all.filter(next).sort((a, b) => a.project - b.project || b.weight - a.weight || ratio(a) - ratio(b));
  const chosen = all => all.find(x => x.name === sel) || queueOf(all)[0] || all[0];

  function choose(name) {
    sel = queueOf(courses())[0]?.name === name ? null : name;
    history.replaceState(history.state, '', '#/review' + (sel ? '?c=' + encodeURIComponent(sel) : ''));
    tab = 'chapters'; draw();
    q$(wide() ? '.next h2' : '.chapters h2')?.focus({ preventScroll: true });
  }
  function mark() {
    if (performance.now() - marked < 350) return;
    marked = performance.now();
    const c = chosen(courses()), n = c && next(c);
    if (n) save(n, true);
  }
  async function resolve(item, name) {
    if (asking.has(item.id)) return false;
    asking.add(item.id);
    const res = await sendResolve(item.id);
    asking.delete(item.id);
    if (!res?.ok) { toast(`没记上，这个问题还在：${name} · ${shown(item.title)}，可以再点一次`, { bad: true }); return false; }
    questions.set(name, (questions.get(name) || []).filter(y => y.id !== item.id));
    if (alive()) { draw(); toast(`${name} · ${shown(item.title)} 已标记为弄懂了`); }
    return true;
  }
  const question = (y, name, after) => div('question',
    div('rv-text', h('span', null, shown(y.title)), h('small', null, [y.day, y.note && shown(y.note)].filter(Boolean).join(' · '))),
    h('button', { type: 'button', class: 'resolve', 'data-key': 'resolve' + y.id, onclick: async e => {
      const at = [...e.currentTarget.closest('.pg-review').querySelectorAll('.resolve')].indexOf(e.currentTarget);
      if (await resolve(y, name)) after(at);
    } }, '弄懂了'));
  const focusAt = (box, at) => { const all = box.querySelectorAll('.resolve'); (all[at] || all[all.length - 1] || q$('.questions h2'))?.focus(); };

  const observer = new ResizeObserver(entries => {
    for (const { target } of entries) {
      if (target.matches('.overview')) fitExams(target);
      else if (target.closest('.hero')) fitHero(target);
      else fitExtra(target.closest('.extra'));
    }
  });

  const failBox = h('ul', { class: 'pg-review pg-review-fails k-app', role: 'alert', 'data-scroll-ok': '' }), stack = div('rv-stack');
  let shownFails = '';
  const adopt = () => { const t = document.querySelector('body > .k-toast'); if (t) stack.append(t); };
  const adopter = new MutationObserver(adopt);
  adopter.observe(document.body, { childList: true });
  document.body.append(stack);
  adopt();
  function paintFails() {
    const now = JSON.stringify([...failed.keys()]);
    if (now === shownFails) return;
    shownFails = now;
    failBox.replaceChildren(...[...failed].map(([key, f]) => h('li', null, h('span', null, f.why),
      !f.stale && btn('retry', () => save(f.x, f.want, f.undo), '再试一次'),
      btn('ok', () => { failed.delete(key); paintFails(); }, '知道了'))));
    if (failed.size) stack.prepend(failBox); else failBox.remove();
  }

  function draw() {
    observer.disconnect();
    const scroll = q$('.chapter-list')?.scrollTop || 0, across = q$('.tiles')?.scrollTop || 0;
    const key = state.contains(document.activeElement) ? document.activeElement.dataset.key : null, all = courses();
    note.replaceChildren(all.length && !weights?.length ? '没读到 课程权重.md，先按有清单的课列出来' : fr('Révisions'));
    if (!all.length) return state.replaceChildren(card({ state: 'empty', message: '还没有复习清单，在课程文件夹里添加 复习进度.md。' }));
    const noWeights = !weights?.length, queue = queueOf(all), auto = queue[0], c = chosen(all), pin = lsRawGet('wb-wip-course');
    const main = [...new Set([...all.filter(x => x.name === pin), ...queue.filter(x => !x.project)])].slice(0, 2);
    const n = next(c), count = c.items.filter(x => x.it.done).length, unit = c.project ? '件' : '章', total = c.items.length, qs = questions.get(c.name) || [];
    const listed = all.filter(x => !x.project && x.items.length), items = listed.flatMap(x => x.items), weight = listed.reduce((s, x) => s + x.weight, 0);
    const value = weight ? listed.reduce((s, x) => s + x.weight * ratio(x), 0) / weight : null;
    const exams = all.filter(x => !x.project && x.days != null && x.days >= 0).sort((a, b) => a.days - b.days);
    state.classList.toggle('longname', all.some(x => x.name.length > 14));

    const hero = card({ solid: true, className: 'hero' + (c.name.length > 14 || (n && label(n.it.text).length > 14) ? ' wide' : '') + (n && label(n.it.text).length > 30 ? ' long' : ''), body: [
      div('who', icon('course'), h('h2', null, c.name), fr(c.fr), auto && c !== auto && btn('back', () => choose(auto.name), '回到推荐')),
      div('lead', div('next', h('p', null, n ? '第 ' + pad2(c.items.indexOf(n) + 1) + ' ' + unit : '复习进度'),
        h('h2', { class: 'limited', tabindex: -1 }, n ? label(n.it.text) : total ? (auto ? '这门已完成' : '全部复习完') : c.has ? '清单还没有章节' : '还没有复习清单')),
      !c.project && div('countdown', c.days > 0 ? ['距考试', h('b', null, String(c.days)), '天'] : c.days === 0 ? [h('b', null, '今天'), '考试'] : date(c.days))),
      div('actions', n?.it.link && link('start', noteHref(n.it.link), '开始复习', icon('go')),
        n && h('button', { type: 'button', class: 'mark', 'data-key': 'mark', onclick: e => { if (e.detail < 2) mark(); }, onkeydown: e => { if (e.repeat) e.preventDefault(); } }, icon('check'), c.project ? '这件做完了' : '标记已复习'),
        !n && c.items[0]?.it.link && link('start', noteHref(c.items[0].it.link), '回看笔记', icon('go'))),
      chapterPath(c, n),
      div('stats', c.project ? '项目' : noWeights ? '权重未提供' : c.listed ? '权重 ' + c.share + '%' : '权重未填',
        h('span', null, total ? (c.project ? '已完成 ' : '已复习 ') + count + ' / ' + total + ' ' + unit + ' · ' + percent(c) : '还没有章节')),
    ] });

    const examRow = (x, go) => btn('exam', go, x.name, h('span', null, date(x.days)));
    const moreExams = h('button', { type: 'button', class: 'more-exams', hidden: true, onclick: () => {
      let close = null;
      close = openSheet('全部考试', div('all-exams', exams.map(x => examRow(x, () => close(() => choose(x.name))))), () => q$('.more-exams')?.focus());
    } });
    const overview = div('overview',
      value == null ? div('weight-note', noWeights ? '缺少课程权重，无法计算加权进度。' : '没有可加权的章节。') : dial({ value, label: '加权进度' }),
      div('exams', div('heading', icon('plan'), '最近考试', moreExams), exams.length ? exams.map(x => examRow(x, () => choose(x.name))) : all.some(x => x.days != null) ? '没有要考的了' : '考试日期都还没填'));
    const summary = card({ className: 'summary', title: '复习总览', note: fr('bilan'),
      action: h('p', null, items.length ? '已复习 ' + items.filter(x => x.it.done).length + ' / ' + items.length + ' 章' : '还没有章节'), body: overview });

    const list = div(c.items.some(x => label(x.it.text).length > 16) ? 'chapter-list wrap' : 'chapter-list', total ? c.items.map((x, i) => {
      const tick = h('button', { type: 'button', 'aria-pressed': String(x.it.done), 'data-key': 'tick' + i, 'aria-busy': pending.has(keyOf(x)) ? 'true' : null, onclick: () => save(x, !x.it.done) },
        h('i', null, x.it.done ? icon('check') : pad2(i + 1)), h('span', { class: 'limited' }, label(x.it.text)));
      return div('chapter' + (x === n ? ' current' : ''), tick,
        x.it.link && h('a', { class: 'open', href: noteHref(x.it.link), 'data-key': 'open' + i, 'aria-label': '打开笔记 ' + label(x.it.text) }, icon('news')));
    }) : h('p', { class: 'missing' }, c.has ? '这份清单还没有章节。' : '这门还没有复习清单。', c.where ? '资料在 ' + shown(c.where) + '。' : '', '在课程文件夹里' + (c.has ? '打开' : '新建') + '复习进度.md，写下带复选框的章节。'));
    list.style.setProperty('--rows', Math.max(1, Math.ceil(total / 2)));
    const chapters = card({ className: 'chapters', title: c.project ? '全部任务' : '全部章节', note: fr(c.project ? 'tâches' : 'chapitres'), body: list });

    const qa = card({ className: 'questions', title: '没弄懂的问题', note: fr('questions'),
      body: qs.length ? qs.map(y => question(y, c.name, at => focusAt(state, at)))
        : questions.has(c.name) ? '没有待解决的问题' : unread.has(c.name) ? '读不到这门课的问题，稍后会自动再试' : '正在读问题…' });
    qa.querySelector('h2').tabIndex = -1;
    qa.openRest = first => {
      const rest = div('all-questions');
      let close = null;
      const fill = () => rest.replaceChildren(...(questions.get(c.name) || []).slice(first).map(y => question(y, c.name, at => { fill(); if (rest.firstChild) focusAt(rest, at); else if (rest.isConnected) close(); })));
      fill();
      close = openSheet('没弄懂的问题', rest, () => (q$('.questions .more') || q$('.questions h2'))?.focus());
    };

    const tips = card({ className: 'rv-tips', title: c.project ? '项目进度' : '老师的话', note: fr(c.project ? 'projet' : 'consignes'), body: [
      c.exam_note && teacherText(c.exam_note),
      (c.status || c.next_step) && div('step', [c.status && shown(c.status), c.next_step && '下一步 · ' + shown(c.next_step)].filter(Boolean).join(' · ')),
      c.line && [h('p', null, c.line.name + ' · ' + c.line.lessons.filter(l => l.done).length + ' / ' + c.line.lessons.length + ' 课'),
        div('lessons', c.line.lessons.map(l => h('a', { class: 'lesson', href: '#/lesson?id=' + encodeURIComponent(l.id), 'aria-label': l.done ? l.title + '（学过了）' : null }, l.done && icon('check'), l.title)))],
      c.lineUnread && h('p', null, '没读到学习线清单，稍后会自动再试'),
      c.notes.map(x => link('project-note', noteHref(x), short(x))),
      !c.exam_note && !c.status && !c.next_step && !c.line && !c.lineUnread && !c.notes.length && (c.project ? '还没有项目说明' : '还没有考试说明')] });
    if (c.exam_note) tips.querySelector('header').append(h('button', {
      type: 'button', class: 'full-note', hidden: true,
      onclick: () => openSheet('老师的话', teacherText(c.exam_note), () => q$('.full-note')?.focus()),
    }, '看全文'));

    const max = Math.max(1, ...all.map(x => x.weight));
    const grid = div('tiles' + (focus ? ' focused' : ''), all.map((x, i) => {
      const tile = h('i', { class: 'block', vars: { size: noWeights ? .5 : Math.sqrt(x.weight / max), fill: percent(x) } }, h('i'));
      return h('button', { type: 'button', class: 'course' + (focus && main.includes(x) ? ' star' : ''), 'aria-pressed': String(x === c), 'data-key': 'course' + i, onclick: () => choose(x.name) },
        tile, div('caption', div('course-title', x.name, !x.project && x.days != null && x.days <= 14 && h('span', { class: x.days < 0 ? 'due past' : 'due' }, x.days < 0 ? '考完了' : date(x.days) + '考')),
          h('small', null, x.project ? '项目 · ' : noWeights ? '' : x.listed ? [h('span', { class: 'weight-word' }, '权重 '), x.share + '% · '] : '权重未填 · ',
            !x.items.length ? '无清单' : !ratio(x) ? h('span', { class: 'urgent' }, '未开始') : percent(x))));
    }));
    const redo = k => { draw(); q$(k)?.focus({ preventScroll: true }); };
    const coursesCard = card({ className: 'rv-courses', title: '全部课程', note: fr('cours'),
      action: btn('focus', () => {
        focus = !focus;
        lsRawSet('wb-wip-on', focus ? '1' : '0');
        redo('.focus');
      }, icon('crosshair'), focus ? '退出聚焦' : '双线聚焦'),
      body: [div('legend', !noWeights && [h('i'), '大小代表权重'], h('i'), '待复习', h('i'), '已复习',
        focus && btn('pin', () => {
          if (pin === c.name) lsDel('wb-wip-course');
          else lsRawSet('wb-wip-course', c.name);
          redo('.pin');
        }, pin === c.name ? '取消固定' : '固定这门课')), grid] });

    const tabs = segmented({ label: '复习内容', value: tab, options: [{ id: 'chapters', label: '章节' }, { id: 'courses', label: '课程' }, { id: 'summary', label: '总览' }, { id: 'extra', label: '问题与提示' }],
      onChange: id => { tab = id; state.dataset.tab = id; if (id === 'chapters') revealCurrent(list); if (id === 'extra') fitExtra(qa.parentElement); if (id === 'summary') fitExams(overview); } });
    state.dataset.tab = tab;
    paintFails();
    state.replaceChildren(div('rv-board', hero, tabs, summary, chapters, coursesCard, div('extra' + (qs.length ? '' : ' compact'), qa, tips)));
    const boxes = [overview, hero.querySelector('.k-card-b'), tips.querySelector('.k-card-b'), qa.querySelector('.k-card-b')];
    for (const e of [list, grid, ...boxes]) e.dataset.scrollOk = '';
    boxes.forEach(e => observer.observe(e));
    if (drawnCourse === c.name) list.scrollTop = scroll;
    else revealCurrent(list);
    grid.scrollTop = across;
    drawnCourse = c.name;
    if (key) (q$(`[data-key="${key}"]`) || q$('.next h2'))?.focus({ preventScroll: true });
    if (!asked.has(c.name)) loadQuestions(c.name);
  }

  async function loadQuestions(name) {
    asked.add(name);
    const at = seq, a = await getJson('/api/log/questions?course=' + encodeURIComponent(name)).catch(() => null);
    if (!alive()) return;
    if (!a) { unread.add(name); if (drawnCourse === name && !questions.has(name)) draw(); return; }
    unread.delete(name);
    const list = a.filter(y => { if (resolved.get(y.id) > at) return false; resolved.delete(y.id); return true; });
    if (JSON.stringify(list) === JSON.stringify(questions.get(name))) return;
    questions.set(name, list);
    if (drawnCourse === name) draw();
  }

  const same = v => JSON.stringify(v, (k, x) => (k === 'next' ? undefined : x));
  async function refresh() {
    const n = ++asks;
    let fresh, w, l;
    try { [fresh, w, l] = await Promise.all([readReview(), weights || readWeights(), lines || readLines()]); } catch { return; }
    if (!alive() || n !== asks || same([fresh, w, l]) === same([data, weights, lines])) return;
    [data, weights, lines] = [fresh, w, l];
    draw();
  }

  view = {
    draw: () => draw(),
    refresh,
    commit(key, done) {
      for (const f of data) for (const it of f.items) if (keyOf({ it, path: f.path }) === key) it.done = done;
    },
  };
  onLeave(() => {
    view = null;
    observer.disconnect();
    guard = null;
    note.remove();
    failBox.remove();
    adopter.disconnect();
    const t = document.querySelector('.k-toast');
    if (t) { t.classList.remove('open'); t.inert = true; document.body.append(t); }
    stack.remove();
  });

  draw();
  live(['review'], refresh);
  live(['log'], () => { if (drawnCourse) loadQuestions(drawnCourse); });
  every(refresh, 60000);
  every(() => { if (unread.has(drawnCourse)) loadQuestions(drawnCourse); }, 15000);
}
