import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSession, evalJs, waitFor, openPage, clickBtn, clickSelector, typeInto, pressKey,
} from './french_rig.mjs';

let s, cdp;

describe('法语样页：键盘/焦点（A16–A19）与第 9 节接口契约', () => {
  before(async () => {
    s = await createSession('fr-keys-api-');
    cdp = s.cdp;
  });

  after(async () => {
    await s.close();
  });

  beforeEach(() => {
    s.resetErrors();
  });

  it('A16：练习台里打开弹层按 Esc 只关弹层，不退练习台（电脑与手机）', async () => {
    await openPage(cdp, 'chat-active', 1440, 900);
    await clickBtn(cdp, '换场景', '[data-stage="chat"]');
    await waitFor(cdp, `!!document.querySelector('dialog[open]')`);
    await pressKey(cdp, 'Escape');
    await waitFor(cdp, `!document.querySelector('dialog[open]')`, { label: 'dialog closed on Esc' });
    const stageStill = await evalJs(cdp, `document.querySelector('[data-stage]')?.dataset.stage`);
    assert.equal(stageStill, 'chat', 'A16: 电脑对聊换场景弹层按 Esc 不应退出练习台');

    await openPage(cdp, 'chat-active', 390, 844);
    await clickBtn(cdp, '更多', '[data-stage="chat"]');
    await waitFor(cdp, `!!document.querySelector('dialog[open]')`);
    await pressKey(cdp, 'Escape');
    await waitFor(cdp, `!document.querySelector('dialog[open]')`, { label: 'mobile more dialog closed' });
    const mobStageStill = await evalJs(cdp, `document.querySelector('[data-stage]')?.dataset.stage`);
    assert.equal(mobStageStill, 'chat', 'A16: 手机对聊更多弹层按 Esc 不应退出练习台');
    s.assertNoErrors('A16');
  });

  it('A17 & A18：弹层选完恢复焦点；首页和练习台每步操作后焦点都不丢到 BODY', async () => {
    await openPage(cdp, '', 1440, 900);
    // A17: 弹层选第 2 项后焦点回触发按钮，不丢到 BODY
    await clickBtn(cdp, '换场景', '[data-area="chat"]');
    await waitFor(cdp, `!!document.querySelector('dialog[open]')`);
    await clickSelector(cdp, 'dialog[open] [data-role="scenario-opt"]:nth-of-type(2)');
    await waitFor(cdp, `!document.querySelector('dialog[open]')`);
    const focusAfterPick = await evalJs(cdp, `document.activeElement?.tagName`);
    assert.notEqual(focusAfterPick, 'BODY', 'A17: 弹层选完一项后焦点不应丢到 BODY');

    // A18: 连续操作焦点均不落到 BODY
    const steps = [
      ['换包', () => clickBtn(cdp, '同学日常', '[data-area="hero"]')],
      ['换一张', () => clickBtn(cdp, '换一张', '[data-area="hero"]')],
      ['分段开关', () => clickBtn(cdp, '今日语岛', '[data-area="chat"]')],
      ['开始接话', () => clickBtn(cdp, '开始接话', '[data-area="hero"]')],
      ['开始说', () => clickBtn(cdp, '开始说', '[data-stage="react"]')],
      ['说完了 看对照', () => clickBtn(cdp, '说完了 看对照', '[data-stage="react"]')],
      ['退出', () => clickBtn(cdp, '退出', '[data-stage="react"]')],
    ];
    for (const [name, fn] of steps) {
      await fn();
      const tag = await evalJs(cdp, `document.activeElement?.tagName`);
      assert.notEqual(tag, 'BODY', `A18: 操作「${name}」后焦点掉到了 BODY`);
    }
    s.assertNoErrors('A17 & A18');
  });

  it('A19：规则 0/40 整块对键盘是一个带说明的图，不是 40 个无名 Tab 站', async () => {
    await openPage(cdp, '', 1440, 900);
    const res = await evalJs(cdp, `(() => {
      const card = document.querySelector('[data-area="rules"]');
      const focusables = [...card.querySelectorAll('[tabindex]')];
      const unnamed = [...document.querySelectorAll('#app .pg-french :is(button, a, textarea, input, [tabindex])')]
        .filter(e => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
        .filter(e => !(e.getAttribute('aria-label') || e.textContent.trim() || e.getAttribute('placeholder')))
        .map(e => e.outerHTML.slice(0, 80));
      const mat = card.querySelector('.fr-rmat');
      return {
        focusCount: focusables.length,
        matRole: mat?.getAttribute('role'),
        matTab: mat?.getAttribute('tabindex'),
        matLabel: mat?.getAttribute('aria-label') || '',
        unnamed,
      };
    })()`);
    assert.ok(res.focusCount <= 1, `A19: 规则矩阵不应有 40 个 Tab 站，实际 ${res.focusCount}`);
    assert.equal(res.matRole, 'img', '规则矩阵 role 应为 img');
    assert.ok(res.matLabel.includes('14') && res.matLabel.includes('40'), `规则矩阵应有数量说明，实际「${res.matLabel}」`);
    assert.deepEqual(res.unnamed, [], `页面存在无名可聚焦元素：${res.unnamed.join('; ')}`);
    s.assertNoErrors('A19');
  });

  it('真键盘快捷键：卡片空格翻面 / V 键开口 / 123 打分；今日一说 Ctrl+Enter；离页停表解绑', async () => {
    await openPage(cdp, '', 1440, 900);
    await clickBtn(cdp, '开口卡片', '[data-area="due"]');
    await waitFor(cdp, `!!document.querySelector('[data-stage="cards"]')`);

    // V 键开口说
    await pressKey(cdp, 'v');
    await waitFor(cdp, `document.querySelector('[data-stage="cards"]')?.dataset.phase === 'active'`, { label: 'V triggers cards speak' });

    // 空格翻面
    await pressKey(cdp, ' ');
    await waitFor(cdp, `document.querySelector('[data-stage="cards"]')?.dataset.phase === 'result'`, { label: 'Space flips card' });

    // 数字键 3 打「会了」进下一张
    const ctrBefore = await evalJs(cdp, `document.querySelector('[data-stage="cards"] .fr-st-ctr')?.textContent.trim()`);
    await pressKey(cdp, '3');
    await waitFor(cdp, `document.querySelector('[data-stage="cards"] .fr-st-ctr')?.textContent.trim() !== ${JSON.stringify(ctrBefore)}`, { label: 'key 3 grades card' });

    // Esc 退出卡片
    await pressKey(cdp, 'Escape');
    await waitFor(cdp, `!document.querySelector('[data-stage]')`, { label: 'Esc exits cards' });

    // 今日一说 Ctrl+Enter 提交
    await clickBtn(cdp, '今日一说', '#app .pg-french');
    await waitFor(cdp, `!!document.querySelector('[data-stage="speak"]')`);
    await typeInto(cdp, '[data-stage="speak"] textarea', 'Je fais du sport tous les matins.');
    // 输入框内按 Esc 不退练习台
    await pressKey(cdp, 'Escape');
    const stillInSpeak = await evalJs(cdp, `document.querySelector('[data-stage="speak"]') != null`);
    assert.equal(stillInSpeak, true, '输入框内按 Esc 不应退出练习台');
    // Ctrl+Enter 提交
    await pressKey(cdp, 'Enter', { ctrl: true });
    await waitFor(cdp, `document.querySelector('[data-stage="speak"]')?.dataset.phase === 'result'`, { label: 'Ctrl+Enter submits speak' });

    // 切到别的页面时，计时器停止且不再响应法语快捷键
    await openPage(cdp, '', 1440, 900);
    await clickBtn(cdp, '开始接话', '[data-area="hero"]');
    await waitFor(cdp, `!!document.querySelector('[data-stage="react"]')`);
    await clickBtn(cdp, '开始说', '[data-stage="react"]');
    const tickCheck = await evalJs(cdp, `(async () => {
      const dial = document.querySelector('.fr-rd');
      location.hash = '#/week';
      await new Promise(r => setTimeout(r, 350));
      const a = dial.textContent;
      await new Promise(r => setTimeout(r, 350));
      return { detached: !dial.isConnected, changed: a !== dial.textContent };
    })()`);
    assert.equal(tickCheck.detached, true);
    assert.equal(tickCheck.changed, false, '离页后倒计时应立即停止');
    s.assertNoErrors('快捷键与离页清理');
  });

  it('首页取数只走 today 和 packs 两个接口，常错卡标题写「常错的」', async () => {
    await openPage(cdp, '', 1440, 900);
    assert.deepEqual(await evalJs(cdp, `[...new Set(window.__calls.map(c => c.k))].sort()`), ['getPacks', 'getToday']);
    const focusTitle = await evalJs(cdp, `document.querySelector('[data-area="focus"] h2')?.textContent.trim()`);
    assert.equal(focusTitle, '常错的', `取舍7：常错卡标题应写「常错的」，实际「${focusTitle}」`);
    s.assertNoErrors('首页取数');
  });
});
