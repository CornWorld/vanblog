import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  estimateReadingStats,
  formatReadingStats,
  formatWordCount,
} from './readingTime.ts';

test('estimateReadingStats: 空值或纯空白返回 0', () => {
  assert.deepEqual(estimateReadingStats(''), { words: 0, minutes: 0 });
  assert.deepEqual(estimateReadingStats('   \n\t '), { words: 0, minutes: 0 });
  assert.deepEqual(estimateReadingStats(null), { words: 0, minutes: 0 });
  assert.deepEqual(estimateReadingStats(undefined), { words: 0, minutes: 0 });
});

test('estimateReadingStats: 短文至少 1 分钟,长文按 300 字/分向上取整', () => {
  assert.deepEqual(estimateReadingStats('你好世界'), { words: 4, minutes: 1 });
  const cjk601 = '字'.repeat(601);
  assert.deepEqual(estimateReadingStats(cjk601), { words: 601, minutes: 3 });
});

test('estimateReadingStats: 剥离链接 URL、图片 URL、HTML 注释与围栏语言标记', () => {
  const md = [
    '<!-- more -->',
    '阅读[示例链接](https://example.com/very/long/path/with/many/words)',
    '![封面](https://cdn.example.com/assets/cover-image-2026.png)',
    '```typescript',
    'const x = 1;',
    '```',
  ].join('\n');
  // 有效词: 阅 读 示 例 链 接 (6) + 封 面 (2) + const x 1 (3) = 11
  assert.deepEqual(estimateReadingStats(md), { words: 11, minutes: 1 });
});

test('formatWordCount 与 formatReadingStats: 确定性千分位格式化', () => {
  assert.equal(formatWordCount(0), '0');
  assert.equal(formatWordCount(999), '999');
  assert.equal(formatWordCount(1280), '1,280');
  assert.equal(formatWordCount(1234567), '1,234,567');
  assert.equal(formatReadingStats({ words: 0, minutes: 0 }), '');
  assert.equal(formatReadingStats(null), '');
  assert.equal(formatReadingStats({ words: 1280, minutes: 5 }), '1,280 字 · 约 5 分钟');
});
