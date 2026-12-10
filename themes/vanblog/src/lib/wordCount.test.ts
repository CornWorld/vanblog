// 站点总字数口径的回归测试:上游 packages/server/src/utils/wordCount.spec.ts(#293)。
// 守的是「中文按字算,不是按 UTF-8 字节,也不是逐字符」。
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { wordCount } from './wordCount.ts';

test('中文按字数算,不是 UTF-8 字节数', () => {
  const cjk = '你好世界';
  assert.equal(cjk.length, 4);
  assert.equal(Buffer.byteLength(cjk, 'utf8'), 12);
  assert.equal(wordCount(cjk), 4);
});

test('同编辑器状态栏:中文字 + 英文词', () => {
  assert.equal(wordCount('hello means 你好'), 4);
  assert.equal(wordCount('hello world'), 2);
  assert.equal(wordCount('pnpm install'), 2);
});

test('Markdown 符号、空格、中文标点不算字', () => {
  const markdown = '# 你好\n\n这是正文。';
  assert.equal(wordCount(markdown), 6);
  assert.ok(markdown.length > wordCount(markdown), '逐字符口径会把符号算进去');
  assert.equal(wordCount('---\n\n> 引用'), 2);
  assert.equal(wordCount('**加粗**'), 2);
  assert.equal(wordCount('，。！？；：'), 0);
  assert.equal(wordCount(' \n\t '), 0);
});

test('标记里的拉丁词和数字照算(与编辑器同一口径)', () => {
  assert.equal(wordCount('<!-- more -->'), 1);
  assert.equal(wordCount('```js\n```'), 1);
  // 小数点不在词内:两侧各算一个词
  assert.equal(wordCount('VanBlog2.0'), 2);
});

test('空值一律 0', () => {
  assert.equal(wordCount(''), 0);
  assert.equal(wordCount(undefined), 0);
  assert.equal(wordCount(null), 0);
});

test('韩文逐字计;平假名、希腊字母、带重音的拉丁字母各按连续串算 1', () => {
  assert.equal(wordCount('한국어'), 3);
  // 上游实现如此:连续串的首字符码位 < 0x4e00 就整串算 1,平假名不逐字
  assert.equal(wordCount('こんにちは'), 1);
  assert.equal(wordCount('αβγ àéî'), 2);
});

test('混排:中文字逐个计,英文和数字串各算 1', () => {
  assert.equal(wordCount('用 pnpm 安装 React 19'), 6);
});
