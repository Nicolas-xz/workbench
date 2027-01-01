// 主页「AI 额度与 Token」方向 1 正式前端模块：零外部依赖，复用 kit.js、ui.js 与 sheet-history.js。
// 只读消费 GET /api/usage/local?days=30；公开版（enabled:false 或 404）自动完全隐藏且零报错。
import { fetchTo, ymd } from './ui.js';
import * as k from './kit.js';
import { temporarySheet } from './sheet-history.js';

const { h } = k;
const REFRESH_MS = 60000;
const DEFAULT_NOTE = 'Gemini 与 Antigravity 仅显示配额百分比，暂无精确 Token 日志';
const TONE = { over: 'down', warn: 'warn', missing: 'err' };
const STATUS_MAP = { over: ['过线', 'down'], warn: ['紧张', 'warn'], ok: ['正常', 'up'] };
const div = (cls, ...kids) => h('div', { class: cls }, ...kids);

// ===== 纯格式与状态计算 =====
export function fmtTok(tokens) {
  if (tokens == null || !Number.isFinite(tokens)) return '—';
  if (tokens === 0) return '0';
  if (tokens >= 1_000_000_000) return `${(tokens / 1_000_000_000).toFixed(2)}B`;
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K`;
  return String(Math.round(tokens));
}
export const fmtPct = val => (val == null || !Number.isFinite(val) ? '—' : `${Number(val).toFixed(1)}%`);
export const fmtShortTime = iso => (typeof iso === 'string' && iso.match(/T(\d{2}:\d{2})/)?.[1]) || (iso && typeof iso === 'string' ? iso : '—');
export function fmtResetText(iso) {
  if (!iso || typeof iso !== 'string') return '没在计时';
  const m = iso.match(/^\d{4}-(\d{2})-(\d{2})T(\d{2}:\d{2})/);
  return m ? `${m[1]}-${m[2]} ${m[3]} 清零` : iso;
}

const quotaShortLabel = q => (q?.id === 'agy_claude' ? 'AGY' : q?.label || '—');
const clampPct = v => Math.max(0, Math.min(100, Math.round(v)));
const dayLabel = t => (t?.day && t.day !== ymd() ? t.day.slice(5).replace('-', '/') : '今日');
const totalLabel = ov => (ov.complete === false ? `近 ${ov.scope_days} 天累计` : '历史累计');
const sinceSubText = (ov, compact) => (!ov?.active_days || !ov.since_day ? '暂无历史记录'
  : compact ? `${ov.active_days} 天 · ${ov.since_day.slice(5).replace('-', '/')} 起` : `自 ${ov.since_day} · ${ov.active_days} 个活跃日`);

function winState(w) {
  const used = Number.isFinite(w?.used_pct) ? w.used_pct
    : Number.isFinite(w?.remaining_pct) ? 100 - w.remaining_pct : null;
  if (used == null) return { cls: 'missing', pct: null, text: '读不到' };
  const pct = clampPct(100 - used), cls = used >= 80 ? 'over' : used >= 65 ? 'warn' : 'ok';
  const time = w.stale ? fmtShortTime(w.recorded_at) : '';
  return { cls, pct, used, time, text: time ? `${pct}% · 旧 ${time}` : `${pct}%` };
}

function quotaStatus(q) {
  const windows = [winState(q.five_hour), winState(q.weekly)];
  const tight = windows.filter(w => w.pct != null).sort((a, b) => b.used - a.used)[0];
  if (!tight) return { key: 'missing', text: '读不到', short: '读不到', say: '读不到' };
  const key = tight.cls, [text, cls] = STATUS_MAP[key];
  const short = windows.some(w => w.time) ? `旧${tight.pct}` : `${tight.pct}%`;
  return { key, cls, text, short, say: `${text}，5 小时 ${windows[0].text}，每周 ${windows[1].text}`, pct: tight.pct };
}

function displayedTotal(payload) {
  const ov = payload.overall_total || {};
  // 最近修改的日志也可能包含旧日期，按天展示时只用该窗口内的合计。
  if (ov.complete !== false || !payload.range_total) return ov;
  const active = payload.daily.filter(d => d.total_tokens > 0);
  return { ...ov, ...payload.range_total, active_days: active.length, since_day: active[0]?.day };
}

function safeProv(byProv, key) {
  const p = byProv?.[key];
  return { total_tokens: Number.isFinite(p?.total_tokens) ? p.total_tokens : 0, cache_hit_pct: Number.isFinite(p?.cache_hit_pct) ? p.cache_hit_pct : null };
}

function sharesOf(total, clTot) {
  if (!total || total <= 0) return [0, 0];
  const c = Math.max(0, Math.min(100, Math.round((clTot / total) * 1000) / 10));
  return [c, Math.round((100 - c) * 10) / 10];
}

// ===== 桌面 & 手机白卡内容 =====
function buildCardBody(payload) {
  const t = payload.today || {}, ov = displayedTotal(payload), quotas = Array.isArray(payload.quotas) ? payload.quotas : [];
  const well = (title, val, sub) => div('hm-u-well', h('span', null, title), h('strong', null, val), h('small', null, sub));
  const qCell = w => {
    const s = winState(w);
    return div('hm-u-qcell',
      h('span', { class: `hm-u-qbar ${s.cls}${s.time ? ' stale' : ''}`, 'aria-hidden': 'true' }, h('i', { vars: { pct: s.pct ?? 0 } })),
      h('span', { class: TONE[s.cls] || null }, s.text));
  };

  const desk = div('hm-u-desk',
    div('hm-u-wells',
      well(`${dayLabel(t)} Token`, fmtTok(t.total_tokens), `缓存命中 ${fmtPct(t.cache_hit_pct)}`),
      well(totalLabel(ov), fmtTok(ov.total_tokens), sinceSubText(ov, true))),
    div('hm-u-qtable',
      div('hm-u-qhead', h('span', null, '服务'), h('span', null, '5 小时'), h('span', null, '每周')),
      div('hm-u-qlist', quotas.map(q => h('div', { class: 'hm-u-qrow', 'data-provider': q.id },
        h('b', null, quotaShortLabel(q)), qCell(q.five_hour), qCell(q.weekly))))));

  const mob = div('hm-u-mob',
    div('hm-u-mtop',
      div('hm-u-mnums', h('span', null, dayLabel(t)), h('strong', null, fmtTok(t.total_tokens)),
        h('span', null, `${ov.complete === false ? totalLabel(ov) : '累计'} ${fmtTok(ov.total_tokens)}`)),
      h('span', { class: 'k-note' }, `命中 ${fmtPct(t.cache_hit_pct)}`)),
    div('hm-u-mstrip', quotas.map(q => {
      const tw = quotaStatus(q);
      return h('div', { class: `hm-u-mcell${tw.key === 'over' ? ' over' : ''}`, title: tw.say, 'aria-label': `${quotaShortLabel(q)} ${tw.say}` },
        div('hm-u-mcell-h', h('b', null, quotaShortLabel(q)), h('span', { class: TONE[tw.key] || null }, tw.short)),
        h('div', { class: `hm-u-mbar ${tw.key}`, 'aria-hidden': 'true' }, h('i', { vars: { pct: tw.pct ?? 0 } })));
    })));
  return [desk, mob];
}

// ===== 620px 宽幅抽屉内容（手机 86dvh 底部弹起） =====
function tokenCard(title, sub, data, hitLabel) {
  const cl = safeProv(data.by_provider, 'claude'), cx = safeProv(data.by_provider, 'codex');
  const [cShare, xShare] = sharesOf(data.total_tokens, cl.total_tokens);
  const sRow = (cls, name, tok, share) => div('hm-u-srow', h('span', null, h('i', { class: `hm-u-dot ${cls}` }), name), h('b', null, `${fmtTok(tok)} (${share}%)`));
  return div('hm-u-dcard',
    div('hm-u-dcard-h', h('span', null, title), h('strong', null, fmtTok(data.total_tokens))),
    div('hm-u-dcard-sub', sub),
    h('div', { class: 'hm-u-share', 'aria-hidden': 'true' },
      h('i', { class: 'hm-u-share-c', vars: { w: `${cShare}%` } }),
      h('i', { class: 'hm-u-share-x', vars: { w: `${xShare}%` } })),
    div('hm-u-split', sRow('c', 'Claude', cl.total_tokens, cShare), sRow('x', 'Codex', cx.total_tokens, xShare)),
    div('hm-u-hit', h('span', null, `命中率 C ${fmtPct(cl.cache_hit_pct)} · X ${fmtPct(cx.cache_hit_pct)}`), h('b', null, `${hitLabel} ${fmtPct(data.cache_hit_pct)}`)));
}

function renderDrawerBody({ bodyEl, subEl, payload, state }) {
  const previousScroll = bodyEl.querySelector('.hm-u-chart-scroll')?.scrollLeft;
  const quotas = Array.isArray(payload.quotas) ? payload.quotas : [];
  const daily = Array.isArray(payload.daily) ? payload.daily : [];
  const genT = fmtShortTime(payload.generated_at), scanT = payload.scan_as_of ? fmtShortTime(payload.scan_as_of) : null;

  subEl.replaceChildren(...[
    state.failed && h('span', { class: 'k-tag warn', role: 'status' }, '没更新到'),
    h('span', null, scanT ? `配额更新于 ${genT} · 扫描至 ${scanT}` : `配额更新于 ${genT}`),
    quotas.some(q => q?.five_hour?.stale || q?.weekly?.stale) && h('span', { class: 'k-tag warn' }, '含旧数'),
    quotas.some(q => !q?.five_hour && !q?.weekly) && h('span', { class: 'k-tag' }, '部分读不到'),
  ].filter(Boolean));

  const warnBar = Array.isArray(payload.warnings) && payload.warnings.length
    ? h('div', { class: 'hm-u-warn', role: 'status' }, payload.warnings.join('；'))
    : null;

  const mkCell = (w, label) => {
    const ws = winState(w);
    const valCls = ws.cls === 'missing' ? 'muted' : TONE[ws.cls] || null;
    const subStr = ws.cls === 'missing'
      ? '暂时无法读取'
      : ws.time
        ? `旧数 ${fmtShortTime(w.recorded_at)}`
        : fmtResetText(w.reset_at);
    return div('hm-u-cell', div('hm-u-cell-win', label),
      div('hm-u-cell-top', h('strong', { class: valCls }, ws.cls === 'missing' ? '读不到' : `${ws.pct}%`), h('small', null, subStr)),
      h('div', { class: `hm-u-lbar ${ws.cls}`, 'aria-hidden': 'true' }, h('i', { vars: { pct: ws.pct ?? 0 } })));
  };

  const ledger = div('hm-u-ledger',
    div('hm-u-lhead', h('span', null, '服务与状态'), h('span', null, '5 小时窗口'), h('span', null, '每周窗口')),
    quotas.map(q => {
      const stInfo = quotaStatus(q);
      return h('div', { class: `hm-u-lrow${stInfo.key === 'over' ? ' is-over' : ''}`, 'data-provider': q.id },
        div('hm-u-prov', h('b', null, q.label || quotaShortLabel(q)), h('span', { class: stInfo.cls ? `k-tag ${stInfo.cls}` : 'k-tag' }, stInfo.text)),
        mkCell(q.five_hour, '5 小时'), mkCell(q.weekly, '每周'));
    }));

  const t = payload.today || {}, ov = displayedTotal(payload);
  const dualCards = div('hm-u-dual',
    tokenCard(`${dayLabel(t)}总 Token`, t.day ? `Claude + Codex · ${t.day}` : 'Claude + Codex', t, '综合'),
    tokenCard(`${totalLabel(ov)}总量`, sinceSubText(ov, false), ov, '累计'));

  // 区块 3：每日用量柱状图（默认 14 天柱图）| 30 天柱图 | 30 天热力图 + 来源筛选
  if (!state.selectedDay || !daily.some(d => d.day === state.selectedDay)) state.selectedDay = daily.at(-1)?.day || null;
  const detailStrip = h('div', { class: 'hm-u-detail', 'data-day-detail': '1' }), vizBox = div('hm-u-viz');

  const valOf = d => {
    const cl = safeProv(d.by_provider, 'claude').total_tokens, cx = safeProv(d.by_provider, 'codex').total_tokens;
    return state.seriesMode === 'claude' ? cl : state.seriesMode === 'codex' ? cx : Number.isFinite(d.total_tokens) ? d.total_tokens : cl + cx;
  };
  const renderDetail = d => {
    if (!d) return detailStrip.replaceChildren(h('span', null, '暂无每日用量记录'));
    const cl = safeProv(d.by_provider, 'claude'), cx = safeProv(d.by_provider, 'codex');
    const dayTot = Number.isFinite(d.total_tokens) ? d.total_tokens : cl.total_tokens + cx.total_tokens;
    const hitPct = state.seriesMode === 'claude' ? cl.cache_hit_pct : state.seriesMode === 'codex' ? cx.cache_hit_pct : d.cache_hit_pct;
    detailStrip.replaceChildren(h('strong', null, d.day.slice(5)), ...(dayTot <= 0
      ? [h('span', null, '休息日 · 0 消耗'), h('span', null, '命中率 —')]
      : [
        h('span', null, `合计 ${fmtTok(dayTot)}`),
        h('span', null, `Claude ${fmtTok(cl.total_tokens)} / Codex ${fmtTok(cx.total_tokens)}`),
        h('span', null, `命中率 ${fmtPct(hitPct)}`),
      ]));
  };
  const selectDay = dayStr => {
    state.selectedDay = dayStr;
    for (const btn of vizBox.querySelectorAll('[data-day-cell]')) btn.classList.toggle('active', btn.dataset.dayCell === dayStr);
    renderDetail(daily.find(d => d.day === dayStr));
  };
  const dayBtn = (d, cls, v, ...kids) => h('button', {
    type: 'button', class: `${cls}${d.day === state.selectedDay ? ' active' : ''}`,
    'data-day-cell': d.day,
    'aria-label': `${d.day} ${fmtTok(v)}`,
    onclick: () => selectDay(d.day),
    onpointerenter: () => selectDay(d.day),
    onfocus: () => selectDay(d.day),
  }, ...kids);
  const levelOf = (v, maxV) => (v <= 0 ? 'lv0' : v / maxV < 0.25 ? 'lv1' : v / maxV < 0.5 ? 'lv2' : v / maxV < 0.78 ? 'lv3' : 'lv4');

  const renderViz = (scrollLeft = null) => {
    if (!daily.length) { vizBox.replaceChildren(h('p', { class: 'k-note' }, '暂无每日记录')); return renderDetail(null); }
    if (state.chartView === 'heatmap') {
      const realMax = Math.max(...daily.map(valOf)), maxV = Math.max(1, realMax);
      vizBox.replaceChildren(
        div('hm-u-heat', daily.map(d => { const v = valOf(d); return dayBtn(d, `hm-u-hcell ${levelOf(v, maxV)}`, v, d.day.slice(8)); })),
        div('hm-u-foot', h('span', null, `${daily[0].day.slice(5)} 至 ${daily.at(-1).day.slice(5)} · 峰值 ${fmtTok(realMax)}`),
          h('span', { class: 'hm-u-scale' }, '少', ...[0, 1, 2, 3, 4].map(i => h('i', { class: `l${i}` })), '多')));
      return renderDetail(daily.find(d => d.day === state.selectedDay));
    }

    const count = state.chartView === 'bars30' ? 30 : 14, slice = daily.slice(-count);
    if (!slice.some(d => d.day === state.selectedDay)) state.selectedDay = slice.at(-1)?.day || null;
    const realMax = Math.max(...slice.map(valOf)), maxV = Math.max(1, realMax);
    const barH = tok => (tok > 0 ? Math.max(2, Math.round((tok / maxV) * 100)) : 0);
    const bars = div(`hm-u-bars${count > 14 ? ' is-30' : ''}`, slice.map(d => {
      const cl = safeProv(d.by_provider, 'claude').total_tokens, cx = safeProv(d.by_provider, 'codex').total_tokens, v = valOf(d);
      const cH = state.seriesMode === 'codex' ? 0 : barH(cl), xH = state.seriesMode === 'claude' ? 0 : barH(cx);
      return dayBtn(d, 'hm-u-bcol', v, v > 0
        ? h('span', { class: 'hm-u-stack', 'aria-hidden': 'true' },
          cH > 0 && h('i', { class: 'hm-u-seg-c', vars: { h: `${cH}px` } }),
          xH > 0 && h('i', { class: 'hm-u-seg-x', vars: { h: `${xH}px` } }))
        : h('span', { class: 'hm-u-zero', 'aria-hidden': 'true' }));
    }));
    const xs = div('hm-u-xs', [0, Math.floor(slice.length / 2), slice.length - 1].map(i => h('span', null, slice[i].day.slice(5))));
    const foot = div('hm-u-foot',
      h('span', { class: 'hm-u-legend' },
        state.seriesMode !== 'codex' && h('span', null, h('i', { class: 'hm-u-dot c' }), 'Claude'),
        state.seriesMode !== 'claude' && h('span', null, h('i', { class: 'hm-u-dot x' }), 'Codex')),
      h('span', null, `峰值 ${fmtTok(realMax)}`));
    const scroller = div('hm-u-chart-scroll', div('hm-u-chart-track', bars, xs));
    vizBox.replaceChildren(scroller, foot);
    requestAnimationFrame(() => { scroller.scrollLeft = scrollLeft ?? scroller.scrollWidth; });
    renderDetail(slice.find(d => d.day === state.selectedDay));
  };

  const seg = (label, attr, value, opts, onChange) => k.segmented({ label, attr, value, options: opts.map(([id, text]) => ({ id, label: text })), onChange });
  const viewSeg = seg('每日用量视图', 'data-chart-switch', state.chartView,
    [['bars14', '14 天柱图'], ['bars30', '30 天柱图'], ['heatmap', '30 天热力图']],
    id => { state.chartView = id; renderViz(); });
  const seriesSeg = seg('来源筛选', 'data-series-btn', state.seriesMode,
    [['total', '合计'], ['claude', 'Claude'], ['codex', 'Codex']],
    id => { state.seriesMode = id; renderViz(); });
  const sec = (title, right, ...kids) => h('section', null, div('hm-u-sech', h('h3', null, title), typeof right === 'string' ? h('span', null, right) : right), ...kids);

  renderViz(previousScroll);
  bodyEl.replaceChildren(...[
    warnBar,
    sec('4 家实时配额', '竖向对齐，对比剩余空间', ledger),
    sec(`Token 与${totalLabel(ov)}`, 'Claude + Codex 精确统计', dualCards),
    h('p', { class: 'hm-u-note' }, payload.note || DEFAULT_NOTE),
    sec('每日用量', viewSeg, div('hm-u-vctrl', seriesSeg, h('span', { class: 'k-note' }, '悬停或点击柱体看当天明细')), detailStrip, vizBox),
  ].filter(Boolean));
}

// ===== 主页挂载入口 =====
export function mountUsageCard({ grid, alive, every, onLeave }) {
  let cardEl = null, bodyEl = null, staleEl = null, lastData = null, drawer = null, leaving = false, sent = 0, got = 0;

  const openDrawer = () => {
    if (!lastData || drawer?.dlg?.open) return;
    const state = { failed: !staleEl.hidden, chartView: 'bars14', seriesMode: 'total', selectedDay: lastData.daily?.at(-1)?.day || null };
    const subEl = div('hm-u-dsub'), dBody = h('div', { class: 'hm-u-dbody', 'data-scroll-ok': '1' });
    const closeBtn = h('button', { type: 'button', class: 'hm-u-dclose', 'aria-label': '关闭抽屉', onclick: () => dlg.close() }, k.icon('close'));
    const dlg = h('dialog', { class: 'k-sheet hm-usg-sheet', 'aria-label': 'AI 额度与 Token 明细' },
      div('hm-u-dwrap', h('div', { class: 'hm-u-dgrab', 'aria-hidden': 'true' }),
        h('header', { class: 'hm-u-dhead' }, div('hm-u-dtitle', h('h2', null, 'AI 额度与 Token'), subEl), closeBtn), dBody));
    dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
    const finish = temporarySheet(() => dlg.close(), dlg);
    dlg.addEventListener('beforetoggle', e => { if (e.newState === 'closed') finish?.(); });
    dlg.addEventListener('close', () => {
      finish?.();
      dlg.remove();
      drawer = null;
      if (!leaving && alive() && cardEl?.isConnected && cardEl.checkVisibility()) cardEl.focus({ preventScroll: true });
    });
    renderDrawerBody({ bodyEl: dBody, subEl, payload: lastData, state });
    document.body.append(dlg);
    dlg.showModal();
    drawer = { dlg, bodyEl: dBody, subEl, state };
  };

  const ensureCard = () => {
    if (cardEl?.isConnected) return cardEl;
    staleEl = h('small', { class: 'hm-old', hidden: true }, '没更新到');
    bodyEl = div('k-card-b');
    cardEl = h('section', { class: 'k-card hm-usage', 'data-area': 'usage' },
      h('header', { class: 'k-card-h' }, h('h2', null, 'AI 额度与 Token'), staleEl, h('span', { class: 'k-link' }, h('span', null, '明细'), k.icon('go'))),
      bodyEl);
    cardEl.addEventListener('click', e => { if (lastData && !e.target.closest('button, a')) openDrawer(); });
    cardEl.addEventListener('keydown', e => {
      if (lastData && e.target === cardEl && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        openDrawer();
      }
    });
    const radar = grid.querySelector(':scope > .hm-radar');
    if (radar) radar.after(cardEl);
    else grid.append(cardEl);
    return cardEl;
  };

  const unmount = () => {
    lastData = null;
    if (drawer?.dlg?.open) drawer.dlg.close();
    cardEl?.remove();
    cardEl = bodyEl = staleEl = null;
  };

  const showData = (data, failed = false) => {
    ensureCard();
    lastData = data;
    staleEl.hidden = !failed;
    const ov = displayedTotal(data);
    for (const [a, v] of [['tabindex', '0'], ['role', 'button'], ['aria-haspopup', 'dialog'],
      ['aria-label', `AI 额度与 Token，${dayLabel(data.today)} ${fmtTok(data.today?.total_tokens)}，${totalLabel(ov)} ${fmtTok(ov.total_tokens)}，点击展开明细`]]) cardEl.setAttribute(a, v);
    bodyEl.replaceChildren(...buildCardBody(data));
    if (drawer?.dlg?.open) {
      const { bodyEl: db, subEl, state } = drawer, active = document.activeElement;
      const attr = db.contains(active) && ['data-act', 'data-chart-switch', 'data-series-btn', 'data-day-cell'].find(name => active.hasAttribute(name));
      state.failed = failed;
      renderDrawerBody({ bodyEl: db, subEl, payload: data, state });
      if (attr) db.querySelector(`[${attr}="${CSS.escape(active.getAttribute(attr))}"]`)?.focus({ preventScroll: true });
    }
  };

  const showFirstError = () => {
    ensureCard();
    staleEl.hidden = true;
    for (const a of ['tabindex', 'role', 'aria-haspopup', 'aria-label']) cardEl.removeAttribute(a);
    bodyEl.replaceChildren(k.errorState({ text: '读不到 AI 用量，稍后会自动再试', onRetry: refresh }));
  };

  const refresh = async () => {
    if (lastData?.today?.day && lastData.today.day !== ymd() && !staleEl.hidden) showData(lastData, true);
    const my = ++sent;
    let res = null, data = null;
    try {
      res = await fetchTo('/api/usage/local?days=30', { cache: 'no-store' });
      if (res.ok) data = await res.json().catch(() => null);
    } catch { res = null; }
    if (!alive() || my < got) return;
    got = my;
    if (res?.status === 404 || (res?.ok && data?.enabled === false)) return unmount();
    if (res?.ok && data?.enabled === true && Array.isArray(data.quotas) && Array.isArray(data.daily)) return showData(data);
    // 500 / 格式损坏 / 超时 / 断网兜底
    if (lastData) showData(lastData, true);
    else if (res && res.status >= 500) showFirstError();
  };

  every(refresh, REFRESH_MS);
  onLeave(() => {
    leaving = true;
    if (drawer?.dlg?.open) drawer.dlg.close();
  });
  return { first: refresh(), refresh };
}
