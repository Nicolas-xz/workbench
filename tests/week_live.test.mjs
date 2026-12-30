// 周计划页：数全是编的。一个浏览器跑到底，每条开头各自重开一次页面
import test from 'node:test';
import assert from 'node:assert/strict';
import {rig} from './home_rig.mjs';

const plus=(day,n)=>new Date(Date.parse(day)+n*864e5).toISOString().slice(0,10);
const LONG='把阳台上的花草挨个浇一遍再顺手记下每一盆这周长了几片新叶子和要不要换个大点的花盆';
const SIZES=[[1440,900],[1280,720],[1024,768],[390,844],[375,667]];
const PC=SIZES[0],PHONE=SIZES[3];

test('周计划接真数据',async t=>{
 const r=await rig('week-live');
 t.after(()=>r.close());
 const {ev,until,cdp}=r;
 let today,days,log,lost,far; // far：周计划读不到、日程文件里却有的日子

 // 像后端那样真的改日程和完成记录；找不到那一行就记进 lost，最后必须是空的
 const post=r.posts.push.bind(r.posts);
 r.posts.push=entry=>{
   const [path,b]=entry;
   if(path==='/api/schedule/edit'){
     const day=days.find(d=>d.date===b.day),i=day?.rows.findIndex(x=>x[0]===b.start&&x[2]===b.title);
     const key=t=>t.trim().replace(/\s+/g,' '),chosen=r.api['/api/week'].categories??={};
     if(b.cat)chosen[key(b.new_title||b.title)]=b.cat;
     else if(b.op==='update'&&i>=0&&day.rows[i][3]!=='class'&&b.kind!=='class'&&Object.hasOwn(chosen,key(b.title)))
       chosen[key(b.new_title)]??=chosen[key(b.title)];
     if(b.op==='add')day.rows.push([b.start,b.end,b.title,b.kind]);
     else if(!(i>=0))lost.push(b);
     else if(b.op==='delete')day.rows.splice(i,1);
     else if(b.op==='update'){day.rows[i][2]=b.new_title;day.rows[i][3]=b.kind}
     else{const [row]=day.rows.splice(i,1);days.find(d=>d.date===b.to_day).rows.push([b.to_start,b.to_end,row[2],row[3]])}
   }
   if(path==='/api/log/done'){
     // 和 src/workbench/log.py 的 put_done、undo_done 一样，一步做完；旧位置上如今放着安排的、日程里没有那天的都不动
     const at=k=>log.find(x=>x.day===k.day&&x.start===k.start&&x.title===k.title);
     const dayOf=k=>[...days,...far].find(d=>d.date===k.day&&d.source),left=k=>dayOf(k)&&!dayOf(k).rows.some(x=>x[0]===k.start&&x[2]===k.title);
     const old=(b.olds||[]).filter(left).map(at).filter(x=>x&&x!==at(b)),there=at(b);
     if(!b.done&&b.carry){ // 页面接着撤的：主位置也一样查，说不准的留着，回一句还有没动的
       log=log.filter(x=>!old.includes(x)&&!(x===there&&left(b)));
       r.reply={ok:true,wait:[b,...b.olds].some(k=>!dayOf(k)&&at(k))};
     }
     else if(!b.done)log=log.filter(x=>x!==there&&!old.includes(x));
     else if(old.length||!b.carry){
       const note=(b.carry?[...old.map(x=>x.note),there?.note]:[there?.note,b.note]).filter(Boolean).reduce((a,n)=>a.includes(n)?a:n.includes(a)?n:a+'；'+n,'')||(b.carry?null:b.note);
       log=[...log.filter(x=>x!==there&&!old.includes(x)),{kind:'done',day:b.day,start:b.start,title:b.title,note}];
     }
   }
   r.after?.(entry);
   return post(entry);
 };
 // 周三，13 天；rows 写「离今天几天」→ 当天的行
 function plan(rows={},done=[],weekday=3){
   r.reset();r.weekday(weekday);r.after=null;
   today=plus(r.api['/api/week'].days[0].date,weekday-1);
   days=Array.from({length:13},(_,i)=>({date:plus(today,i-6),source:'plan',rows:structuredClone(rows[i-6]||[])}));
   log=done.map(([n,start,title,note])=>({kind:'done',day:plus(today,n),start,title,note}));
   lost=[];far=[];r.reply=null;
   r.hook=(p,b)=>{const o=p==='/api/log/done'&&b&&r.reply;r.reply=null;return o&&[200,o]};
   r.api['/api/week']={days};
   Object.defineProperty(r.api,'/api/log',{get:()=>log,set(){},enumerable:true,configurable:true});
 }
 const go=(size=PC,opts={})=>r.open(size,{hash:'#/week',...opts});
 const J=JSON.stringify;
 const text=(s='.pg-week')=>ev('document.querySelector('+J(s)+')?.innerText||""');
 const count=s=>ev('document.querySelectorAll('+J(s)+').length');
 const click=s=>ev('document.querySelector('+J(s)+').click()');
 const find=(title,s='.event')=>'[...document.querySelectorAll('+J('.pg-week '+s)+')].find(e=>(e.querySelector(".sr")?.textContent??e.getAttribute("aria-label")).includes('+J(title)+'))';
 const tap=(title,s)=>ev(find(title,s)+'.click()');
 const set=(id,v)=>ev('(()=>{const e=document.getElementById('+J(id)+');e.value='+J(v)+';e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}))})()');
 const rect=e=>ev('(()=>{const b=('+e+').getBoundingClientRect();return {x:b.left,y:b.top,w:b.width,h:b.height}})()');
 const column=n=>'document.querySelectorAll(".weekTrack")['+n+']';
 const mouse=(type,x,y,more)=>cdp.send('Input.dispatchMouseEvent',{type,x,y,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1,...more});
 const key=k=>['keyDown','keyUp'].reduce((p,type)=>p.then(()=>cdp.send('Input.dispatchKeyEvent',{type,key:k,code:k,windowsVirtualKeyCode:{Escape:27,Enter:13}[k],...(k==='Enter'&&type==='keyDown'&&{text:'\r'})})),Promise.resolve());
 // 从某件事的 (中间, 上面几像素) 拖到一个点；grip='end' 抓下沿
 async function pull(title,to,{grip,esc,touch}={}){
   const b=await rect(find(title,'.weekTrack .event')),x=b.x+b.w/2,y=grip?b.y+b.h-5:b.y+Math.min(12,b.h/2);
   const [tx,ty]=to({x,y});
   if(touch){
     const send=(type,px,py)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x:px,y:py}]});
     await send('touchStart',x,y);for(const k of [.3,.6,1])await send('touchMove',x+(tx-x)*k,y+(ty-y)*k);
     return send('touchEnd');
   }
   await mouse('mouseMoved',x,y,{buttons:0});await mouse('mousePressed',x,y);
   for(const k of [.3,.6,1])await mouse('mouseMoved',x+(tx-x)*k,y+(ty-y)*k);
   if(esc)await key('Escape');
   await mouse('mouseReleased',tx,ty);
 }
 const perMin=async()=>(await rect(column(2))).h/780;
 const edits=()=>r.posts.filter(([p])=>p==='/api/schedule/edit').map(([,b])=>b);
 const logs=()=>r.posts.filter(([p])=>p==='/api/log/done').map(([,b])=>b);
 const saved=async(n,what)=>{for(const end=Date.now()+5000;Date.now()<end&&r.posts.length<n;)await new Promise(k=>setTimeout(k,25));await until('!document.querySelector(".pg-week[aria-busy]")');assert.equal(r.posts.length,n,what+'：'+J(r.posts))};
 const DAY=[['09:00','10:00','写周报','flex'],['14:00','15:00','整理照片','proj'],['16:00','17:00','修自行车','flex']];
 const MIXED={'-1':[['19:00','21:00',LONG,'must'],['05:00','05:30','早起','must'],['10:00','11:00','固定课程','class']],
   '-2':[['11:00','11:15',LONG,'flex'],['11:00','11:15','两件同时的短事','must'],['23:00','00:30','跨夜整理','must']],
   0:[...DAY,['12:00','12:40','午饭','life'],['19:30','21:00','拼模型','flex'],['23:00','23:59','睡前收拾','must']],
   1:[['','',"没定时间的事",'flex'],['08:00','08:15','短事一','must']]};

 for(const size of [PC,PHONE])for(const [title,from,to,index,kind] of [
   ['阅读','habit','sport',2,'must'],['健身操','sport','habit',3,'must'],
   ['阅读','habit','ai',0,'proj'],['健身操','sport','perso',4,'flex']
 ])await t.test('类别保存 '+size[0]+' '+from+'→'+to,async()=>{
   plan({0:[['14:00','15:00',title,'must'],['16:00','17:00',title,'must'],['17:00','18:00',title,'class']]});
   await go(size);
   await tap(title);
   const select='document.querySelector("dialog[open] select[name=kind]")';
   assert.equal(await ev('[...'+select+'.options].some(o=>o.text==="上课")'),false);
   if(size===PC)await click('[data-ecat='+to+']');
   else await ev(`(()=>{const e=${select};e.value=${index};e.dispatchEvent(new Event('input',{bubbles:true}))})()`);
   const hint=await text('dialog .wks-nlpsay');
   await click('dialog [id$=Save]');
   await until('!document.querySelector("dialog[open]")&&!document.querySelector(".pg-week[aria-busy]")');
   assert.deepEqual(edits().map(b=>[b.op,b.cat,b.kind]),[['update',to,kind]]);
   assert.match(hint,/同名的安排会一起换/);
   await go(size);
   assert.equal(await count('.event.wks-cat-'+to),2);
   assert.equal(await count('.event.wks-cat-class'),1);
   await tap(title);
   assert.equal(await ev(select+'.value'),String(index));
   await key('Escape');
   await until('!document.querySelector("dialog[open]")');
   await click('.pg-week .create');
   assert.equal(await ev('[...'+select+'.options].some(o=>o.text==="上课")'),false);
 });

 await t.test('新建同名安排时先带出保存过的类别',async()=>{
   plan({0:[['14:00','15:00','健身操','must']]});
   r.api['/api/week'].categories={'健身操':'habit'};
   await go();
   await click('.pg-week .create');
   await set('wksNlpIn','18:00 健身操');
   assert.equal(await ev('document.querySelector("dialog select[name=kind]").value'),'3');
   await click('#wksNSave');
   await saved(1,'新建同名安排');
   assert.equal('cat' in edits()[0],false,'自动带出的类别不回写');
   assert.equal(edits()[0].kind,'must');
   await until('document.querySelectorAll(".event.wks-cat-habit").length===2');
 });

 await t.test('首次读不到有重试；断线留着旧数据并写明是什么时候的，恢复后消失',async()=>{
   plan({0:DAY},[[0,'09:00','写周报']]);
   r.broken.add('/api/week');
   await go();
   assert.match(await text(),/读不到日程/);
   const head=()=>ev('["h1",".sync"].map(s=>document.querySelector(".pg-week .k-top "+s)?.checkVisibility()??false)');
   assert.deepEqual(await head(),[true,true],'读不到时标题和重试还在');
   r.broken.add('/api/log');
   await go(PHONE);
   assert.match(await text(),/读不到日程/);
   assert.deepEqual(await head(),[true,true],'手机上也在，完成记录一起读不到也一样');
   await go();
   r.broken.clear();
   await click('.pg-week .failure button');
   await until('document.querySelector(".live")');
   r.broken.add('/api/week');
   await click('.pg-week .sync');
   await until('/同步断开，上次读取 \\d\\d-\\d\\d 14:30/.test(document.querySelector(".pg-week").innerText)');
   assert.match(await text('.board'),/修自行车/);
   r.broken.clear();
   await click('.pg-week .offline button');
   await until('/已同步/.test(document.querySelector(".k-app .k-top").innerText)&&!document.querySelector(".offline")');
 });

 await t.test('只有完成记录读不到：不说做完，也不说过期',async()=>{
   plan({0:DAY},[[0,'09:00','写周报']]);
   r.broken.add('/api/log');
   await go();
   assert.match(await text(),/读不到完成记录/);
   assert.match(await text('.backlog'),/过期未勾 —/);
   assert.equal(await count('.event.missed'),0);
   await tap('写周报');
   assert.equal(await count('#wksEdDone'),0);
   assert.match(await text('dialog.pg-week'),/完成记录还没读到/);
 });

 await t.test('五种尺寸：一张主卡，不横滚、不切字、不超出一屏、没有报错',async()=>{
   plan(MIXED,[[0,'09:00','写周报']]);
   for(const size of SIZES){
     await go(size);
     assert.deepEqual(await ev('__errs'),[],size.join());
     assert.equal(await count('.pg-week .live,.pg-week .finish'),1,size.join());
     assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth&&document.querySelector(".pg-week").getBoundingClientRect().bottom<=innerHeight+1'),true,size.join());
     // 露出来的字都在自己的块里
     assert.deepEqual(await ev(`[...document.querySelectorAll('.pg-week .event')].flatMap(e=>{const b=e.getBoundingClientRect();return [...e.querySelectorAll('.title span,.time,.until,.countdown,.shortTime')].filter(n=>n.offsetWidth&&n.checkVisibility()).filter(n=>{const c=n.getBoundingClientRect();return c.bottom>b.bottom+1.5||c.top<b.top-1.5||c.right>b.right+1.5}).map(n=>e.getAttribute('aria-label')+' / '+n.className+n.textContent)})`),[],size.join());
     // 页头几块不互相压
     assert.deepEqual(await ev(`(()=>{const n=[...document.querySelectorAll('.pg-week .k-top :is(h1,p,button)')].filter(e=>e.offsetWidth).map(e=>[e.textContent||e.getAttribute('aria-label'),e.getBoundingClientRect()]);return n.flatMap(([a,x],i)=>n.slice(i+1).filter(([,y])=>x.right>y.left+1&&y.right>x.left+1&&x.bottom>y.top+1&&y.bottom>x.top+1).map(([b])=>a+' × '+b)).concat(n.filter(([,x])=>x.right>innerWidth||x.left<0).map(([a])=>a+' 出屏'))})()`),[],size.join());
     if(size[0]<821)assert.deepEqual(await ev('[...document.querySelectorAll(".pg-week button")].filter(b=>b.offsetWidth&&(b.offsetWidth<44||b.offsetHeight<44)).map(b=>b.className)'),[]);
     else{
       assert.deepEqual(await ev('[...document.querySelectorAll(".split .title")].map(e=>!e.hidden&&[...e.textContent.trim()].length>=2)'),[true,true],size.join());
       assert.match(await text('.over'),/21:00/);
     }
   }
 });

 await t.test('没有时间的、6 点前的、跨夜的都找得到',async()=>{
   plan(MIXED);
   await go();
   const labels=await ev('[...document.querySelectorAll(".board .sr,.board [aria-label]")].map(e=>e.getAttribute("aria-label")??e.textContent).join("\\n")');
   for(const s of ['早起','跨夜整理','没定时间的事','睡前收拾'])assert.ok(labels.includes(s),s);
   assert.match(labels,/跨夜整理 23:00 – 次日 00:30/);
 });

 await t.test('开着跨过时间点：主卡自己换，后面没有事了写做完或几件没勾',async()=>{
   plan({0:DAY},[[0,'09:00','写周报']]);
   await go(PC,{hour:14.99});
   assert.match(await text('.live'),/整理照片/);
   await ev('__at+=6e4');
   await until('/^下一件，修自行车/.test(document.querySelector(".live .sr")?.textContent)');
   assert.equal(await count('.event.missed'),1);
   await ev('__at+=36e5*2.1');
   await until('document.querySelector(".finish")');
   assert.match(await text('.finish'),/还有 2 件没勾/);
   assert.equal(await count('.live'),0);
   plan({0:DAY},DAY.map(x=>[0,x[0],x[2]]));
   for(const size of [PC,PHONE]){
     await go(size,{hour:18});
     assert.match(await text('.finish'),/今天做完了/);
     assert.equal(await count('.live,.finish'),1);
   }
 });

 await t.test('开着过零点：今天换到新的一天，跨夜的事仍是主卡，剩的是到今天结束的时间',async()=>{
   plan({0:[['23:00','00:30','跨夜整理','must']],1:[['09:00','10:00','新一天的事','flex']]});
   await go(PC,{hour:23.99});
   assert.match(await text('.live'),/跨夜整理/);
   await ev('__at+=6e5');
   await until('document.querySelector(".today .day").dataset.date==='+J(plus(today,1)));
   assert.match(await text('.live'),/跨夜整理/);
   assert.match(await ev('document.querySelector(".live .sr").textContent'),/昨天 23:00 – 今天 00:30/);
   const left=await ev('document.querySelector(".live .countdown").textContent');
   assert.match(left,/^0?0:2\d:\d\d$/,left);
   assert.deepEqual(await ev('__errs'),[]);
 });

 await t.test('慢回来的旧数据不盖掉刚存的',async()=>{
   plan({0:DAY});
   await go();
   await ev(`(()=>{const f=fetch;let first=true;fetch=async(a,o)=>{const x=await f(a,o);if(first&&String(a.url||a).includes('/api/week')){first=false;await new Promise(k=>__free=k)}return x}})()`);
   await click('.pg-week .sync');
   await until('window.__free');
   const m=await perMin();
   await pull('修自行车',p=>[p.x,p.y+30*m]);
   await until(find('修自行车 16:30'));
   await ev('__free();new Promise(k=>setTimeout(k,400))');
   assert.equal(await ev('!!'+find('修自行车 16:30')),true,'旧的 16:00 又盖回来了');
 });

 await t.test('空的一天能新建；还没排的天和课表来的天不假装能改',async()=>{
   plan();
   await go();
   assert.match(await text('.wide'),/新建安排/);
   await click('.wide .noPlan');
   await set('wksNlpIn','浇花');await click('#wksNSave');
   await saved(1,'新建');
   assert.equal(edits()[0].day,today);
   await until(find('浇花'));
   plan({0:[['14:00','15:00','编的一节课','class']],1:[['10:00','11:00','编的另一件','flex']]});
   days[6].source='timetable';days[7].source='timetable';days[8].source=null;
   await go();
   await tap('编的一节课');
   assert.match(await text('dialog.pg-week'),/课程时间由课表固定/);
   assert.equal(await count('dialog.pg-week :is(#wksEdSave,.delete,.tomorrow)'),0);
   await key('Escape');await until('!document.querySelector("dialog.pg-week")');
   await tap('编的另一件');
   assert.match(await text('dialog.pg-week'),/只能看/);
   await key('Escape');await until('!document.querySelector("dialog.pg-week")');
   await ev('document.querySelectorAll(".pg-week .day")[4].click()');
   assert.match(await text('.wide'),/这天还没排/);
   assert.equal(await count('.wide .noPlan'),0);
 });

 await t.test('已完成的改标题又改时间：完成记录带着备注跟过去，旧的撤掉',async()=>{
   plan({0:DAY},[[0,'09:00','写周报','写了两页']]);
   await go();
   await tap('写周报');
   await set('wksEdTitle','写月报');await set('wksEdTime','10:00');await click('#wksEdSave');
   await saved(3,'标题、时间、搬记录');
   assert.deepEqual(edits().map(b=>b.op),['update','move']);
   assert.deepEqual(log,[{kind:'done',day:today,start:'10:00',title:'写月报',note:'写了两页'}]);
   await until(find('写月报')+'?.classList.contains("done")');
   assert.deepEqual(lost,[]);
 });

 await t.test('只成了一半：说清哪步成了，再点只做剩下的',async()=>{
   plan({0:DAY},[[0,'09:00','写周报','写了两页']]);
   await go();
   await tap('写周报');
   await set('wksEdTitle','写月报');await set('wksEdTime','10:00');
   r.after=([,b])=>{if(b.op==='update')r.why['/api/schedule/edit']='编的拒绝'};
   await click('#wksEdSave');
   await until('/标题已经改好，时间没改成：.*编的拒绝/.test(document.querySelector("dialog.pg-week .wks-err").textContent)');
   assert.equal(r.posts.length,1);
   r.after=null;r.why={'/api/log/done':'编的第二次拒绝'};
   await click('#wksEdSave');
   await until('/时间已经改好，完成记录没改成：.*编的第二次拒绝/.test(document.querySelector("dialog.pg-week .wks-err").textContent)');
   r.why={};
   await click('#wksEdSave');
   await saved(3,'三次点下来每步只成一次');
   assert.deepEqual(log.map(x=>[x.start,x.title,x.note]),[['10:00','写月报','写了两页']]);
   assert.deepEqual(lost,[]);
 });

 await t.test('连点保存、完成、确认删除都只算一次；删完成的事连记录一起撤',async()=>{
   plan({0:DAY},[[0,'09:00','写周报']]);
   await go();
   const twice=s=>ev('(()=>{const b=document.querySelector('+J(s)+');b.click();b.click()})()');
   await tap('修自行车');await set('wksEdTitle','修好自行车');await twice('#wksEdSave');
   await saved(1,'保存');
   await until('!document.querySelector("dialog.pg-week")&&'+find('修好自行车'));
   await tap('整理照片');await twice('#wksEdDone');
   await saved(2,'完成');
   await until('!document.querySelector("dialog.pg-week")&&'+find('整理照片')+'.classList.contains("done")');
   await tap('写周报');await click('dialog.pg-week .delete');await twice('dialog.pg-week .action');
   await saved(4,'删除和撤记录');
   assert.deepEqual(log.map(x=>x.title),['整理照片']);
   assert.deepEqual(lost,[]);
 });

 await t.test('完成、挪时间、撤销搭着做，数字一起变回来',async()=>{
   plan({0:DAY});
   await go();
   const number=()=>text('.energy .k-num'),before=await number();
   await tap('整理照片');await click('#wksEdDone');await saved(1,'完成');
   await until('document.querySelector(".energy .k-num").innerText!=='+J(before));
   await tap('整理照片');await set('wksEdTime','14:15');await click('#wksEdSave');await saved(3,'挪时间并带走记录');
   await until(find('整理照片 14:15')+'?.classList.contains("done")');
   await tap('整理照片');await click('#wksEdDone');await saved(4,'撤销');
   await until('document.querySelector(".energy .k-num").innerText==='+J(before));
   assert.deepEqual(log,[]);
   assert.deepEqual(lost,[]);
 });

 await t.test('鼠标拖动：同天挪、拉长、跨天、跨 20:00；没跨天不动日期',async()=>{
   plan({0:[...DAY,['19:00','21:00','拼模型','flex']]});
   await go();
   const m=await perMin();
   await pull('修自行车',p=>[p.x,p.y+30*m]);
   await saved(1,'挪半小时');
   assert.deepEqual(edits().at(-1),{op:'move',day:today,start:'16:00',title:'修自行车',to_day:today,to_start:'16:30',to_end:'17:30'});
   await until(find('修自行车 16:30'));
   await pull('修自行车',p=>[p.x,p.y+30*m],{grip:'end'});
   await saved(2,'拉长');
   assert.deepEqual([edits().at(-1).to_start,edits().at(-1).to_end],['16:30','18:00']);
   await until(find('修自行车 16:30 – 18:00'));
   const next=await rect(column(3));
   await pull('修自行车',p=>[next.x+next.w/2,p.y]);
   await saved(3,'跨天');
   assert.deepEqual([edits().at(-1).to_day,edits().at(-1).to_start,edits().at(-1).to_end],[plus(today,1),'16:30','18:00']);
   assert.equal(await ev('document.querySelector(".wide .day").dataset.date'),today,'拖走以后还看着今天');
   await until(column(3)+'.innerText.includes("修自行车")');
   await pull('拼模型',p=>[p.x,p.y-60*m]);
   await saved(4,'跨 20:00 的往上挪');
   assert.deepEqual([edits().at(-1).to_start,edits().at(-1).to_end],['18:00','20:00']);
   assert.deepEqual(lost,[]);
 });

 await t.test('刚存完、还在重读就接着拖下一件：不丢，松手后画面补上；还没存好就拖会说一声',async()=>{
   plan({0:DAY});
   await go();
   const m=await perMin();
   await ev(`(()=>{const f=fetch;const hold=['/api/schedule/edit','/api/week'];fetch=async(a,o)=>{const x=await f(a,o);if(hold[0]&&String(a.url||a).includes(hold[0])){hold.shift();await new Promise(k=>__free=k)}return x}})()`);
   await pull('修自行车',p=>[p.x,p.y+30*m]);
   await until('window.__free');
   await pull('写周报',p=>[p.x,p.y+60*m]);
   assert.match(await text('.notice'),/上一件还在保存/);
   await ev('(()=>{const f=__free;__free=null;f()})()');
   await until('window.__free');
   assert.equal(r.posts.length,1,'还在保存时拖的那次没有写');
   const b=await rect(find('写周报','.weekTrack .event')),x=b.x+b.w/2,y=b.y+12;
   await mouse('mouseMoved',x,y,{buttons:0});await mouse('mousePressed',x,y);await mouse('mouseMoved',x,y+30*m);
   await ev('__free();new Promise(k=>setTimeout(k,300))');
   await mouse('mouseMoved',x,y+60*m);await mouse('mouseReleased',x,y+60*m);
   await saved(2,'第二件');
   assert.deepEqual([edits().at(-1).title,edits().at(-1).to_start],['写周报','10:00']);
   await until(find('写周报 10:00')+'&&'+find('修自行车 16:30'));
   assert.deepEqual(lost,[]);
 });

 await t.test('拖出边界、按 Esc、只点一下都不写；存不上就退回原位并说清',async()=>{
   plan({0:DAY});
   await go();
   const m=await perMin(),board=await rect(column(2));
   await pull('修自行车',p=>[p.x,board.y-40]);
   await pull('修自行车',p=>[p.x,p.y+60*m],{esc:true});
   await ev('new Promise(k=>setTimeout(k,200))');
   assert.equal(r.posts.length,0);
   assert.equal(await count('.pg-week .ghost,dialog.pg-week'),0);
   r.why={'/api/schedule/edit':'编的拒绝'};
   await pull('修自行车',p=>[p.x,p.y+60*m]);
   await until('/时间没改成：编的拒绝/.test(document.querySelector("dialog.pg-week")?.innerText)');
   assert.ok(await ev('!!'+find('修自行车 16:00 – 17:00')),'退回原位');
   r.why={};
   await click('dialog.pg-week .action');
   await saved(1,'重试');
   await until(find('修自行车 17:00 – 18:00'));
 });

 await t.test('触屏拖动也能改时间',async()=>{
   plan({0:DAY});
   await go([1024,768]);
   await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true});
   const m=await perMin();
   await pull('修自行车',p=>[p.x,p.y+45*m],{touch:true});
   await saved(1,'手指拖');
   assert.deepEqual([edits()[0].to_start,edits()[0].to_end],['16:45','17:45']);
   await until(find('修自行车 16:45'));
 });

 await t.test('读屏：名字说全，结果念得出来，键盘走得通，焦点回原处',async()=>{
   plan(MIXED,[[0,'09:00','写周报']]);
   await go();
   const {nodes}=await cdp.send('Accessibility.getFullAXTree');
   const names=nodes.filter(n=>!n.ignored&&n.role?.value==='button').map(n=>n.name?.value||'');
   assert.ok(names.every(Boolean),'每个按钮都有名字');
   for(const s of [LONG,'写周报 09:00 – 10:00 已完成','正在做，整理照片','修自行车 16:00 – 17:00'])assert.ok(names.some(n=>n.includes(s)),s);
   assert.ok(names.some(n=>new RegExp('^今天 '+ +today.slice(8)+'，\\d 件未完成，周三 '+ +today.slice(5,7)+' 月').test(n)),'日头');
   // 看得见的标题（会删短）都在名字里，照着屏上的字说得出是哪一块
   assert.deepEqual(await ev('[...document.querySelectorAll(".pg-week .event")].filter(e=>!e.querySelector(".sr").textContent.includes(e.querySelector(".title span").textContent.replace(/…$/,""))).map(e=>e.innerText)'),[]);
   assert.ok(nodes.some(n=>!n.ignored&&n.role?.value==='heading'&&n.name?.value==='周计划'));
   await ev(find('修自行车')+'.focus()');
   await key('Enter');await until('document.querySelector("dialog.pg-week[open]")');
   assert.equal(await ev('document.querySelector("dialog.pg-week").contains(document.activeElement)'),true);
   await key('Escape');await until('!document.querySelector("dialog.pg-week")');
   assert.match(await ev('document.activeElement.querySelector(".sr")?.textContent'),/修自行车/);
   await tap('修自行车');await click('#wksEdDone');
   await until('document.querySelector(".pg-week [role=status].notice").textContent==="已完成"');
   assert.match(await ev('document.activeElement.querySelector(".sr")?.textContent'),/修自行车.*已完成/);
 });

 await t.test('后退和切页都关掉弹层，不留东西',async()=>{
   plan({0:DAY});
   await go();
   await tap('修自行车');
   await ev('history.back()');
   await until('!document.querySelector("dialog.pg-week")');
   assert.equal(await ev('location.hash'),'#/week');
   await tap('修自行车');
   await ev('location.hash="#/learn"');
   await until('!document.querySelector("dialog.pg-week")&&!document.querySelector(".pg-week")');
   assert.deepEqual(await ev('__errs'),[]);
 });

 await t.test('今天是周一：周日的事能挪到下周一，电脑手机都行；下周一还没排就写明，不给挪',async()=>{
   const sunday=async size=>{await go(size);await ev('document.querySelectorAll(".pg-week .day")[6].click()');await tap('周日的事');await until('document.querySelector("dialog.pg-week")')};
   const option=()=>ev('(()=>{const o=[...document.querySelector("dialog.pg-week select[id$=Day]").options].at(-1);return [o.textContent,o.disabled]})()');
   for(const size of [PC,PHONE]){
     plan({6:[['10:00','11:00','周日的事','flex']]},[[6,'10:00','周日的事','带着的备注']],1);
     days.push({date:plus(today,7),source:'plan',rows:[]});
     // 和后端一样：要几天给几天，别的页面没要就没有
     r.hook=(p,_,q)=>p==='/api/week'&&[200,{days:days.slice(0,7+ +q.get('back')+ +q.get('more'))}];
     await sunday(size);
     assert.match((await option())[0],/^下周一/);
     await click('dialog.pg-week .tomorrow');
     await saved(2,'挪到下周一，勾跟过去');
     assert.deepEqual([edits()[0].to_day,edits()[0].to_start,edits()[0].to_end],[plus(today,7),'10:00','11:00']);
     assert.deepEqual(log.map(x=>[x.day,x.note]),[[plus(today,7),'带着的备注']]);
     assert.deepEqual(lost,[]);
     // 下周一还没排
     plan({6:[['10:00','11:00','周日的事','flex']]},[],1);
     days.push({date:plus(today,7),source:null,rows:[]});
     r.hook=(p,_,q)=>p==='/api/week'&&[200,{days:days.slice(0,7+ +q.get('back')+ +q.get('more'))}];
     await sunday(size);
     assert.equal(await count('dialog.pg-week .tomorrow'),0);
     assert.match(await text('dialog.pg-week'),/下周还没排，先挪不过去/);
     const [label,off]=await option();
     assert.match(label,/^下周一.*（下周还没排）$/);assert.equal(off,true);
     await key('Escape');await until('!document.querySelector("dialog.pg-week")');
     await click('.pg-week .next');
     await until('document.querySelector(".pg-week .next").disabled');
     assert.match(await text(size===PC?'.wide':'.agenda'),/下周还没排/);
     assert.equal(await count('.pg-week .noPlan'),0,'不替主人建');
     assert.equal(r.posts.length,0);
   }
 });

 await t.test('带日期的旧链接直接看那天；读不到的说一声',async()=>{
   plan({'-2':[['10:00','11:00','周一的事','flex']]});
   for(const q of ['#/calendar?day=','#/week?date=']){
     await go(PC,{hash:q+plus(today,-2)});
     assert.equal(await ev('document.querySelector(".wide .day").dataset.date'),plus(today,-2));
   }
   await go(PC,{hash:'#/week?day='+plus(today,-60)});
   assert.equal(await ev('document.querySelector(".wide .day").dataset.date'),today);
   assert.match(await text('.notice'),/还读不到/);
 });

 await t.test('翻周：读得到的能看，读不到的写明，到头的按钮按不动',async()=>{
   plan({'-6':[['10:00','11:00','上周四的事','flex']],6:[['10:00','11:00','下周二的事','flex']]});
   for(const size of [PC,PHONE]){
     await go(size);
     await click('.pg-week .next');
     await until('document.querySelector(".pg-week .next").disabled');
     assert.equal(await count('.pg-week .day'),7);
     assert.match(await ev('document.querySelectorAll(".pg-week .day")[6].getAttribute("aria-label")'),/还读不到/);
     await click('.pg-week .today');await click('.pg-week .prev');
     await until('document.querySelector(".pg-week .prev").disabled');
     assert.equal(await ev('document.querySelector(".day.picked").dataset.date'),plus(today,-6),'停在那周读得到的第一天');
   }
 });

 await t.test('筛选、专注、用时明细、简报：数字和件数对得上',async()=>{
   plan({0:[['06:00','','起床','life'],['13:30','14:00','出门坐 12 路公交','life'],...DAY,['22:00','','睡觉','life']],1:[['10:00','11:00','明天的事','flex']]},[[0,'09:00','写周报']]);
   await go();
   const names=()=>ev('[...document.querySelectorAll(".wide .weekTrack .event .title span")].map(e=>e.textContent)');
   const pick=label=>ev('[...document.querySelectorAll(".energy .filter")].find(b=>b.textContent.includes('+J(label)+')).click()');
   assert.match(await text('.energy'),/1 h\s*完成 \/ 4 h/);
   await pick('私事');
   assert.deepEqual(await names(),['写周报','修自行车']);
   await pick('私事');
   assert.equal((await names()).length,3);
   await click('.pg-week .focus');
   assert.deepEqual(await names(),['整理照片']);
   await click('.pg-week .focus');
   await click('.energy .usage');
   assert.match(await text('dialog.pg-week'),/平均每天 0\.6 h/);
   assert.match(await text('dialog.pg-week .filters'),/1 h\s*\/ 3 h · 2%/,'私事 3 小时占一周 168 小时的 2%');
   await ev('[...document.querySelectorAll("dialog.pg-week button")].find(b=>b.textContent==="24 小时").click()');
   assert.match(await text('dialog.pg-week'),/7 天共 168 h，每晚预计睡眠 8 h，空闲 108 h，占 64%/);
   await key('Escape');
   await click('.wide .day');
   assert.match(await text('dialog.pg-week'),/共 3 件[^]*路程与地点[^]*12 路公交/);
   await click('dialog.pg-week .after');
   assert.match(await text('dialog.pg-week'),/共 1 件[^]*明天的事/);
   await click('dialog.pg-week .before');
   assert.match(await text('dialog.pg-week'),/写周报/);
 });

 await t.test('挪到明天、空格拖选、双击、手机左右滑',async()=>{
   plan({0:DAY});
   await go();
   await tap('修自行车');await click('dialog.pg-week .tomorrow');
   await saved(1,'挪到明天');
   assert.deepEqual([edits()[0].to_day,edits()[0].to_start,edits()[0].to_end],[plus(today,1),'16:00','17:00']);
   const m=await perMin(),b=await rect(column(4)),x=b.x+b.w/2,y=t=>b.y+(t-420)*m;
   const form=()=>ev('["Time","Dur","Day"].map(k=>{const e=document.getElementById("wksN"+k);return k==="Day"?e.selectedOptions[0].textContent:e.value})');
   await mouse('mousePressed',x,y(600));for(const k of [630,660,690])await mouse('mouseMoved',x,y(k));await mouse('mouseReleased',x,y(690));
   await until('document.getElementById("wksNTime")');
   const [time,dur,day]=await form();
   assert.deepEqual([time,dur],['10:00','90']);assert.match(day,/周五/);
   await key('Escape');await until('!document.querySelector("dialog.pg-week")');
   for(const clickCount of [1,2]){await mouse('mousePressed',x,y(780),{clickCount});await mouse('mouseReleased',x,y(780),{clickCount})}
   await until('document.getElementById("wksNTime")');
   assert.equal((await form())[0],'13:00');
   assert.equal(r.posts.length,1,'没点保存就不写');
   await go(PHONE);
   const swipe=async(from,to)=>{const at=x=>[{x,y:400}];await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:at(from)});for(const k of [.5,1])await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:at(from+(to-from)*k)});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})};
   await swipe(320,120);
   await until('document.querySelector(".day.picked").dataset.date==='+J(plus(today,1)));
   await swipe(120,320);
   await until('document.querySelector(".day.picked").dataset.date==='+J(today));
 });

 // ---- 返工 1：回包丢了、别处改过、没人认领的勾 ----
 // 往后几次写接口怎么坏：ok 照常；lost 写进去了但回包丢了；drop 根本没送到；hold 写完等 __free() 才回；409 别处改过
 const fault=(path,...how)=>ev(`(()=>{const f=fetch,how=${J(how)};fetch=async(a,o)=>{
   if(o?.method!=='POST'||!String(a.url||a).includes(${J(path)})||!how.length)return f(a,o);
   const k=how.shift();
   if(k===409)return new Response(JSON.stringify({detail:'日程刚被改过，请刷新后再试'}),{status:409});
   if(k==='drop')throw TypeError('编的：没送到');
   if(k==='holddrop'){await new Promise(r=>__free=r);throw TypeError('编的：没送到')}
   const x=await f(a,o);
   if(k==='hold')await new Promise(r=>__free=r);
   if(k==='lost')throw TypeError('编的：回包丢了');
   return x}})()`);
 const EDIT='/api/schedule/edit',DONE='/api/log/done';
 const rowsOf=(n=0)=>days.find(d=>d.date===plus(today,n)).rows.map(x=>x.slice(0,3).join(' '));
 const box=()=>text('dialog.pg-week'),shut=async()=>{await key('Escape');await until('!document.querySelector("dialog.pg-week")')};
 // 字真的没存上：先问一句，点「放弃」才关
 const leave=async()=>{await until('document.querySelector("dialog.pg-week .gy-quit")');await ev('[...document.querySelectorAll("dialog.pg-week .gy-quit button")].find(b=>b.textContent.trim()==="放弃").click()')};
 const shutAsk=async()=>{await key('Escape');await leave();await until('!document.querySelector("dialog.pg-week")')};
 const idle=()=>until('!document.querySelector(".pg-week[aria-busy]")');
 const rest=(ms=400)=>new Promise(k=>setTimeout(k,ms));

 for(const size of [PC,PHONE]){
   const field=size===PC?'wksEd':'wksMs',input=size===PC?'wksNlpIn':'wksMaIn';
   const select='document.querySelector("dialog[open] select[name=kind]")';
   const add=async title=>{await click('.pg-week .create');await set(input,'18:00 '+title)};
   const submit=async()=>{
     await click('dialog[open] [id$=Save]');
     await idle();await until('!document.querySelector("dialog[open]")');
   };
   const sent=()=>edits().map(b=>[b.op,'cat' in b]);
   await t.test('自动新建不改变同名安排 '+size[0],async()=>{
     plan({0:[['14:00','15:00','去健身房','flex']]});
     await go(size);await add('去健身房');
     const shown=await ev(select+'.value');
     await submit();
     await go(size);
     assert.deepEqual(sent(),[['add',false]]);
     assert.equal(await ev(find('去健身房 14:00')+'.item.cat'),4);
     assert.equal(await ev(find('去健身房 18:00')+'.item.cat'),3);
     await tap('去健身房 18:00');
     assert.equal(await ev(select+'.value'),shown,'自动类别和重读一致');
   });
   await t.test('只改标题不写类别 '+size[0],async()=>{
     plan({0:DAY});await go(size);await tap('写周报');
     await set(field+'Title','健身操');await submit();
     assert.deepEqual(sent(),[['update',false]]);
     await until('document.querySelector(".event.wks-cat-sport")');
   });
   await t.test('只改时间不写类别 '+size[0],async()=>{
     plan({0:DAY});await go(size);await tap('写周报');
     await set(field+'Time','10:00');await submit();
     assert.deepEqual(sent(),[['move',false]]);
   });
   await t.test('改名撞上不同的已存类别要提示并带上框中选择 '+size[0],async()=>{
     plan({0:DAY});r.api['/api/week'].categories={'整理照片':'habit'};
     await go(size);await tap('写周报');
     await set(field+'Title','整理照片');
     const hint=await text('dialog .wks-nlpsay');
     await submit();
     assert.deepEqual(edits().map(b=>b.cat),['perso']);
     assert.match(hint,/同名的安排会一起换/);
     await go(size);
     assert.equal(await ev(find('整理照片 14:00')+'.item.cat'),4);
   });
   await t.test('改名沿用旧选择时提示，新名同名项一起变 '+size[0],async()=>{
     plan({0:[['14:00','15:00','看书','must'],['16:00','17:00','整理照片','proj']]});
     r.api['/api/week'].categories={'看书':'sport'};
     await go(size);await tap('看书');
     await set(field+'Title','整理照片');
     const hint=await text('dialog .wks-nlpsay');
     await submit();await go(size);
     assert.deepEqual(sent(),[['update',false]]);
     assert.equal(await count('.event.wks-cat-sport'),2);
     assert.match(hint,/同名的安排会一起换/);
   });
   await t.test('午饭改名外卖，提示并保留吃饭类别 '+size[0],async()=>{
     plan({0:[['12:00','13:00','午饭','life']]});
     await go(size);await tap('午饭');await set(field+'Title','外卖');
     const hint=await text('dialog .wks-nlpsay');
     await submit();await go(size);
     assert.deepEqual(edits().map(b=>[b.cat,b.kind]),[['meal','life']]);
     assert.match(hint,/同名的安排会一起换/);
     assert.equal(await count('.event.wks-cat-meal'),1);
     await tap('外卖');assert.equal(await ev(select+'.value'),'5');
   });
   await t.test('新建外卖选吃饭，重读仍在 '+size[0],async()=>{
     plan({0:DAY});await go(size);await add('外卖');
     await ev(`(()=>{const e=${select};e.value=5;e.dispatchEvent(new Event('input',{bubbles:true}))})()`);
     assert.match(await text('dialog .wks-nlpsay'),/同名的安排会一起换/);
     await submit();await go(size);
     assert.deepEqual(edits().map(b=>[b.cat,b.kind]),[['meal','life']]);
     assert.equal(await count('.event.wks-cat-meal'),1);
   });
   await t.test('新建点开类别下拉后不换选项，不写类别 '+size[0],async()=>{
     plan({0:DAY});await go(size);await add('看书');
     assert.equal(await ev(select+'.value'),'3');
     await ev(select+'.scrollIntoView({block:"center"})');
     await r.settled();
     const b=await rect(select),x=b.x+b.w/2,y=b.y+b.h/2;
     await mouse('mousePressed',x,y);await mouse('mouseReleased',x,y);
     await key('Escape'); // 只收起原生菜单。没有展开的话，Esc 会关编辑框或弹出放弃确认。
     assert.equal(await ev('!!'+select+'&&!document.querySelector("dialog .gy-quit")'),true);
     assert.equal(await ev(select+'.value'),'3');
     await ev(select+'.click()');
     assert.deepEqual(await ev('__errs'),[]);
     await submit();
     assert.deepEqual(sent(),[['add',false]]);
     assert.equal(edits()[0].kind,'must');
   });
   await t.test('新建类别下拉值没变，收到事件也不写类别 '+size[0],async()=>{
     plan({0:DAY});await go(size);await add('看书');
     await ev(`(()=>{const e=${select};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
     await submit();
     assert.deepEqual(sent(),[['add',false]]);
   });
   await t.test('改名和已存类别相同不写类别，时间失败改回后不问 '+size[0],async()=>{
     plan({0:DAY});r.api['/api/week'].categories={'整理照片':'perso'};
     await go(size);await tap('写周报');
     await set(field+'Title','整理照片');await set(field+'Time','10:00');
     assert.doesNotMatch(await text('dialog .wks-nlpsay'),/同名的安排会一起换/);
     r.after=([,b])=>{if(b.op==='update')r.why[EDIT]='编的拒绝'};
     await click('dialog[open] [id$=Save]');
     await until('/标题已经改好，时间没改成/.test(document.querySelector("dialog .wks-err").textContent)');
     await idle();await set(field+'Time','09:00');await shut();
     assert.deepEqual(sent(),[['update',false]]);
   });
   await t.test('自动新建丢回包再点只写一件 '+size[0],async()=>{
     plan({0:DAY});await go(size);await fault(EDIT,'lost');r.broken.add('/api/week');
     await add('去健身房');await click('dialog[open] [id$=Save]');
     await until('/说不准存上没有/.test(document.querySelector("dialog .wks-err").textContent)');
     await idle();r.broken.clear();await submit();
     assert.deepEqual(sent(),[['add',false]]);
     assert.equal(rowsOf().filter(t=>t.includes('去健身房')).length,1);
   });
 }

 await t.test('同一个 kind 换类别丢回包，重读确认，不多发；新建先选的类别不被标题覆盖',async()=>{
   plan({0:[['14:00','15:00','阅读','must']]});
   await go();
   await fault(EDIT,'lost');
   await tap('阅读');await click('[data-ecat=sport]');await click('#wksEdSave');
   await idle();await until('!document.querySelector("dialog.pg-week")&&document.querySelector(".event.wks-cat-sport")');
   await click('.pg-week .create');
   await ev(`(()=>{const e=document.querySelector('dialog select[name=kind]');e.value=4;e.dispatchEvent(new Event('input',{bubbles:true}))})()`);
   await set('wksNlpIn','18:00 健身操');await click('#wksNSave');
   await idle();await until('!document.querySelector("dialog.pg-week")&&document.querySelector(".event.wks-cat-perso")');
   assert.deepEqual(edits().map(b=>[b.op,b.cat,b.kind]),[['update','sport','must'],['add','perso','flex']]);
 });

 await t.test('写成了但回包丢了：新建只有一条，改名挪时间带勾走完，删除和勾都算成',async()=>{
   plan({0:DAY},[[0,'09:00','写周报','写了两页']]);
   await go();
   await fault(EDIT,'lost');
   await click('.pg-week .create');await set('wksNlpIn','18:00 看书');await click('#wksNSave');
   await idle();await until('!document.querySelector("dialog.pg-week")&&'+find('看书'));
   assert.deepEqual(rowsOf().filter(x=>x.includes('看书')),['18:00 19:00 看书']);
   await go();
   await fault(EDIT,'lost','lost');await fault(DONE,'lost','lost');
   await tap('写周报');await set('wksEdTitle','写月报');await set('wksEdTime','10:00');await click('#wksEdSave');
   await idle();await until('!document.querySelector("dialog.pg-week")&&'+find('写月报 10:00')+'.classList.contains("done")');
   assert.deepEqual(log.map(x=>[x.start,x.title,x.note]),[['10:00','写月报','写了两页']]);
   await go();
   await fault(EDIT,'lost');await fault(DONE,'lost','lost');
   await tap('写月报');await click('dialog.pg-week .delete');await click('dialog.pg-week .action');
   await idle();await until('!document.querySelector("dialog.pg-week")&&!'+find('写月报'));
   assert.deepEqual(log,[]);
   await tap('整理照片');await click('#wksEdDone');
   await idle();await until('!document.querySelector("dialog.pg-week")&&'+find('整理照片')+'.classList.contains("done")');
   assert.deepEqual(lost,[]);
 });

 await t.test('确实没写：说没存上、能重试，再点只有一条',async()=>{
   plan({0:DAY});
   await go();
   await fault(EDIT,'drop');
   await click('.pg-week .create');await set('wksNlpIn','18:00 看书');await click('#wksNSave');
   await until('/没存上.*可以重试/.test(document.querySelector("dialog.pg-week .wks-err").textContent)');
   assert.equal(rowsOf().length,3);
   await idle();await click('#wksNSave');
   await until('!document.querySelector("dialog.pg-week")&&'+find('看书'));
   assert.equal(rowsOf().filter(x=>x.includes('看书')).length,1);
 });

 await t.test('没回音又读不到：不假装知道；再点先核对，不多一条，改过的字也跟上',async()=>{
   plan({0:DAY});
   await go();
   await fault(EDIT,'lost');r.broken.add('/api/week');
   await click('.pg-week .create');await set('wksNlpIn','18:00 看书');await click('#wksNSave');
   await until('/说不准存上没有/.test(document.querySelector("dialog.pg-week .wks-err").textContent)');
   await idle();await click('#wksNSave');
   await until('/还是读不到最新的日程/.test(document.querySelector("dialog.pg-week .wks-err").textContent)');
   assert.equal(r.posts.length,1,'读不到时不写');
   r.broken.clear();await idle();
   await set('wksNlpIn','18:00 看两本书');await click('#wksNSave');
   await until('!document.querySelector("dialog.pg-week")&&'+find('看两本书'));
   assert.deepEqual(rowsOf().filter(x=>x.includes('书')),['18:00 19:00 看两本书']);
   assert.deepEqual(edits().map(b=>b.op),['add','update']);
 });

 await t.test('别处已经挪走：说已经被改过、给最新的，不叫人重试，没动日程',async()=>{
   for(const act of ['save','delete']){
     plan({0:DAY},[[0,'16:00','修自行车']]);
     await go();
     await tap('修自行车');
     days[6].rows[2]=['17:30','18:30','修自行车','flex'];
     await fault(EDIT,409);
     if(act==='save'){await set('wksEdTime','15:30');await click('#wksEdSave')}
     else{await click('dialog.pg-week .delete');await click('dialog.pg-week .action')}
     await until('/已经被改过/.test(document.querySelector("dialog.pg-week")?.innerText)');
     assert.doesNotMatch(await box(),/重试|刷新/,act);
     assert.match(await box(),/修自行车[^]*17:30/,act);
     assert.ok(rowsOf().includes('17:30 18:30 修自行车'));
     await tap('修自行车','.entry').catch(()=>ev('document.querySelector("dialog.pg-week .entry").click()'));
     await until('document.getElementById("wksEdTime")?.value==="17:30"');
     await shut();await rest();
     assert.equal(r.posts.length,0,act+'：没有写日程，也没去动别人的勾');
   }
 });

 await t.test('挪好了、完成记录没跟上就关弹层：勾自己跟过去；关掉页面再开也会补',async()=>{
   plan({0:DAY},[[0,'09:00','写周报','写了两页']]);
   await go();
   await fault(DONE,'drop');
   await tap('写周报');await set('wksEdTime','10:00');await click('#wksEdSave');
   await until('/时间已经改好，完成记录没改成/.test(document.querySelector("dialog.pg-week .wks-err").textContent)');
   await idle();await shut();
   await until(find('写周报 10:00')+'?.classList.contains("done")');
   await rest();
   assert.deepEqual(log.map(x=>[x.start,x.title,x.note]),[['10:00','写周报','写了两页']]);
   plan({0:DAY},[[0,'09:00','写周报','写了两页']]);
   await go();
   await fault(DONE,'drop','drop','drop','drop');
   await tap('写周报');await set('wksEdTime','10:00');await click('#wksEdSave');
   await until('/完成记录没改成/.test(document.querySelector("dialog.pg-week .wks-err").textContent)');
   await idle();await shut();
   await until('/完成记录还没跟上/.test(document.querySelector(".pg-week .notice").textContent)');
   await go(PC,{keep:true});
   await until(find('写周报 10:00')+'?.classList.contains("done")');
   await rest();
   assert.deepEqual(log.map(x=>[x.start,x.title,x.note]),[['10:00','写周报','写了两页']]);
   assert.equal(await ev('JSON.parse(localStorage.wb_week_marks).length'),0);
 });

 await t.test('标题已经写成、只有完成记录没跟上：Esc 直接关不问；再改一次标题，Esc 要问',async()=>{
   plan({0:DAY},[[0,'09:00','写周报','写了两页']]);
   await go();
   await fault(DONE,'drop');
   await tap('写周报');await set('wksEdTitle','写周报二');await click('#wksEdSave');
   await until('/标题已经改好，完成记录没改成/.test(document.querySelector("dialog.pg-week .wks-err").textContent)');
   await idle();await shut();
   assert.equal(await count('dialog.pg-week .gy-quit'),0,'标题已在服务器上，不问');
   plan({0:DAY},[[0,'09:00','写周报','写了两页']]);
   await go();
   await fault(DONE,'drop');
   await tap('写周报');await set('wksEdTitle','写周报二');await click('#wksEdSave');
   await until('/标题已经改好，完成记录没改成/.test(document.querySelector("dialog.pg-week .wks-err").textContent)');
   await idle();await set('wksEdTitle','写周报三');await key('Escape');
   await until('document.querySelector("dialog.pg-week .gy-quit")');
   assert.equal(await count('dialog.pg-week'),1,'又改了一次，要问，框还在');
   await leave();await until('!document.querySelector("dialog.pg-week")');
 });

 await t.test('上一件还在存就点另一件的完成：有提示；上一件失败不冲掉正在填的，关了再说是哪一件',async()=>{
   plan({0:DAY});
   await go();
   await fault(EDIT,'holddrop');
   const m=await perMin();
   await pull('修自行车',p=>[p.x,p.y+30*m]);
   await until('window.__free');
   await tap('整理照片');
   await ev('document.querySelector("dialog.pg-week textarea").value="填到一半"');
   await click('#wksEdDone');
   assert.match(await text('dialog.pg-week .wks-err'),/上一件还在保存/);
   await ev('__free()');await idle();await rest(200);
   assert.equal(await ev('document.querySelector("dialog.pg-week textarea")?.value'),'填到一半');
   await click('#wksEdDone');await saved(1,'另一件的完成');
   await until('/没有全存上/.test(document.querySelector("dialog.pg-week")?.innerText)');
   assert.match(await box(),/修自行车[^]*可以重试/);
   await click('dialog.pg-week .action');
   await until(find('修自行车 16:30'));
   assert.deepEqual(log.map(x=>x.title),['整理照片']);
 });

 await t.test('同天同开始同名的两件：先拦住，改前面那件的名字就分开，勾留给没改的',async()=>{
   plan({0:[...DAY,['18:00','18:30','看书','must'],['18:00','19:00','看书','must']]},[[0,'18:00','看书']]);
   await go();
   const m=await perMin();
   for(const n of [0,1]){
     await ev('[...document.querySelectorAll(".pg-week .wide .event")].filter(e=>e.item.row[2]==="看书")['+n+'].click()');
     assert.match(await box(),/分不清是哪一件/);
     assert.equal(await count('dialog.pg-week :is(#wksEdDone,#wksEdSave,.delete,.tomorrow)'),0);
     await shut();
   }
   await pull('看书',p=>[p.x,p.y-60*m]);
   await until('/分不清是哪一件/.test(document.querySelector("dialog.pg-week")?.innerText)');
   assert.equal(r.posts.length,0);
   await fault(EDIT,'lost');
   await set('wksTwin','看小说');await click('dialog.pg-week .action');
   await until('!document.querySelector("dialog.pg-week")&&'+find('看小说 18:00 – 18:30'));
   assert.deepEqual(rowsOf().slice(3),['18:00 18:30 看小说','18:00 19:00 看书']);
   assert.deepEqual(log.map(x=>x.title),['看书']);
   await tap('看书 18:00');assert.equal(await count('#wksEdDone'),1,'分开以后照常能改');
 });

 await t.test('会撞上同名同时刻的：新建、改时间、拖动、挪到明天都先拦',async()=>{
   plan({0:[...DAY,['17:30','18:30','练琴','must']],1:[['17:30','18:30','练琴','must'],['16:00','17:00','修自行车','flex']]});
   await go();
   await tap('练琴');await click('dialog.pg-week .tomorrow');
   assert.match(await text('dialog.pg-week .wks-err'),/已经有一件同名的/);
   await shut();
   await click('.pg-week .create');await set('wksNlpIn','17:30 练琴');await click('#wksNSave');
   assert.match(await text('dialog.pg-week .wks-err'),/已经有一件同名的/);
   await shutAsk();
   const next=await rect(column(3));
   await pull('修自行车',p=>[next.x+next.w/2,p.y]);
   assert.match(await text('.notice'),/已经有一件同名的/);
   assert.equal(r.posts.length,0);
 });

 await t.test('一句话新建不吃标题：日期只在句首或挨着几点才算，预览写出标题',async()=>{
   plan({0:DAY});
   await go();
   await click('.pg-week .create');
   assert.equal(await ev('document.activeElement.id'),'wksNlpIn','打开就能打字');
   const got=[],want=[
     ['准备明天的会 下午3点',0,'15:00','准备明天的会'],['写今天的日记',0,'14:00','写今天的日记'],['把后天要带的东西收好 晚上8点',0,'20:00','把后天要带的东西收好'],
     ['préparer la réunion de demain 15h',0,'15:00','préparer la réunion de demain'],["écrire le journal d'aujourd'hui",0,'14:00',"écrire le journal d'aujourd'hui"],["ranger les affaires d'après-demain 20h",0,'20:00',"ranger les affaires d'après-demain"],
     ['préparer la réunion de mardi 15h',0,'15:00','préparer la réunion de mardi'],['marche 14h',0,'14:00','marche'],['看周五的纪录片 晚上8点',0,'20:00','看周五的纪录片'],['准备下午3点的会',0,'14:00','准备下午3点的会'],
     ['明天下午3点半 阅读',1,'15:30','阅读'],['阅读 明天下午3点',1,'15:00','阅读'],['开会 15:00 明天',1,'15:00','开会'],['后天 浇花',2,'14:00','浇花'],['周五 修车',2,'14:00','修车'],['下周二 14:00 体检',6,'14:00','体检'],['mardi 15h réunion',6,'15:00','réunion'],['今晚8点 看书',0,'20:00','看书'],['下午3点的会',0,'15:00','会'],['明天的会要准备 下午3点',0,'15:00','明天的会要准备'],['周五的纪录片 晚上8点',0,'20:00','周五的纪录片'],
   ];
   for(const [line] of want){
     await set('wksNlpIn',line);
     const [day,time,chips]=await ev('[document.getElementById("wksNDay").selectedOptions[0].textContent,document.getElementById("wksNTime").value,document.getElementById("wksNlpChips").textContent]');
     const n=Array.from({length:7},(_,i)=>i).find(i=>day.includes(+plus(today,i).slice(5,7)+' 月 '+ +plus(today,i).slice(8)+' 日'));
     got.push([line,n,time,chips.match(/^「(.*)」/)?.[1]]);
   }
   assert.deepEqual(got,want);
   await set('wksNlpIn','准备明天的会 下午3点');await click('#wksNSave');await saved(1,'新建');
   assert.deepEqual([edits()[0].day,edits()[0].start,edits()[0].title],[today,'15:00','准备明天的会']);
 });

 // 标题被别的块盖住、或伸出自己那块的
 const COVERED=`(()=>{const ev=[...document.querySelectorAll('.pg-week .weekTrack .event')];return ev.flatMap(e=>{const s=e.querySelector('.title span');if(!s.checkVisibility()||!s.textContent)return e.matches('.wide *,:not(.split)')?[e.item.title+' 没有字']:[];const a=s.getBoundingClientRect(),own=e.getBoundingClientRect();return [a.top<own.top-1.5||a.bottom>own.bottom+1.5||a.right>own.right+1.5?e.item.title+' 出框':'',e.matches('.missed')&&a.left<own.left+3?e.item.title+' 压着红边':'',...ev.filter(o=>o!==e).map(o=>{const b=o.getBoundingClientRect();return Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>.5?e.item.title+' 被 '+o.item.title+' 压住':''})].filter(Boolean)})})()`;
 await t.test('短事一件挨一件：三种电脑尺寸都不压字',async()=>{
   const chain=(h,...names)=>names.map((n,i)=>[h+':'+String(i*15).padStart(2,'0'),h+':'+String(i*15+15).padStart(2,'0'),n,'must']);
   const short=[...chain('08','称体重记下来','练字一页','看书十页'),...chain('17','浇花','倒垃圾','收衣服')];
   const day=[...short,['10:00','10:30','回邮件','flex'],['10:30','11:00','打扫房间','flex']];
   plan({0:day,1:day});
   for(const size of SIZES.slice(0,3)){
     await go(size);
     assert.deepEqual(await ev(COVERED),[],size.join());
     await ev('document.querySelectorAll(".pg-week .day")[4].click()');await rest(350);
     assert.deepEqual(await ev(COVERED),[],size.join()+' 选中别的天');
   }
 });

 // 主卡里看得见的几行：伸出卡片的、互相叠的
 const LIVE=`(()=>{const c=document.querySelector('.pg-week .live'),b=c.getBoundingClientRect(),n=[...c.querySelectorAll('.liveHead,.title span,.remaining')].filter(e=>e.checkVisibility()&&e.textContent).map(e=>{const r=document.createRange();r.selectNodeContents(e);return [e.className||'标题',r.getBoundingClientRect()]});
   const now=document.querySelector('.pg-week .across'),dot=getComputedStyle(now,'::before'),x=now.getBoundingClientRect().left+parseFloat(dot.left)+parseFloat(dot.width)+2,t=n.find(([k])=>k==='标题');
   return [t&&t[1].left<x-.5?'圆点压住标题':'',c.querySelector('.title span').textContent.length<2?'标题没了':'',...n.map(([k,r])=>r.top<b.top-.5||r.bottom>b.bottom+.5||r.left<b.left-.5||r.right>b.right+.5?k+' 出框':''),...n.flatMap(([k,x],i)=>n.slice(i+1).map(([l,y])=>Math.min(x.bottom,y.bottom)-Math.max(x.top,y.top)>1&&Math.min(x.right,y.right)-Math.max(x.left,y.left)>1?k+' 叠 '+l:''))].filter(Boolean)})()`;
 await t.test('主卡并排、选中别的天：不切字不叠字，放不下只留标题',async()=>{
   for(const rows of [[['14:00','14:45','写周报','proj'],['14:00','15:00','整理照片','flex']],[['14:00','15:00','写周报','proj']],[['14:15','14:45','把阳台收拾干净再浇花','proj']]]){
     plan({0:rows});
     for(const size of SIZES.slice(0,3)){
       await go(size);
       assert.deepEqual(await ev(LIVE),[],size.join()+' '+rows.length+rows[0][2]);
       await ev('document.querySelectorAll(".pg-week .day")[4].click()');await rest(350);
       assert.deepEqual(await ev(LIVE),[],size.join()+' 选中别的天 '+rows.length+rows[0][2]);
     }
   }
 });

 await t.test('跨过 20:00 的写续到几点：标题至少留四个字，留不下就标题照旧、只画虚线边',async()=>{
   const seen=new Set();
   for(const start of ['19:00','19:30'])for(const name of ['给家里打电话','看电影']){
     plan({1:[[start,'21:00',name,'must']],2:[[start,'20:00',name,'must']]});
     for(const w of [900,1024,1280,1340,1440,1600,1912]){
       await go([w,w<1100?768:w<1400?720:900]);
       const [over,plain]=await ev(`[...document.querySelectorAll('.pg-week .weekTrack .event')].map(e=>{const u=e.querySelector('.until');return {name:e.querySelector('.title span').textContent,time:!e.querySelector('.time').hidden,until:u&&!u.hidden?u.textContent:'',over:e.classList.contains('over'),line:getComputedStyle(e).borderBottomStyle,out:u&&!u.hidden&&u.getBoundingClientRect().bottom>e.getBoundingClientRect().bottom+.5}})`),at=[start,name,w].join(' ');
       assert.ok(over.over&&over.line==='dashed'&&!over.out,at+' '+JSON.stringify(over));
       if(over.until){assert.match(over.until,/^(续到|到) 21:00$/);assert.ok([...over.name].length>=Math.min(4,[...name].length),at+' 标题只剩「'+over.name+'」')}
       else assert.equal(over.name,plain.name,at+' 不写续到时标题照旧');
       seen.add(start+' '+w+(over.until?' 写了':' 没写'));
     }
   }
   for(const x of ['19:00 1280 写了','19:00 1440 写了','19:30 1600 写了','19:30 1912 写了'])assert.ok(seen.has(x),x+'：'+[...seen]);
 });

 await t.test('手机：竖着划不翻天；星期条「今天」那格上下留白',async()=>{
   plan({0:DAY});
   await go(PHONE);
   const swipe=async(dx,dy)=>{const at=k=>[{x:200+dx*k,y:300+dy*k}];await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:at(0)});for(const k of [.5,1])await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:at(k)});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await rest(150)};
   const picked=()=>ev('document.querySelector(".day.picked").dataset.date');
   await swipe(-90,220);assert.equal(await picked(),today,'竖着划');
   await swipe(-90,60);assert.equal(await picked(),today,'斜着划');
   await swipe(-90,20);assert.equal(await picked(),plus(today,1),'横着划');
   for(const size of SIZES.slice(3)){
     await go(size);
     const [top,bottom,height]=await ev('(()=>{const d=document.querySelector(".day.actual"),b=d.getBoundingClientRect(),k=[...d.children].filter(e=>e.offsetHeight).map(e=>e.getBoundingClientRect());return [Math.min(...k.map(r=>r.top))-b.top,b.bottom-Math.max(...k.map(r=>r.bottom)),b.height]})()');
     // 样页量出来：390 高 68、上下各 7.8；375 高 56、上下各 1.8
     assert.ok(height>=(size[0]<390?56:68)&&Math.min(top,bottom)>=(size[0]<390?1.7:7.5),size.join()+' 高 '+height+' 上 '+top+' 下 '+bottom);
   }
 });

 await t.test('最底下几像素也是拉时长，再往上才是挪',async()=>{
   plan({0:DAY});
   await go();
   const m=await perMin(),b=await rect(find('修自行车','.weekTrack .event'));
   for(const up of [1,2,5,9])assert.equal(await ev('document.elementFromPoint('+(b.x+b.w/2)+','+(b.y+b.h-up)+').className'),'resize','离底 '+up);
   assert.notEqual(await ev('document.elementFromPoint('+(b.x+b.w/2)+','+(b.y+b.h/2)+').className'),'resize');
   const x=b.x+b.w/2,y=b.y+b.h-1;
   await mouse('mouseMoved',x,y,{buttons:0});await mouse('mousePressed',x,y);for(const k of [.5,1])await mouse('mouseMoved',x,y+30*m*k);await mouse('mouseReleased',x,y+30*m);
   await saved(1,'拉长');
   assert.deepEqual([edits()[0].to_start,edits()[0].to_end],['16:00','17:30']);
 });

 await t.test('R 和大写 R 重放，Alt、Ctrl 加 R 不重放；一块一块进来',async()=>{
   plan(MIXED);
   await go();
   await cdp.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
   const press=(k,o={})=>ev('(()=>{document.getAnimations().forEach(a=>a.cancel());dispatchEvent(new KeyboardEvent("keydown",{key:'+J(k)+',...'+J(o)+'}));const a=document.getAnimations().filter(a=>a.effect.target.closest(".pg-week"));return [a.length,new Set(a.map(x=>x.effect.getTiming().delay)).size]})()');
   for(const k of ['r','R']){const [n,delays]=await press(k);assert.ok(n>=15&&delays>=8,k+' '+n+' 块 '+delays+' 种先后')}
   for(const o of [{altKey:true},{ctrlKey:true},{metaKey:true}])assert.equal((await press('r',o))[0],0,J(o));
   await cdp.send('Emulation.setEmulatedMedia',{features:[]});
 });

 await t.test('开着弹层切去别页，后退不多按一次',async()=>{
   plan({0:DAY});
   await go(PC,{hash:'#/french'});
   // 当成人点的：历史满 50 条时，浏览器先丢「没人点过」的那几条，全套跑到这里正好满，会把 french 和 week 丢掉
   const byHand=expression=>cdp.send('Runtime.evaluate',{expression,userGesture:true});
   await byHand('location.hash="#/week"');await until(find('修自行车'));
   await byHand(find('修自行车')+'.click()');
   await byHand('location.hash="#/learn"');await until('!document.querySelector(".pg-week")');
   await ev('history.back()');await until(find('修自行车'));await rest();
   assert.equal(await count('dialog.pg-week'),0);
   await ev('history.back()');
   await until('location.hash==="#/french"');
 });

 await t.test('刚挪完、焦点还在页里就接着拖空格新建：不丢',async()=>{
   plan({0:DAY});
   await go();
   r.slow['/api/week']=500;
   await tap('修自行车');await click('dialog.pg-week .tomorrow');
   await saved(1,'挪到明天');
   await ev('document.querySelector(".pg-week .day.picked").focus()');
   const b=await rect(column(4)),x=b.x+b.w/2,y=b.y+b.h*.25;
   await mouse('mousePressed',x,y);await mouse('mouseMoved',x,y+30);
   await rest(1000); // 按着的时候重读回来了
   await mouse('mouseMoved',x,y+60);await mouse('mouseReleased',x,y+60);
   await until('document.getElementById("wksNTime")');
 });

 await t.test('刚关掉一个弹层马上开下一个：上一次后退晚到，也不关掉新开的',async()=>{
   plan({0:DAY});
   await go();
   await ev('{const b=history.back.bind(history);history.back=()=>setTimeout(b,300)}'); // 机器忙时后退就是这么晚才到
   await tap('修自行车');await key('Escape');await until('!document.querySelector("dialog.pg-week")');
   await click('.pg-week .create');await set('wksNlpIn','18:00 看书');await rest(700);
   assert.equal(await ev('document.getElementById("wksNlpIn")?.value'),'18:00 看书','新开的弹层和填的字还在');
   await ev('history.back()');await leave();await rest(700);
   assert.deepEqual([await count('dialog.pg-week'),await ev('location.hash'),await ev('!!history.state.weekPanel')],[0,'#/week',false],'后退一次正好关掉它');
 });

 await t.test('过了周一零点，上周没勾的还在过期里，写明是上周、从哪天算起',async()=>{
   plan({'-1':[['10:00','11:00','上周日的事','flex']],'-3':[['10:00','11:00','上周五的事','flex'],['12:00','13:00','上周勾过的','flex']],0:DAY},[[-3,'12:00','上周勾过的'],[0,'09:00','写周报']],1);
   for(const size of [PC,PHONE]){
     await go(size);
     assert.match(await text(),/过期未勾 2/,size.join());
     await click('.pg-week .late');
     assert.match(await box(),new RegExp('从 '+ +plus(today,-6).slice(5,7)+' 月 '+ +plus(today,-6).slice(8)+' 日算起'));
     assert.match(await box(),/上周五的事[^]*上周五 10:00[^]*上周日的事[^]*上周日 10:00/);
   }
 });

 await t.test('没写结束时间的：合计和空闲都按半小时算，并写明',async()=>{
   plan({0:[['10:00','','浇水','flex'],['16:00','17:00','修自行车','flex']]});
   await go();
   assert.match(await text('.energy'),/私事[^]*?0 h\s*\/ 1\.5 h/);
   await click('.energy .usage');
   assert.match(await box(),/没写结束时间的按半小时算/);
   await ev('[...document.querySelectorAll("dialog.pg-week button")].find(b=>b.textContent==="24 小时").click()');
   assert.match(await box(),/空闲 110\.5 h/,'7×16−1.5');
 });

 await t.test('40 字、60 字标题，双方括号和别名：列表行跟着字长高，名字不丢',async()=>{
   const L40='把阳台上的花草挨个浇一遍再顺手记下每一盆这周长了几片新叶子和要不要换个大点的花',L60=L40+'盆然后拍照存进相册里等月底一起比一比哪盆长得快';
   plan({0:[['08:00','09:00',L40,'flex'],['09:00','10:00',L60,'flex'],['10:00','11:00','第 3 章 [[盆栽]]','must'],['11:00','12:00','读 [[笔记甲|别名乙]]','must']]});
   for(const size of SIZES){
     await go(size);
     await click('.pg-week .late');
     assert.deepEqual(await ev('[...document.querySelectorAll("dialog.pg-week .entry")].flatMap(e=>{const b=e.getBoundingClientRect(),n=e.querySelector(".name"),r=document.createRange();r.selectNodeContents(n);const a=r.getBoundingClientRect(),s=getComputedStyle(n);return a.top-b.top<6||b.bottom-a.bottom<6||a.right>b.right||(parseFloat(s.lineHeight)||99)<parseFloat(s.fontSize)?[n.textContent.slice(0,8)+" "+(a.top-b.top)+" "+(b.bottom-a.bottom)]:[]})'),[],size.join());
     const say=await box();
     for(const s of [L40,L60,'第 3 章 盆栽','读 别名乙'])assert.ok(say.includes(s),size.join()+' '+s);
     assert.doesNotMatch(say+await ev('document.querySelector(".pg-week").textContent'),/\[\[|\]\]/);
   }
   await go();
   await tap('第 3 章 盆栽');await click('#wksEdDone');await saved(1,'勾');
   assert.equal(logs()[0].title,'第 3 章 [[盆栽]]');
 });

 await t.test('复习清单单独断一次：日程照常，没有报错',async()=>{
   plan({0:DAY});
   r.broken.add('/api/review/weights');
   await go();
   assert.match(await text('.board'),/修自行车/);
   assert.deepEqual(await ev('__errs'),[]);
 });

 // ---- 返工 2：勾还没补上时那件事又动了、两个页面、提示、窄列 ----
 const WEEKLY=[[0,'09:00','写周报','写了两页']],MARKS='wb_week_marks';
 const ticks=()=>log.map(x=>[x.day,x.start,x.title,x.note]),kept=()=>ev('JSON.parse(localStorage.'+MARKS+'||"[]").length');
 const sync=()=>click('.pg-week .sync');
 // 旧记录撤完才会销掉这一条，等它比等固定几百毫秒可靠
 const paid=at=>until('JSON.parse(localStorage.'+MARKS+'||"[]").length===0',(at||'')+' 补完');
 const wiped=async()=>{for(let i=0;i<240&&log.length;i++)await rest(25)};
 // 记下通知里说过的每一句：通知三秒就没，事后看不到
 const listen=()=>ev('(()=>{window.__said=[];new MutationObserver(()=>{const s=document.querySelector(".pg-week>.notice").textContent;if(s)__said.push(s)}).observe(document.querySelector(".pg-week>.notice"),{childList:true,characterData:true,subtree:true})})()');
 const said=re=>ev('__said.filter(s=>'+re+'.test(s))');
 const failed=()=>until('/完成记录没改成/.test(document.querySelector("dialog.pg-week")?.innerText)');
 // 真后端里那件事在别处变了：直接改日程，不动完成记录（后端就是这样）
 const elsewhere=fn=>{const rows=days[6].rows,i=rows.findIndex(x=>x[2]==='写周报');fn(rows,i)};
 // 「写周报」打过勾、有备注，挪到 10:00 时记录写不上，关掉提示
 async function owing(size=PC){
   plan({0:DAY},WEEKLY);
   await go(size);await listen();
   r.broken.add(DONE);
   if(size[0]>820)await pull('写周报',await perMin().then(m=>p=>[p.x,p.y+60*m]));
   else{await tap('写周报');await set('wksMsTime','10:00');await click('#wksMsSave')}
   await failed();await idle();await shut();await rest(150);
   assert.deepEqual(ticks(),[[today,'09:00','写周报','写了两页']]);
 }

 await t.test('勾还没补上，同一页里那件事又被拖、改名、改时间：勾和备注落在最后的位置；关掉页面再开也一样',async()=>{
   for(const [how,start,title] of [['拖','11:00','写周报'],['改名','10:00','写季报'],['改时间','12:00','写周报'],['改名又改时间','12:00','写季报'],['拖回原处','09:00','写周报']])for(const reopen of [false,true]){
     const at=how+(reopen?'，关掉再开':'');
     await owing();
     const m=await perMin();
     if(how==='拖')await pull('写周报',p=>[p.x,p.y+60*m]);
     else if(how==='拖回原处')await pull('写周报',p=>[p.x,p.y-60*m]);
     else{
       await tap('写周报');
       assert.equal(await ev('document.querySelector("dialog.pg-week textarea").value'),'写了两页',at+' 备注看得见');
       if(title!=='写周报')await set('wksEdTitle',title);
       if(start!=='10:00')await set('wksEdTime',start);
       await click('#wksEdSave');
     }
     if(how!=='拖回原处'){await failed();await idle();await shut()} // 回到打勾的位置，勾本来就在，没有要写的
     await rest(150);
     assert.deepEqual(ticks(),[[today,'09:00','写周报','写了两页']],at+' 没写成新的之前，旧的不动');
     r.broken.clear();
     if(reopen)await go(PC,{keep:true});else await sync();
     await until(find(title+' '+start)+'?.classList.contains("done")',at+' 勾跟到最后的位置');
     await paid(at);
     assert.deepEqual(ticks(),[[today,start,title,'写了两页']],at);
     assert.equal(await kept(),0,at);
     await until('!document.querySelector(".pg-week .stray")');
     assert.equal(await count('.pg-week .stray'),0,at);
     assert.deepEqual(lost,[]);
   }
 });

 await t.test('勾还没补上，那件事在别处被挪走、改名、删掉：旧记录和备注一条不动，说一句，留着给看',async()=>{
   for(const [how,change] of [['挪走',(rows,i)=>rows[i]=['11:00','12:00','写周报','flex']],['改名',(rows,i)=>rows[i][2]='写季报'],['删掉',(rows,i)=>rows.splice(i,1)]])for(const reopen of [false,true]){
     const at=how+(reopen?'，关掉再开':'');
     await owing();
     elsewhere(change);
     r.broken.clear();
     if(reopen)await go(PC,{keep:true});else await sync();
     await until('document.querySelector(".pg-week .stray")',at+' 小标记');
     await rest(200);
     assert.deepEqual(ticks(),[[today,'09:00','写周报','写了两页']],at);
     if(!reopen)await until('__said.some(s=>/没跟上/.test(s))',at+' 说一句');
     if(!reopen)assert.deepEqual(await said('/写周报』的完成记录没跟上，请看一眼/'),['『写周报』的完成记录没跟上，请看一眼'],at);
     await sync();await rest(300);
     assert.deepEqual(ticks(),[[today,'09:00','写周报','写了两页']],at+' 再读一次');
     await click('.pg-week .stray');
     assert.match(await box(),/写周报[^]*09:00[^]*备注：写了两页/,at);
     // 照着做一遍：看过了点掉，标记没了，记录还在
     await click('dialog.pg-week .forget');await shut().catch(()=>{});
     await until('!document.querySelector(".pg-week .stray")');
     assert.equal(await kept(),0,at);
     assert.deepEqual(ticks(),[[today,'09:00','写周报','写了两页']],at+' 点掉只是不再提');
   }
   // 别处又挪回来了：接着补上
   await owing();
   elsewhere((rows,i)=>rows[i]=['11:00','12:00','写周报','flex']);
   r.broken.clear();await sync();
   await until('JSON.parse(localStorage.'+MARKS+')[0]?.told==="gone"'); // 小标记早就在了，等它真说过「找不到」再挪回来
   elsewhere((rows,i)=>rows[i]=['10:00','11:00','写周报','flex']);
   r.broken.add(DONE);await ev('__said.length=0');await sync(); // 找着了却写不上：话跟着换，不再说找不到
   await until('__said.some(s=>/还没跟上/.test(s))');
   await click('.pg-week .stray');assert.match(await box(),/会自动补上/);assert.doesNotMatch(await box(),/找不到/);await shut();
   r.broken.clear();await sync();
   await until(find('写周报 10:00')+'?.classList.contains("done")&&!document.querySelector(".pg-week .stray")');
   assert.deepEqual(ticks(),[[today,'10:00','写周报','写了两页']]);
 });

 await t.test('勾还没补上时自己动手：标记完成、撤销、删除都算数，不会又冒出来',async()=>{
   await owing();
   r.broken.clear();
   await tap('写周报');await click('#wksEdDone');
   await until(find('写周报 10:00')+'?.classList.contains("done")');await paid();
   assert.deepEqual(ticks(),[[today,'10:00','写周报','写了两页']],'自己勾上，备注带过去，旧的不留');
   assert.equal(await kept(),0);
   await owing();
   r.broken.clear();
   await tap('写周报');await click('dialog.pg-week .delete');await click('dialog.pg-week .action');
   await until('!document.querySelector("dialog.pg-week")&&!'+find('写周报'));await wiped();await paid();
   assert.deepEqual(ticks(),[],'自己删的，记录一起撤');
   assert.deepEqual([await kept(),await count('.pg-week .stray')],[0,0]);
   // 删掉了、记录没撤成就关掉：说一句，恢复后自己撤完
   plan({0:DAY},WEEKLY);
   await go();r.broken.add(DONE);
   await tap('写周报');await click('dialog.pg-week .delete');await click('dialog.pg-week .action');
   await until('/安排已经删掉，完成记录没撤掉/.test(document.querySelector("dialog.pg-week")?.innerText)');await idle();await shut();
   await until('/还没撤掉，会接着撤/.test(document.querySelector(".pg-week .notice").textContent)');
   r.broken.clear();await sync();
   await until('!document.querySelector(".pg-week .stray")');
   assert.deepEqual([ticks(),await kept()],[[],0]);
   // 新旧位置上各有一条、搬勾一直没成，这时撤勾：两条都撤
   plan({0:DAY},[...WEEKLY,[0,'10:00','写周报','补了图']]);
   await go();
   await ev(`(()=>{const f=fetch;fetch=async(a,o)=>{if(o?.method==='POST'&&String(a.url||a).includes('${DONE}')&&JSON.parse(o.body).carry)throw TypeError('编的：没送到');return f(a,o)}})()`);
   const m=await perMin();
   await pull('写周报',p=>[p.x,p.y+60*m]);
   await failed();await idle();
   assert.equal(log.length,2,'新旧各一条');
   await ev('document.querySelector("dialog.pg-week").close()');await rest();
   await until(find('写周报 10:00')+'?.classList.contains("done")');
   await tap('写周报');await click('#wksEdDone');
   await until('!'+find('写周报 10:00')+'?.classList.contains("done")');await wiped();await sync();await rest();
   assert.deepEqual(ticks(),[]);
 });

 // 第二个页面：同一个网址的内嵌页，本机存的东西是同一份，脚本各跑各的
 const second=async()=>{
   await ev(`new Promise(k=>{const f=document.createElement('iframe');f.id='two';f.style.cssText='position:fixed;left:0;top:0;width:1440px;height:900px;z-index:-1;border:0';f.onload=k;f.src='/#/week';document.body.append(f)})`);
   const doc='document.getElementById("two").contentDocument';
   await until(doc+'.querySelector(".pg-week .board .event")');
   return e=>ev('(document=>'+e+')('+doc+')');
 };
 await t.test('两个页面都开着：一页补好后主人撤掉的勾，另一页不再打回来；各欠一条互不盖掉',async()=>{
   await owing();
   const two=await second();
   await two(find('修自行车')+'.click()'); // 乙开着弹层，手里是旧清单
   r.broken.clear();await sync();
   await until(find('写周报 10:00')+'?.classList.contains("done")');
   await tap('写周报');await click('#wksEdDone');
   await until('!'+find('写周报 10:00')+'.classList.contains("done")');await wiped();
   assert.deepEqual(ticks(),[]);
   await two('document.querySelector("dialog[open]").close()');
   await rest(700);await two('document.querySelector(".pg-week .sync").click()');await rest(700);
   assert.deepEqual(ticks(),[],'主人撤掉的勾被另一页打回来了');
   // 各欠一条
   plan({0:[['09:00','10:00','写周报','flex'],['11:00','12:00','练琴','must'],['16:00','17:00','修自行车','flex']]},[[0,'09:00','写周报','写了两页'],[0,'11:00','练琴','半小时']]);
   await go();
   const other=await second();
   r.broken.add(DONE);
   await tap('写周报');await set('wksEdTitle','写月报');await click('#wksEdSave');await failed();await idle();
   await other(find('练琴')+'.click()');
   await other('(()=>{const e=document.getElementById("wksEdTitle");e.value="练曲子";e.dispatchEvent(new Event("input",{bubbles:true}));document.getElementById("wksEdSave").click()})()');
   await until('/完成记录没改成/.test(document.getElementById("two").contentDocument.querySelector("dialog.pg-week")?.innerText)');
   assert.equal(await kept(),2,'后存的盖掉了先存的');
   r.broken.clear();
   await go(PC,{keep:true});
   await until(find('写月报')+'?.classList.contains("done")&&'+find('练曲子')+'?.classList.contains("done")');await paid();
   assert.deepEqual(ticks().map(x=>x.slice(2)).sort(),[['写月报','写了两页'],['练曲子','半小时']].sort());
   assert.equal(await kept(),0);
 });

 await t.test('补勾的提示：没写成的不提，一直补不上只说一次、留一个小标记，补的时候不挡别的保存',async()=>{
   plan({0:DAY},WEEKLY);
   await go();await listen();
   r.broken.add(EDIT);
   const m=await perMin();
   await pull('写周报',p=>[p.x,p.y+60*m]);
   await until('/时间没改成/.test(document.querySelector("dialog.pg-week")?.innerText)');await idle();await shut();await rest();
   await tap('整理照片');await shut();await rest();
   assert.deepEqual(await said('/完成记录|正在补/'),[],'日程根本没挪，没有什么要补');
   assert.equal(await count('.pg-week .stray'),0);
   for(const size of [PC,[1024,768],PHONE,SIZES[4]]){
     await owing(size);
     await until('document.querySelector(".pg-week .stray")');
     for(let i=0;i<5;i++){await sync();await rest(120)}
     assert.deepEqual(await said('/完成记录/'),['『写周报』的完成记录还没跟上，会接着补'],size.join());
     const b=await rect('document.querySelector(".pg-week .stray")');
     assert.ok(b.w>0&&b.x>=0&&b.x+b.w<=size[0]&&b.y+b.h<=size[1]&&(size[0]>820||b.w>=44&&b.h>=44),size.join()+' '+J(b));
     assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth&&document.querySelector(".pg-week").getBoundingClientRect().bottom<=innerHeight+1'),true,size.join());
     await click('.pg-week .stray');
     assert.match(await box(),/写周报[^]*备注：写了两页/);
     assert.equal(await count('dialog.pg-week .forget'),0,'还在补的不用点掉');
     await shut();
   }
   await owing();
   r.broken.clear();r.hung.add(DONE);
   await sync();await rest(300);
   await pull('修自行车',p=>[p.x,p.y+30*m]);
   await until(find('修自行车 16:30'),'补勾挂住时别的照常存');
   assert.deepEqual(ticks(),[[today,'09:00','写周报','写了两页']]);
 });

 await t.test('上次没读到就新建：先重读再存，不多一条；还读不到就不存',async()=>{
   plan({0:DAY});
   await go();
   await fault(EDIT,'lost');r.broken.add('/api/week');
   const add=async()=>{await click('.pg-week .create');await set('wksNlpIn','18:00 看书');await click('#wksNSave')};
   await add();
   await until('/说不准存上没有/.test(document.querySelector("dialog.pg-week .wks-err").textContent)');
   await idle();await shutAsk();
   await add();
   await until('/读不到最新的日程，先不写/.test(document.querySelector("dialog.pg-week .wks-err")?.textContent)');
   assert.equal(r.posts.length,1,'读不到时不写');
   await idle();r.broken.clear();
   await click('#wksNSave');
   await until('/已经有一件同名的/.test(document.querySelector("dialog.pg-week .wks-err")?.textContent)');
   assert.doesNotMatch(await text('dialog.pg-week .wks-err'),/重试/);
   assert.deepEqual(rowsOf().filter(x=>x.includes('看书')),['18:00 19:00 看书']);
   await idle();await set('wksNlpIn','20:00 看书');await click('#wksNSave');
   await until('!document.querySelector("dialog.pg-week")&&'+find('看书 20:00'));
   assert.equal(rowsOf().length,5);
 });

 await t.test('409 只说一遍怎么办，不接「可以重试」',async()=>{
   plan({0:DAY});
   await go();
   await fault(EDIT,409);
   await tap('修自行车');await set('wksEdTime','15:30');await click('#wksEdSave');
   await until('/刚被改过/.test(document.querySelector("dialog.pg-week .wks-err").textContent)');
   assert.equal(await text('dialog.pg-week .wks-err'),'时间没改成：日程刚被改过，请刷新后再试。');
 });

 const HALF='新位置已经写上，旧位置没删掉。把多的那条删掉，别再挪一次。';
 // 后端回 424：新位置那条已经写上了，旧的还在
 const halfway=async(a='15:30',b='16:30')=>{
   await ev(`(()=>{const f=fetch;__n=0;fetch=async(a,o)=>{if(o?.method!=='POST'||!String(a.url||a).includes(${J(EDIT)}))return f(a,o);__n++;return new Response(JSON.stringify({detail:${J(HALF)}}),{status:424})}})()`);
   days.find(d=>d.date===today).rows.push([a,b,'修自行车','flex']);
 };
 const errText='document.querySelector("dialog.pg-week .wks-err")?.textContent';

 await t.test('424 只写成一半：不说已保存、不叫人重试；重读得慢，一放开就再点也只发一次',async()=>{
   plan({0:DAY});
   await go();
   await tap('修自行车');await set('wksEdTime','15:30');
   await halfway();r.slow['/api/week']=1500;
   await click('#wksEdSave');
   await until(errText);
   assert.equal(await ev(errText),'时间没改成：'+HALF);
   assert.equal(await text('.pg-week .notice'),'');
   await idle();await click('#wksEdSave');
   await until('/已经有一件同名的/.test('+errText+')');
   assert.equal(await ev('__n'),1);
 });

 await t.test('424 以后连重读也失败：保存键锁住、那句话留着、弹层照样能关；换哪个按钮再挪都只发一次',async()=>{
   plan({0:DAY});
   await go();
   await tap('修自行车');await set('wksEdTime','15:30');
   await halfway();r.broken.add('/api/week');
   await click('#wksEdSave');
   await until(errText);await idle();await rest();
   assert.equal(await ev('document.querySelector("#wksEdSave").disabled'),true);
   await click('#wksEdSave');await rest();
   assert.equal(await ev(errText),'时间没改成：'+HALF);
   await click('dialog.pg-week .tomorrow');await idle();await rest();
   assert.equal(await ev(errText),'时间没改成：'+HALF);
   await shutAsk();
   await tap('修自行车');await set('wksEdTime','15:30');await click('#wksEdSave');
   await until(errText);
   assert.equal(await ev(errText),'时间没改成：'+HALF);
   assert.equal(await ev('__n'),1);
 });

 await t.test('拖动只写成一半：弹出来的「重试」再点也只发一次',async()=>{
   plan({0:DAY});
   await go();
   const m=await perMin();
   await halfway('16:30','17:30');
   await pull('修自行车',p=>[p.x,p.y+30*m]);
   await until('document.querySelector("dialog.pg-week")');await rest();
   assert.ok((await box()).includes(HALF));
   await click('dialog.pg-week .action');await idle();await rest();
   assert.equal(await ev('__n'),1);
 });

 await t.test('窄列的字离格子两边至少 2 像素，截短时不淡出半个字；宽列和手机不变',async()=>{
   const chain=(h,...names)=>names.map((n,i)=>[h+':'+String(i*15).padStart(2,'0'),h+':'+String(i*15+15).padStart(2,'0'),n,'must']);
   const day=[...chain('08','把花盆擦干再摆好','练字一页','看书十页'),['10:00','10:30','回邮件','flex'],['12:00','13:30','把阳台收拾干净再浇花最后拍照存进相册里','flex'],['15:00','15:45','写周报','proj'],['15:00','16:00','整理照片','flex'],...chain('17','浇花','倒垃圾','收衣服')];
   plan({'-1':day,0:day,1:day},[[1,'10:00','回邮件']]);
   const LOOK=`[...document.querySelectorAll('.pg-week .event')].filter(e=>e.offsetWidth).flatMap(e=>{const s=e.querySelector('.title span'),r=document.createRange();if(!s.textContent||!s.checkVisibility())return [];r.selectNodeContents(s);const b=e.getBoundingClientRect(),k=[...r.getClientRects()].filter(x=>x.width>1);return [{name:e.item.title,shown:s.textContent,cut:s.textContent!==e.item.short,fade:getComputedStyle(s).maskImage!=='none',wide:!!e.closest('.wide,.phone'),left:+(Math.min(...k.map(x=>x.left))-b.left).toFixed(1),right:+(b.right-Math.max(...k.map(x=>x.right))).toFixed(1)}]})`;
   for(const size of SIZES){
     await go(size);
     const all=await ev(LOOK),narrow=all.filter(x=>!x.wide);
     assert.deepEqual(narrow.filter(x=>x.left<2||x.right<2),[],size.join()+' 顶到边');
     assert.deepEqual(all.filter(x=>x.fade),[],size.join()+' 不许淡出半个字');
     if(size[0]>820)assert.ok(narrow.some(x=>x.cut&&x.name==='把花盆擦干再摆好')&&narrow.some(x=>!x.cut),size.join()+' 两种都量到了');
   }
 });

 await t.test('很长的标题：过期卡每条两行、放不下写还有几件，整页不往下滑，还有不竖排',async()=>{
   const WIDE=[[1440,900],[1366,768],[1280,800],[1180,800],[1024,768],[900,800],[860,800]];
   const long=i=>`【单盆单午·3-0${i%9} 阳台课】盆栽养护记录整理 浇水 第二轮前半（第 1 格：从头回想 18 种常见病虫害、打蔫和烂根，每个样子用自己的话说一句，75 分钟，进养护专聊）第 ${i} 盆`;
   // n 件过期：摊在本周前几天和今天上午；下一件 16:05 开始，离 14:30 正好 1 小时 35 分
   const rows=n=>{
     const out={0:[['16:05','17:30',long(90),'flex']]};
     for(let i=0;i<n;i++)(out[-(i%3)]??=[]).push([String(8+(i>>2)).padStart(2,'0')+':'+['00','15','30','45'][i%4],String(9+(i>>2)).padStart(2,'0')+':00',long(i),'flex']);
     return out;
   };
   const SEE=`(()=>{const lines=n=>{const r=document.createRange();r.selectNodeContents(n);return new Set([...r.getClientRects()].filter(x=>x.width>1).map(x=>Math.round(x.top))).size};
     const card=document.querySelector('.pg-week .backlog'),cb=card.getBoundingClientRect(),entries=[...card.querySelectorAll('.entry')].filter(e=>e.checkVisibility());
     return {scroll:document.scrollingElement.scrollHeight-innerHeight,
       over:[...document.querySelectorAll('.pg-week .side>.k-card')].map(c=>c.scrollHeight-c.clientHeight),
       out:entries.filter(e=>{const b=e.getBoundingClientRect();return b.bottom>cb.bottom+.5||b.height<44}).length,
       shown:entries.length,
       tall:entries.map(e=>{const n=e.querySelector('.name');return Math.round(n.getBoundingClientRect().height/parseFloat(getComputedStyle(n).lineHeight))}).filter(k=>k>2),
       font:[...new Set(entries.map(e=>getComputedStyle(e.querySelector('.name')).fontSize))],
       full:entries.every(e=>/^【/.test(e.title)&&e.title.includes(e.querySelector('.name').textContent)&&!/[（(]/.test(e.querySelector('.name').textContent)&&!/^【/.test(e.querySelector('.name').textContent)&&e.getAttribute('aria-label').includes(e.title)),
       more:card.querySelector('.more')?.textContent??'',
       wrapped:[...document.querySelectorAll('.pg-week .live .remaining')].filter(e=>e.checkVisibility()).flatMap(e=>[...e.childNodes].filter(n=>n.nodeType===3||n.checkVisibility()).filter(n=>lines(n)>1).map(n=>n.textContent))}})()`;
   for(const n of [0,1,3,12]){
     plan(rows(n));
     for(const size of [...WIDE,[1440,1400]]){
       await go(size);
       const see=await ev(SEE),at=size.join()+' 过期 '+n+' '+J(see);
       assert.match(await text('.backlog'),new RegExp('过期未勾 '+n),at);
       assert.ok(see.scroll<=2&&see.over.every(k=>k<=1)&&!see.out,at);
       assert.deepEqual([see.tall,see.wrapped],[[],[]],at);
       assert.ok(await ev('[...document.querySelectorAll(".pg-week .wide .live .remaining")].some(e=>e.checkVisibility())'),'主卡的时间还在：'+at);
       assert.ok(see.full&&(!n||see.font.join()==='14px'),at);
       assert.equal(see.more,n>see.shown?'还有 '+(n-see.shown)+' 件':'',at);
       assert.ok(see.shown>=Math.min(n,1),'至少放一条：'+at);
       if(size[1]>=1400)assert.ok(see.shown>=Math.min(n,6),'高屏多放几条：'+at);
     }
   }
   plan(rows(12));
   await go([1280,800]);
   await click('.pg-week .backlog .more');
   assert.equal(await count('dialog.pg-week .entry'),12);
   assert.ok((await box()).includes(long(11)),'明细里看得到全名');
   // 窗口缩矮又放高：条数跟着变，「还有几件」跟着对
   await key('Escape');await until('!document.querySelector("dialog.pg-week")');
   for(const h of [1400,768,1400]){
     await cdp.send('Emulation.setDeviceMetricsOverride',{width:1280,height:h,deviceScaleFactor:1,mobile:false});await rest(300);
     const see=await ev(SEE);
     assert.equal(see.shown+ +(see.more.match(/\d+/)?.[0]??0),12,h+' '+J(see));
     assert.ok(see.scroll<=2,h+' '+J(see));
   }
 });

 // 过期卡的焦点和条数：n 件过期摊在本周前几天和今天上午，下一件 16:05
 const PILE=i=>`【单盆单午·3-0${i%9} 阳台课】盆栽养护记录整理 浇水 第二轮前半（第 1 格：从头回想 18 种常见病虫害和烂根）第 ${i} 盆`;
 const pile=n=>{const out={0:[['16:05','17:30',PILE(90),'flex']]};for(let i=0;i<n;i++)(out[-(i%3)]??=[]).push([String(8+(i>>2)).padStart(2,'0')+':'+['00','15','30','45'][i%4],String(9+(i>>2)).padStart(2,'0')+':00',PILE(i),'flex']);return out};
 const tall=async h=>{await cdp.send('Emulation.setDeviceMetricsOverride',{width:1280,height:h,deviceScaleFactor:1,mobile:false});await rest(300)};
 const SHOWN='[...document.querySelectorAll(".pg-week .backlog .entry")].filter(e=>e.checkVisibility()).length';
 const OVER='[...document.querySelectorAll(".pg-week .side,.pg-week .side>.k-card")].map(c=>c.scrollHeight-c.clientHeight)';
 const AT='(()=>{const a=document.activeElement,l=[...document.querySelectorAll(".pg-week .backlog .entry")];return a.matches(".backlog .more")?"还有":l.includes(a)?"第"+(l.indexOf(a)+1)+"条":a.matches(".day")?"日头":a.tagName})()';
 const minute=async()=>{await ev('document.querySelector(".pg-week .backlog").dataset.old=1;__at+=6e4');await until('!document.querySelector(".pg-week .backlog").dataset.old')};

 await t.test('过期卡：高屏放得多、矮屏放得少，右栏和上面那张卡都不溢出；一条都放不下写「看这 N 件」',async()=>{
   plan(pile(12));
   await go([1280,800]);
   const seen=[];
   for(const h of [1400,768,1400]){
     await tall(h);
     seen.push(await ev(SHOWN));
     assert.ok((await ev(OVER)).every(k=>k<=1),h+' '+await ev(OVER));
   }
   assert.ok(seen[0]>seen[1]&&seen[2]===seen[0],J(seen));
   plan(pile(3));
   await go([1280,600]);
   assert.equal(await ev(SHOWN),0);
   assert.equal(await text('.backlog .more'),'看这 3 件');
 });

 await t.test('焦点停在「还有」上：过一分钟、改高度、按钮收起都不掉；被收起的那条转到「还有」；别处的焦点不抢',async()=>{
   plan(pile(3));
   await go([1280,800]);
   await ev('document.querySelector(".pg-week .backlog .more").focus()');
   await minute();assert.equal(await ev(AT),'还有','过一分钟');
   await tall(801);assert.equal(await ev(AT),'还有','改 1px');
   await tall(1400);assert.equal(await ev(AT),'第3条','按钮收起落到最后一条');
   await tall(800);assert.equal(await ev(AT),'还有','正停着的那条被收起');
   await ev('document.querySelector(".pg-week .day").focus()');
   await tall(801);await tall(1400);await minute();
   assert.equal(await ev(AT),'日头');
   // 按钮是在重画时收起的：别处勾掉了两件
   await tall(800);
   await ev('document.querySelector(".pg-week .backlog .more").focus()');
   for(const k in days)days[k].rows=days[k].rows.filter(x=>x[2]!==PILE(1)&&x[2]!==PILE(2));
   for(const s of r.streams)s.write('data: {"kind":"schedule"}\n\n');
   await until(SHOWN+'===1');
   assert.equal(await ev(AT),'第1条','重画时按钮收起');
   // 重画后原来那条排到放不下的位置：多出几件更早的
   plan(pile(12));
   await go([1280,800]);
   const n=await ev(SHOWN);
   await ev('[...document.querySelectorAll(".pg-week .backlog .entry")]['+(n-1)+'].focus()');
   days[2].rows.push(['07:00','07:30',PILE(50),'flex'],['07:30','08:00',PILE(51),'flex']);
   for(const s of r.streams)s.write('data: {"kind":"schedule"}\n\n');
   await until('/过期未勾 14/.test(document.querySelector(".pg-week .backlog").innerText)');
   assert.equal(await ev(AT),'还有','重画后被挤出去');
 });

 await t.test('主卡：看得见的「还有」和时间在同一行',async()=>{
   // 两件撞在同一时间，主卡只有半列宽
   plan({0:[['16:05','18:30','写周报','flex'],['16:05','18:30','整理照片','flex']]});
   let both=0;
   for(const size of [[1440,900],[1366,768],[1280,800],[1180,800],[1024,768],[900,800],[860,800]])for(const hour of [14.5,8]){
     await go(size,{hour});
     const bad=await ev(`[...document.querySelectorAll('.pg-week .wide .live .remaining')].filter(e=>e.checkVisibility()).flatMap(e=>{const k=[...e.childNodes].filter(n=>n.nodeType===3?n.textContent.trim():n.checkVisibility()).map(n=>{const r=document.createRange();r.selectNodeContents(n);const c=[...r.getClientRects()].filter(x=>x.width>1);return {t:n.textContent,lines:new Set(c.map(x=>Math.round(x.top))).size,top:Math.min(...c.map(x=>x.top)),bottom:Math.max(...c.map(x=>x.bottom))}});window.__both=k.length>1;return k.filter((x,i)=>x.lines>1||i&&(x.top>=k[0].bottom-1)).map(x=>x.t)})`);
     assert.deepEqual(bad,[],size.join()+' '+hour);
   }
 });

 // ---- 上线后小修：别把勾和备注弄丢 ----
 // 假后端把写接口改成了 GET：上一条测试挂住没回的同一个网址，会让后来一样的请求在浏览器缓存里排队
 await cdp.send('Network.enable');await cdp.send('Network.setCacheDisabled',{cacheDisabled:true});
 const write=v=>ev('document.querySelector("dialog.pg-week textarea").value='+J(v));
 const later=()=>ev('__at+=12e4'); // 刚写的也许还在路上，过一分钟才丢开；拨快两分钟

 await t.test('没挪成，又在那个位置新建同名的并勾上：两件的勾和备注各归各的',async()=>{
   for(const undo of [false,true]){
     plan({0:DAY},WEEKLY);
     await go();
     const m=await perMin();
     r.broken.add(EDIT);
     await pull('写周报',p=>[p.x,p.y+60*m]);
     await until('/时间没改成/.test(document.querySelector("dialog.pg-week")?.innerText)');await idle();await shut();
     r.broken.clear();
     await click('.pg-week .create');await set('wksNlpIn','10:00 写周报');await click('#wksNSave');
     await until('!document.querySelector("dialog.pg-week")&&'+find('写周报 10:00'));await idle();
     await tap('写周报 10:00');await write('新的一份');await click('#wksEdDone');
     await until(find('写周报 10:00')+'?.classList.contains("done")');await idle();await rest();
     const both=[[today,'09:00','写周报','写了两页'],[today,'10:00','写周报','新的一份']];
     assert.deepEqual(ticks(),both,'勾新的那件');
     if(undo){
       await tap('写周报 09:00');await click('#wksEdDone');
       await until('!'+find('写周报 09:00')+'.classList.contains("done")');await idle();
     }
     await later();await sync();await paid();await rest();
     assert.deepEqual(ticks(),both.slice(+undo),undo?'只撤原来那件的':'过一分钟再读');
   }
 });

 await t.test('新位置已经有勾：旧备注并过去才撤旧的，两句都在、不重复；中途断在哪一步都能接着补',async()=>{
   const at10=note=>log=[...log,{kind:'done',day:today,start:'10:00',title:'写周报',note}];
   const cases=[['补了图',[],'写了两页；补了图'],[null,[],'写了两页'],['写了两页，又补了图',[],'写了两页，又补了图'],
     ...[['drop'],['ok','drop'],['ok','ok','drop'],['lost','lost','lost']].map(how=>['补了图',how,'写了两页；补了图'])];
   for(const [note,how,want] of cases)for(const reopen of [false,true]){
     const name=J([note,how,reopen]);
     await owing();at10(note);
     r.broken.clear();await fault(DONE,...how);
     await sync();await rest(500);
     if(reopen)await go(PC,{keep:true});else await sync();
     await paid(name);
     assert.deepEqual(ticks(),[[today,'10:00','写周报',want]],name);
   }
   // 同样的事，接着又挪了一次
   await owing();at10('补了图');r.broken.clear();
   const m=await perMin();
   await pull('写周报',p=>[p.x,p.y+60*m]);
   await until(find('写周报 11:00')+'?.classList.contains("done")');await paid();
   assert.deepEqual(ticks(),[[today,'11:00','写周报','写了两页；补了图']]);
   // 自己在框里改过的，以改过的为准，旧的那句不再拼回来
   await owing();r.broken.clear();
   await tap('写周报');await write('改成三页');await click('#wksEdDone');
   await until(find('写周报 10:00')+'?.classList.contains("done")');await paid();
   assert.deepEqual(ticks(),[[today,'10:00','写周报','改成三页']]);
 });

 await t.test('补勾的途中又挪了一次、这次的勾没写上：待补的那条还在，之后补到最后的位置',async()=>{
   for(const reopen of [false,true]){
     await owing();
     r.broken.clear();await fault(DONE,'hold','drop');
     await sync();
     await until('window.__free');
     const m=await perMin();
     await pull('写周报',p=>[p.x,p.y+60*m]);
     for(let i=0;i<200&&!rowsOf().includes('11:00 12:00 写周报');i++)await rest(25);
     await ev('__free()');
     await failed();await idle();
     assert.equal(await kept(),1,'待补的那条没了');
     await ev('document.querySelector("dialog.pg-week").close()');await rest();
     if(reopen)await go(PC,{keep:true});
     await until(find('写周报 11:00')+'?.classList.contains("done")');await paid();await rest();
     assert.deepEqual(ticks(),[[today,'11:00','写周报','写了两页']]);
   }
 });

 await t.test('删除没收到回音就关掉：删成了的连勾一起撤；没删成的勾和备注不动',async()=>{
   const remove=async()=>{await tap('写周报');await click('dialog.pg-week .delete');await click('dialog.pg-week .action')};
   for(const [how,gone] of [['lost',true],['drop',false]])for(const reopen of [false,true]){
     const at=how+(reopen?'，关掉再开':'');
     plan({0:DAY},WEEKLY);
     await go();
     await fault(EDIT,how);r.broken.add('/api/week');
     await remove();
     await until('/说不准删掉没有/.test(document.querySelector("dialog.pg-week")?.innerText)');await idle();await shut();
     // idle 只等到写完，报错和关框触发的重读还在路上。等离线按钮画好再恢复接口。
     if(!reopen)await until('document.querySelector(".pg-week .offline button")');
     r.broken.clear();
     if(reopen)await go(PC,{keep:true});else await click('.pg-week .offline button');
     if(!gone){await rest();assert.equal(log.length,1,at);await later();await sync()}
     await paid(at);
     assert.deepEqual(ticks(),gone?[]:[[today,'09:00','写周报','写了两页']],at);
     assert.equal(rowsOf().some(x=>x.includes('写周报')),!gone,at);
   }
   // 还在等回音，页面就关了
   plan({0:DAY},WEEKLY);
   await go();await fault(EDIT,'hold');
   await remove();await until('window.__free');
   await go(PC,{keep:true});await paid();
   assert.deepEqual(ticks(),[]);
   // 明确没删成：待补清单照原样，之后别处挪走了也不误撤
   plan({0:DAY},WEEKLY);
   await go();r.why[EDIT]='编的：这天不能改';
   await remove();
   await until('/没删掉/.test(document.querySelector("dialog.pg-week")?.innerText)');await idle();
   assert.equal(await kept(),0);
   await shut();r.why={};
   elsewhere((rows,i)=>rows[i]=['11:00','12:00','写周报','flex']);
   await sync();await rest(500);
   assert.deepEqual(ticks(),[[today,'09:00','写周报','写了两页']],'误撤了');
   // 本来就有一条待补：没删成，照常补到新位置
   await owing();
   r.why[EDIT]='编的：这天不能改';
   await remove();
   await until('/没删掉/.test(document.querySelector("dialog.pg-week")?.innerText)');await idle();await shut();
   r.why={};r.broken.clear();await sync();
   await until(find('写周报 10:00')+'?.classList.contains("done")');await paid();
   assert.deepEqual(ticks(),[[today,'10:00','写周报','写了两页']]);
 });

 await t.test('找不到挪去哪的小标记：照它说的做一遍，勾上了、标记也收得掉',async()=>{
   await owing();
   elsewhere((rows,i)=>rows[i]=['11:00','12:00','写周报','flex']);
   r.broken.clear();await sync();
   await until('/请看一眼/.test(document.querySelector(".pg-week .notice").textContent)');
   await click('.pg-week .stray');
   assert.match(await box(),/去那件上再勾一次，勾好后回这里点「不再提醒」/);
   await shut();
   await tap('写周报 11:00');await click('#wksEdDone');
   await until(find('写周报 11:00')+'?.classList.contains("done")');await idle();
   await click('.pg-week .stray');await click('dialog.pg-week .forget');
   await until('!document.querySelector(".pg-week .stray")');
   assert.equal(await kept(),0);
 });

 // 到主页去：同一份日程和完成记录，本机存的东西留着；钟拨到 9 点，10:00 那件还没过期
 const home=async()=>{r.api['/api/today']={rows:days[6].rows};await r.open(PC,{hash:'#/',keep:true,hour:9});await until(CHECK)};
 const CHECK='[...document.querySelectorAll(".hm-today .k-row")].find(e=>e.textContent.includes("10:00"))?.querySelector(".k-check")';
 const tickHome=async(on,n)=>{await until(CHECK+'.getAttribute("aria-checked")==='+J(String(!on)));await ev(CHECK+'.click()');for(let i=0;i<200&&logs().length<n;i++)await rest(25);await rest(300)};
 const list=()=>ev('localStorage.'+MARKS);

 await t.test('主页勾了又撤：回周计划不再补回来；没撤成、没挪成的，勾和清单都原样留着',async()=>{
   await owing();
   const other={id:7,from:{day:plus(today,-1),start:'12:00',title:'练琴'},note:'半小时',spots:[{day:today,start:'13:00',title:'练琴'}],at:1};
   const add=()=>ev('localStorage.'+MARKS+'=JSON.stringify([...JSON.parse(localStorage.'+MARKS+'),'+J(other)+'])');
   await add();
   r.broken.clear();
   await home();
   let n=logs().length;
   await tickHome(true,++n);
   assert.equal(log.length,2);
   // 撤勾没存上：清单一个字不变
   const was=await list();
   r.broken.add(DONE);
   await ev(CHECK+'.click()');await until('/没改成/.test(document.querySelector(".k-toast.open")?.textContent)');await rest();
   assert.equal(await list(),was,'没存上却动了清单');
   assert.equal(log.length,2);
   r.broken.clear();
   await tickHome(false,++n);await wiped();
   assert.deepEqual(ticks(),[],'老位置上那份一起撤');
   assert.equal(await list(),was,'清单归周计划管，主页不动它');
   await go(PC,{keep:true});await paid();await rest();
   assert.deepEqual(ticks(),[],'又补回来了');
   assert.equal(await count('.event.done'),0);
   // 没挪成，10:00 是后来新建的另一件：在主页勾了又撤，原来那件和它那条都不动
   plan({0:DAY},WEEKLY);
   await go();
   const m=await perMin();
   r.broken.add(EDIT);
   await pull('写周报',p=>[p.x,p.y+60*m]);
   await until('/时间没改成/.test(document.querySelector("dialog.pg-week")?.innerText)');await idle();await shut();
   r.broken.clear();
   days[6].rows.push(['10:00','11:00','写周报','flex']);
   const kept0=await list();
   await home();
   n=logs().length;
   await tickHome(true,++n);await tickHome(false,++n);
   assert.deepEqual(ticks(),[[today,'09:00','写周报','写了两页']]);
   assert.equal(await list(),kept0);
 });

 await t.test('删掉了、勾还欠着没撤：日程里没有那天就不动、清单留着，查得到了再撤；早就翻过去的日子也一样',async()=>{
   for(const n of [0,-20]){
     const day=()=>n?far[0]:days.find(d=>d.date===today);
     plan({0:DAY.slice(1)},[[n,'09:00','写周报','写了两页']]);
     if(!n)Object.assign(day(),{source:null,rows:[]});
     await go();
     await ev('localStorage.'+MARKS+'='+J(J([{id:1,from:{day:plus(today,n),start:'09:00',title:'写周报'},note:'写了两页',spots:[],at:1,drop:true}])));
     await listen();
     await sync();
     await until('__said.some(s=>/还没撤掉，会接着撤/.test(s))');
     await sync();await rest();
     assert.deepEqual([ticks().length,await kept(),(await said(/会接着撤/)).length],[1,1,1],n+'：没动，还留着，只说一次');
     assert.ok(logs().length<=2,'不自己转圈');
     n?far.push({date:plus(today,n),source:'plan',rows:[]}):Object.assign(day(),{source:'plan'});
     await sync();await paid(n);
     assert.deepEqual(ticks(),[],n+'：查得到了就撤');
     assert.ok(logs().every(b=>!b.done&&b.carry),'一直是接着补，不冒充主人点的');
   }
   // 回包丢了、勾其实还在：不当撤成了
   plan({0:DAY.slice(1)},[[0,'09:00','写周报','写了两页']]);
   await go();await fault(DONE,'drop');
   await ev('localStorage.'+MARKS+'='+J(J([{id:1,from:{day:today,start:'09:00',title:'写周报'},note:null,spots:[],at:1,drop:true}])));
   await sync();await rest();
   assert.deepEqual([ticks().length,await kept()],[1,1]);
   await sync();await paid();
   assert.deepEqual(ticks(),[]);
 });

 // ---- 几个页面同时动同一条：手机用局域网地址打开时浏览器不给排队，全靠后端一步做完 ----
 // 让某一页停在搬勾的请求前，叫 __go() 才发；die：发出去以后这一页就没了下文，和正好被关掉一样
 const TWO='document.getElementById("two").contentWindow';
 const halt=(win,die)=>ev(`(w=>{const f=w.fetch;w.__go=null;w.fetch=async(a,o)=>{
   if(w.__go||o?.method!=='POST'||!String(a.url||a).includes('${DONE}')||!JSON.parse(o.body).carry)return f(a,o);
   await new Promise(k=>w.__go=k);
   const x=await f(a,o);if(${!!die})await new Promise(()=>{});return x}})(${win})`);
 const pair=async()=>{
   plan({0:[['10:00','11:00','写周报','flex'],['16:00','17:00','修自行车','flex']]},[[0,'09:00','写周报','写了两页'],[0,'10:00','写周报','补了图']]);
   await go();await second();
   await ev('localStorage.'+MARKS+'=JSON.stringify([{id:1,from:{day:'+J(today)+',start:"09:00",title:"写周报"},note:"写了两页",spots:[{day:'+J(today)+',start:"10:00",title:"写周报"}],at:1}])');
   await halt(TWO,true);
   await ev(TWO+'.document.querySelector(".pg-week .sync").click()');await until(TWO+'.__go');
 };
 // 第二页那一下搬勾这时才到，到了页面就关掉
 const strike=async()=>{const n=logs().length;await ev(TWO+'.__go()');for(let i=0;i<200&&logs().length===n;i++)await rest(25);assert.deepEqual([logs()[n].carry,logs()[n].start],[true,'10:00']);await ev('document.getElementById("two").remove()')};
 await t.test('两页同时补同一条，一页发出去就关掉：先到后到都一样，勾和两句备注都还在、不重复',async()=>{
   await pair();
   await sync();await paid(); // 第二页还停在半路，这一页不用等它
   await strike();await rest();await sync();await rest();
   assert.deepEqual(ticks(),[[today,'10:00','写周报','写了两页；补了图']],'后到');
   await pair();
   await strike();
   assert.equal(await kept(),1,'那一页关了，清单还没划掉');
   await sync();await paid();await rest();
   assert.deepEqual(ticks(),[[today,'10:00','写周报','写了两页；补了图']],'先到');
   // 第二页的搬勾晚到，这中间主人已经把勾撤了：不又冒出来
   await pair();
   await tap('写周报');await click('#wksEdDone');await wiped();await idle();
   await strike();await sync();await rest();
   assert.deepEqual([ticks(),await kept()],[[],0],'撤掉的又冒出来');
   // 发出去之前，别处改了新位置上的备注：并上改过的那句
   await pair();await ev('document.getElementById("two").remove()');
   await halt('window');await sync();await until('window.__go');
   log=log.map(x=>x.start==='10:00'?{...x,note:'别处写的'}:x);
   await ev('__go()');await paid();
   assert.deepEqual(ticks(),[[today,'10:00','写周报','写了两页；别处写的']]);
 });

 // 挪到 10:00、勾没跟上，到主页把 10:00 勾上
 const homeOwing=async()=>{await owing();r.broken.clear();await home();const n=logs().length+1;await tickHome(true,n);assert.equal(log.length,2);return n+1};
 await t.test('主页撤勾没成：说一声，新旧两处都不动；再撤一次两处一起没，不撤就由周计划接着补',async()=>{
   for(const how of ['没送到，再撤一次','日程读不了，再撤一次','没送到，回周计划']){
     const n=await homeOwing();
     if(how.startsWith('日程'))r.why[DONE]='日程暂时读不了';else await fault(DONE,'drop');
     await ev(CHECK+'.click()');await until('/没改成/.test(document.querySelector(".k-toast.open")?.textContent)');await rest();
     assert.deepEqual(ticks().map(x=>x[1]).sort(),['09:00','10:00'],how);
     assert.equal(await kept(),1,how);
     r.why={};
     const again=how.includes('再撤');
     if(again){await tickHome(false,n);assert.deepEqual(ticks(),[],how)}
     await go(PC,{keep:true});await paid(how);await rest();
     assert.deepEqual(ticks(),again?[]:[[today,'10:00','写周报','写了两页']],how);
     assert.equal(await count('.event.done'),+!again,how);
   }
 });
 await t.test('主页撤勾，原位置在 6 天以外、日程里读不到：说不准还在不在，那天的勾不动',async()=>{
   plan({0:[['10:00','11:00','写周报','flex']]},[[-8,'09:00','写周报','写了两页']]);
   await go();
   await ev('localStorage.'+MARKS+'='+J(J([{id:1,from:{day:plus(today,-8),start:'09:00',title:'写周报'},note:'写了两页',spots:[{day:today,start:'10:00',title:'写周报'}],at:1}])));
   await home();await tickHome(true,1);await tickHome(false,2);
   assert.deepEqual(ticks(),[[plus(today,-8),'09:00','写周报','写了两页']]);
   await go(PC,{keep:true});await rest(700);
   assert.deepEqual(ticks(),[[plus(today,-8),'09:00','写周报','写了两页']]);
   assert.equal(await kept(),0);
 });
 await t.test('主页撤勾时，开着的周计划正补到一半：撤掉的勾不又冒出来',async()=>{
   await homeOwing();
   log=log.map(x=>x.start==='10:00'?{...x,note:'补了图'}:x);
   await ev('localStorage.__was=localStorage.'+MARKS+';localStorage.'+MARKS+'="[]"');
   await second();
   await ev('localStorage.'+MARKS+'=localStorage.__was');
   await halt(TWO);
   await ev(TWO+'.document.querySelector(".pg-week .sync").click()');await until(TWO+'.__go');
   await ev(CHECK+'.click()');await rest(700);
   await ev(TWO+'.__go()');await rest(1500);await paid();
   assert.deepEqual(ticks(),[]);
 });

 // ---- 看不清的几处 ----
 await t.test('【…】前缀：格子、主卡、过期卡、手机列表先露正文；详情、悬停、读屏仍是全名；只有前缀的照旧',async()=>{
   const A='【单盆单午·花艺课】修剪月季',B='【阳台课】复习 换盆',C='【只有前缀】',D='【灯光课】布光；第一步；第二步',E='【阳台课】早上浇水';
   plan({'-1':[['09:00','10:30',A,'proj']],0:[['09:00','10:30',C,'proj'],['14:00','15:30',B,'proj'],['17:00','18:30',D,'proj']],1:[['09:00','10:30',A,'proj'],['11:00','12:30',C,'proj']],2:[['09:00','10:30',E,'class']]});
   for(const size of [[1912,914],[1440,900],[1280,800]]){
     await go(size);
     const see=await ev(`[...document.querySelectorAll('.pg-week .weekTrack .event')].map(e=>[e.querySelector('.title span').textContent,e.item.title,e.querySelector('.sr').textContent.includes(e.item.title),e.matches('.live')])`),at=size.join()+' '+J(see);
     const body={[A]:'修剪月季',[B]:'复习 换盆',[C]:C,'【灯光课】布光':'布光',[E]:'早上浇水'};
     assert.equal(see.length,7,at);
     for(const [shown,title,read] of see){assert.ok(shown.length>1&&body[title].startsWith(shown),shown+'：'+at);assert.ok(read,at)}
     assert.deepEqual(see.filter(x=>x[3]).map(x=>x[0]),['复习 换盆'],'主卡：'+at);
     assert.deepEqual((await ev(`[...document.querySelectorAll('.pg-week .backlog .entry')].map(e=>[e.querySelector('.name').textContent,e.title,e.getAttribute('aria-label').includes(e.title)])`)).sort(),[['修剪月季',A,true],[C,C,true]].sort(),size.join());
   }
   const b=await rect(find(A,'.wide ~ .column .weekTrack .event'));
   await mouse('mouseMoved',b.x+b.w/2,b.y+b.h/2,{buttons:0});await until('document.body.innerText.includes('+J(A)+')');
   await tap(D.slice(0,7));
   assert.ok((await box()).includes('【灯光课】布光'),await box());
   await key('Escape');await until('!document.querySelector("dialog.pg-week")');await rest();
   await click('.pg-week .backlog .late');
   assert.ok((await box()).includes(A),'过期明细里是全名');
   await go(PHONE);
   assert.deepEqual(await ev(`[...document.querySelectorAll('.pg-week .phone .event')].map(e=>[e.querySelector('.title span').textContent,e.querySelector('.sr').textContent.includes(e.item.title)])`),[[C,true],['复习 换盆',true],['布光',true]]);
 });

 await t.test('存成「灵活」的健身归健身，时长也算进去；打电话和别的灵活事照旧归私事',async()=>{
   plan({0:[['08:00','09:00','健身：背和二头','flex'],['10:00','10:30','给教练打电话约健身','flex'],['16:00','18:00','修自行车','flex']]});
   await go();
   assert.deepEqual(await ev('[...document.querySelectorAll(".wide .weekTrack .event")].map(e=>[e.item.title,e.className.match(/wks-cat-(\\w+)/)[1]])'),[['健身：背和二头','sport'],['给教练打电话约健身','perso'],['修自行车','perso']]);
   const row=label=>ev('[...document.querySelectorAll(".energy .filter")].find(b=>b.textContent.includes('+J(label)+')).textContent.replace(/\\s+/g," ")');
   assert.match(await row('健身'),/\/ 1 h/);
   assert.match(await row('私事'),/\/ 2\.5 h/);
 });

 await t.test('这周用时：过期卡放满时最后一类离卡片下沿至少 12 像素，六类不叠、图标不出行',async()=>{
   for(const [n,name] of [[3,'长'],[4,'短'],[5,'短'],[12,'长']]){
     const rows=pile(n);
     if(name==='短')for(const list of Object.values(rows))for(const x of list)x[2]='浇花 '+x[0];
     plan(rows);
     await go([1912,914]);
     for(const [w,h] of [[1912,914],[1912,880],[1912,840],[1912,790],[1440,900],[1280,800],[1280,720],[1024,768]]){
       await cdp.send('Emulation.setDeviceMetricsOverride',{width:w,height:h,deviceScaleFactor:1,mobile:false});await rest(200);
       const see=await ev(`(()=>{const c=document.querySelector('.pg-week .energy').getBoundingClientRect(),f=[...document.querySelectorAll('.pg-week .energy .filter')].map(e=>[e.getBoundingClientRect(),e.querySelector('.k-icon').getBoundingClientRect()]);return {gap:c.bottom-f.at(-1)[0].bottom,row:f[0][0].height,icon:[f[0][1].width,f[0][1].height],bad:f.filter(([r,i],k)=>k&&r.top<f[k-1][0].bottom-.5||i.top<r.top-.5||i.bottom>r.bottom+.5).length}})()`),at=[w,h,n,name].join()+' '+J(see);
       assert.ok(see.gap>=12&&!see.bad&&see.row>=23.5,at);
       assert.ok(Math.abs(see.icon[0]-see.icon[1])<1&&see.icon[0]>=23.5&&see.icon[0]<=32.5,'图标是方的：'+at);
       assert.ok((await ev(OVER)).every(k=>k<=1)&&await ev(SHOWN)>0,at);
     }
   }
 });

 await t.test('矮块的字上下居中，不顶着格子上沿',async()=>{
   const day=[['07:00','07:05','称体重','must'],['07:00','07:30','早饭','life'],['09:00','09:15','练字','must'],['11:00','11:15','称体重记下来','must'],['11:00','11:15','看书','must'],['17:00','17:15','浇花','must'],['17:15','17:30','倒垃圾','must']];
   for(const weekday of [3,7]){
     plan({'-1':day,0:day},[],weekday);
     for(const size of [[1912,914],...SIZES.slice(0,3)]){
       await go(size);
       const see=await ev(`[...document.querySelectorAll('.pg-week .weekTrack .event.tiny:not(.live)')].map(e=>{const q=document.createRange();q.selectNodeContents(e.querySelector('.title span'));const k=[...q.getClientRects()].filter(x=>x.width>1),b=e.getBoundingClientRect(),c=getComputedStyle(e);return [e.item.title,Math.min(...k.map(x=>x.top))-b.top-parseFloat(c.borderTopWidth),b.bottom-parseFloat(c.borderBottomWidth)-Math.max(...k.map(x=>x.bottom)),e.querySelector('.title span').textContent]})`);
       assert.ok(see.length>=10,size.join()+' '+J(see));
       assert.deepEqual(see.filter(([,up,down])=>up<0||down<0||Math.abs(up-down)>1.5),[],weekday+' '+size.join());
       if(size[0]>=1440)assert.ok(see.filter(x=>x[0]==='称体重记下来').every(x=>x[3]===x[0]),'窄列照旧排两行、不少字：'+size.join()+' '+J(see));
     }
   }
 });
});
