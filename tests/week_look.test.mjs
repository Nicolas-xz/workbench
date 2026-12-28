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
