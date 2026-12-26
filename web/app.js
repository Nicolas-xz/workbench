import { closeModal, el, holdModal, failNote, onLive, liveState, openModal, showVersion } from './ui.js';
import { extra } from './extra.js';
import './chat.js';
import { iconButton } from './kit.js';

// 以后加页面：往这里加一行，再放一个 pages/名字.js
const routes = { '/': 'today', '/week': 'week', '/calendar': 'week', '/review': 'review', '/course': 'review', '/gym': 'gym', '/gym/train': 'train', '/learn': 'learn', '/lesson': 'lesson', '/project': 'project', '/note': 'note', '/french': 'french', '/radar': 'radar', ...extra.routes };
// 主页放今天的计划和今天做了什么，整周在「本周计划」；别的功能从左栏（手机是底栏）进，第二层（训练、某一门课）页头有「← 返回」
export const TITLES = { today: '今天', week: '本周计划', review: '课程', gym: '健身记录', train: '今天的训练', learn: '学习', lesson: '上课', project: '项目', note: '复习笔记', french: '法语', radar: '前沿', ...extra.titles };
const root = document.getElementById('app'), nav = document.getElementById('nav'), side = document.getElementById('side');
// 左栏收放只有这一份，切页不动它。宽屏记住上次的；不到 1200 内容要地方，进来先收着，点开只管到下次换宽窄
const SHUT = 'nav_shut', SLIM = matchMedia('(max-width: 1199px)');
const shut = on => { document.body.classList.toggle('nav-shut', on); dispatchEvent(new Event('resize')); }; // 内容宽了或窄了，按窗口大小排版的页要重算
const fold = () => { shut(); if (!SLIM.matches) try { localStorage.setItem(SHUT, document.body.classList.contains('nav-shut') ? '1' : ''); } catch { /* 不记就下次再收 */ } };
SLIM.addEventListener('change', () => { let on = SLIM.matches; try { on ||= !!localStorage.getItem(SHUT); } catch { /* 读不了就展开 */ } shut(on); });
export const foldButton = () => iconButton({ icon: 'panel', label: '收起或展开导航', onClick: fold }); // 自带页头的页也用这个
nav.prepend(foldButton());
// 导航里当前项下面的实心底：量出当前项的位置和大小，用 transform 滑过去。
// 只有切页（slide）才滑；第一次放、字体到了、电脑和手机切换时直接放好，不从左边滑进来
const ind = side.querySelector('.nav-ind');
let routed = false;
function placeInd(slide = false) {
  const a = side.querySelector('a.on');
  if (!a || !a.offsetWidth) return; // 手机上没有这块底，量不出来；变宽时 ResizeObserver 会再放
  side.classList.toggle('ready', slide); // 和新位置同一帧换：没有 ready 时没有过渡
  ind.style.width = a.offsetWidth + 'px';
  ind.style.height = a.offsetHeight + 'px';
  ind.style.transform = `translate(${a.offsetLeft}px,${a.offsetTop}px)`;
}
const ro = new ResizeObserver(() => placeInd());
side.querySelectorAll('a').forEach(a => ro.observe(a));
// 导航里哪一格亮着。手机底栏（≤820）只有主页、周计划、健身、法语，别的都算在「更多」里
const PHONE = matchMedia('(max-width:820px)'), more = side.querySelector('[data-r=more]');
let here = ['', '']; // [页, 所属板块]
function mark(slide) {
  const sec = here[1], tab = ['today', 'week', 'gym', 'french'].includes(sec) ? sec : 'more', on = PHONE.matches ? tab : sec;
  side.querySelectorAll('[data-r]').forEach(a => { const hit = a.dataset.r === on; a.classList.toggle('on', hit); a.ariaCurrent = hit ? 'page' : null; });
  document.querySelectorAll('.rl-btn').forEach(a => { const hit = a.getAttribute('href') === '#/' + sec; a.classList.toggle('on', hit); a.ariaCurrent = hit ? 'page' : null; });
  placeInd(slide);
}
PHONE.addEventListener('change', () => mark());
// 「更多」：从现成的入口抄一份，本机页的按钮带 data-local，没配的（藏着、标了 data-off）不列。压一条历史，手机后退先关它
let openedMore = false;
more.onclick = () => {
  const now = '#/' + here[1], fab = document.querySelector('.chat-fab');
  let talk = false;
  const list = ['#side a[data-r=review]', '#side a[data-r=learn]', '.rail [data-local]:not([data-off],[hidden])', '.rl-radar', '.chat-fab'].flatMap(s => [...document.querySelectorAll(s)]).map(from => {
    const href = from.getAttribute('href'), ic = el('span', null, { className: 'ic' }), to = el(href ? 'a' : 'button');
    ic.append(from.querySelector('svg').cloneNode(true));
    to.append(ic, el('span', [...from.querySelectorAll('span:not(.ic)')].at(-1).textContent));
    if (!href) { to.type = 'button'; to.onclick = () => { talk = true; closeModal(); }; return to; }
    to.href = href;
    if (href === now) to.ariaCurrent = 'page';
    to.onclick = e => { e.preventDefault(); if (href === location.hash) closeModal(); else location.replace(href); }; // 顶掉「更多」那条历史：到了那页退一次就回来
    return to;
  }), box = el('nav', null, { className: 'more-list', ariaLabel: '更多功能' }), scrim = document.getElementById('scrim');
  box.append(...list);
  openModal([el('h2', '更多', { className: 'more-t' }), box]);
  scrim.ariaLabel = '更多';
  more.ariaExpanded = 'true';
  openedMore = true;
  history.pushState({ ...history.state, more: true }, '');
  scrim.addEventListener('closed', () => {
    openedMore = false;
    scrim.ariaLabel = '详情';
    more.ariaExpanded = 'false';
    if (history.state?.more) history.back();
    if (talk) fab.click(); else more.focus();
  }, { once: true });
};
addEventListener('popstate', () => { if (openedMore && !history.state?.more) closeModal(); });
// 页头标题旁边的日期；手机只显示短的「30/11」，CSS 挑一个
let sideDay; // 画着的是哪天：没换天不重画，不打断选中和读屏
const sideDate = () => { const D = new Date(), span = (className, textContent) => Object.assign(document.createElement('span'), { className, textContent });
  if (sideDay === (sideDay = D.toDateString())) return;
  document.getElementById('today-date').replaceChildren(span('dt-l', `${D.getMonth() + 1}月${D.getDate()}日 · 周${'日一二三四五六'[D.getDay()]}`), span('dt-s', `${D.getDate()}/${D.getMonth() + 1}`)); };
sideDate();
// 开着过夜：一直显示着的靠定时器，藏起来又回来的马上换（藏着时定时器会被浏览器放慢）
setInterval(sideDate, 30000);
document.addEventListener('visibilitychange', sideDate);

// 每次路由切换 +1；页面 await 之后用 alive() 对一下，对不上就丢弃，避免写进别的页面
let routeId = 0;
// render 返回 = 第一屏数据画完了；再等这时正在放（含还在延迟里）的入场动画放完才加 settled。
// 不用固定计时：手机经 Tailscale 慢慢加载时，数据晚到的卡照样有入场（11-30 审查）。无限循环的（日弧小太阳）不等
function settle(id) {
  const once = document.getAnimations().filter(a => a.effect?.getComputedTiming().endTime !== Infinity);
  const done = () => { if (id === routeId) document.body.classList.add('settled'); };
  Promise.allSettled(once.map(a => a.finished)).then(done);
  setTimeout(done, 4000); // 兜底：后台标签页动画时间轴不走，finished 永远不来；最长 4 秒后照样标记，免得实时刷新重播入场
}
let stops = []; // 页面登记的定时器和实时订阅，切路由时统一取消
let shownHash = location.hash; // 当前画着的页
// 每条历史记录在 state 里记一个序号 i：被拦下时据此算出前进/后退了几步，原样走回去，不改写历史
let shownAt = history.state?.i ?? 0, skip = false;

// 页面的定时器都登记在这里，切路由时统一清掉
export function every(fn, ms) {
  const t = setInterval(fn, ms);
  stops.push(() => clearInterval(t));
}

// 切走这一页时要收尾的（比如训练页的「屏幕常亮」）
export const onLeave = fn => stops.push(fn);

// 数据一变就收到（kinds 见后端 events.py：schedule / review / gym / map / log）；和 every 一样切路由时取消
export const live = (kinds, fn) => stops.push(onLive(kinds, fn));

// 读不到时页面写了「稍后会自动再试」：每分钟重跑一次路由（route 会清掉旧定时器，不会堆积）
export const retryLater = () => every(() => document.getElementById('scrim')?.classList.contains('on') || dispatchEvent(new HashChangeEvent('hashchange')), 60000);

async function route() {
  sideDate();
  const to = location.hash;
  // 训练地图、网状图、练习页合进了学习页，编码课不要了：旧链接（带什么参数都一样）直接换过去，不多留一条历史
  if (/^#\/(map|practice|code)(\?|$)/.test(to)) return location.replace('#/learn');
  // 走回被拦下前那条记录时还会来一次 hashchange，忽略它
  if (skip && to === shownHash) { skip = false; return; }
  skip = false;
  const at = history.state?.i ?? shownAt + 1; // 没序号 = 新压进来的记录（改地址栏、点链接）
  const delta = at - shownAt;
  // 弹层里有没存的（健身记录）或正在保存：先别切。走回原来那条记录、页面不重画；点「放弃」才按同样的步数走过去
  if (delta && holdModal(() => history.go(delta))) {
    skip = true;
    history.go(-delta);
    return;
  }
  if (history.state?.i == null) history.replaceState({ i: at }, '');
  shownHash = to;
  shownAt = at;
  const id = ++routeId;
  stops.forEach(f => f());
  stops = [];
  closeModal();
  // 入场动画只在进页时放一次：页面第一次把数据画完后加 settled，之后实时刷新重画的卡不再重播（选择器见 style.css「只放一次」）
  document.body.classList.remove('settled');
  const [want, qs] = location.hash.slice(1).split('?');
  const path = Object.hasOwn(routes, want) ? want : ['/radar', ...extra.deep].find(p => want.startsWith(p + '/')) || '/';
  const q = new URLSearchParams(qs);
  // 课程的学习地图 12-02 并进复习清单拿掉了：旧的 #/course 链接都到课程页
  const name = routes[path];
  // AI 课和项目都算在「学习」下面
  const sec = name === 'train' ? 'gym' : name === 'lesson' || name === 'project' ? 'learn' : name === 'note' ? 'review' : name;
  here = [name, sec];
  mark(routed);
  routed = true;
  // 第二层才有「返回」：上课页、项目回学习页
  const up = name === 'train' ? 'gym' : name === 'note' ? 'review' : name === 'lesson' || name === 'project' ? 'learn' : null;
  nav.classList.toggle('sub', !!up);
  nav.querySelector('a').href = '#/' + (up || '');
  nav.querySelector('a').textContent = '← ' + (up ? TITLES[up] : '主页');
  const title = TITLES[name] || ''; // 课程页的 ?c= 只是选中哪门，还是一级页（12-02）
  document.body.dataset.m = name === 'french' ? 'fr' : sec; // 各页的样式按它限定
  // 手机标题只有一行：导航里有短名字（本周计划 → 周计划）的一级页，标题两个都放，CSS 按宽度挑一个
  const short = !up && side.querySelector(`a[data-r="${sec}"] .lb-s`);
  const t = short ? [Object.assign(document.createElement('span'), { className: 'lb', textContent: title }), short.cloneNode(true)] : [title];
  document.getElementById('ptitle').replaceChildren(...t);
  document.title = (title ? title + ' · ' : '') + '工作台';
  root.replaceChildren();
  try {
    const page = await import('./pages/' + name + '.js');
    if (id !== routeId) return;
    await page.render(root, () => id === routeId, q); // render 多是 async，要 await 才接得住它的报错
    if (id === routeId) settle(id);
  } catch (e) {
    console.error(e);
    if (id === routeId) { root.replaceChildren(failNote('这一页')); retryLater(); }
  }
}

addEventListener('hashchange', route);
route();

// 事件流：后端数据一变就推一个 kind 过来，转成 window 上的 'live' 事件给页面
// 断了（或 40 秒什么都没收到：服务器 15 秒一次 ping）就关掉、按 1→2→4…30 秒退避重连；
// 重连上时断开期间可能漏了变化，每种都补发一次（页面走静默刷新）
const KINDS = ['schedule', 'review', 'gym', 'map', 'log', 'radar'];
const fire = k => dispatchEvent(new CustomEvent('live', { detail: k }));
let es = null, wait = 1000, dropped = false, dog, steady, retry;
function stop() {
  clearTimeout(dog); clearTimeout(steady); clearTimeout(retry);
  if (es) es.close();
  es = null;
}
function fail() {
  stop();
  dropped = true;
  liveState(false);
  retry = setTimeout(connect, wait);
  wait = Math.min(wait * 2, 30000);
}
// 手机主屏上的工作台一直开着、不会自己刷新（11-27 用户手机上还是旧的对话框）：网页代码一改、或从后台回来时已经改了，
// 就找空当重载。弹层开着、框里有字正在打、对话在等回复、上课做到一半时先不动，30 秒后再看
let ver = null;
async function checkVersion() {
  try {
    const info = await (await fetch('/api/version')).json(), v = info.web;
    showVersion(info);
    if (ver === null) ver = v; else if (v !== ver) reloadWhenIdle();
  } catch { /* 读不到下次连上再看 */ }
}
function reloadWhenIdle() {
  const a = document.activeElement, typing = a && /^(INPUT|TEXTAREA)$/.test(a.tagName) && a.value;
  const busy = typing || document.getElementById('scrim')?.classList.contains('on')
    || document.querySelector('.chat .send:disabled') || /^#\/lesson/.test(location.hash);
  if (busy) return setTimeout(reloadWhenIdle, 30000);
  location.reload();
}
function connect() {
  stop();
  es = new EventSource('/api/events');
  const pet = () => { clearTimeout(dog); dog = setTimeout(fail, 40000); };
  // 收到东西、或连稳了 10 秒才把退避清零：连上就断的服务器不会每秒重连一次
  const good = () => { pet(); wait = 1000; };
  es.onopen = () => {
    pet();
    steady = setTimeout(() => (wait = 1000), 10000);
    liveState(true);
    if (dropped) KINDS.forEach(fire);
    checkVersion();
    dropped = false;
  };
  es.onmessage = e => { good(); try { const k = JSON.parse(e.data).kind; if (k === 'web') checkVersion(); else fire(k); } catch (err) {} };
  es.addEventListener('ping', good);
  es.onerror = fail;
}
// 藏起来的标签页不占连接：浏览器对同一个站点总共只给 6 条，开多了别的标签页会读不到数据；回来时重连并补刷一次
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { stop(); dropped = true; } else if (!es) connect();
});
if (document.hidden) dropped = true; else connect();
