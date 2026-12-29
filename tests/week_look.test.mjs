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
      if (cnt >= 2 && m.cards[1] && m.cards[1].ov === 'ellipsis') bad.push(`${tag} 长标题不应再开 CSS ellipsis: ${m.cards[1].ov}`);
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

test('窄列 19:00 跨白天底线的「续到」块：标题整词一行、续到放第二行、左右边距一致', async () => {
  const waitStable = () => r.ev(`new Promise(res=>{let last='',since=performance.now();const sig=()=>[...document.querySelectorAll('.pg-week .event.over')].map(e=>e.getBoundingClientRect().height.toFixed(1)+':'+e.innerText).join('|');last=sig();const step=()=>{const n=sig();if(n!==last){last=n;since=performance.now();}if(performance.now()-since>=500)return res();requestAnimationFrame(step);};requestAnimationFrame(step);})`);
  const bad = [];
  for (const size of [[1912, 948], [1440, 900], [1280, 720]]) {
    await openWeek({
      0: [['19:00', '20:30', '自媒体', 'proj']],
      1: [['19:00', '20:30', '自媒体', 'proj']],
    }, { size, hour: 14 });
    await waitStable();
    const info = await r.ev(`(()=>{
      const R=e=>e.getBoundingClientRect();
      return [...document.querySelectorAll('.pg-week .board .event.over')].map(e=>{
        const wide=!!e.closest('.column.wide');
        const txt=e.querySelector('.eventText'),t=e.querySelector('.title'),ts=t.querySelector('span');
        const tm=e.querySelector('.time'),u=e.querySelector('.until');
        const rg=document.createRange();rg.selectNodeContents(ts);
        const lineTops=new Set([...rg.getClientRects()].filter(x=>x.width>1).map(x=>Math.round(x.top))).size;
        const tr=R(txt),er=R(e),ur=u?.checkVisibility()?R(u):null,tir=R(t),tmr=tm?.checkVisibility()?R(tm):null;
        const cs=getComputedStyle(txt),padL=parseFloat(cs.paddingLeft),padR=parseFloat(cs.paddingRight);
        const uMargin=u?parseFloat(getComputedStyle(u).marginRight):0;
        return {
          wide,text:ts.textContent,lineTops,beside:e.classList.contains('beside'),
          untilText:u?.checkVisibility()?u.textContent:'',
          untilBelow:ur?ur.top>=tir.bottom-1:false,
          timeVis:!!tmr,
          timeGap:tmr&&ur?Math.min(Math.abs(ur.top-tmr.bottom),Math.abs(ur.left-tmr.right)):null,
          padL,padR,uMargin,
          uRightGap:ur?(er.right-3)-ur.right:null,
          tLeftGap:tir.left-(er.left+3),
          scrollOver:txt.scrollHeight-e.clientHeight,
          uScrollOver:u?u.scrollWidth-u.clientWidth:0,
        };
      });
    })()`);
    const tag = size.join('×');
    const narrow = info.find(x => !x.wide);
    if (!narrow) { bad.push(`${tag} 没找到窄列 .over 块`); continue; }
    if (narrow.text !== '自媒体') bad.push(`${tag} 窄列标题被改短: ${narrow.text}`);
    if (narrow.lineTops > 1) bad.push(`${tag} 窄列标题折成 ${narrow.lineTops} 行`);
    if (narrow.beside) bad.push(`${tag} 窄列用了 beside 并排`);
    if (!narrow.untilText.startsWith('续到')) bad.push(`${tag} 窄列续到文字不对: 「${narrow.untilText}」`);
    if (!narrow.untilBelow) bad.push(`${tag} 窄列续到不在标题下一行`);
    if (Math.abs(narrow.padL - narrow.padR) > 0.5) bad.push(`${tag} 窄列左右内边距不等: L=${narrow.padL} R=${narrow.padR}`);
    if (narrow.uRightGap != null && narrow.uRightGap < narrow.padL - 0.5) bad.push(`${tag} 窄列续到右边距小于左边距: R=${narrow.uRightGap.toFixed(1)} L=${narrow.padL.toFixed(1)}`);
    if (narrow.uMargin < 0) bad.push(`${tag} 窄列 .until 有负右边距: ${narrow.uMargin}`);
    if (narrow.timeVis && narrow.timeGap != null && narrow.timeGap < 1) bad.push(`${tag} 窄列 time 和 until 贴在一起: gap=${narrow.timeGap.toFixed(1)}`);
    if (narrow.scrollOver > 1) bad.push(`${tag} 窄列纵向溢出: +${narrow.scrollOver.toFixed(1)}`);
  }
  assert.deepEqual(bad, []);
});

test('周计划断句截断与晚上小卡左边距：不淡出、有标点或空格就在断句处收住、无断句才用省略号、晚上小卡对齐白天文字并避开红边', async () => {
  const waitStable = () => r.ev(`new Promise(res=>{let last='',since=performance.now();const sig=()=>[...document.querySelectorAll('.pg-week .event')].map(e=>e.querySelector('.title span')?.textContent||'').join('|');last=sig();const step=()=>{const n=sig();if(n!==last){last=n;since=performance.now();}if(performance.now()-since>=500)return res();requestAnimationFrame(step);};requestAnimationFrame(step);})`);
  const COLON = '周检查：本周复盘与下周计划安排得更细致一点';
  const ENG = 'Prepare Linear Algebra quiz and review notes';
  const NOBRK = '把花盆擦干再摆好放进阳台上层角落位置';
  const SHORT4 = '四字晚事';
  const bad = [];
  for (const size of [[1912, 948], [1440, 900], [1280, 720]]) {
    // weekday = 3 (Wednesday), so offset -2 is Monday (.missed)
    await openWeek({
      '-2': [['09:00', '10:00', '白天对照', 'must'], ['20:00', '20:30', COLON, 'must'], ['20:30', '21:00', NOBRK, 'must']],
      0: [['20:30', '22:00', '今晚主卡', 'proj']],
      3: [['11:05', '11:30', COLON, 'flex'], ['11:30', '11:55', ENG, 'flex'], ['12:00', '12:25', NOBRK, 'flex'], ['20:00', '20:30', COLON, 'flex'], ['20:30', '21:00', ENG, 'flex'], ['21:00', '21:30', SHORT4, 'flex']],
    }, { size, hour: 21 });
    await waitStable();
    const res = await r.ev(`(()=>{
      const R=e=>e.getBoundingClientRect();
      const all=[...document.querySelectorAll('.pg-week .board .column:not(.wide) .event')].filter(e=>e.checkVisibility()).map(e=>{
        const s=e.querySelector('.title span'),t=e.querySelector('.title'),sr=e.querySelector('.sr').textContent;
        const txtLeft=s.getBoundingClientRect().left;
        const evLeft=R(e).left;
        return {
          night:!!e.closest('.night'),
          missed:e.classList.contains('missed'),
          title:e.item.title,
          shown:s.textContent,
          mask:getComputedStyle(s).maskImage,
          ov:getComputedStyle(t).textOverflow,
          sr,
          txtLeft,
          evLeft,
          inPad:txtLeft-evLeft,
          colIdx:[...document.querySelectorAll('.pg-week .board .column')].indexOf(e.closest('.column')),
          isShort:e.item.title==='${SHORT4}',
        };
      });
      const cols=[...document.querySelectorAll('.pg-week .board .column')];
      const monIdx=cols.findIndex(c=>c.classList.contains('today'))-2;
      const monDay=all.find(x=>x.colIdx===monIdx&&!x.night&&x.title==='白天对照');
      const monNight=all.filter(x=>x.colIdx===monIdx&&x.night);
      const satIdx=cols.findIndex(c=>c.classList.contains('today'))+3;
      const satDay=all.filter(x=>x.colIdx===satIdx&&!x.night);
      const satNight=all.filter(x=>x.colIdx===satIdx&&x.night);
      return {all,monDay,monNight,satDay,satNight};
    })()`);
    const tag = size.join('×');
    for (const x of res.all) {
      if (x.mask !== 'none') bad.push(`${tag} 「${x.title}」仍有淡出 mask: ${x.mask}`);
      if (!x.sr.includes(x.title)) bad.push(`${tag} 「${x.title}」读屏丢了全名`);
      if (x.night && x.ov === 'ellipsis') bad.push(`${tag} 晚上小卡「${x.title}」仍用 CSS ellipsis 切半词`);
    }
    if (res.monDay && res.monNight.length) {
      for (const n of res.monNight) {
        if (Math.abs(n.txtLeft - res.monDay.txtLeft) > 1.2) bad.push(`${tag} 周一晚上「${n.title}」文字左沿没对齐白天块: 晚=${n.inPad.toFixed(1)} 白=${res.monDay.inPad.toFixed(1)}`);
        if (n.inPad < 6) bad.push(`${tag} 周一晚上「${n.title}」文字贴红边: ${n.inPad.toFixed(1)}px`);
      }
    }
    for (const n of [...res.satDay, ...res.satNight]) {
      if (n.title === COLON && n.shown !== COLON) {
        if (!n.shown.endsWith('…')) bad.push(`${tag} 冒号标题截断后没加省略号: 「${n.shown}」`);
        if (n.shown !== '周检查…' && !n.shown.startsWith('周检查：本周复盘与下周计划')) bad.push(`${tag} 冒号标题未在断句处收住: 「${n.shown}」`);
      }
      if (n.title === ENG && n.shown !== ENG) {
        if (!n.shown.endsWith('…')) bad.push(`${tag} 英文空格标题截断后没加省略号: 「${n.shown}」`);
        const stem = n.shown.slice(0, -1);
        if (!['Prepare', 'Prepare Linear', 'Prepare Linear Algebra', 'Prepare Linear Algebra quiz', 'Prepare Linear Algebra quiz and', 'Prepare Linear Algebra quiz and review'].includes(stem)) bad.push(`${tag} 英文空格标题断在词中间: 「${n.shown}」`);
      }
      if (n.title === NOBRK && n.shown !== NOBRK) {
        if (!n.shown.endsWith('…')) bad.push(`${tag} 无断句处标题没用省略号: 「${n.shown}」`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

test('周计划「下一件」主卡：左右边距对齐同列别的块（约 12px），三行字之间留空且不裁字', async () => {
  const waitStable = () => r.ev(`new Promise(res=>{let last='',since=performance.now();const sig=()=>{const e=document.querySelector('.pg-week .event.live');return e?e.getBoundingClientRect().height.toFixed(1)+':'+e.className:'';};last=sig();const step=()=>{const n=sig();if(n!==last){last=n;since=performance.now();}if(performance.now()-since>=500)return res();requestAnimationFrame(step);};requestAnimationFrame(step);})`);
  const bad = [];
  for (const size of [[1912, 948], [1440, 900], [1280, 720]]) {
    await openWeek({
      0: [['10:00', '11:00', '同列对照', 'flex'], ['15:00', '16:15', '下一件主卡标题', 'proj']],
    }, { size, hour: 14 });
    await waitStable();
    const m = await r.ev(`(()=>{
      const R=e=>e.getBoundingClientRect();
      const live=document.querySelector('.pg-week .board .wide .event.live');
      const ref=document.querySelector('.pg-week .board .wide .event:not(.live)');
      if(!live||!ref)return null;
      const ls=live.querySelector('.solid'),lt=live.querySelector('.eventText'),lcs=getComputedStyle(lt);
      const lPadL=R(lt).left+parseFloat(lcs.paddingLeft)-R(ls).left;
      const lPadR=R(ls).right-(R(lt).right-parseFloat(lcs.paddingRight));
      const rPadL=parseFloat(getComputedStyle(ref.querySelector('.eventText')).paddingLeft);
      const h=live.querySelector('.liveHead'),ti=live.querySelector('.title'),rem=live.querySelector('.remaining');
      const g1=h?.checkVisibility()&&ti?.checkVisibility()?R(ti).top-R(h).bottom:null;
      const g2=ti?.checkVisibility()&&rem?.checkVisibility()?R(rem).top-R(ti).bottom:null;
      return {
        cls:live.className,
        room:live.clientHeight,
        refTight:ref.classList.contains('tight'),
        lPadL,lPadR,rPadL,
        g1,g2,
        headVis:!!h?.checkVisibility(),
        remVis:!!rem?.checkVisibility(),
        clip:lt.scrollHeight>live.clientHeight+1,
      };
    })()`);
    const tag = size.join('×');
    if (!m) { bad.push(`${tag} 没找到主卡或对照块`); continue; }
    if (m.lPadL < 11.5 || m.lPadR < 11.5) bad.push(`${tag} 下一件左右边距不足 12px: L=${m.lPadL.toFixed(1)} R=${m.lPadR.toFixed(1)} (同列=${m.rPadL})`);
    if (!m.refTight && (Math.abs(m.lPadL - m.rPadL) > 1.5 || Math.abs(m.lPadR - m.rPadL) > 1.5)) bad.push(`${tag} 下一件边距未对齐同列: L=${m.lPadL.toFixed(1)} R=${m.lPadR.toFixed(1)} 同列=${m.rPadL}`);
    if (m.room >= 46 && !m.headVis) bad.push(`${tag} 下一件第一行（下一件/起止时间）不见了 (room=${m.room})`);
    if (m.room >= 34 && !m.remVis) bad.push(`${tag} 下一件第三行（倒计时）不见了 (room=${m.room})`);
    if (m.headVis && m.g1 < 1.5) bad.push(`${tag} 下一件第一行和第二行间距太紧: ${m.g1.toFixed(1)}`);
    if (m.remVis && m.g2 < 1.5) bad.push(`${tag} 下一件第二行和第三行间距太紧: ${m.g2.toFixed(1)}`);
    if (m.clip) bad.push(`${tag} 下一件纵向裁字`);
  }
  assert.deepEqual(bad, []);
});

test('下一件主卡矮档（1912×948 60分、1280×720 90分、1440×900 60分）：三行都在不退成 bare，左右 12px 保留', async () => {
  const waitStable = () => r.ev(`new Promise(res=>{let last='',since=performance.now();const sig=()=>{const e=document.querySelector('.pg-week .event.live');return e?e.getBoundingClientRect().height.toFixed(1)+':'+e.className:'';};last=sig();const step=()=>{const n=sig();if(n!==last){last=n;since=performance.now();}if(performance.now()-since>=500)return res();requestAnimationFrame(step);};requestAnimationFrame(step);})`);
  const bad = [];
  for (const [size, start, end] of [
    [[1912, 948], '15:00', '16:00'],
    [[1280, 720], '15:00', '16:30'],
    [[1440, 900], '15:00', '16:00'],
  ]) {
    await openWeek({ 0: [[start, end, '整理资料', 'proj']] }, { size, hour: 14 });
    await waitStable();
    const m = await r.ev(`(()=>{
      const R=e=>e.getBoundingClientRect(),live=document.querySelector('.pg-week .board .wide .event.live');
      const ls=live.querySelector('.solid'),lt=live.querySelector('.eventText'),lcs=getComputedStyle(lt);
      return {
        room:live.clientHeight,
        bare:live.classList.contains('bare'),
        headVis:!!live.querySelector('.liveHead')?.checkVisibility(),
        headTxt:live.querySelector('.liveHead')?.innerText.replace(/\\s+/g,' ').trim()||'',
        titleVis:!!live.querySelector('.title span')?.checkVisibility(),
        titleTxt:live.querySelector('.title span')?.textContent||'',
        remVis:!!live.querySelector('.remaining')?.checkVisibility(),
        remTxt:live.querySelector('.remaining')?.innerText.replace(/\\s+/g,' ').trim()||'',
        padL:R(lt).left+parseFloat(lcs.paddingLeft)-R(ls).left,
        padR:R(ls).right-(R(lt).right-parseFloat(lcs.paddingRight)),
        clip:lt.scrollHeight>live.clientHeight+1,
      };
    })()`);
    const tag = `${size.join('×')} ${start}-${end}`;
    if (m.bare) bad.push(`${tag} 被收成 bare`);
    if (m.room >= 46 && (!m.headVis || !m.headTxt.includes('下一件'))) bad.push(`${tag} 少了「下一件」头行 (room=${m.room}): vis=${m.headVis} txt=「${m.headTxt}」`);
    if (!m.titleVis || m.titleTxt !== '整理资料') bad.push(`${tag} 标题不对: 「${m.titleTxt}」`);
    if (!m.remVis || !m.remTxt) bad.push(`${tag} 少了倒计时行`);
    if (m.padL < 11.5 || m.padR < 11.5) bad.push(`${tag} 左右边距不足 12px: L=${m.padL.toFixed(1)} R=${m.padR.toFixed(1)}`);
    if (m.clip) bad.push(`${tag} 纵向裁字`);
  }
  assert.deepEqual(bad, []);
});

test('断句不拆小数/版本/时间/A/B/2-3；丢字一律加…；开头标点、表情和全英文都对', async () => {
  const waitStable = () => r.ev(`new Promise(res=>{let last='',since=performance.now();const sig=()=>[...document.querySelectorAll('.pg-week .event .title span')].map(s=>s.textContent).join('|');last=sig();const step=()=>{const n=sig();if(n!==last){last=n;since=performance.now();}if(performance.now()-since>=500)return res();requestAnimationFrame(step);};requestAnimationFrame(step);})`);
  const CASES = [
    ['1.5', '配制浓度为1.5的示例溶液', /1\.5|^配制浓度为?…$|^配制…$|^配制浓…$/],
    ['3.12.2', '备份 3.12.2 版本安装包', /3\.12\.2|^备份…$/],
    ['14:30', '检查 14:30 的会议安排', /14:30|^检查…$/],
    ['A/B', 'Prepare A/B test 2-3 now', /A\/B|^Prepare…$/],
    ['2-3', '做第 2-3 章习题整理计划', /2-3|^做第…$/],
    ['指令冒号', '今天发货：取消，改为明天', /…$/],
    ['开头标点', '，开头就是标点的一段长标题测试内容', /^，.*…$/],
    ['表情ZWJ', '👨‍👩‍👧‍👦家庭聚餐安排与采购清单整理', /…$/],
    ['全英文', 'Antidisestablishmentarianism long english words', /…$/],
  ];
  const bad = [];
  for (const [size, idx] of [[[1912, 948], 0], [[1440, 900], 0], [[1280, 720], 0]]) {
    const dayRows = CASES.map(([, title], i) => {
      const m = 8 * 60 + i * 35;
      const hm = x => `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
      return [hm(m), hm(m + 25), title, 'flex'];
    });
    await openWeek({ 1: dayRows }, { size, hour: 14 });
    await waitStable();
    const got = await r.ev(`[...document.querySelectorAll('.pg-week .board .column:not(.wide) .weekTrack .event')].map(e=>({title:e.item.title,shown:e.querySelector('.title span').textContent}))`);
    const map = Object.fromEntries(got.map(x => [x.title, x.shown]));
    for (const [label, full, re] of CASES) {
      const shown = map[full];
      const tag = `${size.join('×')} ${label}`;
      if (!shown) { bad.push(`${tag} 没显示出来`); continue; }
      if (shown === full) continue; // 没截短就照常全显
      if (!shown.endsWith('…')) bad.push(`${tag} 丢了字却没加「…」: 「${shown}」`);
      if (['1.5', '3.12.2', '14:30', 'A/B', '2-3'].includes(label) && !re.test(shown)) {
        bad.push(`${tag} 把「${label}」拆坏了: 「${shown}」`);
      }
      if (label === '指令冒号' && shown === '今天发货') bad.push(`${tag} 丢了「…」导致意思相反`);
      if (label === '开头标点' && !shown.startsWith('，')) bad.push(`${tag} 丢了开头标点: 「${shown}」`);
      if (label === '表情ZWJ') {
        const hasHalf = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(shown);
        if (hasHalf) bad.push(`${tag} 拆出了半个表情`);
        if (shown.startsWith('👨') && !shown.startsWith('👨‍👩‍👧‍👦')) bad.push(`${tag} 拆坏了 ZWJ 组合表情: 「${shown}」`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

test('白天 1280 宽窄列一晚两件：标题永远不藏、至少露两个字，过期避开红边 6px', async () => {
  const waitStable = () => r.ev(`new Promise(res=>{let last='',since=performance.now();const sig=()=>[...document.querySelectorAll('.pg-week .night .event')].map(e=>e.querySelector('.title')?.hidden+':'+e.innerText).join('|');last=sig();const step=()=>{const n=sig();if(n!==last){last=n;since=performance.now();}if(performance.now()-since>=500)return res();requestAnimationFrame(step);};requestAnimationFrame(step);})`);
  const bad = [];
  for (const size of [[1280, 720], [1280, 800]]) {
    for (const first of ['买花', '取快递', '周检查：分组汇报与准备问答']) {
      await openWeek({
        '-2': [['20:00', '20:30', first, 'must'], ['20:30', '21:00', '收拾桌面', 'must']],
        0: [['15:00', '16:00', '今天任务', 'proj']],
        2: [['20:00', '20:30', first, 'flex'], ['20:30', '21:00', '收拾桌面', 'flex']],
      }, { size, hour: 14 });
      await waitStable();
      const rows = await r.ev(`(()=>{
        const R=e=>e.getBoundingClientRect();
        const cols=[...document.querySelectorAll('.pg-week .board .column')];
        const todayIdx=cols.findIndex(c=>c.classList.contains('today'));
        return [['周一',todayIdx-2],['周五',todayIdx+2]].map(([label,idx])=>{
          const n=cols[idx].querySelector('.night'),e=[...n.querySelectorAll('.event')].filter(x=>x.checkVisibility())[0];
          const t=e.querySelector('.title'),s=t.querySelector('span'),tm=e.querySelector('.time'),sr=e.querySelector('.sr').textContent;
          const tr=R(t),er=R(e),srR=R(s),tmr=tm?.checkVisibility()?R(tm):null;
          return {label,missed:e.classList.contains('missed'),tHidden:t.hidden,tW:tr.width,text:s.textContent,inPad:srR.left-er.left,clipR:srR.right-er.right,clipB:(tmr?tmr.bottom:tr.bottom)-er.bottom,sr,more:n.querySelector('.link')?.checkVisibility()?n.querySelector('.link').textContent.trim():''};
        });
      })()`);
      for (const row of rows) {
        const tag = `${size.join('×')} ${row.label} 「${first}」`;
        if (row.tHidden || row.tW <= 0) bad.push(`${tag} 标题被藏了: hidden=${row.tHidden} w=${row.tW}`);
        if ([...row.text.replace(/…$/, '')].length < 2) bad.push(`${tag} 标题少于两字: 「${row.text}」`);
        if (row.missed && row.inPad < 6) bad.push(`${tag} 过期卡文字贴红边: ${row.inPad.toFixed(1)}px`);
        if (row.clipR > 1.5 || row.clipB > 1.5) bad.push(`${tag} 出框: R=${row.clipR.toFixed(1)} B=${row.clipB.toFixed(1)}`);
        if (!row.sr.includes(first)) bad.push(`${tag} 读屏丢了全名`);
        if (row.more !== '另有 1 件') bad.push(`${tag} 另有按钮不对: 「${row.more}」`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

// 截短的字合不合规矩：要么是全名，要么「至少两个字 + …」，而且不停在带数字的段或 A/B 这种段中间。规矩在这里另写一遍，不用页面里那份
const UNITS = /[A-Za-z0-9]*\d[A-Za-z0-9]*(?:[.,:\-/][A-Za-z0-9]+)*|[A-Za-z0-9]+(?:[.,:\-/][A-Za-z0-9]+)+/g;
const graphemes = s => [...new Intl.Segmenter('zh', { granularity: 'grapheme' }).segment(s)];
const inUnit = (full, at) => [...full.matchAll(UNITS)].some(m => at > m.index && at < m.index + m[0].length);
function wrongCut(full, shown) {
  if (shown === full) return '';
  if (!shown.endsWith('…')) return '丢了字没加「…」';
  const head = shown.slice(0, -1);
  if (!full.startsWith(head)) return '不是原标题的开头';
  if (head === full) return '没丢字却加了「…」';
  if (graphemes(head).length < 2) return '不到两个字';
  if (inUnit(full, head.length)) return '停在数字或连着的字母中间';
  return graphemes(full).some(x => x.index === head.length) ? '' : '拆了表情';
}

test('窄列晚上小卡：放得下全名就露全名（和时间上下两行），放不下才收短；数字、版本号、A/B 不拆', async () => {
  const TITLES = ['取快递', '周检查：分组汇报与准备问答', '14:30开会', 'A/B测试', '3.12.2版本号', '1.5升果汁'];
  const bad = [];
  let narrow = 0;
  for (const size of [[1280, 720], [1440, 900]]) for (const turn of [0, 1, 2]) {
    const night = k => [['20:00', '20:30', TITLES[(k + turn * 2) % 6], 'flex'], ['20:30', '21:00', '收拾桌面', 'flex']];
    // -1 是过期的周二，2、3、4 是周五六日
    await openWeek({ '-1': night(2), 0: [['15:00', '16:00', '今天任务', 'proj']], 2: night(0), 3: night(1), 4: night(3) }, { size, hour: 14 });
    const cards = await r.ev(`(()=>{const pen=document.createElement('canvas').getContext('2d');
      return [...document.querySelectorAll('.pg-week .board .column:not(.wide) .nightList .event')].filter(e=>e.checkVisibility()).map(e=>{
        const R=x=>x.getBoundingClientRect(),t=e.querySelector('.title'),s=t.querySelector('span'),tm=e.querySelector('.time'),rg=document.createRange();rg.selectNodeContents(s);
        const cs=getComputedStyle(s);pen.font=cs.fontWeight+' '+cs.fontSize+' '+cs.fontFamily;
        const b=R(e),q=R(rg),tq=tm.checkVisibility()?R(tm):null;
        return {full:e.item.short,shown:s.textContent,missed:e.classList.contains('missed'),hidden:t.hidden||q.width<2,wide:pen.measureText(e.item.short).width,room:e.clientWidth,tall:e.clientHeight,
          time:!!tq,below:!!tq&&tq.top>=q.bottom-2,out:Math.max(q.right-R(t).right,q.right-b.right,q.bottom-b.bottom,b.top-q.top,tq?tq.right-b.right:0,tq?tq.bottom-b.bottom:0)};
      })})()`);
    assert.equal(cards.length, 4, `${size.join('×')} 该有四张小卡`);
    for (const c of cards) {
      const tag = `${size.join('×')} ${c.missed ? '过期' : '周末'}「${c.full}」→「${c.shown}」`, why = wrongCut(c.full, c.shown);
      if (c.hidden) bad.push(`${tag} 标题看不见`);
      if (why) bad.push(`${tag} ${why}`);
      if (c.out > 1.5) bad.push(`${tag} 出框 ${c.out.toFixed(1)}`);
      // 上下排时标题独占一行：左右内边距过期 6+4，其余 3+3
      if (c.shown !== c.full && c.tall >= 28 && c.wide + (c.missed ? 10 : 6) <= c.room) bad.push(`${tag} 上下排放得下全名（字宽 ${c.wide.toFixed(1)}，格宽 ${c.room}）`);
      if (c.shown === c.full && !c.time) bad.push(`${tag} 时间没了`);
      if (c.full === '取快递' && size[0] === 1280) { narrow++; if (c.shown !== c.full || !c.below) bad.push(`${tag} 该和时间上下两行都在`); }
    }
  }
  assert.ok(narrow > 0, '没量到「取快递」');
  assert.deepEqual(bad, []);
});

test('白天窄块：贴着汉字的时间和长编号不从中间断', async () => {
  const bad = [];
  for (const [size, start, end, title] of [[[1440, 900], '13:05', '13:30', '检查时间14:30修改安排'], [[1912, 948], '10:05', '10:30', '核对编号123456789012数据表']]) {
    await openWeek({ 1: [[start, end, title, 'flex']] }, { size, hour: 14 });
    const shown = await r.ev(`document.querySelector('.pg-week .board .column:not(.wide) .weekTrack .event .title:not([hidden]) span')?.textContent||''`);
    const why = wrongCut(title, shown);
    if (why) bad.push(`${size.join('×')}「${title}」→「${shown}」${why}`);
  }
  assert.deepEqual(bad, []);
});

test('收字函数随机检查：500 个混排标题 × 10 种宽度，丢字必有「…」、不拆数字段、不拆表情', async () => {
  let seed = 3751;
  const rnd = n => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) % n; };
  const POOL = [[...'检查备份安排会议资料整理买花取快递升果汁版本号'], ['Prepare', 'quiz', 'A/B', 'review', 'TP', 'x', 'and/or'], ['1.5', '3.12.2', '14:30', '2-3', '123456789012', '7', '1,000', '2026/12/29', 'v2', '9A'],
    ['，', '。', '：', '、', ',', '.', ':', '-', '/', ' ', ' ', '！', '·', '—'], ['👨‍👩‍👧‍👦', '👍🏽', '🎉', '🇫🇷', '1️⃣', '❤️']];
  const titles = Array.from({ length: 500 }, () => { let s = ''; for (let k = 3 + rnd(14); k--;) { const p = POOL[[0, 0, 0, 1, 2, 2, 3, 3, 4][rnd(9)]]; s += p[rnd(p.length)]; } return s.trim(); });
  await openWeek({}, { size: [1280, 720], hour: 14 });
  const got = await r.ev(`(async()=>{const {trim}=await import('/pages/week.js'),pen=document.createElement('canvas').getContext('2d'),name={};
    pen.font='12px '+getComputedStyle(document.querySelector('.pg-week')).fontFamily;
    const w=s=>pen.measureText(s).width;
    return ${JSON.stringify(titles)}.flatMap(t=>[20,24,28,32,40,52,68,88,120,180].map(max=>{
      const ok=()=>w(name.textContent)<=max,done=trim(name,t,ok),s=name.textContent;
      if(done)return [t,max,true,s,ok()];
      const last=trim(name,t,ok,1);
      return [t,max,false,s,ok(),last,name.textContent];
    }))})()`);
  assert.equal(got.length, 5000);
  const bad = [], say = (why, x) => bad.push(`${why}：${JSON.stringify(x)}`);
  let cut = 0, split = 0;
  for (const x of got) {
    const [t, , done, s, fits, last, z] = x;
    if (done) {
      const why = wrongCut(t, s);
      if (s !== t) cut++;
      if (why) say(why, x);
      if (!fits) say('说放下了其实没有', x);
    } else if (last) { // 最后一步：可以拆段，但一定带「…」，表情照样不拆
      const head = z.slice(0, -1);
      if (!z.endsWith('…') || !head || !t.startsWith(head)) say('最后一步没带「…」', x);
      else if (!graphemes(t).some(g => g.index === head.length)) say('最后一步拆了表情', x);
      else if (inUnit(t, head.length)) { split++; if ([...t.matchAll(UNITS)][0].index > 0) say('第一段放得下还拆了后面的段', x); }
    }
  }
  assert.ok(cut > 1500 && split > 0, `样本不够：收短 ${cut}，拆段 ${split}`);
  assert.deepEqual([bad.length, bad.slice(0, 10)], [0, []]);
});

test('窄列跨底线块标题优先：都放得下就两样都写；真放不下省掉「到」时，悬停、读屏、详情都有完整起止时间', async () => {
  const titles = ['自媒体', '1.5升果汁', '3.12.2版本号', 'Prepare Linear Algebra quiz', '👨‍👩‍👧‍👦聚餐采购'], bad = [];
  let dropped = 0, both = 0;
  for (const size of [[1912, 948], [1440, 900], [1280, 720]]) {
    await openWeek(Object.fromEntries(titles.map((t, i) => [i < 2 ? i - 2 : i - 1, [['19:30', '20:30', t, 'flex']]])), { size, hour: 14 });
    // 每种排法再试一遍：标题照现在这样，「到」要是其实放得下就不该省
    const see = await r.ev(`[...document.querySelectorAll('.pg-week .board .column:not(.wide) .event.over')].map((e,i)=>{
      e.dataset.probe=i;const u=e.querySelector('.until'),x=e.querySelector('.eventText'),n=e.querySelector('.title'),o={i,full:e.item.title,shown:n.textContent,off:u.hidden,sr:e.querySelector('.sr').textContent};
      if(u.hidden){const c=e.cloneNode(true);e.after(c);const v=c.querySelector('.until'),y=c.querySelector('.eventText'),m=c.querySelector('.title');c.querySelector('.time').hidden=true;v.hidden=false;
        o.could=[false,true].some(b=>{c.classList.toggle('beside',b);v.textContent='到 '+u.textContent.slice(-5);return y.scrollHeight<=c.clientHeight&&y.scrollWidth<=y.clientWidth&&v.scrollWidth<=v.clientWidth&&m.scrollWidth<=m.clientWidth+1});c.remove()}
      return o})`);
    for (const x of see) {
      const tag = `${size.join('×')}「${x.full}」露「${x.shown}」`;
      if (!x.off) { both++; continue; }
      dropped++;
      if (x.could) bad.push(`${tag} 「到」其实放得下`);
      if (!/19:30\D+20:30/.test(x.sr)) bad.push(`${tag} 读屏没有起止时间：${x.sr}`);
      const node = `document.querySelector('.pg-week .event[data-probe="${x.i}"]')`;
      await r.ev(`${node}.dispatchEvent(new PointerEvent('pointerenter',{pointerType:'mouse'}))`);
      await r.until("document.querySelector('.k-tip.open')", '悬停提示');
      const tip = await r.ev("document.querySelector('.k-tip').innerText");
      if (!/19:30\D+20:30/.test(tip) || !tip.includes(x.full)) bad.push(`${tag} 悬停不全：${tip}`);
      await r.ev(`${node}.dispatchEvent(new PointerEvent('pointerleave',{pointerType:'mouse'}));${node}.click()`);
      await r.until("document.querySelector('dialog.pg-week')", '打开详情');
      const detail = await r.ev("document.querySelector('dialog.pg-week').innerText");
      if (!/19:30\D+20:30/.test(detail)) bad.push(`${tag} 详情没有起止时间`);
      await r.ev("document.querySelector('dialog.pg-week').close()");
      await r.until("!document.querySelector('dialog.pg-week[open]')", '关上详情');
    }
  }
  assert.deepEqual(bad, []);
  assert.ok(dropped > 0 && both > 0, `两种都要有：省掉 ${dropped}，都写 ${both}`);
});
