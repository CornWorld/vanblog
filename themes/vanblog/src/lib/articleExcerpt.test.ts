// 上游 4b4c28ad(#410 摘要截断不切碎行内链接/图片)的回归测试。
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  articleOverviewMarkdown,
  DEFAULT_OVERVIEW_CHARS,
} from '../vendor/articleExcerpt.ts';

const ISSUE_410_LINK_TEXT = '1'.repeat(36);
const ISSUE_410_HREF = 'https://www.baidu.com';
const ISSUE_410_MARKDOWN = `[${ISSUE_410_LINK_TEXT}](${ISSUE_410_HREF})`;

test('articleOverviewMarkdown: 长链接跨过 50 字符边界时补全整个行内链接', () => {
  assert.ok(ISSUE_410_MARKDOWN.length > DEFAULT_OVERVIEW_CHARS);
  const excerpt = articleOverviewMarkdown(ISSUE_410_MARKDOWN);
  assert.equal(excerpt, ISSUE_410_MARKDOWN);
});

test('articleOverviewMarkdown: 补全一个链接后不吞并后续段落', () => {
  const rest = '\n\n第二段还在。';
  const excerpt = articleOverviewMarkdown(ISSUE_410_MARKDOWN + rest);
  assert.equal(excerpt, ISSUE_410_MARKDOWN);
  assert.ok(!excerpt.includes('第二段还在'));
});

test('articleOverviewMarkdown: 存在 <!-- more --> 时仍按标记切分', () => {
  const content = `short intro\n\n<!-- more -->\n\n${ISSUE_410_MARKDOWN}`;
  assert.equal(articleOverviewMarkdown(content), 'short intro\n\n');
});

test('articleOverviewMarkdown: 保留带反引号标签、括号 URL 与图片', () => {
  const href = 'https://en.wikipedia.org/wiki/Example_(disambiguation)';
  const wikiMd = `[wiki parens](${href})`;
  assert.equal(articleOverviewMarkdown(wikiMd), wikiMd);

  const imgMd = `![long alt text here](https://example.com/very/long/path/to/an/image.png)`;
  assert.equal(articleOverviewMarkdown(imgMd), imgMd);

  const shortMd = 'hello [x](https://example.com)';
  assert.equal(articleOverviewMarkdown(shortMd), shortMd);
});
