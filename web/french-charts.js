// 法语页无状态基础件与 SVG 图形：图标、按钮、法语排版、比对高亮、倒计时圆盘、练习环、周环、折线、规则矩阵与卡片堆。
import { h, emptyState, tip } from './kit.js';
import { formatFrench } from './french-api.js';

const NS = 'http://www.w3.org/2000/svg';
export const svg = (name, attrs, ...kids) => {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null && v !== false) e.setAttribute(k, v);
  e.append(...kids.filter(Boolean));
  return e;
};
const polar = (cx, cy, r, deg) => {
  const a = (deg - 90) * Math.PI / 180;
  return [(cx + r * Math.cos(a)).toFixed(2), (cy + r * Math.sin(a)).toFixed(2)];
};
const hatchDef = id => svg('defs', null,
  svg('pattern', { id, width: '6', height: '6', patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
    svg('rect', { width: '6', height: '6', class: 'fr-pat-bg' }),
    svg('line', { x1: '0', y1: '0', x2: '0', y2: '6', class: 'fr-pat-ln' }),
  ),
);

const FI = {
  play: 'M7.5 5.5v13l11-6.5z',
  mic: 'M12 3.5a3 3 0 0 1 3 3v5.5a3 3 0 0 1-6 0V6.5a3 3 0 0 1 3-3zM6 11.5a6 6 0 0 0 12 0M12 17.5V21M9 21h6',
  spk: 'M4 10v4h3.5L12 18V6L7.5 10zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11',
  swap: 'M4 8h13l-3.5-3.5M20 16H7l3.5 3.5',
  back: 'M15 5l-7 7 7 7',
  ear: 'M6 10a6 6 0 1 1 12 0c0 3-2.5 4-3.5 5.5S13 20 10.5 20M9.5 10a2.5 2.5 0 0 1 5 0',
  hint: 'M12 3.5a6 6 0 0 0-3.5 10.9c.7.6 1 1.2 1 2.1h5c0-.9.3-1.5 1-2.1A6 6 0 0 0 12 3.5zM9.5 19.5h5',
  redo: 'M4 12a8 8 0 1 0 2.3-5.6L4 8.7M4 4.5v4.2h4.2',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  send: 'M4 12l16-8-5 16-3-6-8-2z',
  phone: 'M6 4h4l1.5 4-2.5 1.8a11 11 0 0 0 5.2 5.2L16 12.5l4 1.5v4a2 2 0 0 1-2 2A14 14 0 0 1 4 6a2 2 0 0 1 2-2z',
  eye: 'M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  x: 'M6 6l12 12M18 6L6 18',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
};
export const fIcon = name => svg('svg', { viewBox: '0 0 24 24', class: 'k-icon', 'aria-hidden': 'true' }, svg('path', { d: FI[name] || FI.play }));

// 统一按钮与胶囊组装：保留 kit 的 .k-btn / .fr-spill 样式与 data-focus-id / disabled / aria-* 透传
export function btn(label, onclick, { kind = 'secondary', small = false, icon = null, cls = '', focusId = null, role = null, ...rest } = {}) {
  const classes = ['k-btn', kind, small && 'small', cls].filter(Boolean).join(' ');
  return h(
    'button',
    { type: 'button', class: classes, 'data-focus-id': focusId, 'data-role': role, onclick, ...rest },
    icon && fIcon(icon),
    label != null && h('span', null, label),
  );
}
export const pill = (label, onclick, { on = false, cls = 'fr-spill', focusId = null, dataRole = null, ...rest } = {}) => h(
  'button',
  { type: 'button', class: `${cls}${on ? ' on' : ''}`, 'data-focus-id': focusId, 'data-role': dataRole, onclick, ...rest },
  label,
);

const WEEK_NAMES = ['日', '一', '二', '三', '四', '五', '六'];
export const dayNameOf = isoStr => WEEK_NAMES[new Date(`${isoStr}T00:00:00`).getDay()] || '';
export const shortDateLabel = (isoStr, isLast) => {
  if (isLast) return '本周';
  const parts = String(isoStr || '').split('-');
  return parts.length === 3 ? `${Number(parts[1])}/${Number(parts[2])}` : String(isoStr || '');
};
export const countWords = txt => (String(txt || '').trim().match(/[\p{L}\p{N}'’]+/gu) || []).length;
export const isoToday = () => {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-');
};
// 快捷键不抢控件：焦点在按钮、链接、输入框上时，空格和字母归它们
export const onControl = e => !!e.target.closest?.('button, a, input, textarea, select, summary, [role="button"], [contenteditable]');

// 法语文本节点：统一用 U+202F 窄不换行空格规范标点与书名号，带连字符的词不拆行
export function frEl(tagName, text, props = {}) {
  const parts = formatFrench(text).split(/([A-Za-zÀ-ÿœŒ]+-[A-Za-zÀ-ÿœŒ]+)/g);
  return h(tagName, { ...props, lang: 'fr' }, ...parts.map(p => (/[A-Za-zÀ-ÿœŒ]+-[A-Za-zÀ-ÿœŒ]+/.test(p) ? h('span', { class: 'fr-nw' }, p) : p)));
}

// AI 偶尔回一条只有一半的改法（没写原词或没写改成什么）：只跳过那条
export const wholeFixes = list => (list || []).filter(f => String(f?.faux || '').trim() && String(f?.correct || '').trim());

export function renderDiffLine(diff, fallback, cls = 'fr-diff-line') {
  if (!diff || !diff.target.length) return frEl('p', fallback, { class: cls });
  return h('p', { class: cls, lang: 'fr' },
    ...diff.target.flatMap((tok, ti) => [
      ti ? (/^[?!;:»]$/.test(tok.text) ? '\u202F' : ' ') : '',
      h('span', { class: tok.hit ? 'hit' : 'miss' }, formatFrench(tok.text)),
    ]),
  );
}

export const saidLine = diff => h('p', { class: 'fr-big', lang: 'fr' },
  ...diff.said.flatMap((tok, i) => [i ? ' ' : '', h('span', { class: tok.ok ? 'hit' : 'miss' }, tok.text)]));

// 他说的那句，把改动的词直接标在句子上：faux 命中的词划掉，后面跟上改法
export function markedSaid(text, fautes = [], cls = 'fr-mark') {
  const hits = wholeFixes(fautes)
    .map(f => ({ f, i: text.toLowerCase().indexOf(f.faux.toLowerCase()) }))
    .filter(x => x.i >= 0)
    .sort((a, b) => a.i - b.i);
  const kids = [];
  let pos = 0;
  for (const { f, i } of hits) {
    if (i < pos) continue;
    const said = text.slice(i, i + f.faux.length);
    const fix = said[0] === said[0].toLowerCase() ? f.correct[0].toLowerCase() + f.correct.slice(1) : f.correct;
    kids.push(text.slice(pos, i), h('s', { class: 'miss' }, said), ' ', h('ins', { class: 'fix' }, formatFrench(fix)));
    pos = i + f.faux.length;
  }
  kids.push(text.slice(pos));
  return h('p', { class: cls, lang: 'fr' }, ...kids);
}

// 放射刻度倒计时圆盘
export function radialTimer({ total = 5, left = 5, running = false, ticks = 24, onSolid = false, label = '秒内接话', customNum = null, fillRatio = null } = {}) {
  const clamp01 = v => Math.max(0, Math.min(1, v));
  const ratio = clamp01(fillRatio != null ? fillRatio : (total ? left / total : 0));
  const lit = Math.round(ratio * ticks);
  const lines = Array.from({ length: ticks }, (_, i) => {
    const deg = i * (360 / ticks);
    const [x1, y1] = polar(60, 60, 45, deg);
    const [x2, y2] = polar(60, 60, 55, deg);
    return svg('line', { x1, y1, x2, y2, class: i < lit ? 'on' : 'off' });
  });
  const fmt = (v, isRun) => (isRun && v < total && v > 0 ? v.toFixed(1) : String(Math.round(v)));
  const initNum = customNum != null ? customNum : fmt(left, running);
  const numEl = h('b', { class: `fr-rd-num ${String(initNum).length >= 3 ? 'is-compact' : ''}` }, initNum);
  const subEl = h('span', { class: 'fr-rd-sub' }, label);
  const el = h(
    'div',
    { class: `fr-rd ${onSolid ? 'on-solid' : ''}`, 'data-role': 'countdown-dial', role: 'img', 'aria-label': `${initNum} ${label}` },
    svg('svg', { viewBox: '0 0 120 120', 'aria-hidden': 'true' },
      onSolid && svg('circle', { cx: '60', cy: '60', r: '41', class: 'fr-rd-bg' }),
      ...lines,
    ),
    h('div', { class: 'fr-rd-c' }, numEl, subEl),
  );
  el.update = (nextLeft, isRun = true, nextLabel, overrideNum = null) => {
    const n = Math.round(clamp01(total ? nextLeft / total : 0) * ticks);
    lines.forEach((ln, idx) => ln.setAttribute('class', idx < n ? 'on' : 'off'));
    const txt = overrideNum != null ? overrideNum : fmt(nextLeft, isRun);
    numEl.textContent = txt;
    numEl.classList.toggle('is-compact', String(txt).length >= 3);
    if (nextLabel != null) subEl.textContent = nextLabel;
    el.setAttribute('aria-label', `${txt} ${subEl.textContent}`);
  };
  return el;
}

// 练习台图形：外圈一格一份，中间是麦克风或一个数
let patSeq = 0;
export function stageDial({ marks = null, total = 0, left = total, num, unit, active = false, onMic = null, micLabel = '开口说', focusId = null }) {
  const pid = `fr-dial-h-${++patSeq}`;
  const n = marks ? marks.length : total;
  const step = 360 / Math.max(1, n);
  const at = (r, deg) => polar(100, 100, r, deg).join(' ');
  const segs = Array.from({ length: n }, (_, i) => {
    if (!marks) return svg('path', { d: `M${at(78, i * step)}L${at(94, i * step)}`, class: 'tick' });
    const gap = n > 1 ? Math.min(6, step * 0.18) : 0.01;
    const a0 = i * step + gap / 2, a1 = (i + 1) * step - gap / 2;
    return svg('path', {
      d: `M${at(86, a0)}A86 86 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${at(86, a1)}`,
      class: `seg ${marks[i]}`,
      stroke: marks[i] === 'again' ? `url(#${pid})` : null,
    });
  });
  const numEl = h('b', { class: 'fr-dial-num' }, String(num));
  const unitEl = h('span', { class: 'fr-dial-unit' }, unit);
  const el = h('div', { class: `fr-dial ${active ? 'active' : ''} ${onMic ? '' : 'no-mic'}`, 'data-role': 'stage-dial' },
    h('div', { class: 'fr-dial-art' },
      svg('svg', { viewBox: '0 0 200 200', 'aria-hidden': 'true' }, hatchDef(pid), ...segs),
      onMic
        ? h('button', { type: 'button', class: 'fr-dial-mic', 'data-focus-id': focusId, 'aria-label': micLabel, onclick: onMic }, fIcon('mic'))
        : h('p', { class: 'fr-dial-c' }, numEl, unitEl),
    ),
    onMic && h('p', { class: 'fr-dial-cap' }, numEl, unitEl),
  );
  el.update = nextLeft => {
    segs.forEach((g, i) => g.setAttribute('class', `tick ${i < Math.ceil(nextLeft) ? 'on' : ''}`));
    numEl.textContent = String(Math.max(0, Math.ceil(nextLeft)));
  };
  if (!marks) el.update(left);
  return el;
}

// 砖红单色圆形声波刻度按钮
const RING_HEIGHTS = [5, 10, 15, 8, 18, 12, 6, 14, 19, 11, 7, 16, 12, 6, 11, 17, 14, 8, 13, 19, 10, 6, 15, 12, 7, 17, 13, 6, 10, 15, 12, 7, 14, 18, 11, 6];
export function voiceRing({ active = false, large = false, label = '开始对聊', onClick, focusId = null } = {}) {
  const lines = RING_HEIGHTS.map((hLen, i) => {
    const deg = i * (360 / RING_HEIGHTS.length);
    const [x1, y1] = polar(60, 60, 34, deg);
    const [x2, y2] = polar(60, 60, 34 + hLen * 0.92, deg);
    return svg('line', { x1, y1, x2, y2, class: i % 2 === 0 ? 'hi' : 'lo' });
  });
  return h('button', {
    type: 'button',
    class: `fr-vring ${active ? 'active' : ''} ${large ? 'large' : ''}`,
    'data-role': 'voice-ring',
    'data-focus-id': focusId,
    'aria-label': label,
    onclick: onClick,
  },
    svg('svg', { viewBox: '0 0 120 120', 'aria-hidden': 'true' },
      svg('circle', { cx: '60', cy: '60', r: '30', class: 'halo' }),
      svg('circle', { cx: '60', cy: '60', r: '24', class: 'core' }),
      ...lines,
    ),
    h('span', { class: 'fr-vring-ic' }, fIcon('mic')),
  );
}

// 一周 7 天：仅消费真接口 { date, done }，今天分左右两半
export function splitWeekRing(week, { todayIso, leftDone, rightDone }) {
  const pid = `fr-wk-h-${++patSeq}`;
  const defs = svg('svg', { class: 'fr-defs', 'aria-hidden': 'true', width: '0', height: '0' }, hatchDef(pid));
  const half = (d, on) => svg('path', { d, class: on ? 'half on' : 'half off', fill: on ? '' : `url(#${pid})` });
  const list = h('div', { class: 'fr-wk-row', role: 'list', 'aria-label': '本周七天进度' },
    ...week.map(d => {
      const isToday = d.date === todayIso, name = dayNameOf(d.date);
      const art = isToday
        ? [svg('circle', { cx: '24', cy: '24', r: '22', class: 'today-ring' }), half('M22.5 6 A18 18 0 0 0 22.5 42 Z', leftDone), half('M25.5 6 A18 18 0 0 1 25.5 42 Z', rightDone)]
        : [svg('circle', { cx: '24', cy: '24', r: '18', class: d.done ? 'half on' : 'half off', fill: d.done ? '' : `url(#${pid})` })];
      const cell = h('div', {
        class: `fr-wk-day${isToday ? ' is-today' : ''}${d.done ? ' is-done' : ''}`, role: 'listitem', tabindex: 0,
        ...(isToday
          ? { 'data-day-split': 'today', 'data-left': leftDone ? '1' : '0', 'data-right': rightDone ? '1' : '0', 'aria-label': `今天，接话卡片${leftDone ? '已练' : '未练'}，对聊语岛${rightDone ? '已练' : '未练'}` }
          : { 'data-day-full': d.date, 'aria-label': `周${name}，${d.done ? '已练习' : '未练习'}` }),
      }, svg('svg', { viewBox: '0 0 48 48', class: 'fr-wk-svg', 'aria-hidden': 'true' }, ...art), h('span', { class: 'fr-wk-lbl' }, isToday ? '今天' : `周${name}`));
      return tip(cell, isToday
        ? {
          title: `今天 ${d.date.slice(5)}`,
          big: leftDone && rightDone ? '两半全亮' : leftDone || rightDone ? '完成一半' : '尚未练习',
          rows: [{ label: '左半 接话和卡片', value: leftDone ? '已做到' : '待完成' }, { label: '右半 对聊和语岛', value: rightDone ? '已做到' : '待完成' }],
        }
        : { title: `周${name} ${d.date.slice(5)}`, big: d.done ? '已练习' : '未练习' });
    }),
  );
  return h('div', { class: 'fr-wk-wrap' }, defs, list);
}

// 每百词错几个折线：{ week, taux }，横轴按真的周排；没数据的周画斜纹，线在那里断开
export function labeledSparkline(rates) {
  const n = rates.length;
  const known = rates.map((r, i) => ({ i, v: r.taux })).filter(p => p.v != null);
  const nums = known.map(p => p.v);
  const lo = Math.min(...nums), span = Math.max(...nums) - lo || 1;
  const xOf = i => (n > 1 ? (i / (n - 1)) * 100 : 50);
  const yOf = v => 28 - ((v - lo) / span) * 24;
  const runs = [];
  known.forEach(p => { if (runs.at(-1)?.at(-1).i === p.i - 1) runs.at(-1).push(p); else runs.push([p]); });
  const paths = runs.flatMap(run => {
    if (run.length < 2) return [svg('path', { class: 'dot', d: `M${xOf(run[0].i)} ${yOf(run[0].v)}h.01` })];
    const d = run.map(({ i, v }, k) => {
      if (!k) return `M${xOf(i)} ${yOf(v)}`;
      const m = (xOf(i - 1) + xOf(i)) / 2;
      return `C${m} ${yOf(run[k - 1].v)} ${m} ${yOf(v)} ${xOf(i)} ${yOf(v)}`;
    }).join('');
    return [svg('path', { class: 'area', d: `${d}V32H${xOf(run[0].i)}Z` }), svg('path', { class: 'line', d })];
  });
  const gaps = rates.map((r, i) => {
    if (r.taux != null) return null;
    const x0 = Math.max(0, xOf(i - 0.5)), x1 = Math.min(100, xOf(i + 0.5));
    return h('i', { class: 'fr-sp-gap', 'data-gap-week': r.week, vars: { x: `${x0}%`, w: `${x1 - x0}%` } });
  });
  const valueAt = (p, side) => h('span', {
    class: `fr-sp-val ${side} ${p.i === (side === 'start' ? 0 : n - 1) ? '' : 'at'}`,
    vars: { y: `${Math.max(22, Math.min(82, (yOf(p.v) / 32) * 100)).toFixed(1)}%`, x: `${xOf(p.i)}%` },
    'data-role': `spark-${side}`,
  }, p.v.toFixed(1));
  const labels = rates.map((r, i) => shortDateLabel(r.week, i === n - 1 && r.taux != null));

  return h('div', { class: 'fr-lspark', role: 'img', 'aria-label': `最近 ${n} 周每 100 词错几个：${rates.map(r => r.taux ?? '没数据').join('、')}` },
    h('div', { class: 'fr-lspark-plot', 'aria-hidden': 'true' },
      h('div', { class: 'fr-sp-area' },
        ...gaps.filter(Boolean),
        h('div', { class: 'k-spark' }, svg('svg', { viewBox: '0 0 100 32', preserveAspectRatio: 'none' }, ...paths)),
        known.length > 1 && valueAt(known[0], 'start'),
        valueAt(known.at(-1), 'end'),
      ),
    ),
    h('div', { class: 'fr-rate-axis', 'aria-hidden': 'true' },
      ...[...new Set([0, Math.floor(n / 2), n - 1])].map(i => h('span', { class: i === n - 1 && rates[i].taux != null ? 'on' : null, vars: { x: `${xOf(i)}%` } }, labels[i])),
    ),
  );
}

// 规则矩阵：整块对键盘是一个图，不给每个格子加 tabindex
export function ruleMatrix(acquired, total) {
  if (!total) return h('p', { class: 'k-note' }, '规则表里还没有规则');
  const done = Math.max(0, Math.min(total, acquired || 0));
  const mat = h('div', {
    class: 'fr-rmat', role: 'img', tabindex: 0,
    'aria-label': `已拿下 ${done} / ${total} 条规则，复习到 30 天档且两周没再犯才算拿下`,
  }, ...Array.from({ length: total }, (_, i) => h('i', { class: i < done ? 'on' : 'off', 'aria-hidden': 'true' })));
  return tip(mat, { title: '拿下的规则', big: `${done} / ${total} 条`, rows: [{ label: '口径', value: '两周没再犯才算拿下' }] });
}

// 今日实战开口分段条
export function segBreakdown({ reactions, chat, islands }) {
  const total = reactions + chat + islands;
  const items = [
    ['5 秒接话', reactions, '句', 'a'],
    ['场景对聊', chat, '轮', 'b'],
    ['今日语岛', islands, '个', 'c'],
  ];
  const bar = h('div', { class: 'fr-sbar', 'aria-hidden': 'true' },
    total > 0
      ? items.map(([, v, , k]) => v > 0 && h('i', { class: `seg-${k}`, vars: { w: v / total } }))
      : h('i', { class: 'seg-empty' }),
  );
  const row = h('div', { class: 'fr-sgrid' }, ...items.map(([label, val, unit, k]) =>
    h('div', { class: 'fr-scell' },
      h('span', { class: 'fr-slbl' }, h('i', { class: `dot-${k}` }), label),
      h('b', { class: 'fr-sval' }, String(val), h('small', null, ` ${unit}`)),
    ),
  ));
  return h('div', { class: 'fr-sbreak' }, bar, row);
}

// 待练卡片预览与进度格
export function deckStack({ dueCards, doneToday }) {
  const exprN = dueCards.filter(c => c.kind !== 'f').length;
  const errN = dueCards.length - exprN;
  const next = dueCards[0];
  const preview = h('div', { class: `fr-deck-vis ${next ? '' : 'is-clear'}` },
    h('div', { class: 'fr-deck-top' },
      h('span', { class: 'fr-deck-tag' }, next ? (next.kind === 'f' ? '错句改错' : '表达卡') : (doneToday > 0 ? '已清完' : '暂无到期')),
      next
        ? (next.kind === 'f' ? frEl('p', next.front, { class: 'fr-deck-q fr-faux' }) : h('p', { class: 'fr-deck-q' }, next.front))
        : h('p', { class: 'fr-deck-q' }, doneToday > 0 ? `今日已完成 ${doneToday} 张开口卡` : '今天没有到期的复习卡片'),
    ),
  );
  const totalCells = doneToday + dueCards.length;
  const cells = totalCells > 0 && h('div', {
    class: 'fr-due-cells', 'data-role': 'due-cells', role: 'img',
    'aria-label': `已练 ${doneToday} 张，待练 ${dueCards.length} 张`,
  }, ...Array.from({ length: totalCells }, (_, i) => h('i', {
    class: i < doneToday ? 'on' : 'off',
    'data-due-cell': i < doneToday ? 'done' : 'todo',
  })));
  const meta = h('p', { class: 'k-note fr-dmeta' },
    dueCards.length
      ? `表达 ${exprN} 张，错句 ${errN} 张，已练 ${doneToday} 张`
      : doneToday > 0 ? `今日已清完 ${doneToday} 张` : '点接话或对聊可积累新卡',
  );
  return h('div', { class: 'fr-dwrap' }, preview, h('div', { class: 'fr-deck-foot' }, cells, meta));
}

// 常错的点阵列表
export function errorDotScale(focusList) {
  if (!focusList.length) return emptyState({ text: '还没有错误记录，开口练习后会自动归类' });
  return h('ul', { class: 'fr-flist' }, ...focusList.map(f => {
    const diff = f.week - f.prev;
    const diffTxt = diff < 0 ? `比上周少 ${Math.abs(diff)} 次` : diff > 0 ? `比上周多 ${diff} 次` : '与上周持平';
    return h('li', { class: 'fr-fitem', 'data-focus-item': f.regle },
      h('div', { class: 'fr-fhead' },
        frEl('b', f.fr, { class: 'fr-fname' }),
        h('span', { class: 'fr-fzh' }, f.zh),
        h('span', { class: `fr-fdots ${f.week > 10 ? 'many' : ''}`, role: 'img', 'aria-label': `本周错 ${f.week} 次，上周 ${f.prev} 次，${diffTxt}` },
          h('span', { class: 'fr-fdot-row' }, ...Array.from({ length: f.week }, () => h('i', { class: 'on', 'data-focus-dot': '1' }))),
          h('small', null, `${f.week} 次，上周 ${f.prev} 次`),
        ),
      ),
      wholeFixes([f.example]).length > 0 && h('p', { class: 'fr-fex' },
        frEl('s', f.example.faux, { class: 'fr-faux' }),
        h('span', { class: 'fr-farr', 'aria-hidden': 'true' }, ' → '),
        frEl('b', f.example.correct, { class: 'fr-fok' }),
      ),
    );
  }));
}
