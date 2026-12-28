// 健身页的教练弹层：改了什么、它记住的、今天的对话、说一句、填 key。改什么、数字多少全由后端给，这里只画。
import { h, num, button } from '../kit.js';
import { getJson, postJson } from '../ui.js';
import { laterDay, received, unsay } from '../gym-logic.js';
import { today, pickedKind } from '../gym-store.js';
import { toast, md, weekday, days, drawing, short, plain, DOWN, KEYED } from '../gym-art.js';

// 只放内存里（切页还在，刷新就没了）：没发出去的字、正在等的那句、上一次没成的原因。不进 localStorage
const T = { draft: '', about: null, pending: null, down: null, ui: null };

// 一处改动写成一句：组数、重量、次数哪样变了写哪样
const span = r => (r[0] === r[1] ? `${r[0]}` : `${r[0]}–${r[1]}`);
const what = o => ({ drop: '不练了', pause: '先不练', add: o.sets ? `新加 ${o.sets[1]} 组` : '新加的' })[o.type] || [o.type === 'swap' && `换掉${o.from_zh}`, o.sets && o.sets[0] !== o.sets[1] && `${o.sets[0]} → ${o.sets[1]} 组`, o.weight && `${o.weight[0]} → ${o.weight[1]} kg`, o.reps && `${span(o.reps[0])} → ${span(o.reps[1])} 次`].filter(Boolean).join('，') || (o.sets ? `${o.sets[1]} 组` : '');
const totals = t => (t ? [['items', '个动作'], ['sets', '组'], ['minutes', '分钟']].filter(([k]) => t[k]).map(([k, u]) => [...t[k].map(Math.round), u]).filter(([a, b]) => a !== b).map(([a, b, u]) => `${a} → ${b} ${u}`).join('，') : '');

// c：gym-view.js 给的今天这份数据和弹层、存取那几个函数
export function mountCoach(c) {
  const { D, N, coached, injury } = c;
  let ui = null, poll = 0, keyMsg = '', keyForm = null; // ui = 弹层开着时的几个节点
  const me = T.ui = { reload: () => c.reload(), paint: () => { paint(); c.draw(); } };
  const down = () => T.down?.state || (D.coach === undefined ? null : !D.coach || c.stale.has('coach') ? 'offline' : D.coach.state !== 'ok' ? D.coach.state : null);
  const busy = () => !!T.pending || !!D.coach?.busy;

  // 说一句话：关了弹层、切了页也接着等，回来画在当时开着的那一页上
  async function say(text) {
    text = text.trim();
    if (busy() || !text) return;
    const kind = pickedKind(), about = T.about, was = T.down?.kept ? T.down : null;
    Object.assign(T, { draft: '', about: null, down: null, pending: { text, at: Date.now() } });
    T.ui.paint();
    const slow = setTimeout(() => T.ui.paint(), 15000);
    let r, mark = { text, last: D.coach?.messages.at(-1)?.id ?? 0 };
    try {
      if (was || !D.coach) { // 上次断在半路，后端可能其实收到了：先看一眼再发，不然重复花钱、重复减组
        mark = was || { text, last: Infinity };
        const t = await getJson('/api/gym/coach');
        if (received(was, t.messages)) r = { status: 'got' };
        else if (was && t.busy) r = { status: was.state };
        else mark = { text, last: t.messages.at(-1)?.id ?? 0 };
      }
      if (!r) {
        const res = await postJson('/api/gym/coach', { text, ...(kind ? { kind } : {}), ...(about ? { about } : {}) }, 'POST', 330000); // 后端最多想两轮，每轮 120 秒，前面还可能排着一句
        r = res.ok ? await res.json() : { status: 'error' };
      }
    } catch { r = { status: 'offline' }; }
    clearTimeout(slow);
    T.pending = null;
    if (!r.card) { // 没进对话：话放回输入框（等的时候又打了字就接在后面）；上次那句其实收到了，就只放回后来加的
      T.draft = [r.status === 'got' ? unsay(text, was.text) : text, T.draft].filter(Boolean).join('\n');
      if (r.status !== 'got') T.about = about;
      else if (T.draft) toast('刚才那句已经收到了，这句还没发');
    }
    if (r.status === 'offline' || r.status === 'error') T.down = { state: r.status, kept: !r.card, ...mark };
    await T.ui.reload();
    T.ui.paint();
  }
  const retry = () => { if (T.down?.kept && T.draft.trim()) return say(T.draft); T.down = null; c.reload(); };

  const forget = m => c.post('忘掉', '/api/gym/coach/forget', { id: m.id }, `忘掉了：${m.text}`, { undo: () => () => c.post('撤销', '/api/gym/coach/forget', { id: m.id, undo: true }, '又记住了') });
  // 平常今天和后面几天一起退；教练让歇的时候只退那天之后的，歇的那天留着。只想今天练，从主卡的「还想练」走
  // 最近一句没经过 Claude、只由程序认的话：可能漏了哪里疼。急性的（胸闷、头晕）和没有动作可避开的，点部位没用，不叫点；这句以后点过部位也不再提
  const HEARD = 'workbench-heard', tagOf = m => `${today()}:${m.id}`;
  let placed = '';
  try { placed = localStorage.getItem(HEARD) || ''; } catch { /* 读不了就再提一次 */ }
  const guessed = () => { const m = D.coach?.unheard && D.coach.messages.findLast(x => x.card?.unheard); return m && !m.card.acute && !injury().acute && !(m.card.sore.length && m.card.sore.every(z => z === '别处')) && placed !== tagOf(m) ? m : null; };
  const place = () => { const m = guessed(); if (!m) return; placed = tagOf(m); try { localStorage.setItem(HEARD, placed); } catch { /* 存不下就只在这次打开时管用 */ } };
  const undoable = () => {
    if (injury().acute || !(D.coach?.edited || coached().edited)) return '';
    if (!c.halted()) return '回到原计划';
    const { day } = N().late || N();
    return N().week.days.some(d => d.coached && d.day > day) ? `${c.when() === '今天' ? '后面几天' : c.when() + '之后的'}回到原计划` : '';
  };
  const back = () => {
    if (!c.halted()) return c.post('回到原计划', '/api/gym/coach/reset', {}, r => (r.n ? '今天和后面几天都回到原计划了' : '没有要退的改动'), { undo: c.putBack });
    const { day, kind } = N().late || N(), kept = `${c.when()}还是${restName(coached())}`;
    return c.post('后面几天回到原计划', '/api/gym/coach/reset', { day, kind, later: true }, r => (r.n ? `后面几天回到原计划了，${kept}` : '没有要退的改动'), { undo: c.putBack });
  };
  async function feel(due, v) {
    if (await c.write('记感觉', () => c.call('/api/gym/feedback', { day: due.day, state: v }), '记下了，下次照这个调', { key: '记感觉' + v }) === true && v === 'tired') ui?.input.focus(); // 说累：教练那句「哪块累」已经在对话里了
  }

  // ---- 弹层里一段一段，数据变了只换那一段：正在打的字、正在粘的 key、展开着的旧改动都不动 ----
  function part(k, v, make) {
    const sig = JSON.stringify(v), e = ui.at[k];
    if (ui.sig[k] === sig) return;
    ui.sig[k] = sig;
    const had = e.contains(document.activeElement);
    e.replaceChildren(...h('div', null, make()).childNodes);
    if (had) (e.querySelector('button, input') || ui.input).focus();
  }
  const row = (o, mark) => h('li', null, drawing(o.id), h('span', null, h('b', null, `${o.zh}，${what(o)}${mark ? '，刚改' : ''}`), o.why && h('small', null, o.why)));
  const restName = o => (o.acute ? '先别练' : o.mode === 'cardio' ? `轻松有氧${o.cardio_min ? ` ${o.cardio_min} 分钟` : ''}` : '休息');
  function laterText(l, old) {
    const on = laterDay(N().week.days, l, today(), old);
    return on && `${!on.day ? '下次' : on.day === today() ? '今天' : `周${weekday(on.day)}`}${short(c.dayOf(l.kind))}：${l.mode !== 'train' ? restName(l) : l.changes.map(o => `${o.zh}${what(o)}`).join('，') || '照原计划'}`;
  }
  // 一条消息。folded = 已经不是现在这份计划的旧改动，折起来；old = 它说的后面几天也不算数了
  function message({ m, folded, old, n, mem, sore }) {
    if (m.who === 'me') return h('li', { class: 'me', 'aria-live': 'off' }, m.text);
    if (m.who === 'note') return h('li', { class: 'note' }, `${m.at.slice(11, 16)} ${m.text}`.trim(), sore && h('p', null, `${sore.join('、')}还停着，不疼了点「好了」`));
    const k = m.card;
    return h('li', { class: 'coach' }, m.text || (k?.changed ? '改好了。' : ''), k && [
      k.changed && folded && h('details', null, h('summary', null, `第 ${n} 次改：${k.mode !== 'train' ? restName(k) : totals(k.totals) || `改了 ${k.changes.length} 处`}`), k.changes.map(o => h('p', null, `${o.zh}，${what(o)}`))),
      k.status === 'none' && h('p', null, '今天的计划没变'), k.blocked?.length > 0 && h('p', null, `这条没照做：${k.blocked.join('；')}`),
      k.later?.map(l => laterText(l, old)).filter(Boolean).map(t => h('p', null, t)),
      k.remembered?.map(o => { const on = mem.includes(o.id); return h('p', null, `${on ? '记住了' : '忘掉了'}：${o.text}`, on && plain('别记', () => forget(o), { name: `别记：${o.text}` })); })]);
  }
  const newest = () => { const all = D.coach?.messages || []; return all.slice(all.findLastIndex(m => m.who === 'note' && m.text === '回到原计划') + 1).findLast(m => m.card?.changed); };
  function paintTalk() {
    const all = D.coach?.messages || [], changed = all.filter(m => m.card?.changed), cut = all.findLastIndex(m => m.who === 'note' && m.text === '回到原计划'), now = newest(), sore = injury().sore.map(p => p.zh), known = new Set(D.coach?.memory.map(x => x.id));
    const want = all.map((m, i) => ({ m, folded: m !== now || all.some((x, j) => j > i && x.who === 'note' && x.text === '今天回到原计划' && x.at.slice(0, 10) === m.card?.day), old: m !== now || all.some((x, j) => j > i && x.who === 'note' && x.text === '后面几天回到原计划'), n: changed.indexOf(m) + 1, mem: (m.card?.remembered || []).map(x => x.id).filter(x => known.has(x)), sore: i === cut && sore.length ? sore : null }));
    if (T.pending) want.push({ m: { who: 'me', text: T.pending.text } });
    const had = new Map([...ui.talk.children].map(e => [e.sig, e]));
    const nodes = want.map(o => {
      const sig = JSON.stringify([o.m.who === 'me' ? o.m.text : o, o.m.card?.later?.length ? N().week.days : 0]), e = had.get(sig) || message(o); // 自己那句：等的时候和存好后是同一个节点
      had.delete(sig);
      e.sig = sig;
      return e;
    });
    const more = nodes.length > ui.talk.children.length, focus = ui.talk.contains(document.activeElement);
    for (const e of [...ui.talk.children]) if (!nodes.includes(e)) e.remove(); // 只动变了的：整批重放会让读屏把旧话再念一遍
    nodes.forEach((e, i) => { if (ui.talk.children[i] !== e) ui.talk.insertBefore(e, ui.talk.children[i] || null); });
    if (focus && !ui.talk.contains(document.activeElement)) ui.talk.focus();
    ui.talk.hidden = !nodes.length;
    const mine = nodes.findLast(e => e.className === 'me');
    if (more) ui.talk.scrollTop = mine ? mine.offsetTop - ui.talk.offsetTop - 8 : ui.talk.scrollHeight; // 从自己最近那句看起：直接到底会把教练的话切掉
  }
  function paint() {
    if (!ui) return;
    const v = D.coach, now = coached(), ch = now.changes || [], dn = down(), due = N().feedback_due, tired = !c.restToday() && N().tired, wait = busy(), slow = T.pending && Date.now() - T.pending.at >= 14900, keyed = KEYED.includes(dn), here = v?.key?.here;
    part('down', [dn, wait, v?.text, !!T.down?.kept, here, c.halted(), D.coach === undefined], () => (D.coach === undefined ? h('p', { class: 'k-note', role: 'status' }, '正在读教练的话') : dn && !wait && h('div', { class: 'gy-line' }, h('p', { role: 'status' }, c.calmer(`${(!T.down && v?.text) || DOWN[dn] || DOWN.error}`.replace(/。?$/, '。')), T.down?.kept && '你刚才那句还在。', keyed && !here && '要在电脑上填 key。'), !keyed && dn !== 'cap' && button({ label: '再试一次', small: true, onClick: retry }))));
    if (keyed && here && !wait) keyForm ||= makeKey(); else if (keyed || !here) dropKey();
    if (keyForm ? ui.at.key.firstChild !== keyForm : ui.at.key.firstChild) ui.at.key.replaceChildren(...(keyForm ? [keyForm] : []));
    part('due', [due], () => due && h('div', { class: 'gy-line' }, h('p', null, `${{ 0: '今天', 1: '昨天' }[days(due.day, today())] || md(due.day)}练${short(c.dayOf(due.kind))}，感觉怎么样？`), h('div', { class: 'gy-chips' }, c.FEEL.map(([s, t]) => plain(t, () => feel(due, s))), plain('直接说', () => { T.about = due.day; paint(); ui.input.focus(); }))));
    part('says', [tired, now.note, !!guessed(), injury().unclear], () => [injury().unclear ? h('div', { class: 'gy-line' }, h('p', null, '还没说哪里疼，点一下先停那一块。')) : guessed() && h('div', { class: 'gy-line' }, h('p', null, '这句是程序认的，可能漏了哪里疼，点一下部位更稳。'), button({ label: '点部位', small: true, onClick: c.painSheet })), tired && h('p', null, tired.reason.replace(/。?$/, '。')), now.note && h('p', null, now.note)]);
    const last = newest(), fresh = (v?.messages || []).filter(m => m.card?.changed).length > 1 ? (last?.card.changes || []).filter(o => o.fresh).map(o => o.id) : [];
    const all = N().pairs.flatMap(p => [p.a, p.b]).filter(Boolean), did = all.filter(x => now.done?.includes(x.id)), same = all.filter(x => !ch.some(o => o.id === x.id) && !now.done?.includes(x.id)).length;
    part('changes', [ch, now.mode, now.why, now.totals, now.acute, fresh, did.map(x => x.id), same, c.when()], () => (ch.length || c.halted()) && [
      h('h3', null, c.halted() ? (now.acute ? '今天先别练' : `${c.when()}${restName(now)}`) : `${c.when()}改了 ${ch.length} 处`), c.halted() ? now.why && h('p', null, now.why.replace(/。?$/, '。')) : totals(now.totals) && h('p', { class: 'k-note' }, totals(now.totals)),
      ch.length > 0 && h('ul', { class: 'gy-changes' }, ch.map(o => row(o, fresh.includes(o.id)))),
      !c.halted() && (did.length > 0 || same > 0) && h('p', { class: 'k-note' }, [did.length && `${did.map(x => x.zh).join('、')}已经练了，没动`, same && `另外 ${same} 个没变`].filter(Boolean).join('。') + '。')]);
    part('back', [undoable()], () => undoable() && h('div', { class: 'gy-row' }, button({ label: undoable(), small: true, onClick: back })));
    part('memory', [v?.memory], () => v?.memory.length > 0 && [h('h3', null, '它记住的'), h('ul', { class: 'gy-memory' }, v.memory.map(m => h('li', null, h('span', null, m.text, h('small', null, m.day ? `${md(m.day)}你说的` : '你说的')), plain('忘掉', () => forget(m), { name: `忘掉：${m.text}` }))))]);
    paintTalk();
    part('wait', [wait, slow], () => wait && h('p', { class: 'k-note', role: 'status' }, slow ? '还在想。可以先关掉，改好了会写在主卡上' : '教练在想今天怎么改'));
    if (ui.input.value !== T.draft) ui.input.value = T.draft;
    ui.go.disabled = wait || !T.draft.trim();
    ui.input.placeholder = T.about ? '说说那次练得怎么样' : keyed || dn === 'cap' ? '哪里疼可以直接说，会先停掉那块' : v?.messages.at(-1)?.card?.status === 'ask' ? '回一句' : '累、疼、赶时间，直接说';
    part('foot', [v?.spend, v?.key, keyMsg, !!keyForm, dn], () => [h('p', { class: 'k-note' }, `${v?.spend ? `这个月约用了 $${num(v.spend.usd, 2)}${v.spend.cap != null ? `，上限 $${num(v.spend.cap)}` : ''}。` : ''}${c.MEDICAL}`),
      v?.key?.saved && !keyed && h('div', { class: 'gy-line' }, h('p', { class: 'k-note', role: 'status' }, `Claude 的 key ${keyMsg || (v.key.ok ? '已存好、能用' : '已存好')}`), here && !keyForm && plain('换 key', () => { keyMsg = ''; keyForm = makeKey(); paint(); keyForm.querySelector('input').focus(); }))]);
  }

  // 填 key：密码框，存完立刻清空；失败时选中，直接再粘就覆盖
  const dropKey = () => { if (keyForm) keyForm.querySelector('input').value = ''; keyForm = null; };
  function makeKey() {
    const input = h('input', { type: 'password', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', 'aria-label': '把 Claude 的 key 粘在这里' }), err = h('p', { role: 'alert' }), go = h('button', { class: 'k-btn', type: 'submit' }, h('span', null, '存好并试一下'));
    return h('form', { class: 'k-form gy-key', novalidate: true, onsubmit: async e => {
      e.preventDefault();
      const key = input.value.trim(), old = D.coach?.key?.saved && D.coach.state === 'ok', d = c.box();
      if (!key || go.disabled) return input.focus();
      d.busy = go.disabled = input.disabled = true;
      go.firstChild.textContent = '正在试';
      err.textContent = '';
      let r;
      try { const res = await postJson('/api/gym/coach/key', { key }, 'POST', 40000), j = await res.json(); r = res.ok ? j : { text: j.detail }; } catch { r = {}; }
      d.busy = go.disabled = input.disabled = false;
      go.firstChild.textContent = '存好并试一下';
      if (r.ok) {
        dropKey();
        keyMsg = r.shadowed ? r.text : '已存好、能用';
        T.down = null;
        await c.reload();
        dropKey(); // 重读时先到的那份还写着没有 key，会又画出一个空框
        paint();
        ui?.input.focus(); // 没说成的那句还在输入框里，不自动发出去
        return;
      }
      if (!ui) return; // 试的时候离开了，框已经清空
      err.textContent = `${typeof r.text === 'string' ? r.text : '没连上，没法试，所以还没存'}${old ? '。原来那个还在用' : ''}`;
      input.focus();
      input.select();
    } }, h('label', { class: 'gy-hole' }, h('span', null, '把 Claude 的 key 粘在这里'), h('span', { class: 'k-input' }, input)), h('p', { class: 'k-note' }, '只存在你这台电脑上，存完就不再显示。'), err, go);
  }

  function open() {
    const fine = !matchMedia('(pointer: coarse)').matches, at = Object.fromEntries(['down', 'key', 'due', 'says', 'changes', 'back', 'memory', 'wait', 'foot'].map(k => [k, h('div', { class: 'gy-part' })]));
    const talk = h('ul', { class: 'gy-talk', tabindex: 0, 'aria-label': '今天的对话', 'aria-live': 'polite', hidden: true });
    const input = h('textarea', { 'aria-label': '想说什么', rows: 2, maxlength: 500, oninput: () => { T.draft = input.value; go.disabled = busy() || !T.draft.trim(); },
      // 电脑回车发送、Shift+回车换行；选字时的回车不算；手机上回车就是换行
      onkeydown: e => { if (fine && e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); say(input.value); } } });
    const go = button({ label: '发送', kind: 'primary', onClick: () => say(input.value) });
    const words = ['很累', '有点疼', '只有 30 分钟', '不想碰绳索'].map(t => plain(t, () => { T.draft = [T.draft.trim(), t].filter(Boolean).join('，'); paint(); input.focus(); input.setSelectionRange(T.draft.length, T.draft.length); })); // 只填进输入框，不自动发
    c.pop('教练', [at.down, at.key, at.due, at.says, at.changes, at.back, at.memory, talk, at.wait, h('div', { class: 'gy-say' }, h('div', { class: 'gy-chips' }, words), input, h('div', { class: 'gy-row' }, go, button({ label: '哪里疼', onClick: c.painSheet }))), at.foot], { wide: 480, keepText: true, onClose: () => {
      if (ui?.input !== input) return;
      if (!T.pending && !T.down?.kept) T.about = null;
      dropKey(); // 关掉就清空，key 不留在页面里
      keyMsg = '';
      ui = null;
    } });
    ui = { at, sig: {}, talk, input, go };
    paint();
    if (fine) (keyForm?.querySelector('input') || input).focus({ preventScroll: true }); // 手机上不自动弹键盘
  }

  return {
    // 每次读到新的：弹层开着就地更新
    set() {
      const v = D.coach;
      if (v && received(T.down, v.messages)) { // 断在半路，其实收到了：输入框里那句拿掉，不能再发一遍
        T.draft = unsay(T.draft, T.down.text);
        T.down = T.about = null;
      }
      if (v && !c.stale.has('coach') && T.down?.state === 'offline' && !T.down.kept) T.down = null; // 又连上了
      clearTimeout(poll);
      if (v?.busy && !T.pending) poll = setTimeout(() => c.alive() && c.reload(), 8000); // 别的设备在说：事件漏了也能等到它说完
      paint();
    },
    busy, open, down, guessed, placed: place,
    leave() { clearTimeout(poll); dropKey(); if (T.ui === me) T.ui = { reload: async () => {}, paint() {} }; },
  };
}
