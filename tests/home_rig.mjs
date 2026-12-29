// 不是测试：给新主页的检查用的页面。自带静态服务（web/）和编的数据，钟拨到固定钟点；写接口在页面里改成 GET ?post=，浏览器「不许发 POST」的闸照旧开着。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAllowedFontOrigins, installReadOnlyFetchGuard, launchHeadlessBrowser, sleep } from '../tools/browser_helper.mjs';
import { homeApi, local, shell } from './home_fake.mjs';

export const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webp': 'image/webp', '.png': 'image/png' };
let shift = 0; // 页面和编的数据一起往前后挪几天，见 weekday()
const iso = k => { const t = new Date(Date.now() + (k + shift) * 864e5); return new Date(t - t.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };

// 一份什么都有的主页：钟在 14:30 时，08:00 做完了，13:00 过期没勾，14:00 正在做。数全是编的
export function full() {
  const home = homeApi(), day = iso(0);
  const rows = [['07:00', '07:30', '起床', 'life'], ['08:00', '09:00', '法语听写', 'fr'], ['13:00', '13:50', '回邮件', 'flex'], ['14:00', '15:30', '补完评测表', 'ai'], ['16:00', '17:10', '健身：背和二头', 'must'], ['19:30', '20:40', '编码课', 'code']];
  const steps = [1, 2, 3, 4].map(k => ({ kind: 'code', id: `3-0${k}`, week: 3, note: '编', min: 20, tag: '', href: '#/learn', ready: true, title: `编的第 ${k} 课：把盆栽养成邻居想要的样子`, done: k < 2 })); // 路过
  const weeks = [1, 2, 3, 4, 5, 6].map(n => ({ n, title: '编', start: day, goal: '编的目标，写成一行', short: `编站${n}`, optional: false, steps: n === 3 ? steps : [], done: n < 3 ? 4 : n === 3 ? 1 : 0, total: 4 }));
  const FIELD = ['creator', 'ai_product', 'ui_design', 'learning', 'quant', 'pkm', 'workbench'];
  const item = (domain, k) => ({ id: `${domain}-${k}`, domain, url: `https://example.com/${domain}-${k}`, has_deep_dive: k === 1, saved_to_topic: false, source: k % 3 ? 'github' : 'x', title: `owner/${domain}-${k}`, one_liner: `编的一句话说明第 ${k} 条，写到大约二十来个字`, pick_reason: '编的理由，讲它能帮上哪一件具体的事，占两行左右', cover_url: null, avatar_url: null, handle: '@bian', author_name: '编', metric: k % 3 ? { kind: 'stars_week', value: 900 * k, total: 21000, estimated: k === 2 } : { kind: 'likes', value: 35 }, spark: k % 3 ? [1, 3, 4, 8] : [], is_read: false, rank: k, score: 90 - k });
  const quant = local.api()['/api/quant'];
  return {
    ...home, '/api/version': { web: 'test' },
    '/api/today': { rows }, '/api/week': { days: [...Array(7)].map((_, k) => ({ date: iso(k - (new Date(Date.now() + shift * 864e5).getDay() + 6) % 7), rows })) }, '/api/log': [{ kind: 'done', day, start: '08:00', title: '法语听写' }],
    '/api/route': { weeks, steps, stray: [], done: 9, total: 24, next: steps[1], core_done: 9, core_total: 24, week: 3, stuck: false, code: { passed: 3, total: 9 }, feedback: { passed: 0, peeked: 0, hard: [] } },
    '/api/body': { goal: { start_kg: 333, target_lo: 323, target_hi: 325, bottle_ml: 500 }, lost: 1.5, progress: 0.2, weights: [{ day: iso(-40), kg: 331 }], last_weight_date: iso(-40),
      rings: { water: { value: 1500, target: 2500, state: 'on' }, sleep: { value: 432, target: 480 }, activity: { value: 412, target: 560 } }, week: [-1, 0].map(k => ({ day: iso(k), sleep_min: 408 + 24 * (k + 1), steps: 7290 + 1130 * (k + 1), active_kcal: 412 })) },
    '/api/progress': { gym: [3, 3, 4, 2, 3, 4, 4, 1].map((n, i) => ({ week: iso(-7 * (7 - i)), n, min: n * 58 })) },
    '/api/gym/volume': { chest: 11, back: 13, quads: 4, hamstrings: 3, glutes: 2, calves: 1, front_delts: 3, side_delts: 3, rear_delts: 2, biceps: 4, triceps: 3, forearms: 1, brachialis: 1, abs: 2, obliques: 1 },
    '/api/gym/next': { day, kind: 'J2', title: '背和二头', minutes: 65, days: [{ kind: 'J2', name: '背和二头' }], pairs: [{ a: { id: 'row', zh: '划船', primary: ['back'], secondary: ['biceps'] }, b: null, min: 10 }], week: { done: 1, n: 4 } },
    '/api/review': [['课程甲舞台灯光学', 62, 100, 12], ['课程乙乐理入门', 41, 100, null], ['课程丙摄影器材保养法', 78, 100, null]].map(([name, done, total, days_left]) => ({ name, done, total, days_left })), '/api/review/weights': [{ name: '课程甲舞台灯光学', code: 'AA101 编', weight: 2, where: '', project: false }],
    '/api/radar/domains': { date: day, stale: false, top: { domain: 'creator', id: 'creator-1' }, domains: FIELD.map(id => ({ id, items: [1, 2, 3].map(k => item(id, k)) })) },
    ...local.api(), ...(quant && { '/api/quant': { ...quant, alerts: [] } }),
  };
}

const DIVE = { tldr: '编的一句话总结', sections: [{ key: 'pain', md: '编的正文，讲它解决什么麻烦' }], terms: [], how_steps: [], links: [] }; // 有深拆的条目，单条接口给的正文

export async function rig(prefix) {
  const me = { api: full(), broken: new Set(), hung: new Set(), posts: [], streams: new Set(), files: {}, slow: {}, why: {} }; // slow：这个文件晚几毫秒给；why：写接口拒绝时的 detail
  const POST = {
    '/api/body/water': () => { const b = me.api['/api/body'] = structuredClone(me.api['/api/body']); return { ok: true, ml: b.rings.water.value += 500 }; },
    '/api/body/water/undo': () => { const b = me.api['/api/body'] = structuredClone(me.api['/api/body']); return { ok: true, ml: b.rings.water.value -= 500 }; },
    '/api/body/weight': b => { const x = me.api['/api/body'] = structuredClone(me.api['/api/body']); x.last_weight_date = b.day; x.weights.push(b); return { ok: true }; },
    '/api/log/done': b => { me.api['/api/log'] = [...me.api['/api/log'].filter(x => x.start !== b.start || x.title !== b.title), ...(b.done ? [{ kind: 'done', day: b.day, start: b.start, title: b.title }] : [])]; return { ok: true }; },
    '/api/schedule/edit': () => ({ ok: true }),
  };
  const radarItem = id => me.api['/api/radar/domains'].domains.flatMap(d => d.items).find(x => x.id === id);
  const server = http.createServer(async (q, r) => {
    const at = new URL(q.url, 'http://x'), p = decodeURIComponent(at.pathname), post = at.searchParams.get('post'), f = me.files[p] || path.join(WEB, p === '/' ? 'index.html' : p);
    const json = (x, code = 200) => r.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(x));
    if (p === '/api/events' && me.broken.has(p)) return json({}, 500); // 事件流一直连不上
    if (p === '/api/events') { me.streams.add(r); r.on('close', () => me.streams.delete(r)); return r.writeHead(200, { 'Content-Type': 'text/event-stream' }).write('retry: 60000\n\n'); }
    if (me.hung.has(p)) return;
    if (me.slow[p]) await sleep(me.slow[p]);
    if (p.startsWith('/api/') && !me.files[p]) {
      if (me.broken.has(p)) return json({}, 500);
      if (me.why[p]) return json({ detail: me.why[p] }, 422);
      const body = post != null && JSON.parse(post);
      if (post != null) me.posts.push([p, body]);
      const own = await me.hook?.(p, post != null ? body : undefined, at.searchParams); // 某页自己的假接口：回 [状态码, 内容]，不归它管就回空
      if (own) return json(own[1], own[0]);
      const radar = p.match(/^\/api\/radar\/items\/([^/]+)(\/state)?$/);
      if (radar) { const x = radarItem(radar[1]); if (!x) return json({}, 404); if (radar[2]) Object.assign(x, body); return json({ ...x, deep_dive: x.has_deep_dive ? DIVE : null }); }
      if (post != null) return POST[p] ? json(POST[p](body)) : json({}, 404);
      return p in me.api ? json(me.api[p]) : json({}, 404);
    }
    if (!fs.existsSync(f)) return r.writeHead(404).end();
    r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }).end(p === '/' ? shell(fs.readFileSync(f, 'utf8')) : fs.readFileSync(f));
  });
  await new Promise(k => server.listen(0, '127.0.0.1', k));
  const base = me.base = `http://127.0.0.1:${server.address().port}`, br = await launchHeadlessBrowser(prefix), cdp = me.cdp = br.cdp;
  await installReadOnlyFetchGuard(cdp, { expectedOrigin: base, allowedFontOrigins: getAllowedFontOrigins(), onBlocked() {} });
  me.weekday = d => { shift = d - ((new Date().getDay() + 6) % 7 + 1); me.api = full(); }; // 1 是周一：和星期有关的测试固定在这一天跑
  me.reset = () => { shift = 0; me.api = full(); me.broken = new Set(); me.hung = new Set(); me.posts.length = 0; me.files = {}; me.slow = {}; me.why = {}; me.hook = null; };
  me.ev = async e => {
    const r = await cdp.send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  me.until = async (e, what = e, ms = 6000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (await me.ev(e).catch(() => false)) return; assert.fail(`等不到：${what}`); };
  me.settled = async () => { await me.until("document.body.classList.contains('settled')", '全部画完', 9000); await me.ev('document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))'); };
  const spy = (hour, fast) => `(()=>{if(location.protocol==='about:')return;
    const D=Date,n=new D();window.__at=new D(n.getFullYear(),n.getMonth(),n.getDate(),0,0,0).getTime()+${hour}*36e5+${shift}*864e5-n.getTime();
    window.Date=class extends D{constructor(...a){a.length?super(...a):super(D.now()+__at)}static now(){return D.now()+__at}};
    ${fast ? 'const si=window.setInterval;window.setInterval=(f,ms,...a)=>si(f,ms>=15000?200:ms,...a);' : ''}
    window.__asks=[];window.__errs=[];addEventListener('error',e=>e.message&&__errs.push(e.message));addEventListener('unhandledrejection',e=>__errs.push(String(e.reason)));
    const ce=console.error;console.error=(...a)=>{__errs.push(a.map(String).join(' '));ce(...a)};
    const f=window.fetch;window.fetch=(a,o)=>{__asks.push(new URL(a.url||a,location.href).pathname);return o?.method==='POST'?f(a+'?post='+encodeURIComponent(o.body??'null'),{signal:o.signal}):f(a,o)}})()`;
  let injected;
  me.open = async ([w, h] = [1440, 900], { keep = false, hour = 14.5, hash = '', fast = false, settle = true } = {}) => {
    if (!keep) await me.ev('try{localStorage.clear();sessionStorage.clear()}catch{}');
    if (injected) await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: injected });
    injected = (await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: spy(hour, fast) })).identifier;
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 821 });
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: w < 821 });
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await me.until("location.href==='about:blank'", '空白页');
    await cdp.send('Page.navigate', { url: `${base}/${hash}` });
    await me.until("!!document.querySelector('#app>*')", '页面');
    if (settle) await me.settled();
  };
  me.close = async () => { server.close(); server.closeAllConnections(); await br.close(); };
  return me;
}
