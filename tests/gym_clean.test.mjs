// 健身数据进页面以前先洗：里层缺了、是 null、负数、没见过的，只影响那一小块；看不懂能不能练的要标出来，不猜。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { clean, HURTS } from '../web/gym-clean.js';
import { scene } from './gym_coach_fake.mjs';

test('每处疼牵涉的肌肉和后端 rules.py 一样', () => {
  const py = fs.readFileSync(new URL('../src/workbench/gym/rules.py', import.meta.url), 'utf8');
  const want = Object.fromEntries([...py.matchAll(/"(\w+)": \("\S+", (\[[^\]]*\])\)/g)].map(([, k, m]) => [k, JSON.parse(m)]));
  assert.ok(Object.keys(want).length > 15);
  assert.deepEqual(HURTS, want);
});

test('好的数据洗完还是能练的那份', () => {
  for (const name of ['A', 'D', 'rest', 'cardio', 'acute', 'sleep', 'unclear']) {
    const v = scene(name).next, d = clean.next(structuredClone(v));
    assert.equal(d.odd, undefined, name);
    assert.deepEqual([d.day, d.kind, d.pairs.length, d.week.n, d.week.done], [v.day, v.kind, v.pairs.length, v.week.n, v.week.done], name);
    assert.equal(d.coach?.mode, v.coach?.mode, name);
  }
});

test('能不能练看不懂：标出来，不当成能练', () => {
  const odd = o => clean.next({ ...scene('A').next, ...o }).odd;
  for (const o of [{ coach: null }, { coach: 'x' }, { coach: {} }, { coach: { mode: 'x' } }, { pains: null }, { pains: {} }, { pains: [{ zh: '膝盖' }] }, { day: null }, { day: '2026-13-40' }, { kind: 'd9' }, { kind: null }]) assert.equal(odd(o), true, JSON.stringify(o));
  assert.equal(odd({ coach: { mode: 'x', acute: true } }), undefined, '急性伤是看得懂的：停');
});

test('缺了、null、负数：不留下 null 字样要用的坏数', () => {
  const v = scene('A').next;
  Object.assign(v.pairs[0].a, { zh: null, primary: null, secondary: null, cues: null, last: null, rep_low: -1, weight: -5, sets: -2 });
  Object.assign(v.week, { n: null, done: null });
  const was = v.week.days.map(d => d.day);
  v.week.days[2].day = null;
  v.minutes = -3;
  v.tired = { reason: null };
  const d = clean.next(v), { a } = d.pairs[0];
  assert.equal(a.zh, v.pairs[0].a.fr, '中文名没了用法文名');
  assert.deepEqual([a.primary, a.secondary, a.last, a.rep_low, a.weight, a.sets, d.minutes, d.tired], [null, [], [], null, null, null, null, null]);
  assert.deepEqual(d.week.days.map(x => x.day), was, '哪格没日期从旁边推回来');
  assert.ok(d.week.n >= d.week.done && d.week.done >= 0);
  const goal = { start_kg: 80, target_lo: 70, target_hi: 72, start_day: '2026-01-01', end_day: '2026-06-01', bottle_ml: 500 };
  assert.equal(clean.body({ goal: { ...goal, end_day: null } }).goal, null);
  assert.equal(clean.body({ goal: { ...goal, end_day: null } }).part.start_kg, 80, '别的几项还能带进表里');
  assert.equal(clean.body({ goal, plan: {} }).plan.mid, 71);
  assert.deepEqual(clean.body({ goal, weights: [{ kg: 1 }, null, { day: '2026-02-02', kg: 79 }, { day: '2026-01-02', kg: 80 }] }).weights.map(w => w.kg), [80, 79]);
  assert.deepEqual(clean.coach({ messages: null, memory: null, regions: null, spend: null }).messages, []);
});
