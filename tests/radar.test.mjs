import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as radar from '../web/radar.js';

const {
  escHtml, usableAvatar, coverOf, initial, itemUrl, itemStateUrl,
  dayText, monthDay, nextText, rankText, cleanStepTitle, titleOf, brief, nameOf,
} = radar;

const M = '/api/radar/media/';
const gh = (cover_w, cover_h, more = {}) => ({
  source: 'github', id: 'gh:o/r', title: 'o/r',
  cover_kind: 'readme', cover_url: `${M}a.jpg`, avatar_url: `${M}av.jpg`,
  cover_w, cover_h, ...more,
});

test('封面分类：横图铺满，方图竖图放旁边不裁，超宽图完整放下', () => {
  const fit = (w, h, more) => radar.coverLayout(gh(w, h, more)).fit;
  for (const [w, h] of [[1280, 640], [2400, 1350], [1560, 1150], [800, 594], [2172, 724]]) assert.equal(fit(w, h), 'fill', `${w}×${h}`);
  for (const [w, h] of [[1024, 1024], [512, 512], [1125, 2000], [717, 561]]) assert.equal(fit(w, h), 'side', `${w}×${h}`);
  for (const [w, h] of [[816, 197], [1600, 440], [2560, 640]]) assert.equal(fit(w, h), 'wide', `${w}×${h}`);
  assert.equal(fit(1300, 1000), 'fill');
  assert.equal(fit(3200, 1000), 'fill');
  assert.equal(fit(3201, 1000), 'wide');
  assert.equal(fit(1299, 1000), 'side');
  assert.deepEqual(radar.coverLayout(gh(1280, 640)), { fit: 'fill', url: `${M}a.jpg`, avatar: false, w: 1280, h: 640 });
});

test('封面分类：readme、social、tweet_media 三种大图才算封面，avatar 和别的类型不当大图', () => {
  for (const cover_kind of ['readme', 'social', 'tweet_media']) {
    assert.equal(coverOf(gh(1280, 640, { cover_kind })), `${M}a.jpg`, cover_kind);
    assert.deepEqual(radar.coverLayout(gh(1280, 640, { cover_kind })), { fit: 'fill', url: `${M}a.jpg`, avatar: false, w: 1280, h: 640 }, cover_kind);
  }
  assert.equal(coverOf(gh(200, 200, { cover_kind: 'avatar' })), '');
  assert.equal(coverOf(gh(1280, 640, { cover_kind: 'other' })), '');
  assert.equal(radar.coverLayout(gh(1280, 640, { cover_kind: 'other' })).url, `${M}av.jpg`);
});

test('封面分类：头像不铺满；没尺寸的图按不裁处理；没图返回 none', () => {
  const av = radar.coverLayout(gh(200, 200, { cover_kind: 'avatar', cover_url: `${M}av2.jpg`, avatar_url: null }));
  assert.equal(av.fit, 'side');
  assert.equal(av.avatar, true);
  assert.equal(av.url, `${M}av2.jpg`);
  assert.equal(radar.coverLayout(gh(400, 200, { cover_kind: 'avatar' })).fit, 'side');
  assert.equal(radar.coverLayout(gh(null, null)).fit, 'wide');
  assert.deepEqual(radar.coverLayout(gh(null, null, { cover_kind: 'none', cover_url: null })), { fit: 'side', url: `${M}av.jpg`, avatar: true, w: null, h: null });
  assert.deepEqual(radar.coverLayout({ source: 'x', title: 't', cover_kind: 'none', cover_url: null, avatar_url: null }), { fit: 'none', url: '', avatar: false, w: null, h: null });
  assert.equal(radar.coverLayout(null).fit, 'none');
});

test('总览头条的横图：1181 宽以上放右边；更窄时裁掉不超过 15% 才铺满', () => {
  const fit = (w, h, box) => radar.coverLayout(gh(w, h), { box }).fit;
  assert.equal(fit(2400, 1350, { vw: 1181, w: 356, h: 200 }), 'side');
  assert.equal(fit(1560, 1150, { vw: 1440, w: 648, h: 148 }), 'side');
  const phone = { vw: 390, w: 360, h: 176 };
  assert.equal(fit(1280, 640, phone), 'fill');
  assert.equal(fit(1560, 1150, phone), 'side');
  const sq = { vw: 390, w: 200, h: 100 };
  assert.equal(fit(1700, 1000, sq), 'fill');
  assert.equal(fit(1690, 1000, sq), 'side');
  assert.equal(fit(2350, 1000, sq), 'fill');
  assert.equal(fit(2360, 1000, sq), 'side');
  assert.equal(fit(512, 512, phone), 'side');
  assert.equal(fit(2560, 640, { vw: 1440, w: 648, h: 148 }), 'wide');
});

test('封面只认本机 /api/radar/media/ 地址', () => {
  for (const cover_url of ['https://example.com/x.png', 'http://example.com/x.png', 'javascript:alert(1)', '/static/x.png', `${M}../etc.png`]) {
    assert.equal(coverOf(gh(1280, 640, { cover_url })), '', cover_url);
    assert.equal(radar.coverLayout(gh(1280, 640, { cover_url, avatar_url: null })).fit, 'none', cover_url);
  }
});

test('头像解析与首字母兜底', () => {
  assert.equal(usableAvatar({ avatar_url: `${M}av.jpg` }), `${M}av.jpg`);
  assert.equal(usableAvatar({ avatar_url: null, cover_kind: 'avatar', cover_url: `${M}av2.jpg` }), `${M}av2.jpg`);
  assert.equal(usableAvatar({ avatar_url: 'https://pbs.twimg.com/a.jpg' }), '');
  assert.equal(usableAvatar({ avatar_url: 'javascript:alert(1)' }), '');
  assert.equal(initial({ source: 'github', id: 'gh:Leonxlnx/cinetic', title: 'Leonxlnx/cinetic' }), 'C');
  assert.equal(initial({ source: 'x', author_name: 'OpenAI', handle: '@OpenAI' }), 'O');
  assert.equal(nameOf({ source: 'x', handle: '@@soft_press' }), '@soft_press');
  assert.equal(nameOf({ source: 'github', id: 'gh:o/r@2' }), 'o/r');
});

test('有中文：one_liner 当主文案，desc 当副标题', () => {
  const it = { source: 'github', title: 'o/r', one_liner: '把AI知识打成可验真的本地镜像', desc: 'The open framework AI agents use' };
  assert.deepEqual(radar.itemCopy(it), { primary: '把AI知识打成可验真的本地镜像', subtitle: 'The open framework AI agents use', missingZh: false });
  assert.deepEqual(radar.itemCopy({ ...it, desc: null }), { primary: '把AI知识打成可验真的本地镜像', subtitle: '', missingZh: false });
  assert.equal(titleOf(it), '把AI知识打成可验真的本地镜像');
});

test('没有中文：主文案用原标题或断句，空白 one_liner 算没有中文', () => {
  assert.deepEqual(
    radar.itemCopy({ source: 'github', title: 'jub0t/Concat', one_liner: null, desc: 'The open-source CapCut alternative' }),
    { primary: 'jub0t/Concat', subtitle: 'The open-source CapCut alternative', missingZh: true },
  );
  assert.deepEqual(
    radar.itemCopy({ source: 'github', title: 'o/r', one_liner: '   ', desc: null }),
    { primary: 'o/r', subtitle: '', missingZh: true },
  );
  assert.equal(titleOf({ source: 'github', title: 'o/r', one_liner: '   ' }), 'o/r');
  assert.equal(titleOf({ source: 'github', title: 'o/r', one_liner: null, desc: 'A tiny sync tool for local notes.' }), 'A tiny sync tool for local notes.');
  assert.equal(titleOf({ source: 'x', title: '', one_liner: '', desc: '正文第一句，用来兜底。' }), '正文第一句，用来兜底。');
  const long = '这是第一句很长的说明，这是第二句很长的说明，这是第三句很长的说明，这是第四句很长的说明，这是第五句很长的说明，这是第六句。';
  assert.ok(brief(long, 40).length <= 40 && !/[，。、]$/.test(brief(long, 40)));
});

test('没有中文的 X 帖：标题就是正文开头时不写两遍', () => {
  const desc = 'Google and others are all now shipping\nfantastic models at an ever increasing pace.';
  const cut = 'Google and others are all now shipping fantastic mod';
  const primary = title => {
    const { primary: p, ...rest } = radar.itemCopy({ source: 'x', title, one_liner: null, desc });
    assert.deepEqual(rest, { subtitle: '', missingZh: true });
    return p;
  };
  assert.equal(primary(cut), `${cut}…`);
  assert.equal(primary('Google and others '), 'Google and others…');
  for (const title of [`${cut}…`, `${cut}...`, desc.replace('\n', ' ')]) assert.equal(primary(title), title);
  assert.equal(radar.itemCopy({ source: 'x', title: '另起的标题', one_liner: null, desc }).subtitle, desc);
});

test('领域简称：内置 id 用默认简称，自定义名称优先显示，认不出的用接口的名字', () => {
  const defaults = [
    ['ai_product', 'AI 产品'],
    ['creator', '自媒体短视频'],
    ['learning', '学习方法'],
    ['pkm', '知识管理'],
    ['workbench', '个人工作台与工程'],
    ['ui_design', 'UI 设计'],
    ['quant', '量化交易'],
    ['trending', '全网热门风向'],
  ];
  assert.deepEqual(
    defaults.map(([id, name]) => radar.domainShort({ id, name })),
    ['AI', '自媒体', '学习', '知识', '工程', 'UI', '量化', '热门'],
  );
  assert.deepEqual(
    defaults.map(([id]) => radar.domainShort({ id })),
    ['AI', '自媒体', '学习', '知识', '工程', 'UI', '量化', '热门'],
  );
  assert.equal(radar.domainShort({ id: 'workbench', name: 'AI 工程与智能体' }), 'AI 工程与智能体');
  assert.equal(radar.domainShort({ id: 'ui_design', name: 'UI 与前端' }), 'UI 与前端');
  assert.equal(radar.domainShort({ id: 'new_one', name: '新领域' }), '新领域');
  assert.equal(radar.domainShort({ id: 'constructor', name: '构造' }), '构造');
});

test('findTop：优先匹配接口 top，对不上取热度最高，一条都没有返回 null', () => {
  const domains = [
    { id: 'a', items: [{ id: '1', score: null }, { id: '2', score: 80 }] },
    { id: 'b', items: [] },
    { id: 'c', items: [{ id: '3', score: 95 }, { id: '4', score: 95 }] },
  ];
  assert.equal(radar.findTop({ top: { domain: 'a', id: '2' }, domains }).item.id, '2');
  for (const top of [null, undefined, { domain: 'a', id: '9' }, { domain: 'none', id: '1' }]) {
    const got = radar.findTop({ top, domains });
    assert.equal(got.item.id, '3');
    assert.equal(got.domain.id, 'c');
  }
  assert.equal(radar.findTop({ top: { domain: 'b', id: '1' }, domains: [domains[1]] }), null);
  assert.equal(radar.findTop(null), null);
});

test('接口形状校验：domainsOk 与 daysOk', () => {
  assert.equal(radar.domainsOk({ domains: [{ items: [] }, { items: [{}] }] }), true);
  for (const bad of [null, undefined, {}, [], { domains: null }, { domains: {} }, { domains: [null] }, { domains: [{ items: [] }, {}] }, { domains: [{ items: null }] }]) {
    assert.equal(radar.domainsOk(bad), false, JSON.stringify(bad));
  }
  assert.equal(radar.daysOk({ today: '2026-12-27', days: [] }), true);
  for (const bad of [null, {}, { today: 'bad', days: [] }, { today: '2026-12-27', days: null }]) {
    assert.equal(radar.daysOk(bad), false, JSON.stringify(bad));
  }
});

test('转义函数把 <script>、"、& 转成实体', () => {
  assert.equal(
    escHtml('<script>alert("x" & \'y\')</script>'),
    '&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;',
  );
  assert.equal(escHtml(null), '');
  assert.equal(escHtml(123), '123');
});

test('外链只放行 http 和 https', () => {
  for (const u of ['https://example.com/a?b=1', 'http://example.com', 'HTTPS://EXAMPLE.COM/']) assert.equal(radar.safeUrl(u), u);
  for (const u of ['javascript:alert(1)', 'JavaScript:alert(1)//https://a.b', ' https://example.com', 'data:text/html,<b>x</b>', '//example.com', '/api/x', 'ftp://a.b', '', null, undefined, 1, {}]) {
    assert.equal(radar.safeUrl(u), '', String(u));
  }
});

test('id 含 / 时拼出的 URL 不编码（合同约定）', () => {
  assert.equal(itemUrl('gh:owner/repo'), '/api/radar/items/gh:owner/repo');
  assert.equal(itemStateUrl('gh:owner/repo'), '/api/radar/items/gh:owner/repo/state');
  assert.equal(itemUrl('x:2132999000000000001'), '/api/radar/items/x:2132999000000000001');
});

test('名次文案：rank <= 0 不显示，升/降/新上榜按规则写', () => {
  assert.equal(rankText({ rank: 0 }), '');
  assert.equal(rankText({ rank: null }), '');
  assert.equal(rankText({ rank: 1, is_new: true, rank_prev: 3 }), '第 1 名');
  assert.equal(rankText({ rank: 2, is_new: false, rank_prev: 5 }), '第 2 名，升 3 名');
  assert.equal(rankText({ rank: 4, is_new: false, rank_prev: 1 }), '第 4 名，降 3 名');
  assert.equal(rankText({ rank: 2, is_new: false, rank_prev: 2 }), '第 2 名');
  assert.equal(cleanStepTitle('1. 先读文件'), '先读文件');
  assert.equal(cleanStepTitle('再写代码'), '再写代码');
});

test('日期标签跨年：昨天照样叫昨天，不同年份带年份', () => {
  assert.equal(dayText('2026-12-31', '2027-01-01'), '昨天');
  assert.equal(dayText('2026-12-30', '2027-01-02'), '2026年12月30日');
  assert.equal(dayText('2027-01-01', '2027-01-03'), '1月1日');
  assert.equal(monthDay('2027-01-05', '2026-12-27'), '2027年1月5日');
});

test('nextText：未到显示、已过/同分钟隐藏、跨年带年份、坏值返回空；内部工具不导出', () => {
  assert.equal('isLocalMediaUrl' in radar, false);
  assert.equal('timeOf' in radar, false);
  const base = Date.parse('2026-12-26T09:00:00Z');
  assert.equal(nextText('2026-12-26T09:00:00Z', base), '');
  assert.equal(nextText('2026-12-26T09:00:59Z', base), '');
  assert.equal(nextText('2026-12-26T08:59:00Z', base), '');
  assert.match(nextText('2026-12-26T09:01:00Z', base), /^下次抓：/);
  assert.match(nextText('2027-01-05T08:30:00Z', base), /^下次抓：2027年1月5日 /);
  for (const bad of [null, undefined, '', 'soon', 123, '2026-02-30T08:30:00Z', '2026-13-01T08:30:00Z', '2026-12-27']) {
    assert.equal(nextText(bad, base), '', String(bad));
  }
});

test('notemd.render({ wiki: false }) 把 ![[...]] 与 [[...]] 原样当纯文字，不生成本机 img 或 #/note 链，默认模式不受影响', async () => {
  class FakeEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.children = [];
      this.dataset = {};
      this.classList = { toggle() {}, add() {}, remove() {}, contains() { return false; } };
      this.style = {};
      this._text = '';
    }
    set textContent(v) { this._text = String(v ?? ''); this.children = []; }
    get textContent() { return this._text + this.children.map(c => (typeof c === 'string' ? c : c.textContent)).join(''); }
    append(...xs) { this.children.push(...xs); }
    prepend(...xs) { this.children.unshift(...xs); }
    querySelector() { return new FakeEl('b'); }
    setAttribute(k, v) { this[k] = v; }
    addEventListener() {}
    removeEventListener() {}
    dispatchEvent() {}
    getBoundingClientRect() { return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }; }
    close() {}
    showModal() {}
  }
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevAdd = globalThis.addEventListener;
  const prevRem = globalThis.removeEventListener;
  const prevMM = globalThis.matchMedia;
  globalThis.window = globalThis;
  globalThis.document = {
    createElement: tag => new FakeEl(tag),
    getElementById: () => new FakeEl('div'),
    documentElement: { classList: { contains: () => false } },
  };
  globalThis.addEventListener = () => {};
  globalThis.removeEventListener = () => {};
  globalThis.matchMedia = () => ({ matches: false });

  try {
    const { render } = await import('../web/notemd.js');
    const md = [
      '![[secret.png]]',
      '',
      '行内嵌图 ![[other.png]] 和双链 [[内部笔记|别名]] 与 [外链](https://example.com) 及 [坏链](javascript:alert(1)) 与 <script>x</script>',
      '',
      '| 列 | 值 |',
      '|---|---|',
      '| 双链 | [[表格里]] ![[t.png]] |',
      '',
      '```python',
      'print("ok")',
      '```',
    ].join('\n');

    const walk = nodes => {
      const out = [];
      for (const n of nodes) {
        if (typeof n === 'string') continue;
        out.push(n);
        out.push(...walk(n.children));
      }
      return out;
    };

    const safeNodes = render(md, { wiki: false });
    const safeAll = walk(safeNodes);
    const safeImgs = safeAll.filter(n => n.tagName === 'IMG');
    const safeLinks = safeAll.filter(n => n.tagName === 'A');
    const safeText = safeNodes.map(n => n.textContent).join('\n');
    assert.equal(safeImgs.length, 0);
    assert.deepEqual(safeLinks.map(a => a.href), ['https://example.com']);
    assert.ok(safeText.includes('![[secret.png]]'));
    assert.ok(safeText.includes('![[other.png]]'));
    assert.ok(safeText.includes('[[内部笔记|别名]]'));
    assert.ok(safeText.includes('[[表格里]]'));
    assert.ok(safeAll.some(n => n.tagName === 'TABLE'));
    assert.ok(safeAll.some(n => n.tagName === 'PRE'));

    const defNodes = render('![[pic.png]]\n\n[[复习笔记]]');
    const defAll = walk(defNodes);
    assert.ok(defAll.some(n => n.tagName === 'IMG' && String(n.src).includes('/api/note/file?p=pic.png')));
    assert.ok(defAll.some(n => n.tagName === 'A' && String(n.href).startsWith('#/note?n=')));
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.addEventListener = prevAdd;
    globalThis.removeEventListener = prevRem;
    globalThis.matchMedia = prevMM;
  }
});

test('领域说明认得后端会写的每一句：哪边没配、为什么，真没配才算没配', () => {
  const BAD = '配置 radar_domains 写得不对（每个领域要写成 {"github": ["搜索式"]}）';
  const LOST = 'X 账号文件没有或读不了，这个领域没有 X 来源', KEY = 'X 账号文件里没有「编的键」的账号列表', NAME = 'X 账号文件里「编的键」有非法账号名，已跳过';
  const NONE = '这个领域还没配来源';
  const see = (note, items = []) => {
    const s = radar.sourceState({ note, items });
    return [s.unset, s.trouble, s.failed, s.never, s.why.github, s.why.x];
  };
  // 只有配置那几句，又没条目：真没配
  assert.deepEqual(see(NONE), [true, true, false, false, NONE, NONE]);
  assert.deepEqual(see(BAD), [true, true, false, false, BAD, 'X 还没配来源']);
  for (const t of [LOST, KEY, NAME]) assert.deepEqual(see(t), [true, true, false, false, 'GitHub 还没配来源', t], t);
  assert.deepEqual(see(`${BAD}；${LOST}`), [true, true, false, false, BAD, LOST]);
  // 后面跟着这次的状况：另一边在正常抓，只写坏的那边
  const NOW = ['还没抓过', '抓取失败，显示的是上次的', '抓取失败，还没有能显示的', '今天没有够格的', '今天够格的只有 2 条'];
  for (const t of NOW) {
    const failed = t.startsWith('抓取失败'), never = t === '还没抓过';
    assert.deepEqual(see(t), [false, false, failed, never, '', ''], t);
    for (const x of [LOST, KEY]) assert.deepEqual(see(`${x}；${t}`), [false, true, failed, never, '', x], `${x}；${t}`);
    assert.deepEqual(see(`${BAD}；${t}`), [false, true, failed, never, BAD, ''], t);
    assert.deepEqual(see(`${NAME}；${t}`), [false, true, failed, never, '', ''], '只跳过几个名字，X 照样在抓');
  }
  // 一边没抓全：那边一条都没有时说没抓全，不写成「没有够格的」；不当成整个失败，也不当成没配
  const PART = { github: 'GitHub 这次没抓全，用上次的补了', x: 'X 这次没抓全，用上次的补了' }, SAID = { github: 'GitHub 这次没抓全', x: 'X 这次没抓全' };
  for (const tail of ['', '；今天没有够格的']) {
    assert.deepEqual(see(PART.github + tail), [false, true, false, false, SAID.github, '']);
    assert.deepEqual(see(PART.x + tail), [false, true, false, false, '', SAID.x]);
    assert.deepEqual(see(`${PART.github}；${PART.x}${tail}`), [false, true, false, false, SAID.github, SAID.x]);
  }
  // 一边没配好、又有一边没抓全：各写各的，落在同一边就两句都写
  for (const x of [LOST, KEY]) {
    assert.deepEqual(see(`${x}；${PART.github}`), [false, true, false, false, SAID.github, x], x);
    assert.deepEqual(see(`${x}；${PART.x}`), [false, true, false, false, '', `${x}；${SAID.x}`], x);
  }
  assert.deepEqual(see(`${BAD}；${PART.github}`), [false, true, false, false, `${BAD}；${SAID.github}`, '']);
  assert.deepEqual(see(`${BAD}；${PART.x}`), [false, true, false, false, BAD, SAID.x]);
  assert.deepEqual(see(`${NAME}；${PART.github}`), [false, true, false, false, SAID.github, ''], '只跳过几个名字，X 照样在抓');
  assert.deepEqual(see(`${NAME}；${PART.x}`), [false, true, false, false, '', SAID.x], '跳过几个名字，剩下的又没抓全');
  assert.deepEqual(see(PART.github, [{}]), [false, false, false, false, SAID.github, ''], '有条目就照常显示');
  // 挑满了的日子后端不补状况，靠条目认
  assert.deepEqual(see(KEY, [{}]), [false, true, false, false, '', KEY]);
  assert.deepEqual(see(null), [false, false, false, false, '', '']);
});
