// 打开一页时网络正好卡住、第一次请求一直不回：30 秒算没读到，再走各页自己的重试，不用手动刷新。数据全是编的。
import test from 'node:test';
import assert from 'node:assert/strict';
import { launchHeadlessBrowser } from '../tools/browser_helper.mjs';
import { asked, ev, gym, net, open, says, setup, stuck, until } from './first_load_fake.mjs';
import { PAGES } from './home_fake.mjs';

setup(launchHeadlessBrowser);

// 页 → 卡住的接口、30 秒后写什么；一分钟后它自己的重试画出来
const RETRY = { '#/week': ['/api/week', '读不到日程'], '#/review': ['/api/review', '读不到复习进度'], '#/learn': ['/api/route', '读不到学习路线'], '#/gym': ['/api/gym/volume', '没读到，稍后会自己再读'], '#/gym/train': ['/api/gym/next', '今天的训练没读到'] };
for (const [hash, [p, fail]] of Object.entries(RETRY)) test(`${hash}：第一次请求一直不回，30 秒后写读不到，一分钟后自己再读出来`, { timeout: 30_000 }, async () => {
  await open('/' + hash, { [p]: Infinity });
  await stuck();
  await ev('__pass(30000)');
  await until(says(fail), fail);
  net.hang = {};
  await ev(hash === '#/gym' ? NEXT_TRY : '__pass(60000)'); // 健身页从打开就开始数一分钟，别的页从写了没读到再数
  await until(says(PAGES.find(x => x[0] === hash)[1]), '重试后画出来');
});

// ---------- 健身页画好以后，重读那次卡住 ----------
const titled = t => `document.querySelector('.gy-hero h2')?.innerText===${JSON.stringify(t)}`; // 主卡的大字：今天练哪一天
const gymDrawn = async () => {
  gym.use('A');
  await open('/#/gym');
  await until(titled('背'), '健身页画出来');
  gym.next.days[1].name = '改过的计划'; // 后台已经变了：读到新的就看得出来
};
// 后台推一声，页面去重读。页面全读完才开始听，画出主卡那一刻可能还没听上：没去读就再推
const pushed = async () => { const n = await asked('/api/gym/next'); await until(`(dispatchEvent(new CustomEvent('live',{detail:'gym'})),__asks.filter(x=>x[0]==='/api/gym/next').length>${n})`, '推了一声就去重读'); };
const NEXT_TRY = '__pass(30000)'; // 每分钟读一次，断的那次已经等掉 30 秒；一下拨 60 秒会把刚重试的那次也拨到超时
const failedNow = async () => { await stuck(); await ev('__pass(30000)'); await until("document.getElementById('sync').innerText.includes('读取失败')", '电脑左栏写读取失败'); };
test('健身页：画好以后重读一直不回，旧内容还在，一分钟后自己换成新的', { timeout: 30_000 }, async () => {
  await gymDrawn();
  net.hang = { '/api/gym/next': Infinity }; // 主卡只看这一个；别的接口断了不拖住它，gym_page 里另查
  await pushed();
  await failedNow();
  assert.ok(await ev(titled('背')), '旧内容要留着');
  assert.ok(!await ev(says('没读到')), '不能换成没读到');
  net.hang = {};
  await ev(NEXT_TRY);
  await until(titled('改过的计划'), '重试读到就换成新的');
});
test('健身页：有一份一直没读到，后台推来的更新照样去读，到点也照样重读', { timeout: 30_000 }, async () => {
  gym.use('A');
  await open('/#/gym', { '/api/gym/volume': Infinity });
  await until(titled('背'), '健身页画出来');
  await stuck();
  gym.next.days[1].name = '推来的计划';
  await ev("dispatchEvent(new CustomEvent('live',{detail:'gym'}))"); // 只推一声，漏了就没了
  await until(titled('推来的计划'), '推一声就换成新的');
  gym.next.days[1].name = '到点读的计划';
  await ev('__pass(30000)');
  assert.ok(await ev(titled('推来的计划')), '还没到一分钟');
  await ev('__pass(30000)');
  await until(titled('到点读的计划'), '从打开算起一分钟就重读');
});
test('健身页：换一天练时没读到，不留着原来那天的内容', { timeout: 30_000 }, async () => {
  gym.use('A');
  await open('/#/gym', { '/api/gym/volume': 1 }); // 别的有一份还没读完就换：到点照样重读（机器忙时偶尔红的就是这个）
  await until(titled('背'), '健身页画出来');
  try {
    net.hang = { '/api/gym/next': Infinity };
    await ev("[...document.querySelectorAll('.gy-hero button')].find(b=>b.innerText==='换一天').click()");
    await ev("[...document.querySelectorAll('dialog.k-sheet .gy-opt')].find(b=>b.querySelector('b').innerText==='腿').click()");
    await stuck(2); // 换一天那次真的问到了服务器，再拨钟
    await failedNow();
    await until(says('今天的训练没读到'), '写没读到');
    assert.ok(!await ev(titled('背')), '原来那天的内容不能留着，会以为已经换过去了');
    net.hang = {};
    await ev(NEXT_TRY);
    await until(titled('腿'), '重试读到就画出选的那天');
  } finally { await ev('localStorage.clear()'); } // 选的那天记在这里，留着会带进后面的测试
});
const gymFailed = async () => { // 画好以后重读失败，留着旧内容；下一次重试读得到
  await gymDrawn();
  net.hang = { '/api/gym/next': Infinity }; // 主卡只看这一个；别的接口断了不拖住它，gym_page 里另查
  await pushed();
  await failedNow();
  net.hang = {};
};
test('健身页：留着旧内容时弹层开着，到点重试只换后面；弹层不关，填的还在', { timeout: 30_000 }, async () => {
  await gymFailed();
  await ev("[...document.querySelectorAll('.gy-weight button')].find(b=>b.innerText==='称重').click()");
  await ev("document.querySelector('dialog.k-sheet [name=kg]').value='77.7'");
  assert.ok(await ev(titled('背')), '到点以前还是旧内容');
  await ev(NEXT_TRY);
  await until(titled('改过的计划'), '后面换成新的');
  assert.equal(await ev("document.querySelector('dialog.k-sheet[open] [name=kg]')?.value"), '77.7', '弹层还开着，填的还在');
});
test('健身页：留着旧内容时正在保存，到点重试不重画；存好就换成新的', { timeout: 30_000 }, async () => {
  await gymFailed();
  await ev('__pass(20000)'); // 还差 10 秒到点
  await ev("document.querySelector('.gy-water [aria-label=喝一瓶]').click()"); // 记一瓶水，存的请求还没回
  assert.equal(await asked('/api/body/water'), 1, '正在存');
  const n = await asked('/api/gym/next');
  await ev('__pass(10000)');
  assert.equal(await asked('/api/gym/next'), n, '正在存就去重读了');
  assert.ok(await ev(titled('背')), '还是旧内容');
  await ev('__saved()');
  await until(titled('改过的计划'), '存好后换成新的');
});

// ---------- getJson ----------
// 首页的 HTML 可能还没解析完：ui.js 一载入就找 #scrim，先等文档解析完（真页面里脚本是 module，本来就在解析后跑）
const ask = async opt => { await until("location.href!=='about:blank'&&document.readyState!=='loading'", '文档解析完'); return ev(`import('/ui.js').then(({getJson})=>{window.__r='还在等';getJson('/api/stuck'${opt}).then(()=>__r='回了',e=>__r=e.name)})`); };
test('getJson：29 秒还在等，30 秒没回音才按失败处理', { timeout: 30_000 }, async () => {
  await open('/', { '/api/stuck': Infinity });
  await ask('');
  await stuck(); // 先确认真的问到了服务器，再拨钟
  await ev('__pass(29000)');
  assert.equal(await ev('new Promise(r=>setTimeout(()=>r(__r),50))'), '还在等');
  await ev('__pass(1000)');
  await until("__r==='TimeoutError'", '30 秒到了要失败');
});
test('getJson：调用方自己传了 signal 就用它的', { timeout: 30_000 }, async () => {
  await open('/', { '/api/stuck': Infinity });
  await ev('window.__c=new AbortController();0');
  await ask(',{signal:__c.signal}');
  await stuck();
  await ev('__pass(60000)');
  assert.equal(await ev('new Promise(r=>setTimeout(()=>r(__r),50))'), '还在等', '默认的 30 秒不能盖掉它');
  await ev('__c.abort()');
  await until("__r==='AbortError'", '它一停就停');
});
