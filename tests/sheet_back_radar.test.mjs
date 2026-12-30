// 对照 sheet_back 的 1、2、4、5、6、7、9。前沿用自己的假服务，手机讲解全屏，没有可点的遮罩。
import test from 'node:test';
import assert from 'node:assert/strict';
import { launchHeadlessBrowser, sleep } from '../tools/browser_helper.mjs';
import { startRadarServer } from './radar_rig.mjs';

let server, browser, init;
const send = (...args) => browser.cdp.send(...args);
const ev = async expression => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
async function until(expr) {
  for (const end = Date.now() + 9000; Date.now() < end; await sleep(30)) {
    if (await ev(expr).catch(() => false)) return;
  }
  assert.fail('等不到 ' + expr + '，停在 ' + await ev('location.hash'));
}
const frames = () => ev('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))');
const dialog = 'dialog.reader[open]', lead = '.pg-radar .lead[data-id]', cross = dialog + ' [data-act=close]';
const visible = s => `document.querySelector('${s}')?.checkVisibility()`;
const list = `location.hash==='#/radar' && !document.querySelector('${dialog}') && ${visible(lead)}`;
const week = "location.hash==='#/week' && document.body.dataset.m==='week' && document.querySelector('#app > *')";
const history = () => send('Page.getNavigationHistory');
const entry = async (delta = 0) => {
  const h = await history();
  return h.entries[h.currentIndex + delta].id;
};
const move = async (delta = -1) => send('Page.navigateToHistoryEntry', { entryId: await entry(delta) });
const navigate = hash => send('Page.navigate', { url: server.base + '/' + hash });
const point = s => ev(`(() => {
  const el = document.querySelector('${s}');
  el.scrollIntoView({block:'nearest'});
  const b = el.getBoundingClientRect();
  if (!el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))) throw Error('点不到 ' + el.tagName);
  return {x:b.x+b.width/2, y:b.y+b.height/2};
})()`);
async function tap(pt, phone) {
  if (phone) {
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] });
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { ...pt, type, button: 'left', clickCount: 1 });
  }
}
async function esc() {
  for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
}
test.before(async () => {
  server = await startRadarServer();
  browser = await launchHeadlessBrowser('reader-back-');
  await send('Page.enable');
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
});
test.after(async () => { try { await browser?.close(); } finally { server?.close(); } });

for (const noNav of [false, true]) for (const phone of [false, true]) {
  const name = `前沿讲解 ${phone ? '390 触屏' : '1440 电脑'}${noNav ? '（9 无 navigation）' : ''}`;
  test(name, { timeout: 120000 }, async t => {
    await send('Page.navigate', { url: 'about:blank' });
    await until("location.href==='about:blank'");
    if (init) await send('Page.removeScriptToEvaluateOnNewDocument', init);
    init = await send('Page.addScriptToEvaluateOnNewDocument', {
      source: noNav ? "Object.defineProperty(window,'navigation',{value:undefined})" : 'void 0',
    });
    await send('Emulation.setDeviceMetricsOverride', { width: phone ? 390 : 1440, height: phone ? 844 : 900, deviceScaleFactor: 1, mobile: phone });
    await send('Emulation.setTouchEmulationEnabled', { enabled: phone });
    await navigate('#/week');
    await until(week);
    assert.equal(await ev('window.navigation === undefined'), noNav);
    const start = async () => {
      await navigate('#/radar');
      await until(list);
      await frames();
    };
    const open = async () => {
      await until(list);
      await frames();
      const id = await ev(`document.querySelector('${lead}').dataset.id`);
      await tap(await point(lead), phone);
      await until(visible(dialog));
      await frames();
      const hash = await ev('location.hash');
      assert.equal(decodeURIComponent(hash), '#/radar/' + id);
      assert.equal(await ev(`document.querySelector('${dialog}').dataset.now`), id);
      return hash;
    };
    const backdrop = { x: 8, y: 8 };
    const outside = async () => {
      assert.equal(await ev("document.elementFromPoint(8,8).matches('dialog.reader')"), true);
      await tap(backdrop, false);
    };
    const left = async () => { await move(); await until(week); };
    const closed = async base => {
      await until(list);
      await frames();
      assert.equal(await entry(), base);
      assert.equal(await ev(`document.activeElement.matches('${lead}')`), true,
        await ev("JSON.stringify([location.hash,document.activeElement.tagName,document.activeElement.className,window.steps])"));
    };
    await t.test('1 后退保留原页、位置、焦点，再退离开', async () => {
      await start();
      const base = await entry();
      await ev("window.rootBefore=document.querySelector('#app > *'); window.yBefore=scrollY");
      await open();
      await move();
      await closed(base);
      assert.equal(await ev("rootBefore===document.querySelector('#app > *') && Math.abs(yBefore-scrollY)<=2"), true);
      await left();
    });
    await t.test('2 各种关法归位，前进重开同一条', async () => {
      for (const close of [async () => tap(await point(cross), phone), esc, ...phone ? [] : [outside], () => ev("document.querySelector('dialog.reader').close()")]) {
        await start();
        const base = await entry(), hash = await open();
        await close();
        await closed(base);
        await move(1);
        await until(visible(dialog));
        assert.equal(await ev('location.hash'), hash);
        await move();
        await closed(base);
        await left();
      }
    });
    await t.test('4 切页再退回原条、列表、上页', async () => {
      await start();
      const hash = await open(), title = await ev("document.querySelector('dialog.reader').ariaLabel");
      assert.ok(title && title !== '前沿的一条');
      await navigate('#/week');
      await until(week);
      assert.equal(await ev(visible(dialog) + ' || false'), false);
      await move();
      await until(visible(dialog));
      assert.equal(await ev('location.hash'), hash);
      assert.equal(await ev("document.querySelector('dialog.reader').ariaLabel"), title);
      await move();
      await until(list);
      await left();
    });
    await t.test('5 松手同时后退十次，手机点叉，电脑点遮罩', async () => {
      await start();
      const base = await entry();
      await ev(`window.rootBefore=document.querySelector('#app > *'); window.steps=[];
        for (const k of ['popstate','hashchange','click','focusin']) {
          window.addEventListener(k,e=>steps.push([k,location.hash,e.target.className]),true);
        }`);
      for (let n = 0; n < 10; n++) {
        await open();
        await ev(`window.addEventListener('${phone ? 'touchend' : 'mouseup'}',()=>history.back(),{capture:true,once:true})`);
        if (phone) await tap(await point(cross), true); else await outside();
        await closed(base);
        assert.equal(await ev("document.querySelector('#app > *')===rootBefore"),true,'途中换了页');
      }
      await left();
    });
    await t.test('6 双叉、双 Esc、两次后退', async () => {
      await start();
      const base = await entry();
      await open();
      const pt = await point(cross);
      await tap(pt, phone); await sleep(50); await tap(pt, phone);
      await closed(base);
      await open();
      await esc(); await sleep(50); await esc();
      await closed(base);
      await open();
      const prev = await entry(-2);
      await move(); await sleep(25);
      await send('Page.navigateToHistoryEntry', { entryId: prev });
      await until(week);
      await frames();
      assert.equal(await entry(), prev);
    });
    await t.test('7 刷新接着读，后退回列表', async () => {
      await start();
      const hash = await open();
      await ev('window.oldPage=true');
      await send('Page.reload');
      await until('!window.oldPage && ' + visible(dialog));
      assert.equal(await ev('location.hash'), hash);
      assert.equal(await ev("document.querySelector('dialog.reader').dataset.now"), decodeURIComponent(hash.slice(8)));
      await move();
      await until(list);
      await left();
    });
  });
}
