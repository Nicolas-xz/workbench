// 法语页：打开即开口。主角是 5 秒听觉接话，其余白卡各用不同图形，点开就地展开五个练习台（接话、对聊、语岛、卡片、今日一说）。
// 接口和标点在 french-api.js，识别和朗读在共用的 french-voice.js。做完重新取数，前端不自己加数字。
import {
  h, topBar, card, button, tag, segmented,
  emptyState, tip, hideTip, sheet,
} from '../kit.js';
import { every, foldButton, onLeave } from '../app.js';
import { api, canDictate, compareFrench, formatFrench } from '../french-api.js';
import { createFrenchRecognizer, hasFrenchVoice, speakFrench } from '../french-voice.js';

const NS = 'http://www.w3.org/2000/svg';
const svg = (name, attrs, ...kids) => {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
  e.append(...kids);
  return e;
};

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
const fIcon = name => svg('svg', { viewBox: '0 0 24 24', class: 'k-icon', 'aria-hidden': 'true' }, svg('path', { d: FI[name] || FI.play }));

const WEEK_NAMES = ['日', '一', '二', '三', '四', '五', '六'];
const dayNameOf = isoStr => {
  const d = new Date(`${isoStr}T00:00:00`);
  return WEEK_NAMES[d.getDay()] || '';
};
const shortDateLabel = (isoStr, isLast) => {
  if (isLast) return '本周';
  const parts = String(isoStr || '').split('-');
  return parts.length === 3 ? `${Number(parts[1])}/${Number(parts[2])}` : String(isoStr || '');
};
const countWords = txt => (String(txt || '').trim().match(/[\p{L}\p{N}'’]+/gu) || []).length;

// 法语文本节点：统一用 U+202F 窄不换行空格规范标点与书名号，带连字符的词不拆行
function frEl(tagName, text, props = {}) {
  const formatted = formatFrench(text);
  const parts = formatted.split(/([A-Za-zÀ-ÿœŒ]+-[A-Za-zÀ-ÿœŒ]+)/g);
  const kids = parts.map(p => (/[A-Za-zÀ-ÿœŒ]+-[A-Za-zÀ-ÿœŒ]+/.test(p) ? h('span', { class: 'fr-nw' }, p) : p));
  return h(tagName, { ...props, lang: 'fr' }, ...kids);
}

function renderDiffLine(diff, fallback, cls = 'fr-diff-line') {
  if (!diff || !diff.target.length) return frEl('p', fallback, { class: cls });
  return h('p', { class: cls, lang: 'fr' },
    ...diff.target.flatMap((tok, ti) => [
      ti ? (/^[?!;:»]$/.test(tok.text) ? '\u202F' : ' ') : '',
      h('span', { class: tok.hit ? 'hit' : 'miss' }, formatFrench(tok.text)),
    ]),
  );
}

// 可进公共：radialTimer（放射刻度倒计时圆盘）
function radialTimer({ total = 5, left = 5, running = false, ticks = 24, onSolid = false, label = '秒内接话', customNum = null, fillRatio = null } = {}) {
  const ratio = fillRatio != null ? Math.max(0, Math.min(1, fillRatio)) : Math.max(0, Math.min(1, total ? left / total : 0));
  const lit = Math.round(ratio * ticks);
  const lines = Array.from({ length: ticks }, (_, i) => {
    const a = (-90 + i * (360 / ticks)) * Math.PI / 180;
    const p = r => [(60 + r * Math.cos(a)).toFixed(2), (60 + r * Math.sin(a)).toFixed(2)];
    const [x1, y1] = p(45);
    const [x2, y2] = p(55);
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
      onSolid ? svg('circle', { cx: '60', cy: '60', r: '41', class: 'fr-rd-bg' }) : null,
      ...lines,
    ),
    h('div', { class: 'fr-rd-c' }, numEl, subEl),
  );
  el.update = (nextLeft, isRun = true, nextLabel, overrideNum = null) => {
    const r = Math.max(0, Math.min(1, total ? nextLeft / total : 0));
    const n = Math.round(r * ticks);
    lines.forEach((ln, idx) => ln.setAttribute('class', idx < n ? 'on' : 'off'));
    const txt = overrideNum != null ? overrideNum : fmt(nextLeft, isRun);
    numEl.textContent = txt;
    numEl.classList.toggle('is-compact', String(txt).length >= 3);
    if (nextLabel != null) subEl.textContent = nextLabel;
    el.setAttribute('aria-label', `${txt} ${subEl.textContent}`);
  };
  return el;
}

// 可进公共：stageDial（练习台图形：外圈一格一份，中间是麦克风或一个数）
// marks 每格一个状态：good 实心、hard 半深、again 斜纹、now 正在练、left 还没轮到；传 total 就是计时，一格一秒
let dialSeq = 0;
function stageDial({ marks = null, total = 0, left = total, num, unit, active = false, onMic = null, micLabel = '开口说', focusId = null }) {
  const pid = `fr-dial-h-${++dialSeq}`;
  const n = marks ? marks.length : total;
  const at = (r, deg) => { const a = (deg - 90) * Math.PI / 180; return `${(100 + r * Math.cos(a)).toFixed(2)} ${(100 + r * Math.sin(a)).toFixed(2)}`; };
  const step = 360 / Math.max(1, n);
  const segs = Array.from({ length: n }, (_, i) => {
    if (!marks) return svg('path', { d: `M${at(78, i * step)}L${at(94, i * step)}`, class: 'tick' });
    const gap = n > 1 ? Math.min(6, step * 0.18) : 0.01;
    const a0 = i * step + gap / 2;
    const a1 = (i + 1) * step - gap / 2;
    return svg('path', {
      d: `M${at(86, a0)}A86 86 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${at(86, a1)}`,
      class: `seg ${marks[i]}`,
      stroke: marks[i] === 'again' ? `url(#${pid})` : null,
    });
  });
  const numEl = h('b', { class: 'fr-dial-num' }, String(num));
  const unitEl = h('span', { class: 'fr-dial-unit' }, unit);
  const art = svg('svg', { viewBox: '0 0 200 200', 'aria-hidden': 'true' },
    svg('defs', null, svg('pattern', { id: pid, width: '6', height: '6', patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
      svg('rect', { width: '6', height: '6', class: 'fr-pat-bg' }),
      svg('line', { x1: '0', y1: '0', x2: '0', y2: '6', class: 'fr-pat-ln' }),
    )),
    ...segs,
  );
  const el = h('div', { class: `fr-dial ${active ? 'active' : ''} ${onMic ? '' : 'no-mic'}`, 'data-role': 'stage-dial' },
    h('div', { class: 'fr-dial-art' },
      art,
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

// AI 偶尔回一条只有一半的改法（没写原词或没写改成什么）：只跳过那条
const wholeFixes = list => (list || []).filter(f => String(f?.faux || '').trim() && String(f?.correct || '').trim());

// 他说的那句，把改动的词直接标在句子上：faux 命中的词划掉，后面跟上改法
function markedSaid(text, fautes = [], cls = 'fr-mark') {
  const hits = wholeFixes(fautes)
    .map(f => ({ f, i: text.toLowerCase().indexOf(f.faux.toLowerCase()) }))
    .filter(x => x.i >= 0)
    .sort((a, b) => a.i - b.i);
  const kids = [];
  let pos = 0;
  hits.forEach(({ f, i }) => {
    if (i < pos) return;
    // 他原话在句中是小写开头，改法也跟着小写
    const said = text.slice(i, i + f.faux.length);
    const fix = said[0] === said[0].toLowerCase() ? f.correct[0].toLowerCase() + f.correct.slice(1) : f.correct;
    kids.push(text.slice(pos, i), h('s', { class: 'miss' }, said), ' ', h('ins', { class: 'fix' }, formatFrench(fix)));
    pos = i + f.faux.length;
  });
  kids.push(text.slice(pos));
  return h('p', { class: cls, lang: 'fr' }, ...kids);
}

// 快捷键不抢控件：焦点在按钮、链接、输入框上时，空格和字母归它们
const onControl = e => !!e.target.closest?.('button, a, input, textarea, select, summary, [role="button"], [contenteditable]');

// 可进公共：voiceRing（砖红单色圆形声波刻度按钮）
function voiceRing({ active = false, large = false, label = '开始对聊', onClick, focusId = null } = {}) {
  const ticks = 36;
  const heights = [5, 10, 15, 8, 18, 12, 6, 14, 19, 11, 7, 16, 12, 6, 11, 17, 14, 8, 13, 19, 10, 6, 15, 12, 7, 17, 13, 6, 10, 15, 12, 7, 14, 18, 11, 6];
  const lines = Array.from({ length: ticks }, (_, i) => {
    const a = (-90 + i * (360 / ticks)) * Math.PI / 180;
    const hLen = heights[i % heights.length];
    const r1 = 34;
    const r2 = r1 + hLen * 0.92;
    const x1 = (60 + r1 * Math.cos(a)).toFixed(2);
    const y1 = (60 + r1 * Math.sin(a)).toFixed(2);
    const x2 = (60 + r2 * Math.cos(a)).toFixed(2);
    const y2 = (60 + r2 * Math.sin(a)).toFixed(2);
    return svg('line', { x1, y1, x2, y2, class: i % 2 === 0 ? 'hi' : 'lo' });
  });
  return h(
    'button',
    {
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

// 可进公共：splitWeekRing（一周 7 天：仅消费真接口 { date, done }，今天分左右两半）
let hatchSeq = 0;
function splitWeekRing(week, { todayIso, leftDone, rightDone }) {
  const pid = `fr-wk-h-${++hatchSeq}`;
  const defs = svg('svg', { class: 'fr-defs', 'aria-hidden': 'true', width: '0', height: '0' },
    svg('defs', null,
      svg('pattern', { id: pid, width: '6', height: '6', patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
        svg('rect', { width: '6', height: '6', class: 'fr-pat-bg' }),
        svg('line', { x1: '0', y1: '0', x2: '0', y2: '6', class: 'fr-pat-ln' }),
      ),
    ),
  );
  const list = h('div', { class: 'fr-wk-row', role: 'list', 'aria-label': '本周七天进度' },
    ...week.map(d => {
      const isToday = d.date === todayIso;
      const name = dayNameOf(d.date);
      if (isToday) {
        const cell = h('div', {
          class: `fr-wk-day is-today ${d.done ? 'is-done' : ''}`,
          role: 'listitem',
          tabindex: 0,
          'data-day-split': 'today',
          'data-left': leftDone ? '1' : '0',
          'data-right': rightDone ? '1' : '0',
          'aria-label': `今天，接话卡片${leftDone ? '已练' : '未练'}，对聊语岛${rightDone ? '已练' : '未练'}`,
        },
          svg('svg', { viewBox: '0 0 48 48', class: 'fr-wk-svg', 'aria-hidden': 'true' },
            svg('circle', { cx: '24', cy: '24', r: '22', class: 'today-ring' }),
            svg('path', {
              d: 'M22.5 6 A18 18 0 0 0 22.5 42 Z',
              class: leftDone ? 'half on' : 'half off',
              fill: leftDone ? '' : `url(#${pid})`,
            }),
            svg('path', {
              d: 'M25.5 6 A18 18 0 0 1 25.5 42 Z',
              class: rightDone ? 'half on' : 'half off',
              fill: rightDone ? '' : `url(#${pid})`,
            }),
          ),
          h('span', { class: 'fr-wk-lbl' }, '今天'),
        );
        return tip(cell, {
          title: `今天 ${d.date.slice(5)}`,
          big: leftDone && rightDone ? '两半全亮' : leftDone || rightDone ? '完成一半' : '尚未练习',
          rows: [
            { label: '左半 接话和卡片', value: leftDone ? '已做到' : '待完成' },
            { label: '右半 对聊和语岛', value: rightDone ? '已做到' : '待完成' },
          ],
        });
      }
      const cell = h('div', {
        class: `fr-wk-day ${d.done ? 'is-done' : ''}`,
        role: 'listitem',
        tabindex: 0,
        'data-day-full': d.date,
        'aria-label': `周${name}，${d.done ? '已练习' : '未练习'}`,
      },
        svg('svg', { viewBox: '0 0 48 48', class: 'fr-wk-svg', 'aria-hidden': 'true' },
          svg('circle', {
            cx: '24',
            cy: '24',
            r: '18',
            class: d.done ? 'half on' : 'half off',
            fill: d.done ? '' : `url(#${pid})`,
          }),
        ),
        h('span', { class: 'fr-wk-lbl' }, `周${name}`),
      );
      return tip(cell, {
        title: `周${name} ${d.date.slice(5)}`,
        big: d.done ? '已练习' : '未练习',
      });
    }),
  );
  return h('div', { class: 'fr-wk-wrap' }, defs, list);
}

// 可进公共：labeledSparkline（{ week, taux }，横轴按真的周排；没数据的周画斜纹，线在那里断开）
function labeledSparkline(rates) {
  const n = rates.length;
  const known = rates.map((r, i) => ({ i, v: r.taux })).filter(p => p.v != null);
  const nums = known.map(p => p.v);
  const lo = Math.min(...nums);
  const span = Math.max(...nums) - lo || 1;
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
  // 头尾那周有数就写在图的两边，没数就写在最近有数的那个点上方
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
        known.length > 1 ? valueAt(known[0], 'start') : null,
        valueAt(known.at(-1), 'end'),
      ),
    ),
    h('div', { class: 'fr-rate-axis', 'aria-hidden': 'true' },
      ...[...new Set([0, Math.floor(n / 2), n - 1])].map(i => h('span', { class: i === n - 1 && rates[i].taux != null ? 'on' : null, vars: { x: `${xOf(i)}%` } }, labels[i])),
    ),
  );
}

// 可进公共：ruleMatrix（按 acquired / rules 涂满，整块对键盘是一个图，不给每个格子加 tabindex）
function ruleMatrix(acquired, total) {
  if (!total) return h('p', { class: 'k-note' }, '规则表里还没有规则');
  const n = total;
  const done = Math.max(0, Math.min(n, acquired || 0));
  const mat = h('div', {
    class: 'fr-rmat',
    role: 'img',
    tabindex: 0,
    'aria-label': `已拿下 ${done} / ${n} 条规则，复习到 30 天档且两周没再犯才算拿下`,
  },
    ...Array.from({ length: n }, (_, i) => h('i', { class: i < done ? 'on' : 'off', 'aria-hidden': 'true' })),
  );
  return tip(mat, {
    title: '拿下的规则',
    big: `${done} / ${n} 条`,
    rows: [{ label: '口径', value: '两周没再犯才算拿下' }],
  });
}

// 可进公共：segBreakdown（今日实战开口：去套框，用留白与细竖线分组）
function segBreakdown({ reactions, chat, islands }) {
  const total = reactions + chat + islands;
  const bar = h('div', { class: 'fr-sbar', 'aria-hidden': 'true' },
    total > 0
      ? [
        reactions > 0 && h('i', { class: 'seg-a', vars: { w: reactions / total } }),
        chat > 0 && h('i', { class: 'seg-b', vars: { w: chat / total } }),
        islands > 0 && h('i', { class: 'seg-c', vars: { w: islands / total } }),
      ]
      : h('i', { class: 'seg-empty' }),
  );
  const items = [
    { label: '5 秒接话', val: reactions, unit: '句', cls: 'dot-a' },
    { label: '场景对聊', val: chat, unit: '轮', cls: 'dot-b' },
    { label: '今日语岛', val: islands, unit: '个', cls: 'dot-c' },
  ];
  const row = h('div', { class: 'fr-sgrid' }, ...items.map(it =>
    h('div', { class: 'fr-scell' },
      h('span', { class: 'fr-slbl' }, h('i', { class: it.cls }), it.label),
      h('b', { class: 'fr-sval' }, String(it.val), h('small', null, ` ${it.unit}`)),
    ),
  ));
  return h('div', { class: 'fr-sbreak' }, bar, row);
}

// 可进公共：deckStack（待练卡片：去套框，用细线和留白分隔下一张预览与进度格）
function deckStack({ dueCards, doneToday }) {
  const exprN = dueCards.filter(c => c.kind !== 'f').length;
  const errN = dueCards.filter(c => c.kind === 'f').length;
  const next = dueCards[0];
  const preview = next
    ? h('div', { class: 'fr-deck-vis' },
      h('div', { class: 'fr-deck-top' },
        h('span', { class: 'fr-deck-tag' }, next.kind === 'f' ? '错句改错' : '表达卡'),
        next.kind === 'f' ? frEl('p', next.front, { class: 'fr-deck-q fr-faux' }) : h('p', { class: 'fr-deck-q' }, next.front),
      ),
    )
    : h('div', { class: 'fr-deck-vis is-clear' },
      h('div', { class: 'fr-deck-top' },
        h('span', { class: 'fr-deck-tag' }, doneToday > 0 ? '已清完' : '暂无到期'),
        h('p', { class: 'fr-deck-q' }, doneToday > 0 ? `今日已完成 ${doneToday} 张开口卡` : '今天没有到期的复习卡片'),
      ),
    );

  const totalCells = doneToday + dueCards.length;
  const cells = totalCells > 0
    ? h('div', { class: 'fr-due-cells', 'data-role': 'due-cells', role: 'img', 'aria-label': `已练 ${doneToday} 张，待练 ${dueCards.length} 张` },
      ...Array.from({ length: totalCells }, (_, i) => h('i', {
        class: i < doneToday ? 'on' : 'off',
        'data-due-cell': i < doneToday ? 'done' : 'todo',
      })),
    )
    : null;

  const meta = h('p', { class: 'k-note fr-dmeta' },
    dueCards.length
      ? `表达 ${exprN} 张，错句 ${errN} 张，已练 ${doneToday} 张`
      : doneToday > 0 ? `今日已清完 ${doneToday} 张` : '点接话或对聊可积累新卡',
  );
  return h('div', { class: 'fr-dwrap' }, preview, h('div', { class: 'fr-deck-foot' }, cells, meta));
}

// 可进公共：errorDotScale（常错的：接口给几条画几条）
function errorDotScale(focusList) {
  if (!focusList.length) {
    return emptyState({ text: '还没有错误记录，开口练习后会自动归类' });
  }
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

// 正在交的记分、接话和「不要这句了」，和人离开台以后才知道没成的。放在页面外面：去了别的页再回来还说得出来，也不会把同一张再交一次
let sending = null;
let pending = []; // sending 里的是哪几张：{ kind: 'swap' | 'grade' | 'react', card, gid, said }
let lost = [];
let micBlocked = false; // 上次开麦被拒；开成了就清掉
const UNDO_SEC = 5;
const reactWait = id => pending.some(d => d.kind === 'react' && d.card.id === id); // 这句接话交出去了，还没回音
const isoToday = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'); };

export async function render(host, alive) {
  if (!document.querySelector('link[href="/french.css"]')) {
    const css = h('link', { rel: 'stylesheet', href: '/french.css' });
    const ready = new Promise(done => { css.onload = css.onerror = done; });
    document.head.append(css);
    await ready;
    if (!alive()) return;
  }
  const root = h('div', { class: 'pg-french k-app fit' });
  host.append(root);
  // 语音包是慢慢装进来的：还没装好时先不说「没有」
  let voicesIn = false;
  const env = {
    get hasMic() { return canDictate(); },
    get hasVoice() { return !!window.speechSynthesis; }, // 没装法语声音也念，用系统默认的
    get hasFrench() { return hasFrenchVoice() || (!voicesIn && !!window.speechSynthesis); },
  };

  let today = null;
  let packs = null;
  let loadError = '';

  let activePack = null;
  let reactOffset = 0;
  let chatMode = 'chat'; // 'chat' | 'island'
  let scenarioId = null;
  let islandId = null;
  let stage = null;
  let mobileTab = 'react'; // 'react' | 'chat' | 'progress'
  let narrowTab = 'practice'; // 'practice' | 'progress'
  let keptChunks = new Set();
  const missedChunks = new Set(); // 没收下的那颗按钮一直写着，别的收下了也不改它

  const activeTimers = new Set();
  const activeTimeouts = new Set();
  let keyHandler = null;
  let noticeEl = null;
  let sheetNote = null; // 弹层开着时提示写在弹层里，写到顶栏会被灰幕压住
  let drop = null; // 「不要这句了」还能撤销的那张。不用 managed 计时器：stopTimers 会把它悄悄停掉
  let genPollId = 0;
  let staleList = false; // 台上正写着「列表没刷新」
  let left = false;
  let mic = null; // 正在听的那个识别器，全页只有一个
  let voice = null; // 正在念的那句 { onState, box }，box 是从哪个弹层里点的
  const coached = new Map(); // 纠偏结果：句子 id 加他说的话 -> { loading, data, err }，同样的话只问一次
  const memos = new Map(); // 录下的原声，只在这一页的内存里，离页就丢
  let memo = null; // 正在录的那条 { key, stop, show }
  let playing = null; // 正在放的原声 { audio, show }

  const isAlive = () => !left && root.isConnected;
  const setManagedInterval = (fn, ms) => {
    const id = setInterval(() => {
      if (!isAlive()) { clearInterval(id); activeTimers.delete(id); return; }
      fn();
    }, ms);
    activeTimers.add(id);
    return id;
  };
  const clearManagedInterval = id => {
    if (id) { clearInterval(id); activeTimers.delete(id); }
  };
  const setManagedTimeout = (fn, ms) => {
    const id = setTimeout(() => {
      activeTimeouts.delete(id);
      if (!isAlive()) return;
      fn();
    }, ms);
    activeTimeouts.add(id);
    return id;
  };
  const clearManagedTimeout = id => {
    if (id) { clearTimeout(id); activeTimeouts.delete(id); }
  };
  const stopMic = () => { const m = mic; mic = null; m?.destroy(); m?.onCut?.(); };
  // 麦、录音、放原声、朗读各只有一处管停；停了当场告诉挂着它的那块界面
  const stopPlay = () => { const p = playing; playing = null; p?.audio.pause(); p?.show(); };
  const stopVoice = () => {
    const v = voice;
    voice = null;
    window.speechSynthesis?.cancel();
    if (!v) return;
    [sheetNote, noticeEl].forEach(el => { if (el?.dataset.saying) el.hidden = true; });
    v.onState?.('cut');
  };
  const stopSound = () => {
    stopMic();
    memo?.stop();
    stopPlay();
    stopVoice();
  };
  const stopTimers = () => {
    stopSound();
    activeTimers.forEach(id => clearInterval(id));
    activeTimers.clear();
    activeTimeouts.forEach(id => clearTimeout(id));
    activeTimeouts.clear();
  };
  const unbindKeys = () => {
    if (keyHandler) { removeEventListener('keydown', keyHandler); keyHandler = null; }
  };

  // 切走或关页面：「不要这句了」当场交，不等撤销时间（请求带 keepalive，关页面也送得到）
  const onHide = () => { if (document.visibilityState === 'hidden') commitDrop(); else freshen(); };
  document.addEventListener('visibilitychange', onHide);
  const onVoices = () => { voicesIn = true; paintEnv(); };
  window.speechSynthesis?.addEventListener?.('voiceschanged', onVoices);
  const voiceWait = setTimeout(onVoices, 2000);
  onLeave(() => {
    left = true;
    document.querySelector('dialog.k-sheet[open]')?.close();
    stopTimers();
    unbindKeys();
    clearInterval(genPollId);
    clearTimeout(voiceWait);
    document.removeEventListener('visibilitychange', onHide);
    window.speechSynthesis?.removeEventListener?.('voiceschanged', onVoices);
    document.removeEventListener('focusin', onFocusIn);
    document.removeEventListener('pointerdown', onBlankDown);
    commitDrop();
    memos.forEach(url => URL.revokeObjectURL(url));
  });

  // 焦点最后一次停在本页里没有（弹层和提示条里的不改这个记号）：第一次画、从侧栏进来都没有，兜底不抢
  let held = false;
  const onFocusIn = e => { if (!e.target.closest('dialog, .k-toast')) held = root.contains(e.target); };
  document.addEventListener('focusin', onFocusIn);
  // 鼠标点在空白处是自己放下焦点，重画时别替他拿起来（点空白不触发 focusin）
  const onBlankDown = e => { if (!e.target.closest('dialog, .k-toast, button, a[href], input, textarea, select, summary, label, [tabindex]')) held = false; };
  document.addEventListener('pointerdown', onBlankDown);
  // 焦点恢复：重绘后把焦点落到指定元素；原来在本页、被重绘弄丢了，就落到当前主操作（页头的导航按钮不算）
  function restoreFocus(selector) {
    queueMicrotask(() => {
      if (!isAlive()) return;
      if (selector) {
        const target = root.querySelector(selector);
        if (target && target.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })) {
          target.focus({ preventScroll: true });
          return;
        }
      }
      if (held && (!document.activeElement || document.activeElement === document.body)) {
        const fallback = ['[data-stage][tabindex]', '[data-stage] .k-btn.primary', '[data-stage] [data-role="stage-back"]', '.fr-hero-go', '.k-btn.primary', '.k-state button', '[data-stage] button', '.fr-grid button']
          .flatMap(q => [...root.querySelectorAll(q)]).find(e => !e.disabled && e.checkVisibility({ visibilityProperty: true }));
        fallback?.focus({ preventScroll: true });
      }
    });
  }

  // 带焦点恢复的弹层封装（A16/A17）
  function openSheet({ title, body, returnFocusSelector = null }) {
    const opener = document.activeElement;
    const d = sheet({ title, body });
    const note = h('p', { class: 'fr-notice fr-sheet-note', role: 'status', hidden: true });
    body.append(note);
    sheetNote = note;
    d.addEventListener('close', () => {
      if (sheetNote === note) sheetNote = null;
      if (voice?.box === d) stopVoice(); // 弹层里点的朗读跟着弹层停；先关弹层再念的不算
      queueMicrotask(() => {
        if (!isAlive()) return;
        if (returnFocusSelector) {
          const t = root.querySelector(returnFocusSelector);
          if (t) { t.focus({ preventScroll: true }); return; }
        }
        if (opener && opener.isConnected) {
          opener.focus({ preventScroll: true });
        } else {
          restoreFocus();
        }
      });
    });
    return d;
  }

  const noteEl = () => (sheetNote?.closest('dialog')?.open ? sheetNote : noticeEl);
  function showNotice(text, bad = false) {
    const el = noteEl();
    if (!el) return;
    clearTimeout(el.timer);
    el.textContent = text;
    delete el.dataset.saying;
    el.classList.toggle('bad', bad);
    el.classList.toggle('ok', !bad);
    el.hidden = false;
    // 弹层里的失败不自己消失，留到下一次动作
    if (!(bad && el === sheetNote)) el.timer = setTimeout(() => { el.hidden = true; }, 3600);
  }

  // 按最近聊过和日期轮换默认场景（第 1 节）
  function pickRotatedScenario(list, recent = []) {
    if (!list?.length) return null;
    if (!recent.length) return list[0];
    const fresh = list.filter(s => !recent.includes(s.id));
    const pool = fresh.length ? fresh : (list.length > 1 ? list.filter(s => s.id !== recent[0]) : list);
    const dayNo = Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / 864e5);
    return pool[dayNo % pool.length] || list[0];
  }

  function pickRotatedIsland(list) {
    if (!list?.length) return null;
    return list[new Date().getDate() % list.length] || list[0];
  }

  // 晚发的先回来时，早发的那份作废：谁最后问的听谁的
  let asked = 0, latest = null, loadedDay = '', loadedAt = 0;
  const refreshData = () => (latest = pull(++asked));
  async function pull(n) {
    try {
      const [t, p] = await Promise.all([api.getToday(), api.getPacks()]);
      if (n !== asked) return latest;
      if (![p.packs, p.reactions, p.scenarios, p.islands].every(x => x?.length)) throw new Error('练习内容没读全');
      loadedDay = isoToday();
      loadedAt = Date.now();
      today = t;
      packs = p;
      loadError = '';
      if (staleList) clearFault();
      if (!packs.packs.some(pk => pk.id === activePack)) {
        activePack = packs.start_pack || packs.packs[0]?.id || 'gym';
      }
      if (!scenarioId || !packs.scenarios.some(s => s.id === scenarioId)) {
        scenarioId = pickRotatedScenario(packs.scenarios, packs.recent_chat_ids)?.id || packs.scenarios[0]?.id;
      }
      if (!islandId || !packs.islands.some(i => i.id === islandId)) {
        islandId = pickRotatedIsland(packs.islands)?.id || packs.islands[0]?.id;
      }
      if (stage && !stage.packId) stage.packId = activePack;
      return true;
    } catch (err) {
      if (n !== asked) return latest;
      loadError = whyOf(err);
      return false;
    }
  }

  // 首页开着：没读到的每半分钟再试，过了半夜或放久了回来就重取。练到一半、弹层开着、正说着没成的事时不动
  async function freshen() {
    if (!today && !loadError) return; // 第一次还没读完，别插队
    if (stage || !isAlive() || document.visibilityState === 'hidden' || document.querySelector('dialog[open]') || (!faultEl.hidden && !staleList)) return;
    if (today && packs && !staleList && loadedDay === isoToday() && Date.now() - loadedAt < 300000) return;
    const first = !today || !packs;
    if (loadedDay && loadedDay !== isoToday()) { reactOffset = 0; scenarioId = islandId = null; }
    const ok = await refreshData();
    if (stage || !isAlive() || document.querySelector('dialog[open]') || (!ok && !first)) {
      if (!ok && !staleList && isOld() && !stage && isAlive() && !document.querySelector('dialog[open]')) showStale('今天的还没读到');
      return;
    }
    repaintHome();
  }
  const repaintHome = (fallback = null) => {
    const id = document.activeElement?.dataset?.focusId;
    renderApp(id ? `[data-focus-id="${id}"]` : held ? fallback : null);
  };

  // ===== 失败提示：每个取数和提交失败时，就地一句人话加「再试一次」 =====
  const whyOf = err => (/[\u4e00-\u9fff]/.test(err?.message || '') ? err.message : '没连上');

  function makeFault() {
    const el = h('div', { class: 'fr-fault', role: 'alert', hidden: true });
    el.show = (text, retry) => {
      el.replaceChildren(h('p', null, text), retry && h('button', {
        type: 'button',
        class: 'k-btn secondary small',
        onclick: () => { el.clear(); retry(); },
      }, fIcon('redo'), h('span', null, '再试一次')) || '');
      el.hidden = false;
    };
    el.clear = () => { el.hidden = true; el.replaceChildren(); };
    return el;
  }
  const faultEl = makeFault();
  const clearFault = () => { staleList = false; faultEl.clear(); stage?.owe?.(); }; // 台上还没补上的那几条接着提
  const lostText = list => `${list.map(d => `「${d.card.front}」${{ grade: '的分没记上', react: '这句没记上', swap: '没换掉' }[d.kind]}`).join('，')}：${list[0].why}`;

  // 问一次接口：成了给 { res }，抛错和 ok:false 都给 { why }
  async function ask(call) {
    try {
      const res = await call();
      return res?.ok !== false ? { res: res || {} } : { why: res.why || 'AI 没答上来' };
    } catch (err) {
      return { why: whyOf(err), status: err.status };
    }
  }

  // 提交一次。没成走 onFail(原因) 并返回 null；人已经离开这个台就不再管
  async function submit(call, onFail, fault = faultEl) {
    if (fault === faultEl) clearFault(); else fault.clear();
    const at = stage;
    const { res, why } = await ask(call);
    if (stage !== at) return null;
    if (res) return res;
    if (isAlive()) onFail(why);
    return null;
  }

  // 「不要这句了」：撤销时间到了，或人要走了，才真的交
  function commitDrop() {
    if (!drop) return;
    const d = drop;
    drop = null;
    clearInterval(d.timer);
    if (d.bar.contains(document.activeElement)) root.querySelector('[data-stage="cards"]')?.focus({ preventScroll: true });
    d.bar.remove();
    send(d);
    d.settle?.();
  }
  const canSwap = id => (today?.picks || []).some(p => p.id === id && !p.done);
  const isDue = id => (today?.cards || []).some(c => c.id === id);
  // 一次提交一个请求号，后端同号只记一次。randomUUID 在局域网 http 下没有，用 getRandomValues
  const newRid = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');
  // 当天没记上的同一张、同样内容再交一次，还是那个号（上次也许其实记上了）；隔了夜是又练了一次
  const ridFor = (kind, id, same) => lost.find(d => d.kind === kind && d.card.id === id && d.day === isoToday() && same(d))?.rid || newRid();
  // 交一张。没收到回音，或后端说换不了，先重取一次：其实已经成了就按成了算，不再交第二遍
  async function deliver(d) {
    const { card: c, kind, gid } = d;
    const got = await ask(() => (kind === 'react' ? api.postReactionDone({ id: c.id, said: d.said, request_id: d.rid }) : kind === 'grade' ? api.postCardGrade({ id: c.id, grade: gid, request_id: d.rid }) : api.postCardSwap({ id: c.id })));
    if (kind === 'react') {
      if (!got.res && !got.status && !d.wasDone && await refreshData() && packs.reactions.some(r => r.id === c.id && r.done)) return { res: {}, landed: true };
      return got;
    }
    if (got.res || c.again || (got.status && !(kind === 'swap' && got.status === 404))) return got;
    if (await refreshData() && !isDue(c.id) && !canSwap(c.id)) return { res: {}, landed: true };
    return got;
  }
  function send(d) {
    lost = lost.filter(x => x.card.id !== d.card.id);
    pending.push(d);
    const job = deliver(d).then(async ({ res, why, landed, status }) => {
      pending = pending.filter(x => x !== d);
      if (res && d.kind === 'react') packs?.reactions.forEach(r => { if (r.id === d.card.id) r.done = true; });
      if (d.here()) await (res ? d.gone(landed, res) : d.back(why, status));
      else if (!res) lost.push({ ...d, why });
    });
    sending = Promise.all([sending, job]);
    return job;
  }
  // 人走了才知道没成的，在首页说
  function showLost() {
    if (stage || !lost.length) return;
    staleList = false;
    faultEl.show(lostText(lost), async () => {
      const again = lost.splice(0), graded = again.some(d => d.kind !== 'swap');
      again.forEach(d => send({ ...d, here: () => false }));
      await sending;
      await reload('已经交上，列表没刷新');
      if (stage || !isAlive()) return;
      renderApp();
      if (!lost.length) showNotice(graded ? '补记上了' : '这句不再出了');
      showLost();
    });
  }

  // 提交成功后重新取数；取不到不算提交失败，再试一次只重取，不重交
  async function reload(lead = '已记下，列表没刷新') {
    if (await refreshData()) return;
    showStale(lead);
  }
  // 手上还是前一天的数时，写清是哪天的
  const isOld = () => !!loadedDay && loadedDay !== isoToday();
  function showStale(lead) {
    const [, m, d] = loadedDay.split('-').map(Number);
    faultEl.show(`${lead}：${loadError}${isOld() ? `。现在看的是 ${m} 月 ${d} 日的数` : ''}`, async () => { await reload(lead); if (!stage) renderApp(); });
    staleList = true;
    stage?.owe?.(); // 台上有没记上的，先露那条；列表下回取到了自然就新了
  }

  // 回首页：先用手上的数据画出来，再取新的
  async function goHome(focusSelector = null) {
    stopTimers();
    unbindKeys();
    stage = null;
    clearFault();
    renderApp(focusSelector);
    await sending;
    await reload('列表没刷新，先看着上次的');
    if (!stage && isAlive()) {
      repaintHome(focusSelector);
      showLost();
    }
  }

  // 后台 AI 出新句自动轮询刷新（第 1 节）
  function watchGenerating() {
    clearInterval(genPollId);
    if (!packs?.generating) return;
    genPollId = setInterval(async () => {
      if (!isAlive()) { clearInterval(genPollId); return; }
      if (stage) return;
      await refreshData();
      if (!packs?.generating) {
        clearInterval(genPollId);
        if (!stage && isAlive()) {
          reactOffset = 0;
          renderApp();
          showNotice('今天的新接话句换上了');
        }
      }
    }, 15000); // AI 出题要十几秒到一分钟
  }

  function orderedForHome(packId = activePack) {
    const list = packs.reactions.filter(r => r.pack === packId);
    const pool = list.length ? list : packs.reactions;
    const over = r => r.done || reactWait(r.id); // 还没回音的先不排在前面，免得又交一次
    return [...pool.filter(r => !over(r)), ...pool.filter(over)];
  }

  function orderedForStage(packId = activePack) {
    const list = packs.reactions.filter(r => r.pack === packId);
    const pool = list.length ? list : packs.reactions;
    return [...pool.filter(r => r.done), ...pool.filter(r => !r.done)];
  }

  function currentReaction(packId = activePack) {
    const ordered = orderedForHome(packId);
    return ordered[reactOffset % ordered.length];
  }

  // ===== 朗读、听写、录原声 =====
  // onState：playing 在念，done 念完，mute 没放出声，cut 被别的动作停掉
  function say(text, slow = false, onState = null, quiet = false) {
    stopSound();
    const mine = voice = { onState, box: document.querySelector('dialog[open]') };
    const mute = why => { showNotice(why, true); onState?.('mute'); };
    if (!env.hasVoice) { voice = null; mute('这个浏览器不能朗读，看着字念'); return; }
    if (!quiet) {
      showNotice(slow ? '慢速朗读' : '朗读');
      noteEl().dataset.saying = text;
    }
    onState?.('playing');
    const began = Date.now();
    const end = () => {
      if (voice !== mine || !isAlive()) return;
      voice = null;
      // shortcut: 共用朗读引擎出错也只报「念完了」，这里按一句话不可能这么快念完来认；引擎肯分开报时换掉
      if (Date.now() - began < 120) mute('没放出声音，看着字念，或再点一次');
      else onState?.('done');
    };
    speakFrench(text, { rate: slow ? 0.72 : 0.94, onEnd: end });
    setManagedTimeout(end, 5000 + text.length * 160); // 有的浏览器念完不报
  }

  // 听写：字一出来就交给 onText，停了走 onDone(全文)，开不了或中断走 onFail(原因)，被朗读、录音、打字打断走 onCut，又听到开口走 onSpeech。已经写的字当开头，不会丢
  function dictate({ seed = '', onText, onReady, onDone, onFail, onCut, onSpeech }) {
    stopSound();
    const m = createFrenchRecognizer({
      isAlive: () => isAlive() && mic === m,
      onUpdate: ({ full, interim }) => { if (mic === m) onText(full, interim); },
      onStatus(msg, kind, code) {
        if (mic !== m) return;
        if (kind === 'listening') { micBlocked = false; paintEnv(); onReady?.(); }
        if (kind === 'speech') onSpeech?.();
        if (kind !== 'error') return;
        if (/not-allowed|service-not-allowed/.test(code || '')) { micBlocked = true; paintEnv(); }
        mic = null;
        queueMicrotask(() => { if (isAlive()) onFail(msg); });
      },
      onStop: ({ full }) => { if (mic === m) { mic = null; onDone?.(full); } },
    });
    mic = m;
    m.onCut = onCut;
    if (m.start(seed)) return;
    mic = null;
    onFail('这个浏览器不支持语音识别，直接打字也行');
  }

  // 「录原声」「听自己」：单独录一条，和识别不同时占麦克风
  async function recordMemo(key, repaint) {
    if (memo) { memo.stop(); return; }
    stopSound();
    const mine = memo = { key, stop() { memo = null; repaint(); } };
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch {
      if (memo === mine) memo = null;
      if (isAlive()) { showNotice('没拿到麦克风：在地址栏左边允许后再点', true); repaint(); }
      return;
    }
    const off = () => stream.getTracks().forEach(t => t.stop());
    if (memo !== mine || !isAlive()) { off(); return; }
    const rec = new MediaRecorder(stream), parts = [];
    rec.ondataavailable = e => parts.push(e.data);
    rec.onstop = () => {
      off();
      if (left) return;
      if (memos.has(key)) URL.revokeObjectURL(memos.get(key));
      memos.set(key, URL.createObjectURL(new Blob(parts, { type: rec.mimeType })));
      repaint();
    };
    mine.stop = () => { memo = null; if (rec.state !== 'inactive') rec.stop(); };
    rec.start();
    repaint();
  }
  function playMemo(key, repaint) {
    if (playing) { stopPlay(); return; }
    stopSound();
    const a = new Audio(memos.get(key));
    const mine = playing = { audio: a, show: repaint };
    const end = () => { if (playing === mine) { playing = null; if (isAlive()) repaint(); } };
    a.onended = end;
    a.play().catch(() => { if (playing === mine && isAlive()) showNotice('没放出声音，再点一次', true); end(); });
    repaint();
  }
  // repaint 收一个选择器，重画后焦点回到按的那颗。正在录、正在放的那颗手机上也露出来，不然没处停
  const memoBtns = (key, repaint, focusId, cls) => (window.MediaRecorder && navigator.mediaDevices ? [
    memos.has(key) && memo?.key !== key && h('button', { type: 'button', class: `k-btn ${playing ? cls.replace('fr-pc-only', '') : cls}`, 'data-focus-id': focusId, onclick: () => playMemo(key, () => repaint(`[data-focus-id="${focusId}"]`)) }, fIcon('ear'), h('span', null, playing ? '停' : '听自己')),
    h('button', { type: 'button', class: `k-btn ${memo?.key === key ? cls.replace('fr-pc-only', '') : cls}`, 'data-focus-id': `${focusId}-rec`, onclick: () => recordMemo(key, () => repaint(`[data-focus-id="${focusId}-rec"]`)) }, fIcon('mic'), h('span', null, memo?.key === key ? '录好了' : memos.has(key) ? '重录原声' : '录原声')),
  ].filter(Boolean) : []);

  async function keepChunk(c, btn, ctx = '') {
    if (btn) { btn.disabled = true; btn.textContent = '收下中'; }
    try {
      await api.postChunk({ fr: c.fr, zh: c.zh, ctx });
      keptChunks.add(c.fr);
      missedChunks.delete(c.fr);
      if (btn) { btn.disabled = true; btn.textContent = '已收下'; }
      showNotice('已收进「我的句子」，明天回来考你');
    } catch {
      missedChunks.add(c.fr);
      if (btn) { btn.disabled = false; btn.textContent = '没收下，重试'; }
      showNotice('没收下，点那句旁边的重试', true); // 提示只有一行高，是哪句由按钮写着
    }
  }

  // ===== 五个台共用的几块版面 =====
  const GRADE_ZH = { again: '又错了', hard: '差一点', good: '会了' };

  // 开口区：左边图形就是麦克风，右边整块都是他的字
  function sayPad({ dial, input, foot, extra = null }) {
    return h('div', { class: 'fr-pad' },
      dial,
      h('div', { class: 'fr-pad-main' }, input, extra, faultEl, h('div', { class: 'fr-pad-foot' }, ...[foot].flat().filter(Boolean))),
    );
  }

  const saidLine = diff => h('p', { class: 'fr-big', lang: 'fr' },
    ...diff.said.flatMap((tok, i) => [i ? ' ' : '', h('span', { class: tok.ok ? 'hit' : 'miss' }, tok.text)]));

  // 跟读：先出他念的字（能改），核对时才按这些字算匹配度
  // 不是他点出来的重画：光标留在原处
  function quietPaint(wrap, paint, fallback) {
    if (wrap.matches(':active')) { setTimeout(() => wrap.isConnected && quietPaint(wrap, paint, fallback), 50); return; } // 正按着按钮：松手再画，免得这一下白点
    const el = document.activeElement, inside = wrap.contains(el);
    const caret = inside && el.matches('textarea') && [el.selectionStart, el.selectionEnd];
    paint(caret ? null : inside && el.dataset.focusId ? `[data-focus-id="${el.dataset.focusId}"]` : fallback);
    if (!caret) return;
    const ta = wrap.querySelector(el.dataset.role ? `[data-role="${el.dataset.role}"]` : 'textarea');
    ta?.focus({ preventScroll: true });
    ta?.setSelectionRange(...caret);
  }

  const newShadow = () => ({ text: '', diff: null, on: false, err: '' });
  function shadowListen(sh, repaint) {
    if (sh.on) { mic?.stop('user'); return; }
    sh.on = true; sh.err = '';
    dictate({
      seed: '',
      onText: t => { if (t) sh.text = t; const ta = root.querySelector('[data-role="shadow-said"]'); if (ta && t) ta.value = t; },
      onDone: () => { sh.on = false; repaint(); },
      onFail: why => { sh.on = false; sh.err = why; repaint(); },
      onCut() {
        sh.on = false;
        const btn = root.querySelector('[data-focus-id="shadow-mic"]');
        if (btn) { btn.lastChild.textContent = sh.text ? '重念' : '开始念'; btn.classList.replace('primary', 'secondary'); }
      },
    });
    if (sh.on) repaint();
  }
  function shadowPane(sh, target, repaint, again) {
    if (sh.diff) {
      return [
        h('div', { class: 'fr-cmp-h' }, h('h3', null, '你跟读的'), tag({ text: `匹配度 ${sh.diff.score}%`, tone: sh.diff.score >= 75 ? 'up' : 'accent' }),
          h('button', { type: 'button', class: 'k-btn secondary small', onclick: again }, fIcon('redo'), h('span', null, '再跟一遍'))),
        saidLine(sh.diff),
      ];
    }
    const warn = h('p', { class: 'fr-warn', role: 'status', hidden: !sh.err }, sh.err || '先念一遍，或把念的写进来');
    const ta = h('textarea', { class: 'fr-st-input', lang: 'fr', 'data-role': 'shadow-said', 'aria-label': '你跟读的内容', placeholder: '跟着念，念到的字出现在这里', oninput: e => { sh.text = e.target.value; if (sh.on) stopMic(); } });
    ta.value = sh.text;
    return [
      h('div', { class: 'fr-cmp-h' }, h('h3', null, '跟着念一遍'),
        h('button', {
          type: 'button',
          class: `k-btn ${sh.on ? 'primary' : 'secondary'} small`,
          'data-focus-id': 'shadow-mic',
          onclick: () => shadowListen(sh, repaint),
        }, fIcon('mic'), h('span', null, sh.on ? '念完了' : sh.text ? '重念' : '开始念')),
        h('button', {
          type: 'button',
          class: 'k-btn primary small',
          onclick: () => {
            stopMic(); sh.on = false;
            if (!sh.text.trim()) { warn.hidden = false; return; }
            sh.diff = compareFrench(sh.text, target);
            repaint();
          },
        }, h('span', null, '核对跟读'))),
      ta,
      warn,
    ];
  }

  // 结果里的小零件：听、收下、一条一条的法语
  const hearBtn = (text, slow = false, label = slow ? '慢速' : '听') => h('button', { type: 'button', class: 'k-btn secondary small', onclick: () => say(text, slow) }, fIcon('spk'), h('span', null, label));
  const keepBtn = (c, ctx) => h('button', { type: 'button', class: 'k-btn secondary small', disabled: keptChunks.has(c.fr), onclick: e => keepChunk(c, e.currentTarget, ctx) }, h('span', null, keptChunks.has(c.fr) ? '已收下' : missedChunks.has(c.fr) ? '没收下，重试' : '收下'));
  const lineRow = (fr, note, btns, role = null) => h('div', { class: 'fr-line', 'data-role': role },
    h('div', { class: 'fr-line-t' }, typeof fr === 'string' ? frEl('p', fr, { class: 'fr-line-fr' }) : fr, note && h('p', { class: 'fr-line-n' }, note)),
    h('div', { class: 'fr-rep-btns' }, ...btns),
  );
  const fauteRows = (list, role = null) => wholeFixes(list).map(f => lineRow(
    h('p', { class: 'fr-line-fr', lang: 'fr' }, h('s', { class: 'miss' }, formatFrench(f.faux)), ' ', h('ins', { class: 'fix' }, formatFrench(f.correct))),
    f.pourquoi, [hearBtn(f.correct)], role));
  const pronRow = pr => h('div', { class: 'fr-line fr-pron-row' },
    h('div', { class: 'fr-line-t' }, h('p', { class: 'fr-line-fr' }, frEl('b', pr.word), ' ', h('code', null, pr.ipa)), h('p', { class: 'fr-line-n' }, `${pr.issue}；${pr.tip}`)),
    h('div', { class: 'fr-rep-btns' }, hearBtn(pr.word, false, '原速'), hearBtn(pr.word, true)),
  );
  const lineSec = (title, rows, side = null) => (rows.length ? h('section', { class: 'fr-lines' }, h('div', { class: 'fr-cmp-h' }, h('h3', null, title), side), ...rows) : null);
  const scoreTag = diff => tag({ text: `匹配度 ${diff.score}%`, tone: diff.score >= 75 ? 'up' : 'accent' });
  // 结果放不下时一级一级收：先收 fr-fold-1，还不够再收 2、3；收走的都在「改法…」那个弹层里；还放不下（4）就让结果区自己滚
  function fit(wrap) {
    wrap.removeAttribute('data-fit');
    const b = wrap.querySelector('.fr-foot-end')?.parentElement;
    if (!b) return;
    const over = () => [b, ...b.querySelectorAll('.fr-res-grid, .fr-res-col, .fr-grow, .fr-cmp')].some(e => e.clientHeight && e.scrollHeight > e.clientHeight + 1);
    for (const level of ['1', '1 2', '1 2 3', '1 2 3 4']) { if (!over()) return; wrap.setAttribute('data-fit', level); }
  }
  // 手机没有键盘，不写快捷键
  const hasKeys = () => !matchMedia('(max-width: 820px)').matches;

  // 完成页：图形和这一轮每条的结果并排，白卡跟着内容高矮，放在视线中间
  function finishPane({ title, dial, rows, sum, acts }) {
    return h('div', { class: 'fr-fin-mid' }, card({
      className: 'fr-finish-card',
      body: [
        h('div', { class: 'fr-fin' },
          h('div', { class: 'fr-fin-side' }, dial, sum && h('p', { class: 'fr-fin-sum' }, sum)),
          h('div', { class: 'fr-fin-main' },
            h('h3', null, title),
            h('ul', { class: 'fr-fin-rows' }, ...rows.map(r => h('li', null,
              h('i', { class: `fr-fin-dot ${r.mark || 'left'}`, 'aria-hidden': 'true' }),
              h('div', null, r.fr ? frEl('p', r.text) : h('p', null, r.text), r.note && frEl('p', r.note, { class: 'fr-fin-note' })),
              h('b', null, r.tag || '没练'),
              h('span', null, r.sub || ''),
            ))),
            faultEl,
            h('div', { class: 'fr-pad-foot' }, ...acts),
          ),
        ),
      ],
    }));
  }

  function openScenarioPicker() {
    if (chatMode === 'island') {
      const box = openSheet({
        title: '换一个今日语岛主题',
        returnFocusSelector: '[data-role="switch-scene"]',
        body: h('div', { class: 'pg-french fr-pick-list' }, ...packs.islands.map(item =>
          h('button', {
            type: 'button',
            'data-role': 'island-pill',
            class: `fr-pick-row ${item.id === islandId ? 'on' : ''}`,
            onclick: () => { islandId = item.id; box.close(); renderApp('[data-role="switch-scene"]'); },
          },
            h('div', { class: 'fr-pick-main' }, h('b', null, item.zh), frEl('span', item.fr, { class: 'k-note' })),
            h('p', { class: 'k-note' }, item.prompt),
          ),
        )),
      });
      return;
    }
    const box = openSheet({
      title: '换一个对聊场景',
      returnFocusSelector: '[data-role="switch-scene"]',
      body: h('div', { class: 'pg-french fr-pick-list' }, ...packs.scenarios.map(item =>
        h('button', {
          type: 'button',
          'data-role': 'scenario-opt',
          class: `fr-pick-row ${item.id === scenarioId ? 'on' : ''}`,
          onclick: () => { scenarioId = item.id; box.close(); renderApp('[data-role="switch-scene"]'); },
        },
          h('div', { class: 'fr-pick-main' }, h('b', null, item.title_zh), frEl('span', item.title_fr, { class: 'k-note' }), h('span', { class: 'k-note' }, item.partner)),
          frEl('p', item.opener_fr, { class: 'fr-pick-fr' }),
        ),
      )),
    });
  }

  // 顶栏右边：这台设备缺什么
  const envEl = h('span', { class: 'fr-env' });
  function paintEnv() {
    const text = [
      !env.hasMic ? '不能语音识别，可打字' : micBlocked && '麦克风没给权限',
      !env.hasFrench && '没有法语语音',
    ].filter(Boolean).join('，');
    if (envEl.textContent === text) return;
    envEl.replaceChildren(text && tag({ text, tone: 'down' }));
  }

  function renderApp(focusSelector = null) {
    if (stage !== drop?.at) commitDrop();
    stopTimers();
    unbindKeys();
    hideTip();

    noticeEl = h('span', { class: 'fr-notice', role: 'status', hidden: true });

    const statusParts = [noticeEl, envEl];
    if (packs?.generating) {
      statusParts.push(tag({ text: '正在生成今日新句', tone: 'accent' }));
    }
    paintEnv();

    const topActions = [];
    if (!stage && today && packs) {
      topActions.push(button({
        label: '今日一说',
        kind: 'secondary',
        small: true,
        onClick: () => { stage = { type: 'speak' }; renderApp('[data-stage="speak"] .k-btn.primary'); },
      }));
    }

    const top = topBar({
      lead: foldButton(),
      title: '法语',
      note: '开口优先，每周 5 天',
      status: statusParts,
      actions: topActions,
    });

    if (!today || !packs) {
      if (!loadError) {
        root.replaceChildren(top, h('div', { class: 'fr-err-page' }, card({ title: '读取中', state: 'loading' })));
        return;
      }
      const errWrap = h('div', { class: 'fr-err-page' },
        card({
          title: '法语练习',
          state: 'error',
          message: `读不到法语练习：${loadError}`,
          onRetry: async () => {
            const ok = await refreshData();
            if (!isAlive()) return;
            renderApp(ok ? '.fr-hero-go' : null);
            if (ok) showNotice('已重新载入法语练习');
          },
        }),
      );
      root.replaceChildren(top, errWrap);
      restoreFocus(focusSelector);
      return;
    }

    if (stage) {
      const stageNode = stage.type === 'react'
        ? buildReactStage()
        : stage.type === 'chat'
          ? buildChatStage()
          : stage.type === 'island'
            ? buildIslandStage()
            : stage.type === 'cards'
              ? buildCardsStage()
              : buildSpeakStage();
      root.replaceChildren(top, h('div', { class: 'fr-stage-wrap' }, stageNode));
      restoreFocus(focusSelector);
      return;
    }

    const viewSwitch = h('div', { class: 'fr-switches' },
      h('div', { class: 'fr-sw-narrow' }, segmented({
        label: '切换区域',
        value: narrowTab,
        options: [
          { id: 'practice', label: '今日开口' },
          { id: 'progress', label: '本周进展' },
        ],
        onChange: v => { narrowTab = v; bodyWrap.dataset.narrow = v; fitHome(grid); },
      })),
      h('div', { class: 'fr-sw-mobile' }, segmented({
        label: '切换视图',
        value: mobileTab,
        options: [
          { id: 'react', label: '接话' },
          { id: 'chat', label: '对聊' },
          { id: 'progress', label: '进展' },
        ],
        onChange: v => { mobileTab = v; bodyWrap.dataset.mobile = v; fitHome(grid); },
      })),
    );

    const grid = h('div', { class: 'fr-grid' },
      buildHeroCard(),
      buildChatCard(),
      buildWeekCard(),
      buildRateCard(),
      buildTodayActCard(),
      buildDueCard(),
      buildRulesCard(),
      buildFocusCard(),
      buildMiniDueBar(),
    );

    const bodyWrap = h('div', { class: 'fr-body', 'data-narrow': narrowTab, 'data-mobile': mobileTab }, viewSwitch, faultEl, grid);
    root.replaceChildren(top, bodyWrap);
    const ro = new ResizeObserver(() => fitHome(grid));
    ro.observe(grid);
    // 入口被藏掉时浏览器会先把焦点清到 BODY，记下它是被藏掉的，不是人自己移走的
    dueHeld = false;
    grid.addEventListener('focusin', e => { dueHeld = !!e.target.closest('.fr-due-card, .fr-due-mini'); });
    grid.addEventListener('focusout', e => { if (e.target.checkVisibility()) dueHeld = false; });
    ro.observe(grid.querySelector('[data-area="hero"]')); // 切分页、主卡变高时，格子总高不变
    watchGenerating();
    restoreFocus(focusSelector);
  }

  // 先收待练卡片；还有卡装不下自己的字（长标题、挂提示、矮窗口），格子就按内容长高，正文自己滚
  function fitHome(grid) {
    const body = grid.parentElement, at = body.scrollTop;
    delete grid.dataset.tall;
    fitDue(grid);
    const over = e => e.checkVisibility() && e.scrollHeight > e.clientHeight + 1;
    if (over(grid) || [...grid.children].some(c => c.dataset.area !== 'due' && over(c))) grid.dataset.tall = '';
    body.scrollTop = at;
  }

  // 待练卡片被压扁时：先整块收掉预览；张数、进度条、小字也放不下，手机上换成小横条
  let dueHeld = false;
  function fitDue(grid) {
    const due = grid.querySelector('[data-area="due"]');
    const over = (sel, spare) => { const e = due.querySelector(sel); return e.scrollHeight > e.clientHeight + spare; };
    const mini = grid.querySelector('.fr-due-mini');
    const now = document.activeElement;
    const focused = due.contains(now) || now === mini || (dueHeld && now === document.body);
    dueHeld = focused;
    grid.removeAttribute('data-due-fit');
    if (over('.fr-deck-vis', 6)) { // 离进度条有 8px，字探出去 6px 以内碰不到
      grid.setAttribute('data-due-fit', '1');
      if (over('.k-card-b', 4)) grid.setAttribute('data-due-fit', '2');
    }
    // 大卡和小横条换着露面，焦点跟到露着的那个入口
    if (focused) (due.checkVisibility() ? due.querySelector('button') : mini).focus({ preventScroll: true });
  }

  function buildMiniDueBar() {
    const n = today.cards.length;
    return h('button', {
      type: 'button',
      class: 'k-card fr-due-mini',
      'data-area': 'due-mini',
      onclick: () => {
        if (!n) { showNotice('今日待练卡片已清完'); return; }
        stage = { type: 'cards' };
        renderApp('[data-stage="cards"]');
      },
    },
      h('span', { class: 'fr-due-mlbl' }, n ? `待练 ${n} 张` : '待练 0 张'),
      h('span', { class: 'k-note' }, n ? `约 ${today.minutes} 分钟` : (today.done > 0 ? '今日已清完' : '暂无到期')),
      h('span', { class: 'k-link' }, h('span', null, n ? '开始复习' : (today.done > 0 ? '已清完' : '暂无')), fIcon('play')),
    );
  }

  // ===== 主角卡：砖红实心 5 秒听觉接话 =====
  function buildHeroCard() {
    const pack = packs.packs.find(p => p.id === activePack) || packs.packs[0];
    const items = packs.reactions.filter(r => r.pack === pack.id);
    const doneCount = items.filter(r => r.done).length;
    const item = currentReaction(pack.id);
    const allDone = items.length > 0 && doneCount >= items.length;
    const isLongFr = item.prompt_fr.split(/\s+/).length >= 16;

    let leftSec = 5;
    let heroTickId = 0;
    const dialEl = radialTimer({
      total: 5,
      left: leftSec,
      running: false,
      ticks: 24,
      onSolid: true,
      customNum: allDone ? `${items.length} 句` : null,
      label: allDone ? '今日完成' : '秒内接话',
    });

    const startCountdown = () => {
      clearManagedInterval(heroTickId);
      leftSec = 5.0;
      dialEl.update(leftSec, true, '秒内接话');
      heroTickId = setManagedInterval(() => {
        leftSec = Math.max(0, +(leftSec - 0.1).toFixed(1));
        dialEl.update(leftSec, true, leftSec > 0 ? '秒内接话' : '时间到');
        if (leftSec <= 0) { clearManagedInterval(heroTickId); heroTickId = 0; }
      }, 100);
    };

    const packRow = h('div', { class: 'fr-hero-packs', role: 'tablist', 'aria-label': '接话场景包' },
      ...packs.packs.map(pk => h('button', {
        type: 'button',
        role: 'tab',
        'aria-selected': String(pk.id === pack.id),
        'data-role': 'pack-tab',
        'data-focus-id': `pack-${pk.id}`,
        class: `fr-hpill ${pk.id === pack.id ? 'on' : ''}`,
        onclick: () => { activePack = pk.id; reactOffset = 0; renderApp(`[data-focus-id="pack-${pk.id}"]`); },
      }, pk.zh)),
    );

    const metaRow = h('div', { class: 'fr-hero-top' },
      packRow,
      h('span', { class: 'fr-hero-prog' }, `已接 ${doneCount} / ${items.length}`),
    );

    const promptCol = h('div', { class: 'fr-hero-copy' },
      h('p', { class: 'fr-hero-ctx' }, `${pack.desc}（${items.length} 句）`),
      h('p', { class: 'fr-hero-ctx' }, item.ctx),
      frEl('p', `« ${item.prompt_fr} »`, { class: `fr-hero-fr ${isLongFr ? 'is-long' : ''}` }),
      h('p', { class: 'fr-hero-zh', 'data-role': 'hero-zh' }, item.prompt_zh),
    );

    const center = h('div', { class: 'fr-hero-mid' }, promptCol, dialEl);

    const actions = h('div', { class: 'fr-hero-acts' },
      h('button', {
        type: 'button',
        class: 'k-btn fr-hero-go',
        'data-focus-id': 'hero-start',
        onclick: () => { stage = { type: 'react', packId: pack.id, reactionId: item.id, step: 'listen' }; renderApp('[data-stage="react"] .k-btn.primary'); },
      }, fIcon('play'), h('span', null, allDone ? '再接一轮' : '开始接话')),
      h('button', {
        type: 'button',
        class: 'k-btn fr-hero-ghost',
        onclick: () => {
          clearManagedInterval(heroTickId);
          say(item.prompt_fr, false, st => { if (st === 'done') startCountdown(); });
        },
      }, fIcon('spk'), h('span', null, '听原句')),
      h('button', {
        type: 'button',
        class: 'k-btn fr-hero-ghost',
        'data-focus-id': 'hero-swap',
        onclick: () => { reactOffset += 1; renderApp('[data-focus-id="hero-swap"]'); },
      }, fIcon('swap'), h('span', null, '换一张')),
    );

    return card({
      solid: true,
      area: 'hero',
      className: `fr-hero ${isLongFr ? 'is-long-card' : ''}`,
      body: [metaRow, center, actions],
    });
  }

  // ===== 第二张：真场景对聊 / 今日语岛 =====
  function buildChatCard() {
    const modeSwitch = segmented({
      label: '对聊或语岛',
      value: chatMode,
      options: [
        { id: 'chat', label: '场景对聊' },
        { id: 'island', label: '今日语岛' },
      ],
      onChange: v => { chatMode = v; renderApp(`[data-area="chat"] .k-seg button[aria-pressed="true"]`); },
    });

    if (chatMode === 'island') {
      const isl = packs.islands.find(x => x.id === islandId) || packs.islands[0];
      const sceneRow = h('div', { class: 'fr-chat-scrow' },
        h('div', { class: 'fr-chat-meta' },
          h('b', { class: 'fr-chat-title' }, isl.zh),
          frEl('p', isl.fr, { class: 'k-note fr-chat-partner' }),
        ),
        h('button', { type: 'button', class: 'k-btn secondary small', 'data-role': 'switch-scene', onclick: openScenarioPicker }, h('span', null, '换主题')),
      );
      const quote = h('div', { class: 'fr-chat-quote' },
        h('p', { class: 'fr-chat-zh' }, isl.prompt),
      );
      const foot = h('div', { class: 'fr-chat-foot' },
        voiceRing({ large: true, label: '讲今日故事', onClick: () => { stage = { type: 'island', islandId: isl.id }; renderApp('[data-stage="island"] textarea'); } }),
        h('div', { class: 'fr-chat-cta' },
          h('p', { class: 'fr-chat-goal' }, '1 分钟真实小事，生成 30 秒地道口语版'),
          h('button', {
            type: 'button',
            class: 'k-btn primary',
            onclick: () => { stage = { type: 'island', islandId: isl.id }; renderApp('[data-stage="island"] textarea'); },
          }, h('span', null, '讲今日故事')),
        ),
      );
      return card({
        title: '今日语岛',
        action: modeSwitch,
        area: 'chat',
        className: 'fr-chat-card',
        body: [sceneRow, quote, foot],
      });
    }

    const sc = packs.scenarios.find(s => s.id === scenarioId) || packs.scenarios[0];
    const sceneRow = h('div', { class: 'fr-chat-scrow' },
      h('div', { class: 'fr-chat-meta' },
        h('b', { class: 'fr-chat-title' }, sc.title_zh),
        sc.partner && h('p', { class: 'k-note fr-chat-partner' }, `对方：${sc.partner}`),
      ),
      h('button', { type: 'button', class: 'k-btn secondary small', 'data-role': 'switch-scene', onclick: openScenarioPicker }, h('span', null, '换场景')),
    );
    const quote = h('div', { class: 'fr-chat-quote' },
      frEl('p', `« ${sc.opener_fr} »`, { class: 'fr-chat-fr' }),
      h('p', { class: 'fr-chat-zh' }, sc.opener_zh),
    );
    const foot = h('div', { class: 'fr-chat-foot' },
      voiceRing({ large: true, label: packs.today.chat_turns > 0 ? '继续对聊' : '开始对聊', onClick: () => { stage = { type: 'chat', scenarioId: sc.id }; renderApp('[data-stage="chat"] .fr-hero-go'); } }),
      h('div', { class: 'fr-chat-cta' },
        h('p', { class: 'fr-chat-goal' }, '6 轮不打断对话，聊完提炼 3 句地道金句'),
        h('button', {
          type: 'button',
          class: 'k-btn primary',
          onclick: () => { stage = { type: 'chat', scenarioId: sc.id }; renderApp('[data-stage="chat"] .fr-hero-go'); },
        }, h('span', null, packs.today.chat_turns > 0 ? '继续对聊' : '开始对聊')),
      ),
    );

    return card({
      title: '真场景对聊',
      action: modeSwitch,
      area: 'chat',
      // 场景名、对方或开场白会多折一行时，矮手机从卡内留白里让
      className: `fr-chat-card ${sc.title_zh.length > 15 || (sc.partner || '').length > 26 || sc.opener_fr.length > 90 ? 'is-long-card' : ''}`,
      body: [sceneRow, quote, foot],
    });
  }

  // ===== 一周练了几天 =====
  function buildWeekCard() {
    const week = packs.week?.length ? packs.week : today.week;
    const doneDays = week.filter(d => d.done).length;
    const leftDone = (packs.today.reactions_done || 0) > 0 || (!today.cards.length && today.done > 0);
    const rightDone = (packs.today.chat_turns || 0) > 0 || (packs.today.islands_done || 0) > 0 || (today.spoke || 0) > 0;
    const summary = h('div', { class: 'fr-wk-num' }, h('b', null, `${doneDays} / 5`), h('small', null, ' 天'));
    const legend = h('div', { class: 'fr-wk-leg' },
      h('span', null, h('i', { class: 'sw-on' }), '已做到'),
      h('span', null, h('i', { class: 'sw-off' }), '还没做'),
      h('span', { class: 'fr-wk-hint' }, '今天左半接话卡片，右半对聊语岛'),
    );
    return card({
      title: '一周练了几天',
      note: doneDays >= 5 ? '本周目标达成' : '漏一天不清零',
      action: summary,
      area: 'week',
      className: 'fr-week-card',
      body: [splitWeekRing(week, { todayIso: isoToday(), leftDone, rightDone }), legend],
    });
  }

  // ===== 每百词错几个 =====
  function buildRateCard() {
    const rates = today.progress.rate;
    const known = rates.filter(r => r.taux != null);
    if (!known.length) {
      return card({
        title: '每百词错几个',
        note: '近 6 周',
        area: 'rate',
        className: 'fr-rate-card',
        body: emptyState({ text: '还没有错误记录' }),
      });
    }
    const last = known.at(-1);
    const prev = known.length > 1 ? known.at(-2) : null;
    const diff = prev ? +(last.taux - prev.taux).toFixed(1) : 0;
    const gaps = rates.length - known.length;
    const current = last === rates.at(-1);
    const than = !prev ? '' : current && prev === rates.at(-2) ? '比上周' : `比 ${shortDateLabel(prev.week)} 那周`; // 中间可能隔着没数据的周
    const diffTag = prev
      ? tag({
        text: diff < 0 ? `${than}少 ${Math.abs(diff)}` : diff > 0 ? `${than}多 ${diff}` : `${than}持平`.replace('比', '与'),
        tone: diff < 0 ? 'up' : diff > 0 ? 'down' : '',
      })
      : tag({ text: '首周记录' });

    const numRow = h('div', { class: 'fr-rate-top' },
      h('p', { class: 'k-num' }, last.taux.toFixed(1), h('small', null, `个 / 100 词${current ? '' : `，${shortDateLabel(last.week)} 那周`}`)),
      diffTag,
    );
    return card({
      title: '每百词错几个',
      note: gaps ? `越低越好，斜纹 ${gaps} 周没数据` : '越低越好',
      area: 'rate',
      className: 'fr-rate-card',
      body: [numRow, labeledSparkline(rates)],
    });
  }

  // ===== 今日实战开口 =====
  function buildTodayActCard() {
    const td = packs.today;
    const total = td.reactions_done + td.chat_turns + td.islands_done;
    const topNum = h('div', { class: 'fr-act-top' },
      h('p', { class: 'k-num' }, String(total), h('small', null, '次互动')),
      h('span', { class: 'k-note' }, `今日开口 ${today.spoke} 词`),
    );
    return card({
      title: '今日实战开口',
      area: 'today-act',
      className: 'fr-act-card',
      body: [
        topNum,
        segBreakdown({ reactions: td.reactions_done, chat: td.chat_turns, islands: td.islands_done }),
      ],
    });
  }

  // ===== 待练几张 =====
  function buildDueCard() {
    const n = today.cards.length;
    const openBtn = h('button', {
      type: 'button',
      class: 'k-link',
      'data-focus-id': 'due-open',
      onclick: () => {
        if (!n) { showNotice('待练卡片已清空，直接去 5 秒接话吧'); return; }
        stage = { type: 'cards' };
        renderApp('[data-stage="cards"]');
      },
    }, h('span', null, n ? '开口卡片' : (today.done > 0 ? '已清完' : '暂无')), fIcon('play'));

    const numRow = h('div', { class: 'fr-due-top' },
      h('p', { class: 'k-num' }, `${n}`, h('small', null, '张')),
      h('span', { class: 'k-note' }, n ? `约 ${today.minutes} 分钟` : '待练 0 张'),
    );

    return card({
      title: '待练卡片',
      action: openBtn,
      area: 'due',
      className: 'fr-due-card',
      body: [numRow, deckStack({ dueCards: today.cards, doneToday: today.done })],
    });
  }

  // ===== 拿下的规则 0/40 =====
  function buildRulesCard() {
    const p = today.progress;
    const ratio = h('div', { class: 'fr-wk-num' }, h('b', null, `${p.acquired} / ${p.rules}`));
    return card({
      title: '拿下的规则',
      note: '两周没再犯才算',
      action: ratio,
      area: 'rules',
      className: 'fr-rules-card',
      body: [ruleMatrix(p.acquired, p.rules)],
    });
  }

  // ===== 常错的（标题不写死条数） =====
  function buildFocusCard() {
    return card({
      title: '常错的',
      note: '本周重点',
      area: 'focus',
      className: 'fr-focus-card',
      body: errorDotScale(today.focus),
    });
  }

  // =========================================================================
  // 练习台 1：5 秒听觉接话（1 听 / 2 说 / 3 对照 -> 完成页；无三档打分）
  // =========================================================================
  function buildReactStage() {
    let packId = stage.packId || activePack;
    let pool = orderedForStage(packId);
    // 从头一句没接的开始；还没回音的先跳过
    const firstUndone = () => Math.max(0, pool.findIndex(r => !r.done && !reactWait(r.id)), pool.findIndex(r => !r.done));
    let idx = stage.reactionId ? Math.max(0, pool.findIndex(r => r.id === stage.reactionId)) : firstUndone();

    let step = stage.step || 'listen'; // 'listen' | 'speak' | 'compare' | 'done'
    let showHint = false;
    let showZh = false;
    let blindText = false;
    let saidText = '';
    let emptyWarn = '';
    let audioState = 'idle'; // 'idle' | 'playing' | 'done' | 'mute'
    let ta = null; // 正在用的输入框，听写的字直接写进去，不重画
    let mineFlash = null;
    let visit = 0; // 换一句就加一：回音来时认得出人还在不在交的那句上
    const results = new Map(); // 这一轮每句的结果：id -> 接口回的 { grade, days, target }

    // 独立于 paint() 的计时器状态，保证切中文/提示时倒计时绝不重置（A10）
    let speakStartedAt = 0;
    let leftSec = 5.0;
    let elapsedSec = null; // 开麦到第一个字出来用了几秒；打字的不计
    let tickId = 0;
    let activeDial = null;
    const coachFault = makeFault();

    const STEPS = [
      { id: 'listen', num: '1', label: '听' },
      { id: 'speak', num: '2', label: '说' },
      { id: 'compare', num: '3', label: '对照' },
    ];

    const wrap = h('section', {
      class: 'fr-stage-shell',
      'data-stage': 'react',
      'data-step': step,
      'data-audio-state': audioState,
      'aria-label': '5 秒听觉接话练习台',
    });
    const leave = () => goHome('[data-focus-id="hero-start"]');
    const PRIMARY = '[data-stage="react"] .k-btn.primary';
    const at = stage;
    const here = () => isAlive() && stage === at;
    const repaint = (fallback = PRIMARY) => quietPaint(wrap, paint, fallback);
    const lostHere = id => lost.some(d => d.kind === 'react' && d.card.id === id);

    function clearReactTimer() {
      clearManagedInterval(tickId);
      tickId = 0;
    }

    function startSpeakTimer(resetClock = true) {
      clearReactTimer();
      if (resetClock || !speakStartedAt) {
        speakStartedAt = Date.now();
        leftSec = 5.0;
        elapsedSec = null;
      }
      tickId = setManagedInterval(() => {
        const passed = (Date.now() - speakStartedAt) / 1000;
        leftSec = Math.max(0, +(5.0 - passed).toFixed(1));
        if (activeDial) {
          if (leftSec <= 0) activeDial.update(0, false, '时间到', '0');
          else activeDial.update(leftSec, true, '秒内接话');
        }
      }, 100);
    }

    function startListenPreviewTimer() {
      clearReactTimer();
      let sec = 5.0;
      if (activeDial) activeDial.update(sec, true, '秒内接话');
      tickId = setManagedInterval(() => {
        sec = Math.max(0, +(sec - 0.1).toFixed(1));
        leftSec = sec;
        if (activeDial) activeDial.update(sec, sec > 0, sec > 0 ? '秒内接话' : '时间到', sec <= 0 ? '0' : null);
        if (sec <= 0) clearReactTimer();
      }, 100);
    }

    function triggerAutoPlay(item) {
      if (!item) return;
      audioState = 'idle';
      if (env.hasVoice) say(item.prompt_fr, false, onAudio, true);
    }
    // 听完才开始数 5 秒
    function onAudio(st) {
      audioState = st === 'cut' ? 'idle' : st;
      wrap.dataset.audioState = audioState;
      const badge = wrap.querySelector('[data-role="audio-badge"]');
      if (badge) badge.textContent = badgeText();
      if (st === 'done' && step === 'listen') startListenPreviewTimer();
    }
    const badgeText = () => (!env.hasVoice ? '不能朗读，看字接' : { playing: '正在读原句', done: '原句读完了，接', mute: '没放出声，看字接', idle: '点「听原句」' }[audioState]);

    // 换到第 i 句，从「听」重新开始
    function goTo(i, focusSelector, flash = null) {
      clearReactTimer();
      stopSound();
      visit += 1;
      idx = i;
      mineFlash = flash;
      step = 'listen'; showHint = false; showZh = false; blindText = false;
      saidText = ''; emptyWarn = '';
      speakStartedAt = 0; leftSec = 5.0; elapsedSec = null;
      clearFault();
      triggerAutoPlay(pool[idx]);
      paint(focusSelector);
    }
    function switchPack(id, focusSelector) {
      packId = id;
      pool = orderedForStage(packId);
      goTo(firstUndone(), focusSelector);
    }
    const nextOne = focusSelector => { goTo((idx + 1) % pool.length, focusSelector); showNotice('已换下一张'); };

    let inBook = null; // 眼前这句记上的那一次
    const coachKey = () => `${pool[idx].id}\n${saidText.trim()}`;
    const coachNow = () => coached.get(coachKey());
    // 同一句、同样的话只问一次；没成的可以再问
    async function loadCoach() {
      const key = coachKey(), { id } = pool[idx], said = saidText.trim();
      const had = coached.get(key);
      if (!said || (had && !had.err)) return;
      coached.set(key, { loading: true });
      const { res, why } = await ask(() => api.postReactionCoach({ id, said }));
      coached.set(key, { data: res, err: why });
      if (isAlive()) stage?.seen?.(key);
    }
    at.seen = key => { if (step === 'compare' && key === coachKey()) repaint(); };

    // 交一句：记住交的是哪句、说的什么。回音只动那一句；人还在那句的对照上才往下走
    function ride(d, seat) {
      return Object.assign(d, {
        seat,
        here,
        async gone(landed, res) {
          results.set(d.card.id, res);
          if (pool[idx].id === d.card.id) inBook = { visit, said: d.said, flash: res.grade ? res : null };
          pool = pool.map(p => (p.id === d.card.id ? { ...p, done: true } : p)); // 队伍顺序不动
          if (d.seat === visit && step === 'compare' && saidText.trim() === d.said) nextUp(res.grade ? res : null);
          else repaint();
          await reload();
        },
        back(why) {
          lost.push({ ...d, why });
          repaint();
          at.owe();
        },
      });
    }
    at.owe = () => {
      const list = lost.filter(d => d.kind === 'react');
      if (!list.length) return;
      const [d] = list;
      const inHand = list.length === 1 && step === 'compare' && pool[idx].id === d.card.id && saidText.trim() === d.said;
      faultEl.show(inHand ? `这句没记上：${d.why}。你说的还在` : lostText(list), () => {
        list.forEach(({ why, ...x }) => send(ride(x, inHand ? visit : -1)));
        clearFault();
        repaint();
      });
    };
    function nextUp(flash = null) {
      if (idx + 1 < pool.length) { goTo(idx + 1, PRIMARY, flash); return; }
      clearReactTimer();
      stopSound();
      visit += 1;
      step = 'done';
      clearFault();
      paint(PRIMARY);
    }
    function finishCurrentSentence() {
      const item = pool[idx], said = saidText.trim();
      if (reactWait(item.id) && said) return;
      stopSound();
      if (!said) { nextUp(); return; } // 没说没写就是跳过，不交
      // 这些话在眼前这句上已经记上了（回音到时人回到了「听」）：直接往下走，不再交
      if (inBook?.visit === visit && inBook.said === said) { nextUp(inBook.flash); return; }
      send(ride({ kind: 'react', rid: ridFor('react', item.id, d => d.said === said), day: isoToday(), card: { id: item.id, front: item.prompt_fr }, said, wasDone: item.done }, visit));
      clearFault();
      repaint();
    }

    // 三步的入口都在这里：从按钮、步骤条、话筒来都一样
    function toSpeak(resetClock = true) {
      const noMic = why => {
        clearReactTimer();
        emptyWarn = why;
        step = 'listen';
        paint('[data-stage="react"] textarea');
      };
      if (!env.hasMic) { noMic('这个浏览器不能语音识别，把要接的话写在这里'); return; }
      stopSound(); // 先停旧的：它会把步骤退回「听」
      emptyWarn = '';
      step = 'speak';
      // 已经写的字留着，接在后面说
      dictate({
        seed: saidText,
        onText(t) {
          if (elapsedSec == null && t.trim() && t.trim() !== saidText.trim()) {
            elapsedSec = +Math.max(0.1, (Date.now() - speakStartedAt) / 1000).toFixed(1);
            clearReactTimer();
            activeDial?.update(leftSec, false, '秒接上', elapsedSec.toFixed(1));
          }
          saidText = t;
          if (ta?.isConnected) { ta.value = t; ta.scrollTop = ta.scrollHeight; }
        },
        onFail: why => { if (here() && step === 'speak') noMic(why); },
        // 麦被朗读、录音停掉：当场退回「听」，写好的字留着
        onCut() {
          if (step !== 'speak') return;
          step = 'listen';
          clearReactTimer();
          queueMicrotask(() => { if (here() && wrap.dataset.step !== step) repaint(); });
        },
      });
      if (step !== 'speak') return;
      startSpeakTimer(resetClock);
      paint('[data-stage="react"] .k-btn.primary');
    }
    // 重录：原来那遍不要了，从头听
    function respeak() { saidText = ''; memos.delete(`react-${pool[idx].id}`); toSpeak(true); }
    // 没说没写也能看：只给范例
    function toCompare() {
      stopSound();
      emptyWarn = '';
      clearReactTimer();
      step = 'compare';
      loadCoach();
      clearFault();
      paint(PRIMARY);
    }
    function toStep(id) {
      if (id === step) return;
      if (id === 'compare') return toCompare();
      if (id === 'speak') return toSpeak(!speakStartedAt);
      stopSound();
      emptyWarn = '';
      clearReactTimer();
      step = 'listen';
      paint(PRIMARY);
    }
    // 放声音时麦克风得停，由 say 统一停
    const hearPrompt = slow => { clearReactTimer(); say(pool[idx].prompt_fr, slow, onAudio); };

    function openReactMoreSheet(item) {
      const row = (label, note, fn, on = false) => h('button', { type: 'button', class: `fr-pick-row ${on ? 'on' : ''}`, onclick: () => { box.close(); fn(); } }, h('b', null, label), h('span', { class: 'k-note' }, note));
      const box = openSheet({
        title: '更多选项',
        returnFocusSelector: '[data-focus-id="react-more"]',
        body: h('div', { class: 'pg-french fr-pick-list' },
          row('慢速读原句', '0.72 倍速慢慢听清连读', () => hearPrompt(true)),
          row(blindText ? '显示原文' : '隐藏原文', '纯靠听觉接话，听不清再显示', () => { blindText = !blindText; paint('[data-focus-id="react-more"]'); }, blindText),
          ...(step === 'compare' && window.MediaRecorder && navigator.mediaDevices ? [
            memos.has(`react-${item.id}`) && row('听自己', '放一遍你录的', () => playMemo(`react-${item.id}`, () => repaint('[data-focus-id="react-more"]'))),
            row(memo ? '录好了' : '录原声', '再说一遍录下来，和范例对着听', () => recordMemo(`react-${item.id}`, () => { if (here()) repaint('[data-focus-id="react-more"]'); })),
          ] : []),
          row('换一张', '切到本组下一句', () => nextOne('[data-focus-id="react-more"]')),
          h('div', { class: 'fr-sheet-div' },
            h('span', { class: 'fr-subh' }, '切换场景包'),
            h('div', { class: 'fr-hint-chips' }, ...packs.packs.map(pk =>
              h('button', { type: 'button', class: `fr-spill ${pk.id === packId ? 'on' : ''}`, onclick: () => { box.close(); switchPack(pk.id, '[data-focus-id="react-more"]'); } }, pk.zh),
            )),
          ),
        ),
      });
    }

    const exampleRows = item => (coachNow()?.data?.native_examples || []).map(ex =>
      lineRow(ex.fr, `${ex.style}  ${ex.zh}`, [hearBtn(ex.fr), hearBtn(ex.fr, true), keepBtn(ex, item.ctx)], 'native-example'));
    const chunkRows = item => (item.chunks || []).map(ch => lineRow(h('p', { class: 'fr-line-fr' }, frEl('span', ch.fr), h('span', { class: 'fr-line-n' }, ch.zh)), null, [hearBtn(ch.fr), keepBtn(ch, item.ctx)], 'compare-chunk'));

    const replyRows = list => list.map(rep => lineRow(rep.fr, rep.zh, [hearBtn(rep.fr), keepBtn(rep, pool[idx].ctx)], 'reply'));

    function openCompareDetailSheet(item) {
      const cdata = coachNow()?.data;
      openSheet({
        title: saidText.trim() ? '改法、发音和全部接法' : '全部接法和句块',
        returnFocusSelector: '[data-focus-id="cmp-detail"]',
        body: h('div', { class: 'pg-french fr-pick-list fr-detail-sheet' },
          cdata?.verdict && h('p', { class: 'fr-line-n' }, cdata.verdict),
          lineSec('改在哪', fauteRows(cdata?.fautes)),
          lineSec('发音要点', (cdata?.pronunciation || []).map(pronRow)),
          lineSec('法国人正常回法（2 句范例）', exampleRows(item)),
          lineSec('通用接法', replyRows(item.replies || [])),
          lineSec('可收下的句块', chunkRows(item)),
        ),
      });
    }

    function paint(focusSelector = null) {
      wrap.setAttribute('data-step', step);
      wrap.setAttribute('data-audio-state', audioState);
      const stepIdx = STEPS.findIndex(x => x.id === step);

      // 「再刷一遍」时句子早就接过了：这一遍还没记上、没存上的不算
      const kept = r => r.done && !reactWait(r.id) && !lostHere(r.id);
      const header = h('header', { class: 'fr-st-head' },
        h('button', { type: 'button', class: 'k-btn secondary small', 'data-role': 'stage-back', onclick: leave }, fIcon('back'), h('span', null, '退出')),
        step !== 'done' ? h('ol', { class: 'fr-stepper', 'aria-label': '练习步骤' },
          ...STEPS.map((st, si) => h('li', { class: si < stepIdx ? 'done' : si === stepIdx ? 'now' : '' },
            h('button', { type: 'button', 'aria-current': si === stepIdx ? 'step' : null, onclick: () => toStep(st.id) }, h('i', null, st.num), h('span', null, st.label)),
          )),
        ) : h('h2', null, pool.every(kept) ? '5 秒接话完成' : '5 秒接话'),
        h('div', { class: 'fr-st-packs' }, ...packs.packs.map(pk =>
          h('button', { type: 'button', 'data-focus-id': `st-pack-${pk.id}`, class: `fr-spill ${pk.id === packId ? 'on' : ''}`, onclick: () => switchPack(pk.id, `[data-focus-id="st-pack-${pk.id}"]`) }, pk.zh),
        )),
        step !== 'done' ? h('span', { class: 'fr-st-ctr' }, `第 ${idx + 1} 句，共 ${pool.length} 句`) : null,
        step !== 'done' ? h('button', { type: 'button', class: 'k-btn secondary small fr-mob-only', 'data-focus-id': 'react-more', onclick: () => openReactMoreSheet(pool[idx]) }, fIcon('more'), h('span', null, '更多')) : null,
      );

      // 每句照实写：接过、正在记、没存上、跳过
      const markOf = r => (kept(r) ? results.get(r.id)?.grade || 'good' : 'left');
      if (step === 'done') {
        const count = f => pool.filter(f).length;
        const used = count(r => results.get(r.id)?.grade === 'good');
        const miss = count(r => results.get(r.id)?.grade === 'hard');
        const got = count(kept);
        const waiting = count(r => reactWait(r.id));
        const unsaved = count(r => !reactWait(r.id) && lostHere(r.id));
        const tagOf = r => {
          const g = results.get(r.id);
          if (reactWait(r.id)) return '正在记';
          if (lostHere(r.id)) return '没存上';
          if (g) return g.grade === 'good' ? '用上了' : g.grade === 'hard' ? '没用上' : '接上了';
          return r.done ? '之前接过' : '跳过了';
        };
        const parts = [['跳过', pool.length - got - waiting - unsaved], ['没存上', unsaved], ['正在记', waiting]].filter(([, n]) => n).map(([k, n]) => `${k} ${n} 句`);
        wrap.replaceChildren(header, finishPane({
          title: got === pool.length ? '本组接话已完成' : '这一组过完了',
          dial: stageDial({ marks: pool.map(markOf), num: got, unit: '句接上' }),
          rows: pool.map(r => {
            const g = results.get(r.id);
            return {
              text: r.prompt_fr, fr: true, mark: markOf(r),
              tag: tagOf(r),
              sub: g?.days ? (g.days > 1 ? `${g.days} 天后` : '明天') : '',
              note: g?.grade === 'hard' ? g.target : '',
            };
          }),
          sum: [parts.join('，'), used + miss ? `在练的表达：用上 ${used} 句，没用上 ${miss} 句` : ''].filter(Boolean).join('。'),
          acts: [
            h('button', { type: 'button', class: 'k-btn primary', onclick: leave }, h('span', null, '回首页')),
            h('button', { type: 'button', class: 'k-btn secondary', onclick: () => { results.clear(); goTo(0, PRIMARY); } }, fIcon('redo'), h('span', null, '再刷一遍')),
          ],
        }));
        restoreFocus(focusSelector);
        return;
      }

      const item = pool[idx];
      const isCompare = step === 'compare';
      const onlyLook = isCompare && !saidText.trim(); // 没说没写，只看范例
      const heard = isCompare || (step === 'speak' && elapsedSec != null); // 已经接上了，重画也停在用时上
      const dial = radialTimer({
        total: 5,
        left: isCompare ? Math.min(5, elapsedSec ?? 5) : leftSec,
        running: step === 'speak' && !heard,
        ticks: 24,
        onSolid: true,
        customNum: onlyLook ? '看' : heard ? elapsedSec?.toFixed(1) ?? '写' : (step === 'speak' && leftSec <= 0 ? '0' : null),
        fillRatio: isCompare ? Math.max(0.15, Math.min(1, 1 - Math.min(5, elapsedSec ?? 5) / 6)) : null,
        label: onlyLook ? '先看范例' : heard ? (elapsedSec == null ? '打字没计时' : '秒接上') : (step === 'speak' && leftSec <= 0 ? '时间到' : '秒内接话'),
      });
      activeDial = dial;

      const flashLine = mineFlash
        ? h('p', { class: 'fr-hero-flash', role: 'status' },
          mineFlash.grade === 'good'
            ? `上一句用上了，${mineFlash.days} 天后再考`
            : ['上一句没用上，明天再来：', frEl('b', mineFlash.target)],
        )
        : null;

      const ghost = (label, icon, focusId, fn, cls = '') => h('button', { type: 'button', class: `k-btn fr-hero-ghost ${cls}`, 'data-focus-id': focusId, onclick: fn }, icon && fIcon(icon), h('span', null, label));
      const listenTools = h('div', { class: 'fr-hero-acts' },
        h('button', {
          type: 'button',
          class: 'k-btn fr-hero-go',
          'data-focus-id': 'react-play',
          onclick: () => hearPrompt(false),
        }, fIcon('spk'), h('span', null, '听原句')),
        ghost('慢速读', 'spk', 'react-slow', () => hearPrompt(true), 'fr-pc-only'),
        ghost(showZh ? '收起中文' : '看中文', null, 'react-zh', () => { showZh = !showZh; paint('[data-focus-id="react-zh"]'); }),
        ghost(blindText ? '显示原文' : '隐藏原文', 'eye', 'react-blind', () => { blindText = !blindText; paint('[data-focus-id="react-blind"]'); }, 'fr-pc-only'),
        ghost('提示怎么接', 'hint', 'react-hint', () => { showHint = !showHint; paint('[data-focus-id="react-hint"]'); }),
        ghost('换一张', 'swap', 'react-swap', () => nextOne('[data-focus-id="react-swap"]'), 'fr-pc-only'),
      );

      const topHero = card({
        solid: true,
        className: 'fr-st-hero',
        body: [
          h('div', { class: 'fr-st-htop' },
            h('span', { class: 'fr-st-packlbl' }, packs.packs.find(p => p.id === packId)?.zh || '接话'),
            h('span', { class: 'fr-st-packlbl', 'data-role': 'audio-badge' }, badgeText()),
            h('span', { class: 'fr-st-packlbl fr-st-mobctr' }, `第 ${idx + 1} 句，共 ${pool.length} 句`),
          ),
          flashLine,
          h('div', { class: 'fr-st-hmid' },
            h('div', { class: 'fr-hero-copy' },
              h('p', { class: 'fr-hero-ctx' }, item.ctx),
              blindText
                ? h('p', { class: 'fr-hero-zh' }, '盲听模式已开，听完原句直接脱口接话，需要时再显示原文')
                : frEl('p', `« ${item.prompt_fr} »`, { class: `fr-hero-fr fr-st-bigfr ${item.prompt_fr.split(/\s+/).length >= 16 ? 'is-long' : ''}` }),
              showZh && !blindText ? h('p', { class: 'fr-hero-zh' }, item.prompt_zh) : null,
            ),
            dial,
          ),
          h('div', { class: `fr-st-hint ${isCompare ? 'fr-fold-3' : ''}`, 'data-role': 'hint-box', hidden: !showHint },
            h('span', { class: 'fr-st-hlbl' }, '可用接话句块'),
            h('div', { class: 'fr-hint-chips' }, ...(item.chunks || []).map(ch =>
              h('span', { class: 'fr-hchip' }, frEl('b', ch.fr), h('span', null, ch.zh)),
            )),
          ),
          listenTools,
        ].filter(Boolean),
      });

      let body;
      if (!isCompare) {
        const speaking = step === 'speak';
        const warnEl = h('p', { class: 'fr-warn', role: 'alert', hidden: !emptyWarn }, emptyWarn);
        ta = h('textarea', {
          class: 'fr-st-input',
          lang: 'fr',
          'aria-label': '你接的话',
          placeholder: speaking ? '正在听，说的话会出现在这里' : env.hasMic ? '听完直接接，说出来或写在这里' : '把要接的话写在这里',
          oninput: e => { saidText = e.target.value; mic?.reset(saidText); if (emptyWarn && saidText.trim()) { emptyWarn = ''; warnEl.hidden = true; } },
        });
        ta.value = saidText;
        body = sayPad({
          dial: stageDial({
            marks: pool.map((r, i) => (i === idx ? 'now' : markOf(r))),
            num: idx + 1,
            unit: `/ ${pool.length} 句`,
            active: speaking,
            onMic: speaking ? () => toCompare() : () => toSpeak(),
            micLabel: speaking ? '说完了 看对照' : '开始说',
            focusId: 'react-mic',
          }),
          input: ta,
          extra: warnEl,
          foot: speaking
            ? [
              h('button', { type: 'button', class: 'k-btn primary', onclick: () => toCompare() }, fIcon('check'), h('span', null, '说完了 看对照')),
              h('button', {
                type: 'button',
                class: 'k-btn secondary small',
                'data-focus-id': 'react-redo',
                onclick: respeak,
              }, fIcon('redo'), h('span', null, '重录')),
              h('span', { class: 'k-tag accent fr-pad-mark' }, '收音中'),
            ]
            : [
              h('button', { type: 'button', class: 'k-btn primary', onclick: () => toSpeak() }, fIcon('mic'), h('span', null, '开始说')),
              h('button', { type: 'button', class: 'k-btn secondary', onclick: () => toCompare() }, h('span', null, '直接看对照')),
            ],
        });
      } else {
        const targetFr = item.replies?.[0]?.fr || '';
        const diff = onlyLook ? null : compareFrench(saidText, targetFr);
        const coach = coachNow();
        const cdata = coach?.data;
        if (coach?.err) coachFault.show(`纠偏没出来：${coach.err}。你说的还在`, () => { loadCoach(); repaint(); });
        const nativeCol = h('div', { class: 'fr-cmp-col' },
          h('div', { class: 'fr-cmp-h' }, h('h3', null, '地道接法'), hearBtn(targetFr), hearBtn(targetFr, true)),
          renderDiffLine(diff, targetFr, 'fr-big'),
          onlyLook && h('p', { class: 'fr-line-n', 'data-role': 'only-look' }, '这句没说也没写，只给范例，不算接过'),
        );
        body = [
          ...(onlyLook ? [
            h('div', { class: 'fr-cmp is-one', 'data-role': 'diff-box' }, nativeCol),
            h('div', { class: 'fr-res-grid' },
              h('div', { class: 'fr-res-col' }, lineSec('还可以这样接', replyRows((item.replies || []).slice(1)))),
              h('div', { class: 'fr-res-col fr-fold-1' }, lineSec('可收下的句块', chunkRows(item))),
            ),
          ] : [
            h('div', { class: 'fr-cmp', 'data-role': 'diff-box' },
              h('div', { class: 'fr-cmp-col' },
                h('div', { class: 'fr-cmp-h' }, h('h3', null, '你说的'), cdata?.logged && tag({ text: '已记入纠错本', tone: 'up' }), scoreTag(diff)),
                cdata ? markedSaid(saidText, cdata.fautes) : saidLine(diff),
                cdata?.verdict && h('p', { class: 'fr-line-n fr-fold-3' }, cdata.verdict),
              ),
              nativeCol,
            ),
            coach?.err ? coachFault : null,
            h('div', { class: 'fr-res-grid', 'aria-busy': coach?.loading ? 'true' : null },
              h('div', { class: 'fr-res-col fr-pc-only' },
                coach?.loading ? h('p', { class: 'fr-line-n', role: 'status' }, '正在看你的发音和用词') : null,
                lineSec('改在哪', fauteRows(cdata?.fautes)),
                h('div', { class: 'fr-fold-2' }, lineSec('发音要点', (cdata?.pronunciation || []).slice(0, 2).map(pronRow))),
              ),
              h('div', { class: 'fr-res-col' },
                h('div', { class: 'fr-phone-one' }, lineSec(h('span', null, '法国人正常回法', h('span', { class: 'fr-pc-only' }, '（2 句范例）')), exampleRows(item))), // 手机只放得下第一句，两句都在弹层里
                h('div', { class: 'fr-pc-only fr-fold-1' }, lineSec('可收下的句块', chunkRows(item))),
              ),
            ),
          ]),
          faultEl,
          h('div', { class: 'fr-pad-foot fr-foot-end' },
            h('button', { type: 'button', class: 'k-btn secondary small', onclick: respeak }, fIcon(onlyLook ? 'mic' : 'redo'), h('span', null, onlyLook ? '开始说' : '重录')),
            ...memoBtns(`react-${item.id}`, sel => { if (here()) repaint(sel); }, 'react-self', 'secondary small fr-pc-only'),
            h('button', { type: 'button', class: 'k-btn secondary small fr-mob-only fr-short-only', 'data-focus-id': 'cmp-detail', onclick: () => openCompareDetailSheet(item) }, h('span', null, onlyLook ? '全部接法' : '改法和范例')),
            h('button', { type: 'button', class: 'k-btn primary fr-ml-auto', 'data-focus-id': 'react-next', 'aria-disabled': reactWait(item.id) && !onlyLook ? 'true' : null, onclick: finishCurrentSentence }, h('span', null, reactWait(item.id) && !onlyLook ? '正在记' : idx + 1 < pool.length ? '下一句' : '完成本组')),
          ),
        ].filter(Boolean);
      }

      wrap.replaceChildren(header, h('div', { class: 'fr-st-2col' }, topHero, card({ className: `fr-st-panel ${isCompare ? 'fr-step-compare' : ''}`, body })));
      fit(wrap);
      restoreFocus(focusSelector);
    }

    keyHandler = e => {
      if (!isAlive()) { unbindKeys(); return; }
      if (document.querySelector('dialog[open]')) return; // A16: 弹层开着时不退练习台
      if (e.target.closest?.('textarea, input')) return;
      if (e.key === 'Escape') { e.preventDefault(); leave(); }
    };
    new ResizeObserver(() => fit(wrap)).observe(wrap);
    addEventListener('keydown', keyHandler);
    pending.filter(d => d.kind === 'react').forEach(d => ride(d, -1)); // 上次离开时交的还没回音，这个台接着等
    at.owe();
    paint();
    queueMicrotask(() => triggerAutoPlay(pool[idx])); // 等台子挂上页面再念
    return wrap;
  }

  // =========================================================================
  // 练习台 2：真场景乒乓对聊（完整连麦状态机、回车发送、滚到底、满 6 轮、复盘）
  // =========================================================================
  function buildChatStage() {
    let sc = packs.scenarios.find(s => s.id === (stage.scenarioId || scenarioId)) || packs.scenarios[0];
    let started = false;
    let recap = null;
    let history = [{ role: 'ai', text: sc.opener_fr, zh: sc.opener_zh, peek: false }];
    let liveCall = false;
    let callPhase = 'idle'; // 'idle' | 'ai_speaking' | 'listening' | 'thinking'
    let callCountdown = 0;
    let callSpeakTimer = 0;
    let callSendTimer = 0;
    let callTickTimer = 0;
    let turnNo = 0; // 连麦换一段就加一，旧朗读的回调认得出自己过时了
    let blind = false;
    let pauseIdx = 0;
    const PAUSES = [
      { ms: 3000, label: '停顿 3 秒发' },
      { ms: 4500, label: '停顿 4.5 秒发' },
      { ms: 0, label: hasKeys() ? '按空格发' : '说完自己点发' },
    ];
    let showHint = false;
    const firstHint = () => ({ fr: formatFrench(sc.chunks[0] ? `${sc.chunks[0]} ! Et toi ?` : 'Ah bon ? Et toi ?'), zh: '先顺着接一句，再顺手反问一句「你呢？」' });
    let hint = firstHint();
    let micOn = false, hasInterim = false;
    let draft = '';
    let emptyWarn = '';
    let typing = false;
    let recapping = false;
    let openerReading = false;
    let extraRoundUnlocked = false;
    let maxTurnsTarget = 6;

    const wrap = h('section', { class: 'fr-stage-shell fr-chat-stage', 'data-stage': 'chat', tabindex: -1, 'aria-label': '真场景乒乓对聊练习台' });

    function clearCallTimers() {
      turnNo += 1;
      clearManagedTimeout(callSpeakTimer); callSpeakTimer = 0;
      clearManagedTimeout(callSendTimer); callSendTimer = 0;
      clearManagedInterval(callTickTimer); callTickTimer = 0;
      callCountdown = 0;
    }

    function stopLiveCall() {
      liveCall = false;
      callPhase = 'idle';
      clearCallTimers();
      stopSound();
      micOn = false;
    }

    function paintMic() {
      const btn = wrap.querySelector('[data-focus-id="chat-mic"]');
      if (!btn) return;
      btn.lastChild.textContent = micOn ? '停' : '说';
      btn.classList.toggle('primary', micOn);
      btn.classList.toggle('secondary', !micOn);
    }
    // 念一句。连麦时念完自己把麦打开，不然会一直停在「对方正在说话」
    function talk(text, slow = false, quiet = false) {
      micOn = false;
      if (!liveCall || callPhase === 'thinking') { say(text, slow, null, quiet); paintMic(); return; }
      clearCallTimers();
      callPhase = 'ai_speaking';
      const n = turnNo;
      say(text, slow, st => {
        if (st === 'playing' || n !== turnNo || !liveCall || callPhase !== 'ai_speaking') return;
        callSpeakTimer = setManagedTimeout(enterListening, 320); // 等扬声器的尾音过去，免得录进来
      }, true);
      paintMic();
      updateLiveBarInline();
    }
    function readOpener() {
      const label = on => { openerReading = on; const el = wrap.querySelector('.fr-st-packlbl'); if (el) el.textContent = on ? '开场白朗读中' : '准备开聊'; };
      say(sc.opener_fr, false, st => label(st === 'playing'), true);
    }
    function micFail(why) {
      if (liveCall) stopLiveCall();
      micOn = false;
      emptyWarn = `${why.replace(/。$/, '')}。写好的字都在，打字也能接着聊`;
      paint('[data-stage="chat"] .fr-chat-in');
    }
    function openMic() {
      stopSound();
      emptyWarn = '';
      micOn = true;
      hasInterim = false;
      dictate({
        seed: draft,
        onText(t, interim) {
          hasInterim = !!interim;
          if (t === draft.trim()) return;
          draft = t;
          const box = wrap.querySelector('.fr-chat-in');
          if (box) { box.value = t; box.scrollTop = box.scrollHeight; }
          if (liveCall) scheduleLiveAutoSend();
        },
        onDone: () => { micOn = false; paintMic(); },
        onCut() { micOn = false; paintMic(); },
        // 倒计时里又开口：重新数，别把半句发出去
        onSpeech() { if (callSendTimer) { hasInterim = true; scheduleLiveAutoSend(); } },
        onFail: micFail,
      });
      paintMic();
    }

    function scheduleLiveAutoSend() {
      clearManagedTimeout(callSendTimer); callSendTimer = 0;
      clearManagedInterval(callTickTimer); callTickTimer = 0;
      callCountdown = 0;
      const mode = PAUSES[pauseIdx];
      if (!liveCall || callPhase !== 'listening' || !draft.trim() || !mode.ms || typing) {
        updateLiveBarInline();
        return;
      }
      const wait = mode.ms + (hasInterim ? 1500 : 0); // 还在出临时字，多等一会儿，不在半句上截断
      const deadline = Date.now() + wait;
      callCountdown = +(wait / 1000).toFixed(1);
      updateLiveBarInline();
      callTickTimer = setManagedInterval(() => {
        callCountdown = Math.max(0, +((deadline - Date.now()) / 1000).toFixed(1));
        updateLiveBarInline();
        if (callCountdown <= 0) clearManagedInterval(callTickTimer);
      }, 200);
      callSendTimer = setManagedTimeout(() => {
        if (liveCall && callPhase === 'listening' && draft.trim() && !typing) {
          sendMessage();
        }
      }, wait);
    }

    function enterListening({ autoSend = true } = {}) {
      clearCallTimers();
      callPhase = 'listening';
      openMic();
      if (!liveCall) return; // 麦没开成，已经挂断
      // 焦点不放进输入框，不然「按空格发」打出来的是空格
      paint(draft.trim() ? '[data-stage="chat"] .fr-chat-in' : '[data-stage="chat"]');
      if (autoSend && draft.trim()) scheduleLiveAutoSend();
    }

    function startLiveCall() {
      if (!env.hasMic) { micFail('这个浏览器不能语音识别，连不了麦'); return; }
      liveCall = true;
      emptyWarn = '';
      const last = history.at(-1);
      if (last.role !== 'ai' || history.length > 1) { enterListening(); return; }
      callPhase = 'ai_speaking';
      paint('[data-focus-id="chat-barge"]');
      talk(last.text);
    }

    function updateLiveBarInline() {
      const bar = wrap.querySelector('.fr-live-bar');
      if (!bar) return;
      bar.dataset.phase = callPhase;
      const txt = bar.querySelector('[data-role="live-txt"]');
      const sendNow = bar.querySelector('[data-role="live-send-now"]');
      const barge = bar.querySelector('[data-role="live-barge"]');
      if (barge) barge.hidden = callPhase !== 'ai_speaking';
      if (sendNow) sendNow.hidden = !(callPhase === 'listening' && draft.trim());
      if (txt) {
        const mode = PAUSES[pauseIdx];
        if (callPhase === 'ai_speaking') txt.textContent = '对方正在说话，说完自动开麦';
        else if (callPhase === 'thinking') txt.textContent = '对方正在回复';
        else if (callPhase === 'listening') {
          if (callCountdown > 0) txt.textContent = `停顿检测中，${callCountdown.toFixed(1)} 秒后发送`;
          else txt.textContent = mode.ms ? `轮到你了，直接开口（${mode.label}${hasKeys() ? '，空格可立刻发' : ''}）` : hasKeys() ? '轮到你了，说完按空格或点立刻发' : '轮到你了，说完点立刻发';
        }
      }
    }

    const leave = () => { stopLiveCall(); goHome('[data-area="chat"] .k-btn.primary'); };
    const forApi = list => list.slice(-32).map(m => ({ role: m.role, text: m.text.slice(0, 2000) }));

    function switchToScenario(nextSc) {
      stopLiveCall();
      sc = nextSc;
      scenarioId = nextSc.id;
      history = [{ role: 'ai', text: sc.opener_fr, zh: sc.opener_zh, peek: false }];
      recap = null;
      typing = false;
      recapping = false;
      clearFault();
      showHint = false;
      draft = '';
      emptyWarn = '';
      extraRoundUnlocked = false;
      maxTurnsTarget = 6;
      // A15: 同步重置新场景的卡壳提示
      hint = firstHint();
      readOpener();
    }

    function openNewTopicSheet() {
      const inp = h('input', {
        type: 'text', class: 'fr-sheet-in', maxlength: 200, 'aria-label': '想聊的话题', placeholder: '输入想聊的话题，或留空随机生成',
        onkeydown: e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); makeTopic(); } },
      });
      const topicFault = makeFault();
      const goBtn = h('button', { type: 'button', class: 'k-btn primary small', onclick: () => makeTopic() }, h('span', null, '新话题'));
      async function makeTopic() {
        if (goBtn.disabled) return;
        goBtn.disabled = true;
        goBtn.lastChild.textContent = '生成中';
        const pack = ['gym', 'campus', 'daily', 'custom'].includes(sc.pack) ? sc.pack : 'custom';
        const res = await submit(
          () => api.postNewScenario({ pack, topic: inp.value.trim() }),
          why => topicFault.show(`新话题没生成：${why}`, makeTopic),
          topicFault,
        );
        goBtn.disabled = false;
        goBtn.lastChild.textContent = '新话题';
        if (!res) return;
        if (!box.open) { await reload('新话题已生成，列表没刷新'); return; } // 弹层已关：不打断正在聊的，只放进列表
        switchToScenario(res.scenario);
        box.close();
        paint('[data-stage="chat"] .fr-chat-in, [data-stage="chat"] .fr-hero-go');
        showNotice('已生成新对聊场景');
        await reload('新话题已生成，列表没刷新');
      }
      const box = openSheet({
        title: '换场景或生成新话题',
        returnFocusSelector: '[data-focus-id="chat-switch"], [data-focus-id="chat-more"]',
        body: h('div', { class: 'pg-french fr-pick-list' },
          h('div', { class: 'fr-nt-row' },
            inp,
            goBtn,
          ),
          topicFault,
          ...packs.scenarios.map(item => h('button', {
            type: 'button',
            class: `fr-pick-row ${item.id === sc.id ? 'on' : ''}`,
            onclick: () => {
              switchToScenario(item);
              box.close();
              paint('[data-stage="chat"] .fr-chat-in, [data-stage="chat"] .fr-hero-go');
            },
          },
            h('div', { class: 'fr-pick-main' }, h('b', null, item.title_zh), frEl('span', item.title_fr, { class: 'k-note' }), h('span', { class: 'k-note' }, item.partner)),
            frEl('p', item.opener_fr, { class: 'fr-pick-fr' }),
          )),
        ),
      });
    }

    function openMoreSheet() {
      const box = openSheet({
        title: '对聊选项与救命句块',
        returnFocusSelector: '[data-focus-id="chat-more"]',
        body: h('div', { class: 'pg-french fr-pick-list' },
          h('div', { class: 'fr-sheet-sec' },
            h('p', { class: 'k-note' }, `目标：${sc.goal_zh}`),
            h('h3', { class: 'fr-subh' }, '救命句块（点一下听发音）'),
            h('div', { class: 'fr-hint-chips' }, ...sc.chunks.map(c =>
              h('button', { type: 'button', class: 'fr-spill', onclick: () => talk(c) }, frEl('span', c)),
            )),
          ),
          h('button', {
            type: 'button',
            class: `fr-pick-row ${liveCall ? 'on' : ''}`,
            onclick: () => { box.close(); if (liveCall) { stopLiveCall(); paint('[data-focus-id="chat-more"]'); } else startLiveCall(); },
          }, h('b', null, liveCall ? '关闭真实连麦' : '开启真实连麦'), h('span', { class: 'k-note' }, '对方说完自动开麦，停顿后发送')),
          h('button', {
            type: 'button',
            class: `fr-pick-row ${blind ? 'on' : ''}`,
            onclick: () => { blind = !blind; box.close(); paint('[data-focus-id="chat-more"]'); },
          }, h('b', null, blind ? '关闭盲听模式' : '开启盲听模式'), h('span', { class: 'k-note' }, '先听对方法语，点气泡可看字')),
          h('button', {
            type: 'button',
            class: 'fr-pick-row',
            onclick: () => { showHint = !showHint; box.close(); paint('[data-focus-id="chat-more"]'); },
          }, h('b', null, '卡壳提示'), h('span', { class: 'k-note' }, hint.zh)),
          h('button', {
            type: 'button',
            class: 'fr-pick-row',
            onclick: () => { box.close(); openNewTopicSheet(); },
          }, h('b', null, '换场景或新话题'), h('span', { class: 'k-note' }, '切换其他场景或自定义新话题')),
        ),
      });
    }

    async function triggerRecap() {
      if (typing || recapping) return;
      stopLiveCall();
      const turns = history;
      recapping = true;
      paint('[data-stage="chat"]');
      const res = await submit(
        () => api.postChatRecap({ scenario_id: sc.id, history: forApi(turns) }),
        why => { if (history === turns) faultEl.show(`复盘没出来：${why}。对话都还在`, triggerRecap); },
      );
      if (!isAlive() || history !== turns) return;
      recapping = false;
      if (res) recap = res;
      paint(res ? '[data-stage="chat"]' : null);
      if (res) await reload();
    }

    async function sendMessage() {
      const txt = draft.trim();
      if (!txt) {
        emptyWarn = '先说一句或打一句';
        paint('[data-stage="chat"] .fr-chat-in');
        return;
      }
      if (typing || recapping) return;
      clearCallTimers();
      stopSound();
      micOn = false;
      emptyWarn = '';
      typing = true;
      if (liveCall) callPhase = 'thinking';
      const turns = history;
      const prevHist = forApi(turns);
      const mine = { role: 'user', text: txt, fix: null };
      turns.push(mine);
      draft = '';
      showHint = false;
      paint('[data-stage="chat"] .fr-chat-in');

      const res = await submit(
        () => api.postChatTurn({ scenario_id: sc.id, history: prevHist, user_text: txt }),
        why => {
          if (history !== turns) return;
          // 没发出去：话退回输入框，轮数不动；等的时候他又打了字就接在后面
          turns.splice(turns.indexOf(mine), 1);
          draft = draft.trim() ? `${txt} ${draft}` : txt;
          faultEl.show(`这句没发出去：${why}。你的话还在输入框里`, sendMessage);
        },
      );
      if (!isAlive() || history !== turns) return;
      typing = false;
      if (!res) {
        // 连麦退回收音，但不自己再发
        if (liveCall) enterListening({ autoSend: false });
        else paint('[data-stage="chat"] .fr-chat-in');
        return;
      }
      mine.fix = res;
      turns.push({ role: 'ai', text: res.reply_fr, zh: res.reply_zh, peek: false });
      hint = { fr: res.hint_reply_fr, zh: res.hint_reply_zh };

      const turnsNow = turns.filter(m => m.role === 'user').length;
      if (turnsNow >= maxTurnsTarget) {
        extraRoundUnlocked = false;
        stopLiveCall();
      } else if (liveCall) callPhase = 'ai_speaking';
      paint(turnsNow >= maxTurnsTarget ? '[data-focus-id="chat-go-recap"]' : '[data-stage="chat"] .fr-chat-in');
      talk(res.reply_fr, false, true);
      await reload();
    }

    function paint(focusSelector = null) {
      const userTurns = history.filter(m => m.role === 'user').length;
      const reachedSix = userTurns >= maxTurnsTarget && !extraRoundUnlocked && !typing;
      const shownTurns = Math.min(userTurns, 6);
      wrap.dataset.phase = !started ? 'idle' : recap ? 'recap' : 'active';
      wrap.setAttribute('aria-busy', String(recapping));

      const header = h('header', { class: 'fr-st-head fr-chat-head' },
        h('button', { type: 'button', class: 'k-btn secondary small', 'data-role': 'stage-back', onclick: leave }, fIcon('back'), h('span', null, '退出')),
        h('h2', { class: 'fr-chat-htitle' }, '真场景对聊'),
        h('span', { class: 'k-tag accent' }, `第 ${shownTurns} / 6 轮`),
        h('div', { class: 'fr-st-head-acts' },
          started && !recap && h('button', {
            type: 'button',
            'data-focus-id': 'chat-live',
            class: `k-btn small fr-pc-only ${liveCall ? 'primary' : 'secondary'}`,
            onclick: () => { if (liveCall) { stopLiveCall(); paint('[data-focus-id="chat-live"]'); } else startLiveCall(); },
          }, fIcon('phone'), h('span', null, liveCall ? '连麦中' : '真实连麦')),
          started && !recap && h('button', {
            type: 'button',
            'data-focus-id': 'chat-blind',
            class: `k-btn small fr-pc-only ${blind ? 'primary' : 'secondary'}`,
            onclick: () => { blind = !blind; paint('[data-focus-id="chat-blind"]'); },
          }, fIcon('eye'), h('span', null, blind ? '盲听 开' : '盲听 关')),
          started && !recap && h('button', {
            type: 'button',
            'data-focus-id': 'chat-more',
            class: 'k-btn secondary small fr-mob-only',
            onclick: openMoreSheet,
          }, fIcon('more'), h('span', null, '更多')),
          started && !recap && h('button', {
            type: 'button',
            class: 'k-btn primary small',
            disabled: userTurns === 0 || typing || recapping,
            onclick: triggerRecap,
          }, h('span', null, recapping ? '复盘中' : '结束')),
        ),
      );

      if (!started) {
        const hero = card({
          solid: true,
          className: 'fr-st-hero',
          body: [
            h('div', { class: 'fr-st-htop' },
              h('span', { class: 'fr-st-packlbl' }, openerReading ? '开场白朗读中' : '准备开聊'),
              h('button', { type: 'button', class: 'k-btn fr-hero-ghost small', onclick: openNewTopicSheet }, h('span', null, '新话题')),
            ),
            h('div', { class: 'fr-hero-copy' },
              h('p', { class: 'fr-hero-ctx' }, `${sc.title_zh}  ${sc.partner || ''}`),
              frEl('p', sc.title_fr, { class: 'fr-hero-ctx' }),
              frEl('p', `« ${sc.opener_fr} »`, { class: 'fr-st-bigfr' }),
              h('p', { class: 'fr-hero-zh' }, sc.opener_zh),
            ),
            h('div', { class: 'fr-hero-acts' },
              h('button', {
                type: 'button',
                class: 'k-btn fr-hero-go',
                onclick: () => { started = true; openerReading = false; paint('[data-stage="chat"] .fr-chat-in'); },
              }, fIcon('play'), h('span', null, '开始对聊')),
              h('button', { type: 'button', class: 'k-btn fr-hero-ghost', onclick: () => say(sc.opener_fr, false) }, fIcon('spk'), h('span', null, '听开场白')),
              h('button', { type: 'button', class: 'k-btn fr-hero-ghost fr-mob-only', onclick: openNewTopicSheet }, h('span', null, '换场景')),
            ),
          ],
        });

        const pickerCard = card({
          className: 'fr-st-panel fr-chat-prep',
          body: h('div', { class: 'fr-prep' },
            h('section', { class: 'fr-lines fr-pc-only' }, // 手机走主卡上的「换场景」
              h('div', { class: 'fr-cmp-h' }, h('h3', null, '换个场景')),
              h('div', { class: 'fr-sc-pills' }, ...packs.scenarios.map(item =>
                h('button', {
                  type: 'button',
                  class: `fr-sc-btn ${item.id === sc.id ? 'on' : ''}`,
                  'aria-pressed': String(item.id === sc.id),
                  'data-focus-id': `sc-${item.id}`,
                  onclick: () => { switchToScenario(item); paint(`[data-focus-id="sc-${item.id}"]`); },
                }, h('b', null, item.title_zh), h('span', { class: 'k-note' }, item.partner), frEl('span', item.opener_fr, { class: 'fr-sc-fr' })),
              )),
            ),
            lineSec('救命句块', sc.chunks.map(c => lineRow(c, null, [hearBtn(c)]))),
          ),
        });

        wrap.replaceChildren(header, h('div', { class: 'fr-st-2col fr-chat-pregrid' }, hero, pickerCard));
        restoreFocus(focusSelector);
        return;
      }

      const liveBar = liveCall && !recap
        ? h('div', { class: 'fr-live-bar', 'data-phase': callPhase },
          h('span', { 'data-role': 'live-txt' }, ''),
          h('button', {
            type: 'button',
            class: 'k-btn secondary small',
            onclick: () => { pauseIdx = (pauseIdx + 1) % PAUSES.length; scheduleLiveAutoSend(); paint(); },
          }, h('span', null, PAUSES[pauseIdx].label)),
          h('button', {
            type: 'button',
            class: 'k-btn primary small',
            'data-role': 'live-send-now',
            hidden: !(callPhase === 'listening' && draft.trim()),
            onclick: sendMessage,
          }, h('span', null, '立刻发')),
          h('button', {
            type: 'button',
            class: 'k-btn secondary small',
            'data-role': 'live-barge',
            'data-focus-id': 'chat-barge',
            hidden: callPhase !== 'ai_speaking',
            onclick: () => enterListening(),
          }, h('span', null, '抢话')),
          h('button', {
            type: 'button',
            class: 'k-btn secondary small',
            onclick: () => { stopLiveCall(); paint('[data-stage="chat"] .fr-chat-in'); },
          }, h('span', null, '挂断')),
        )
        : null;

      const feed = h('div', { class: `fr-chat-feed ${blind ? 'is-blind' : ''} ${recap ? 'is-recap' : ''}`, 'data-scroll-ok': '' });
      if (recap) {
        const recapCard = h('div', { class: 'fr-recap', 'data-role': 'chat-recap' },
          h('p', { class: 'fr-recap-ok' }, recap.bravo),
          h('div', { class: 'fr-res-grid' },
            h('div', { class: 'fr-res-col' },
              lineSec('明天就能用的 3 句', recap.chunks.map(c => {
                // C3: 避免问号后直接接逗号
                const zhClean = String(c.zh || '').replace(/[？?]+$/, '');
                return lineRow(c.fr, c.when ? `${zhClean}（${c.when}）` : zhClean, [hearBtn(c.fr), keepBtn(c, sc.title_zh)]);
              })),
            ),
            h('div', { class: 'fr-res-col' },
              lineSec(`最值得改的 ${wholeFixes(recap.fautes).length} 处`, fauteRows(recap.fautes, 'recap-faute'), recap.logged && tag({ text: '已记进纠错本', tone: 'up' })),
              lineSec(h('span', null, h('span', { class: 'fr-pc-only' }, '你自己'), `用上了 ${recap.used?.length} 句`, h('span', { class: 'fr-pc-only' }, '在练的表达')), (recap.used || []).map(u => lineRow(h('p', { class: 'fr-line-fr' }, frEl('span', u.fr), h('span', { class: 'fr-line-n' }, u.zh)), null, [], 'recap-used'))),
            ),
          ),
          faultEl,
          h('div', { class: 'fr-pad-foot fr-foot-end' },
            h('button', { type: 'button', class: 'k-btn secondary', onclick: openNewTopicSheet }, h('span', null, '换个场景再聊')),
            h('button', { type: 'button', class: 'k-btn primary fr-ml-auto', onclick: leave }, h('span', null, '完成并返回')),
          ),
        );
        feed.append(recapCard);
      } else {
        history.forEach((m, mi) => {
          if (m.role === 'ai') {
            const bub = h('div', {
              class: `fr-bub ai ${m.peek ? 'is-peek' : ''}`,
              onclick: () => {
                if (!blind) return;
                m.peek = !m.peek;
                bub.classList.toggle('is-peek', m.peek);
              },
            },
              h('div', { class: 'fr-bub-t' },
                h('p', { class: 'k-note' }, m.zh),
                frEl('p', m.text, { class: 'fr-bub-fr' }),
              ),
              h('button', {
                type: 'button',
                class: 'k-btn secondary small',
                onclick: e => { e.stopPropagation(); talk(m.text); },
                'aria-label': `听第 ${mi + 1} 句`,
              }, fIcon('spk')),
            );
            feed.append(bub);
          } else {
            feed.append(h('div', { class: 'fr-bub user' }, frEl('p', m.text, { class: 'fr-bub-fr' })));
            if (m.fix) {
              feed.append(h('div', { class: 'fr-cfix', 'data-role': 'chat-fix' },
                m.fix.fix_fr
                  ? h('div', { class: 'fr-cfix-top' },
                    h('p', null, h('b', null, '更地道：'), frEl('span', m.fix.fix_fr)),
                    h('div', { class: 'fr-rep-btns' },
                      h('button', { type: 'button', class: 'k-btn secondary small', onclick: () => talk(m.fix.fix_fr) }, fIcon('spk'), h('span', null, '听')),
                      h('button', { type: 'button', class: 'k-btn secondary small', onclick: () => talk(m.fix.fix_fr, true) }, h('span', null, '慢')),
                    ),
                  )
                  : h('p', { class: 'up' }, '这句表达很地道'),
                m.fix.fix_why && h('p', { class: 'k-note' }, m.fix.fix_why),
                m.fix.pron_tip && h('p', { class: 'k-note' }, `发音提示：${m.fix.pron_tip}`),
              ));
            }
          }
        });
        if (typing) {
          feed.append(h('div', { class: 'fr-bub ai is-typing', role: 'status' }, h('p', { class: 'k-note' }, '对方正在回复')));
        }
      }

      const hintBar = showHint && !recap
        ? h('div', { class: 'fr-hint-box' },
          h('div', null, h('p', { class: 'k-note' }, hint.zh), frEl('p', hint.fr, { class: 'fr-rep-fr' })),
          h('button', { type: 'button', class: 'k-btn secondary small', onclick: () => talk(hint.fr) }, fIcon('spk'), h('span', null, '听')),
        )
        : null;

      // A11 & 取舍 5: 满 6 轮显示「6 轮聊完了」，提供「看复盘」和「再聊一轮」
      const sixDoneBar = reachedSix && !recap
        ? h('div', { class: 'fr-six-bar', role: 'status' },
          h('b', null, '6 轮聊完了'),
          h('div', { class: 'fr-rep-btns' },
            h('button', { type: 'button', class: 'k-btn secondary small', onclick: () => { extraRoundUnlocked = true; maxTurnsTarget = userTurns + 1; paint('[data-stage="chat"] .fr-chat-in'); } }, h('span', null, '再聊一轮')),
            h('button', { type: 'button', class: 'k-btn primary small', 'data-focus-id': 'chat-go-recap', onclick: triggerRecap }, h('span', null, '看复盘')),
          ),
        )
        : null;

      const ta = h('textarea', {
        class: 'fr-chat-in',
        rows: 1,
        maxlength: 2000,
        lang: 'fr',
        'aria-label': '用法语回复对方',
        placeholder: hasKeys() ? '用法语回复对方，回车直接发送' : '用法语回',
        oninput: e => {
          draft = e.target.value;
          if (micOn) { stopMic(); micOn = false; paintMic(); } // 改用打字：再听下去会把手打的字盖掉
          hasInterim = false;
          if (emptyWarn && draft.trim()) { emptyWarn = ''; warnEl.hidden = true; }
          if (liveCall && callPhase === 'listening') scheduleLiveAutoSend();
        },
        onkeydown: e => {
          // A13: 回车直接发送
          if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            sendMessage();
          }
        },
      });
      ta.value = draft;
      const warnEl = h('p', { class: 'fr-inline-warn', role: 'alert', hidden: !emptyWarn }, emptyWarn);

      const comp = !recap && !reachedSix
        ? h('div', { class: 'fr-chat-comp-wrap' },
          warnEl,
          h('div', { class: 'fr-chat-comp' },
            h('button', {
              type: 'button',
              class: `k-btn ${micOn ? 'primary' : 'secondary'} small`,
              'data-focus-id': 'chat-mic',
              disabled: typing,
              onclick: () => {
                if (micOn) mic?.stop('user');
                else if (liveCall) enterListening();
                else { warnEl.hidden = true; openMic(); }
              },
            }, fIcon('mic'), h('span', null, micOn ? '停' : '说')),
            ta,
            h('button', { type: 'button', class: 'k-btn secondary small fr-pc-only', 'data-focus-id': 'chat-hint', onclick: () => { showHint = !showHint; paint('[data-focus-id="chat-hint"]'); } }, h('span', null, '卡壳提示')),
            h('button', { type: 'button', class: 'k-btn primary small', disabled: typing, onclick: sendMessage }, fIcon('send'), h('span', null, '发送')),
          ),
        )
        : null;

      const desktopSide = card({
        title: sc.title_zh,
        className: 'fr-st-panel fr-chat-dside',
        body: [
          frEl('p', sc.title_fr, { class: 'k-note' }),
          sc.partner && h('p', { class: 'k-note' }, `对方：${sc.partner}`),
          h('p', { class: 'k-note' }, `目标：${sc.goal_zh}`),
          h('h3', { class: 'fr-subh' }, '救命句块'),
          h('div', { class: 'fr-hint-chips' }, ...sc.chunks.map(c =>
            h('button', { type: 'button', class: 'fr-spill', onclick: () => talk(c) }, frEl('span', c)),
          )),
          h('div', { class: 'fr-st-rec fr-push-foot' },
            h('button', { type: 'button', class: 'k-btn secondary small', 'data-focus-id': 'chat-switch', onclick: openNewTopicSheet }, h('span', null, '换场景')),
          ),
        ],
      });

      const chatBody = card({
        className: 'fr-st-panel fr-chat-stream',
        body: [liveBar, feed, hintBar, sixDoneBar, recap ? null : faultEl, comp].filter(Boolean),
      });

      wrap.replaceChildren(header, h('div', { class: `fr-chat-active-grid ${recap ? 'is-recap' : ''}` }, recap ? null : desktopSide, chatBody));
      fit(wrap);
      if (liveBar) updateLiveBarInline();
      // A12: 自动滚到底部，确保最新消息与改法可见
      if (!recap) {
        queueMicrotask(() => { feed.scrollTop = feed.scrollHeight; });
      }
      restoreFocus(focusSelector);
    }

    keyHandler = e => {
      if (!isAlive()) { unbindKeys(); return; }
      if (document.querySelector('dialog[open]')) return; // A16
      if (e.target.closest?.('textarea, input')) return;
      if (e.key === 'Escape') { e.preventDefault(); leave(); return; }
      if (onControl(e)) return;
      if ((e.code === 'Space' || e.key === ' ') && liveCall && callPhase === 'listening' && draft.trim() && !typing) {
        e.preventDefault();
        sendMessage();
      }
    };
    new ResizeObserver(() => fit(wrap)).observe(wrap);
    addEventListener('keydown', keyHandler);
    paint();
    readOpener();
    return wrap;
  }

  // =========================================================================
  // 练习台 3：今日语岛（修复 A1，补全清空、影子跟读、改法、值得收下、再讲一个）
  // =========================================================================
  function buildIslandStage() {
    let isl = packs.islands.find(x => x.id === (stage.islandId || islandId)) || packs.islands[0];
    let recording = false;
    let storyText = '';
    let result = null;
    let emptyWarn = '';
    let shadow = null;
    let busy = false;
    let usedSec = 0;
    let clockId = 0;
    let dial = null;

    const wrap = h('section', { class: 'fr-stage-shell', 'data-stage': 'island', tabindex: -1, 'aria-label': '今日语岛练习台' });
    const leave = () => goHome('[data-area="chat"] .k-btn.primary');

    // 30 秒故事：一格一秒往下走，讲过头不打断
    function startClock() {
      clearManagedInterval(clockId);
      const t0 = Date.now() - usedSec * 1000;
      clockId = setManagedInterval(() => {
        usedSec = Math.floor((Date.now() - t0) / 1000);
        dial?.update(30 - usedSec);
      }, 500);
    }
    function stopRec() {
      recording = false;
      clearManagedInterval(clockId);
      stopMic();
    }
    function reset(focusSelector) {
      stopRec();
      clearFault();
      storyText = ''; result = null; emptyWarn = ''; shadow = null; usedSec = 0;
      paint(focusSelector);
    }
    function pickIsland(item, focusSelector) {
      if (busy) return; // 等回应时换主题，回应会挂错标题
      isl = item;
      islandId = item.id;
      reset(focusSelector);
    }
    function toggleRec() {
      if (busy) return;
      if (recording) { stopRec(); paint('[data-focus-id="isl-rec"]'); return; }
      recording = true;
      emptyWarn = '';
      if (!storyText.trim()) usedSec = 0;
      dictate({
        seed: storyText,
        onText(t) {
          storyText = t;
          const ta = wrap.querySelector('.fr-pad textarea');
          if (ta) { ta.value = t; ta.scrollTop = ta.scrollHeight; }
        },
        onFail(why) {
          stopRec();
          emptyWarn = why;
          paint('[data-stage="island"] textarea');
        },
        onCut() {
          if (!recording) return;
          stopRec();
          const at = stage;
          queueMicrotask(() => { if (stage === at && isAlive()) quietPaint(wrap, paint, '[data-stage="island"]'); });
        },
      });
      if (!recording) return;
      startClock();
      paint('[data-focus-id="isl-rec"]');
    }

    async function generate() {
      const text = storyText.trim();
      if (!text) {
        emptyWarn = '先说一句或打一句';
        paint('[data-stage="island"] textarea');
        return;
      }
      if (busy) return;
      stopRec();
      emptyWarn = '';
      busy = true;
      paint('[data-stage="island"]');
      const res = await submit(
        () => api.postIsland({ island_id: isl.id, text }),
        why => faultEl.show(`朋友没回上：${why}。你讲的还在`, generate),
      );
      busy = false;
      if (!isAlive()) return;
      if (res) result = res;
      paint(res ? '[data-stage="island"]' : null);
      if (res) await reload();
    }

    const startShadow = () => { stopSound(); shadow = newShadow(); paint('[data-role="shadow-said"]'); };
    const chunkRows = () => (result.chunks || []).map(c => lineRow(c.fr, c.zh, [hearBtn(c.fr), keepBtn(c, isl.zh)]));

    function openIslandMoreSheet() {
      const box = openSheet({
        title: '换一个主题',
        returnFocusSelector: '[data-focus-id="isl-more"]',
        body: h('div', { class: 'pg-french fr-pick-list' }, ...packs.islands.map(item =>
          h('button', { type: 'button', class: `fr-pick-row ${item.id === isl.id ? 'on' : ''}`, onclick: () => { box.close(); pickIsland(item, '[data-focus-id="isl-more"]'); } },
            h('div', { class: 'fr-pick-main' }, h('b', null, item.zh), frEl('span', item.fr, { class: 'k-note' })),
            h('p', { class: 'k-note' }, item.prompt),
          ),
        )),
      });
    }
    const openIslandDetailSheet = () => openSheet({
      title: '改法与值得收下',
      returnFocusSelector: '[data-focus-id="isl-detail"]',
      body: h('div', { class: 'pg-french fr-pick-list fr-detail-sheet' }, lineSec('改在哪', fauteRows(result.fautes)), lineSec('值得收下的说法', chunkRows()), lineSec('朋友说的意思', [h('p', { class: 'fr-line-n' }, result.react_zh)]), lineSec('地道版的意思', [h('p', { class: 'fr-line-n' }, result.story_zh)])),
    });

    function paint(focusSelector = null) {
      wrap.setAttribute('data-phase', result ? 'result' : recording ? 'active' : 'idle');
      wrap.setAttribute('aria-busy', String(busy));
      const header = h('header', { class: 'fr-st-head' },
        h('button', { type: 'button', class: 'k-btn secondary small', 'data-role': 'stage-back', onclick: leave }, fIcon('back'), h('span', null, '退出')),
        h('h2', null, '今日语岛'),
        h('div', { class: 'fr-st-packs' }, ...packs.islands.map(item =>
          h('button', { type: 'button', 'data-focus-id': `isl-${item.id}`, class: `fr-spill ${item.id === isl.id ? 'on' : ''}`, disabled: busy, onclick: () => pickIsland(item, `[data-focus-id="isl-${item.id}"]`) }, item.zh),
        )),
        h('button', { type: 'button', class: 'k-btn secondary small fr-mob-only fr-ml-auto', 'data-focus-id': 'isl-more', disabled: busy, onclick: openIslandMoreSheet }, fIcon('more'), h('span', null, '更多')),
      );

      const topHero = card({
        solid: true,
        className: 'fr-st-hero',
        body: [
          h('div', { class: 'fr-st-htop' }, h('span', { class: 'fr-st-packlbl' }, isl.zh)),
          h('div', { class: 'fr-hero-copy' }, frEl('p', isl.fr, { class: 'fr-st-bigfr' }), h('p', { class: 'fr-hero-zh' }, isl.prompt)),
        ],
      });

      let body;
      if (!result) {
        const warnEl = h('p', { class: 'fr-warn', role: 'alert', hidden: !emptyWarn }, emptyWarn);
        const ta = h('textarea', {
          class: 'fr-st-input',
          lang: 'fr',
          'aria-label': '你的今日小故事',
          maxlength: 4000,
          placeholder: '讲一件今天真发生的事，说出来或写在这里',
          oninput: e => { storyText = e.target.value; if (recording) stopMic(); if (emptyWarn && storyText.trim()) { emptyWarn = ''; warnEl.hidden = true; } },
        });
        ta.value = storyText;
        ta.readOnly = busy; // 发出去以后改的字不会算数，回应到了还会冒充「你讲的」
        dial = stageDial({ total: 30, left: 30 - usedSec, num: 30, unit: '秒故事', active: recording, onMic: toggleRec, micLabel: recording ? '停止讲述' : '开始讲故事', focusId: 'isl-mic' });
        body = sayPad({
          dial,
          input: ta,
          extra: warnEl,
          foot: [
            h('button', { type: 'button', class: 'k-btn primary', disabled: busy, onclick: generate }, h('span', null, busy ? '朋友正在听' : '生成朋友回应')),
            h('button', { type: 'button', class: 'k-btn secondary', 'data-focus-id': 'isl-rec', disabled: busy, onclick: toggleRec }, fIcon('mic'), h('span', null, recording ? '停止讲述' : '开始讲故事')),
            h('button', { type: 'button', class: 'k-btn secondary', disabled: busy, onclick: () => reset('[data-stage="island"] textarea') }, h('span', null, '清空')),
          ],
        });
      } else {
        body = [
          h('div', { class: 'fr-reply' }, lineRow(result.react_fr, result.react_zh, [hearBtn(result.react_fr)])),
          h('div', { class: 'fr-cmp' },
            h('div', { class: 'fr-cmp-col' }, shadow
              ? shadowPane(shadow, result.story_fr, () => paint('[data-stage="island"]'), startShadow)
              : [h('div', { class: 'fr-cmp-h' }, h('h3', null, '你讲的'), result.logged && tag({ text: '已记进纠错本', tone: 'up' })), markedSaid(storyText, result.fautes)]),
            h('div', { class: 'fr-cmp-col' },
              h('div', { class: 'fr-cmp-h' }, h('h3', null, '30 秒地道版'), hearBtn(result.story_fr), hearBtn(result.story_fr, true),
                !shadow && h('button', { type: 'button', class: 'k-btn secondary small', 'data-focus-id': 'isl-shadow', onclick: startShadow }, fIcon('mic'), h('span', null, '影子跟读'))),
              renderDiffLine(shadow?.diff, result.story_fr, 'fr-big'),
              h('p', { class: 'fr-line-n fr-fold-1' }, result.story_zh),
            ),
          ),
          h('div', { class: 'fr-res-grid fr-pc-only' },
            h('div', { class: 'fr-res-col' }, lineSec('改在哪', fauteRows(result.fautes))),
            h('div', { class: 'fr-res-col' }, lineSec('值得收下的说法', chunkRows())),
          ),
          faultEl,
          h('div', { class: 'fr-pad-foot fr-foot-end' },
            h('button', { type: 'button', class: 'k-btn secondary small', onclick: () => reset('[data-stage="island"] textarea') }, h('span', null, '再讲一个')),
            h('button', { type: 'button', class: 'k-btn secondary small fr-mob-only fr-short-only', 'data-focus-id': 'isl-detail', onclick: openIslandDetailSheet }, h('span', null, '改法与收下')),
            h('button', { type: 'button', class: 'k-btn primary fr-ml-auto', onclick: leave }, h('span', null, '回到法语页')),
          ),
        ];
      }
      wrap.replaceChildren(header, h('div', { class: 'fr-st-2col' }, topHero, card({ className: 'fr-st-panel', body })));
      fit(wrap);
      restoreFocus(focusSelector);
    }

    keyHandler = e => {
      if (!isAlive()) { unbindKeys(); return; }
      if (document.querySelector('dialog[open]')) return;
      if (e.target.closest?.('textarea, input')) return;
      if (e.key === 'Escape') { e.preventDefault(); leave(); }
    };
    new ResizeObserver(() => fit(wrap)).observe(wrap);
    addEventListener('keydown', keyHandler);
    paint();
    return wrap;
  }

  // =========================================================================
  // 练习台 4：开口卡片（A3 换一张排末尾、A4 又错了算一次、三档打分、快捷键、完成页）
  // =========================================================================
  function buildCardsStage() {
    const at = stage;
    // 这一轮的队伍只归页面管：打过分的卡接口当天不再返回，「又错了」靠这里排到队尾再来一次；重新取数只往后添没见过的
    const queue = [], round = [], seen = new Set();
    // 换掉一句，接口当天就补一句新的：接在队尾
    const topUp = () => today.cards.forEach(c => {
      if (seen.has(c.id)) return;
      seen.add(c.id);
      queue.push({ ...c });
      round.push({ id: c.id, front: c.front, fr: c.kind === 'f', g: null, due: '' });
    });
    topUp();
    let flipped = false;
    let listening = false;
    let said = '';
    let micErr = '';
    let shadow = null;
    let busy = false;

    const wrap = h('section', { class: 'fr-stage-shell', 'data-stage': 'cards', tabindex: -1, 'aria-label': '开口卡片练习台' });
    const leave = () => goHome('[data-focus-id="due-open"]');
    // 轮到队首这张：撤销或没换掉而放回来的，接着上次写到的地方
    const nextCard = () => {
      const k = queue[0]?.keep;
      if (k) queue[0].keep = null;
      listening = false;
      stopSound(); // 换了一张，朗读和录音也停，免得录着却看不见
      flipped = !!k?.flipped; said = k?.said || '';
      shadow = null; micErr = '';
    };
    function stopListen() { listening = false; stopMic(); }

    function gradeCard(gid, lbl, retry) { // retry：点「再试一次」时没记上的那条，号和日期照旧
      const c = queue[0];
      if (!c || busy) return;
      busy = true;
      stopMic();
      const rid = retry?.rid || ridFor('grade', c.id, d => d.gid === gid), day = retry?.day || isoToday();
      const job = send({
        kind: 'grade', rid, day, gid, card: c, here,
        async gone() {
          busy = false;
          queue.splice(queue.indexOf(c), 1);
          if (gid === 'again') queue.push({ ...c, again: true });
          const r = round.find(x => x.id === c.id);
          if (r && !r.g) r.g = gid; // 第一次的结果才算数，队尾再来的不改它
          if (r) r.due = gid === 'good' && !c.again && c.good ? `${c.good} 天后` : '明天';
          nextCard();
          showNotice(gid === 'again' ? '记下了，这轮最后再来一次' : `已记为「${lbl}」`);
          paint('[data-stage="cards"]');
          await reload();
        },
        back(why) {
          busy = false;
          lost.push({ kind: 'grade', rid, day, gid, card: c, why });
          at.owe();
        },
      });
      clearFault();
      return job;
    }
    const here = () => !left && isAlive() && stage === at;

    // 没交上的几张：别的卡记成了也不盖掉，补上或重新打过分、又拿走了才收起
    at.owe = () => {
      const list = lost.filter(d => d.card.id !== drop?.card.id && queue.some(c => c.id === d.card.id) && (d.kind === 'grade' || canSwap(d.card.id)));
      if (!list.length) return;
      const [d] = list, inHand = list.length === 1 && d.kind === 'grade' && flipped && queue[0].id === d.card.id;
      faultEl.show(inHand ? `「${GRADE_ZH[d.gid]}」没记上：${d.why}。这张先留在这儿` : lostText(list), () => retryLost(list));
    };
    async function retryLost(list) {
      if (busy) { at.owe(); return; }
      const find = d => queue.find(c => c.id === d.card.id);
      const swaps = list.filter(d => d.kind === 'swap' && find(d));
      swaps.forEach(d => send(ride({ kind: 'swap', card: find(d) })));
      if (swaps.length) repaint();
      for (const d of list.filter(x => x.kind === 'grade')) {
        const card = here() && !busy && find(d);
        if (!card) break;
        if (card !== queue[0]) { // 先把那张拿到手上再记，手上这张写的字存着
          queue[0].keep = { said, flipped };
          queue.unshift(...queue.splice(queue.indexOf(card), 1));
          nextCard();
          repaint();
        }
        await gradeCard(d.gid, GRADE_ZH[d.gid], d);
      }
      if (here()) clearFault();
    }

    // 换一张：只在页面里挪到队尾，不碰接口
    function laterCard() {
      if (busy || queue.length < 2) return;
      queue.push(queue.shift());
      nextCard();
      clearFault();
      showNotice('已排到本轮最后');
      paint('[data-focus-id="card-later"]');
    }

    // 不要这句了：今天新挑、还没练过的才换得掉，换掉就不再出。先拿走，过了撤销时间才交
    const canDrop = c => c.kind === 'x' && !c.again && canSwap(c.id);
    // 拿走一张，返回放回去的办法。at＝放在队里第几个；放队首时，手上这张写的字先存着
    function takeOut(card) {
      const spot = round.findIndex(x => x.id === card.id);
      const [mark] = round.splice(spot, 1);
      const head = queue[0] === card;
      if (head) card.keep = { said, flipped };
      queue.splice(queue.indexOf(card), 1);
      if (head) nextCard();
      return at => {
        if (!at && queue[0]) queue[0].keep = { said, flipped };
        queue.splice(at, 0, card);
        round.splice(spot, 0, mark);
        if (queue[0] === card) nextCard();
      };
    }
    // 从这个台上拿走一张；换没换掉、分记没记上，也由这个台接着说
    function ride(d) {
      const graded = d.kind === 'grade';
      return Object.assign(d, {
        putBack: takeOut(d.card),
        at,
        here,
        settle() { if (here() && !queue[0]) repaint(); },
        async gone(landed) {
          if (!graded) showNotice(landed ? '这句已经换掉或练过了' : '这句不再出了');
          await reload(graded ? undefined : '已换掉，列表没刷新');
          if (!here()) return;
          const had = queue.length;
          topUp();
          if (!had && queue.length) nextCard();
          repaint();
        },
        // 没成：手上这张动过就不抢，排它后面
        back(why) {
          d.putBack(busy || flipped || listening || said.trim() ? 1 : 0);
          repaint();
          if (!graded && !canSwap(d.card.id)) { faultEl.show(lostText([{ ...d, why }])); return; } // 已经换不了，再试没用
          lost.push({ ...d, why }); // 整条带过去：少了请求号和日期，「再试一次」就记两次
          at.owe();
        },
      });
    }
    function dropCard() {
      const card = queue[0];
      if (!card || busy) return;
      commitDrop(); // 上一张还在等撤销的，先交
      let sec = UNDO_SEC;
      const num = h('span', { class: 'fr-undo-sec', 'aria-hidden': 'true' }, String(sec));
      drop = ride({
        kind: 'swap',
        card,
        bar: h('div', { class: 'fr-undo' },
          h('span', { role: 'status' }, '已拿走'),
          h('button', {
            type: 'button',
            class: 'k-btn secondary small',
            'aria-label': '撤销，把刚才那句放回来',
            onclick: () => {
              const { putBack } = drop;
              clearInterval(drop.timer);
              drop = null;
              putBack(busy ? 1 : 0); // 手上这张正在记分，就排它后面
              clearFault();
              paint('[data-stage="cards"]');
            },
          }, h('span', null, '撤销'), num)),
      });
      drop.timer = setInterval(() => {
        sec -= 1;
        num.textContent = String(sec);
        if (sec <= 0) commitDrop();
      }, 1000);
      clearFault();
      paint('[data-stage="cards"]');
    }
    const repaint = () => quietPaint(wrap, paint, '[data-stage="cards"]');

    function speak() {
      if (!queue[0] || busy) return;
      // 跟读：头一下打开，之后就是开始和停
      if (flipped) {
        if (shadow && !shadow.diff) shadowListen(shadow, paintShadow);
        else startShadow('[data-focus-id="shadow-mic"]');
        return;
      }
      if (listening) { finishSpeak(); return; }
      listening = true;
      micErr = '';
      dictate({
        seed: said,
        onText(t) {
          said = t;
          const ta = wrap.querySelector('.fr-pad textarea');
          if (ta) { ta.value = t; ta.scrollTop = ta.scrollHeight; }
        },
        onFail(why) { listening = false; micErr = why; paint('[data-stage="cards"] textarea'); },
        onCut() {
          if (!listening) return;
          listening = false;
          queueMicrotask(() => { if (here()) repaint(); });
        },
      });
      if (listening) paint('[data-focus-id="card-mic"]');
    }
    // 说完了：有字就翻面，没听到就留在正面
    function finishSpeak() {
      stopListen();
      if (said.trim()) { flip(); return; }
      micErr = '没听到你说的，再说一次，或写在这里';
      paint('[data-focus-id="card-mic"]');
    }
    const paintShadow = () => paint('[data-stage="cards"]');
    function startShadow(focus = '[data-role="shadow-said"]') {
      stopSound();
      shadow = newShadow();
      paint(focus);
    }
    const flip = () => { stopListen(); micErr = ''; flipped = true; clearFault(); paint('[data-stage="cards"]'); };

    function paint(focusSelector = null) {
      const c = queue[0];
      wrap.setAttribute('data-phase', !c ? 'done' : flipped ? 'result' : listening ? 'active' : 'idle');
      const left = round.filter(r => !r.g).length;
      const redo = queue.filter(x => x.again).length;
      const leftTxt = `剩 ${queue.length} 张${redo ? `，其中再来 ${redo} 张` : ''}`;

      const header = h('header', { class: 'fr-st-head' },
        h('button', { type: 'button', class: 'k-btn secondary small', 'data-role': 'stage-back', onclick: leave }, fIcon('back'), h('span', null, '退出')),
        h('h2', null, '开口卡片'),
        drop && drop.bar,
        c ? h('span', { class: 'fr-st-ctr' }, `${leftTxt}，这轮共 ${round.length} 张`) : null,
      );

      // 台上空了，但还有一句没落定：先等，别说练完
      const waits = [drop, ...pending].filter(d => d && d.here === here);
      if (!c && waits.length) {
        wrap.setAttribute('data-phase', 'waiting');
        wrap.replaceChildren(header, card({
          className: 'fr-st-panel fr-st-wait',
          body: h('p', { class: 'fr-line-n', role: 'status' }, drop ? '拿走了。这几秒里还能撤销，过后给你换一句' : waits.some(d => d.kind === 'swap') ? '正在换这句' : '上一张的分正在记'),
        }));
        restoreFocus(focusSelector);
        return;
      }
      if (!c) {
        const n = g => round.filter(r => r.g === g).length;
        wrap.replaceChildren(header, finishPane({
          title: round.length ? '这轮开口卡片练完了' : '这轮没有卡片了',
          dial: stageDial({ marks: round.map(r => r.g || 'left'), num: round.length || today.done, unit: '张练完' }),
          rows: round.map(r => ({ text: r.front, fr: r.fr, mark: r.g, tag: GRADE_ZH[r.g], sub: r.due })),
          sum: round.length ? `会了 ${n('good')}，差一点 ${n('hard')}，又错了 ${n('again')}` : '',
          acts: [
            h('button', {
              type: 'button',
              class: 'k-btn primary',
              onclick: () => { stage = { type: 'speak' }; clearFault(); renderApp('[data-stage="speak"]'); },
            }, fIcon('mic'), h('span', null, '接着今日一说')),
            h('button', { type: 'button', class: 'k-btn secondary', onclick: leave }, h('span', null, '回到法语页')),
          ],
        }));
        restoreFocus(focusSelector);
        return;
      }

      const typeTag = (c.kind === 'f' ? '把这句改对' : '中 → 法 开口说') + (c.again ? '  又错了，再来一次' : c.new ? '  新' : '');
      const heroActs = h('div', { class: 'fr-hero-acts' },
        ...[
          ...memoBtns(`card-${c.id}`, sel => { if (here()) quietPaint(wrap, paint, sel); }, 'card-self', 'fr-hero-ghost'),
          queue.length > 1 && h('button', { type: 'button', class: 'k-btn fr-hero-ghost', 'data-focus-id': 'card-later', onclick: laterCard }, fIcon('swap'), h('span', null, '换一张')),
          !flipped && canDrop(c) && h('button', { type: 'button', class: 'k-btn fr-hero-quiet', 'data-focus-id': 'card-drop', onclick: dropCard }, fIcon('x'), h('span', null, '不要这句了')),
        ].filter(Boolean),
      );

      const topHero = card({
        solid: true,
        className: 'fr-st-hero',
        body: [
          h('div', { class: 'fr-st-htop' },
            h('span', { class: 'fr-st-packlbl' }, typeTag),
            h('span', { class: 'fr-st-packlbl fr-st-mobctr' }, leftTxt),
          ),
          h('div', { class: 'fr-hero-copy' },
            c.ctx && h('p', { class: 'fr-hero-ctx' }, c.ctx),
            c.kind === 'f'
              ? frEl('p', c.front, { class: 'fr-st-bigfr fr-faux-solid' })
              : h('p', { class: 'fr-st-bigfr' }, c.front),
          ),
          heroActs,
        ],
      });

      const ring = mic => stageDial({
        marks: [...round.filter(r => r.g).map(r => r.g), 'now', ...Array(Math.max(0, left - 1)).fill('left')].slice(0, Math.max(1, round.length)),
        num: queue.length,
        unit: '张待练',
        ...mic,
      });
      let panelCard;
      if (!flipped) {
        const ta = h('textarea', {
          class: 'fr-st-input',
          lang: 'fr',
          'aria-label': '你的法语答案',
          placeholder: c.kind === 'f' ? '说出改对的句子，或写在这里' : '用法语说出来，或写在这里',
          oninput: e => { said = e.target.value; if (listening) stopMic(); },
        });
        ta.value = said;
        panelCard = card({
          className: 'fr-st-panel',
          body: sayPad({
            dial: ring({ active: listening, onMic: speak, micLabel: listening ? '说完了' : said.trim() ? '接着说' : '开口说', focusId: 'card-mic' }),
            input: ta,
            extra: micErr && h('p', { class: 'fr-warn', role: 'status' }, micErr),
            foot: [
              h('button', { type: 'button', class: 'k-btn primary', onclick: listening ? finishSpeak : flip }, h('span', null, listening ? '说完了，看答案' : '翻面看答案')),
              h('span', { class: 'k-note fr-pc-only' }, '空格或回车翻面，V 开口说'),
            ],
          }),
        });
      } else {
        const diff = said.trim() ? compareFrench(said, c.back) : null;
        const suggested = diff ? (diff.verdict === 'great' ? 'good' : diff.verdict === 'close' ? 'hard' : 'again') : null;
        const extra = c.kind === 'x' && c.mots?.length
          ? c.mots.map(m => [m.zh, frEl('b', m.fr)])
          : [c.why && ['为什么', c.why], c.rule && ['对应规则', h('span', null, frEl('b', c.rule.fr), `  ${c.rule.zh}`)]].filter(Boolean);

        // 没写答案、也没有要点：圈和答案并排，跟正面同一个位置
        const bare = !diff && !shadow && !extra.length;
        const answer = h('div', { class: 'fr-cmp-col' },
          h('div', { class: 'fr-cmp-h' }, h('h3', null, '地道说法'),
            h('button', { type: 'button', class: 'k-btn secondary small', onclick: () => say(c.back, false) }, fIcon('spk'), h('span', null, '听')),
            h('button', { type: 'button', class: 'k-btn secondary small', onclick: () => say(c.back, true) }, fIcon('spk'), h('span', null, '慢速')),
            !shadow && h('button', { type: 'button', class: 'k-btn secondary small', 'data-focus-id': 'card-shadow', onclick: () => startShadow() }, fIcon('mic'), h('span', null, '跟读复述')),
          ),
          renderDiffLine(diff, c.back, 'fr-big'),
        );

        panelCard = card({
          className: 'fr-st-panel',
          body: [
            ...(bare ? [h('div', { class: 'fr-bare' }, ring(), answer)] : [
            h('div', { class: `fr-cmp ${diff || shadow ? '' : 'is-one'}` },
              (diff || shadow) && h('div', { class: 'fr-cmp-col' }, shadow
                ? shadowPane(shadow, c.back, paintShadow, () => startShadow())
                : [
                  h('div', { class: 'fr-cmp-h' }, h('h3', null, '你说的'), tag({ text: `匹配度 ${diff.score}%`, tone: diff.score >= 75 ? 'up' : 'accent' })),
                  saidLine(diff),
                ]),
              answer,
            ),
            h('div', { class: 'fr-card-low' },
              extra.length ? h('dl', { class: 'fr-facts' }, ...extra.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v)))) : null,
              h('div', { class: extra.length ? 'fr-pc-only' : null }, ring()),
            ),
            ]),
            faultEl,
            h('div', { class: 'fr-grade-3', role: 'group', 'aria-label': '记忆打分三档' },
              ...[
                ['again', '又错了', '这轮最后再来', '1'],
                ['hard', '差一点', '明天', '2'],
                ['good', '会了', c.again || !c.good ? '明天' : `${c.good} 天后`, '3'],
              ].map(([gid, lbl, sub, k]) => h('button', {
                type: 'button',
                'data-grade': gid,
                class: `fr-gbtn ${suggested === gid ? 'is-suggested' : ''}`,
                onclick: () => gradeCard(gid, lbl),
              },
                h('span', { class: 'fr-gkey fr-pc-only' }, k),
                h('b', null, lbl),
                h('small', null, suggested === gid ? `建议  ${sub}` : sub),
              )),
            ),
          ],
        });
      }
      wrap.replaceChildren(header, h('div', { class: 'fr-st-2col' }, topHero, panelCard));
      restoreFocus(focusSelector);
    }

    keyHandler = e => {
      if (!isAlive()) { unbindKeys(); return; }
      if (document.querySelector('dialog[open]')) return;
      if (e.target.closest?.('textarea, input')) return;
      if (e.key === 'Escape') { e.preventDefault(); leave(); return; }
      if (!queue.length || e.ctrlKey || e.metaKey || e.altKey) return; // 浏览器自己的快捷键不抢
      if (e.key.toLowerCase() === 'v') { e.preventDefault(); if (!e.repeat) speak(); return; } // V 在按钮上本来没有别的用处：点过「听」以后照样能开口
      if (flipped && ['1', '2', '3'].includes(e.key)) {
        e.preventDefault();
        const gid = ['again', 'hard', 'good'][e.key - 1];
        gradeCard(gid, GRADE_ZH[gid]);
        return;
      }
      if (onControl(e)) return;
      if (!flipped && [' ', 'Enter'].includes(e.key)) { e.preventDefault(); if (listening) finishSpeak(); else flip(); }
    };
    addEventListener('keydown', keyHandler);
    // 上次离开时交的还没回音：那张先不上台，免得又拿一次
    pending.forEach(d => {
      const card = d.kind !== 'react' && queue.find(c => c.id === d.card.id);
      if (card) ride(Object.assign(d, { card }));
    });
    at.owe();
    paint();
    return wrap;
  }

  // =========================================================================
  // 练习台 5：今日一说（本周重点、计时、词数、Ctrl+Enter、纠正中/失败重试、每条听、跟读复述、查看原文、已记进纠错本）
  // =========================================================================
  function buildSpeakStage() {
    let showZh = false;
    let recording = false;
    let correcting = false;
    let emptyWarn = '';
    let text = '';
    let result = null;
    let shadow = null;
    let elapsedSec = 0;
    let speakClockId = 0;
    let dial = null;

    const wrap = h('section', { class: 'fr-stage-shell', 'data-stage': 'speak', tabindex: -1, 'aria-label': '今日一说练习台' });
    const leave = () => goHome('.k-top-a button');
    const fmtClock = sec => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

    function startClock() {
      clearManagedInterval(speakClockId);
      const t0 = Date.now() - elapsedSec * 1000;
      speakClockId = setManagedInterval(() => {
        elapsedSec = Math.max(1, Math.floor((Date.now() - t0) / 1000));
        const clk = wrap.querySelector('.fr-speak-clock');
        if (clk) clk.textContent = fmtClock(elapsedSec);
        dial?.update(60 - elapsedSec);
      }, 500);
    }
    function stopRec() {
      recording = false;
      clearManagedInterval(speakClockId);
      stopMic();
    }
    function reset() {
      stopRec();
      clearFault();
      result = null; text = ''; shadow = null; elapsedSec = 0; emptyWarn = '';
      paint('[data-stage="speak"] textarea');
    }
    function toggleRec() {
      if (correcting) return;
      if (recording) { stopRec(); paint('[data-focus-id="speak-rec"]'); return; }
      recording = true;
      emptyWarn = '';
      dictate({
        seed: text,
        onText(t) {
          text = t;
          const ta = wrap.querySelector('.fr-pad textarea');
          if (ta) { ta.value = t; ta.scrollTop = ta.scrollHeight; }
          const wc = wrap.querySelector('.fr-speak-wc');
          if (wc) wc.textContent = `${countWords(t)} 词`;
        },
        onFail(why) {
          stopRec();
          emptyWarn = why;
          paint('[data-stage="speak"] textarea');
        },
        onCut() {
          if (!recording) return;
          stopRec();
          const at = stage;
          queueMicrotask(() => { if (stage === at && isAlive()) quietPaint(wrap, paint, '[data-stage="speak"]'); });
        },
      });
      if (!recording) return;
      elapsedSec = Math.max(1, elapsedSec);
      startClock();
      paint('[data-focus-id="speak-rec"]');
    }

    async function submitSpeak() {
      const clean = text.trim();
      if (!clean) {
        emptyWarn = '先说一句或打一句';
        paint('[data-stage="speak"] textarea');
        return;
      }
      if (correcting) return;
      stopRec();
      emptyWarn = '';
      correcting = true;
      paint('[data-stage="speak"]');
      const res = await submit(
        () => api.postSpeak({ text: clean, round: 2, first: null }),
        why => faultEl.show(`没纠正上：${why}。你说的还在`, submitSpeak),
      );
      correcting = false;
      if (!isAlive()) return;
      if (res) { result = res; text = clean; }
      paint(res ? '[data-stage="speak"]' : null);
      if (res) await reload();
    }

    const startShadow = () => { stopSound(); shadow = newShadow(); paint('[data-role="shadow-said"]'); };
    const focusChips = () => h('div', { class: 'fr-hint-chips' }, ...today.focus.map(f => h('span', { class: 'fr-hchip' }, frEl('b', f.fr), h('span', null, f.zh))));
    // 手机放不下时台上收掉的（夸的那句、听题）这里都有
    const openSpeakMoreSheet = () => openSheet({
      title: '题目、改法和本周重点',
      returnFocusSelector: '[data-focus-id="speak-more"]',
      body: h('div', { class: 'pg-french fr-pick-list fr-detail-sheet' },
        h('p', { class: 'fr-recap-ok' }, result.bravo),
        lineSec('题目', [lineRow(today.scene.fr, today.scene.zh, [hearBtn(today.scene.fr), hearBtn(today.scene.fr, true)])]),
        lineSec('改在哪', fauteRows(result.fautes, 'speak-faute')),
        lineSec('本周重点', today.focus.map(f => lineRow(f.fr, f.zh, []))),
      ),
    });

    function paint(focusSelector = null) {
      wrap.setAttribute('data-phase', result ? 'result' : recording ? 'active' : 'idle');
      wrap.setAttribute('aria-busy', String(correcting));
      const header = h('header', { class: 'fr-st-head' },
        h('button', { type: 'button', class: 'k-btn secondary small', 'data-role': 'stage-back', onclick: leave }, fIcon('back'), h('span', null, '退出')),
        h('h2', null, '今日一说'),
        elapsedSec > 0 && !result ? h('span', { class: 'k-tag accent fr-speak-clock' }, fmtClock(elapsedSec)) : null,
        result ? h('button', { type: 'button', class: 'k-btn secondary small fr-mob-only fr-short-only fr-ml-auto', 'data-focus-id': 'speak-more', onclick: openSpeakMoreSheet }, fIcon('more'), h('span', null, '更多')) : null,
      );

      const topHero = card({
        solid: true,
        className: 'fr-st-hero',
        body: [
          h('div', { class: 'fr-hero-copy' },
            frEl('p', `« ${today.scene.fr} »`, { class: 'fr-st-bigfr' }),
            showZh ? h('p', { class: 'fr-hero-zh' }, today.scene.zh) : null,
          ),
          today.focus.length ? h('div', { class: `fr-hero-focus ${result ? 'fr-pc-only' : ''}` }, h('span', { class: 'fr-st-hlbl' }, '本周重点'), focusChips()) : null,
          h('div', { class: 'fr-hero-acts' },
            h('button', { type: 'button', class: 'k-btn fr-hero-go', 'data-focus-id': 'speak-hear', onclick: () => say(today.scene.fr, false) }, fIcon('spk'), h('span', null, '听题')),
            h('button', { type: 'button', class: 'k-btn fr-hero-ghost', 'data-focus-id': 'speak-slow', onclick: () => say(today.scene.fr, true) }, fIcon('spk'), h('span', null, '慢速读')),
            h('button', { type: 'button', class: 'k-btn fr-hero-ghost', 'data-focus-id': 'speak-zh', onclick: () => { showZh = !showZh; paint('[data-focus-id="speak-zh"]'); } }, h('span', null, showZh ? '收起中文' : '看中文')),
          ),
        ].filter(Boolean),
      });

      let body;
      if (!result) {
        const wc = h('span', { class: 'fr-speak-wc fr-ml-auto fr-pad-mark' }, `${countWords(text)} 词`);
        const warnEl = h('p', { class: 'fr-warn', role: 'alert', hidden: !emptyWarn }, emptyWarn);
        const ta = h('textarea', {
          class: 'fr-st-input',
          lang: 'fr',
          'aria-label': '你说的这一段',
          maxlength: 6000,
          placeholder: hasKeys() ? '顺着题目说一段，或写在这里，Ctrl+Enter 纠正' : '顺着题目说一段，或写在这里',
          oninput: e => {
            text = e.target.value;
            if (recording) stopMic();
            wc.textContent = `${countWords(text)} 词`;
            if (emptyWarn && text.trim()) { emptyWarn = ''; warnEl.hidden = true; }
          },
          onkeydown: e => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); submitSpeak(); }
          },
        });
        ta.value = text;
        dial = stageDial({ total: 60, left: 60 - elapsedSec, num: 60, unit: '秒', active: recording, onMic: toggleRec, micLabel: recording ? '停止说话' : '开始说', focusId: 'speak-mic' });
        body = sayPad({
          dial,
          input: ta,
          extra: warnEl,
          foot: [
            h('button', { type: 'button', class: 'k-btn primary', disabled: correcting, onclick: submitSpeak }, h('span', null, correcting ? '纠正中' : '立刻纠正')),
            h('button', { type: 'button', class: 'k-btn secondary', 'data-focus-id': 'speak-rec', disabled: correcting, onclick: toggleRec }, fIcon('mic'), h('span', null, recording ? '停止说话' : '开始说')),
            text && !correcting ? h('button', { type: 'button', class: 'k-btn secondary', onclick: reset }, fIcon('redo'), h('span', null, '重录')) : null,
            wc,
          ],
        });
      } else {
        body = [
          h('p', { class: 'fr-recap-ok' }, result.bravo),
          h('div', { class: 'fr-cmp' },
            h('div', { class: 'fr-cmp-col' }, shadow
              ? shadowPane(shadow, result.naturel, () => paint('[data-stage="speak"]'), startShadow)
              : [h('div', { class: 'fr-cmp-h' }, h('h3', null, '你说的'), result.logged && tag({ text: '已记进纠错本', tone: 'up' })), markedSaid(text, result.fautes)]),
            h('div', { class: 'fr-cmp-col' },
              h('div', { class: 'fr-cmp-h' }, h('h3', null, '地道说法'), hearBtn(result.naturel, false, '听示范'), hearBtn(result.naturel, true),
                !shadow && h('button', { type: 'button', class: 'k-btn secondary small', 'data-focus-id': 'speak-shadow', onclick: startShadow }, fIcon('mic'), h('span', null, '跟读复述'))),
              renderDiffLine(shadow?.diff, result.naturel, 'fr-big'),
            ),
          ),
          h('div', { class: 'fr-grow fr-said-fix' }, lineSec('改在哪', fauteRows(result.fautes, 'speak-faute'))),
          faultEl,
          h('div', { class: 'fr-pad-foot fr-foot-end' },
            h('button', { type: 'button', class: 'k-btn secondary small', onclick: reset }, h('span', null, '再说一段')),
            h('button', { type: 'button', class: 'k-btn primary fr-ml-auto', onclick: leave }, h('span', null, '完成并返回')),
          ),
        ];
      }
      wrap.replaceChildren(header, h('div', { class: 'fr-st-2col' }, topHero, card({ className: 'fr-st-panel', body })));
      fit(wrap);
      restoreFocus(focusSelector);
    }

    keyHandler = e => {
      if (!isAlive()) { unbindKeys(); return; }
      if (document.querySelector('dialog[open]')) return;
      if (e.target.closest?.('textarea, input')) return;
      if (e.key === 'Escape') { e.preventDefault(); leave(); }
    };
    new ResizeObserver(() => fit(wrap)).observe(wrap);
    addEventListener('keydown', keyHandler);
    paint();
    return wrap;
  }

  renderApp();
  await refreshData();
  if (!isAlive()) return;
  every(freshen, 30000); // 第一次读完才登记
  if (!stage) renderApp();
  (async () => {
    if (pending.length) {
      await sending; // 上次离开时才交的
      if (left || stage) return;
      await reload('列表没刷新，先看着上次的');
      if (left || stage) return;
      repaintHome();
    }
    showLost();
  })();
}
