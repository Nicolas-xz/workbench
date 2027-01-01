// 右下角「问 Claude」：每页都在。打字或点话筒说话，交给 /api/chat；Claude 记了什么、改了什么列在回复下面。
// 对话只存在这个标签页（sessionStorage），关掉就清空
import { el, fetchTo, postJson, lsGet, lsSet, svgEl } from './ui.js';
import { createFrenchRecognizer } from './french-voice.js';

const KEY = 'wb-chat';
const ico = d => svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svgEl('path', { d }));
const IC = {
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3',
  bubble: 'M4 5h16v11H9l-5 4z',
  down: 'M6 9l6 6 6-6',
  up: 'M12 19V5M6 11l6-6 6 6',
};
// 空对话时的几句示范：点一下填进输入框，看过再发（手机上打字慢）
const EXAMPLES = ['TP1 做完了', '我晚了半小时，帮我重排今天', '把健身挪到明天'];
const rawMsgs = lsGet(KEY, [], 'session');
let msgs = Array.isArray(rawMsgs) ? rawMsgs : [];
const save = () => lsSet(KEY, msgs, 'session');

const fab = el('button', null, { type: 'button', className: 'chat-fab', ariaLabel: '问 Claude' });
fab.append(ico(IC.bubble), el('span', '问 Claude', { className: 'rl-l' }));
const panel = el('section', null, { className: 'chat', ariaLabel: '问 Claude', hidden: true });
const head = el('header');
const clear = el('button', '清空', { type: 'button', className: 'btn ghost' });
const close = el('button', null, { type: 'button', className: 'btn ghost ic', ariaLabel: '关闭' });
close.append(ico(IC.down));
head.append(close, el('b', '问 Claude'), clear);
const list = el('div', null, { className: 'chat-list', role: 'log', ariaLive: 'polite' });
const form = el('form', null, { className: 'chat-in' });
// 多行框：随字数长高；字号 16px，iPhone 点进去不会把整页放大
const input = el('textarea', null, { className: 'text', rows: 1, placeholder: '说点什么…', maxLength: 4000, ariaLabel: '说点什么', enterKeyHint: 'send' });
const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 132) + 'px'; };
input.oninput = grow;
// 回车发送，Shift+回车换行；中文输入法选字时的回车不算
input.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(input.value); } };
const mic = el('button', null, { type: 'button', className: 'btn mic', ariaLabel: '语音输入' });
mic.append(ico(IC.mic));
const send = el('button', null, { type: 'submit', className: 'btn primary send', ariaLabel: '发送' });
send.append(ico(IC.up));
form.append(input, mic, send);
panel.append(head, list, form);
// 按钮放进左栏最下面一组（同步点旁边）；手机上不露，从底栏「更多」里打开
document.getElementById('sync').before(fab);
document.body.append(panel);

const ACT = {
  log_done: a => a.result.error ? '没记上：' + a.result.error : '记了完成：' + a.input.title,
  log_question: a => a.result.error ? '没记上：' + a.result.error : '记了问题：' + a.input.question,
  edit_schedule: a => a.result.error ? '没改成：' + a.result.error : '改了日程：' + a.result.note,
  resolve_question: a => a.result.error ? '没标上：' + a.result.error : '问题标成已解决',
  check_review_item: a => a.result.error ? '没打上勾：' + a.result.error : (a.result.done ? '复习打勾：' : '取消打勾：') + a.result.item,
  log_gym: a => a.result.error ? '没记上：' + a.result.error : '记了健身：' + a.result.logged.join('、'),
  replan_today: a => a.result.error ? '没改成：' + a.result.error : [
    '重排了：' + (a.result.moved.join('、') || '没有要挪的'),
    a.result.overflow?.length ? '今天放不下：' + a.result.overflow.join('、') : '',
    a.result.calendar?.error || '',
  ].filter(Boolean).join('\n'),
  undo_replan: a => a.result.error ? '没撤销成：' + a.result.error : ['撤销了刚才的重排', a.result.calendar?.error || ''].filter(Boolean).join('\n'),
};
const pushErr = content => msgs.push({ role: 'assistant', error: true, content });

// 只有最近一次、还没撤销过的重排下面放「撤销」（服务器也只记一步）
function lastReplan() {
  let at = -1;
  msgs.forEach((m, i) => (m.actions || []).forEach(a => {
    if (a.result?.error) return;
    if (a.tool === 'replan_today') at = m.undone ? -1 : i;
    if (a.tool === 'undo_replan') at = -1;
  }));
  return at;
}
async function undo(m, btn) {
  btn.disabled = true;
  const r = await postJson('/api/replan/undo', {}).catch(() => null);
  const j = r ? await r.json().catch(() => ({})) : { error: '连不上工作台，稍后再试' };
  if (j.error || !r?.ok) pushErr('没撤销成：' + (j.error || j.detail || '稍后再试'));
  else { m.undone = true; msgs.push({ role: 'assistant', content: '撤销好了。', actions: [{ tool: 'undo_replan', input: {}, result: j }] }); }
  save();
  draw();
}
function bubble(m, i, undoAt) {
  const b = el('div', null, { className: 'msg ' + m.role + (m.error ? ' err' : '') });
  b.append(el('p', m.content));
  for (const a of m.actions || []) b.append(el('small', '✓ ' + (ACT[a.tool]?.(a) ?? a.tool), { className: a.result?.error ? 'bad' : '' }));
  if (i === undoAt) {
    const btn = el('button', '撤销', { type: 'button', className: 'btn ghost undo' });
    btn.onclick = () => undo(m, btn);
    b.append(btn);
  }
  return b;
}

let sugg = [], mem = [];
const loadList = async url => {
  try {
    return (await (await fetchTo(url)).json()).items || [];
  } catch {
    return [];
  }
};
const suggRow = (body, ...btns) => {
  const row = el('div', null, { className: 'sugg-i' }), wrap = el('span');
  wrap.append(...btns);
  row.append(body, wrap);
  return row;
};
const suggBox = (title, rows) => {
  const c = el('section', null, { className: 'sugg', ariaLabel: title });
  c.append(el('b', title), ...rows);
  return c;
};
// 每周日从改动记录里提的建议：点「好」写进日程规则，点「不用」以后不再提
function suggCard() {
  return suggBox('这周我注意到', sugg.map(s => {
    const yes = el('button', '好', { type: 'button', className: 'btn primary' });
    const no = el('button', '不用', { type: 'button', className: 'btn ghost' });
    const reply = ok => async () => {
      yes.disabled = no.disabled = true;
      const r = await postJson('/api/suggestions/' + encodeURIComponent(s.id), { ok }).catch(() => null);
      if (r?.ok) sugg = sugg.filter(x => x !== s);
      else {
        yes.disabled = no.disabled = false;
        pushErr('没记上，稍后再试');
      }
      draw();
    };
    yes.onclick = reply(true);
    no.onclick = reply(false);
    return suggRow(el('p', s.text), yes, no);
  }));
}
// 记忆里新记住的（每天整理的、对话里当场记的）：点「不对」删掉并恢复它替换掉的旧说法，「知道了」全部收起
function memCard() {
  const act = async (m, ok) => {
    const r = await postJson('/api/memory/changes/' + m.id, { ok }).catch(() => null);
    if (r?.status === 404) {
      mem = mem.filter(x => x !== m);
      msgs.push({ role: 'assistant', content: '这条已经不在了' });
      return true;
    }
    if (r?.ok) mem = mem.filter(x => x !== m);
    return !!r?.ok;
  };
  const done = el('button', '知道了', { type: 'button', className: 'btn primary' });
  done.onclick = async () => {
    done.disabled = true;
    for (const m of [...mem]) await act(m, true);
    draw();
  };
  return suggBox('我记住了', [
    ...mem.map(m => {
      const no = el('button', '不对', { type: 'button', className: 'btn ghost' });
      no.onclick = async () => {
        no.disabled = true;
        if (!await act(m, false)) {
          no.disabled = false;
          pushErr('没删掉，稍后再试');
        }
        draw();
      };
      const p = el('p', m.new);
      if (m.old) p.append(el('small', '原来：' + m.old, { className: 'mem-old' }));
      return suggRow(p, no);
    }),
    suggRow(el('span'), done),
  ]);
}
function empty() {
  const box = el('div', null, { className: 'chat-empty' });
  box.append(el('p', '说说今天做了什么、哪里没懂，或者要挪哪件事。', { className: 'note' }),
    ...EXAMPLES.map(t => {
      const b = el('button', t, { type: 'button', className: 'chat-ex' });
      b.onclick = () => {
        input.value = t;
        grow();
        input.focus();
      };
      return b;
    }));
  return box;
}
function draw(waiting) {
  const at = lastReplan();
  list.replaceChildren(...(mem.length ? [memCard()] : []), ...(sugg.length ? [suggCard()] : []),
    ...(msgs.length ? msgs.map((m, i) => bubble(m, i, at)) : [empty()]));
  if (waiting) list.append(el('div', '想一下……', { className: 'msg assistant wait' }));
  list.scrollTop = list.scrollHeight;
}

async function ask(text) {
  text = text.trim();
  if (!text || send.disabled) return;
  msgs = [...msgs, { role: 'user', content: text }].slice(-200);
  input.value = '';
  grow();
  send.disabled = true;
  draw(true);
  try {
    // 只把文字发回去（不带出错的那几条）；Claude 要查要改会自己调工具，可能要十几秒
    const history = msgs.filter(m => !m.error).map(m => ({ role: m.role, content: m.content })).slice(-40);
    const r = await postJson('/api/chat', { messages: history }, 'POST', 120000);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.detail || '没回上，稍后再试');
    msgs.push({ role: 'assistant', content: j.reply, actions: j.actions });
  } catch (e) {
    pushErr(e.name === 'TimeoutError' ? '等太久了，稍后再试' : e.message);
  }
  send.disabled = false;
  save();
  draw();
  input.focus();
}
form.onsubmit = e => { e.preventDefault(); ask(input.value); };
clear.onclick = () => { msgs = []; save(); draw(); };
// 手机上整屏打开：背后的页面不跟着滚；键盘弹出时面板只占键盘上面那块，输入框一直贴着键盘
const vv = window.visualViewport;
const fit = () => {
  const full = matchMedia('(max-width:820px)').matches && !panel.hidden;
  panel.style.height = full && vv ? vv.height + 'px' : '';
  panel.style.top = full && vv ? vv.offsetTop + 'px' : '';
  if (full) list.scrollTop = list.scrollHeight;
};
vv?.addEventListener('resize', fit);
vv?.addEventListener('scroll', fit);
const toggle = on => {
  panel.hidden = !on; fab.hidden = on;
  document.documentElement.classList.toggle('chat-open', on);
  fit();
  if (on) {
    draw();
    if (matchMedia('(pointer:fine)').matches) input.focus();
    loadList('/api/memory/changes').then(xs => {
      mem = xs;
      draw();
    });
    loadList('/api/suggestions').then(xs => {
      sugg = xs;
      draw();
    });
  }
};
fab.onclick = () => toggle(true);
// 手机上按钮不露，焦点回到打开它的「更多」
const shut = () => { toggle(false); (fab.checkVisibility() ? fab : document.querySelector('#side [data-r=more]')).focus(); };
close.onclick = shut;
addEventListener('keydown', e => { if (e.key === 'Escape' && !panel.hidden) shut(); });

// 语音：Edge / Chrome 自带的识别。点一下开始，停下来想也不断；再点一下停，字留在框里，自己看过再按发送（2026-11-25 用户：停顿就自动发出去不对）
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
// 出错要在对话里说出来，不然看起来就是「点了没反应」；标 error: true，不会发给 Claude
const MIC_ERR = {
  'not-allowed': '麦克风被拦了。Claude 应用里的浏览器不让用麦克风，请在 Edge 里打开 http://127.0.0.1:8790 再试；已经在 Edge 里的话，点地址栏左边的图标，把「麦克风」改成「允许」，再刷新。',
  'service-not-allowed': '这个浏览器不提供语音识别，请换 Edge 打开 http://127.0.0.1:8790。',
  'network': '语音识别要联网，现在连不上它的服务。Edge 最稳；Chrome 有时也连不上。',
  'audio-capture': '没找到麦克风，看看耳机或麦克风有没有插好、Windows 设置里有没有关掉。',
  'language-not-supported': '这个浏览器不支持中文语音识别，请换 Edge。',
};
if (!SR) mic.hidden = true;
else {
  let rec = null;
  mic.onclick = () => {
    if (rec) return rec.stop();
    const before = input.value; // 再点一次话筒，接着框里已有的字往后写
    rec = createFrenchRecognizer({
      lang: 'zh-CN',
      onUpdate({ full }) { input.value = before + full; },
      onStatus(msg, kind, err) {
        if (kind === 'error') {
          pushErr(MIC_ERR[err] || msg);
          draw();
        }
      },
      onStop() { rec = null; mic.classList.remove('on'); input.focus(); },
    });
    mic.classList.add('on');
    rec.start();
  };
}
