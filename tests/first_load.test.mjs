// 打开一页时网络正好卡住、第一次请求一直不回：30 秒算没读到，再走各页自己的重试，不用手动刷新。数据全是编的。
import test from 'node:test';
import assert from 'node:assert/strict';
import { launchHeadlessBrowser } from '../tools/browser_helper.mjs';
import { asked, ev, gym, net, open, says, setup, stuck, until } from './first_load_fake.mjs';
import { PAGES } from './home_fake.mjs';

setup(launchHeadlessBrowser);

// 页 → 卡住的接口、30 秒后写什么；一分钟后它自己的重试画出来
const RETRY = { '#/week': ['/api/week', '读不到日程'], '#/review': ['/api/review', '读不到复习进度'], '#/learn': ['/api/route', '读不到学习路线'], '#/gym': ['/api/gym/volume', '读不到健身数据'], '#/gym/train': ['/api/gym/next', '读不到今天的训练'] };
for (const [hash, [p, fail]] of Object.entries(RETRY)) test(`${hash}：第一次请求一直不回，30 秒后写读不到，一分钟后自己再读出来`, { timeout: 30_000 }, async () => {
  await open('/' + hash, { [p]: Infinity });
  await stuck();
  await ev('__pass(30000)');
  await until(says(fail), fail);
  net.hang = {};
  await ev('__pass(60000)');
  await until(says(PAGES.find(x => x[0] === hash)[1]), '重试后画出来');
});

// ---------- 健身页画好以后，重读那次卡住 ----------
const titled = t => `document.querySelector('.gy-wo [title=${JSON.stringify(t)}]')!==null`; // 训练卡上看得见的是「J2 背」，计划名在 title 里
const gymDrawn = async () => {
  gym.use('A');
  await open('/#/gym');
  await until(titled('Dos + biceps'), '健身页画出来');
  gym.next.title = '改过的计划'; // 后台已经变了：读到新的就看得出来
};
const failedNow = async () => { await stuck(); await ev('__pass(30000)'); await until("document.getElementById('sync').innerText.includes('读取失败')", '电脑左栏写读取失败'); };
test('健身页：画好以后重读一直不回，旧内容还在，一分钟后自己换成新的', { timeout: 30_000 }, async () => {
  await gymDrawn();
  net.hang = { '/api/gym/volume': Infinity };
  await ev("dispatchEvent(new CustomEvent('live',{detail:'gym'}))"); // 后台推了一声，页面去重读
  await failedNow();
  assert.ok(await ev(titled('Dos + biceps')), '旧内容要留着');
  assert.ok(!await ev(says('读不到健身数据')), '不能整页换成读不到');
  net.hang = {};
  await ev('__pass(60000)');
  await until(titled('改过的计划'), '重试读到就换成新的');
});
test('健身页：换一天练时没读到，不留着原来那天的内容', { timeout: 30_000 }, async () => {
  await gymDrawn();
  try {
    net.hang = { '/api/gym/volume': Infinity };
    await ev("[...document.querySelectorAll('.gy-jd button')].find(b=>b.innerText==='J3').click()");
    await failedNow();
    assert.ok(await ev(says('读不到健身数据')), '写读不到');
    assert.ok(!await ev(titled('Dos + biceps')), '原来那天的内容不能留着，会以为已经换过去了');
    net.hang = {};
    await ev('__pass(60000)');
    await until(titled('改过的计划'), '重试读到就画出来');
  } finally { await ev('localStorage.clear()'); } // 选的那天记在这里，留着会带进后面的测试
});
const gymFailed = async () => { // 画好以后重读失败，留着旧内容；下一次重试读得到
  await gymDrawn();
  net.hang = { '/api/gym/volume': Infinity };
  await ev("dispatchEvent(new CustomEvent('live',{detail:'gym'}))");
  await failedNow();
  net.hang = {};
};
test('健身页：留着旧内容时弹层开着，到点重试不重画；关掉就换成新的', { timeout: 30_000 }, async () => {
  await gymFailed();
  await ev("document.querySelector('.gy-wadd').click()");
  assert.ok(await ev("document.getElementById('scrim').open"), '称重的弹层开着');
  const n = await asked('/api/gym/next');
  await ev('__pass(120000)');
  assert.equal(await asked('/api/gym/next'), n, '弹层开着就去重读了');
  assert.ok(await ev(titled('Dos + biceps')), '弹层后面还是旧内容');
  await ev("import('/ui.js').then(m=>m.closeModal())");
  await until(titled('改过的计划'), '关掉后换成新的');
});
test('健身页：留着旧内容时正在保存，到点重试不重画；存好就换成新的', { timeout: 30_000 }, async () => {
  await gymFailed();
  await ev('__pass(50000)');
  await ev("document.querySelector('.gy-gplus').click()"); // 记一瓶水，存的请求还没回
  assert.equal(await asked('/api/body/water'), 1, '正在存');
  const n = await asked('/api/gym/next');
  await ev('__pass(10000)');
  assert.equal(await asked('/api/gym/next'), n, '正在存就去重读了');
  assert.ok(await ev(titled('Dos + biceps')), '还是旧内容');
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
