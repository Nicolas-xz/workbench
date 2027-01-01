import { el, getJson, postJson, fetchTo, pad2 } from '../ui.js';
import { parseSteps } from '../steps.js';
import { card } from '../practice-card.js';
import { createFrenchRecognizer } from '../french-voice.js';
import { flowSteps } from '../flowsteps.js';
import { noCode } from '../golinks.js';

// #/lesson?id=w2d3：一课 = 讲给十岁的你 → 流程图 → AI 替你做了什么 / 常在哪跑偏 / 你要做的判断 → 有空再看视频 → 点选过关
// 「跟着 Claude 搭工作台」的课多一块「跟着做」：必看视频在上，动手步骤在下，换掉「有空再看视频」
// 错的题排到最后再答一次；全对才过关，过关时服务器先记学习记录再标进度
const MERMAID = 'https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.esm.min.mjs';
let mermaid = null, seq = 0;

// 课里的图大多是「几步动作 + 判断 + 回到第几步」：画成和右栏一样的编号步骤线；读不懂的（数据流、判断套判断）才交给 Mermaid
function stepLine(steps) {
  const ol = el('ol', null, { className: 'fl' + (steps.some(s => s.par) ? ' lanes' : '') });
  steps.forEach((s, i) => {
    const li = el('li', null, { className: 'fl-s' + (s.q ? ' q' : '') + (s.goal ? ' goal' : '') + (s.par ? ' par' : '') });
    if (s.par) {
      const row = el('ul', null, { className: 'fl-par' + (s.par.length > 3 ? ' many' : '') });
      row.style.setProperty('--n', s.par.length);
      for (const lane of s.par) {
        const c = el('li');
        c.append(...lane.map(t => el('p', t)));
        row.append(c);
      }
      li.append(row);
      ol.append(li);
      return;
    }
    const c = el('div', null, { className: 'fl-c' });
    c.append(el('i', String(i + 1), { ariaHidden: 'true' }), el('p', s.q && !/[？?]$/.test(s.text) ? s.text + '？' : s.text));
    const jump = to => el('em', to <= i + 1 ? `↩ 回到第 ${to} 步` : `↪ 接第 ${to} 步`);
    if (s.branches) {
      const ul = el('ul', null, { className: 'fl-br' });
      for (const b of s.branches) {
        const r = el('li', null, { className: b.main ? 'main' : '' });
        if (b.label) r.append(el('b', b.label));
        r.append(el('span', b.main ? '往下走 ↓' : b.texts.join(' → ')));
        if (b.to) r.append(jump(b.to));
        ul.append(r);
      }
      c.append(ul);
    }
    if (s.back) c.append(jump(s.back));
    li.append(c); ol.append(li);
  });
  return ol;
}

export async function drawFlow(box, src) {
  const steps = flowSteps(src);
  if (steps) { box.classList.add('fl-on'); box.replaceChildren(stepLine(steps)); return; }
  try {
    mermaid ??= import(MERMAID).then(m => {
      m.default.initialize({
        startOnLoad: false, securityLevel: 'strict', theme: 'base', fontFamily: getComputedStyle(document.body).fontFamily,
        flowchart: { curve: 'linear', padding: 14, nodeSpacing: 32, rankSpacing: 36 },
        themeVariables: { background: '#F4F4F6', primaryColor: '#FFFFFF', primaryTextColor: '#0A0A0A', primaryBorderColor: '#E2E2E8', lineColor: '#A3A7B3', edgeLabelBackground: '#F4F4F6', fontSize: '14px' },
      });
      return m.default;
    });
    const { svg } = await (await mermaid).render('ls-flow-' + ++seq, src);
    box.innerHTML = svg;
  } catch {
    mermaid = null;
    box.replaceChildren(el('p', '流程图没画出来（可能没联网），先看文字版：', { className: 'ls-muted' }), el('pre', src, { className: 'ls-src' }));
  }
}

// 安全渲染行内 **加粗** 和 `代码`（纯 DOM 节点，不用 innerHTML）
function rich(text) {
  const frag = document.createDocumentFragment(), str = String(text || ''), re = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let last = 0, m;
  while ((m = re.exec(str))) {
    if (m.index > last) frag.append(str.slice(last, m.index));
    const tok = m[0];
    frag.append(tok[0] === '`' ? el('code', tok.slice(1, -1), { className: 'ls-ic' }) : el('strong', tok.slice(2, -2)));
    last = m.index + tok.length;
  }
  if (last < str.length) frag.append(str.slice(last));
  return frag;
}
const richEl = (tag, text, attrs) => { const n = el(tag, null, attrs); n.append(rich(text)); return n; };
const wrap = (cls, ...kids) => { const d = el('div', null, { className: cls }); d.append(...kids); return d; };
const sec = (title, ...kids) => { const s = el('section', null, { className: 'ls-sec' }); s.append(el('h3', title), ...kids); return s; };
const paras = t => t.split(/\n\s*\n/).map(p => richEl('p', p.trim()));
const list = (items, cls) => { const u = el('ul', null, { className: cls }); u.append(...items.map(x => richEl('li', x))); return u; };
const steps = t => parseSteps(t).map(b => {
  if (b.type === 'p') return richEl('p', b.text);
  const o = el(b.type);
  if (b.start > 1) o.start = b.start;
  o.append(...b.items.map(x => richEl('li', x)));
  return o;
});
const startText = v => (v?.start ? `从 ${Math.floor(v.start / 60)}:${pad2(v.start % 60)} 起` : '');
const ytEmbed = (v, autoplay) => el('iframe', null, {
  src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.yt)}?start=${v.start || 0}&rel=0${autoplay ? '&autoplay=1' : ''}`,
  title: v.title || (autoplay ? '教学视频' : '视频片段'),
  allow: (autoplay ? 'autoplay; ' : '') + 'encrypted-media; picture-in-picture; fullscreen',
  referrerPolicy: 'strict-origin-when-cross-origin',
  className: 'ls-video',
});
const fold = (label, node) => { const d = el('details', null, { className: 'ls-fold' }); d.append(el('summary', label), node); return d; };

// 图文讲解页（图解/<课号>.html）放在沙箱 iframe 里，高度由它自己报（发的那头在 lesson-page.js）。
function pageFrame(id, onFail) {
  const f = document.createElement('iframe');
  f.className = 'ls-page';
  f.title = '图文讲解';
  f.setAttribute('sandbox', 'allow-scripts');
  f.setAttribute('scrolling', 'no');
  f.src = `/api/lesson/${encodeURIComponent(id)}/page`;
  const onMsg = e => {
    const h = e.data?.lessonHeight;
    if (e.source !== f.contentWindow || !Number.isFinite(h) || h < 40 || h > 30000) return;
    clearTimeout(late);
    f.style.height = h + 'px';
  };
  const stop = () => { clearTimeout(late); removeEventListener('message', onMsg); };
  const late = setTimeout(() => { stop(); onFail(); }, 3000);
  addEventListener('message', onMsg);
  addEventListener('hashchange', stop, { once: true });
  return f;
}

export async function render(root, alive, q) {
  if (!document.querySelector('link[href="/lesson.css"]')) document.head.append(el('link', null, { rel: 'stylesheet', href: '/lesson.css' }));
  const box = el('div', null, { className: 'ls ls-lesson' });
  root.append(box);
  const id = q.get('id') || '';
  let l;
  try {
    const r = await fetchTo('/api/lesson/' + encodeURIComponent(id), { ms: 30000 });
    l = await r.json();
    if (!r.ok) throw new Error(l.detail || r.status);
  } catch (e) {
    if (alive()) box.replaceChildren(wrap('ls-col', el('p', e.message, { className: 'ls-err' }), el('a', '← 学习', { href: '#/learn', className: 'ls-btn' })));
    return;
  }
  if (!alive()) return;

  const col = el('div', null, { className: 'ls-col' }), head = el('header', null, { className: 'ls-head' });
  const upgraded = !!(l.predict || l.feynman), videoFirst = !!(upgraded && l.video && !l.follow);
  head.append(el('span', (l.week ? `第 ${l.week} 周` : (l.topic || '工作台实战')) + (l.done ? ' · 已过关' : ''), { className: 'ls-tag' + (l.done ? ' done' : '') }), el('h2', l.title));
  const flow = el('div', null, { className: 'ls-flow' });
  const judge = sec('你要做的判断', list(l.judge, 'ls-judge'));
  judge.classList.add('key');
  const bodyWrap = el('div', null, { className: 'ls-body' + (l.predict && !l.done && !videoFirst ? ' gated' : '') });
  const kid = sec(upgraded ? '② 看完速查 · 核心机制与真实边界' : '讲给十岁的你', ...(upgraded ? steps(l.kid) : paras(l.kid)));
  const flowSec = sec('流程图', flow);
  const drift = sec('AI 常在哪跑偏', list(l.drifts, 'ls-drift'));
  drift.classList.add('warn');

  let paged = null, flowFold = null;
  if (l.page) {
    flowFold = fold('展开看流程图', flowSec);
    paged = sec(upgraded ? '② 图文讲解' : '图文讲解', pageFrame(id, () => {
      paged.replaceWith(wrap('ls-pair ls-pair-flow', kid, flowSec));
      if (upgraded) toc.set(1, '速查复盘', kid);
      else { toc.set(0, '讲解', kid); toc.set(1, '流程图', flowSec); }
    }), fold('展开看文字版', kid), flowFold);
  }
  bodyWrap.append(paged || wrap('ls-pair ls-pair-flow', kid, flowSec), wrap('ls-trio', sec('AI 替你做了什么', ...paras(l.ai_does)), drift, judge));
  const extra = l.follow ? follow(l) : l.video && !videoFirst ? video(l.video) : null;
  if (extra) bodyWrap.append(extra);
  const qz = quiz(l, { title: upgraded ? '③ 高仿真诊断题 · 闭卷检验' : '过关题' });
  bodyWrap.append(l.feynman ? wrap('ls-pair ls-pair-test', qz, feynmanCard(l)) : qz);
  const end = upgraded ? finale(l) : null;
  if (end) bodyWrap.append(end);

  col.append(head);
  const hero = videoFirst ? videoHero(l.video) : null;
  const pre = l.predict ? predictCard(l.predict, () => bodyWrap.classList.remove('gated'), l.done || videoFirst, videoFirst) : null;
  if (hero && pre) col.append(wrap('ls-intro', hero, pre));
  else if (hero || pre) col.append(hero || pre);
  col.append(bodyWrap);

  const stages = upgraded
    ? [[videoFirst ? '看视频' : '先猜后看', videoFirst && l.video.start ? startText(l.video) : '带着问题进来', hero || pre || (paged ? head : kid)],
      [paged ? '图文讲解' : '速查复盘', '机制 · 流程图 · 判断', paged || kid],
      ['诊断 + 费曼', `${l.quiz.length} 道题${l.feynman ? ` · ${l.feynman.rubric.length} 个判定点` : ''}`, qz],
      ['实战 & 复习', 'D+1 到 D+30 自动回测', end]]
    : [[paged ? '图文讲解' : '讲解', '讲给十岁的你', paged || kid], ['流程图', '', flowFold || flowSec], ['你要做的判断', '', judge],
      ...(extra ? [[l.follow ? '跟着做' : '视频', l.follow ? '' : '有空再看', extra]] : []), ['过关题', `${l.quiz.length} 道`, qz]];
  const toc = outline(stages, l.done);
  head.append(toc.bar);
  box.replaceChildren(col, toc.side);
  box.addEventListener('ls-pass', () => {
    toc.done();
    if (end) { end.classList.add('on'); end.querySelector('.ls-sr-tag').textContent = '已排进回测队列'; }
  });

  labs(l, upgraded).then(x => {
    if (!x || !alive()) return;
    if (end) end.querySelector('.ls-lab-slot').append(...x);
    else { bodyWrap.append(x); toc.add('动手练', '可选', x); }
  });
  drawFlow(flow, l.flow);
}

// 本课流程：同一份数据画两处（窄屏标题下一行胶囊、宽屏右栏竖排），CSS 按宽度只露一处
function outline(stages, done) {
  const bar = el('nav', null, { className: 'ls-loop', ariaLabel: '本课流程' }), side = el('aside', null, { className: 'ls-side', ariaLabel: '本课流程' });
  const ol = el('ol', null, { className: 'ls-steps' });
  side.append(el('p', '本课流程', { className: 'ls-side-hd' }), ol);
  const items = [], reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const add = (t, sub, node) => {
    const n = items.length + 1, it = { node };
    const go = () => { pin = n - 1; settle(); if (it.node.tagName === 'DETAILS') it.node.open = true; spy(); it.node.scrollIntoView({ behavior: reduce.matches ? 'auto' : 'smooth', block: 'start' }); };
    const a = el('button', null, { type: 'button', className: 'ls-loop-step' + (done ? ' done' : '') });
    a.append(el('i', String(n)), el('span', t));
    const b = el('button', null, { type: 'button', className: 'ls-step' + (done ? ' done' : '') });
    b.append(el('i', String(n)), el('b', t), ...(sub ? [el('small', sub)] : []));
    a.onclick = b.onclick = go;
    bar.append(a);
    const li = el('li');
    li.append(b);
    ol.append(li);
    items.push(Object.assign(it, { btns: [a, b] }));
  };
  for (const [t, sub, node] of stages) if (node) add(t, sub, node);
  let raf = 0, pin = -1, still = 0;
  const spy = () => {
    raf = 0;
    if (!side.isConnected) { for (const t of UNPIN) removeEventListener(t, unpin); return removeEventListener('scroll', onScroll, true); }
    const y = innerHeight * 0.35, tops = items.map(it => it.node.getBoundingClientRect().top);
    let cur = 0;
    tops.forEach((t, i) => { if (t < y && !(i && Math.abs(t - tops[i - 1]) < 4)) cur = i; });
    if (items.length && items.at(-1).node.getBoundingClientRect().bottom <= innerHeight + 2) cur = items.length - 1;
    if (pin >= 0) cur = pin;
    items.forEach((it, i) => it.btns.forEach(x => (i === cur ? x.setAttribute('aria-current', 'step') : x.removeAttribute('aria-current'))));
  };
  const settle = () => { clearTimeout(still); still = setTimeout(() => { still = 0; }, 200); };
  const onScroll = () => { if (still) settle(); else pin = -1; raf ||= requestAnimationFrame(spy); };
  addEventListener('scroll', onScroll, { passive: true, capture: true });
  const UNPIN = ['wheel', 'touchstart', 'keydown'], unpin = () => { pin = -1; };
  for (const t of UNPIN) addEventListener(t, unpin, { passive: true });
  requestAnimationFrame(spy);
  const set = (i, t, node) => { items[i].node = node; items[i].btns.forEach(x => { x.querySelector('span, b').textContent = t; }); };
  return { bar, side, add, set, done: () => items.forEach(it => it.btns.forEach(x => x.classList.add('done'))) };
}

function videoHero(v) {
  const s = sec('① 先看权威教学视频');
  s.classList.add('ls-vidhero');
  const from = startText(v), slot = el('div', null, { className: 'ls-vh-slot' });
  const playBtn = el('button', null, { type: 'button', className: 'ls-vh-thumb', ariaLabel: `页内播放${from ? `（${from}）` : ''}` });
  const img = el('img', null, { src: `https://i.ytimg.com/vi/${encodeURIComponent(v.yt)}/hqdefault.jpg`, alt: '', decoding: 'async' });
  img.onerror = () => img.remove();
  playBtn.append(img, el('span', null, { className: 'ls-vh-play' }), el('span', `页内播放${from ? ' · ' + from : ''}`, { className: 'ls-vh-chip' }));
  playBtn.onclick = () => slot.replaceChildren(ytEmbed(v, true));
  slot.append(playBtn);
  const ytUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(v.yt)}${v.start ? `&t=${v.start}s` : ''}`;
  const acts = wrap('ls-vh-acts', ...(v.ch ? [el('span', v.ch, { className: 'ls-vh-ch' })] : []),
    el('a', '↗ 去 YouTube 全屏/倍速看', { href: ytUrl, target: '_blank', rel: 'noopener noreferrer', className: 'ls-btn' }));
  s.append(slot, ...(v.title ? [el('p', v.title, { className: 'ls-vh-title' })] : []), ...(v.seg ? [el('p', v.seg, { className: 'ls-vh-seg' })] : []), acts);
  return s;
}

function finale(l) {
  const s = sec('④ 实战 & 复习');
  s.classList.add('ls-finale');
  if (l.done) s.classList.add('on');
  const track = el('ol', null, { className: 'ls-sr-track' });
  track.append(...['D+1', 'D+3', 'D+7', 'D+14', 'D+30'].map(d => el('li', d)));
  const plan = wrap('ls-srplan', wrap('ls-sr-top', el('h4', '间隔复习'), el('span', l.done ? '已排进回测队列' : '过关后自动排进', { className: 'ls-sr-tag' })),
    track, el('p', '答错的诊断题和本课的费曼考点，会按这 5 个间隔进每天 10 分钟的跨章混考，不用自己做闪卡。', { className: 'ls-sr-desc' }),
    el('a', '打开今日回测 →', { href: '#/learn', className: 'ls-btn' }));
  s.append(el('div', null, { className: 'ls-lab-slot' }), plan);
  return s;
}

function shuffled(n) {
  const a = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// 预测题与过关题共用：随机排序选项、选完锁定并标对错
function mcqOpts(choices, answerIdx, onPick) {
  const opts = el('div', null, { className: 'ls-opts' });
  shuffled(choices.length).forEach(k => {
    const b = el('button', choices[k], { type: 'button', className: 'ls-opt' });
    b.dataset.k = k;
    b.onclick = () => {
      opts.querySelectorAll('button').forEach(x => { x.disabled = true; });
      const ok = k === answerIdx;
      b.classList.add(ok ? 'ok' : 'bad');
      if (!ok) opts.querySelector(`[data-k="${answerIdx}"]`).classList.add('ok');
      onPick(ok, k);
    };
    opts.append(b);
  });
  return opts;
}

function predictCard(p, unlock, alreadyDone, videoFirst = false) {
  const s = sec(videoFirst ? '带着这个问题看视频 · 先猜后验' : '破冰预测 · 先猜再看原理');
  s.classList.add('ls-predict');
  const after = el('div', null, { className: 'ls-after' });
  const skip = alreadyDone ? null : el('button', '跳过预测，直接看正文', { type: 'button', className: 'ls-skip' });
  if (skip) skip.onclick = () => { unlock(); skip.remove(); };
  const opts = mcqOpts(p.c, p.a, ok => {
    after.replaceChildren(richEl('p', (ok ? '猜中了。' : '反直觉吧？') + p.e, { className: ok ? 'ls-ok' : 'ls-bad' }));
    skip?.remove(); unlock();
  });
  s.append(...qtext(p.q), opts, after, ...(skip ? [skip] : []));
  return s;
}

function renderTeachList(items, heading, gapLabel = '差在哪') {
  if (!items?.length) return null;
  const box = wrap('ls-fey-teach', el('div', heading, { className: 'ls-fey-teach-hd' }));
  items.forEach(t => {
    const c = el('div', null, { className: 'ls-ft-item' });
    if (t.point) c.append(el('h4', t.point, { className: 'ls-ft-pt' }));
    for (const [cls, lbl, txt] of [['gap', gapLabel, t.gap], ['logic', '底层逻辑', t.logic], ['ex', '举个例子', t.example]]) {
      if (txt) c.append(wrap('ls-ft-row ' + cls, el('span', lbl, { className: 'ls-ft-lbl ' + cls }), richEl('span', txt, { className: 'ls-ft-txt' })));
    }
    box.append(c);
  });
  return box;
}

const MIC_ERR = {
  'not-allowed': '麦克风被拦了：请用 Edge 打开 http://127.0.0.1:8790，点地址栏左侧图标允许麦克风后刷新。',
  'service-not-allowed': '当前浏览器不支持语音识别，请换 Edge 打开 http://127.0.0.1:8790。',
  'network': '语音识别需要联网，Edge 最稳。',
  'audio-capture': '没检测到麦克风，检查耳机/麦克风和 Windows 隐私设置。',
};

function feynmanCard(l) {
  const f = l.feynman, s = sec('费曼反诘 · 用自己的话讲清'); s.classList.add('ls-feynman');
  const qEl = wrap('ls-fey-q', ...qtext(f.q));
  const hint = el('p', `核心判定点：${f.rubric.length} 条 · 不堆术语，讲清因果与工程边界（Ctrl+Enter 提交）`, { className: 'ls-muted' });
  const roundBanner = el('div', null, { className: 'ls-fey-round' });
  const ta = el('textarea', '', { className: 'ls-fey-ta', rows: 4, placeholder: '用 3–5 句自己的话作答，试着向挑刺的面试官解释清楚…' });
  const btn = el('button', '交给 AI 面试官评审', { type: 'button', className: 'ls-btn primary' });
  const explainBtn = el('button', '💡 没看懂，直接讲透底层逻辑', { type: 'button', className: 'ls-btn ls-explain' });
  const fb = el('div', null, { className: 'ls-fey-fb' }), refBox = el('details', null, { className: 'ls-ref' });
  refBox.append(el('summary', '查看参考高分要点'), ...paras(f.ref));
  const history = [];
  let inputMode = 'review', busy = false, rec = null;
  const stopMic = () => rec?.stop();

  const syncModeUI = () => {
    if (!history.length) {
      inputMode = 'review';
      roundBanner.replaceChildren();
      ta.placeholder = '用 3–5 句自己的话作答，试着向挑刺的面试官解释清楚…';
      btn.textContent = '交给 AI 面试官评审';
      return;
    }
    const last = history.at(-1), hitCount = (last.hits || []).length;
    const msg = last.passed ? '本关已通过 ✓ 想打磨完整口述稿可点「改为整篇重写」，或点「清空重练」重新盲答'
      : inputMode === 'rewrite'
        ? `整篇重写模式 · 本轮只评审下面这版完整回答，忽略前 ${history.length} 轮旧错`
        : `第 ${history.length + 1} 轮补充 · 已答对的 ${hitCount} 条自动保留，下面只需补齐/修正漏点（有修改以最新为准）`;
    const toggleBtn = el('button', inputMode === 'rewrite' ? '切回只写补充' : '改为整篇重写', { type: 'button', className: 'ls-fey-link' });
    toggleBtn.onclick = () => {
      if (busy) return;
      if (inputMode === 'rewrite') inputMode = 'supplement';
      else { inputMode = 'rewrite'; if (!ta.value.trim()) ta.value = history.map(h => h.answer).filter(Boolean).join('\n'); }
      syncModeUI(); ta.focus();
    };
    const resetBtn = el('button', '清空重练', { type: 'button', className: 'ls-fey-link' });
    resetBtn.onclick = () => {
      if (busy) return;
      stopMic();
      history.length = 0;
      inputMode = 'review';
      ta.value = '';
      fb.replaceChildren();
      syncModeUI();
      ta.focus();
    };
    const acts = el('span', null, { className: 'ls-fey-racts' }); acts.append(toggleBtn, resetBtn);
    const prevDet = el('details', null, { className: 'ls-fey-prev' });
    prevDet.append(el('summary', `查看前 ${history.length} 轮我的作答记录`), ...history.map((h, idx) => el('p', `第 ${idx + 1} 轮：${h.answer}`, { className: 'ls-fey-prev-row' })));
    roundBanner.replaceChildren(wrap('ls-fey-rtop', el('span', msg, { className: 'ls-fey-rmsg' }), acts), prevDet);
    ta.placeholder = inputMode === 'rewrite'
      ? '写一版干净完整的新回答（已自动忽略旧错，避免前后冲突）…'
      : '只写这一轮的补充或修正即可（上面已答对的点会自动保留；若修正上一轮说错的，以最新为准）…';
    btn.textContent = inputMode === 'rewrite' ? '按完整新版重新评审' : '提交本轮补充评审';
  };

  const setBusy = (on, which = 'review') => {
    busy = btn.disabled = explainBtn.disabled = on;
    if (on) (which === 'explain' ? explainBtn : btn).textContent = which === 'explain' ? '正在拆解底层逻辑…' : '面试官评审中…';
    else { explainBtn.textContent = '💡 没看懂，直接讲透底层逻辑'; syncModeUI(); }
  };

  const runFeynman = async (which, payload, failMsg, onOk) => {
    if (busy) return;
    stopMic();
    setBusy(true, which);
    try {
      const r = await fetch(`/api/lesson/${encodeURIComponent(l.id)}/feynman`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const j = await r.json().catch(() => ({ ok: false, why: failMsg }));
      fb.replaceChildren();
      if (!r.ok || !j.ok) {
        fb.append(el('p', j.why || j.detail || failMsg, { className: 'ls-bad' }));
        refBox.open = true;
        return;
      }
      onOk(j);
    } catch { fb.replaceChildren(el('p', '网络异常，已展开参考要点供自查。', { className: 'ls-bad' })); refBox.open = true; }
    finally { setBusy(false); }
  };

  const submit = () => {
    const answer = ta.value.trim();
    if (!answer) return ta.focus();
    const reqMode = history.length ? inputMode : 'review';
    runFeynman('review', { answer, history, mode: reqMode }, 'AI 面试官暂时连不上，已展开参考要点供自查。', j => {
      if (reqMode === 'rewrite') history.length = 0;
      history.push({ answer, passed: !!j.passed, hits: j.hits || [], misses: j.misses || [], critique: j.critique || '' });
      const totalRubric = Math.max(f.rubric.length, (j.hits || []).length + (j.misses || []).length);
      fb.append(el('span', j.passed
        ? '通过 ✓ 核心因果已吃透'
        : `还有缺口（已命中 ${(j.hits || []).length} / ${totalRubric}）· 先看下方底层逻辑重讲，再只补漏点`,
        { className: 'ls-fey-badge ' + (j.passed ? 'ok' : 'bad') }));
      const pills = el('ul', null, { className: 'ls-fey-rubric' });
      (j.hits || []).forEach(h => pills.append(el('li', '✓ ' + h, { className: 'hit' })));
      (j.misses || []).forEach(m => pills.append(el('li', '× ' + m, { className: 'miss' })));
      if (pills.children.length) fb.append(pills);
      if (j.critique) fb.append(richEl('p', j.critique, { className: 'ls-fey-crit' }));
      const teachBox = renderTeachList(j.teach, j.passed ? '📖 进阶工程边界补强' : '📖 没吃透的底层逻辑 · 帮你重新讲透', '差在哪');
      if (teachBox) fb.append(teachBox);
      if (j.passed && j.polished_answer) fb.append(wrap('ls-fey-polish', el('div', '✨ 整合版面试回答（基于你的表述润色）', { className: 'ls-fey-polish-hd' }), richEl('p', j.polished_answer)));
      if (j.followup) fb.append(richEl('p', (j.passed ? '延伸思考：' : '针对漏点再答一轮：') + j.followup, { className: 'ls-fey-follow' }));
      if (j.passed) refBox.open = true;
      else {
        inputMode = 'supplement';
        ta.value = '';
      }
    });
  };

  btn.onclick = submit;
  explainBtn.onclick = () => runFeynman('explain', { answer: ta.value.trim(), history, mode: 'explain' }, 'AI 导师暂时连不上，已展开参考要点供自查。', j => {
    fb.append(el('span', '📖 底层逻辑精讲 · 看懂后再用自己的话复述检验', { className: 'ls-fey-badge info' }));
    if (j.summary) fb.append(richEl('p', j.summary, { className: 'ls-fey-crit' }));
    const teachBox = renderTeachList(j.teach, '逐条拆透这道题的因果链', '常见误区');
    if (teachBox) fb.append(teachBox);
    if (j.try_prompt) fb.append(richEl('p', '吃透后试试：' + j.try_prompt, { className: 'ls-fey-follow' }));
  });
  ta.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(); } });
  const bar = wrap('ls-fey-bar', btn), micMsg = el('p', '', { className: 'ls-mic-msg', role: 'status' });

  if (window.SpeechRecognition || window.webkitSpeechRecognition) {
    const langs = [['zh-CN', '中文'], ['fr-FR', '法语'], ['en-US', '英语']];
    let li = 0;
    const micBtn = el('button', '🎙 语音回答', { type: 'button', className: 'ls-btn ls-mic' });
    const langBtn = el('button', '中文', { type: 'button', className: 'ls-lang', title: '点击切换语音识别语言（中文 / 法语 / 英语）' });
    langBtn.onclick = () => {
      if (rec) stopMic();
      li = (li + 1) % langs.length;
      langBtn.textContent = langs[li][1];
    };
    const cleanupNav = () => stopMic();
    micBtn.onclick = () => {
      if (rec) return stopMic();
      const [code, label] = langs[li], listening = `正在听（${label}）…停顿思考不会自动提交，说完点「停止录音」`;
      const base = ta.value, sep = base && !/[\s\n]$/.test(base) ? '\n' : '';
      rec = createFrenchRecognizer({
        lang: code,
        isAlive: () => ta.isConnected,
        onUpdate({ full }) {
          ta.value = base + (full ? sep + full : '');
          ta.scrollTop = ta.scrollHeight;
        },
        onStatus(msg, kind, err) {
          if (kind === 'error') { micMsg.className = 'ls-mic-msg bad'; micMsg.textContent = MIC_ERR[err] || msg; }
          else if (kind === 'warn') micMsg.textContent = msg;
          else if (kind === 'listening') micMsg.textContent = listening;
        },
        onStop() {
          rec = null;
          micBtn.classList.remove('on');
          micBtn.textContent = '🎙 语音回答';
          removeEventListener('hashchange', cleanupNav);
          if (!micMsg.classList.contains('bad')) micMsg.textContent = '';
          ta.focus();
        },
      });
      micBtn.classList.add('on');
      micBtn.textContent = '⏹ 停止录音';
      micMsg.className = 'ls-mic-msg on';
      micMsg.textContent = listening;
      addEventListener('hashchange', cleanupNav, { once: true });
      rec.start();
    };
    bar.append(micBtn, langBtn);
  }
  bar.append(explainBtn);
  s.append(qEl, hint, roundBanner, ta, bar, micMsg, fb, refBox);
  return s;
}

function follow(l) {
  const s = sec('跟着做');
  s.classList.add('do');
  if (l.video) s.append(player(l.video, `▶ 先看这段视频 · ${l.video.title || '从 ' + l.video.start + ' 秒开始'}`));
  s.append(...steps(l.follow));
  return s;
}

async function labs(l, upgraded = false) {
  const want = l.labs || [];
  const mine = (await getJson('/api/practice').catch(() => [])).filter(x =>
    x.lesson === l.id || want.some(p => x.id === p || x.id.startsWith(p + '-')));
  if (!mine.length) return null;
  const cards = mine.map((x, i) => card(x, i, false, { tutor: true }));
  if (upgraded) return [el('h4', '动手微实验', { className: 'ls-sub' }), el('p', '在练习场里亲手跑通、看测试变绿，刚学的原理才落得下来。点开一个开始。', { className: 'ls-muted' }), ...cards];
  return sec('可选：动手练', el('p', '做不做都不影响过关', { className: 'ls-muted' }), ...cards);
}

export async function routeNext(selfId) {
  try { const n = (await getJson('/api/route')).next; if (n && n.id !== selfId) return [`下一步：${n.title} →`, noCode(n.href)]; } catch {}
  return ['← 学习', '#/learn'];
}

function video(v) {
  const seg = (v.seg || '').split('。')[0];
  return sec('有空再看视频', player(v, `▶ 看片段 · ${seg || '从 ' + v.start + ' 秒开始'}`), el('p', '没时间就跳过，上面的讲解已经够过关。', { className: 'ls-muted' }));
}

export function player(v, label) {
  const btn = el('button', label, { type: 'button', className: 'ls-btn' });
  btn.onclick = () => btn.replaceWith(ytEmbed(v, false), el('p', [v.title, v.ch].filter(Boolean).join(' · '), { className: 'ls-muted' }));
  return btn;
}

const qtext = t => t.split(/```\w*\n?/).map((part, k) => (k % 2 ? el('pre', part.replace(/\n$/, ''), { className: 'ls-code' }) : richEl('p', part.trim(), { className: 'ls-q' }))).filter(n => n.textContent);

async function lessonPass(l, wrong) {
  const r = await postJson(`/api/lesson/${encodeURIComponent(l.id)}/pass`, { wrong });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.detail || '没记上，等一下再试');
  return '过关了，已记进学习记录。' + (wrong.length ? `第一次答错 ${wrong.length} 道，也记下了。` : '第一次就全对。');
}

export function quiz(l, { title = '过关题', pass = w => lessonPass(l, w), back = () => routeNext(l.id) } = {}) {
  const body = el('div', null, { className: 'ls-quiz' }), s = sec(title, body);
  const queue = l.quiz.map((_, i) => i), firstWrong = new Map(), right = new Set(), total = l.quiz.length;

  function ask() {
    if (!queue.length) return finish();
    const i = queue[0], qq = l.quiz[i], after = el('div', null, { className: 'ls-after' });
    const opts = mcqOpts(qq.c, qq.a, (ok, k) => {
      queue.shift();
      if (ok) right.add(i);
      else { if (!firstWrong.has(i)) firstWrong.set(i, k); queue.push(i); }
      const next = el('button', queue.length ? '下一题' : '看结果', { type: 'button', className: 'ls-btn primary' });
      next.onclick = ask;
      after.replaceChildren(richEl('p', (ok ? '对。' : '不对。') + qq.e, { className: ok ? 'ls-ok' : 'ls-bad' }), next);
      next.focus();
    });
    body.replaceChildren(el('p', `第 ${right.size + 1} / ${total} 题` + (firstWrong.has(i) ? ' · 再答一次' : ''), { className: 'ls-muted' }), ...qtext(qq.q), opts, after);
  }

  async function finish() {
    const wrong = [...firstWrong].map(([q, picked]) => ({ q, picked }));
    const line = el('p', null, { className: 'ls-ok' }), nextLink = el('a', '← 学习', { href: '#/learn', className: 'ls-btn' });
    body.replaceChildren(line, nextLink);
    const setNext = () => (typeof back === 'function' ? back() : Promise.resolve(back)).then(([t, h]) => { nextLink.textContent = t; nextLink.href = h; });
    if (l.recorded) { line.textContent = '全对了。这课已经记进学习记录，这次不再记。'; return setNext(); }
    line.textContent = '在记……';
    try {
      line.textContent = await pass(wrong);
      l.done = l.recorded = true;
      s.dispatchEvent(new CustomEvent('ls-pass', { bubbles: true }));
      setNext();
    } catch (e) {
      line.className = 'ls-bad';
      line.textContent = e.message;
      const again = el('button', '再点一次过关', { type: 'button', className: 'ls-btn primary' });
      again.onclick = finish;
      body.append(again);
    }
  }

  ask();
  return s;
}
