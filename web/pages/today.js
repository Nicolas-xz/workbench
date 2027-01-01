import { extra } from '../extra.js';
import { LATER, madeUp, makeUp, owed, send, tap } from '../water.js';
import { nextGym } from '../gym-home.js';
import { shown, tidy, minutes, endMin as end, fmtNum } from '../ui.js';
import { doneKey, detail, openCalendarModal } from '../calendar.js';
import { goLinks, noCode } from '../golinks.js';
import { every, foldButton, live, onLeave } from '../app.js';
import { ymd, load, post, keep, last, drop, doneSet, kit } from '../plan.js';
import { BAD, PARTS, bare, slim, valid } from '../home-data.js';
import { coverLayout, domainShort, findTop, itemCopy, usableAvatar } from '../radar.js';
import { mountUsageCard } from '../usage-card.js';
import * as k from '../kit.js';

// 主页（12-25 用户定的第 4 版样页）：只把真数据交给 kit.js 的零件，自己不画东西；谁放哪、多大在 home.css。
// 数字都从日程、笔记、记录里现算，没有就照实说没有；一个接口坏了只坏那一张卡
const { h } = k;
import { scheduleEmpty, homeRadarEmpty } from '../empty-copy.js';
const WAIT = 15000; // 手机刚醒网络卡住时，请求不能一直挂着
const BAND = { from: 420, to: 1380 }; // 时间带画 7 点到 23 点，更早更晚的安排会把它撑开
const SHOWN_WEIGHT = 14; // 体重超过这么多天没记，就不把旧数当成现在的
const WD = '一二三四五六日';
const ICON = { '#/gym': 'gym', '#/french': 'french', '#/learn': 'learn', '#/lesson': 'learn', '#/project': 'learn', '#/course': 'course', '#/review': 'course', '#/note': 'course' };

// 真标题常有五六十个字：开头那段【分类】不写，过了 40 个字就在断句的地方收住；点开详情是全文
const label = t => {
  const s = tidy(shown(t)).replace(/^【[^】]*】\s*(?=.)/, '');
  if (s.length <= 40) return s;
  const at = Math.max(...[...'，。：、 '].map(c => s.lastIndexOf(c, 40)));
  return at > 7 ? s.slice(0, at) : s;
};
const secs = () => { const d = new Date(); return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds(); };
const pad2 = n => String(n).padStart(2, '0');
const hms = s => (s >= 3600 ? Math.floor(s / 3600) + ':' : '') + pad2(Math.floor(s % 3600 / 60)) + ':' + pad2(s % 60);
const weekday = d => (d.getDay() + 6) % 7; // 周一是 0
const plus = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const md = s => `${+s.slice(5, 7)} 月 ${+s.slice(8)} 日`;
const late = what => `读不到${what}，稍后会自动再试`;
const go = (text, href) => k.link({ label: text, href });

export async function render(root, alive) {
  // 重画时按钮会被换掉：焦点还给同一个位置的，它藏起来了就给后面第一个看得见的
  const swap = (box, fn, to = box) => { // to：整张卡换掉时，换上去的那张
    const at = document.activeElement, all = b => [...b.querySelectorAll('button, a, [tabindex]')], i = box.contains(at) ? all(box).indexOf(at) : -1;
    fn();
    if (i >= 0 && !to.contains(document.activeElement)) (all(to).slice(i).find(x => x.checkVisibility()) || all(to).find(x => x.checkVisibility()))?.focus({ preventScroll: true });
  };
  // 一张卡：外框建一次，之后只换里面。note 是标题旁边那句，stale 是「没更新到」
  const frame = (cls, area, title, { action, solid } = {}) => {
    const box = k.card({ title, note: title && ' ', action, area, solid, className: cls, body: k.loadingState() }), body = box.querySelector('.k-card-b'), note = box.querySelector('.k-card-h > span');
    return part(box, body, note, box.querySelector('h2'));
  };
  const part = (box, body, note, head) => {
    const stale = h('small', { class: 'hm-old', hidden: true }, '没更新到');
    if (note) { note.textContent = ''; note.after(stale); }
    box.classList.add('sk');
    return { box, body, note, head, stale, put: (...xs) => swap(body, () => body.replaceChildren(...xs.filter(Boolean))) };
  };
  // 每张卡自己兜住错误：没取到、内容不对，只在这张卡上说一句，别的卡照常
  const guard = (fail, draw) => Object.assign((...xs) => { try { return draw(...xs); } catch (err) { console.error(err); return fail(); } }, { raw: draw });
  const unread = (t, what) => () => { t.bad = true; if (t.note) t.note.textContent = ''; t.put(k.errorState({ text: late(what), onRetry: () => t.run() })); };

  // 取数、画卡：进页、数据变了、点过之后、换了天、没读全时每分钟再试，都走这一个。draw 按 urls 的先后收各接口的回答，第一个是主内容。
  // 先画上次的（主内容还作数才画，画不出来就当没有）；新的到了一样就不动，不一样才换。sk = 这张卡还没有内容，只有占位。
  // 每次请求编一个号：晚发先到的画过了、点过「+」或打过勾、换过天，之前发出去的就不画也不存
  const feeds = [];
  const feed = (t, kinds, urls, draw, get = load) => {
    let cur = null, lost = false, dirty = false, sent = 0, from = 0, writing = 0, queue = Promise.resolve(), now; // from：编号比它小的回答作废
    const show = xs => { try { if (xs[0] == null) return false; draw.raw(...xs); t.box.classList.remove('sk'); cur = xs; return true; } catch { return false; } };
    const ask = async u => slim(u, await get(u, { signal: AbortSignal.timeout(WAIT) }));
    t.run = () => (writing ? now : now = (async () => {
      const my = ++sent, day = ymd(new Date()), xs = await Promise.all(urls.map(ask));
      if (!alive()) return;
      drawClock(); // 路上过了零点：先换天，这一份作废
      if (my < from) return now;
      from = my;
      lost = xs.some(x => x == null || x === BAD);
      const kept = xs[0] == null && cur; // 主内容没读到：留着原来的，说一声
      t.stale.hidden = !kept;
      if (kept) return;
      if (dirty || !cur || JSON.stringify(xs) !== JSON.stringify(cur)) { t.bad = dirty = false; draw(...xs); }
      cur = t.bad ? null : xs;
      t.box.classList.remove('sk');
      if (cur) t.save = () => urls.forEach((u, i) => { const x = xs[i] == null || xs[i] === BAD ? null : bare(u, xs[i]); if (x) keep(u, x, day); });
      if (cur) t.save();
    })());
    // 写：按点的先后一个个记，都记完再重读一次。改到的那几份存货先删掉，免得没读回来就关页，下次先看到点之前的
    t.write = job => {
      from = sent + 1;
      writing++;
      dirty = true; // 成不成都按服务器的重画：画面可能已经先改了
      urls.forEach(drop);
      const p = queue.then(job);
      queue = p.catch(() => {});
      now = queue.then(() => { writing--; return t.run(); });
      return p.then(() => now);
    };
    t.again = () => { if (cur) show(cur); }; // 别处的数据晚到了，用手上这份重画
    // 换天：还作数的留着，不作数的清成占位，再重读
    t.turnDay = (was, day) => {
      from = sent + 1;
      if (!cur || !show(cur.map((x, i) => valid(urls[i], x, was, day)))) {
        cur = null;
        t.stale.hidden = true;
        if (t.note) t.note.textContent = '';
        t.blank?.();
        t.put(k.loadingState());
        t.box.classList.add('sk');
      }
      t.run();
    };
    feeds.push(t);
    try { const day = ymd(new Date()); show(urls.map(u => { const x = last(u); return x && valid(u, x.data, x.day, day); })); } catch { /* 存的坏了就当没有 */ }
    live(kinds, t.run);
    every(() => { if (t.bad || lost) t.run(); }, 60000);
    return t.run();
  };

  // ===== 顶栏和外框 =====
  const status = h('div', { class: 'hm-status' }); // 右上角：可选本机页写的状态或警报
  const top = k.topBar({ lead: foldButton(), title: '', status });
  const views = k.segmented({ label: '看哪一块', value: 'today', options: [['today', '今天'], ['body', '身体'], ['train', '训练'], ['read', '资讯'], ['more', '进展']].map(([id, text]) => ({ id, label: text })), onChange: v => { home.dataset.tab = v; } });
  views.classList.add('hm-views');
  const grid = h('div', { class: 'hm-grid' }), home = h('div', { class: 'hm k-app', 'data-tab': 'today', 'aria-busy': 'true' }, top, views, grid);

  let dateKey = null;
  function drawClock() {
    const d = new Date(), was = dateKey, now = ymd(d);
    if (was === now) return;
    dateKey = now;
    top.querySelector('h1').textContent = `${d.getMonth() + 1} 月 ${d.getDate()} 日 星期${'日一二三四五六'[d.getDay()]}`;
    if (!was) return;
    feeds.forEach(t => t.turnDay(was, dateKey));
    usage?.refresh();
    setTimeout(() => { if (alive()) { feeds.forEach(t => t.run()); usage?.refresh(); } }, 5000); // 手机的钟比电脑快几秒时，刚才那次拿到的还是昨天的
  }

  // ===== 现在这件事、今天安排：同一份数据，两张卡 =====
  const nowP = frame('hm-now', 'now', null, { solid: true }), dayP = frame('hm-today', 'today', '今天安排', { action: go('周计划', '#/week') });
  const weights = []; // 课程权重；kit 拿着同一个数组
  let today = null, week = null, done = new Set(), blind = false, band = null, sign = '', tick1 = null, allBox = null;
  let saved = new Set(); // 服务器确认过的勾：没写成就回到它
  const latest = new Map(); // 每件最后一次点击：连点时只有它的结果改画面、出提示
  const { setDone, actions } = kit({ getWeek: () => ({ days: week?.days.filter(d => d.date >= dateKey) || [{ date: dateKey }] }), weights, write: job => dayP.write(job),
    marking(day, row, on) {
      const key = doneKey(day.date, row), me = {};
      latest.set(key, me);
      return ok => {
        if (ok) saved[on ? 'add' : 'delete'](key);
        if (latest.get(key) !== me) return;
        flip(day.date, row, saved.has(key));
        if (ok && on) k.toast(label(row[2]).length > 14 ? '做完了这一件' : `做完了：${label(row[2])}`, { undo: () => mark(row, false, day) });
      };
    } });
  const dayNow = () => week?.days.find(d => d.date === dateKey) || { date: dateKey };
  const isDone = r => done.has(doneKey(dateKey, r)), startOf = r => minutes(r[0]);
  const work = () => today.rows.filter(r => r[3] !== 'life');
  const current = () => work().find(r => !isDone(r) && end(r) * 60 > secs());
  const missed = () => (blind ? [] : work()).filter(r => !isDone(r) && end(r) * 60 <= secs());
  const signNow = () => JSON.stringify([current(), missed().length, startOf(current() || ['0:0']) * 60 <= secs()]);
  const flip = (date, row, on) => { done[on ? 'add' : 'delete'](doneKey(date, row)); if (today) drawPlan(on && !blind && date === dateKey && work().every(isDone)); }; // 最后一件做完才点亮一遍
  function mark(row, on, day = dayNow()) {
    flip(day.date, row, on);
    const sent = setDone(day, row, on), key = doneKey(day.date, row), me = latest.get(key);
    sent.catch(() => { if (latest.get(key) === me) k.toast(on ? '没记上，稍后再点一次' : '没改成，稍后再点一次', { bad: true }); });
  }
  const visibleInToday = selector => [...dayP.box.querySelectorAll(selector)].find(b => b.checkVisibility());
  function openRow(r, row) {
    const fromAll = !!row.closest('.hm-all');
    const view = `[data-row-key="${CSS.escape(row.dataset.rowKey)}"] .k-row-t`;
    document.querySelector('.k-sheet')?.close();
    openCalendarModal(detail(dayNow(), r, { ...actions(), done: isDone(r) }), () => {
      if (!alive()) return;
      return (fromAll && visibleInToday('.k-more')) || visibleInToday(view) ||
        visibleInToday('.k-more') || visibleInToday('.k-card-h a');
    });
  }
  const rowOf = r => {
    const row = k.checkRow({ time: r[0], label: label(r[2]), done: isDone(r), onChange: r[3] === 'life' ? null : on => mark(r, on), onOpen: () => openRow(r, row) });
    row.dataset.rowKey = doneKey(dateKey, r);
    return row;
  };

  const bandData = () => { const xs = work(); return { from: Math.min(BAND.from, ...xs.map(r => Math.floor(startOf(r) / 60) * 60)), to: Math.max(BAND.to, ...xs.map(end)), now: Math.floor(secs() / 60),
    items: xs.map(r => ({ start: startOf(r), end: end(r), label: label(r[2]), done: isDone(r), icon: ICON[goLinks(r, { weights })[0]?.href.split('?')[0].replace('#/gym/train', '#/gym')] })) }; };
  function tomorrow() {
    const day = week?.days.find(d => d.date === ymd(plus(new Date(), 1))), first = day?.rows?.find(r => r[3] !== 'life');
    return h('a', { class: first && label(first[2]).length > 10 ? 'now-next long' : 'now-next', href: '#/week' }, first ? [h('small', null, '明天第一件'), h('b', null, first[0]), h('span', null, label(first[2]), k.icon('go'))]
      : [h('small', null, '周计划'), h('b', { class: 'none' }, week ? '明天还没排' : '看看明天'), h('span', null, week ? '去排一件' : '打开', k.icon('go'))]);
  }
  // 高度不够：先收「接下来」（右边「今天安排」里还有），从后往前少列一条，再整块不列；还压着才把倒计时排成一行、字小一档；再压着标题收成一行。时间一直看得见
  function fitNow(box) {
    const ul = box.querySelector('.now-n'), rows = ul ? [...ul.children].slice(1).reverse().concat(ul) : [], over = () => box.lastChild.getBoundingClientRect().bottom > box.getBoundingClientRect().bottom + .5; // scrollHeight 把字形溢出也算进去，总多 3px
    for (const cls of ['', 'tight', 'tight small', 'tight small one']) {
      box.className = `now-top ${cls}`;
      rows.forEach(e => { e.hidden = false; });
      for (const e of rows) if (over()) e.hidden = true;
      if (!over()) return;
    }
  }
  function drawNow(light) {
    const m = secs() / 60, xs = work(), cur = current(), n = xs.filter(isDone).length, box = h('div', { class: 'now-top' });
    tick1 = null;
    if (cur) {
      const on = startOf(cur) <= m, name = label(cur[2]), next = xs.filter(r => !isDone(r) && r !== cur && end(r) > m).slice(0, 3).map(r => [r[0], label(r[2])]), short = next.filter(x => x[1].length <= 10);
      const left = h('b'), row = next[0]?.[1].length > 10 ? next.slice(0, 1) : short;
      tick1 = () => { left.textContent = hms(Math.max(0, (on ? end(cur) : startOf(cur)) * 60 - secs())); };
      box.append(h('div', { class: 'now-h' }, h('span', null, `${on ? '现在' : '下一件'}，${cur[0]}${cur[1] ? ` 到 ${cur[1]}` : ''}`), k.button({ label: '完成', icon: 'check', onClick: () => mark(cur, true) })),
        h('h2', { class: name.length > 17 ? 'now-t long' : 'now-t', title: name }, name),
        h('div', { class: 'now-m' }, h('p', { class: 'now-left' }, left, h('small', null, on ? '还剩' : '还有')),
          row.length ? h('ul', { class: 'now-n', 'aria-label': '接下来' }, row.map(([at, text]) => h('li', { class: text.length > 10 ? 'long' : null }, h('time', null, at), h('span', null, text)))) : null));
      new ResizeObserver(() => fitNow(box)).observe(box);
    } else {
      const free = BAND.to - Math.max(BAND.from, Math.floor(m)), all = xs.length;
      box.classList.add('now-rest');
      box.append(h('div', { class: 'now-l' }, h('h2', { class: 'now-t' }, !all ? '今天没有安排' : blind || n < all ? '今天的时间过完了' : '今天的都做完了'),
        all ? h('p', { class: 'now-big' }, `${blind ? '—' : n} / ${all}`) : free > 0 ? h('p', { class: 'now-big' }, k.clock(free)) : '',
        h('p', null, all && blind ? '读不到打勾记录' : all ? `今天投入 ${k.span(k.spent(bandData().items))}` : free > 0 ? '到 23:00 都空着' : '早点睡')), tomorrow());
    }
    tick1?.();
    nowP.box.classList.remove('sk');
    if (band?.isConnected) { nowP.put2(box); band.set(bandData(), light); } else nowP.put(box, band = k.timeBand(bandData()));
  }
  nowP.put2 = box => swap(nowP.body, () => nowP.body.firstChild.replaceWith(box)); // 时间带留着，做完的那格才能就地变色
  function drawToday() {
    const xs = work(), over = missed(), main = xs.filter(r => !over.includes(r)), n = xs.filter(isDone).length, lateText = `过期没勾 ${over.length} 件`;
    const all = () => { allBox = h('div', { class: 'hm-all' }); fillAll(); k.sheet({ title: '今天安排', body: allBox, returnFocus: () => visibleInToday('.k-more') }); };
    dayP.note.textContent = xs.length && !blind ? `做完 ${n} / ${xs.length}` : '';
    const list = main.length ? main : over;
    const fitBox = (rows, opt) => { const b = k.fitList(rows, opt); b.querySelector('.k-more').hidden = true; return b; };
    dayP.put(
      week && !blind ? k.weekStrip(week.days.slice(0, 7).map(d => { const ws = d.date === dateKey ? xs : (d.rows || []).filter(r => r[3] !== 'life'); return { name: WD[weekday(new Date(`${d.date}T00:00`))], date: +d.date.slice(8), today: d.date === dateKey, total: ws.length, done: ws.filter(r => done.has(doneKey(d.date, r))).length }; }))
        : h('p', { class: 'k-note' }, late(blind ? '打勾记录' : '这一周')), // 没读到就不说做完几件、哪件过期
      !main.length && over.length ? h('h3', null, lateText) : null,
      list.length ? fitBox(list.map(rowOf), { onMore: all, foot: main.length && over.length ? h('button', { class: 'k-more slim', type: 'button', onclick: all }, lateText) : null }) : k.emptyState({ text: scheduleEmpty(today) }),
      main.length && over.length ? h('div', { class: 'hm-late' }, h('h3', null, lateText), fitBox(over.map(rowOf), { onMore: all })) : null);
    fitToday();
    fillAll();
  }
  // 晚间 main 只有一两件：按内容高固定 flex-basis，剩下的全给过期；避免 flex:0 1 auto 引起 ResizeObserver 循环
  let dayRaf = 0;
  function fitToday() {
    const b = dayP.body, mainBox = b.querySelector(':scope > .k-fit'), lateBox = b.querySelector(':scope > .hm-late');
    if (!mainBox || !lateBox || !lateBox.checkVisibility()) { if (mainBox) mainBox.style.flex = ''; return; }
    const strip = b.firstElementChild, lateFit = lateBox.querySelector('.k-fit');
    const sumH = xs => xs.reduce((s, e) => { const w = e.hidden; e.hidden = false; const v = e.offsetHeight; e.hidden = w; return s + v; }, 0);
    const stripH = strip ? strip.offsetHeight + (parseFloat(getComputedStyle(strip).marginBottom) || 0) : 0;
    const avail = b.clientHeight - stripH - (lateBox.offsetHeight - lateFit.clientHeight);
    if (avail <= 0) return;
    const mainRows = [...mainBox.querySelectorAll('.k-row')], lateRows = [...lateFit.querySelectorAll('.k-row')];
    const mainNeed = sumH(mainRows), lateNeed = sumH(lateRows);
    const lateFloor = Math.min(lateRows.length >= 2 ? 112 : 60, Math.round(avail * 0.4));
    const h = mainNeed + lateNeed <= avail ? mainNeed : Math.min(mainNeed, Math.max(0, avail - Math.min(lateNeed, Math.max(lateFloor, avail - mainNeed))));
    const next = `0 0 ${Math.floor(h)}px`;
    if (mainBox.style.flex !== next) mainBox.style.flex = next;
  }
  const dayRO = new ResizeObserver(() => { cancelAnimationFrame(dayRaf); dayRaf = requestAnimationFrame(fitToday); });
  dayRO.observe(dayP.body);
  // 「全部」弹窗：做完的、过期的、吃饭通勤都在；开着的时候跟着变
  function fillAll() {
    if (!allBox) return;
    const over = missed();
    swap(allBox, () => allBox.replaceChildren(...today.rows.filter(r => !over.includes(r)).map(rowOf), ...(over.length ? [h('h3', null, '过期没勾'), ...over.map(rowOf)] : [])));
  }
  function drawPlan(light) { sign = signNow(); drawNow(light); drawToday(); }
  const dayBad = unread(dayP, '今天的安排');
  const drawDay = guard(() => { today = null; band = null; dayBad(); nowP.box.classList.remove('sk'); nowP.put(k.errorState({ text: late('今天的安排'), onRetry: () => dayP.run() })); }, (day, log, wk) => {
    if (!day) throw new Error('今天的安排没读到');
    today = day;
    blind = !log || log === BAD;
    if (!blind) saved = doneSet(log);
    done = new Set(saved); // 打勾记录没读到：照写已经确认过的
    week = wk && wk !== BAD ? wk : null;
    drawPlan();
    gymP.again?.(); // 几点练要从这一周里查
  });
  dayP.blank = () => { blind = false; today = week = band = tick1 = null; done = new Set(); nowP.put(k.loadingState()); nowP.box.classList.add('sk'); document.querySelector('.k-sheet:not(.hm-usg-sheet)')?.close(); allBox = null; };

  // ===== 活动 =====
  const actP = frame('hm-act', 'active', '活动', { action: go('健身', '#/gym') });
  const say = (text, undo) => k.toast(text, undo && { undo });
  const water = async (dir, on) => { // on：撤哪天点的那瓶
    const p = tap(dir, on), old = []; // old：顺带补上的旧欠，另说一句，撤销不动它
    let r;
    await actP.write(async () => { r = await send(p, { made: q => old.push(q) }); });
    const line = (t, how) => [t, old.length && how + madeUp(old)].filter(Boolean).join('。');
    if (r === true) say(line(dir > 0 ? '记了一瓶水' : '撤销了', ''), dir > 0 && (() => water(-1, p.day)));
    else k.toast(line(r ? '没记上，稍后再点一次' : LATER, '之前欠的已'), { bad: true });
  };
  // 上次没有准话的接着交
  const owing = async () => {
    let t;
    if (!owed().length) return;
    await actP.write(async () => { t = await makeUp(); });
    if (t && alive()) say(t);
  };
  // 离目标多远：到目标范围就算到，和健身页同一个算法。没目标、没称过、没读到就不画
  const aim = ({ goal: g, lost, progress, last_weight_date: day }) => (g && day && lost != null && progress != null ? k.progressList([{ label: '离目标', value: progress, max: 1, text: g.lo - lost >= 0.05 ? `差 ${fmtNum(g.lo - lost)} kg` : '到目标了' }]) : null);
  function weigh(b) {
    const g = b.goal, form = k.numberForm({ label: '今天的体重', unit: 'kg', min: 30, max: 250, step: 0.1,
      note: g && b.lost != null ? k.progressList([{ label: b.lost < 0 ? '比开始多了' : '已经减了', value: b.progress || 0, max: 1, text: `${fmtNum(Math.abs(b.lost))} kg，目标 ${g.lo === g.hi ? '' : fmtNum(g.lo) + ' 到 '}${fmtNum(g.hi)} kg` }]) : null,
      onSubmit: async kg => { await actP.write(() => post('/api/body/weight', { day: dateKey, kg })); box.close(); say('体重记下了'); } });
    const box = k.sheet({ title: '记体重', body: form, returnFocus: () => actP.box.querySelector('[aria-label="记一次体重"]') });
    k.holdUnsaved(box, { busy: () => form.saving });
    form.querySelector('input').focus();
  }
  const drawAct = guard(unread(actP, '身体数据'), b => {
    const r = b.rings, [was, now = {}] = b.week.slice(-2), cup = b.goal?.bottle_ml, cups = r && cup ? [r.water.value / cup, r.water.target / cup] : null, litre = ml => String(+(ml / 1000).toFixed(2)); // 和健身页一个写法：升；格子还是一瓶一格
    const move = r?.activity, slept = r ? r.sleep.value : now.sleep_min, more = slept != null && was?.sleep_min != null ? slept - was.sleep_min : null;
    const ago = b.last_weight_date ? Math.round((new Date(dateKey) - new Date(b.last_weight_date)) / 864e5) : Infinity, kg = ago <= SHOWN_WEIGHT && b.weights.at(-1)?.day === b.last_weight_date ? b.weights.at(-1).kg : null;
    actP.note.textContent = '今天';
    actP.put(h('div', { class: 'act' },
      k.dial({ value: move?.value == null ? null : move.value / move.target, label: move ? (move.value == null ? '活动' : `${k.num(move.value)} / ${k.num(move.target)} 千卡`) : '还没定目标' }),
      k.well({ icon: 'moon', label: '昨晚睡眠', value: slept == null ? null : k.clock(slept), unit: '小时', foot: more ? k.delta(more, `${k.signed(more)} 分钟`) : null }),
      k.well({ icon: 'steps', label: '步数', value: now.steps == null ? null : k.num(now.steps), foot: was?.steps != null && h('p', { class: 'k-note' }, `昨天 ${k.num(was.steps)}`) }),
      k.well({ icon: 'drop', label: '喝水', value: cups && litre(r.water.value), unit: cups && `/ ${litre(r.water.target)} L`, empty: '没定目标', action: cups && k.iconButton({ icon: 'plus', label: '喝一瓶', onClick: () => water(1) }),
        foot: cups && k.cells({ done: Math.floor(cups[0]), total: Math.max(1, Math.ceil(cups[1])), label: '喝水' }) }),
      k.well({ icon: 'scale', label: '体重', value: kg == null ? null : fmtNum(kg), unit: 'kg', empty: '近期没记', action: k.iconButton({ icon: 'plus', label: '记一次体重', onClick: () => weigh(b) }),
        foot: [aim(b), h('p', { class: 'k-note' }, b.last_weight_date ? (ago ? `上次 ${+b.last_weight_date.slice(5, 7)}/${+b.last_weight_date.slice(8)}` : '今天记的') : '还没记过')] })));
  });

  // ===== 健身 =====
  const gymP = frame('hm-gym', 'gym', '练什么', { action: go('开练', '#/gym/train') }), loadP = frame('hm-load', 'load', '每周健身');
  let goal = null, unit = null, gymWeeks = null, chart = null;
  const loadOf = () => {
    const long = unit === 'h';
    return { label: long ? '每周健身时长' : '每周健身次数', goal: long ? null : goal, goalLabel: '每周目标', unit: long ? '小时' : '次', digits: long ? 1 : 0,
      data: gymWeeks.map((w, i) => { const at = w.week ? `${+w.week.slice(5, 7)}/${+w.week.slice(8)}` : ''; return { label: i === gymWeeks.length - 1 ? '本周' : at, title: i === gymWeeks.length - 1 ? '本周' : `${at} 那周`, value: long ? (w.min == null ? null : w.min / 60) : w.n }; }) };
  };
  // 相邻两周都到 10.0（按显示的那一位）数才会挤到一起：这时才让图向两边借地方，见 home.css 的 .wide-num
  const putLoad = () => {
    const o = loadOf(), two = o.data.map(d => o.digits > 0 && parseFloat(k.num(d.value, o.digits)) >= 10);
    if (chart) chart.set(o); else chart = k.barChart(o);
    chart.classList.toggle('wide-num', two.some((x, i) => x && two[i - 1]));
  };
  const drawLoad = guard(unread(loadP, '每周健身'), d => {
    gymWeeks = d.gym;
    unit ??= gymWeeks.some(w => w.min) ? 'h' : 'n';
    if (chart?.isConnected) return putLoad();
    chart = null;
    putLoad();
    if (!loadP.box.querySelector('.k-seg')) loadP.box.querySelector('header').append(k.segmented({ label: '看什么', value: unit, options: [{ id: 'h', label: '时长' }, { id: 'n', label: '次数' }], onChange: v => { unit = v; if (chart?.isConnected) putLoad(); } }));
    loadP.put(chart);
  });
  const soon = (day, at) => { const n = Math.round((new Date(day) - new Date(dateKey)) / 864e5); return [n === 0 ? '今天' : n === 1 ? '明天' : n < 7 ? `周${WD[weekday(new Date(`${day}T00:00`))]}` : md(day), at].filter(Boolean).join(' '); };
  const drawGym = guard(unread(gymP, '下一次练什么'), (nx, vol) => {
    if (!nx || nx === BAD) throw new Error('下一次练什么没读到');
    if (goal !== (nx.week?.n || null)) { goal = nx.week?.n || null; if (chart?.isConnected) putLoad(); }
    const it = nextGym(nx, week?.days, dateKey), train = it?.j, moves = (nx.pairs || []).flatMap(p => [p.a, p.b]).filter(Boolean), v = vol && vol !== BAD && vol.chest != null ? vol : null; // 回来的是空的也算没读到，不写 0 组
    gymP.head.textContent = it?.what || '还没排下一次';
    const act = gymP.box.querySelector('.k-card-h a span');
    if (act) act.textContent = !it ? '看看' : !train ? (nx.open ? '结束训练' : '看看') : nx.open ? '接着练' : '开练';
    gymP.note.textContent = !it ? '' : nx.open ? (train ? '今天在练' : nx.open.n > 0 ? `已记 ${nx.open.n} 组` : '已停练') : train && nx.day === dateKey ? '今天练' : train ? soon(nx.day, it.when.split(' ')[1]) : soon(nx.day);
    const sum = v && PARTS.map(([name, ms]) => ({ label: name, muscles: ms, value: Math.round(ms.reduce((s, m) => s + (v[m] || 0), 0)) })), mean = sum && sum.reduce((s, o) => s + o.value, 0) / sum.length;
    gymP.put(sum ? k.bodyMap({ items: sum.map(o => ({ ...o, low: o.value < mean / 2 })), next: train ? moves.flatMap(m => m.primary || []) : [], title: '近四周组数', // 偏少：不到六块平均的一半
      note: train && moves.length ? [`${moves.length} 个动作`, nx.minutes && `约 ${nx.minutes} 分钟`].filter(Boolean).join('，') : it?.min ? `${it.min} 分钟` : null }) : k.errorState({ text: late('近四周组数'), onRetry: () => gymP.run() }));
  });

  // ===== 学习：法语、AI 路线、课程各读各的 =====
  const study = k.card({ title: '学习', note: ' ', action: h('div', { class: 'links' }, go('课程', '#/review'), go('路线', '#/learn')), area: 'study', className: 'hm-study' });
  const cell = cls => { const box = h('div', { class: cls }, k.loadingState(2)); return part(box, box); }, frP = cell('fr'), aiP = cell('ai'), courseP = cell('cr');
  const exam = study.querySelector('.k-card-h > span');
  exam.textContent = '';
  exam.after(...[frP, aiP, courseP].map(p => p.stale)); // 三格共一个标题，哪格没更新到都标在这
  study.querySelector('.k-card-b').append(h('div', { class: 'study' }, frP.box, h('div', { class: 'ro' }, aiP.box, courseP.box)));
  const line = (t, what, ...more) => () => { t.bad = true; t.put(h('p', { class: 'k-note', role: 'status' }, late(what)), ...more); };
  const drawFrench = guard(line(frP, '法语', go('去练', '#/french')), (day, st) => {
    if (!day) throw new Error('今天的法语没读到');
    const n = day.cards.length, s = st?.stats && Object.keys(st.stats).length ? st.stats : null, d = s?.rate7 != null && s.rate7_prev != null ? Math.round((s.rate7 - s.rate7_prev) * 10) / 10 : 0;
    frP.put(h('p', { class: 'fr-h' }, '法语待练'), h('p', { class: 'k-num' }, String(n), h('small', null, n ? `张，约 ${day.minutes} 分钟` : day.done ? '今天练完了' : '今天没有要练的')),
      k.sparkline(st?.daily?.map(x => x.fautes)),
      s?.rate7 != null ? h('p', { class: 'k-note fr-rate' }, `每百词错 ${fmtNum(s.rate7)} 个`, d ? h('span', null, `，比上周${d < 0 ? '少' : '多'} ${fmtNum(Math.abs(d))}`) : null) : s ? null : h('p', { class: 'k-note' }, late('错误率')), go('去练', '#/french'));
  });
  let nextFull = '';
  const fitNext = () => {
    const a = aiP.box.querySelector('.ro-n a'), vis = a?.querySelector('[aria-hidden]');
    if (!a || !vis || !nextFull) return;
    if (innerWidth < 1150 || !a.clientWidth) { vis.textContent = nextFull; return; }
    vis.textContent = nextFull;
    if (a.scrollWidth <= a.clientWidth + 1) return;
    const all = [...nextFull];
    let lo = 1, hi = all.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      vis.textContent = all.slice(0, mid).join('').trimEnd() + '…';
      if (a.scrollWidth <= a.clientWidth + 1) lo = mid; else hi = mid - 1;
    }
    vis.textContent = all.slice(0, lo).join('').trimEnd() + '…';
  };
  const nextRO = new ResizeObserver(fitNext);
  nextRO.observe(aiP.box);
  const drawAI = guard(line(aiP, '学习路线'), rt => {
    if (!rt) throw new Error('学习路线没读到');
    if (rt.error) { const say = `学习路线读不懂：${rt.error}`; return aiP.put(h('p', { class: 'k-note', role: 'status', title: say }, say)); }
    const core = rt.weeks.filter(w => !w.optional), n = rt.next, w = rt.weeks.find(x => x.n === rt.week), nextText = n ? `下一步：${n.title}` : '';
    nextFull = nextText;
    aiP.put(h('p', { class: 'ro-h' }, 'AI 路线', h('small', null, `${w ? `第 ${w.n} 周，` : ''}共 ${rt.weeks.at(-1).n} 周`)),
      k.cells({ done: core.filter(x => x.total && x.done >= x.total).length, total: core.length, label: 'AI 路线学完几周' }),
      h('p', { class: 'k-note ro-n' }, n ? h('a', { href: noCode(n.href), title: nextText }, h('span', { class: 'sr' }, nextText), h('span', { 'aria-hidden': 'true' }, nextText)) : rt.stuck ? '后面的课还没写好' : '整条路线走完了'));
    fitNext();
  });
  let courseList = [], shownCourses = '';
  const pickCourses = () => {
    if (!courseList.length) return [];
    const bar = !!document.body.querySelector(':scope > .q-bar') && innerWidth >= 1150;
    if (!bar || courseList.length <= 2) return courseList.slice(0, 3);
    const w = courseP.box.clientWidth, rowH = w >= 300 ? 20 : w >= 220 ? 25 : 23, need3 = 8 + rowH * 3 + 8;
    if (!courseP.box.clientHeight || courseP.box.clientHeight >= need3) return courseList.slice(0, 3);
    const rank = c => (c.days_left != null && c.days_left >= 0 ? c.days_left : Infinity);
    return [...courseList].sort((a, b) => rank(a) - rank(b)).slice(0, 2);
  };
  const fitCourses = () => {
    if (!courseList.length) { shownCourses = ''; return; }
    const pick = pickCourses(), key = pick.map(c => `${c.name}:${c.done}/${c.total}`).join('|');
    if (key === shownCourses) return;
    shownCourses = key;
    courseP.put(k.progressList(pick.map(c => ({ label: c.name, value: c.done, max: c.total, text: `${Math.round(c.done / c.total * 100)}%` }))));
  };
  const courseRO = new ResizeObserver(fitCourses);
  const barMO = new MutationObserver(fitCourses);
  courseRO.observe(courseP.box);
  barMO.observe(document.body, { childList: true });
  const drawCourses = guard(line(courseP, '课程进度'), (list, ws) => {
    if (Array.isArray(ws)) weights.splice(0, weights.length, ...ws);
    const wt = Object.fromEntries(weights.map(w => [w.name, w.weight])), xs = list.filter(c => c.total).sort((x, y) => (wt[y.name] || 0) - (wt[x.name] || 0));
    const ex = xs.filter(c => c.days_left != null && c.days_left >= 0).sort((x, y) => x.days_left - y.days_left)[0];
    exam.textContent = !xs.length || xs[0].days_left === undefined ? '' : ex ? `${ex.name} ${ex.days_left} 天后考` : '考试日期还没填'; // undefined = 上次存的、隔了天，先不说
    courseList = xs;
    shownCourses = '';
    if (xs.length) fitCourses();
    else courseP.put(h('p', { class: 'k-note' }, '还没有复习清单'));
  });

  // ===== 前沿：整张换，点开是雷达页那个讲解层 =====
  const radarP = frame('hm-radar', 'radar', '前沿', { action: go('全部', '#/radar') });
  let reader = null, radarData = null, items = [];
  const recount = () => { items.forEach(o => { o.seen = !!o.item.is_read; }); radarP.box.count?.(); radarP.save?.(); };
  const openReader = async (id, from) => {
    try {
      reader ||= import('./radar.js').then(m => (alive() ? m.reader(root, alive, { data: radarData, changed: recount }) : null)); // 点了才加载
      const r = await reader;
      if (alive() && id) r.open(id, from);
    } catch (err) { console.error(err); reader = null; recount(); k.toast('讲解没打开，稍后再点一次', { bad: true }); }
  };
  const picture = i => { const c = coverLayout(i); return { cover: c.avatar ? null : c.url || null, avatar: usableAvatar(i) || null }; };
  const heatOf = i => { const m = i.metric || {}; return m.kind === 'likes' || i.source === 'x' ? { likes: m.value ?? 0 } : { [m.kind === 'stars_today' ? 'day' : 'week']: m.value, total: m.total, estimated: m.estimated, trend: i.spark }; };
  const putRadar = opt => {
    const next = k.feedCard({ action: go('全部', '#/radar'), area: 'radar', items: [], ...opt });
    next.classList.add('hm-radar');
    next.querySelector('.k-card-h > :is(span, h2):last-of-type')?.after(radarP.stale);
    // 抓榜时几秒推一次：没变的图接着用原来那个，不然每次都要重新量尺寸和底色，会闪一下。
    // 没读完的和裂了的不接着用：它要是裂了，退回的是原来那条的头像
    const olds = [...radarP.box.querySelectorAll('.k-art:has(img)')];
    for (const a of next.querySelectorAll('.k-art:has(img)')) {
      const lead = a.closest('.k-lead'), i = olds.findIndex(b => b.firstChild.complete && b.firstChild.naturalWidth && b.className === a.className && b.firstChild.src === a.firstChild.src && !b.closest('.k-lead') === !lead);
      if (i < 0) continue;
      const [b] = olds.splice(i, 1), was = b.closest('.k-lead');
      if (lead) { lead.style.cssText = was.style.cssText; lead.className = was.className; }
      a.replaceWith(b);
    }
    swap(radarP.box, () => { radarP.box.replaceWith(next); }, next);
    radarP.box = next;
  };
  radarP.put = () => putRadar({ state: 'loading' });
  const drawRadar = guard(() => { radarP.bad = true; putRadar({ state: 'error', message: late('前沿'), onRetry: () => radarP.run() }); }, d => {
    if (!d) throw new Error('前沿没读到');
    const all = d.domains.flatMap(domain => domain.items.map(item => ({ item, domain }))), lead = findTop(d), at = document.activeElement?.closest?.('.k-lead, .k-item') && document.activeElement;
    items = [lead, ...all.filter(x => x.item !== lead?.item).sort((a, b) => (b.item.score ?? -1) - (a.item.score ?? -1))].filter(Boolean).map(({ item, domain }) => {
      const c = itemCopy(item);
      return { item, id: item.id, field: domainShort(domain), title: c.primary, why: item.pick_reason || c.subtitle, ...picture(item), from: item.source, heat: heatOf(item), seen: !!item.is_read };
    });
    radarData = d;
    const [, m, day] = d.date?.split('-') || [];
    putRadar({ items, when: !d.stale ? '今天' : m ? `${+m} 月 ${+day} 日的` : '以前的', state: items.length ? null : 'empty', message: homeRadarEmpty(d), onOpen: (o, from) => openReader(o.id, from) });
    reader?.then(r => r.set(d), () => {});
    if (at && !at.isConnected) { // 换了位置、改了名也跟着那一条；同一条在两个领域都有时先认原来那个领域
      const field = b => b.querySelector('.k-field').textContent, same = [...radarP.box.querySelectorAll('[data-id]')].filter(b => b.dataset.id === at.dataset.id);
      (same.find(b => field(b) === field(at)) || same[0])?.focus({ preventScroll: true });
    }
    if (history.state?.sheet?.kind === 'homeReader' || history.state?.radarModal || new URLSearchParams(location.hash.split('?')[1]).has('open')) openReader(); // 刷新前讲解层开着：接着开
  });
  // 取不到就当没有，不挂全站「同步失败」
  const qGet = url => fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(WAIT) }).then(r => (r.ok ? r.json() : null)).catch(() => null);

  // ===== 拼起来：DOM 顺序就是读的顺序 =====
  let usage = null;
  grid.append(nowP.box, dayP.box, actP.box, gymP.box, loadP.box, study, radarP.box);
  drawClock();
  usage = mountUsageCard({ grid, alive, every, onLeave });
  usage.first.catch(err => console.error(err));
  const dayUrl = u => { const d = new Date(), mon = plus(d, -weekday(d)); return u === '/api/log' ? `${u}?start=${ymd(mon)}&end=${ymd(plus(mon, 6))}` : u === '/api/week' ? `${u}?back=${weekday(d)}` : u; };
  const firsts = [
    feed(dayP, ['schedule', 'log'], ['/api/today', '/api/log', '/api/week'], drawDay, (u, opt) => load(dayUrl(u), opt)),
    feed(actP, ['log', 'gym'], ['/api/body'], drawAct).then(() => { owing(); }), // 不等它：连不上时要好久
    feed(gymP, ['log', 'gym', 'schedule'], ['/api/gym/next', '/api/gym/volume'], drawGym),
    feed(loadP, ['log', 'gym'], ['/api/progress'], drawLoad),
    feed(frP, [], ['/api/french/today', '/api/french/stats'], drawFrench),
    feed(aiP, ['map'], ['/api/route'], drawAI),
    feed(courseP, ['review'], ['/api/review', '/api/review/weights'], drawCourses),
    feed(radarP, ['radar'], ['/api/radar/domains'], drawRadar, qGet),
    extra.home?.({ grid, status, alive, every }), // 本机可选页的小卡：画卡、取数、出错兜底都由它们自己写
  ];
  root.append(home);

  // 每秒只改「还剩」；现在这件换了、有事过期了（到点了）才整张重画，免得按钮在手底下被换掉
  const tick = () => {
    drawClock();
    if (!today) return;
    if (sign !== signNow()) return drawPlan();
    tick1?.();
  };
  every(tick, 1000);
  every(owing, 60000);
  every(() => { if (today && band) band.set(bandData()); }, 60000);
  const back = () => { if (!document.hidden) tick(); }; // 手机从后台回来先对一次钟，日期变了马上换天
  document.addEventListener('visibilitychange', back);
  onLeave(() => { document.removeEventListener('visibilitychange', back); cancelAnimationFrame(dayRaf); dayRO.disconnect(); courseRO.disconnect(); nextRO.disconnect(); barMO.disconnect(); k.hideTip(); document.querySelector('.k-sheet')?.close(); });
  await Promise.all(firsts.map(p => Promise.resolve(p).catch(err => console.error(err))));
  if (alive()) home.removeAttribute('aria-busy');
}
