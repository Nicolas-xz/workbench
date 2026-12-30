import {h,card,icon,topBar,tip,dial,sheet,holdUnsaved,span,clock,hideTip} from '../kit.js'
import {every,live,onLeave,foldButton} from '../app.js'
import {load,ymd,kit,WEEK} from '../plan.js'
import {shown,tidy,minutes,postJson} from '../ui.js'
import {goLinks} from '../golinks.js'
import {norm} from '../calendar.js'

const el=(cls,...kids)=>h('div',{class:cls},kids)
const btn=(cls,label,onclick,...kids)=>h('button',{class:cls,type:'button','aria-label':label,onclick},kids.length?kids:label)
const hm=m=>clock(m%1440).padStart(5,'0')
const mins=s=>+s.slice(0,2)*60 + +s.slice(3)
const hours=m=>+(m/60).toFixed(1)+' h'
// 没写结束时间的按半小时算，和格子上画的、空闲里扣的是同一个数
const sum=items=>items.reduce((v,x)=>v+(x.row[0]?x.end-x.start:0),0)
const shift=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10)
const monday=day=>shift(day,-(new Date(day+'T12:00').getDay()+6)%7)
const wd=day=>'周'+'日一二三四五六'[new Date(day+'T12:00').getDay()]
// 课表直接来的天、还没排的天，日程文件里没有这一天，后端不收改动
const shut=d=>d.missing||d.source===null||d.source==='timetable'
const unplanned=d=>(d.date>=shift(monday(ymd(new Date())),7)?'下周':'这天')+'还没排'
const ROUTE=/\b\d{1,2}[AB]\b|\d+ ?路|公交|大巴|\bctre\b|\bcentre\b|出门|回家/i
const date=d=>+d.slice(5,7)+' 月 '+ +d.slice(8)+' 日'
const cats=[['AI 学习','learn','proj'],['上课','course','class'],['健身','gym','must'],['习惯','sync','must'],['私事','inbox','flex'],['吃饭','plan','life']]
const ids=['ai','class','sport','habit','perso','meal']
// 后端把吃饭和起床、睡觉、通勤都存成「生活」，没指定过类别时从标题认；别的生活类不进周计划格子
const MEAL=/饭|餐|吃|repas|déj|dîner/i
function savedCategory(chosen,title){
 const saved=ids.indexOf(chosen?.[norm(title)])
 return saved===1?-1:saved
}
function category([,,raw,k],chosen){
 if(k==='class')return 1
 const saved=savedCategory(chosen,raw)
 if(saved>=0)return saved
 const s=raw.trim()
 if(/^(早餐|午餐|晚餐|早饭|午饭|晚饭|Petit-déj|Déjeuner|Dîner)/i.test(s))return 5
 if(k==='life')return MEAL.test(s)?5:-1
 if(/打电话|appel/i.test(s))return 4
 if(/^健身|力量训练|肩背训练|游泳|骑行|晨跑|\b(sport|gym|jambes|pect|dos)\b/i.test(s))return 2
 if(k==='flex')return 4
 if(k==='proj'||/^(学习路线|编码课|学习地图)|parcours\s*ia|\b(py\d|pj\d|python)\b/i.test(s))return 0
 return 3
}
const range=x=>x.row[0]?(x.carry?'昨天 ':'')+(x.row[1]?hm(x.start)+' – '+(x.end>=1440?x.carry?'今天 ':'次日 ':'')+hm(x.end):hm(x.start)):'时间待定'
// 块上的短标题；全名在悬停、读屏和详情里。本来就短的不缩：「复习线性代数」缩成「今日复习」反而看不出是哪门
const SHORT=[[/^早饭/,'早饭'],[/^午饭/,'午饭'],[/^晚饭/,'晚饭'],[/^法语/,'法语'],[/练腿|第 3 天 · 腿/,'练腿'],[/少胸 \+ 肩 \+ 三头/,'少胸 + 肩'],[/肩 \+ 三头/,'肩 + 三头'],[/背 \+ 二头 \+ 肩强化/,'背 + 二头 + 肩'],[/上肢泵感/,'上肢'],[/胸 \+ 腹/,'胸 + 腹'],[/背 \+ 二头/,'背 + 二头'],[/^健身/,'健身'],
 [/pj01-1/,'AI 学习 · pj01-1'],[/第一段/,'AI 学习 · 第一段'],[/第二段/,'AI 学习 · 第二段'],[/^学习路线/,'AI 学习'],[/^预习/,'预习'],[/^复习/,'今日复习'],[/^手写代码/,'手写代码'],[/投递/,'投递'],[/^练字/,'练字'],[/^看书/,'看书'],[/打电话/,'打电话'],[/^称体重/,'称体重']]
// 从第一个全角或半角左括号起不显示；一开头就是括号的照旧。只改显示，存的、比的、发给后端的都还是全名
const cutParen=s=>{const t=s.trimStart(),i=t.search(/[（(]/);return i>0?t.slice(0,i).trimEnd():s}
function shortLabel(raw,title,name){
 // 有【…】前缀的只露正文，不再套下面的短名：前缀里才写着是哪门课，缩成「今日复习」就看不出来了
 if(name!==title)return cutParen(tidy(name)||name)
 const s=shown(raw).trim()
 if([...title].length<=8)return cutParen(title)
 if(/^\(TP\d|^CM |^Présentation/.test(s))return cutParen(s.replace(/ · .*$/,''))
 if(/^TP /.test(s))return cutParen(s.replace(/ \(.*$| · .*$/,''))
 if(/^CC\d/.test(s))return '真题 '+s.slice(0,3)
 if(s.startsWith('课程复习')){const m=s.match(/课程复习[：:]\s*([^\s（(]+)/);return m?'复习 · '+m[1]:'课程复习'}
 return cutParen(SHORT.find(([re])=>re.test(s))?.[1]||tidy(title)||title)
}
const compact=matchMedia('(max-width:820px)')

// 收字：先切成不能拆的小段（带数字的连续串、A/B 这种连着的字母各算一段，别的一个字一段，表情不拆），只在段和段之间停
const GRAPHEME=new Intl.Segmenter('zh',{granularity:'grapheme'})
const chars=s=>[...GRAPHEME.segment(s)].map(x=>x.segment)
const RUN=/((?:[\p{Script=Latin}\p{Nd}]\p{M}*)+(?:(?:[.,:\-/]|(?<=\p{Nd})：(?=\p{Nd}))(?:[\p{Script=Latin}\p{Nd}]\p{M}*)+)*)/u
const pieces=s=>s.split(RUN).flatMap((x,i)=>i%2&&/[\p{Nd}.,:\-/]/u.test(x)?[x]:chars(x))
const MARK=/^[，。、：；！？,.:;!?·—\-/\s…]$/
// 留最长放得下的开头，标点、空格处优先；丢了字一定带「…」，露不出 least 个字就回 false，让外面换排法。
// least 传 1 是最后一步：一段也放不下时才拆段
export function trim(name,text,ok,least=2){
 const put=s=>{name.textContent=s;return ok()}
 if(put(text))return true
 for(const all of least>1?[pieces(text)]:[pieces(text),chars(text)]){
   const heads=[],stops=[]
   for(let i=1;i<all.length;i++){
     let n=i
     while(n>1&&MARK.test(all[n-1]))n--
     const s=all.slice(0,n).join('')+'…'
     if(s===heads.at(-1)||chars(s).length<=least)continue
     heads.push(s)
     if(MARK.test(all[n]))stops.unshift(s)
   }
   if(stops.some(put))return true
   if(!heads.length||!put(heads[0]))continue
   let low=0,high=heads.length-1
   while(low<high){const mid=low+high+1>>1;if(put(heads[mid]))low=mid;else high=mid-1}
   return put(heads[low])
 }
 return false
}

// 可进公共：重叠日程分栏。low：一块最矮也要占的分钟数，再短的事按这么长算重叠，字才不会被后一件盖住
function lanes(list,low){
 const stop=x=>Math.max(x.end,x.start+low)
 let group=[],end=0
 for(const x of list){
   if(x.start>=end)group=[]
   let col=0
   while(group.some(y=>y.col===col&&stop(y)>x.start))col++
   x.col=col
   group.push(x)
   end=Math.max(end,stop(x))
   const n=Math.max(...group.map(y=>y.col))+1
   group.forEach(y=>y.cols=n)
 }
}


// 可进公共：按类分段的小时刻度环
function hourDial(items,filter,known){
  const groups=cats.map((_,j)=>{
    const rows=items.filter(x=>x.cat===j)
    return {j,done:sum(rows.filter(x=>x.done)),total:sum(rows)}
  })
  const segments=groups.filter(g=>g.total&&(g.j!==5||filter===5))
  const count=segments.reduce((n,g)=>n+Math.ceil(g.total/60)+1,0)
  const focus=filter<0?groups.slice(0,5):[groups[filter]]
  const total=focus.reduce((n,g)=>n+g.total,0),done=focus.reduce((n,g)=>n+g.done,0)
  const label=filter===5?'计划用餐':(filter<0?'完成':cats[filter][0])+' / '+hours(total)
  const node=dial({value:0,ticks:count?0:36,big:filter===5?hours(total):known?hours(done):'—',label})
  node.setAttribute('aria-label',label+(known?'，已完成 '+hours(done):'，完成记录还没读到'))
  const svg=node.querySelector('svg')
  if(!count)svg.style.opacity='.18'
  let index=0
  for(const g of segments){
    for(let m=0;m<g.total;m+=60){
      const angle=(150+index++*240/Math.max(1,count-2))*Math.PI/180
      const length=Math.min(60,g.total-m),filled=Math.min(length,Math.max(0,g.done-m))
      function stroke(start,end,on){
        if(end<=start)return
        const line=document.createElementNS(svg.namespaceURI,'line')
        const p=t=>[100+(68+t*.43)*Math.cos(angle),100+(68+t*.43)*Math.sin(angle)]
        const [x1,y1]=p(start),[x2,y2]=p(end)
        for(const [k,v] of Object.entries({x1,y1,x2,y2,class:(on?'on':'off')+(filter>=0&&filter!==g.j?' muted':''),'data-cat':g.j}))line.setAttribute(k,v)
        line.style.strokeWidth=on?Math.min(5,245/count):1.6
        svg.append(line)
      }
      stroke(filled,length,false);stroke(0,filled,true)
    }
    index++
  }
  return node
}

const fmtM = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(Math.round(m % 60)).padStart(2, '0');
const hh = m => (m / 60).toFixed(1).replace('.0', '');
const durText = m => m >= 60 ? hh(m) + ' h' : m + ' 分';
const mnOf = t => (t ? minutes(t) : null);
// 一段的起止：新建、改时间、预览都用它。后端不收跨零点的，所以当天最晚到 23:59
const LAST = 23 * 60 + 59;
function slot(time, dur) {
  const s = mnOf(time) ?? 14 * 60, e = Math.min(LAST, s + dur);
  return { start: fmtM(s), end: fmtM(e), min: e - s, err: e > s ? '' : '23:59 开始排不下了，开始时间往前挪一点。', say: (s + dur > LAST ? '当天最晚排到 23:59。' : '') + (s < 360 ? '6 点前的不在周计划白天格里，请看早晚栏。' : '') };
}
  const OVER = '晚上 12 点以后算第二天 0 点起，已经超出这 7 天，先换一天。', OUT = '这一晚不在这 7 天里，先刷新页面再加。';
  const NO_TODAY = '这 7 天里没有今天，先刷新页面再加。', TURNED = '刚过零点，今天换了一天，看一眼日期再加。';
  // 日期只在句首、紧挨着几点时才算；后面跟「的」（法文前面有 de、du、d'）说的是事情本身，留在标题里
  const CLOCK = "(?:(?:今天\\s*晚上|今晚|明天\\s*晚上|明晚|凌晨|早上|上午|中午|下午|傍晚|晚上)\\s*)?(?:(?:[01]?\\d|2[0-3])[:：][0-5]\\d(?!\\s*的)|(?:1?\\d|2[0-4])\\s*点(?!(?:半|\\s*[0-5]\\d分?)?\\s*的)|(?:[6-9]|1\\d|2[0-2])\\s*h(?!\\p{L}))";
  const CLOCKED = "(?:[:：][0-5]\\d|点(?:半|[0-5]\\d分?)?|\\d\\s*h(?:[0-5]\\d)?)";
  const dayWord = word => new RegExp(`(?:^\\s*|(?<=${CLOCKED}[\\s,，]*))(?:${word})(?!\\s*的)|(?<!\\bd(?:e|u)\\s|\\bd['’])(?:${word})(?=[\\s,，]*${CLOCK})`, 'iu');
  const REL = dayWord('今天(?!\\s*晚上)|明天(?!\\s*晚上)|后天'), NEXT = dayWord('下(?:周|星期|礼拜)[日一二三四五六天]?'),
    FR_DAY = dayWord('(?<!\\p{L})(?:lun(?:di)?|mar(?:di)?|mer(?:credi)?|jeu(?:di)?|ven(?:dredi)?|sam(?:edi)?|dim(?:anche)?)(?!\\p{L})\\.?'), ZH_DAY = dayWord('(?<![上下每])[这本]?(?:周|星期|礼拜)[日一二三四五六天]');
  // err：认出来了但不能存，为什么；on：说了「今晚 / 明晚」时，按哪一天当的今天
  function parseQuick(text, days, draft) {
    let { dayIdx, time, dur, cat } = draft, err = '', on = '';
    let clean = text || '';
    const cut = re => { const m = clean.match(re); if (m) clean = clean.slice(0, m.index) + ' ' + clean.slice(m.index + m[0].length); return m?.[0].trim(); };
    const relative = cut(REL);
    if (relative) {
      on = ymd(new Date());
      dayIdx = days.findIndex(d => d.date === shift(on, '今明后'.indexOf(relative[0])));
      if (dayIdx < 0) err = OUT;
    }
    // 「周三」是今天或以后的第一个周三，不排到已经过去的那天
    const now = ymd(new Date()), onDow = w => days.findIndex(d => d.date >= now && new Date(d.date + 'T12:00').getDay() === w);
    const week = w => '一二三四五六日'.indexOf(w.at(-1).replace('天', '日'));
    const next = cut(NEXT);
    if (next) {
      const to = week(next) >= 0 && shift(monday(now), 7 + week(next)), k = days.findIndex(d => d.date === to);
      if (k >= 0) dayIdx = k; else err = to ? `最远只能排到 ${date(days.at(-1).date)}，先换一天。` : '下周哪一天？写成「下周三」这样。';
    }
    const fr = cut(FR_DAY), zh = cut(ZH_DAY);
    for (const w of [fr && ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'].indexOf(fr.slice(0, 3).toLowerCase()), zh && week(zh)]) {
      const found = w >= 0 ? onDow((w + 1) % 7) : -1;
      if (found >= 0) dayIdx = found;
    }
    // 「晚上8点」「今晚 8:30」：先说哪一段再说几点。晚上 12 点到 4 点算第二天的凌晨；第二天排不进这 7 天就不让存
    let hasTime = false;
    const PART = '(今天\\s*晚上|今晚|明天\\s*晚上|明晚|凌晨|早上|上午|中午|下午|傍晚|晚上)?\\s*';
    // 句子中间的「下午3点的会」是在说哪个会，不当时间
    const after = m => clean.slice(m.index + m[0].length), clock = re => [...clean.matchAll(new RegExp(PART + re, 'gi'))].find(m => !clean.slice(0, m.index).trim() || !/^\s*的/.test(after(m)));
    const zt = clock('(?<!\\d)([01]?\\d|2[0-3])[:：]([0-5]\\d)(?!\\d)') || clock('(?<!\\d)(1?\\d|2[0-4])\\s*点(?:(半)|\\s*([0-5]\\d)(?:分(?!钟)|(?!\\s*(?:\\d|分|个|小时|h|m))))?');
    if (zt) {
      const part = zt[1] || '', night = part.endsWith('晚') || part.endsWith('晚上');
      let h = +zt[2];
      if (/^[今明]/.test(part)) { // 用的时候按现在的日期找：这页可能是昨天开的
        on = ymd(new Date());
        const t = days.findIndex(d => d.date === on), k = part[0] === '明' ? t + 1 : t;
        if (t < 0) err = NO_TODAY; else if (k >= days.length) err = OUT; else dayIdx = k;
      }
      if (/下午|傍晚/.test(part) && h < 12 || part === '中午' && h < 3 || night && h > 4 && h < 12) h += 12;
      else if (h === 24 || night && (h < 5 || h === 12)) { h %= 12; if (dayIdx + 1 < days.length) dayIdx++; else err ||= on ? OUT : OVER; }
      else if (part === '凌晨') h %= 12;
      time = String(h).padStart(2, '0') + ':' + (zt[3] === '半' ? '30' : zt[4] || (/^\d/.test(zt[3] || '') ? zt[3] : '00'));
      clean = clean.slice(0, zt.index) + ' ' + after(zt).replace(/^\s*的/, '');
      hasTime = true;
    }
    if (!hasTime) {
      const tmH = clean.match(/\b([6-9]|1\d|2[0-2])\s*h\s*([0-5]\d)?\b/i);
      if (tmH) {
        time = String(+tmH[1]).padStart(2, '0') + ':' + (tmH[2] || '00');
        clean = clean.replace(tmH[0], '');
      }
    }
    const durM = clean.match(/\b([1-5])\s*h\s*(15|30|45)?\b|\b(\d{2,3})\s*(?:min|m)\b/i);
    if (durM) {
      dur = durM[1] ? (+durM[1] * 60 + +(durM[2] || 0)) : Math.max(15, +durM[3]);
      clean = clean.replace(durM[0], '');
    }
    const zm = clean.match(/(?:(\d+(?:\.\d+)?)\s*个?(半)?|半个?)\s*小时(半)?|(\d{2,3})\s*分钟?/);
    if (zm) {
      dur = zm[4] ? Math.max(15, +zm[4]) : Math.min(300, (+(zm[1] || 0)) * 60 + (!zm[1] || zm[2] || zm[3] ? 30 : 0));
      clean = clean.replace(zm[0], '');
    }
    if (/sport|gym|jambes|pect|dos|健身/i.test(clean)) cat = 'sport';
    else if (/ia|python|code|agent|parcours|学习|编码/i.test(clean)) cat = 'ai';
    else if (/dîner|déj|repas|早饭|午饭|晚饭/i.test(clean)) cat = 'meal';
    else if (/appel|电话/i.test(clean)) cat = 'perso';
    else if (/français|lecture|calligraphie|法语|看书|练字|复习/i.test(clean)) cat = 'habit';
    return { dayIdx, time, dur, cat, err, on, title: clean.replace(/\s+/g, ' ').trim() };
  }

// 安排挪了、完成记录还没跟上的：记在本机，弹层关了、页面关了以后也能接着补。
// from 打勾时的位置，spots 后来可能挪到的位置，told 已经跟主人说过哪一句，drop 只剩撤勾：安排删了
const LOOSE='wb_week_marks'
const isSpot=k=>!!k?.day&&typeof k.title==='string'
function readLoose(){try{return JSON.parse(localStorage.getItem(LOOSE)).filter(o=>o?.id&&isSpot(o.from)&&Array.isArray(o.spots)&&o.spots.every(isSpot))}catch{return []}}
const TOLD={wait:'的完成记录还没跟上，会接着补',gone:'的完成记录没跟上，请看一眼',drop:'的完成记录还没撤掉，会接着撤'}
// 没回音、5xx（code 不在 400–499）说不准写没写，要重读才知道
async function send(url,body){
 const r=await postJson(url,body).catch(()=>null)
 if(r?.ok)return r.json().catch(()=>null)
 const why=(await r?.json().catch(()=>null))?.detail // 填的数不合格时后端回的是一张单子，不是一句话
 throw Object.assign(Error(why&&typeof why==='string'?why.replace(/。$/,'')+(r.status===409||r.status===424?'。':''):r?'工作台没写成':'没收到回复'),{code:r?.status||0})
}
const surely=e=>e.code>=400&&e.code<500
const isRecord=(r,k)=>r.kind==='done'&&r.day===k.day&&(r.start||'')===(k.start||'')&&norm(r.title)===norm(k.title)
// 那天有几条和 k 一样的；k 带着 end、kind 就连它们一起比
const hits=(days,k)=>(days.find(d=>d.date===k.day)?.rows||[]).filter(r=>r[0]===k.start&&norm(r[2])===norm(k.title)&&(k.end==null||(r[1]||'')===k.end&&r[3]===k.kind)).length

export async function render(host,alive,query=new URLSearchParams()){
 const root=el('pg-week k-app fit wks-root')
 const notice=h('div',{class:'notice',role:'status'}) // 一直留在页上，读屏才念得到后来写进去的话
 host.append(root)
 let week,log=null,weights=[],focus=false,filter=-1,held=false
 let failed=false,error=false,logError=false // 首次没读到、日程断了、完成记录断了
 let today=ymd(new Date()),now=0,serial=0,writing=false,lastRead='',pending=false,seen=''
 let base=monday(today),sel=0 // 显示的那一周从哪个周一起、看的是第几天
 let all=[],days=[],choices=[],items=[],late=[],active,closing,left=0,dialog,abortDrag,noticeTimer
 let busy,owed,half // 正在存的是哪个弹层开的；等眼前弹层关掉再说的话；只写成一半的那次挪动
 let loose=readLoose(),stored=true,carrying=null // 没跟上的完成记录；本机存不进去时只记在这一页；正在补的那一趟
 let topNode=el(''),bodyNode=el('')
 root.append(topNode,bodyNode,notice)
 const readTime=()=>{const n=new Date();return 60*n.getHours()+n.getMinutes()}
 const at=d=>now+1440*Math.round((Date.parse(today)-Date.parse(d))/864e5) // 现在是那天的第几分钟
 const countdown=()=>{
   const seconds=Math.max(0,(active.end-at(active.d.date))*60-new Date().getSeconds())
   return clock(Math.floor(seconds/60))+':'+String(seconds%60).padStart(2,'0')
 }
 const hasWeek=b=>all.some(d=>monday(d.date)===b)
 const release=e=>{if(e.type!=='blur'||e.target===window)held=false} // 里面的按钮失焦也会报 blur，那不是松手
 root.addEventListener('pointerdown',()=>held=true,true)
 for(const type of ['pointerup','pointercancel','blur'])window.addEventListener(type,release,true)
 function look(day){base=monday(day);sel=Math.round((Date.parse(day)-Date.parse(base))/864e5)}
 function tick(){
   if(!week||held||writing)return
   const day=ymd(new Date()),minute=readTime()
   if(day!==today){
     const follow=shift(base,sel)===today
     today=day;now=minute
     if(follow)look(today)
     render();reload()
   }else if(minute!==now){now=minute;render(true)}
   const counter=root.querySelector('.countdown')
   if(counter&&active&&active.start<=at(active.d.date))counter.textContent=countdown()
 }
 async function reload(){
   if(writing||held){pending=true;return}
   pending=false
   const request=++serial
   const w=await load(WEEK)
   if(!alive()||request!==serial)return
   const good=w?.days?.length>=7&&w.days.every((d,i)=>/^\d{4}-\d{2}-\d{2}$/.test(d.date)&&(!i||d.date===shift(w.days[i-1].date,1))&&Array.isArray(d.rows)&&d.rows.every(r=>Array.isArray(r)&&typeof r[2]==='string'))
   const records=good?await load('/api/log?start='+w.days[0].date+'&end='+w.days.at(-1).date):null
   if(!alive()||request!==serial)return
   if(held||writing){pending=true;return}
   const first=!week
   error=!good;failed=first&&!good
   if(good){
     logError=!Array.isArray(records)
     week=w
     if(!logError)log=records
     today=ymd(new Date());now=readTime()
     lastRead=today.slice(5)+' '+hm(now)
     if(first){
       const asked=query.get('day')||query.get('date'),there=w.days.some(d=>d.date===asked)
       look(there?asked:today)
       if(asked&&!there)toast('这一天还读不到，先看今天')
     }
   }
   const same=JSON.stringify([week,log,error,logError,failed,recall()])
   if(same!==seen||first){ // 没变就不重画，免得打断正在看的提示和选中的字
     seen=same
     render()
   }
   if(good&&!logError&&loose.length&&!dialog?.open)carry() // 不等它：补勾慢，不挡别的保存
 }
 // 正按着就先不重画，不然这次拖动会丢；松手后再补
 function redraw(){if(held){seen='';pending=true}else render()}
 function toast(msg){
   notice.textContent=msg
   clearTimeout(noticeTimer)
   noticeTimer=setTimeout(()=>notice.textContent='',3000)
 }
 const valid=x=>(filter<0||filter===x.cat)&&(!focus||x.cat<3)
 const todo=x=>!x.done&&!x.meal
 function refresh(){
   all=(week?.days||[]).map(d=>{
     const day=d.date
     const list=d.rows.filter(row=>category(row,week.categories)>=0).map(row=>{
       const [a,b,raw,k]=row,start=a?mins(a):1440,end=b&&a?mins(b)+(b<=a?1440:0):start+30
       const room=raw.match(/·\s*([A-Za-z0-9 ]+)$/)?.[1]?.trim()||raw.match(/\((?:ctre|centre)\s+([^)]+)\)/i)?.[1]||''
       // 【…】前缀只放进全名；后面没有正文的不算前缀，照旧显示
       const full=shown(raw).replace(/\s*·\s*[A-Za-z0-9 ]+$/,''),pre=full.match(/^【[^】]*】\s*(?=\S)/)?.[0]||''
       const [head,...steps]=full.slice(pre.length).split(/[；→]|：(?=.*[；→])/).map(s=>s.trim()).filter(Boolean)
       const name=head||shown(raw),title=head?pre+head:name,cat=category(row,week.categories)
       const record=log?.find(r=>isRecord(r,{day,start:a,title:raw}))
       const x={d,row,start,end,title,name,short:shortLabel(raw,title,name),room,steps,cat,done:!!record,record,locked:k==='class'||shut(d)||!a,meal:cat===5,past:at(day)>=end}
       const twins=d.rows.filter(r=>r[0]===a&&norm(r[2])===norm(raw))
       if(twins.length>1)x.twins=twins
       x.carry=!!a&&day===shift(today,-1)&&end>1440&&!x.past
       return x
     }).sort((a,b)=>a.start-b.start)
     return {...d,list}
   })
   const carry=all.flatMap(d=>d.list.filter(x=>x.carry))
   days=Array.from({length:7},(_,i)=>{
     const day=shift(base,i),d=all.find(d=>d.date===day)||{date:day,rows:[],list:[],missing:true}
     return {...d,shown:day===today?[...carry,...d.list]:d.list}
   })
   choices=all.filter(d=>d.date>=monday(today))
   items=days.flatMap(d=>d.list)
   // 完成记录没读到时不知道哪件没勾，就都不算。读得到的过去 6 天都算：过了周一零点，上周没勾的还在
   late=log?all.flatMap(d=>d.list).filter(x=>x.past&&todo(x)):[]
   const here=[...carry,...(all.find(d=>d.date===today)?.list||[])]
   active=here.find(x=>x.row[0]&&!x.past&&todo(x)&&valid(x))
   left=here.filter(todo).length
   // 后面没有事了：由今天的日头（手机是列表最后一行）当主卡
   closing=!active&&!!log&&filter<0&&!focus&&here.some(x=>!x.meal)
 }
 const closingText=()=>left?'还有 '+left+' 件没勾':'今天做完了'
 function changeDay(i){
   const old=[...root.querySelectorAll('.column')].map(e=>e.getBoundingClientRect())
   const day=shift(base,i),week=monday(day)
   if(!hasWeek(week))return toast(i<0?'再往前的还读不到':'再往后的还没排')
   // 翻到只读到一部分的周：停在读得到的第一天
   look(week===base||all.some(d=>d.date===day)?day:all.find(d=>monday(d.date)===week).date)
   render()
   if(!matchMedia('(prefers-reduced-motion: reduce)').matches)
     root.querySelectorAll('.column').forEach((e,j)=>{
       const b=e.getBoundingClientRect(),a=old[j]
       if(a?.width&&b.width)e.animate([{transform:'translateX('+(a.left-b.left)+'px) scaleX('+a.width/b.width+')'},{transform:'none'}],{duration:240,easing:'ease-out'})
     })
   root.querySelectorAll('.day')[sel]?.focus({preventScroll:true})
 }
 // 整块重画后按「哪种按钮、哪件事、第几个」找回原来那个
 const same=(a,b)=>a&&b&&a.d.date===b.d.date&&a.row[0]===b.row[0]&&a.row[2]===b.row[2]
 const place0=a=>{const kind=a.classList[0];return {kind,item:a.item,label:a.getAttribute('aria-label'),nth:[...root.querySelectorAll('.'+kind)].indexOf(a)}}
 function find(p){
   if(!p?.kind)return null
   const list=[...root.querySelectorAll('.'+p.kind)].filter(b=>!b.disabled&&!b.hidden)
   const hit=p.item?list.find(b=>same(b.item,p.item)):list.find(b=>b.getAttribute('aria-label')===p.label)||list[p.nth]
   // 过期卡重画后条数变了：被挤出去的转到「还有」，「还有」收起了落到最后一条
   if(!hit&&p.kind==='entry')return root.querySelector('.backlog .more:not([hidden])')
   if(!hit&&p.kind==='more')return [...root.querySelectorAll('.backlog .entry')].at(-1)
   return hit
 }
 const refocus=(p,ring)=>(find(p)||root.querySelectorAll('.day')[sel])?.focus({preventScroll:true,focusVisible:ring})
 function modal(title,...kids){
   hideTip()
   const from=dialog?.from||(root.contains(document.activeElement)?place0(document.activeElement):null)
   shutBox()
   const box=dialog=sheet({title,body:el('pg-week',el('panel',kids))})
   box.from=from
   box.classList.add('pg-week',compact.matches?'wks-msheet':'wks-drawer')
   box.setAttribute('data-scroll-ok','')
   box.addEventListener('pointerdown',e=>box.tap={x:e.clientX,y:e.clientY},true)
   box.addEventListener('close',()=>{
     if(dialog!==box||!alive())return
     dialog=null
     const say=owed;owed=null
     if(say)return say() // 接着开下一个，公共弹层会等上一次退完
     if(!root.contains(document.activeElement))refocus(from)
     if(loose.length)reload()
   })
   return box
 }
 // close 事件晚一拍才到，弹窗先拿走：马上再开一个时页上不会有两份同名的输入框
 const shutBox=()=>{const box=dialog;box?.close();box?.remove()}
 const stopClick=e=>{e.preventDefault();e.stopImmediatePropagation()}
 // 在原提交点拦住第二次按下及双击，不干扰键盘或其他位置。
 function guardTap(tap){
   if(!tap)return
   const guard=el('tapGuard')
   guard.style.left=tap.x-30+'px'
   guard.style.top=tap.y-30+'px'
   guard.setAttribute('aria-hidden','true')
   root.append(guard)
   setTimeout(()=>guard.remove(),450)
 }
 const complain=text=>{const err=dialog?.open&&dialog.querySelector('.wks-err');if(err)err.textContent=text;else toast(text)}
 // job 自己记着做到哪一步：没做完时再叫一次，从剩下那步接着做
 async function write(name,job,msg,after){
   if(writing)return dialog&&dialog===busy?null:complain('上一件还在保存，等它存好再点') // 同一个按钮连点不用说
   const box=busy=dialog,tap=box?.tap
   let why='',gone=false
   writing=true;serial++;root.setAttribute('aria-busy','true')
   try{await job()}catch(e){why=e.message;gone=e.gone}finally{writing=false;root.removeAttribute('aria-busy')}
   if(!alive())return
   if(gone){
     await reload()
     if(!alive())return
     const now=all.flatMap(d=>d.list).filter(y=>norm(y.row[2])===norm(name))
     const tell=()=>modal('这件已经被改过',why,error?'最新的日程还读不到。':now.length?'现在是这样，点开可以接着改：':'现在日程里没有同名的了，可能删掉了，也可能改了名字。',!error&&now.map(row))
     return dialog?.open&&dialog!==box?owed=tell:tell()
   }
   if(why){
     if(!why.endsWith('。'))why+='，可以重试。'
     const err=box?.open&&box.querySelector('.wks-err'),tell=()=>modal('没有全存上',el('summary',shown(name)),why,btn('action','重试',()=>write(name,job,msg,after)))
     if(err)err.textContent=why
     else if(dialog?.open)owed=tell // 正开着别的一件，等它关了再说，不冲掉填到一半的字
     else tell()
     return reload()
   }
   if(dialog===box)shutBox()
   guardTap(tap)
   if(after?.day)look(after.day)
   await reload()
   if(!alive())return
   redraw()
   toast(error||logError?'已保存，暂时读不到最新的':msg)
   if(after?.item&&!held&&!dialog?.open)refocus({kind:'event',item:after.item})
 }
 const keyOf=x=>({day:x.d.date,start:x.row[0],title:x.row[2]})
 // 一次保存要分几步写：哪步成了就记进 x.at（服务器上现在的样子），失败时说清哪些已经改好
 const stateOf=x=>x.at??={...keyOf(x),seen:keyOf(x),end:x.row[1]||'',kind:x.row[3],cat:ids[x.cat],mark:x.record?keyOf(x):null,note:x.record?.note,owe:recall().findLast(o=>ours(o,keyOf(x)))}
 // 原位置上那件还在，就是没挪成：后来记的位置上是另外一件，不算它的
 const ours=(o,k)=>sameKey(o.from,k)||!hits(week.days,o.from)&&o.spots.some(y=>sameKey(y,k))
 // 这一条管得着哪几个位置上的勾：如今放着别的事的不管。own 是手上这件自己的位置，日程还没重读也认得出
 const mine=(o,...own)=>[o.from,...o.spots].filter(k=>own.some(y=>y&&sameKey(k,y))||!hits(week.days,k))
 const placeOf=s=>({day:s.day,start:s.start,title:s.title})
 const sameKey=(a,b)=>a.day===b.day&&a.start===b.start&&norm(a.title||'')===norm(b.title||'')
 // 写日程的一步。want 是写成以后该多出来的那一行（删除没有）。没回音时重读那天，比写之前多一条就是写成了
 async function put(s,op,want){
   const had=want?hits(week.days,want):0
   function landed(fresh){
     if(!want)return !hits(fresh.days,op)
     const now=hits(fresh.days,want)
     // 健身和习惯的行完全一样，只能查同名类别来确认这一步。
     return now>had||!!(now&&op.op==='update'&&op.cat&&fresh.categories?.[norm(want.title)]===op.cat)
   }
   // 新的那条已经在了、或者还没读到最新的：同一件再挪就会多一条，不发
   if(want&&half&&sameKey(half.op,op)&&(half.week===week||hits(week.days,half.want)))throw half.e
   try{await send('/api/schedule/edit',op)}catch(e){
     if(e.code===424){half={op,want,week,e};const w=await load(WEEK);if(Array.isArray(w?.days))week=w;else dialog?.querySelector('[id$=Save]')?.toggleAttribute('disabled',true)}
     if(surely(e)&&e.code!==409)throw e
     const fresh=await load(WEEK)
     if(!Array.isArray(fresh?.days)){s.unsure={landed,want};throw Object.assign(e,{blind:true})}
     if(landed(fresh)&&(want||e.code!==409))return
     if(op.op!=='add'&&!hits(fresh.days,op))throw Object.assign(e,{gone:true})
     s.unsure={landed,want} // 也许写得慢，还在路上：再点时先看一眼
     throw e
   }
 }
 const clash=to=>date(to.day)+' '+(to.start||'没定时间')+' 已经有一件同名的，两件会分不清。换个时间，或者先改个名字。'
 // 上次没说准的那一步、上次没读到日程就要新建的：先看到底写成没有，再决定写不写
 async function recheck(s,to){
   if(!s.unsure&&(s.day||!error))return
   const fresh=await load(WEEK)
   if(!Array.isArray(fresh?.days))throw Error('还是读不到最新的日程，先不写，免得写两遍，可以重试。')
   const {landed,want}=s.unsure||{}
   s.unsure=null
   if(landed?.(fresh))want?Object.assign(s,want):s.gone=true
   if(to&&!s.day&&hits(fresh.days,placeOf(to)))throw Error(clash(to))
 }
 // 这几个位置里，后端现在记着勾的
 async function ticked(places){
   if(!places.length)return []
   const span=places.map(k=>k.day).sort(),now=await load('/api/log?start='+span[0]+'&end='+span.at(-1))
   if(!Array.isArray(now))throw Error('读不到完成记录')
   return places.filter(k=>now.some(r=>isRecord(r,k)))
 }
 // olds 这件事以前待过的位置，那里的勾同一步收走；carry 是页面自己接着补的，不是主人刚点的：打勾时旧位置上有勾才搬，撤勾时每个位置都先查日程。
 // 后端同一件事记两遍、撤两遍都只算一次，所以没回音时只看现在对不对
 async function record(k,done,note,olds=[],carry=false){
   olds=olds.filter(o=>!sameKey(o,k))
   try{return await send('/api/log/done',{...k,done,note,olds,carry})}catch(e){
     const now=surely(e)?null:await ticked([k,...olds]).catch(()=>null)
     if(!now||now.some(o=>o!==k)||!(carry&&done)&&now.includes(k)!==done)throw e
   }
 }
 // 清单以本机存的为准，每次先重读：另一个页面可能刚加了一条，或者刚补完一条
 const recall=()=>stored?loose=readLoose():loose
 function keep(list){loose=list;try{localStorage.setItem(LOOSE,JSON.stringify(list))}catch{stored=false}}
 // 只销手上这一版：补的途中又挪了一次、记了新位置的，留着接着补
 const settle=o=>keep(recall().filter(y=>y.id!==o.id||y.at!==o.at))
 // 主人自己打勾、撤勾以后，哪一版都划掉：这件事不用再补了
 const paid=s=>{if(s.owe)keep(recall().filter(y=>y.id!==s.owe.id));s.owe=null}
 // 同一件事只记一条：还没补完又动了，就在那一条上添一个新位置
 function owe(s,spot,drop){
   if(!s.owe&&!s.mark)return
   const o=s.owe||{id:Math.random(),from:s.mark,note:s.note,spots:[]},was=recall().find(y=>y.id===o.id)||o
   s.owe={...was,at:Date.now(),drop,spots:spot?[...was.spots,spot]:was.spots}
   keep([...loose.filter(y=>y.id!==o.id),s.owe])
 }
 // 没删成：为删除记的那一笔退掉；本来就欠着的照旧等着补
 function undrop(s){
   const o=s.owe
   if(o?.spots.length){s.owe={...o,drop:false};keep(recall().map(y=>y.id===o.id?s.owe:y))}
   else if(o){settle(o);s.owe=null}
 }
 // 只有一条规矩：新位置写成了才撤旧的，没有新位置就一条不动、回 false。合备注、写新的、撤旧的由后端一步做完，断在哪都不会只做一半。
 // 安排删掉了、勾还没撤的（drop）：日程里没有那一天、日程读不了，后端就不动，清单留着下次再来
 // 旧位置上都没有记录了，就是主人撤了勾，或者别的页面补完了，后端不再写
 async function follow(o,to,seen){
   const now=recall().find(y=>y.id===o.id)
   if(!now)return true // 别的页面刚补完，或者主人撤了勾
   if(now.at!==o.at)throw Error('这件安排刚又动过，下次再补')
   const had=mine(o,to,seen)
   if(to)await record(to,true,null,had,true)
   else if(o.drop){if(had.length&&(await record(had[0],false,null,had,true))?.wait)throw Error('日程里没有那一天，先不撤')}
   else if((await ticked(had)).length)return false
   settle(o)
   return true
 }
 // 弹层关掉以后接着补；补不上就留着，下次重读再补，同一句话只说一次
 const carry=()=>carrying??=catchUp().finally(()=>carrying=null)
 async function catchUp(){
   const turn=serial,say=[]
   let moved=false
   for(const o of recall()){
     if(turn!==serial||!alive())break // 又存了别的、又读了一遍：手里的位置旧了，下一趟再补
     const to=hits(week.days,o.from)?o.from:o.spots.findLast(k=>hits(week.days,k))
     if(to&&(o.drop||to===o.from)&&Date.now()-o.at<60000)continue // 没挪成、没删成；刚写的也许还在路上，过一分钟再丢开
     if(!to&&!o.drop&&!week.days.some(d=>d.date===o.from.day)){settle(o);continue} // 太久以前的，看不到那天了；待撤的后端自己会查
     let told
     try{if(await follow(o,to))moved=true;else told='gone'}catch{
       if(recall().find(y=>y.id===o.id)?.at!==o.at)continue // 这一条别处刚动过或补完了，不归这一趟说
       told=o.drop?'drop':to?'wait':o.told||'wait'
     }
     if(!told||told===o.told)continue
     keep(recall().map(y=>y.id===o.id?{...y,told}:y))
     say.push('『'+shown(o.from.title)+'』'+TOLD[told])
   }
   if(!alive())return
   if(turn!==serial)pending=true
   if(say.length){toast(say.join('；'));redraw()}
   if(moved)reload()
 }
 // 主人自己撤勾：新旧位置上的都撤
 async function forget(s){
   if(s.owe)await record(placeOf(s),false,null,mine(s.owe,s.seen,placeOf(s)))
   else if(s.mark)await record(s.mark,false)
   paid(s);s.mark=null
 }
 // 预览和提交共用同一判断。改名时旧选择由后端顺带复制，页面只需提示。
 function categoryEdit(s,{title,kind,cat},picked=false){
   const renamed=s.day&&norm(title)!==norm(s.title)
   const target=savedCategory(week?.categories,title)
   const copy=renamed&&target<0&&savedCategory(week?.categories,s.title)>=0
   const replace=renamed&&target>=0&&ids[target]!==cat
   // 「午饭」改名「外卖」仍是 life，若不记下类别，重读就会被当作普通生活项隐藏。
   const hidden=(!s.day||renamed)&&category(['','',title,kind],week?.categories)<0
   const writeCat=(picked&&cat!==s.cat)||replace||hidden
   return {writeCat,hint:writeCat||copy?'同名的安排会一起换':''}
 }
 function save(x,to,after=true,picked=false){
   const s=stateOf(x),fresh=!s.day
   const place=()=>to.day!==s.day||to.start!==s.start||to.end!==s.end
   if(!s.unsure&&to.title===s.title&&to.cat===s.cat&&!place()&&!s.owe)return shutBox()
   if(!s.unsure&&!sameKey(to,s)&&hits(week.days,placeOf(to)))return complain(clash(to))
   write(x.row?.[2]??to.title,async()=>{
     const done=[]
     const step=async(name,fn)=>{
       try{await fn()}catch(e){
         const head=done.length?done.join('、')+'已经改好，':''
         if(e.gone)throw Object.assign(Error(head?head+name+'没改成：这件在别处被改过了。':'它在别处被改过了，这次没有写。'),{gone:true})
         throw Error(head+name+(e.blind?'说不准存上没有：没收到回复，也读不到最新的。再点一次会先核对，不会多出一条。':(fresh?'没存上：':'没改成：')+e.message))
       }
       done.push(name)
     }
     await recheck(s,to)
     const {writeCat}=categoryEdit(s,to,picked)
     if(!s.day)await step('新安排',async()=>{
       const {cat,...row}=to
       await put(s,{op:'add',...row,...(writeCat&&{cat})},to)
       Object.assign(s,to)
     })
     else if(to.title!==s.title||writeCat)await step(to.title!==s.title?'标题':'类别',async()=>{
       const want={...placeOf(s),end:s.end,title:to.title,kind:to.kind,cat:to.cat}
       if(!sameKey(want,s))owe(s,placeOf(want))
       await put(s,{op:'update',...placeOf(s),new_title:to.title,kind:to.kind,...(writeCat&&{cat:to.cat})},want)
       Object.assign(s,want)
     })
     if(place())await step('时间',async()=>{
       const want={day:to.day,start:to.start,end:to.end,title:s.title,kind:s.kind}
       if(!sameKey(want,s))owe(s,placeOf(want))
       await put(s,{op:'move',...placeOf(s),to_day:to.day,to_start:to.start,to_end:to.end},want)
       Object.assign(s,want)
     })
     // 后端按「哪天、几点、标题」记完成，安排改了它不跟着走，要另外叫它搬
     if(s.owe)await step('完成记录',async()=>{
       await follow(s.owe,placeOf(s),s.seen)
       s.owe=null;s.mark=placeOf(s)
     })
   },fresh?'已添加':'已保存',{day:after&&to.day,item:{d:{date:to.day},row:[to.start,to.end,to.title]}})
 }
 function remove(x){
   const s=stateOf(x)
   write(x.row[2],async()=>{
     await recheck(s)
     owe(s,null,true) // 先记再删：没等到回音就关掉的，回头看安排在不在，再定撤不撤勾
     if(!s.gone){
       try{await put(s,{op:'delete',...placeOf(s)})}catch(e){
         if(!s.unsure)undrop(s)
         if(e.gone)throw Object.assign(Error('它在别处被改过了，这次没有删。'),{gone:true})
         throw Error(e.blind?'说不准删掉没有：没收到回复，也读不到最新的。再点一次会先核对。':'没删掉：'+e.message)
       }
       s.gone=true
     }
     try{await forget(s)}catch(e){throw Error('安排已经删掉，完成记录没撤掉：'+e.message)}
   },'已删除')
 }
 function mark(x,note){write(x.row[2],async()=>{
   const s=stateOf(x)
   if(x.done)return forget(s)
   await record(placeOf(s),true,note,s.owe?mine(s.owe,placeOf(s)):[]) // 框里预填过旧备注，留下的就是主人要的
   paid(s)
 },x.done?'已撤销完成':'已完成',{item:x})}
 // 同一天、同一开始、同名的两件，后端只认得排在前面那件：先给它改个名字，两件才分得开
 function twins(x){
   const [a]=x.twins,s={day:x.d.date,start:a[0],title:a[2],end:a[1]||'',kind:a[3],cat:ids[category(a,week.categories)]},fixed=a[3]==='class'||shut(x.d)
   const name=h('input',{id:'wksTwin',value:a[2]}),which=a[1]?'（'+a[0]+' – '+a[1]+'）':''
   const say=el('wks-nlpsay')
   name.oninput=()=>say.textContent=categoryEdit(s,{...s,title:name.value}).hint
   modal('分不清是哪一件',el('summary',shown(x.row[2])),date(x.d.date)+' '+(a[0]||'没定时间')+' 有 '+x.twins.length+' 件同名的。现在勾、改、挪、删，动的都是排在前面的那件'+which+'，所以先停在这里。',
     fixed?'前面那件是课表来的，这里改不了名字，要到日程文件（日程.json）里改。':[h('label',{},'先给前面那件'+which+'改个名字',name),say,x.record&&el('sub','已经打的勾留给没改名的那件。')],h('output',{class:'wks-err',role:'alert'}),
     !fixed&&btn('action','改名',()=>{const title=name.value.trim();if(!title||norm(title)===norm(a[2]))return complain('换一个不一样的名字。');save({row:a,at:s},{...s,title},false)}))
 }
 const more=(d,row)=>kit({getWeek:()=>({days:all}),weights,after(){}}).actions().more(d,row)
 function edit(x,day0=x?.d.date??shift(base,sel),start=x?.start??840,end=x?.end??Math.min(start+60,1439)){
   if(x?.twins)return twins(x)
   // 打开那会儿的日期就定下来，底下重读、过零点都不换掉正在选的
   const list=x&&!choices.some(d=>d.date===x.d.date)?[x.d,...choices]:choices.slice(),mobile=compact.matches
   let i=list.findIndex(d=>d.date===day0)
   if(!x&&(i<0||shut(list[i])))i=Math.max(0,list.findIndex(d=>d.date>=today&&!shut(d)))
   const prefix=x?(mobile?'wksMs':'wksEd'):(mobile?'wksMa':'wksN')
   const input=(name,value,type='text')=>h('input',{id:prefix+name,value,type})
   const title=input('Title',x?.row[2]||''),time=input('Time',hm(start),'time')
   const nextWeek=shift(monday(today),7)
   const day=h('select',{id:prefix+'Day'},list.map((d,j)=>h('option',{value:j,selected:i===j,disabled:shut(d)&&i!==j},(d.date>=nextWeek?'下':'')+wd(d.date)+' '+date(d.date)+(shut(d)?d.date>=nextWeek?'（下周还没排）':'（还不能改）':''))))
   const length=end-start
   const dur=h('select',{id:prefix+'Dur'},[...new Set([15,20,30,45,60,90,120,length])].sort((a,b)=>a-b).map(m=>h('option',{value:m,selected:m===length},durText(m))))
   const kind=h('select',{name:'kind'},cats.map(([label],j)=>j!==1&&h('option',{value:j,selected:j===(x?.cat??0)},label)))
   const draft={dayIdx:i,time:time.value,dur:length,cat:ids[+kind.value]}
   const note=x&&(x.done?x.record.note&&el('summary','备注：'+x.record.note):h('textarea',{placeholder:'做了什么（选填）','aria-label':'完成备注'},stateOf(x).owe?.note||''))
   const output=h('output',{class:'wks-err',id:prefix+'Err',role:'alert'})
   const preview=el('wks-nlpchips'),say=el('wks-nlpsay')
   const field=(label,node)=>h('label',{},label,node)
   let parsed,autoKind,suggested=kind.value,picked=false
   const created={at:{}} // 新建的：存成以前是空的，没回音时再点也知道是同一件
   function when(){
     if(x&&time.value===x.row[0]&&+dur.value===length&&(+day.value===i||x.row[1]>x.row[0]))
       return {start:time.value,end:x.row[1],min:length,say:''}
     if(x&&!x.row[1])return {start:time.value,end:'',min:length,say:''}
     return slot(time.value,+dur.value)
   }
   function selection(){
     const cat=+kind.value
     const k=x&&cat===x.cat?x.row[3]:(!picked&&autoKind)||cats[cat][2]
     return {title:parsed?.title||title.value.trim(),kind:k,cat:ids[cat]}
   }
   function show(){
     categories.querySelectorAll("button").forEach(b=>b.setAttribute("aria-pressed",String(ids[+kind.value]===b.dataset.ecat)))
     const p=when()
     const {hint}=categoryEdit(x?stateOf(x):created.at,selection(),picked)
     say.textContent=[p.say,hint].filter(Boolean).join(' ')
     const name=x?'':(parsed?.title??title.value).trim() // 认日期、几点会从标题里拿走字，存之前看得见剩下什么
     preview.textContent=(name?'「'+name+'」':'')+day.selectedOptions[0]?.textContent+' '+p.start+(p.end?'–'+p.end+' · '+durText(p.min):'')+' '+cats[+kind.value][0]
   }
   if(!x){
     title.id=mobile?'wksMaIn':'wksNlpIn'
     preview.id='wksNlpChips'
     title.placeholder='例如 明天下午3点半 阅读 30分钟'
     title.setAttribute('autofocus','')
     title.oninput=()=>{
       parsed=parseQuick(title.value,list,draft)
       day.value=parsed.dayIdx;time.value=parsed.time
       if(![...dur.options].some(o=>+o.value===parsed.dur))dur.append(new Option(durText(parsed.dur),parsed.dur))
       dur.value=parsed.dur
       if(!picked){
         const saved=savedCategory(week?.categories,parsed.title)
         autoKind=cats[saved>=0?saved:ids.indexOf(parsed.cat)][2]
         // 快速输入认的是要存的 kind，框里显示的和周计划重读同一行时一致。
         const visible=category(['','',parsed.title,autoKind],week?.categories)
         kind.value=visible<0?ids.indexOf(parsed.cat):visible
         suggested=kind.value
       }
       output.textContent=parsed.err
       show()
     }
     day.onchange=()=>draft.dayIdx=+day.value
     time.onchange=()=>draft.time=time.value
     dur.onchange=()=>draft.dur=+dur.value
   }
   kind.oninput=()=>{if(kind.value!==suggested)picked=true}
   kind.onchange=()=>{kind.oninput();show()}
   const keep=btn('action wks-bpri','保存',()=>{
     if(parsed?.on&&parsed.on!==ymd(new Date())){title.oninput();output.textContent=TURNED;return}
     const choice=selection(),p=when(),d=list[day.value]
     const err=parsed?.err||p.err||(!choice.title||!time.value||!d?'请填标题、日期和时间。':'')
       ||(shut(d)&&'这天的日程还没排出来，存不进去，先换一天。')
     output.textContent=err||''
     if(err)return
     save(x||created,{day:d.date,start:p.start,end:p.end||'',...choice},true,picked)
   })
   keep.id=prefix+'Save'
   title.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)keep.click()}
   const done=x&&!x.meal&&log&&btn(x.done?'undo done-on':'mark action wks-bpri',x.done?'撤销完成':'标记完成',()=>mark(x,note?.value),icon('check'),x.done?'撤销完成':'标记完成')
   if(done)done.id=prefix+'Done'
   const categories=el('categoryChoices',cats.map(([label],j)=>j!==1&&h('button',{'data-ecat':ids[j],type:'button',onclick:()=>{kind.value=j;kind.dispatchEvent(new Event('input',{bubbles:true}))}},label)))
   if(x&&!mobile)kind.hidden=true
   const fields=el('panel',field('标题',title),el('pair',field('日期',day),x&&!mobile?kind:field('类别',kind)),x&&!mobile&&categories,el('pair',field('开始',time),field('时长',dur)),preview,say,keep)
   if(x&&!x.row[1])dur.disabled=true
   keep.hidden=!!x
   fields.oninput=()=>{
     keep.hidden=false
     if(done)done.className='wks-bsec'+(x.done?' done-on':'')
     show()
   }
   show()
   const links=x?goLinks(x.row,{weights}):[]
   if(x&&/法语/.test(x.title))links.push({href:'#/french',text:'前往法语'})
   const extra=x&&el('detail'),lines=x&&more(x.d,x.row)
   lines?.then(nodes=>extra.append(...nodes),()=>{})
   // 过去的事挪到真正的明天，以后的事挪到它的后一天
   const after=x&&shift(x.d.date<today?today:x.d.date,1),next=x&&all.find(d=>d.date===after)
   const later=x?.d.date>today?'挪到后一天同一时间':'挪到明天同一时间'
   const box=modal(x?'安排详情':'新建安排',x&&el('summary',shown(x.row[2])+'，'+range(x)),
     x?.steps.length>0&&h('ol',{},x.steps.map(s=>h('li',{},s))),x?.room&&el('room','地点 '+x.room),lines&&extra,
     x?.locked?el('locked',x.row[3]==='class'?'课程时间由课表固定，这里不能改':'这件事只能看，不能在这里改'):fields,output,
     done?[note,done]:x&&!x.meal&&el('sub','完成记录还没读到，先不能勾'),links.map(g=>h('a',{class:'link',href:g.href},g.text)),
     x&&!x.locked&&[next&&x.end<1440&&(shut(next)?after>=nextWeek&&el('sub','下周还没排，先挪不过去'):btn('tomorrow',later,()=>save(x,{...stateOf(x),day:after},false))),
     btn('delete','删除',()=>modal('删除这件安排？',x.title,h('output',{class:'wks-err',role:'alert'}),btn('action','确认删除',()=>remove(x))))])
   // 填了没保存先问一句；正在存这一件时关不掉。删除、完成这些按钮照旧
   holdUnsaved(box,{busy:()=>writing&&busy===box,dirty:edited=>{
     // 和服务器上现在的样子比：标题、时间已经写成的不算没存；备注、还没写的字照旧算
     const s=x?stateOf(x):created.at
     if(!s.day)return edited
     // 改回开框时的值，也可能和刚写成的那一步不同。
     if(!edited&&x)return s.title!==x.row[2]||s.cat!==ids[x.cat]||s.day!==x.d.date||s.start!==x.row[0]||s.end!==(x.row[1]||'')
     if(note?.tagName==='TEXTAREA'&&note.value!==note.defaultValue)return true
     if(!time.value)return true // 预览用的默认时间不算填过
     const p=when(),d=list[day.value],cat=+kind.value
     return (parsed?.title||title.value.trim())!==s.title||ids[cat]!==s.cat||d?.date!==s.day||p.start!==s.start||(p.end||'')!==s.end
   }})
 }
 function row(x){
   const when=(x.d.date<monday(today)?'上':'')+wd(x.d.date)
   const node=btn('entry wks-'+(compact.matches?'mschip':'spill')+(late.includes(x)?' missed':''),x.title+'，'+when+' '+range(x)+(x.done?'，已完成':late.includes(x)?'，过期没勾':''),()=>edit(x),!late.includes(x)&&icon(x.done?'check':cats[x.cat][1]),el('name',x.title),el('sub',when+' '+(x.row[0]?hm(x.start):'时间待定')))
   node.item=x
   node.title=x.title
   return node
 }
 function brief(day){
   const d=days.find(d=>d.date===day)||all.find(d=>d.date===day),list=d.shown||d.list
   const near=n=>all.find(o=>o.date===shift(day,n)),go=(cls,label,o)=>h('button',{class:cls,type:'button',disabled:!o,onclick:()=>brief(o.date)},label)
   const route=d.rows.filter(r=>ROUTE.test(r[2]))
   modal(date(day)+' 当天简报',d.missing?'这天的安排还读不到。':el('summary',[d.head,d.note].filter(Boolean).map(s=>shown(s)).map(s=>/[。！？]$/.test(s)?s:s+'。').join('')),
     sum(d.list.filter(x=>!x.meal))>=510?'这天排得满，晚上留些余地。':null,!d.missing&&'共 '+d.list.length+' 件，'+span(sum(d.list)),
     route.length>0&&el('route',el('sub','路程与地点'),route.map(r=>el('',(r[0]||'')+' '+shown(r[2])))),
     list.map(row),el('pair',go('before','前一天',near(-1)),go('after','后一天',near(1))))
 }
 function setFilter(j){filter=filter===j?-1:j;focus=false;shutBox();render()}
 // 和旧页一样一块一块进来：日头先、各天的事按列按行错开、最后是现在这条线
 function replay(){
   if(matchMedia('(prefers-reduced-motion: reduce)').matches)return
   const enter=(node,from,delay,duration)=>node.animate([{opacity:0,...from},{opacity:1,transform:'none'}],{duration,delay,fill:'backwards',easing:'cubic-bezier(.22,1,.36,1)'})
   root.querySelectorAll('.day').forEach((n,i)=>enter(n,{transform:'translateY(-4px)'},i*20+30,260))
   root.querySelectorAll('.column:not(.ruler),.mobileList').forEach((c,i)=>c.querySelectorAll('.event,.finish').forEach((n,j)=>enter(n,{transform:'translateY(6px) scale(.985)'},i*20+j*12+40,280)))
   root.querySelectorAll('.now').forEach(n=>enter(n,{transform:'scaleX(0)'},140,360))
 }
 function stats(full=false){
   const known=days.filter(d=>!d.missing),gaps=7-known.length
   // 24 小时按时间区间并集算空闲，同一时段只占一次。
   const daily=known.map(d=>{
     const when=(word,fallback)=>{const row=d.rows.find(r=>r[0]&&r[2].startsWith(word));return row?mins(row[0]):fallback}
     const wake=when('起床',360)
     const bed=when('睡觉',1320),awake=i=>bed>wake?i>=wake&&i<bed:i>=wake||i<bed
     const used=new Uint8Array(1440)
     for(const x of d.list)used.fill(1,x.start,x.end)
     const free=used.filter((x,i)=>!x&&awake(i)).length
     const sleep=used.filter((x,i)=>!x&&!awake(i)).length
     return {d,free,sleep,m:sum(d.list.filter(x=>(!x.meal||filter===5)&&valid(x)))}
   })
   const total=key=>daily.reduce((n,x)=>n+x[key],0),mean=key=>hours(total(key)/Math.max(1,known.length))
   modal('这周用时',hourDial(items,filter,log),el('hourNote','每格 1 小时，粗线表示已完成。用餐不计入合计。'+(items.some(x=>x.row[0]&&!x.row[1])?'没写结束时间的按半小时算。':'')),el('stats',el('hourNote','每日从零点到午夜，每格一小时，斜纹表示还有安排未完成。'),el('pair',btn(!full?'action':'','有安排',()=>stats()),btn(full?'action':'','24 小时',()=>stats(true))),
    daily.map(({d,m,free})=>{
      const cells=Array.from({length:24},(_,j)=>{
        const slots=d.list.filter(x=>x.start<(j+1)*60&&x.end>j*60&&(full||(!x.meal||filter===5)&&valid(x)))
        return h('i',{class:slots.length?(slots.every(x=>x.done)?'filled':'planned'):'',title:hm(j*60)+' '+slots.map(x=>x.title).join('、')})
      })
      return el('stat',wd(d.date),el('hoursGrid',cells),el('dayHours',hours(m),full&&el('freeHours','空闲 '+hours(free))))
    })),el('hourNote','平均每天 '+mean('m')+(gaps?'，有 '+gaps+' 天还读不到，没有算进去':'')),
    full&&el('hourNote',known.length+' 天共 '+known.length*24+' h，每晚预计睡眠 '+mean('sleep')+'，空闲 '+hours(total('free'))+'，占 '+Math.round(total('free')/Math.max(1,known.length*1440)*100)+'%。未列作息时按 22:00 至次日 06:00 估算，扣除已安排时间。'),
    el('hourNote','健身 '+items.filter(x=>x.cat===2).length+' 次'),filters(known.length*1440),btn('link','查看全周',()=>modal('一周安排',days.map(d=>btn('entry',wd(d.date)+'，'+(d.missing?'还读不到':d.list.length+' 件'),()=>brief(d.date))))),
    h('button',{class:'link',type:'button',id:'wksReplay',onclick:()=>{shutBox();replay()}},'重放入场动画'))
 }
 // of：传了总分钟数就多写一个占比
 function filters(of){
   return el('filters',cats.map(([label,ic],j)=>{
     const list=items.filter(x=>x.cat===j),plan=hours(sum(list))+(of?' · '+Math.round(sum(list)/of*100)+'%':''),done=hours(sum(list.filter(x=>x.done)))
     const button=btn('filter'+(filter===j?' chosen':''),label+' '+(j===5?plan+'，计划用时':(log?done:'—')+' / '+plan+'，'+(log?'':'完成多少还没读到，')+'完成 / 计划'),()=>setFilter(j),icon(ic),label,' ',el('amount',j===5?h('small',{},plan):[log?done:'—',h('small',{},' / '+plan)]))
     button.setAttribute('aria-pressed',String(filter===j))
     return j===5?tip(button,'用餐只显示计划时长，不计入本周用时'):button
   }))
 }
 const noLate=()=>log?'没有过期安排':'完成记录还没读到'
 const lateCount=()=>'过期未勾 '+(log?late.length:'—')
 function overdue(){modal('过期未勾',late.length>0&&el('sub','从 '+date(all[0].date)+'算起，再往前的读不到'),late.length?late.map(row):noLate())}
 // 没跟上的完成记录：说过一次以后留在页上的小标记，点开看是哪件、备注写了什么
 function strays(){
   const list=loose.filter(o=>o.told)
   return list.length>0&&btn('stray link',list.length+' 条完成记录没跟上',()=>modal('没跟上的完成记录',list.map(o=>el('strayItem',
     el('summary',shown(o.from.title)),el('sub','打勾时是 '+date(o.from.day)+' '+(o.from.start||'没定时间')),o.note&&el('','备注：'+o.note),
     el('',o.told==='gone'?'这件安排在别处改过或删掉了，找不到它现在在哪。完成记录和备注都还在，没有动。要算到改过的那件上，就去那件上再勾一次，勾好后回这里点「不再提醒」。':o.told==='drop'?'安排已经不在这个时间，勾也不要了，这里的完成记录还没撤掉。工作台好了会自动撤。':'安排已经挪了，完成记录还没写过去。记录和备注都还在，工作台好了会自动补上。'),
     o.told==='gone'&&btn('forget action','不再提醒',()=>{settle(o);shutBox();render()})))),compact.matches?list.length+' 条没跟上':list.length+' 条完成记录没跟上',icon('go'))
 }
 function side(){
   return el('side',el('k-card energy',el('heading','这周用时',btn('usage link','明细',()=>stats(),'明细',icon('go'))),
     hourDial(items,filter,log),
     el('legend','按类别筛选',el('sub','完成 / 计划')),filters()),
     el('k-card backlog',el('heading',btn('late',lateCount(),overdue),btn('link','查看过期安排',overdue,icon('go'))),late.length?[late.map(x=>{const n=row(x);n.querySelector('.name').textContent=cutParen(x.name);return n}),btn('more link','',overdue)]:el('sub',noLate()),strays()))
 }
 const from=420,to=1200
 function drag(ev,track,i,x){
   if(ev.button!==0||x?.locked||compact.matches)return
   if(!x&&shut(days[i]))return
   ev.stopPropagation()
   const b=track.getBoundingClientRect(),snap=dy=>15*Math.round(dy/b.height*(to-from)/15)
   const resize=ev.target.classList.contains('resize'),node=ev.currentTarget
   const start=x?.start??Math.min(to-15,from+snap(ev.clientY-b.top))
   let ghost,j=i,a=start,z,cancelled=false
   const cancel=abortDrag=()=>{cancelled=true;ghost?.remove();node.onpointermove=null}
   const escape=e=>{if(e.key==='Escape')cancel()}
   window.addEventListener('keydown',escape)
   const clean=()=>{abortDrag=null;window.removeEventListener('keydown',escape);node.onpointermove=null;node.onpointerup=null;node.onpointercancel=null}
   try{node.setPointerCapture(ev.pointerId)}catch{/* 手指已经抬起来了：没有捕获，后面当普通点击 */}
   node.onpointermove=e=>{
     const dy=e.clientY-ev.clientY
     if(!ghost&&Math.hypot(dy,e.clientX-ev.clientX)<5)return
     if(!ghost)ghost=el('ghost')
     const tracks=[...root.querySelectorAll('.weekTrack')]
     if(x&&!resize){
       const target=tracks.findIndex(t=>{const r=t.getBoundingClientRect();return e.clientX>=r.left&&e.clientX<r.right})
       if(target!==-1)j=target
       a=Math.min(Math.max(to-x.end+x.start,start),Math.max(from,start+snap(dy)));z=a+x.end-x.start
     }else z=x?resized(x,dy/b.height*(to-from),snap(dy)):Math.min(to,Math.max(start+15,start+snap(dy)))
     tracks[j].append(ghost);place(ghost,a,z);ghost.textContent=hm(a)+'–'+hm(z)
   }
   node.onpointerup=e=>{
     clean()
     const tracks=root.querySelectorAll('.weekTrack')
     const outside=e.clientY<b.top||e.clientY>=b.bottom||e.clientX<tracks[0].getBoundingClientRect().left||e.clientX>=tracks[6].getBoundingClientRect().right
     if(!ghost&&!cancelled&&!outside)return
     ghost?.remove()
     node.addEventListener('click',stopClick,{capture:true,once:true})
     setTimeout(()=>node.removeEventListener('click',stopClick,true),0)
     if(cancelled||outside||!ghost)return
     if(!x)return edit(null,days[i].date,a,z)
     if(shut(days[j]))return toast('这天的日程还没排出来，挪不过去')
     if(resize?z===x.end:a===x.start&&j===i)return
     if(x.twins)return edit(x)
     if(!resize&&x.end>1440)return toast('过了零点的事不能整段拖，点开可以改时间')
     if(writing)return toast('上一件还在保存，等它存好再拖')
     save(x,{...stateOf(x),day:days[j].date,start:hm(a),end:resize||x.row[1]?hm(z):''},false)
   }
   node.onpointercancel=()=>{cancel();clean()}
 }
 // 超过 20:00 的事，下沿画在 20:00：往下看不见所以不改；往上拖满一刻钟才从 20:00 起缩。
 function resized(x,raw,step){
   if(x.end>to)return raw<=-15?Math.max(x.start+15,to+step):x.end
   return step?Math.max(Math.min(x.end,x.start+15),Math.min(to,x.end+step)):x.end
 }
 function place(node,a,b){
   node.style.top=(a-from)/(to-from)*100+'%'
   node.style.height=(Math.min(b,to)-a)/(to-from)*100+'%'
 }
 function event(x,i,track,mobile=false,night=false){
   const main=x===active,wide=i===sel,t=at(x.d.date),next=x.start>t,over=!mobile&&!night&&x.end>to,missed=late.includes(x)
   const cls='event wks-cat-'+ids[x.cat]+(mobile?' wks-mev ':' wks-ev ')+(x.past?' past ':' ')+(night?' wks-spill ':'')+(mobile&&x.start>=to?' wks-mschip ':'')+(x.locked?'lesson':'move')+(x.done?' done':' pending')+(main?' live':'')+(x.meal?' meal':'')+(missed?' missed':'')+(over?' over':'')
   const label=(main?(next?'下一件，':'正在做，'):'')+x.title+' '+range(x)+(x.done?' 已完成':missed?' 过期没勾':'')+(x.locked?' 只读':'')
   const text=el('eventText',
     main&&el('liveHead',next?'下一件':'现在 '+hm(now),el('remain',range(x))),
     el('title',x.done&&icon('check'),h('span',{},x.short)),
     main?el('remaining',h('span',{class:'lead'},next?'还有':'还剩'),el('countdown',next?span(x.start-t):countdown()),el('shortTime',span(next?x.start-t:x.end-t))):el('time',mobile?(x.row[1]?'至 '+hm(x.end):''):wide?range(x):hm(x.start),icon(cats[x.cat][1])),
      over&&!main&&el('until','续到 '+hm(x.end)))
   // 名字放在看不见的一句里：格子上的字会按大小删短、倒计时每秒变，都不念；短标题不是全名里的字时先念短标题
   text.setAttribute('aria-hidden','true')
   const node=h('button',{class:cls+(main&&next?' upcoming':''),type:'button',onclick:()=>edit(x)},h('span',{class:'sr'},(x.title.includes(x.short)?'':x.short+'，')+label),main?card({solid:true,body:text}):[h('i',{class:'pattern'}),text],!x.locked&&!mobile&&!night&&h('i',{class:'resize',title:'拖动下沿改时长'}))
   if(!mobile){
     if(!night){
       place(node,x.start,x.end)
       node.onpointerdown=e=>drag(e,track,i,x)
     }
     tip(node,{title:x.title,big:range(x)})
   }
   node.item=x
   return node
 }
 function dayHead(d,i){
   const todayHere=d.date===today,finish=todayHere&&closing&&!compact.matches
   const allDone=todayHere&&log&&d.shown.some(x=>!x.meal)&&!left,open=d.list.filter(todo).length
   const text=d.missing?'还读不到':finish?closingText():allDone?'今天做完了':log?open+' 件未完成':'完成未知'
   const short=left?left+' 件没勾':'做完了'
   const head=btn('day wks-msd'+(sel===i?' picked':'')+(todayHere?' actual':'')+(finish?' finish':''),(todayHere?'今天':wd(d.date))+' '+ +d.date.slice(8)+'，'+(finish&&sel!==i?short:text)+'，'+(todayHere?wd(d.date)+' ':'')+date(d.date),()=>sel===i?brief(d.date):changeDay(i),
     el('weekday',todayHere?'今天':wd(d.date)),' ',el('number',+d.date.slice(8)),' ',
     sel===i&&el('left',text,icon('go')),
     finish&&sel!==i?el('finishNote',short):h('i',{class:'mini'},d.list.map(x=>h('i',{class:x.done?'filled':''}))))
   head.setAttribute('aria-pressed',String(sel===i))
   head.dataset.date=d.date
   const k=choices.findIndex(o=>o.date===d.date)
   if(k>=0)head.dataset.mdi=k
   return head
 }
 function board(){
   const ticks=Array.from({length:13},(_,j)=>j+7)
   const axis=el('axis',ticks.map(v=>el('tick',hm(v*60))))
   const cols=days.map((d,i)=>{
     const day=d.shown.filter(valid),list=day.filter(x=>!x.carry&&x.start>=from&&x.start<to),extra=day.filter(x=>!list.includes(x))
     const track=el('weekTrack')
     if(d.missing)track.append(el('noRead','还读不到'))
     else if(i===sel&&!day.length)track.append(d.list.length?btn('noPlan','清除筛选',()=>{filter=-1;focus=false;render()}):shut(d)?el('noRead',unplanned(d)):btn('noPlan','新建安排，当天没有安排',()=>edit(null,d.date),'＋ 新建安排'))
     track.append(...list.map(x=>event(x,i,track)))
     track.onpointerdown=e=>{if(e.target===track)drag(e,track,i)}
     track.ondblclick=e=>{if(e.target===track)shut(d)?toast('这天的日程还没排出来，还不能加'):edit(null,d.date,from+15*Math.round(e.offsetY/track.clientHeight*52))}
     if(d.date===today&&now>=from&&now<to){
       const line=el('now'+(active&&active.start<=at(active.d.date)&&!active.carry?' across':''),el('stamp',hm(now)));line.style.top=(now-from)/(to-from)*100+'%';track.append(line)
     }
     const first=extra.find(x=>x===active)||extra.find(x=>x.start>=to&&!x.done)||extra[0],rest=extra.filter(x=>x!==first)
     const ordered=first?[first,...rest]:[]
     const night=el('night'+(rest.length?' multiple':''),
       rest.length?el('nightList',ordered.map(x=>event(x,i,null,false,true))):first?event(first,i,null,false,true):d.missing?'':'—',
       rest.length>0&&btn('link',wd(d.date)+' 早晚另有 '+rest.length+' 件',()=>modal(wd(d.date)+'，早晚',extra.map(row)),'另有 '+rest.length+' 件'))
     if(rest.length)night.dataset.wd=wd(d.date)
     return el('column wks-col'+(d.date===today?' today':'')+(i===sel?' wide':''),dayHead(d,i),track,night)
   })
   return el('k-card board wks-grid'+(active&&(active.carry||active.start>=to)?' lateMain':''),el('column ruler',el('axisHead',icon('plan')),axis,el('moon',icon('moon'),days.some(d=>d.shown.some(x=>x.carry||x.start<from))?'早晚':'晚上')),cols)
 }
 function phone(){
   const d=days[sel],list=d.shown.filter(valid),finish=d.date===today&&closing
   const [most,cap]=innerHeight<720?[4,4]:[6,5],full=list.length+finish>most,limit=cap-finish
   const first=Math.max(0,Math.min(list.length-limit,list.indexOf(active)-2))
   const view=full?list.slice(first,first+limit):list
   const evening=list.find(x=>x.start>=to&&!x.past&&!x.done)
   if(evening&&!view.includes(evening))view.splice(limit-1,1,evening)
   const filtering=filter>=0||focus,category=focus?'专注安排':cats[filter]?.[0]
   const clear=()=>{focus=false;filter=-1;render();root.querySelector('.usage').focus()}
   const blank=d.missing?el('blank','这天的安排还读不到'):filtering&&d.list.length?el('blank','这天没有 '+category+'，其他安排 '+d.list.length+' 件',btn('noPlan','看全部',clear)):shut(d)?el('blank',unplanned(d)):el('blank','当天没有安排',btn('noPlan','新建安排',()=>edit()))
   const used='这周用时 '+(log?hours(sum(items.filter(x=>x.done))):'—')
   const box=el('phone',el('k-card strip',days.map(dayHead)),
    el('k-card agenda',filtering&&btn('clearFilter','只看 '+category+'，清除筛选',clear,'只看 '+category+' ×'),el('heading',date(d.date)+' '+wd(d.date),strays(),!d.missing&&btn('brief link','当天简报',()=>brief(d.date),'简报',icon('go'))),
     el('mobileList',view.length?view.map(x=>el('mobileRow'+(x===active?' current':'')+(x.start>=to&&!x.carry?' nightRow':''),el('hour',(x.carry?'昨天 ':'')+(x.row[0]||'待定'),x===active&&el('mobileNow')),event(x,sel,null,true))):blank,
      finish&&btn('finish',closingText()+'，看当天简报',()=>brief(d.date),card({solid:true,body:el('finishText',closingText())})),
      full&&btn('link','查看全部 '+list.length+' 件',()=>brief(d.date)))),
    el('foot',btn('k-card late',lateCount(),overdue,icon('inbox'),lateCount()),btn('k-card usage',used,()=>stats(),icon('radar'),used)))
   let start
   box.ontouchstart=e=>start=e.touches.length===1?e.touches[0]:null
   box.ontouchend=e=>{
     if(!start)return
     const dx=e.changedTouches[0].clientX-start.clientX,dy=e.changedTouches[0].clientY-start.clientY
     start=null
     if(Math.abs(dx)>64&&Math.abs(dx)>2*Math.abs(dy))changeDay(sel-Math.sign(dx)) // 竖着划是在看，不翻天
   }
   return box
 }
 function pageTop(){
   const mobile=compact.matches,end=shift(base,6),off=!week,prev=!hasWeek(shift(base,-7)),next=!hasWeek(shift(base,7))
   const bad=!week?'':error?'同步断开，上次读取 '+lastRead:logError?'读不到完成记录':''
   const status=bad?el('failure offline',btn('action',bad+'，重试',reload,icon('unlink'),bad)):(week||failed)&&btn('sync',week?'已同步，点一下重新读取':'重试',async()=>{await reload();if(!error&&!logError)toast('已同步')},icon('sync'),!mobile&&(week?'已同步':'重试'))
   const top=topBar({lead:foldButton(),title:'周计划',note:!mobile&&date(base)+'到 '+(base.slice(0,7)===end.slice(0,7)?+end.slice(8)+' 日':date(end)),status,
    actions:[el('nav',btn('prev','上一周'+(prev?'，还读不到':''),()=>changeDay(sel-7),'‹'),btn('today','今天',()=>{look(today);changeDay(sel)}),btn('next','下一周'+(next?'，还没排':''),()=>changeDay(sel+7),'›')),
     btn('focus'+(focus?' chosen':''),'专注',()=>{focus=!focus;filter=-1;render()},icon('crosshair'),!mobile&&'专注'),
     btn('create wks-planbtn wks-mplus','新建安排',()=>edit(),icon('plus'),!mobile&&'新建安排')]})
   top.querySelector('.focus').setAttribute('aria-pressed',String(focus))
   for(const [cls,no] of [['prev',off||prev],['next',off||next],['today',off],['focus',off],['create',off]])top.querySelector('.'+cls).disabled=no
   return top
 }
 // ticking：只换下面，页头不动
 function render(ticking=false){
   hideTip();refresh()
   const a=document.activeElement,keep=root.contains(a)&&place0(a),ring=keep&&a.matches(':focus-visible')
   const mobile=compact.matches
   const body=!week?el('k-card failure',failed?'读不到日程':'正在读日程',failed&&btn('action','重试',e=>{e.currentTarget.textContent='正在重试';reload()})):mobile?phone():el('desktop',board(),side())
   if(week&&!mobile)body.querySelector('.wide .day').classList.add('brief')
   if(!week)body.setAttribute('role','status')
   root.classList.toggle('offlineMode',!!week&&(error||logError))
   if(!ticking){const top=pageTop();topNode.replaceWith(top);topNode=top}
   bodyNode.replaceWith(body);bodyNode=body
   fitLate();fitNight() // 找回焦点以前就定好放几条
   if(keep&&!root.contains(document.activeElement))refocus(keep,ring)
   requestAnimationFrame(fit)
   document.fonts.ready.then(fit)
 }
 // 一块最矮 18px，刚好一行字；下面空着就撑到 28px，好点也好认
 const LOW=18,EASY=28
 function spread(track){
   const nodes=[...track.querySelectorAll('.event')],scale=track.clientHeight/(to-from)
   if(!nodes.length||!scale)return
   lanes(nodes.map(n=>n.item),LOW/scale)
   for(const node of nodes){
     const x=node.item,left=x.col/x.cols,right=(x.col+1)/x.cols
     const below=Math.min(...nodes.map(n=>n.item).filter(y=>y!==x&&y.start>=x.start&&y.col/y.cols<right-.001&&(y.col+1)/y.cols>left+.001).map(y=>(y.start-x.start)*scale))
     node.style.left=left*100+'%'
     node.style.width=100/x.cols+'%'
     node.style.minHeight=Math.max(LOW,Math.min(EASY,below))+'px'
     node.classList.toggle('split',x.cols>1)
     node.classList.toggle('slim',node.offsetHeight<24)
   }
 }
 // 过期卡放几条看剩下的高度：从多往少收，不挤上面那张卡、自己不出框为止，剩下的写「还有 N 件」
 function fitLate(){
   const card=root.querySelector('.backlog'),more=card?.querySelector('.more')
   if(!more)return
   const rows=[...card.querySelectorAll('.entry')],was=document.activeElement,held=rows.indexOf(was),onMore=more===was
   const ring=(onMore||held>=0)&&was.matches(':focus-visible')
   const boxes=[card.previousElementSibling,card.parentElement]
   const show=n=>{rows.forEach((r,i)=>r.hidden=i>=n);more.hidden=n===rows.length;more.textContent=more.hidden?'':n?'还有 '+(rows.length-n)+' 件':'看这 '+rows.length+' 件'}
   // 光看溢出不够：最后一类可以把卡片下面的留白吃光还不算溢出，所以另量一次，至少留 12
   const last=boxes[0].querySelector('.filter:last-child'),low=()=>boxes[0].getBoundingClientRect().bottom-last.getBoundingClientRect().bottom<12
   let n=rows.length
   show(n)
   while(n&&(boxes.some(b=>b.scrollHeight>b.clientHeight+1)||low()))show(--n)
   // 上面试放时会把停着焦点的按钮藏一下，浏览器就把焦点摘了：放回去；收起的落到最后一条
   if(held>=n||onMore)(more.hidden?rows.at(-1):more).focus({preventScroll:true,focusVisible:ring})
 }
 // 晚上那行被主卡撑高时，其余列放得下就多露几件，剩下的才写「另有 N 件」
 function fitNight(){
   for(const night of root.querySelectorAll('.board .night')){
     const box=night.querySelector('.nightList'),more=night.querySelector(':scope>.link')
     if(!box||!more||!night.clientHeight)continue
     const evs=[...box.querySelectorAll('.event')],was=document.activeElement,held=evs.indexOf(was),onMore=more===was
     const ring=(onMore||held>=0)&&was.matches(':focus-visible')
     const show=n=>{
       evs.forEach((e,i)=>e.hidden=i>=n)
       const left=evs.length-n
       more.hidden=left<=0
       if(left>0){more.textContent='另有 '+left+' 件';more.setAttribute('aria-label',night.dataset.wd+' 早晚另有 '+left+' 件')}
     }
     let n=evs.length
     show(n)
     while(n>1&&(night.scrollHeight>night.clientHeight+1||box.scrollHeight>box.clientHeight+1))show(--n)
     // 试放时会把停着焦点的按钮或小卡藏一下，浏览器就把焦点摘了：放回去；不用显示了就落到这一格最后一件
     if(held>=n||onMore)(more.hidden?evs[n-1]:more).focus({preventScroll:true,focusVisible:ring})
   }
 }
 function fit(){
   fitLate()
   fitNight()
   root.querySelectorAll('.weekTrack').forEach(spread)
   for(const node of root.querySelectorAll('.event')){
     // 按外框算：并排的矮块会把上下透明边收窄，按里面算会来回变
     node.classList.toggle('tiny',node.offsetHeight<31)
     const title=node.querySelector('.title'),name=title.querySelector('span'),until=node.querySelector('.until'),time=node.querySelector('.time'),head=node.querySelector('.liveHead')
     const room=node.clientHeight,width=node.clientWidth,full=node.item.short
     if(!room)continue
     const mobile=!!node.closest('.phone'),text=node.querySelector('.eventText')
     const fits=()=>text.scrollHeight<=room&&title.scrollWidth<=title.clientWidth+1
     const squash=ok=>trim(name,full,ok)||trim(name,full,ok,1)
     name.textContent=full
     title.hidden=false
     node.classList.remove('nightTightPad','stackNight','noNightTime')
     if(until){until.hidden=true;until.end??=until.textContent.slice(-5);node.classList.remove('beside')}
     node.classList.toggle('tight',room<40||width<74)
     node.classList.toggle('short',room<72||width<138||title.textContent.length>=32&&room<120)
     if(head){
       const whole=()=>fits()&&text.scrollWidth<=text.clientWidth+1
       node.classList.remove('bare','narrow','snug')
       // 时间不折行：放不下先收「还有」，再放不下换成小字那份时间
       const left=node.querySelector('.remaining'),lead=left.querySelector('.lead')
       const spills=()=>left.checkVisibility()&&left.scrollWidth>left.clientWidth+1
       const squeeze=()=>{lead.hidden=false;if(spills())lead.hidden=true;if(spills())node.classList.add('narrow')}
       if(node.matches('.upcoming')&&width>=150&&room>=46&&room<94){node.classList.add('short');head.hidden=false}
       else{
         head.hidden=(room<94&&node.closest('.night')===null)||width<150||node.classList.contains('short')
         if(text.scrollHeight>room-4)head.hidden=true
         if(text.scrollHeight>room-4)node.classList.add('short')
       }
       squeeze()
       // 松的 2px 放不下先退回 0px，再放不下才收成 bare
       if(!whole()&&node.matches('.upcoming.short')){node.classList.add('snug');squeeze()}
       // 小块放不下就只留标题；大块先让长标题少几个字
       if(!whole()&&(width<138||room<34||!trim(name,full,whole,4))){node.classList.add('bare');squash(whole)}
       continue
     }
     time.hidden=!mobile&&(room<43||width<51)
     time.querySelector('svg').style.display=room<62||width<74||mobile?'none':''
     if(!mobile&&(time.scrollWidth>time.clientWidth+1||text.scrollHeight>room))time.hidden=true
     if(!mobile&&text.scrollHeight>room)node.classList.add('tight')
     // 放不下就留开头几个字，全名在悬停、读屏和详情里
     if(node.matches('.board .column:not(.wide) .night .event:not(.live)')){
       // 窄列晚上小卡：并排、缩内边距、上下排，先看哪种放得下全名，再看哪种放得下短的；都不行才收时间，再来一遍。
       // 收了时间还是连第一段都放不下，就只能拆段：时间白收了，先放回来试
       const lay=put=>[[],['nightTightPad'],['nightTightPad','stackNight']].some(on=>{
         node.classList.remove('nightTightPad','stackNight')
         node.classList.add(...on)
         return put()
       })
       const place=()=>lay(()=>{name.textContent=full;return fits()})||lay(()=>trim(name,full,fits))
       const was=time.hidden,noTime=on=>{node.classList.toggle('noNightTime',on);time.hidden=on||was}
       if(!place()){
         noTime(true)
         if(!place()){noTime(false);if(!trim(name,full,fits,1)){noTime(true);trim(name,full,fits,1)}}
       }
     }else if(!squash(fits)&&!mobile&&text.scrollHeight>room)title.hidden=true
     if(until){
       const kept=name.textContent,timeOff=time.hidden,clear=[...kept].length>=Math.min(4,[...full].length)
       const stacked=node.matches('.board .column:not(.wide) .event')
       const fitUntil=list=>list.some(([beside,word])=>{node.classList.toggle('beside',beside);until.textContent=word+' '+until.end;return text.scrollHeight<=room&&text.scrollWidth<=text.clientWidth&&until.scrollWidth<=until.clientWidth})
       until.hidden=false
       if(stacked){
         // 窄列：先上下排，标题整词占一行、「续到」放第二行（先收掉重复的开始时间）；只有矮到放不下两行且并排不折标题时才并排
         time.hidden=true
         const oneLine=()=>{const rg=document.createRange();rg.selectNodeContents(name);return new Set([...rg.getClientRects()].filter(q=>q.width>1).map(q=>Math.round(q.top))).size<=1}
         const putStack=()=>fitUntil([[false,'续到'],[false,'到']])
         const putBeside=()=>[[true,'续到'],[true,'到']].some(([beside,word])=>{node.classList.toggle('beside',beside);until.textContent=word+' '+until.end;return text.scrollHeight<=room&&text.scrollWidth<=text.clientWidth&&until.scrollWidth<=until.clientWidth&&oneLine()})
         const put=()=>putStack()||putBeside()
         if(!clear||!put()&&(title.hidden||!trim(name,kept,putStack,4)&&!trim(name,kept,putBeside,4))){name.textContent=kept;until.hidden=true;time.hidden=timeOff;node.classList.remove('beside')}
       }else{
         // 宽列：先放标题下面，再试标题右边，再试短的；都放不下就让标题少几个字，但至少留四个
         const put=()=>fitUntil([[false,'续到'],[true,'续到'],[false,'到'],[true,'到']])
         if(!put())time.hidden=true
         if(!clear||!put()&&(mobile||title.hidden||!trim(name,kept,put,4))){name.textContent=kept;until.hidden=true;time.hidden=timeOff;node.classList.remove('beside')}
       }
     }
   }
   // 窄列里字截短了的，末尾淡出，看得出后面还有
   for(const node of root.querySelectorAll('.column:not(.wide) .event'))node.classList.toggle('cut',node.querySelector('.title span').textContent!==node.item.short)
 }
 const observer=new ResizeObserver(()=>{if(root.querySelector('.phone,.desktop')&&compact.matches!==!!root.querySelector('.phone'))render();else fit()})
 const keydown=e=>{
   if(e.key==='Escape'&&!e.defaultPrevented)shutBox() // 编辑框的 Esc 先由它自己问一句
   if(!dialog?.open&&e.key?.toLowerCase()==='r'&&!e.ctrlKey&&!e.metaKey&&!e.altKey)replay()
 }
 observer.observe(root)
 addEventListener('keydown',keydown)
 onLeave(()=>{
   abortDrag?.();observer.disconnect();shutBox();clearTimeout(noticeTimer)
   removeEventListener('keydown',keydown)
   for(const type of ['pointerup','pointercancel','blur'])window.removeEventListener(type,release,true)
 })
 render()
 live(['schedule','log'],reload)
 every(()=>{tick();if(pending&&!held&&!writing)reload()},1000)
 load('/api/review/weights').then(v=>{if(Array.isArray(v))weights=v.filter(w=>w?.name&&typeof w.code==='string')})
 await reload()
 if(alive())every(reload,60000) // 首次读完才开始计时：先登记的话，第一次重读会和首次的超时撞在一起
}
