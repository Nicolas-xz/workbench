// 不是测试：法语页各接口的假后端，全是编的数据；字段照 src/workbench/api_french.py 核过。浏览器里不用它，只在 tests/french_rig.mjs 的本机小服务里跑。
const NBSP_THIN = '\u202F';

// 法语标点排版：! ? : ; 前和 « » 内侧统一使用窄不换行空格 U+202F，避免标点孤立折行
export function formatFrench(text) {
  return String(text || '')
    .replace(/«[\s\u00A0\u202F]*/g, `«${NBSP_THIN}`)
    .replace(/[\s\u00A0\u202F]*»/g, `${NBSP_THIN}»`)
    .replace(/[\s\u00A0\u202F]+([!?;:])/g, `${NBSP_THIN}$1`);
}

const normWord = w => w.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’'`]/g, "'").replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
const STOP_WORDS = new Set('je j tu il elle on nous vous ils elles le la les l un une des de du d a au aux et ou en y ne n pas que qu qui ce c ca est me m te t se s mon ma mes ton ta tes son sa ses pour par sur dans avec'.split(' '));
function contentWords(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .match(/[a-zœæ]+/g)?.filter(w => !STOP_WORDS.has(w)) || [];
}
function usedTarget(said, target) {
  const want = new Set(contentWords(target));
  if (!want.size) return false;
  const got = new Set(contentWords(said));
  let hit = 0;
  want.forEach(w => { if (got.has(w)) hit++; });
  return hit / want.size >= 0.6;
}

const PACKS = [
  { id: 'mine', icon: '🔁', zh: '我的句子', fr: 'Mes phrases', desc: '到期回流表达与错句' },
  { id: 'gym', icon: '🏋️', zh: '健身房', fr: 'Salle de sport', desc: '轮器械、训练与熟人寒暄' },
  { id: 'campus', icon: '🎓', zh: '同学日常', fr: 'Camarades et cours', desc: '课间、项目、午饭与周末' },
  { id: 'daily', icon: '☕', zh: '生活随聊', fr: 'Vie quotidienne', desc: '修车、超市、咖啡与偶遇' },
];

// 接话题（不内嵌 coach；coach 单独走 postReactionCoach，对齐真接口）
const REACTIONS = [
  {
    id: 'gym-r1',
    pack: 'gym',
    done: false,
    ctx: '你正在用龙门架，旁边有人走过来问',
    prompt_fr: formatFrench('Excuse-moi, il te reste combien de séries sur la poulie ?'),
    prompt_zh: '不好意思，你在这个龙门架上还剩几组？',
    replies: [
      { zh: '还剩两组，你要的话咱们可以轮着做！', fr: formatFrench('Il m’en reste deux, mais si tu veux on peut tourner dessus !') },
      { zh: '我就差最后一组了，两分钟就好。', fr: formatFrench('C’est ma dernière série, j’en ai pour deux minutes.') },
    ],
    chunks: [
      { fr: 'Il m’en reste deux', zh: '我还剩两组' },
      { fr: formatFrench('On peut tourner ?'), zh: '可以轮流用吗' },
    ],
  },
  {
    id: 'gym-r2',
    pack: 'gym',
    done: true,
    ctx: '热身区遇到眼熟的健身伙伴，对方顺口打招呼',
    prompt_fr: formatFrench('Salut ! Ça va ? Tu fais quoi comme séance aujourd’hui ?'),
    prompt_zh: '嗨！最近怎么样？你今天练哪块肌肉？',
    replies: [
      { zh: '挺好的！今天练背和二头，你呢？', fr: formatFrench('Ça va nickel ! Aujourd’hui je fais dos et biceps, et toi ?') },
      { zh: '还行，今天练肩和三头，待会儿再走会儿坡。', fr: formatFrench('Tranquille ! Je bosse les épaules et les triceps, puis un peu de cardio.') },
    ],
    chunks: [
      { fr: 'Ça va nickel', zh: '挺好的' },
      { fr: formatFrench('Et toi, tu fais quoi ?'), zh: '那你练什么' },
    ],
  },
  {
    id: 'gym-r3',
    pack: 'gym',
    done: true,
    ctx: '你想用旁边的哑铃，对方笑着问你',
    prompt_fr: formatFrench('Tu utilises ces haltères ou je peux te les emprunter deux minutes ?'),
    prompt_zh: '这副哑铃你在用吗，还是我可以借用两分钟？',
    replies: [
      { zh: '你拿去用吧，我刚好练完这组。', fr: 'Vas-y, prends-les, je viens juste de finir avec.' },
      { zh: '我正在用，不过咱们可以交替着来。', fr: 'Je suis dessus là, mais on peut alterner si tu veux.' },
    ],
    chunks: [
      { fr: 'Vas-y, prends-les', zh: '去吧拿去用' },
      { fr: 'Je suis dessus', zh: '我正在用' },
    ],
  },
  {
    id: 'mine-r1',
    pack: 'mine',
    done: false,
    card: 'x:mine-1',
    ctx: '上周错句回流：同事问你周末去了哪里',
    prompt_fr: formatFrench('Tu es parti où ce week-end ? Tu as pu te reposer un peu ?'),
    prompt_zh: '你这周末去哪儿了？有好好休息一下吗？',
    replies: [
      { zh: '我去湖边骑车了，顺便在公园晒了会儿太阳。', fr: 'Je suis allé faire du vélo près du lac, puis je me suis reposé au parc.' },
      { zh: '没走远，就在家做了饭，还去游了泳。', fr: 'Je ne suis pas parti loin, j’ai cuisiné chez moi et j’ai nagé.' },
    ],
    chunks: [
      { fr: 'Je suis allé au parc', zh: '我去了公园' },
      { fr: 'près du lac', zh: '在湖边' },
    ],
  },
  {
    id: 'cam-r1',
    pack: 'campus',
    done: false,
    ctx: '刚下课，同学转过头来吐槽今天的进度太快',
    prompt_fr: formatFrench('Franchement, j’ai rien capté à la fin du cours, tu as tout suivi toi ?'),
    prompt_zh: '说实话，课最后一段我完全没听懂，你全跟上了吗？',
    replies: [
      { zh: '我也跟丢了，后面太快了，要不晚点一起对笔记？', fr: formatFrench('Pareil, j’ai décroché à la fin, ça allait trop vite ! On regarde les notes ensemble ?') },
      { zh: '别慌，我也只懂了一半，今晚打算再看一遍讲义。', fr: 'T’inquiète, j’ai suivi qu’à moitié aussi, je vais relire ça ce soir.' },
    ],
    chunks: [
      { fr: 'J’ai décroché à la fin', zh: '我最后跟丢了' },
      { fr: formatFrench('On regarde ensemble ?'), zh: '一起看吗' },
    ],
  },
  {
    id: 'day-r1',
    pack: 'daily',
    done: false,
    ctx: '你推着自行车进了社区修车工坊，志愿者笑着问',
    prompt_fr: formatFrench('Salut ! Qu’est-ce qui lui est arrivé à ton vélo aujourd’hui ?'),
    prompt_zh: '嗨！你这辆自行车今天怎么了？',
    replies: [
      { zh: '后刹车有点松，胎压也低了，想请您教我调一下。', fr: formatFrench('Le frein arrière est un peu mou et le pneu est dégonflé, tu peux me montrer ?') },
      { zh: '骑着骑着链条掉了，想借套工具顺便学学怎么装回去。', fr: 'La chaîne a sauté en roulant, j’aimerais apprendre à la remettre.' },
    ],
    chunks: [
      { fr: 'Le pneu est dégonflé', zh: '车胎没气了' },
      { fr: formatFrench('Tu peux me montrer ?'), zh: '能教教我吗' },
    ],
  },
];

// 单独存放纠偏返回模板，通过异步 postReactionCoach 返回，不内嵌在 reactions 里
const COACH_BY_ID = {
  'gym-r1': {
    verdict: '意思完全接住了，句尾顺手加上反问会更像法国熟人聊天。',
    pronunciation: [
      { word: 'séries', ipa: '/se.ʁi/', issue: '词尾 s 不发音，é 保持清晰闭口', tip: '轻快收尾，不要把尾音拖长' },
      { word: 'tourner dessus', ipa: '/tuʁ.ne də.sy/', issue: 'dessus 里的 u 容易发成 ou', tip: '嘴唇收圆向前，舌尖顶住下齿' },
    ],
    fautes: [
      { faux: 'Il reste deux séries à moi', correct: 'Il m’en reste deux', pourquoi: '表达自己还剩多少，用 il m’en reste 更地道', regle: 'pronoms-y-en' },
    ],
    native_examples: [
      { style: '随口日常', zh: '我还剩两组，想的话咱们可以轮着来！', fr: formatFrench('Il m’en reste deux, on peut tourner si tu veux !') },
      { style: '简洁礼貌', zh: '最后一组了，两分钟后就空出来。', fr: 'C’est ma dernière série, je te la laisse dans deux minutes.' },
    ],
  },
  'gym-r2': {
    verdict: '回答很利落，练完记得用 et toi 把话头抛回去。',
    pronunciation: [
      { word: 'séance', ipa: '/se.ɑ̃s/', issue: 'an 鼻化元音容易带出明显 n 音', tip: '气流同时走鼻腔，不要卷舌收尾' },
      { word: 'biceps', ipa: '/bi.sɛps/', issue: '词尾 ps 需要轻读出来', tip: '收音干脆利落，不要吞掉 s' },
    ],
    fautes: [
      { faux: 'Je fais le dos aujourd’hui', correct: 'Aujourd’hui je fais dos et biceps', pourquoi: '健身口语常直接说 faire dos / jambes', regle: 'articles-partitifs' },
    ],
    native_examples: [
      { style: '熟人寒暄', zh: '挺好的，今天练背和二头，你呢？', fr: formatFrench('Ça va super ! Dos et biceps aujourd’hui, et toi ?') },
      { style: '轻松随口', zh: '今天打算练腿，感觉待会儿会很酸。', fr: formatFrench('Je fais les jambes aujourd’hui, ça va piquer !') },
    ],
  },
  'mine-r1': {
    verdict: '用上了复合过去时助动词 être，介词 au 也配对了。',
    pronunciation: [
      { word: 'reposé', ipa: '/ʁə.po.ze/', issue: '两个闭口音节奏要均匀', tip: '重音轻轻落在最后的 zé 上' },
    ],
    fautes: [
      { faux: 'Je suis allé dans le parc', correct: 'Je suis allé au parc', pourquoi: '去公园通常用介词 à + le 缩合为 au', regle: 'prepositions-de-lieu' },
    ],
    native_examples: [
      { style: '自然日常', zh: '我去湖边骑车了，下午在公园歇了会儿。', fr: 'Je suis allé rouler près du lac, puis je me suis posé au parc.' },
      { style: '简短回应', zh: '挺放松的，我就去湖边转了一圈。', fr: 'C’était reposant, j’ai juste fait un tour au bord de l’eau.' },
    ],
  },
};

const SCENARIOS = [
  {
    id: 'gym-chat',
    pack: 'gym',
    title_zh: '健身房 偶遇熟人聊训练计划',
    title_fr: 'Croiser un habitué à la salle',
    partner: 'Thomas（26 岁，健身房熟面孔，说话轻快）',
    opener_fr: formatFrench('Salut ! T’es motivé aujourd’hui ! Tu t’entraînes sur quoi cette séance ?'),
    opener_zh: '嗨！今天很有干劲啊！你这次打算练哪部分？',
    goal_zh: '自然说出今天的训练安排，并顺口反问对方今天练什么。',
    chunks: ['Je fais dos et biceps', 'J’essaie d’être régulier', formatFrench('Et toi, tu bosses quoi ?'), 'On peut tourner dessus'],
  },
  {
    id: 'campus-chat',
    pack: 'campus',
    title_zh: '教室课间 聊周末与小组分工',
    title_fr: 'Discuter entre deux cours',
    partner: 'Camille（23 岁，同组同学，语速偏快）',
    opener_fr: formatFrench('Coucou ! Ton week-end s’est bien passé ? Tu as eu le temps de voir la partie deux ?'),
    opener_zh: '嗨！周末过得还好吗？你有空看第二部分了吗？',
    goal_zh: '简短聊聊周末，顺带约一个下午一起核对进度的时间。',
    chunks: ['Franchement c’était cool', 'J’ai déjà avancé dessus', formatFrench('On se retrouve cet après-midi ?'), formatFrench('Tu en penses quoi ?')],
  },
  {
    id: 'daily-velo',
    pack: 'daily',
    title_zh: '修车工坊 聊车坏了怎么修',
    title_fr: 'À l’atelier vélo du quartier',
    partner: 'Julien（31 岁，修车志愿者，耐心友好）',
    opener_fr: formatFrench('Bonjour ! Bienvenue à l’atelier. C’est ta première fois ici ? Qu’est-ce qui ne va pas avec ton vélo ?'),
    opener_zh: '你好！欢迎来工坊。你是第一次来吗？车子哪儿出毛病了？',
    goal_zh: '描述车闸或链条问题，问清楚怎么自己动手调整。',
    chunks: ['C’est ma première fois', 'J’ai un souci avec le frein', formatFrench('Tu peux me montrer ?'), 'Merci pour le coup de main'],
  },
];

const ISLANDS = [
  { id: 'sport', icon: '🏋️', zh: '健身与状态', fr: 'Ma séance et ma forme', prompt: '随口讲 1 分钟今天练了什么、状态怎么样，或者练完打算吃点什么。' },
  { id: 'daily', icon: '😅', zh: '今日小插曲', fr: 'Un détail de ma journée', prompt: '讲一件今天真实发生的小事，比如天气、通勤或者遇到的趣事。' },
  { id: 'study', icon: '💻', zh: '项目与想法', fr: 'Un projet qui m’occupe', prompt: '像跟朋友闲聊一样，讲讲今天推进了什么、最卡壳的地方是什么。' },
  { id: 'food', icon: '🍜', zh: '吃喝与做饭', fr: 'Cuisine du quotidien', prompt: '讲讲今天做了什么菜，或者最近特别想吃的一道家常菜。' },
  { id: 'weekend', icon: '🗓️', zh: '周末计划', fr: 'Mes plans du week-end', prompt: '聊聊这周末打算怎么安排，有没有最期待放松的一件事。' },
];

const DUE_CARDS = [
  {
    id: 'x:101',
    kind: 'x',
    new: true,
    good: 1,
    front: '我还剩最后两组，你要的话咱们可以轮着做。',
    back: 'Il me reste deux séries, on peut tourner si tu veux.',
    mots: [
      { zh: '还剩', fr: 'il me reste' },
      { zh: '轮流用', fr: 'tourner' },
    ],
  },
  {
    id: 'f:2026-12-24|1',
    kind: 'f',
    new: false,
    good: 3,
    front: 'Je suis allé dans le parc hier matin.',
    back: 'Je suis allé au parc hier matin.',
    why: '公园用阳性的 au parc，不直译为 dans le parc。',
    rule: { regle: 'prepositions-de-lieu', fr: 'Prépositions de lieu', zh: '地点介词' },
  },
  {
    id: 'x:102',
    kind: 'x',
    new: true,
    good: 1,
    front: '今天的最后一段太快了，我有点跟丢了。',
    back: 'La fin allait trop vite, j’ai un peu décroché.',
    mots: [
      { zh: '跟丢', fr: 'décrocher' },
      { zh: '太快', fr: 'trop vite' },
    ],
  },
  {
    id: 'f:2026-12-23|2',
    kind: 'f',
    new: false,
    good: 7,
    front: 'J’ai acheté une nouvelle téléphone.',
    back: 'J’ai acheté un nouveau téléphone.',
    why: 'téléphone 是阳性名词，搭配 un nouveau。',
    rule: { regle: 'genre-des-noms', fr: 'Le genre des noms', zh: '名词阴阳性' },
  },
  {
    id: 'x:103',
    kind: 'x',
    new: true,
    good: 1,
    front: '谢谢你搭把手，这下顺畅多了。',
    back: 'Merci pour le coup de main, ça roule beaucoup mieux.',
    mots: [
      { zh: '搭把手', fr: 'coup de main' },
      { zh: '顺畅', fr: 'ça roule' },
    ],
  },
  {
    id: 'x:104',
    kind: 'x',
    new: true,
    good: 1,
    front: '别提了，昨晚睡太晚，今天打算练轻一点。',
    back: 'M’en parle pas, j’ai mal dormi, je fais léger aujourd’hui.',
    mots: [
      { zh: '别提了', fr: 'm’en parle pas' },
      { zh: '练轻点', fr: 'faire léger' },
    ],
  },
  {
    id: 'c:12',
    kind: 'c',
    new: false,
    good: 3,
    front: '对了，你周末过得怎么样？',
    back: formatFrench('Au fait, ton week-end s’est bien passé ?'),
    ctx: '周一在更衣室碰到 Thomas，想先开口寒暄一句',
  },
];

// 今天新挑进来的表达卡：只有这几张、还没练过，才换得掉（真接口 picks）
const PICK_IDS = ['x:101', 'x:103', 'x:104'];
// 「我的句子」接话题连着的那张卡，后端拿它的法语算有没有用上
const MINE_BACK = { 'x:mine-1': 'Je suis allé au parc près du lac.' };

// 真接口 /api/french/today 的 focus 返回 2 条
const FOCUS_TWO = [
  {
    regle: 'genre-des-noms',
    fr: 'Le genre des noms',
    zh: '名词阴阳性',
    week: 4,
    prev: 6,
    example: { faux: 'une problème simple', correct: 'un problème simple' },
  },
  {
    regle: 'prepositions-de-lieu',
    fr: 'Prépositions de lieu',
    zh: '地点介词',
    week: 3,
    prev: 4,
    example: { faux: 'je vais dans le parc', correct: 'je vais au parc' },
  },
];

function isoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function buildCurrentWeek(doneMask) {
  const now = new Date();
  const wd = (now.getDay() + 6) % 7; // Mon = 0 .. Sun = 6
  const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - wd);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i);
    return { date: isoDate(d), done: !!doneMask[i] };
  });
}

function buildRateWeeks(values) {
  const now = new Date();
  const wd = (now.getDay() + 6) % 7;
  const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - wd);
  return values.map((taux, idx) => {
    const k = values.length - 1 - idx;
    const d = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() - 7 * k);
    return { week: isoDate(d), taux };
  });
}

const clone = x => JSON.parse(JSON.stringify(x));
const delay = ms => new Promise(r => setTimeout(r, ms));
const wordCount = txt => String(txt || '').trim().split(/\s+/).filter(Boolean).length;

export function createFrenchApi(state = '') {
  const now = new Date();
  const todayIso = isoDate(now);
  const todayIdx = (now.getDay() + 6) % 7;

  // 默认周进度：含今天共 4 天做到
  const defaultMask = [1, 0, 1, 0, 1, 0, 0];
  defaultMask[todayIdx] = 1;
  const doneMask = [1, 1, 1, 0, 1, 1, 0];
  doneMask[todayIdx] = 1;

  let failOnce = state === 'error';
  let coachFailOnce = state === 'coach-error';
  let speakFailOnce = state === 'speak-error';
  let generating = state === 'generating';
  let genDone = false;

  const store = {
    cards: clone(DUE_CARDS),
    picks: DUE_CARDS.filter(c => PICK_IDS.includes(c.id)).map(c => ({ id: c.id, zh: c.front })),
    reviewedToday: new Set(['prev-1', 'prev-2']),
    focus: clone(FOCUS_TWO),
    scene: {
      fr: 'Raconte en une minute comment tu organises ta semaine entre le sport et les études.',
      zh: '用一分钟讲讲你平时怎么平衡运动和学习。',
    },
    spoke: 148,
    week: buildCurrentWeek(defaultMask),
    rate: buildRateWeeks([5.4, 4.9, 4.5, 4.3, 4.0, 3.2]),
    first_try: { ok: 14, n: 18 },
    acquired: 14,
    rules: 40,
    packs: clone(PACKS),
    start_pack: 'gym',
    reactions: clone(REACTIONS),
    doneReactions: new Set(['gym-r2', 'gym-r3']),
    scenarios: clone(SCENARIOS),
    recent_chat_ids: [],
    islands: clone(ISLANDS),
    chat_turns: 3,
    islands_done: 1,
    chunks: new Set(),
  };

  if (state === 'empty') {
    store.cards = [];
    store.picks = [];
    store.reviewedToday = new Set();
    store.focus = [];
    store.spoke = 0;
    store.week = buildCurrentWeek([0, 0, 0, 0, 0, 0, 0]);
    store.rate = buildRateWeeks([null, null, null, null, null, null]);
    store.acquired = 0;
    store.doneReactions = new Set();
    store.reactions.forEach(r => { r.done = false; });
    store.chat_turns = 0;
    store.islands_done = 0;
  } else if (state === 'done') {
    store.cards = [];
    store.picks = [];
    store.reviewedToday = new Set(Array.from({ length: 9 }, (_, i) => `done-${i}`));
    store.spoke = 316;
    store.week = buildCurrentWeek(doneMask);
    store.reactions.forEach(r => { r.done = true; store.doneReactions.add(r.id); });
    store.chat_turns = 6;
    store.islands_done = 2;
  } else if (state === 'long') {
    store.reactions[0] = {
      ...store.reactions[0],
      ctx: '傍晚高峰期的力量区，刚热身完的熟人走到你身旁笑着询问器械安排',
      prompt_fr: formatFrench('Dis-moi, est-ce que tu sais déjà combien de séries il te reste sur cette poulie près de la grande fenêtre ?'),
      prompt_zh: '不好意思问一下，你知道自己在这个靠近大窗户的龙门架上还剩几组吗，待会儿做完我可以接着练吗？',
      chunks: [
        { fr: 'Il m’en reste encore deux', zh: '我这里还剩下两组' },
        { fr: 'On peut tourner ensemble', zh: '我们可以一起轮流用' },
      ],
    };
    store.scenarios[0] = {
      ...store.scenarios[0],
      title_zh: '社区综合运动馆 偶遇熟人聊聊训练安排与恢复状态',
      partner: 'Thomas（二十六岁，经常傍晚过来训练的法国熟面孔，喜欢交流力量计划和睡眠恢复）',
      opener_fr: formatFrench('Salut ! Ça fait plaisir de te croiser ici ce soir, tu prévois quelle séance de musculation avant de rentrer dîner ?'),
      opener_zh: '嗨！今晚在这儿碰到你真高兴，你回去吃晚饭之前打算练哪一套力量训练计划？',
    };
    store.focus = [
      {
        regle: 'genre-des-noms',
        fr: 'Le genre des noms courants',
        zh: '高频名词阴阳性搭配',
        week: 5,
        prev: 6,
        example: { faux: 'une grande problème difficile', correct: 'un grand problème difficile' },
      },
      {
        regle: 'prepositions-de-lieu',
        fr: 'Prépositions de lieu',
        zh: '城市与场所地点介词',
        week: 4,
        prev: 4,
        example: { faux: 'je vais dans la bibliothèque municipale', correct: 'je vais à la bibliothèque municipale' },
      },
    ];
  }

  if (generating) {
    setTimeout(() => {
      if (genDone) return;
      genDone = true;
      generating = false;
      store.reactions.unshift({
        id: `ai-${todayIso}-1`,
        pack: 'gym',
        done: false,
        fresh: true,
        ctx: '刚生成的今日新句：拉伸区熟人问你练完要不要一起喝杯蛋白饮',
        prompt_fr: formatFrench('Bien joué la séance ! Tu prends un truc à boire avant de rentrer ?'),
        prompt_zh: '今天练得不错！回去之前要不要喝点什么？',
        replies: [
          { zh: '谢谢！我打算回去喝杯奶昔，你呢？', fr: formatFrench('Merci ! Je vais me faire un shaker en rentrant, et toi ?') },
          { zh: '先冲个澡，待会儿路过买杯冰美式。', fr: 'Je file sous la douche et je prends un café glacé en route.' },
        ],
        chunks: [
          { fr: formatFrench('Bien joué !'), zh: '干得好' },
          { fr: 'en rentrant', zh: '回去路上' },
        ],
      });
    }, 900);
  }

  function markTodayDone() {
    const td = store.week.find(d => d.date === todayIso);
    if (td) td.done = true;
  }

  return {
    todayIso,

    async getToday() {
      if (failOnce) throw new Error('连不上服务');
      return clone({
        cards: store.cards,
        minutes: Math.ceil(store.cards.length * 20 / 60),
        done: store.reviewedToday.size,
        picks: store.picks.map(p => ({ ...p, done: store.reviewedToday.has(p.id) })),
        focus: store.focus,
        scene: store.scene,
        spoke: store.spoke,
        week: store.week,
        progress: {
          rate: store.rate,
          first_try: store.first_try,
          acquired: store.acquired,
          rules: store.rules,
        },
      });
    },

    async getPacks() {
      if (failOnce) throw new Error('连不上服务');
      return clone({
        packs: store.packs,
        start_pack: store.start_pack,
        generating,
        reactions: store.reactions.map(r => ({
          id: r.id,
          pack: r.pack,
          done: store.doneReactions.has(r.id),
          ...(r.fresh ? { fresh: true } : {}),
          ctx: r.ctx,
          prompt_fr: r.prompt_fr,
          prompt_zh: r.prompt_zh,
          replies: r.replies,
          chunks: r.chunks,
        })),
        scenarios: store.scenarios,
        recent_chat_ids: store.recent_chat_ids,
        islands: store.islands,
        today: {
          reactions_done: store.doneReactions.size,
          chat_turns: store.chat_turns,
          islands_done: store.islands_done,
        },
        week: store.week,
      });
    },

    retryRecover() {
      failOnce = false;
    },

    async postReactionDone({ id, said = '' }) {
      const item = store.reactions.find(r => r.id === id);
      if (!item) throw new Error('没找到这条接话练习');
      const words = wordCount(said);
      store.doneReactions.add(id);
      item.done = true;
      store.spoke += words;
      markTodayDone();
      const out = { ok: true, id, words };
      const target = MINE_BACK[item.card];
      if (target) {
        const hit = usedTarget(said, target);
        out.grade = hit ? 'good' : 'hard';
        out.days = hit ? 3 : 1;
        out.target = target;
      }
      return out;
    },

    async postReactionCoach({ id, said = '' }) {
      await delay(100);
      const clean = String(said || '').trim();
      if (!clean) throw new Error('没听到内容');
      if (coachFailOnce) {
        coachFailOnce = false;
        return { ok: false, why: 'AI 教练暂时连不上，请点重试' };
      }
      const item = store.reactions.find(r => r.id === id);
      const base = COACH_BY_ID[id] || {
        verdict: '意思接住了，再多加一句反问会更顺口。',
        pronunciation: [
          { word: 'franchement', ipa: '/fʁɑ̃ʃ.mɑ̃/', issue: '词尾 t 不发音，鼻化元音要稳住', tip: '轻快连读，不要把末尾发重' },
        ],
        fautes: [
          { faux: 'Je suis d’accord avec ça aussi', correct: 'Pareil, je trouve aussi', pourquoi: '口语里用 pareil 接茬更自然简洁', regle: 'connecteurs-oraux' },
        ],
        native_examples: (item?.replies || []).slice(0, 2).map((r, i) => ({
          style: i === 0 ? '随口日常' : '简洁礼貌',
          zh: r.zh,
          fr: r.fr,
        })),
      };
      return clone({
        ok: true,
        id,
        said: clean,
        logged: (base.fautes || []).length > 0,
        ...base,
      });
    },

    async postChunk({ fr, zh }) {
      if (!String(fr || '').trim() || !String(zh || '').trim()) throw new Error('句块是空的');
      store.chunks.add(fr);
      return { id: `c:${store.chunks.size}` };
    },

    async postCardGrade({ id, grade }) {
      const card = DUE_CARDS.find(c => c.id === id);
      if (!card) throw new Error('这张卡找不到了');
      const seen = store.reviewedToday.has(id); // 同一天再评一次不升档，明天还得见
      store.cards = store.cards.filter(c => c.id !== id);
      store.reviewedToday.add(id);
      markTodayDone();
      const due = new Date(now);
      due.setDate(due.getDate() + (grade === 'good' && !seen ? card.good : 1));
      return { id, due: isoDate(due) };
    },

    // 换掉＝这句永远不再出，明天再补一句新的；只有今天新挑、还没练过的能换
    async postCardSwap({ id }) {
      const at = store.picks.findIndex(p => p.id === id);
      if (at < 0 || store.reviewedToday.has(id)) throw new Error('这张今天换不了');
      store.picks.splice(at, 1);
      store.cards = store.cards.filter(c => c.id !== id);
      return { ok: true };
    },

    async postChatTurn({ scenario_id, history = [], user_text = '' }) {
      await delay(120);
      const clean = String(user_text || '').trim();
      if (!clean) throw new Error('没听到内容');
      const turnNo = history.filter(m => m.role === 'user').length + 1;
      const sc = store.scenarios.find(s => s.id === scenario_id) || store.scenarios[0];
      const pool = [
        {
          reply_fr: formatFrench('Trop bien ! Moi aussi je préfère garder un rythme régulier, tu viens plutôt le matin ou le soir ?'),
          reply_zh: '太棒了！我也喜欢保持固定节奏，你一般早上来还是晚上来？',
          hint_reply_fr: 'Je viens plutôt le soir après les cours, c’est plus calme.',
          hint_reply_zh: '我一般下课后晚上来，人会少一些。',
          fix_fr: clean.toLowerCase().includes('et toi') ? '' : formatFrench(`${clean.replace(/[.!?]*$/, '')}, et toi ?`),
          fix_why: clean.toLowerCase().includes('et toi') ? '' : '句尾顺手加上 et toi，聊天气氛会自然很多。',
          pron_tip: 'régulier /ʁe.ɡy.lje/ 注意词尾 r 不发音',
        },
        {
          reply_fr: formatFrench('Carrément ! Et après tu fais quoi de ton côté, tu te reposes un peu ?'),
          reply_zh: '必须的！那之后你一般怎么安排，会稍微歇会儿吗？',
          hint_reply_fr: sc.chunks[1] || 'Je prépare un truc simple chez moi.',
          hint_reply_zh: '顺着当前场景接一句就行。',
          fix_fr: '',
          fix_why: '',
          pron_tip: 'carrément /ka.ʁe.mɑ̃/ 词尾 t 不发音',
        },
      ];
      const pick = pool[(turnNo - 1) % pool.length];
      const words = wordCount(clean);
      store.chat_turns += 1;
      store.spoke += words;
      store.recent_chat_ids = [scenario_id, ...store.recent_chat_ids.filter(x => x !== scenario_id)].slice(0, 20);
      markTodayDone();
      return { ok: true, words, ...pick };
    },

    async postChatRecap({ scenario_id, history = [] }) {
      await delay(100);
      const userMsgs = history.filter(m => m.role === 'user').map(m => m.text);
      if (!userMsgs.length) throw new Error('还没开始聊，至少说一句再复盘');
      markTodayDone();
      const sc = store.scenarios.find(s => s.id === scenario_id) || store.scenarios[0];
      return clone({
        ok: true,
        logged: true,
        bravo: '这次接话很果断，敢开口还顺手把问题抛回给对方，节奏非常像真实熟人聊天。',
        used: [{ fr: sc.chunks[0] || 'Il m’en reste deux', zh: '本轮用上的句块表达' }],
        chunks: [
          { fr: 'On peut tourner dessus si tu veux', zh: '想的话咱们可以轮着用', when: '健身房共用器械' },
          { fr: 'J’essaie de garder un bon rythme', zh: '我尽量保持好节奏', when: '聊日常习惯' },
          { fr: formatFrench('Et toi de ton côté ?'), zh: '那你这边呢', when: '自然反问接话' },
        ],
        fautes: [
          { faux: 'Je viens dans la salle', correct: 'Je viens à la salle', pourquoi: '去健身房固定用 à la salle', regle: 'prepositions-de-lieu' },
          { faux: 'C’est une bonne rythme', correct: 'C’est un bon rythme', pourquoi: 'rythme 是阳性名词', regle: 'genre-des-noms' },
        ],
      });
    },

    async postNewScenario({ pack = 'daily', topic = '' }) {
      const val = String(topic || '').trim() || '雨天咖啡馆偶遇同学';
      const customSc = {
        id: `dyn-${Date.now()}`,
        pack,
        custom: true,
        title_zh: `新话题 ${val}`,
        title_fr: 'Conversation spontanée',
        partner: 'Léo（30 岁，热情随和的法国朋友）',
        opener_fr: formatFrench('Salut ! Quelle coïncidence de te croiser ici, tu fais quoi de beau aujourd’hui ?'),
        opener_zh: '嗨！真巧在这儿遇到你，你今天打算干嘛？',
        goal_zh: '自然聊聊刚才的新话题，来回互动 6 轮。',
        chunks: ['Quelle coïncidence', 'En ce moment je suis occupé', formatFrench('Et toi de ton côté ?')],
      };
      store.scenarios.unshift(customSc);
      return { ok: true, scenario: clone(customSc) };
    },

    async postIsland({ island_id, text = '' }) {
      await delay(100);
      const clean = String(text || '').trim();
      if (!clean) throw new Error('没听到内容');
      const words = wordCount(clean);
      store.islands_done += 1;
      store.spoke += words;
      markTodayDone();
      return clone({
        ok: true,
        words,
        logged: true,
        react_fr: formatFrench('Ah franchement ça a l’air super cool ! Tu as bien fait de prendre un peu de temps pour ça.'),
        react_zh: '哇说实话听起来真不错！你抽出点时间做这件事太值了。',
        story_fr: 'Aujourd’hui j’ai pris une heure pour souffler un peu. Même si la journée était chargée, ça m’a fait beaucoup de bien de garder mon rythme et d’avancer tranquillement.',
        story_zh: '今天我抽出一小时透了透气。虽然一天挺满的，但保持自己的节奏、稳稳往前推让我舒服多了。',
        fautes: [
          { faux: 'J’ai pris une heure pour me reposer moi', correct: 'J’ai pris une heure pour souffler un peu', pourquoi: '口语里用 souffler un peu 更轻快地道', regle: 'verbes-pronominaux' },
        ],
        chunks: [
          { fr: 'ça m’a fait beaucoup de bien', zh: '这让我舒服多了' },
          { fr: 'garder mon rythme', zh: '保持自己的节奏' },
        ],
      });
    },

    async postSpeak({ text = '', round = 2 }) {
      await delay(120);
      const clean = String(text || '').trim();
      if (!clean) throw new Error('没听到内容');
      if (speakFailOnce) {
        speakFailOnce = false;
        return { ok: false, why: 'AI 老师暂时连不上，请点立刻纠正重试' };
      }
      const words = wordCount(clean);
      store.spoke += words;
      markTodayDone();
      return clone({
        ok: true,
        round,
        text: clean,
        words,
        logged: true,
        bravo: '结构很清楚，能把运动和学习的安排连成完整一段话，比单句表达自然很多。',
        naturel: 'Dans la semaine, j’essaie de garder cinq créneaux pour le sport et de réviser le matin quand je suis bien concentré.',
        fautes: [
          { faux: 'Je fais sport cinq fois', correct: 'Je fais du sport cinq fois', pourquoi: 'faire 接运动项目要用部分冠词 du', regle: 'articles-partitifs' },
          { faux: 'quand je suis concentré bien', correct: 'quand je suis bien concentré', pourquoi: '副词 bien 放在过去分词前面', regle: 'place-adjectifs' },
        ],
      });
    },
  };
}
