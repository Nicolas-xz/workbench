import { el, shown, tidy, kindName, openModal, closeModal } from './ui.js';
import { temporarySheet } from './sheet-history.js';

export function openCalendarModal(nodes, returnFocus) {
  openModal(nodes);
  const finish = temporarySheet(closeModal);
  const scrim = document.getElementById('scrim');
  scrim.addEventListener('closed', () => {
    finish();
    if (document.activeElement === document.body || scrim.contains(document.activeElement))
      returnFocus?.()?.focus({ preventScroll: true });
  }, { once: true });
}

const WD = ['日', '一', '二', '三', '四', '五', '六'];

// 完成记录的键：和后端 log.norm 同一条规则（空白压成一个空格）
export const norm = t => t.split(/\s+/).filter(Boolean).join(' ');
export const doneKey = (date, row) => `${date}|${row[0]}|${norm(row[2])}`;

const KINDS = ['class', 'must', 'proj', 'flex', 'life'];
const daySelect = (days, cur) => {
  const sel = el('select', null, { className: 'text', ariaLabel: '哪一天' });
  sel.append(...days.map(dd => { const z = new Date(dd + 'T12:00'); return el('option', `周${WD[z.getDay()]} ${z.getDate()}日`, { value: dd, selected: dd === cur }); }));
  return sel;
};
const kindSelect = cur => {
  const sel = el('select', null, { className: 'text', ariaLabel: '类型' });
  sel.append(...KINDS.map(kk => el('option', kindName(kk), { value: kk, selected: kk === cur })));
  return sel;
};

// 点开一件事：标题、时间、步骤、为什么这样排、去做的链接；有 actions 时下面能打勾（可写一句做了什么）、改时间文字、挪到明天、删掉
// actions = { done, onDone(day,row,on,note), onEdit(op), days（这一周的日期，改时间用）,
//             links(row) → [{href,text}], more(day,row) → Promise<节点[]>|null（打开后再补的详解，比如健身动作单） }
export function detail(day, row, actions = {}) {
  const { done = false, onDone, onEdit, days = [], links, more } = actions;
  const [s, e, t, k] = row, dt = new Date(day.date + 'T12:00');
  const chip = el('span', kindName(k), { className: 'chip' });
  chip.style.setProperty('--c', `var(--k-${k})`);
  const tm = el('div', s + (e ? ' – ' + e : ''), { className: 'tm' });
  tm.append(el('small', `周${WD[dt.getDay()]} · ${dt.getMonth() + 1}月${dt.getDate()}日`));
  const x = el('button', '×', { type: 'button', className: 'x', ariaLabel: '关闭' });
  x.onclick = closeModal;
  const nodes = [x, chip, el('h3', tidy(shown(t))), tm];
  const parts = shown(t).split(/；|→/).map(p => p.trim()).filter(Boolean);
  if (parts.length > 1) {
    const ol = el('ol', null, { className: 'steps' });
    ol.append(...parts.slice(1).map(p => el('li', p)));
    nodes.push(el('span', '步骤', { className: 'lbl' }), ol);
  } else if (tidy(shown(t)) !== shown(t)) nodes.push(el('p', shown(t)));
  if (day.head) {
    const p = el('p', null, { className: 'dim' });
    p.append(el('span', '当天', { className: 'lbl' }), shown(day.head));
    nodes.push(p);
  }
  if (day.note && k !== 'life') nodes.push(el('span', '为什么这样排', { className: 'lbl' }), el('p', shown(day.note), { className: 'dim' }));
  const extra = more && more(day, row);
  if (extra) {
    const slot = el('div', null, { className: 'more' });
    extra.then(ns => slot.replaceChildren(...ns), () => {});
    nodes.push(slot);
  }
  const go = (links && links(row)) || [];
  if (go.length) {
    const box = el('div', null, { className: 'golinks' });
    box.append(...go.map(g => {
      const a = el('a', g.text, { className: 'golink', href: g.href });
      if (g.href.startsWith('#')) a.onclick = e => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        if (location.hash === g.href) closeModal();
        else location.replace(g.href);
      };
      return a;
    }));
    nodes.push(box);
  }
  const msg = el('p', null, { className: 'err', role: 'alert' });
  const run = async (btn, fn) => {
    btn.disabled = true;
    msg.textContent = '';
    try { await fn(); closeModal(); } catch (err) { msg.textContent = err.message || '没改成，稍后再试'; btn.disabled = false; }
  };
  // ① 完成
  if (onDone && k !== 'life') {
    const box = el('div', null, { className: 'acts' });
    if (done) {
      const b = el('button', '✓ 已完成 · 点这里撤销', { type: 'button', className: 'btn' });
      b.onclick = () => run(b, () => onDone(day, row, false));
      box.append(b);
    } else {
      const note = el('input', null, { className: 'text wide', placeholder: '做了什么、做到哪了（可不写）', maxLength: 200, ariaLabel: '备注' });
      const b = el('button', '标记完成', { type: 'button', className: 'btn primary' });
      b.onclick = () => run(b, () => onDone(day, row, true, note.value));
      note.onkeydown = ev => { if (ev.key === 'Enter') b.click(); };
      box.append(note, b);
    }
    nodes.push(box);
  }
  // ② 改：没做挪到明天 / 改时间文字 / 删。课不给改（用户 11-26 硬规则：时间跟老师的课表一模一样）
  if (onEdit && k === 'class') nodes.push(el('p', '课的时间是老师定的，不能挪', { className: 'note' }));
  else if (onEdit) {
    const base = { day: day.date, start: s, title: t };
    const di = days.indexOf(day.date);
    if (di >= 0 && di < days.length - 1) {
      const quick = el('div', null, { className: 'acts' });
      const b = el('button', '没做 → 挪到明天同一时间', { type: 'button', className: 'btn' });
      b.onclick = () => run(b, () => onEdit({ op: 'move', ...base, to_day: days[di + 1], to_start: s, to_end: e }));
      quick.append(b);
      nodes.push(quick);
    }
    const form = el('details', null, { className: 'editbox' });
    form.append(el('summary', '改时间、改文字、删掉'));
    const dSel = daySelect(days, day.date), kSel = kindSelect(k);
    const sIn = el('input', null, { type: 'time', className: 'text', value: s, step: 900, ariaLabel: '开始' });
    const eIn = el('input', null, { type: 'time', className: 'text', value: e, step: 900, ariaLabel: '结束' });
    const tIn = el('input', null, { className: 'text wide', value: t, ariaLabel: '做什么' });
    const row1 = el('div', null, { className: 'frow' });
    row1.append(dSel, sIn, el('span', '–'), eIn, kSel);
    const save = el('button', '保存', { type: 'button', className: 'btn primary' }), del = el('button', '删掉这件', { type: 'button', className: 'btn danger' });
    save.onclick = () => run(save, async () => {
      const renamed = tIn.value.trim() !== t.trim();
      if (renamed || kSel.value !== k) await onEdit({ op: 'update', ...base, new_title: tIn.value, kind: kSel.value });
      if (dSel.value !== day.date || sIn.value !== s || eIn.value !== e)
        await onEdit({ op: 'move', ...base, title: renamed ? tIn.value : t, to_day: dSel.value, to_start: sIn.value, to_end: eIn.value });
    });
    del.onclick = () => { if (confirm('删掉「' + tidy(shown(t)) + '」？')) run(del, () => onEdit({ op: 'delete', ...base })); };
    const row2 = el('div', null, { className: 'acts' });
    row2.append(save, del);
    form.append(row1, tIn, row2);
    nodes.push(form);
  }
  nodes.push(msg);
  return nodes;
}
