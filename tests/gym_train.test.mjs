// 训练页：记组、断网、撤销、换设备、过零点、两个标签页，记过的组一组不丢、一组不多。假后台在 gym_coach_fake.mjs，全是编的数据。
import assert from 'node:assert/strict';
import { scene as makeScene } from './gym_coach_fake.mjs';
import { AUDIT, BOX, COACH, HERO, LOG, TOAST, adj, boot, br, clock, doSet, endIt, ev, fill, go, has, hasNot, lat, late, local, mine, online, page, plus, reenter, s, saved, sent, settled, tap, text, there, until, wait } from './gym_rig.mjs';

const it = boot('gym-train-ui-');
const LIFT = `document.querySelector('.gy-hero.lift')`, TRAIN = { at: 'gym/train' }, LOST = '.gy-lost', LATER = '还没存上，先记在这台设备，连上就补存';
const kept = `JSON.parse(localStorage.getItem('workbench-train'))`;
const reps = kind => s.log[kind]?.sets.lat_pulldown?.length;
const extra = id => { const { id: _, zh, ...x } = makeScene('A').next.pairs[0].a; return { ...x, id, zh: { straight_arm_pulldown: '直臂下压', db_curl_2: '锤式弯举' }[id], weight: 10 }; };

it('练到一半改成休息、有氧、急性伤：记过的组能结束，没存上就不清本机', async () => {
  for (const scene of ['rest', 'cardio', 'acute']) {
    await page('A', TRAIN);
    s.fail = LOG;
    await doSet();
    await reenter(() => { s.next = makeScene(scene).next; });
    await has('已记的 1 组都留着', HERO);
    const end = async () => { await tap('结束训练', HERO); if (scene !== 'acute') await tap('结束训练', BOX); };
    await end();
    await has('结束训练：没保存成功', TOAST);
    assert.equal((await local()).sets.lat_pulldown.length, 1, '没存上：本机还在');
    s.fail = null;
    await end();
    await has('练完了', TOAST);
    const b = sent(LOG).at(-1);
    assert.deepEqual([b.kind, b.finish, b.sets.map(x => [x.exercise_id, x.weight])], ['d2', true, [['lat_pulldown', 40]]]);
    assert.equal(await local(), null, '存上了才清');
    if (scene === 'acute') await has('今天先别练', HERO); else await has('练完了', HERO);
    for (const w of ['开练', '再练一天', '换一天', '接着练']) assert.equal(await there(w), false, `${scene} 结束以后还有「${w}」`);
  }
  // 本机没有、别的设备记着今天开着的训练：也能结束
  await page('A', TRAIN);
  await reenter(() => { s.save({ day: plus(0), kind: 'd2', sets: lat(2).map(x => ({ exercise_id: 'lat_pulldown', ...x })) }); s.next = makeScene('rest').next; });
  await has('已记的 2 组都留着', HERO);
  await tap('结束训练', HERO);
  await tap('结束训练', BOX);
  await has('练完了', HERO);
  assert.deepEqual([s.log.d2.finished, reps('d2')], [true, 2]);
});

it('记过组以后改成休息、有氧、急性伤：加过一组、换过动作都不能接着记，只能结束', async () => {
  for (const scene of ['rest', 'cardio', 'acute']) for (const how of ['加一组', '换一个动作']) {
    const why = `${scene} · ${how}`, alts = { lat_pulldown: [extra('straight_arm_pulldown')] };
    await page('A', TRAIN);
    await reenter(() => { s.next.pairs[0].a.alts = alts.lat_pulldown; });
    await doSet();
    await adj(how);
    if (how !== '加一组') await tap('直臂下压', BOX);
    await until(how === '加一组' ? `${kept}.extra.lat_pulldown===1` : `${kept}.swap.lat_pulldown`, why);
    s.alts = alts;
    s.next = makeScene(scene).next;
    await go('#/gym');
    await has('已记的 1 组都留着', HERO);
    assert.deepEqual([await there('接着练', HERO), await there('开练', HERO)], [false, false], why);
    await go('#/gym/train');
    assert.equal(await ev(`!!${LIFT}`), false, `${why}：还能接着记`);
    await has({ rest: '今天休息', cardio: '轻松有氧', acute: '停下，先别练' }[scene], HERO);
    if (scene === 'acute') { await has('去看医生', HERO); assert.ok(await there('急性伤好了', HERO)); assert.equal(await there('还想练'), false); }
    await tap('结束训练', HERO);
    if (scene !== 'acute') await tap('结束训练', BOX);
    await has('练完了', TOAST);
    const b = sent(LOG).at(-1);
    assert.deepEqual([b.finish, b.sets.map(x => x.exercise_id)], [true, ['lat_pulldown']], why);
  }
});

it('急性伤停在训练页：点「急性伤好了」接着练，做过的组还在；没恢复成写明白', async () => {
  await page('A', TRAIN);
  await doSet();
  await reenter(() => { s.next = makeScene('acute').next; });
  s.fail = COACH + '/heal';
  await tap('急性伤好了', HERO);
  await tap('好了，恢复', BOX);
  await has('恢复：没存上，再点一次', TOAST);
  await has('停下，先别练', HERO);
  s.fail = null;
  await tap('急性伤好了', HERO);
  await tap('好了，恢复', BOX);
  await has('第 2 组，共 4 组', HERO);
  assert.deepEqual(sent(COACH + '/heal').at(-1), { region: 'acute' });
});

it('结束时正在存：整页点不到，存完才放开', async () => {
  await page('A', TRAIN);
  await doSet();
  await saved();
  let open;
  s.hold = new Promise(ok => { open = ok; });
  const k = sent(LOG).length;
  await endIt();
  await settled(() => sent(LOG).length > k, '交上去了');
  const inert = `document.querySelector('.pg-gym').inert`;
  assert.equal(await ev(inert), true, '保存时还点得到「做完这组」');
  s.fail = LOG;
  open();
  await has('结束训练：没保存成功', TOAST);
  assert.equal(await ev(inert), false);
  s.fail = s.hold = null;
  await endIt();
  await has('练完了', HERO);
  assert.equal(await ev(inert), false);
});

it('断网记的组，动作后来被教练拿掉：结束时照样交，换动作按原动作记', async () => {
  await page('A', TRAIN);
  await reenter(() => { const [, b] = s.next.pairs; b.a.alts = [extra('db_curl_2')]; s.next.pairs.splice(2); });
  s.fail = LOG;
  await doSet();
  await tap('坐姿划船', HERO);
  await adj('换一个动作');
  await tap('锤式弯举', BOX);
  await has('锤式弯举', HERO + ' h2');
  await doSet();
  await reenter(() => { s.next.pairs.shift(); });
  await has('锤式弯举', HERO + ' h2');
  s.fail = null;
  await endIt();
  await has('练完了', HERO);
  const b = sent(LOG).at(-1);
  assert.deepEqual(b.sets.map(x => x.exercise_id).sort(), ['db_curl_2', 'lat_pulldown']);
  assert.deepEqual(b.swaps, [{ planned: 'seated_cable_row', actual: 'db_curl_2' }]);
  assert.match(await text(HERO + ' .gy-big'), /^2\s*组/);
  assert.equal(await local(), null);
});

it('本机没存上的组属于另一天：先存回那一天，不丢；存过的不再交', async () => {
  for (const done of [false, true]) {
    await page('A', TRAIN);
    s.fail = done ? null : LOG;
    await doSet();
    if (done) await saved(); else await has(LATER, HERO);
    const k = sent(LOG).length;
    s.fail = null;
    await reenter(() => { s.next.kind = 'd3'; });
    assert.deepEqual(sent(LOG).slice(k).map(b => [b.kind, b.finish, b.sets.length]), done ? [] : [['d2', false, 1]]);
  }
});

it('另一天的组补存失败：停在「再试一次」，不进下一天，本机原样留着', async () => {
  for (const make of [n => { n.kind = 'd3'; }, n => { Object.assign(n, makeScene('rest').next, { kind: 'd3' }); }, n => { n.day = n.kind = null; }]) {
    await page('A', TRAIN);
    s.fail = LOG;
    await doSet();
    const was = (await local()).sets;
    await reenter(() => make(s.next));
    await has('没保存成功', HERO);
    await tap('再试一次', HERO);
    await until(`(b=>b&&!b.disabled)(document.querySelector('.gy-hero [data-f=go]'))`);
    await has('没保存成功', HERO);
    assert.equal(await ev(`!!document.querySelector('.gy-hero.lift,.gy-reel')`), false, '没进下一天');
    assert.deepEqual([(await local()).kind, (await local()).sets], ['d2', was]);
    s.fail = null;
    await tap('再试一次', HERO);
    await settled(() => s.log.d2, '真的存上');
    assert.ok(sent(LOG).every(b => b.kind === 'd2'), '第 2 天的组没有一次记在别的天');
    assert.deepEqual([Object.keys(s.log), reps('d2')], [['d2'], 1]);
  }
});

it('要填重量的动作填 0：当场提示，不记这一组；自重动作能填 0', async () => {
  await page('A', TRAIN);
  await fill('w', 0);
  await tap('做完这组', HERO);
  await has('先填重量，不能是 0', HERO + ' [role=alert]');
  assert.equal(sent(LOG).length, 0);
  await fill('w', 40);
  assert.equal(await ev(`document.querySelector('.gy-hero [role=alert]').textContent`), '', '改了数字就消');
  for (const [k, v, why] of [['w', '', '先填重量'], ['w', -1, '重量不能是负数'], ['r', '', '先填做了几次'], ['r', 8.5, '次数要在 0 到 100 之间'], ['r', 101, '次数要在 0 到 100 之间']]) {
    await fill(k, v);
    await tap('做完这组', HERO);
    await has(why, HERO + ' [role=alert]');
    await fill(k, k === 'w' ? 40 : 12);
  }
  assert.equal(sent(LOG).length, 0);
  await doSet();
  await settled(() => s.log.d2?.sets.lat_pulldown[0].weight === 40, '记上 40');
  await saved();
  await reenter(() => { Object.assign(s.next.pairs[0].a, { id: 'pull_up', zh: '引体向上', equipment: 'bodyweight', weight: 0 }); });
  await tap('引体向上', HERO);
  await doSet();
  await settled(() => s.log.d2.sets.pull_up?.[0].weight === 0, '自重记 0');
});

it('双击「做完这组」只记一组', async () => {
  await page('A', TRAIN);
  await ev(`(b=>{b.click();document.querySelector('.gy-hero [data-f=go]').click()})(document.querySelector('.gy-hero [data-f=go]'))`);
  await saved();
  await wait(700);
  assert.deepEqual([(await local()).sets.lat_pulldown.length, reps('d2')], [1, 1]);
});

it('本机已经有没填重量的组：说清是哪一组，补上或删掉以后接着走', async () => {
  for (const kind of ['d3', 'd2']) {
    await page('A');
    s.next.kind = kind;
    const sets = { lat_pulldown: [0, 0, 40].map((weight, i) => ({ set_no: i + 1, weight, reps: 12 - i, pain: false })), pull_up: [{ set_no: 1, weight: 0, reps: 8, pain: false }] };
    await ev(`localStorage.setItem('workbench-train',${JSON.stringify(JSON.stringify(mine(plus(0), sets)))})`);
    await go('#/gym/train');
    await has('有一组没填重量', HERO);
    await has('高位下拉，第 1 组，12 次', HERO);
    await tap('补上重量', HERO);
    await has('先填重量，不能是 0', HERO + ' [role=alert]');
    await fill('w', 35);
    await tap('补上重量', HERO);
    await has('第 2 组，11 次', HERO);
    assert.equal(await ev(`document.querySelector('.gy-hero input').value`), '35', '先填好上一组的重量');
    assert.equal((await local()).sets.lat_pulldown[0].weight, 35, '补一组存一组');
    await tap('删掉这一组', HERO);
    await until(LIFT, '进了训练');
    if (kind === 'd2') { await endIt(); await has('练完了', HERO); }
    await settled(() => s.log.d2, '存上');
    assert.deepEqual([Object.keys(s.log), s.log.d2.sets.lat_pulldown.map(x => [x.set_no, x.weight, x.reps]), s.log.d2.sets.pull_up.length], [['d2'], [[1, 35, 12], [2, 40, 10]], 1]);
  }
});

it('两台设备：电脑带出 2 组，手机练到 4 组；电脑再进、再记、点结束都不会变少', async () => {
  const sets = n => ({ day: plus(0), kind: 'd2', sets: Array.from({ length: n }, (_, i) => ({ exercise_id: 'lat_pulldown', set_no: i + 1, weight: 40, reps: 10 })) });
  await page('A', TRAIN);
  await reenter(() => s.save(sets(2)));
  await has('第 3 组，共 4 组', HERO);
  await tap('高位下拉', HERO); // 点一下胶片，写进本机
  await reenter(() => { s.save({ ...sets(4), finish: true }); s.next.kind = 'd3'; });
  await until(LIFT);
  assert.deepEqual([reps('d2'), sent(LOG).length], [4, 0]);
  await page('A', TRAIN);
  await reenter(() => s.save(sets(2)));
  await tap('高位下拉', HERO);
  await reenter(() => s.save(sets(3)));
  await has('第 4 组，共 4 组', HERO);
  s.save(sets(4));
  await tap('做完这组', HERO);
  await until(`JSON.parse(${kept}.sent).length===5`, '合到一起是 5 组，存上了');
  assert.equal(reps('d2'), 5);
  s.save(sets(6));
  await endIt();
  await has('练完了', HERO);
  assert.equal(reps('d2'), 6, '点结束也不盖掉');
  assert.equal((await local()), null);
});

it('加过一组以后说疼：做过的留着，不能再记，也不会叫回它', async () => {
  await page('A', TRAIN);
  await doSet();
  await adj('加一组');
  await has('第 2 组，共 5 组', HERO);
  await doSet();
  await saved();
  await reenter(() => { Object.assign(s.next.pairs[0].a, { sets: 2, stopped: true }); s.next.pairs.splice(3); s.next.pairs[2].a.sets = 1; });
  await tap('高位下拉', HERO);
  await has('先不练', HERO);
  await has('记过的 2 组留着', HERO);
  assert.deepEqual([await there('做完这组', HERO), await there('调整', HERO)], [false, false]);
  await tap('撤销上一组', HERO);
  await until(`${kept}.sets.lat_pulldown.length===1`);
  await has('记过的 1 组留着', HERO);
  assert.equal(await there('做完这组', HERO), false);
  await tap('绳索下压', HERO);
  await doSet();
  await has('坐姿划船', HERO + ' h2'); // 回头找没做完的：跳过停掉的第一项
});

it('昨天断网没存上的组：打开训练页先存回昨天，存好才清本机，今天的照常练', async () => {
  await page('A');
  s.past[plus(-1)] = { d2: { sets: { lat_pulldown: lat(1, 12), db_curl: lat(1, 9) }, finished: true } };
  await ev(`localStorage.setItem('workbench-train',${JSON.stringify(JSON.stringify(mine(plus(-1), { lat_pulldown: lat(2) })))})`);
  s.next.kind = 'd3';
  await go('#/gym/train');
  await until(LIFT);
  assert.deepEqual([...new Set(sent(LOG).map(b => [b.day, b.kind].join()))], [plus(-1) + ',d2'], '只交到昨天');
  assert.deepEqual(s.past[plus(-1)].d2.sets.lat_pulldown.map(x => x.reps), [12, 10, 9], '手机昨天记的还在');
  assert.equal(s.past[plus(-1)].d2.sets.db_curl.length, 1);
  assert.deepEqual([s.log, await late()], [{}, []]);
  await doSet();
  await saved();
  assert.deepEqual([Object.keys(s.log), (await local()).day], [['d3'], plus(0)]);
});

it('昨天的组存不上：本机还在、写明是哪天的、能再试；也能先练今天的，两份都不丢', async () => {
  await page('A', { ...TRAIN, tweak: x => { x.fail = LOG; }, local: mine(plus(-1), { lat_pulldown: lat(2) }) });
  await has('没保存成功', HERO);
  const [, m, d] = plus(-1).split('-').map(Number);
  await has('背，已记 2 组', HERO);
  assert.match((await text(HERO)).replace(/\s/g, ''), new RegExp(`${m}月${d}日|${m}[-/.]${d}`), '写明是哪天的');
  assert.deepEqual((await late()).map(o => [o.day, o.sets.lat_pulldown.length]), [[plus(-1), 2]]);
  await tap('再试一次', HERO);
  await until(`(b=>b&&!b.disabled)(document.querySelector('.gy-hero [data-f=go]'))`);
  await has('没保存成功', HERO);
  await tap('先练今天的', HERO);
  await until(LIFT);
  await doSet();
  assert.deepEqual([(await late())[0].day, (await local()).day], [plus(-1), plus(0)], '两份都在本机');
  s.fail = null;
  await online();
  await settled(() => s.past[plus(-1)]?.d2 && s.log.d2, '连上网自己补存');
  await until(`JSON.parse(localStorage.getItem('workbench-train-old')||'[]').length===0`, '存好了才清');
  assert.deepEqual([s.past[plus(-1)].d2.sets.lat_pulldown.length, reps('d2')], [2, 1]);
});

it('昨天的组还没存，先在健身页选了今天练哪天：昨天那份不会被盖掉', async () => {
  await page('A', { tweak: x => { x.fail = LOG; }, local: mine(plus(-1), { lat_pulldown: lat(2) }) });
  await tap('换一天', HERO);
  await tap('腿', BOX);
  await until(`${kept}.pick==='d3'`);
  assert.deepEqual((await late()).map(o => [o.day, o.kind]), [[plus(-1), 'd2']]);
});

it('记一组再撤销：后端也没了；撤到一组不剩、断网时撤的都算', async () => {
  await page('A', TRAIN);
  await doSet();
  await doSet();
  await settled(() => reps('d2') === 2, '存了 2 组');
  await tap('撤销上一组', HERO);
  await settled(() => reps('d2') === 1, '撤掉 1 组');
  await saved();
  s.fail = LOG;
  await tap('撤销上一组', HERO);
  await has(LATER, HERO);
  assert.equal(reps('d2'), 1);
  s.fail = null;
  await online();
  await settled(() => !s.log.d2, '连上网自己撤掉');
  await hasNot(LATER, HERO);
});

it('断网时撤到 0 组就走了：重进不会带回来，连上以后健身页补撤', async () => {
  await page('A', TRAIN);
  await doSet();
  await saved();
  s.fail = LOG;
  await tap('撤销上一组', HERO);
  await has(LATER, HERO);
  await reenter();
  await has('第 1 组，共 4 组', HERO);
  s.fail = null;
  await go('#/gym');
  await settled(() => !s.log.d2, '补撤');
});

it('撤销和保存前后脚：上一组还在存就撤，最后也是没有', async () => {
  await page('A', TRAIN);
  let open;
  s.hold = new Promise(ok => { open = ok; });
  await doSet();
  await tap('撤销上一组', HERO);
  open();
  s.hold = null;
  await settled(() => sent(LOG).length === 2 && !s.log.d2, '先存后撤');
});

it('标了疼的组不能撤：撤了停练也跟着没了', async () => {
  await page('A', { ...TRAIN, tweak: x => { x.log.d2 = { sets: { lat_pulldown: [{ set_no: 1, weight: 40, reps: 10, pain: true }] } }; } });
  await has('第 2 组', HERO);
  assert.equal(await there('撤销上一组', HERO), false);
});

it('训练页开过零点：接着记的还算开练那天；隔天再动就重新排，昨天的先存回昨天', async () => {
  await page('A', TRAIN);
  await clock(0, 23, 50);
  await reenter();
  s.fail = LOG;
  await doSet();
  await clock(1, 0, 5);
  await doSet();
  assert.deepEqual((await late()).map(o => [o.day, o.sets.lat_pulldown.length]), [[plus(0), 2]], '过了零点也还写着开练那天');
  s.fail = null;
  await ev(`globalThis.ahead+=3*36e5`);
  await online();
  await settled(() => reps('d2') === 2, '存回开练那天');
  await until(`!localStorage.getItem('workbench-train-old')&&${LIFT}`);
  assert.deepEqual([...new Set(sent(LOG).map(b => b.day))], [plus(0)]);
});

it('正在重试的时候连上网：不用再等下一轮，马上再存', async () => {
  await page('A', TRAIN);
  s.fail = LOG;
  await doSet();
  await until(`${kept}.tried===undefined`);
  let open;
  s.hold = new Promise(ok => { open = ok; });
  const k = sent(LOG).length;
  await online();
  await settled(() => sent(LOG).length > k, '正在重试');
  await online();
  open();
  await settled(() => sent(LOG).length > k + 1, '马上再试');
  s.fail = s.hold = null;
  await online();
  await settled(() => s.log.d2, '存上');
});

it('晚上 23:50 打开训练页，零点后才记第一组：记到今天，不用再点一次', async () => {
  for (const undone of [false, true]) {
    await page('A', TRAIN);
    await clock(0, 23, 50);
    await reenter();
    if (undone) { // 零点前记过一组又撤了，断网没撤成：昨天那组照样要撤掉
      await doSet();
      await saved();
      s.fail = LOG;
      await tap('撤销上一组', HERO);
      await has(LATER, HERO);
    }
    await clock(1, 0, 5);
    await wait(650);
    await tap('做完这组', HERO);
    s.fail = null;
    await online();
    await settled(() => s.past[plus(1)]?.d2?.sets.lat_pulldown.length === 1, '记到今天');
    await settled(() => !s.log.d2, '昨天那天没有这一组');
    assert.equal((await local()).day, plus(1));
  }
});

it('页面开着过了夜，隔天按「做完这组」：不记到昨天，说清没记上，数字还在，再点就记到今天', async () => {
  for (const reload of [false, true]) {
    await page('A', TRAIN);
    await clock(0, reload ? 8 : 21, 0);
    await reenter();
    await doSet();
    await saved();
    if (reload) { await clock(0, 23, 0); await reenter(); }
    await fill('w', 42);
    await clock(1, reload ? 0 : 8, 30);
    await wait(650);
    await tap('做完这组', HERO);
    await has('刚才这一组还没记上：高位下拉 42 × 12', LOST);
    assert.equal(await ev(`document.querySelector('.gy-hero input').value`), '42', '填的数字还在');
    assert.deepEqual([reps('d2'), s.past[plus(1)]], [1, undefined], '没有存到昨天');
    await tap('做完这组', HERO);
    await settled(() => s.past[plus(1)]?.d2, '记到今天');
    assert.deepEqual([s.past[plus(1)].d2.sets.lat_pulldown.map(x => x.weight), reps('d2')], [[42], 1]);
    assert.equal(await text(LOST), '', '记上了就收掉');
  }
});

it('隔天今天休息：刚才没记上的那一组也要说清楚', async () => {
  await page('A', TRAIN);
  await clock(0, 21, 0);
  await reenter();
  await doSet();
  await saved();
  await clock(1, 8, 0);
  s.next = makeScene('rest').next;
  await fill('w', 42);
  await wait(650);
  await tap('做完这组', HERO);
  await has('刚才这一组还没记上：高位下拉 42 ×', LOST);
});

it('隔天先点「撤销上一组」：撤的是昨天的，之后再记的算今天', async () => {
  await page('A', TRAIN);
  await clock(0, 21, 0);
  await reenter();
  await doSet();
  await doSet();
  await settled(() => reps('d2') === 2, '存上 2 组');
  await saved();
  await clock(1, 8, 0);
  await tap('撤销上一组', HERO);
  await settled(() => reps('d2') === 1, '昨天的撤掉 1 组');
  await wait(650);
  await tap('做完这组', HERO);
  await has('刚才这一组还没记上：', LOST);
  assert.equal(reps('d2'), 1);
});

// 第二个标签页：同源 iframe，和真标签页一样共用本机记录和锁；拿掉它 = 关掉那个标签页
const T2 = `document.querySelector('#tab2').contentDocument`;
const tab2 = async at => {
  await ev(`(()=>{const f=document.createElement('iframe');f.id='tab2';f.style.cssText='position:fixed;left:0;top:0;width:1200px;height:800px;z-index:9999';f.src='/?t2#/${at}';document.body.append(f)})()`);
  await until(`(e=>e&&!e.querySelector('.k-load'))(${T2}?.querySelector('.gy-hero'))`, '第二个标签页画好');
};
const net2 = () => ev(`void document.querySelector('#tab2').contentWindow.dispatchEvent(new Event('online'))`);
const tap2 = async name => { const b = `[...${T2}.querySelectorAll('button')].find(b=>[b.innerText.trim(),b.querySelector('b')?.innerText.trim()].includes(${JSON.stringify(name)}))`; await until(b, `第二页的「${name}」`); await ev(`${b}.click()`); };

it('两个标签页都开训练页：组只存一份；第二页说明已在别处开着，那边离开后这里接着记', async () => {
  await page('A', TRAIN);
  s.fail = LOG;
  await doSet();
  await until(`!${kept}.tried`);
  await tab2('gym/train');
  s.fail = null;
  await net2();
  await wait(500);
  await online();
  await settled(() => s.log.d2, '存上');
  await saved();
  await wait(300);
  assert.equal(reps('d2'), 1, '后端只有一份');
  assert.match(await ev(`${T2}.body.innerText`), /训练页已在另一个标签页开着/);
  assert.equal(await ev(`${T2}.querySelectorAll('.lift').length`), 0, '不进记录界面');
  await doSet();
  assert.equal((await local()).sets.lat_pulldown.length, 2);
  await ev(`location.hash='#/gym'`);
  await until(`${T2}.querySelector('.lift')`, '第二页接上');
  assert.match(await ev(`${T2}.querySelector('.gy-setno').innerText`), /第 3 组/);
  await ev(`location.hash='#/gym/train'`);
  await has('训练页已在另一个标签页开着', HERO);
  await ev(`document.querySelector('#tab2').remove()`);
  await until(LIFT, '关掉那页就能接着记');
  await doSet();
  await settled(() => reps('d2') === 3, '接着记');
});

it('另一个标签页开着训练页：健身页不去补存它那份，也不换掉它', async () => {
  await page('A', TRAIN);
  s.fail = LOG;
  await clock(0, 23, 50);
  await reenter();
  await doSet();
  await clock(1, 0, 5);
  await doSet();
  await until(`JSON.parse(localStorage.getItem('workbench-train-old')||'[]')[0]?.sets.lat_pulldown.length===2`);
  await tab2('gym');
  s.fail = null;
  await net2();
  await wait(700);
  await online();
  await settled(() => s.log.d2, '存上');
  await wait(700);
  assert.equal(reps('d2'), 2, '后端只有一份');
  // 健身页画好以后训练页才记的组：点别的天不能把它换掉
  await page('A', TRAIN);
  s.fail = LOG;
  await tab2('gym');
  await tap2('换一天');
  await doSet();
  await tap2('腿');
  await until(`${T2}.body.innerText.includes('训练页在另一个标签页开着')`, '说清去那边改');
  assert.equal((await local())?.sets?.lat_pulldown?.length, 1, '本机那组还在');
});

it('休息那天的训练页：没存上的组，离开后健身页接着补存', async () => {
  await page('rest', { ...TRAIN, tweak: x => { x.fail = LOG; }, local: mine(plus(0), { lat_pulldown: lat(1) }) });
  await has('已记的 1 组都留着', HERO);
  await settled(() => sent(LOG).length, '先试了一次');
  await until(`!${kept}.tried`);
  s.fail = null;
  await go('#/gym');
  await settled(() => s.log.d2, '健身页补存');
});

it('手机走 http 没有锁：训练页照样进得去、存得上，离开再进来也行', async () => {
  const { identifier } = await br.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Navigator.prototype,'locks',{value:undefined})` });
  try {
    await page('A', { ...TRAIN, w: 390, h: 844 });
    assert.equal(await ev(`typeof navigator.locks`), 'undefined');
    await doSet();
    await reenter();
    await until(LIFT);
    await settled(() => reps('d2') === 1, '存上');
  } finally { await br.cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier }); }
});

it('同一页里马上离开又进来、连着重画：不会被自己的锁挡住', async () => {
  await page('A', TRAIN);
  let open;
  s.hold = new Promise(ok => { open = ok; });
  await doSet();
  await ev(`(async()=>{for(const h of ['#/gym','#/gym/train','#/gym','#/gym/train']){location.hash=h;await new Promise(r=>setTimeout(r,30))}})()`);
  await wait(200);
  assert.ok(!(await text('body')).includes('另一个标签页'), '不能说成别的标签页');
  open();
  s.hold = null;
  await until(LIFT);
  for (let i = 0; i < 5; i++) await reenter();
  await until(LIFT);
  assert.equal(reps('d2'), 1);
});

it('锁还没到手就离开训练页：到手后也要放开，别的标签页进得去', async () => {
  await page('A');
  await ev(`(()=>{const l=navigator.locks,r=l.request.bind(l);l.request=(...a)=>new Promise(ok=>setTimeout(ok,a[0]==='workbench-train'?300:0)).then(()=>r(...a))})()`);
  await ev(`location.hash='#/gym/train'`);
  await wait(100);
  await ev(`location.hash='#/gym'`);
  await wait(600);
  assert.equal(await ev(`navigator.locks.query().then(q=>q.held.filter(k=>k.name==='workbench-train').length)`), 0);
  await tab2('gym/train');
  await until(`${T2}.querySelector('.lift')`, '第二页直接进记录界面');
});

// 昨晚记过一组、页面一直开着，今天早上填了 42 按「做完这组」；change：按之前后端换个样子
const nextMorning = async change => {
  await page('A', TRAIN);
  await clock(0, 21, 0);
  await reenter();
  await doSet();
  await saved();
  await fill('w', 42);
  await clock(1, 8, 0);
  await change?.();
  await wait(650);
  await tap('做完这组', HERO);
};
const MISSED = '刚才这一组还没记上：高位下拉 42 × 12';

it('隔天按「做完这组」，今天的计划里没有那个动作：照样画出今天的动作，提示还在，能接着记', async () => {
  await nextMorning(() => { s.next.kind = 'd3'; s.next.pairs = s.next.pairs.slice(1); });
  await has(MISSED, LOST);
  await has('坐姿划船', HERO + ' h2');
  await tap('做完这组', HERO);
  await settled(() => s.past[plus(1)]?.d3?.sets.seated_cable_row?.length === 1, '记到今天');
  assert.equal(reps('d2'), 1, '昨天的没动');
});

const down = on => ev(`(()=>{const f=globalThis.realFetch??=fetch;globalThis.fetch=${on}?(u,...a)=>String(u).includes('/api/gym/next')?Promise.reject(new TypeError('断网')):f(u,...a):f})()`);
it('隔天没记上的那一组：断网、前几天的没存上、今天没排，画出训练页还带着数字', async () => {
  const ready = async () => {
    await until(LIFT);
    await has(MISSED, LOST);
    assert.equal(await ev(`document.querySelector('.gy-hero input').value`), '42', '数字还在');
    await reenter();
    assert.equal(await text(LOST), '', '说过一次就收掉');
  };
  await nextMorning(() => down(true)); // 断网，读不到今天的计划
  await has('今天的训练没读到', HERO);
  await down(false);
  await online();
  await ready();
  await nextMorning(async () => { s.fail = LOG; await tap('撤销上一组', HERO); await fill('w', 42); }); // 前几天的没存上
  await has('没保存成功', HERO);
  await tap('先练今天的', HERO);
  await ready();
  let was;
  await nextMorning(() => { was = s.next; s.next = { ...was, day: null, kind: null, pairs: [] }; }); // 今天没排，自己选一天练
  await has(MISSED, LOST);
});

it('过了零点点「换一天」：第一次选的就算数；还在练的那节不会被换掉', async () => {
  const asked = () => s.asked.filter(u => u.includes('/api/gym/next')).at(-1);
  for (const n of [3, 1]) {
    await page('A', TRAIN);
    await clock(0, 23, 50);
    await reenter();
    await clock(1, 0, 5);
    await tap('换一天', HERO);
    await tap(['胸', '背', '腿'][n - 1], BOX);
    await until(`(o=>o?.day===${JSON.stringify(plus(1))}&&o.pick==='d${n}')(${kept})`, `今天改练第 ${n} 天`);
    await has('今天改练', TOAST);
    assert.match(asked(), new RegExp(`kind=d${n}`));
  }
  await page('A', TRAIN);
  await clock(0, 23, 50);
  await reenter();
  await doSet();
  await saved();
  await clock(1, 0, 5);
  await tap('换一天', HERO);
  await has('已经记了组：先保存这次，再换别的一天', BOX);
  assert.equal(await there('腿', BOX), false);
});

it('今天没排、那一组也没再记，又过了一天：不再提它，数字也不带过去', async () => {
  let was;
  await nextMorning(() => { was = s.next; s.next = { ...was, day: null, kind: null, pairs: [] }; });
  await has(MISSED, LOST);
  await clock(2, 8, 0);
  await reenter(() => { s.next = was; });
  await until(LIFT);
  assert.deepEqual([await text(LOST), await ev(`document.querySelector('.gy-hero input').value`)], ['', '40']);
});

it('手机上歇着的时候：矮屏也整个看得见「做完这组」那一排，不被底栏盖住', async () => {
  const pair = x => { const [a, b] = x.next.pairs; a.b = { ...b.a, last: [] }; a.a.last = [{ day: plus(-7), sets: [{ weight: 40, reps: 12 }, { weight: 40, reps: 10 }] }]; x.next.pairs.splice(1, 1); };
  for (const [w, h] of [[375, 667], [390, 700], [390, 844]]) for (const tweak of [undefined, pair]) {
    await page('A', { at: 'gym/train', w, h, tweak });
    await doSet();
    await has('跳过休息', HERO);
    const at = await ev(`(()=>{const r=q=>document.querySelector(q).getBoundingClientRect(),nav=r('.side-nav').top,b=r('.gy-go'),d=r('.gy-rest .k-dial'),n=r('.gy-rest .k-num'),t=document.createRange();t.selectNodeContents(document.querySelector('.gy-rest .k-num'));return{under:Math.round(r('.gp-acts').bottom-nav),hit:!!document.elementFromPoint(b.left+b.width/2,b.bottom-3)?.closest('.gy-go'),dial:Math.round(d.width),num:Math.round(t.getBoundingClientRect().width)}})()`);
    assert.ok(at.under <= 0 && at.hit && at.num < at.dial * .66, `${w}×${h}${tweak ? '，交替做' : ''}：${JSON.stringify(at)}`);
    assert.deepEqual(await ev(AUDIT), [], `${w}×${h}`);
  }
});
