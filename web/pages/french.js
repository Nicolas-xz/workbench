// 法语页：打开即开口。主角是 5 秒听觉接话，其余白卡各用不同图形，点开就地展开五个练习台（接话、对聊、语岛、卡片、今日一说）。
// 接口和标点在 french-api.js，图形与基础件在 french-charts.js，识别和朗读在共用的 french-voice.js。做完重新取数，前端不自己加数字。
import { h, topBar, card, button, tag, segmented, emptyState, hideTip, sheet } from '../kit.js';
import { every, foldButton, onLeave } from '../app.js';
import { newRid } from '../ui.js';
import { api, canDictate, compareFrench, formatFrench } from '../french-api.js';
import { createFrenchRecognizer, hasFrenchVoice, speakFrench } from '../french-voice.js';
import {
  fIcon, btn, pill, shortDateLabel, countWords, isoToday, onControl,
  frEl, wholeFixes, renderDiffLine, saidLine, markedSaid,
  radialTimer, stageDial, voiceRing, splitWeekRing, labeledSparkline,
  ruleMatrix, segBreakdown, deckStack, errorDotScale,
} from '../french-charts.js';

// 正在交的记分、接话和「不要这句了」，和人离开台以后才知道没成的。放在页面外面：去了别的页再回来还说得出来，也不会把同一张再交一次
let sending = null;
let pending = []; // { kind: 'swap' | 'grade' | 'react', card, gid, said }
let lost = [];
let micBlocked = false;
const UNDO_SEC = 5;
const reactWait = id => pending.some(d => d.kind === 'react' && d.card.id === id);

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

  let voicesIn = false;
  const env = {
    get hasMic() { return canDictate(); },
    get hasVoice() { return !!window.speechSynthesis; },
    get hasFrench() { return hasFrenchVoice() || (!voicesIn && !!window.speechSynthesis); },
  };

  let today = null, packs = null, loadError = '';
  let activePack = null, reactOffset = 0, chatMode = 'chat', scenarioId = null, islandId = null;
  let stage = null, mobileTab = 'react', narrowTab = 'practice';
  const keptChunks = new Set(), missedChunks = new Set();

  const activeTimers = new Set(), activeTimeouts = new Set();
  let keyHandler = null, noticeEl = null, sheetNote = null, drop = null;
  let genPollId = 0, staleList = false, left = false;
  let mic = null, voice = null, memo = null, playing = null;
  const coached = new Map(), memos = new Map();

  const isAlive = () => !left && root.isConnected;
  const setManagedInterval = (fn, ms) => {
    const id = setInterval(() => {
      if (!isAlive()) { clearInterval(id); activeTimers.delete(id); return; }
      fn();
    }, ms);
    activeTimers.add(id);
    return id;
  };
  const clearManagedInterval = id => { if (id) { clearInterval(id); activeTimers.delete(id); } };
  const setManagedTimeout = (fn, ms) => {
    const id = setTimeout(() => { activeTimeouts.delete(id); if (isAlive()) fn(); }, ms);
    activeTimeouts.add(id);
    return id;
  };
  const clearManagedTimeout = id => { if (id) { clearTimeout(id); activeTimeouts.delete(id); } };
  const stopMic = () => { const m = mic; mic = null; m?.destroy(); m?.onCut?.(); };
  const stopPlay = () => { const p = playing; playing = null; p?.audio.pause(); p?.show(); };
  const stopVoice = () => {
    const v = voice;
    voice = null;
    window.speechSynthesis?.cancel();
    if (!v) return;
    [sheetNote, noticeEl].forEach(el => { if (el?.dataset.saying) el.hidden = true; });
    v.onState?.('cut');
  };
  const stopSound = () => { stopMic(); memo?.stop(); stopPlay(); stopVoice(); };
  const stopTimers = () => {
    stopSound();
    activeTimers.forEach(clearInterval); activeTimers.clear();
    activeTimeouts.forEach(clearTimeout); activeTimeouts.clear();
  };
  const unbindKeys = () => { if (keyHandler) { removeEventListener('keydown', keyHandler); keyHandler = null; } };

  const onHide = () => { if (document.visibilityState === 'hidden') commitDrop(); else freshen(); };
  document.addEventListener('visibilitychange', onHide);
  const onVoices = () => { voicesIn = true; paintEnv(); };
  window.speechSynthesis?.addEventListener?.('voiceschanged', onVoices);
  const voiceWait = setTimeout(onVoices, 2000);

  let held = false;
  const onFocusIn = e => { if (!e.target.closest('dialog, .k-toast')) held = root.contains(e.target); };
  const onBlankDown = e => { if (!e.target.closest('dialog, .k-toast, button, a[href], input, textarea, select, summary, label, [tabindex]')) held = false; };
  document.addEventListener('focusin', onFocusIn);
  document.addEventListener('pointerdown', onBlankDown);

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

  // 焦点恢复：重绘后把焦点落到指定元素；原来在本页、被重绘弄丢了，就落到当前主操作
  const FOCUS_FALLBACKS = ['[data-stage][tabindex]', '[data-stage] .k-btn.primary', '[data-stage] [data-role="stage-back"]', '.fr-hero-go', '.k-btn.primary', '.k-state button', '[data-stage] button', '.fr-grid button'];
  function restoreFocus(selector) {
    queueMicrotask(() => {
      if (!isAlive()) return;
      if (selector) {
        const target = root.querySelector(selector);
        if (target?.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })) {
          target.focus({ preventScroll: true });
          return;
        }
      }
      if (held && (!document.activeElement || document.activeElement === document.body)) {
        FOCUS_FALLBACKS.flatMap(q => [...root.querySelectorAll(q)])
          .find(e => !e.disabled && e.checkVisibility({ visibilityProperty: true }))
          ?.focus({ preventScroll: true });
      }
    });
  }

  // 带焦点恢复与底部粘性提示的弹层封装（A16/A17），统一包 .pg-french.fr-pick-list
  function openSheet({ title, kids, cls = '', returnFocusSelector = null }) {
    const opener = document.activeElement;
    const body = h('div', { class: ['pg-french fr-pick-list', cls].filter(Boolean).join(' ') }, ...kids.filter(Boolean));
    const d = sheet({ title, body });
    const note = h('p', { class: 'fr-notice fr-sheet-note', role: 'status', hidden: true });
    body.append(note);
    sheetNote = note;
    d.addEventListener('close', () => {
      if (sheetNote === note) sheetNote = null;
      if (voice?.box === d) stopVoice();
      queueMicrotask(() => {
        if (!isAlive()) return;
        const t = returnFocusSelector && root.querySelector(returnFocusSelector);
        if (t) t.focus({ preventScroll: true });
        else if (opener?.isConnected) opener.focus({ preventScroll: true });
        else restoreFocus();
      });
    });
    return d;
  }

  const syncTa = (scope, sel, t) => {
    const ta = typeof sel === 'string' ? scope.querySelector(sel) : sel;
    if (ta?.isConnected) { ta.value = t; ta.scrollTop = ta.scrollHeight; }
  };
  const pickRow = (label, note, onclick, { on = false, role = null } = {}) => h(
    'button',
    { type: 'button', 'data-role': role, class: `fr-pick-row ${on ? 'on' : ''}`, onclick },
    h('b', null, label),
    note && h('span', { class: 'k-note' }, note),
  );
  const listRows = (list, curId, onPick, bodyOf, role = null) => list.map(item => h(
    'button',
    { type: 'button', 'data-role': role, class: `fr-pick-row ${item.id === curId ? 'on' : ''}`, onclick: () => onPick(item) },
    ...bodyOf(item),
  ));
  const islandRows = (curId, onPick, role = null) => listRows(packs.islands, curId, onPick, item => [
    h('div', { class: 'fr-pick-main' }, h('b', null, item.zh), frEl('span', item.fr, { class: 'k-note' })),
    h('p', { class: 'k-note' }, item.prompt),
  ], role);
  const scenarioRows = (curId, onPick, role = null) => listRows(packs.scenarios, curId, onPick, item => [
    h('div', { class: 'fr-pick-main' }, h('b', null, item.title_zh), frEl('span', item.title_fr, { class: 'k-note' }), h('span', { class: 'k-note' }, item.partner)),
    frEl('p', item.opener_fr, { class: 'fr-pick-fr' }),
  ], role);
  const detailSheet = (title, returnFocusSelector, ...kids) => openSheet({ title, returnFocusSelector, cls: 'fr-detail-sheet', kids });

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
    if (!(bad && el === sheetNote)) el.timer = setTimeout(() => { el.hidden = true; }, 3600);
  }

  function pickRotatedScenario(list, recent = []) {
    if (!list?.length) return null;
    if (!recent.length) return list[0];
    const fresh = list.filter(s => !recent.includes(s.id));
    const pool = fresh.length ? fresh : (list.length > 1 ? list.filter(s => s.id !== recent[0]) : list);
    const dayNo = Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / 864e5);
    return pool[dayNo % pool.length] || list[0];
  }
  const pickRotatedIsland = list => (list?.length ? list[new Date().getDate() % list.length] || list[0] : null);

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
      if (!packs.packs.some(pk => pk.id === activePack)) activePack = packs.start_pack || packs.packs[0]?.id || 'gym';
      if (!scenarioId || !packs.scenarios.some(s => s.id === scenarioId)) scenarioId = pickRotatedScenario(packs.scenarios, packs.recent_chat_ids)?.id || packs.scenarios[0]?.id;
      if (!islandId || !packs.islands.some(i => i.id === islandId)) islandId = pickRotatedIsland(packs.islands)?.id || packs.islands[0]?.id;
      if (stage && !stage.packId) stage.packId = activePack;
      return true;
    } catch (err) {
      if (n !== asked) return latest;
      loadError = whyOf(err);
      return false;
    }
  }

  async function freshen() {
    if (!today && !loadError) return;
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

  // ===== 失败提示与可靠提交 =====
  const whyOf = err => (/[\u4e00-\u9fff]/.test(err?.message || '') ? err.message : '没连上');
  function makeFault() {
    const el = h('div', { class: 'fr-fault', role: 'alert', hidden: true });
    el.show = (text, retry) => {
      el.replaceChildren(h('p', null, text), retry ? btn('再试一次', () => { el.clear(); retry(); }, { small: true, icon: 'redo' }) : '');
      el.hidden = false;
    };
    el.clear = () => { el.hidden = true; el.replaceChildren(); };
    return el;
  }
  const faultEl = makeFault();
  const clearFault = () => { staleList = false; faultEl.clear(); stage?.owe?.(); };
  const lostText = list => `${list.map(d => `「${d.card.front}」${{ grade: '的分没记上', react: '这句没记上', swap: '没换掉' }[d.kind]}`).join('，')}：${list[0].why}`;

  async function ask(call) {
    try {
      const res = await call();
      return res?.ok !== false ? { res: res || {} } : { why: res.why || 'AI 没答上来' };
    } catch (err) {
      return { why: whyOf(err), status: err.status };
    }
  }
  async function submit(call, onFail, fault = faultEl) {
    if (fault === faultEl) clearFault(); else fault.clear();
    const at = stage;
    const { res, why } = await ask(call);
    if (stage !== at) return null;
    if (res) return res;
    if (isAlive()) onFail(why);
    return null;
  }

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
  const ridFor = (kind, id, same) => lost.find(d => d.kind === kind && d.card.id === id && d.day === isoToday() && same(d))?.rid || newRid();

  async function deliver(d) {
    const { card: c, kind, gid } = d;
    const got = await ask(() => (
      kind === 'react' ? api.postReactionDone({ id: c.id, said: d.said, request_id: d.rid })
        : kind === 'grade' ? api.postCardGrade({ id: c.id, grade: gid, request_id: d.rid })
          : api.postCardSwap({ id: c.id })
    ));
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

  async function reload(lead = '已记下，列表没刷新') {
    if (await refreshData()) return;
    showStale(lead);
  }
  const isOld = () => !!loadedDay && loadedDay !== isoToday();
  function showStale(lead) {
    const [, m, d] = loadedDay.split('-').map(Number);
    faultEl.show(`${lead}：${loadError}${isOld() ? `。现在看的是 ${m} 月 ${d} 日的数` : ''}`, async () => { await reload(lead); if (!stage) renderApp(); });
    staleList = true;
    stage?.owe?.();
  }
  async function goHome(focusSelector = null) {
    stopTimers();
    unbindKeys();
    stage = null;
    clearFault();
    renderApp(focusSelector);
    await sending;
    await reload('列表没刷新，先看着上次的');
    if (!stage && isAlive()) { repaintHome(focusSelector); showLost(); }
  }
  function watchGenerating() {
    clearInterval(genPollId);
    if (!packs?.generating) return;
    genPollId = setInterval(async () => {
      if (!isAlive()) { clearInterval(genPollId); return; }
      if (stage) return;
      await refreshData();
      if (!packs?.generating) {
        clearInterval(genPollId);
        if (!stage && isAlive()) { reactOffset = 0; renderApp(); showNotice('今天的新接话句换上了'); }
      }
    }, 15000);
  }

  const packPool = (packId = activePack) => {
    const list = packs.reactions.filter(r => r.pack === packId);
    return list.length ? list : packs.reactions;
  };
  const orderedForHome = (packId = activePack) => {
    const pool = packPool(packId), over = r => r.done || reactWait(r.id);
    return [...pool.filter(r => !over(r)), ...pool.filter(over)];
  };
  const orderedForStage = (packId = activePack) => {
    const pool = packPool(packId);
    return [...pool.filter(r => r.done), ...pool.filter(r => !r.done)];
  };
  const currentReaction = (packId = activePack) => {
    const ordered = orderedForHome(packId);
    return ordered[reactOffset % ordered.length];
  };

  // ===== 朗读、听写、录原声 =====
  function say(text, slow = false, onState = null, quiet = false) {
    stopSound();
    const mine = voice = { onState, box: document.querySelector('dialog[open]') };
    const mute = why => { showNotice(why, true); onState?.('mute'); };
    if (!env.hasVoice) { voice = null; mute('这个浏览器不能朗读，看着字念'); return; }
    if (!quiet) { showNotice(slow ? '慢速朗读' : '朗读'); noteEl().dataset.saying = text; }
    onState?.('playing');
    const began = Date.now();
    const end = () => {
      if (voice !== mine || !isAlive()) return;
      voice = null;
      if (Date.now() - began < 120) mute('没放出声音，看着字念，或再点一次');
      else onState?.('done');
    };
    speakFrench(text, { rate: slow ? 0.72 : 0.94, onEnd: end });
    setManagedTimeout(end, 5000 + text.length * 160);
  }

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
  const memoBtns = (key, repaint, focusId, cls) => (window.MediaRecorder && navigator.mediaDevices ? [
    memos.has(key) && memo?.key !== key && btn(playing ? '停' : '听自己', () => playMemo(key, () => repaint(`[data-focus-id="${focusId}"]`)), { kind: '', cls: playing ? cls.replace('fr-pc-only', '') : cls, icon: 'ear', focusId }),
    btn(memo?.key === key ? '录好了' : memos.has(key) ? '重录原声' : '录原声', () => recordMemo(key, () => repaint(`[data-focus-id="${focusId}-rec"]`)), { kind: '', cls: memo?.key === key ? cls.replace('fr-pc-only', '') : cls, icon: 'mic', focusId: `${focusId}-rec` }),
  ].filter(Boolean) : []);

  async function keepChunk(c, el, ctx = '') {
    if (el) { el.disabled = true; el.textContent = '收下中'; }
    try {
      await api.postChunk({ fr: c.fr, zh: c.zh, ctx });
      keptChunks.add(c.fr);
      missedChunks.delete(c.fr);
      if (el) { el.disabled = true; el.textContent = '已收下'; }
      showNotice('已收进「我的句子」，明天回来考你');
    } catch {
      missedChunks.add(c.fr);
      if (el) { el.disabled = false; el.textContent = '没收下，重试'; }
      showNotice('没收下，点那句旁边的重试', true);
    }
  }

  // ===== 五个台共用的外壳、版面、按键与跟读 =====
  const GRADE_ZH = { again: '又错了', hard: '差一点', good: '会了' };
  const hasKeys = () => !matchMedia('(max-width: 820px)').matches;

  function fit(wrap) {
    wrap.removeAttribute('data-fit');
    const b = wrap.querySelector('.fr-foot-end')?.parentElement;
    if (!b) return;
    const over = () => [b, ...b.querySelectorAll('.fr-res-grid, .fr-res-col, .fr-grow, .fr-cmp')].some(e => e.clientHeight && e.scrollHeight > e.clientHeight + 1);
    for (const level of ['1', '1 2', '1 2 3', '1 2 3 4']) { if (!over()) return; wrap.setAttribute('data-fit', level); }
  }

  // 统一练习台壳子：集中处理 Esc 退台、弹层/输入态保护（A16）与溢出自适应
  function createStage({ name, label, leave, extraCls = '', tabbable = true, onKey = null, autoFit = true, attrs = {} }) {
    const wrap = h('section', {
      class: ['fr-stage-shell', extraCls].filter(Boolean).join(' '),
      'data-stage': name,
      tabindex: tabbable ? -1 : null,
      'aria-label': label,
      ...attrs,
    });
    keyHandler = e => {
      if (!isAlive()) { unbindKeys(); return; }
      if (document.querySelector('dialog[open]') || e.target.closest?.('textarea, input')) return;
      if (e.key === 'Escape') { e.preventDefault(); leave(); return; }
      onKey?.(e);
    };
    addEventListener('keydown', keyHandler);
    if (autoFit) new ResizeObserver(() => fit(wrap)).observe(wrap);
    return {
      wrap,
      mount(header, content, focusSelector = null, doFit = autoFit) {
        wrap.replaceChildren(header, content);
        if (doFit) fit(wrap);
        restoreFocus(focusSelector);
      },
      mountTwoCol(header, topHero, panelBody, { panelCls = '', focusSelector = null, doFit = autoFit } = {}) {
        wrap.replaceChildren(header, h('div', { class: 'fr-st-2col' }, topHero, card({ className: ['fr-st-panel', panelCls].filter(Boolean).join(' '), body: panelBody })));
        if (doFit) fit(wrap);
        restoreFocus(focusSelector);
      },
    };
  }

  // 5 秒放射圆盘统一倒计时（首页主卡、接话台听完预览、接话台开口倒计时共用）
  function startFiveSec(getDial, { fromTs = 0, onTick = null, stopAtZero = true } = {}) {
    let sec = 5.0;
    if (!fromTs) getDial()?.update(sec, true, '秒内接话');
    const id = setManagedInterval(() => {
      sec = fromTs ? Math.max(0, +(5.0 - (Date.now() - fromTs) / 1000).toFixed(1)) : Math.max(0, +(sec - 0.1).toFixed(1));
      onTick?.(sec);
      getDial()?.update(sec, sec > 0, sec > 0 ? '秒内接话' : '时间到', sec <= 0 ? '0' : null);
      if (stopAtZero && sec <= 0) clearManagedInterval(id);
    }, 100);
    return id;
  }

  const resCol = (cls, ...kids) => h('div', { class: ['fr-res-col', cls].filter(Boolean).join(' ') }, ...kids.filter(Boolean));

  const stageHead = (leave, cls, ...kids) => h(
    'header',
    { class: ['fr-st-head', cls].filter(Boolean).join(' ') },
    btn('退出', leave, { small: true, icon: 'back', role: 'stage-back' }),
    ...kids,
  );
  const cmpCol = (title, headExtras, ...content) => h(
    'div', { class: 'fr-cmp-col' },
    h('div', { class: 'fr-cmp-h' }, h('h3', null, title), ...headExtras.filter(Boolean)),
    ...content.filter(Boolean),
  );
  const sayPad = ({ dial, input, foot, extra = null }) => h(
    'div', { class: 'fr-pad' },
    dial,
    h('div', { class: 'fr-pad-main' }, input, extra, faultEl, h('div', { class: 'fr-pad-foot' }, ...[foot].flat().filter(Boolean))),
  );

  function quietPaint(wrap, paint, fallback) {
    if (wrap.matches(':active')) { setTimeout(() => wrap.isConnected && quietPaint(wrap, paint, fallback), 50); return; }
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
        const b = root.querySelector('[data-focus-id="shadow-mic"]');
        if (b) { b.lastChild.textContent = sh.text ? '重念' : '开始念'; b.classList.replace('primary', 'secondary'); }
      },
    });
    if (sh.on) repaint();
  }
  function shadowPane(sh, target, repaint, again) {
    if (sh.diff) {
      return [
        h('div', { class: 'fr-cmp-h' }, h('h3', null, '你跟读的'), scoreTag(sh.diff), btn('再跟一遍', again, { small: true, icon: 'redo' })),
        saidLine(sh.diff),
      ];
    }
    const warn = h('p', { class: 'fr-warn', role: 'status', hidden: !sh.err }, sh.err || '先念一遍，或把念的写进来');
    const ta = h('textarea', { class: 'fr-st-input', lang: 'fr', 'data-role': 'shadow-said', 'aria-label': '你跟读的内容', placeholder: '跟着念，念到的字出现在这里', oninput: e => { sh.text = e.target.value; if (sh.on) stopMic(); } });
    ta.value = sh.text;
    return [
      h('div', { class: 'fr-cmp-h' }, h('h3', null, '跟着念一遍'),
        btn(sh.on ? '念完了' : sh.text ? '重念' : '开始念', () => shadowListen(sh, repaint), { kind: sh.on ? 'primary' : 'secondary', small: true, icon: 'mic', focusId: 'shadow-mic' }),
        btn('核对跟读', () => {
          stopMic(); sh.on = false;
          if (!sh.text.trim()) { warn.hidden = false; return; }
          sh.diff = compareFrench(sh.text, target);
          repaint();
        }, { kind: 'primary', small: true })),
      ta,
      warn,
    ];
  }

  const hearBtn = (text, slow = false, label = slow ? '慢速' : '听') => btn(label, () => say(text, slow), { small: true, icon: 'spk' });
  const keepBtn = (c, ctx) => btn(keptChunks.has(c.fr) ? '已收下' : missedChunks.has(c.fr) ? '没收下，重试' : '收下', e => keepChunk(c, e.currentTarget, ctx), { small: true, disabled: keptChunks.has(c.fr) });
  const lineRow = (fr, note, btns, role = null) => h('div', { class: 'fr-line', 'data-role': role },
    h('div', { class: 'fr-line-t' }, typeof fr === 'string' ? frEl('p', fr, { class: 'fr-line-fr' }) : fr, note && h('p', { class: 'fr-line-n' }, note)),
    h('div', { class: 'fr-rep-btns' }, ...btns),
  );
  const fauteRows = (list, role = null) => wholeFixes(list).map(f => lineRow(
    h('p', { class: 'fr-line-fr', lang: 'fr' }, h('s', { class: 'miss' }, formatFrench(f.faux)), ' ', h('ins', { class: 'fix' }, formatFrench(f.correct))),
    f.pourquoi, [hearBtn(f.correct)], role,
  ));
  const pronRow = pr => h('div', { class: 'fr-line fr-pron-row' },
    h('div', { class: 'fr-line-t' }, h('p', { class: 'fr-line-fr' }, frEl('b', pr.word), ' ', h('code', null, pr.ipa)), h('p', { class: 'fr-line-n' }, `${pr.issue}；${pr.tip}`)),
    h('div', { class: 'fr-rep-btns' }, hearBtn(pr.word, false, '原速'), hearBtn(pr.word, true)),
  );
  const lineSec = (title, rows, side = null) => (rows.length ? h('section', { class: 'fr-lines' }, h('div', { class: 'fr-cmp-h' }, h('h3', null, title), side), ...rows) : null);
  const scoreTag = diff => tag({ text: `匹配度 ${diff.score}%`, tone: diff.score >= 75 ? 'up' : 'accent' });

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
    const isIsland = chatMode === 'island';
    const box = openSheet({
      title: isIsland ? '换一个今日语岛主题' : '换一个对聊场景',
      returnFocusSelector: '[data-role="switch-scene"]',
      kids: isIsland
        ? islandRows(islandId, item => { islandId = item.id; box.close(); renderApp('[data-role="switch-scene"]'); }, 'island-pill')
        : scenarioRows(scenarioId, item => { scenarioId = item.id; box.close(); renderApp('[data-role="switch-scene"]'); }, 'scenario-opt'),
    });
  }

  const envEl = h('span', { class: 'fr-env' });
  function paintEnv() {
    const text = [
      !env.hasMic ? '不能语音识别，可打字' : micBlocked && '麦克风没给权限',
      !env.hasFrench && '没有法语语音',
    ].filter(Boolean).join('，');
    if (envEl.textContent === text) return;
    envEl.replaceChildren(text && tag({ text, tone: 'down' }));
  }

  const STAGE_BUILDERS = { react: buildReactStage, chat: buildChatStage, island: buildIslandStage, cards: buildCardsStage, speak: buildSpeakStage };

  function renderApp(focusSelector = null) {
    if (stage !== drop?.at) commitDrop();
    stopTimers();
    unbindKeys();
    hideTip();

    noticeEl = h('span', { class: 'fr-notice', role: 'status', hidden: true });
    const statusParts = [noticeEl, envEl, packs?.generating && tag({ text: '正在生成今日新句', tone: 'accent' })].filter(Boolean);
    paintEnv();

    const topActions = !stage && today && packs
      ? [button({ label: '今日一说', kind: 'secondary', small: true, onClick: () => { stage = { type: 'speak' }; renderApp('[data-stage="speak"] .k-btn.primary'); } })]
      : [];

    const top = topBar({ lead: foldButton(), title: '法语', note: '开口优先，每周 5 天', status: statusParts, actions: topActions });

    if (!today || !packs) {
      if (!loadError) {
        root.replaceChildren(top, h('div', { class: 'fr-err-page' }, card({ title: '读取中', state: 'loading' })));
        return;
      }
      root.replaceChildren(top, h('div', { class: 'fr-err-page' }, card({
        title: '法语练习',
        state: 'error',
        message: `读不到法语练习：${loadError}`,
        onRetry: async () => {
          const ok = await refreshData();
          if (!isAlive()) return;
          renderApp(ok ? '.fr-hero-go' : null);
          if (ok) showNotice('已重新载入法语练习');
        },
      })));
      restoreFocus(focusSelector);
      return;
    }

    if (stage) {
      root.replaceChildren(top, h('div', { class: 'fr-stage-wrap' }, (STAGE_BUILDERS[stage.type] || buildSpeakStage)()));
      restoreFocus(focusSelector);
      return;
    }

    const viewSwitch = h('div', { class: 'fr-switches' },
      h('div', { class: 'fr-sw-narrow' }, segmented({
        label: '切换区域', value: narrowTab,
        options: [{ id: 'practice', label: '今日开口' }, { id: 'progress', label: '本周进展' }],
        onChange: v => { narrowTab = v; bodyWrap.dataset.narrow = v; fitHome(grid); },
      })),
      h('div', { class: 'fr-sw-mobile' }, segmented({
        label: '切换视图', value: mobileTab,
        options: [{ id: 'react', label: '接话' }, { id: 'chat', label: '对聊' }, { id: 'progress', label: '进展' }],
        onChange: v => { mobileTab = v; bodyWrap.dataset.mobile = v; fitHome(grid); },
      })),
    );

    const grid = h('div', { class: 'fr-grid' },
      buildHeroCard(), buildChatCard(), buildWeekCard(), buildRateCard(),
      buildTodayActCard(), buildDueCard(), buildRulesCard(), buildFocusCard(), buildMiniDueBar(),
    );
    const bodyWrap = h('div', { class: 'fr-body', 'data-narrow': narrowTab, 'data-mobile': mobileTab }, viewSwitch, faultEl, grid);
    root.replaceChildren(top, bodyWrap);

    const ro = new ResizeObserver(() => fitHome(grid));
    ro.observe(grid);
    ro.observe(grid.querySelector('[data-area="hero"]'));
    dueHeld = false;
    grid.addEventListener('focusin', e => { dueHeld = !!e.target.closest('.fr-due-card, .fr-due-mini'); });
    grid.addEventListener('focusout', e => { if (e.target.checkVisibility()) dueHeld = false; });
    watchGenerating();
    restoreFocus(focusSelector);
  }

  let dueHeld = false;
  function fitHome(grid) {
    const body = grid.parentElement, at = body.scrollTop;
    delete grid.dataset.tall;
    fitDue(grid);
    const over = e => e.checkVisibility() && e.scrollHeight > e.clientHeight + 1;
    if (over(grid) || [...grid.children].some(c => c.dataset.area !== 'due' && over(c))) grid.dataset.tall = '';
    body.scrollTop = at;
  }
  function fitDue(grid) {
    const due = grid.querySelector('[data-area="due"]'), mini = grid.querySelector('.fr-due-mini');
    const over = (sel, spare) => { const e = due.querySelector(sel); return e.scrollHeight > e.clientHeight + spare; };
    const now = document.activeElement;
    const focused = due.contains(now) || now === mini || (dueHeld && now === document.body);
    dueHeld = focused;
    grid.removeAttribute('data-due-fit');
    if (over('.fr-deck-vis', 6)) {
      grid.setAttribute('data-due-fit', '1');
      if (over('.k-card-b', 4)) grid.setAttribute('data-due-fit', '2');
    }
    if (focused) (due.checkVisibility() ? due.querySelector('button') : mini).focus({ preventScroll: true });
  }

  function buildMiniDueBar() {
    const n = today.cards.length;
    return h('button', {
      type: 'button', class: 'k-card fr-due-mini', 'data-area': 'due-mini',
      onclick: () => {
        if (!n) { showNotice('今日待练卡片已清完'); return; }
        stage = { type: 'cards' }; renderApp('[data-stage="cards"]');
      },
    },
      h('span', { class: 'fr-due-mlbl' }, `待练 ${n} 张`),
      h('span', { class: 'k-note' }, n ? `约 ${today.minutes} 分钟` : (today.done > 0 ? '今日已清完' : '暂无到期')),
      h('span', { class: 'k-link' }, h('span', null, n ? '开始复习' : (today.done > 0 ? '已清完' : '暂无')), fIcon('play')),
    );
  }

  // ===== 首页 8 张卡 =====
  function buildHeroCard() {
    const pack = packs.packs.find(p => p.id === activePack) || packs.packs[0];
    const items = packs.reactions.filter(r => r.pack === pack.id);
    const doneCount = items.filter(r => r.done).length;
    const item = currentReaction(pack.id);
    const allDone = items.length > 0 && doneCount >= items.length;
    const isLongFr = item.prompt_fr.split(/\s+/).length >= 16;

    let heroTickId = 0;
    const dialEl = radialTimer({ total: 5, left: 5, ticks: 24, onSolid: true, customNum: allDone ? `${items.length} 句` : null, label: allDone ? '今日完成' : '秒内接话' });
    const startCountdown = () => { clearManagedInterval(heroTickId); heroTickId = startFiveSec(() => dialEl); };

    const packRow = h('div', { class: 'fr-hero-packs', role: 'tablist', 'aria-label': '接话场景包' },
      ...packs.packs.map(pk => pill(pk.zh, () => { activePack = pk.id; reactOffset = 0; renderApp(`[data-focus-id="pack-${pk.id}"]`); }, {
        on: pk.id === pack.id, cls: 'fr-hpill', role: 'tab', dataRole: 'pack-tab', focusId: `pack-${pk.id}`, 'aria-selected': String(pk.id === pack.id),
      })),
    );

    return card({
      solid: true, area: 'hero', className: `fr-hero ${isLongFr ? 'is-long-card' : ''}`,
      body: [
        h('div', { class: 'fr-hero-top' }, packRow, h('span', { class: 'fr-hero-prog' }, `已接 ${doneCount} / ${items.length}`)),
        h('div', { class: 'fr-hero-mid' },
          h('div', { class: 'fr-hero-copy' },
            h('p', { class: 'fr-hero-ctx' }, `${pack.desc}（${items.length} 句）`),
            h('p', { class: 'fr-hero-ctx' }, item.ctx),
            frEl('p', `« ${item.prompt_fr} »`, { class: `fr-hero-fr ${isLongFr ? 'is-long' : ''}` }),
            h('p', { class: 'fr-hero-zh', 'data-role': 'hero-zh' }, item.prompt_zh),
          ),
          dialEl,
        ),
        h('div', { class: 'fr-hero-acts' },
          btn(allDone ? '再接一轮' : '开始接话', () => { stage = { type: 'react', packId: pack.id, reactionId: item.id, step: 'listen' }; renderApp('[data-stage="react"] .k-btn.primary'); }, { kind: '', cls: 'fr-hero-go', icon: 'play', focusId: 'hero-start' }),
          btn('听原句', () => { clearManagedInterval(heroTickId); say(item.prompt_fr, false, st => { if (st === 'done') startCountdown(); }); }, { kind: '', cls: 'fr-hero-ghost', icon: 'spk' }),
          btn('换一张', () => { reactOffset += 1; renderApp('[data-focus-id="hero-swap"]'); }, { kind: '', cls: 'fr-hero-ghost', icon: 'swap', focusId: 'hero-swap' }),
        ),
      ],
    });
  }

  function buildChatCard() {
    const modeSwitch = segmented({
      label: '对聊或语岛', value: chatMode,
      options: [{ id: 'chat', label: '场景对聊' }, { id: 'island', label: '今日语岛' }],
      onChange: v => { chatMode = v; renderApp('[data-area="chat"] .k-seg button[aria-pressed="true"]'); },
    });
    const isIsland = chatMode === 'island';
    const isl = isIsland && (packs.islands.find(x => x.id === islandId) || packs.islands[0]);
    const sc = !isIsland && (packs.scenarios.find(s => s.id === scenarioId) || packs.scenarios[0]);
    const ctaLabel = isIsland ? '讲今日故事' : (packs.today.chat_turns > 0 ? '继续对聊' : '开始对聊');
    const goStage = () => {
      stage = isIsland ? { type: 'island', islandId: isl.id } : { type: 'chat', scenarioId: sc.id };
      renderApp(isIsland ? '[data-stage="island"] textarea' : '[data-stage="chat"] .fr-hero-go');
    };
    const isLong = !isIsland && (sc.title_zh.length > 15 || (sc.partner || '').length > 26 || sc.opener_fr.length > 90);

    return card({
      title: isIsland ? '今日语岛' : '真场景对聊',
      action: modeSwitch, area: 'chat', className: `fr-chat-card ${isLong ? 'is-long-card' : ''}`,
      body: [
        h('div', { class: 'fr-chat-scrow' },
          h('div', { class: 'fr-chat-meta' },
            h('b', { class: 'fr-chat-title' }, isIsland ? isl.zh : sc.title_zh),
            isIsland ? frEl('p', isl.fr, { class: 'k-note fr-chat-partner' }) : (sc.partner && h('p', { class: 'k-note fr-chat-partner' }, `对方：${sc.partner}`)),
          ),
          btn(isIsland ? '换主题' : '换场景', openScenarioPicker, { small: true, role: 'switch-scene' }),
        ),
        h('div', { class: 'fr-chat-quote' },
          !isIsland && frEl('p', `« ${sc.opener_fr} »`, { class: 'fr-chat-fr' }),
          h('p', { class: 'fr-chat-zh' }, isIsland ? isl.prompt : sc.opener_zh),
        ),
        h('div', { class: 'fr-chat-foot' },
          voiceRing({ large: true, label: ctaLabel, onClick: goStage }),
          h('div', { class: 'fr-chat-cta' },
            h('p', { class: 'fr-chat-goal' }, isIsland ? '1 分钟真实小事，生成 30 秒地道口语版' : '6 轮不打断对话，聊完提炼 3 句地道金句'),
            btn(ctaLabel, goStage, { kind: 'primary' }),
          ),
        ),
      ],
    });
  }

  function buildWeekCard() {
    const week = packs.week?.length ? packs.week : today.week;
    const doneDays = week.filter(d => d.done).length;
    const leftDone = (packs.today.reactions_done || 0) > 0 || (!today.cards.length && today.done > 0);
    const rightDone = (packs.today.chat_turns || 0) > 0 || (packs.today.islands_done || 0) > 0 || (today.spoke || 0) > 0;
    return card({
      title: '一周练了几天', note: doneDays >= 5 ? '本周目标达成' : '漏一天不清零',
      action: h('div', { class: 'fr-wk-num' }, h('b', null, `${doneDays} / 5`), h('small', null, ' 天')),
      area: 'week', className: 'fr-week-card',
      body: [
        splitWeekRing(week, { todayIso: isoToday(), leftDone, rightDone }),
        h('div', { class: 'fr-wk-leg' },
          h('span', null, h('i', { class: 'sw-on' }), '已做到'),
          h('span', null, h('i', { class: 'sw-off' }), '还没做'),
          h('span', { class: 'fr-wk-hint' }, '今天左半接话卡片，右半对聊语岛'),
        ),
      ],
    });
  }

  function buildRateCard() {
    const rates = today.progress.rate, known = rates.filter(r => r.taux != null);
    if (!known.length) return card({ title: '每百词错几个', note: '近 6 周', area: 'rate', className: 'fr-rate-card', body: emptyState({ text: '还没有错误记录' }) });
    const last = known.at(-1), prev = known.length > 1 ? known.at(-2) : null;
    const diff = prev ? +(last.taux - prev.taux).toFixed(1) : 0;
    const gaps = rates.length - known.length, current = last === rates.at(-1);
    const than = !prev ? '' : current && prev === rates.at(-2) ? '比上周' : `比 ${shortDateLabel(prev.week)} 那周`;
    const diffTag = prev
      ? tag({ text: diff < 0 ? `${than}少 ${Math.abs(diff)}` : diff > 0 ? `${than}多 ${diff}` : `${than}持平`.replace('比', '与'), tone: diff < 0 ? 'up' : diff > 0 ? 'down' : '' })
      : tag({ text: '首周记录' });
    return card({
      title: '每百词错几个', note: gaps ? `越低越好，斜纹 ${gaps} 周没数据` : '越低越好',
      area: 'rate', className: 'fr-rate-card',
      body: [
        h('div', { class: 'fr-rate-top' },
          h('p', { class: 'k-num' }, last.taux.toFixed(1), h('small', null, `个 / 100 词${current ? '' : `，${shortDateLabel(last.week)} 那周`}`)),
          diffTag,
        ),
        labeledSparkline(rates),
      ],
    });
  }

  function buildTodayActCard() {
    const td = packs.today, total = td.reactions_done + td.chat_turns + td.islands_done;
    return card({
      title: '今日实战开口', area: 'today-act', className: 'fr-act-card',
      body: [
        h('div', { class: 'fr-act-top' }, h('p', { class: 'k-num' }, String(total), h('small', null, '次互动')), h('span', { class: 'k-note' }, `今日开口 ${today.spoke} 词`)),
        segBreakdown({ reactions: td.reactions_done, chat: td.chat_turns, islands: td.islands_done }),
      ],
    });
  }

  function buildDueCard() {
    const n = today.cards.length;
    const openBtn = h('button', {
      type: 'button', class: 'k-link', 'data-focus-id': 'due-open',
      onclick: () => {
        if (!n) { showNotice('待练卡片已清空，直接去 5 秒接话吧'); return; }
        stage = { type: 'cards' }; renderApp('[data-stage="cards"]');
      },
    }, h('span', null, n ? '开口卡片' : (today.done > 0 ? '已清完' : '暂无')), fIcon('play'));
    return card({
      title: '待练卡片', action: openBtn, area: 'due', className: 'fr-due-card',
      body: [
        h('div', { class: 'fr-due-top' }, h('p', { class: 'k-num' }, `${n}`, h('small', null, '张')), h('span', { class: 'k-note' }, n ? `约 ${today.minutes} 分钟` : '待练 0 张')),
        deckStack({ dueCards: today.cards, doneToday: today.done }),
      ],
    });
  }

  const buildRulesCard = () => card({
    title: '拿下的规则', note: '两周没再犯才算',
    action: h('div', { class: 'fr-wk-num' }, h('b', null, `${today.progress.acquired} / ${today.progress.rules}`)),
    area: 'rules', className: 'fr-rules-card',
    body: [ruleMatrix(today.progress.acquired, today.progress.rules)],
  });

  const buildFocusCard = () => card({ title: '常错的', note: '本周重点', area: 'focus', className: 'fr-focus-card', body: errorDotScale(today.focus) });

  // =========================================================================
  // 练习台 1：5 秒听觉接话
  // =========================================================================
  function buildReactStage() {
    let packId = stage.packId || activePack;
    let pool = orderedForStage(packId);
    const firstUndone = () => Math.max(0, pool.findIndex(r => !r.done && !reactWait(r.id)), pool.findIndex(r => !r.done));
    let idx = stage.reactionId ? Math.max(0, pool.findIndex(r => r.id === stage.reactionId)) : firstUndone();

    let step = stage.step || 'listen', showHint = false, showZh = false, blindText = false;
    let saidText = '', emptyWarn = '', audioState = 'idle', ta = null, mineFlash = null, visit = 0;
    let speakStartedAt = 0, leftSec = 5.0, elapsedSec = null, tickId = 0, activeDial = null, inBook = null;
    const results = new Map(), coachFault = makeFault();
    const STEPS = [{ id: 'listen', num: '1', label: '听' }, { id: 'speak', num: '2', label: '说' }, { id: 'compare', num: '3', label: '对照' }];

    const leave = () => goHome('[data-focus-id="hero-start"]');
    const PRIMARY = '[data-stage="react"] .k-btn.primary';
    const at = stage, here = () => isAlive() && stage === at;
    const { wrap, mount, mountTwoCol } = createStage({ name: 'react', label: '5 秒听觉接话练习台', leave, tabbable: false, attrs: { 'data-step': step, 'data-audio-state': audioState } });
    const repaint = (fallback = PRIMARY) => quietPaint(wrap, paint, fallback);
    const lostHere = id => lost.some(d => d.kind === 'react' && d.card.id === id);
    const clearReactTimer = () => { clearManagedInterval(tickId); tickId = 0; };

    function startCountdown({ resetClock = true, fromListen = false } = {}) {
      clearReactTimer();
      if (!fromListen && (resetClock || !speakStartedAt)) { speakStartedAt = Date.now(); leftSec = 5.0; elapsedSec = null; }
      tickId = startFiveSec(() => activeDial, { fromTs: fromListen ? 0 : speakStartedAt, onTick: s => { leftSec = s; }, stopAtZero: fromListen });
    }

    const badgeText = () => (!env.hasVoice ? '不能朗读，看字接' : { playing: '正在读原句', done: '原句读完了，接', mute: '没放出声，看字接', idle: '点「听原句」' }[audioState]);
    function onAudio(st) {
      audioState = st === 'cut' ? 'idle' : st;
      wrap.dataset.audioState = audioState;
      const badge = wrap.querySelector('[data-role="audio-badge"]');
      if (badge) badge.textContent = badgeText();
      if (st === 'done' && step === 'listen') startCountdown({ fromListen: true });
    }
    const triggerAutoPlay = item => { if (!item) return; audioState = 'idle'; if (env.hasVoice) say(item.prompt_fr, false, onAudio, true); };

    function goTo(i, focusSelector, flash = null) {
      clearReactTimer(); stopSound(); visit += 1; idx = i; mineFlash = flash;
      step = 'listen'; showHint = false; showZh = false; blindText = false;
      saidText = ''; emptyWarn = ''; speakStartedAt = 0; leftSec = 5.0; elapsedSec = null;
      clearFault();
      triggerAutoPlay(pool[idx]);
      paint(focusSelector);
    }
    const switchPack = (id, focusSelector) => { packId = id; pool = orderedForStage(packId); goTo(firstUndone(), focusSelector); };
    const nextOne = focusSelector => { goTo((idx + 1) % pool.length, focusSelector); showNotice('已换下一张'); };

    const coachKey = () => `${pool[idx].id}\n${saidText.trim()}`;
    const coachNow = () => coached.get(coachKey());
    async function loadCoach() {
      const key = coachKey(), { id } = pool[idx], said = saidText.trim(), had = coached.get(key);
      if (!said || (had && !had.err)) return;
      coached.set(key, { loading: true });
      const { res, why } = await ask(() => api.postReactionCoach({ id, said }));
      coached.set(key, { data: res, err: why });
      if (isAlive()) stage?.seen?.(key);
    }
    at.seen = key => { if (step === 'compare' && key === coachKey()) repaint(); };

    function ride(d, seat) {
      return Object.assign(d, {
        seat, here,
        async gone(landed, res) {
          results.set(d.card.id, res);
          if (pool[idx].id === d.card.id) inBook = { visit, said: d.said, flash: res.grade ? res : null };
          pool = pool.map(p => (p.id === d.card.id ? { ...p, done: true } : p));
          if (d.seat === visit && step === 'compare' && saidText.trim() === d.said) nextUp(res.grade ? res : null);
          else repaint();
          await reload();
        },
        back(why) { lost.push({ ...d, why }); repaint(); at.owe(); },
      });
    }
    at.owe = () => {
      const list = lost.filter(d => d.kind === 'react');
      if (!list.length) return;
      const [d] = list, inHand = list.length === 1 && step === 'compare' && pool[idx].id === d.card.id && saidText.trim() === d.said;
      faultEl.show(inHand ? `这句没记上：${d.why}。你说的还在` : lostText(list), () => {
        list.forEach(({ why, ...x }) => send(ride(x, inHand ? visit : -1)));
        clearFault(); repaint();
      });
    };
    function nextUp(flash = null) {
      if (idx + 1 < pool.length) { goTo(idx + 1, PRIMARY, flash); return; }
      clearReactTimer(); stopSound(); visit += 1; step = 'done'; clearFault(); paint(PRIMARY);
    }
    function finishCurrentSentence() {
      const item = pool[idx], said = saidText.trim();
      if (reactWait(item.id) && said) return;
      stopSound();
      if (!said) { nextUp(); return; }
      if (inBook?.visit === visit && inBook.said === said) { nextUp(inBook.flash); return; }
      send(ride({ kind: 'react', rid: ridFor('react', item.id, d => d.said === said), day: isoToday(), card: { id: item.id, front: item.prompt_fr }, said, wasDone: item.done }, visit));
      clearFault(); repaint();
    }

    function toSpeak(resetClock = true) {
      const noMic = why => { clearReactTimer(); emptyWarn = why; step = 'listen'; paint('[data-stage="react"] textarea'); };
      if (!env.hasMic) { noMic('这个浏览器不能语音识别，把要接的话写在这里'); return; }
      stopSound(); emptyWarn = ''; step = 'speak';
      dictate({
        seed: saidText,
        onText(t) {
          if (elapsedSec == null && t.trim() && t.trim() !== saidText.trim()) {
            elapsedSec = +Math.max(0.1, (Date.now() - speakStartedAt) / 1000).toFixed(1);
            clearReactTimer();
            activeDial?.update(leftSec, false, '秒接上', elapsedSec.toFixed(1));
          }
          saidText = t;
          syncTa(wrap, ta, t);
        },
        onFail: why => { if (here() && step === 'speak') noMic(why); },
        onCut() {
          if (step !== 'speak') return;
          step = 'listen'; clearReactTimer();
          queueMicrotask(() => { if (here() && wrap.dataset.step !== step) repaint(); });
        },
      });
      if (step !== 'speak') return;
      startCountdown({ resetClock });
      paint(PRIMARY);
    }
    const respeak = () => { saidText = ''; memos.delete(`react-${pool[idx].id}`); toSpeak(true); };
    const toCompare = () => { stopSound(); emptyWarn = ''; clearReactTimer(); step = 'compare'; loadCoach(); clearFault(); paint(PRIMARY); };
    function toStep(id) {
      if (id === step) return;
      if (id === 'compare') return toCompare();
      if (id === 'speak') return toSpeak(!speakStartedAt);
      stopSound(); emptyWarn = ''; clearReactTimer(); step = 'listen'; paint(PRIMARY);
    }
    const hearPrompt = slow => { clearReactTimer(); say(pool[idx].prompt_fr, slow, onAudio); };

    function openReactMoreSheet(item) {
      const act = (label, note, fn, on = false) => pickRow(label, note, () => { box.close(); fn(); }, { on });
      const box = openSheet({
        title: '更多选项', returnFocusSelector: '[data-focus-id="react-more"]',
        kids: [
          act('慢速读原句', '0.72 倍速慢慢听清连读', () => hearPrompt(true)),
          act(blindText ? '显示原文' : '隐藏原文', '纯靠听觉接话，听不清再显示', () => { blindText = !blindText; paint('[data-focus-id="react-more"]'); }, blindText),
          ...(step === 'compare' && window.MediaRecorder && navigator.mediaDevices ? [
            memos.has(`react-${item.id}`) && act('听自己', '放一遍你录的', () => playMemo(`react-${item.id}`, () => repaint('[data-focus-id="react-more"]'))),
            act(memo ? '录好了' : '录原声', '再说一遍录下来，和范例对着听', () => recordMemo(`react-${item.id}`, () => { if (here()) repaint('[data-focus-id="react-more"]'); })),
          ] : []),
          act('换一张', '切到本组下一句', () => nextOne('[data-focus-id="react-more"]')),
          h('div', { class: 'fr-sheet-div' },
            h('span', { class: 'fr-subh' }, '切换场景包'),
            h('div', { class: 'fr-hint-chips' }, ...packs.packs.map(pk => pill(pk.zh, () => { box.close(); switchPack(pk.id, '[data-focus-id="react-more"]'); }, { on: pk.id === packId }))),
          ),
        ],
      });
    }

    const exampleRows = item => (coachNow()?.data?.native_examples || []).map(ex => lineRow(ex.fr, `${ex.style}  ${ex.zh}`, [hearBtn(ex.fr), hearBtn(ex.fr, true), keepBtn(ex, item.ctx)], 'native-example'));
    const chunkRows = item => (item.chunks || []).map(ch => lineRow(h('p', { class: 'fr-line-fr' }, frEl('span', ch.fr), h('span', { class: 'fr-line-n' }, ch.zh)), null, [hearBtn(ch.fr), keepBtn(ch, item.ctx)], 'compare-chunk'));
    const replyRows = list => list.map(rep => lineRow(rep.fr, rep.zh, [hearBtn(rep.fr), keepBtn(rep, pool[idx].ctx)], 'reply'));
    const openCompareDetailSheet = item => {
      const cdata = coachNow()?.data;
      detailSheet(saidText.trim() ? '改法、发音和全部接法' : '全部接法和句块', '[data-focus-id="cmp-detail"]',
        cdata?.verdict && h('p', { class: 'fr-line-n' }, cdata.verdict),
        lineSec('改在哪', fauteRows(cdata?.fautes)),
        lineSec('发音要点', (cdata?.pronunciation || []).map(pronRow)),
        lineSec('法国人正常回法（2 句范例）', exampleRows(item)),
        lineSec('通用接法', replyRows(item.replies || [])),
        lineSec('可收下的句块', chunkRows(item)),
      );
    };

    function paint(focusSelector = null) {
      wrap.setAttribute('data-step', step);
      wrap.setAttribute('data-audio-state', audioState);
      const stepIdx = STEPS.findIndex(x => x.id === step);
      const kept = r => r.done && !reactWait(r.id) && !lostHere(r.id);

      const header = stageHead(leave, '',
        step !== 'done'
          ? h('ol', { class: 'fr-stepper', 'aria-label': '练习步骤' }, ...STEPS.map((st, si) => h('li', { class: si < stepIdx ? 'done' : si === stepIdx ? 'now' : '' },
            h('button', { type: 'button', 'aria-current': si === stepIdx ? 'step' : null, onclick: () => toStep(st.id) }, h('i', null, st.num), h('span', null, st.label)),
          )))
          : h('h2', null, pool.every(kept) ? '5 秒接话完成' : '5 秒接话'),
        h('div', { class: 'fr-st-packs' }, ...packs.packs.map(pk => pill(pk.zh, () => switchPack(pk.id, `[data-focus-id="st-pack-${pk.id}"]`), { on: pk.id === packId, focusId: `st-pack-${pk.id}` }))),
        step !== 'done' && h('span', { class: 'fr-st-ctr' }, `第 ${idx + 1} 句，共 ${pool.length} 句`),
        step !== 'done' && btn('更多', () => openReactMoreSheet(pool[idx]), { small: true, icon: 'more', cls: 'fr-mob-only', focusId: 'react-more' }),
      );

      const markOf = r => (kept(r) ? results.get(r.id)?.grade || 'good' : 'left');
      if (step === 'done') {
        const count = f => pool.filter(f).length;
        const used = count(r => results.get(r.id)?.grade === 'good'), miss = count(r => results.get(r.id)?.grade === 'hard');
        const got = count(kept), waiting = count(r => reactWait(r.id)), unsaved = count(r => !reactWait(r.id) && lostHere(r.id));
        const tagOf = r => {
          const g = results.get(r.id);
          if (reactWait(r.id)) return '正在记';
          if (lostHere(r.id)) return '没存上';
          if (g) return g.grade === 'good' ? '用上了' : g.grade === 'hard' ? '没用上' : '接上了';
          return r.done ? '之前接过' : '跳过了';
        };
        const parts = [['跳过', pool.length - got - waiting - unsaved], ['没存上', unsaved], ['正在记', waiting]].filter(([, n]) => n).map(([k, n]) => `${k} ${n} 句`);
        mount(header, finishPane({
          title: got === pool.length ? '本组接话已完成' : '这一组过完了',
          dial: stageDial({ marks: pool.map(markOf), num: got, unit: '句接上' }),
          rows: pool.map(r => {
            const g = results.get(r.id);
            return { text: r.prompt_fr, fr: true, mark: markOf(r), tag: tagOf(r), sub: g?.days ? (g.days > 1 ? `${g.days} 天后` : '明天') : '', note: g?.grade === 'hard' ? g.target : '' };
          }),
          sum: [parts.join('，'), used + miss ? `在练的表达：用上 ${used} 句，没用上 ${miss} 句` : ''].filter(Boolean).join('。'),
          acts: [btn('回首页', leave, { kind: 'primary' }), btn('再刷一遍', () => { results.clear(); goTo(0, PRIMARY); }, { icon: 'redo' })],
        }), focusSelector, false);
        return;
      }

      const item = pool[idx], isCompare = step === 'compare', onlyLook = isCompare && !saidText.trim();
      const heard = isCompare || (step === 'speak' && elapsedSec != null);
      activeDial = radialTimer({
        total: 5, left: isCompare ? Math.min(5, elapsedSec ?? 5) : leftSec, running: step === 'speak' && !heard, ticks: 24, onSolid: true,
        customNum: onlyLook ? '看' : heard ? elapsedSec?.toFixed(1) ?? '写' : (step === 'speak' && leftSec <= 0 ? '0' : null),
        fillRatio: isCompare ? Math.max(0.15, Math.min(1, 1 - Math.min(5, elapsedSec ?? 5) / 6)) : null,
        label: onlyLook ? '先看范例' : heard ? (elapsedSec == null ? '打字没计时' : '秒接上') : (step === 'speak' && leftSec <= 0 ? '时间到' : '秒内接话'),
      });
      const ghost = (label, icon, focusId, fn, cls = '') => btn(label, fn, { kind: '', cls: `fr-hero-ghost ${cls}`.trim(), icon, focusId });

      const topHero = card({
        solid: true, className: 'fr-st-hero',
        body: [
          h('div', { class: 'fr-st-htop' },
            h('span', { class: 'fr-st-packlbl' }, packs.packs.find(p => p.id === packId)?.zh || '接话'),
            h('span', { class: 'fr-st-packlbl', 'data-role': 'audio-badge' }, badgeText()),
            h('span', { class: 'fr-st-packlbl fr-st-mobctr' }, `第 ${idx + 1} 句，共 ${pool.length} 句`),
          ),
          mineFlash && h('p', { class: 'fr-hero-flash', role: 'status' },
            mineFlash.grade === 'good' ? `上一句用上了，${mineFlash.days} 天后再考` : ['上一句没用上，明天再来：', frEl('b', mineFlash.target)],
          ),
          h('div', { class: 'fr-st-hmid' },
            h('div', { class: 'fr-hero-copy' },
              h('p', { class: 'fr-hero-ctx' }, item.ctx),
              blindText
                ? h('p', { class: 'fr-hero-zh' }, '盲听模式已开，听完原句直接脱口接话，需要时再显示原文')
                : frEl('p', `« ${item.prompt_fr} »`, { class: `fr-hero-fr fr-st-bigfr ${item.prompt_fr.split(/\s+/).length >= 16 ? 'is-long' : ''}` }),
              showZh && !blindText && h('p', { class: 'fr-hero-zh' }, item.prompt_zh),
            ),
            activeDial,
          ),
          h('div', { class: `fr-st-hint ${isCompare ? 'fr-fold-3' : ''}`, 'data-role': 'hint-box', hidden: !showHint },
            h('span', { class: 'fr-st-hlbl' }, '可用接话句块'),
            h('div', { class: 'fr-hint-chips' }, ...(item.chunks || []).map(ch => h('span', { class: 'fr-hchip' }, frEl('b', ch.fr), h('span', null, ch.zh)))),
          ),
          h('div', { class: 'fr-hero-acts' },
            btn('听原句', () => hearPrompt(false), { kind: '', cls: 'fr-hero-go', icon: 'spk', focusId: 'react-play' }),
            ghost('慢速读', 'spk', 'react-slow', () => hearPrompt(true), 'fr-pc-only'),
            ghost(showZh ? '收起中文' : '看中文', null, 'react-zh', () => { showZh = !showZh; paint('[data-focus-id="react-zh"]'); }),
            ghost(blindText ? '显示原文' : '隐藏原文', 'eye', 'react-blind', () => { blindText = !blindText; paint('[data-focus-id="react-blind"]'); }, 'fr-pc-only'),
            ghost('提示怎么接', 'hint', 'react-hint', () => { showHint = !showHint; paint('[data-focus-id="react-hint"]'); }),
            ghost('换一张', 'swap', 'react-swap', () => nextOne('[data-focus-id="react-swap"]'), 'fr-pc-only'),
          ),
        ].filter(Boolean),
      });

      let body;
      if (!isCompare) {
        const speaking = step === 'speak';
        const warnEl = h('p', { class: 'fr-warn', role: 'alert', hidden: !emptyWarn }, emptyWarn);
        ta = h('textarea', {
          class: 'fr-st-input', lang: 'fr', 'aria-label': '你接的话',
          placeholder: speaking ? '正在听，说的话会出现在这里' : env.hasMic ? '听完直接接，说出来或写在这里' : '把要接的话写在这里',
          oninput: e => { saidText = e.target.value; mic?.reset(saidText); if (emptyWarn && saidText.trim()) { emptyWarn = ''; warnEl.hidden = true; } },
        });
        ta.value = saidText;
        body = sayPad({
          dial: stageDial({ marks: pool.map((r, i) => (i === idx ? 'now' : markOf(r))), num: idx + 1, unit: `/ ${pool.length} 句`, active: speaking, onMic: speaking ? toCompare : () => toSpeak(), micLabel: speaking ? '说完了 看对照' : '开始说', focusId: 'react-mic' }),
          input: ta, extra: warnEl,
          foot: speaking
            ? [btn('说完了 看对照', toCompare, { kind: 'primary', icon: 'check' }), btn('重录', respeak, { small: true, icon: 'redo', focusId: 'react-redo' }), h('span', { class: 'k-tag accent fr-pad-mark' }, '收音中')]
            : [btn('开始说', () => toSpeak(), { kind: 'primary', icon: 'mic' }), btn('直接看对照', toCompare)],
        });
      } else {
        const targetFr = item.replies?.[0]?.fr || '', diff = onlyLook ? null : compareFrench(saidText, targetFr);
        const coach = coachNow(), cdata = coach?.data;
        if (coach?.err) coachFault.show(`纠偏没出来：${coach.err}。你说的还在`, () => { loadCoach(); repaint(); });
        const nativeCol = cmpCol('地道接法', [hearBtn(targetFr), hearBtn(targetFr, true)],
          renderDiffLine(diff, targetFr, 'fr-big'),
          onlyLook && h('p', { class: 'fr-line-n', 'data-role': 'only-look' }, '这句没说也没写，只给范例，不算接过'),
        );
        body = [
          ...(onlyLook ? [
            h('div', { class: 'fr-cmp is-one', 'data-role': 'diff-box' }, nativeCol),
            h('div', { class: 'fr-res-grid' },
              resCol('', lineSec('还可以这样接', replyRows((item.replies || []).slice(1)))),
              resCol('fr-fold-1', lineSec('可收下的句块', chunkRows(item))),
            ),
          ] : [
            h('div', { class: 'fr-cmp', 'data-role': 'diff-box' },
              cmpCol('你说的', [cdata?.logged && tag({ text: '已记入纠错本', tone: 'up' }), scoreTag(diff)],
                cdata ? markedSaid(saidText, cdata.fautes) : saidLine(diff),
                cdata?.verdict && h('p', { class: 'fr-line-n fr-fold-3' }, cdata.verdict),
              ),
              nativeCol,
            ),
            coach?.err && coachFault,
            h('div', { class: 'fr-res-grid', 'aria-busy': coach?.loading ? 'true' : null },
              resCol('fr-pc-only',
                coach?.loading && h('p', { class: 'fr-line-n', role: 'status' }, '正在看你的发音和用词'),
                lineSec('改在哪', fauteRows(cdata?.fautes)),
                h('div', { class: 'fr-fold-2' }, lineSec('发音要点', (cdata?.pronunciation || []).slice(0, 2).map(pronRow))),
              ),
              resCol('',
                h('div', { class: 'fr-phone-one' }, lineSec(h('span', null, '法国人正常回法', h('span', { class: 'fr-pc-only' }, '（2 句范例）')), exampleRows(item))),
                h('div', { class: 'fr-pc-only fr-fold-1' }, lineSec('可收下的句块', chunkRows(item))),
              ),
            ),
          ]),
          faultEl,
          h('div', { class: 'fr-pad-foot fr-foot-end' },
            btn(onlyLook ? '开始说' : '重录', respeak, { small: true, icon: onlyLook ? 'mic' : 'redo' }),
            ...memoBtns(`react-${item.id}`, sel => { if (here()) repaint(sel); }, 'react-self', 'secondary small fr-pc-only'),
            btn(onlyLook ? '全部接法' : '改法和范例', () => openCompareDetailSheet(item), { small: true, cls: 'fr-mob-only fr-short-only', focusId: 'cmp-detail' }),
            btn(reactWait(item.id) && !onlyLook ? '正在记' : idx + 1 < pool.length ? '下一句' : '完成本组', finishCurrentSentence, { kind: 'primary', cls: 'fr-ml-auto', focusId: 'react-next', 'aria-disabled': reactWait(item.id) && !onlyLook ? 'true' : null }),
          ),
        ].filter(Boolean);
      }

      mountTwoCol(header, topHero, body, { panelCls: isCompare ? 'fr-step-compare' : '', focusSelector });
    }

    pending.filter(d => d.kind === 'react').forEach(d => ride(d, -1));
    at.owe();
    paint();
    queueMicrotask(() => triggerAutoPlay(pool[idx]));
    return wrap;
  }

  // =========================================================================
  // 练习台 2：真场景乒乓对聊
  // =========================================================================
  function buildChatStage() {
    let sc = packs.scenarios.find(s => s.id === (stage.scenarioId || scenarioId)) || packs.scenarios[0];
    let started = false, recap = null, liveCall = false, callPhase = 'idle', callCountdown = 0;
    let callSpeakTimer = 0, callSendTimer = 0, callTickTimer = 0, turnNo = 0;
    let blind = false, pauseIdx = 0, showHint = false, micOn = false, hasInterim = false;
    let draft = '', emptyWarn = '', typing = false, recapping = false, openerReading = false;
    let extraRoundUnlocked = false, maxTurnsTarget = 6;
    let history = [{ role: 'ai', text: sc.opener_fr, zh: sc.opener_zh, peek: false }];
    const PAUSES = [{ ms: 3000, label: '停顿 3 秒发' }, { ms: 4500, label: '停顿 4.5 秒发' }, { ms: 0, label: hasKeys() ? '按空格发' : '说完自己点发' }];
    const firstHint = () => ({ fr: formatFrench(sc.chunks[0] ? `${sc.chunks[0]} ! Et toi ?` : 'Ah bon ? Et toi ?'), zh: '先顺着接一句，再顺手反问一句「你呢？」' });
    let hint = firstHint();

    const clearCallTimers = () => {
      turnNo += 1;
      clearManagedTimeout(callSpeakTimer); callSpeakTimer = 0;
      clearManagedTimeout(callSendTimer); callSendTimer = 0;
      clearManagedInterval(callTickTimer); callTickTimer = 0;
      callCountdown = 0;
    };
    const stopLiveCall = () => { liveCall = false; callPhase = 'idle'; clearCallTimers(); stopSound(); micOn = false; };
    const leave = () => { stopLiveCall(); goHome('[data-area="chat"] .k-btn.primary'); };
    const forApi = list => list.slice(-32).map(m => ({ role: m.role, text: m.text.slice(0, 2000) }));

    const { wrap, mount } = createStage({
      name: 'chat', label: '真场景乒乓对聊练习台', leave, extraCls: 'fr-chat-stage',
      onKey(e) {
        if (onControl(e)) return;
        if ((e.code === 'Space' || e.key === ' ') && liveCall && callPhase === 'listening' && draft.trim() && !typing) {
          e.preventDefault();
          sendMessage();
        }
      },
    });

    function paintMic() {
      const b = wrap.querySelector('[data-focus-id="chat-mic"]');
      if (!b) return;
      b.lastChild.textContent = micOn ? '停' : '说';
      b.classList.toggle('primary', micOn);
      b.classList.toggle('secondary', !micOn);
    }
    function talk(text, slow = false, quiet = false) {
      micOn = false;
      if (!liveCall || callPhase === 'thinking') { say(text, slow, null, quiet); paintMic(); return; }
      clearCallTimers();
      callPhase = 'ai_speaking';
      const n = turnNo;
      say(text, slow, st => {
        if (st === 'playing' || n !== turnNo || !liveCall || callPhase !== 'ai_speaking') return;
        callSpeakTimer = setManagedTimeout(enterListening, 320);
      }, true);
      paintMic();
      updateLiveBarInline();
    }
    const readOpener = () => say(sc.opener_fr, false, st => {
      openerReading = st === 'playing';
      const el = wrap.querySelector('.fr-st-packlbl');
      if (el) el.textContent = openerReading ? '开场白朗读中' : '准备开聊';
    }, true);

    function micFail(why) {
      if (liveCall) stopLiveCall();
      micOn = false;
      emptyWarn = `${why.replace(/。$/, '')}。写好的字都在，打字也能接着聊`;
      paint('[data-stage="chat"] .fr-chat-in');
    }
    function openMic() {
      stopSound(); emptyWarn = ''; micOn = true; hasInterim = false;
      dictate({
        seed: draft,
        onText(t, interim) {
          hasInterim = !!interim;
          if (t === draft.trim()) return;
          draft = t;
          syncTa(wrap, '.fr-chat-in', t);
          if (liveCall) scheduleLiveAutoSend();
        },
        onDone: () => { micOn = false; paintMic(); },
        onCut: () => { micOn = false; paintMic(); },
        onSpeech: () => { if (callSendTimer) { hasInterim = true; scheduleLiveAutoSend(); } },
        onFail: micFail,
      });
      paintMic();
    }

    function scheduleLiveAutoSend() {
      clearManagedTimeout(callSendTimer); callSendTimer = 0;
      clearManagedInterval(callTickTimer); callTickTimer = 0;
      callCountdown = 0;
      const mode = PAUSES[pauseIdx];
      if (!liveCall || callPhase !== 'listening' || !draft.trim() || !mode.ms || typing) { updateLiveBarInline(); return; }
      const wait = mode.ms + (hasInterim ? 1500 : 0), deadline = Date.now() + wait;
      callCountdown = +(wait / 1000).toFixed(1);
      updateLiveBarInline();
      callTickTimer = setManagedInterval(() => {
        callCountdown = Math.max(0, +((deadline - Date.now()) / 1000).toFixed(1));
        updateLiveBarInline();
        if (callCountdown <= 0) clearManagedInterval(callTickTimer);
      }, 200);
      callSendTimer = setManagedTimeout(() => { if (liveCall && callPhase === 'listening' && draft.trim() && !typing) sendMessage(); }, wait);
    }
    function enterListening({ autoSend = true } = {}) {
      clearCallTimers(); callPhase = 'listening'; openMic();
      if (!liveCall) return;
      paint(draft.trim() ? '[data-stage="chat"] .fr-chat-in' : '[data-stage="chat"]');
      if (autoSend && draft.trim()) scheduleLiveAutoSend();
    }
    function startLiveCall() {
      if (!env.hasMic) { micFail('这个浏览器不能语音识别，连不了麦'); return; }
      liveCall = true; emptyWarn = '';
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
      if (!txt) return;
      const mode = PAUSES[pauseIdx];
      txt.textContent = callPhase === 'ai_speaking' ? '对方正在说话，说完自动开麦'
        : callPhase === 'thinking' ? '对方正在回复'
          : callCountdown > 0 ? `停顿检测中，${callCountdown.toFixed(1)} 秒后发送`
            : mode.ms ? `轮到你了，直接开口（${mode.label}${hasKeys() ? '，空格可立刻发' : ''}）`
              : hasKeys() ? '轮到你了，说完按空格或点立刻发' : '轮到你了，说完点立刻发';
    }

    function switchToScenario(nextSc) {
      stopLiveCall();
      sc = nextSc; scenarioId = nextSc.id;
      history = [{ role: 'ai', text: sc.opener_fr, zh: sc.opener_zh, peek: false }];
      recap = null; typing = false; recapping = false; clearFault();
      showHint = false; draft = ''; emptyWarn = ''; extraRoundUnlocked = false; maxTurnsTarget = 6;
      hint = firstHint();
      readOpener();
    }

    function openNewTopicSheet() {
      const inp = h('input', {
        type: 'text', class: 'fr-sheet-in', maxlength: 200, 'aria-label': '想聊的话题', placeholder: '输入想聊的话题，或留空随机生成',
        onkeydown: e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); makeTopic(); } },
      });
      const topicFault = makeFault();
      const goBtn = btn('新话题', () => makeTopic(), { kind: 'primary', small: true });
      async function makeTopic() {
        if (goBtn.disabled) return;
        goBtn.disabled = true; goBtn.lastChild.textContent = '生成中';
        const pack = ['gym', 'campus', 'daily', 'custom'].includes(sc.pack) ? sc.pack : 'custom';
        const res = await submit(() => api.postNewScenario({ pack, topic: inp.value.trim() }), why => topicFault.show(`新话题没生成：${why}`, makeTopic), topicFault);
        goBtn.disabled = false; goBtn.lastChild.textContent = '新话题';
        if (!res) return;
        if (!box.open) { await reload('新话题已生成，列表没刷新'); return; }
        switchToScenario(res.scenario);
        box.close();
        paint('[data-stage="chat"] .fr-chat-in, [data-stage="chat"] .fr-hero-go');
        showNotice('已生成新对聊场景');
        await reload('新话题已生成，列表没刷新');
      }
      const box = openSheet({
        title: '换场景或生成新话题',
        returnFocusSelector: '[data-focus-id="chat-switch"], [data-focus-id="chat-more"]',
        kids: [
          h('div', { class: 'fr-nt-row' }, inp, goBtn),
          topicFault,
          ...scenarioRows(sc.id, item => { switchToScenario(item); box.close(); paint('[data-stage="chat"] .fr-chat-in, [data-stage="chat"] .fr-hero-go'); }),
        ],
      });
    }

    const chunkChips = () => h('div', { class: 'fr-hint-chips' }, ...sc.chunks.map(c => pill(frEl('span', c), () => talk(c))));

    function openMoreSheet() {
      const box = openSheet({
        title: '对聊选项与救命句块', returnFocusSelector: '[data-focus-id="chat-more"]',
        kids: [
          h('div', { class: 'fr-sheet-sec' },
            h('p', { class: 'k-note' }, `目标：${sc.goal_zh}`),
            h('h3', { class: 'fr-subh' }, '救命句块（点一下听发音）'),
            chunkChips(),
          ),
          pickRow(liveCall ? '关闭真实连麦' : '开启真实连麦', '对方说完自动开麦，停顿后发送', () => { box.close(); if (liveCall) { stopLiveCall(); paint('[data-focus-id="chat-more"]'); } else startLiveCall(); }, { on: liveCall }),
          pickRow(blind ? '关闭盲听模式' : '开启盲听模式', '先听对方法语，点气泡可看字', () => { blind = !blind; box.close(); paint('[data-focus-id="chat-more"]'); }, { on: blind }),
          pickRow('卡壳提示', hint.zh, () => { showHint = !showHint; box.close(); paint('[data-focus-id="chat-more"]'); }),
          pickRow('换场景或新话题', '切换其他场景或自定义新话题', () => { box.close(); openNewTopicSheet(); }),
        ],
      });
    }

    async function triggerRecap() {
      if (typing || recapping) return;
      stopLiveCall();
      const turns = history;
      recapping = true;
      paint('[data-stage="chat"]');
      const res = await submit(() => api.postChatRecap({ scenario_id: sc.id, history: forApi(turns) }), why => { if (history === turns) faultEl.show(`复盘没出来：${why}。对话都还在`, triggerRecap); });
      if (!isAlive() || history !== turns) return;
      recapping = false;
      if (res) recap = res;
      paint(res ? '[data-stage="chat"]' : null);
      if (res) await reload();
    }

    async function sendMessage() {
      const txt = draft.trim();
      if (!txt) { emptyWarn = '先说一句或打一句'; paint('[data-stage="chat"] .fr-chat-in'); return; }
      if (typing || recapping) return;
      clearCallTimers(); stopSound(); micOn = false; emptyWarn = ''; typing = true;
      if (liveCall) callPhase = 'thinking';
      const turns = history, prevHist = forApi(turns), mine = { role: 'user', text: txt, fix: null };
      turns.push(mine); draft = ''; showHint = false;
      paint('[data-stage="chat"] .fr-chat-in');

      const res = await submit(() => api.postChatTurn({ scenario_id: sc.id, history: prevHist, user_text: txt }), why => {
        if (history !== turns) return;
        turns.splice(turns.indexOf(mine), 1);
        draft = draft.trim() ? `${txt} ${draft}` : txt;
        faultEl.show(`这句没发出去：${why}。你的话还在输入框里`, sendMessage);
      });
      if (!isAlive() || history !== turns) return;
      typing = false;
      if (!res) { if (liveCall) enterListening({ autoSend: false }); else paint('[data-stage="chat"] .fr-chat-in'); return; }
      mine.fix = res;
      turns.push({ role: 'ai', text: res.reply_fr, zh: res.reply_zh, peek: false });
      hint = { fr: res.hint_reply_fr, zh: res.hint_reply_zh };
      const turnsNow = turns.filter(m => m.role === 'user').length;
      if (turnsNow >= maxTurnsTarget) { extraRoundUnlocked = false; stopLiveCall(); }
      else if (liveCall) callPhase = 'ai_speaking';
      paint(turnsNow >= maxTurnsTarget ? '[data-focus-id="chat-go-recap"]' : '[data-stage="chat"] .fr-chat-in');
      talk(res.reply_fr, false, true);
      await reload();
    }

    function paint(focusSelector = null) {
      const userTurns = history.filter(m => m.role === 'user').length;
      const reachedSix = userTurns >= maxTurnsTarget && !extraRoundUnlocked && !typing;
      wrap.dataset.phase = !started ? 'idle' : recap ? 'recap' : 'active';
      wrap.setAttribute('aria-busy', String(recapping));

      const header = stageHead(leave, 'fr-chat-head',
        h('h2', { class: 'fr-chat-htitle' }, '真场景对聊'),
        h('span', { class: 'k-tag accent' }, `第 ${Math.min(userTurns, 6)} / 6 轮`),
        h('div', { class: 'fr-st-head-acts' },
          ...(started && !recap ? [
            btn(liveCall ? '连麦中' : '真实连麦', () => { if (liveCall) { stopLiveCall(); paint('[data-focus-id="chat-live"]'); } else startLiveCall(); }, { kind: liveCall ? 'primary' : 'secondary', small: true, icon: 'phone', cls: 'fr-pc-only', focusId: 'chat-live' }),
            btn(blind ? '盲听 开' : '盲听 关', () => { blind = !blind; paint('[data-focus-id="chat-blind"]'); }, { kind: blind ? 'primary' : 'secondary', small: true, icon: 'eye', cls: 'fr-pc-only', focusId: 'chat-blind' }),
            btn('更多', openMoreSheet, { small: true, icon: 'more', cls: 'fr-mob-only', focusId: 'chat-more' }),
            btn(recapping ? '复盘中' : '结束', triggerRecap, { kind: 'primary', small: true, disabled: userTurns === 0 || typing || recapping }),
          ] : []),
        ),
      );

      if (!started) {
        const hero = card({
          solid: true, className: 'fr-st-hero',
          body: [
            h('div', { class: 'fr-st-htop' },
              h('span', { class: 'fr-st-packlbl' }, openerReading ? '开场白朗读中' : '准备开聊'),
              btn('新话题', openNewTopicSheet, { kind: '', cls: 'fr-hero-ghost', small: true }),
            ),
            h('div', { class: 'fr-hero-copy' },
              h('p', { class: 'fr-hero-ctx' }, `${sc.title_zh}  ${sc.partner || ''}`),
              frEl('p', sc.title_fr, { class: 'fr-hero-ctx' }),
              frEl('p', `« ${sc.opener_fr} »`, { class: 'fr-st-bigfr' }),
              h('p', { class: 'fr-hero-zh' }, sc.opener_zh),
            ),
            h('div', { class: 'fr-hero-acts' },
              btn('开始对聊', () => { started = true; openerReading = false; paint('[data-stage="chat"] .fr-chat-in'); }, { kind: '', cls: 'fr-hero-go', icon: 'play' }),
              btn('听开场白', () => say(sc.opener_fr, false), { kind: '', cls: 'fr-hero-ghost', icon: 'spk' }),
              btn('换场景', openNewTopicSheet, { kind: '', cls: 'fr-hero-ghost fr-mob-only' }),
            ),
          ],
        });
        const pickerCard = card({
          className: 'fr-st-panel fr-chat-prep',
          body: h('div', { class: 'fr-prep' },
            h('section', { class: 'fr-lines fr-pc-only' },
              h('div', { class: 'fr-cmp-h' }, h('h3', null, '换个场景')),
              h('div', { class: 'fr-sc-pills' }, ...packs.scenarios.map(item =>
                h('button', {
                  type: 'button', class: `fr-sc-btn ${item.id === sc.id ? 'on' : ''}`, 'aria-pressed': String(item.id === sc.id), 'data-focus-id': `sc-${item.id}`,
                  onclick: () => { switchToScenario(item); paint(`[data-focus-id="sc-${item.id}"]`); },
                }, h('b', null, item.title_zh), h('span', { class: 'k-note' }, item.partner), frEl('span', item.opener_fr, { class: 'fr-sc-fr' })),
              )),
            ),
            lineSec('救命句块', sc.chunks.map(c => lineRow(c, null, [hearBtn(c)]))),
          ),
        });
        mount(header, h('div', { class: 'fr-st-2col fr-chat-pregrid' }, hero, pickerCard), focusSelector, false);
        return;
      }

      const liveBar = liveCall && !recap && h('div', { class: 'fr-live-bar', 'data-phase': callPhase },
        h('span', { 'data-role': 'live-txt' }, ''),
        btn(PAUSES[pauseIdx].label, () => { pauseIdx = (pauseIdx + 1) % PAUSES.length; scheduleLiveAutoSend(); paint(); }, { small: true }),
        btn('立刻发', sendMessage, { kind: 'primary', small: true, role: 'live-send-now', hidden: !(callPhase === 'listening' && draft.trim()) }),
        btn('抢话', () => enterListening(), { small: true, role: 'live-barge', focusId: 'chat-barge', hidden: callPhase !== 'ai_speaking' }),
        btn('挂断', () => { stopLiveCall(); paint('[data-stage="chat"] .fr-chat-in'); }, { small: true }),
      );

      const feed = h('div', { class: `fr-chat-feed ${blind ? 'is-blind' : ''} ${recap ? 'is-recap' : ''}`, 'data-scroll-ok': '' });
      if (recap) {
        feed.append(h('div', { class: 'fr-recap', 'data-role': 'chat-recap' },
          h('p', { class: 'fr-recap-ok' }, recap.bravo),
          h('div', { class: 'fr-res-grid' },
            resCol('', lineSec('明天就能用的 3 句', recap.chunks.map(c => {
              const zhClean = String(c.zh || '').replace(/[？?]+$/, '');
              return lineRow(c.fr, c.when ? `${zhClean}（${c.when}）` : zhClean, [hearBtn(c.fr), keepBtn(c, sc.title_zh)]);
            }))),
            resCol('',
              lineSec(`最值得改的 ${wholeFixes(recap.fautes).length} 处`, fauteRows(recap.fautes, 'recap-faute'), recap.logged && tag({ text: '已记进纠错本', tone: 'up' })),
              lineSec(h('span', null, h('span', { class: 'fr-pc-only' }, '你自己'), `用上了 ${recap.used?.length} 句`, h('span', { class: 'fr-pc-only' }, '在练的表达')),
                (recap.used || []).map(u => lineRow(h('p', { class: 'fr-line-fr' }, frEl('span', u.fr), h('span', { class: 'fr-line-n' }, u.zh)), null, [], 'recap-used'))),
            ),
          ),
          faultEl,
          h('div', { class: 'fr-pad-foot fr-foot-end' },
            btn('换个场景再聊', openNewTopicSheet),
            btn('完成并返回', leave, { kind: 'primary', cls: 'fr-ml-auto' }),
          ),
        ));
      } else {
        history.forEach((m, mi) => {
          if (m.role === 'ai') {
            const bub = h('div', { class: `fr-bub ai ${m.peek ? 'is-peek' : ''}`, onclick: () => { if (!blind) return; m.peek = !m.peek; bub.classList.toggle('is-peek', m.peek); } },
              h('div', { class: 'fr-bub-t' }, h('p', { class: 'k-note' }, m.zh), frEl('p', m.text, { class: 'fr-bub-fr' })),
              btn(null, e => { e.stopPropagation(); talk(m.text); }, { small: true, icon: 'spk', 'aria-label': `听第 ${mi + 1} 句` }),
            );
            feed.append(bub);
          } else {
            feed.append(h('div', { class: 'fr-bub user' }, frEl('p', m.text, { class: 'fr-bub-fr' })));
            if (m.fix) {
              feed.append(h('div', { class: 'fr-cfix', 'data-role': 'chat-fix' },
                m.fix.fix_fr
                  ? h('div', { class: 'fr-cfix-top' },
                    h('p', null, h('b', null, '更地道：'), frEl('span', m.fix.fix_fr)),
                    h('div', { class: 'fr-rep-btns' }, btn('听', () => talk(m.fix.fix_fr), { small: true, icon: 'spk' }), btn('慢', () => talk(m.fix.fix_fr, true), { small: true })),
                  )
                  : h('p', { class: 'up' }, '这句表达很地道'),
                m.fix.fix_why && h('p', { class: 'k-note' }, m.fix.fix_why),
                m.fix.pron_tip && h('p', { class: 'k-note' }, `发音提示：${m.fix.pron_tip}`),
              ));
            }
          }
        });
        if (typing) feed.append(h('div', { class: 'fr-bub ai is-typing', role: 'status' }, h('p', { class: 'k-note' }, '对方正在回复')));
      }

      const hintBar = showHint && !recap && h('div', { class: 'fr-hint-box' },
        h('div', null, h('p', { class: 'k-note' }, hint.zh), frEl('p', hint.fr, { class: 'fr-rep-fr' })),
        btn('听', () => talk(hint.fr), { small: true, icon: 'spk' }),
      );
      const sixDoneBar = reachedSix && !recap && h('div', { class: 'fr-six-bar', role: 'status' },
        h('b', null, '6 轮聊完了'),
        h('div', { class: 'fr-rep-btns' },
          btn('再聊一轮', () => { extraRoundUnlocked = true; maxTurnsTarget = userTurns + 1; paint('[data-stage="chat"] .fr-chat-in'); }, { small: true }),
          btn('看复盘', triggerRecap, { kind: 'primary', small: true, focusId: 'chat-go-recap' }),
        ),
      );

      const warnEl = h('p', { class: 'fr-inline-warn', role: 'alert', hidden: !emptyWarn }, emptyWarn);
      const ta = h('textarea', {
        class: 'fr-chat-in', rows: 1, maxlength: 2000, lang: 'fr', 'aria-label': '用法语回复对方',
        placeholder: hasKeys() ? '用法语回复对方，回车直接发送' : '用法语回',
        oninput: e => {
          draft = e.target.value;
          if (micOn) { stopMic(); micOn = false; paintMic(); }
          hasInterim = false;
          if (emptyWarn && draft.trim()) { emptyWarn = ''; warnEl.hidden = true; }
          if (liveCall && callPhase === 'listening') scheduleLiveAutoSend();
        },
        onkeydown: e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendMessage(); } },
      });
      ta.value = draft;

      const comp = !recap && !reachedSix && h('div', { class: 'fr-chat-comp-wrap' }, warnEl, h('div', { class: 'fr-chat-comp' },
        btn(micOn ? '停' : '说', () => { if (micOn) mic?.stop('user'); else if (liveCall) enterListening(); else { warnEl.hidden = true; openMic(); } }, { kind: micOn ? 'primary' : 'secondary', small: true, icon: 'mic', focusId: 'chat-mic', disabled: typing }),
        ta,
        btn('卡壳提示', () => { showHint = !showHint; paint('[data-focus-id="chat-hint"]'); }, { small: true, cls: 'fr-pc-only', focusId: 'chat-hint' }),
        btn('发送', sendMessage, { kind: 'primary', small: true, icon: 'send', disabled: typing }),
      ));

      const desktopSide = card({
        title: sc.title_zh, className: 'fr-st-panel fr-chat-dside',
        body: [
          frEl('p', sc.title_fr, { class: 'k-note' }),
          sc.partner && h('p', { class: 'k-note' }, `对方：${sc.partner}`),
          h('p', { class: 'k-note' }, `目标：${sc.goal_zh}`),
          h('h3', { class: 'fr-subh' }, '救命句块'),
          chunkChips(),
          h('div', { class: 'fr-st-rec fr-push-foot' }, btn('换场景', openNewTopicSheet, { small: true, focusId: 'chat-switch' })),
        ],
      });
      const chatBody = card({ className: 'fr-st-panel fr-chat-stream', body: [liveBar, feed, hintBar, sixDoneBar, !recap && faultEl, comp].filter(Boolean) });

      mount(header, h('div', { class: `fr-chat-active-grid ${recap ? 'is-recap' : ''}` }, !recap && desktopSide, chatBody), focusSelector);
      if (liveBar) updateLiveBarInline();
      if (!recap) queueMicrotask(() => { feed.scrollTop = feed.scrollHeight; });
    }

    paint();
    readOpener();
    return wrap;
  }

  // =========================================================================
  // 练习台 3 & 5 共用独白练习台（录音计时 / 听写 / 切台防串台 / 提交纠偏 / 影子跟读）
  // =========================================================================
  function buildMonologueStage(cfg) {
    let recording = false, text = '', result = null, emptyWarn = '', shadow = null, busy = false, sec = 0, clockId = 0, dial = null;
    const stageSel = `[data-stage="${cfg.name}"]`;
    const recFocus = `[data-focus-id="${cfg.recId}"]`;
    const { wrap, mountTwoCol } = createStage({ name: cfg.name, label: cfg.ariaLabel, leave: cfg.leave });

    function startClock() {
      clearManagedInterval(clockId);
      const t0 = Date.now() - sec * 1000;
      clockId = setManagedInterval(() => {
        const raw = Math.floor((Date.now() - t0) / 1000);
        sec = cfg.minSec ? Math.max(cfg.minSec, raw) : raw;
        cfg.onTick?.(wrap, sec);
        dial?.update(cfg.totalSec - sec);
      }, 500);
    }
    const stopRec = () => { recording = false; clearManagedInterval(clockId); stopMic(); };
    function reset(focusSelector = `${stageSel} textarea`) {
      stopRec(); clearFault();
      text = ''; result = null; emptyWarn = ''; shadow = null; sec = 0;
      paint(focusSelector);
    }
    function toggleRec() {
      if (busy) return;
      if (recording) { stopRec(); paint(recFocus); return; }
      recording = true; emptyWarn = '';
      if (cfg.minSec) sec = Math.max(cfg.minSec, sec);
      else if (!text.trim()) sec = 0;
      dictate({
        seed: text,
        onText(t) {
          text = t;
          syncTa(wrap, '.fr-pad textarea', t);
          cfg.onTextChange?.(wrap, t);
        },
        onFail(why) { stopRec(); emptyWarn = why; paint(`${stageSel} textarea`); },
        onCut() {
          if (!recording) return;
          stopRec();
          const at = stage;
          queueMicrotask(() => { if (stage === at && isAlive()) quietPaint(wrap, paint, stageSel); });
        },
      });
      if (!recording) return;
      startClock();
      paint(recFocus);
    }
    async function runSubmit() {
      const clean = text.trim();
      if (!clean) { emptyWarn = '先说一句或打一句'; paint(`${stageSel} textarea`); return; }
      if (busy) return;
      stopRec(); emptyWarn = ''; busy = true;
      paint(stageSel);
      const res = await submit(() => cfg.apiCall(clean), why => faultEl.show(cfg.failMsg(why), runSubmit));
      busy = false;
      if (!isAlive()) return;
      if (res) { result = res; if (cfg.trimOnSuccess) text = clean; }
      paint(res ? stageSel : null);
      if (res) await reload();
    }
    const startShadow = () => { stopSound(); shadow = newShadow(); paint('[data-role="shadow-said"]'); };
    const ctx = {
      get busy() { return busy; }, get result() { return result; }, get text() { return text; },
      get sec() { return sec; }, get recording() { return recording; },
      reset, paint, toggleRec, runSubmit, startShadow,
    };

    function paint(focusSelector = null) {
      wrap.setAttribute('data-phase', result ? 'result' : recording ? 'active' : 'idle');
      wrap.setAttribute('aria-busy', String(busy));
      const header = stageHead(cfg.leave, '', h('h2', null, cfg.title), ...cfg.headerExtras(ctx).filter(Boolean));
      const topHero = card({ solid: true, className: 'fr-st-hero', body: cfg.heroBody(ctx).filter(Boolean) });

      let body;
      if (!result) {
        const warnEl = h('p', { class: 'fr-warn', role: 'alert', hidden: !emptyWarn }, emptyWarn);
        const ta = h('textarea', {
          class: 'fr-st-input', lang: 'fr', 'aria-label': cfg.inputLabel, maxlength: cfg.maxlength, placeholder: cfg.placeholder(),
          oninput: e => {
            text = e.target.value;
            if (recording) stopMic();
            cfg.onTextChange?.(wrap, text);
            if (emptyWarn && text.trim()) { emptyWarn = ''; warnEl.hidden = true; }
          },
          onkeydown: cfg.ctrlEnter ? e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); runSubmit(); } } : null,
        });
        ta.value = text;
        if (cfg.readOnlyWhileBusy) ta.readOnly = busy;
        dial = stageDial({ total: cfg.totalSec, left: cfg.totalSec - sec, num: cfg.totalSec, unit: cfg.dialUnit, active: recording, onMic: toggleRec, micLabel: recording ? cfg.stopLabel : cfg.startLabel, focusId: cfg.micId });
        body = sayPad({ dial, input: ta, extra: warnEl, foot: cfg.idleFoot(ctx) });
      } else {
        const targetFr = cfg.targetOf(result), rightNote = cfg.rightNoteOf?.(result);
        body = [
          cfg.resultLead(result),
          h('div', { class: 'fr-cmp' },
            shadow
              ? h('div', { class: 'fr-cmp-col' }, ...shadowPane(shadow, targetFr, () => paint(stageSel), startShadow))
              : cmpCol(cfg.leftTitle, [result.logged && tag({ text: '已记进纠错本', tone: 'up' })], markedSaid(text, result.fautes)),
            cmpCol(cfg.rightTitle, [
              hearBtn(targetFr, false, cfg.hearLabel), hearBtn(targetFr, true),
              !shadow && btn(cfg.shadowLabel, startShadow, { small: true, icon: 'mic', focusId: cfg.shadowId }),
            ], renderDiffLine(shadow?.diff, targetFr, 'fr-big'), rightNote && h('p', { class: 'fr-line-n fr-fold-1' }, rightNote)),
          ),
          cfg.resultExtra(result),
          faultEl,
          h('div', { class: 'fr-pad-foot fr-foot-end' }, ...cfg.resultFoot(ctx).filter(Boolean)),
        ].filter(Boolean);
      }
      mountTwoCol(header, topHero, body, { focusSelector });
    }

    paint();
    return wrap;
  }

  // =========================================================================
  // 练习台 3：今日语岛
  // =========================================================================
  function buildIslandStage() {
    let isl = packs.islands.find(x => x.id === (stage.islandId || islandId)) || packs.islands[0];
    const leave = () => goHome('[data-area="chat"] .k-btn.primary');
    const chunkRows = res => (res.chunks || []).map(c => lineRow(c.fr, c.zh, [hearBtn(c.fr), keepBtn(c, isl.zh)]));

    return buildMonologueStage({
      name: 'island', title: '今日语岛', ariaLabel: '今日语岛练习台', leave,
      totalSec: 30, dialUnit: '秒故事', minSec: 0,
      recId: 'isl-rec', micId: 'isl-mic', shadowId: 'isl-shadow',
      startLabel: '开始讲故事', stopLabel: '停止讲述',
      inputLabel: '你的今日小故事', maxlength: 4000, readOnlyWhileBusy: true,
      placeholder: () => '讲一件今天真发生的事，说出来或写在这里',
      apiCall: text => api.postIsland({ island_id: isl.id, text }),
      failMsg: why => `朋友没回上：${why}。你讲的还在`,
      leftTitle: '你讲的', rightTitle: '30 秒地道版', hearLabel: '听', shadowLabel: '影子跟读',
      targetOf: res => res.story_fr, rightNoteOf: res => res.story_zh,
      headerExtras: ctx => {
        const pick = (item, focus) => { if (ctx.busy) return; isl = item; islandId = item.id; ctx.reset(focus); };
        const openMore = () => {
          const box = openSheet({
            title: '换一个主题', returnFocusSelector: '[data-focus-id="isl-more"]',
            kids: islandRows(isl.id, item => { box.close(); pick(item, '[data-focus-id="isl-more"]'); }),
          });
        };
        return [
          h('div', { class: 'fr-st-packs' }, ...packs.islands.map(item => pill(item.zh, () => pick(item, `[data-focus-id="isl-${item.id}"]`), { on: item.id === isl.id, focusId: `isl-${item.id}`, disabled: ctx.busy }))),
          btn('更多', openMore, { small: true, icon: 'more', cls: 'fr-mob-only fr-ml-auto', focusId: 'isl-more', disabled: ctx.busy }),
        ];
      },
      heroBody: () => [
        h('div', { class: 'fr-st-htop' }, h('span', { class: 'fr-st-packlbl' }, isl.zh)),
        h('div', { class: 'fr-hero-copy' }, frEl('p', isl.fr, { class: 'fr-st-bigfr' }), h('p', { class: 'fr-hero-zh' }, isl.prompt)),
      ],
      idleFoot: ctx => [
        btn(ctx.busy ? '朋友正在听' : '生成朋友回应', ctx.runSubmit, { kind: 'primary', disabled: ctx.busy }),
        btn(ctx.recording ? '停止讲述' : '开始讲故事', ctx.toggleRec, { icon: 'mic', focusId: 'isl-rec', disabled: ctx.busy }),
        btn('清空', () => ctx.reset(), { disabled: ctx.busy }),
      ],
      resultLead: res => h('div', { class: 'fr-reply' }, lineRow(res.react_fr, res.react_zh, [hearBtn(res.react_fr)])),
      resultExtra: res => h('div', { class: 'fr-res-grid fr-pc-only' },
        resCol('', lineSec('改在哪', fauteRows(res.fautes))),
        resCol('', lineSec('值得收下的说法', chunkRows(res))),
      ),
      resultFoot: ctx => [
        btn('再讲一个', () => ctx.reset(), { small: true }),
        btn('改法与收下', () => detailSheet('改法与值得收下', '[data-focus-id="isl-detail"]',
          lineSec('改在哪', fauteRows(ctx.result.fautes)), lineSec('值得收下的说法', chunkRows(ctx.result)),
          lineSec('朋友说的意思', [h('p', { class: 'fr-line-n' }, ctx.result.react_zh)]),
          lineSec('地道版的意思', [h('p', { class: 'fr-line-n' }, ctx.result.story_zh)]),
        ), { small: true, cls: 'fr-mob-only fr-short-only', focusId: 'isl-detail' }),
        btn('回到法语页', leave, { kind: 'primary', cls: 'fr-ml-auto' }),
      ],
    });
  }

  // =========================================================================
  // 练习台 4：开口卡片
  // =========================================================================
  function buildCardsStage() {
    const at = stage, queue = [], round = [], seen = new Set();
    const topUp = () => today.cards.forEach(c => {
      if (seen.has(c.id)) return;
      seen.add(c.id);
      queue.push({ ...c });
      round.push({ id: c.id, front: c.front, fr: c.kind === 'f', g: null, due: '' });
    });
    topUp();

    let flipped = false, listening = false, said = '', micErr = '', shadow = null, busy = false;
    const leave = () => goHome('[data-focus-id="due-open"]');
    const here = () => !left && isAlive() && stage === at;
    const nextCard = () => {
      const k = queue[0]?.keep;
      if (k) queue[0].keep = null;
      listening = false; stopSound();
      flipped = !!k?.flipped; said = k?.said || ''; shadow = null; micErr = '';
    };
    const stopListen = () => { listening = false; stopMic(); };

    const { wrap, mount, mountTwoCol } = createStage({
      name: 'cards', label: '开口卡片练习台', leave, autoFit: false,
      onKey(e) {
        if (!queue.length || e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key.toLowerCase() === 'v') { e.preventDefault(); if (!e.repeat) speak(); return; }
        if (flipped && ['1', '2', '3'].includes(e.key)) {
          e.preventDefault();
          const gid = ['again', 'hard', 'good'][e.key - 1];
          gradeCard(gid, GRADE_ZH[gid]);
          return;
        }
        if (onControl(e)) return;
        if (!flipped && [' ', 'Enter'].includes(e.key)) { e.preventDefault(); if (listening) finishSpeak(); else flip(); }
      },
    });
    const repaint = () => quietPaint(wrap, paint, '[data-stage="cards"]');

    function gradeCard(gid, lbl, retry) {
      const c = queue[0];
      if (!c || busy) return;
      busy = true; stopMic();
      const rid = retry?.rid || ridFor('grade', c.id, d => d.gid === gid), day = retry?.day || isoToday();
      const job = send({
        kind: 'grade', rid, day, gid, card: c, here,
        async gone() {
          busy = false;
          queue.splice(queue.indexOf(c), 1);
          if (gid === 'again') queue.push({ ...c, again: true });
          const r = round.find(x => x.id === c.id);
          if (r && !r.g) r.g = gid;
          if (r) r.due = gid === 'good' && !c.again && c.good ? `${c.good} 天后` : '明天';
          nextCard();
          showNotice(gid === 'again' ? '记下了，这轮最后再来一次' : `已记为「${lbl}」`);
          paint('[data-stage="cards"]');
          await reload();
        },
        back(why) { busy = false; lost.push({ kind: 'grade', rid, day, gid, card: c, why }); at.owe(); },
      });
      clearFault();
      return job;
    }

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
        if (card !== queue[0]) {
          queue[0].keep = { said, flipped };
          queue.unshift(...queue.splice(queue.indexOf(card), 1));
          nextCard(); repaint();
        }
        await gradeCard(d.gid, GRADE_ZH[d.gid], d);
      }
      if (here()) clearFault();
    }

    function laterCard() {
      if (busy || queue.length < 2) return;
      queue.push(queue.shift());
      nextCard(); clearFault();
      showNotice('已排到本轮最后');
      paint('[data-focus-id="card-later"]');
    }
    const canDrop = c => c.kind === 'x' && !c.again && canSwap(c.id);
    function takeOut(c) {
      const spot = round.findIndex(x => x.id === c.id), [mark] = round.splice(spot, 1), head = queue[0] === c;
      if (head) c.keep = { said, flipped };
      queue.splice(queue.indexOf(c), 1);
      if (head) nextCard();
      return pos => {
        if (!pos && queue[0]) queue[0].keep = { said, flipped };
        queue.splice(pos, 0, c);
        round.splice(spot, 0, mark);
        if (queue[0] === c) nextCard();
      };
    }
    function ride(d) {
      const graded = d.kind === 'grade';
      return Object.assign(d, {
        putBack: takeOut(d.card), at, here,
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
        back(why) {
          d.putBack(busy || flipped || listening || said.trim() ? 1 : 0);
          repaint();
          if (!graded && !canSwap(d.card.id)) { faultEl.show(lostText([{ ...d, why }])); return; }
          lost.push({ ...d, why });
          at.owe();
        },
      });
    }
    function dropCard() {
      const c = queue[0];
      if (!c || busy) return;
      commitDrop();
      let sec = UNDO_SEC;
      const num = h('span', { class: 'fr-undo-sec', 'aria-hidden': 'true' }, String(sec));
      drop = ride({
        kind: 'swap', card: c,
        bar: h('div', { class: 'fr-undo' },
          h('span', { role: 'status' }, '已拿走'),
          h('button', {
            type: 'button', class: 'k-btn secondary small', 'aria-label': '撤销，把刚才那句放回来',
            onclick: () => {
              const { putBack } = drop;
              clearInterval(drop.timer); drop = null;
              putBack(busy ? 1 : 0); clearFault();
              paint('[data-stage="cards"]');
            },
          }, h('span', null, '撤销'), num),
        ),
      });
      drop.timer = setInterval(() => { sec -= 1; num.textContent = String(sec); if (sec <= 0) commitDrop(); }, 1000);
      clearFault(); paint('[data-stage="cards"]');
    }

    const paintShadow = () => paint('[data-stage="cards"]');
    const startShadow = (focus = '[data-role="shadow-said"]') => { stopSound(); shadow = newShadow(); paint(focus); };
    const flip = () => { stopListen(); micErr = ''; flipped = true; clearFault(); paint('[data-stage="cards"]'); };
    function finishSpeak() {
      stopListen();
      if (said.trim()) { flip(); return; }
      micErr = '没听到你说的，再说一次，或写在这里';
      paint('[data-focus-id="card-mic"]');
    }
    function speak() {
      if (!queue[0] || busy) return;
      if (flipped) { if (shadow && !shadow.diff) shadowListen(shadow, paintShadow); else startShadow('[data-focus-id="shadow-mic"]'); return; }
      if (listening) { finishSpeak(); return; }
      listening = true; micErr = '';
      dictate({
        seed: said,
        onText(t) { said = t; syncTa(wrap, '.fr-pad textarea', t); },
        onFail(why) { listening = false; micErr = why; paint('[data-stage="cards"] textarea'); },
        onCut() { if (!listening) return; listening = false; queueMicrotask(() => { if (here()) repaint(); }); },
      });
      if (listening) paint('[data-focus-id="card-mic"]');
    }

    function paint(focusSelector = null) {
      const c = queue[0];
      wrap.setAttribute('data-phase', !c ? 'done' : flipped ? 'result' : listening ? 'active' : 'idle');
      const left = round.filter(r => !r.g).length, redo = queue.filter(x => x.again).length;
      const leftTxt = `剩 ${queue.length} 张${redo ? `，其中再来 ${redo} 张` : ''}`;
      const header = stageHead(leave, '', h('h2', null, '开口卡片'), drop?.bar, c && h('span', { class: 'fr-st-ctr' }, `${leftTxt}，这轮共 ${round.length} 张`));

      const waits = [drop, ...pending].filter(d => d && d.here === here);
      if (!c && waits.length) {
        wrap.setAttribute('data-phase', 'waiting');
        mount(header, card({ className: 'fr-st-panel fr-st-wait', body: h('p', { class: 'fr-line-n', role: 'status' }, drop ? '拿走了。这几秒里还能撤销，过后给你换一句' : waits.some(d => d.kind === 'swap') ? '正在换这句' : '上一张的分正在记') }), focusSelector);
        return;
      }
      if (!c) {
        const n = g => round.filter(r => r.g === g).length;
        mount(header, finishPane({
          title: round.length ? '这轮开口卡片练完了' : '这轮没有卡片了',
          dial: stageDial({ marks: round.map(r => r.g || 'left'), num: round.length || today.done, unit: '张练完' }),
          rows: round.map(r => ({ text: r.front, fr: r.fr, mark: r.g, tag: GRADE_ZH[r.g], sub: r.due })),
          sum: round.length ? `会了 ${n('good')}，差一点 ${n('hard')}，又错了 ${n('again')}` : '',
          acts: [
            btn('接着今日一说', () => { stage = { type: 'speak' }; clearFault(); renderApp('[data-stage="speak"]'); }, { kind: 'primary', icon: 'mic' }),
            btn('回到法语页', leave),
          ],
        }), focusSelector);
        return;
      }

      const typeTag = (c.kind === 'f' ? '把这句改对' : '中 → 法 开口说') + (c.again ? '  又错了，再来一次' : c.new ? '  新' : '');
      const topHero = card({
        solid: true, className: 'fr-st-hero',
        body: [
          h('div', { class: 'fr-st-htop' }, h('span', { class: 'fr-st-packlbl' }, typeTag), h('span', { class: 'fr-st-packlbl fr-st-mobctr' }, leftTxt)),
          h('div', { class: 'fr-hero-copy' },
            c.ctx && h('p', { class: 'fr-hero-ctx' }, c.ctx),
            c.kind === 'f' ? frEl('p', c.front, { class: 'fr-st-bigfr fr-faux-solid' }) : h('p', { class: 'fr-st-bigfr' }, c.front),
          ),
          h('div', { class: 'fr-hero-acts' }, ...[
            ...memoBtns(`card-${c.id}`, sel => { if (here()) quietPaint(wrap, paint, sel); }, 'card-self', 'fr-hero-ghost'),
            queue.length > 1 && btn('换一张', laterCard, { kind: '', cls: 'fr-hero-ghost', icon: 'swap', focusId: 'card-later' }),
            !flipped && canDrop(c) && btn('不要这句了', dropCard, { kind: '', cls: 'fr-hero-quiet', icon: 'x', focusId: 'card-drop' }),
          ].filter(Boolean)),
        ],
      });

      const ring = opts => stageDial({
        marks: [...round.filter(r => r.g).map(r => r.g), 'now', ...Array(Math.max(0, left - 1)).fill('left')].slice(0, Math.max(1, round.length)),
        num: queue.length, unit: '张待练', ...opts,
      });

      let panelBody;
      if (!flipped) {
        const ta = h('textarea', {
          class: 'fr-st-input', lang: 'fr', 'aria-label': '你的法语答案',
          placeholder: c.kind === 'f' ? '说出改对的句子，或写在这里' : '用法语说出来，或写在这里',
          oninput: e => { said = e.target.value; if (listening) stopMic(); },
        });
        ta.value = said;
        panelBody = sayPad({
          dial: ring({ active: listening, onMic: speak, micLabel: listening ? '说完了' : said.trim() ? '接着说' : '开口说', focusId: 'card-mic' }),
          input: ta,
          extra: micErr && h('p', { class: 'fr-warn', role: 'status' }, micErr),
          foot: [
            btn(listening ? '说完了，看答案' : '翻面看答案', listening ? finishSpeak : flip, { kind: 'primary' }),
            h('span', { class: 'k-note fr-pc-only' }, '空格或回车翻面，V 开口说'),
          ],
        });
      } else {
        const diff = said.trim() ? compareFrench(said, c.back) : null;
        const suggested = diff ? (diff.verdict === 'great' ? 'good' : diff.verdict === 'close' ? 'hard' : 'again') : null;
        const extra = c.kind === 'x' && c.mots?.length
          ? c.mots.map(m => [m.zh, frEl('b', m.fr)])
          : [c.why && ['为什么', c.why], c.rule && ['对应规则', h('span', null, frEl('b', c.rule.fr), `  ${c.rule.zh}`)]].filter(Boolean);
        const bare = !diff && !shadow && !extra.length;
        const answer = cmpCol('地道说法', [
          hearBtn(c.back), hearBtn(c.back, true),
          !shadow && btn('跟读复述', () => startShadow(), { small: true, icon: 'mic', focusId: 'card-shadow' }),
        ], renderDiffLine(diff, c.back, 'fr-big'));

        panelBody = [
          ...(bare ? [h('div', { class: 'fr-bare' }, ring(), answer)] : [
            h('div', { class: `fr-cmp ${diff || shadow ? '' : 'is-one'}` },
              (diff || shadow) && (shadow
                ? h('div', { class: 'fr-cmp-col' }, ...shadowPane(shadow, c.back, paintShadow, () => startShadow()))
                : cmpCol('你说的', [scoreTag(diff)], saidLine(diff))),
              answer,
            ),
            h('div', { class: 'fr-card-low' },
              extra.length ? h('dl', { class: 'fr-facts' }, ...extra.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v)))) : null,
              h('div', { class: extra.length ? 'fr-pc-only' : null }, ring()),
            ),
          ]),
          faultEl,
          h('div', { class: 'fr-grade-3', role: 'group', 'aria-label': '记忆打分三档' }, ...[
            ['again', '又错了', '这轮最后再来', '1'],
            ['hard', '差一点', '明天', '2'],
            ['good', '会了', c.again || !c.good ? '明天' : `${c.good} 天后`, '3'],
          ].map(([gid, lbl, sub, k]) => h('button', {
            type: 'button', 'data-grade': gid, class: `fr-gbtn ${suggested === gid ? 'is-suggested' : ''}`, onclick: () => gradeCard(gid, lbl),
          }, h('span', { class: 'fr-gkey fr-pc-only' }, k), h('b', null, lbl), h('small', null, suggested === gid ? `建议  ${sub}` : sub)))),
        ];
      }
      mountTwoCol(header, topHero, panelBody, { focusSelector });
    }

    pending.forEach(d => { const c = d.kind !== 'react' && queue.find(x => x.id === d.card.id); if (c) ride(Object.assign(d, { card: c })); });
    at.owe();
    paint();
    return wrap;
  }

  // =========================================================================
  // 练习台 5：今日一说
  // =========================================================================
  function buildSpeakStage() {
    let showZh = false;
    const leave = () => goHome('.k-top-a button');
    const fmtClock = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    const focusChips = () => h('div', { class: 'fr-hint-chips' }, ...today.focus.map(f => h('span', { class: 'fr-hchip' }, frEl('b', f.fr), h('span', null, f.zh))));

    return buildMonologueStage({
      name: 'speak', title: '今日一说', ariaLabel: '今日一说练习台', leave,
      totalSec: 60, dialUnit: '秒', minSec: 1,
      recId: 'speak-rec', micId: 'speak-mic', shadowId: 'speak-shadow',
      startLabel: '开始说', stopLabel: '停止说话',
      inputLabel: '你说的这一段', maxlength: 6000, ctrlEnter: true, trimOnSuccess: true,
      placeholder: () => (hasKeys() ? '顺着题目说一段，或写在这里，Ctrl+Enter 纠正' : '顺着题目说一段，或写在这里'),
      onTick: (wrap, s) => { const clk = wrap.querySelector('.fr-speak-clock'); if (clk) clk.textContent = fmtClock(s); },
      onTextChange: (wrap, t) => { const wc = wrap.querySelector('.fr-speak-wc'); if (wc) wc.textContent = `${countWords(t)} 词`; },
      apiCall: text => api.postSpeak({ text, round: 2, first: null }),
      failMsg: why => `没纠正上：${why}。你说的还在`,
      leftTitle: '你说的', rightTitle: '地道说法', hearLabel: '听示范', shadowLabel: '跟读复述',
      targetOf: res => res.naturel,
      headerExtras: ctx => [
        ctx.sec > 0 && !ctx.result && h('span', { class: 'k-tag accent fr-speak-clock' }, fmtClock(ctx.sec)),
        ctx.result && btn('更多', () => detailSheet('题目、改法和本周重点', '[data-focus-id="speak-more"]',
          h('p', { class: 'fr-recap-ok' }, ctx.result.bravo),
          lineSec('题目', [lineRow(today.scene.fr, today.scene.zh, [hearBtn(today.scene.fr), hearBtn(today.scene.fr, true)])]),
          lineSec('改在哪', fauteRows(ctx.result.fautes, 'speak-faute')),
          lineSec('本周重点', today.focus.map(f => lineRow(f.fr, f.zh, []))),
        ), { small: true, icon: 'more', cls: 'fr-mob-only fr-short-only fr-ml-auto', focusId: 'speak-more' }),
      ],
      heroBody: ctx => [
        h('div', { class: 'fr-hero-copy' }, frEl('p', `« ${today.scene.fr} »`, { class: 'fr-st-bigfr' }), showZh && h('p', { class: 'fr-hero-zh' }, today.scene.zh)),
        today.focus.length > 0 && h('div', { class: `fr-hero-focus ${ctx.result ? 'fr-pc-only' : ''}` }, h('span', { class: 'fr-st-hlbl' }, '本周重点'), focusChips()),
        h('div', { class: 'fr-hero-acts' },
          btn('听题', () => say(today.scene.fr, false), { kind: '', cls: 'fr-hero-go', icon: 'spk', focusId: 'speak-hear' }),
          btn('慢速读', () => say(today.scene.fr, true), { kind: '', cls: 'fr-hero-ghost', icon: 'spk', focusId: 'speak-slow' }),
          btn(showZh ? '收起中文' : '看中文', () => { showZh = !showZh; ctx.paint('[data-focus-id="speak-zh"]'); }, { kind: '', cls: 'fr-hero-ghost', focusId: 'speak-zh' }),
        ),
      ],
      idleFoot: ctx => [
        btn(ctx.busy ? '纠正中' : '立刻纠正', ctx.runSubmit, { kind: 'primary', disabled: ctx.busy }),
        btn(ctx.recording ? '停止说话' : '开始说', ctx.toggleRec, { icon: 'mic', focusId: 'speak-rec', disabled: ctx.busy }),
        ctx.text && !ctx.busy && btn('重录', () => ctx.reset(), { icon: 'redo' }),
        h('span', { class: 'fr-speak-wc fr-ml-auto fr-pad-mark' }, `${countWords(ctx.text)} 词`),
      ],
      resultLead: res => h('p', { class: 'fr-recap-ok' }, res.bravo),
      resultExtra: res => h('div', { class: 'fr-grow fr-said-fix' }, lineSec('改在哪', fauteRows(res.fautes, 'speak-faute'))),
      resultFoot: ctx => [
        btn('再说一段', () => ctx.reset(), { small: true }),
        btn('完成并返回', leave, { kind: 'primary', cls: 'fr-ml-auto' }),
      ],
    });
  }

  renderApp();
  await refreshData();
  if (!isAlive()) return;
  every(freshen, 30000);
  if (!stage) renderApp();
  (async () => {
    if (pending.length) {
      await sending;
      if (left || stage) return;
      await reload('列表没刷新，先看着上次的');
      if (left || stage) return;
      repaintHome();
    }
    showLost();
  })();
}
