// 每一页都载入 home.css，类名又短（.dd .st .gy），漏了限定就会改到别的页：每条选择器都要从首页自己的容器写起。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = f => readFileSync(new URL('../web/' + f, import.meta.url), 'utf8');
// 开头是 .hm（或 .hm- 开头的主页专用类）/ body[data-m=today]，前面最多再带 body 状态
const SCOPED = /^(?:body(?:[.\w-]|:has\(> \.q-bar\))* )?\.hm(?!\w)|^body\[data-m=today\]/;

// 所有选择器，连 @media / @container 里面的；@keyframes、@font-face 没有选择器，跳过
function selectors(css) {
  const out = [];
  const walk = s => {
    for (let i = 0, from = 0; i < s.length; i++) {
      if (s[i] === ';') from = i + 1;
      if (s[i] !== '{') continue;
      const head = s.slice(from, i).trim();
      let j = i + 1;
      for (let d = 1; d; j++) { assert.ok(j < s.length, '花括号没配对：' + head); d += s[j] === '{' ? 1 : s[j] === '}' ? -1 : 0; }
      if (/^@(media|container|supports|layer)\b/.test(head)) walk(s.slice(i + 1, j - 1));
      else if (head[0] !== '@') out.push(...split(head));
      i = j - 1; from = j;
    }
  };
  walk(css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/"[^"]*"|'[^']*'/g, '""'));
  return out;
}
function split(head) { // 括号外的逗号才分
  const xs = ['']; let d = 0;
  for (const c of head) { d += c === '(' ? 1 : c === ')' ? -1 : 0; if (c === ',' && !d) xs.push(''); else xs[xs.length - 1] += c; }
  return xs.map(x => x.trim());
}
const loose = css => selectors(css).filter(s => !SCOPED.test(s));

test('查得出漏网的：并列里漏一个、媒体查询里、容器查询里、只在 :not 里提到首页', () => {
  const css = `/* .x{} */ .hm .a,.b:is(.c,.d){content:"}{"} @media (max-width:9px){.hm-grid .e{} .f{}}
    @container (max-width:9px){.g::after{}} @keyframes k{from{opacity:0}} .h:not(.hm *){} .hmx .i{} body:has(> .q-bar) .hm .j{} body[data-m=today] .k{}`;
  assert.deepEqual(loose(css), ['.b:is(.c,.d)', '.f', '.g::after', '.h:not(.hm *)', '.hmx .i']);
});

test('home.css 每条选择器都限定在首页里', () => {
  const css = read('home.css'), bad = loose(css);
  assert.ok(selectors(css).length > 200, '没解析出多少选择器');
  assert.deepEqual(bad, [], `${bad.length} 条没限定`);
});
