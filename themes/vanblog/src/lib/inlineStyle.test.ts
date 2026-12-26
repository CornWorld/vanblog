// </style 逃逸防护(上游 444429a9,packages/website/__tests__/inlineStyle.spec.tsx
// 的平台对应物):set:html 直出的 customCss 含 </style 变体时不得提前闭合元素。
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { inlineStyle } from './inlineStyle.ts';

test('正常 CSS 原样返回(引号选择器、组合器、url query 不动)', () => {
  const css =
    '[data-post-type="article"] > p {font-family:"Noto Serif";background:url(/a?x=1&y=2)}';
  assert.equal(inlineStyle(css), css);
});

test('小写 </style 被转义为 CSS 转义的 <', () => {
  assert.equal(inlineStyle('</style>'), '\\3c /style>');
});

test('大写、混合大小写都按不区分大小写处理', () => {
  assert.equal(inlineStyle('</STYLE>'), '\\3c /STYLE>');
  assert.equal(inlineStyle('</Style>'), '\\3c /Style>');
});

test('尾随空白与斜杠变体也被转义', () => {
  assert.equal(inlineStyle('</style >'), '\\3c /style >');
  assert.equal(inlineStyle('</style\t>'), '\\3c /style\t>');
  assert.equal(inlineStyle('</style\n>'), '\\3c /style\n>');
  assert.equal(inlineStyle('</style\f>'), '\\3c /style\f>');
  assert.equal(inlineStyle('</style\r>'), '\\3c /style\r>');
  assert.equal(inlineStyle('</style/>'), '\\3c /style/>');
});

test('裸 </style 结尾不转义(上游正则边界:lookahead 需要尾随字符)', () => {
  // 上游实现同款行为;真实页面里 </style 后总有文档后续内容,由尾随字符分支覆盖。
  assert.equal(inlineStyle('</style'), '</style');
});

test('非结束标签边界的 < 不转义', () => {
  // 开始标签、后跟字母的伪结束(</stylesheet)、无 / 前缀的 <style 不在防护范围
  assert.equal(inlineStyle('<style>a{}</style>'), '<style>a{}\\3c /style>');
  assert.equal(inlineStyle('</stylesheet>'), '</stylesheet>');
  assert.equal(inlineStyle('a < b'), 'a < b');
});

test('内嵌结束标签留在 style 元素内(上游 spec 第二例)', () => {
  const css = 'p::after{content:"</Style><script>bad()</script>"}/* </style\n> </STYLE/> */';
  const escaped = inlineStyle(css);
  // 转义后整串不再含任何真实的 </style 结束标签边界,嵌入 <style> 后仅余外层闭合标签
  assert.ok(!/<(?=\/style[\t\n\f\r />])/i.test(escaped), escaped);
  assert.equal(`<style>${escaped}</style>`.match(/<\/style/gi)?.length, 1);
  assert.ok(escaped.includes('\\3c /Style>'));
  assert.ok(escaped.includes('\\3c /style\n>'));
  assert.ok(escaped.includes('\\3c /STYLE/>'));
});
