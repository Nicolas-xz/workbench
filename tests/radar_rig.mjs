// 不是测试：前沿页浏览器检查用的假服务和编的数据（图片在内存里按像素生成 PNG，不进仓库）。
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { shell } from './home_fake.mjs';

export const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };

// 内存生成合法 PNG（用于测试封面、浅色封面、头像和渐变不盖字）
const CRC_TBL = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TBL[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4), tag = Buffer.from(type, 'ascii'), crc = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  crc.writeUInt32BE(crc32(Buffer.concat([tag, data])), 0);
  return Buffer.concat([len, tag, data, crc]);
}
export function makePng(w, h, fill) {
  const row = w * 4 + 1, raw = Buffer.alloc(row * h);
  for (let y = 0; y < h; y++) {
    raw[y * row] = 0;
    for (let x = 0; x < w; x++) {
      const [r, g, b, a = 255] = fill(x, y, w, h);
      const p = y * row + 1 + x * 4;
      raw[p] = r; raw[p + 1] = g; raw[p + 2] = b; raw[p + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 1 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// 预生成几张不同比例、明暗的测试图（只读缓存，速度极快）
const MEDIA = {
  // 深色横图：左边 5% 留纯暗底，5% 起有明显亮色文字块（和样页 c01 几何一致）
  'c01.png': [1280, 640, makePng(320, 160, (x, y, w, h) => (x >= Math.floor(w * 0.05) && x < Math.floor(w * 0.65) && y >= Math.floor(h * 0.25) && y < Math.floor(h * 0.72) ? [220, 238, 255] : [14, 30, 52]))],
  // 浅色横图（触发 .framed）
  'c03.png': [1200, 630, makePng(240, 126, (x, y, w, h) => (x > 30 && x < w - 30 && y > 24 && y < h - 24 ? [36, 62, 108] : [242, 245, 249]))],
  // 常规横图（16:9 / 2:1 / 3:1）
  'c07.png': [1760, 1023, makePng(176, 102, (x, y) => ((x + y) % 24 < 6 ? [70, 96, 132] : [26, 40, 62]))],
  'c09.png': [1200, 675, makePng(160, 90, (x, y) => (y > 30 && y < 60 ? [180, 196, 220] : [28, 36, 54]))],
  // 偏高横图（ar=1.36 < 1.7，触发 .tall）
  'c15.png': [1560, 1150, makePng(156, 115, (x, y) => (x > 20 && x < 136 && y > 20 && y < 95 ? [210, 224, 244] : [30, 48, 72]))],
  'c21.png': [1280, 640, makePng(160, 80, (x, y) => (x > 24 && y > 16 && y < 64 ? [196, 218, 240] : [22, 42, 64]))],
  // 方图封面（600×600，供乙 3 检验讲解层方图限高居中）
  'sq.png': [600, 600, makePng(120, 120, (x, y) => (x > 16 && x < 104 && y > 16 && y < 104 ? [196, 214, 240] : [28, 44, 68]))],
  // 方形头像
  'av1.png': [200, 200, makePng(64, 64, (x, y) => (x > 16 && x < 48 && y > 16 && y < 48 ? [245, 248, 255] : [48, 76, 122]))],
  'av2.png': [200, 200, makePng(64, 64, (x, y) => (x > 16 && x < 48 && y > 16 && y < 48 ? [255, 244, 236] : [132, 58, 48]))],
};

export const TODAY = '2026-12-26';
export const NOW_ISO = '2026-12-26T09:00:00+01:00';
const NAMES = {
  ai_product: 'AI 产品',
  creator: '自媒体短视频',
  learning: '学习方法',
  pkm: '知识管理',
  workbench: '个人工作台与工程',
  ui_design: 'UI 设计',
  quant: '量化交易',
};
export const dayBefore = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') - n * 864e5).toISOString().slice(0, 10);

const SHAPES = { rise: [2, 3, 4, 7, 11, 17, 26], peak: [3, 9, 22, 18, 12, 8, 6], flat: [10, 12, 9, 11, 10, 12, 11], twin: [4, 14, 9, 5, 8, 18, 12] };
const spark = (week, shape) => { const s = SHAPES[shape], sum = s.reduce((a, b) => a + b); return s.map(x => Math.round(week * x / sum)); };
const img = f => (f ? `/api/radar/media/${f}` : null);
const gh = (repo, o) => ({ id: 'gh:' + repo, source: 'github', title: repo, url: 'https://github.com/' + repo, author_name: repo.split('/')[0], handle: null, lang: 'TypeScript', posted_at: null, spark: spark(o.week, o.shape || 'rise'), metric: { kind: 'stars_week', value: o.week, total: o.total, estimated: !!o.estimated }, ...o });
const head = desc => desc.replace(/\s+/g, ' ').slice(0, 80);
const x = (handle, n, o) => ({ id: `x:${handle}/${n}`, source: 'x', title: head(o.desc), url: `https://x.com/${handle}/status/${n}`, handle: '@' + handle, lang: null, posted_at: `2026-12-26T0${1 + handle.length % 7}:${10 + handle.length * 3}:00+01:00`, spark: null, metric: { kind: 'likes', value: o.likes, total: o.likes, estimated: false }, ...o });

const LONG_POST = `复习不是越勤越好。我把去年背的一千二百张卡片全翻了出来，按每张隔了多久才复习分成五堆，看哪一堆记得最牢。

先说结果：隔一天就复习的那堆，考试那周只记得六成；第一次隔两天、第二次隔一周、第三次隔三周的那堆，记得八成七。

原因不复杂。快忘还没忘的时候去想，脑子要费点力气，这一下力气就是记住的过程。刚看完马上再看，一点力气都没花，感觉很熟，其实没存进去。

所以我现在只做三件事。第一，学完当天不复习，只写下三个问题。第二，隔两天，先不看笔记，对着问题说一遍答案，说不出来的才翻回去看。第三，说得出来的，间隔翻倍；说不出来的，回到两天。

有人会问，那要用什么软件。什么都行，纸也行。我用过四种，差别远远小于「有没有先自己想一遍」。

还有一个容易踩的坑：卡片做得太长。一张卡片里有三个知识点，你想起两个，算会还是不会？拆成三张，每张只问一件事，间隔才排得准。

最后，别一次加太多。每天新加二十张，一个月后每天要复习的就超过一百张，多数人就是在这时候放弃的。每天五张，能一直做下去，比什么算法都管用。`;

const DEEP_LEAD = {
  tldr: '它把编程助手拆成一个空壳加一堆插件：读文件、跑命令、问模型，每样都能单独换掉。',
  sections: [
    { key: 'pain', title: '它解决什么麻烦', md: '现在的编程助手都是一整块。想换一个模型，或者不许它动某个目录，只能等作者更新，或者自己去改它的源码。\n\n同时用三个助手的人更麻烦：**同一条规矩要写三遍**，同一个工具要接三次。' },
    { key: 'how', title: '怎么做到的', md: '壳子本身只管两件事：把话传给模型，把模型要做的事分给插件。其余全在插件里，写法见[插件说明](https://example.com/plugins)。\n\n### 装一个插件\n\n```\nharness add no-push\n```' },
    { key: 'example', title: '举个例子', md: '比如你要「改完代码先跑检查，再让另一个模型看一遍」。\n\n- 以前：在每个助手的说明里各写一段，指望它记得。\n- 现在：写一个 `after-edit` 插件，壳子每次都会叫它，三个模型都绕不过去。' },
    { key: 'why_now', title: '为什么是现在', md: '这一周涨了 6,480 颗星，前三天很平，周四放出插件市场以后才陡起来。说明大家要的不是又一个助手，是能自己拼的那一层。' },
    { key: 'vs', title: '和别的比', md: '- 和整块的助手比：上手慢半小时，之后换模型、加规矩都不用等别人。\n- 和自己写脚本比：少写对话记录和断线重连这些杂活。' },
    { key: 'value', title: '对你有什么用', md: '你的工作台里有三个模型轮着干活，规矩写在三个地方。可以先只搬一条：把「不许推送」做成插件，看三个模型是不是都拦得住。大约一个晚上。' },
  ],
  how_steps: [
    { title: '壳子收到一句话', text: '先不急着问模型，把这句话交给所有「开头」插件，让它们补上规矩和背景。' },
    { title: '模型说要做什么', text: '模型只能提要求，比如「我要改这个文件」，它自己碰不到文件。' },
    { title: '插件决定做不做', text: '管文件的插件看一眼目录在不在允许的范围里，再动手或者拒绝。' },
    { title: '结果传回去', text: '做完、没做成、被拒绝，都原样告诉模型，它再想下一步。' },
  ],
  terms: [
    { word: '外壳', plain: '包在模型外面的那层程序，负责传话和动手。模型只会想，不会做。' },
    { word: '插件', plain: '一小段能单独装上、单独拆掉的功能，像手机壳上的挂绳孔。' },
    { word: '钩子', plain: '约好的时间点，比如「改文件之前」。到点了，壳子就叫挂在那里的插件。' },
  ],
  links: [{ url: 'https://example.com/plugins', label: '插件怎么写' }, { url: 'https://example.com/compare', label: '和另外两个外壳的对比' }],
};
const deep = (tldr, basics, how_steps, value) => ({
  tldr,
  sections: [{ key: 'pain', title: '它解决什么麻烦', md: basics }, { key: 'value', title: '对你有什么用', md: value }],
  how_steps,
  terms: [],
  links: [],
});

const POOL = {
  ai_product: [
    gh('tidepool/harness', { tags: ['Agent', 'Harness'], one_liner: '给编程助手做的空壳，每个功能都能单独换', pick_reason: '你的工作台有三个模型轮着干活，同一条规矩写了三遍。用它可以只写一次，三个都管得住。', desc: '一个只负责传话的外壳。读文件、跑命令、问模型都做成插件，可以单独安装、替换和关闭。自带插件市场和一套检查工具。', cover: 'c01.png', avatar: 'av1.png', week: 6480, total: 21000, score: 96, rank: 1, rank_prev: 4, streak_days: 5, deep_dive: DEEP_LEAD }),
    gh('pocketrun/agents', { tags: ['Agent', '桌面控制'], one_liner: '把电脑里的助手装进手机，出门也能派活', pick_reason: '你常在路上想起要改的东西，这个能当场派下去，回家看结果。', desc: '手机和网页端的助手遥控器，端到端加密，支持多台电脑。', cover: 'c21.png', avatar: 'av2.png', week: 2140, total: 8900, estimated: true, score: 81, rank: 2, rank_prev: null, streak_days: 1, shape: 'twin' }),
    x('robo_daily', 1, { one_liner: '机器人看两小时视频，学会了叠衣服', pick_reason: '同一个思路能用在电脑操作上：录一遍给它看，比写说明快。', author_name: '机器人日记', desc: '看了两小时叠衣服的视频，没有任何人工标注，第一次上手就叠好了七成。\n\n剩下三成都卡在袖子上。它分不清正反面，因为视频里没人停下来看过。', cover: 'c09.png', avatar: 'av2.png', likes: 12400, score: 77, rank: 1, rank_prev: 2, streak_days: 2 }),
  ],
  creator: [
    x('cutroom_z', 1, { one_liner: '一分钟的讲解视频，画面平均三秒换一次', pick_reason: '你的讲解视频停留偏长，可以拿这个节奏对一遍。', author_name: '剪辑台', desc: '拆了四十条播放过百万的讲解视频，把每次换画面的时间点都记了下来。\n\n平均三秒一次，但真正的规律不是快，是换在一句话说完之前半秒。观众还没反应过来要走，新画面已经到了。', cover: 'c15.png', avatar: 'av1.png', likes: 8200, score: 84, rank: 1, rank_prev: 1, streak_days: 3 }),
    gh('storyreel/draft', { tags: ['Skill'], one_liner: '写一句话，自动拆成分镜和口播稿', pick_reason: '你写口播稿之前总要先排镜头，这一步它能先出个底稿。', desc: '从一句话生成分镜表、口播稿和拍摄清单，每一格可以单独重做。', cover: 'c15.png', avatar: 'av1.png', lang: 'Python', week: 1860, total: 9300, score: 78, rank: 1, rank_prev: 3, streak_days: 4 }),
    gh('stickplay/motion', { tags: ['3D/动效'], one_liner: '不会画画，也能做出火柴人小动画', pick_reason: '讲抽象概念时缺小动画，这个十分钟能做一段。', desc: '网页里的骨骼动画编辑器，自带走、跑、跳等二十种动作。', cover: 'sq.png', avatar: 'av2.png', week: 900, total: 3200, score: 63, rank: 2, rank_prev: 2, streak_days: 2, shape: 'peak' }),
  ],
  learning: [
    gh('leapfrog/reader', { one_liner: '读外文网页时，生词旁边直接出讲解', pick_reason: '你读法语新闻要来回查词，这个能少切很多次窗口。', desc: '浏览器扩展：划词讲解、整段对照、生词自动进复习。支持二十多种语言。', cover: 'c21.png', avatar: 'av2.png', week: 1240, total: 12600, score: 82, rank: 1, rank_prev: 2, streak_days: 6, shape: 'flat' }),
    gh('stepwise/git-lab', { tags: ['工程实战'], spark: [90], one_liner: '在网页里一步步练版本管理，错了当场看见', pick_reason: '合并出过两次乱子，花半小时把这几关过一遍就清楚了。', desc: '二十四关的互动练习，每一关都能退回重来。', cover: 'c07.png', avatar: 'av1.png', week: 620, total: 4100, score: 61, rank: 2, rank_prev: null, streak_days: 1 }),
    x('loop_note', 1, { one_liner: '记不住，多半是复习的时间没排对', pick_reason: '你的法语复习是每天一轮，按这个间隔改，每天能少一半。', author_name: '循环笔记', desc: LONG_POST, avatar: 'av2.png', likes: 5300, score: 74, rank: 1, rank_prev: 3, streak_days: 2 }),
  ],
  pkm: [
    gh('notegraph/canvas', { tags: ['上下文工程'], one_liner: '把散落的笔记连成一张图，顺着主题找回来', pick_reason: '你的知识库越来越大，靠文件夹已经找不到半年前写的了。', desc: '读一整个笔记文件夹，按内容相近程度画成图，点一个点能看到它的邻居。', cover: 'c07.png', avatar: 'av1.png', lang: 'Rust', week: 1020, total: 6700, score: 79, rank: 1, rank_prev: 5, streak_days: 3 }),
    gh('second-shelf/tidy', { tags: ['Skill', 'Agent'], one_liner: '让笔记库自己收拾：收进来就归好位', pick_reason: '收件箱里积着没归类的，可以先让它提议、你来点头。', desc: '一套给笔记库用的整理规则，可以先预览再执行，每一步都能退回。', cover: 'c21.png', avatar: 'av2.png', lang: 'Python', week: 480, total: 1900, score: 58, rank: 2, rank_prev: 1, streak_days: 4, shape: 'peak' }),
    x('quiet_shelf', 1, { one_liner: '我清空了收藏夹，只留下用得上的四十条', pick_reason: '你的稍后再看也在变长，可以照这个标准清一次。', author_name: '安静书架', desc: 'I cleared 3,100 bookmarks and kept only 40 links I actually open each month.\n\nNot once did I look back for the deleted ones.', avatar: 'av1.png', likes: 3900, score: 55, rank: 1, rank_prev: null, streak_days: 1 }),
  ],
  workbench: [
    gh('codemap/graph', { tags: ['上下文工程', '工程实战'], one_liner: '把整个代码库画成一张能提问的图', pick_reason: '工作台改一处常碰坏别处，动手前先问它一句，比全文搜索准。', desc: '解析代码、文档和数据库结构，合成一张可以查询的关系图。', cover: 'c03.png', avatar: 'av1.png', lang: 'Python', week: 2980, total: 14800, score: 88, rank: 1, rank_prev: 2, streak_days: 7,
      deep_dive: deep('它先把代码读成一张图，回答问题时只看相关的几个点，不用整个库重读。', '代码一多，助手每次都要从头翻文件，又慢又容易漏。', [{ title: '读一遍', text: '把函数、表、文档各变成一个点。' }, { title: '连起来', text: '谁调用谁、谁写哪张表，各连一条线。' }, { title: '只看附近', text: '提问时从那个点往外走两步，够用就停。' }], '下次改共用模块之前，先让它列出会受影响的页面，再决定要不要动。') }),
    gh('deskmate/remote', { tags: ['桌面控制'], one_liner: '电脑上写代码，手机上看它做到哪', pick_reason: '长活开着的时候不用守在电脑前。', desc: 'Pair desktop coding sessions with your phone over local LAN with zero cloud relay.', cover: 'c09.png', avatar: 'av2.png', week: 1530, total: 5200, score: 70, rank: 2, rank_prev: 6, streak_days: 2, shape: 'twin' }),
    x('two_models', 1, { one_liner: '让两个模型互相挑错，漏掉的错少了一半', pick_reason: '和你「作者不自审」是一回事，这里有现成的数字。', author_name: '两个脑袋', desc: '同样的一百处改动，自己查自己，漏了二十二处；换一个模型来查，漏了十一处。\n\n关键不在模型多强，在于别把你的判断先告诉它。', avatar: 'av1.png', likes: 6700, score: 73, rank: 1, rank_prev: 1, streak_days: 3 }),
  ],
  ui_design: [
    x('soft_press', 1, { one_liner: '按钮按下去要有回弹，一百五十毫秒刚刚好', pick_reason: '工作台的按钮现在是一百六十毫秒，已经在这个范围里，不用再改。', author_name: '按一下', desc: '把同一个按钮做成五种速度，让三十个人盲选。\n\n一百五十毫秒赢了二十一票。八十毫秒的，多数人说「没反应」；三百毫秒的，多数人说「卡」。', avatar: 'av2.png', likes: 4400, score: 76, rank: 1, rank_prev: 2, streak_days: 2 }),
    gh('tracewell/view', { one_liner: '一眼看出网页慢在哪一步', pick_reason: '前沿页打开偏慢，用它能分清是图慢还是接口慢。', desc: '把请求的每一段耗时画成时间条，可以直接发链接给别人看。', cover: 'c03.png', avatar: 'av1.png', week: 740, total: 2600, score: 66, rank: 1, rank_prev: null, streak_days: 1 }),
    // 真接口行为：没有横图时 cover_kind === 'avatar'，cover_url 等于 avatar_url
    gh('linework/icons', { tags: ['3D/动效'], spark: [120, 0, 0, -6, 0, 88, 108], one_liner: '一套按线宽分好档的图标，直接能抄', pick_reason: '自己画的图标缺六个，这里能补上。', desc: '九百个线性图标，同一套网格，四档线宽。', avatar: 'av2.png', avatarAsCover: true, lang: 'SVG', week: 310, total: 1100, score: 49, rank: 2, rank_prev: 4, streak_days: 2, shape: 'flat' }),
  ],
  quant: [
    gh('fairdeck/ledger', { one_liner: '把输赢画成曲线，看清是运气还是本事', pick_reason: '你的练习记录也该有这条对照线，不然连赢三天会误以为策略变好了。', desc: '导入每一局或每一笔的记录，同时画出实际结果和期望结果。', cover: 'c07.png', avatar: 'av1.png', lang: 'Python', week: 210, total: 900, score: 71, rank: 1, rank_prev: 3, streak_days: 2,
      deep_dive: deep('它把「结果」和「决定得好不好」分开画，避免用运气评价策略。', '连赢几次就加码，是因为只看得到结果，看不到本来该是多少。', [{ title: '算期望', text: '每一笔按当时的胜率，算出平均该赢多少。' }, { title: '画两条', text: '一条是真赢的，一条是该赢的。' }], '先拿三个月的历史记录跑一遍，看两条线差多远。') }),
    x('one_more_year', 1, { one_liner: '回测漂亮不算数，换一年还灵才算', pick_reason: '你的策略只在一年的数据上试过，这一步还没做。', author_name: '再看一年', desc: '六十个在去年赚钱的策略，原样放到前年：四个还赚钱，十九个打平，剩下的全亏。\n\n参数越多的，亏得越多。', avatar: 'av2.png', likes: 2800, score: 59, rank: 1, rank_prev: 1, streak_days: 2 }),
  ],
};

const LONG_TITLE = '把一个团队用了三年的工作流程拆开，做成谁都能照着搭的四十个小零件，先装哪个也写了';
const LONG_NAMES = ['读完一篇两万字的长文之后，自动整理出能直接讲给别人听的提纲、例子和三个问题', '在同一块屏幕上同时看着六个助手干活，谁停下来等你点头，谁的窗口就自己亮起来', '不用记任何命令，把想做的事用一句话写下来，它一步一步演示给你看然后再真的去做'];
const NASTY = '先看**重点**：<img src=x onerror="window.hacked=1">\n\n<script>window.hacked=1</script>\n\n[点我](javascript:window.hacked=1)，[正常的](https://example.com/ok)';
const noCover = { cover_url: null, cover_kind: 'none', cover_w: null, cover_h: null };
const PLAIN = { id: 'gh:hillside/plain', source: 'github', title: 'hillside/plain', author_name: 'hillside', handle: null, avatar_url: null, ...noCover, url: 'https://github.com/hillside/plain', one_liner: null, desc: 'A tiny notebook that syncs over plain files.', tags: [], lang: 'Go', metric: { kind: 'stars_today', value: 84, total: 1300 }, spark: null, rank: 0, rank_prev: null, streak_days: 1, posted_at: null, is_new: false, is_read: false, saved_to_topic: false, queued_for_deep_dive: false, has_deep_dive: false, deep_dive: null };
const SPACED = { id: 'gh:lab/ai-radar', source: 'github', title: 'lab/ai-radar', author_name: 'lab', handle: null, avatar_url: null, ...noCover, url: 'https://github.com/lab/ai-radar', one_liner: '自己搭一台 AI 新闻雷达，每天早八自动推', desc: 'Self-hosted daily AI news radar.', tags: ['Agent'], lang: 'Python', metric: { kind: 'stars_today', value: 192, total: 2400 }, spark: null, rank: 3, rank_prev: null, streak_days: 1, posted_at: null, is_new: true, is_read: false, saved_to_topic: false, queued_for_deep_dive: false, has_deep_dive: false, deep_dive: null };
const EXTRA_ITEMS = [PLAIN, SPACED];

function build() {
  return Object.entries(POOL).map(([id, list]) => ({
    id,
    name: NAMES[id],
    picked: true,
    note: null,
    items: [...list].sort((a, b) => (a.source > b.source) - (a.source < b.source)).map(({ cover, avatar, avatarAsCover, week, total, likes, estimated, shape, deep_dive, ...o }) => ({
      tags: [], is_new: o.rank_prev == null, is_read: false, saved_to_topic: false, queued_for_deep_dive: false, group: null, domain: id, ...o,
      ...noCover,
      ...(cover ? { cover_url: img(cover), cover_kind: o.source === 'x' ? 'tweet_media' : 'readme', cover_w: MEDIA[cover][0], cover_h: MEDIA[cover][1] }
        : avatarAsCover && avatar ? { cover_url: img(avatar), cover_kind: 'avatar', cover_w: 200, cover_h: 200 } : {}),
      avatar_url: img(avatar),
      has_deep_dive: !!deep_dive,
      deep_dive: deep_dive ? { generated_at: '2026-12-26T08:30:00+01:00', ...deep_dive } : null,
    })),
  }));
}

function day0(has) {
  const domains = build(), all = domains.flatMap(d => d.items), find = id => all.find(o => o.id === id), of = id => domains.find(d => d.id === id);
  for (const id of ['x:cutroom_z/1', 'gh:stepwise/git-lab', 'gh:second-shelf/tidy', 'x:two_models/1', 'gh:linework/icons', 'gh:codemap/graph']) find(id).is_read = true;
  find('gh:linework/icons').saved_to_topic = true;
  find('gh:tracewell/view').queued_for_deep_dive = true;
  const lead = find('gh:tidepool/harness');
  if (has('read')) all.forEach(o => { o.is_read = true; });
  if (has('nocover') || has('spark1') || has('spark0') || has('sparkneg')) Object.assign(lead, noCover, { avatar_url: null });
  if (has('spark1')) lead.spark = [930];
  if (has('spark0')) lead.spark = [0, 0, 0, 0, 0, 0, 0];
  if (has('sparkneg')) lead.spark = [40, 0, -12, 0, -30, 6, -4];
  if (has('face')) Object.assign(lead, noCover);
  if (has('light')) Object.assign(lead, { cover_url: img('c03.png'), cover_w: MEDIA['c03.png'][0], cover_h: MEDIA['c03.png'][1] });
  if (has('zero')) Object.assign(of('quant'), { items: [], note: '今天没有够格的' });
  if (has('notes')) {
    of('learning').note = '抓取失败，显示的是上次的';
    Object.assign(of('pkm'), { items: of('pkm').items.slice(0, 1), note: '今天够格的只有 1 条' });
    Object.assign(of('creator'), { items: [], note: '抓取失败，还没有能显示的' });
    Object.assign(of('quant'), { items: [], note: '今天没有够格的' });
  }
  if (has('badimg')) all.forEach(o => { if (o.cover_url) o.cover_url = img('gone-cover.png'); o.avatar_url = img('gone-face.png'); });
  if (has('noavatar')) all.forEach(o => Object.assign(o, noCover, { avatar_url: null }));
  if (has('nocopy')) all.forEach(o => { o.one_liner = null; o.pick_reason = null; });
  if (has('nodesc')) all.forEach(o => { o.desc = null; if (o.source === 'x') Object.assign(o, { title: '（图片或视频帖，没有文字）', one_liner: null }); });
  if (has('nasty')) {
    Object.assign(lead, { title: '<b onclick=1>tidepool</b>/harness', one_liner: null, url: 'javascript:window.hacked=1' });
    lead.deep_dive = { ...lead.deep_dive, sections: [{ key: 'how', title: '怎么做到的', md: NASTY }], links: [{ url: 'javascript:window.hacked=1', label: '坏的' }, { url: 'https://example.com/ok', label: '好的' }] };
  }
  if (has('long')) {
    all.forEach((o, i) => { o.one_liner = LONG_NAMES[i % 3]; });
    lead.one_liner = LONG_TITLE;
    const post = find('x:soft_press/1');
    Object.assign(post, { desc: LONG_POST, title: head(LONG_POST) });
  }
  if (has('firstday')) all.forEach(o => { o.rank_prev = null; o.is_new = true; });
  if (has('math')) {
    lead.deep_dive = {
      ...lead.deep_dive,
      sections: [
        { key: 'how', title: '怎么做到的', md: '公式行内是 $\\alpha + \\beta$，块公式如下：\n\n$$\\text{Sharpe} = \\frac{R_p - R_f}{\\sigma_p}$$' },
      ],
    };
  }
  if (has('metrics')) {
    all[0].metric = null;
    all[1].metric = { kind: 'stars_week', value: null, total: 500 };
    all[2].metric = { kind: 'stars_week', value: 0, total: 100 };
    all[3].metric = { kind: 'stars_week', value: -5, total: 100 };
  }
  return { top: { domain: 'ai_product', id: lead.id }, domains };
}

const PAST = ['', 'mini', 'open', 'next', 'easy', 'nano', 'pure', 'solo', 'home', 'core', 'flow', 'dash', 'lite', 'true'];
function pastDay(n) {
  const domains = build(), day = dayBefore(TODAY, n), other = PAST[n];
  domains.forEach((d, i) => {
    d.items = n === 6 ? [] : d.items.filter((_, k) => (k * 2 + i + n) % 4 !== 0).map(o => {
      const repo = o.title.replace('/', `/${other}-`);
      return { ...o, is_read: (o.score + n) % 7 !== 0, ...(o.source === 'x'
        ? { id: `${o.id}${n}`, url: o.url + n, posted_at: o.posted_at.replace(TODAY, day) }
        : { id: 'gh:' + repo, title: repo, url: 'https://github.com/' + repo }) };
    });
  });
  const pick = domains[(n * 2) % 7].items.find(o => o.cover_kind !== 'none' && o.cover_kind !== 'avatar') || domains.flatMap(d => d.items)[0];
  if (pick) Object.assign(pick, { rank: 1, score: 97 });
  return { top: pick ? { domain: pick.domain, id: pick.id } : null, domains };
}

const listed = o => { const { deep_dive, ...rest } = o; return rest; };

// 页面里用：扣住某类请求。g.n 问过几次，g.open 还扣着几个；g.free(答案) 放行最早那个：'fail' 500、'gone' 404、'off' 断网、'real' 真去问、'junk' 回的不是 JSON，或直接给一份 JSON
export const HOLD = `window.hold = re => {
  const f = window.fetch, held = [], g = { n: 0, get open() { return held.length; }, free: a => held.shift()(a) };
  window.fetch = (u, o) => (!re.test(String(u)) ? f(u, o) : new Promise((ok, no) => {
    const go = a => (a === 'real' ? f(u, o).then(ok, no) : a === 'off' ? no(new TypeError('Failed to fetch'))
      : ok(new Response(a === 'junk' ? '<html>' : JSON.stringify(a === 'fail' ? { detail: '读不到' } : a === 'gone' ? {} : a), { status: a === 'fail' ? 500 : a === 'gone' ? 404 : 200 })));
    g.n++;
    held.push(go);
    o?.signal?.addEventListener('abort', () => { const i = held.indexOf(go); if (i >= 0) { held.splice(i, 1); no(o.signal.reason); } });
  }));
  return g;
};
window.READS = /\\/api\\/radar\\/items\\/(?!.*\\/state$)/; window.WRITES = /\\/api\\/radar\\/items\\/.*\\/state$/;`;

export function makeState(spec = '') {
  const states = spec.split('.').filter(Boolean), has = s => states.includes(s);
  const days = new Map(Array.from({ length: 14 }, (_, n) => [dayBefore(TODAY, n), n ? pastDay(n) : day0(has)]));
  const today = days.get(TODAY);
  if (has('empty')) Object.assign(today, { top: null, domains: today.domains.map(d => ({ ...d, items: [], note: '今天没有够格的' })) });
  if (has('never')) { days.clear(); Object.assign(today, { top: null, domains: today.domains.map(d => ({ ...d, picked: false, items: [], note: '还没抓过' })) }); }
  if (has('allfail')) { days.clear(); Object.assign(today, { top: null, domains: today.domains.map(d => ({ ...d, picked: false, items: [], note: '抓取失败，还没有能显示的' })) }); }
  if (has('nosrc')) {
    days.clear();
    Object.assign(today, {
      top: null,
      domains: today.domains.map((d, i) => ({ ...d, picked: false, items: [], note: i === 0 ? '配置 radar_domains 写得不对（每个领域要写成 {"github": ["搜索式"]}）' : '这个领域还没配来源' })),
    });
  }
  if (has('nosrcday')) {
    Object.assign(today, {
      top: null,
      domains: today.domains.map((d, i) => ({ ...d, picked: false, items: [], note: i === 0 ? 'X 账号文件没有或读不了，这个领域没有 X 来源' : '这个领域还没配来源' })),
    });
  }
  return {
    spec, has, days, today,
    broken: has('error'),
    brokenDays: has('nodays'),
    delay: has('slow') ? 1200 : 0,
    failSave: has('nosave'),
    failItem: has('noitem'),
    next_at: has('next') ? '2026-12-27T08:10:00+01:00' : null,
    todayDate: TODAY,
    reads: 0,
    saves: 0,
    badDomains: false,
  };
}

export async function startRadarServer() {
  const sessions = new Map(); // id -> state
  const getSt = id => {
    const key = id || 'default';
    if (!sessions.has(key)) sessions.set(key, makeState(''));
    return sessions.get(key);
  };
  const itemsOf = d => d.domains.flatMap(o => o.items);
  const send = d => ({ ...d, domains: d.domains.map(o => ({ ...o, items: o.items.map(listed) })) });
  const past = d => ({ ...d, domains: d.domains.map(o => ({ ...o, note: null })) });
  const wait = ms => (ms ? new Promise(r => setTimeout(r, ms)) : Promise.resolve());

  const server = http.createServer(async (q, r) => {
    const u = new URL(q.url, 'http://127.0.0.1'), p = decodeURIComponent(u.pathname);
    const sid = q.headers['x-rsid'] || (q.headers.cookie || '').match(/rsid=([^;]+)/)?.[1] || 'default';
    const st = getSt(sid);
    const json = (v, code = 200) => r.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(v));

    if (p === '/api/events') return r.writeHead(200, { 'Content-Type': 'text/event-stream' }).write('retry: 60000\n\n');
    if (p === '/api/version') return json({ web: 'test' });
    if (p === '/api/week') return json({ days: [{ date: st.todayDate, rows: [] }] });
    if (p === '/api/log') return json([]);
    if (p === '/api/review/weights') return json([]);
    if (p.startsWith('/api/radar/media/')) {
      const name = p.slice('/api/radar/media/'.length);
      if (MEDIA[name]) return r.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' }).end(MEDIA[name][2]);
      return r.writeHead(404).end();
    }
    if (p === '/api/radar/domains') {
      st.reads++;
      await wait(st.has('slowlist') ? 700 : st.delay);
      if (st.broken) { st.broken = false; return json({ detail: '前沿读不到，可能是服务没开' }, 503); }
      if (st.badDomains) return json({ date: st.todayDate, domains: null });
      const day = u.searchParams.get('day');
      if (day) return json({ date: day, as_of: null, stale: false, ...past(send(st.days.get(day) || { top: null, domains: build().map(d => ({ ...d, items: [] })) })) });
      const as_of = (st.has('never') || st.has('allfail') || st.has('nosrc')) ? null : st.has('stale') ? '2026-12-24T08:10:00+01:00' : '2026-12-26T08:10:00+01:00';
      return json({
        date: (st.has('never') || st.has('allfail') || st.has('nosrc')) ? null : st.todayDate,
        as_of,
        stale: st.has('stale') || st.has('never') || st.has('allfail') || st.has('nosrc'),
        ...(st.next_at !== null && st.next_at !== undefined ? { next_at: st.next_at } : {}),
        ...send(st.today),
      });
    }
    if (p === '/api/radar') {
      return json({ board: u.searchParams.get('board') || 'github_daily', items: [SPACED, PLAIN] });
    }
    if (p === '/api/radar/days') {
      await wait(st.delay);
      if (st.brokenDays) return json({ detail: '日期列表读不到' }, 500);
      return json({
        today: st.todayDate,
        latest: (st.has('never') || st.has('allfail') || st.has('nosrc')) ? null : st.todayDate,
        days: [...st.days].map(([day, d]) => ({ day, total: itemsOf(d).length, unread: itemsOf(d).filter(o => !o.is_read).length })).filter(d => d.total),
      });
    }
    const stateMatch = p.match(/^\/api\/radar\/items\/(.+)\/state$/);
    if (stateMatch) {
      let body = '';
      q.on('data', c => { body += c; });
      return q.on('end', async () => {
        st.saves++;
        await wait(st.delay);
        if (st.failSave) return json({ detail: '没存上' }, 500);
        const id = stateMatch[1], change = JSON.parse(body || '{}');
        const all = [...[...st.days.values()].flatMap(itemsOf), ...EXTRA_ITEMS];
        const hit = all.find(o => o.id === id);
        if (!hit) return json({ detail: '找不到条目' }, 404);
        for (const x of all) if (x.id === id) Object.assign(x, change);
        return json(hit);
      });
    }
    const itemMatch = p.match(/^\/api\/radar\/items\/(.+)$/);
    if (itemMatch) {
      await wait(st.has('slowitem') ? 700 : st.has('slowlist') ? 300 : st.delay);
      if (st.failItem) return json({ detail: '读不到' }, 500);
      if (st.goneItem) return json({ detail: '找不到条目' }, 404);
      const id = itemMatch[1];
      const hit = [...[...st.days.values()].flatMap(itemsOf), ...EXTRA_ITEMS].find(o => o.id === id);
      if (!hit) return json({ detail: '找不到条目' }, 404);
      return json(hit);
    }
    // 测试里动态改状态的控制接口
    if (p === '/__ctl') {
      let body = '';
      q.on('data', c => { body += c; });
      return q.on('end', () => {
        const msg = JSON.parse(body || '{}');
        if ('reset' in msg) sessions.set(sid, makeState(msg.reset));
        else {
          const cur = getSt(sid);
          if ('patchLead' in msg) Object.assign(cur.today.domains[0].items[0], msg.patchLead);
          if ('allNote' in msg) for (const d of cur.today.domains) Object.assign(d, { note: msg.allNote }, msg.drop && { items: [] });
          if ('patchItem' in msg) {
            const it = itemsOf(cur.today).find(o => o.id === msg.patchItem.id);
            if (it) Object.assign(it, msg.patchItem.patch);
          }
          for (const k of ['delay', 'failSave', 'failItem', 'goneItem', 'next_at', 'broken', 'brokenDays', 'badDomains', 'todayDate']) {
            if (k in msg) cur[k] = msg[k];
          }
        }
        const cur = getSt(sid);
        return json({ reads: cur.reads, saves: cur.saves });
      });
    }
    if (p === '/__stat') return json({ reads: st.reads, saves: st.saves });

    if (p.startsWith('/api/')) return json({}, 404);
    const f = path.join(WEB, p === '/' ? 'index.html' : p);
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) return r.writeHead(404).end();
    const raw = fs.readFileSync(f);
    r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }).end(p === '/' ? shell(raw.toString('utf8')) : raw);
  });

  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    reset(sid, spec) { sessions.set(sid, makeState(spec)); },
    state(sid) { return getSt(sid); },
    close() { server.closeAllConnections(); server.close(); },
  };
}
