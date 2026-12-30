import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

// 假的浏览器识别引擎：测「引擎自己结束 / 报 network」时识别器会不会续上、字会不会丢
const live = [];
class FakeSR {
  start() { live.push(this); this.onstart?.(); }
  stop() {}
  say(text, isFinal = true) { this.onresult({ results: [Object.assign([{ transcript: text }], { isFinal })] }); }
  end(error) { if (error) this.onerror?.({ error }); this.onend?.(); }
}
globalThis.window = { SpeechRecognition: FakeSR };
const { createFrenchRecognizer, speakFrench } = await import('../web/french-voice.js');

function setup(lang) {
  live.length = 0;
  const seen = { full: '', errors: [], stopped: 0 };
  const asr = createFrenchRecognizer({
    lang,
    onUpdate: ({ full }) => { seen.full = full; },
    onStatus: (msg, kind, code) => { if (kind === 'error') seen.errors.push(code); },
    onStop: () => { seen.stopped++; },
  });
  asr.start();
  return { asr, seen };
}

test('说长了引擎自己结束（含一次 network）：自动续上，前面的字保留', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const { asr, seen } = setup('fr-FR');
  live[0].say('je pense que', false);
  live[0].end('network');
  mock.timers.tick(2000);
  assert.equal(live.length, 2);
  live[1].say('la question est');
  live[1].end();
  mock.timers.tick(2000);
  assert.equal(live.length, 3);
  assert.equal(seen.full, 'je pense que la question est');
  assert.deepEqual(seen.errors, []);
  assert.equal(asr.stop(), 'je pense que la question est');
  mock.timers.reset();
});

test('真断网（连两次 network 没识别出字）才报 network，字保留', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const { seen } = setup('fr-FR');
  live[0].say('bonjour');
  live[0].end('network');
  mock.timers.tick(2000);
  live[1].end('network');
  mock.timers.tick(2000);
  assert.deepEqual(seen.errors, ['network']);
  assert.equal(seen.stopped, 1);
  assert.equal(seen.full, 'bonjour');
  assert.equal(live.length, 2);
  mock.timers.reset();
});

test('中文分段拼接不插空格', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const { asr } = setup('zh-CN');
  live[0].say('我觉得');
  live[0].end();
  mock.timers.tick(2000);
  live[1].say('这样不对', false);
  assert.equal(asr.stop(), '我觉得这样不对');
  mock.timers.reset();
});

test('测试模式的首页刚打开（data-test-mode 是空的，/api/version 还没回来）：只用本机语音，没有就不念', () => {
  const said = [];
  const online = { lang: 'fr-FR', localService: false }, local = { lang: 'fr-FR', localService: true };
  let voices = [online];
  window.speechSynthesis = { getVoices: () => voices, cancel() {}, speak: u => said.push(u.voice) };
  globalThis.SpeechSynthesisUtterance = class {};
  globalThis.document = { documentElement: { dataset: { testMode: '' } } };
  try {
    let ended = 0;
    speakFrench('bonjour', { onEnd: () => ended++ });
    assert.deepEqual([said, ended], [[], 1]);
    voices = [online, local];
    speakFrench('bonjour');
    assert.deepEqual(said, [local]);
    document.documentElement.dataset = {}; // 平时照旧，用第一个法语语音
    speakFrench('bonjour');
    assert.equal(said[1], online);
  } finally { delete globalThis.document; delete globalThis.SpeechSynthesisUtterance; delete window.speechSynthesis; }
});

// 假的朗读：speak 只记下那一句，由测试自己触发 end / error
test('朗读出错和念完分得开：真出错先叫 onError 再叫 onEnd，各最多一次；自己点停不算出错', () => {
  const fr = { lang: 'fr-FR', localService: true }, online = { lang: 'fr-FR', localService: false };
  const cases = [
    ['念完', {}, u => u.onend(), ['end']],
    ['带事件的念完', {}, u => u.onend({ type: 'end', utterance: u }), ['end']],
    ['synthesis-failed', {}, u => u.onerror({ error: 'synthesis-failed' }), ['error:synthesis-failed', 'end']],
    ['network', {}, u => u.onerror({ error: 'network' }), ['error:network', 'end']],
    ['interrupted（点了另一句）', {}, u => u.onerror({ error: 'interrupted' }), ['end']],
    ['canceled（自己点停）', {}, u => u.onerror({ error: 'canceled' }), ['end']],
    ['浏览器没有朗读', { synth: false }, null, ['error:unsupported', 'end']],
    ['测试模式没有本机语音', { voices: [online], testMode: true }, null, ['error:no-local-voice', 'end']],
    ['文字是空的', { text: '' }, null, ['end']],
    ['没有朗读、文字也是空的', { synth: false, text: '' }, null, ['end']],
    ['先 error 再 end', {}, u => { u.onerror({ error: 'network' }); u.onend(); }, ['error:network', 'end']],
    ['先 end 再 error', {}, u => { u.onend(); u.onerror({ error: 'network' }); }, ['end']],
    ['error 来两次', {}, u => { u.onerror({ error: 'network' }); u.onerror({ error: 'network' }); }, ['error:network', 'end']],
  ];
  globalThis.SpeechSynthesisUtterance = class {};
  try {
    for (const [name, { synth = true, voices = [fr], testMode = false, text = 'bonjour' }, fire, want] of cases) {
      const said = [], log = [];
      if (synth) window.speechSynthesis = { getVoices: () => voices, cancel() {}, speak: u => said.push(u) };
      else delete window.speechSynthesis;
      globalThis.document = { documentElement: { dataset: testMode ? { testMode: '' } : {} } };
      speakFrench(text, { onEnd: () => log.push('end'), onError: why => log.push('error:' + why) });
      assert.equal(said.length, fire ? 1 : 0, name + '：念没念');
      fire?.(said[0]);
      assert.deepEqual(log, want, name);
      // 没传 onError 的调用方：和以前一样，onEnd 正好一次，不报错
      let ended = 0;
      said.length = 0;
      speakFrench(text, { onEnd: () => ended++ });
      fire?.(said[0]);
      assert.equal(ended, 1, name + '：没传 onError 时 onEnd 的次数');
    }
  } finally { delete globalThis.document; delete globalThis.SpeechSynthesisUtterance; delete window.speechSynthesis; }
});
