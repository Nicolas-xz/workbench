// 周计划显示小修（第 4、5、7 条）：数据全是编的。
import test from 'node:test';
import assert from 'node:assert/strict';
import { rig } from './home_rig.mjs';

const plus = (day, n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);

function makeDays(baseDay, rowsByOffset) {
  const mon = plus(baseDay, -((new Date(baseDay + 'T12:00').getDay() + 6) % 7));
  return Array.from({ length: 13 }, (_, i) => {
    const date = plus(mon, i - 6);
    const off = Math.round((Date.parse(date) - Date.parse(baseDay)) / 864e5);
    return { date, source: 'file', rows: rowsByOffset[off] || [] };
  });
}

let r;
test.before(async () => { r = await rig('week-look-'); });
test.after(() => r?.close());

async function openWeek(rowsByOffset, { size = [1440, 900], hour = 14, weekday = 3 } = {}) {
  r.reset();
  r.weekday(weekday);
  await r.open(size, { hash: '#/week', hour });
  const baseDay = await r.ev("(() => { const d = new Date(); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); })()");
  r.api['/api/week'] = { days: makeDays(baseDay, rowsByOffset) };
  r.api['/api/log'] = [];
  await r.open(size, { hash: '#/week', hour });
  await r.until("document.querySelector('.pg-week .board')", '周计划画出来');
  await r.ev('new Promise(k=>setTimeout(()=>requestAnimationFrame(()=>requestAnimationFrame(k)),100))');
  return baseDay;
}

test('括号截断：格子、主卡、过期卡从第一个全角或半角括号起不显示；开头就是括号照旧；悬停、读屏、详情留全名', async () => {
  const A = '【阳台课】盆栽养护（第 1 轮：检查叶片）';
  const B = '写周报 (补充说明和数字)';
  const C = '（开头括号）核对水表（附注）';
  const D = '(TP1) 线性代数练习 (二)';
  const E = '（只有开头括号）';
  const F = '整理笔记（未闭合括号说明';
  await openWeek({
    '-1': [['09:00', '10:00', A, 'proj'], ['11:00', '12:00', B, 'flex'], ['13:00', '14:00', F, 'flex']],
    0: [['14:00', '16:00', A, 'proj'], ['17:00', '18:00', C, 'flex']],
    1: [['09:00', '10:00', B, 'flex'], ['11:00', '12:00', D, 'class'], ['13:00', '14:00', E, 'flex']],
  }, { size: [1440, 900], hour: 14 });
  const see = await r.ev(`[...document.querySelectorAll('.pg-week .weekTrack .event')].map(e=>({shown:e.querySelector('.title span').textContent,title:e.item.title,sr:e.querySelector('.sr').textContent,live:e.matches('.live')}))`);
  const live = see.find(x => x.live);
  assert.equal(live.shown, '盆栽养护', '主卡截断');
  assert.ok(live.sr.includes('第 1 轮'), '主卡读屏留全名');
  const byTitle = Object.fromEntries(see.filter(x => !x.live).map(x => [x.title, x]));
  assert.equal(byTitle[B].shown, '写周报', '格子半角括号截断');
  assert.ok(byTitle[B].sr.includes('补充说明'), '格子读屏留全名');
  assert.equal(byTitle[C].shown, '核对水表', '开头全角括号照旧走 tidy');
  assert.equal(byTitle[D].shown, D, '开头半角括号照旧');
  assert.equal(byTitle[E].shown, E, '只有开头全角括号不清空');
  assert.equal(byTitle[F].shown, '整理笔记', '未闭合全角括号截断');
  const late = await r.ev(`[...document.querySelectorAll('.pg-week .backlog .entry')].map(e=>({name:e.querySelector('.name').textContent,aria:e.getAttribute('aria-label'),title:e.title}))`);
  assert.deepEqual(late.map(x => x.name), ['盆栽养护', '写周报', '整理笔记'], '过期卡截断');
  assert.ok(late[0].aria.includes('第 1 轮') && late[0].title.includes('第 1 轮'));
  assert.ok(late[1].aria.includes('补充说明') && late[1].title.includes('补充说明'));
  assert.ok(late[2].aria.includes('未闭合括号') && late[2].title.includes('未闭合括号'));
  // 点开主卡详情仍是全名
  await r.ev(`document.querySelector('.pg-week .event.live').click()`);
  await r.until("document.querySelector('dialog.pg-week')", '打开详情');
  const detail = await r.ev("document.querySelector('dialog.pg-week').innerText");
  assert.ok(detail.includes('第 1 轮：检查叶片'), '详情留全名');
  assert.equal(await r.ev("document.querySelector('#wksEdTitle')?.value"), A, '输入框仍是全名');
});

test('晚上主卡字离左右边和白天主卡一致（约 15px）', async () => {
  const padOf = () => r.ev(`(()=>{const e=document.querySelector('.pg-week .event.live'),s=e.querySelector('.solid'),t=e.querySelector('.eventText'),R=x=>x.getBoundingClientRect();return {left:R(t).left+parseFloat(getComputedStyle(t).paddingLeft)-R(s).left,right:R(s).right-(R(t).right-parseFloat(getComputedStyle(t).paddingRight)),padL:getComputedStyle(t).paddingLeft,padR:getComputedStyle(t).paddingRight};})()`);
  await openWeek({ 0: [['14:00', '16:00', '白天主卡', 'proj']] }, { size: [1440, 900], hour: 14.5 });
  const dayPad = await padOf();
  await openWeek({ 0: [['20:30', '22:00', '晚上主卡', 'proj']] }, { size: [1440, 900], hour: 21 });
  const nightPad = await padOf();
  assert.deepEqual(nightPad, dayPad, `白天 ${JSON.stringify(dayPad)} 晚上 ${JSON.stringify(nightPad)}`);
});

test('晚上那行被主卡撑高时：另外六天放得下就多露一件，另有 N 件跟着变', async () => {
  await openWeek({
    0: [['20:30', '22:00', '今晚主卡', 'proj']],
    1: [['20:00', '20:30', '晚事一', 'flex'], ['20:30', '21:00', '晚事二', 'flex'], ['21:00', '21:30', '晚事三', 'flex']],
  }, { size: [1440, 900], hour: 21 });
  const m = await r.ev(`(()=>{const cols=[...document.querySelectorAll('.pg-week .board .column')],n=cols[cols.findIndex(c=>c.classList.contains('today'))+1].querySelector('.night');
    const evs=[...n.querySelectorAll('.event')].filter(e=>e.checkVisibility()),more=n.querySelector('.link'),R=e=>e.getBoundingClientRect();
    return {shown:evs.length,titles:evs.map(e=>e.querySelector('.title span').textContent),more:more?.checkVisibility()?more.textContent.trim():'',clip:evs.some(e=>R(e).bottom>R(n).bottom+.5)||(more&&more.checkVisibility()&&R(more).bottom>R(n).bottom+.5)};})()`);
  assert.equal(m.shown, 2, `应该露 2 件，实际 ${JSON.stringify(m)}`);
  assert.equal(m.more, '另有 1 件', `数字应跟着变: ${JSON.stringify(m)}`);
  assert.equal(m.clip, false, `不许裁切: ${JSON.stringify(m)}`);
});

test('晚上小卡：和白天块左右对齐、窄格标题占一行时间在下一行、长标题省略号；1/2/3/6 件数量对得上', async () => {
  const SIZES = [[1912, 914], [1440, 900], [1280, 800]];
  const items = [
    ['20:00', '20:20', '带括号的晚事（补充说明）', 'flex'],
    ['20:20', '20:40', '十二个字的晚间小卡标题喔', 'flex'],
    ['20:40', '21:00', '四字晚事', 'flex'],
    ['21:00', '21:20', '第四件晚事', 'flex'],
    ['21:20', '21:40', '第五件晚事', 'flex'],
    ['21:40', '22:00', '第六件晚事', 'flex'],
  ];
  const bad = [];
  // 单独补一组短标题（最容易露出 .nightList 没撑满居中）
  await openWeek({
    0: [['20:30', '22:00', '今晚主卡', 'proj']],
    1: [['09:00', '10:00', '白天对照', 'flex'], ['20:00', '20:30', '晚事一', 'flex'], ['20:30', '21:00', '晚事二', 'flex'], ['21:00', '21:30', '晚事三', 'flex']],
  }, { size: [1912, 914], hour: 21 });
  const shortAlign = await r.ev(`(()=>{const cols=[...document.querySelectorAll('.pg-week .board .column')],col=cols[cols.findIndex(c=>c.classList.contains('today'))+1];
    const dr=col.querySelector('.weekTrack .event').getBoundingClientRect();
    return [...col.querySelectorAll('.night .event')].filter(e=>e.checkVisibility()).map(e=>{const er=e.getBoundingClientRect();return {t:e.querySelector('.title span').textContent,ld:Math.abs(er.left-dr.left),rd:Math.abs(er.right-dr.right),w:er.width,dw:dr.width};});})()`);
  for (const c of shortAlign) if (c.ld > 1 || c.rd > 1) bad.push(`1912×914 短标题「${c.t}」左右没对齐白天块: L差${c.ld.toFixed(1)} R差${c.rd.toFixed(1)} (卡宽${c.w.toFixed(1)}/白${c.dw.toFixed(1)})`);
  for (const size of SIZES) {
    for (const cnt of [1, 2, 3, 6]) {
      await openWeek({
        0: [['20:30', '22:00', '今晚主卡', 'proj']],
        1: [['09:00', '10:00', '白天对照', 'flex'], ...items.slice(0, cnt)],
      }, { size, hour: 21 });
      const m = await r.ev(`(()=>{
        const cols=[...document.querySelectorAll('.pg-week .board .column')],col=cols[cols.findIndex(c=>c.classList.contains('today'))+1];
        const day=col.querySelector('.weekTrack .event'),n=col.querySelector('.night'),dr=day.getBoundingClientRect(),nr=n.getBoundingClientRect();
        const evs=[...n.querySelectorAll('.event')].filter(e=>e.checkVisibility()),more=n.querySelector('.link');
        const cards=evs.map(e=>{
          const er=e.getBoundingClientRect(),t=e.querySelector('.title'),ts=t.querySelector('span'),tm=e.querySelector('.time');
          const tr=t.getBoundingClientRect(),tmr=tm?tm.getBoundingClientRect():null;
          const rg=document.createRange();rg.selectNodeContents(ts);
          const lineTops=new Set([...rg.getClientRects()].filter(x=>x.width>1).map(x=>Math.round(x.top))).size;
          return {
            text:ts.textContent,full:e.item.title,sr:e.querySelector('.sr').textContent,
            leftDiff:Math.abs(er.left-dr.left),rightDiff:Math.abs(er.right-dr.right),
            h:er.height,clip:e.scrollHeight>e.clientHeight+1,
            lineTops,
            titleBottom:tr.bottom,timeTop:tmr?.top??null,
            ov:getComputedStyle(t).textOverflow,
            w:er.width,dw:dr.width,
            noParen:!/[（(]/.test(ts.textContent),
          };
        });
        return {cards,shown:evs.length,more:more?.checkVisibility()?more.textContent.trim():'',moreBottom:more?.checkVisibility()?more.getBoundingClientRect().bottom-nr.bottom:0};
      })()`);
      const tag = `${size.join('×')} ${cnt}件`;
      const left = cnt - m.shown;
      const expectMore = left > 0 ? `另有 ${left} 件` : '';
      if (m.more !== expectMore) bad.push(`${tag} 按钮不对: 实「${m.more}」期「${expectMore}」(shown=${m.shown})`);
      if (cnt >= 2 && m.shown < 2) bad.push(`${tag} 至少应露 2 件，实际 ${m.shown}`);
      if (m.moreBottom > 1) bad.push(`${tag} 另有按钮出底 ${m.moreBottom.toFixed(1)}`);
      for (const c of m.cards) {
        if (c.leftDiff > 1 || c.rightDiff > 1) bad.push(`${tag} 「${c.text}」左右没对齐白天块: L差${c.leftDiff.toFixed(1)} R差${c.rightDiff.toFixed(1)} (卡宽${c.w.toFixed(1)}/白${c.dw.toFixed(1)})`);
        if (c.lineTops > 1) bad.push(`${tag} 「${c.text}」标题折了 ${c.lineTops} 行`);
        if (cnt >= 2 && c.timeTop != null && c.timeTop < c.titleBottom - 1) bad.push(`${tag} 「${c.text}」时间没在标题下一行`);
        if (c.clip) bad.push(`${tag} 「${c.text}」纵向裁字`);
        if (!c.noParen) bad.push(`${tag} 「${c.text}」带了括号`);
        if (!c.sr.includes(c.full)) bad.push(`${tag} 「${c.text}」读屏丢了全名`);
      }
      if (cnt >= 2 && m.cards[1] && m.cards[1].ov !== 'ellipsis') bad.push(`${tag} 长标题没开省略号: ${m.cards[1].ov}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('fitNight 试放时焦点停在「另有 N 件」上不丢：改两次窗口大小仍停在它或那一格最后一件', async () => {
  await openWeek({
    0: [['20:30', '22:00', '今晚主卡', 'proj']],
    1: [['20:00', '20:30', '晚事一', 'flex'], ['20:30', '21:00', '晚事二', 'flex'], ['21:00', '21:30', '晚事三', 'flex']],
  }, { size: [1440, 900], hour: 21 });
  // 用 Tab 走到那一格的「另有 N 件」
  const hit = await r.ev(`(async()=>{const cols=[...document.querySelectorAll('.pg-week .board .column')],n=cols[cols.findIndex(c=>c.classList.contains('today'))+1].querySelector('.night'),more=n.querySelector('.link');
    const prev=[...n.querySelectorAll('.nightList .event')].filter(e=>!e.hidden).at(-1);
    prev.focus(); return !!more?.checkVisibility();})()`);
  assert.equal(hit, true, '先得有「另有 N 件」');
  await r.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  await r.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  const focused = () => r.ev(`(()=>{const cols=[...document.querySelectorAll('.pg-week .board .column')],n=cols[cols.findIndex(c=>c.classList.contains('today'))+1].querySelector('.night'),more=n.querySelector('.link'),evs=[...n.querySelectorAll('.nightList .event')].filter(e=>!e.hidden);
    const a=document.activeElement; return {onMore:a===more,onLast:a===evs.at(-1),tag:a?.tagName,cls:a?.className||'',moreHidden:!!more?.hidden};})()`);
  const f0 = await focused();
  assert.equal(f0.onMore, true, `Tab 后应停在另有按钮: ${JSON.stringify(f0)}`);
  for (const [w, h] of [[1280, 800], [1912, 914]]) {
    await r.cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await r.ev('new Promise(k=>setTimeout(()=>requestAnimationFrame(()=>requestAnimationFrame(k)),120))');
    const f = await focused();
    assert.ok(f.moreHidden ? f.onLast : f.onMore, `${w}×${h} 焦点丢了: ${JSON.stringify(f)}`);
  }
});
