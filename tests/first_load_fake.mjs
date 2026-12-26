// 不是测试：「第一次请求卡住」那几条测试共用的假服务器、手拨的钟和看页面的几个小函数。数据全是编的。
// 页面里的超时和每 N 秒一次的定时器都走手拨的钟（__pass 往前拨），不真等，也不看机器快慢。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAllowedFontOrigins, installReadOnlyFetchGuard, sleep } from '../tools/browser_helper.mjs';
import { start as startGym } from './gym_coach_fake.mjs';
import { pagesApi, shell } from './home_fake.mjs';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const CLOCK = `(()=>{
  const q=new Set(),SI=window.setInterval,CI=window.clearInterval;window.__t=0;
  const add=(f,ms,again)=>{const x={at:__t+ms,f,ms,again};q.add(x);return x};
  AbortSignal.timeout=ms=>{const c=new AbortController();add(()=>c.abort(new DOMException('到时间了','TimeoutError')),ms);return c.signal};
  window.setInterval=(f,ms,...a)=>ms<1000?SI(f,ms,...a):add(()=>f(...a),ms,true);
  window.clearInterval=x=>typeof x==='object'?q.delete(x):CI(x);
  const F=window.fetch;window.__asks=[]; // 页面每发一次请求就当场记一笔：[路径, cache]；存东西的请求不出去，等 __saved() 才回
  window.fetch=(u,o)=>{__asks.push([new URL(u,location).pathname,o?.cache]);return o?.method&&o.method!=='GET'?new Promise(r=>{window.__saved=()=>r(new Response('{}'))}):F(u,o)};
  window.__pass=ms=>{const end=__t+ms;for(let x;x=[...q].filter(x=>x.at<=end).sort((a,b)=>a.at-b.at)[0];){__t=x.at;x.again?x.at+=x.ms:q.delete(x);x.f()}__t=end};
})()`;

let base, br;
export let gym;
export const net = { hang: {} }, held = []; // net.hang：路径 → 还要卡住几次；held：卡住没回的
export const api = pagesApi();
const server = http.createServer(async (q, r) => {
  const p = new URL(q.url, 'http://x').pathname, f = path.join(WEB, p === '/' ? 'index.html' : p);
  if (p === '/api/events') return r.writeHead(200, { 'Content-Type': 'text/event-stream' }).write('retry: 60000\n\n');
  if (net.hang[p] > 0) { net.hang[p]--; return held.push(r); } // 一直不回
  if (p === '/api/body' || p.startsWith('/api/gym/')) { const x = await fetch(gym.base + q.url); return r.writeHead(x.status, { 'Content-Type': 'application/json' }).end(await x.text()); }
  if (p in api) return r.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(api[p]));
  if (p.startsWith('/api/') || !fs.existsSync(f)) return r.writeHead(404).end();
  r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }).end(p === '/' ? shell(fs.readFileSync(f, 'utf8')) : fs.readFileSync(f));
});
export const ev = async e => {
  const r = await br.cdp.send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
export const until = async (e, what, ms = 6000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (await ev(e).catch(() => false)) return; assert.fail(`等不到：${what}`); };
export const says = t => `document.getElementById('app').innerText.includes(${JSON.stringify(t)})`;
export const open = async (at, stuck = {}) => {
  held.splice(0).forEach(r => r.destroy());
  net.hang = stuck;
  await br.cdp.send('Page.navigate', { url: 'about:blank' });
  await until("location.href==='about:blank'", '空白页');
  await br.cdp.send('Page.navigate', { url: base + at });
};
export const stuck = async (n = 1) => { for (const end = Date.now() + 6000; held.length < n && Date.now() < end;) await sleep(25); assert.ok(held.length >= n, '页面没来要数据'); };
export const asked = p => ev(`__asks.filter(x=>x[0]===${JSON.stringify(p)}).length`);

// 浏览器由测试文件自己开了传进来：check.py 看测试文件里有没有用到 browser_helper，用了的才一个一个跑
export const setup = launch => {
  test.before(async () => {
    gym = await startGym();
    gym.use('A');
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}`;
    br = await launch('first-load-');
    await installReadOnlyFetchGuard(br.cdp, { expectedOrigin: base, allowedFontOrigins: getAllowedFontOrigins(), onBlocked() {} });
    await br.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: CLOCK });
    await br.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  }, { timeout: 60_000 });
  test.after(async () => { server.close(); server.closeAllConnections(); gym?.close(); await br?.close(); }, { timeout: 15_000 });
};
