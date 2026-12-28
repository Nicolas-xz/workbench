import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSession, evalJs, waitFor, openPage, clickBtn, clickSelector,
} from './french_rig.mjs';

let s, cdp;

async function measureContrast(cdp) {
  const items = await evalJs(cdp, `(() => {
    const vis = e => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const out = [];
    const tw = document.createTreeWalker(document.querySelector('#app .pg-french'), 4);
    for (let n; (n = tw.nextNode());) {
      const e = n.parentElement;
      if (!n.textContent.trim() || !vis(e) || e.closest('[disabled]')) continue;
      const r = document.createRange();
      r.selectNodeContents(n);
      const b = r.getClientRects()[0];
      if (!b || b.width < 2 || b.bottom > innerHeight || b.right > innerWidth || b.left < 0 || b.top < 0) continue;
      const cs = getComputedStyle(e);
      let op = 1;
      for (let p = e; p; p = p.parentElement) op *= +getComputedStyle(p).opacity;
      out.push({
        t: n.textContent.trim().slice(0, 18),
        c: e.closest('svg') ? cs.fill : cs.color,
        op,
        fs: parseFloat(cs.fontSize),
        fw: parseInt(cs.fontWeight, 10) || 400,
        cls: e.className?.baseVal ?? e.className,
        x: b.x, y: b.y, w: b.width, h: b.height,
        solid: !!e.closest('.solid'),
      });
    }
    const st = document.createElement('style');
    st.id = 'fr-cr-hide';
    st.textContent = '*{color:transparent!important;text-decoration:none!important;text-shadow:none!important;transition:none!important;caret-color:transparent!important}::placeholder{color:transparent!important}text{fill:transparent!important}';
    document.head.append(st);
    return out;
  })()`);
  await new Promise(r => setTimeout(r, 120));
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  const res = await evalJs(cdp, `(async () => {
    document.getElementById('fr-cr-hide')?.remove();
    const img = new Image();
    img.src = 'data:image/png;base64,${data}';
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    const lum = ([r, gr, b]) => {
      const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f(r) + 0.7152 * f(gr) + 0.0722 * f(b);
    };
    const parse = str => {
      const k = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      k.fillStyle = str; k.fillRect(0, 0, 1, 1);
      const d = k.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2], d[3] / 255];
    };
    return ${JSON.stringify(items)}.map(it => {
      const [r, gr, b, a] = parse(it.c);
      let worst = 99;
      for (let i = 0; i <= 6; i++) for (let j = 1; j <= 3; j++) {
        const px = g.getImageData(Math.floor(it.x + it.w * i / 6 * 0.96), Math.floor(it.y + it.h * j / 4), 1, 1).data;
        const al = a * it.op;
        const fg = [r, gr, b].map((v, k) => v * al + px[k] * (1 - al));
        const L1 = lum(fg), L2 = lum([px[0], px[1], px[2]]);
        const cr = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
        if (cr < worst) worst = cr;
      }
      const need = (it.fs >= 24 || (it.fs >= 18.66 && it.fw >= 700)) ? 3.0 : 4.5;
      return { ...it, cr: +worst.toFixed(2), need };
    });
  })()`);
  return res.filter(x => x.cr < x.need);
}

describe('法语样页 B/C/D 段与取舍 9/10：手机版面、文字、对比度、去套框与练习台比例', () => {
  before(async () => {
    s = await createSession('fr-layout-');
    cdp = s.cdp;
  });

  after(async () => {
    await s.close();
  });

  beforeEach(() => {
    s.resetErrors();
  });

  it('B1：375×667 手机对聊页主按钮不裁切、完全在卡片内且点得到', async () => {
    await openPage(cdp, '', 375, 667);
    await clickBtn(cdp, '对聊', '.fr-sw-mobile');
    await waitFor(cdp, `document.querySelector('.fr-body')?.dataset.mobile === 'chat'`);
    const res = await evalJs(cdp, `(() => {
      const b = document.querySelector('[data-area="chat"] .k-btn.primary');
      const br = b.getBoundingClientRect();
      const cr = b.closest('.k-card').getBoundingClientRect();
      const hit = document.elementFromPoint(br.left + br.width / 2, br.bottom - 4);
      return {
        btnBottom: Math.round(br.bottom),
        cardBottom: Math.round(cr.bottom),
        hitOk: !!(hit && (b === hit || b.contains(hit))),
      };
    })()`);
    assert.ok(res.btnBottom <= res.cardBottom - 1, `B1: 按钮底(${res.btnBottom})超出卡底(${res.cardBottom})`);
    assert.equal(res.hitOk, true, 'B1: 按钮下沿点不到');
    s.assertNoErrors('B1');
  });

  it('B2 & B3：375×667 与 390×844（normal 与 long）接话对照步开提示+看中文，底部按钮不裁切且点得到', async () => {
    for (const [st, w, h] of [['', 375, 667], ['long', 375, 667], ['long', 390, 844]]) {
      await openPage(cdp, st, w, h);
      await clickBtn(cdp, '开始接话', '[data-area="hero"]');
      await waitFor(cdp, `!!document.querySelector('[data-stage="react"]')`);
      await clickBtn(cdp, '提示怎么接', '[data-stage="react"]');
      await clickBtn(cdp, '看中文', '[data-stage="react"]');
      await clickBtn(cdp, '开始说', '[data-stage="react"]');
      await waitFor(cdp, `document.querySelector('[data-stage="react"]')?.dataset.step === 'speak'`);
      await clickBtn(cdp, '说完了 看对照', '[data-stage="react"]');
      await waitFor(cdp, `document.querySelector('[data-stage="react"]')?.dataset.step === 'compare'`);

      const check = await evalJs(cdp, `(() => {
        const st = document.querySelector('[data-stage="react"]');
        const vis = e => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
        const nextBtn = [...st.querySelectorAll('button')].filter(vis).find(b => /下一句|完成本组/.test(b.textContent));
        if (!nextBtn) return { err: '找不到下一句/完成本组按钮' };
        const r = nextBtn.getBoundingClientRect();
        const tabs = document.querySelector('#tabs')?.getBoundingClientRect();
        const maxBottom = tabs ? tabs.top : innerHeight;
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return {
          top: Math.round(r.top),
          bottom: Math.round(r.bottom),
          maxBottom: Math.round(maxBottom),
          hitOk: !!(hit && (nextBtn === hit || nextBtn.contains(hit))),
        };
      })()`);
      assert.ok(!check.err, `${st || 'normal'} ${w}x${h}: ${check.err}`);
      assert.ok(check.bottom <= check.maxBottom, `B2/B3 (${st || 'normal'} ${w}x${h}): 底部主按钮(${check.bottom})压进底栏(${check.maxBottom})`);
      assert.equal(check.hitOk, true, `B2/B3 (${st || 'normal'} ${w}x${h}): 底部主按钮点不到`);
    }
    s.assertNoErrors('B2 & B3');
  });

  it('B4 & B5：375×667 与 390×844 进展页标题与内容不重叠、折线起点数不压大数字', async () => {
    for (const [st, w, h] of [['', 375, 667], ['long', 375, 667], ['long', 390, 844]]) {
      await openPage(cdp, st, w, h);
      await clickBtn(cdp, '进展', '.fr-sw-mobile');
      await waitFor(cdp, `document.querySelector('.fr-body')?.dataset.mobile === 'progress'`);
      const res = await evalJs(cdp, `(() => {
        const fCard = document.querySelector('[data-area="focus"]');
        const h2 = fCard.querySelector('h2').getBoundingClientRect();
        const first = fCard.querySelector('.fr-fitem')?.getBoundingClientRect();
        const rCard = document.querySelector('[data-area="rate"]');
        const big = rCard.querySelector('.k-num').getBoundingClientRect();
        const spStart = rCard.querySelector('[data-role="spark-start"]')?.getBoundingClientRect();
        const overlap = (a, b) => a && b && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
        return {
          focusOverlap: overlap(h2, first),
          rateOverlap: overlap(big, spStart),
          h2Bottom: Math.round(h2.bottom),
          firstTop: first ? Math.round(first.top) : null,
          bigBottom: Math.round(big.bottom),
          spTop: spStart ? Math.round(spStart.top) : null,
        };
      })()`);
      assert.equal(res.focusOverlap, false, `B4 (${st || 'normal'} ${w}x${h}): 常错标题(${res.h2Bottom})与第一条(${res.firstTop})重叠`);
      assert.equal(res.rateOverlap, false, `B5 (${st || 'normal'} ${w}x${h}): 折线起点(${res.spTop})压住大数字(${res.bigBottom})`);
    }
    s.assertNoErrors('B4 & B5');
  });

  it('B6：手机上不靠 CSS 藏掉功能，所有功能直接可见或收进「更多」且真能点到', async () => {
    await openPage(cdp, '', 390, 844);
    await clickBtn(cdp, '开始接话', '[data-area="hero"]');
    await waitFor(cdp, `!!document.querySelector('[data-stage="react"]')`);

    // 隐藏原文在手机上必须可达（直接按钮或在更多弹层里真能点到）
    const directBlind = await evalJs(cdp, `[...document.querySelectorAll('[data-stage="react"] button')].some(b => b.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && b.textContent.includes('隐藏原文'))`);
    if (!directBlind) {
      await clickBtn(cdp, '更多', '[data-stage="react"]');
      await waitFor(cdp, `!!document.querySelector('dialog[open]')`);
      await clickBtn(cdp, '隐藏原文', 'dialog[open]');
    } else {
      await clickBtn(cdp, '隐藏原文', '[data-stage="react"]');
    }
    const blindOn = await evalJs(cdp, `document.querySelector('[data-stage="react"]')?.textContent.includes('盲听模式')`);
    assert.equal(blindOn, true, 'B6: 手机接话台「隐藏原文」必须真能点到生效');

    // 对照步：第 2 条接法与发音要点可达（直接可见或在展开/更多里真能点开）
    await clickBtn(cdp, '开始说', '[data-stage="react"]');
    await clickBtn(cdp, '说完了 看对照', '[data-stage="react"]');
    await waitFor(cdp, `document.querySelector('[data-stage="react"]')?.dataset.step === 'compare'`);
    await waitFor(cdp, `document.querySelector('[data-stage="react"]')?.textContent.includes('范例')`, { timeout: 3000 });
    const hasMoreOrAll = await evalJs(cdp, `(() => {
      const st = document.querySelector('[data-stage="react"]');
      const vis = e => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      const pronVis = [...st.querySelectorAll('.fr-pron-row')].filter(vis).length > 0;
      const moreBtn = [...st.querySelectorAll('button')].filter(vis).some(b => /详情|发音|更多/.test(b.textContent));
      return { pronVis, moreBtn };
    })()`);
    assert.ok(hasMoreOrAll.pronVis || hasMoreOrAll.moreBtn, 'B6: 手机对照步不应把发音要点和全部接法直接藏死');

    // 手机对聊：开聊前救命句块、进行中目标与救命句块均可达
    await openPage(cdp, 'chat-active', 390, 844);
    await clickBtn(cdp, '更多', '[data-stage="chat"]');
    await waitFor(cdp, `!!document.querySelector('dialog[open]')`);
    const moreTxt = await evalJs(cdp, `document.querySelector('dialog[open]')?.textContent || ''`);
    assert.ok(moreTxt.includes('救命句块') || moreTxt.includes('目标'), 'B6: 手机对聊进行中「更多」里应可查看场景目标与救命句块');
    s.assertNoErrors('B6');
  });

  it('B7 & C1–C3：法语 U+202F 窄不换行空格、文案修正、无中点无省略号', async () => {
    await openPage(cdp, '', 1440, 900);
    // B7: 主卡法语 « ... » 与 ? ! 前使用 U+202F
    const heroFr = await evalJs(cdp, `document.querySelector('.fr-hero-fr')?.textContent || ''`);
    assert.ok(heroFr.includes('\u202F?') || heroFr.includes('\u202F!'), `B7: 标点前应使用 U+202F，实际：${JSON.stringify(heroFr)}`);
    assert.ok(heroFr.startsWith('«\u202F') && heroFr.endsWith('\u202F»'), `B7: « » 内侧应使用 U+202F，实际：${JSON.stringify(heroFr)}`);

    // C1: 开口卡片写「中 → 法」而非「中转法」
    await clickBtn(cdp, '开口卡片', '[data-area="due"]');
    const cardsTxt = await evalJs(cdp, `document.querySelector('[data-stage="cards"]')?.textContent || ''`);
    assert.equal(cardsTxt.includes('中转法'), false, 'C1: 不应写「中转法」');
    assert.ok(cardsTxt.includes('中 → 法'), 'C1: 应写「中 → 法」');

    // C3: 复盘不出现「？，」
    await openPage(cdp, 'chat-recap', 1440, 900);
    const recapTxt = await evalJs(cdp, `document.querySelector('[data-stage="chat"]')?.textContent || ''`);
    assert.equal(recapTxt.includes('？，'), false, 'C3: 复盘不应出现「？，」');
    assert.equal(/[·•…]/.test(recapTxt), false, '页面不应出现中点或省略号');
    s.assertNoErrors('B7 & C1-C3');
  });

  it('D & 取舍 9/10：实际像素对比度达标；去掉卡内套框；电脑练习台主卡收矮不留半屏空红板', async () => {
    // 取舍 9: 首页「今日实战开口」「待练卡片」无卡内带底色框
    await openPage(cdp, '', 1440, 900);
    const nestCheck = await evalJs(cdp, `(() => {
      const act = document.querySelector('[data-area="today-act"]');
      const due = document.querySelector('[data-area="due"]');
      const surfBg = getComputedStyle(act).backgroundColor;
      const actBoxed = [...act.querySelectorAll('.fr-scell')].some(e => getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)' && getComputedStyle(e).backgroundColor !== surfBg);
      const dueBoxed = !!due.querySelector('.fr-deck-b1, .fr-deck-b2') || [...due.querySelectorAll('.fr-deck-top')].some(e => {
        const cs = getComputedStyle(e);
        return cs.borderTopStyle !== 'none' && cs.borderTopWidth !== '0px';
      });
      return { actBoxed, dueBoxed };
    })()`);
    assert.equal(nestCheck.actBoxed, false, '取舍9: 「今日实战开口」不应卡里套带底色的框');
    assert.equal(nestCheck.dueBoxed, false, '取舍9: 「待练卡片」不应卡里套边框盒子');

    // D: 首页与练习台实际像素对比度 >= 4.5
    const homeBad = await measureContrast(cdp);
    assert.deepEqual(homeBad, [], `D 首页 1440 对比度不足：${JSON.stringify(homeBad)}`);

    await openPage(cdp, '', 390, 844);
    const mobBad = await measureContrast(cdp);
    assert.deepEqual(mobBad, [], `D 首页 390 对比度不足：${JSON.stringify(mobBad)}`);

    await openPage(cdp, 'practice-listen', 1440, 900);
    const pracBad = await measureContrast(cdp);
    assert.deepEqual(pracBad, [], `D 接话练习台对比度不足：${JSON.stringify(pracBad)}`);

    // 取舍 10: 电脑练习台砖红主卡收矮，不占满整屏高成为空红板
    const stageGeom = await evalJs(cdp, `(() => {
      const hero = document.querySelector('[data-stage="react"] .k-card.solid');
      const wrap = document.querySelector('.fr-stage-wrap');
      const hr = hero.getBoundingClientRect();
      const wr = wrap.getBoundingClientRect();
      return { heroH: Math.round(hr.height), wrapH: Math.round(wr.height), ratio: +(hr.height / wr.height).toFixed(2) };
    })()`);
    assert.ok(stageGeom.heroH <= 360 || stageGeom.ratio <= 0.48, `取舍10: 电脑练习台砖红主卡应收矮不留半屏空红板，当前高 ${stageGeom.heroH}px（占 ${stageGeom.ratio}）`);
    s.assertNoErrors('D & 取舍 9/10');
  });

  it('整站：手机页名离顶 16、卡片之间 12，三个页签都一屏放下、卡里的字不出卡', async () => {
    for (const [w, h] of [[390, 844], [375, 667]]) for (const state of ['', 'long', 'empty']) for (const tab of [0, 1, 2, 3]) { // 3 = 对聊页换到「语岛」
      await openPage(cdp, state, w, h);
      await evalJs(cdp, `(async () => { document.querySelectorAll('.fr-sw-mobile .k-seg button')[${tab % 3 || +(tab === 3)}].click(); await new Promise(r => setTimeout(r, 160)); if (${tab} === 3) { [...document.querySelectorAll('.fr-chat-card .k-seg button')].find(b => !b.matches('[aria-pressed="true"], [aria-selected="true"], [aria-checked="true"]')).click(); await new Promise(r => setTimeout(r, 160)); if (document.querySelector('.fr-chat-card').textContent.includes('真场景对聊')) throw Error('没换到语岛'); } })()`);
      const r = await evalJs(cdp, `(() => {
        const on = e => e.checkVisibility() && e.getClientRects().length, h1 = document.querySelector('.pg-french h1').getBoundingClientRect();
        const cards = [...document.querySelectorAll('.fr-sw-mobile, .fr-grid > *, .fr-due-mini')].filter(on), b = cards.map(e => e.getBoundingClientRect()).sort((x, y) => x.top - y.top);
        const out = cards.flatMap(c => { const k = c.getBoundingClientRect(); return [...c.querySelectorAll('*')].filter(e => on(e) && !e.children.length && e.textContent.trim() && !e.closest('svg')).filter(e => { const x = e.getBoundingClientRect(); return x.bottom > k.bottom + .5 || x.top < k.top - .5; }).map(e => e.textContent.trim().slice(0, 12)); });
        return { h1: h1.top, n: b.length, gaps: b.slice(1).map((x, i) => +(x.top - b[i].bottom).toFixed(1)), low: b.at(-1).bottom, end: document.querySelector('.side-nav').getBoundingClientRect().top - 8, scroll: document.documentElement.scrollHeight - innerHeight, out };
      })()`);
      const say = `${w}×${h} ${state || '平常'} 第 ${tab + 1} 页 ${JSON.stringify(r)}`;
      assert.equal(r.h1, 16, say);
      assert.ok(r.n > 2 && r.gaps.every(g => Math.abs(g - 12) <= 0.6), say);
      assert.ok(r.low <= r.end + 0.5 && r.scroll <= 0, say);
      assert.deepEqual(r.out, [], say);
    }
    // 练习台：页名同样在 16，主卡和白卡之间也是 12
    for (const [w, h] of [[390, 844], [375, 667]]) for (const state of ['cards-idle', 'cards-result', 'chat-idle', 'practice-compare']) {
      await openPage(cdp, state, w, h);
      const r = await evalJs(cdp, `(() => { const c = [...document.querySelectorAll('.fr-stage-shell .fr-st-2col > *')].filter(e => e.checkVisibility() && e.offsetHeight).map(e => e.getBoundingClientRect()); return { h1: document.querySelector('.pg-french h1').getBoundingClientRect().top, stage: !!document.querySelector('.fr-stage-shell'), gaps: c.slice(1).map((x, i) => +(x.top - c[i].bottom).toFixed(1)) }; })()`);
      const say = `${w}×${h} ${state} ${JSON.stringify(r)}`; assert.ok(r.stage && r.h1 === 16 && r.gaps.every(g => Math.abs(g - 12) <= .6), say); if (state === 'cards-idle') assert.ok(r.gaps.length, say);
    }
    s.assertNoErrors('整站间距');
  });
});
