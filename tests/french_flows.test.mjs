import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSession, evalJs, waitFor, openPage, clickBtn, clickSelector, typeInto, pressKey,
} from './french_rig.mjs';

let s, cdp;

describe('法语样页 A 段：五个练习台完整闭环、计数与异常防护（A1–A15）', () => {
  before(async () => {
    s = await createSession('fr-flows-');
    cdp = s.cdp;
  });

  after(async () => {
    await s.close();
  });

  beforeEach(() => {
    s.resetErrors();
  });

  it('A1 & A2 + 今日语岛：真鼠标打开不报错，首页控件不死，完整走到完成页', async () => {
    await openPage(cdp, '', 1440, 900);
    await clickBtn(cdp, '今日语岛', '[data-area="chat"]');
    await waitFor(cdp, `document.querySelector('[data-area="chat"]')?.textContent.includes('讲今日故事')`);
    await clickBtn(cdp, '讲今日故事', '[data-area="chat"]');
    await waitFor(cdp, `!!document.querySelector('[data-stage="island"]')`, { label: 'island stage open' });
    s.assertNoErrors('打开今日语岛');

    // A7: 语岛空提交不出结果，原地提示
    await clickBtn(cdp, '生成朋友回应', '[data-stage="island"]');
    const emptyMsg = await evalJs(cdp, `document.querySelector('[data-stage="island"]')?.textContent || ''`);
    assert.ok(emptyMsg.includes('先说一句或打一句'), `语岛空提交应提示「先说一句或打一句」，实际：${emptyMsg.slice(0, 120)}`);
    const stillIdle = await evalJs(cdp, `document.querySelector('[data-stage="island"]')?.dataset.phase !== 'result'`);
    assert.equal(stillIdle, true, '语岛空提交不应进入结果页');

    // 真实输入并提交走到完成页
    await typeInto(cdp, '[data-stage="island"] textarea', 'Aujourd’hui j’ai pris une heure pour souffler un peu.');
    await clickBtn(cdp, '生成朋友回应', '[data-stage="island"]');
    await waitFor(cdp, `document.querySelector('[data-stage="island"]')?.dataset.phase === 'result'`, { label: 'island result' });
    await clickBtn(cdp, '回到法语页', '[data-stage="island"]');
    await waitFor(cdp, `!document.querySelector('[data-stage]')`, { label: 'back to home' });

    // A2: 回首页后场景包、换一张、分段开关均正常工作
    const beforeFr = await evalJs(cdp, `document.querySelector('.fr-hero-fr')?.textContent.trim()`);
    await clickBtn(cdp, '同学日常', '[data-area="hero"]');
    await waitFor(cdp, `document.querySelector('.fr-hpill.on')?.textContent.trim() === '同学日常'`);
    const afterPackFr = await evalJs(cdp, `document.querySelector('.fr-hero-fr')?.textContent.trim()`);
    assert.notEqual(afterPackFr, beforeFr, 'A2: 切包后主卡句子应更新');
    const rightLit = await evalJs(cdp, `document.querySelector('[data-day-split="today"]')?.dataset.right === '1'`);
    assert.equal(rightLit, true, '完成语岛后今天右半边应点亮');
    s.assertNoErrors('语岛全流程');
  });

  it('A3 & A4 + 开口卡片：换一张排到末尾不删卡；又错了不减待练不虚涨已练；走到底进完成页', async () => {
    await openPage(cdp, '', 1440, 900);
    await clickBtn(cdp, '开口卡片', '[data-area="due"]');
    await waitFor(cdp, `!!document.querySelector('[data-stage="cards"]')`);

    // A3: 连点 7 次换一张，队列不缩短、不结束、回到第一张
    const firstFront = await evalJs(cdp, `document.querySelector('[data-stage="cards"] .fr-st-bigfr')?.textContent.trim()`);
    for (let k = 0; k < 7; k++) {
      await clickBtn(cdp, '换一张', '[data-stage="cards"]');
    }
    const stillOpen = await evalJs(cdp, `!!document.querySelector('[data-stage="cards"]')`);
    assert.equal(stillOpen, true, 'A3: 连点 7 次换一张不应算全部做完');
    const afterSwapCtr = await evalJs(cdp, `document.querySelector('[data-stage="cards"] .fr-st-ctr')?.textContent.trim()`);
    assert.ok(afterSwapCtr?.includes('7'), `A3: 换一张后总数应仍为 7，实际 ${afterSwapCtr}`);
    const backToFirst = await evalJs(cdp, `document.querySelector('[data-stage="cards"] .fr-st-bigfr')?.textContent.trim()`);
    assert.equal(backToFirst, firstFront, 'A3: 换完一轮应循环回到第一张');

    // A4: 翻面点「又错了」5 次，5 张各排到队尾；真接口把它们改成明天，回首页今天只剩没练的 2 张
    for (let k = 0; k < 5; k++) {
      await clickBtn(cdp, '翻面看答案', '[data-stage="cards"]');
      await clickBtn(cdp, '又错了', '[data-stage="cards"]');
    }
    await clickBtn(cdp, '退出', '[data-stage="cards"]');
    await waitFor(cdp, `!document.querySelector('[data-stage]')`);
    const dueAfterAgain = await evalJs(cdp, `(() => ({
      due: document.querySelector('.fr-due-top')?.textContent.trim(),
      meta: document.querySelector('.fr-dmeta')?.textContent.trim(),
    }))()`);
    assert.ok(/\b2\b|2 张/.test(dueAfterAgain.due || '') && !dueAfterAgain.due.includes('7'), `A4: 又错了的 5 张明天再来，首页今天应剩 2 张，实际 ${dueAfterAgain.due}`);
    const doneMatch = dueAfterAgain.meta?.match(/已练\s*(\d+)/);
    assert.ok(doneMatch && Number(doneMatch[1]) <= 9, `A4: 同一张卡反复又错了不应无限涨已练，实际 ${dueAfterAgain.meta}`);

    // 重新进入把全部卡片点「会了」走到完成页
    await clickBtn(cdp, '开口卡片', '[data-area="due"]');
    await waitFor(cdp, `!!document.querySelector('[data-stage="cards"]')`);
    for (let guard = 0; guard < 15; guard++) {
      const done = await evalJs(cdp, `document.querySelector('[data-stage="cards"]')?.dataset.phase === 'done'`);
      if (done) break;
      await clickBtn(cdp, '翻面看答案', '[data-stage="cards"]');
      await clickBtn(cdp, '会了', '[data-stage="cards"]');
    }
    const cardsFinish = await evalJs(cdp, `(() => {
      const st = document.querySelector('[data-stage="cards"]');
      return { phase: st?.dataset.phase, txt: st?.textContent || '' };
    })()`);
    assert.equal(cardsFinish.phase, 'done', '开口卡片全部会了应进入完成页');
    assert.ok(cardsFinish.txt.includes('会了') && cardsFinish.txt.includes('接着今日一说'), '开口卡片完成页应含三档统计与「接着今日一说」');
    await clickBtn(cdp, '回到法语页', '[data-stage="cards"]');
    await waitFor(cdp, `!document.querySelector('[data-stage]')`);
    const dueZero = await evalJs(cdp, `document.querySelector('.fr-due-top')?.textContent.trim()`);
    assert.ok(dueZero?.includes('0'), `全部会了回首页待练应为 0 张，实际 ${dueZero}`);
    s.assertNoErrors('开口卡片全流程');
  });

  it('A5 & A6 & 取舍1/4：接话去掉三档打分，计数区分，走到完成页，重做不倒退', async () => {
    await openPage(cdp, '', 1440, 900);
    const homeProg = await evalJs(cdp, `document.querySelector('.fr-hero-prog')?.textContent.trim()`);
    assert.equal(homeProg, '已接 2 / 3', `首页应写「已接 2 / 3」，实际「${homeProg}」`);

    await clickBtn(cdp, '开始接话', '[data-area="hero"]');
    await waitFor(cdp, `!!document.querySelector('[data-stage="react"]')`);
    const stageInfo = await evalJs(cdp, `(() => {
      const st = document.querySelector('[data-stage="react"]');
      return {
        ctr: st.querySelector('.fr-st-ctr')?.textContent.trim(),
        hasGradeStep: st.textContent.includes('打分'),
      };
    })()`);
    assert.equal(stageInfo.ctr, '第 3 句，共 3 句', `练习台应写「第 3 句，共 3 句」，实际「${stageInfo.ctr}」`);
    assert.equal(stageInfo.hasGradeStep, false, '取舍1：接话练习应去掉打分步骤');

    // 听页空着点「直接看对照」：只给范例，不评分、不算接过
    await clickBtn(cdp, '直接看对照', '[data-stage="react"]');
    const emptyReact = await evalJs(cdp, `(() => ({
      step: document.querySelector('[data-stage="react"]')?.dataset.step,
      txt: document.querySelector('[data-stage="react"]')?.textContent || '',
    }))()`);
    assert.equal(emptyReact.step, 'compare', '没说没写也能直接看对照');
    assert.ok(emptyReact.txt.includes('地道接法') && emptyReact.txt.includes('不算接过'), '给范例，并写明不算接过');
    assert.ok(!emptyReact.txt.includes('你说的') && !emptyReact.txt.includes('匹配度'), '没说就不编评语');
    await clickBtn(cdp, '听', '.fr-stepper');

    // 真实走完：说 -> 对照 -> 完成本组 -> 完成页
    await clickBtn(cdp, '开始说', '[data-stage="react"]');
    await waitFor(cdp, `document.querySelector('[data-stage="react"]')?.dataset.step === 'speak'`);
    await waitFor(cdp, `document.querySelector('[data-stage="react"] textarea')?.value.trim()`, { label: '听写到字' });
    await clickBtn(cdp, '说完了 看对照', '[data-stage="react"]');
    await waitFor(cdp, `document.querySelector('[data-stage="react"]')?.dataset.step === 'compare'`);
    // 等待异步纠偏加载完成
    await waitFor(cdp, `document.querySelector('[data-stage="react"]')?.textContent.includes('范例')`, { timeout: 3000, label: 'coach loaded' });
    await clickBtn(cdp, '完成本组', '[data-stage="react"]');
    await waitFor(cdp, `document.querySelector('[data-stage="react"]')?.dataset.step === 'done'`, { label: 'react finish page' });

    const finTxt = await evalJs(cdp, `document.querySelector('[data-stage="react"]')?.textContent || ''`);
    assert.ok(finTxt.includes('再刷一遍') && finTxt.includes('回首页'), 'A5: 接话完成页应有「再刷一遍」和「回首页」');

    // 再刷一遍：重做已做过的句子，回首页数不倒退（A6）
    await clickBtn(cdp, '再刷一遍', '[data-stage="react"]');
    await waitFor(cdp, `document.querySelector('[data-stage="react"]')?.dataset.step === 'listen'`);
    await clickBtn(cdp, '开始说', '[data-stage="react"]');
    await waitFor(cdp, `document.querySelector('[data-stage="react"]')?.dataset.step === 'speak'`);
    await waitFor(cdp, `document.querySelector('[data-stage="react"] textarea')?.value.trim()`, { label: '听写到字' });
    await clickBtn(cdp, '说完了 看对照', '[data-stage="react"]');
    await waitFor(cdp, `document.querySelector('[data-stage="react"]')?.dataset.step === 'compare'`);
    await clickBtn(cdp, '下一句', '[data-stage="react"]');
    await clickBtn(cdp, '退出', '[data-stage="react"]');
    await waitFor(cdp, `!document.querySelector('[data-stage]')`);

    const homeAfter = await evalJs(cdp, `({
      prog: document.querySelector('.fr-hero-prog')?.textContent.trim(),
      act: document.querySelector('[data-area="today-act"]')?.textContent || '',
    })`);
    assert.equal(homeAfter.prog, '已接 3 / 3', `A6: 重做后首页已接数不应倒退，实际「${homeAfter.prog}」`);
    assert.ok(homeAfter.act.includes('3 句'), `A6: 今日实战开口 5 秒接话应为 3 句，实际「${homeAfter.act}」`);
    s.assertNoErrors('接话全流程');
  });

  it('A8 & A9 & A10：不覆盖手打文字；无麦拦住接话；倒计时不被按钮重置且走到 0 写时间到', async () => {
    // A8: 手打文字点开始说不被覆盖
    await openPage(cdp, '', 1440, 900);
    await clickBtn(cdp, '开始接话', '[data-area="hero"]');
    await waitFor(cdp, `!!document.querySelector('[data-stage="react"]')`);
    await typeInto(cdp, '[data-stage="react"] textarea', 'Oui, encore une.');
    await evalJs(cdp, `void (window.__mic = 'manual')`); // 一直没开口，倒计时才会走到 0
    await clickBtn(cdp, '开始说', '[data-stage="react"]');
    await waitFor(cdp, `document.querySelector('[data-stage="react"]')?.dataset.step === 'speak'`);
    const keptVal = await evalJs(cdp, `document.querySelector('[data-stage="react"] textarea')?.value`);
    assert.equal(keptVal, 'Oui, encore une.', `A8: 手打文字不应被覆盖，实际「${keptVal}」`);

    // A10: 倒计时不被「看中文」「提示怎么接」重置，且走到 0 显示「时间到」不打断
    await waitFor(cdp, `parseFloat(document.querySelector('[data-stage="react"] .fr-rd-num')?.textContent) <= 4.0`, { timeout: 2500, label: 'timer <= 4.0' });
    const beforeBtn = await evalJs(cdp, `parseFloat(document.querySelector('[data-stage="react"] .fr-rd-num')?.textContent)`);
    await clickBtn(cdp, '看中文', '[data-stage="react"]');
    await clickBtn(cdp, '提示怎么接', '[data-stage="react"]');
    const afterBtn = await evalJs(cdp, `parseFloat(document.querySelector('[data-stage="react"] .fr-rd-num')?.textContent)`);
    assert.ok(afterBtn <= beforeBtn + 0.1, `A10: 点辅助按钮不应重置倒计时（${beforeBtn} -> ${afterBtn}）`);

    await waitFor(cdp, `document.querySelector('[data-stage="react"] .fr-rd-sub')?.textContent.trim() === '时间到'`, { timeout: 6000, label: 'timer reaches 0 时间到' });
    const atZero = await evalJs(cdp, `({
      num: document.querySelector('[data-stage="react"] .fr-rd-num')?.textContent.trim(),
      step: document.querySelector('[data-stage="react"]')?.dataset.step,
    })`);
    assert.equal(atZero.num, '0', '到 0 时表盘大数应为 0');
    assert.equal(atZero.step, 'speak', '到 0 不应打断说话步');

    await evalJs(cdp, `__hear('Il m’en reste deux')`); // 过了 5 秒才接上
    await waitFor(cdp, `document.querySelector('[data-stage="react"] .fr-rd-sub')?.textContent.trim() === '秒接上'`, { label: '接上了，停表' });
    await clickBtn(cdp, '收起中文', '[data-stage="react"]');
    assert.ok(await evalJs(cdp, `parseFloat(document.querySelector('[data-stage="react"] .fr-rd-num')?.textContent)`) >= 4.5, '接上以后点别的按钮，用时不能变回 5');
    await clickBtn(cdp, '说完了 看对照', '[data-stage="react"]');
    await waitFor(cdp, `document.querySelector('[data-stage="react"]')?.dataset.step === 'compare'`);
    const elapsed = await evalJs(cdp, `parseFloat(document.querySelector('[data-stage="react"] .fr-rd-num')?.textContent)`);
    assert.ok(elapsed >= 4.5, `A10: 实际用时不应被清零，应 >= 4.5s，实际 ${elapsed}`);

    // A9: nomic 状态下接话点「开始说」被拦住，不进收音中
    await openPage(cdp, 'nomic', 1440, 900);
    await clickBtn(cdp, '开始接话', '[data-area="hero"]');
    await waitFor(cdp, `!!document.querySelector('[data-stage="react"]')`);
    await clickBtn(cdp, '开始说', '[data-stage="react"]');
    const nomicRes = await evalJs(cdp, `({
      step: document.querySelector('[data-stage="react"]')?.dataset.step,
      ta: document.querySelector('[data-stage="react"] textarea')?.value || '',
      hasRecTag: (document.querySelector('[data-stage="react"]')?.textContent || '').includes('收音中'),
    })`);
    assert.equal(nomicRes.step, 'listen', 'A9: 无麦克风时不应进入收音步');
    assert.equal(nomicRes.hasRecTag, false, 'A9: 无麦克风时不应出现「收音中」');
    assert.equal(nomicRes.ta, '', 'A9: 无麦克风时不应塞入假识别法语');
    s.assertNoErrors('A8-A10');
  });

  it('A11–A15 + 真场景对聊：回车发送、滚到底、盲听点开、换场景清草稿/提示、满 6 轮不超并复盘', async () => {
    await openPage(cdp, '', 1440, 900);
    await clickBtn(cdp, '继续对聊', '[data-area="chat"]');
    await waitFor(cdp, `!!document.querySelector('[data-stage="chat"]')`);
    await clickBtn(cdp, '开始对聊', '[data-stage="chat"]');
    await waitFor(cdp, `!!document.querySelector('.fr-chat-in')`);

    // A7: 空发送提示
    await clickBtn(cdp, '发送', '[data-stage="chat"]');
    const chatEmpty = await evalJs(cdp, `document.querySelector('[data-stage="chat"]')?.textContent || ''`);
    assert.ok(chatEmpty.includes('先说一句或打一句'), '对聊空发送应提示「先说一句或打一句」');

    // A15: 打草稿后换场景，草稿清空、卡壳提示切换为新场景
    await typeInto(cdp, '.fr-chat-in', 'Brouillon gym');
    await clickBtn(cdp, '换场景', '[data-stage="chat"]');
    await waitFor(cdp, `!!document.querySelector('dialog[open]')`);
    await clickSelector(cdp, 'dialog[open] .fr-pick-row:nth-of-type(2)');
    await waitFor(cdp, `!document.querySelector('dialog[open]')`);
    const afterSwitchDraft = await evalJs(cdp, `document.querySelector('.fr-chat-in')?.value`);
    assert.equal(afterSwitchDraft, '', 'A15: 换场景后草稿应清空');
    await clickBtn(cdp, '卡壳提示', '[data-stage="chat"]');
    const hintText = await evalJs(cdp, `document.querySelector('.fr-hint-box')?.textContent || ''`);
    assert.equal(hintText.includes('dos et biceps'), false, `A15: 换场景后卡壳提示不应残留旧场景内容：${hintText}`);

    // A13: 输入后按真回车发送
    await typeInto(cdp, '.fr-chat-in', 'Salut, très bien et toi ?');
    await pressKey(cdp, 'Enter');
    await waitFor(cdp, `document.querySelectorAll('.fr-bub.user').length >= 1`, { label: 'A13 enter sends' });
    await waitFor(cdp, `document.querySelectorAll('.fr-bub.ai:not(.is-typing)').length >= 2`, { label: 'AI reply arrived' });
    const afterEnterVal = await evalJs(cdp, `document.querySelector('.fr-chat-in')?.value`);
    assert.equal(afterEnterVal, '', 'A13: 回车发送后输入框应清空');

    // A14: 盲听模式点击对方气泡可看清字
    await clickBtn(cdp, '盲听 关', '[data-stage="chat"]');
    await waitFor(cdp, `document.querySelector('.fr-chat-feed')?.classList.contains('is-blind')`);
    const opBefore = await evalJs(cdp, `parseFloat(getComputedStyle(document.querySelector('.fr-bub.ai .fr-bub-t')).opacity)`);
    assert.ok(opBefore < 0.5, `盲听开着时对方气泡应压暗，实际 opacity=${opBefore}`);
    await clickSelector(cdp, '.fr-bub.ai .fr-bub-t');
    const opAfter = await evalJs(cdp, `parseFloat(getComputedStyle(document.querySelector('.fr-bub.ai .fr-bub-t')).opacity)`);
    assert.ok(opAfter > 0.9, `A14: 盲听时点气泡应显字（opacity > 0.9），实际 ${opAfter}`);

    // A11 & A12: 连续发到第 6 轮，滚到底，且显示「6 轮聊完了」「看复盘」「再聊一轮」，数字不超过 6
    for (let t = 2; t <= 6; t++) {
      await typeInto(cdp, '.fr-chat-in', `Tour ${t} en français.`);
      await pressKey(cdp, 'Enter');
      await waitFor(cdp, `document.querySelectorAll('.fr-bub.ai:not(.is-typing)').length >= ${t + 1}`, { timeout: 3000, label: `turn ${t} reply` });
    }
    const atSix = await evalJs(cdp, `(() => {
      const feed = document.querySelector('.fr-chat-feed');
      const stage = document.querySelector('[data-stage="chat"]');
      return {
        scrollGap: Math.round(feed.scrollHeight - feed.scrollTop - feed.clientHeight),
        badge: stage.querySelector('.fr-chat-head .k-tag')?.textContent.trim(),
        txt: stage.textContent || '',
      };
    })()`);
    assert.ok(atSix.scrollGap <= 6, `A12: 发完消息应自动滚到底，距离底边 ${atSix.scrollGap}px`);
    assert.ok(atSix.txt.includes('6 轮聊完了'), 'A11: 满 6 轮应显示「6 轮聊完了」');
    assert.ok(atSix.txt.includes('看复盘') && atSix.txt.includes('再聊一轮'), 'A11: 满 6 轮应提供「看复盘」和「再聊一轮」');
    assert.ok(!/第\s*[789]\s*\//.test(atSix.badge || ''), `A11: 轮数不应超过 6，实际「${atSix.badge}」`);

    // 进复盘并完成返回
    await clickBtn(cdp, '看复盘', '[data-stage="chat"]');
    await waitFor(cdp, `!!document.querySelector('[data-role="chat-recap"]')`);
    await clickBtn(cdp, '完成并返回', '[data-stage="chat"]');
    await waitFor(cdp, `!document.querySelector('[data-stage]')`);
    s.assertNoErrors('对聊全流程');
  });

  it('A7 + 今日一说完整闭环 + error/empty/done 状态', async () => {
    await openPage(cdp, '', 1440, 900);
    const spokeBefore = await evalJs(cdp, `document.querySelector('[data-area="today-act"]')?.textContent`);
    await clickBtn(cdp, '今日一说', '#app .pg-french');
    await waitFor(cdp, `!!document.querySelector('[data-stage="speak"]')`);

    // A7: 空着点立刻纠正
    await clickBtn(cdp, '立刻纠正', '[data-stage="speak"]');
    const emptySp = await evalJs(cdp, `({
      phase: document.querySelector('[data-stage="speak"]')?.dataset.phase,
      txt: document.querySelector('[data-stage="speak"]')?.textContent || '',
    })`);
    assert.notEqual(emptySp.phase, 'result', 'A7: 今日一说空提交不应出纠正结果');
    assert.ok(emptySp.txt.includes('先说一句或打一句'), 'A7: 今日一说空提交应提示「先说一句或打一句」');

    // 输入并纠正走到完成
    await typeInto(cdp, '[data-stage="speak"] textarea', 'Je fais sport cinq fois par semaine.');
    await clickBtn(cdp, '立刻纠正', '[data-stage="speak"]');
    await waitFor(cdp, `document.querySelector('[data-stage="speak"]')?.dataset.phase === 'result'`, { label: 'speak result' });
    await clickBtn(cdp, '完成并返回', '[data-stage="speak"]');
    await waitFor(cdp, `!document.querySelector('[data-stage]')`);
    const spokeAfter = await evalJs(cdp, `document.querySelector('[data-area="today-act"]')?.textContent`);
    assert.notEqual(spokeAfter, spokeBefore, '今日一说提交后首页今日开口词数应更新');

    // error 状态重试恢复
    await openPage(cdp, 'error', 1440, 900);
    await clickBtn(cdp, '再试一次', '#app .pg-french');
    await waitFor(cdp, `!!document.querySelector('.fr-hero-fr')`, { label: 'error recovered' });
    s.assertNoErrors('今日一说与错误重试');
  });
});
