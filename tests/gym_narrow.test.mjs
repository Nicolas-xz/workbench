// 健身页在窄电脑窗口里：按钮不伸出卡片、「今天」那格不切字、动作没显示全要写明还有几个。
// 自带静态服务和现编的数据，不用开测试服；想拿测试服的数据量一遍：GYM_TEST_URL=http://127.0.0.1:<端口> node --test tests/gym_narrow.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFile, spawnSync } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AUDIT } from './gym_rig.mjs';
import { buildSettleExpr, getAllowedFontOrigins, installReadOnlyFetchGuard, launchHeadlessBrowser, parseTestUrl } from '../tools/browser_helper.mjs';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const WIDTHS = [1180, 1024, 900, 860], HEIGHTS = [800, 768];
const ymd = d => d.toLocaleDateString('sv');
const plus = n => ymd(new Date(Date.now() + n * 864e5));

// 部位名要用「腿」这种会被翻译的字：带译文时卡头才和真的一样是两行
// 现编的数据：n 个动作，今天该练；fb = 昨天的反馈没填，open = 练到一半
function fake({ n, fb, open, tired, stop }) {
  const ex = i => ({ id: `x${i}`, zh: '高位下拉', fr: 'Tirage vertical', equipment: 'cable', sets: 3, rep_low: 10, rep_high: 12, target: null, note: '', weight: i ? 20 : null, /* 第一个还在找重量：那行字会带译文 */ reason: '', step_kg: 1, primary: 'back', secondary: [], cues: [], approx: false, video: null, alts: [], last: [] });
  const monday = -((new Date().getDay() + 6) % 7);
  return {
    '/api/gym/next': {
      day: plus(0), kind: 'd3', title: 'Jambes', about: '', deload: false, warmup: [], minutes: 50, stopped_muscles: stop ? ['chest'] : [],
      pairs: Array.from({ length: n }, (_, i) => ({ a: ex(i), b: null, min: 5 })),
      week: { n: 7, done: 1, days: Array.from({ length: 7 }, (_, i) => ({ day: plus(monday + i), kind: `d${i % 5 + 1}`, state: monday + i < 0 ? 'done' : 'planned' })) },
      open: open ? { n: 4, logged: [] } : null, rotation: {}, days: [1, 2, 3, 4, 5].map(i => ({ kind: `d${i}`, name: '腿' })),
      ...(tired ? { tired: { sleep_min: 300, reason: '昨晚只睡了 5 小时 0 分，今天每项少做一组，重量不加' } } : {}),
      feedback_due: fb ? { day: plus(-1), kind: 'd1' } : null,
    },
    '/api/gym/volume': { back: 40, chest: 32, quads: 24, biceps: 20, triceps: 16, abs: 12, calves: 8 },
    '/api/body': {
      goal: { height_cm: 170, age: 30, sex: 'male', start_day: plus(-30), start_kg: 80, target_lo: 70, target_hi: 70, end_day: plus(90), bottle_ml: 500 },
      weights: [], plan: { rate: 0.5, mid: 70, expected_today: 78, points: [] }, status: { state: 'nodata' }, trend: null, adjusts: [], lost: 0, progress: 0,
      targets: { kcal: 2000, protein_g: 100, water_ml: 2000, tdee: 2400, basis: '', adjust_total: 0, reasons: [] },
      rings: Object.fromEntries(['training', 'activity', 'sleep', 'water'].map(k => [k, { value: 100, target: 400, done: false, state: '' }])),
      week: Array.from({ length: 7 }, (_, i) => ({ day: plus(i - 6), sleep_min: 400, steps: 5000, active_kcal: 300 })),
    },
    '/api/week': { days: [{ date: plus(0), rows: [['14:00', '15:00', '健身', '习惯']] }] },
    '/api/version': { web: 'test' },
  };
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
let data = {};
const server = http.createServer((q, r) => {
  const p = new URL(q.url, 'http://x').pathname, f = path.join(WEB, p === '/' ? 'index.html' : p);
  if (p in data) return r.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(data[p]));
  if (p.startsWith('/api/') || !fs.existsSync(f)) return r.writeHead(404).end();
  r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }).end(fs.readFileSync(f));
});

// 五种标准尺寸在 gym_page.test.mjs 里量；这里量夹在中间的窄窗：同一把尺，另加按钮不伸出主卡、动作一个不少
const measure = () => {
  const bad = [], seen = e => e.checkVisibility({ visibilityProperty: true }), R = e => e.getBoundingClientRect(), hero = document.querySelector('.gy-hero'), box = R(hero);
  for (const b of hero.querySelectorAll('button,a')) if (seen(b) && (R(b).right > box.right + 0.5 || R(b).bottom > box.bottom + 0.5 || R(b).left < box.left - 0.5)) bad.push(`按钮「${b.getAttribute('aria-label') || b.innerText.trim()}」伸出主卡`);
  if (innerWidth > 1000 && [...document.querySelectorAll('.gp>*')].some(e => R(e).bottom > innerHeight + 1)) bad.push('一屏放不下');
  return { bad, shown: [...hero.querySelectorAll('.gy-reel [data-f]')].filter(seen).length };
};

const LIMIT = 60_000; // 浏览器崩了 CDP 不会再回话：到点报红，不一直挂着
const own = !process.env.GYM_TEST_URL;
let base, br, ev;
const T0 = Date.now(), secs = from => ((Date.now() - from) / 1000).toFixed(1);
let nth = 0; // 地址每次不同：只有 # 后面一样时浏览器不重新加载
let began = T0; // 这一条测试什么时候开始的
// 等到训练卡画出来为止。一次次短问：一条长命令会先撞上「20 秒没回话」。从这条测试开始算 limit 毫秒，赶在单条时限前报清楚
const go = async (opts, limit = LIMIT - 10_000) => {
  data = opts ? fake(opts) : {};
  await br.cdp.send('Page.navigate', { url: `${base}/?${++nth}#/gym` });
  const t = Date.now();
  while (!await ev(`!!document.querySelector('.gy-hero.idle [data-f=go]')`)) {
    if (Date.now() - began > limit) {
      const at = secs(t), page = await ev(`location.href+' 页面开头：'+((document.querySelector('#app')?.innerText.trim()||document.body?.innerText.trim()||'（空白）').replace(/\\s+/g,' ').slice(0,120))`);
      throw new Error(`页面 ${at} 秒没画出来（这条测试已跑 ${secs(began)} 秒）：${page}`);
    }
    await new Promise(r => setTimeout(r, 50));
  }
};
// 这台机器上开着几个无头浏览器（含自己这个；只数主进程）
const headless = () => new Promise(ok => {
  const [cmd, args] = process.platform === 'win32'
    ? ['powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='msedge.exe' or Name='chrome.exe'" | % CommandLine`]]
    : ['ps', ['-eo', 'args']];
  execFile(cmd, args, { timeout: 10_000, maxBuffer: 1e8 }, (e, out) => ok(e ? '没数出来' : `${out.split('\n').filter(l => /edge|chrom/i.test(l) && l.includes('--headless') && !l.includes('--type=')).length} 个`));
});
const frame = () => ev('new Promise(r=>{requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)));setTimeout(()=>r(false),2000)})');
const size = (width, height) => br.cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });

test.before(async () => {
  if (own) { await new Promise(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`; }
  else base = parseTestUrl(process.env.GYM_TEST_URL).base;
  br = await launchHeadlessBrowser('gym-narrow-');
  const LATE = Symbol('没回话');
  // 浏览器退出或卡死后 CDP 不回话：每条命令都限时
  const send = br.cdp.send;
  br.cdp.send = async (method, params) => {
    // 放行请求的结果没人看，不限时：浏览器一关它们永远等不到回话，定时器会把跑完的进程再吊 20 秒
    if (/^Fetch\.(continue|fail)Request$/.test(method)) return send(method, params);
    let t;
    const at = Date.now(), late = new Promise(r => { t = setTimeout(r, 20_000, LATE); });
    const r = await Promise.race([send(method, params), late]).finally(() => clearTimeout(t));
    if (r !== LATE) return r;
    const what = (params?.url || params?.expression || '').replace(/\s+/g, ' ').slice(0, 80), waited = secs(at), one = secs(began), all = secs(T0);
    throw new Error(`浏览器没回话：${method} ${what}｜等了 ${waited} 秒｜这台机器上无头浏览器 ${await headless()}｜这条测试开始 ${one} 秒、整份测试开始 ${all} 秒`);
  };
  await installReadOnlyFetchGuard(br.cdp, { expectedOrigin: base, allowedFontOrigins: getAllowedFontOrigins(), onBlocked() {} });
  ev = async e => {
    const r = await br.cdp.send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
}, { timeout: LIMIT });
let dead = false;
test.beforeEach(async () => { // 上一条把浏览器弄崩了：后面的马上红，不用一条条等满
  began = Date.now();
  if (dead) throw new Error('浏览器已经没了');
  dead = true; await ev('1'); dead = false;
}, { timeout: 5000 });
// 只结束这次测试自己起的浏览器：从本进程的子进程里按临时目录名认，不按程序名
const killOwn = () => {
  for (const h of process._getActiveHandles()) {
    if (!h.pid || !h.spawnargs?.some(a => a.includes('gym-narrow-'))) continue;
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(h.pid), '/T', '/F'], { stdio: 'ignore', timeout: 5000 });
    else h.kill('SIGKILL');
  }
};
test.after(async () => {
  server.close(); server.closeAllConnections();
  killOwn(); // 先结束再删临时目录：等 Edge 自己慢慢退，文件锁着，机器忙时光删目录就能卡十来秒
  if (br) br.cdp.send = async () => {};
  try { await br?.close(); } finally { setTimeout(() => process.exit(1), 10_000).unref(); } // 收完尾还有东西吊着进程才会走到这里：报红退出
}, { timeout: 30_000 }); // 删目录最多自己等 11 秒，再加结束浏览器

const CASES = own
  ? [['9 个动作', { n: 9 }], ['9 个动作、反馈没填', { n: 9, fb: true }], ['9 个动作、反馈没填、有停练、睡得少', { n: 9, fb: true, stop: true, tired: true }], ['9 个动作、练到一半', { n: 9, open: true }], ['4 个动作', { n: 4 }]]
  : [['测试服的数据', {}]];
for (const [name, opts] of CASES) test(`窄电脑窗口：${name}`, { timeout: LIMIT }, async () => {
  const bad = [];
  await go(opts);
  for (const w of opts.fb ? [1366, ...WIDTHS] : WIDTHS) for (const h of HEIGHTS) {
    await size(w, h);
    await ev(buildSettleExpr(1500, 60));
    // 等版面排完一帧；机器忙时无头浏览器偶尔不出帧，截张图逼它画
    if (!await frame()) { await br.cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 1 }); await frame(); }
    const r = await ev(`(${measure})()`);
    bad.push(...[...r.bad, ...await ev(AUDIT)].map(b => `${w}×${h}：${b}`));
    if (opts.n && r.shown !== opts.n) bad.push(`${w}×${h}：${opts.n} 个动作只画了 ${r.shown} 个`);
  }
  assert.deepEqual(bad, []);
});

test('动作条：键盘走得到最后一个，回车就换成它', { skip: !own && '只用自带数据', timeout: LIMIT }, async () => {
  await go({ n: 9 });
  await size(1024, 768);
  await ev(buildSettleExpr(1500, 60));
  const press = async (key, code) => { for (const type of ['keyDown', 'keyUp']) await br.cdp.send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code, text: type === 'keyDown' && key === 'Enter' ? '\r' : undefined }); };
  await ev(`document.querySelector('.gy-hero [data-f=go]').focus()`);
  let on = false;
  for (let i = 0; i < 16 && !on; i++) { await press('Tab', 9); on = await ev(`document.activeElement.dataset.f==='x8'`); }
  assert.ok(on, 'Tab 走不到最后一个动作');
  await press('Enter', 13);
  assert.equal(await ev(`document.querySelector('.gy-reel [aria-current]').dataset.f`), 'x8');
});

test('页面一直不出来：报「没画出来」，带上地址', { skip: !own && '只用自带数据', timeout: LIMIT }, async () => {
  await assert.rejects(go(null, 1000), /页面 [\d.]+ 秒没画出来.*#\/gym 页面开头：/);
});

// 训练页右下「做到哪了」在窄矮电脑窗口（1001–1180 宽、高 ≤820）保证不用滚的行数：10 行（其中 3 行是 11 字长名折两行），或 12 行短名。
// 11 字是动作库里最长的名字。代码里没有行数上限（教练可以排更多，换掉了 / 不排了还会加行），超过这个数在框内滚，是定好的：卡就这么高，再压人体图就看不清了
const LONG = '引体向上（或辅助引体）';
const logFake = (n, gone, name) => {
  const d = fake({ n }), set = (exercise_id, weight, sets = 2) => Array.from({ length: sets }, (_, i) => ({ exercise_id, set_no: i + 1, weight, reps: 30, pain: false }));
  const lost = Array.from({ length: gone }, (_, i) => `g${i}`);
  d['/api/gym/next'].pairs.forEach(p => { p.a.zh = name; });
  d['/api/gym/next'].open = { n: 4 + gone * 10, logged: [...set('x1', 102.5), ...set('x2', 102.5), ...lost.flatMap(id => set(id, 20, 10)) /* 记到两位数：状态字宽一截，长名一定折两行 */] };
  d['/api/gym/exercises'] = Object.fromEntries(lost.map(id => [id, { zh: name, primary: 'back' }]));
  return d;
};
for (const [title, n, gone, name] of [['10 行、3 行长名折两行', 7, 3, LONG], ['12 行短名', 12, 0, '高位下拉']]) test(`训练页做到哪了不用滚：${title}`, { skip: !own && '只用自带数据', timeout: LIMIT }, async () => {
  for (const [w, h] of [[1024, 768], [1180, 800], [1001, 768]]) {
    await size(w, h);
    data = logFake(n, gone, name);
    await br.cdp.send('Page.navigate', { url: 'about:blank' });
    await ev('localStorage.clear()').catch(() => {});
    await br.cdp.send('Page.navigate', { url: `${base}/?${++nth}#/gym/train` });
    for (const t = Date.now(); !await ev(`document.querySelectorAll('.gy-log li').length===${n + gone}`);) {
      assert.ok(Date.now() - t < 20_000, `没画出 ${n + gone} 行：${await ev('document.body.innerText.slice(0,300)')}`);
      await new Promise(r => setTimeout(r, 50));
    }
    await ev(buildSettleExpr(1500, 60));
    if (!await frame()) { await br.cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 1 }); await frame(); }
    if (process.env.GYM_SHOT) fs.writeFileSync(path.join(process.env.GYM_SHOT, `${n + gone}-${w}x${h}.png`), Buffer.from((await br.cdp.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    const r = await ev(`(()=>{const u=document.querySelector('.gy-log ul'),li=[...u.children],c=document.querySelector('.gp-body'),end=c.getBoundingClientRect().bottom;
      return{page:document.documentElement.scrollHeight-innerHeight,w:u.clientWidth,over:u.scrollHeight-u.clientHeight,ul:u.clientHeight,rows:li.map(e=>Math.round(e.getBoundingClientRect().height)),
        two:li.filter(e=>{const s=e.querySelector('span');return s.getBoundingClientRect().height>30}).length,
        cut:li.filter(e=>[...e.firstElementChild.children].some(x=>x.scrollWidth>x.clientWidth+1&&x.clientWidth)).length,
        out:[...c.querySelectorAll('*')].filter(e=>e.getClientRects().length&&e.getBoundingClientRect().bottom>end+.5).length}})()`);
    const at = `${w}×${h} ${JSON.stringify(r)}`;
    if (process.env.GYM_SHOT) console.log(title, at);
    assert.ok(r.over <= 4, `框里要上下滚：${at}`);
    assert.equal(r.two, w < 1100 ? gone : 0, `只有 1024 这一档带「不排了」的长名行折两行：${at}`); // 宽一点就放得下一行
    assert.deepEqual([r.cut, r.out], [0, 0], `裁字或人体卡掉出：${at}`);
    assert.deepEqual(await ev(AUDIT), [], at);
  }
});
