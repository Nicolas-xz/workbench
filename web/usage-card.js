// 主页「AI 额度与 Token」方向 1 正式前端模块：零外部依赖，复用 kit.js 与 sheet-history.js。
// 只读消费 GET /api/usage/local?days=30；公开版（enabled:false 或 404）自动完全隐藏且零报错。
import { ymd } from './plan.js';
import * as k from './kit.js';
import { temporarySheet } from './sheet-history.js';

const { h } = k;
const WAIT = 15000;
const REFRESH_MS = 60000;
const DEFAULT_NOTE = 'Gemini 与 Antigravity 仅显示配额百分比，暂无精确 Token 日志';

// ===== 纯格式与状态计算 =====
export function fmtTok(tokens) {
  if (tokens == null || !Number.isFinite(tokens)) return '—';
  if (tokens === 0) return '0';
  if (tokens >= 1_000_000_000) return `${(tokens / 1_000_000_000).toFixed(2)}B`;
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K`;
  return String(Math.round(tokens));
}

export function fmtPct(val) {
  if (val == null || !Number.isFinite(val)) return '—';
  return `${Number(val).toFixed(1)}%`;
}

export function fmtShortTime(isoStr) {
  if (!isoStr || typeof isoStr !== 'string') return '—';
  const m = isoStr.match(/T(\d{2}:\d{2})/);
  return m ? m[1] : isoStr;
}

export function fmtResetText(isoStr) {
  if (!isoStr || typeof isoStr !== 'string') return '没在计时';
  const m = isoStr.match(/^\d{4}-(\d{2})-(\d{2})T(\d{2}:\d{2})/);
  return m ? `${m[1]}-${m[2]} ${m[3]} 清零` : isoStr;
}

function quotaShortLabel(q) {
  if (q?.id === 'agy_claude') return 'AGY';
  return q?.label || '—';
}

function clampPct(v) {
  return Math.max(0, Math.min(100, Math.round(v)));
}

function winState(w) {
  const used = Number.isFinite(w?.used_pct) ? w.used_pct
    : Number.isFinite(w?.remaining_pct) ? 100 - w.remaining_pct : null;
  if (used == null) return { cls: 'missing', pct: null, text: '读不到' };
  const pct = clampPct(100 - used);
  const cls = used >= 80 ? 'over' : used >= 65 ? 'warn' : 'ok';
  const time = w.stale ? fmtShortTime(w.recorded_at) : '';
  return { cls, pct, used, time, text: time ? `${pct}% · 旧 ${time}` : `${pct}%` };
}

function quotaStatus(q) {
  const windows = [winState(q.five_hour), winState(q.weekly)];
  const tight = windows.filter(w => w.pct != null).sort((a, b) => b.used - a.used)[0];
  if (!tight) return { key: 'missing', text: '读不到', short: '读不到', say: '读不到' };
  const key = tight.cls;
  const text = { over: '过线', warn: '紧张', ok: '正常' }[key];
  const cls = { over: 'down', warn: 'warn', ok: 'up' }[key];
  const short = windows.some(w => w.time) ? `旧${tight.pct}` : `${tight.pct}%`;
  const say = `${text}，5 小时 ${windows[0].text}，每周 ${windows[1].text}`;
  return { key, cls, text, short, say, pct: tight.pct };
}

function dayLabel(t) {
  return t?.day && t.day !== ymd(new Date()) ? t.day.slice(5).replace('-', '/') : '今日';
}

function totalLabel(ov) {
  return ov.complete === false ? `近 ${ov.scope_days} 天累计` : '历史累计';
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
  return {
    total_tokens: Number.isFinite(p?.total_tokens) ? p.total_tokens : 0,
    cache_hit_pct: Number.isFinite(p?.cache_hit_pct) ? p.cache_hit_pct : null,
  };
}

function sharesOf(total, clTot) {
  if (!total || total <= 0) return [0, 0];
  const c = Math.max(0, Math.min(100, Math.round((clTot / total) * 1000) / 10));
  return [c, Math.round((100 - c) * 10) / 10];
}

function sinceSubText(ov, compact = false) {
  if (!ov || !ov.active_days || !ov.since_day) return '暂无历史记录';
  if (compact) return `${ov.active_days} 天 · ${ov.since_day.slice(5).replace('-', '/')} 起`;
  return `自 ${ov.since_day} · ${ov.active_days} 个活跃日`;
}

function makeSeg({ label, options, value, attr, onChange }) {
  const btns = options.map(([id, text]) => [id, h('button', {
    type: 'button',
    [attr]: id,
    'aria-pressed': String(id === value),
  }, text)]);
  const root = h('div', {
    class: 'k-seg',
    role: 'group',
    'aria-label': label,
    vars: { n: options.length, i: Math.max(0, options.findIndex(([id]) => id === value)) },
  }, h('i', { class: 'k-seg-pill', 'aria-hidden': 'true' }), btns.map(x => x[1]));
  const set = id => {
    const idx = options.findIndex(([kId]) => kId === id);
    root.style.setProperty('--i', Math.max(0, idx));
    btns.forEach(([kId, b]) => b.setAttribute('aria-pressed', String(kId === id)));
  };
  btns.forEach(([id, b]) => b.addEventListener('click', () => { set(id); onChange(id); }));
  return Object.assign(root, { set });
}

// ===== 桌面 & 手机白卡内容 =====
function buildCardBody(payload) {
  const t = payload.today || {};
  const ov = displayedTotal(payload);
  const quotas = Array.isArray(payload.quotas) ? payload.quotas : [];

  const desk = h('div', { class: 'hm-u-desk' },
    h('div', { class: 'hm-u-wells' },
      h('div', { class: 'hm-u-well' },
        h('span', null, `${dayLabel(t)} Token`),
        h('strong', null, fmtTok(t.total_tokens)),
        h('small', null, `缓存命中 ${fmtPct(t.cache_hit_pct)}`),
      ),
      h('div', { class: 'hm-u-well' },
        h('span', null, totalLabel(ov)),
        h('strong', null, fmtTok(ov.total_tokens)),
        h('small', null, sinceSubText(ov, true)),
      ),
    ),
    h('div', { class: 'hm-u-qtable' },
      h('div', { class: 'hm-u-qhead' },
        h('span', null, '服务'),
        h('span', null, '5 小时'),
        h('span', null, '每周'),
      ),
      h('div', { class: 'hm-u-qlist' },
        quotas.map(q => {
          const fh = winState(q.five_hour);
          const wk = winState(q.weekly);
          const mkCell = s => h('div', { class: 'hm-u-qcell' },
            h('span', { class: `hm-u-qbar ${s.cls}${s.time ? ' stale' : ''}`, 'aria-hidden': 'true' }, h('i', { vars: { pct: s.pct ?? 0 } })),
            h('span', { class: s.cls === 'over' ? 'down' : s.cls === 'warn' ? 'warn' : s.cls === 'missing' ? 'err' : null }, s.text),
          );
          return h('div', { class: 'hm-u-qrow', 'data-provider': q.id },
            h('b', null, quotaShortLabel(q)),
            mkCell(fh),
            mkCell(wk),
          );
        }),
      ),
    ),
  );

  const mob = h('div', { class: 'hm-u-mob' },
    h('div', { class: 'hm-u-mtop' },
      h('div', { class: 'hm-u-mnums' },
        h('span', null, dayLabel(t)),
        h('strong', null, fmtTok(t.total_tokens)),
        h('span', null, `${ov.complete === false ? totalLabel(ov) : '累计'} ${fmtTok(ov.total_tokens)}`),
      ),
      h('span', { class: 'k-note' }, `命中 ${fmtPct(t.cache_hit_pct)}`),
    ),
    h('div', { class: 'hm-u-mstrip' },
      quotas.map(q => {
        const tw = quotaStatus(q);
        const valCls = tw.key === 'over' ? 'down' : tw.key === 'warn' ? 'warn' : tw.key === 'missing' ? 'err' : null;
        return h('div', {
          class: `hm-u-mcell${tw.key === 'over' ? ' over' : ''}`,
          title: tw.say, 'aria-label': `${quotaShortLabel(q)} ${tw.say}`,
        },
          h('div', { class: 'hm-u-mcell-h' },
            h('b', null, quotaShortLabel(q)),
            h('span', { class: valCls }, tw.short),
          ),
          h('div', { class: `hm-u-mbar ${tw.key}`, 'aria-hidden': 'true' },
            h('i', { vars: { pct: tw.pct ?? 0 } }),
          ),
        );
      }),
    ),
  );

  return [desk, mob];
}

// ===== 620px 宽幅抽屉内容（手机 86dvh 底部弹起） =====
function renderDrawerBody({ bodyEl, subEl, payload, state }) {
  const previousScroll = bodyEl.querySelector('.hm-u-chart-scroll')?.scrollLeft;
  const quotas = Array.isArray(payload.quotas) ? payload.quotas : [];
  const daily = Array.isArray(payload.daily) ? payload.daily : [];
  const genT = fmtShortTime(payload.generated_at);
  const scanT = payload.scan_as_of ? fmtShortTime(payload.scan_as_of) : null;
  const hasAnyStale = quotas.some(q => q?.five_hour?.stale || q?.weekly?.stale);
  const hasAnyErr = quotas.some(q => !q?.five_hour && !q?.weekly);

  subEl.replaceChildren(...[
    state.failed ? h('span', { class: 'k-tag warn', role: 'status' }, '没更新到') : null,
    h('span', null, scanT ? `配额更新于 ${genT} · 扫描至 ${scanT}` : `配额更新于 ${genT}`),
    hasAnyStale ? h('span', { class: 'k-tag warn' }, '含旧数') : null,
    hasAnyErr ? h('span', { class: 'k-tag' }, '部分读不到') : null,
  ].filter(Boolean));

  const warnBar = Array.isArray(payload.warnings) && payload.warnings.length
    ? h('div', { class: 'hm-u-warn', role: 'status' }, payload.warnings.join('；'))
    : null;

  // 区块 1：4 家实时配额账本表
  const ledger = h('div', { class: 'hm-u-ledger' },
    h('div', { class: 'hm-u-lhead' },
      h('span', null, '服务与状态'),
      h('span', null, '5 小时窗口'),
      h('span', null, '每周窗口'),
    ),
    quotas.map(q => {
      const stInfo = quotaStatus(q);
      const mkCell = (w, label) => {
        const ws = winState(w);
        const pctStr = ws.cls === 'missing' ? '读不到' : `${ws.pct}%`;
        const valCls = ws.cls === 'over' ? 'down' : ws.cls === 'warn' ? 'warn' : ws.cls === 'missing' ? 'muted' : null;
        const subStr = ws.cls === 'missing'
          ? '暂时无法读取'
          : ws.time
            ? `旧数 ${fmtShortTime(w.recorded_at)}`
            : fmtResetText(w.reset_at);
        return h('div', { class: 'hm-u-cell' },
          h('div', { class: 'hm-u-cell-win' }, label),
          h('div', { class: 'hm-u-cell-top' },
            h('strong', { class: valCls }, pctStr),
            h('small', null, subStr),
          ),
          h('div', { class: `hm-u-lbar ${ws.cls}`, 'aria-hidden': 'true' },
            h('i', { vars: { pct: ws.pct ?? 0 } }),
          ),
        );
      };
      return h('div', {
        class: `hm-u-lrow${stInfo.key === 'over' ? ' is-over' : ''}`,
        'data-provider': q.id,
      },
        h('div', { class: 'hm-u-prov' },
          h('b', null, q.label || quotaShortLabel(q)),
          h('span', { class: stInfo.cls ? `k-tag ${stInfo.cls}` : 'k-tag' }, stInfo.text),
        ),
        mkCell(q.five_hour, '5 小时'),
        mkCell(q.weekly, '每周'),
      );
    }),
  );

  // 区块 2：Token 与历史累计双卡
  const t = payload.today || {};
  const tCl = safeProv(t.by_provider, 'claude');
  const tCx = safeProv(t.by_provider, 'codex');
  const [tcShare, txShare] = sharesOf(t.total_tokens, tCl.total_tokens);

  const ov = displayedTotal(payload);
  const ovCl = safeProv(ov.by_provider, 'claude');
  const ovCx = safeProv(ov.by_provider, 'codex');
  const [ocShare, oxShare] = sharesOf(ov.total_tokens, ovCl.total_tokens);

  const dualCards = h('div', { class: 'hm-u-dual' },
    h('div', { class: 'hm-u-dcard' },
      h('div', { class: 'hm-u-dcard-h' },
        h('span', null, `${dayLabel(t)}总 Token`),
        h('strong', null, fmtTok(t.total_tokens)),
      ),
      h('div', { class: 'hm-u-dcard-sub' }, t.day ? `Claude + Codex · ${t.day}` : 'Claude + Codex'),
      h('div', { class: 'hm-u-share', 'aria-hidden': 'true' },
        h('i', { class: 'hm-u-share-c', vars: { w: `${tcShare}%` } }),
        h('i', { class: 'hm-u-share-x', vars: { w: `${txShare}%` } }),
      ),
      h('div', { class: 'hm-u-split' },
        h('div', { class: 'hm-u-srow' },
          h('span', null, h('i', { class: 'hm-u-dot c' }), 'Claude'),
          h('b', null, `${fmtTok(tCl.total_tokens)} (${tcShare}%)`),
        ),
        h('div', { class: 'hm-u-srow' },
          h('span', null, h('i', { class: 'hm-u-dot x' }), 'Codex'),
          h('b', null, `${fmtTok(tCx.total_tokens)} (${txShare}%)`),
        ),
      ),
      h('div', { class: 'hm-u-hit' },
        h('span', null, `命中率 C ${fmtPct(tCl.cache_hit_pct)} · X ${fmtPct(tCx.cache_hit_pct)}`),
        h('b', null, `综合 ${fmtPct(t.cache_hit_pct)}`),
      ),
    ),
    h('div', { class: 'hm-u-dcard' },
      h('div', { class: 'hm-u-dcard-h' },
        h('span', null, `${totalLabel(ov)}总量`),
        h('strong', null, fmtTok(ov.total_tokens)),
      ),
      h('div', { class: 'hm-u-dcard-sub' }, sinceSubText(ov, false)),
      h('div', { class: 'hm-u-share', 'aria-hidden': 'true' },
        h('i', { class: 'hm-u-share-c', vars: { w: `${ocShare}%` } }),
        h('i', { class: 'hm-u-share-x', vars: { w: `${oxShare}%` } }),
      ),
      h('div', { class: 'hm-u-split' },
        h('div', { class: 'hm-u-srow' },
          h('span', null, h('i', { class: 'hm-u-dot c' }), 'Claude'),
          h('b', null, `${fmtTok(ovCl.total_tokens)} (${ocShare}%)`),
        ),
        h('div', { class: 'hm-u-srow' },
          h('span', null, h('i', { class: 'hm-u-dot x' }), 'Codex'),
          h('b', null, `${fmtTok(ovCx.total_tokens)} (${oxShare}%)`),
        ),
      ),
      h('div', { class: 'hm-u-hit' },
        h('span', null, `命中率 C ${fmtPct(ovCl.cache_hit_pct)} · X ${fmtPct(ovCx.cache_hit_pct)}`),
        h('b', null, `累计 ${fmtPct(ov.cache_hit_pct)}`),
      ),
    ),
  );

  // 区块 3：每日用量柱状图（默认 14 天柱图）| 30 天柱图 | 30 天热力图 + 来源筛选
  if (!state.selectedDay || !daily.some(d => d.day === state.selectedDay)) {
    state.selectedDay = daily.at(-1)?.day || null;
  }

  const detailStrip = h('div', { class: 'hm-u-detail', 'data-day-detail': '1' });
  const vizBox = h('div', { class: 'hm-u-viz' });

  const valOf = d => {
    const cl = safeProv(d.by_provider, 'claude').total_tokens;
    const cx = safeProv(d.by_provider, 'codex').total_tokens;
    if (state.seriesMode === 'claude') return cl;
    if (state.seriesMode === 'codex') return cx;
    return Number.isFinite(d.total_tokens) ? d.total_tokens : cl + cx;
  };

  const renderDetail = d => {
    if (!d) {
      detailStrip.replaceChildren(h('span', null, '暂无每日用量记录'));
      return;
    }
    const cl = safeProv(d.by_provider, 'claude');
    const cx = safeProv(d.by_provider, 'codex');
    const dayTot = Number.isFinite(d.total_tokens) ? d.total_tokens : cl.total_tokens + cx.total_tokens;
    const hitPct = state.seriesMode === 'claude' ? cl.cache_hit_pct : state.seriesMode === 'codex' ? cx.cache_hit_pct : d.cache_hit_pct;
    if (dayTot <= 0) {
      detailStrip.replaceChildren(
        h('strong', null, d.day.slice(5)),
        h('span', null, '休息日 · 0 消耗'),
        h('span', null, '命中率 —'),
      );
      return;
    }
    detailStrip.replaceChildren(
      h('strong', null, d.day.slice(5)),
      h('span', null, `合计 ${fmtTok(dayTot)}`),
      h('span', null, `Claude ${fmtTok(cl.total_tokens)} / Codex ${fmtTok(cx.total_tokens)}`),
      h('span', null, `命中率 ${fmtPct(hitPct)}`),
    );
  };

  const selectDay = dayStr => {
    state.selectedDay = dayStr;
    for (const btn of vizBox.querySelectorAll('[data-day-cell]')) {
      btn.classList.toggle('active', btn.dataset.dayCell === dayStr);
    }
    renderDetail(daily.find(d => d.day === dayStr));
  };

  const levelOf = (v, maxV) => {
    if (v <= 0) return 'lv0';
    const r = v / maxV;
    if (r < 0.25) return 'lv1';
    if (r < 0.5) return 'lv2';
    if (r < 0.78) return 'lv3';
    return 'lv4';
  };

  const renderViz = (scrollLeft = null) => {
    if (!daily.length) {
      vizBox.replaceChildren(h('p', { class: 'k-note' }, '暂无每日记录'));
      renderDetail(null);
      return;
    }
    if (state.chartView === 'heatmap') {
      const realMax = Math.max(...daily.map(valOf));
      const maxV = Math.max(1, realMax);
      const grid = h('div', { class: 'hm-u-heat' },
        daily.map(d => {
          const v = valOf(d);
          return h('button', {
            type: 'button',
            class: `hm-u-hcell ${levelOf(v, maxV)}${d.day === state.selectedDay ? ' active' : ''}`,
            'data-day-cell': d.day,
            'aria-label': `${d.day} ${fmtTok(v)}`,
            onclick: () => selectDay(d.day),
            onpointerenter: () => selectDay(d.day),
            onfocus: () => selectDay(d.day),
          }, d.day.slice(8));
        }),
      );
      const foot = h('div', { class: 'hm-u-foot' },
        h('span', null, `${daily[0].day.slice(5)} 至 ${daily.at(-1).day.slice(5)} · 峰值 ${fmtTok(realMax)}`),
        h('span', { class: 'hm-u-scale' }, '少', h('i', { class: 'l0' }), h('i', { class: 'l1' }), h('i', { class: 'l2' }), h('i', { class: 'l3' }), h('i', { class: 'l4' }), '多'),
      );
      vizBox.replaceChildren(grid, foot);
      renderDetail(daily.find(d => d.day === state.selectedDay));
      return;
    }

    const count = state.chartView === 'bars30' ? 30 : 14;
    const slice = daily.slice(-count);
    if (!slice.some(d => d.day === state.selectedDay)) {
      state.selectedDay = slice.at(-1)?.day || null;
    }
    const realMax = Math.max(...slice.map(valOf));
    const maxV = Math.max(1, realMax);
    const maxBarPx = 100;

    const bars = h('div', { class: `hm-u-bars${count > 14 ? ' is-30' : ''}` },
      slice.map(d => {
        const cl = safeProv(d.by_provider, 'claude').total_tokens;
        const cx = safeProv(d.by_provider, 'codex').total_tokens;
        const v = valOf(d);
        const cH = state.seriesMode === 'codex' ? 0 : (cl > 0 ? Math.max(2, Math.round((cl / maxV) * maxBarPx)) : 0);
        const xH = state.seriesMode === 'claude' ? 0 : (cx > 0 ? Math.max(2, Math.round((cx / maxV) * maxBarPx)) : 0);
        return h('button', {
          type: 'button',
          class: `hm-u-bcol${d.day === state.selectedDay ? ' active' : ''}`,
          'data-day-cell': d.day,
          'aria-label': `${d.day} ${fmtTok(v)}`,
          onclick: () => selectDay(d.day),
          onpointerenter: () => selectDay(d.day),
          onfocus: () => selectDay(d.day),
        },
          v > 0
            ? h('span', { class: 'hm-u-stack', 'aria-hidden': 'true' },
                cH > 0 ? h('i', { class: 'hm-u-seg-c', vars: { h: `${cH}px` } }) : null,
                xH > 0 ? h('i', { class: 'hm-u-seg-x', vars: { h: `${xH}px` } }) : null,
              )
            : h('span', { class: 'hm-u-zero', 'aria-hidden': 'true' }),
        );
      }),
    );

    const xs = h('div', { class: 'hm-u-xs' },
      h('span', null, slice[0].day.slice(5)),
      h('span', null, slice[Math.floor(slice.length / 2)].day.slice(5)),
      h('span', null, slice.at(-1).day.slice(5)),
    );

    const foot = h('div', { class: 'hm-u-foot' },
      h('span', { class: 'hm-u-legend' },
        state.seriesMode !== 'codex' ? h('span', null, h('i', { class: 'hm-u-dot c' }), 'Claude') : null,
        state.seriesMode !== 'claude' ? h('span', null, h('i', { class: 'hm-u-dot x' }), 'Codex') : null,
      ),
      h('span', null, `峰值 ${fmtTok(realMax)}`),
    );

    const scroller = h('div', { class: 'hm-u-chart-scroll' },
      h('div', { class: 'hm-u-chart-track' }, bars, xs));
    vizBox.replaceChildren(scroller, foot);
    requestAnimationFrame(() => { scroller.scrollLeft = scrollLeft ?? scroller.scrollWidth; });
    renderDetail(slice.find(d => d.day === state.selectedDay));
  };

  const viewSeg = makeSeg({
    label: '每日用量视图',
    attr: 'data-chart-switch',
    value: state.chartView,
    options: [['bars14', '14 天柱图'], ['bars30', '30 天柱图'], ['heatmap', '30 天热力图']],
    onChange: id => { state.chartView = id; renderViz(); },
  });

  const seriesSeg = makeSeg({
    label: '来源筛选',
    attr: 'data-series-btn',
    value: state.seriesMode,
    options: [['total', '合计'], ['claude', 'Claude'], ['codex', 'Codex']],
    onChange: id => { state.seriesMode = id; renderViz(); },
  });

  renderViz(previousScroll);

  bodyEl.replaceChildren(...[
    warnBar,
    h('section', null,
      h('div', { class: 'hm-u-sech' }, h('h3', null, '4 家实时配额'), h('span', null, '竖向对齐，对比剩余空间')),
      ledger,
    ),
    h('section', null,
      h('div', { class: 'hm-u-sech' }, h('h3', null, `Token 与${totalLabel(ov)}`), h('span', null, 'Claude + Codex 精确统计')),
      dualCards,
    ),
    h('p', { class: 'hm-u-note' }, payload.note || DEFAULT_NOTE),
    h('section', null,
      h('div', { class: 'hm-u-sech' }, h('h3', null, '每日用量'), viewSeg),
      h('div', { class: 'hm-u-vctrl' }, seriesSeg, h('span', { class: 'k-note' }, '悬停或点击柱体看当天明细')),
      detailStrip,
      vizBox,
    ),
  ].filter(Boolean));
}

// ===== 主页挂载入口 =====
export function mountUsageCard({ grid, alive, every, onLeave }) {
  let cardEl = null, bodyEl = null, staleEl = null, lastData = null;
  let drawer = null, leaving = false;
  let sent = 0, got = 0;

  const openDrawer = () => {
    if (!lastData || drawer?.dlg?.open) return;
    const state = { failed: !staleEl.hidden, chartView: 'bars14', seriesMode: 'total', selectedDay: lastData.daily?.at(-1)?.day || null };
    const subEl = h('div', { class: 'hm-u-dsub' });
    const dBody = h('div', { class: 'hm-u-dbody', 'data-scroll-ok': '1' });
    const closeBtn = h('button', {
      type: 'button',
      class: 'hm-u-dclose',
      'aria-label': '关闭抽屉',
      onclick: () => dlg.close(),
    }, k.icon('close'));

    const wrap = h('div', { class: 'hm-u-dwrap' },
      h('div', { class: 'hm-u-dgrab', 'aria-hidden': 'true' }),
      h('header', { class: 'hm-u-dhead' },
        h('div', { class: 'hm-u-dtitle' }, h('h2', null, 'AI 额度与 Token'), subEl),
        closeBtn,
      ),
      dBody,
    );

    const dlg = h('dialog', { class: 'k-sheet hm-usg-sheet', 'aria-label': 'AI 额度与 Token 明细' }, wrap);
    dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
    const finish = temporarySheet(() => dlg.close(), dlg);
    dlg.addEventListener('beforetoggle', e => { if (e.newState === 'closed') finish?.(); });
    dlg.addEventListener('close', () => {
      finish?.();
      dlg.remove();
      drawer = null;
      if (!leaving && alive() && cardEl?.isConnected && cardEl.checkVisibility()) {
        cardEl.focus({ preventScroll: true });
      }
    });

    renderDrawerBody({ bodyEl: dBody, subEl, payload: lastData, state });
    document.body.append(dlg);
    dlg.showModal();
    drawer = { dlg, bodyEl: dBody, subEl, state };
  };

  const ensureCard = () => {
    if (cardEl && cardEl.isConnected) return cardEl;
    staleEl = h('small', { class: 'hm-old', hidden: true }, '没更新到');
    bodyEl = h('div', { class: 'k-card-b' });
    const head = h('header', { class: 'k-card-h' },
      h('h2', null, 'AI 额度与 Token'),
      staleEl,
      h('span', { class: 'k-link' }, h('span', null, '明细'), k.icon('go')),
    );
    cardEl = h('section', {
      class: 'k-card hm-usage',
      'data-area': 'usage',
    }, head, bodyEl);
    cardEl.addEventListener('click', e => {
      if (!lastData || e.target.closest('button, a')) return;
      openDrawer();
    });
    cardEl.addEventListener('keydown', e => {
      if (!lastData || e.target !== cardEl) return;
      if (e.key === 'Enter' || e.key === ' ') {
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
    cardEl.setAttribute('tabindex', '0');
    cardEl.setAttribute('role', 'button');
    cardEl.setAttribute('aria-haspopup', 'dialog');
    const ov = displayedTotal(data);
    cardEl.setAttribute('aria-label', `AI 额度与 Token，${dayLabel(data.today)} ${fmtTok(data.today?.total_tokens)}，${totalLabel(ov)} ${fmtTok(ov.total_tokens)}，点击展开明细`);
    bodyEl.replaceChildren(...buildCardBody(data));
    if (drawer?.dlg?.open) {
      const { bodyEl, subEl, state } = drawer;
      const active = document.activeElement;
      const attr = bodyEl.contains(active) && ['data-act', 'data-chart-switch', 'data-series-btn', 'data-day-cell']
        .find(name => active.hasAttribute(name));
      state.failed = failed;
      renderDrawerBody({ bodyEl, subEl, payload: data, state });
      if (attr) bodyEl.querySelector(`[${attr}="${CSS.escape(active.getAttribute(attr))}"]`)?.focus({ preventScroll: true });
    }
  };

  const showFirstError = () => {
    ensureCard();
    staleEl.hidden = true;
    cardEl.removeAttribute('tabindex');
    cardEl.removeAttribute('role');
    cardEl.removeAttribute('aria-haspopup');
    cardEl.removeAttribute('aria-label');
    bodyEl.replaceChildren(k.errorState({ text: '读不到 AI 用量，稍后会自动再试', onRetry: refresh }));
  };

  const refresh = async () => {
    if (lastData?.today?.day && lastData.today.day !== ymd(new Date()) && !staleEl.hidden) {
      showData(lastData, true);
    }
    const my = ++sent;
    let res = null, data = null;
    try {
      res = await fetch('/api/usage/local?days=30', { cache: 'no-store', signal: AbortSignal.timeout(WAIT) });
      if (res.ok) data = await res.json().catch(() => null);
    } catch {
      res = null;
    }
    if (!alive() || my < got) return;
    got = my;

    if (res && res.status === 404) {
      unmount();
      return;
    }
    if (res && res.ok && data && data.enabled === false) {
      unmount();
      return;
    }
    if (res && res.ok && data && data.enabled === true && Array.isArray(data.quotas) && Array.isArray(data.daily)) {
      showData(data);
      return;
    }
    // 500 / 格式损坏 / 超时 / 断网兜底
    if (lastData) {
      showData(lastData, true);
    } else if (res && res.status >= 500) {
      showFirstError();
    }
  };

  every(refresh, REFRESH_MS);
  onLeave(() => {
    leaving = true;
    if (drawer?.dlg?.open) drawer.dlg.close();
  });

  const first = refresh();
  return { first, refresh };
}
