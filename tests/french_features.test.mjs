import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSession, evalJs, waitFor, openPage, clickBtn, typeInto, pressKey,
} from './french_rig.mjs';

let s, cdp;

describe('法语样页 第 1 节：补全全部旧功能（首页与五个练习台）', () => {
  before(async () => {
    s = await createSession('fr-features-');
    cdp = s.cdp;
  });

  after(async () => {
    await s.close();
  });

  beforeEach(() => {
    s.resetErrors();
  });

  it('首页旧功能：包说明与句数、场景轮换、AI 后台出新句自动刷新', async () => {
    await openPage(cdp, '', 1440, 900);
    const heroTxt = await evalJs(cdp, `document.querySelector('[data-area="hero"]')?.textContent || ''`);
    assert.ok(heroTxt.includes('轮器械') || heroTxt.includes('训练'), `首页主卡应展示当前场景包说明，实际：${heroTxt.slice(0, 140)}`);

    // 后台出新句状态（?state=generating）：先看到提示，随后自动刷新出新句
    await openPage(cdp, 'generating', 1440, 900);
    const genHint = await evalJs(cdp, `document.querySelector('#app .pg-french')?.textContent || ''`);
    assert.ok(genHint.includes('新句') || genHint.includes('生成'), 'generating 态应提示正在后台生成今日新句');
    await waitFor(cdp, `!(document.querySelector('#app .pg-french')?.textContent || '').includes('正在生成')`, { timeout: 4000, label: 'auto refresh after generating' });
    s.assertNoErrors('首页旧功能');
  });

  it('接话旧功能：进题自动朗读状态、听自己真状态、AI 纠偏加载/重试、发音原/慢速、改错已记入、2句范例、句块可听可收下、我的句子判分', async () => {
    await openPage(cdp, '', 1440, 900);
    await clickBtn(cdp, '开始接话', '[data-area="hero"]');
    await waitFor(cdp, `!!document.querySelector('[data-stage="react"]')`);

    // 进题自动朗读状态
    const autoRead = await evalJs(cdp, `document.querySelector('[data-stage="react"]')?.dataset.audioState || document.querySelector('[data-stage="react"]')?.textContent`);
    assert.ok(String(autoRead).includes('playing') || String(autoRead).includes('播放') || String(autoRead).includes('朗读'), '接话进题应有自动朗读状态变化');

    await clickBtn(cdp, '开始说', '[data-stage="react"]');
    await waitFor(cdp, `document.querySelector('[data-stage="react"]')?.dataset.step === 'speak'`);
    await waitFor(cdp, `document.querySelector('[data-stage="react"] textarea')?.value.trim()`, { label: '听写到字' });

    // 对照步：加载态 -> 完整纠偏（发音原/慢速、改错+已记入纠错本、2句范例、通用句块可听可收下）
    await clickBtn(cdp, '说完了 看对照', '[data-stage="react"]');
    await waitFor(cdp, `document.querySelector('[data-stage="react"]')?.dataset.step === 'compare'`);
    await waitFor(cdp, `document.querySelector('[data-stage="react"]')?.textContent.includes('已记入纠错本')`, { timeout: 3000, label: 'coach fautes + logged' });
    const cmp = await evalJs(cdp, `(() => {
      const st = document.querySelector('[data-stage="react"]');
      const txt = st.textContent || '';
      return {
        hasPronNormalSlow: st.querySelectorAll('.fr-pron-row button').length >= 2,
        hasLogged: txt.includes('已记入纠错本'),
        hasTwoExamples: st.querySelectorAll('[data-role="native-example"]').length >= 2,
        hasKeepableChunks: st.querySelectorAll('[data-role="compare-chunk"] button').length >= 2,
      };
    })()`);
    assert.equal(cmp.hasPronNormalSlow, true, '发音要点应有原速和慢速喇叭按钮');
    assert.equal(cmp.hasLogged, true, '表达改错应显示「已记入纠错本」');
    assert.equal(cmp.hasTwoExamples, true, '应显示 2 句法国人范例');
    assert.equal(cmp.hasKeepableChunks, true, '对照页句块应可点发音并可收下');

    // 听自己：先录一条，录完才有「听自己」；放的时候变「停」，放完变回来
    const btns = () => evalJs(cdp, `[...document.querySelectorAll('[data-stage="react"] button')].map(b => b.textContent.trim())`);
    assert.ok(!(await btns()).includes('听自己'), '还没录就不该有「听自己」');
    await evalJs(cdp, 'void (window.__memoOk = true)');
    await clickBtn(cdp, '录原声', '[data-stage="react"]');
    await clickBtn(cdp, '录好了', '[data-stage="react"]');
    await waitFor(cdp, `[...document.querySelectorAll('[data-stage="react"] button')].some(b => b.textContent.trim() === '听自己')`, { label: '录完出现「听自己」' });
    await clickBtn(cdp, '听自己', '[data-stage="react"]');
    assert.ok((await btns()).includes('停'), '「听自己」放的时候要变成「停」');
    await waitFor(cdp, `[...document.querySelectorAll('[data-stage="react"] button')].some(b => b.textContent.trim() === '听自己')`, { label: '放完变回「听自己」' });

    // AI 纠偏失败与重试状态
    await openPage(cdp, 'coach-error', 1440, 900);
    await clickBtn(cdp, '开始接话', '[data-area="hero"]');
    await clickBtn(cdp, '开始说', '[data-stage="react"]');
    await waitFor(cdp, `document.querySelector('[data-stage="react"] textarea')?.value.trim()`, { label: '听写到字' });
    await clickBtn(cdp, '说完了 看对照', '[data-stage="react"]');
    await waitFor(cdp, `document.querySelector('[data-stage="react"]')?.textContent.includes('再试一次')`, { timeout: 3000, label: 'coach error retry btn' });
    await clickBtn(cdp, '再试一次', '[data-stage="react"]');
    await waitFor(cdp, `document.querySelector('[data-stage="react"]')?.textContent.includes('已记入纠错本')`, { timeout: 3000, label: 'coach retry succeeds' });

    // 我的句子：下一张出现判分提示
    await openPage(cdp, '', 1440, 900);
    await clickBtn(cdp, '我的句子', '[data-area="hero"]');
    await clickBtn(cdp, '开始接话', '[data-area="hero"]');
    await typeInto(cdp, '[data-stage="react"] textarea', 'Je suis allé au parc près du lac.');
    await clickBtn(cdp, '直接看对照', '[data-stage="react"]');
    await waitFor(cdp, `document.querySelector('[data-stage="react"]')?.dataset.step === 'compare'`);
    await clickBtn(cdp, '完成本组', '[data-stage="react"]');
    await waitFor(cdp, `document.querySelector('[data-stage="react"]')?.dataset.step === 'done'`);
    const mineFlash = await evalJs(cdp, `document.querySelector('[data-stage="react"]')?.textContent || ''`);
    assert.ok(mineFlash.includes('用上了') || mineFlash.includes('没用上'), `「我的句子」完成后应显示判分提示，实际：${mineFlash.slice(0, 150)}`);
    s.assertNoErrors('接话旧功能');
  });

  it('对聊旧功能：title_fr、开场朗读、改法原/慢速、对方正在回复、真实连麦状态机/抢话/立刻发/空格发、复盘用上了哪句和改法听', async () => {
    await openPage(cdp, '', 1440, 900);
    await clickBtn(cdp, '继续对聊', '[data-area="chat"]');
    await waitFor(cdp, `!!document.querySelector('[data-stage="chat"]')`);
    const hasTitleFr = await evalJs(cdp, `document.querySelector('[data-stage="chat"]')?.textContent.includes('Croiser un habitué')`);
    assert.equal(hasTitleFr, true, '对聊应显示法语副标题 title_fr');

    await clickBtn(cdp, '开始对聊', '[data-stage="chat"]');
    await waitFor(cdp, `!!document.querySelector('.fr-chat-in')`);

    // 真实连麦状态机：开启后先 ai_speaking -> 可点「抢话」切到 listening -> 打字出现倒计时和「立刻发」-> 按空格发送 -> thinking(对方正在回复)
    await clickBtn(cdp, '真实连麦', '[data-stage="chat"]');
    await waitFor(cdp, `document.querySelector('.fr-live-bar')?.dataset.phase === 'ai_speaking'`, { label: 'live call ai_speaking' });
    await clickBtn(cdp, '抢话', '[data-stage="chat"]');
    await waitFor(cdp, `document.querySelector('.fr-live-bar')?.dataset.phase === 'listening'`, { label: 'barge-in to listening' });

    // 输入后出现「立刻发」和倒计时，焦点移出输入框按空格发送
    await typeInto(cdp, '.fr-chat-in', 'Salut, je fais dos et biceps.');
    await waitFor(cdp, `document.querySelector('.fr-live-bar')?.textContent.includes('立刻发')`, { label: 'send now visible' });
    await evalJs(cdp, `document.querySelector('[data-stage="chat"]')?.focus()`); // 焦点在按钮上时空格归按钮，见 check-faults 第 8 处
    await pressKey(cdp, ' ');
    await waitFor(cdp, `document.querySelector('[data-stage="chat"]')?.textContent.includes('对方正在回复')`, { timeout: 1500, label: 'typing indicator' });
    await waitFor(cdp, `document.querySelectorAll('.fr-cfix').length >= 1`, { timeout: 3000, label: 'fix card arrived' });

    // 改法卡片有原速和慢速喇叭
    const fixBtns = await evalJs(cdp, `document.querySelectorAll('.fr-cfix button').length`);
    assert.ok(fixBtns >= 2, `对聊改法应有原速和慢速喇叭，实际 ${fixBtns} 个按钮`);

    // 复盘：含「用上了」和改法「听」
    await clickBtn(cdp, '结束', '[data-stage="chat"]');
    await waitFor(cdp, `!!document.querySelector('[data-role="chat-recap"]')`);
    const recapInfo = await evalJs(cdp, `(() => {
      const r = document.querySelector('[data-role="chat-recap"]');
      return {
        hasUsed: r.textContent.includes('用上了'),
        fauteListenBtns: r.querySelectorAll('[data-role="recap-faute"] button').length,
      };
    })()`);
    assert.equal(recapInfo.hasUsed, true, '复盘应显示「你用上了哪句」');
    assert.ok(recapInfo.fauteListenBtns >= 1, '复盘改法应有「听」按钮');
    s.assertNoErrors('对聊旧功能');
  });

  it('语岛旧功能：清空、影子跟读、改法、值得收下、再讲一个', async () => {
    await openPage(cdp, '', 1440, 900);
    await clickBtn(cdp, '今日语岛', '[data-area="chat"]');
    await clickBtn(cdp, '讲今日故事', '[data-area="chat"]');
    await waitFor(cdp, `!!document.querySelector('[data-stage="island"]')`);

    await typeInto(cdp, '[data-stage="island"] textarea', 'Test clear');
    await clickBtn(cdp, '清空', '[data-stage="island"]');
    const cleared = await evalJs(cdp, `document.querySelector('[data-stage="island"] textarea')?.value`);
    assert.equal(cleared, '', '语岛点清空应清空输入');

    await typeInto(cdp, '[data-stage="island"] textarea', 'J’ai pris une heure pour me reposer moi.');
    await clickBtn(cdp, '生成朋友回应', '[data-stage="island"]');
    await waitFor(cdp, `document.querySelector('[data-stage="island"]')?.dataset.phase === 'result'`);

    const islRes = await evalJs(cdp, `(() => {
      const st = document.querySelector('[data-stage="island"]');
      const txt = st.textContent || '';
      return {
        hasShadow: txt.includes('影子跟读'),
        hasFautes: txt.includes('改法'),
        hasChunks: txt.includes('值得收下'),
        hasAgain: txt.includes('再讲一个'),
      };
    })()`);
    assert.deepEqual(islRes, { hasShadow: true, hasFautes: true, hasChunks: true, hasAgain: true });

    // 点影子跟读有真实逐词匹配反馈
    await clickBtn(cdp, '影子跟读', '[data-stage="island"]');
    await clickBtn(cdp, '开始念', '[data-stage="island"]');
    await waitFor(cdp, `document.querySelector('[data-role="shadow-said"]')?.value.trim()`, { label: '跟读听写到字' });
    await clickBtn(cdp, '核对跟读', '[data-stage="island"]');
    await waitFor(cdp, `document.querySelector('[data-stage="island"]')?.textContent.includes('匹配度')`, { label: 'island shadow feedback' });

    // 点再讲一个回到讲述页
    await clickBtn(cdp, '再讲一个', '[data-stage="island"]');
    await waitFor(cdp, `document.querySelector('[data-stage="island"]')?.dataset.phase === 'idle'`);
    s.assertNoErrors('语岛旧功能');
  });

  it('开口卡片与今日一说旧功能：mots/规则/新标记/逐词与建议档位/跟读复述；本周重点/计时/词数/每条听/查看原文/已记进纠错本', async () => {
    // 开口卡片
    await openPage(cdp, '', 1440, 900);
    await clickBtn(cdp, '开口卡片', '[data-area="due"]');
    await waitFor(cdp, `!!document.querySelector('[data-stage="cards"]')`);
    const frontTag = await evalJs(cdp, `document.querySelector('[data-stage="cards"] .fr-st-htop')?.textContent || ''`);
    assert.ok(frontTag.includes('新'), `新卡应有「新」标记，实际「${frontTag}」`);

    await clickBtn(cdp, '开口说', '[data-stage="cards"]');
    await waitFor(cdp, `document.querySelector('[data-stage="cards"] textarea')?.value.trim()`, { label: '听写到字' });
    await clickBtn(cdp, '说完了，看答案', '[data-stage="cards"]');
    const cardBack = await evalJs(cdp, `(() => {
      const st = document.querySelector('[data-stage="cards"]');
      const txt = st.textContent || '';
      return {
        hasSaid: txt.includes('你说的'),
        hasSuggested: !!st.querySelector('[data-grade].is-suggested'),
        hasMots: txt.includes('il me reste') && txt.includes('tourner'),
        hasShadow: txt.includes('跟读复述'),
      };
    })()`);
    assert.deepEqual(cardBack, { hasSaid: true, hasSuggested: true, hasMots: true, hasShadow: true });

    // 切到错句卡验证规则标签
    await clickBtn(cdp, '会了', '[data-stage="cards"]');
    await clickBtn(cdp, '翻面看答案', '[data-stage="cards"]');
    const hasRule = await evalJs(cdp, `document.querySelector('[data-stage="cards"]')?.textContent.includes('Prépositions de lieu')`);
    assert.equal(hasRule, true, '错句卡背面应显示规则标签');

    // 今日一说
    await openPage(cdp, '', 1440, 900);
    await clickBtn(cdp, '今日一说', '#app .pg-french');
    await waitFor(cdp, `!!document.querySelector('[data-stage="speak"]')`);
    const speakInit = await evalJs(cdp, `(() => {
      const txt = document.querySelector('[data-stage="speak"]')?.textContent || '';
      return { hasFocus: txt.includes('本周重点'), hasWc: txt.includes('0 词') };
    })()`);
    assert.deepEqual(speakInit, { hasFocus: true, hasWc: true });

    await clickBtn(cdp, '开始说', '[data-stage="speak"]');
    await waitFor(cdp, `document.querySelector('[data-stage="speak"] .fr-speak-clock')?.textContent.includes(':')`, { label: 'speak timer ticks' });
    await waitFor(cdp, `document.querySelector('[data-stage="speak"] textarea')?.value.trim()`, { label: '听写到字' });
    const wcLive = await evalJs(cdp, `document.querySelector('[data-stage="speak"] .fr-speak-wc')?.textContent.trim()`);
    assert.notEqual(wcLive, '0 词', '实时词数应随内容更新');

    const orig = await evalJs(cdp, `document.querySelector('.fr-st-input').value`);
    await clickBtn(cdp, '立刻纠正', '[data-stage="speak"]');
    await waitFor(cdp, `document.querySelector('[data-stage="speak"]')?.dataset.phase === 'result'`, { timeout: 3000 });
    const spRes = await evalJs(cdp, `(() => {
      const st = document.querySelector('[data-stage="speak"]');
      const txt = st.textContent || '';
      return {
        fauteListen: st.querySelectorAll('[data-role="speak-faute"] button').length >= 1,
        hasShadow: txt.includes('跟读复述'),
        orig: (() => { const m = st.querySelector('.fr-mark')?.cloneNode(true); m?.querySelectorAll('.fix').forEach(x => { x.previousSibling.remove(); x.remove(); }); return !st.querySelector('.fr-mark')?.checkVisibility() ? '' : m.textContent.replace(/\\s+/g, ' ').trim(); })(),
        hasLogged: txt.includes('已记进纠错本'),
      };
    })()`);
    assert.deepEqual(spRes, { fauteListen: true, hasShadow: true, orig: orig.replace(/\s+/g, ' ').trim(), hasLogged: true });
    s.assertNoErrors('卡片与今日一说旧功能');
  });

  it('补点一遍：连麦停顿档位、点「立刻发」、挂断；复盘换个场景；今日一说再说一段', async () => {
    const chat = '[data-stage="chat"]', bar = `document.querySelector('.fr-live-bar')`, bubs = `document.querySelectorAll('.fr-bub.user').length`;
    await openPage(cdp, 'chat-idle');
    await clickBtn(cdp, '开始对聊', chat);
    await waitFor(cdp, `!!document.querySelector('.fr-chat-in')`);
    await clickBtn(cdp, '真实连麦', chat);
    await waitFor(cdp, `${bar}?.dataset.phase === 'ai_speaking'`);
    for (const [from, to] of [['停顿 3 秒发', '停顿 4.5 秒发'], ['停顿 4.5 秒发', '按空格发'], ['按空格发', '停顿 3 秒发']]) {
      await clickBtn(cdp, from, '.fr-live-bar');
      assert.ok((await evalJs(cdp, `${bar}.textContent`)).includes(to), `${from} 之后是 ${to}`);
    }
    await clickBtn(cdp, '抢话', chat);
    await waitFor(cdp, `${bar}?.dataset.phase === 'listening'`);
    await typeInto(cdp, '.fr-chat-in', 'Salut, je fais dos et biceps.');
    const n = await evalJs(cdp, bubs);
    await clickBtn(cdp, '立刻发', '.fr-live-bar');
    await waitFor(cdp, `${bubs} === ${n + 1}`, { timeout: 1500, label: '不等停顿就发出去' });
    await waitFor(cdp, `!document.querySelector('.fr-bub.is-typing')`, { label: '对方回了' });
    await clickBtn(cdp, '挂断', '.fr-live-bar');
    assert.equal(await evalJs(cdp, `!!${bar}`), false, '挂断后连麦条收起');

    await clickBtn(cdp, '结束', chat);
    await waitFor(cdp, `!!document.querySelector('[data-role="chat-recap"]')`);
    await clickBtn(cdp, '换个场景再聊', chat);
    await waitFor(cdp, `!!document.querySelector('dialog[open] .fr-pick-row:not(.on)')`);
    const want = await evalJs(cdp, `(() => { const b = document.querySelector('dialog[open] .fr-pick-row:not(.on)'); b.click(); return b.querySelector('b').textContent; })()`);
    await waitFor(cdp, `!document.querySelector('dialog[open], [data-role="chat-recap"]') && document.querySelector('${chat}').textContent.includes(${JSON.stringify(want)})`, { label: '换到那个场景重新开始' });

    await openPage(cdp, 'speak-result');
    await clickBtn(cdp, '再说一段', '[data-stage="speak"]');
    assert.deepEqual(await evalJs(cdp, `[document.querySelector('[data-stage="speak"]').dataset.phase, document.querySelector('[data-stage="speak"] textarea').value]`), ['idle', '']);
    s.assertNoErrors('补点');
  });
});
