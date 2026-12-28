// 复核2 第 5、6、7、10 处（手机收纳、超宽、半张空白、占位字）和第 11 处（弄坏还绿的 5 个地方）
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createFrenchApi } from './french_fake.mjs';
import {
  createSession, evalJs, waitFor, openPage, clickBtn, clickSelector, typeInto, pressKey, injectApi, callsOf,
} from './french_rig.mjs';

let s, cdp;
before(async () => { s = await createSession('french-stage-'); cdp = s.cdp; await injectApi(cdp); });
after(async () => { await s?.close(); });
beforeEach(() => s.resetErrors());

const ev = x => evalJs(cdp, x);
const until = (x, label, timeout = 3000) => waitFor(cdp, x, { label, timeout });
const click = (l, scope) => clickBtn(cdp, l, scope);
const P = await createFrenchApi('').getPacks();
const firstCtx = P.reactions.find(r => r.pack === 'gym' && !r.done)?.ctx;
const PHONES = [[390, 844], [375, 667]];
// 屏上真看得见的字（在可视区内、没被裁掉）
const seen = (sel = '#app') => ev(`(() => {
  const o = [];
  const w = document.createTreeWalker(document.querySelector(${JSON.stringify(sel)}), 4);
  for (let n; (n = w.nextNode());) {
    const e = n.parentElement;
    if (!n.textContent.trim() || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const r = document.createRange(); r.selectNodeContents(n);
    const b = r.getBoundingClientRect();
    if (b.width < 1 || b.bottom > innerHeight + 1 || b.right > innerWidth + 1) continue;
    o.push(n.textContent);
  }
  return o.join(' ');
})()`);
const closeSheet = async () => { await pressKey(cdp, 'Escape'); await until(`!document.querySelector('dialog[open]')`, '弹层关上'); };

for (const [w, h] of PHONES) {
  test(`5 ${w}×${h} 接话情境句直接看得见，首页和练习台都是`, async () => {
    await openPage(cdp, '', w, h);
    const ctx = firstCtx;
    assert.ok(ctx?.length > 4, '情境句本身要有');
    assert.ok((await seen()).includes(ctx), `首页主卡看不到情境「${ctx}」`);
    await click('开始接话');
    assert.ok((await seen('[data-stage]')).includes(ctx), `听题步看不到情境「${ctx}」`);
    await click('开始说');
    assert.ok((await seen('[data-stage]')).includes(ctx), `说话步看不到情境「${ctx}」`);
  });

  test(`5 ${w}×${h} 语岛 5 个主题在「更多」里点得到、换得上`, async () => {
    await openPage(cdp, '', w, h);
    await clickBtn(cdp, '对聊', '.fr-sw-mobile');
    await click('今日语岛', '[data-area="chat"]');
    await click('讲今日故事');
    const n = await ev(`document.querySelectorAll('.fr-st-packs button').length`);
    await click('更多', '[data-stage]');
    const rows = await ev(`[...document.querySelectorAll('dialog[open] .fr-pick-row')].map(e => e.querySelector('b').textContent)`);
    assert.equal(rows.length, 5, `更多里的主题数（台上藏着 ${n} 个）`);
    const before = await seen('[data-stage]');
    const next = rows.find(r => !before.includes(r));
    await click(next, 'dialog[open]');
    await until(`!document.querySelector('dialog[open]')`, '选完关上');
    assert.ok((await seen('[data-stage]')).includes(next), `台上换成「${next}」`);
  });

  test(`5 ${w}×${h} 今日一说结果页：本周重点在「更多」里点得到`, async () => {
    await openPage(cdp, 'speak-result', w, h);
    await until(`document.querySelector('[data-stage]').dataset.phase === 'result'`, '结果页');
    if (!(await seen('[data-stage]')).includes('本周重点')) {
      await clickBtn(cdp, '更多', '[data-stage]');
      assert.ok((await ev(`document.querySelector('dialog[open]').textContent`)).includes('本周重点'), '更多里要有本周重点');
      await closeSheet();
    }
  });

  test(`6 ${w}×${h} 语岛开始讲之后不超宽`, async () => {
    await openPage(cdp, '', w, h);
    await clickBtn(cdp, '对聊', '.fr-sw-mobile');
    await click('今日语岛', '[data-area="chat"]');
    await click('讲今日故事');
    await click('开始讲故事');
    const r = await ev(`(() => { const d = document.scrollingElement; return { sw: d.scrollWidth, sh: d.scrollHeight, out: [...document.querySelectorAll('[data-stage] *')].filter(e => !e.closest('.k-contours') && e.getBoundingClientRect().right > innerWidth + 1).map(e => e.className) }; })()`);
    assert.ok(r.sw <= w && r.sh <= h && !r.out.length, `整页 ${r.sw}×${r.sh}，出屏：${r.out.slice(0, 3)}`);
  });

  test(`10 ${w}×${h} 对聊输入框的占位字完整`, async () => {
    await openPage(cdp, 'chat-active', w, h);
    const r = await ev(`(() => { const t = document.querySelector('.fr-chat-in'); return { sh: t.scrollHeight, ch: t.clientHeight, p: t.placeholder }; })()`);
    assert.ok(r.p.length > 2 && r.sh <= r.ch + 1, `「${r.p}」要 ${r.sh}px，只有 ${r.ch}px`);
  });
}

// 白卡里最大的一块空矩形占多少。字、按钮、图形、输入框都算有东西。
const emptyShare = () => ev(`(() => {
  const st = document.querySelector('[data-stage]');
  const cards = [...st.querySelectorAll('.k-card')].filter(c => c.checkVisibility() && !c.classList.contains('solid'));
  const box = cards.map(c => c.getBoundingClientRect()).sort((a, b) => b.width * b.height - a.width * a.height)[0];
  const stage = document.querySelector('.fr-stage-wrap').getBoundingClientRect();
  const ink = [];
  for (const c of cards) {
    const w = document.createTreeWalker(c, 4);
    for (let n; (n = w.nextNode());) {
      if (!n.textContent.trim() || !n.parentElement.checkVisibility()) continue;
      const r = document.createRange(); r.selectNodeContents(n);
      ink.push(...r.getClientRects());
    }
    for (const e of c.querySelectorAll('button, textarea, input, svg, img, i')) if (e.checkVisibility()) ink.push(e.getBoundingClientRect());
  }
  const S = 12, pad = 12;
  const X = Math.floor(box.width / S), Y = Math.floor(box.height / S);
  const g = Array.from({ length: Y }, () => new Uint8Array(X));
  for (const r of ink) {
    const x0 = Math.max(0, Math.floor((r.left - pad - box.left) / S)), x1 = Math.min(X, Math.ceil((r.right + pad - box.left) / S));
    const y0 = Math.max(0, Math.floor((r.top - pad - box.top) / S)), y1 = Math.min(Y, Math.ceil((r.bottom + pad - box.top) / S));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) g[y][x] = 1;
  }
  const H = new Array(X).fill(0); let best = 0;
  for (let y = 0; y < Y; y++) {
    for (let x = 0; x < X; x++) H[x] = g[y][x] ? 0 : H[x] + 1;
    for (let x = 0; x < X; x++) { let m = H[x]; for (let k = x; k < X && m; k++) { m = Math.min(m, H[k]); best = Math.max(best, m * (k - x + 1)); } }
  }
  const inks = ink.filter(r => r.width && r.top >= box.top - 1);
  return {
    share: Math.round(100 * best / (X * Y)),
    card: Math.round(box.height) + 'px',
    above: Math.round(box.top - stage.top), below: Math.round(stage.bottom - box.bottom),
    lastInk: Math.round(box.bottom - Math.max(...inks.map(r => r.bottom))),
  };
})()`);

const INPUTS = [['practice-listen', '接话 听'], ['practice-speak', '接话 说'], ['cards-idle', '卡片 没开始'], ['cards-active', '卡片 进行中'], ['speak-idle', '一说 没开始'], ['speak-active', '一说 进行中'], ['island-idle', '语岛 没开始'], ['island-active', '语岛 进行中']];
const RESULTS = [['practice-compare', '接话 对照'], ['cards-result', '卡片 有结果'], ['speak-result', '一说 有结果'], ['island-result', '语岛 有结果'], ['chat-recap', '对聊 复盘'], ['chat-idle', '对聊 没开始']];
const DONES = [['practice-done', '接话 完成'], ['cards-done', '卡片 完成']];

for (const [st, name] of INPUTS) {
  test(`7 1440 ${name}：输入区占满白卡，字号读得舒服`, async () => {
    await openPage(cdp, st, 1440, 900);
    const r = await ev(`(() => { const t = document.querySelector('[data-stage] textarea'); const b = t.getBoundingClientRect(); const c = t.closest('.k-card').getBoundingClientRect(); return { fs: parseFloat(getComputedStyle(t).fontSize), share: Math.round(100 * b.height / c.height), h: Math.round(b.height) }; })()`);
    assert.ok(r.fs >= 20, `输入字号 ${r.fs}px，要 ≥20`);
    assert.ok(r.share >= 45, `输入框高 ${r.h}px，只占白卡 ${r.share}%`);
    const e = await emptyShare();
    assert.ok(e.share <= 20, `白卡里最大一块空地占 ${e.share}%`);
  });
}
for (const [st, name] of RESULTS) {
  test(`7 1440 ${name}：白卡里没有大片空地`, async () => {
    await openPage(cdp, st, 1440, 900);
    await until(`!!document.querySelector('[data-stage] .k-card') && !document.querySelector('[data-stage] [aria-busy="true"]')`, '内容出来');
    await until(`!!document.querySelector('[data-role="chat-recap"], .fr-sc-btn') || ['result', 'compare', 'recap', 'idle'].some(p => [document.querySelector('[data-stage]').dataset.phase, document.querySelector('[data-stage]').dataset.step].includes(p))`, '到这一步');
    const e = await emptyShare();
    assert.ok(e.share <= 20, `白卡里最大一块空地占 ${e.share}%`);
    if (st !== 'chat-idle') {
      const fs = await ev(`Math.max(0, ...[...document.querySelectorAll('[data-stage] .k-card:not(.solid) [lang="fr"]')].filter(x => x.checkVisibility()).map(x => parseFloat(getComputedStyle(x).fontSize)))`);
      assert.ok(fs >= 20, `结果里的法语最大才 ${fs}px`);
    }
  });
}
for (const [st, name] of DONES) {
  test(`7 1440 ${name}：图形撑得起、配每张结果，白卡在视线中间`, async () => {
    await openPage(cdp, st, 1440, 900);
    const e = await emptyShare();
    assert.ok(e.share <= 20, `白卡里最大一块空地占 ${e.share}%`);
    assert.ok(Math.abs(e.above - e.below) <= 60 || e.below <= 24 && e.above <= 80, `白卡上面空 ${e.above}px、下面空 ${e.below}px，没在中间`);
    const g = await ev(`Math.max(0, ...[...document.querySelectorAll('[data-stage] .k-card svg')].map(x => x.getBoundingClientRect().height))`);
    assert.ok(g >= 200, `图形才 ${Math.round(g)}px 高`);
  });
}

// 每个台每一步：字和字不叠、字和按钮不叠、东西不出卡（对聊记录本来就能上下滑，不算）
const clash = () => ev(`(() => {
  const root = document.querySelector('[data-stage]'), out = [], items = [];
  const inFeed = e => { const f = e.closest('.fr-chat-feed'); return f && !f.classList.contains('is-recap'); };
  const name = e => e.textContent.trim().slice(0, 16) || e.getAttribute('aria-label') || e.className;
  // 结果区放不下时自己滚：滚到外面、这会儿看不见的不算叠
  const seen = (e, b) => { const s = e.closest('.fr-res-grid'); if (!s || getComputedStyle(s).overflowY !== 'auto') return b; const r = s.getBoundingClientRect(), top = Math.max(b.top, r.top), bottom = Math.min(b.bottom, r.bottom); return bottom > top ? { left: b.left, right: b.right, width: b.width, top, bottom } : null; };
  const tw = document.createTreeWalker(root, 4);
  for (let n; (n = tw.nextNode());) {
    const e = n.parentElement;
    if (!n.textContent.trim() || inFeed(e) || !e.checkVisibility()) continue;
    const g = document.createRange(); g.selectNodeContents(n);
    for (const q of g.getClientRects()) { const b = q.width > 1 && seen(e, q); if (b) items.push({ e, b, t: n.textContent.trim().slice(0, 16), btn: e.closest('button') }); }
  }
  for (const e of root.querySelectorAll('button')) if (e.checkVisibility() && !inFeed(e) && seen(e, e.getBoundingClientRect())) items.push({ e, b: seen(e, e.getBoundingClientRect()), t: '〔' + name(e) + '〕', btn: e, box: true });
  for (const i of items) {
    const c = i.e.closest('.k-card')?.getBoundingClientRect();
    if (c && (i.b.bottom > c.bottom + 1 || i.b.right > c.right + 1 || i.b.top < c.top - 1 || i.b.left < c.left - 1)) out.push(i.t + ' 出卡');
    if (i.b.bottom > innerHeight || i.b.right > innerWidth) out.push(i.t + ' 出屏');
  }
  for (let a = 0; a < items.length; a++) for (let z = a + 1; z < items.length; z++) {
    const A = items[a], B = items[z];
    if (A.e === B.e || (A.btn && A.btn === B.btn)) continue;
    const x = Math.min(A.b.right, B.b.right) - Math.max(A.b.left, B.b.left), y = Math.min(A.b.bottom, B.b.bottom) - Math.max(A.b.top, B.b.top);
    if (x > 2 && y > 2) out.push(A.t + ' 压着 ' + B.t);
  }
  return [...new Set(out)].slice(0, 4);
})()`);
const STEPS_ALL = ['practice-listen', 'practice-speak', 'practice-compare', 'practice-done', 'cards-idle', 'cards-active', 'cards-result', 'cards-done', 'chat-idle', 'chat-active', 'chat-recap', 'island-idle', 'island-active', 'island-result', 'speak-idle', 'speak-active', 'speak-result'];
for (const [w, h] of [[1912, 914], [1440, 900], [1366, 768], [1280, 720], [1180, 800], [1024, 768], [900, 800], [390, 844], [390, 700], [375, 667]]) {
  test(`5、7 ${w}×${h} 五个台每一步：字不叠，按钮不出卡`, async () => {
    const bad = [];
    for (const st of STEPS_ALL) {
      await openPage(cdp, st, w, h);
      await until(`!!document.querySelector('[data-stage] .k-card') && !document.querySelector('[data-stage][aria-busy="true"], [data-stage] [aria-busy="true"]')`, '内容出来');
      const r = await clash();
      if (r.length) bad.push(`${st}：${r.join('；')}`);
    }
    assert.deepEqual(bad, []);
  });
}

for (const [w, h] of [[1440, 900], [1280, 720], [1024, 768], [900, 800], [390, 844], [375, 667]]) {
  test(`5、7 ${w}×${h} 句子很长、又打开提示和中文：接话三步都不叠、不出卡`, async () => {
    await openPage(cdp, 'long', w, h);
    await click('开始接话');
    const bad = [];
    for (const go of [null, '开始说', '说完了 看对照']) {
      if (go) await click(go, '[data-stage]');
      await until(`!document.querySelector('[data-stage] [aria-busy="true"]')`, '内容出来');
      for (const open of ['提示怎么接', '看中文']) if (await ev(`[...document.querySelectorAll('[data-stage] button')].some(b => b.textContent.trim() === '${open}')`)) await click(open, '[data-stage]');
      const r = await clash();
      if (r.length) bad.push(`${go || '听'}：${r.join('；')}`);
    }
    assert.deepEqual(bad, []);
  });
}

for (const [w, h] of [[1440, 900], [1280, 720], [1024, 768], [390, 844], [390, 700], [375, 667]]) {
  test(`4、7 ${w}×${h} 带情境的卡：情境看得见，背面没写、写了、跟读都不空不叠`, async () => {
    const bad = [];
    for (const how of ['没写', '写了', '跟读']) {
      await openPage(cdp, 'cards-idle', w, h);
      for (let i = 0; i < 9 && !(await seen('[data-stage]')).includes('更衣室'); i++) await click('换一张', '[data-stage]');
      assert.ok((await seen('[data-stage]')).includes('更衣室'), '翻不到带情境的那张，或情境没露出来');
      if (how === '写了') await typeInto(cdp, '.fr-st-input', 'Au fait, ton week-end était bien ?');
      await click('翻面看答案', '[data-stage]');
      if (how === '跟读') await click('跟读复述', '[data-stage]');
      const r = await clash(), e = await emptyShare();
      if (r.length) bad.push(`${how}：${r.join('；')}`);
      if (how !== '跟读' && e.share > 22) bad.push(`${how}：最大一块空地占 ${e.share}%`);
    }
    assert.deepEqual(bad, []);
  });
}

test('7 卡片走完：完成页列出这一轮每张和它的结果', async () => {
  await openPage(cdp);
  await click('开口卡片');
  const fronts = [];
  const grades = ['again', 'hard', 'good'];
  for (let i = 0; i < 14 && await ev(`document.querySelector('[data-stage]').dataset.phase`) !== 'done'; i++) {
    const f = await ev(`document.querySelector('.fr-st-bigfr').textContent`);
    if (!fronts.includes(f)) fronts.push(f);
    await click('翻面看答案');
    await clickSelector(cdp, `[data-grade="${i < 3 ? grades[i] : 'good'}"]`);
    await until(`document.querySelector('[data-stage]').dataset.phase !== 'result'`, '往下走');
  }
  const t = await seen('[data-stage]');
  for (const f of fronts) assert.ok(t.includes(f), `完成页看不到「${f}」`);
  for (const g of ['又错了', '差一点', '会了']) assert.ok(t.includes(g), `完成页没写「${g}」`);
  s.assertNoErrors();
});

test('11 收下：真的存了，存的是这一句，按钮变已收下', async () => {
  for (const st of ['practice-compare', 'island-result', 'chat-recap']) {
    await openPage(cdp, st);
    await until(`[...document.querySelectorAll('[data-stage] button')].some(b => b.textContent.trim() === '收下')`, `${st} 有收下`);
    await click('收下', '[data-stage]');
    await until(`[...document.querySelectorAll('[data-stage] button')].some(b => b.textContent.trim() === '已收下' && b.disabled)`, `${st} 变成已收下`);
    const c = await callsOf(cdp, 'postChunk');
    assert.equal(c.length, 1, `${st} 存一次`);
    assert.ok(c[0].fr && c[0].zh && (await ev(`document.querySelector('[data-stage]').textContent`)).includes(c[0].fr), `${st} 存的是台上这句`);
  }
});

test('11 每个听、原速、慢速按钮都真的播，播的是旁边那句、速度对', async () => {
  for (const st of ['practice-listen', 'practice-compare', 'cards-result', 'speak-idle', 'speak-result', 'island-result', 'chat-idle', 'chat-active', 'chat-recap']) {
    await openPage(cdp, st);
    await until(`!!document.querySelector('[data-stage]') && !document.querySelector('[data-stage] [aria-busy="true"]')`, st);
    const rows = await ev(`(async () => {
      const out = [];
      const list = () => [...document.querySelectorAll('[data-stage] button')].filter(b => b.checkVisibility() && /^(听|原速|慢速|慢$|再听)/.test(b.textContent.trim()) && !b.textContent.includes('听自己'));
      const n = list().length;
      for (let i = 0; i < n; i++) {
        const b = list()[i]; if (!b) break;
        const label = b.textContent.trim();
        const no = document.querySelector('.fr-notice'); no.hidden = true; no.textContent = ''; delete no.dataset.saying; __spoken.length = 0;
        b.click();
        await new Promise(r => setTimeout(r, 30));
        const x = document.querySelector('.fr-notice');
        out.push({ label, shown: !x.hidden, text: x.textContent, saying: x.dataset.saying || '', rate: __spoken.at(-1)?.rate, said: __spoken.at(-1)?.text });
      }
      return out;
    })()`);
    assert.ok(rows.length, `${st} 至少有一个听的按钮`);
    const page = await ev(`document.querySelector('[data-stage]').textContent.replace(/\\s+/g, ' ')`);
    for (const r of rows) {
      assert.ok(r.shown && r.saying, `${st}「${r.label}」按了没在播`);
      assert.equal(r.rate, /^慢/.test(r.label) ? 0.72 : 0.94, `${st}「${r.label}」速度不对`);
      assert.equal(r.said, r.saying, `${st}「${r.label}」念的和写的不是一句`);
      if (st !== 'practice-listen') assert.ok(page.includes(r.saying.replace(/\s+/g, ' ')), `${st}「${r.label}」播的「${r.saying}」不在台上`);
    }
  }
});

test('11 连麦停顿到点，自动把话发出去', async () => {
  await openPage(cdp, 'chat-active');
  const n0 = await ev(`document.querySelectorAll('.fr-bub.user').length`);
  await click('真实连麦');
  await typeInto(cdp, '.fr-chat-in', 'Je suis là');
  assert.equal(await ev(`document.querySelectorAll('.fr-bub.user').length`), n0, '还没到停顿时间不许发');
  await until(`document.querySelectorAll('.fr-bub.user').length > ${n0}`, '停顿到点自动发出', 9000);
  assert.ok((await ev(`[...document.querySelectorAll('.fr-bub.user')].at(-1).textContent`)).length > 1);
});

test('11 影子跟读按说的内容算：说对高，说错低', async () => {
  const score = async text => {
    await openPage(cdp, 'island-result');
    await until(`document.querySelector('[data-stage]').dataset.phase === 'result'`, '语岛结果');
    await click('影子跟读');
    await until(`!!document.querySelector('[data-role="shadow-said"]')`, '跟读可以改写成自己说的');
    await typeInto(cdp, '[data-role="shadow-said"]', text);
    await click('核对跟读');
    return ev(`Number(document.querySelector('[data-stage]').textContent.match(/匹配度\\s*(\\d+)/)?.[1] ?? -1)`);
  };
  const story = 'Aujourd’hui j’ai pris une heure pour souffler un peu. Même si la journée était chargée, ça m’a fait beaucoup de bien de garder mon rythme et d’avancer tranquillement.';
  const good = await score(story);
  const bad = await score('Bonjour je mange une pomme');
  assert.ok(good >= 95, `一字不差才 ${good}%`);
  assert.ok(bad >= 0 && bad < 40, `完全说错还有 ${bad}%`);
});

test('11 再聊一轮之后，轮数不冒过上限', async () => {
  await openPage(cdp);
  await click('继续对聊'); await click('开始对聊');
  for (let i = 1; i <= 8; i++) {
    if (await ev(`!document.querySelector('.fr-chat-in')?.checkVisibility() || [...document.querySelectorAll('[data-stage] button')].some(b => b.checkVisibility() && b.textContent.includes('再聊一轮'))`)) await click('再聊一轮');
    await typeInto(cdp, '.fr-chat-in', `Phrase ${i}`);
    await pressKey(cdp, 'Enter');
    await until(`document.querySelectorAll('.fr-bub.ai:not(.is-typing)').length === ${i + 1}`, `第 ${i} 轮回复`);
    const m = (await ev(`document.querySelector('.fr-chat-head').textContent`)).match(/(\d+)\s*\/\s*(\d+)/);
    assert.ok(m && +m[1] <= +m[2] && +m[1] <= 6, `第 ${i} 轮后角标是 ${m?.[0]}`);
    assert.equal(+m[1], Math.min(i, 6), `第 ${i} 轮后角标`);
  }
});
