// 不是测试：法语页检查共用的页面。本机小服务给 web/ 和编的接口（french_fake.mjs），识别、朗读都是假的，不开真麦、不出声、不连外网。
// 写接口在页面里改成 GET ?post=，浏览器「不许发 POST」的闸照旧开着。FR_WEB 指到旧版的 web/ 就能对旧页跑。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAllowedFontOrigins, installReadOnlyFetchGuard, launchHeadlessBrowser, sleep } from '../tools/browser_helper.mjs';
import { createFrenchApi } from './french_fake.mjs';
import { pagesApi, shell } from './home_fake.mjs';

const WEB = process.env.FR_WEB || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webp': 'image/webp', '.png': 'image/png' };
export const ROUTES = {
  today: 'getToday', packs: 'getPacks', grade: 'postCardGrade', swap: 'postCardSwap', chunk: 'postChunk', speak: 'postSpeak', island: 'postIsland',
  'reaction/done': 'postReactionDone', 'reaction/coach': 'postReactionCoach', 'chat/turn': 'postChatTurn', 'chat/recap': 'postChatRecap', 'chat/new-scenario': 'postNewScenario',
};

// 编的假服务：GET、写接口都进 createFrenchApi；state 换一份数据，me.patch 改回包，me.down 里的接口回 500
export async function serveFrench(port = 0) {
  const me = { state: '', down: new Set(), patch: {}, saves: [] };
  me.use = (state = '') => { me.state = state; me.fr = createFrenchApi(state); me.down.clear(); me.patch = {}; me.saves.length = 0; me.fails = state === 'error' ? 1 : 0; };
  me.use();
  const other = pagesApi();
  const server = http.createServer(async (q, r) => {
    const at = new URL(q.url, 'http://x'), p = decodeURIComponent(at.pathname), post = at.searchParams.get('post');
    const json = (x, code = 200) => r.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(x));
    if (p === '/api/events') return r.writeHead(200, { 'Content-Type': 'text/event-stream' }).write('retry: 60000\n\n');
    const name = p.startsWith('/api/french/') && ROUTES[p.slice(12)];
    if (name) {
      if (me.down.has(name)) return json({}, 500);
      if (name === 'getToday' && me.state === 'error' && me.fails-- <= 0) me.fr.retryRecover();
      let raw = post || ''; if (q.method === 'POST') for await (const c of q) raw += c; // 手开测试服时是真 POST
      const body = raw ? JSON.parse(raw) : {};
      if (raw) me.saves.push([name, body]);
      try {
        const out = await me.fr[name](body);
        return json(me.patch[name] ? await me.patch[name](out, body) : out);
      } catch (e) { return json({ detail: e.message }, name.startsWith('get') ? 503 : /没听到|空/.test(e.message) ? 400 : 404); }
    }
    if (p.startsWith('/api/')) return p in other ? json(other[p]) : json({}, 404);
    const f = path.join(WEB, p === '/' ? 'index.html' : p);
    if (!fs.existsSync(f)) return r.writeHead(404).end();
    r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }).end(p === '/' ? shell(fs.readFileSync(f, 'utf8')) : fs.readFileSync(f));
  });
  await new Promise(k => server.listen(port, '127.0.0.1', k));
  me.base = `http://127.0.0.1:${server.address().port}`;
  me.close = () => { server.close(); server.closeAllConnections(); };
  return me;
}

// 页面里先装好的假东西：
// __calls 记每次接口调用；__fault = {接口名: 'hold' 卡住 | 'throw' 断网 | 'notok' AI 没答 | '500' 服务器错 | 'lost' 做成了但回音丢了}
// __mic = '' 正常听写 | 'deny' | 'capture' | 'network' | 'silent' 什么都没听到 | 'manual' 等 __hear()；__said 是听到的话；__spoken 记每次朗读
const spy = nomic => `(() => { if (location.protocol === 'about:') return;
  const NAMES = ${JSON.stringify(ROUTES)}, nap = ms => new Promise(r => setTimeout(r, ms));
  window.__calls = []; window.__fault ??= {}; window.__spoken = []; window.__mic ??= ''; window.__said ??= 'Il m’en reste deux séries, tu peux tourner avec moi'; window.__speakMs ??= 500;
  const D = Date; window.__shift ??= 0;
  window.Date = class extends D { constructor(...a) { a.length ? super(...a) : super(D.now() + __shift); } static now() { return D.now() + __shift; } };
  // 页面自己的长间隔压短：出新句每 15 秒看一次 → 0.6 秒；__fast 时每 30 秒的重取也压短
  const si = window.setInterval; window.setInterval = (fn, ms, ...a) => si(fn, ms === 15000 ? 600 : ms === 30000 && window.__fast ? 250 : ms, ...a);
  const f = window.fetch.bind(window);
  window.fetch = async (a, o = {}) => {
    const u = String(a.url || a), k = NAMES[new URL(u, location.href).pathname.slice(12)];
    const go = () => o.method === 'POST' ? f(u + '?post=' + encodeURIComponent(o.body ?? 'null'), { signal: o.signal, keepalive: o.keepalive }) : f(a, o);
    if (!k || !u.includes('/api/french/')) return go();
    __calls.push({ k, a: o.body ? JSON.parse(o.body) : null, keepalive: !!o.keepalive });
    const x = () => __fault[k];
    while (x() === 'hold') { await nap(30); if (o.signal?.aborted) throw o.signal.reason; }
    if (x() === 'throw') throw new TypeError('Failed to fetch');
    if (x() === 'timeout') throw new DOMException('timed out', 'TimeoutError');
    if (x() === '500') return new Response('{}', { status: 500 });
    if (x() === 'notok') return new Response(JSON.stringify({ ok: false, why: 'AI 没答上来' }), { status: 200 });
    if (x() === 'lost') { await go(); throw new TypeError('Failed to fetch'); }
    return go();
  };
  let voice = [{ lang: 'fr-FR', name: '编的声音', localService: true, default: true }], cur = null;
  window.__noVoice = () => { voice = []; };
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
    getVoices: () => voice, addEventListener() {}, removeEventListener() {}, speaking: false, pending: false,
    speak(u) { __spoken.push({ text: u.text, rate: u.rate, lang: u.lang }); cur = u; this.speaking = true; setTimeout(() => { if (cur !== u) return; cur = null; this.speaking = false; window.__mute ? u.onerror?.({ error: 'synthesis-failed' }) : u.onend?.(); }, __speakMs); },
    cancel() { const u = cur; cur = null; this.speaking = false; if (u) setTimeout(() => u.onerror?.({ error: 'canceled' })); },
  } });
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => { if (!window.__memoOk) throw new DOMException('测试里不开真麦', 'NotAllowedError'); return { getTracks: () => [{ stop() {} }] }; } } });
  // 「录原声」「听自己」的假件：不碰麦克风、不出声
  window.MediaRecorder = class { state = 'inactive'; mimeType = 'audio/webm'; start() { this.state = 'recording'; } stop() { this.state = 'inactive'; setTimeout(() => { this.ondataavailable?.({ data: new Blob(['x']) }); this.onstop?.(); }); } };
  window.Audio = class { play() { setTimeout(() => this.onended?.(), 1500); return Promise.resolve(); } pause() {} };
  delete window.SpeechRecognition; delete window.webkitSpeechRecognition;
  Object.defineProperty(window, 'SpeechRecognition', { configurable: true, writable: true, value: undefined }); Object.defineProperty(window, 'webkitSpeechRecognition', { configurable: true, writable: true, value: undefined });
  ${nomic ? '' : `window.webkitSpeechRecognition = class {
    start() { this.on = true; window.__rec = this; setTimeout(() => { if (!this.on) return;
      const err = { deny: 'not-allowed', capture: 'audio-capture', network: 'network' }[__mic];
      if (err) { this.onerror?.({ error: err }); this.on = false; this.onend?.(); return; }
      this.onstart?.(); if (!__mic) setTimeout(() => this.hear(__said), 20); }, 5); }
    hear(t, isFinal = true) { if (this.on) this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: t }], { isFinal })] }); }
    stop() { this.on = false; setTimeout(() => this.onend?.()); } abort() { this.stop(); } };
  window.__hear = (t, fin) => window.__rec?.hear(t, fin);`}
})()`;

export let BASE = '', srv = null;
let injected;
export async function createSession(prefix = 'french-check-') {
  srv = await serveFrench();
  BASE = `${srv.base}/#/french`;
  const browser = await launchHeadlessBrowser(prefix), { cdp } = browser, errors = [];
  await installReadOnlyFetchGuard(cdp, { expectedOrigin: srv.base, allowedFontOrigins: getAllowedFontOrigins(), onBlocked: x => errors.push(x) });
  cdp.on('Runtime.exceptionThrown', p => errors.push(`Exception: ${p.exceptionDetails.exception?.description?.split('\n')[0] || p.exceptionDetails.text}`));
  cdp.on('Runtime.consoleAPICalled', p => { if (p.type === 'error') errors.push(`ConsoleError: ${p.args.map(a => a.description?.split('\n')[0] || a.value).join(' ')}`); });
  injected = (await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: spy(false) })).identifier;
  return {
    browser, cdp, errors,
    resetErrors() { errors.length = 0; },
    assertNoErrors(ctx = '') { assert.deepEqual(errors, [], `页面报错${ctx ? `（${ctx}）` : ''}：${errors.join(' | ')}`); },
    async close() { srv.close(); await browser.close(); },
  };
}

export async function evalJs(cdp, expression) {
  const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
  return result.value;
}

export async function waitFor(cdp, expr, { timeout = 5000, interval = 40, label = '' } = {}) {
  let last;
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(interval)) {
    last = await evalJs(cdp, `(() => { try { return (${expr}); } catch { return false; } })()`).catch(() => false);
    if (last) return last;
  }
  throw new Error(`等不到（${timeout}ms）：${label || expr}，最后是 ${JSON.stringify(last)}`);
}

// 走到某个台的某一步要点的按钮；真页没有「直接跳到那一步」的地址
const GO = {
  practice: ['开始接话'], cards: ['开口卡片'], speak: ['今日一说'],
  chat: ['继续对聊|开始对聊'], island: ['=今日语岛', '讲今日故事'],
};
const T = 'Je fais du sport le matin et je travaille le soir.';
const click = (cdp, label) => waitFor(cdp, `(() => { const exact = ${JSON.stringify(label)}.startsWith('='), want = ${JSON.stringify(label)}.replace(/^=/, '').split('|');
  const b = [...(document.querySelector('dialog[open]') || document.querySelector('.pg-french')).querySelectorAll('button,[role=tab]')].filter(e => e.checkVisibility() && !e.disabled)
    .find(e => want.some(w => exact ? e.textContent.trim() === w : (e.textContent.trim() + '|' + (e.getAttribute('aria-label') || '')).includes(w)));
  if (!b) return false; b.focus(); b.click(); return true; })()`, { label: `能点「${label}」` });
const stageAt = (cdp, expr, label) => waitFor(cdp, `(() => { const s = document.querySelector('[data-stage]'); return s && (${expr}); })()`, { label, timeout: 8000 });
const settleStep = async (cdp, step) => {
  if (step === 'chat-active') await waitFor(cdp, `document.querySelector('.fr-chat-in')`, { label: '对聊输入框' });
};
async function goState(cdp, st, width) {
  const [kind, step = 'idle'] = st.split('-');
  if (width <= 820 && kind !== 'practice' && kind !== 'cards') await click(cdp, '=对聊');
  if (width <= 820 && kind === 'cards') await click(cdp, '=接话');
  if (kind === 'practice') {
    await click(cdp, '开始接话');
    if (step === 'listen') return;
    await click(cdp, '开始说');
    if (step === 'speak') return;
    await stageAt(cdp, `s.querySelector('textarea')?.value.trim()`, '听写到字'); // 没说话就点会被拦住
    await click(cdp, '说完了');
    await stageAt(cdp, `s.querySelector('.fr-res-grid')?.getAttribute('aria-busy') === null`, '对照出来');
    if (step === 'done') { await click(cdp, '完成本组'); await stageAt(cdp, `s.dataset.step === 'done'`, '接话完成'); }
    return;
  }
  if (kind === 'cards') {
    await click(cdp, '开口卡片|开始复习');
    if (step === 'active') { await evalJs(cdp, `void (window.__mic = 'manual')`); await click(cdp, '开口说'); return; }
    if (step === 'idle') return;
    if (step === 'result') { await click(cdp, '开口说'); await stageAt(cdp, `s.querySelector('textarea')?.value.trim()`, '听写到字'); await click(cdp, '说完了，看答案'); return; }
    for (let i = 0; i < 20; i++) {
      await click(cdp, '翻面看答案');
      const n = await evalJs(cdp, `document.querySelector('.fr-st-bigfr')?.textContent`);
      await evalJs(cdp, `document.querySelector('[data-grade="good"]').click()`);
      await stageAt(cdp, `s.dataset.phase === 'done' || s.querySelector('.fr-st-bigfr')?.textContent !== ${JSON.stringify(n)}`, '下一张');
      if (await evalJs(cdp, `document.querySelector('[data-stage]').dataset.phase === 'done'`)) return;
    }
  }
  if (kind === 'chat') {
    await click(cdp, '继续对聊|开始对聊');
    if (step === 'idle') return;
    await stageAt(cdp, `s.dataset.stage === 'chat'`, '对聊台');
    await click(cdp, '开始对聊');
    await settleStep(cdp, 'chat-active');
    const say = async t => { await evalJs(cdp, `(() => { const e = document.querySelector('.fr-chat-in'); e.value = ${JSON.stringify(t)}; e.dispatchEvent(new Event('input', { bubbles: true })); })()`); await click(cdp, '发送|发出'); };
    await say('Salut, je fais dos aujourd’hui');
    await stageAt(cdp, `s.querySelectorAll('.fr-bub.ai:not(.is-typing)').length === 2`, '对方回了一句');
    if (step === 'recap') { await click(cdp, '=结束|结束并'); await stageAt(cdp, `s.querySelector('[data-role="chat-recap"]')`, '复盘'); }
    return;
  }
  if (kind === 'speak') await click(cdp, '今日一说');
  if (kind === 'island') { await click(cdp, '=今日语岛'); await click(cdp, '讲今日故事'); }
  if (step === 'idle') return;
  if (step === 'active') { await evalJs(cdp, `void (window.__mic = 'manual')`); await click(cdp, kind === 'speak' ? '开始说' : '开始讲'); return; }
  await evalJs(cdp, `(() => { const e = document.querySelector('[data-stage] textarea'); e.value = ${JSON.stringify(T)}; e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await click(cdp, kind === 'speak' ? '立刻纠正' : '生成朋友回应');
  await stageAt(cdp, `s.dataset.phase === 'result'`, '结果');
}

const DATA = ['', 'empty', 'done', 'long', 'error', 'generating', 'coach-error', 'speak-error', 'nomic'];
let nomicOn = false;
export async function openPage(cdp, state = '', width = 1440, height = 900, { hash = '#/french', keep = false, inject = '' } = {}) {
  srv.use(DATA.includes(state) ? state : '');
  if (!keep) await evalJs(cdp, 'try { localStorage.clear(); sessionStorage.clear(); } catch {}');
  if ((state === 'nomic') !== nomicOn) {
    nomicOn = state === 'nomic';
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: injected });
    injected = (await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: spy(nomicOn) })).identifier;
  }
  const extra = inject && (await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: inject })).identifier;
  await size(cdp, width, height);
  await cdp.send('Page.navigate', { url: 'about:blank' });
  await waitFor(cdp, `location.href === 'about:blank'`, { label: '空白页' });
  await cdp.send('Page.navigate', { url: `${srv.base}/${hash}` });
  await waitFor(cdp, `!!document.querySelector('#app .pg-french')`, { timeout: 9000, label: '法语页挂上' });
  if (!inject) await waitFor(cdp, `!document.querySelector('#app').textContent.includes('读取中')`, { timeout: 9000, label: '「读取中」过去' });
  await evalJs(cdp, 'document.fonts.ready.then(() => 1)');
  if (extra) await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: extra });
  if (!DATA.includes(state)) await goState(cdp, state, width);
  await sleep(80);
}
export async function size(cdp, width, height) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width <= 820 });
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: width <= 820 });
}

export async function clickPoint(cdp, x, y) {
  for (const [type, b] of [['mouseMoved'], ['mousePressed', 1], ['mouseReleased', 1]]) await cdp.send('Input.dispatchMouseEvent', { type, x, y, ...(b && { button: 'left', clickCount: 1 }) });
  await sleep(60);
}

const AIM = `const hitAt = t => { t.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const r = t.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
  return { x, y, hitOk: !!(hit && (t === hit || t.contains(hit) || hit.contains(t))), rect: { top: r.top, bottom: r.bottom, left: r.left, right: r.right }, hitTag: hit?.outerHTML?.slice(0, 80) }; };
  const vis = e => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });`;
// 真鼠标点一个看得见、没被挡住的按钮；先找字全等的，再找包含的
export async function clickBtn(cdp, label, scope = '.pg-french, dialog[open]') {
  if (scope === 'document') scope = '.pg-french, dialog[open]';
  const pt = await evalJs(cdp, `(() => { ${AIM} const L = ${JSON.stringify(label)}, name = b => b.getAttribute('aria-label') || '';
    const all = [...document.querySelectorAll(${JSON.stringify(scope)})].flatMap(s => [...s.querySelectorAll('button, [role="tab"], [role="button"]')]).filter(vis);
    const t = all.find(b => name(b) === L || b.textContent.trim() === L) || all.find(b => name(b).includes(L) || b.textContent.trim().includes(L));
    if (!t) return { err: '找不到按钮：' + L + '，现有：' + all.map(b => b.textContent.trim() || name(b)).join('、') };
    return t.disabled ? { err: '按钮按不了：' + L } : hitAt(t); })()`);
  assert.ok(!pt.err, pt.err);
  assert.ok(pt.hitOk, `按钮「${label}」被挡住或出屏，(${Math.round(pt.x)},${Math.round(pt.y)}) 点到的是 ${pt.hitTag}`);
  await clickPoint(cdp, pt.x, pt.y);
  return pt;
}
export async function clickSelector(cdp, selector) {
  const pt = await evalJs(cdp, `(() => { ${AIM} const e = document.querySelector(${JSON.stringify(selector)}); return e && vis(e) ? hitAt(e) : { err: '找不到或看不见：' + ${JSON.stringify(selector)} }; })()`);
  assert.ok(!pt.err, pt.err);
  assert.ok(pt.hitOk, `「${selector}」被挡住，点到 ${pt.hitTag}`);
  await clickPoint(cdp, pt.x, pt.y);
  return pt;
}
export async function typeInto(cdp, selector, text, { clear = true } = {}) {
  await clickSelector(cdp, selector);
  if (clear) await evalJs(cdp, `(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.value = ''; e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await cdp.send('Input.insertText', { text });
  await sleep(50);
}
const KEYS = { Escape: ['Escape', 27], Tab: ['Tab', 9], Enter: ['Enter', 13, '\r'], ' ': ['Space', 32, ' '], 1: ['Digit1', 49, '1'], 2: ['Digit2', 50, '2'], 3: ['Digit3', 51, '3'], v: ['KeyV', 86, 'v'] };
export async function pressKey(cdp, k, { ctrl = false, shift = false } = {}) {
  const [code, vk, text] = KEYS[k] || [k, k.charCodeAt(0), k], o = { key: k, code, windowsVirtualKeyCode: vk, modifiers: (ctrl ? 2 : 0) | (shift ? 8 : 0) };
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...o, text: ctrl ? undefined : text });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...o });
  await sleep(70);
}
export const setFault = (cdp, f) => evalJs(cdp, `void (window.__fault = ${JSON.stringify(f)})`);
export const callsOf = (cdp, k) => evalJs(cdp, `window.__calls.filter(c => c.k === ${JSON.stringify(k)}).map(c => c.a || null)`);
// 就地的失败提示：看得见、自己带「再试一次」
export const failText = cdp => evalJs(cdp, `(() => { const vis = e => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const a = [...(document.querySelector('dialog[open]') || document.querySelector('.pg-french')).querySelectorAll('[role="alert"]')].filter(vis).find(e => [...e.querySelectorAll('button')].some(b => vis(b) && b.textContent.trim() === '再试一次'));
  return a ? a.textContent.replace('再试一次', '').trim() : ''; })()`);
export const injectApi = async () => {}; // 接口的假故障在开页时就装好了
