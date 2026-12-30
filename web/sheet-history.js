// i 属于外壳路由。弹层只在当前页上加一条，保留页面自己的 state；翻条只替换内容。
// 普通层在内存里登记关闭动作，深链层由页面按地址恢复（刷新后也一样）。
let serial = 0, current, pending, landing, base;
const stack = [], readers = new Map();
const marker = () => history.state?.sheet;

export function pushSheet(kind, url, fields) {
  landing = null;
  const parent = marker();
  const sheet = {
    kind, id: `${Date.now()}-${++serial}`, from: location.href,
    key: window.navigation?.currentEntry?.key,
    depth: kind === 'temporary' ? (parent?.depth || 0) + 1 : 0,
  };
  // 前进到已关掉的普通层，再开时复用空位。后退仍回原条目。
  if (parent?.depth && !stack.some(item => item.id === parent.id)) {
    Object.assign(sheet, { key: parent.key, from: parent.from, depth: parent.depth, parent: parent.parent });
    history.replaceState({ ...history.state, ...fields, sheet }, '', url);
  } else {
    sheet.parent = parent?.id;
    history.pushState({ ...history.state, ...fields, sheet }, '', url);
  }
  base = entry();
  current = sheet;
  return sheet.id;
}

export function replaceSheet(url, fields) {
  history.replaceState({ ...history.state, ...fields }, '', url);
  base = entry();
}

// 让出输入任务，并给已发出的遍历一个浏览器消息往返的机会。消息不携带页面数据，
// 回调还要核对条目标记；不能把一次绘制或消息到达本身当成退完的凭据。
function afterInput(fn) {
  let done = false;
  function run() {
    if (done) return;
    done = true;
    document.removeEventListener('visibilitychange', run);
    fn();
  }
  if (document.hidden) return setTimeout(run);
  document.addEventListener('visibilitychange', run);
  requestAnimationFrame(() => {
    if (done) return;
    const name = `sheet-${Math.random()}`;
    let send, receive;
    try {
      send = new BroadcastChannel(name);
      receive = new BroadcastChannel(name);
      receive.onmessage = () => { receive.close(); run(); };
      send.postMessage(null);
    } catch {
      receive?.close();
      requestAnimationFrame(run);
    } finally { send?.close(); }
  });
}

// 只有当前条目的主人可以发起关闭。已经由浏览器退掉的层，其异步 close 事件不能再退。
export function closeSheet(kind) {
  const sheet = marker();
  if (sheet?.kind !== kind) return false;
  if (pending) return true;
  pending = { sheet, next: [] };
  if (sheet.key && window.navigation?.traverseTo) {
    window.navigation.traverseTo(sheet.key).committed.catch(() => {
      if (pending?.sheet !== sheet) return;
      const { next } = pending;
      pending = null;
      next.forEach(afterSheet);
    });
  } else {
    // 老浏览器没有按 key 定位的接口。让当前输入及其引起的历史遍历先交给浏览器，
    // 再检查是否仍是原条目；popstate 一到就撤销请求。只有 popstate 能解锁后续打开。
    afterInput(() => {
      if (pending?.sheet !== sheet || marker()?.id !== sheet.id) return;
      pending.relative = true;
      history.go(-1);
    });
  }
  return true;
}

export function afterSheet(fn) {
  if (pending) pending.next.push(fn);
  else fn();
}

const entry = () => window.navigation?.currentEntry?.key || location.href;
// 课程和更多菜单复用同一个 dialog，重新登记也意味着上一层已消失。
const dialogs = new WeakMap();
export function registerDialog(dialog) { dialogs.set(dialog, {}); }

export const topSheet = () => stack.at(-1)?.dialog;

export function temporarySheet(dismiss, dialog = document.getElementById('scrim')) {
  registerDialog(dialog);
  const item = { dismiss, dialog };
  afterSheet(() => {
    if (!item.dismiss) return;
    item.id = pushSheet('temporary');
    stack.push(item);
  });
  return () => {
    if (!item.dismiss) return;
    item.dismiss = null;
    if (item.id && marker()?.id === item.id) closeSheet('temporary');
  };
}

export function watchSheet(kind, sync) {
  readers.set(kind, sync);
  return () => readers.delete(kind);
}

// 路由确认可以离开后才能跨空位，否则会和未保存表单的回退抢同一步。
export function skipStaleSheet() {
  const sheet = marker();
  if (!sheet?.depth || stack.some(item => item.id === sheet.id)) return;
  // 历史满时浏览器可能淘汰原来的底页，留下同地址的弹层条目。它现在就是底页。
  const nav = window.navigation;
  if (sheet.key && nav && !nav.entries().some(e => e.key === sheet.key)) {
    replaceSheet(undefined, { sheet: undefined });
    current = undefined;
    return;
  }
  history.go(-sheet.depth);
}

let tap, escape;
function guard(e) {
  if (!e.isTrusted || (e.type === 'click' && !e.detail)) return;
  const dialog = e.target.closest?.('dialog');
  const gone = input => !input.dialog.open || !input.dialog.isConnected || dialogs.get(input.dialog) !== input.token;
  const block = () => { e.preventDefault(); e.stopImmediatePropagation(); };
  if (e.type === 'keydown') {
    tap = null;
    if (e.key !== 'Escape') return;
    // 连按只保护原来压在下面的层。期间主动新开的弹层应当能立刻按 Esc 关闭。
    if (escape && gone(escape) && e.timeStamp - escape.time < 180 &&
        (!dialog || escape.below.has(dialogs.get(dialog)))) return block();
    escape = dialogs.has(dialog) && { dialog, token: dialogs.get(dialog), time: e.timeStamp,
      below: new Set([...document.querySelectorAll('dialog[open]')].filter(d => d !== dialog).map(d => dialogs.get(d))) };
    return;
  }
  const { clientX: x, clientY: y } = e.changedTouches?.[0] || e;
  if (e.type === 'pointerdown') {
    const blocked = tap && (tap.blocked || gone(tap)) &&
      e.timeStamp - tap.time < 500 && Math.hypot(x - tap.x, y - tap.y) < 40;
    tap = (blocked || dialogs.has(dialog)) && { dialog, token: dialogs.get(dialog), blocked, x, y, time: e.timeStamp };
  }
  if (!tap) return;
  // touchend 时浏览器可能已关层，合成的鼠标事件不能落到底页。
  if (tap.blocked || gone(tap)) return block();
  if (e.type === 'click') { tap.clicked = true; tap.link = e.target.closest?.('a[href]')?.href; }
}

export function installSheets(holdModal) {
  current = marker();
  base = entry();
  for (const type of ['pointerdown', 'pointerup', 'touchend', 'mousedown', 'mouseup', 'click', 'keydown'])
    addEventListener(type, guard, { capture: true, passive: false });

  // 只认本次 popstate 处理过的目标，下一次遍历立刻作废。
  let handled, restoring;
  addEventListener('hashchange', e => {
    if (handled === e.newURL) e.stopImmediatePropagation();
    handled = null;
  }, true);
  addEventListener('popstate', e => {
    handled = null;
    const local = () => { handled = location.href; e.stopImmediatePropagation(); };
    const old = current, next = pending?.next, dest = marker(), at = entry();
    if (restoring) {
      local();
      restoring = false;
      return;
    }
    // 无按 key 遍历时，只有主动发出相对关闭才防第二次越界。刷新清理不走这里。
    // 有 key 时底页换领域、换日期后仍认同一条。没有时核对地址和下层标记。
    const back = old && (old.key ? old.key === at : old.from === location.href && old.parent === dest?.id);
    if (landing?.undo) {
      local();
      const direct = landing.direct;
      landing = null;
      if (!direct) return;
      pending.relative = false;
    } else if ((pending?.relative && !back) ||
               (landing && (landing.base !== at || landing.url !== location.href || landing.id !== dest?.id))) {
      local();
      landing = { undo: true, direct: !!pending?.relative };
      history.forward();
      return;
    }
    if (pending?.relative) {
      const target = landing = { base: at, url: location.href, id: dest?.id };
      afterInput(() => { if (landing === target) landing = null; });
    }

    const forward = dest && (dest.key || dest.from) === base && old?.id !== dest.id;
    const top = stack.at(-1);
    if (top?.dismiss && top.id === old?.id) {
      const to = location.href;
      if (holdModal(back ? undefined : () => afterSheet(() => {
        // 已退回底页。接下来是确认过的跳转，不能当作相对关闭时多退了一步。
        landing = null;
        location.href = to;
      }))) {
        local();
        restoring = true;
        history.go(back ? 1 : -1);
        return;
      }
    }
    if (!pending && (tap?.blocked || tap?.clicked) && tap.link !== location.href) tap = null;
    pending = null;
    current = dest;
    base = at;

    const keep = stack.findIndex(item => item.id === current?.id);
    while (stack.length > keep + 1) stack.pop().dismiss?.();
    if (keep >= 0 && !stack[keep].dismiss) closeSheet('temporary');

    // 深链由本页恢复。外层普通弹层的进退不能触发底页自己的监听。
    const layer = back ? old : forward ? current : null;
    const sync = readers.get(layer?.kind);
    if (sync) {
      local();
      sync(e.state);
    }
    if (old?.depth || current?.depth) e.stopImmediatePropagation();
    if (back) next?.forEach(afterSheet);
  });
}
