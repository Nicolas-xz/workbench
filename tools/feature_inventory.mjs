// 用法：node tools/feature_inventory.mjs [http://127.0.0.1:8791] [--only home|radar]
// 旧功能清单检查：首页（#/）与 AI 前沿雷达页（#/radar）改版丢功能就变红（退出码 1）。
// 退出码：0 测到的全部通过（这份数据测不到的写「没测」，不算在通过里）；1 有检查失败；2 参数/地址/测试服或浏览器不可用；3 其余通过但有可选页没配置（由 check.py 映射为必查 SKIP）。
// 用本机 Edge（无界面）打开独立测试服（默认 8791），禁止连接 8790；所有非 GET 请求均在网络层拦截，不写数据、不点任何写按钮。
import os from "node:os";
import {
  APP_READY_EXPR,
  buildSettleExpr,
  getAllowedFontOrigins,
  installReadOnlyFetchGuard,
  launchHeadlessBrowser,
  localExtra,
  parseTestUrl,
  probeWorkbench,
  sleep,
} from "./browser_helper.mjs";
import { titleOf } from "../web/radar.js";

const ALLOWED_FONT_ORIGINS = getAllowedFontOrigins();
const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
const positionalUrl = args.find((a, i) => !a.startsWith("--") && !(args[i - 1]?.startsWith("--")));
const { base, expectedOrigin } = parseTestUrl(positionalUrl ?? "http://127.0.0.1:8791");

const only = opt("--only");
const allScopes = [...(localExtra.INVENTORY_SCOPES ?? []), "home", "radar"];
const allowedScopes = new Set(allScopes);
const scopes = only ? only.split(",").map(s => s.trim()).filter(Boolean) : allScopes;
if (!scopes.length || scopes.some(s => !allowedScopes.has(s))) {
  console.error(`用法：node tools/feature_inventory.mjs [http://127.0.0.1:8791] [--only ${allScopes.join("|")}]`);
  process.exit(2);
}

await probeWorkbench(base);

const RENDER_WAIT_MS = Math.max(500, Number(process.env.FEATURE_INVENTORY_RENDER_WAIT_MS || process.env.ONE_SCREEN_RENDER_WAIT_MS || 6000));
const SETTLE_MS = Math.max(0, Number(process.env.FEATURE_INVENTORY_SETTLE_MS || process.env.ONE_SCREEN_SETTLE_MS || 1200));
const EXIT_OPTIONAL_UNCONFIGURED = 3;

const results = [];
const blocked = [];
const pageErrors = [];
const loadErrors = [];

// 这些非 GET 照样拦住、不落库，只是不算失败。打开雷达条目会记「看过」，那几条的 state 地址在雷达检查里逐个补进来
const silentBlockPaths = [];
const muteReadMarks = ids => silentBlockPaths.push(...ids.map(id => new URL(`/api/radar/items/${id}/state`, base).pathname));

function record(name, ok, detail = "") {
  results.push({ name, status: ok ? "pass" : "fail", detail: String(detail || "") });
}

function recordSkip(name, reason) {
  results.push({ name, status: "skip", detail: String(reason || "") });
}

// 这份数据下测不到的：输出里写明，不算通过，也不改退出码（账户全有数据是常态，不能因此一直红）
function recordUntested(name, reason) {
  results.push({ name, status: "untested", detail: reason });
}

async function fetchJson(urlPath) {
  const r = await fetch(`${base}${urlPath}`, { redirect: "manual", signal: AbortSignal.timeout(5000) });
  if (r.status !== 200) throw new Error(`${urlPath} 返回 HTTP ${r.status}`);
  return r.json();
}

async function evalJs(cdp, expression, awaitPromise = false) {
  const { result, exceptionDetails } = await cdp.send("Runtime.evaluate", {
    expression,
    awaitPromise,
    returnByValue: true,
  });
  if (exceptionDetails) {
    const msg = exceptionDetails.exception?.description || exceptionDetails.text || "脚本执行失败";
    throw new Error(String(msg).split("\n")[0]);
  }
  return result?.value;
}

// 页面卡死时 evalJs 永远不回：最多等 ms 毫秒，到点当作 late
function within(promise, ms, late) {
  let timer;
  return Promise.race([promise, new Promise(ok => { timer = setTimeout(ok, ms, late); })]).finally(() => clearTimeout(timer));
}

async function waitFor(cdp, expr, timeoutMs = RENDER_WAIT_MS) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const val = await within(evalJs(cdp, expr), deadline - Date.now() + 2000, false); // 只防卡死：页面忙、回得慢一点的照样算
      if (val) return true;
    } catch {}
    await sleep(100);
  }
  return false;
}

const cpuTimes = () => os.cpus().reduce(([idle, all], { times: t }) => [idle + t.idle, all + t.user + t.nice + t.sys + t.irq + t.idle], [0, 0]);

// 首页等超时那一刻的现场，写成一行（check.py 会截断多行）。还没下完的文件浏览器不记，不在里面；外站不给看的写 0
async function homeTimeoutInfo(cdp, [idle0, all0]) {
  const [idle, all] = cpuTimes();
  const files = await within(evalJs(cdp, `[...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')].sort((a, b) => b.responseEnd - a.responseEnd).map(e => {
    const u = new URL(e.name);
    return (u.origin === location.origin ? '' : u.host) + u.pathname + ' ' + [e.startTime, e.requestStart, e.responseStart, e.responseEnd].map(Math.round).join('/');
  }).join('，')`), 2000, '读不到（页面没回应）').catch(e => `读不到（${e.message}）`);
  return `：等的这段时间整机 CPU ${Math.round(100 * (1 - (idle - idle0) / (all - all0)))}%，可用内存 ${(os.freemem() / 2 ** 30).toFixed(1)}G；已下完的文件（开始/等到连接/首字节/完成，打开页面后的毫秒数，最晚的在前）：${files}`;
}

async function navigateAndWait(cdp, hash, readyExpr) {
  const cpu0 = cpuTimes(), scene = () => (hash === "#/" ? homeTimeoutInfo(cdp, cpu0) : "");
  await cdp.send("Page.navigate", { url: "about:blank" });
  await sleep(40);
  const targetUrl = new URL(hash, `${base}/`).href;
  const nav = await cdp.send("Page.navigate", { url: targetUrl });
  if (nav?.errorText) throw new Error(`导航失败：${nav.errorText}`);
  const appOk = await waitFor(cdp, APP_READY_EXPR);
  if (!appOk) throw new Error(`等待 #app 渲染超时（${hash}）${await scene()}`);
  if (readyExpr) {
    const readyOk = await waitFor(cdp, readyExpr);
    if (!readyOk) throw new Error(`等待页面内容就绪超时（${hash}）${await scene()}`);
  }
  if (SETTLE_MS > 0) {
    await evalJs(cdp, buildSettleExpr(SETTLE_MS), true).catch(() => {});
  }
}

async function clickCenter(cdp, selector, { forbidSelector = null } = {}) {
  const info = await evalJs(
    cdp,
    `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return { ok: false, reason: '找不到元素：' + ${JSON.stringify(selector)} };
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return { ok: false, reason: '元素不可见：' + ${JSON.stringify(selector)} };
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return { ok: false, reason: '元素尺寸为 0：' + ${JSON.stringify(selector)} };
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return { ok: false, reason: '元素不在视口内：' + ${JSON.stringify(selector)} };
      const hit = document.elementFromPoint(x, y);
      const forbid = ${JSON.stringify(forbidSelector)};
      if (forbid && hit && hit.closest(forbid)) return { ok: false, reason: '点击点落入禁止区域：' + forbid };
      if (!hit || (!el.contains(hit) && !hit.contains(el))) {
        return { ok: false, reason: '元素被遮挡，命中了：' + (hit ? hit.tagName + '.' + [...hit.classList].join('.') : 'null') };
      }
      return { ok: true, x, y };
    })()`,
  );
  if (!info?.ok) throw new Error(info?.reason || `无法点击 ${selector}`);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: info.x, y: info.y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: info.x, y: info.y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: info.x, y: info.y, button: "left", clickCount: 1 });
}

// 各卡先到先露，全到了 aria-busy 才去掉
const HOME_READY_EXPR = `(() => {
  const home = document.querySelector('#app .hm:not([aria-busy])');
  return !!home && ['.hm-now', '.hm-today', '.hm-act', '.hm-gym', '.hm-load', '.hm-study', '.hm-radar'].every(s => home.querySelector(s));
})()`;

async function runHomeChecks(cdp) {
  await navigateAndWait(cdp, "#/", HOME_READY_EXPR);
  await local?.homeReady(cdp);
  await sleep(250);

  // 检查首页无 failNote 错误提示
  const failNotes = await evalJs(
    cdp,
    `(() => {
      const failRe = /读不到.*稍后会自动再试|Impossible de lire|Can['’]t read.*retrying/i;
      const out = [];
      for (const el of document.querySelectorAll('#app .hm .k-state p, #app .hm p.k-note')) {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        const txt = (el.textContent || '').trim();
        if (failRe.test(txt)) out.push(txt);
      }
      return out;
    })()`,
  );
  if (failNotes.length) {
    record("首页：所有模块接口加载正常（无 failNote）", false, failNotes.join("；"));
  }

  // 逐项检查静态入口可见性与链接属性
  const checkVisible = async (name, selector, extraCheck = "") => {
    const res = await evalJs(
      cdp,
      `(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return { ok: false, detail: '找不到元素：' + ${JSON.stringify(selector)} };
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') return { ok: false, detail: '元素隐藏：' + ${JSON.stringify(selector)} };
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) return { ok: false, detail: '元素尺寸为 0：' + ${JSON.stringify(selector)} };
        ${extraCheck}
        return { ok: true, detail: '' };
      })()`,
    );
    record(name, res.ok, res.detail);
  };

  // A. 顶部主导航 5 个入口
  await checkVisible("首页入口 1：顶部导航「主页」（当前高亮）", '#side a[href="#/"][data-r="today"]', "if (!el.classList.contains('on')) return { ok: false, detail: '主页导航项未高亮 .on' };");
  await checkVisible("首页入口 2：顶部导航「本周计划」", '#side a[href="#/week"][data-r="week"]');
  await checkVisible("首页入口 3：顶部导航「课程」", '#side a[href="#/review"][data-r="review"]');
  await checkVisible("首页入口 4：顶部导航「健身」", '#side a[href="#/gym"][data-r="gym"]');
  await checkVisible("首页入口 5：顶部导航「学习」", '#side a[href="#/learn"][data-r="learn"]');

  // B. 左侧窄轨工具栏 的入口（法语 / 前沿 / 问 Claude）
  await checkVisible("首页入口 7：左侧窄轨「法语」", '#rail a.rl-fr[href="#/french"]');
  await local?.homeNav(checkVisible);
  await checkVisible("首页入口 8b：左侧窄轨「前沿」", '#rail a.rl-radar[href="#/radar"]');

  // 入口 9：问 Claude 按钮（点击展开面板再关闭，不发请求）
  {
    let ok = false, detail = "";
    try {
      await clickCenter(cdp, "#rail button.chat-fab");
      const opened = await waitFor(cdp, "document.querySelector('section.chat') && !document.querySelector('section.chat').hidden", 1500);
      if (!opened) {
        detail = "点击「问 Claude」后对话面板未展开";
      } else {
        await clickCenter(cdp, "section.chat header button.ic");
        await waitFor(cdp, "document.querySelector('section.chat')?.hidden === true", 1500);
        ok = true;
      }
    } catch (e) {
      detail = e.message;
    }
    record("首页入口 9：左侧窄轨「问 Claude」对话入口（可开合）", ok, detail);
  }

  // C–E. 顶栏和现在这件事、AI 路线、今天安排：该有的都看得见
  const checkAll = async (name, checks) => {
    const errs = await evalJs(
      cdp,
      `(() => ${JSON.stringify(checks)}.flatMap(([sel, lbl]) => {
        const el = document.querySelector('.hm ' + sel);
        if (!el) return ['缺少' + lbl];
        const r = el.getBoundingClientRect();
        return el.checkVisibility({ visibilityProperty: true }) && r.width >= 1 && r.height >= 1 ? [] : [lbl + '不可见'];
      }))()`,
    );
    record(name, errs.length === 0, errs.join("；"));
  };
  await checkAll("首页入口 11：顶栏日期、现在这件事、一天的时间带", [[".k-top h1", "日期"], [".hm-now .now-t", "现在这件事"], [".hm-now .k-band-t", "时间带"]]);
  await checkAll("首页入口 12：AI 路线（跳 #/learn 入口 / 学到第几周 / 下一步入口）", [['.hm-study .links a[href="#/learn"]', "路线入口"], [".ai .k-cells", "学完几周"], [".ai .ro-n", "下一步"]]);
  await checkAll("首页入口 13：今天安排（跳 #/week 入口与清单）", [['.hm-today .k-card-h a[href="#/week"]', "周计划入口"], [".hm-today .k-week", "这一周每天做完几件"], [".hm-today :is(.k-row, .k-state)", "今天的清单"]]);

  // F. 可选的本机小卡（必须在切走路由前检验）
  await local?.homeCard(cdp);

  // G. 各卡的入口点了跳到哪（活动卡里绝不点喝水、记体重的「+」）
  const clickTileNav = async (name, clickSel, expectedHash, opts = {}) => {
    let ok = false, detail = "";
    try {
      await clickCenter(cdp, clickSel, opts);
      const jumped = await waitFor(cdp, `location.hash === ${JSON.stringify(expectedHash)}`, 2500);
      if (!jumped) {
        const actual = await evalJs(cdp, "location.hash");
        detail = `点击后期望跳到 ${expectedHash}，实际 ${actual}`;
      } else {
        ok = true;
      }
      await navigateAndWait(cdp, "#/", HOME_READY_EXPR);
    } catch (e) {
      ok = false; // 跳过去了但没回到首页，也不算过
      detail = e.message;
    }
    record(name, ok, detail);
  };

  await clickTileNav("首页入口 15：活动卡入口（点击跳 #/gym）", '.hm-act a[href="#/gym"]', "#/gym", { forbidSelector: ".k-well" });
  await clickTileNav("首页入口 15b：开练入口（点击跳 #/gym/train）", '.hm-gym a[href="#/gym/train"]', "#/gym/train");
  await clickTileNav("首页入口 16：法语每日练习入口（点击跳 #/french）", '.hm-study .fr a[href="#/french"]', "#/french");
  await clickTileNav("首页入口 17：课程复习入口（点击跳 #/review）", '.hm-study .links a[href="#/review"]', "#/review");

  // 每张卡的图都在，图上的数和接口对得上
  {
    const errs = [];
    try {
      const [route, review, weights, french, stats, gym] = await Promise.all(["/api/route", "/api/review", "/api/review/weights", "/api/french/today", "/api/french/stats", "/api/gym/next"].map(fetchJson));
      const ui = await evalJs(
        cdp,
        `(() => {
          const $$ = sel => [...document.querySelectorAll('.hm ' + sel)], t = sel => (document.querySelector('.hm ' + sel)?.textContent || '').trim();
          return {
            weeks: $$('.ai .k-cells i').length, weeksOn: $$('.ai .k-cells i.on').length, head: t('.ai .ro-h small'), next: t('.ai .ro-n'),
            courses: $$('.cr .k-prog > li').map(x => [x.querySelector('span').textContent, x.querySelector('b').textContent]),
            bar: !!document.body.querySelector(':scope > .q-bar'), wide: innerWidth >= 1150,
            parts: $$('.hm-gym .k-body-l li').map(x => ({ name: x.querySelector('span')?.textContent, n: x.querySelector('b')?.textContent })), gymNext: t('.hm-gym h2'),
            cards: t('.fr .k-num').match(/^\\d+/)?.[0], line: $$('.fr .k-spark path.line').length,
          };
        })()`,
      );
      if (!route.error) {
        const core = route.weeks.filter(w => !w.optional), on = core.filter(w => w.total && w.done >= w.total).length;
        if (ui.weeks !== core.length || ui.weeksOn !== on) errs.push(`AI 路线该有 ${core.length} 格、${on} 格上色，实际 ${ui.weeks} 格、${ui.weeksOn} 格上色`);
        const total = route.weeks.at(-1).n; // 只有编码课的周不给，数格子会少
        if (!ui.head.includes(`共 ${total} 周`)) errs.push(`AI 路线该写共 ${total} 周，实际「${ui.head}」`);
        if (route.next && !ui.next.includes(route.next.title)) errs.push(`AI 路线下一步该是「${route.next.title}」，实际「${ui.next}」`);
      }
      const fmtCourse = c => [c.name, `${Math.round((c.done / c.total) * 100)}%`];
      const wt = Object.fromEntries(weights.map(w => [w.name, w.weight]));
      const live = review.filter(c => c.total).sort((a, b) => (wt[b.name] || 0) - (wt[a.name] || 0));
      const top3 = live.slice(0, 3).map(fmtCourse);
      const rank = c => (c.days_left != null && c.days_left >= 0 ? c.days_left : Infinity);
      const near2 = ui.bar && ui.wide && live.length > 2 ? [...live].sort((a, b) => rank(a) - rank(b)).slice(0, 2).map(fmtCourse) : null;
      const shown = JSON.stringify(ui.courses);
      if (shown !== JSON.stringify(top3) && (!near2 || shown !== JSON.stringify(near2))) {
        const want = near2 ? `${top3.map(c => c.join(" ")).join("、")}（或有横条放不下时 ${near2.map(c => c.join(" ")).join("、")}）` : top3.map(c => c.join(" ")).join("、");
        errs.push(`课程该是 ${want}，实际 ${ui.courses.map(c => c.join(" ")).join("、")}`);
      }
      if (ui.parts.length !== 6 || ["胸", "背", "腿", "肩", "手臂", "核心"].some(name => !/^\d+(\.5)?$/.test(ui.parts.find(x => x.name === name)?.n))) errs.push(`该有六个部位各带组数，实际 ${JSON.stringify(ui.parts)}`);
      const train = gym.day && (gym.coach?.mode || "train") === "train", gymName = train ? gym.days?.find(x => x.kind === gym.kind)?.name || gym.title : "";
      if (gym.day ? !ui.gymNext.includes(gymName) : !ui.gymNext) errs.push(`健身卡的下一次该是「${gym.day ? gymName || gym.coach.mode : "没有"}」，和健身页一样，实际「${ui.gymNext}」`);
      if (ui.cards !== String(french.cards.length)) errs.push(`法语待练该是 ${french.cards.length} 张，实际「${ui.cards}」`);
      if ((stats.daily || []).length > 1 && ui.line !== 1) errs.push("法语错误曲线没画出来");
    } catch (e) {
      errs.push(`读取首页图形异常：${e.message}`);
    }
    record("首页样子 20：路线一周一格、课程进度、六部位组数、下一次练什么、法语待练和错误曲线", errs.length === 0, errs.join("；"));
  }

  // 首页前沿卡：头条是接口 top 那一条（对不上时是热度最高的一条），标题旁写今天几条、没看几条
  {
    const errs = [];
    try {
      const api = await fetchJson("/api/radar/domains");
      const listed = (api.domains || []).flatMap(dom => dom.items.map(it => ({ dom, it })));
      const { dom, it: want } = listed.find(x => x.dom.id === api.top?.domain && x.it.id === api.top.id)
        || [...listed].sort((a, b) => (b.it.score ?? -1) - (a.it.score ?? -1))[0] || {};
      const read = () => evalJs(
        cdp,
        `(() => {
          const w = document.querySelector('.hm .hm-radar'), lead = w?.querySelector('.k-lead'), t = sel => (lead?.querySelector(sel)?.textContent || '').trim();
          const out = [...(w?.querySelectorAll('.k-lead, .k-item') || [])].filter(b => b.checkVisibility()).flatMap(b => {
            const e = b.querySelector('.k-item-t'), r = e.getBoundingClientRect(), box = b.getBoundingClientRect(), card = w.getBoundingClientRect();
            return r.bottom > box.bottom + 1 || box.bottom > card.bottom + 1 || e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1 ? [e.textContent.slice(0, 16)] : [];
          });
          return { text: w?.innerText || '', count: w?.querySelector('.k-card-h > span')?.textContent || '', title: t('.k-item-t'), dom: t('.k-field'), heat: t('.k-heat'), out };
        })()`,
      );
      const card = await read();
      if (want) {
        const unseen = listed.filter(x => !x.it.is_read).length;
        if (card.count !== `今天 ${listed.length} 条，没看 ${unseen} 条`) errs.push(`标题旁该写今天 ${listed.length} 条，没看 ${unseen} 条，实际「${card.count}」`);
        if (card.title !== radarTitle(want)) errs.push(`头条「${card.title}」，期望「${radarTitle(want)}」`);
        if (card.dom !== RADAR_SHORT[dom.id]) errs.push(`头条的领域期望「${RADAR_SHORT[dom.id]}」，实际「${card.dom}」`);
        const unit = want.metric?.kind === "likes" ? "赞" : "星";
        if (!card.heat.includes(unit)) errs.push(`头条的热度该按「${unit}」算，实际「${card.heat}」`);
        if (!!want.metric?.estimated !== card.heat.includes("约")) errs.push(`估的数要带「约」、实数不带，实际「${card.heat}」`);
      } else if (!/今天没有够好的|今天的还没整理出来/.test(card.text)) {
        errs.push(`一条都没有时要说明今天没有，实际「${card.text.slice(0, 60)}」`);
      }
      if (/null|undefined|NaN/.test(card.text)) errs.push(`前沿卡出现坏字：「${card.text.slice(0, 80)}」`);
      if (card.out.length) errs.push(`标题被裁：${card.out.join("、")}`);
      if (want) {
        await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await evalJs(cdp, "[...document.querySelectorAll('.hm-views button')].find(b => b.textContent === '资讯').click()");
        await sleep(400);
        const m = await read();
        if (!m.text.includes(radarTitle(want))) errs.push("手机 390×844 点「资讯」看不到头条");
        if (m.out.length) errs.push(`手机 390×844 标题被裁：${m.out.join("、")}`);
      }
    } catch (e) {
      errs.push(`读取或比对首页前沿卡异常：${e.message}`);
    } finally {
      await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      await sleep(200);
    }
    record("首页入口 19a：前沿卡头条是接口 top，写今天几条、没看几条", errs.length === 0, errs.join("；"));
  }

  await clickTileNav("首页入口 19：前沿卡入口（点击跳 #/radar）", '.hm-radar a[href="#/radar"]', "#/radar");
  await runHomeFaults(cdp);
}

// 接口出错时首页说不说真话：在页面里换掉 fetch 的返回（纯中文界面，好对字），null = 503，其余当 200 的内容
const HOME_CARDS = { 今天安排: ".hm-today", 活动: ".hm-act", 练什么: ".hm-gym", 每周健身: ".hm-load", 法语: ".hm-study .fr", "AI 路线": ".hm-study .ai", 课程: ".hm-study .cr", 前沿: ".hm-radar" };
async function runHomeFaults(cdp) {
  const RETRY = "，稍后会自动再试";
  const withFakes = async (fakes, fn) => {
    const { identifier } = await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `(() => {
        if (location.protocol === 'about:') return;
        for (const k of Object.keys(localStorage)) if (k.startsWith('wb_last:')) localStorage.removeItem(k); // 不留上次的：不然读不到时写的是「没更新到」
        window.__fakes = ${JSON.stringify(fakes)}; window.__errs = 0; window.__busy = 0; window.__last = 0;
        const real = window.fetch.bind(window), err = console.error;
        console.error = (...xs) => { window.__errs++; err(...xs); };
        window.fetch = (u, o) => { const p = new URL(u, location.href).pathname; return p in __fakes ? Promise.resolve(new Response(JSON.stringify(__fakes[p] ?? {}), { status: __fakes[p] === null ? 503 : 200, headers: { 'content-type': 'application/json' } })) : (__busy++, real(u, o).finally(() => { __busy--; __last = performance.now(); })); };
      })()`,
    });
    try {
      await navigateAndWait(cdp, "#/", null);
      await waitFor(cdp, "!!document.querySelector('#app .hm:not([aria-busy]), #app > .note')");
      await waitFor(cdp, "window.__busy === 0 && performance.now() - window.__last > 300"); // 请求都回来、画完了再看
      return await fn();
    } finally {
      await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
    }
  };
  const cards = () => evalJs(cdp, `({ page: (document.querySelector('#app')?.textContent || '').slice(0, 60), errs: window.__errs, text: Object.fromEntries(Object.entries(${JSON.stringify(HOME_CARDS)}).map(([k, s]) => [k, document.querySelector('.hm ' + s)?.textContent ?? null])) })`);
  const onlyBad = (s, bad, says, when) => {
    const gone = Object.keys(s.text).filter(k => s.text[k] === null);
    if (gone.length) return [`${when}：${gone.join("、")} 不见了，整页是「${s.page}」`];
    const errs = Object.keys(s.text).filter(k => k !== bad && s.text[k].includes("读不到")).map(k => `${when}：${k}也跟着写了读不到`);
    if (bad && !s.text[bad].includes(says + RETRY)) errs.push(`${when}：${bad}该写「${says + RETRY}」，实际「${s.text[bad].slice(0, 60)}」`);
    return errs;
  };

  // 1. 回 200 但内容是 {}：只有那张卡说读不到；进页时、数据变了重画时都一样，好了能画回来
  {
    const errs = [];
    for (const [path, bad, says, kind] of [
      ["/api/french/stats", "法语", "读不到错误率"], ["/api/french/today", "法语", "读不到法语"], ["/api/review", "课程", "读不到课程进度", "review"], ["/api/route", "AI 路线", "读不到学习路线", "map"],
      ["/api/today", "今天安排", "读不到今天的安排"], ["/api/log", "今天安排", "读不到打勾记录"], ["/api/week", "今天安排", "读不到这一周"], ["/api/body", "活动", "读不到身体数据"],
      ["/api/gym/next", "练什么", "读不到下一次练什么"], ["/api/progress", "每周健身", "读不到每周健身"], ["/api/radar/domains", "前沿", "读不到前沿", "radar"],
    ]) {
      try {
        errs.push(...await withFakes({ [path]: {} }, async () => {
          const first = await cards(), out = onlyBad(first, bad, says, `${path} 回 {}`);
          if (!out.length && !first.errs) out.push(`${path} 回 {}：控制台里没有报错，被悄悄吞掉了`);
          if (out.length || !kind) return out;
          const fire = async fakes => { await evalJs(cdp, `window.__fakes = ${JSON.stringify(fakes)}; dispatchEvent(new CustomEvent('live', { detail: '${kind}' }))`); await sleep(50); await waitFor(cdp, "window.__busy === 0 && performance.now() - window.__last > 300"); return cards(); };
          const back = await fire({});
          if (back.text[bad]?.includes("读不到")) out.push(`${path} 好了以后，${bad}没画回来`);
          return [...out, ...onlyBad(await fire({ [path]: {} }), bad, says, `${path} 重画时回 {}`)];
        }));
      } catch (e) {
        errs.push(`${path}：${e.message}`);
      }
    }
    record("首页出错 21：一个接口回 {}，只有那张卡写读不到，其余卡照常", errs.length === 0, errs.join("；"));
  }

  // 2. 训练量读不到就说读不到，真的是 0 才写 0
  {
    const errs = [];
    try {
      const zero = Object.fromEntries(Object.keys(await fetchJson("/api/gym/volume")).map(k => [k, 0]));
      for (const [when, body] of [["训练量 503", null], ["训练量回 {}", {}], ["训练量真的是 0", zero]]) {
        const ui = await withFakes({ "/api/gym/volume": body }, () => evalJs(cdp, `({ n: [...document.querySelectorAll('.hm-gym .k-body-l li')].map(x => x.textContent), text: document.querySelector('.hm-gym').textContent })`));
        if (body === zero) {
          if (ui.n.length !== 6 || ui.n.some(x => x.match(/\d+/)?.[0] !== "0")) errs.push(`${when}：六个部位都该写 0，实际 ${ui.n.join("、")}`);
        } else if (ui.n.length || !ui.text.includes("读不到近四周组数" + RETRY)) errs.push(`${when}：该写读不到近四周组数、不列组数，实际「${ui.text.slice(0, 60)}」`);
      }
    } catch (e) {
      errs.push(e.message);
    }
    record("首页出错 22：训练量读不到就说读不到，真的是 0 才写 0", errs.length === 0, errs.join("；"));
  }

  // 3. 法语：不知道就不说；只有真做完了才写练完了
  {
    const errs = [];
    try {
      const day = done => ({ cards: [], minutes: 0, done, spoke: 0 });
      for (const [when, today, want] of [["今天的卡片 503", null, "读不到法语" + RETRY], ["今天没有到期的", day(0), "今天没有要练的"], ["今天的做完了", day(3), "今天练完了"]]) {
        const got = await withFakes({ "/api/french/today": today }, () => evalJs(cdp, "document.querySelector('.hm-study .fr').textContent"));
        const says = ["读不到法语" + RETRY, "今天没有要练的", "今天练完了"].filter(x => got.includes(x));
        if (says.join() !== want) errs.push(`${when}：该写「${want}」，实际「${got.slice(0, 60)}」`);
      }
    } catch (e) {
      errs.push(e.message);
    }
    record("首页出错 23：法语只在真做完时写练完了，读不到就说读不到", errs.length === 0, errs.join("；"));
  }
}

const RADAR_SHORT = { ai_product: "AI", creator: "自媒体", learning: "学习", pkm: "知识", workbench: "工程", ui_design: "UI", quant: "量化" };
const RADAR_LABEL = { stars_week: "本周涨星", stars_today: "今日涨星", likes: "X 点赞" };
const radarTitle = it => (it.one_liner || "").trim() || it.title.trim();

// 前沿页上的标题：有中文就是接口那句中文；没有时怎么用原文顶上由 titleOf 定（tests/radar.test.mjs 逐种查过）
const radarHead = it => (it.one_liner || "").trim() || titleOf(it);
// 在页面里读一批条目上写着什么（被收起的行也读，所以用 textContent）
const RADAR_READ = `(root => [...root.querySelectorAll('[data-id]')].map(e => ({
  id: e.dataset.id,
  title: (e.querySelector('.t')?.textContent || '').trim(),
  heat: (e.querySelector('.heat')?.textContent || '').trim(),
  pic: !!e.querySelector('.art, .mini, .who'),
  zh: e.textContent.split('中文待补').length - 1,
})))`;
// 每一条照接口核对：标题全等、有缩略图、「约」、指标种类（星还是赞；写全称的地方还要对上本周 / 今天）、「中文待补」一条一处
function radarItemErrs(seen, items, { full = () => false, today = true } = {}) {
  const errs = [];
  for (const it of items) {
    const c = seen.find(x => x.id === it.id), m = it.metric;
    if (!c) { errs.push(`页面上没有 ${it.id}`); continue; }
    if (c.title !== radarHead(it)) errs.push(`${it.id} 标题「${c.title.slice(0, 30)}」，期望「${radarHead(it).slice(0, 30)}」`);
    if (!c.pic) errs.push(`${it.id} 没有缩略图`);
    const miss = (it.one_liner || "").trim() ? 0 : 1;
    if (c.zh !== miss) errs.push(`${it.id}「中文待补」期望 ${miss} 处，实际 ${c.zh} 处`);
    if (m?.value == null) { if (c.heat) errs.push(`${it.id} 没有指标却写了「${c.heat}」`); continue; }
    const likes = m.kind === "likes";
    if (c.heat.includes("赞") !== likes || c.heat.includes("星") === likes) errs.push(`${it.id} 的指标是 ${m.kind}，页面写「${c.heat}」`);
    if (Boolean(m.estimated) !== c.heat.includes("约")) errs.push(`${it.id} 的「约」不对（${c.heat}）`);
    const span = c.heat.match(/本周|今天|当天/)?.[0] || "", want = !full(it) || likes ? "" : m.kind === "stars_today" ? (today ? "今天" : "当天") : "本周";
    if (span !== want) errs.push(`${it.id} 的指标是 ${m.kind}，期望写「${want}」，页面写「${c.heat}」`);
  }
  return errs;
}

async function runRadarChecks(cdp) {
  let domains = null;
  let api = null;
  let when = "今天";
  try {
    api = await fetchJson("/api/radar/domains");
    domains = api.domains;
    if (api.date && api.date !== (await fetchJson("/api/radar/days")).today) when = "那天";
  } catch (e) {
    record("雷达页预检：读取 /api/radar/domains 接口", false, e.message);
    return;
  }
  const full = domains.filter(d => d.items.length > 0);
  const allItems = domains.flatMap(d => d.items);
  const byScore = (a, b) => (b.score ?? -1) - (a.score ?? -1);
  const topItem = (api.top && allItems.find(it => it.id === api.top.id)) || [...allItems].sort(byScore)[0] || null;
  const lead = topItem;
  const LEAD = lead ? `#app .pg-radar .lead[data-id="${lead.id}"]` : "#app .pg-radar .lead[data-id]";
  const idsOf = d => d.items.map(it => it.id);
  muteReadMarks(domains.flatMap(idsOf));

  const textErrs = text => {
    const errs = [];
    for (const bad of ["null", "undefined", "NaN", "质量分", "已完成筛选评分与中文提炼", "𝕏"]) {
      if (new RegExp(`(^|[^A-Za-z])${bad}([^A-Za-z]|$)`).test(text)) errs.push(`页面出现「${bad}」`);
    }
    return errs;
  };

  await navigateAndWait(cdp, "#/radar", null);
  await waitFor(cdp, "!!document.querySelector('#app .pg-radar .wall[data-state=\"ready\"]')", 3500);
  await sleep(250);

  const info = await evalJs(
    cdp,
    `(() => {
      const pg = document.querySelector('#app .pg-radar');
      const rail = document.querySelector('#rail a.rl-radar[href="#/radar"]');
      const rr = rail?.getBoundingClientRect();
      const txt = (el, sel) => (el.querySelector(sel)?.textContent || '').trim();
      return {
        hash: location.hash,
        hasPg: !!pg,
        scroll: !!pg && pg.classList.contains('scroll'),
        railVis: !!rr && rr.width > 0 && rr.height > 0 && getComputedStyle(rail).visibility !== 'hidden',
        hasOld: !!document.querySelector('#app .rx, #app .r-front, #app .r-aside, #app .r-table-card, #app .r-drawer'),
        leadId: pg?.querySelector('.lead[data-id]')?.dataset.id || null,
        text: pg?.innerText || '',
        zhMiss: (pg?.textContent || '').split('中文待补').length - 1,
        items: pg ? ${RADAR_READ}(pg) : [],
        cards: [...document.querySelectorAll('#app .pg-radar .domain')].map(c => ({
          id: c.dataset.domain,
          name: txt(c, 'h2'),
          all: txt(c, '.k-link'),
          href: c.querySelector('a.k-link')?.getAttribute('href') || '',
          note: txt(c, ':scope > .note'),
          ids: [...c.querySelectorAll('[data-id]')].map(e => e.dataset.id),
          text: c.innerText,
        })),
        zeros: [...document.querySelectorAll('#app .pg-radar .zero > span')].map(s => ({ name: txt(s, 'b'), text: s.textContent.trim() })),
      };
    })()`,
  );

  record(
    "雷达页 1：#/radar 能打开且左侧工具栏有雷达入口",
    info.hasPg && info.hash === "#/radar" && info.railVis,
    [
      !info.hasPg && "未渲染 #app .pg-radar",
      info.hash !== "#/radar" && `路由为 ${info.hash}`,
      !info.railVis && "左侧工具栏缺少可见的 #rail a.rl-radar[href=\"#/radar\"]",
    ].filter(Boolean).join("；"),
  );

  // 旧清单里没有恢复的：领域卡上的图标（新样子的领域卡只写短名字，不画图标）、领域全名（改用短名字）
  const expectedCardDomains = full.filter(d => d.items.some(it => it.id !== lead?.id));
  {
    const errs = [];
    if (lead && info.leadId !== lead.id) errs.push(`封面头条期望 ${lead.id}，实际 ${info.leadId}`);
    if (info.cards.map(c => c.id).join() !== expectedCardDomains.map(d => d.id).join()) {
      errs.push(`领域卡顺序期望 [${expectedCardDomains.map(d => d.id)}]，实际 [${info.cards.map(c => c.id)}]`);
    }
    for (const d of expectedCardDomains) {
      const wantIds = d.items.filter(it => it.id !== lead?.id).sort(byScore).map(it => it.id);
      const c = info.cards.find(x => x.id === d.id);
      if (!c) { errs.push(`缺少领域卡 ${d.id}`); continue; }
      const short = RADAR_SHORT[d.id] || d.name;
      if (c.name !== short) errs.push(`领域名期望「${short}」，实际「${c.name}」`);
      if (c.all !== `全部 ${d.items.length} 条`) errs.push(`${short} 条数期望「全部 ${d.items.length} 条」，实际「${c.all}」`);
      if (c.href !== `#/radar?d=${d.id}`) errs.push(`${short} 的「全部」指向 ${c.href}`);
      if (c.note !== (d.note || "").trim()) errs.push(`${short} 的领域说明期望「${d.note || ""}」，实际「${c.note}」`);
      if (c.ids.join() !== wantIds.join()) errs.push(`${short} 卡内条目期望 [${wantIds}]，实际 [${c.ids}]`);
    }
    // 底部说明：没有条目的领域各写一次（没说明的写「今天没有够格的」）；有条目却没有卡的，有说明才写。
    // 一条都没有的那天只写抓取出错的领域，那时的样子由 tests/radar_page.test.mjs 查
    const below = allItems.length ? domains.filter(x => !x.items.length || (x.note && !expectedCardDomains.includes(x))) : [];
    for (const z of below) {
      const short = RADAR_SHORT[z.id] || z.name, got = info.zeros.filter(x => x.name === short).map(x => x.text), want = short + (z.note || `${when}没有够格的`);
      if (got.join("｜") !== want) errs.push(`底部说明期望一处「${want}」，实际「${got.join("｜")}」`);
    }
    if (allItems.length && info.zeros.length !== below.length) errs.push(`底部说明期望 ${below.length} 条，实际 ${info.zeros.length} 条`);
    errs.push(...radarItemErrs(info.items, allItems, { full: it => it.id === lead?.id, today: when === "今天" }));
    record("雷达页 2：总览封面与领域卡的顺序、条数、地址、说明，每条的标题、缩略图、「约」和指标照接口", errs.length === 0, errs.slice(0, 6).join("；"));
  }

  record(
    "雷达页 3：允许整页自然滚动，旧版式和旧类名都已清除",
    info.scroll && !info.hasOld,
    [
      !info.scroll && ".pg-radar 未带 .scroll",
      info.hasOld && "仍残留旧版 .rx / .r-front / .r-drawer",
    ].filter(Boolean).join("；"),
  );

  {
    const errs = textErrs(info.text), miss = allItems.filter(it => !(it.one_liner || "").trim()).length;
    if (info.zhMiss !== miss) errs.push(`「中文待补」期望 ${miss} 处，实际 ${info.zhMiss} 处`);
    record("雷达页 4：页面没有坏字和写死的不实文案，「中文待补」的数目照接口", errs.length === 0, errs.join("；"));
  }

  // 4a. 单领域页：从最下面一张领域卡点「全部」进去，后退回到原来的滚动位置
  if (info.cards.length) {
    const errs = [];
    const targetId = info.cards[info.cards.length - 1].id;
    const d = domains.find(x => x.id === targetId) || full[0];
    const readPage = `(() => {
      const pg = document.querySelector('#app .pg-radar');
      return {
        pills: [...document.querySelectorAll('#app .pg-radar .pill')].map(t => t.dataset.domain),
        on: document.querySelector('#app .pg-radar .pill[aria-current="page"]')?.dataset.domain || '',
        ids: [...document.querySelectorAll('#app .pg-radar .group [data-id]')].map(c => c.dataset.id),
        items: pg ? ${RADAR_READ}(pg) : [],
        note: (document.querySelector('#app .pg-radar .inside > .note')?.textContent || '').trim(),
        groups: [...document.querySelectorAll('#app .pg-radar .group')].map(g => ({ name: g.querySelector('h2')?.textContent || '', none: g.textContent.split('没有够格的').length - 1 })),
        text: pg?.innerText || '',
      };
    })()`;
    try {
      const sel = `#app .pg-radar .domain[data-domain="${d.id}"] .k-link`;
      await evalJs(cdp, `document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({ block: 'center' })`);
      await sleep(120);
      const y0 = await evalJs(cdp, "Math.round(scrollY)");
      await clickCenter(cdp, sel);
      const ready = await waitFor(cdp, "!!document.querySelector('#app .pg-radar .inside[data-state=\"ready\"]')", 3000);
      if (!ready) errs.push("点「全部」没有打开单领域页");
      else {
        const hash = await evalJs(cdp, "location.hash");
        if (hash !== `#/radar?d=${d.id}`) errs.push(`地址期望 #/radar?d=${d.id}，实际 ${hash}`);
        const pg = await evalJs(cdp, readPage);
        if (pg.pills.join() !== domains.map(x => x.id).join()) errs.push(`页签期望 [${domains.map(x => x.id)}]，实际 [${pg.pills}]`);
        if (pg.on !== d.id) errs.push(`选中的页签是「${pg.on}」，期望「${d.id}」`);
        const wantIds = [
          ...d.items.filter(x => x.source === "github").sort(byScore),
          ...d.items.filter(x => x.source === "x").sort(byScore),
        ].map(x => x.id);
        if (pg.ids.join() !== wantIds.join()) errs.push(`单领域页条目顺序期望 [${wantIds}]，实际 [${pg.ids}]`);
        errs.push(...textErrs(pg.text), ...radarItemErrs(pg.items, d.items));
        if (pg.note !== (d.note || "").trim()) errs.push(`单领域页的领域说明期望「${d.note || ""}」，实际「${pg.note}」`);
        for (const z of domains.filter(x => x.items.length === 0)) {
          await clickCenter(cdp, `#app .pg-radar .pill[data-domain="${z.id}"]`);
          await waitFor(cdp, `document.querySelector('#app .pg-radar .pill[aria-current="page"]')?.dataset.domain === '${z.id}'`, 1500);
          const zp = await evalJs(cdp, readPage);
          if (zp.ids.length) errs.push(`${z.name} 0 条，页面却塞了别的条目`);
          if (zp.note !== (z.note || "").trim()) errs.push(`${z.name} 单领域页的说明期望「${z.note || ""}」，实际「${zp.note}」`);
          // GitHub、X 两边各写一次；说明里讲的是别的原因（没抓到、没配来源）时一次都不写
          const none = !z.note || z.note.includes("没有够格的") ? 1 : 0;
          if (zp.groups.length !== 2 || zp.groups.some(g => g.none !== none)) errs.push(`${z.name} 单领域页两边「没有够格的」各该 ${none} 次，实际 ${zp.groups.map(g => `${g.name} ${g.none}`).join("、")}`);
        }
        await evalJs(cdp, "history.back()");
        const back = await waitFor(cdp, "location.hash === '#/radar' && !!document.querySelector('#app .pg-radar .wall[data-state=\"ready\"]')", 3000);
        await sleep(250);
        const y1 = await evalJs(cdp, "Math.round(scrollY)");
        if (!back) errs.push("后退没有回到总览");
        else if (Math.abs(y1 - y0) > 4) errs.push(`后退后滚动位置 ${y1}，原来是 ${y0}`);
      }
      for (const bad of ["nope", "constructor"]) {
        await evalJs(cdp, `location.hash = '#/radar?d=${bad}'`);
        const home = await waitFor(cdp, "location.hash === '#/radar' && !!document.querySelector('#app .pg-radar .wall[data-state=\"ready\"]')", 3000);
        if (!home) errs.push(`d=${bad} 没有回总览（${await evalJs(cdp, "location.hash")}）`);
      }
    } catch (e) {
      errs.push(`单领域页检查异常：${e.message}`);
    }
    record("雷达页 4a：「全部」进单领域页，页签、条目照接口，后退回原滚动位置，d 写错回总览", errs.length === 0, errs.join("；"));
    await navigateAndWait(cdp, "#/radar", null);
    await waitFor(cdp, "!!document.querySelector('#app .pg-radar .wall[data-state=\"ready\"]')", 3000);
  }

  // 5. 电脑端居中讲解层：居中展示 + 上一条 / 下一条切换 + 关闭焦点回原卡
  if (lead) {
    const errs = [];
    const totalCount = allItems.length;
    // 翻的顺序：封面，然后照领域卡从上到下、卡里照热度
    const order = [lead, ...domains.flatMap(d => d.items.filter(it => it.id !== lead.id).sort(byScore))].map(it => it.id);
    const leadShort = (d => RADAR_SHORT[d.id] || d.name)(domains.find(d => d.items.includes(lead)));
    try {
      await clickCenter(cdp, LEAD);
      const opened = await waitFor(cdp, "document.querySelector('#app .pg-radar dialog.reader')?.open === true", 2000);
      if (!opened) {
        errs.push("点击封面头条后未打开 dialog.reader");
      } else {
        await sleep(150);
        const rd = await evalJs(
          cdp,
          `(() => {
            const dlg = document.querySelector('#app .pg-radar dialog.reader');
            const sheet = dlg?.querySelector('.sheet');
            const sr = sheet?.getBoundingClientRect();
            const prev = dlg?.querySelector('.turn-b.before');
            const next = dlg?.querySelector('.turn-b.after');
            const pos = (dlg?.querySelector('.sheet-h .n')?.textContent || '').trim();
            const centerDiff = sr ? Math.abs((sr.left + sr.right) / 2 - innerWidth / 2) : 9999;
            return {
              hasSheet: !!sheet,
              sheetW: sr ? Math.round(sr.width) : 0,
              centerDiff: Math.round(centerDiff),
              prevDisabled: prev ? prev.disabled : null,
              nextDisabled: next ? next.disabled : null,
              pos,
              domain: (dlg?.querySelector('.sheet-h > span')?.textContent || '').trim(),
              big: (dlg?.querySelector('.meter .big')?.textContent || '').trim(),
              facts: Object.fromEntries([...(dlg?.querySelectorAll('.meter dl > div') || [])].map(x => [x.querySelector('dt')?.textContent, x.querySelector('dd')?.textContent])),
              text: dlg?.innerText || '',
            };
          })()`,
        );
        if (/undefined|\bnull\b|NaN|质量分/.test(rd.text)) errs.push("阅读层出现坏字或「质量分」");
        // 旧版并排的三格数（指标、热度、领域）：新样子指标是大字，热度在旁边一列，领域写在层的左上角
        const m = lead.metric, kind = { stars_week: "本周", stars_today: when === "今天" ? "今天" : "当天", likes: "赞" }[m?.kind];
        if (m?.value != null && !rd.big.includes(kind)) errs.push(`阅读层的指标是 ${m.kind}，期望含「${kind}」，实际「${rd.big}」`);
        if (m?.value != null && Boolean(m.estimated) !== rd.big.includes("约")) errs.push(`阅读层的「约」不对（${rd.big}）`);
        if (lead.score != null && rd.facts.热度 !== String(lead.score)) errs.push(`阅读层热度期望 ${lead.score}，实际 ${rd.facts.热度}`);
        if (rd.domain !== leadShort) errs.push(`阅读层领域期望「${leadShort}」，实际「${rd.domain}」`);
        if (!rd.hasSheet) errs.push("阅读层缺少 .sheet");
        if (rd.centerDiff > 40) errs.push(`阅读层未居中（中心偏移 ${rd.centerDiff}px）`);
        if (rd.sheetW < 640 || rd.sheetW > 900) errs.push(`阅读层宽度异常（${rd.sheetW}px）`);
        if (rd.prevDisabled !== true) errs.push("第 1 条时上一条按钮应禁用");
        if (totalCount > 1 && rd.nextDisabled !== false) errs.push("第 1 条时下一条按钮应可用");
        if (!rd.pos.includes(`第 1 条，共 ${totalCount} 条`)) errs.push(`位置文案期望含「第 1 条，共 ${totalCount} 条」，实际「${rd.pos}」`);

        let steppedId = null;
        if (totalCount > 1 && rd.nextDisabled === false) {
          await clickCenter(cdp, "#app .pg-radar dialog.reader .turn-b.after");
          await waitFor(cdp, `(document.querySelector('#app .pg-radar dialog.reader .sheet-h .n')?.textContent || '').includes('第 2 条，共 ${totalCount} 条')`, 1500);
          steppedId = order[1];
          const now = await evalJs(cdp, "document.querySelector('#app .pg-radar dialog.reader')?.dataset.now || null");
          if (now !== steppedId) errs.push(`下一条期望 ${steppedId}，实际 ${now}`);
        }

        await clickCenter(cdp, "#app .pg-radar dialog.reader [data-act=close]");
        const closed = await waitFor(cdp, "!document.querySelector('#app .pg-radar dialog.reader[open]')", 1500);
        if (!closed) errs.push("点关闭按钮后阅读层未关闭");
        else if (steppedId) {
          const focusedId = await evalJs(cdp, "document.activeElement?.dataset?.id || null");
          if (focusedId !== steppedId) errs.push(`关闭后焦点未回到当前所看卡片（期望 ${steppedId}，实际 ${focusedId}）`);
        }

        const isOpen = want => waitFor(cdp, `Boolean(document.querySelector('#app .pg-radar dialog.reader[open]')) === ${want}`, 1500);
        const press = async (key, code) => {
          for (const type of ["rawKeyDown", "keyUp"]) await cdp.send("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: code });
        };
        const at = n => waitFor(cdp, `(document.querySelector('#app .pg-radar dialog.reader .sheet-h .n')?.textContent || '').includes('第 ${n} 条，共 ${totalCount} 条')`, 1500);
        for (const [how, close] of [
          ["Esc", () => press("Escape", 27)],
          ["点背景", async () => { for (const type of ["mousePressed", "mouseReleased"]) await cdp.send("Input.dispatchMouseEvent", { type, x: 30, y: 450, button: "left", clickCount: 1 }); }],
          ["后退键", () => evalJs(cdp, "history.back()")],
        ]) {
          await clickCenter(cdp, LEAD);
          if (!(await isOpen(true))) { errs.push(`试「${how}」时阅读层没打开`); continue; }
          if (how === "Esc" && totalCount > 1) {
            await press("ArrowRight", 39);
            if (!(await at(2))) errs.push("按 → 没有翻到第 2 条");
            await press("ArrowLeft", 37);
            if (!(await at(1))) errs.push("按 ← 没有翻回第 1 条");
          }
          await close();
          if (!(await isOpen(false))) { errs.push(`「${how}」没有关掉阅读层`); continue; }
          await sleep(120);
          const after = await evalJs(cdp, "({ hash: location.hash, focus: document.activeElement?.dataset?.id || null })");
          if (after.hash !== "#/radar") errs.push(`「${how}」关掉后地址是 ${after.hash}`);
          if (after.focus !== lead.id) errs.push(`「${how}」关掉后焦点没回原卡（${after.focus}）`);
        }
      }
    } catch (e) {
      errs.push(`电脑居中阅读层检查异常：${e.message}`);
    }
    record("雷达页 5：电脑端居中阅读层含上一条 / 下一条，翻条后关闭焦点回当前卡", errs.length === 0, errs.join("；"));
  }

  // 6. 手机端（390×844）：单列排布 + 全屏阅读页
  {
    const errs = [];
    try {
      await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
      await sleep(250);
      const mob = await evalJs(
        cdp,
        `(() => {
          const cards = [...document.querySelectorAll('#app .pg-radar .domain')].map(c => c.getBoundingClientRect());
          return { n: cards.length, oneCol: cards.every((r, i) => !i || r.top >= cards[i - 1].bottom - 1), over: document.documentElement.scrollWidth - 390 };
        })()`,
      );
      if (mob.n !== expectedCardDomains.length) errs.push(`手机端领域卡期望 ${expectedCardDomains.length} 张，实际 ${mob.n} 张`);
      if (!mob.oneCol) errs.push("手机端领域卡没有排成一列");
      if (mob.over > 1) errs.push(`手机端横向撑出 ${mob.over}px`);
      if (lead) {
        await clickCenter(cdp, LEAD);
        const opened = await waitFor(cdp, "document.querySelector('#app .pg-radar dialog.reader')?.open === true", 2000);
        if (!opened) {
          errs.push("手机端点击封面头条未打开全屏阅读页");
        } else {
          await sleep(150);
          const mrd = await evalJs(
            cdp,
            `(() => {
              const dlg = document.querySelector('#app .pg-radar dialog.reader');
              const r = dlg?.getBoundingClientRect();
              const close = dlg?.querySelector('[data-act=close]');
              const prev = dlg?.querySelector('.turn-b.before');
              const next = dlg?.querySelector('.turn-b.after');
              const vis = el => { if (!el) return false; const b = el.getBoundingClientRect(); return el.checkVisibility() && b.width > 0 && b.height > 0; };
              return { fullW: r ? Math.round(r.width) : 0, fullH: r ? Math.round(r.height) : 0, closeVis: vis(close), prevVis: vis(prev), nextVis: vis(next) };
            })()`,
          );
          if (mrd.fullW < 380 || mrd.fullH < 800) errs.push(`手机阅读页未全屏（${mrd.fullW}×${mrd.fullH}）`);
          if (!mrd.closeVis) errs.push("手机阅读页缺少关闭按钮");
          if (!mrd.prevVis || !mrd.nextVis) errs.push("手机阅读页底部缺少上一条/下一条按钮");
          await clickCenter(cdp, "#app .pg-radar dialog.reader [data-act=close]");
          const closedMob = await waitFor(cdp, "!document.querySelector('#app .pg-radar dialog.reader[open]')", 1500);
          if (!closedMob) errs.push("手机端点击关闭后阅读层未关闭");
        }
      }
    } catch (e) {
      errs.push(`手机端检查异常：${e.message}`);
    } finally {
      await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
      await sleep(120);
    }
    record("雷达页 6：手机端领域卡排成一列，阅读页全屏带关闭与底部翻条", errs.length === 0, errs.join("；"));
  }

  // 7. 关闭竞态：关闭后同一帧触发 resize，阅读层不得自己重新打开
  if (lead) {
    const errs = [];
    try {
      await navigateAndWait(cdp, "#/radar", null);
      await waitFor(cdp, "!!document.querySelector('#app .pg-radar .lead[data-id]')", 3000);
      await clickCenter(cdp, LEAD);
      const opened = await waitFor(cdp, "document.querySelector('#app .pg-radar dialog.reader')?.open === true", 2000);
      if (!opened) errs.push("前置打开阅读层失败");
      else {
        await evalJs(cdp, `document.querySelector('#app .pg-radar dialog.reader [data-act=close]')?.click(); window.dispatchEvent(new Event('resize'));`);
        await sleep(200);
        if (await evalJs(cdp, "Boolean(document.querySelector('#app .pg-radar dialog.reader[open]'))")) errs.push("关闭后立即触发 resize，阅读层重新打开了");
      }
    } catch (e) {
      errs.push(`关闭竞态检查异常：${e.message}`);
    }
    record("雷达页 7：关闭阅读层后立即 resize 不会重新打开（无关闭竞态）", errs.length === 0, errs.join("；"));
  }

  // 7a. 关掉后马上点开另一条：新的留着，只占一层历史；关掉后按前进，原来那条重新打开
  if (allItems.length > 1) {
    const errs = [];
    try {
      const at = "({ open: Boolean(document.querySelector('#app .pg-radar dialog.reader[open]')), id: history.state?.radar?.open || null, hash: location.hash })";
      const [a, b] = [lead.id, allItems.find(x => x.id !== lead.id).id];
      const open = id => `document.querySelector('#app .pg-radar [data-id="${id}"]').click();`;
      await navigateAndWait(cdp, "#/radar", null);
      await waitFor(cdp, "!!document.querySelector('#app .pg-radar .lead[data-id]')", 3000);
      await evalJs(cdp, `${open(a)} void 0`);
      await sleep(200);
      await evalJs(cdp, `document.querySelector('#app .pg-radar dialog.reader [data-act=close]').click(); ${open(b)} void 0`);
      await sleep(300);
      const s1 = await evalJs(cdp, at);
      if (!s1.open || s1.id !== b) errs.push(`关掉马上点开另一条，没留住（${JSON.stringify(s1)}）`);
      await evalJs(cdp, "document.querySelector('#app .pg-radar dialog.reader [data-act=close]')?.click()");
      await sleep(250);
      const s2 = await evalJs(cdp, at);
      if (s2.open || s2.id || s2.hash !== "#/radar") errs.push(`再关一次后不对（${JSON.stringify(s2)}）`);
      await evalJs(cdp, "history.forward()");
      await sleep(300);
      const s3 = await evalJs(cdp, at);
      if (!s3.open || s3.id !== b) errs.push(`前进没有重新打开那一条（${JSON.stringify(s3)}）`);
      await evalJs(cdp, "history.back()");
      await sleep(250);
      const s4 = await evalJs(cdp, at);
      if (s4.open || s4.hash !== "#/radar") errs.push(`前进后再后退一次没关掉（${JSON.stringify(s4)}）`);
    } catch (e) {
      errs.push(`连续开关检查异常：${e.message}`);
    }
    record("雷达页 7a：关掉马上点开另一条能留住，前进重新打开，都是后退一次就关", errs.length === 0, errs.join("；"));
  }

  // 8. 深链关闭后从列表再点开，浏览器后退只关阅读层、留在雷达页
  if (lead) {
    const errs = [];
    try {
      const firstId = lead.id;
      await navigateAndWait(cdp, "#/", null);
      await sleep(150);
      await evalJs(cdp, `location.hash = ${JSON.stringify(`#/radar/${firstId}`)}`);
      const openedDeep = await waitFor(cdp, "document.querySelector('#app .pg-radar dialog.reader')?.open === true", 3000);
      if (!openedDeep) errs.push(`深链 #/radar/${firstId} 未打开阅读层`);
      else {
        await clickCenter(cdp, "#app .pg-radar dialog.reader [data-act=close]");
        if (!(await waitFor(cdp, "!document.querySelector('#app .pg-radar dialog.reader[open]')", 1500))) errs.push("深链阅读层点关闭未关闭");
        await sleep(150);
        await clickCenter(cdp, LEAD);
        if (!(await waitFor(cdp, "document.querySelector('#app .pg-radar dialog.reader')?.open === true", 2000))) errs.push("关闭深链后从列表再点开失败");
        else {
          await evalJs(cdp, "history.back()");
          await sleep(250);
          const afterBack = await evalJs(cdp, "({ hash: location.hash, open: Boolean(document.querySelector('#app .pg-radar dialog.reader[open]')) })");
          if (afterBack.open) errs.push("深链后再打开，按后退阅读层未关闭");
          if (afterBack.hash !== "#/radar") errs.push(`深链后再打开，按后退离开了雷达页（hash=${afterBack.hash}）`);
        }
      }
    } catch (e) {
      errs.push(`深链后退检查异常：${e.message}`);
    }
    record("雷达页 8：深链关闭后再从列表打开，后退只关阅读层并留在 #/radar", errs.length === 0, errs.join("；"));
  }

  // 9. 讲解开着时从左栏切去别页：后退先回到那条讲解，再回列表，再离开前沿
  if (lead) {
    const errs = [];
    try {
      await navigateAndWait(cdp, "#/", null);
      await sleep(120);
      await evalJs(cdp, "location.hash = '#/radar'");
      await waitFor(cdp, "!!document.querySelector('#app .pg-radar .lead[data-id]')", 3000);
      await clickCenter(cdp, LEAD);
      const readerOpen = "document.querySelector('#app .pg-radar dialog.reader')?.open === true";
      const readerTitle = "(document.querySelector('#app .pg-radar dialog.reader .text h2')?.textContent || '').trim()";
      const state = async () => `hash=${await evalJs(cdp, "location.hash")}，讲解${(await evalJs(cdp, readerOpen)) ? "开着" : "没开"}`;
      if (!(await waitFor(cdp, readerOpen, 3000))) errs.push("前置打开讲解失败");
      else {
        const leadHash = await evalJs(cdp, "location.hash");
        const leadTitle = await evalJs(cdp, readerTitle);
        await evalJs(cdp, "document.querySelector('#rail a[href=\"#/french\"]')?.click()");
        if (!(await waitFor(cdp, "location.hash === '#/french'", 3000))) errs.push(`从左栏切到 #/french 失败（${await state()}）`);
        else {
          await sleep(150);
          await evalJs(cdp, "history.back()");
          if (!(await waitFor(cdp, `location.hash === ${JSON.stringify(leadHash)} && ${readerOpen} && ${readerTitle} === ${JSON.stringify(leadTitle)}`, 3000))) errs.push(`从 #/french 后退一次没回到那条讲解（应为 ${leadHash}、讲解开着、标题「${leadTitle}」；实际 ${await state()}）`);
          else {
            await sleep(200);
            await evalJs(cdp, "history.back()");
            if (!(await waitFor(cdp, `location.hash === '#/radar' && !document.querySelector('#app .pg-radar dialog.reader[open]') && !!document.querySelector('#app .pg-radar .wall[data-state="ready"]')`, 3000))) errs.push(`再后退一次没回到前沿列表（应为 #/radar、讲解关了；实际 ${await state()}）`);
            else {
              await sleep(200);
              await evalJs(cdp, "history.back()");
              if (!(await waitFor(cdp, "location.hash === '#/'", 3000))) errs.push(`再后退一次没回到 #/（实际 ${await state()}）`);
            }
          }
        }
      }
    } catch (e) {
      errs.push(`离页历史检查异常：${e.message}`);
    }
    record("雷达页 9：讲解开着时从左栏跳走，后退先回到那条讲解，再回列表，再离开", errs.length === 0, errs.join("；"));
  }

  // 10. 深链的条目不在今天的领域列表里，照样能打开
  {
    const today = new Set(domains.flatMap(idsOf));
    let old = null;
    for (const path of ["/api/radar?board=github_daily", "/api/radar?board=github_weekly", "/api/radar?board=x_hot"]) {
      old ||= (await fetchJson(path).catch(() => null))?.items?.find(it => !today.has(it.id)) || null;
    }
    if (!old) recordSkip("雷达页 10：深链条目不在今天列表里也能打开", "测试库里没有今天列表之外的条目");
    else {
      muteReadMarks([old.id]);
      await navigateAndWait(cdp, "#/", null);
      await evalJs(cdp, `location.hash = ${JSON.stringify(`#/radar/${old.id}`)}`);
      const ok = await waitFor(cdp, `document.querySelector('#app .pg-radar dialog.reader')?.open === true && (document.querySelector('#app .pg-radar dialog.reader .text h2')?.textContent || '').trim() === ${JSON.stringify(radarHead(old).trim())}`, 3000);
      record("雷达页 10：深链条目不在今天列表里也能打开", ok, ok ? "" : `#/radar/${old.id} 没打开，或标题不对`);
    }
  }

  // 11. 带 <img onerror> 标题、没有中文的数据：标题不执行，阅读层写「还没有中文说明」
  if (full.length > 0 && lead) {
    const errs = [];
    try {
      const evil = '<img src=x onerror="window.__radarXss=1">';
      const fake = structuredClone(api);
      for (const d of fake.domains) for (const it of d.items) Object.assign(it, { one_liner: null, title: evil, desc: evil, author_name: evil, handle: evil, pick_reason: evil });
      await navigateAndWait(cdp, "#/radar", null);
      await waitFor(cdp, "!!document.querySelector('#app .pg-radar .lead[data-id]')", 3000);
      await evalJs(
        cdp,
        `(() => {
          const real = window.fetch.bind(window), body = ${JSON.stringify(JSON.stringify(fake))};
          window.fetch = (u, o) => (String(u).endsWith('/api/radar/domains') ? Promise.resolve(new Response(body, { headers: { 'content-type': 'application/json' } })) : real(u, o));
          dispatchEvent(new CustomEvent('live', { detail: 'radar' }));
        })()`,
      );
      const swapped = await waitFor(cdp, "(document.querySelector('#app .pg-radar .lead .t')?.textContent || '').startsWith('<img')", 2000);
      if (!swapped) errs.push("带标签的标题没有原样显示成文字");
      const allMarked = await evalJs(cdp, "[...document.querySelectorAll('#app .pg-radar [data-id]')].filter(e => e.checkVisibility()).every(e => e.innerText.includes('中文待补'))");
      if (!allMarked) errs.push("没中文的条目在总览里不是每条都写了「中文待补」");
      await evalJs(cdp, `document.querySelector('#app .pg-radar .lead[data-id]').click()`);
      await waitFor(cdp, "document.querySelector('#app .pg-radar dialog.reader')?.open === true", 2000);
      const r = await evalJs(
        cdp,
        `({
          xss: window.__radarXss === 1,
          img: document.querySelectorAll('#app img[onerror]').length,
          missBadge: (document.querySelector('#app .pg-radar dialog.reader')?.innerText || '').includes('中文待补'),
          missRd: (document.querySelector('#app .pg-radar dialog.reader')?.innerText || '').includes('还没有中文说明'),
        })`,
      );
      if (r.xss || r.img) errs.push("标题里的 <img onerror> 被当成标签了");
      if (!r.missBadge || !r.missRd) errs.push("没中文的条目在阅读层缺少「中文待补」或「还没有中文说明」");
    } catch (e) {
      errs.push(`坏标题检查异常：${e.message}`);
    }
    record("雷达页 11：带标签的标题只当文字，没中文的阅读层写「还没有中文说明」", errs.length === 0, errs.join("；"));
  }
}

const local = localExtra.inventory?.({ expectedOrigin, sleep, fetchJson, evalJs, waitFor, navigateAndWait, clickCenter, record, recordSkip, recordUntested, HOME_READY_EXPR, RENDER_WAIT_MS });
await local?.load();

const { cdp, close } = await launchHeadlessBrowser("feature-inventory-");
try {
  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });

  await installReadOnlyFetchGuard(cdp, {
    expectedOrigin,
    allowedFontOrigins: ALLOWED_FONT_ORIGINS,
    onBlocked: msg => blocked.push(msg),
    silentBlockPaths,
  });

  cdp.on("Network.responseReceived", p => {
    const url = p.response?.url || "";
    const status = p.response?.status;
    let u = null;
    try { u = new URL(url); } catch {}
    if (!u || u.origin.toLowerCase() !== expectedOrigin) return;
    if (p.type === "Script" && (status < 200 || status >= 300)) {
      loadErrors.push(`脚本加载失败 HTTP ${status}：${url}`);
    }
  });

  local?.watch(cdp);

  cdp.on("Runtime.exceptionThrown", p => {
    const ex = p.exceptionDetails || {};
    const msg = ex.exception?.description || ex.text || "页面脚本异常";
    pageErrors.push(`pageerror：${String(msg).split("\n")[0]}`);
  });

  for (const s of localExtra.INVENTORY_SCOPES ?? []) if (scopes.includes(s)) await local.run(s, cdp);
  if (scopes.includes("home")) {
    await runHomeChecks(cdp);
  }
  if (scopes.includes("radar")) {
    await runRadarChecks(cdp);
  }

  await cdp.send("Page.navigate", { url: "about:blank" }).catch(() => {});
  await sleep(60);
} finally {
  await close();
}

for (const msg of new Set(blocked)) record("只读与隔离护栏", false, msg);
for (const msg of new Set(loadErrors)) record("脚本加载无错", false, msg);
for (const msg of new Set(pageErrors)) record("页面运行无未捕获异常", false, msg);

let failed = 0;
let skipped = 0;
let untested = 0;
for (const r of results) {
  if (r.status === "fail") {
    failed++;
    console.log(`✗ ${r.name}${r.detail ? "\n    " + r.detail : ""}`);
  } else if (r.status === "skip") {
    skipped++;
    console.log(`SKIP ${r.name}：${r.detail}`);
  } else if (r.status === "untested") {
    untested++;
    console.log(`没测 ${r.name}：${r.detail}`);
  } else {
    console.log(`✓ ${r.name}`);
  }
}
if (failed) {
  console.log(`\n${failed} 项功能清单检查未通过（共 ${results.length} 项）`);
  process.exit(1);
}
if (skipped) {
  console.log(`\n其余通过，但有可选页没配置，没验证（跳过 ${skipped} 项）`);
  process.exit(EXIT_OPTIONAL_UNCONFIGURED);
}
console.log(`\n${untested ? `${results.length - untested} 项功能清单检查通过，另有 ${untested} 项没测到（见上面「没测」）` : `全部 ${results.length} 项功能清单检查通过`}`);
process.exit(0);
